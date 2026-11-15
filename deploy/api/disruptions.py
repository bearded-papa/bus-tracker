"""Active bus disruptions from the BODS SIRI-SX feed, boiled down to what the page needs.

The page asks /api/disruptions; this module keeps the latest copy (refreshed every few minutes). Only situations that
are open and valid right now, and that name at least one line or stop, are kept. XML namespaces are ignored so small
differences between publishers do not matter. A failed refresh keeps the previous copy and records the error.
"""
import datetime, gzip, io, os, threading, time, urllib.parse, urllib.request, zipfile
import xml.etree.ElementTree as ET

URL = os.environ.get("DISRUPTIONS_URL", "https://data.bus-data.dft.gov.uk/api/v1/siri-sx")
EVERY = int(os.environ.get("DISRUPTIONS_SECONDS", "300"))
DATA = {"made": None, "items": [], "error": None}
LOCK = threading.Lock()
KEY = ""
_log = print


def init(key, log):
    global KEY, _log
    KEY, _log = key, log


def local(el):
    return el.tag.rsplit("}", 1)[-1] if isinstance(el.tag, str) else ""


def first(el, name):
    for x in el.iter():
        if local(x) == name and (x.text or "").strip():
            return x.text.strip()
    return None


def all_text(el, name):
    return [x.text.strip() for x in el.iter() if local(x) == name and (x.text or "").strip()]


def when(s):
    if not s: return None
    try:
        d = datetime.datetime.fromisoformat(s.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=datetime.timezone.utc)


def parse(xml_bytes, now=None):
    now = now or datetime.datetime.now(datetime.timezone.utc)
    root = ET.fromstring(xml_bytes)
    items = []
    for el in root.iter():
        if local(el) != "PtSituationElement": continue
        prog = (first(el, "Progress") or "open").lower()
        if prog not in ("open", "published"): continue
        spans = [(when(first(v, "StartTime")), when(first(v, "EndTime"))) for v in el.iter() if local(v) == "ValidityPeriod"]
        if spans and not any((a is None or a <= now) and (b is None or b >= now) for a, b in spans): continue
        lines, ops, stops = [], [], []
        for aff in el.iter():
            n = local(aff)
            if n == "AffectedLine":
                lines += all_text(aff, "LineRef") + all_text(aff, "PublishedLineName")
            elif n == "AffectedStopPoint":
                stops += all_text(aff, "StopPointRef")
            elif n in ("AffectedOperator", "AffectedNetwork"):
                ops += all_text(aff, "OperatorRef")
        lines = sorted(set(x[:12] for x in lines))[:30]
        stops = sorted(set(stops))[:80]
        if not lines and not stops: continue
        ends = [b for a, b in spans if b]
        items.append({
            "id": first(el, "SituationNumber") or "",
            "summary": (first(el, "Summary") or "Disruption")[:160],
            "desc": (first(el, "Description") or "")[:500],
            "sev": (first(el, "Severity") or "").lower(),
            "planned": (first(el, "Planned") or "").lower() == "true",
            "until": max(ends).isoformat() if ends and len(ends) == len(spans) else None,
            "lines": lines, "ops": sorted(set(ops))[:10], "stops": stops,
        })
    return items


def fetch_xml():
    url = URL + ("&" if "?" in URL else "?") + urllib.parse.urlencode({"api_key": KEY})
    req = urllib.request.Request(url, headers={"User-Agent": "bus-tracker/1.0", "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=90) as r:
        b = r.read(60_000_000)
        if r.headers.get("Content-Encoding") == "gzip": b = gzip.decompress(b)
    if b[:2] == b"PK":  # a zip of one or more XML files
        z = zipfile.ZipFile(io.BytesIO(b))
        names = [n for n in z.namelist() if n.lower().endswith(".xml")]
        if not names: raise RuntimeError("the disruptions zip had no XML file")
        return [z.read(n) for n in names]
    return [b]


def refresh():
    try:
        items = []
        for x in fetch_xml(): items += parse(x)
        with LOCK:
            DATA.update(made=datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"), items=items[:3000], error=None)
    except Exception as e:
        _log("disruptions refresh failed:", e)
        with LOCK: DATA["error"] = str(e)[:200]


def loop():
    while True:
        if KEY: refresh()
        time.sleep(EVERY)


def view():
    with LOCK:
        return {"made": DATA["made"], "error": DATA["error"], "count": len(DATA["items"]), "items": list(DATA["items"])}
