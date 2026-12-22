"""The lateness recorder: a quiet background job that saves how late each bus ran.

Every POLL seconds it asks BODS for the live buses in the downloaded map areas, matches each bus to its timetable trip, works out
where along the trip it is, and when it passes a stop saves one row (planned time, actual time, how far apart the two positions
used were). It keeps its own SQLite file (DATA/history/history.sqlite) so a fault here cannot touch alerts or saved data.

The recorder never judges: a bus it did not see is "no sign of it", never "did not run" (its tracker may have failed).
Times it could not have seen (the recorder or the feed was down) are written to the gaps table so they can be left out of any figures.

server.py hands in what it already knows (timetable, locate, parse_time...) through init(), so this file has no import of server.py.
"""
import datetime, json, math, os, sqlite3, threading, time, urllib.parse, urllib.request
import xml.etree.ElementTree as ET

POLL = int(os.environ.get("HISTORY_SECONDS", "30"))
KEEP_POSITIONS = 48 * 3600          # raw positions kept this long, to check a doubtful time against what the feed said
MAX_GAP = 600                       # seconds: two sightings further apart than this are not joined into a passing time
MAX_OFF = 300                       # metres: a bus further than this from its trip's line is not on it
TILE = (0.6, 0.4)                   # largest request box, degrees (lon, lat); bigger areas are cut into tiles
DEP = {"lib": None, "key": "", "log": print, "data": "/data", "boxes": lambda: [], "tt": lambda: None}
LOCK = threading.Lock()
ST = {"on": True, "running": False, "last_poll": 0, "last_bus": 0, "polls": 0, "errors": 0, "error": "", "buses": 0, "matched": 0, "unmatched": 0,
      "no_operator": 0, "rows": 0, "tiles": 0, "pruned": 0, "down_since": 0, "started": 0}
STATE = {}          # (vehicle, route, origin, aimed epoch) -> last sighting of that run
IDX = {"mt": None, "by": {}}     # timetable index: (route lower, origin) -> [(start secs, trip index)]
_db = {"c": None}


# ---------- settings and file ----------
def hdir(): return os.path.join(DEP["data"], "history")
def dbpath(): return os.path.join(hdir(), "history.sqlite")
def cfgpath(): return os.path.join(hdir(), "config.json")


def init(data, key, log, boxes, timetable, lib):
    """lib: the bits of server.py needed to follow a bus along a trip: TT, parse_time, uk_secs, locate, LON."""
    DEP.update(data=data, key=key, log=log, boxes=boxes, tt=timetable, lib=lib)
    try:
        with open(cfgpath()) as f: ST["on"] = bool(json.load(f).get("on", True))
    except (OSError, ValueError): ST["on"] = True


def set_on(on):
    ST["on"] = bool(on)
    os.makedirs(hdir(), exist_ok=True)
    tmp = cfgpath() + ".tmp"
    with open(tmp, "w") as f: json.dump({"on": ST["on"]}, f)
    os.replace(tmp, cfgpath())


def conn():
    if _db["c"] is None:
        os.makedirs(hdir(), exist_ok=True)
        c = sqlite3.connect(dbpath(), timeout=20, check_same_thread=False)
        c.executescript("""PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
        CREATE TABLE IF NOT EXISTS stop_times(service_date TEXT, route TEXT, operator TEXT, origin TEXT, aimed INTEGER, vehicle TEXT,
            stop_idx INTEGER, stop TEXT, planned INTEGER, actual INTEGER, gap INTEGER, kind TEXT, PRIMARY KEY(aimed, route, origin, vehicle, stop_idx));
        CREATE INDEX IF NOT EXISTS st_day ON stop_times(service_date, route);
        CREATE TABLE IF NOT EXISTS runs(service_date TEXT, route TEXT, operator TEXT, origin TEXT, aimed INTEGER, vehicle TEXT, first_seen INTEGER, last_seen INTEGER,
            samples INTEGER, PRIMARY KEY(aimed, route, origin, vehicle));
        CREATE TABLE IF NOT EXISTS trips(service_date TEXT, route TEXT, operator TEXT, origin TEXT, planned INTEGER, stops INTEGER, status TEXT,
            PRIMARY KEY(service_date, route, origin, planned));
        CREATE TABLE IF NOT EXISTS gaps(started INTEGER, ended INTEGER, why TEXT);
        CREATE TABLE IF NOT EXISTS positions(ts INTEGER, vehicle TEXT, route TEXT, lat REAL, lon REAL, rec INTEGER);
        CREATE INDEX IF NOT EXISTS pos_ts ON positions(ts);
        CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);""")
        _db["c"] = c
    return _db["c"]


# ---------- the feed ----------
def tiles(boxes):
    """Boxes are (south, west, north, east). Overlapping ones are joined first so no bus is fetched twice, then big ones are cut into tiles.
    Returns BODS boundingBox strings (west,south,east,north)."""
    bs = [list(b) for b in boxes if b and b[2] > b[0] and b[3] > b[1]]
    merged = True
    while merged:
        merged = False
        for i in range(len(bs)):
            for j in range(i + 1, len(bs)):
                a, b = bs[i], bs[j]
                if not (a[2] < b[0] or b[2] < a[0] or a[3] < b[1] or b[3] < a[1]):
                    bs[i] = [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]; del bs[j]; merged = True; break
            if merged: break
    out = []
    for s, w, n, e in bs:
        nx, ny = max(1, math.ceil((e - w) / TILE[0])), max(1, math.ceil((n - s) / TILE[1]))
        for ix in range(nx):
            for iy in range(ny):
                x0, x1 = w + (e - w) * ix / nx, w + (e - w) * (ix + 1) / nx
                y0, y1 = s + (n - s) * iy / ny, s + (n - s) * (iy + 1) / ny
                out.append(f"{x0:.5f},{y0:.5f},{x1:.5f},{y1:.5f}")
    return out


def parse_feed(xml_bytes):
    """VehicleActivity -> dicts. Namespaces are ignored. A bus with no position is skipped."""
    root = ET.fromstring(xml_bytes); out = []
    for va in root.iter():
        if not va.tag.endswith("VehicleActivity"): continue
        f = {}
        for e in va.iter(): f.setdefault(e.tag.rsplit("}", 1)[-1], (e.text or "").strip())
        try:
            out.append({"id": f.get("VehicleRef", ""), "line": f.get("PublishedLineName") or f.get("LineRef", ""), "op": f.get("OperatorRef", ""),
                        "origin": f.get("OriginRef", ""), "aimed": f.get("OriginAimedDepartureTime", ""), "lat": float(f["Latitude"]), "lon": float(f["Longitude"]),
                        "time": f.get("RecordedAtTime", "")})
        except (KeyError, ValueError): pass
    return out


def fetch(box):
    q = urllib.parse.urlencode({"boundingBox": box, "api_key": DEP["key"]})
    with urllib.request.urlopen(urllib.request.Request("https://data.bus-data.dft.gov.uk/api/v1/datafeed/?" + q, headers={"User-Agent": "bus-tracker-api/1.0"}), timeout=30) as r:
        return parse_feed(r.read())


# ---------- timetable matching ----------
def _index(d, mt):
    if IDX["mt"] == mt: return IDX["by"]
    by = {}
    for i, t in enumerate(d["trips"]): by.setdefault((str(t[0]).lower(), t[3]), []).append((t[4], i))
    IDX["mt"], IDX["by"] = mt, by
    return by


def match(d, by, bus, aimed_secs):
    """The timetable trip index for this bus, or None. Same rule as the alerts (route, first stop, planned start within about two minutes),
    plus the operator when both sides give one. A trip stored from yesterday evening has a negative start, so both ends of the day are tried."""
    best, bd = None, 121
    for start, i in by.get((bus["line"].lower(), bus["origin"]), ()):
        for s in (start, start + 86400, start - 86400):
            dd = abs(s - aimed_secs)
            if dd < bd:
                op = d["trips"][i][2]
                if op and bus["op"] and op != bus["op"]: continue
                best, bd = i, dd
    return best


# ---------- one poll ----------
def process(buses, now, d, mt, db=None):
    """Handle one batch of live buses. Returns the number of stop-time rows saved. Everything the timetable and the maths need comes through DEP['lib']."""
    L = DEP["lib"]; db = db or conn(); by = _index(d, mt); saved = 0; LON = L.LON
    stops = d["stops"]
    for b in buses:
        if not b["aimed"] or not b["time"]: continue
        a = L.parse_time(b["aimed"]); rec = L.parse_time(b["time"])
        if not a or not rec: continue
        aimed_ep, rec_ep = int(a.timestamp()), int(rec.timestamp())
        ST["buses"] += 1; ST["last_bus"] = max(ST["last_bus"], rec_ep)
        if rec_ep < now - 1800: continue                      # a stale record the feed has not refreshed: ignore it
        key = (b["id"], b["line"].lower(), b["origin"], aimed_ep)
        prev = STATE.get(key)
        if prev and prev["rec"] == rec_ep: continue            # the same position again
        db.execute("INSERT INTO positions VALUES(?,?,?,?,?,?)", (now, b["id"], b["line"], b["lat"], b["lon"], rec_ep))
        ti = prev["ti"] if prev else match(d, by, b, L.uk_secs(a))
        if ti is None:
            ST["unmatched"] += 1; STATE[key] = {"rec": rec_ep, "ti": None, "k": None, "t": rec_ep}; continue
        trip = d["trips"][ti]
        if not prev: ST["matched"] += 1
        if not prev and not (trip[2] and b["op"]): ST["no_operator"] += 1   # one side gave no operator, so it could not be checked
        ref = L.uk_secs(rec)
        loc = L.locate(d, trip, b, ref)
        sdate = a.astimezone(LON).strftime("%Y-%m-%d")
        if not prev:
            db.execute("INSERT OR IGNORE INTO runs VALUES(?,?,?,?,?,?,?,?,?)", (sdate, trip[0], trip[2] or b["op"], b["origin"], aimed_ep, b["id"], rec_ep, rec_ep, 0))
        db.execute("UPDATE runs SET last_seen=?, samples=samples+1 WHERE aimed=? AND route=? AND origin=? AND vehicle=?", (rec_ep, aimed_ep, trip[0], b["origin"], b["id"]))
        if loc is None or loc[0] > MAX_OFF:
            STATE[key] = {"rec": rec_ep, "ti": ti, "k": None, "t": rec_ep}; continue
        k = loc[1]
        if prev and prev["k"] is not None and 0 < rec_ep - prev["t"] <= MAX_GAP and k >= prev["k"] - 0.05:
            k0, t0, gap = prev["k"], prev["t"], rec_ep - prev["t"]; idx = trip[5]; tm = trip[6]
            todo = []
            if k0 <= 0.02 < k: todo.append((0, rec_ep, "left"))   # waited at the first stop: the time it moved off is when it left
            for s in range(1, len(idx)):
                if k0 < s <= k and k > k0: todo.append((s, round(t0 + (rec_ep - t0) * (s - k0) / (k - k0)), "passed"))
            for s, actual, kind in todo:
                planned = aimed_ep + (tm[s] - trip[4])
                db.execute("INSERT OR IGNORE INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                           (sdate, trip[0], trip[2] or b["op"], b["origin"], aimed_ep, b["id"], s, stops[idx[s]][0], planned, actual, gap, kind)); saved += 1
        STATE[key] = {"rec": rec_ep, "ti": ti, "k": k, "t": rec_ep}
    ST["rows"] += saved
    return saved


def register_day(d, db=None):
    """Write the day's planned trips (as 'none' until seen) so the end-of-day count has something to compare against. Yesterday's late trips are skipped:
    they were registered under yesterday."""
    L = DEP["lib"]; db = db or conn(); date = d.get("date")
    if not date or db.execute("SELECT 1 FROM meta WHERE k=?", ("reg:" + date,)).fetchone(): return 0
    mid = int(datetime.datetime.strptime(date, "%Y-%m-%d").replace(tzinfo=L.LON).timestamp()); n = 0
    for t in d["trips"]:
        if t[4] < 0: continue
        db.execute("INSERT OR IGNORE INTO trips VALUES(?,?,?,?,?,?,?)", (date, t[0], t[2], t[3], mid + t[4], len(t[5]), "none")); n += 1
    db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", ("reg:" + date, str(n))); db.commit()
    return n


def close_day(date, db=None):
    """Mark each planned trip of `date` seen (most of its stops recorded), partly seen, or no sign. Done once, when the day is over."""
    db = db or conn()
    if db.execute("SELECT 1 FROM meta WHERE k=?", ("closed:" + date,)).fetchone(): return 0
    runs = {}
    for r in db.execute("SELECT route, origin, aimed, (SELECT COUNT(*) FROM stop_times s WHERE s.aimed=runs.aimed AND s.route=runs.route AND s.origin=runs.origin AND s.vehicle=runs.vehicle) FROM runs WHERE service_date=?", (date,)):
        runs.setdefault((r[0], r[1]), []).append((r[2], r[3]))
    n = 0
    for route, origin, planned, stops in db.execute("SELECT route, origin, planned, stops FROM trips WHERE service_date=?", (date,)).fetchall():
        best = max((c for a, c in runs.get((route, origin), ()) if abs(a - planned) <= 150), default=None)
        st = "none" if best is None else ("seen" if best >= max(1, stops * 0.6) else "partly")
        db.execute("UPDATE trips SET status=? WHERE service_date=? AND route=? AND origin=? AND planned=?", (st, date, route, origin, planned)); n += 1
    db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", ("closed:" + date, str(n))); db.commit()
    return n


def gap(started, ended, why, db=None):
    db = db or conn(); db.execute("INSERT INTO gaps VALUES(?,?,?)", (int(started), int(ended), why)); db.commit()


def prune(now, db=None):
    db = db or conn()
    ST["pruned"] += db.execute("DELETE FROM positions WHERE ts<?", (now - KEEP_POSITIONS,)).rowcount
    for k in [k for k, v in STATE.items() if now - v["t"] > 3600]: STATE.pop(k, None)
    db.commit()


# ---------- the loop ----------
def poll_once(now=None):
    now = int(now or time.time())
    d = DEP["tt"]()
    if not d: raise RuntimeError("no timetable loaded")
    boxes = tiles(DEP["boxes"]())
    if not boxes: raise RuntimeError("no map areas downloaded")
    mt = DEP["lib"].TT.mtime; ST["tiles"] = len(boxes)
    seen = {}
    for bx in boxes:
        for b in fetch(bx): seen[(b["id"], b["line"], b["origin"], b["aimed"])] = b    # a bus on a tile edge can come twice
    db = conn(); register_day(d, db)
    process(list(seen.values()), now, d, mt, db); db.commit()
    ST["last_poll"] = now; ST["polls"] += 1


def loop():
    ST["started"] = int(time.time()); last_prune = 0; last_close = ""
    while True:
        try:
            if ST["on"] and DEP["key"]:
                ST["running"] = True
                try:
                    poll_once(); now = int(time.time())
                    if ST["down_since"]:
                        gap(ST["down_since"], now, "feed or recorder was down: " + ST["error"][:80]); ST["down_since"] = 0
                    ST["error"] = ""
                    if now - last_prune > 3600: prune(now); last_prune = now
                    lt = datetime.datetime.now(DEP["lib"].LON)
                    if lt.hour >= 4:
                        y = (lt - datetime.timedelta(days=1)).strftime("%Y-%m-%d")
                        if last_close != y:
                            close_day(y); last_close = y
                            try: backup()
                            except Exception as e: DEP["log"]("history backup:", repr(e)[:120])
                except Exception as e:
                    ST["errors"] += 1; ST["error"] = repr(e)[:200]
                    if not ST["down_since"]: ST["down_since"] = ST["last_poll"] or int(time.time())
                    DEP["log"]("history recorder:", ST["error"])
            else:
                if ST["running"] and ST["last_poll"]: gap(ST["last_poll"], int(time.time()), "switched off" if not ST["on"] else "no BODS key")
                ST["running"] = False
        except Exception as e: DEP["log"]("history recorder loop:", repr(e)[:150])
        time.sleep(POLL)


# ---------- what the admin page shows ----------
def status():
    out = {"on": ST["on"], "key": bool(DEP["key"]), "running": ST["running"], "last_poll": ST["last_poll"], "last_bus": ST["last_bus"], "polls": ST["polls"],
           "errors": ST["errors"], "error": ST["error"], "tiles": ST["tiles"], "poll_seconds": POLL}
    try: size = os.path.getsize(dbpath())
    except OSError: size = 0
    out["file_bytes"] = size
    if not size: out.update(rows=0, runs=0, days=[], routes=[], hours=[], gaps=[], matched_share=None); return out
    try:
        db = sqlite3.connect(dbpath(), timeout=10)
        q = lambda s, a=(): db.execute(s, a).fetchall()
        out["rows"] = q("SELECT COUNT(*) FROM stop_times")[0][0]; out["runs"] = q("SELECT COUNT(*) FROM runs")[0][0]
        out["days"] = [{"date": r[0], "rows": r[1]} for r in q("SELECT service_date, COUNT(*) FROM stop_times GROUP BY service_date ORDER BY service_date DESC LIMIT 14")][::-1]
        # match rate since the recorder started, this process only (a restart resets it): matched buses against all buses seen
        tot = ST["matched"] + ST["unmatched"]; out["matched_share"] = round(ST["matched"] / tot, 3) if tot else None
        out["matched"], out["unmatched"] = ST["matched"], ST["unmatched"]
        # planned trips by status for the latest closed day, and per route recorded time rows
        cl = q("SELECT MAX(substr(k,8)) FROM meta WHERE k LIKE 'closed:%'")[0][0]
        out["closed_day"] = cl
        if cl:
            out["day_status"] = {r[0]: r[1] for r in q("SELECT status, COUNT(*) FROM trips WHERE service_date=? GROUP BY status", (cl,))}
            out["routes"] = [{"route": r[0], "trips": r[1], "seen": r[2], "partly": r[3], "none": r[4]} for r in q(
                "SELECT route, COUNT(*), SUM(status='seen'), SUM(status='partly'), SUM(status='none') FROM trips WHERE service_date=? GROUP BY route ORDER BY SUM(status='none')*1.0/COUNT(*) DESC, COUNT(*) DESC LIMIT 40", (cl,))]
        else: out["routes"] = []
        since = int(time.time()) - 24 * 3600
        out["hours"] = [{"h": r[0], "rows": r[1]} for r in q("SELECT (actual-?)/3600, COUNT(*) FROM stop_times WHERE actual>=? GROUP BY 1 ORDER BY 1", (since, since))]
        out["gaps"] = [{"from": r[0], "to": r[1], "why": r[2]} for r in q("SELECT started, ended, why FROM gaps ORDER BY started DESC LIMIT 10")]
        out["positions"] = q("SELECT COUNT(*) FROM positions")[0][0]
        db.close()
    except sqlite3.Error as e: out["error_db"] = repr(e)[:120]
    return out


def backup():
    """A safe copy for Borg to pick up (copying the live file mid-write can give a broken copy). Uses SQLite's own backup, once a night."""
    if not os.path.exists(dbpath()): return False
    dst = os.path.join(hdir(), "history-backup.sqlite"); tmp = dst + ".tmp"
    src = sqlite3.connect(dbpath(), timeout=30); out = sqlite3.connect(tmp)
    try: src.backup(out)
    finally: out.close(); src.close()
    os.replace(tmp, dst)
    return True
