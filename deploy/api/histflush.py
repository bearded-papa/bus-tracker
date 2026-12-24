"""The tuning flush (stage 3 of the bus record): remove data recorded while the recorder was still being tuned, openly.

 * Admin only, and only while the tuning period is open. Setting the "tuning period ends" date is a one-way lock: after it no flush is possible, whatever anyone types.
 * Only service days before today can be flushed (a bus still running keeps its rows). The raw positions in the archive are never touched: a flush removes derived rows
   (stop times, runs, planned trips, daily counts) and the raw record stays as the evidence.
 * Before anything is deleted: a forced, integrity-checked snapshot of the history file, a typed confirmation that names the exact row count, and a reason.
 * Every flush (and the lock) is written to an append-only log that cannot be edited or deleted (SQLite triggers refuse it) and is chained by hashes, shown on the Admin page and exported.
   A flush is never silent.
 * The data suggests what to flush (bad matches, days with a poor match rate) with a ready-written reason, which the admin can edit; the reason is saved in the log.
"""
import csv, datetime, hashlib, io, json, sqlite3, time
import history as H
import histarchive, histproof

MIN_REASON = 12
GOOD_MATCH = 0.6           # a day whose matched share (buses inside the area) is under this is suggested for a flush


def schema(c):
    c.executescript("""CREATE TABLE IF NOT EXISTS flush_log(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, kind TEXT, who TEXT, reason TEXT, scope TEXT, rows TEXT, total INTEGER, snapshot TEXT, prev TEXT, hash TEXT);
        CREATE TRIGGER IF NOT EXISTS flush_log_no_update BEFORE UPDATE ON flush_log BEGIN SELECT RAISE(ABORT, 'the flush log is append-only'); END;
        CREATE TRIGGER IF NOT EXISTS flush_log_no_delete BEFORE DELETE ON flush_log BEGIN SELECT RAISE(ABORT, 'the flush log is append-only'); END;""")


def tuning_end(db=None):
    db = db or H.conn(); r = db.execute("SELECT v FROM meta WHERE k='tuning_end'").fetchone()
    return r[0] if r else ""


def _today():
    return datetime.datetime.now(H.DEP["lib"].LON).strftime("%Y-%m-%d")


def norm(scope):
    """Cleans a scope: {"from": date or "", "to": date or "", "route": text, "suspect": bool}. Empty from/to means from the start / up to yesterday."""
    scope = scope or {}
    def dt(x):
        x = str(x or "").strip()
        if not x: return ""
        datetime.datetime.strptime(x, "%Y-%m-%d"); return x
    last = (datetime.datetime.now(H.DEP["lib"].LON) - datetime.timedelta(days=1)).strftime("%Y-%m-%d")
    f, t = dt(scope.get("from")), dt(scope.get("to"))
    t = min(t, last) if t else last      # today's service day is still being recorded
    if f and f > t: raise ValueError("the start date is after the end date")
    return {"from": f, "to": t, "route": str(scope.get("route") or "").strip()[:20], "suspect": bool(scope.get("suspect"))}


def _where(sc, suspect_ok):
    w = "service_date<=?"; a = [sc["to"]]
    if sc["from"]: w += " AND service_date>=?"; a.append(sc["from"])
    if sc["route"]: w += " AND route=?"; a.append(sc["route"])
    if sc["suspect"] and suspect_ok: w += " AND NOT actual-planned BETWEEN ? AND ?"; a += [H.SUSPECT[0], H.SUSPECT[1]]
    return w, a


def preview(scope, db=None):
    """Exactly what a flush of this scope would remove."""
    db = db or H.conn(); sc = norm(scope); rows = {}
    w, a = _where(sc, True); rows["stop_times"] = db.execute("SELECT COUNT(*) FROM stop_times WHERE " + w, a).fetchone()[0]
    if not sc["suspect"]:      # a bad-match flush removes only the stop times; anything else removes the runs, planned trips and daily counts too
        w, a = _where(sc, False)
        rows["runs"] = db.execute("SELECT COUNT(*) FROM runs WHERE " + w, a).fetchone()[0]
        if sc["route"]: rows["trips"] = db.execute("SELECT COUNT(*) FROM trips WHERE " + w, a).fetchone()[0]
        else: rows["trips"] = db.execute("SELECT COUNT(*) FROM trips WHERE " + w, a).fetchone()[0]
        if not sc["route"]:
            dq = "date<=?" + (" AND date>=?" if sc["from"] else ""); da = [sc["to"]] + ([sc["from"]] if sc["from"] else [])
            rows["daily_counts"] = db.execute("SELECT COUNT(*) FROM daily_stats WHERE " + dq, da).fetchone()[0]
    w, a = _where(sc, True)
    d = db.execute("SELECT MIN(service_date), MAX(service_date) FROM stop_times WHERE " + w, a).fetchone()
    total = sum(rows.values())
    w, a = _where(sc, True)
    by_day = [{"date": r[0], "rows": r[1]} for r in db.execute("SELECT service_date, COUNT(*) FROM stop_times WHERE " + w + " GROUP BY service_date ORDER BY service_date LIMIT 90", a)]
    return {"by_day": by_day, "scope": sc, "rows": rows, "total": total, "first": d[0] or "", "last": d[1] or "", "phrase": "FLUSH %d" % total, "open": not tuning_end(db), "tuning_end": tuning_end(db)}


def _entry_hash(prev, e):
    return hashlib.sha256((prev + "|" + json.dumps(e, sort_keys=True)).encode()).hexdigest()


def _append(db, kind, who, reason, scope, rows, total, snapshot, now):
    prev = db.execute("SELECT hash FROM flush_log ORDER BY id DESC LIMIT 1").fetchone(); prev = prev[0] if prev else "genesis"
    e = {"at": int(now), "kind": kind, "who": who, "reason": reason, "scope": scope, "rows": rows, "total": total, "snapshot": snapshot}
    db.execute("INSERT INTO flush_log(at, kind, who, reason, scope, rows, total, snapshot, prev, hash) VALUES(?,?,?,?,?,?,?,?,?,?)",
               (int(now), kind, who, reason, json.dumps(scope, sort_keys=True), json.dumps(rows, sort_keys=True), total, snapshot, prev, _entry_hash(prev, {**e, "scope": json.dumps(scope, sort_keys=True), "rows": json.dumps(rows, sort_keys=True)})))


def flush(scope, reason, confirm, who, now=None):
    """Runs a flush. Raises ValueError (with the reason in plain words) if it is not allowed or not confirmed; nothing is deleted then."""
    now = int(now or time.time()); db = H.conn()
    if tuning_end(db): raise ValueError("The tuning period has ended (%s): flushing is locked for good." % tuning_end(db))
    reason = str(reason or "").strip()
    if len(reason) < MIN_REASON: raise ValueError("Write the reason (at least %d characters): it is shown to everyone who reads the record." % MIN_REASON)
    p = preview(scope, db)
    if not p["total"]: raise ValueError("There is nothing in that scope to flush.")
    if str(confirm or "").strip() != p["phrase"]: raise ValueError('Type exactly "%s" to confirm.' % p["phrase"])
    snaps = histarchive.snapshot(now)
    hist = [s for s in snaps if s["name"] == "history"]
    if not hist or not hist[0]["ok"]: raise ValueError("The safety snapshot before the flush failed (%s). Nothing was deleted." % (hist[0]["check"] if hist else "no history file"))
    sc = p["scope"]; first = p["first"] or sc["from"] or "0000-00-00"
    with db:
        w, a = _where(sc, True); db.execute("DELETE FROM stop_times WHERE " + w, a)
        if not sc["suspect"]:
            w, a = _where(sc, False); db.execute("DELETE FROM runs WHERE " + w, a); db.execute("DELETE FROM trips WHERE " + w, a)
            if not sc["route"]:
                dq = "date<=?" + (" AND date>=?" if sc["from"] else ""); da = [sc["to"]] + ([sc["from"]] if sc["from"] else [])
                db.execute("DELETE FROM daily_stats WHERE " + dq, da)
        db.execute("DELETE FROM day_hashes WHERE date>=?", (first,))      # the chain is rebuilt from the first affected day; the flush log below records why
        _append(db, "flush", str(who or "admin")[:40], reason[:600], sc, p["rows"], p["total"], hist[0]["file"], now)
    for r in db.execute("SELECT DISTINCT service_date FROM stop_times WHERE service_date>=? AND service_date<? ORDER BY 1", (first, _today())).fetchall(): histproof.hash_day(db, r[0], now)
    forget()
    return {"removed": p["total"], "rows": p["rows"], "snapshot": hist[0]["file"]}


def set_tuning_end(date, confirm, who, now=None):
    """The one-way lock. After this no flush is possible."""
    now = int(now or time.time()); db = H.conn()
    if tuning_end(db): raise ValueError("The tuning period already ended on %s. It cannot be changed." % tuning_end(db))
    datetime.datetime.strptime(str(date), "%Y-%m-%d")
    if str(confirm or "").strip() != "LOCK": raise ValueError('Type exactly "LOCK" to confirm: flushing will be impossible afterwards.')
    with db:
        db.execute("INSERT INTO meta VALUES('tuning_end',?)", (str(date),))
        _append(db, "lock", str(who or "admin")[:40], "Tuning period ends on %s. Flushing is locked for good." % date, {}, {}, 0, "", now)
    forget()
    return {"tuning_end": str(date)}


def log(db=None):
    db = db or H.conn()
    return [{"id": r[0], "at": r[1], "kind": r[2], "who": r[3], "reason": r[4], "scope": json.loads(r[5] or "{}"), "rows": json.loads(r[6] or "{}"), "total": r[7], "snapshot": r[8], "hash": r[9]}
            for r in db.execute("SELECT id, at, kind, who, reason, scope, rows, total, snapshot, hash FROM flush_log ORDER BY id")]


def verify_log(db=None):
    """Recomputes the log's hash chain. Returns (ok, first bad id or 0)."""
    db = db or H.conn(); prev = "genesis"
    for id_, at, kind, who, reason, scope, rows, total, snap, pv, hsh in db.execute("SELECT id, at, kind, who, reason, scope, rows, total, snapshot, prev, hash FROM flush_log ORDER BY id").fetchall():
        e = {"at": at, "kind": kind, "who": who, "reason": reason, "scope": scope, "rows": rows, "total": total, "snapshot": snap}
        if pv != prev or _entry_hash(prev, e) != hsh: return False, id_
        prev = hsh
    return True, 0


_CACHE = {"at": 0, "v": None}
CACHE_SECS = 300


def _agg(db):
    """The two aggregate scans of stop_times the suggestions and the chart share: per service day and per route, with the number of suspect times in each."""
    lo, hi = H.SUSPECT; sus = "SUM(NOT actual-planned BETWEEN %d AND %d)" % (lo, hi)
    days = [(r[0], r[1], r[2] or 0) for r in db.execute("SELECT service_date, COUNT(*), %s FROM stop_times GROUP BY service_date ORDER BY service_date" % sus)]
    routes = [(r[0], r[1], r[2] or 0) for r in db.execute("SELECT route, COUNT(*), %s FROM stop_times WHERE service_date<=? GROUP BY route HAVING %s>=100" % (sus, sus), (norm({})["to"],))]
    return days, routes


def suggest(db=None, agg=None):
    """What looks worth flushing, each with a ready-written reason and the scope that does it. Nothing is flushed by asking."""
    db = db or H.conn(); out = []
    last = norm({})["to"]
    days, routes = agg or _agg(db)
    old = [d for d in days if d[0] <= last]
    k_all = sum(d[2] for d in old); n_all = sum(d[1] for d in old)
    if k_all:
        share = " (%.1f%% of the %s stop times saved)" % (k_all / n_all * 100, format(n_all, ",")) if n_all else ""
        bad = [d[0] for d in old if d[2]]
        out.append({"id": "suspect", "title": "Bad matches", "scope": norm({"suspect": True}), "rows": k_all,
                    "reason": "Removed %s stop times%s that were more than an hour late or 15 minutes early. That size of error comes from a bus being matched to the wrong timetable trip, not from real lateness. Recorded between %s and %s." % (format(k_all, ","), share, bad[0], bad[-1])})
    for date, n, k in old:
        if k >= 50 and k / n >= 0.05:
            out.append({"id": "susday-" + date, "title": "Bad matches on " + date, "scope": {"from": date, "to": date, "suspect": True, "route": ""}, "rows": k,
                        "reason": "Removed %s stop times on %s (%.1f%% of that day's %s) that were more than an hour late or 15 minutes early: a bus matched to the wrong timetable trip, not real lateness." % (format(k, ","), date, k / n * 100, format(n, ","))})
    for route, n, k in sorted(routes, key=lambda r: -r[2])[:8]:
        if k / n >= 0.10:
            out.append({"id": "susroute-" + route, "title": "Bad matches on route " + route, "scope": {"suspect": True, "route": route}, "rows": k,
                        "reason": "Removed %s stop times on route %s (%.0f%% of its %s) that were more than an hour late or 15 minutes early. The route is matched to the wrong trip, so its lateness figures were not trustworthy while tuning." % (format(k, ","), route, k / n * 100, format(n, ","))})
    for date, m, u, o in db.execute("SELECT date, matched, unmatched, outside FROM daily_stats WHERE date<=? ORDER BY date", (last,)).fetchall():
        inside = m + max(0, u - o)
        if inside >= 200 and m / inside < GOOD_MATCH:
            p = preview({"from": date, "to": date}, db)
            if p["total"]: out.append({"id": "day-" + date, "title": "Poor match day " + date, "scope": p["scope"], "rows": p["total"],
                                       "reason": "Removed the whole day %s: only %d%% of the buses that start inside the area (%d of %d) could be matched to a timetable trip, below the %d%% needed for its figures to be trusted." % (date, round(m / inside * 100), m, inside, round(GOOD_MATCH * 100))})
    return out


_BUSY = {"on": False}


def status_async():
    """For the web request: the kept answer at once, or {"pending": True} while it is worked out in a thread of its own, so the request never waits on the big scans."""
    import threading
    if _CACHE["v"] is not None and time.time() - _CACHE["at"] < CACHE_SECS: return _CACHE["v"]
    if not _BUSY["on"]:
        _BUSY["on"] = True
        def work():
            db = None
            try: db = sqlite3.connect(H.dbpath(), timeout=60); status(db, force=True)
            except Exception as e: H.DEP["log"]("flush status:", repr(e)[:120])
            finally:
                if db is not None: db.close()
                _BUSY["on"] = False
        threading.Thread(target=work, daemon=True).start()
    return _CACHE["v"] if _CACHE["v"] is not None else {"pending": True}


def status(db=None, force=False):
    """The flush card's data. The aggregate scans take seconds on a big file, so the answer is kept for CACHE_SECS and dropped after any flush or lock."""
    now = time.time()
    if not force and _CACHE["v"] is not None and now - _CACHE["at"] < CACHE_SECS: return _CACHE["v"]
    db = db or H.conn(); ok, bad = verify_log(db); open_ = not tuning_end(db)
    agg = _agg(db)
    sbd = [{"date": d, "rows": n, "suspect": k} for d, n, k in agg[0][-14:]]
    v = {"suspect_by_day": sbd, "open": open_, "tuning_end": tuning_end(db), "log": log(db)[::-1], "log_ok": ok, "log_bad": bad, "suggestions": suggest(db, agg) if open_ else []}
    _CACHE["v"], _CACHE["at"] = v, now
    return v


def forget():
    _CACHE["v"] = None


def log_csv(db=None):
    db = db or H.conn(); buf = io.StringIO(); w = csv.writer(buf)
    w.writerow(["id", "when_utc", "kind", "who", "reason", "scope", "rows_removed", "total", "snapshot", "hash"])
    for e in log(db): w.writerow([e["id"], datetime.datetime.fromtimestamp(e["at"], datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S"), e["kind"], e["who"], e["reason"], json.dumps(e["scope"], sort_keys=True), json.dumps(e["rows"], sort_keys=True), e["total"], e["snapshot"], e["hash"]])
    return buf.getvalue()
