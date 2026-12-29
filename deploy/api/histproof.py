"""Credibility of the bus record (stage 2): what makes the saved figures checkable by someone who does not trust them.

 * Method log: a visible list of every version of the recorder's matching rules (date, what, why). A fingerprint of the rules in the code is compared with the newest entry, so a rule
   that changes without a log entry shows red on the page (and fails a test). Every stop time is stamped with the method version in force when it was recorded (looked up by its time).
 * Chained daily hashes: each night a SHA-256 of that service day's stop times and runs, including the previous day's hash, so editing any earlier row breaks every hash after it.
 * Daily match counts (the match-rate trend), a timetable change log, a list of routes with too little data to judge, and downloads of the raw rows and the gaps.
Nothing here changes what the recorder saves or what the map and alerts do.
"""
import csv, datetime, hashlib, inspect, io, json, os, sqlite3, time
import history as H

# Every change to the recorder's rules gets a line here BEFORE it ships: version, date, what changed, why. `fp` is the fingerprint of the rules (see fingerprint()) for the newest entry.
METHOD_LOG = [
    {"version": "1", "date": "2026-12-22", "what": "Recorder started. A bus is matched to a timetable trip by route, first stop and planned start within 2 minutes (and the company when both sides give one). Two sightings more than 10 minutes apart are not joined into a passing time, and a bus more than 300 m from its trip's line is not on it.", "why": "First version.", "fp": ""},
    {"version": "2", "date": "2026-12-23", "what": "Stop times more than an hour late or 15 minutes early are kept but marked suspect: left out of the averages and listed on their own. Matching itself did not change.", "why": "The Day 1 check showed stops averaging 87 to 97 minutes late, which is a bad match, not lateness.", "fp": "fbd35b991121"},
    {"version": "3", "date": "2026-12-24", "what": "Two rules added. (1) A position along the trip that leaps further in one check than the timetable allows for the time between the two checks (more than twice the gap plus 5 minutes) saves no stop times; the run carries on from that check. (2) When most new runs of a company only fit the timetable with an hour added to the feed's planned start (at least 8 such runs and four times as many as fit as given), that company's planned starts are read with the hour added from then on, and a line is added to this log when it happens. Rows saved earlier are not changed.", "why": "The example runs for routes 384 and 325 had every stop stamped within a minute, and routes 471 and 163 (Bee Network) ran about 70 minutes late from the first stop because the feed's planned start is an hour early.", "fp": "f67e49c7f253"},
    {"version": "4", "date": "2026-12-24", "what": "A planned start that is more than 12 hours from the time the bus was recorded has the wrong date in the feed, so whole days are added or taken off it before the stop times are worked out. The time of day is not changed. Rows saved earlier are not changed.", "why": "The example run for route 34 had every stop exactly 24 hours late (planned 07:00, recorded 07:00 the next day): the feed gave yesterday's date with today's time.", "fp": "de0caf93f302"},
    {"version": "5", "date": "2026-12-29", "what": "A new run whose first position is more than 45 minutes from the schedule of the trip it was matched to is tried against the route's other trips from the same first stop. When one of them fits the bus's position and clock time to within 10 minutes, the run is saved under that trip, with that trip's own planned times, for that run only. Rows saved earlier are not changed.", "why": "The example run for route 477 had a planned start of 24 Dec 10:16 on 29 Dec: the bus was really running the 11:16 trip, so every stop looked an hour late.", "fp": "08deb1b68fe2"},
]
DAYS_SHOWN = 14
MIN_ROWS = 30                      # a route with fewer saved stop times than this in 7 days is "too little data to judge"
_daily = {}                        # (date) -> {"matched": n, "unmatched": n, "outside": n} waiting to be added to the daily_stats table


def fingerprint():
    """A short hash of the rules that decide what is saved: the numbers and the matching function's own text. Changes when a rule changes."""
    parts = [repr((H.MAX_GAP, H.MAX_OFF, H.SUSPECT, H.ON_TIME, H.KEEP_POSITIONS, H.JUMP, H.DAYFIX, H.REFIT)), inspect.getsource(H.match), inspect.getsource(H._learn), inspect.getsource(H.refit)]
    return hashlib.sha256("\n".join(parts).encode()).hexdigest()[:12]


def schema(c):
    c.executescript("""CREATE TABLE IF NOT EXISTS method_log(version TEXT, at INTEGER, fp TEXT, what TEXT, why TEXT);
        CREATE TABLE IF NOT EXISTS day_hashes(date TEXT PRIMARY KEY, hash TEXT, prev TEXT, rows INTEGER, at INTEGER);
        CREATE TABLE IF NOT EXISTS daily_stats(date TEXT PRIMARY KEY, matched INTEGER, unmatched INTEGER, outside INTEGER);
        CREATE TABLE IF NOT EXISTS timetable_log(at INTEGER, date TEXT, trips INTEGER, stops INTEGER);
        CREATE TABLE IF NOT EXISTS reseal_log(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, at INTEGER, who TEXT, date TEXT, reason TEXT, old_hash TEXT, old_rows INTEGER, new_hash TEXT, new_rows INTEGER, rechained INTEGER, prev TEXT, hash TEXT);""")
    for t, k in (("day_hashes", "st"), ("day_hashes", "rn"), ("reseal_log", "kind")):     # columns added after the first version of a table
        if k not in {r[1] for r in c.execute("PRAGMA table_info(%s)" % t)}: c.execute("ALTER TABLE %s ADD COLUMN %s TEXT" % (t, k))


def _midnight(date):
    return int(datetime.datetime.strptime(date, "%Y-%m-%d").replace(tzinfo=H.DEP["lib"].LON).timestamp())


def record_method(db=None, now=None):
    """Makes sure the history file holds the method log: every logged version once, and an 'unlogged' entry when the rules in the code differ from the newest logged one."""
    db = db or H.conn(); now = int(now or time.time())
    have = {r[0] for r in db.execute("SELECT version FROM method_log")}
    for m in METHOD_LOG:
        if m["version"] not in have:
            db.execute("INSERT INTO method_log VALUES(?,?,?,?,?)", (m["version"], _midnight(m["date"]) if m["version"] == "1" or not have else now, m["fp"], m["what"], m["why"]))
    fp = fingerprint(); last = db.execute("SELECT fp FROM method_log ORDER BY at DESC, rowid DESC LIMIT 1").fetchone()
    if METHOD_LOG[-1]["fp"] != fp and not db.execute("SELECT 1 FROM method_log WHERE fp=?", (fp,)).fetchone():
        db.execute("INSERT INTO method_log VALUES(?,?,?,?,?)", ("unlogged", now, fp, "The matching rules in the code changed without an entry in the method log.", "Not explained: this should not happen."))
    db.commit()


def log_shift(op, evidence, db=None, now=None):
    """A line in the method log for the moment a company's planned start is first read with an hour added, so the change is visible and dated, not only a saved setting."""
    db = db or H.conn()
    db.execute("INSERT INTO method_log VALUES(?,?,?,?,?)", ("shift " + op, int(now or time.time()), fingerprint(),
               "From now on %s planned starts are read with 60 minutes added. Runs saved before this keep the planned start the feed gave." % op,
               "The feed gives this company's planned start an hour early: %d recent new runs fit the timetable only with the hour added, %d fit as given (%d fit neither)." % (evidence["shift"], evidence["ok"], evidence["other"])))
    db.commit()


def method_at(db, ts):
    """The method version in force at time ts (the newest log entry that had started)."""
    r = db.execute("SELECT version FROM method_log WHERE at<=? ORDER BY at DESC, rowid DESC LIMIT 1", (ts,)).fetchone()
    return r[0] if r else ""


def bump(date, field):
    d = _daily.setdefault(date, {"matched": 0, "unmatched": 0, "outside": 0}); d[field] += 1


def flush_daily(db):
    for date, d in list(_daily.items()):
        db.execute("INSERT OR IGNORE INTO daily_stats VALUES(?,0,0,0)", (date,))
        db.execute("UPDATE daily_stats SET matched=matched+?, unmatched=unmatched+?, outside=outside+? WHERE date=?", (d["matched"], d["unmatched"], d["outside"], date))
        _daily.pop(date, None)


def timetable_seen(d, mt, db):
    """Logs the moment a different timetable file is loaded."""
    last = db.execute("SELECT v FROM meta WHERE k='tt_mt'").fetchone()
    if last and last[0] == str(mt): return
    db.execute("INSERT INTO timetable_log VALUES(?,?,?,?)", (int(time.time()), d.get("date") or "", len(d.get("trips") or []), len(d.get("stops") or [])))
    db.execute("INSERT OR REPLACE INTO meta VALUES('tt_mt',?)", (str(mt),))


def _day_parts(db, date):
    """The day's digest (stop times then runs, as it always was), its row count, and a separate digest for each table, so a later mismatch can say which table differs."""
    h = hashlib.sha256(); n = 0; parts = {}
    for table, cols in (("stop_times", "aimed, route, origin, vehicle, stop_idx, stop, planned, actual, gap, kind, operator"), ("runs", "aimed, route, origin, vehicle, first_seen, last_seen, samples, operator")):
        hp = hashlib.sha256()
        for r in db.execute("SELECT %s FROM %s WHERE service_date=? ORDER BY aimed, route, origin, vehicle%s" % (cols, table, ", stop_idx" if table == "stop_times" else ""), (date,)):
            line = ("|".join(map(str, r)) + "\n").encode(); h.update(line); hp.update(line); n += 1
        parts[table] = hp.hexdigest()
    return h.hexdigest(), n, parts


def _day_digest(db, date):
    dg, n, _ = _day_parts(db, date); return dg, n


def hash_day(db, date, now=None):
    """Adds the chained hash for one service day (once). The hash covers the day's rows and the previous day's hash."""
    if db.execute("SELECT 1 FROM day_hashes WHERE date=?", (date,)).fetchone(): return False
    prev = db.execute("SELECT hash FROM day_hashes ORDER BY date DESC LIMIT 1").fetchone(); prev = prev[0] if prev else "genesis"
    dg, n, parts = _day_parts(db, date)
    db.execute("INSERT INTO day_hashes(date, hash, prev, rows, at, st, rn) VALUES(?,?,?,?,?,?,?)", (date, hashlib.sha256((prev + "|" + date + "|" + dg).encode()).hexdigest(), prev, n, int(now or time.time()), parts["stop_times"], parts["runs"])); db.commit()
    return True


def nightly(day, db=None):
    """Called once the day `day` (YYYY-MM-DD) is over: hashes it, and any earlier day that has rows and is missing from the chain (in date order)."""
    db = db or H.conn()
    last = db.execute("SELECT MAX(date) FROM day_hashes").fetchone()[0] or ""
    dates = [r[0] for r in db.execute("SELECT DISTINCT service_date FROM stop_times WHERE service_date>? AND service_date<=? ORDER BY 1", (last, day))]
    for d in dates: hash_day(db, d)
    return dates


def verify(db=None):
    """Recomputes the chain from the data. Returns (ok, first_bad_date or '', days_checked)."""
    db = db or H.conn(); prev = "genesis"; n = 0
    for date, hsh, pv, rows in db.execute("SELECT date, hash, prev, rows FROM day_hashes ORDER BY date").fetchall():
        dg, cnt = _day_digest(db, date); n += 1
        if pv != prev or hashlib.sha256((prev + "|" + date + "|" + dg).encode()).hexdigest() != hsh or cnt != rows: return False, date, n
        prev = hsh
    return True, "", n


RESEAL_MIN_REASON = 20


def reseal_phrase(date): return "RESEAL " + date


def reseal(date, reason, confirm, who, now=None, db=None):
    """Seals a broken day again, in the open. Only the first day that fails the check can be re-sealed, and only when every later day still matches the old chain, so this can
    never hide a second problem. The old hash and row count, the new ones and the reason go into reseal_log (hash-chained, append-only, in the proof file and the CSV); the day's
    rows are not touched, and later days are chained on to the new hash. Raises ValueError, with nothing changed, if it is not allowed or not confirmed."""
    db = db or H.conn(); now = int(now or time.time()); date = str(date or "").strip()
    reason = str(reason or "").strip()
    if len(reason) < RESEAL_MIN_REASON: raise ValueError("Write the reason (at least %d characters): it is shown to everyone who reads the record." % RESEAL_MIN_REASON)
    if str(confirm or "").strip() != reseal_phrase(date): raise ValueError('Type exactly "%s" to confirm.' % reseal_phrase(date))
    # One pass over the days (each day's rows are read once: on a big file this takes a while): find the first broken day, check every later day still matches the old chain,
    # and keep each day's digest so the later days can be chained on to the new hash without reading them again.
    rows = db.execute("SELECT date, hash, prev, rows FROM day_hashes ORDER BY date").fetchall()
    prev = "genesis"; old = None; base = "genesis"; later = []
    for d, h, pv, cnt in rows:
        dg, c, pt = _day_parts(db, d)
        good = pv == prev and hashlib.sha256((prev + "|" + d + "|" + dg).encode()).hexdigest() == h and c == cnt
        if old is None:
            if not good:
                if d != date: raise ValueError("Only the first broken day (%s) can be re-sealed." % d)
                old = (d, h, pv, cnt); base = prev; new_dg, new_cnt, new_pt = dg, c, pt
        elif not good: raise ValueError("%s also fails the check, so this is not one late day. Nothing was changed." % d)
        else: later.append((d, dg, c, pt))
        prev = h
    if old is None: raise ValueError("Every daily hash matches: there is nothing to re-seal.")
    nh = hashlib.sha256((base + "|" + date + "|" + new_dg).encode()).hexdigest(); cnt = new_cnt
    with db:
        db.execute("UPDATE day_hashes SET hash=?, rows=?, at=?, st=?, rn=? WHERE date=?", (nh, cnt, now, new_pt["stop_times"], new_pt["runs"], date))
        prev = nh
        for d, dgl, c, ptl in later:
            h = hashlib.sha256((prev + "|" + d + "|" + dgl).encode()).hexdigest()
            db.execute("UPDATE day_hashes SET hash=?, prev=?, st=?, rn=? WHERE date=?", (h, prev, ptl["stop_times"], ptl["runs"], d)); prev = h
        last = db.execute("SELECT hash FROM reseal_log ORDER BY id DESC LIMIT 1").fetchone(); lp = last[0] if last else "genesis"
        e = "|".join(map(str, (lp, now, who, date, reason, old[1], old[3], nh, cnt, len(later))))
        db.execute("INSERT INTO reseal_log(kind, at, who, date, reason, old_hash, old_rows, new_hash, new_rows, rechained, prev, hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                   ("reseal", now, str(who or "admin")[:40], date, reason[:600], old[1], old[3], nh, cnt, len(later), lp, hashlib.sha256(e.encode()).hexdigest()))
    return {"date": date, "old_rows": old[3], "new_rows": cnt, "rechained": len(later)}


_JOB = {"state": "idle"}


def reseal_start(date, reason, confirm, who):
    """Checks the reason and the typed phrase at once, then does the re-seal in a thread (reading every day's rows takes longer than the web server waits). The page asks status()
    for reseal_job until it says done or failed."""
    import threading
    date = str(date or "").strip(); reason = str(reason or "").strip()
    if _JOB.get("state") == "running": raise ValueError("A re-seal is already running.")
    if len(reason) < RESEAL_MIN_REASON: raise ValueError("Write the reason (at least %d characters): it is shown to everyone who reads the record." % RESEAL_MIN_REASON)
    if str(confirm or "").strip() != reseal_phrase(date): raise ValueError('Type exactly "%s" to confirm.' % reseal_phrase(date))
    _JOB.clear(); _JOB.update({"state": "running", "date": date, "at": int(time.time())})

    def run():
        try: r = reseal(date, reason, confirm, who); _JOB.update({"state": "done", "result": r, "ended": int(time.time())})
        except ValueError as e: _JOB.update({"state": "failed", "error": str(e), "ended": int(time.time())})
        except Exception as e: _JOB.update({"state": "failed", "error": "Unexpected error: " + repr(e)[:160], "ended": int(time.time())})
        try: H.forget_status()
        except Exception: pass
    threading.Thread(target=run, daemon=True, name="reseal").start()
    return {"started": True, "date": date}


def reseal_note(date, text, who, now=None, db=None):
    """Adds a correction note beside a day's re-seal entry. The entry is never edited: the note is a new line in the same hash-chained log."""
    db = db or H.conn(); now = int(now or time.time()); date = str(date or "").strip(); text = str(text or "").strip()
    if not db.execute("SELECT 1 FROM reseal_log WHERE date=? AND COALESCE(kind,'reseal')='reseal'", (date,)).fetchone(): raise ValueError("%s has not been re-sealed." % date)
    if len(text) < RESEAL_MIN_REASON: raise ValueError("Write the note (at least %d characters)." % RESEAL_MIN_REASON)
    with db:
        last = db.execute("SELECT hash FROM reseal_log ORDER BY id DESC LIMIT 1").fetchone(); lp = last[0] if last else "genesis"
        e = "|".join(map(str, (lp, now, who, date, text, "note")))
        db.execute("INSERT INTO reseal_log(kind, at, who, date, reason, old_hash, old_rows, new_hash, new_rows, rechained, prev, hash) VALUES('note',?,?,?,?,'',0,'',0,0,?,?)",
                   (now, str(who or "admin")[:40], date, text[:600], lp, hashlib.sha256(e.encode()).hexdigest()))
    return {"date": date}


def reseal_entries(db):
    return [{"kind": r[8] or "reseal", "at": r[0], "who": r[1], "date": r[2], "reason": r[3], "old_hash": r[4], "old_rows": r[5], "new_hash": r[6], "new_rows": r[7]}
            for r in db.execute("SELECT at, who, date, reason, old_hash, old_rows, new_hash, new_rows, kind FROM reseal_log ORDER BY id")]


def diagnose(db, date):
    """Why a day's hash no longer matches, in numbers: when it was sealed, how many rows it held then and holds now, and how many of the rows now in it were saved after that
    (a stop time recorded after the seal, or a bus first seen after it). Nothing is changed."""
    r = db.execute("SELECT hash, prev, rows, at, st, rn FROM day_hashes WHERE date=?", (date,)).fetchone()
    if not r: return {}
    _, cnt, pt = _day_parts(db, date); at = r[3]
    changed = [name for name, was, now_ in (("stop times", r[4], pt["stop_times"]), ("runs", r[5], pt["runs"])) if was and was != now_] if r[4] and r[5] else None
    late = db.execute("SELECT COUNT(*) FROM stop_times WHERE service_date=? AND actual>?", (date, at)).fetchone()[0] + db.execute("SELECT COUNT(*) FROM runs WHERE service_date=? AND first_seen>?", (date, at)).fetchone()[0]
    return {"date": date, "sealed_at": at, "rows_then": r[2], "rows_now": cnt, "late": late, "changed": changed}


def gap_kinds(db):
    """The periods with no data grouped by their stated reason, most common first."""
    out = {}
    for (why,) in db.execute("SELECT why FROM gaps"):
        k = (why or "").split(":")[0].strip()[:60] or "unknown"
        if "IndexError" in (why or ""): k = "recorder error at the timetable change"
        out[k] = out.get(k, 0) + 1
    return [{"why": k, "n": v} for k, v in sorted(out.items(), key=lambda kv: -kv[1])[:6]]


def status(db=None):
    db = db or H.conn(); out = {}
    out["method_fp"] = fingerprint(); out["method_ok"] = METHOD_LOG[-1]["fp"] == out["method_fp"]
    out["method_log"] = [{"version": r[0], "at": r[1], "what": r[2], "why": r[3]} for r in db.execute("SELECT version, at, what, why FROM method_log ORDER BY at, rowid")]
    ok, bad, n = verify(db)
    out["chain"] = {"ok": ok, "bad": bad, "days": n}
    if not ok and bad:
        try: out["chain"]["why"] = diagnose(db, bad)
        except Exception as e: out["chain"]["why"] = {"error": repr(e)[:80]}
    out["gap_kinds"] = gap_kinds(db)
    out["reseal_job"] = dict(_JOB); out["reseals"] = reseal_entries(db); out["reseal_phrase"] = reseal_phrase(bad) if (not ok and bad) else ""
    out["hashes"] = [{"date": r[0], "hash": r[1], "rows": r[2]} for r in db.execute("SELECT date, hash, rows FROM day_hashes ORDER BY date DESC LIMIT ?", (DAYS_SHOWN,))]
    out["trend"] = [{"date": r[0], "matched": r[1], "unmatched": r[2], "outside": r[3]} for r in db.execute("SELECT date, matched, unmatched, outside FROM daily_stats ORDER BY date DESC LIMIT ?", (DAYS_SHOWN,))][::-1]
    out["timetables"] = [{"at": r[0], "date": r[1], "trips": r[2], "stops": r[3]} for r in db.execute("SELECT at, date, trips, stops FROM timetable_log ORDER BY at DESC LIMIT 8")]
    out["gap_count"] = db.execute("SELECT COUNT(*) FROM gaps").fetchone()[0]
    wk = int(time.time()) - 7 * 86400
    cl = db.execute("SELECT MAX(substr(k,8)) FROM meta WHERE k LIKE 'closed:%'").fetchone()[0]
    few = []
    if cl:
        have = {r[0]: r[1] for r in db.execute("SELECT route, COUNT(*) FROM stop_times WHERE actual>=? GROUP BY route", (wk,))}
        for route, trips in db.execute("SELECT route, COUNT(*) FROM trips WHERE service_date=? GROUP BY route ORDER BY COUNT(*) DESC", (cl,)):
            if have.get(route, 0) < MIN_ROWS: few.append({"route": route, "trips": trips, "rows": have.get(route, 0)})
    out["cannot_judge"] = few[:12]; out["cannot_judge_total"] = len(few)
    return out


def _stream(db, sql, args, header, extra=None):
    buf = io.StringIO(); w = csv.writer(buf); w.writerow(header); yield buf.getvalue()
    cur = db.execute(sql, args)
    while True:
        rows = cur.fetchmany(20000)
        if not rows: break
        buf = io.StringIO(); w = csv.writer(buf)
        for r in rows: w.writerow(extra(r) if extra else r)
        yield buf.getvalue()


def stop_times_all():
    """Every saved stop time, as streamed CSV text, with the method version in force when each was recorded."""
    db = sqlite3.connect(H.dbpath(), timeout=30)
    ver = [(r[0], r[1]) for r in db.execute("SELECT at, version FROM method_log ORDER BY at, rowid")]
    def m(ts):
        v = ""
        for at, x in ver:
            if at <= ts: v = x
        return v
    def gen():
        try:
            yield from _stream(db, "SELECT service_date, route, operator, origin, vehicle, stop, planned, actual, actual-planned, kind, gap FROM stop_times ORDER BY actual", (),
                               ["service_date", "route", "operator", "origin", "vehicle", "stop_id", "planned_utc", "actual_utc", "late_seconds", "kind", "gap_seconds", "method"], lambda r: (*r, m(r[7])))
        finally: db.close()
    return gen()


def gaps_csv():
    db = sqlite3.connect(H.dbpath(), timeout=30)
    try:
        return "".join(_stream(db, "SELECT started, ended, why FROM gaps ORDER BY started", (), ["started_utc_epoch", "ended_utc_epoch", "why"]))
    finally: db.close()


def hashes_csv():
    db = sqlite3.connect(H.dbpath(), timeout=30)
    try:
        return "".join(_stream(db, "SELECT date, hash, prev, rows FROM day_hashes ORDER BY date", (), ["date", "hash", "previous_hash", "rows"]))
    finally: db.close()
