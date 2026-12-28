"""Stage 0 check of the BODS cancellations feed (SIRI-SX /cancellations/). Nothing here sends a message or changes any alert.

It only answers: does the feed carry cancellations for the operators this server's areas use, and do they match the right trips?
The feed's shape was not known when this was written, so the parser is forgiving (namespaces ignored, a few likely field names tried) and keeps:
  - one raw sample (first records, as sent) and the list of field names seen, for the admin to look at;
  - per planned day, each cancelled trip once (route, operator, first stop, planned start), whether its first stop is inside the downloaded areas,
    and how it compares with the bus record (a cancelled trip that the recorder saw running means the match or the feed is wrong).
A failed or old fetch is reported as such, never as "no cancellations".
"""
import collections, datetime, gzip, io, json, os, threading, time, urllib.parse, urllib.request, zipfile
import xml.etree.ElementTree as ET

URL = os.environ.get("CANCELLATIONS_URL", "https://data.bus-data.dft.gov.uk/api/v1/siri-sx/cancellations/")
EVERY = int(os.environ.get("CANCELLATIONS_SECONDS", "300"))
KEEP_DAYS = 8
MAX_TRIPS_PER_DAY = 20000
SAMPLE_BYTES = 200_000
SAMPLE_V = 2     # raise when the parser changes so the saved sample is made again
DATA = {"made": None, "error": None, "records": 0, "flagged": 0, "fields": {}, "dir": None, "ids": None, "seen": None}
LOCK = threading.Lock()
KEY = ""
_log = print
_days = {}      # "YYYY-MM-DD" -> {trip key: [operator, in_area (1/0/None), comparison]}
_loaded = [False]

LINE = ("PublishedLineName", "LineRef")
OP = ("OperatorRef",)
ORIGIN = ("OriginRef", "FirstStopRef", "OriginStopPointRef")
AIMED = ("OriginAimedDepartureTime", "AimedDepartureTime", "StartTime", "DepartureTime")
JREF = ("DatedVehicleJourneyRef", "VehicleJourneyRef", "DatedVehicleJourneyCode")


def init(data_dir, key, log, ids_fn=None, seen_fn=None):
    """ids_fn() -> the set of stop ids in the downloaded areas' timetable (None if unknown); seen_fn(route, origin, aimed_epoch) -> 'seen' | 'none' | 'n/a'."""
    global KEY, _log
    KEY, _log = key, log
    DATA["dir"] = os.path.join(data_dir, "cancellations"); DATA["ids"] = ids_fn; DATA["seen"] = seen_fn


def local(el):
    return el.tag.rsplit("}", 1)[-1] if isinstance(el.tag, str) else ""


def flat(el):
    """First text of each distinct tag name inside el (the element itself included)."""
    f = {}
    for x in el.iter():
        n = local(x)
        if n and (x.text or "").strip(): f.setdefault(n, x.text.strip())
    return f


def pick(f, names):
    for n in names:
        if f.get(n): return f[n]
    return ""


def when(s):
    if not s: return None
    try: d = datetime.datetime.fromisoformat(s.strip().replace("Z", "+00:00"))
    except ValueError: return None
    return d if d.tzinfo else d.replace(tzinfo=datetime.timezone.utc)


def _is_cancel(f):
    if (f.get("Cancellation") or "").lower() == "true": return True
    return any("cancel" in (f.get(k) or "").lower() for k in ("Progress", "Condition", "Reason", "Summary", "Description", "JourneyState", "Status"))


def parse(xml_bytes):
    """-> (records, field_counts). A record is {line, op, origin, aimed, jref, cancel, raw_fields}. Situations are split into the journeys they affect when they list any."""
    root = ET.fromstring(xml_bytes)
    names = collections.Counter(local(x) for x in root.iter() if local(x))
    recs = []
    sits = [x for x in root.iter() if local(x) == "PtSituationElement"]
    if sits:
        for s in sits:
            sf = flat(s)
            js = [x for x in s.iter() if local(x) == "AffectedVehicleJourney"]
            for j in js or [s]:
                f = dict(sf)
                if js: f.update(flat(j))
                f["FirstStopRef"] = first_stop(j)
                recs.append(_rec(f, not js, sf))
    else:
        for tag in ("EstimatedVehicleJourney", "DatedVehicleJourney", "VehicleActivity", "MonitoredVehicleJourney"):
            els = [x for x in root.iter() if local(x) == tag]
            if els:
                recs = [_rec(flat(x), False, {}) for x in els]; break
    return recs, dict(names.most_common(80))


def first_stop(j):
    """The feed leaves Origins empty; the journey's first stop is the call with the lowest Order."""
    best = None
    for c in j.iter():
        if local(c) != "Call": continue
        cf = flat(c)
        try: o = int(cf.get("Order", ""))
        except ValueError: o = 10**6
        if cf.get("StopPointRef") and (best is None or o < best[0]): best = (o, cf["StopPointRef"])
    return best[1] if best else ""


def _rec(f, whole_situation, sit):
    op = pick(f, OP) or pick(sit, OP)
    return {"line": pick(f, LINE), "op": op, "origin": pick(f, ORIGIN), "aimed": pick(f, AIMED), "jref": pick(f, JREF), "cancel": _is_cancel(f) or _is_cancel(sit),
            "whole_situation": whole_situation}


def fetch_xml():
    url = URL + ("&" if "?" in URL else "?") + urllib.parse.urlencode({"api_key": KEY})
    req = urllib.request.Request(url, headers={"User-Agent": "bus-tracker/1.0", "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=90) as r:
        b = r.read(60_000_000)
        if r.headers.get("Content-Encoding") == "gzip": b = gzip.decompress(b)
    if b[:2] == b"PK":
        z = zipfile.ZipFile(io.BytesIO(b))
        names = [n for n in z.namelist() if n.lower().endswith(".xml")]
        if not names: raise RuntimeError("the cancellations zip had no XML file")
        return [z.read(n) for n in names]
    return [b]


def trip_key(r):
    return "|".join((r["line"].lower(), r["origin"], r["aimed"], r["op"]))


def _day_of(r, now):
    a = when(r["aimed"])
    if not a: return datetime.datetime.fromtimestamp(now).strftime("%Y-%m-%d"), None
    return a.astimezone(_lon()).strftime("%Y-%m-%d"), int(a.timestamp())


def _lon():
    from zoneinfo import ZoneInfo
    return ZoneInfo("Europe/London")


def _compare(r, aimed_ep, now):
    if not aimed_ep or not r["line"] or not r["origin"]: return "n/a"
    if aimed_ep > now: return "pending"
    fn = DATA["seen"]
    if not fn: return "n/a"
    try: return fn(r["line"], r["origin"], aimed_ep) or "n/a"
    except Exception: return "n/a"


def apply(recs, now=None):
    """Fold one fetch into the per-day tables. A trip is kept once per day; its comparison with the bus record is redone while it is still 'pending'."""
    now = now or int(time.time())
    try: ids = DATA["ids"]() if DATA["ids"] else None
    except Exception: ids = None
    with LOCK:
        for r in recs:
            if not r["line"] and not r["origin"] and not r["aimed"]: continue
            day, aep = _day_of(r, now); t = _days.setdefault(day, {}); k = trip_key(r)
            area = None if (ids is None or not r["origin"]) else (1 if r["origin"] in ids else 0)
            if k in t:
                if t[k][2] in ("pending", "n/a") and area: t[k][2] = _compare(r, aep, now)
                continue
            if len(t) >= MAX_TRIPS_PER_DAY: continue
            t[k] = [r["op"] or "?", area, _compare(r, aep, now) if area else "n/a", r["cancel"]]
        for d in sorted(_days)[:-KEEP_DAYS]: _days.pop(d, None)


def _save_days():
    d = DATA["dir"]
    if not d: return
    try:
        os.makedirs(d, exist_ok=True)
        with LOCK: snap = json.dumps(_days)
        tmp = os.path.join(d, ".days.tmp")
        with open(tmp, "w") as f: f.write(snap)
        os.replace(tmp, os.path.join(d, "days.json"))
    except OSError as e: _log("cancellations save failed:", e)


def _load_days():
    if _loaded[0] or not DATA["dir"]: return
    _loaded[0] = True
    try:
        with open(os.path.join(DATA["dir"], "days.json")) as f: d = json.load(f)
        if isinstance(d, dict):
            with LOCK: _days.update({k: v for k, v in d.items() if isinstance(v, dict)})
    except (OSError, ValueError): pass


def _save_sample(raw_list, recs, fields):
    d = DATA["dir"]
    if not d or not recs: return
    try:
        with open(os.path.join(d, "sample.json")) as f:
            if json.load(f).get("v") == SAMPLE_V: return
    except (OSError, ValueError): pass
    try:
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "sample.xml"), "wb") as f: f.write(raw_list[0][:SAMPLE_BYTES])
        with open(os.path.join(d, "sample.json"), "w") as f:
            json.dump({"v": SAMPLE_V, "saved": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"), "fields": fields, "records": recs[:10],
                       "xml_bytes_kept": min(len(raw_list[0]), SAMPLE_BYTES), "xml_bytes_total": len(raw_list[0])}, f, indent=1)
    except OSError as e: _log("cancellations sample save failed:", e)


def refresh():
    try:
        raw = fetch_xml(); recs, fields = [], {}
        for x in raw:
            r, f = parse(x); recs += r
            for k, v in f.items(): fields[k] = fields.get(k, 0) + v
        _load_days(); _save_sample(raw, recs, fields); apply(recs); _save_days()
        with LOCK:
            DATA.update(made=int(time.time()), error=None, records=len(recs), flagged=sum(1 for r in recs if r["cancel"]), fields=fields)
    except Exception as e:
        _log("cancellations refresh failed:", e)
        with LOCK: DATA["error"] = str(e)[:200]


def loop():
    while True:
        if KEY: refresh()
        time.sleep(EVERY)


def summary(days=None):
    """Counts per operator over the kept days, split into inside the downloaded areas and not, plus the comparison with the bus record for the inside ones."""
    with LOCK:
        use = {d: v for d, v in _days.items() if days is None or d in days}
        by = {}; cmp = collections.Counter(); total = 0
        for t in use.values():
            for op, area, c, *_ in t.values():
                total += 1
                o = by.setdefault(op, {"all": 0, "area": 0})
                o["all"] += 1
                if area: o["area"] += 1; cmp[c] += 1
        return {"days": len(use), "total": total, "by_op": by, "compare": dict(cmp)}


def brief():
    """For the Status page: fed from the last fetch, never implying 'no cancellations' when the fetch failed or is old."""
    s = summary()
    with LOCK: made, err, rec, fl = DATA["made"], DATA["error"], DATA["records"], DATA["flagged"]
    ops = sorted(s["by_op"].items(), key=lambda kv: -kv[1]["area"])[:12]
    return {"key": bool(KEY), "made": made, "error": err, "records": rec, "flagged": fl, "days": s["days"], "week_total": s["total"],
            "ops": [[o, v["area"], v["all"]] for o, v in ops], "compare": s["compare"], "stale": bool(made and time.time() - made > 3 * EVERY)}


def sample():
    d = DATA["dir"]
    try:
        with open(os.path.join(d, "sample.json")) as f: j = json.load(f)
        with open(os.path.join(d, "sample.xml"), errors="replace") as f: j["xml"] = f.read(6000)
        return j
    except (OSError, TypeError, ValueError): return {"error": "no sample saved yet"}
