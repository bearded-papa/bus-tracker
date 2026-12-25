"""Map data areas for the bus tracker: which timetable areas are downloaded, their sizes, install/delete, nightly refresh.

Each area is stored as DATA_DIR/areas/<id>.json; the page loads their merge, written to TIMETABLE (site/data/timetable.json).
A region's GTFS zip is downloaded to DATA_DIR/tmp, turned into area files by gtfs.py in a separate process, then deleted.
"""
import datetime, json, math, os, re, shutil, subprocess, sys, threading, time, urllib.error, urllib.parse, urllib.request, uuid
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gtfs, places

LON = ZoneInfo("Europe/London")
URL = os.environ.get("GTFS_URL_TEMPLATE", "https://data.bus-data.dft.gov.uk/timetable/download/gtfs-file/{}/")
# BODS regional GTFS files (England). Only "yorkshire" has been used so far; the other names are my best guess at the
# same pattern, and a wrong one fails with a clear message. Each town is (id, name, lat, lon, radius_km).
OLD_COUNTIES = {      # the circle counties of the first version: kept only so an area already downloaded under one of these ids keeps working
    "yorkshire": ("Yorkshire and the Humber", [
        ("west_yorks", "West Yorkshire", 53.78, -1.75, 28), ("south_yorks", "South Yorkshire", 53.50, -1.38, 24),
        ("n_yorks_west", "North Yorkshire (Dales)", 54.15, -1.95, 32), ("n_yorks_east", "North Yorkshire (York and coast)", 54.10, -0.95, 45),
        ("east_yorks", "East Yorkshire and Hull", 53.85, -0.45, 32), ("n_lincs", "North Lincolnshire and Grimsby", 53.55, -0.45, 30)]),
    "north_west": ("North West", [
        ("gt_manchester", "Greater Manchester", 53.52, -2.30, 25), ("lancs_west", "Lancashire (Preston and Blackpool)", 53.80, -2.60, 32),
        ("lancs_east", "Lancashire (Burnley and Blackburn)", 53.78, -2.30, 22), ("merseyside", "Merseyside", 53.42, -2.95, 20),
        ("cheshire", "Cheshire", 53.20, -2.55, 32), ("cumbria_south", "Cumbria (Kendal and the Lakes)", 54.30, -2.95, 35),
        ("cumbria_north", "Cumbria (Carlisle and Penrith)", 54.75, -2.90, 40)]),
    "north_east": ("North East", [
        ("tyne_wear", "Tyne and Wear", 54.95, -1.55, 22), ("co_durham", "County Durham", 54.72, -1.75, 32), ("tees_valley", "Tees Valley", 54.55, -1.25, 22),
        ("northumb_south", "Northumberland (south)", 55.10, -1.95, 32), ("northumb_north", "Northumberland (north)", 55.55, -2.00, 32)]),
    "east_midlands": ("East Midlands", [
        ("notts", "Nottinghamshire", 53.05, -1.00, 32), ("derbyshire", "Derbyshire", 53.05, -1.60, 35), ("leics", "Leicestershire", 52.70, -1.20, 30),
        ("lincs_north", "Lincolnshire (Lincoln)", 53.20, -0.55, 35), ("lincs_south", "Lincolnshire (Boston and Grantham)", 52.90, -0.30, 38),
        ("northants", "Northamptonshire", 52.30, -0.85, 30)]),
    "west_midlands": ("West Midlands", [
        ("w_midlands", "West Midlands (Birmingham)", 52.48, -1.90, 22), ("staffs", "Staffordshire", 52.85, -2.05, 35), ("warwicks", "Warwickshire", 52.30, -1.55, 30),
        ("worcs", "Worcestershire", 52.20, -2.15, 28), ("herefords", "Herefordshire", 52.08, -2.75, 30), ("shropshire", "Shropshire", 52.65, -2.65, 40)]),
    "east_anglia": ("East of England", [
        ("norfolk_east", "Norfolk (Norwich)", 52.63, 1.30, 38), ("norfolk_west", "Norfolk (King's Lynn)", 52.75, 0.45, 30), ("suffolk", "Suffolk", 52.20, 1.00, 40),
        ("cambs", "Cambridgeshire", 52.35, 0.00, 40), ("beds", "Bedfordshire", 52.10, -0.45, 25), ("herts", "Hertfordshire", 51.80, -0.15, 30), ("essex", "Essex", 51.75, 0.55, 45)]),
    "london": ("London", [
        ("lon_central", "London (central)", 51.51, -0.10, 13), ("lon_north", "London (north)", 51.62, -0.15, 13), ("lon_south", "London (south)", 51.40, -0.10, 13),
        ("lon_east", "London (east)", 51.52, 0.10, 13), ("lon_west", "London (west)", 51.50, -0.38, 13)]),
    "south_east": ("South East", [
        ("kent_west", "Kent (west)", 51.25, 0.40, 32), ("kent_east", "Kent (Canterbury and Dover)", 51.20, 1.00, 30), ("surrey", "Surrey", 51.25, -0.40, 30),
        ("e_sussex", "East Sussex", 50.90, 0.30, 28), ("w_sussex", "West Sussex", 50.95, -0.55, 30), ("hants_north", "Hampshire (north)", 51.15, -1.20, 30),
        ("hants_south", "Hampshire (Southampton and Portsmouth)", 50.88, -1.25, 28), ("iow", "Isle of Wight", 50.67, -1.30, 15), ("berks", "Berkshire", 51.45, -1.05, 25),
        ("oxon", "Oxfordshire", 51.75, -1.25, 35), ("bucks", "Buckinghamshire", 51.80, -0.85, 28)]),
    "south_west": ("South West", [
        ("glos", "Gloucestershire", 51.85, -2.20, 32), ("bristol_bath", "Bristol and Bath", 51.40, -2.55, 25), ("somerset", "Somerset", 51.10, -3.00, 40),
        ("wilts", "Wiltshire", 51.30, -1.90, 38), ("dorset", "Dorset", 50.75, -2.30, 38), ("devon_east", "Devon (Exeter and east)", 50.75, -3.50, 38),
        ("devon_north", "Devon (north)", 51.00, -4.00, 32), ("cornwall_east", "Cornwall (east)", 50.40, -4.60, 35), ("cornwall_west", "Cornwall (west)", 50.20, -5.20, 35)]),
}
OLD_TOWNS = {
    "yorkshire": ("Yorkshire and the Humber", [
        ("huddersfield", "Huddersfield", 53.6458, -1.7850, 12), ("halifax", "Halifax", 53.7248, -1.8658, 8), ("bradford", "Bradford", 53.7960, -1.7594, 10),
        ("leeds", "Leeds", 53.8008, -1.5491, 12), ("wakefield", "Wakefield", 53.6830, -1.4977, 10), ("sheffield", "Sheffield", 53.3811, -1.4701, 12),
        ("doncaster", "Doncaster", 53.5228, -1.1285, 10), ("york", "York", 53.9600, -1.0873, 10), ("hull", "Hull", 53.7457, -0.3367, 10)]),
    "north_west": ("North West", [
        ("manchester", "Manchester", 53.4808, -2.2426, 12), ("liverpool", "Liverpool", 53.4084, -2.9916, 12), ("preston", "Preston", 53.7632, -2.7031, 10),
        ("blackpool", "Blackpool", 53.8175, -3.0357, 8), ("bolton", "Bolton", 53.5769, -2.4282, 8), ("stockport", "Stockport", 53.4106, -2.1575, 8),
        ("warrington", "Warrington", 53.3900, -2.5970, 8), ("lancaster", "Lancaster", 54.0466, -2.8007, 8), ("carlisle", "Carlisle", 54.8925, -2.9329, 8)]),
    "north_east": ("North East", [
        ("newcastle", "Newcastle", 54.9783, -1.6178, 12), ("sunderland", "Sunderland", 54.9069, -1.3838, 10), ("middlesbrough", "Middlesbrough", 54.5742, -1.2350, 10),
        ("durham", "Durham", 54.7761, -1.5733, 8), ("darlington", "Darlington", 54.5233, -1.5530, 8)]),
    "east_midlands": ("East Midlands", [
        ("nottingham", "Nottingham", 52.9540, -1.1550, 12), ("leicester", "Leicester", 52.6369, -1.1398, 12), ("derby", "Derby", 52.9225, -1.4746, 10),
        ("lincoln", "Lincoln", 53.2307, -0.5406, 8), ("northampton", "Northampton", 52.2405, -0.9027, 10), ("chesterfield", "Chesterfield", 53.2350, -1.4210, 8),
        ("mansfield", "Mansfield", 53.1470, -1.1970, 8)]),
    "west_midlands": ("West Midlands", [
        ("birmingham", "Birmingham", 52.4862, -1.8904, 14), ("coventry", "Coventry", 52.4068, -1.5197, 10), ("wolverhampton", "Wolverhampton", 52.5870, -2.1288, 8),
        ("stoke", "Stoke-on-Trent", 53.0027, -2.1794, 10), ("worcester", "Worcester", 52.1920, -2.2200, 8), ("telford", "Telford", 52.6766, -2.4493, 8),
        ("shrewsbury", "Shrewsbury", 52.7073, -2.7553, 8), ("hereford", "Hereford", 52.0565, -2.7160, 8)]),
    "east_anglia": ("East of England", [
        ("norwich", "Norwich", 52.6309, 1.2974, 10), ("cambridge", "Cambridge", 52.2053, 0.1218, 10), ("peterborough", "Peterborough", 52.5695, -0.2405, 10),
        ("ipswich", "Ipswich", 52.0567, 1.1482, 10), ("colchester", "Colchester", 51.8959, 0.8919, 8), ("chelmsford", "Chelmsford", 51.7356, 0.4685, 8),
        ("southend", "Southend-on-Sea", 51.5459, 0.7077, 8), ("luton", "Luton", 51.8787, -0.4200, 8), ("watford", "Watford", 51.6565, -0.3903, 8)]),
    "london": ("London", [
        ("london_central", "Central London", 51.5074, -0.1278, 10), ("london_north", "North London", 51.5900, -0.1000, 10), ("london_south", "South London", 51.4500, -0.1000, 10),
        ("london_east", "East London", 51.5300, 0.0500, 10), ("london_west", "West London", 51.5100, -0.3000, 10), ("croydon", "Croydon", 51.3762, -0.0982, 8)]),
    "south_east": ("South East", [
        ("brighton", "Brighton", 50.8225, -0.1372, 10), ("southampton", "Southampton", 50.9097, -1.4044, 10), ("portsmouth", "Portsmouth", 50.8198, -1.0880, 10),
        ("oxford", "Oxford", 51.7520, -1.2577, 10), ("reading", "Reading", 51.4543, -0.9781, 10), ("milton_keynes", "Milton Keynes", 52.0406, -0.7594, 10),
        ("canterbury", "Canterbury", 51.2802, 1.0789, 8), ("guildford", "Guildford", 51.2362, -0.5704, 8), ("maidstone", "Maidstone", 51.2720, 0.5290, 8)]),
    "south_west": ("South West", [
        ("bristol", "Bristol", 51.4545, -2.5879, 12), ("plymouth", "Plymouth", 50.3755, -4.1427, 10), ("exeter", "Exeter", 50.7184, -3.5339, 8),
        ("bath", "Bath", 51.3811, -2.3590, 8), ("swindon", "Swindon", 51.5558, -1.7797, 8), ("bournemouth", "Bournemouth", 50.7192, -1.8808, 10),
        ("gloucester", "Gloucester", 51.8642, -2.2380, 8), ("truro", "Truro", 50.2632, -5.0510, 10)]),
}
REGIONS = {k: v[0] for k, v in OLD_COUNTIES.items()}
# Counties: groups of the ONS counties and unitary authorities (Dec 2024), with their real borders (counties.json, simplified): a county keeps the
# stops inside its border. Each is {id, name, region, lat, lon, radius_km (a circle around it, only for a rough outline), rings: [[lat, lon], ...]}.
try:
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "counties.json")) as _f: _CJ = json.load(_f)
except (OSError, ValueError):
    _CJ = []
BORDERS = {c["id"]: c["rings"] for c in _CJ}
# One "whole region" area per region (radius 0 = keep every stop in the region's file), then the counties.
_CEN = {k: [c for c in _CJ if c["region"] == k] for k in REGIONS}
WHOLE = [{"id": "r_" + k, "name": REGIONS[k] + " (whole region)", "region": k, "whole": True, "radius_km": 0,
          "lat": round(sum(c["lat"] for c in v) / len(v), 4) if v else 53.0, "lon": round(sum(c["lon"] for c in v) / len(v), 4) if v else -1.5} for k, v in _CEN.items()]
PRESETS = WHOLE + [{"id": c["id"], "name": c["name"], "region": c["region"], "lat": c["lat"], "lon": c["lon"], "radius_km": c["radius_km"], "border": True} for c in _CJ]
_PID = {p["id"] for p in PRESETS}
# Towns and circle counties from earlier versions stay available only where already downloaded, so nobody loses data.
LEGACY = [{"id": i, "name": n, "region": k, "lat": la, "lon": lo, "radius_km": r, "legacy": True}
          for tbl in (OLD_TOWNS, OLD_COUNTIES) for k, (_, ts) in tbl.items() for i, n, la, lo, r in ts if i not in _PID]
DATA = "/data"; TT_PATH = "/site/data/timetable.json"; KEY = ""
LOCK = threading.RLock()
JOB = {"running": False, "phase": "", "done": 0, "total": 0, "region": "", "error": None, "msg": "", "finished": 0,
       "stage": "", "step": 0, "steps": 0, "started": 0, "stepstart": 0,
       "expect": 0, "expect_total": 0, "ids": []}    # ids: the areas this job is building (the page draws them amber); expect: seconds this stage / the whole job took last time (0 = no earlier run like this one to compare with)    # stage: what it is doing now, step n of steps; started/stepstart are epoch seconds
REMOTE = {}          # region -> {"size": bytes or None, "at": time}
LAST_AUTO = [0.0]
FAILS = [0]          # automatic refreshes failed in a row: each failure waits longer before the next try (30 min, 1 h, 2 h, then 4 h)
RETRY = [1800, 3600, 7200, 14400]
_log = print


def init(data_dir, tt_path, key, log):
    global DATA, TT_PATH, KEY, _log
    DATA, TT_PATH, KEY, _log = data_dir, tt_path, key, log
    os.makedirs(adir(), exist_ok=True)


def adir(): return os.path.join(DATA, "areas")
def afile(i):
    p = os.path.normpath(os.path.join(adir(), i + ".json"))
    if not p.startswith(os.path.normpath(adir()) + os.sep): raise ValueError("bad area id")   # ids are made here or fixed; this keeps a file inside the areas folder whatever is passed
    return p
def cfile(): return os.path.join(adir(), "custom.json")


def customs():
    try:
        with open(cfile()) as f: return [c for c in json.load(f) if isinstance(c, dict)]
    except Exception:
        return []


def all_areas():
    return PRESETS + [a for a in LEGACY if os.path.exists(afile(a["id"]))] + [dict(c, custom=True) for c in customs()]


def installed_ids():
    return [a["id"] for a in all_areas() if os.path.exists(afile(a["id"]))]


_META = {}   # path -> ((mtime, size), (made, date)): the Map data and set-up pages ask often, and parsing a large timetable file each time was slow on a small server


def read_meta(path):
    try:
        st = os.stat(path); key = (st.st_mtime, st.st_size)
    except OSError:
        return None, None
    c = _META.get(path)
    if c and c[0] == key: return c[1]
    try:
        with open(path) as f: d = json.load(f)
        out = (d.get("made"), d.get("date"))
    except Exception:
        out = (None, None)
    _META[path] = (key, out)
    return out


def mtime_iso(p):
    try: return datetime.datetime.fromtimestamp(os.path.getmtime(p), LON).isoformat(timespec="seconds")
    except OSError: return None


def size(p):
    try: return os.path.getsize(p)
    except OSError: return 0


def rfile(): return os.path.join(adir(), "regions.json")


def learned():
    try:
        with open(rfile()) as f: return json.load(f)
    except Exception:
        return {}


def probe(region):
    """Ask BODS how big a region's file is, in the background: a HEAD request, then the headers of a GET if HEAD says nothing."""
    def go():
        n = None
        url = URL.format(region) + ("?api_key=" + urllib.parse.quote(KEY) if KEY else "")
        for method in ("HEAD", "GET"):
            try:
                r = urllib.request.urlopen(urllib.request.Request(url, method=method, headers={"User-Agent": "bus-tracker/1.0"}), timeout=20)
                n = int(r.headers.get("Content-Length") or 0) or None
                r.close()
            except Exception:
                pass
            if n: break
        REMOTE[region] = {"size": n, "at": time.time(), "checked": True}
    r = REMOTE.get(region)
    if r is None or time.time() - r["at"] > (6 * 3600 if r.get("size") else 300):
        REMOTE[region] = {"size": r["size"] if r else None, "at": time.time(), "checked": False}
        threading.Thread(target=go, daemon=True).start()


def next_update(ids):
    """When the nightly refresh next runs (UK time), and whether one is due right now."""
    if not ids: return None, False
    now = datetime.datetime.now(LON)
    at = now.replace(hour=3, minute=30, second=0, microsecond=0)
    late = now >= at and any(read_meta(afile(i))[1] != str(now.date()) for i in ids)
    if now >= at: at += datetime.timedelta(days=1)
    return at.isoformat(), late


def status():
    out = []
    regions = set()
    for a in all_areas():
        p = afile(a["id"]); inst = os.path.exists(p); made, date = read_meta(p) if inst else (None, None)
        out.append({"id": a["id"], "name": a["name"], "region": a["region"], "lat": a["lat"], "lon": a["lon"],
                    "radius_km": a["radius_km"], "custom": bool(a.get("custom")), "whole": bool(a.get("whole")), "legacy": bool(a.get("legacy")), "installed": inst,
                    "size": size(p) if inst else 0, "made": made or (mtime_iso(p) if inst else None), "date": date})
        regions.add(a["region"])
    for r in regions: probe(r)
    merged = size(TT_PATH)
    managed = sum(x["size"] for x in out)
    mm, md = read_meta(TT_PATH) if merged else (None, None)
    with LOCK: job = dict(JOB)
    ln = learned(); nxt, late = next_update([x["id"] for x in out if x["installed"]])
    rt = rates()
    inst = {x["region"] for x in out if x["installed"]}
    sz = lambda k: (REMOTE.get(k) or {}).get("size") or ln.get(k)
    return {"areas": out, "regions": [{"slug": k, "name": v, "download": sz(k), "est": estimate(rt, [sz(k)]), "checked": bool((REMOTE.get(k) or {}).get("checked"))} for k, v in REGIONS.items()],
            "est_update": estimate(rt, [sz(k) for k in inst]), "rate": ({"dl": round(rt["dl"], 2), "build": round(rt["build"], 2)} if rt else None),
            "next": nxt, "due_now": late, "last": max([x["made"] for x in out if x["made"]], default=None),
            "merged_size": merged, "managed_size": managed, "made": mm or (mtime_iso(TT_PATH) if merged else None), "date": md,
            "legacy": bool(merged and not any(x["installed"] for x in out)), "job": job, "places": dict(places.PROG, saved=places.stats()["places"], made=places.stats()["made"], error=places.LAST.get("error", ""), enabled=places.ENABLED), "key": bool(KEY), "now": time.time()}


def tom_path(): return os.path.join(os.path.dirname(TT_PATH), "timetable-tomorrow.json")
def tfile(i): return os.path.join(adir(), "tomorrow", i + ".json")


# Extra days: the next EXTRA_DAYS days after tomorrow, so the Shifts check can look a week ahead. EXTRA_DAYS=0 switches them off.
EXTRA_DAYS = int(os.environ.get("EXTRA_DAYS", "5"))     # today + tomorrow + 5 = seven days
EXTRA_BATCH = 2                                         # days built per read of the feed: keeps the build's memory close to today's two-day build
THIN = 0.10                                             # an extra day with under this share of today's trips is treated as an incomplete feed, not as a quiet day


def extra_dates(base=None):
    t = base or today()
    return [(t + datetime.timedelta(days=k)).isoformat() for k in range(2, 2 + max(0, EXTRA_DAYS))]


def day_dir(date): return os.path.join(adir(), "days", date)
def day_path(date): return os.path.join(os.path.dirname(TT_PATH), "timetable-" + date + ".json")


def build_extra(z, sfile, log=_log):
    """Build the extra days from the zip that is still on disk, EXTRA_BATCH days per read. A batch that fails is logged and skipped: nothing else depends on it."""
    dates = extra_dates(); here = os.path.dirname(os.path.abspath(__file__))
    for k in range(0, len(dates), EXTRA_BATCH):
        batch = dates[k:k + EXTRA_BATCH]; args = []
        for d in batch:
            os.makedirs(day_dir(d), exist_ok=True); args += [d, day_dir(d)]
        try:
            p = subprocess.run([sys.executable, os.path.join(here, "gtfs.py"), "build", z, args[0], args[1], "@" + sfile] + args[2:], capture_output=True, text=True, timeout=3600)
            if p.returncode: log("extra days %s not built: %s" % (", ".join(batch), (p.stderr.strip().splitlines() or ["exit %d" % p.returncode])[-1][:160]))
        except Exception as e: log("extra days %s not built: %r" % (", ".join(batch), e))


def remerge_extra():
    """One merged timetable per extra day, only when every installed area has a build for exactly that day and it is not obviously incomplete. Old days are removed."""
    ids = installed_ids(); keep = set(extra_dates())
    try:
        with open(TT_PATH) as f: today_trips = len(json.load(f).get("trips") or [])
    except Exception: today_trips = 0
    for d in sorted(keep):
        try:
            ds = []
            for i in sorted(ids):
                with open(os.path.join(day_dir(d), i + ".json")) as f: x = json.load(f)
                if x.get("date") != d: raise ValueError(f"{i} is for {x.get('date')}")
                ds.append(x)
            m = gtfs.merge(ds) if ds else None
            if not m: raise ValueError("nothing to merge")
            if today_trips and len(m.get("trips") or []) < THIN * today_trips: raise ValueError("only %d trips, looks like an incomplete feed" % len(m["trips"]))
            gtfs.write_json(day_path(d), m)
        except Exception as e:
            _log("extra day %s not written: %s" % (d, e))
            try: os.remove(day_path(d))
            except OSError: pass
    base = os.path.dirname(TT_PATH)
    try:
        for n in os.listdir(base):    # merged files for days that are over, or no longer wanted
            m = re.fullmatch(r"timetable-(\d{4}-\d{2}-\d{2})\.json", n)
            if m and m.group(1) not in keep:
                try: os.remove(os.path.join(base, n))
                except OSError: pass
        for n in os.listdir(os.path.join(adir(), "days")) if os.path.isdir(os.path.join(adir(), "days")) else []:
            if n not in keep:
                shutil.rmtree(os.path.join(adir(), "days", n), ignore_errors=True)
    except OSError: pass


def days_available():
    """The dates whose bus timetable can be loaded: today, tomorrow (when built) and the extra days, with their trip counts."""
    out = []; tom = str(today() + datetime.timedelta(days=1))
    for date, paths in [(str(today()), [TT_PATH]), (tom, [tom_path(), day_path(tom)])] + [(d, [day_path(d)]) for d in extra_dates()]:
        for path in paths:      # between midnight and the 03:30 build, tomorrow's file is the one that was an extra day yesterday
            try:
                with open(path) as f: j = json.load(f)
                if j.get("date") == date: out.append({"date": date, "trips": len(j.get("trips") or []), "made": str(j.get("made") or ""), **({"special": j["special"]} if j.get("special") else {})}); break
            except Exception: pass
    return out


def remerge_tomorrow():
    """Tomorrow's timetable, only when every installed area has a build for exactly tomorrow (never a partial or old one)."""
    ids = installed_ids(); want = (today() + datetime.timedelta(days=1)).isoformat(); ds = []
    try:
        for i in sorted(ids):
            with open(tfile(i)) as f: d = json.load(f)
            if d.get("date") != want: raise ValueError(f"{i} is for {d.get('date')}")
            ds.append(d)
        m = gtfs.merge(ds) if ds else None
        if not m: raise ValueError("nothing to merge")
        gtfs.write_json(tom_path(), m)
    except Exception as e:
        _log("tomorrow timetable not written:", e)
        try: os.remove(tom_path())
        except OSError: pass


def remerge():
    ids = installed_ids()
    if not ids:
        for q in (TT_PATH, tom_path()):
            try: os.remove(q)
            except OSError: pass
        return
    remerge_tomorrow()
    try: remerge_extra()
    except Exception as e: _log("extra days merge failed:", e)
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
    try:
        r = urllib.request.urlopen(req, timeout=120)
    except urllib.error.HTTPError as e:
        raise RuntimeError({404: f"BODS has no timetable file called '{region}' (the region name may be wrong)",
                            401: "BODS refused the API key", 403: "BODS refused the API key"}.get(e.code, f"BODS returned HTTP {e.code}"))
    with r, open(dest, "wb") as f:
        with LOCK: JOB["total"] = int(r.headers.get("Content-Length") or 0)
        while True:
            c = r.read(1 << 20)
            if not c: break
            f.write(c)
            with LOCK: JOB["done"] += len(c)
    try:  # remember how big the file really was, to show next to areas that are not downloaded yet
        ln = learned(); ln[region] = os.path.getsize(dest); gtfs.write_json(rfile(), ln)
    except Exception:
        pass


def build_file(): return os.path.join(DATA, "build_times.json")


def build_history():
    """The last few map data jobs with how long each stage took (kept in a small file), newest last."""
    try:
        with open(build_file()) as f: h = json.load(f)
        return h if isinstance(h, list) else []
    except Exception:
        return []


def stage_key(label): return str(label).split(":")[0]


def similar_runs(plan, hist=None):
    """The last three successful jobs that went through the same stages as this one (so their times are comparable)."""
    hist = build_history() if hist is None else hist
    return [h for h in hist if h.get("ok") and [stage_key(s[0]) for s in h.get("stages", [])] == plan][-3:]


MB = 1048576.0


def rates(hist=None):
    """How long updates take per MB of the downloaded feed, from the last three successful ones that recorded sizes:
    seconds per MB to download, seconds per MB to build, and a typical time to join the areas. None until there is one."""
    hist = build_history() if hist is None else hist
    dl, bd, jn = [0.0, 0.0], [0.0, 0.0], []
    for h in [h for h in hist if h.get("ok")][-3:]:
        for s in h.get("stages", []):
            k, mb = stage_key(s[0]), (s[2] if len(s) > 2 else 0)
            if k.startswith("Downloading") and mb: dl[0] += s[1]; dl[1] += mb
            elif k.startswith("Building") and mb: bd[0] += s[1]; bd[1] += mb
            elif k == "Joining the areas": jn.append(s[1])
    if not dl[1] or not bd[1]: return None
    return {"dl": dl[0] / dl[1], "build": bd[0] / bd[1], "join": average(jn)}


def estimate(rt, sizes):
    """Seconds an update of feeds of these sizes (bytes) should take. 0 if there is no rate yet or a size is unknown."""
    if not rt or not sizes or not all(sizes): return 0
    return round(sum((rt["dl"] + rt["build"]) * b / MB for b in sizes) + rt["join"])


def average(vals):
    vals = [v for v in vals if v]
    return round(sum(vals) / len(vals)) if vals else 0


def run_job(ids):
    ok_any = False
    t_job = time.time(); tm = []; cur = [None, t_job, 0.0]; n = [0]; names = []; like = []; rt = [None]; peaks = []
    def stage(label, phase, mb=0.0):
        """Start a stage: closes the one before it (its time is kept) and tells the page where we are."""
        now = time.time()
        if cur[0]: tm.append([cur[0], round(now - cur[1], 1), round(cur[2], 1)])
        cur[0], cur[1], cur[2] = label, now, mb; n[0] += 1
        exp = 0
        if rt[0] and mb:       # time per MB of the feed, so it also works for a region or area never updated before
            k = stage_key(label)
            exp = round(rt[0]["dl"] * mb) if k.startswith("Downloading") else round(rt[0]["build"] * mb) if k.startswith("Building") else 0
        if not exp and rt[0] and stage_key(label) == "Joining the areas": exp = rt[0]["join"]
        if not exp: exp = average([h["stages"][n[0] - 1][1] for h in like if len(h["stages"]) >= n[0]])
        with LOCK: JOB.update(phase=phase, stage=label, step=n[0], stepstart=now, expect=exp)
    def record(ok, err):
        """Save how long this job took, in the log and in the history file the Status page shows."""
        try:
            now = time.time()
            if cur[0]: tm.append([cur[0], round(now - cur[1], 1), round(cur[2], 1)]); cur[0] = None
            FAILS[0] = 0 if ok else FAILS[0] + 1
            peak = max(peaks) if peaks else None      # the biggest memory one build process used in this job (each build reports its own): shows how close it comes to the container limit
            rec = {"at": int(now), "ok": ok, "total": round(now - t_job, 1), "stages": tm, "areas": names, "error": err, "peak_mb": peak}
            _log("map data timing: %s in %.0f s (%s)" % ("done" if ok else "failed", rec["total"], ", ".join("%s %.0f s" % (x[0], x[1]) for x in tm)))
            h = (build_history() + [rec])[-10:]
            gtfs.write_json(build_file(), h)
        except Exception as e:
            _log("could not save build timing:", e)
    try:
        by = {}
        for a in all_areas():
            if a["id"] in ids: by.setdefault(a["region"], []).append(a)
        names = [a["name"] for lst in by.values() for a in lst]
        with LOCK: JOB["steps"] = 2 * len(by) + 1
        plan = []
        for region in by: plan += ["Downloading " + REGIONS.get(region, region), "Building today and tomorrow"]
        plan.append("Joining the areas")
        like = similar_runs(plan); rt[0] = rates()
        ln = learned()
        tot = estimate(rt[0], [ln.get(r) for r in by]) or average([h["total"] for h in like])
        with LOCK: JOB["expect_total"] = tot
        for region, lst in by.items():
            z = os.path.join(DATA, "tmp", region + ".zip")
            try:
                stage("Downloading " + REGIONS.get(region, region), "downloading", (learned().get(region) or 0) / MB)
                download(region, z)
                got = JOB["done"] / MB
                cur[2] = got          # the real size of this download, kept with the stage so time per MB can be worked out
                stage("Building today and tomorrow: " + ", ".join(a["name"] for a in lst), "building", got)
                with LOCK: JOB["msg"] = ", ".join(a["name"] for a in lst)
                spec = [dict({"id": a["id"], "lat": a["lat"], "lon": a["lon"], "radius_km": a["radius_km"]}, **({"poly": BORDERS[a["id"]]} if a["id"] in BORDERS else {})) for a in lst]
                sfile = os.path.join(DATA, "tmp", region + ".areas.json"); gtfs.write_json(sfile, spec)     # a file, not the command line: the borders are too long for it
                os.makedirs(os.path.join(adir(), "tomorrow"), exist_ok=True)
                # One run builds both days from a single read of the feed. If only tomorrow's fails, the script says so and today's is kept.
                p = subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "gtfs.py"), "build", z,
                                    str(today()), adir(), "@" + sfile, str(today() + datetime.timedelta(days=1)), os.path.join(adir(), "tomorrow")],
                                   capture_output=True, text=True, timeout=3600)
                if p.returncode:
                    # No message and a negative code means the build process was killed from outside, nearly always the system running out of memory.
                    last = (p.stderr.strip().splitlines() or [""])[-1][:160]
                    why = last or ("killed by signal %d (probably out of memory)" % -p.returncode if p.returncode < 0 else "exit code %d, no message" % p.returncode)
                    raise RuntimeError("build failed: " + why)
                ok_any = True
                if EXTRA_DAYS > 0:
                    with LOCK: JOB["msg"] = "next days: " + ", ".join(a["name"] for a in lst)
                    build_extra(z, sfile)
                for ln in (p.stdout or "").splitlines():
                    if "failed" in ln: _log("build:", ln[:200])
                    m = re.fullmatch(r"peak memory (\d+) MB", ln.strip())
                    if m: peaks.append(int(m.group(1)))
            finally:
                try: os.remove(z)
                except OSError: pass
        stage("Joining the areas", "merging")
        remerge()
        record(True, None)
        with LOCK: JOB.update(phase="done", error=None)
        _log("map data updated:", ", ".join(ids))
    except Exception as e:
        _log("map data job failed:", e)
        if ok_any:  # keep what did update; the area that failed keeps its previous timetable
            try: remerge()
            except Exception as e2: _log("remerge after failure also failed:", e2)
        record(False, str(e)[:200])
        with LOCK: JOB.update(phase="failed", error=str(e)[:300])
    finally:
        with LOCK: JOB.update(running=False, finished=time.time())
        try: refresh_places()
        except Exception as e: _log("places refresh not started:", e)


# Geofabrik publishes one extract per county. Each county of ours (counties.json) is made of one or more of them.
COUNTY_SLUGS = {
    "k_greater_london": ["greater-london"], "k_greater_manchester": ["greater-manchester"], "k_merseyside": ["merseyside"], "k_south_yorkshire": ["south-yorkshire"],
    "k_tyne_and_wear": ["tyne-and-wear"], "k_west_midlands_birmin": ["west-midlands"], "k_west_yorkshire": ["west-yorkshire"], "k_tees_valley": ["durham", "north-yorkshire"],
    "k_cheshire": ["cheshire"], "k_lancashire": ["lancashire"], "k_east_yorkshire_and_h": ["east-yorkshire-with-hull"], "k_north_lincolnshire_a": ["lincolnshire", "east-yorkshire-with-hull"],
    "k_north_yorkshire": ["north-yorkshire"], "k_derbyshire": ["derbyshire"], "k_leicestershire_and_r": ["leicestershire", "rutland"], "k_nottinghamshire": ["nottinghamshire"],
    "k_herefordshire": ["herefordshire"], "k_shropshire": ["shropshire"], "k_staffordshire": ["staffordshire"], "k_bristol_and_bath": ["bristol", "somerset"],
    "k_somerset": ["somerset"], "k_gloucestershire": ["gloucestershire"], "k_devon": ["devon"], "k_wiltshire": ["wiltshire"], "k_cambridgeshire": ["cambridgeshire"],
    "k_bedfordshire": ["bedfordshire"], "k_essex": ["essex"], "k_kent": ["kent"], "k_berkshire": ["berkshire"], "k_buckinghamshire": ["buckinghamshire"],
    "k_east_sussex": ["east-sussex"], "k_hampshire": ["hampshire"], "k_isle_of_wight": ["isle-of-wight"], "k_county_durham": ["durham"], "k_cornwall": ["cornwall"],
    "k_northumberland": ["northumberland"], "k_dorset": ["dorset"], "k_northamptonshire": ["northamptonshire"], "k_cumbria": ["cumbria"], "k_lincolnshire": ["lincolnshire"],
    "k_norfolk": ["norfolk"], "k_suffolk": ["suffolk"], "k_hertfordshire": ["hertfordshire"], "k_surrey": ["surrey"], "k_west_sussex": ["west-sussex"],
    "k_oxfordshire": ["oxfordshire"], "k_warwickshire": ["warwickshire"], "k_worcestershire": ["worcestershire"],
}


def _bbox(rings):
    pts = [p for r in rings for p in r]
    return (min(p[0] for p in pts), min(p[1] for p in pts), max(p[0] for p in pts), max(p[1] for p in pts))


def area_box(a):
    """(south, west, north, east) around an area: its border, the borders of its region for a whole-region area, or the circle around it."""
    rings = BORDERS.get(a["id"])
    if not rings and a.get("whole"): rings = [r for c in _CJ if c["region"] == a["region"] for r in c["rings"]]
    if rings: return _bbox(rings)
    dy = a["radius_km"] / 111.0; dx = dy / max(0.2, math.cos(math.radians(a["lat"])))
    return (a["lat"] - dy, a["lon"] - dx, a["lat"] + dy, a["lon"] + dx)


def area_slugs(a, box):
    """Which Geofabrik county extracts hold this area's places."""
    if a["id"] in COUNTY_SLUGS: return COUNTY_SLUGS[a["id"]]
    cs = [c for c in _CJ if (c["region"] == a["region"] if a.get("whole") else not (_bbox(c["rings"])[2] < box[0] or _bbox(c["rings"])[0] > box[2] or _bbox(c["rings"])[3] < box[1] or _bbox(c["rings"])[1] > box[3]))]
    return sorted({s for c in cs for s in COUNTY_SLUGS.get(c["id"], [])})


def area_boxes():
    return [area_box(a) for a in all_areas() if os.path.exists(afile(a["id"]))]


def area_boxes_by_slug():
    """{Geofabrik county: [(south, west, north, east), ...]} for every downloaded area."""
    out = {}
    for a in all_areas():
        if not os.path.exists(afile(a["id"])): continue
        box = area_box(a)
        for sl in area_slugs(a, box): out.setdefault(sl, []).append([round(x, 4) for x in box])
    return out


def refresh_places():
    """Bring the saved places of interest up to date for the downloaded areas, in the background (the timetable is already live). One run at a time."""
    if not places.ENABLED or not places.RUNNING.acquire(blocking=False): return False
    def go():
        try: places.refresh(area_boxes_by_slug())
        except Exception as e: _log("places refresh error:", e)
        finally: places.RUNNING.release()
    threading.Thread(target=go, daemon=True).start()
    return True


def start(ids):
    ids = [i for i in ids if any(a["id"] == i for a in all_areas())]
    if not ids: raise ValueError("no such area")
    with LOCK:
        if JOB["running"]: raise RuntimeError("busy")
        JOB.update(running=True, phase="starting", done=0, total=0, error=None, msg="", region="", stage="Starting", step=0, steps=0, started=time.time(), stepstart=time.time(), expect=0, expect_total=0, ids=list(ids))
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


def delete_many(ids):
    with LOCK:
        if JOB["running"]: raise RuntimeError("busy")
    known = {a["id"] for a in all_areas()}
    cs = customs(); drop = {i for i in ids if i in known}
    if not drop: raise ValueError("no such area")
    for i in drop:
        try: os.remove(afile(i))
        except OSError: pass
    if any(c["id"] in drop for c in cs): gtfs.write_json(cfile(), [c for c in cs if c["id"] not in drop])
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


def promote_tomorrow():
    """After midnight, today's timetable is still yesterday's until the 03:30 refresh. Tomorrow's file, built the night before, is for today by then: use it so alerts and boards are right from 00:00."""
    try:
        with open(TT_PATH) as f: cur = json.load(f).get("date")
    except Exception: cur = None
    if cur == str(today()): return False
    try:
        with open(tom_path()) as f: d = json.load(f)
    except Exception: return False
    if d.get("date") != str(today()): return False
    tmp = TT_PATH + ".new"
    with open(tom_path(), "rb") as a, open(tmp, "wb") as b: b.write(a.read())
    os.replace(tmp, TT_PATH)
    _log("timetable: switched to the build made for", d.get("date"))
    return True


def nightly_loop():
    """Refresh every downloaded area after 03:30 (UK) each day, retrying every 30 minutes if it fails."""
    while True:
        time.sleep(60)
        try: promote_tomorrow()
        except Exception as e: _log("timetable switch error:", e)
        try:      # places of interest: the first download after an update of the server, a new area, or about weekly; a failed county is tried again after an hour
            if places.ENABLED and not JOB["running"] and time.time() - places.LAST["at"] > 3600 and installed_ids() and places.is_due(area_boxes_by_slug()): refresh_places()
        except Exception as e: _log("places check error:", e)
        try:
            now = datetime.datetime.now(LON)
            ids = installed_ids()
            if not ids or now.hour * 60 + now.minute < 3 * 60 + 30 or time.time() - LAST_AUTO[0] < RETRY[min(FAILS[0], len(RETRY) - 1)]: continue
            tom_ok = False
            try:
                with open(tom_path()) as f: tom_ok = json.load(f).get("date") == str(now.date() + datetime.timedelta(days=1))
            except Exception: pass
            if tom_ok and all(read_meta(afile(i))[1] == str(now.date()) for i in ids): continue
            with LOCK:
                if JOB["running"]: continue
            LAST_AUTO[0] = time.time()
            _log("nightly map data refresh:", ids)
            start(ids)
        except Exception as e:
            _log("nightly refresh error:", e)
