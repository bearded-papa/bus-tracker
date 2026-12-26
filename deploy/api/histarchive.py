"""The bus record archive: a nightly copy of the raw bus positions into monthly files, checked snapshots of the recorder's files, and what the Admin page shows about them.

The recorder (history.py) keeps raw positions for 48 hours and then deletes them. This module copies them first, into DATA/history/archive/positions-YYYY-MM.sqlite (months by UTC date),
and the clean-up only deletes positions whose copy has been counted and confirmed (`archived_to`, kept in the history file's meta table). Once a night it also makes SQLite-backup snapshots of
the history file and the current month's archive under DATA/history/backups/, runs an integrity check on each, and keeps the newest KEEP_SNAPSHOTS of each. A failure is shown red on the Admin
page and told to the admins once a day. Another machine of the owner's can copy the archive folder; it touches archive/.fetched when it has, so the page can say how long ago.

Stage 1 of the bus record plan: nothing here changes what the map, the alerts or the recorder's lateness figures do.
"""
import csv, datetime, io, json, os, sqlite3, threading, time
import history as H

KEEP_SNAPSHOTS = 7
BATCH = 50000
NIGHT = (3, 30)                      # hour, minute (UK time) after which the nightly run starts
FETCH_AMBER, FETCH_RED = 2 * 86400, 4 * 86400
RESTORE_EVERY = 30 * 86400           # a restore test is due this often
ENABLED = True                       # False only in tests that check the old clean-up
RUN = {"running": False, "started": 0}
UTC = datetime.timezone.utc


def adir(): return os.path.join(H.hdir(), "archive")
def bdir(): return os.path.join(H.hdir(), "backups")
def apath(month):
    p = os.path.normpath(os.path.join(adir(), "positions-" + month + ".sqlite"))
    if not p.startswith(os.path.normpath(adir()) + os.sep): raise ValueError("bad month")   # months are YYYY-MM; this keeps the file inside the archive folder
    return p
def month_of(ts): return datetime.datetime.fromtimestamp(ts, UTC).strftime("%Y-%m")


def _meta_get(db, k, default=""):
    r = db.execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
    return r[0] if r else default


def _meta_set(db, k, v):
    db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (k, str(v))); db.commit()


def archived_to():
    """The newest position time that is safely in the archive (0 when none yet). The recorder's clean-up never deletes beyond it."""
    try:
        db = sqlite3.connect(H.dbpath(), timeout=20)
        try: return int(_meta_get(db, "archived_to", "0") or 0)
        finally: db.close()
    except (sqlite3.Error, ValueError): return 0


def _open_month(month):
    os.makedirs(adir(), exist_ok=True)
    c = sqlite3.connect(apath(month), timeout=30)
    c.executescript("""PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
        CREATE TABLE IF NOT EXISTS positions(ts INTEGER, vehicle TEXT, route TEXT, lat REAL, lon REAL, rec INTEGER);
        CREATE UNIQUE INDEX IF NOT EXISTS pos_u ON positions(ts, vehicle, route, rec);""")
    return c


def copy_positions(now):
    """Copies every position older than the recorder's keep time that is not yet archived, then checks the copy by counting. Returns the number of rows newly copied.
    archived_to moves forward only after the count matches, so a failure leaves the rows where they are."""
    cutoff = now - H.KEEP_POSITIONS
    src = sqlite3.connect(H.dbpath(), timeout=30)
    months = {}
    try:
        start = int(_meta_get(src, "archived_to", "0") or 0); first = start; last = start; copied = 0
        while True:
            rows = src.execute("SELECT ts, vehicle, route, lat, lon, rec FROM positions WHERE ts>=? AND ts<=? ORDER BY ts LIMIT ?", (last if last > first else first + 1, cutoff, BATCH)).fetchall()
            if not rows: break
            by = {}
            for r in rows: by.setdefault(month_of(r[0]), []).append(r)
            for m, rs in by.items():
                c = months.get(m) or months.setdefault(m, _open_month(m)); before = c.total_changes
                c.executemany("INSERT OR IGNORE INTO positions VALUES(?,?,?,?,?,?)", rs); c.commit(); copied += c.total_changes - before
            nxt = rows[-1][0]
            if len(rows) < BATCH: last = nxt; break
            last = nxt if nxt > last else last + 1      # the next batch starts at the last time again (ties are ignored by the unique index)
        if last <= first: return 0
        want = src.execute("SELECT COUNT(*) FROM (SELECT DISTINCT ts, vehicle, route, rec FROM positions WHERE ts>? AND ts<=?)", (first, last)).fetchone()[0]
        have = 0
        for m in {month_of(first + 1), month_of(last)} | set(months):
            c = months.get(m) or (_open_month(m) if os.path.exists(apath(m)) else None)
            if c is not None: have += c.execute("SELECT COUNT(*) FROM positions WHERE ts>? AND ts<=?", (first, last)).fetchone()[0]
        if have < want: raise RuntimeError("archive check failed: %d of %d positions copied" % (have, want))
        _meta_set(src, "archived_to", last)
        return copied
    finally:
        for c in months.values():
            try: c.close()
            except sqlite3.Error: pass
        src.close()


def _counts(path):
    c = sqlite3.connect(path, timeout=30)
    try:
        ic = c.execute("PRAGMA integrity_check").fetchone()[0]
        names = [r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('stop_times','runs','trips','positions')")]
        return ic, {n: c.execute("SELECT COUNT(*) FROM " + n).fetchone()[0] for n in names}
    finally: c.close()


def _checks_path(): return os.path.join(bdir(), "checks.json")


def _read_checks():
    try:
        with open(_checks_path()) as f: return json.load(f)
    except (OSError, ValueError): return []


def _flushed_since(t):
    """True if the flush log holds a flush made at or after time t (rows disappearing is then expected, not damage)."""
    try: return bool(H.conn().execute("SELECT 1 FROM flush_log WHERE kind='flush' AND at>=? LIMIT 1", (int(t),)).fetchone())
    except sqlite3.Error: return False


def snapshot(now):
    """SQLite-backup copies of the history file and the current month's archive, each integrity-checked; the newest KEEP_SNAPSHOTS of each are kept.
    Returns one record per copy: {name, file, bytes, ok, check, counts}."""
    os.makedirs(bdir(), exist_ok=True)
    stamp = datetime.datetime.fromtimestamp(now, UTC).strftime("%Y%m%d-%H%M")
    prev = {}
    for rec in _read_checks(): prev[rec.get("name")] = rec      # the latest earlier snapshot of each name
    out = []
    for name, path in (("history", H.dbpath()), ("archive", apath(month_of(now)))):
        if not os.path.exists(path): continue
        dst = os.path.join(bdir(), "%s-%s.sqlite" % (name, stamp)); tmp = dst + ".tmp"
        s = sqlite3.connect(path, timeout=30); o = sqlite3.connect(tmp)
        try: s.backup(o)
        finally: o.close(); s.close()
        ic, counts = _counts(tmp); ok = ic == "ok"; why = ic[:80]
        big = max(counts.values() or [0])
        old = prev.get(name)
        if ok and old and old.get("counts") and name == (old.get("name")) and not _flushed_since(old.get("at") or 0):      # a logged flush explains rows going down
            for t, n in counts.items():
                if t == "positions": continue          # raw positions are deleted on purpose once the nightly copy has confirmed them (history.prune), so a fall is normal
                was = (old["counts"] or {}).get(t, 0)
                if was > 1000 and n < was * 0.95: ok = False; why = "%s rows fell from %d to %d" % (t, was, n)
        if ok and not big: ok = False; why = "the copy is empty"
        os.replace(tmp, dst)
        out.append({"name": name, "file": os.path.basename(dst), "bytes": os.path.getsize(dst), "ok": ok, "check": why, "counts": counts, "at": int(now)})
        mine = sorted(f for f in os.listdir(bdir()) if f.startswith(name + "-") and f.endswith(".sqlite"))
        for old_f in mine[:-KEEP_SNAPSHOTS]:
            try: os.remove(os.path.join(bdir(), old_f))
            except OSError: pass
    log = (_read_checks() + out)[-60:]
    tmp = _checks_path() + ".tmp"
    with open(tmp, "w") as f: json.dump(log, f)
    os.replace(tmp, _checks_path())
    return out


def _sizes():
    """Total bytes of the archive files, by date, kept so the page can show growth."""
    p = os.path.join(adir(), "sizes.json")
    try:
        with open(p) as f: return json.load(f)
    except (OSError, ValueError): return {}


def _archive_files():
    try: names = sorted(f for f in os.listdir(adir()) if f.startswith("positions-") and f.endswith(".sqlite"))
    except OSError: return []
    return [{"month": n[10:17], "bytes": os.path.getsize(os.path.join(adir(), n))} for n in names]


# ---------- permanent records: stop times, runs and trips by month, the proof tables, and the timetable files ----------

import gzip, hashlib, shutil
RECORD_TABLES = ("stop_times", "runs", "trips")


def rpath(month): return os.path.join(adir(), "records-" + month + ".sqlite")
def tdir(): return os.path.join(adir(), "timetables")
def ppath(): return os.path.join(adir(), "proof.sqlite")


def _uk_today():
    return datetime.datetime.now(H.DEP["lib"].LON).strftime("%Y-%m-%d")


def _src_schema(c, name):
    r = c.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", (name,)).fetchone()
    return r[0] if r else None


def _reader():
    """The export reads the history file through its own connection. The shared one serialises every caller, so a long read on it made the pages wait (504)."""
    c = sqlite3.connect("file:%s?mode=ro" % H.dbpath(), uri=True, timeout=30, check_same_thread=False)
    return c


def export_records(now=None, today=None):
    """Finished days (before today, UK) of stop times, runs and trips, copied by month into records-YYYY-MM.sqlite. A day is added once; a month is rebuilt
    from scratch if a flush happened after the file was last written, so a flushed day never survives here. Returns the number of days added."""
    today = today or _uk_today(); added = 0
    os.makedirs(adir(), exist_ok=True)
    H.conn()                                    # makes sure the file and tables exist
    db = _reader()
    days = [r[0] for r in db.execute("SELECT DISTINCT service_date FROM runs WHERE service_date<? UNION SELECT DISTINCT service_date FROM stop_times WHERE service_date<? ORDER BY 1", (today, today))]
    months = set(d[:7] for d in days if d and len(d) == 10)
    try: months |= {n[8:15] for n in os.listdir(adir()) if n.startswith("records-") and n.endswith(".sqlite")}    # a month whose days were all flushed still needs its file checked
    except OSError: pass
    months = sorted(months)
    for m in months:
        f = rpath(m)
        if os.path.exists(f) and _flushed_since(os.path.getmtime(f)):
            try: os.remove(f)
            except OSError: pass
        have = set()
        out = sqlite3.connect(f, timeout=30, uri=True)
        try:
            for t in RECORD_TABLES:
                sql = _src_schema(db, t)
                if sql: out.execute(sql.replace("CREATE TABLE", "CREATE TABLE IF NOT EXISTS", 1))
            out.execute("CREATE TABLE IF NOT EXISTS days(service_date TEXT PRIMARY KEY, stop_times INTEGER, runs INTEGER, trips INTEGER, copied INTEGER)")
            have = {r[0] for r in out.execute("SELECT service_date FROM days")}
            out.execute("ATTACH DATABASE ? AS src", ("file:%s?mode=ro" % H.dbpath(),))
            for d in [x for x in days if x.startswith(m) and x not in have]:
                n = {}
                for t in RECORD_TABLES:      # one statement inside SQLite: no Python per row, so the pages stay responsive while it runs
                    n[t] = out.execute("INSERT OR IGNORE INTO %s SELECT * FROM src.%s WHERE service_date=?" % (t, t), (d,)).rowcount
                out.execute("INSERT OR REPLACE INTO days VALUES(?,?,?,?,?)", (d, n["stop_times"], n["runs"], n["trips"], int(now or time.time())))
                out.commit(); added += 1
        finally: out.close()
    db.close()
    return added


def export_proof(now=None):
    """The small proof tables (method log, daily hashes, gaps, flush log, timetable log), written fresh each night. Tiny, and what lets someone else check the figures."""
    f = ppath(); tmp = f + ".tmp"
    if os.path.exists(tmp): os.remove(tmp)
    H.conn(); db = _reader(); out = sqlite3.connect(tmp)
    try:
        for t in ("method_log", "day_hashes", "gaps", "flush_log", "reseal_log", "timetable_log", "daily_stats"):
            sql = _src_schema(db, t)
            if not sql: continue
            out.execute(sql)
            cols = [r[1] for r in db.execute("PRAGMA table_info(%s)" % t)]
            out.executemany("INSERT INTO %s(%s) VALUES(%s)" % (t, ",".join(cols), ",".join("?" * len(cols))), db.execute("SELECT %s FROM %s" % (",".join(cols), t)).fetchall())
        out.commit()
    finally: out.close(); db.close()
    os.replace(tmp, f)


def keep_timetable(now=None):
    """Keeps a compressed copy of the timetable file in use, whenever its content is new. 1 when a copy was made. The index records the date, time and SHA-256 of each."""
    L = H.DEP["lib"]; src = getattr(L, "TT_PATH", None)
    if not src or not os.path.exists(src): return 0
    os.makedirs(tdir(), exist_ok=True); ix = os.path.join(tdir(), "index.json")
    try:
        with open(ix) as fh: idx = json.load(fh)
    except (OSError, ValueError): idx = []
    h = hashlib.sha256()
    with open(src, "rb") as fh:
        for b in iter(lambda: fh.read(1 << 20), b""): h.update(b)
    if idx and idx[-1]["sha256"] == h.hexdigest(): return 0
    now = int(now or time.time()); name = "timetable-%s.json.gz" % datetime.datetime.fromtimestamp(now, UTC).strftime("%Y-%m-%d-%H%M")
    with open(src, "rb") as a, gzip.open(os.path.join(tdir(), name), "wb", compresslevel=6) as b: shutil.copyfileobj(a, b)
    idx.append({"file": name, "at": now, "sha256": h.hexdigest(), "bytes": os.path.getsize(os.path.join(tdir(), name)), "date": (getattr(getattr(L, "TT", None), "data", None) or {}).get("date") or ""})
    with open(ix, "w") as fh: json.dump(idx, fh)
    return 1


def kept():
    """What the archive folder holds beyond raw positions, for the page."""
    out = {"records": [], "proof": None, "timetables": []}
    try: names = sorted(n for n in os.listdir(adir()) if n.startswith("records-") and n.endswith(".sqlite"))
    except OSError: names = []
    for n in names:
        e = {"month": n[8:15], "bytes": os.path.getsize(os.path.join(adir(), n)), "days": 0, "stop_times": 0}
        try:
            c = sqlite3.connect("file:%s?mode=ro" % os.path.join(adir(), n), uri=True, timeout=5)
            try: e["days"], e["stop_times"] = c.execute("SELECT COUNT(*), COALESCE(SUM(stop_times),0) FROM days").fetchone()
            finally: c.close()
        except sqlite3.Error: pass
        out["records"].append(e)
    if os.path.exists(ppath()): out["proof"] = {"bytes": os.path.getsize(ppath()), "at": int(os.path.getmtime(ppath()))}
    try:
        with open(os.path.join(tdir(), "index.json")) as fh: idx = json.load(fh)
    except (OSError, ValueError): idx = []
    out["timetables"] = {"count": len(idx), "bytes": sum(i.get("bytes", 0) for i in idx), "last": idx[-1] if idx else None}
    return out


# ---------- copy to a drive on this machine (ARCHIVE_COPY_DIR), optional ----------

def copy_dir(): return os.environ.get("ARCHIVE_COPY_DIR", "").strip()


def _same(a, b):
    try:
        x, y = os.stat(a), os.stat(b)
        return x.st_size == y.st_size and int(x.st_mtime) <= int(y.st_mtime) + 1
    except OSError: return False


def _copy_tree(src, dst, skip=()):
    n = b = 0
    for root, dirs, files in os.walk(src):
        rel = os.path.relpath(root, src); out = dst if rel == "." else os.path.join(dst, rel)
        os.makedirs(out, exist_ok=True)
        for f in files:
            if f in skip or f.endswith(".tmp"): continue
            a, c = os.path.join(root, f), os.path.join(out, f)
            if _same(a, c): continue
            t = c + ".part"; shutil.copy2(a, t); os.replace(t, c); n += 1; b += os.path.getsize(c)
    return n, b


def copy_to_drive(now=None):
    """Copies the archive folder (positions, records, proof, timetables) and the checked snapshots to ARCHIVE_COPY_DIR/bus-tracker. Only new or changed files are copied.
    Refuses when the folder is not a real mount (an unmounted drive would fill this server's own disk) unless it holds a file called .bus-tracker-ok. None when not set up."""
    root = copy_dir()
    if not root: return None
    now = int(now or time.time()); res = {"at": now, "ok": False, "files": 0, "bytes": 0, "error": "", "path": root}
    try:
        if not os.path.isdir(root): res["error"] = "the folder %s does not exist inside the container" % root; return res
        if not (os.path.ismount(root) or os.path.exists(os.path.join(root, ".bus-tracker-ok"))):
            res["error"] = "%s is not a mounted drive (nothing copied, so this server's own disk is safe). Check the drive is mounted, or create an empty file called .bus-tracker-ok in it." % root; return res
        dst = os.path.join(root, "bus-tracker")
        n1, b1 = _copy_tree(adir(), os.path.join(dst, "archive"), skip=(".fetched",))
        n2, b2 = _copy_tree(bdir(), os.path.join(dst, "backups"), skip=("checks.json",))
        old = sorted(f for f in os.listdir(os.path.join(dst, "backups")) if f.startswith("history-") and f.endswith(".sqlite"))[:-14] if os.path.isdir(os.path.join(dst, "backups")) else []
        for f in old:
            try: os.remove(os.path.join(dst, "backups", f))
            except OSError: pass
        res.update(ok=True, files=n1 + n2, bytes=b1 + b2)
        with open(os.path.join(dst, ".last_copy"), "w") as fh: fh.write(str(now))
    except Exception as e: res["error"] = repr(e)[:200]
    finally:
        try: res["free"] = shutil.disk_usage(root).free
        except OSError: pass
    return res


def drive_status():
    root = copy_dir()
    if not root: return {"set": False}
    try:
        with open(os.path.join(adir(), "last_run.json")) as fh: d = json.load(fh).get("drive")
    except (OSError, ValueError): d = None
    out = {"set": True, "path": root, "last": d}
    try: out["free"] = shutil.disk_usage(root).free
    except OSError: pass
    return out


def run(now=None):
    """One nightly run: copy, then snapshot. Records the result in archive/last_run.json and tells the admins once a day if anything failed."""
    now = int(now or time.time()); t0 = time.time(); res = {"at": now, "ok": False, "copied": 0, "error": "", "snapshots": []}
    RUN["running"] = True; RUN["started"] = now
    try:
        os.makedirs(adir(), exist_ok=True)
        res["copied"] = copy_positions(now)
        res["snapshots"] = snapshot(now)
        for k, fn in (("records", export_records), ("proof", export_proof), ("timetable", keep_timetable), ("drive", copy_to_drive)):    # permanent copies; a failure here is reported but does not stop the rest
            try: res[k] = fn(now)
            except Exception as e: res[k + "_error"] = repr(e)[:150]
        bad = [s for s in res["snapshots"] if not s["ok"]]
        extra = [res[k] for k in ("records_error", "proof_error", "timetable_error") if k in res] + (["drive copy: " + res["drive"]["error"]] if res.get("drive") and res["drive"]["error"] else [])
        if extra: res["error"] = "; ".join(extra)
        elif bad: res["error"] = "; ".join("%s: %s" % (s["name"], s["check"]) for s in bad)
        else: res["ok"] = True
        sz = _sizes(); sz[datetime.datetime.fromtimestamp(now, UTC).strftime("%Y-%m-%d")] = sum(f["bytes"] for f in _archive_files()) + sum(e["bytes"] for e in kept()["records"]) + kept()["timetables"]["bytes"]
        sz = dict(sorted(sz.items())[-60:])
        with open(os.path.join(adir(), "sizes.json"), "w") as f: json.dump(sz, f)
    except Exception as e:
        res["error"] = repr(e)[:200]; H.DEP["log"]("bus archive:", res["error"])
    finally:
        res["seconds"] = round(time.time() - t0, 1); RUN["running"] = False
        try:
            with open(os.path.join(adir(), "last_run.json"), "w") as f: json.dump(res, f)
        except OSError: pass
    if res["error"]:
        day = datetime.datetime.fromtimestamp(now, UTC).strftime("%Y-%m-%d")
        if H.ST.get("archive_told") != day:
            H.ST["archive_told"] = day
            H.tell("Bus archive problem", "The nightly bus archive did not finish cleanly: %s. Positions stay on the server until it does. See Admin, Bus history, Data archive." % res["error"][:200])
    return res


def start(now=None):
    """Runs the archive in its own thread (it takes a while, and the recorder must not pause for it). False when one is already running."""
    if RUN["running"]: return False
    threading.Thread(target=run, args=(now,), daemon=True).start()
    return True


def nightly(lt):
    """Called from the recorder loop with the UK time now: starts one run per day after NIGHT."""
    if (lt.hour, lt.minute) < NIGHT or RUN["running"]: return
    today = lt.strftime("%Y-%m-%d")
    try:
        db = sqlite3.connect(H.dbpath(), timeout=20)
        try:
            if _meta_get(db, "archive_run") == today: return
            _meta_set(db, "archive_run", today)
        finally: db.close()
    except sqlite3.Error: return
    start()


def status(now=None):
    """Everything the Data archive card shows."""
    now = int(now or time.time())
    try:
        with open(os.path.join(adir(), "last_run.json")) as f: last = json.load(f)
    except (OSError, ValueError): last = None
    files = _archive_files(); sz = _sizes(); days = sorted(sz)
    growth = None
    if len(days) >= 2: growth = int((sz[days[-1]] - sz[days[max(0, len(days) - 8)]]) / max(1, min(7, len(days) - 1)))     # bytes a day, over up to the last week
    try: fetched = int(os.path.getmtime(os.path.join(adir(), ".fetched")))
    except OSError: fetched = 0
    dr = (last or {}).get("drive") or {}
    drive_at = int(dr.get("at") or 0) if dr.get("ok") else 0              # a good copy to the drive on this server counts as a copy too
    copied = max(fetched, drive_at); by = "drive" if drive_at and drive_at >= fetched else "machine" if fetched else ""
    try:
        with open(os.path.join(adir(), "restore_test.json")) as f: tested = int(json.load(f).get("at") or 0)
    except (OSError, ValueError): tested = 0
    snaps = [s for s in _read_checks()][-2 * KEEP_SNAPSHOTS:]
    try:
        with open(os.path.join(adir(), "restore_check.json")) as f: rc = json.load(f)
    except (OSError, ValueError): rc = None
    return {"last": last, "running": RUN["running"], "archived_to": archived_to(), "files": files, "total_bytes": sum(f["bytes"] for f in files), "growth": growth,
            "snapshots": snaps, "sizes": [[d, sz[d]] for d in days[-60:]], "days_held": len(days), "fetched": fetched, "copied_at": copied, "copied_by": by, "fetch_age": (now - copied) if copied else None,
            "fetch_state": "never" if not copied else "red" if now - copied > FETCH_RED else "amber" if now - copied > FETCH_AMBER else "ok",
            "restore_tested": tested, "restore_check": rc, "restore_running": RESTORE["running"], "restore_due": (not tested) or now - tested > RESTORE_EVERY, "marker": os.path.join(adir(), ".fetched"), "kept": kept(), "drive": drive_status()}


def restore_check(now=None):
    """A restore test the server can do itself: opens the newest history snapshot read-only, checks it, and compares it with the live file. Records a pass as a restore test.
    Returns {ok, file, at, bytes, integrity, counts, live, newest, why}; never changes the snapshot or the live data."""
    now = int(now or time.time())
    snaps = sorted(f for f in (os.listdir(bdir()) if os.path.isdir(bdir()) else []) if f.startswith("history-") and f.endswith(".sqlite"))
    if not snaps: return {"ok": False, "why": "there is no snapshot to test yet", "at": now}
    path = os.path.join(bdir(), snaps[-1]); res = {"ok": False, "file": snaps[-1], "at": now, "bytes": os.path.getsize(path), "why": ""}
    try:
        c = sqlite3.connect("file:%s?mode=ro" % path, uri=True, timeout=30)
        try:
            res["integrity"] = c.execute("PRAGMA integrity_check").fetchone()[0]
            res["counts"] = {t: c.execute("SELECT COUNT(*) FROM " + t).fetchone()[0] for t in ("stop_times", "runs", "trips", "positions")}
            res["newest"] = c.execute("SELECT MAX(actual) FROM stop_times").fetchone()[0] or 0
        finally: c.close()
        live = sqlite3.connect(H.dbpath(), timeout=30)
        try: res["live"] = {t: live.execute("SELECT COUNT(*) FROM " + t).fetchone()[0] for t in ("stop_times", "runs", "trips")}
        finally: live.close()
    except sqlite3.Error as e:
        res["why"] = "could not open the snapshot: %s" % repr(e)[:100]; return _save_restore(res)
    if res["integrity"] != "ok": res["why"] = "the snapshot failed its integrity check (%s)" % res["integrity"][:60]
    elif not res["counts"]["stop_times"]: res["why"] = "the snapshot has no stop times"
    elif res["counts"]["stop_times"] > res["live"]["stop_times"] * 1.01 + 10 and not _flushed_since(0): res["why"] = "the snapshot has more stop times than the live file"
    else:
        res["ok"] = True; res["why"] = "the snapshot opens, passes its integrity check and holds %s of the %s stop times now in the live file" % (format(res["counts"]["stop_times"], ","), format(res["live"]["stop_times"], ","))
    return _save_restore(res)


RESTORE = {"running": False}


def restore_start(now=None):
    """Runs the restore check in a thread of its own: checking a snapshot of several hundred MB takes longer than a web request may wait. False when one is already running."""
    if RESTORE["running"]: return False
    RESTORE["running"] = True
    def work():
        try: restore_check(now)
        except Exception as e: _save_restore({"ok": False, "at": int(time.time()), "why": "the test crashed: %s" % repr(e)[:100]})
        finally: RESTORE["running"] = False
    threading.Thread(target=work, daemon=True).start()
    return True


def _save_restore(res):
    os.makedirs(adir(), exist_ok=True)
    with open(os.path.join(adir(), "restore_check.json"), "w") as f: json.dump(res, f)
    if res["ok"]: mark_restore_tested(res["at"])
    return res


def mark_restore_tested(now=None):
    os.makedirs(adir(), exist_ok=True)
    with open(os.path.join(adir(), "restore_test.json"), "w") as f: json.dump({"at": int(now or time.time())}, f)


def month_csv(month):
    """A generator of the CSV text of one archive month (header first), for a download that is too big to hold in memory. None for a month that is not archived."""
    if len(month) != 7 or month[4] != "-" or not (month[:4] + month[5:]).isdigit() or not os.path.exists(apath(month)): return None
    def gen():
        c = sqlite3.connect(apath(month), timeout=30)
        try:
            buf = io.StringIO(); w = csv.writer(buf); w.writerow(["time_utc", "ts", "vehicle", "route", "lat", "lon", "recorded_at"]); yield buf.getvalue()
            cur = c.execute("SELECT ts, vehicle, route, lat, lon, rec FROM positions ORDER BY ts")
            while True:
                rows = cur.fetchmany(20000)
                if not rows: break
                buf = io.StringIO(); w = csv.writer(buf)
                for r in rows: w.writerow([datetime.datetime.fromtimestamp(r[0], UTC).strftime("%Y-%m-%d %H:%M:%S"), *r])
                yield buf.getvalue()
        finally: c.close()
    return gen()
