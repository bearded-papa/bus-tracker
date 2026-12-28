"""Stage 1 of the full train timetable: an admin uploads the Rail Data Marketplace timetable zip, the server keeps it
and reports what is inside (file names, record counts, date range). Nothing is extracted to disk and nothing else
reads the file yet."""
import gzip, io, json, os, re, threading, time, zipfile
import ziplimit

MAX_BYTES = 300 * 1024 * 1024
MAX_READ = 2048 * 1024 * 1024     # most uncompressed bytes the inspection will scan (zip-bomb guard)
MAX_SECONDS = 300
_L = threading.Lock()
_STATE = {"busy": False}


def _dir(): return os.path.join(os.environ.get("DATA_DIR", "/data"), "trains")
def _path(): return os.path.join(_dir(), "timetable.zip")
def _report(): return os.path.join(_dir(), "timetable-report.json")


def save(rfile, length):
    """Stream the request body to disk; returns bytes written. Raises ValueError on a bad size or a non-zip."""
    if length < 100 or length > MAX_BYTES: raise ValueError("The file must be between 100 bytes and 300 MB")
    os.makedirs(_dir(), exist_ok=True)
    part = _path() + ".part"
    got = 0
    try:
        with open(part, "wb") as f:
            while got < length:
                b = rfile.read(min(1 << 20, length - got))
                if not b: raise ValueError("The upload stopped early")
                if got == 0 and b[:4] != b"PK\x03\x04": raise ValueError("That is not a zip file")
                f.write(b); got += len(b)
        os.replace(part, _path())
    finally:
        if os.path.exists(part): os.remove(part)
    try: os.remove(_report())
    except OSError: pass
    return got


def _cif(fh, rep):
    """Count CIF record types (first two characters of each 80-character line) and read the header and dates."""
    counts, dates, stp, tocs = {}, [None, None], {}, set()
    for raw in fh:
        line = raw.decode("latin-1")
        t = line[:2]
        counts[t] = counts.get(t, 0) + 1
        if t == "HD" and "header" not in rep: rep["header"] = line[:80].strip()
        elif t == "BS" and len(line) > 79:
            d1, d2 = line[9:15], line[15:21]
            for d in (d1, d2):
                if d.isdigit() and d != "999999":
                    if dates[0] is None or d < dates[0]: dates[0] = d
                    if dates[1] is None or d > dates[1]: dates[1] = d
            stp[line[79]] = stp.get(line[79], 0) + 1
        elif t == "BX" and len(line) > 13: tocs.add(line[11:13])
    rep.update(records=counts, schedule_dates_yymmdd=dates, stp_indicators=stp, operators=len(tocs))


def inspect():
    """Read the saved zip and write the report. Runs in a thread."""
    t0 = time.time(); rep = {"at": int(t0), "size": 0, "members": []}
    try:
        p = _path(); rep["size"] = os.path.getsize(p)
        ziplimit.check_members(p)       # too many entries: refused before the zip is opened
        with zipfile.ZipFile(p) as z:
            infos = z.infolist()
            rep["members"] = [{"name": i.filename, "bytes": i.file_size, "packed": i.compress_size} for i in infos[:40]]
            rep["member_count"] = len(infos)
            total, left = 0, [MAX_READ]   # `left` counts the bytes that really come out, not what the zip claims
            for i in infos:
                total += i.file_size
                if total > MAX_READ: rep["note"] = "Too large to scan fully; looked at the first files only"; break
                n = i.filename.lower()
                if n.endswith("/"): continue
                with z.open(i) as raw:
                    if n.endswith(".gz"): fh, n = gzip.GzipFile(fileobj=raw), n[:-3]
                    else: fh = raw
                    head = fh.read(400)
                    rest = io.BytesIO(head)
                if n.endswith((".mca", ".cif")) or head[:2] == b"HD":
                    rep["kind"] = "CIF"
                    with z.open(i) as raw2:
                        fh2 = gzip.GzipFile(fileobj=raw2) if i.filename.lower().endswith(".gz") else raw2
                        _cif(ziplimit.Capped(fh2, MAX_READ, t0 + MAX_SECONDS, left), rep)
                elif n.endswith(".xml") or head.lstrip()[:5] == b"<?xml":
                    rep.setdefault("kind", "XML")
                    cnt = 0
                    with z.open(i) as raw2:
                        fh2 = gzip.GzipFile(fileobj=raw2) if i.filename.lower().endswith(".gz") else raw2
                        for ln in ziplimit.Capped(fh2, MAX_READ, t0 + MAX_SECONDS, left): cnt += len(re.findall(rb"<(?:\w+:)?Journey[ >]", ln))
                    rep.setdefault("journeys", 0); rep["journeys"] += cnt
                    rep.setdefault("first_bytes", head[:200].decode("latin-1"))
                else:
                    rep.setdefault("first_bytes_" + i.filename[:30], head[:120].decode("latin-1", "replace"))
                if time.time() - t0 > MAX_SECONDS: rep["note"] = "Stopped after 5 minutes"; break
        rep.setdefault("kind", "unknown")
    except Exception as e:
        rep["error"] = str(e)[:200] or e.__class__.__name__
    rep["seconds"] = round(time.time() - t0, 1)
    try:
        with open(_report() + ".tmp", "w") as f: json.dump(rep, f)
        os.replace(_report() + ".tmp", _report())
    finally:
        with _L: _STATE["busy"] = False


def start():
    with _L:
        if _STATE["busy"]: return False
        _STATE["busy"] = True
    threading.Thread(target=inspect, daemon=True).start()
    return True


def status():
    with _L: busy = _STATE["busy"]
    out = {"have": os.path.exists(_path()), "busy": busy}
    if out["have"]:
        out["size"] = os.path.getsize(_path()); out["uploaded"] = int(os.path.getmtime(_path()))
        try:
            with open(_report()) as f: out["report"] = json.load(f)
        except (OSError, ValueError): pass
    return out


OLD_DAYS = 14     # admins are reminded from here
STALE_DAYS = 30   # everyone is warned from here


def age_days(now=None):
    """Whole days since the file was uploaded; None when there is none."""
    try: up = os.path.getmtime(_path())
    except OSError: return None
    return max(0, int(((time.time() if now is None else now) - up) // 86400))


def age_info(now=None):
    d = age_days(now)
    return {"have": d is not None, "days": d, "old": d is not None and d >= OLD_DAYS, "stale": d is not None and d >= STALE_DAYS}


def _remind_path(): return os.path.join(_dir(), "remind.json")


def remind_due(now=None, every=7 * 86400):
    """True when the file is old and admins have not been told in the last `every` seconds. Call remind_done() after telling them."""
    now = time.time() if now is None else now
    if not age_info(now)["old"]: return False
    try:
        with open(_remind_path()) as f: last = float(json.load(f).get("last") or 0)
    except (OSError, ValueError, TypeError): last = 0
    return now - last >= every


def remind_done(now=None):
    try:
        os.makedirs(_dir(), exist_ok=True)
        with open(_remind_path(), "w") as f: json.dump({"last": time.time() if now is None else now}, f)
    except OSError: pass


# ---- automatic intake: Rail Data Marketplace sends the zip by SFTP into an inbox folder; this picks it up ----
def _inbox(): return os.environ.get("TRAIN_INBOX") or os.path.join(_dir(), "inbox")
def _last_path(): return os.path.join(_dir(), "inbox-last.json")
_SEEN = {}   # name -> (size, mtime) at the previous scan: a file is finished when it did not change between two scans


def _zips():
    try: names = os.listdir(_inbox())
    except OSError: return []
    out = []
    for n in names:
        p = os.path.join(_inbox(), n)
        if n.lower().endswith(".zip") and os.path.isfile(p):
            try: st = os.stat(p)
            except OSError: continue
            out.append((n, p, st.st_size, st.st_mtime))
    return sorted(out, key=lambda x: x[3], reverse=True)


def inbox_status():
    """The inbox folder, the files waiting in it, and what the last pick-up did (kept across restarts)."""
    out = {"dir": _inbox(), "waiting": [n for n, _, _, _ in _zips()], "last": None}
    try:
        with open(_last_path()) as f: out["last"] = json.load(f)
    except (OSError, ValueError): pass
    return out


def _note(rec):
    try:
        os.makedirs(_dir(), exist_ok=True)
        with open(_last_path(), "w") as f: json.dump(rec, f)
    except OSError: pass


def inbox_scan(now=None, busy=False):
    """Install the newest finished zip from the inbox as the timetable file. Returns the note about it, or None when nothing was picked up.
    Not while a file is being read or an index built (busy): it waits for the next scan. A file that is not a zip is renamed .rejected."""
    now = time.time() if now is None else now
    files = _zips()
    cur = {n: (sz, mt) for n, _, sz, mt in files}
    ready = [f for f in files if _SEEN.get(f[0]) == cur[f[0]]]
    _SEEN.clear(); _SEEN.update(cur)
    if not ready or busy: return None
    n, p, size, mt = ready[0]
    rec = {"t": int(now), "name": n[:80], "size": size}
    try:
        with open(p, "rb") as f: head = f.read(4)
        if size < 100 or size > MAX_BYTES: raise ValueError("The file must be between 100 bytes and 300 MB")
        if head != b"PK\x03\x04": raise ValueError("That is not a zip file")
        os.makedirs(_dir(), exist_ok=True)
        try: os.replace(p, _path())
        except OSError:   # the inbox is on another disk: copy next to the target first so the swap is still one step
            import shutil
            part = _path() + ".part"
            try: shutil.copyfile(p, part); os.replace(part, _path())
            finally:
                if os.path.exists(part): os.remove(part)
            os.remove(p)
        os.utime(_path(), (now, now))   # the age reminder counts from when it arrived, not from the sender's file date
        try: os.remove(_report())
        except OSError: pass
        for o, op, _, _ in files:   # older copies are no longer needed
            if o != n and os.path.exists(op):
                try: os.remove(op)
                except OSError: pass
        rec["ok"] = True
    except (ValueError, OSError) as e:
        rec["ok"] = False; rec["why"] = str(e)[:160]
        try: os.replace(p, p + ".rejected")
        except OSError: pass
    _note(rec)
    return rec


def delete():
    for p in (_path(), _report(), _remind_path()):
        try: os.remove(p)
        except OSError: pass
