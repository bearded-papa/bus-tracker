"""The lateness recorder: a quiet background job that saves how late each bus ran.

Every POLL seconds it asks BODS for the live buses in the downloaded map areas, matches each bus to its timetable trip, works out
where along the trip it is, and when it passes a stop saves one row (planned time, actual time, how far apart the two positions
used were). It keeps its own SQLite file (DATA/history/history.sqlite) so a fault here cannot touch alerts or saved data.

The recorder never judges: a bus it did not see is "no sign of it", never "did not run" (its tracker may have failed).
Times it could not have seen (the recorder or the feed was down) are written to the gaps table so they can be left out of any figures.

server.py hands in what it already knows (timetable, locate, parse_time...) through init(), so this file has no import of server.py.
"""
import csv, datetime, io, json, math, os, shutil, sqlite3, threading, time, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
import histarchive, histproof, histflush      # these import this module back, so they only use it inside functions

POLL = int(os.environ.get("HISTORY_SECONDS", "30"))
KEEP_POSITIONS = 48 * 3600          # raw positions kept this long, to check a doubtful time against what the feed said
MAX_GAP = 600                       # seconds: two sightings further apart than this are not joined into a passing time
STALE = 1800                        # seconds with no bus saved before admins are told
ON_TIME = (-60, 300)                # seconds: from a minute early to five minutes late counts as on time (the usual UK measure)
LOW_DISK = (1 << 30, 0.10)          # admins are told when less than 1 GB or 10% of the disk is free
DAYFIX = 43200                      # seconds: a planned start more than this from the time the bus was recorded has the wrong date in the feed, so whole days are added or taken off
REFKEYS = ("DatedVehicleJourneyRef", "VehicleJourneyRef", "BlockRef", "DirectionRef", "DestinationRef", "DestinationName", "OriginName", "DestinationAimedArrivalTime", "DataFrameRef")   # what else the feed says about a run, kept as it was sent
ODD_ROWS, ODD_SHARE = 50, 0.2          # a company with this many suspect stop times in 24 hours, and this share of its times, gets a message to admins
ODD_MIN_TIMES, ODD_MIN_BUSES = 500, 5      # ...but only for a company with at least this many saved stop times and buses in those 24 hours: two odd runs of a small company are not a feed problem


def odd_company(n, bad, buses):
    """True when a company's last 24 hours look wrong enough to tell admins: enough suspect times, a big share of them, and a big enough sample."""
    return bool(bad >= ODD_ROWS and bad >= ODD_SHARE * n and n >= ODD_MIN_TIMES and buses >= ODD_MIN_BUSES)

REFIT = 2700                        # seconds: a new run whose first position is this far from its matched trip's schedule is tried against the route's other trips from the same first stop
JUMP = 300                          # seconds of slack, on top of twice the time between two checks, before a leap along the trip counts as a bad position
MAX_OFF = 300                       # metres: a bus further than this from its trip's line is not on it
SUSPECT = (-900, 3600)                # seconds: a stop time more than 15 min early or an hour late is almost surely a bad match, so it is kept but left out of the averages and listed on its own
TILE = (0.6, 0.4)                   # largest request box, degrees (lon, lat); bigger areas are cut into tiles
DEP = {"lib": None, "key": "", "log": print, "data": "/data", "boxes": lambda: [], "tt": lambda: None}
LOCK = threading.Lock()
ST = {"on": True, "running": False, "last_poll": 0, "last_bus": 0, "polls": 0, "errors": 0, "error": "", "buses": 0, "matched": 0, "unmatched": 0,
      "no_operator": 0, "stale_told": 0, "disk_told": "", "daily_told": "", "notes": {"stale": True, "daily": True}, "since": 0, "stages_told": [], "unm": {}, "live": {}, "rows": 0, "tiles": 0, "pruned": 0, "down_since": 0, "started": 0}
SHIFT = {}          # operator -> seconds to add to the planned start the feed gives (a feed whose planned times run an hour out; learned from the buses, see _learn)
EVID = {}           # operator -> counts of new runs that fit the timetable as given, only with the hour added, or neither
STATE = {}          # (vehicle, route, origin, aimed epoch) -> last sighting of that run
IDX = {"mt": None, "by": {}, "ids": frozenset(), "trips": None}     # timetable index: (route lower, origin) -> [(start secs, trip index)]
_db = {"c": None}


# ---------- settings and file ----------
# ---------- the bus record switch ----------
# The whole bus record (recorder, nightly archive, proof, Admin pages) can be switched off with BUS_RECORD=0 on the API container. ENABLED is set once at
# start by server.py from switch_info(); tests leave it on. Order: BUS_RECORD (1 or 0), then "on if this server already has a record" (so a redeploy can
# never silently stop an existing recorder), otherwise off.
ENABLED = True


def switch_info(data):
    env = (os.environ.get("BUS_RECORD") or "").strip().lower()
    existing = os.path.exists(os.path.join(data, "history", "history.sqlite"))
    if env in ("1", "true", "yes", "on"): on, src = True, "env"
    elif env in ("0", "false", "no", "off"): on, src = False, "env"
    elif existing: on, src = True, "existing"
    else: on, src = False, "default"
    return {"on": on, "source": src, "existing": existing}


def hdir(): return os.path.join(DEP["data"], "history")
def dbpath(): return os.path.join(hdir(), "history.sqlite")
def cfgpath(): return os.path.join(hdir(), "config.json")


def init(data, key, log, boxes, timetable, lib):
    """lib: the bits of server.py needed to follow a bus along a trip: TT, parse_time, uk_secs, locate, LON."""
    DEP.update(data=data, key=key, log=log, boxes=boxes, tt=timetable, lib=lib)
    try:
        with open(cfgpath()) as f: c = json.load(f)
        ST["since"] = int(c.get("since") or 0); ST["stages_told"] = [int(x) for x in c.get("stages_told") or []]
        ST["daily_told"] = str(c.get("daily_told") or "")   # kept across restarts: the daily summary must not be sent again each time the stack is redeployed
        SHIFT.update({str(k): int(v) for k, v in (c.get("shift") or {}).items()})
        ST["on"] = bool(c.get("on", True)); ST["notes"] = {"stale": bool(c.get("stale", True)), "daily": bool(c.get("daily", True))}
    except (OSError, ValueError): ST["on"] = True


# The data-gathering plan: three check-ins counted from the first saved bus. Each one has a short "what to do" and a message to every admin when it arrives.
STAGES = [
    (1, "Day 1 check", "Open Admin > Bus history. Recording should be green, stop times saved should climb each hour, and 'matched to a timetable trip' should be 70% or more. Tell Build what looks wrong."),
    (7, "Week 1 check", "Look at Planned trips by route for routes with mostly 'no sign', and at the bus company table for odd or missing companies. Send Build the routes that look wrong so matching can be fixed."),
    (14, "Week 2 decision", "Enough data to decide. Ask Build to start the picked extras (coloured route coverage map, lateness range chart) and say which parked ideas you want: route reliability badge, 'usually late here' on stop sheets, set-off nudges, weekly summary."),
]


def save_cfg():
    os.makedirs(hdir(), exist_ok=True)
    tmp = cfgpath() + ".tmp"
    with open(tmp, "w") as f: json.dump({"on": ST["on"], **ST["notes"], "since": ST["since"], "stages_told": ST["stages_told"], "daily_told": ST["daily_told"], "shift": SHIFT}, f)
    os.replace(tmp, cfgpath())


def plan(now=None):
    """The countdown: when the first bus was saved and, for each check-in, when it is due and whether admins have been told."""
    now = int(now or time.time())
    if not ST["since"]: return {"since": 0, "stages": [{"days": d, "title": t, "todo": w, "due": 0, "told": False} for d, t, w in STAGES]}
    return {"since": ST["since"], "now": now, "stages": [{"days": d, "title": t, "todo": w, "due": ST["since"] + d * 86400, "told": d in ST["stages_told"]} for d, t, w in STAGES]}


def check_stages(now):
    """Message every admin once when a check-in comes due. Never blocks the recorder."""
    if not ST["since"]: return
    for d, t, w in STAGES:
        if now >= ST["since"] + d * 86400 and d not in ST["stages_told"]:
            ST["stages_told"].append(d); save_cfg(); tell("Bus history: " + t, w + " (The plan is on Admin > Bus history.)")


def set_on(on, stale=None, daily=None):
    """The admin switches: recording on/off, and the two messages (stale recorder / disk space, daily summary). None leaves a switch as it was."""
    if on is not None: ST["on"] = bool(on)
    if stale is not None: ST["notes"]["stale"] = bool(stale)
    if daily is not None: ST["notes"]["daily"] = bool(daily)
    save_cfg()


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
        CREATE TABLE IF NOT EXISTS feed_refs(aimed INTEGER, route TEXT, origin TEXT, vehicle TEXT, first_rec INTEGER, raw_aimed TEXT, matched INTEGER, refs TEXT, PRIMARY KEY(aimed, route, origin, vehicle));
        CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);""")
        histproof.schema(c); histflush.schema(c); _db["c"] = c
        try: histproof.record_method(c)
        except sqlite3.Error as e: DEP["log"]("method log:", repr(e)[:100])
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
                        "time": f.get("RecordedAtTime", ""), "ref": {k: f[k] for k in REFKEYS if f.get(k)}})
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
    _remap_state(IDX["trips"], d["trips"], by)
    IDX["mt"], IDX["by"], IDX["ids"], IDX["trips"] = mt, by, frozenset([str(x[0]) for x in d["stops"]] + [str(k[1]) for k in by]), d["trips"]
    return by


def _remap_state(old, new, by):
    """STATE remembers each running bus's trip as a position in the timetable's trip list. When a different timetable file is loaded (at midnight) those positions mean other trips,
    or none at all (that was an IndexError that stopped the recorder for nearly an hour, and wrong trips behind some of the suspect times). Point each remembered run at the same
    trip in the new file (same route and first stop, same start time, or the same time on the other side of midnight), and forget the run if it is not there: it is matched again next check."""
    if not STATE: return
    for key in list(STATE):
        v = STATE[key]
        if v.get("ti") is None: continue
        try: t = old[v["ti"]] if old else None
        except IndexError: t = None
        ni = None
        if t is not None:
            for start, i in by.get((str(t[0]).lower(), t[3]), ()):
                if start in (t[4], t[4] - 86400, t[4] + 86400): ni = i; break
        if ni is None: STATE.pop(key, None)
        else: v["ti"] = ni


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


def _learn(d, by, b, a_secs, ref, loc, L):
    """Some feeds give a planned start an hour out (route 471 and 163: every bus an hour or more late from its first stop, yet the timetable has a trip starting two minutes before the bus really left).
    For each new run that looks an hour late, check whether the trip an hour later fits the bus instead; when most of a company's new runs only fit with the hour added, add it from then on.
    Returns True when the correction has just been switched on."""
    op = b["op"] or "?"; e = EVID.setdefault(op, {"ok": 0, "shift": 0, "other": 0}); late = ref - loc[2]
    if late <= 2700:
        if late >= -900: e["ok"] += 1
        return False
    ti = match(d, by, b, a_secs + 3600)
    l2 = L.locate(d, d["trips"][ti], b, ref) if ti is not None else None
    if l2 is not None and l2[0] <= MAX_OFF and abs(ref - l2[2]) <= 1800: e["shift"] += 1
    else: e["other"] += 1
    if e["shift"] >= 8 and e["shift"] >= 4 * e["ok"] and op not in SHIFT and op != "?":
        SHIFT[op] = 3600; save_cfg(); histproof.log_shift(op, e)
        DEP["log"]("history: %s planned times look an hour out (%s), adding an hour" % (op, e)); return True
    return False


def refit(d, by, b, ref, L, ti):
    """A bus whose first sighting is far out from the trip it was matched to (the feed's planned start is stale or on the wrong journey: route 477 sent 24 Dec 10:16 on 29 Dec while the bus ran the 11:16).
    Looks at the other trips of the same route from the same first stop and returns (trip index, location) of the one the bus's position and clock time fit best, within 10 minutes, or None."""
    best = None
    for start, i in by.get((b["line"].lower(), b["origin"]), ()):
        if i == ti: continue
        op = d["trips"][i][2]
        if op and b["op"] and op != b["op"]: continue
        l2 = L.locate(d, d["trips"][i], b, ref)
        if l2 is None or l2[0] > MAX_OFF: continue
        off = abs(ref - l2[2])
        if off <= 600 and (best is None or off < best[0]): best = (off, i, l2)
    return (best[1], best[2]) if best else None


def _keep_refs(db, b, route, aimed_ep, rec_ep, matched):
    """What the feed said about a new run besides the position, exactly as sent (the planned start as text, the journey and block references, where it is going), once per run.
    Nothing here decides anything yet: it is kept so the references can be compared with the timetable's trips before any matching rule uses them."""
    db.execute("INSERT OR IGNORE INTO feed_refs VALUES(?,?,?,?,?,?,?,?)", (aimed_ep, route, b["origin"], b["id"], rec_ep, b.get("aimed", ""), 1 if matched else 0, json.dumps(b.get("ref") or {}, ensure_ascii=False)))


def why_unmatched(d, by, bus, aimed_secs):
    """Why no trip matched, in the order the rule checks it: 'area' (the bus starts outside the downloaded areas), 'line' (no trip of that route number in the timetable), 'start' (the route is there but no trip
    starts at the bus's first stop), 'time' (a trip starts there but not within two minutes of the planned time), 'operator' (the time fits but another company runs it)."""
    ln = bus["line"].lower()
    if bus["origin"] and IDX["ids"] and bus["origin"] not in IDX["ids"]: return "area"      # it starts at a stop outside the downloaded areas, which a trip cut at the area edge cannot match
    if not any(k[0] == ln for k in by): return "line"
    c = by.get((ln, bus["origin"]))
    if not c: return "start"
    if not any(min(abs(s - aimed_secs) for s in (st, st + 86400, st - 86400)) <= 120 for st, _ in c): return "time"
    return "operator"


# ---------- one poll ----------
def process(buses, now, d, mt, db=None):
    """Handle one batch of live buses. Returns the number of stop-time rows saved. Everything the timetable and the maths need comes through DEP['lib']."""
    L = DEP["lib"]; db = db or conn(); by = _index(d, mt); saved = 0; LON = L.LON
    stops = d["stops"]
    for b in buses:
        if not b["aimed"] or not b["time"]: continue
        a = L.parse_time(b["aimed"]); rec = L.parse_time(b["time"])
        if not a or not rec: continue
        sh = SHIFT.get(b["op"] or "?", 0); aimed_ep, rec_ep = int(a.timestamp()) + sh, int(rec.timestamp())
        if abs(rec_ep - aimed_ep) > DAYFIX:      # route 34 gave every stop exactly a day late: the feed's planned start carried yesterday's date. The time of day is right, so only the date is moved.
            aimed_ep += 86400 * round((rec_ep - aimed_ep) / 86400); ST["day_fixed"] = ST.get("day_fixed", 0) + 1
        ST["buses"] += 1; ST["last_bus"] = max(ST["last_bus"], rec_ep)
        lv = ST["live"].setdefault(b["op"] or "?", {})      # which line names the feed uses, per company, for the zero-seen diagnostics
        if b["line"] in lv or len(lv) < 80: lv[b["line"]] = lv.get(b["line"], 0) + 1
        if rec_ep < now - 1800: continue                      # a stale record the feed has not refreshed: ignore it
        key = (b["id"], b["line"].lower(), b["origin"], aimed_ep)
        prev = STATE.get(key)
        if prev and prev["rec"] == rec_ep: continue            # the same position again
        db.execute("INSERT INTO positions VALUES(?,?,?,?,?,?)", (now, b["id"], b["line"], b["lat"], b["lon"], rec_ep))
        ti = prev["ti"] if prev else match(d, by, b, L.uk_secs(a) + sh)
        if ti is None:
            if not prev:   # once per run, like the matched count, so the share is fair (a bus that never matches is seen on every check)
                ST["unmatched"] += 1; histproof.bump(a.astimezone(LON).strftime("%Y-%m-%d"), "unmatched"); u = ST["unm"].setdefault(b["line"], {"n": 0, "op": b["op"], "origin": b["origin"], "why": {}}); u["n"] += 1; u["op"], u["origin"] = b["op"], b["origin"]
                w = why_unmatched(d, by, b, L.uk_secs(a) + sh); u.setdefault("why", {})[w] = u["why"].get(w, 0) + 1
                if w == "area": ST["outside"] = ST.get("outside", 0) + 1; histproof.bump(a.astimezone(LON).strftime("%Y-%m-%d"), "outside")
                if len(ST["unm"]) > 300: ST["unm"].pop(next(iter(ST["unm"])))
            if not prev: _keep_refs(db, b, b["line"], aimed_ep, rec_ep, False)
            STATE[key] = {"rec": rec_ep, "ti": None, "k": None, "t": rec_ep}; continue
        trip = d["trips"][ti]
        if not prev: ST["matched"] += 1; histproof.bump(a.astimezone(LON).strftime("%Y-%m-%d"), "matched")
        if not prev and not (trip[2] and b["op"]): ST["no_operator"] += 1   # one side gave no operator, so it could not be checked
        ref = L.uk_secs(rec)
        loc = L.locate(d, trip, b, ref)
        adj = prev.get("adj", 0) if prev else 0
        if not prev and not sh and loc is not None and loc[0] <= MAX_OFF: _learn(d, by, b, L.uk_secs(a), ref, loc, L)
        if not prev and loc is not None and loc[0] <= MAX_OFF and abs(ref - loc[2]) > REFIT:
            r = refit(d, by, b, ref, L, ti)
            if r and abs(d["trips"][r[0]][4] - trip[4]) < DAYFIX:     # the bus fits another trip of its route: use that one for this run only (its planned times are that trip's own)
                adj = d["trips"][r[0]][4] - trip[4]; ti = r[0]; trip = d["trips"][ti]; loc = r[1]; ST["refit"] = ST.get("refit", 0) + 1
        run_aimed = aimed_ep + adj      # the planned start of the trip the run is saved under (the feed's own when no refit was needed)
        sdate = datetime.datetime.fromtimestamp(run_aimed, LON).strftime("%Y-%m-%d")
        if not prev: _keep_refs(db, b, trip[0], run_aimed, rec_ep, True)
        if not prev:
            db.execute("INSERT OR IGNORE INTO runs VALUES(?,?,?,?,?,?,?,?,?)", (sdate, trip[0], trip[2] or b["op"], b["origin"], run_aimed, b["id"], rec_ep, rec_ep, 0))
        db.execute("UPDATE runs SET last_seen=?, samples=samples+1 WHERE aimed=? AND route=? AND origin=? AND vehicle=?", (rec_ep, run_aimed, trip[0], b["origin"], b["id"]))
        if loc is None or loc[0] > MAX_OFF:
            STATE[key] = {"rec": rec_ep, "ti": ti, "k": None, "t": rec_ep, "adj": adj}; continue
        k = loc[1]
        if prev and prev["k"] is not None and prev.get("s") is not None and 0 < rec_ep - prev["t"] <= MAX_GAP and loc[2] - prev["s"] > 2 * (rec_ep - prev["t"]) + JUMP:
            # The position along the trip leapt further in one check than the timetable lets a bus travel in that time (a whole run was stamped within a minute on some routes).
            # Record nothing and take this check as the new starting point, so the stops after it are timed from sightings that make sense.
            STATE[key] = {"rec": rec_ep, "ti": ti, "k": k, "t": rec_ep, "s": loc[2], "adj": adj}; ST["jumps"] = ST.get("jumps", 0) + 1; continue
        if prev and prev["k"] is not None and 0 < rec_ep - prev["t"] <= MAX_GAP and k >= prev["k"] - 0.05:
            k0, t0, gap = prev["k"], prev["t"], rec_ep - prev["t"]; idx = trip[5]; tm = trip[6]
            todo = []
            if k0 <= 0.02 < k: todo.append((0, rec_ep, "left"))   # waited at the first stop: the time it moved off is when it left
            for s in range(1, len(idx)):
                if k0 < s <= k and k > k0: todo.append((s, round(t0 + (rec_ep - t0) * (s - k0) / (k - k0)), "passed"))
            for s, actual, kind in todo:
                planned = run_aimed + (tm[s] - trip[4])
                db.execute("INSERT OR IGNORE INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                           (sdate, trip[0], trip[2] or b["op"], b["origin"], run_aimed, b["id"], s, stops[idx[s]][0], planned, actual, gap, kind)); saved += 1
        STATE[key] = {"rec": rec_ep, "ti": ti, "k": k, "t": rec_ep, "s": loc[2], "adj": adj}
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
    """Deletes raw positions older than KEEP_POSITIONS, but only those the nightly archive has copied and confirmed (histarchive.archived_to): until then they stay."""
    db = db or conn()
    import histarchive
    r = db.execute("SELECT v FROM meta WHERE k='archived_to'").fetchone()
    limit = min(now - KEEP_POSITIONS, int(r[0]) if r and str(r[0]).isdigit() else 0) if histarchive.ENABLED else now - KEEP_POSITIONS
    ST["pruned"] += db.execute("DELETE FROM positions WHERE ts<=?", (limit,)).rowcount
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
    failed = 0; last = None
    for bx in boxes:
        for attempt in (1, 2):      # one slow answer from the feed should not lose the whole check: try again once, then skip that box
            try:
                for b in fetch(bx): seen[(b["id"], b["line"], b["origin"], b["aimed"])] = b    # a bus on a tile edge can come twice
                break
            except Exception as e:
                last = e
                if attempt == 2: failed += 1; ST["box_errors"] = ST.get("box_errors", 0) + 1
    if failed == len(boxes) and boxes: raise last      # every box failed: the feed is really down
    db = conn(); register_day(d, db)
    process(list(seen.values()), now, d, mt, db)
    try: histproof.flush_daily(db); histproof.timetable_seen(d, mt, db)
    except sqlite3.Error as e: DEP["log"]("history proof:", repr(e)[:100])
    db.commit()
    ST["last_poll"] = now; ST["polls"] += 1
    if not ST["since"] and ST["last_bus"]:   # the countdown starts when the first bus was seen (from the file, if the recorder ran before this version)
        first = db.execute("SELECT MIN(first_seen) FROM runs").fetchone()[0]
        ST["since"] = int(first or now); save_cfg()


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
                    watch(now)
                    lt = datetime.datetime.now(DEP["lib"].LON)
                    try: histarchive.nightly(lt)       # the nightly archive and checked snapshots, in their own thread
                    except Exception as e: DEP["log"]("bus archive start:", repr(e)[:120])
                    if lt.hour >= 4:
                        y = (lt - datetime.timedelta(days=1)).strftime("%Y-%m-%d")
                        if last_close != y:
                            close_day(y); last_close = y; daily_summary(y)
                            try: histproof.nightly(y)
                            except Exception as e: DEP["log"]("history day hash:", repr(e)[:120])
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
        try: watch(int(time.time()))     # also while the feed is failing: that is when "no bus for 30 minutes" matters most
        except Exception as e: DEP["log"]("history watch:", repr(e)[:120])
        time.sleep(POLL)


# ---------- messages to admins ----------
def tell(title, text):
    """One message for every admin, through server.py's tell_admins. A failure here never stops the recorder."""
    try: DEP["lib"].tell_admins(title, text)
    except Exception as e: DEP["log"]("history message:", repr(e)[:120])


def disk():
    try: u = shutil.disk_usage(DEP["data"]); return {"free": u.free, "total": u.total, "low": u.free < LOW_DISK[0] or u.free < u.total * LOW_DISK[1]}
    except OSError: return None


def watch(now):
    """Tell admins (once per problem) when the recorder has saved no bus for STALE seconds, or when the disk is nearly full (at most once a day).
    Also sends the check-in messages of the data-gathering plan when they come due."""
    check_stages(now)
    if not ST["notes"]["stale"] or not DEP["key"]: return
    archive_watch(now); feed_watch(now)
    if ST["on"] and ST["started"] and now - max(ST["last_bus"], ST["started"]) > STALE:
        if not ST["stale_told"]:
            ST["stale_told"] = now
            tell("Bus recorder has gone quiet", "No bus has been recorded for %d minutes. Check Admin, Bus history%s." % (STALE // 60, (": " + ST["error"]) if ST["error"] else ""))
    elif ST["stale_told"] and now - ST["last_bus"] < 300: ST["stale_told"] = 0   # buses are coming in again: ready to tell once more
    dk, today = disk(), datetime.date.fromtimestamp(now).isoformat()
    if dk and dk["low"] and ST["disk_told"] != today:
        ST["disk_told"] = today
        tell("Server disk is nearly full", "Only %.1f GB is free, and the bus history file keeps growing. Make space or switch recording off in Admin, Bus history." % (dk["free"] / 1e9))


def feed_watch(now):
    """Once an hour, off the recorder's thread: tell admins (once a day per company) when a company has a lot of suspect stop times in the last 24 hours, which is how a feed quirk
    like the hour-out planned starts shows up. The counts of ignored leaps and corrected dates are on Bus history."""
    if now - ST.get("odd_at", 0) < 3600: return
    ST["odd_at"] = now; today = datetime.date.fromtimestamp(now).isoformat()
    def work():
        try:
            db = sqlite3.connect("file:%s?mode=ro" % dbpath(), uri=True, timeout=10)
            try: rows = db.execute("SELECT operator, COUNT(*), SUM(NOT actual-planned BETWEEN ? AND ?), COUNT(DISTINCT vehicle) FROM stop_times WHERE actual>=? GROUP BY operator", (SUSPECT[0], SUSPECT[1], now - 86400)).fetchall()
            finally: db.close()
            for op, n, bad, buses in rows:
                bad = bad or 0; key = today + " " + (op or "?")
                if odd_company(n, bad or 0, buses or 0) and key not in ST.setdefault("odd_told", set()):
                    ST["odd_told"].add(key)
                    tell("Bus times from %s look wrong" % (op or "one company"), "%d of %d stop times from %s in the last 24 hours are more than an hour late or 15 minutes early. That is usually the feed giving odd planned times, not real lateness. Open Admin, Bus history, Suspect times, and tap Show an example run." % (bad, n, op or "this company"))
        except Exception as e: DEP["log"]("feed watch:", repr(e)[:120])
    threading.Thread(target=work, daemon=True).start()


def archive_watch(now):
    """Two more admin messages, each at most once a day: the other machine has stopped fetching the archive, or the archive will fill the disk within 30 days."""
    try: a = histarchive.status(now)
    except Exception: return
    today = datetime.date.fromtimestamp(now).isoformat()
    if a["files"] and ST.get("fetch_told") != today and (a["fetch_state"] == "red" or (a["fetch_state"] == "never" and a["days_held"] >= 3)):
        ST["fetch_told"] = today
        tell("Bus archive not copied off this server", "No good copy of the bus archive has been made %s. Check the copy to the drive on this server, or that the other machine is on and its copy job runs. See Admin, Data archive." % ("for days" if a["fetch_state"] == "red" else "yet"))
    dk = disk()
    if dk and a["growth"] and a["growth"] > 0 and ST.get("forecast_told") != today and dk["free"] / a["growth"] < 30:
        ST["forecast_told"] = today
        tell("Bus archive will fill the disk", "At about %.0f MB a day the bus archive will use the remaining %.1f GB of disk in %d days. Make space or move older months off this server. See Admin, Data archive." % (a["growth"] / 1e6, dk["free"] / 1e9, dk["free"] // a["growth"]))


def daily_summary(date, db=None):
    """One message each morning about the day just closed: trips seen, how many buses were on time, the worst route. Once per day."""
    if not ST["notes"]["daily"] or ST["daily_told"] == date: return False
    ST["daily_told"] = date; db = db or conn()
    try: save_cfg()
    except OSError: pass
    st = {r[0]: r[1] for r in db.execute("SELECT status, COUNT(*) FROM trips WHERE service_date=? GROUP BY status", (date,))}
    tot = sum(st.values())
    if not tot: return False
    ot = db.execute("SELECT COUNT(*), SUM(actual-planned BETWEEN ? AND ?) FROM stop_times WHERE service_date=?", (ON_TIME[0], ON_TIME[1], date)).fetchone()
    worst = db.execute("SELECT route, AVG(actual-planned), COUNT(*) FROM stop_times WHERE service_date=? GROUP BY route HAVING COUNT(*)>=30 ORDER BY AVG(actual-planned) DESC LIMIT 1", (date,)).fetchone()
    t = "%s: %d of %d planned trips seen (%d%%)." % (date, st.get("seen", 0), tot, round(100 * st.get("seen", 0) / tot))
    if ot and ot[0]: t += " %d%% of recorded stop times were on time (%d stop times)." % (round(100 * (ot[1] or 0) / ot[0]), ot[0])
    if worst: t += " Latest on average: route %s, %.1f min." % (worst[0], worst[1] / 60)
    tell("Bus history, yesterday", t); return True


# ---------- CSV download ----------
def export_csv(days):
    """The saved stop times of the last `days` days (1 to 7) as CSV text. late_seconds is actual minus planned."""
    days = max(1, min(7, int(days or 1))); since = int(time.time()) - days * 86400
    out = io.StringIO(); w = csv.writer(out)
    w.writerow(["service_date", "route", "operator", "origin", "vehicle", "stop_id", "planned_utc", "actual_utc", "late_seconds", "kind", "gap_seconds", "method"])
    if os.path.exists(dbpath()):
        db = sqlite3.connect(dbpath(), timeout=10)
        for r in db.execute("SELECT service_date, route, operator, origin, vehicle, stop, planned, actual, actual-planned, kind, gap FROM stop_times WHERE actual>=? ORDER BY actual", (since,)).fetchall():
            w.writerow((*r, histproof.method_at(db, r[7])))
        db.close()
    return out.getvalue()


def brief():
    """A few fields for the Status page: is the recorder doing its job."""
    if not ENABLED: return {"off": True, "on": False, "key": False}
    now = int(time.time()); dk = disk()
    quiet = bool(ST["on"] and DEP["key"] and ST["started"] and now - max(ST["last_bus"], ST["started"]) > STALE)
    tot = ST["matched"] + ST["unmatched"]
    return {"on": ST["on"], "key": bool(DEP["key"]), "running": ST["running"], "last_bus": ST["last_bus"], "error": ST["error"][:120], "quiet": quiet,
            "matched_share": round(ST["matched"] / tot, 3) if tot else None, "disk_low": bool(dk and dk["low"])}


# ---------- what the admin page shows ----------
def suspect_days(db, days=10):
    """Per service day: stop times saved, how many are suspect, and the three routes with the highest suspect share (routes with at least 30 times that day)."""
    lo, hi = SUSPECT
    rows = db.execute("SELECT service_date, COUNT(*), SUM(NOT actual-planned BETWEEN ? AND ?) FROM stop_times GROUP BY service_date ORDER BY service_date DESC LIMIT ?", (lo, hi, days)).fetchall()
    out = []
    for d, n, k in sorted(rows):
        rts = db.execute("SELECT route, COUNT(*), SUM(NOT actual-planned BETWEEN ? AND ?) FROM stop_times WHERE service_date=? GROUP BY route HAVING COUNT(*)>=30", (lo, hi, d)).fetchall()
        worst = sorted(((r[2] or 0) / r[1], r[0], r[1]) for r in rts if (r[2] or 0))[::-1][:3]
        out.append({"date": d, "rows": n, "suspect": k or 0, "share": round((k or 0) / n, 4) if n else None,
                    "worst": [{"route": w[1], "share": round(w[0], 3), "rows": w[2]} for w in worst]})
    return out


def check_report(h, now=None):
    """Plain text a person (or their own Claude) can use to check the recorder: versions, match rates, suspect times per day, gaps, copies.
    Built only from the figures the Bus history page already shows (no bus positions, no names). `h` is the status dict."""
    now = now or time.time()
    stamp = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC") if t else "never"
    pct = lambda x: ("%d%%" % round(x * 100)) if x is not None else "n/a"
    L = ["BUS HISTORY CHECK REPORT", "Made: " + stamp(now), ""]
    L.append("Recording: %s, last check %s, newest bus record %s" % ("on" if h.get("on") else "off", stamp(h.get("last_poll")), stamp(h.get("last_bus"))))
    L.append("Polls since the server started: %s, errors: %s" % (h.get("polls"), h.get("errors")))
    L.append("Saved: %s stop times, %s runs" % (h.get("rows"), h.get("runs")))
    fc = h.get("feedcounts") or {}
    if fc: L.append("Since the server started: " + ", ".join("%s %s" % (k, v) for k, v in sorted(fc.items())))
    L.append("Matched, buses starting inside the map area: %s (outside the area: %s)" % (pct(h.get("matched_share_inside")), h.get("outside")))
    L.append("Matched to a timetable trip: %s (%s matched, %s not, since the server started)" % (pct(h.get("matched_share")), h.get("matched"), h.get("unmatched")))
    for op, sec in sorted((h.get("shifts") or {}).items()): L.append("Planned times of %s are corrected by %+d min" % (op, round(sec / 60)))
    L += ["", "RECORDER VERSIONS (figures saved before a change were worked out with the older rules)"]
    for m in ((h.get("proof") or {}).get("method_log") or []): L.append("- version %s, %s: %s" % (m.get("version"), stamp(m.get("at")), (m.get("what") or "")[:400]))
    L += ["", "SUSPECT TIMES (more than an hour late or 15 minutes early; probably a bus matched to the wrong trip)", "Last 7 days: %s" % h.get("suspect_total")]
    for x in h.get("suspect_days") or []:
        L.append("- %s: %s of %s (%s)%s" % (x["date"], x["suspect"], x["rows"], ("%.2f%%" % (x["share"] * 100)) if x["share"] is not None else "n/a", "  worst: " + ", ".join("%s %s" % (w["route"], pct(w["share"])) for w in x["worst"]) if x["worst"] else ""))
    L.append("By route, last 7 days:")
    for x in (h.get("suspects") or [])[:12]: L.append("- route %s (%s): %s suspect times (of %s on the route), %s buses, %+d min on average of the suspect ones, %s of its times suspect" % (x["route"], x["operator"], x["rows"], x.get("total") if x.get("total") is not None else "n/a", x["buses"], x["avg_late"], ("%.1f%%" % (x["share"] * 100)) if x.get("share") is not None else "n/a"))
    if h.get("version_start"):
        L.append("By route, only runs first seen since the newest recorder version began (%s): %s of %s times suspect" % (stamp(h["version_start"]), h.get("suspects_now_total"), h.get("rows_now")))
        for x in (h.get("suspects_now") or [])[:12]: L.append("- route %s (%s): %s suspect times (of %s on the route), %s buses, %+d min on average of the suspect ones, %s of its times suspect" % (x["route"], x["operator"], x["rows"], x.get("total") if x.get("total") is not None else "n/a", x["buses"], x["avg_late"], ("%.1f%%" % (x["share"] * 100)) if x.get("share") is not None else "n/a"))
        if not h.get("suspects_now"): L.append("- none")
    L += ["", "TIMES RECORDING STOPPED (latest first)"]
    for g in (h.get("gaps") or [])[:10]: L.append("- %s to %s: %s" % (stamp(g["from"]), stamp(g["to"]), g["why"]))
    if not h.get("gaps"): L.append("- none")
    ar = h.get("archive") or {}
    L += ["", "COPIES AND ARCHIVE", "Last nightly run: %s" % (("ok " if (ar.get("last") or {}).get("ok") else "FAILED ") + stamp((ar.get("last") or {}).get("at")) if ar.get("last") else "not run yet"),
          "Last copy off this server: %s (%s)" % (stamp(ar.get("copied_at")), ar.get("fetch_state") or "unknown")]
    return "\n".join(L) + "\n"


def status():
    out = {"on": ST["on"], "key": bool(DEP["key"]), "running": ST["running"], "last_poll": ST["last_poll"], "last_bus": ST["last_bus"], "polls": ST["polls"],
           "errors": ST["errors"], "error": ST["error"], "tiles": ST["tiles"], "poll_seconds": POLL, "notes": dict(ST["notes"]), "disk": disk(), "quiet": brief()["quiet"], "plan": plan(), "feedcounts": {"jumps": ST.get("jumps", 0), "day_fixed": ST.get("day_fixed", 0), "refit": ST.get("refit", 0)}, "shifts": dict(SHIFT), "evidence": {k: dict(v) for k, v in EVID.items() if v["shift"] or v["other"]}}
    try: size = os.path.getsize(dbpath())
    except OSError: size = 0
    out["file_bytes"] = size
    if not size: out.update(rows=0, runs=0, days=[], routes=[], hours=[], gaps=[], matched_share=None); return out
    db = None
    try:
        db = sqlite3.connect(dbpath(), timeout=10)
        q = lambda s, a=(): db.execute(s, a).fetchall()
        out["rows"] = q("SELECT COUNT(*) FROM stop_times")[0][0]; out["runs"] = q("SELECT COUNT(*) FROM runs")[0][0]
        out["days"] = [{"date": r[0], "rows": r[1]} for r in q("SELECT service_date, COUNT(*) FROM stop_times GROUP BY service_date ORDER BY service_date DESC LIMIT 14")][::-1]
        # match rate since the recorder started, this process only (a restart resets it): matched buses against all buses seen
        tot = ST["matched"] + ST["unmatched"]; out["matched_share"] = round(ST["matched"] / tot, 3) if tot else None
        ins = tot - ST.get("outside", 0); out["outside"] = ST.get("outside", 0); out["matched_share_inside"] = round(ST["matched"] / ins, 3) if ins > 0 else None   # buses that start inside the downloaded areas
        out["matched"], out["unmatched"] = ST["matched"], ST["unmatched"]
        # planned trips by status for the latest closed day, and per route recorded time rows
        cl = q("SELECT MAX(substr(k,8)) FROM meta WHERE k LIKE 'closed:%'")[0][0]
        out["closed_day"] = cl
        if cl:
            out["day_status"] = {r[0]: r[1] for r in q("SELECT status, COUNT(*) FROM trips WHERE service_date=? GROUP BY status", (cl,))}
            out["routes"] = [{"route": r[0], "trips": r[1], "seen": r[2], "partly": r[3], "none": r[4]} for r in q(
                "SELECT route, COUNT(*), SUM(status='seen'), SUM(status='partly'), SUM(status='none') FROM trips WHERE service_date=? GROUP BY route ORDER BY SUM(status='none')*1.0/COUNT(*) DESC, COUNT(*) DESC LIMIT 40", (cl,))]
        else: out["routes"] = []
        cov = {"day": cl or "", "green": 0, "amber": 0, "red": 0, "routes": 0, "list": []}      # how much of each route's planned trips were seen on the last closed day: green over 85%, amber 50-85%, red under 50%
        if cl:
            rs = [(r[0], r[1], r[2] or 0) for r in q("SELECT route, COUNT(*), SUM(status='seen') FROM trips WHERE service_date=? GROUP BY route", (cl,))]
            for route, n, seen in rs:
                sh = seen / n; cov["routes"] += 1; cov["green" if sh > .85 else "amber" if sh >= .5 else "red"] += 1
            cov["list"] = [{"route": r, "trips": n, "seen": k, "share": round(k / n, 3)} for r, n, k in sorted((x for x in rs if x[1] >= 3), key=lambda x: (x[2] / x[1], -x[1]))[:15]]
        out["coverage"] = cov
        nf = {"routes": [], "trips": 0, "of": 0, "seen_share": None}      # routes whose name the live feed never uses (since the server started): their trips cannot be seen, so they are counted apart
        if cl and ST["polls"] >= 20:
            live_names = {x.lower() for v in ST["live"].values() for x in v}
            allr = q("SELECT route, COALESCE(MIN(operator), ''), COUNT(*), SUM(status='seen'), SUM(status='partly') FROM trips WHERE service_date=? GROUP BY route", (cl,))
            tot = sum(r[2] for r in allr); seen_all = sum(r[3] or 0 for r in allr)
            gone = [r for r in allr if not (r[3] or 0) and not (r[4] or 0) and r[0].lower() not in live_names]
            nf["of"] = tot; nf["trips"] = sum(r[2] for r in gone)
            nf["routes"] = [{"route": r[0], "op": r[1], "trips": r[2]} for r in sorted(gone, key=lambda r: -r[2])[:40]]; nf["n"] = len(gone)
            if tot - nf["trips"] > 0: nf["seen_share"] = round(seen_all / (tot - nf["trips"]), 3)
        out["notfeed"] = nf
        lines = {x.lower() for v in ST["live"].values() for x in v}
        for r in out["routes"]:      # a route with no trip seen: is its name used by the live feed at all, and what does its company call its lines?
            if r["seen"] or r["partly"]: continue
            op = (q("SELECT operator FROM trips WHERE service_date=? AND route=? LIMIT 1", (cl, r["route"])) or [[""]])[0][0] or ""
            mine = ST["live"].get(op) or {}
            r["op"] = op; r["live_name"] = r["route"].lower() in lines
            r["op_lines"] = [k for k, _ in sorted(mine.items(), key=lambda kv: -kv[1])[:6]]
        since = int(time.time()) - 24 * 3600; out["hours_since"] = since
        out["hours"] = [{"h": r[0], "rows": r[1]} for r in q("SELECT (actual-?)/3600, COUNT(*) FROM stop_times WHERE actual>=? GROUP BY 1 ORDER BY 1", (since, since))]
        out["gaps"] = [{"from": r[0], "to": r[1], "why": r[2]} for r in q("SELECT started, ended, why FROM gaps ORDER BY started DESC LIMIT 10")]
        out["positions"] = q("SELECT COUNT(*) FROM positions")[0][0]
        out["tables"] = {t: q("SELECT COUNT(*) FROM " + t)[0][0] for t in ("trips", "gaps", "day_hashes", "flush_log")}     # small tables, for the Data archive page
        lo, hi = q("SELECT MIN(ts), MAX(ts) FROM positions")[0]; out["pos_span"] = [lo, hi] if lo else []
        pd = []
        if lo:      # positions per UTC day, by index range (the table only keeps a couple of days, the rest is in the archive)
            d0 = lo - lo % 86400
            for t0 in range(d0, hi + 1, 86400)[-8:]: pd.append({"date": datetime.datetime.fromtimestamp(t0, datetime.timezone.utc).strftime("%Y-%m-%d"), "rows": q("SELECT COUNT(*) FROM positions WHERE ts>=? AND ts<?", (t0, t0 + 86400))[0][0]})
        out["pos_days"] = pd
        fl = q("SELECT MIN(service_date), MAX(service_date) FROM stop_times")[0]; out["st_span"] = [fl[0] or "", fl[1] or ""]
        try: out["proof"] = histproof.status()
        except Exception as e: out["proof"] = {"error": repr(e)[:120]}
        try: out["archive"] = histarchive.status()
        except Exception as e: out["archive"] = {"error": repr(e)[:120]}
        # Routes whose buses could not be matched to a timetable trip since the server started: the first thing to look at if the match share is low.
        out["unmatched_routes"] = [{"route": k, "buses": v["n"], "operator": v["op"], "origin": v["origin"], "why": max(v.get("why") or {"": 0}, key=lambda w: (v.get("why") or {"": 0})[w])} for k, v in sorted(ST["unm"].items(), key=lambda kv: -kv[1]["n"])[:10]]
        wk = (time.time() - 7 * 86400)
        # By operator and by stop, last 7 days. Lateness = actual minus planned; on time = a minute early to five minutes late.
        out["operators"] = [{"op": r[0] or "?", "rows": r[1], "on_time": round((r[2] or 0) / r[1], 3), "avg_late": round(r[3] / 60, 1)} for r in q(
            "SELECT operator, COUNT(*), SUM(actual-planned BETWEEN ? AND ?), AVG(actual-planned) FROM stop_times WHERE actual>=? AND actual-planned BETWEEN ? AND ? GROUP BY operator HAVING COUNT(*)>=20 ORDER BY COUNT(*) DESC LIMIT 12", (ON_TIME[0], ON_TIME[1], wk, SUSPECT[0], SUSPECT[1]))]
        names = {x[0]: x[3] for x in (((DEP["tt"]() or {}).get("stops")) or [])}
        out["stops"] = [{"stop": names.get(r[0], r[0]), "rows": r[1], "avg_late": round(r[2] / 60, 1)} for r in q(
            "SELECT stop, COUNT(*), AVG(actual-planned) FROM stop_times WHERE actual>=? AND kind='passed' AND actual-planned BETWEEN ? AND ? GROUP BY stop HAVING COUNT(*)>=30 ORDER BY AVG(actual-planned) DESC LIMIT 8", (wk, SUSPECT[0], SUSPECT[1]))]
        # Suspect times (far too early or late to be real): by route and company, so the cause of a bad match can be seen. Not in the averages above.
        out["suspect_total"] = q("SELECT COUNT(*) FROM stop_times WHERE actual>=? AND NOT actual-planned BETWEEN ? AND ?", (wk, SUSPECT[0], SUSPECT[1]))[0][0]
        # Suspect share per service day (last 10 days with data), and the worst three routes of each: shows whether a recorder change brought the share down on the newer days.
        out["suspect_days"] = suspect_days(db)
        out["suspects"] = [{"route": r[0], "operator": r[1] or "?", "rows": r[2], "avg_late": round(r[3] / 60), "stop": names.get(r[4], r[4]), "buses": r[5]} for r in q(
            "SELECT route, operator, COUNT(*), AVG(actual-planned), MIN(stop), COUNT(DISTINCT vehicle) FROM stop_times WHERE actual>=? AND NOT actual-planned BETWEEN ? AND ? GROUP BY route, operator ORDER BY COUNT(*) DESC LIMIT 8", (wk, SUSPECT[0], SUSPECT[1]))]
        ot = [(r[0], r[1] or "?", r[2], (r[3] or 0) / r[2], r[4] / 60) for r in q(
            "SELECT route, operator, COUNT(*), SUM(actual-planned BETWEEN ? AND ?), AVG(actual-planned) FROM stop_times WHERE actual>=? AND actual-planned BETWEEN ? AND ? GROUP BY route, operator HAVING COUNT(*)>=100", (ON_TIME[0], ON_TIME[1], wk, SUSPECT[0], SUSPECT[1]))]
        ot.sort(key=lambda x: x[3]); f = lambda x: {"route": x[0], "operator": x[1], "rows": x[2], "on_time": round(x[3], 3), "avg_late": round(x[4], 1)}
        out["punctuality"] = {"routes": len(ot), "worst": [f(x) for x in ot[:5]], "best": [f(x) for x in ot[::-1][:5]] if len(ot) > 5 else []}     # routes with at least 100 usable stop times in 7 days
        if out["suspects"]:   # how much of each of those routes' times are suspect, to see which averages can be believed
            rts = sorted({x["route"] for x in out["suspects"]}); tot = {r[0]: r[1] for r in q("SELECT route, COUNT(*) FROM stop_times WHERE actual>=? AND route IN (%s) GROUP BY route" % ",".join("?" * len(rts)), (wk, *rts))}
            sus = {r[0]: r[1] for r in q("SELECT route, COUNT(*) FROM stop_times WHERE actual>=? AND route IN (%s) AND NOT actual-planned BETWEEN ? AND ? GROUP BY route" % ",".join("?" * len(rts)), (wk, *rts, SUSPECT[0], SUSPECT[1]))}
            for x in out["suspects"]: x["share"] = round(sus.get(x["route"], 0) / tot[x["route"]], 3) if tot.get(x["route"]) else None
            for x in out["suspects"]: x["total"] = tot.get(x["route"])
        # The same table counting only runs first seen since the newest recorder version began, so the effect of a fix shows within a day instead of being
        # mixed with rows saved under older rules (those are never rewritten).
        try:
            vs = q("SELECT MAX(at) FROM method_log WHERE version NOT LIKE 'shift %' AND version != 'unlogged'")[0][0]   # rule versions only: a learned company shift does not restart the count
        except sqlite3.Error: vs = None
        out["version_start"] = vs
        if vs:
            j = "FROM stop_times s JOIN runs r ON r.aimed=s.aimed AND r.route=s.route AND r.origin=s.origin AND r.vehicle=s.vehicle WHERE s.actual>=? AND r.first_seen>=?"
            out["suspects_now_total"] = q("SELECT COUNT(*) " + j + " AND NOT s.actual-s.planned BETWEEN ? AND ?", (wk, vs, SUSPECT[0], SUSPECT[1]))[0][0]
            out["rows_now"] = q("SELECT COUNT(*) " + j, (wk, vs))[0][0]
            tot = {r[0]: r[1] for r in q("SELECT s.route, COUNT(*) " + j + " GROUP BY s.route", (wk, vs))}
            out["suspects_now"] = [{"route": r[0], "operator": r[1] or "?", "rows": r[2], "avg_late": round(r[3] / 60), "buses": r[4], "share": round(r[2] / tot[r[0]], 3) if tot.get(r[0]) else None, "total": tot.get(r[0])} for r in q(
                "SELECT s.route, s.operator, COUNT(*), AVG(s.actual-s.planned), COUNT(DISTINCT s.vehicle) " + j + " AND NOT s.actual-s.planned BETWEEN ? AND ? GROUP BY s.route, s.operator ORDER BY COUNT(*) DESC LIMIT 8", (wk, vs, SUSPECT[0], SUSPECT[1]))]
    except sqlite3.Error as e: out["error_db"] = repr(e)[:120]
    finally:
        if db is not None: db.close()   # also closed when a query fails part-way
    return out


def example(route):
    """One worked example of a suspect route, for the Bus history page: the run on that route with the most suspect stop times in the last 7 days, stop by stop,
    with the planned and recorded time of each. Its own read-only connection, so it never waits on the recorder."""
    wk = int(time.time()) - 7 * 86400; day = datetime.datetime.fromtimestamp(wk, datetime.timezone.utc).strftime("%Y-%m-%d")
    db = sqlite3.connect("file:%s?mode=ro" % dbpath(), uri=True, timeout=10)
    try:
        r = db.execute("SELECT aimed, vehicle, origin, operator, COUNT(*) FROM stop_times WHERE service_date>=? AND route=? AND actual>=? AND NOT actual-planned BETWEEN ? AND ? GROUP BY aimed, vehicle, origin ORDER BY COUNT(*) DESC LIMIT 1",
                       (day, route, wk, SUSPECT[0], SUSPECT[1])).fetchone()
        if not r: return {"route": route, "rows": []}
        names = {x[0]: x[3] for x in (((DEP["tt"]() or {}).get("stops")) or [])}
        rows = [{"idx": q[0], "stop": names.get(q[1], q[1]), "planned": q[2], "actual": q[3], "late": round((q[3] - q[2]) / 60, 1), "kind": q[4], "suspect": not (SUSPECT[0] <= q[3] - q[2] <= SUSPECT[1])}
                for q in db.execute("SELECT stop_idx, stop, planned, actual, kind FROM stop_times WHERE aimed=? AND route=? AND origin=? AND vehicle=? ORDER BY stop_idx", (r[0], route, r[2], r[1]))]
        seen = db.execute("SELECT first_seen, last_seen, samples FROM runs WHERE aimed=? AND route=? AND origin=? AND vehicle=?", (r[0], route, r[2], r[1])).fetchone()
        near, mid = [], 0
        try:   # the timetable's other trips of this route from the same first stop, within two hours of the planned start or of the first recorded time: does one fit the bus better?
            lo = rows[0]["actual"] if rows else r[0]; mid = int(datetime.datetime.fromtimestamp(r[0], DEP["lib"].LON).replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
            st = sorted(set(t[4] for t in DEP["tt"]()["trips"] if str(t[0]).lower() == route.lower() and t[3] == r[2]))
            near = [mid + x for x in st if min(abs(mid + x - r[0]), abs(mid + x - lo)) <= 7200]
        except Exception: near = []
        fr = db.execute("SELECT raw_aimed, refs FROM feed_refs WHERE aimed=? AND route=? AND origin=? AND vehicle=?", (r[0], route, r[2], r[1])).fetchone()
        sent = {"planned start as sent": fr[0], **json.loads(fr[1] or "{}")} if fr else {"note": "no feed record was saved for this run"}
        return {"route": route, "operator": r[3], "vehicle": r[1], "aimed": r[0], "origin": names.get(r[2], r[2]), "suspect_rows": r[4], "seen": list(seen) if seen else [], "rows": rows, "trip_starts": near, "sent": sent}
    finally: db.close()


# ---------- the web request: the kept answer at once, never a wait on the big scans ----------
CACHE = {"v": None, "at": 0, "secs": 0.0, "busy": False}
TTL = 30          # seconds a computed answer is reused; an older one is shown at once and refreshed in a thread
WAIT = 10         # the most a request waits for a first answer (the web server gives up at 20 s)


def _refresh():
    if CACHE["busy"]: return
    CACHE["busy"] = True
    def work():
        t = time.time()
        try:
            v = status(); CACHE["secs"] = round(time.time() - t, 1); v["status_seconds"] = CACHE["secs"]
            CACHE["v"], CACHE["at"] = v, time.time()
        except Exception as e: DEP["log"]("history status:", repr(e)[:150])
        finally: CACHE["busy"] = False
    threading.Thread(target=work, daemon=True).start()


def status_cached():
    """What GET /api/history sends. The figures take seconds on a big file (and more while the disk is busy), longer than the web server waits, so they are worked out
    in a thread: a recent answer is sent at once, an older one is sent at once and refreshed behind it, and with none at all the request waits up to WAIT seconds,
    then answers {"pending": true} and the page asks again. The live switches (on, running, last check) are always current."""
    now = time.time()
    if CACHE["v"] is None or now - CACHE["at"] > TTL: _refresh()
    end = now + WAIT
    while CACHE["v"] is None and time.time() < end: time.sleep(0.1)
    live = {"on": ST["on"], "key": bool(DEP["key"]), "running": ST["running"], "last_poll": ST["last_poll"], "last_bus": ST["last_bus"], "polls": ST["polls"], "errors": ST["errors"],
            "error": ST["error"], "notes": dict(ST["notes"])}
    if CACHE["v"] is None: return {"pending": True, **live}
    return {**CACHE["v"], **live, "cached_age": int(now - CACHE["at"])}


def forget_status(): CACHE["at"] = 0


def backup():
    """A safe copy for Borg to pick up (copying the live file mid-write can give a broken copy). Uses SQLite's own backup, once a night."""
    if not os.path.exists(dbpath()): return False
    dst = os.path.join(hdir(), "history-backup.sqlite"); tmp = dst + ".tmp"
    src = sqlite3.connect(dbpath(), timeout=30); out = sqlite3.connect(tmp)
    try: src.backup(out)
    finally: out.close(); src.close()
    os.replace(tmp, dst)
    return True
