"""Map data areas for the bus tracker: which timetable areas are downloaded, their sizes, install/delete, nightly refresh.

Each area is stored as DATA_DIR/areas/<id>.json; the page loads their merge, written to TIMETABLE (site/data/timetable.json).
A region's GTFS zip is downloaded to DATA_DIR/tmp, turned into area files by gtfs.py in a separate process, then deleted.
"""
import datetime, json, os, re, subprocess, sys, threading, time, urllib.parse, urllib.request, uuid
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gtfs

LON = ZoneInfo("Europe/London")
URL = os.environ.get("GTFS_URL_TEMPLATE", "https://data.bus-data.dft.gov.uk/timetable/download/gtfs-file/{}/")
# BODS regional GTFS files. Only "yorkshire" has been used so far; the other names follow the same pattern.
REGIONS = {"yorkshire": "Yorkshire and the Humber", "east_midlands": "East Midlands", "east_anglia": "East of England",
           "london": "London", "north_east": "North East", "north_west": "North West", "south_east": "South East",
           "south_west": "South West", "west_midlands": "West Midlands", "wales": "Wales", "scotland": "Scotland"}
PRESETS = [
    {"id": "huddersfield", "name": "Huddersfield", "region": "yorkshire", "lat": 53.6458, "lon": -1.7850, "radius_km": 12},
    {"id": "halifax", "name": "Halifax", "region": "yorkshire", "lat": 53.7248, "lon": -1.8658, "radius_km": 8},
    {"id": "bradford", "name": "Bradford", "region": "yorkshire", "lat": 53.7960, "lon": -1.7594, "radius_km": 10},
    {"id": "leeds", "name": "Leeds", "region": "yorkshire", "lat": 53.8008, "lon": -1.5491, "radius_km": 12},
    {"id": "wakefield", "name": "Wakefield", "region": "yorkshire", "lat": 53.6830, "lon": -1.4977, "radius_km": 10},
    {"id": "sheffield", "name": "Sheffield", "region": "yorkshire", "lat": 53.3811, "lon": -1.4701, "radius_km": 12},
    {"id": "doncaster", "name": "Doncaster", "region": "yorkshire", "lat": 53.5228, "lon": -1.1285, "radius_km": 10},
    {"id": "york", "name": "York", "region": "yorkshire", "lat": 53.9600, "lon": -1.0873, "radius_km": 10},
    {"id": "hull", "name": "Hull", "region": "yorkshire", "lat": 53.7457, "lon": -0.3367, "radius_km": 10},
]
DATA = "/data"; TT_PATH = "/site/data/timetable.json"; KEY = ""
LOCK = threading.RLock()
JOB = {"running": False, "phase": "", "done": 0, "total": 0, "region": "", "error": None, "msg": "", "finished": 0}
REMOTE = {}          # region -> {"size": bytes or None, "at": time}
LAST_AUTO = [0.0]
_log = print


def init(data_dir, tt_path, key, log):
    global DATA, TT_PATH, KEY, _log
    DATA, TT_PATH, KEY, _log = data_dir, tt_path, key, log
    os.makedirs(adir(), exist_ok=True)


def adir(): return os.path.join(DATA, "areas")
def afile(i): return os.path.join(adir(), i + ".json")
def cfile(): return os.path.join(adir(), "custom.json")


def customs():
    try:
        with open(cfile()) as f: return [c for c in json.load(f) if isinstance(c, dict)]
    except Exception:
        return []


def all_areas():
    return PRESETS + [dict(c, custom=True) for c in customs()]


def installed_ids():
    return [a["id"] for a in all_areas() if os.path.exists(afile(a["id"]))]


def read_meta(path):
    try:
        with open(path) as f: d = json.load(f)
        return d.get("made"), d.get("date")
    except Exception:
        return None, None


def size(p):
    try: return os.path.getsize(p)
    except OSError: return 0


def probe(region):
    """Ask BODS how big a region's file is (HEAD request). Runs in the background; None if BODS will not say."""
    def go():
        n = None
        try:
            url = URL.format(region) + ("?api_key=" + urllib.parse.quote(KEY) if KEY else "")
            r = urllib.request.urlopen(urllib.request.Request(url, method="HEAD", headers={"User-Agent": "bus-tracker/1.0"}), timeout=20)
            n = int(r.headers.get("Content-Length") or 0) or None
        except Exception:
            pass
        REMOTE[region] = {"size": n, "at": time.time()}
    r = REMOTE.get(region)
    if r is None or time.time() - r["at"] > 6 * 3600:
        REMOTE[region] = {"size": r["size"] if r else None, "at": time.time()}
        threading.Thread(target=go, daemon=True).start()


def status():
    out = []
    regions = set()
    for a in all_areas():
        p = afile(a["id"]); inst = os.path.exists(p); made, date = read_meta(p) if inst else (None, None)
        out.append({"id": a["id"], "name": a["name"], "region": a["region"], "lat": a["lat"], "lon": a["lon"],
                    "radius_km": a["radius_km"], "custom": bool(a.get("custom")), "installed": inst,
                    "size": size(p) if inst else 0, "made": made, "date": date})
        regions.add(a["region"])
    for r in regions: probe(r)
    merged = size(TT_PATH)
    managed = sum(x["size"] for x in out)
    mm, md = read_meta(TT_PATH) if merged else (None, None)
    with LOCK: job = dict(JOB)
    return {"areas": out, "regions": [{"slug": k, "name": v, "download": (REMOTE.get(k) or {}).get("size")} for k, v in REGIONS.items()],
            "merged_size": merged, "managed_size": managed, "made": mm, "date": md,
            "legacy": bool(merged and not any(x["installed"] for x in out)), "job": job, "key": bool(KEY)}


def remerge():
    ids = installed_ids()
    if not ids:
        try: os.remove(TT_PATH)
        except OSError: pass
        return
    ds = []
    for i in sorted(ids):
        try:
            with open(afile(i)) as f: ds.append(json.load(f))
        except Exception as e:
            _log("area file unreadable:", i, e)
    m = gtfs.merge(ds)
    if m: gtfs.write_json(TT_PATH, m)


def today():
    return datetime.datetime.now(LON).date()


def download(region, dest):
    if not KEY: raise RuntimeError("BODS_API_KEY is not set in the API container")
    url = URL.format(region) + "?api_key=" + urllib.parse.quote(KEY)
    with LOCK: JOB.update(phase="downloading", done=0, total=0, region=REGIONS.get(region, region), msg="")
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": "bus-tracker/1.0"})
    with urllib.request.urlopen(req, timeout=120) as r, open(dest, "wb") as f:
        with LOCK: JOB["total"] = int(r.headers.get("Content-Length") or 0)
        while True:
            c = r.read(1 << 20)
            if not c: break
            f.write(c)
            with LOCK: JOB["done"] += len(c)


def run_job(ids):
    try:
        by = {}
        for a in all_areas():
            if a["id"] in ids: by.setdefault(a["region"], []).append(a)
        for region, lst in by.items():
            z = os.path.join(DATA, "tmp", region + ".zip")
            try:
                download(region, z)
                with LOCK: JOB.update(phase="building", msg=", ".join(a["name"] for a in lst))
                spec = [{"id": a["id"], "lat": a["lat"], "lon": a["lon"], "radius_km": a["radius_km"]} for a in lst]
                p = subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "gtfs.py"), "build", z,
                                    str(today()), adir(), json.dumps(spec)], capture_output=True, text=True, timeout=3600)
                if p.returncode: raise RuntimeError((p.stderr.strip().splitlines() or ["build failed"])[-1][:200])
            finally:
                try: os.remove(z)
                except OSError: pass
        with LOCK: JOB.update(phase="merging")
        remerge()
        with LOCK: JOB.update(phase="done", error=None)
        _log("map data updated:", ", ".join(ids))
    except Exception as e:
        _log("map data job failed:", e)
        with LOCK: JOB.update(phase="failed", error=str(e)[:300])
    finally:
        with LOCK: JOB.update(running=False, finished=time.time())


def start(ids):
    ids = [i for i in ids if any(a["id"] == i for a in all_areas())]
    if not ids: raise ValueError("no such area")
    with LOCK:
        if JOB["running"]: raise RuntimeError("busy")
        JOB.update(running=True, phase="starting", done=0, total=0, error=None, msg="", region="")
    threading.Thread(target=run_job, args=(ids,), daemon=True).start()


def delete(aid):
    with LOCK:
        if JOB["running"]: raise RuntimeError("busy")
    if aid == "legacy":
        try: os.remove(TT_PATH)
        except OSError: pass
        return
    if not any(a["id"] == aid for a in all_areas()): raise ValueError("no such area")
    try: os.remove(afile(aid))
    except OSError: pass
    cs = [c for c in customs() if c["id"] != aid]
    if len(cs) != len(customs()):
        gtfs.write_json(cfile(), cs)
    remerge()


def add_custom(b):
    name = str(b.get("name", "")).strip()[:40]
    region = str(b.get("region", ""))
    lat, lon, rad = float(b["lat"]), float(b["lon"]), float(b.get("radius_km", 10))
    if not name or region not in REGIONS or not (49 <= lat <= 61) or not (-9 <= lon <= 2.5) or not (1 <= rad <= 30): raise ValueError("bad area")
    cs = customs()
    if len(cs) >= 10: raise ValueError("too many custom areas")
    a = {"id": "c" + uuid.uuid4().hex[:8], "name": name, "region": region, "lat": round(lat, 4), "lon": round(lon, 4), "radius_km": round(rad, 1)}
    gtfs.write_json(cfile(), cs + [a])
    return a["id"]


def nightly_loop():
    """Refresh every downloaded area after 03:30 (UK) each day, retrying every 30 minutes if it fails."""
    while True:
        time.sleep(60)
        try:
            now = datetime.datetime.now(LON)
            ids = installed_ids()
            if not ids or now.hour * 60 + now.minute < 3 * 60 + 30 or time.time() - LAST_AUTO[0] < 1800: continue
            if all(read_meta(afile(i))[1] == str(now.date()) for i in ids): continue
            with LOCK:
                if JOB["running"]: continue
            LAST_AUTO[0] = time.time()
            _log("nightly map data refresh:", ids)
            start(ids)
        except Exception as e:
            _log("nightly refresh error:", e)
