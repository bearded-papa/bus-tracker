"""Stage 2 of the full train timetable: read the uploaded Rail Data Marketplace zip (CIF: .MSN station names, .MCA schedules) into a
small SQLite file, then answer "which trains leave station A on this date after this time" from it, with the standard overlay rules
(a cancellation beats an overlay, which beats a new/permanent schedule of the same train, per date and weekday).
Only trains that call at a station inside the installed map areas are kept (all trains when no areas are installed)."""
import datetime, json, os, re, sqlite3, threading, time, zipfile
import ziplimit

_L = threading.Lock()
_ST = {"busy": False, "msg": ""}
PREC = {"C": 0, "O": 1, "N": 2, "P": 3}      # lower wins


def _dir(): return os.path.join(os.environ.get("DATA_DIR", "/data"), "trains")
def db_path(): return os.path.join(_dir(), "timetable.sqlite")
def _rep_path(): return os.path.join(_dir(), "index-report.json")


_DC = {}
def day(yymmdd):
    """YYMMDD -> proleptic day number, or None."""
    v = _DC.get(yymmdd)
    if v is None and yymmdd not in _DC:
        try: v = datetime.date(2000 + int(yymmdd[:2]), int(yymmdd[2:4]), int(yymmdd[4:6])).toordinal()
        except (ValueError, TypeError): v = None
        _DC[yymmdd] = v
    return v


def hhmm(s):
    """'1015', '1015H' or '10151' -> seconds, or None (blank, 0000 or junk)."""
    s = (s or "")[:4]
    if len(s) < 4 or not s.isdigit() or s == "0000": return None   # 0000 in a public column means "no public time"
    h, m = int(s[:2]), int(s[2:])
    return h * 3600 + m * 60 if h < 24 and m < 60 else None


def parse_msn(lines):
    """{tiploc: crs}, {crs: name} from the station master file (record type A)."""
    tip, names = {}, {}
    for raw in lines:
        line = raw.decode("latin-1") if isinstance(raw, bytes) else raw
        if line[:1] != "A" or len(line) < 50: continue
        tiploc, name = line[36:43].strip(), line[5:35].strip()
        crs = line[49:52]
        if not (len(crs) == 3 and crs.isalpha() and crs.isupper()):
            toks = []
            for t in line[43:].split():
                if t.isdigit(): break
                toks.append(t)
            c = [t for t in toks if len(t) == 3 and t.isalpha() and t.isupper()]
            crs = c[-1] if c else ""
        if tiploc and crs: tip[tiploc] = crs; names.setdefault(crs, name.title())
    return tip, names


class _Sched:
    __slots__ = ("uid", "stp", "d1", "d2", "dow", "toc", "head", "calls", "bad")
    def __init__(s, line):
        s.uid, s.stp = line[3:9], line[79:80] or "P"
        s.d1, s.d2, s.dow = day(line[9:15]), day(line[15:21]), line[21:28]
        s.head, s.toc, s.calls, s.bad = line[32:36].strip(), "", [], line[2:3] == "D" or s.d1 is None or s.d2 is None


def parse_mca(lines, tip, keep=None, stats=None):
    """Yield (sched, calls) for every schedule worth storing. calls = [(crs, arr, dep, platform)] with times in seconds from midnight of the
    first day (a train running past midnight carries times above 86400). Cancellations (C) and overlays (O) are always yielded, others only
    when they call somewhere in `keep`."""
    st = stats if stats is not None else {}
    cur = None
    def done(c):
        if c is None or c.bad: return None
        hit = keep is None or any(x[0] in keep for x in c.calls)
        if c.stp in ("C", "O") or hit:
            return (c, c.calls if hit else [])
        return None
    for raw in lines:
        line = raw.decode("latin-1") if isinstance(raw, bytes) else raw
        t = line[:2]
        st[t] = st.get(t, 0) + 1
        if t == "BS":
            r = done(cur)
            if r: yield r
            cur = _Sched(line)
        elif t == "BX" and cur is not None: cur.toc = line[11:13].strip()
        elif cur is not None and t in ("LO", "LI", "LT"):
            tl = line[2:9].strip()
            crs = tip.get(tl)
            if t == "LO": arr, dep, pl = None, hhmm(line[15:19]), line[19:22].strip()
            elif t == "LT": arr, dep, pl = hhmm(line[15:19]), None, line[19:22].strip()
            else: arr, dep, pl = hhmm(line[25:29]), hhmm(line[29:33]), line[33:36].strip()
            if arr is None and dep is None: continue     # a passing point: not a stop
            if not crs:
                st["unknown_tiploc"] = st.get("unknown_tiploc", 0) + 1; continue
            cur.calls.append([crs, arr, dep, pl])
    r = done(cur)
    if r: yield r


def _rollover(calls):
    """Make times keep rising: after midnight add 86400 (a train that left at 23:50 calls at 24:10)."""
    add, last = 0, -1
    for c in calls:
        for k in (1, 2):
            if c[k] is None: continue
            v = c[k] + add
            if v < last - 3600: add += 86400; v += 86400   # a big step backwards means midnight
            c[k] = v; last = v
    return calls


BUILD_MAX_BYTES = 6 * 1024 ** 3     # most bytes that may really unpack from an uploaded timetable zip while building the index
BUILD_MAX_SECONDS = 3600            # and the longest the build may run


def find_files(z, deadline=None):
    """{'MSN': info, 'MCA': info}. The RDM zip names its files like RJTTF053MSN.txt, older ones RJTTF053.MSN: match the name's last letters
    before any extension, then fall back to looking inside (the station file says 'msnf' in its header, the schedule file starts with HD)."""
    out = {}
    infos = [i for i in z.infolist() if not i.filename.endswith("/")]
    if len(infos) > ziplimit.MAX_MEMBERS: raise ziplimit.Limit("The zip holds too many files (%d; at most %d are allowed)" % (len(infos), ziplimit.MAX_MEMBERS))
    for i in infos:
        if deadline and time.time() > deadline: raise ziplimit.Limit("Looking through the zip took too long, so it was stopped")
        base = i.filename.rsplit("/", 1)[-1].upper()
        stem, _, ext = base.rpartition(".")
        for k in ("MSN", "MCA"):
            if k not in out and (ext == k or stem.endswith(k) or base.endswith(k)): out[k] = i
    for i in infos:
        if len(out) == 2: break
        if i in out.values() or i.file_size < 1000: continue
        if deadline and time.time() > deadline: raise ziplimit.Limit("Looking through the zip took too long, so it was stopped")
        with z.open(i) as f: head = f.read(2000)
        if "MSN" not in out and b"msnf" in head.lower(): out["MSN"] = i
        elif "MCA" not in out and head[:2] == b"HD" and b"\nBS" in head + b"\n": out["MCA"] = i
    return out


def build(zip_path, out_path, keep=None, progress=None):
    t0 = time.time(); rep = {"at": int(t0), "ok": False}
    tmp = out_path + ".part"
    if os.path.exists(tmp): os.remove(tmp)
    ziplimit.check_members(zip_path)          # before the zip is opened: opening reads every entry's record
    z = zipfile.ZipFile(zip_path)
    names = find_files(z, t0 + BUILD_MAX_SECONDS)
    if "MSN" not in names or "MCA" not in names:
        raise ValueError("Could not find the station file (MSN) and the schedule file (MCA) in the zip; its files are " + ", ".join(i.filename for i in z.infolist()[:12]))
    left = [BUILD_MAX_BYTES]; deadline = t0 + BUILD_MAX_SECONDS   # real unpacked bytes and time, shared by both files
    try: return _build(z, names, tmp, out_path, keep, progress, t0, rep, left, deadline)
    except BaseException:
        try: os.remove(tmp)
        except OSError: pass
        raise


def _build(z, names, tmp, out_path, keep, progress, t0, rep, left, deadline):
    with z.open(names["MSN"]) as f: tip, cname = parse_msn(ziplimit.Capped(f, BUILD_MAX_BYTES, deadline, left))
    rep["stations"] = len(cname); rep["tiplocs"] = len(tip)
    if not cname: raise ValueError("No stations found in the .MSN file")
    db = sqlite3.connect(tmp)
    db.executescript("""PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
      CREATE TABLE station(crs TEXT PRIMARY KEY, name TEXT);
      CREATE TABLE sched(id INTEGER PRIMARY KEY, uid TEXT, stp TEXT, d1 INT, d2 INT, dow TEXT, toc TEXT, head TEXT, n INT);
      CREATE TABLE call(sid INT, seq INT, crs TEXT, arr INT, dep INT, plat TEXT);""")
    db.executemany("INSERT INTO station VALUES(?,?)", sorted(cname.items()))
    st, n, ncall, stps, sid = {}, 0, 0, {}, 0
    sb, cb = [], []
    with z.open(names["MCA"]) as f:
        for c, calls in parse_mca(ziplimit.Capped(f, BUILD_MAX_BYTES, deadline, left), tip, keep, st):
            sid += 1; calls = _rollover(calls)
            sb.append((sid, c.uid, c.stp, c.d1, c.d2, c.dow, c.toc, c.head, len(calls)))
            cb.extend((sid, i, x[0], x[1], x[2], x[3]) for i, x in enumerate(calls))
            stps[c.stp] = stps.get(c.stp, 0) + 1
            if len(sb) >= 5000:
                db.executemany("INSERT INTO sched VALUES(?,?,?,?,?,?,?,?,?)", sb); db.executemany("INSERT INTO call VALUES(?,?,?,?,?,?)", cb)
                n += len(sb); ncall += len(cb); sb, cb = [], []
                if progress: progress(f"{n} schedules kept")
    db.executemany("INSERT INTO sched VALUES(?,?,?,?,?,?,?,?,?)", sb); db.executemany("INSERT INTO call VALUES(?,?,?,?,?,?)", cb)
    n += len(sb); ncall += len(cb)
    if progress: progress("Indexing")
    db.executescript("CREATE INDEX call_a ON call(crs, dep); CREATE INDEX call_s ON call(sid, seq); CREATE INDEX sched_u ON sched(uid);")
    db.commit(); db.close()
    os.replace(tmp, out_path)
    rep.update(ok=True, schedules=n, calls=ncall, stp=stps, records=st, bytes=os.path.getsize(out_path), seconds=round(time.time() - t0, 1),
               kept_stations=None if keep is None else len(keep))
    return rep


def _valid(row, d):
    """Does this schedule row run on day number d (date range and weekday)?"""
    _, uid, stp, d1, d2, dow = row[:6]
    return d1 <= d <= d2 and len(dow) == 7 and dow[datetime.date.fromordinal(d).weekday()] == "1"


def _winner(db, uid, d, cache):
    k = (uid, d)
    if k not in cache:
        rows = [r for r in db.execute("SELECT id,uid,stp,d1,d2,dow,toc,head,n FROM sched WHERE uid=?", (uid,)) if _valid(r, d)]
        rows.sort(key=lambda r: PREC.get(r[2], 9))
        cache[k] = rows[0] if rows else None
    return cache[k]


def departures(db, crs, d, t0, t1, to=None, limit=12):
    """Trains calling at `crs` with a departure between t0 and t1 seconds on day number d. A train that left yesterday and is still running past
    midnight is found by also looking at the day before with the window moved a day on. With `to`, only trains that go on to call there."""
    out, cache = [], {}
    for dd, sh in ((d, 0), (d - 1, 86400)):
        for sid, dep, plat in db.execute("SELECT c.sid,c.dep,c.plat FROM call c WHERE c.crs=? AND c.dep BETWEEN ? AND ?", (crs, t0 + sh, t1 + sh)):
            s = db.execute("SELECT id,uid,stp,d1,d2,dow,toc,head,n FROM sched WHERE id=?", (sid,)).fetchone()
            if not s or not _valid(s, dd): continue
            w = _winner(db, s[1], dd, cache)
            if not w or w[0] != sid: continue
            calls = db.execute("SELECT crs,arr,dep,plat FROM call WHERE sid=? ORDER BY seq", (sid,)).fetchall()
            i = next((k for k, c in enumerate(calls) if c[0] == crs and c[2] == dep), None)
            if i is None: continue
            rest = calls[i + 1:]
            if to:
                j = next((k for k, c in enumerate(rest) if c[0] == to), None)
                if j is None: continue
                rest = rest[:j + 1]
            elif not rest: continue
            out.append({"dep": dep - sh, "plat": plat, "toc": s[6], "head": s[7], "uid": s[1], "stp": s[2],
                        "calls": [{"crs": c[0], "arr": None if c[1] is None else c[1] - sh, "dep": None if c[2] is None else c[2] - sh} for c in rest],
                        "dest": calls[-1][0]})
    out.sort(key=lambda r: r["dep"])
    return out[:limit]


def _fmt(s): return "%02d:%02d" % ((s // 3600) % 24, s // 60 % 60)


def scheduled(crs, to, date, frm, win=7200, limit=10):
    """Trains from the file for the planner, in the shape of a live board row (time, est, place, plat, calls) plus exact seconds on that service day:
    `ds` for the departure and `s` on each call. None when no file has been indexed; [] when the station is not in it. date is 'YYYY-MM-DD'."""
    p = db_path()
    if not os.path.exists(p): return None
    d = datetime.date.fromisoformat(date).toordinal()
    db = sqlite3.connect(p)
    try:
        names = dict(db.execute("SELECT crs,name FROM station"))
        out = []
        for r in departures(db, crs, d, max(0, frm), max(0, frm) + win, to=to or None, limit=limit):
            calls = [{"c": c["crs"], "n": names.get(c["crs"], c["crs"]), "t": _fmt(c["arr"] if c["arr"] is not None else c["dep"]), "e": "",
                      "s": c["arr"] if c["arr"] is not None else c["dep"]} for c in r["calls"]]
            out.append({"time": _fmt(r["dep"]), "est": "scheduled", "place": names.get(r["dest"], r["dest"]), "plat": r["plat"], "cancelled": False, "why": "",
                        "op": r["toc"], "ds": r["dep"], "calls": calls})
        return out
    finally:
        db.close()


def sample(path, a="HUD", b="LDS"):
    """A few lines for the report: the next trains from a to b today, so they can be compared with a live board."""
    db = None
    try:
        db = sqlite3.connect(path)
        now = datetime.datetime.now(datetime.timezone(datetime.timedelta(0)))
        try:
            from zoneinfo import ZoneInfo
            now = datetime.datetime.now(ZoneInfo("Europe/London"))
        except Exception: pass
        d, t = now.date().toordinal(), now.hour * 3600 + now.minute * 60
        names = dict(db.execute("SELECT crs,name FROM station"))
        if a not in names or b not in names: return []
        rows = departures(db, a, d, t, t + 10800, to=b, limit=6)
        return [f"{_fmt(r['dep'])} {names[a]} to {names[b]} arr {_fmt(r['calls'][-1]['arr'] or 0)}" + (f" plat {r['plat']}" if r["plat"] else "") + f" ({r['toc']} {r['uid']} {r['stp']})" for r in rows]
    except Exception as e:
        return ["sample failed: " + str(e)[:100]]
    finally:
        if db is not None: db.close()


def _run(zip_path, keep):
    rep = {"at": int(time.time()), "ok": False}
    try:
        rep = build(zip_path, db_path(), keep, progress=lambda m: _ST.update(msg=m))
        rep["sample"] = sample(db_path())
    except Exception as e:
        rep["error"] = str(e)[:300] or e.__class__.__name__
    try:
        with open(_rep_path() + ".tmp", "w") as f: json.dump(rep, f)
        os.replace(_rep_path() + ".tmp", _rep_path())
    finally:
        with _L: _ST.update(busy=False, msg="")


def start(zip_path, keep):
    with _L:
        if _ST["busy"]: return False
        _ST.update(busy=True, msg="Starting")
    threading.Thread(target=_run, args=(zip_path, keep), daemon=True).start()
    return True


def status():
    with _L: busy, msg = _ST["busy"], _ST["msg"]
    out = {"busy": busy, "msg": msg, "have": os.path.exists(db_path())}
    try:
        with open(_rep_path()) as f: out["report"] = json.load(f)
    except (OSError, ValueError): pass
    return out


def delete():
    for p in (db_path(), _rep_path()):
        try: os.remove(p)
        except OSError: pass
