#!/usr/bin/env python3
"""bus-tracker API: keeps each account's saved routes, alerts and notes on the server, and sends alerts through Gotify, ntfy and web push.

Standard library only. Reached only through nginx (/api/). It has its own accounts (accounts.py): sign-in with an optional authenticator code,
admin and ordinary accounts, a read-only demo account, per-account limits and an audit log. Every request is handled as one account (as_user), and
saved places, alerts, notes and notification details are kept per account under DATA_DIR/users/<id>/. Anything that sits in front, such as a
login page from a reverse proxy, is an extra layer and not something this code relies on.

Environment:
  BODS_API_KEY     key for the live bus feed (same variable the nginx container uses)
  OS_API_KEY       optional: OS Data Hub key (free OpenData plan, OS Names API added) so the search box can find streets and places
  ORS_API_KEY      optional: free openrouteservice.org key, used only as a fallback for walks if the OpenStreetMap router (OSRM, no key) is down
  VALHALLA_URL     optional (or type it in Settings, Keys): address of your own Valhalla routing server (e.g. http://valhalla:8002). When set, walks try it first (pedestrian, 4.5 km/h), then OSRM, then openrouteservice
  GOTIFY_URL       e.g. https://gotify.example.com   (alerts are pushed here)
  GOTIFY_TOKEN     a Gotify application token
  NTFY_URL         optional, e.g. https://ntfy.example.com   (a test: every alert is also sent here)
  NTFY_TOPIC       the ntfy topic to publish to, e.g. bus-tracker
  NTFY_TOKEN       optional ntfy access token, if the server needs one
  DATA_DIR         where the saved data lives: accounts, each account's folder under users/, history and areas (default /data)
  TIMETABLE        path to timetable.json made by make-timetable.py (default /site/data/timetable.json)
                   (the Map data page also writes it, so mount that folder read-write; areas live in DATA_DIR/areas)
  PUBLIC_URL       the address you open the bus tracker at (e.g. https://bus.example.com); alerts then carry a link
  ALERT_LEAD_SECONDS (default 180), POLL_SECONDS (default 10)
"""
import accounts, areas, cancellations, disruptions, history, places, providers, safeurl, trainfile, trainindex, trains, updatecheck, webpush, weather, re, datetime, json, math, os, sys, tempfile, threading, time, urllib.error, urllib.parse, urllib.request, uuid
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from zoneinfo import ZoneInfo
from geo import bng_to_wgs84, _km, rad, dist_m, seg_frac, uk_secs, parse_time   # moved to geo.py; kept here under the same names
from journeys import _txt, _num, _pt, _trip, clean_journeys   # moved to journeys.py
from shifts import clean_shifts
import nextbus, shiftcheck

DATA = os.environ.get("DATA_DIR", "/data")
SHAPES = {}          # region tag -> (file mtime, {shape key: flat points}), loaded on first use (reloaded when the server restarts)
TT_PATH = os.environ.get("TIMETABLE", "/site/data/timetable.json")
KEY = os.environ.get("BODS_API_KEY", "")
OSKEY = os.environ.get("OS_API_KEY", "")
ORSKEY = os.environ.get("ORS_API_KEY", "")
VALHALLA = os.environ.get("VALHALLA_URL", "").strip().rstrip("/")
GURL = os.environ.get("GOTIFY_URL", "").rstrip("/")
GTOK = os.environ.get("GOTIFY_TOKEN", "")
NURL = os.environ.get("NTFY_URL", "").rstrip("/")
NTOPIC = os.environ.get("NTFY_TOPIC", "")
NTOK = os.environ.get("NTFY_TOKEN", "")
# Details typed into the Settings page are kept here (readable only by the API) and win over the stack variables above, which stay as the fallback.
SECRETS_FILE = os.path.join(DATA, "secrets.json")
CONN_KEYS = ("gotify_url", "gotify_token", "ntfy_url", "ntfy_topic", "ntfy_token")
LOAD_KEYS = CONN_KEYS + ("tg_chat", "tg_name", "po_user", "email_to", "push_subs")   # everything a secrets file may hold: the Telegram, Pushover and email details must survive a restart too


def _load_secrets(path=None):
    try:
        with open(path or SECRETS_FILE) as f: d = json.load(f)
        return {k: str(d[k]) for k in LOAD_KEYS if isinstance(d, dict) and d.get(k)}
    except (OSError, ValueError): return {}


# ---------- accounts: whose data this thread is working on ----------
# Each account has its own state and its own notification details in DATA/users/<id>/. STATE and SECRETS below are views that read the account
# the current thread is acting for (a web request sets it from the login cookie; the watcher sets it for each account in turn). With no account
# set they are the old single-user data, which is what the tests use and what runs before the first account is made.
_CTX = threading.local()
_USTATES, _USECRETS = {}, {}


def _udir(uid): return os.path.join(DATA, "users", uid)


def _private_dir(d):
    """Make an account's own folder (and the folder of all accounts) readable by the server's user only, also when it was made earlier with looser modes."""
    users = os.path.join(DATA, "users")
    for x in ((users, d) if os.path.normpath(os.path.dirname(d)) == os.path.normpath(users) else (d,)):
        os.makedirs(x, mode=0o700, exist_ok=True)
        try: os.chmod(x, 0o700)
        except OSError: pass   # not ours to change (for example a mounted folder); the files inside are still 0600
def cur_uid(): return getattr(_CTX, "uid", None)
def lim(kind): return (getattr(_CTX, "limits", None) or accounts.DEFAULT_LIMITS)[kind]   # this account's cap on saved alerts / commutes / notes
def cur_owner(): return getattr(_CTX, "owner", True)   # no account: the stack variables apply, as before


class as_user:
    """with as_user(account): ... runs the block for that account (account is a users.json entry)."""
    def __init__(self, u): self.u = u
    def __enter__(self):
        self.prev = (cur_uid(), cur_owner(), getattr(_CTX, "name", ""), getattr(_CTX, "admin", False), getattr(_CTX, "limits", None))
        _CTX.uid, _CTX.owner, _CTX.name, _CTX.admin, _CTX.limits = self.u["id"], bool(self.u.get("owner")), self.u["name"], bool(self.u.get("admin")), accounts.limits(self.u)
    def __exit__(self, *a): _CTX.uid, _CTX.owner, _CTX.name, _CTX.admin, _CTX.limits = self.prev


class _Proxy:
    def __init__(self, get): self._get = get
    def __getitem__(self, k): return self._get()[k]
    def __setitem__(self, k, v): self._get()[k] = v
    def __contains__(self, k): return k in self._get()
    def get(self, k, d=None): return self._get().get(k, d)
    def setdefault(self, k, d=None): return self._get().setdefault(k, d)
    def pop(self, k, *a): return self._get().pop(k, *a)
    def items(self): return self._get().items()
    def keys(self): return self._get().keys()
    def __iter__(self): return iter(self._get())
    def __len__(self): return len(self._get())
    def clear(self): self._get().clear()
    def update(self, *a, **k): self._get().update(*a, **k)


def _secrets_dict():
    uid = cur_uid()
    if uid is None: return _DEFAULT_SECRETS
    with LOCK:
        if uid not in _USECRETS: _USECRETS[uid] = _load_secrets(os.path.join(_udir(uid), "secrets.json"))
        return _USECRETS[uid]


_DEFAULT_SECRETS = _load_secrets()
SECRETS = _Proxy(_secrets_dict)


def _save_secrets():
    uid = cur_uid(); path = SECRETS_FILE if uid is None else os.path.join(_udir(uid), "secrets.json")
    if uid is None: os.makedirs(os.path.dirname(path), exist_ok=True)
    else: _private_dir(_udir(uid))
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f: json.dump(dict(SECRETS.items()), f)
    os.replace(tmp, path)


def conn(name):
    """The value in use: typed into the Settings page, else (first account only) the stack variable."""
    env = {"gotify_url": GURL, "gotify_token": GTOK, "ntfy_url": NURL, "ntfy_topic": NTOPIC, "ntfy_token": NTOK}[name] if cur_owner() else ""
    return SECRETS.get(name) or env


def conn_src(name): return "page" if SECRETS.get(name) else "stack" if conn(name) else "none"   # "stack": the first account only
def private_ok(): return bool(getattr(_CTX, "admin", False)) if cur_uid() else True   # admins (and the stack variables) may use an address on the home network; other accounts public ones only
def gurl(): return conn("gotify_url").rstrip("/")
def gtok(): return conn("gotify_token")
def nurl(): return conn("ntfy_url").rstrip("/")
def ntopic(): return conn("ntfy_topic")
def ntok(): return conn("ntfy_token")


def clean_conn(key, v):
    """A value typed into the Settings page, checked; '' means go back to the stack variable. Raises ValueError with what is wrong."""
    v = str(v).strip()
    if not v: return ""
    if len(v) > 200: raise ValueError("too long")
    if key.endswith("_url") and not re.fullmatch(r"https?://[^\s/]+[^\s]*", v): raise ValueError("must start with http:// or https://")
    if key == "ntfy_topic" and not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", v): raise ValueError("letters, numbers, - and _ only")
    if key.endswith("_token") and not re.fullmatch(r"[\x21-\x7e]+", v): raise ValueError("no spaces or special characters")
    return v
PUBLIC = os.environ.get("PUBLIC_URL", "").rstrip("/")
LEAD = int(os.environ.get("ALERT_LEAD_SECONDS", "180"))
EVERY = int(os.environ.get("POLL_SECONDS", "10"))
BODS = "https://data.bus-data.dft.gov.uk/api/v1/datafeed/"
LON = ZoneInfo("Europe/London")
LOCK = threading.RLock()
STATE_FILE = os.path.join(DATA, "state.json")


def log(*a): print(time.strftime("%H:%M:%S"), *a, flush=True)


# ---------- place search (OS Names API, free OpenData plan) ----------
# Finds streets, villages, towns, landmarks and postcodes (not house numbers). Results come in British National
# Grid and are converted to latitude/longitude here, so the browser never sees the key or the grid.
GEO_CACHE, GEO_HITS = {}, []
GEO_MAX_PER_HOUR = 300  # safety cap so a runaway page cannot burn the OS quota




# Street routes for walks: the OpenStreetMap community router (OSRM, FOSSGIS, foot profile, no key) first, then openrouteservice if a key is set.
# Cached on disk so a repeat walk costs nothing,
# and capped well under the free daily quota so a runaway page cannot burn it.
WALK_FILE = os.path.join(DATA, "walk-cache.json")
WALK_CACHE, WALK_DAY, WALK_MIN = {}, [None, 0], []
WALK_MAX_PER_DAY, WALK_MAX_PER_MIN, WALK_MAX_M = 1500, 30, 3000
try:
    with open(WALK_FILE) as _f: WALK_CACHE = json.load(_f)
except (OSError, ValueError): WALK_CACHE = {}
# Cache keys carry a version so routes from an older router (or older logic) are ignored.
# "v4:" routes come from Valhalla and are only looked up while VALHALLA_URL is set, so turning it on replaces the old routes.
WALK_CACHE = {k: v for k, v in WALK_CACHE.items() if k.startswith(("v3:", "v4:"))}
START_T = time.time()
WALK_STATS = {n: {"ok": 0, "fail": 0, "last_ok": 0, "last_err": "", "last_err_t": 0} for n in ("valhalla", "osrm", "openrouteservice")}

# Saving the walk cache: done outside LOCK (so other requests never wait for the file write) and at most once every
# WALK_SAVE_EVERY seconds. A miss inside that gap schedules one later save, so the newest entries are not left unsaved.
WALK_SAVE_EVERY, _WALK_SAVE = 5.0, {"last": 0.0, "timer": None, "lock": threading.Lock()}
def _walk_save_now():
    with _WALK_SAVE["lock"]:
        _WALK_SAVE["timer"] = None; _WALK_SAVE["last"] = time.time()
        with LOCK: snap = dict(WALK_CACHE)          # copy only; the slow part happens after the lock is released
        try:
            tmp = WALK_FILE + ".tmp"
            with open(tmp, "w") as f: json.dump(snap, f)
            os.replace(tmp, WALK_FILE)
        except OSError as e: log("walk cache not saved:", e)
def _walk_save_soon():
    with _WALK_SAVE["lock"]:
        if _WALK_SAVE["timer"] is not None: return   # a save is already scheduled and will include this entry
        wait = _WALK_SAVE["last"] + WALK_SAVE_EVERY - time.time()
        if wait <= 0: wait = 0
        t = threading.Timer(wait, _walk_save_now); t.daemon = True; _WALK_SAVE["timer"] = t; t.start()

def _walk_note(name, ok, err=""):
    st = WALK_STATS[name]
    if ok: st["ok"] += 1; st["last_ok"] = int(time.time())
    else: st["fail"] += 1; st["last_err"] = err[:60]; st["last_err_t"] = int(time.time())

OSRM_URL = "https://routing.openstreetmap.de/routed-foot/route/v1/foot/%.6f,%.6f;%.6f,%.6f?overview=full&geometries=geojson&steps=true"

def _walk_osrm(a, b, c, d):
    req = urllib.request.Request(OSRM_URL % (b, a, d, c), headers={"User-Agent": "bus-tracker-api/1.0 (private hobby project)"})
    with urllib.request.urlopen(req, timeout=8) as r: data = json.load(r)
    rt = data["routes"][0]
    return [[round(y, 5), round(x, 5)] for x, y in rt["geometry"]["coordinates"]][:400], float(rt["distance"]), float(rt["duration"]), _walk_steps(rt)

def _walk_steps(rt):
    """Short turn-by-turn text from an OSRM route: [[text, metres], ...]. Empty if the route has no usable steps."""
    out = []
    try:
        for leg in rt.get("legs", []):
            for st in leg.get("steps", []):
                m = st.get("maneuver", {}); ty = m.get("type", ""); mod = (m.get("modifier") or "").replace("slight ", "slight ")
                nm = (st.get("name") or "").strip() or "the path"
                if ty == "arrive": txt = "Arrive"
                elif ty == "depart": txt = "Start on " + nm
                elif ty in ("turn", "end of road", "fork", "on ramp", "off ramp") and mod and mod != "straight": txt = "Turn %s onto %s" % (mod, nm)
                elif ty in ("roundabout", "rotary", "roundabout turn"): txt = "At the roundabout take the exit onto " + nm
                else: txt = "Continue onto " + nm
                out.append([txt[:80], int(round(float(st.get("distance", 0))))])
    except (TypeError, ValueError, AttributeError): return []
    return out[:30]

def _poly6(txt):
    """Decode a Valhalla polyline6 string to [[lat, lon], ...]."""
    out, i, lat, lon = [], 0, 0, 0
    while i < len(txt):
        for axis in (0, 1):
            sh = res = 0
            while True:
                b = ord(txt[i]) - 63; i += 1
                res |= (b & 0x1f) << sh; sh += 5
                if b < 0x20: break
            d = ~(res >> 1) if res & 1 else res >> 1
            if axis == 0: lat += d
            else: lon += d
        out.append([round(lat / 1e6, 5), round(lon / 1e6, 5)])
    return out

def _walk_valhalla(a, b, c, d): return _walk_valhalla_at(VALHALLA, a, b, c, d)

def _walk_valhalla_at(base, a, b, c, d):
    body = {"locations": [{"lat": a, "lon": b}, {"lat": c, "lon": d}], "costing": "pedestrian",
            "costing_options": {"pedestrian": {"walking_speed": 4.5}}, "directions_options": {"units": "kilometers"}}
    req = urllib.request.Request(base + "/route", data=json.dumps(body).encode(), headers={"User-Agent": "bus-tracker-api/1.0", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=8) as r: data = json.load(r)
    trip = data["trip"]; leg = trip["legs"][0]
    steps = [[str(m.get("instruction") or "Continue")[:80], int(round(float(m.get("length", 0)) * 1000))] for m in leg.get("maneuvers", [])][:30]
    return _poly6(leg["shape"])[:400], float(trip["summary"]["length"]) * 1000, float(trip["summary"]["time"]), steps

def _walk_ors(a, b, c, d):
    url = "https://api.heigit.org/openrouteservice/v2/directions/foot-walking?" + urllib.parse.urlencode(
        {"api_key": ORSKEY, "start": "%.6f,%.6f" % (b, a), "end": "%.6f,%.6f" % (d, c)})
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "bus-tracker-api/1.0", "Accept": "application/geo+json"}), timeout=8) as r: data = json.load(r)
    f = data["features"][0]
    return [[round(y, 5), round(x, 5)] for x, y in f["geometry"]["coordinates"]][:400], float(f["properties"]["summary"]["distance"]), float(f["properties"]["summary"]["duration"]), []

def walk_route(a, b, c, d):
    """Walking route from (lat a, lon b) to (lat c, lon d). Returns (status, body). The key never leaves this container."""
    if not all(49 < v < 61 for v in (a, c)) or not all(-9 < v < 3 for v in (b, d)): return 400, {"error": "outside the UK"}
    if dist_m(a, b, c, d) > WALK_MAX_M: return 400, {"error": "too far to walk"}
    k = ("v4:" if VALHALLA else "v3:") + ",".join("%.5f" % v for v in (a, b, c, d))
    with LOCK:
        hit = WALK_CACHE.get(k)
        if hit: return 200, hit
        now = time.time(); today = time.strftime("%Y-%m-%d")
        if WALK_DAY[0] != today: WALK_DAY[0], WALK_DAY[1] = today, 0
        WALK_MIN[:] = [t for t in WALK_MIN if now - t < 60]
        if WALK_DAY[1] >= WALK_MAX_PER_DAY: return 429, {"error": "walking route limit reached for today"}
        if len(WALK_MIN) >= WALK_MAX_PER_MIN: return 429, {"error": "too many walking routes this minute"}
        WALK_DAY[1] += 1; WALK_MIN.append(now)
    line = None
    for name, fn in (("valhalla", _walk_valhalla), ("osrm", _walk_osrm), ("openrouteservice", _walk_ors)):
        if name == "openrouteservice" and not ORSKEY: continue
        if name == "valhalla" and not VALHALLA: continue
        try:
            line, dist, dur, steps = fn(a, b, c, d)
            if len(line) < 2: raise ValueError("empty route")
            _walk_note(name, True)
            break
        except urllib.error.HTTPError as e:
            log("walk:", name, "returned", e.code); line = None; _walk_note(name, False, "HTTP %s" % e.code)
        except Exception as e:
            log("walk:", name, "failed:", type(e).__name__); line = None; _walk_note(name, False, type(e).__name__)
    if line is None: return 502, {"error": "routing service unavailable"}
    out = {"dist": round(dist), "dur": round(dur), "line": line, "steps": steps}
    with LOCK:
        if len(WALK_CACHE) >= 3000:
            for old in list(WALK_CACHE)[:500]: del WALK_CACHE[old]
        WALK_CACHE[k] = out
    _walk_save_soon()
    return 200, out



def _image_label():
    """Which image build this is, e.g. "0.1.0-beta.1 · 4c1a9e2" (set by the GitHub build; "dev" when run from the repository or built by hand)."""
    v = (os.environ.get("BUS_VERSION") or "").strip()[:40] or "dev"; c = (os.environ.get("BUS_COMMIT") or "").strip()[:7]
    return v + (" · " + c if c else "")


IMAGE = _image_label()


def data_check():
    """Can the app write to its own folders (saved data and the timetable)? [{path, ok, why}]. Shown on the admin Status page and logged at start,
    because a folder owned by the wrong user otherwise only shows up later as a failed sign-in or a timetable that never builds."""
    out = []
    for p in dict.fromkeys([DATA, os.path.dirname(TT_PATH)]):
        try:
            os.makedirs(p, exist_ok=True)
            fd, tmp = tempfile.mkstemp(dir=p, prefix=".write-test-"); os.close(fd); os.remove(tmp)
            out.append({"path": p, "ok": True, "why": ""})
        except OSError as e: out.append({"path": p, "ok": False, "why": (e.strerror or "error")[:60]})
    return out


def status_info(force_update=False):
    """Health and counts for the app's Status page. No keys or personal data: only numbers and yes/no flags."""
    def mt(p):
        try: return int(os.path.getmtime(p))
        except OSError: return 0
    try: nshp = len([f for f in os.listdir(os.path.join(DATA, "shapes")) if f.endswith(".json")])
    except OSError: nshp = 0
    try: ttd = (timetable() or {}).get("date") or ""
    except Exception: ttd = ""
    upd = updatecheck.refresh(force_update)   # a web call to GitHub at most every 6 hours (a minute when asked): never while holding LOCK
    with LOCK:
        today = time.strftime("%Y-%m-%d")
        counts = {k: len(STATE.get(k) or []) for k in ("alerts", "commutes", "notes")}
        out = {"image": IMAGE, "update": upd, "data_check": data_check(), "now": int(time.time()), "uptime": int(time.time() - START_T), "python": sys.version.split()[0],
               "timetable_built": mt(TT_PATH), "tomorrow_built": mt(os.path.join(os.path.dirname(TT_PATH), "timetable-tomorrow.json")),
               "walk": {"today": WALK_DAY[1] if WALK_DAY[0] == today else 0, "cap_day": WALK_MAX_PER_DAY, "cap_min": WALK_MAX_PER_MIN,
                        "cached": len(WALK_CACHE), "providers": {k: dict(v) for k, v in WALK_STATS.items()}},
               "timetable_date": ttd, "today": datetime.datetime.now(LON).strftime("%Y-%m-%d"),
               "commutes": [{"name": str(r.get("name", ""))[:30], "last": r.get("last", ""), "note": (COMMUTE_NOTE.get(r["id"]) or (0, ""))[1], "note_t": (COMMUTE_NOTE.get(r["id"]) or (0, ""))[0]} for r in STATE.get("commutes") or []],
               "commute_err": {"t": COMMUTE_ERR[0], "m": COMMUTE_ERR[1]}, "commute_log": COMMUTE_LOG[-40:], "notify_log": NOTIFY_LOG[-20:], "alert_log": ALERT_LOG[-30:], "alert_err": {"t": ALERT_ERR[0], "m": ALERT_ERR[1]}, "tt_log": TT_LOG[-8:],
               "weather": dict(weather.STATS), "widget": dict(nextbus.STATS), "places": places.stats(), "map_builds": areas.build_history()[-5:], "counts": counts, "shape_files": nshp,
               "trains": {"file": trainfile.status().get("have", False), "age_days": trainfile.age_days(), "index": trainindex.status(), "inbox": trainfile.inbox_status()},
               "routes": {n: providers.available(n) for n in ("telegram", "pushover", "email")}, "history": history.brief(), "cancellations": cancellations.brief(),
               "paused": {"on": paused(), "until": (STATE.get("settings") or {}).get("pause") or 0},
               "keys": {"bods": bool(KEY), "os": bool(OSKEY), "ors": bool(ORSKEY), "valhalla": bool(VALHALLA), "gotify": bool(gurl() and gtok()), "ntfy": bool(nurl() and ntopic()), "public_url": bool(PUBLIC)}}
    return out


_STATION_WORDS = re.compile(r"\b(?:train|rail)\s+station\b", re.I)
_WORDS = re.compile(r"[a-z0-9]+")
_SAME_WORD = {"train": "rail", "railway": "rail"}   # a train station, a railway station and a rail station are the same thing when matching


def geo_query(q):
    """What to ask the OS gazetteer for: it lists a station as its town with the type "Railway Station", so "Leeds Train Station" is asked as "Leeds Railway Station"."""
    return _STATION_WORDS.sub("railway station", q)


_STREET_END = re.compile(r"\b(street|road|lane|close|avenue|drive|way|crescent|grove|terrace|walk|court|gardens|row|mews)$")


_STREET_WORDS = {"street", "road", "lane", "close", "avenue", "drive", "crescent", "grove", "terrace", "court", "gardens", "mews"}


def _streety(it):
    """A road or street rather than a place: the OS type says Road, or the name ends like a street's. Streets come after stations, towns and other places."""
    return bool(re.search(r"\broad\b", str(it.get("sub", "")).lower()) or _STREET_END.search(str(it.get("name", "")).lower()))


def geo_rank(rows, q, near=None):
    """rows are (item, original position). Every place comes before any street, so a station or shop is never buried under roads that share a word.
    Inside each group, places whose name (with its town and county) holds every word you typed come first, then nearest first (or the OS order when the
    map centre is not known). When you typed a street word yourself (Station Road Morley) streets compete as before, full-word matches first."""
    words = lambda t: {_SAME_WORD.get(w, w) for w in _WORDS.findall(t.lower())}
    want = words(q)
    asked_street = bool(_STREET_END.search(q.lower().strip())) or bool(want & _STREET_WORDS)
    def key(r):
        it, pos = r
        have = words(it["name"] + " " + it["sub"])
        full = 0 if want and want <= have else 1
        st = 1 if _streety(it) else 0
        d = _km(near[0], near[1], it["lat"], it["lon"]) if near else pos
        return (full, st, d) if asked_street else (st, full, d)
    return [it for it, _ in sorted(rows, key=key)]


OSM_ON = os.environ.get("OSM_SEARCH", "1") != "0"   # set OSM_SEARCH=0 to ask the OS gazetteer only
OSM_URL = "https://nominatim.openstreetmap.org/search"
_OSM_LOCK, _OSM_LAST = threading.Lock(), [0.0]


def _os_places(asked):
    """The OS gazetteer: towns, streets, stations, hospitals, schools. Returns (items, error text or None)."""
    if not OSKEY: return [], "OS_API_KEY is not set"
    url = "https://api.os.uk/search/names/v1/find?" + urllib.parse.urlencode({"query": asked, "maxresults": 50, "key": OSKEY})
    try:
        with urllib.request.urlopen(url, timeout=8) as r: data = json.load(r)
    except urllib.error.HTTPError as e:
        log("geocode: OS API returned", e.code)
        return [], "OS API returned %s" % e.code
    except Exception as e:
        log("geocode failed:", type(e).__name__)
        return [], "OS API unreachable"
    items = []
    for x in data.get("results") or []:
        g = x.get("GAZETTEER_ENTRY") or {}
        try: la, lo = bng_to_wgs84(float(g["GEOMETRY_X"]), float(g["GEOMETRY_Y"]))
        except (KeyError, TypeError, ValueError): continue
        if not g.get("NAME1"): continue
        kind = str(g.get("LOCAL_TYPE") or "").replace("_", " ")
        sub = []
        for p in (kind, g.get("POPULATED_PLACE"), g.get("COUNTY_UNITARY")):
            if p and p != g.get("NAME1") and p not in sub: sub.append(p)
        items.append({"name": str(g["NAME1"]), "sub": ", ".join(sub), "lat": round(la, 6), "lon": round(lo, 6)})
    return items, None


def _osm_places(q, lat=None, lon=None):
    """OpenStreetMap's place search (Nominatim): shops, cinemas, shopping centres and other businesses the OS gazetteer does not hold.
    Its rules: one request a second, a User-Agent that says who is asking, and results kept for a while (the cache in geocode does that)."""
    if not OSM_ON: return [], None
    prm = {"q": q, "format": "jsonv2", "limit": 10, "countrycodes": "gb", "addressdetails": 1}
    if lat is not None and lon is not None:
        prm["viewbox"] = "%.4f,%.4f,%.4f,%.4f" % (lon - .6, lat + .4, lon + .6, lat - .4)   # prefers things near the map centre, does not exclude the rest
    with _OSM_LOCK:
        wait = _OSM_LAST[0] + 1.1 - time.time()
        if wait > 0: time.sleep(wait)
        _OSM_LAST[0] = time.time()
    req = urllib.request.Request(OSM_URL + "?" + urllib.parse.urlencode(prm), headers={"User-Agent": "bus-tracker/1.0 (private journey planner; github.com/bearded-papa/bus-tracker)", "Accept-Language": "en-GB"})
    try:
        with urllib.request.urlopen(req, timeout=8) as r: data = json.load(r)
    except urllib.error.HTTPError as e:
        log("geocode: OpenStreetMap returned", e.code)
        return [], "OpenStreetMap returned %s" % e.code
    except Exception as e:
        log("geocode: OpenStreetMap failed:", type(e).__name__)
        return [], "OpenStreetMap unreachable"
    items = []
    for x in data if isinstance(data, list) else []:
        try: la, lo = float(x["lat"]), float(x["lon"])
        except (KeyError, TypeError, ValueError): continue
        ad = x.get("address") or {}
        name = str(x.get("name") or ad.get(x.get("type")) or "").strip()
        if not name: continue
        kind = str(x.get("type") or "").replace("_", " ")
        if kind in ("yes", "") : kind = str(x.get("category") or "").replace("_", " ")
        town = ad.get("city") or ad.get("town") or ad.get("village") or ad.get("suburb") or ad.get("hamlet")
        sub = []
        for p in (kind, town, ad.get("county") or ad.get("state_district")):
            if p and p != name and p not in sub: sub.append(p)
        items.append({"name": name, "sub": ", ".join(sub), "lat": round(la, 6), "lon": round(lo, 6)})
    return items, None


def geo_merge(os_items, osm_items):
    """OS first, then OpenStreetMap places that are not the same place (same name within 300 m)."""
    out = list(os_items)
    for it in osm_items:
        if not any(o["name"].lower() == it["name"].lower() and _km(o["lat"], o["lon"], it["lat"], it["lon"]) < .3 for o in out): out.append(it)
    return out


def geocode(q, lat=None, lon=None):
    """Free-text place search. Returns (status, body). The keys never leave this container.
    Two sources, asked at the same time: the OS gazetteer (streets, stations, towns) and OpenStreetMap (shops and other businesses).
    If lat/lon (the map centre) are given, the nearest matches are returned first."""
    if not OSKEY and not OSM_ON: return 501, {"error": "OS_API_KEY is not set"}
    q = " ".join(q.split())[:80]
    if len(q) < 3: return 200, {"items": []}
    near = lat is not None and lon is not None
    ck = (q.lower(), round(lat, 1), round(lon, 1)) if near else (q.lower(), None, None)
    now = time.time()
    hit = GEO_CACHE.get(ck)
    if hit and now - hit[0] < 3600: return 200, {"items": hit[1]}
    GEO_HITS[:] = [t for t in GEO_HITS if now - t < 3600]
    if len(GEO_HITS) >= GEO_MAX_PER_HOUR: return 429, {"error": "place search limit reached for this hour"}
    GEO_HITS.append(now)
    asked = geo_query(q)
    res = {}
    t = threading.Thread(target=lambda: res.update(osm=_osm_places(q, lat, lon)), daemon=True); t.start()
    os_items, os_err = _os_places(asked)
    t.join(10)
    osm_items, osm_err = res.get("osm", ([], "OpenStreetMap unreachable"))
    try: saved = places.find(q, (lat, lon) if near else None) if places.ENABLED else []     # the places the map layer shows, from the saved county files
    except Exception as e:
        log("geocode: saved places failed:", type(e).__name__); saved = []
    if not os_items and not osm_items and not saved and (os_err and not OSM_ON or osm_err and not OSKEY or os_err and osm_err):
        return 502, {"error": os_err if OSKEY else osm_err}   # nothing could be asked at all (not just "no match")
    items = geo_merge(os_items, saved + osm_items)
    items = geo_rank(list(zip(items, range(len(items)))), asked, (lat, lon) if near else None)[:12]
    if len(GEO_CACHE) > 200: GEO_CACHE.clear()
    GEO_CACHE[ck] = (now, items)
    return 200, {"items": items}


# ---------- places of interest on the map ----------
# The places come from the copy the server keeps (places.py, from Geofabrik's county files); there is no live lookup.
POI_KINDS, poi_kind = places.POI_KINDS, places.poi_kind
POI_MAX_SPAN = 0.12        # degrees across: about zoom 13 on a phone, so a pan cannot ask for a city at once
POI_MAX_ITEMS = 250


def pois(s, w, n, e, kinds):
    """Named places of the chosen kinds inside a box, from the saved copy. Returns (status, body); src "none" means no saved places cover the middle of the box."""
    kinds = [k for k in kinds if k in POI_KINDS]
    if not kinds: return 200, {"items": []}
    if not (n > s and e > w) or n - s > POI_MAX_SPAN or e - w > POI_MAX_SPAN: return 400, {"error": "zoom in further"}
    if not OSM_ON: return 200, {"items": []}
    saved = places.query(s, w, n, e, set(kinds), POI_MAX_ITEMS)
    if saved is None: return 200, {"items": [], "src": "none"}
    return 200, {"items": saved, "src": "saved"}


# ---------- state ----------
def load_state(path=None):
    try:
        with open(path or STATE_FILE) as f:
            s = json.load(f)
    except Exception:
        s = {}
    s.setdefault("prefs", {}); s.setdefault("favs", []); s.setdefault("alerts", []); s.setdefault("places", {}); s.setdefault("commutes", []); s.setdefault("journeys", {"items": [], "myplaces": [], "recents": []}); s.setdefault("notes", []); s.setdefault("reminders", []); s.setdefault("settings", {})
    # Beta note numbers are permanent, never reused after a delete or Clear all. The first beta used BT-001... (counter "seq");
    # from 16 Nov new notes are numbered FT-001... (counter "fseq", prefix "pfx") so they never clash with the BT numbers on record.
    s["seq"] = max(int(s.get("seq", 0) or 0), max([n.get("num", 0) for n in s["notes"] if n.get("pfx") != "FT"] or [0]))
    s["fseq"] = max(int(s.get("fseq", 0) or 0), max([n.get("num", 0) for n in s["notes"] if n.get("pfx") == "FT"] or [0]))
    for n in sorted([n for n in s["notes"] if not n.get("num")], key=lambda n: n.get("t", 0)):
        s["fseq"] += 1; n["num"] = s["fseq"]; n["pfx"] = "FT"
    return s


def save_state(s):
    uid = cur_uid(); path = STATE_FILE if uid is None else os.path.join(_udir(uid), "state.json")
    if isinstance(s, _Proxy): s = s._get()
    if uid is None: os.makedirs(os.path.dirname(path), exist_ok=True)
    else: _private_dir(_udir(uid))
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)   # saved places, notes and alerts are personal: owner only
    with os.fdopen(fd, "w") as f: json.dump(s, f)
    os.replace(tmp, path)


_DEFAULT_STATE = load_state()


def _state_dict():
    uid = cur_uid()
    if uid is None: return _DEFAULT_STATE
    with LOCK:
        if uid not in _USTATES: _USTATES[uid] = load_state(os.path.join(_udir(uid), "state.json"))
        return _USTATES[uid]


STATE = _Proxy(_state_dict)


def adopt_old_data(uid):
    """The first account takes over everything saved before accounts existed (places, alerts, notes, settings and the typed notification details)."""
    _private_dir(_udir(uid))
    with LOCK:
        fd0 = os.open(os.path.join(_udir(uid), "state.json"), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd0, "w") as f: json.dump(_DEFAULT_STATE, f)
        if os.path.exists(SECRETS_FILE):
            with open(SECRETS_FILE) as f: raw = f.read()
            fd = os.open(os.path.join(_udir(uid), "secrets.json"), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w") as f: f.write(raw)
        _USTATES.pop(uid, None); _USECRETS.pop(uid, None)


def wipe_account_data(uid):
    """Delete a removed account's saved places, alerts, notes and notification details from the server."""
    import shutil
    if not re.fullmatch(r"[0-9a-f]{10}", uid or "") or accounts.get(uid): return   # only a removed account, and only a real id
    with LOCK:
        _USTATES.pop(uid, None); _USECRETS.pop(uid, None)
        d = os.path.normpath(_udir(uid)); base = os.path.normpath(os.path.join(DATA, "users")) + os.sep
        if d.startswith(base): shutil.rmtree(d, ignore_errors=True)   # the id is already a 10-character hex id; this keeps the delete inside the users folder whatever happens
    with OUT_LOCK: OUTBOX[:] = [x for x in OUTBOX if x.get("u") != uid]


def for_each_account(fn):
    """Run fn once for every account (once with the old single-user data before any account exists). One account's trouble never stops the others."""
    us = accounts.users()
    if not us: return fn()
    for u in us:
        if u.get("disabled") or u.get("pending"): continue   # switched off or not yet approved: no alerts
        try:
            with as_user(u): fn()
        except Exception as e: log("account", u["name"], "check error:", repr(e))

# Small logs kept in DATA/logs so they survive a redeploy; shown on the Status page. Never affect an alert if the disk write fails.
LOG_DIR = os.path.join(DATA, "logs")


# Settings > Logs: which logs the server keeps, how many entries of each, and the choices offered (the default is what the server always did)
LOGS = {"commute": ("Daily alert log", 80, (30, 50, 80, 100)), "alerts": ("Alert log", 80, (30, 50, 80, 100)),
        "notify": ("Messages sent", 60, (30, 60, 100)), "timetable": ("Timetable loads", 30, (10, 30, 60))}


def log_keep(name):
    k = (((STATE.get("settings") or {}).get("logs") or {}).get(name))
    return k if k in LOGS[name][2] else LOGS[name][1]


def log_lists():
    return {"commute": COMMUTE_LOG, "alerts": ALERT_LOG, "notify": NOTIFY_LOG, "timetable": TT_LOG}


def logs_view():
    L = log_lists()
    return [{"name": n, "label": v[0], "count": len(L[n]), "keep": log_keep(n), "default": v[1], "opts": list(v[2])} for n, v in LOGS.items()]


def jlog_load(name, cap):
    try:
        with open(os.path.join(LOG_DIR, name + ".json")) as f: v = json.load(f)
        return v[-cap:] if isinstance(v, list) else []
    except (OSError, ValueError): return []


def jlog_save(name, lst):
    try:
        os.makedirs(LOG_DIR, exist_ok=True)
        tmp = os.path.join(LOG_DIR, name + ".json.tmp")
        with open(tmp, "w") as f: json.dump(lst, f)
        os.replace(tmp, os.path.join(LOG_DIR, name + ".json"))
    except OSError as e: print("log save failed:", name, e, flush=True)
IMG_DIR = os.path.join(DATA, "notes-img")


def del_note_img(nid, name):
    """Remove one photo from a note (its file and its entry). Returns (status, payload)."""
    with LOCK:
        note = next((x for x in STATE["notes"] if x["id"] == nid), None)
        if not note: return 404, {"error": "note not found"}
        if name not in note.get("imgs", []): return 404, {"error": "photo not found"}
        fp = os.path.normpath(os.path.join(IMG_DIR, os.path.basename(name)))
        if fp.startswith(os.path.normpath(IMG_DIR) + os.sep):
            try: os.remove(fp)
            except OSError: pass
        note["imgs"] = [x for x in note["imgs"] if x != name]
        save_state(STATE)
        return 200, {"items": list(STATE["notes"])}


def rm_imgs(note):
    for nm in note.get("imgs", []):
        try: os.remove(os.path.join(IMG_DIR, os.path.basename(nm)))
        except OSError: pass


# ---- Saved journeys (routes, trips, places) kept for the page so they follow you between devices ----
def journeys_view():
    j = STATE.get("journeys") or {}
    now = time.time() * 1000
    return {"items": [x for x in j.get("items", []) if x.get("kind") != "trip" or x.get("expires", 0) > now],
            "myplaces": j.get("myplaces", []), "recents": j.get("recents", []),
            "kept": [x for x in j.get("kept", []) if x.get("expires", 0) > now]}
areas.init(DATA, TT_PATH, KEY, log); places.init(DATA, log)
disruptions.init(KEY, log)


def _cancel_ids():
    timetable(); return TT.stops or None


def _cancel_seen(route, origin, aimed):
    """Did the bus record see this trip running? 'seen' (it did), 'none' (it did not), 'n/a' (the recorder is off)."""
    if not history.ENABLED: return "n/a"
    r = history.conn().execute("SELECT 1 FROM runs WHERE lower(route)=? AND origin=? AND aimed BETWEEN ? AND ? LIMIT 1", (route.lower(), origin, aimed - 120, aimed + 120)).fetchone()
    return "seen" if r else "none"


cancellations.init(DATA, KEY, log, _cancel_ids, _cancel_seen)

# ---------- keys typed into the app (admin, Settings > Keys): a stored value wins over the stack variable ----------
KEYS_FILE = os.path.join(DATA, "keys.json")
KEY_ENV = {"bods": KEY, "os": OSKEY, "ors": ORSKEY, "valhalla": VALHALLA, "telegram": os.environ.get("TELEGRAM_BOT_TOKEN", "").strip(), "pushover": os.environ.get("PUSHOVER_APP_TOKEN", "").strip(),
           "smtp_host": os.environ.get("SMTP_HOST", "").strip(), "smtp_port": os.environ.get("SMTP_PORT", "").strip(), "smtp_user": os.environ.get("SMTP_USER", "").strip(), "smtp_pass": os.environ.get("SMTP_PASS", ""), "smtp_from": os.environ.get("SMTP_FROM", "").strip(),
           "rail_ldb": os.environ.get("RAIL_LDB_KEY", "").strip(), "rail_arr": os.environ.get("RAIL_ARR_KEY", "").strip(), "rail_svc": os.environ.get("RAIL_SVC_KEY", "").strip(),
           "public_url": PUBLIC if "PUBLIC" in globals() else os.environ.get("PUBLIC_URL", "").rstrip("/")}


KEY_PLAIN = ("public_url", "valhalla", "smtp_host", "smtp_port", "smtp_user", "smtp_from")   # shown back on the page (not secrets)


def keys_stored():
    try:
        with open(KEYS_FILE) as f: d = json.load(f)
        return {k: str(d.get(k) or "") for k in KEY_ENV}
    except Exception: return {k: "" for k in KEY_ENV}


def keys_apply():
    global KEY, OSKEY, ORSKEY, PUBLIC, VALHALLA
    st = keys_stored()
    KEY, OSKEY, ORSKEY = st["bods"] or KEY_ENV["bods"], st["os"] or KEY_ENV["os"], st["ors"] or KEY_ENV["ors"]
    PUBLIC = (st["public_url"] or KEY_ENV["public_url"]).rstrip("/")
    VALHALLA = (st["valhalla"] or KEY_ENV["valhalla"]).rstrip("/")
    for n in providers.KEYS: providers.set_token(n, st[n] or KEY_ENV[n])
    areas.KEY = KEY; disruptions.KEY = KEY; cancellations.KEY = KEY


def keys_view():
    st = keys_stored()
    return {k: ({"set": bool(st[k] or KEY_ENV[k]), "from": "app" if st[k] else "stack" if KEY_ENV[k] else ""} if k not in KEY_PLAIN else
                {"set": bool(st[k] or KEY_ENV[k]), "from": "app" if st[k] else "stack" if KEY_ENV[k] else "", "value": st[k] or KEY_ENV[k]}) for k in KEY_ENV}


def keys_save(new):
    st = keys_stored()
    for k in KEY_ENV:
        if k not in new: continue
        v = new[k]
        if v is None: v = ""
        if not isinstance(v, str): raise ValueError("Keys are text")
        v = v.strip()
        if k == "public_url":
            if v and not re.fullmatch(r"https?://[A-Za-z0-9.\-]+(:\d{1,5})?(/[A-Za-z0-9._~/%-]*)?", v): raise ValueError("The public address should look like https://bus.example.com")
        elif k == "valhalla":
            if v and not re.fullmatch(r"https?://[A-Za-z0-9.\-]+(:\d{1,5})?(/[A-Za-z0-9._~/%-]*)?", v): raise ValueError("The Valhalla address should look like http://valhalla:8002")
        elif k in providers.KEY_RULES:
            if v and not re.fullmatch(providers.KEY_RULES[k][0], v): raise ValueError(providers.KEY_RULES[k][1])
            if v and k == "smtp_from" and not providers.clean_email(v): raise ValueError(providers.KEY_RULES[k][1])
            if v and k == "smtp_port" and not 0 < int(v) < 65536: raise ValueError(providers.KEY_RULES[k][1])
        elif v and not re.fullmatch(r"[A-Za-z0-9._~+/=-]{8,200}", v): raise ValueError("That does not look like a key (letters and numbers only)")
        st[k] = v
    with LOCK:
        os.makedirs(DATA, exist_ok=True)
        fd = os.open(KEYS_FILE + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f: json.dump(st, f)
        os.replace(KEYS_FILE + ".tmp", KEYS_FILE)
        keys_apply()


keys_apply()

def keys_test(k, val=""):
    """Try one key against its real service. Returns (ok, message); never echoes the key."""
    st = keys_stored(); val = (val or "").strip() or st.get(k) or KEY_ENV.get(k, "")
    if not val and not k.startswith("smtp_"): return False, "Nothing to test: no key is set."
    try:
        if k == "bods": u = BODS + "?" + urllib.parse.urlencode({"api_key": val, "boundingBox": "-1.82,53.63,-1.74,53.68"})
        elif k == "os": u = "https://api.os.uk/search/names/v1/find?" + urllib.parse.urlencode({"query": "Huddersfield", "maxresults": 1, "key": val})
        elif k == "ors": u = "https://api.heigit.org/openrouteservice/v2/directions/foot-walking?" + urllib.parse.urlencode({"api_key": val, "start": "-1.7800,53.6458", "end": "-1.7780,53.6470"})
        elif k == "valhalla":
            if not re.fullmatch(r"https?://[A-Za-z0-9.\-]+(:\d{1,5})?(/[A-Za-z0-9._~/%-]*)?", val): return False, "That does not look like an address."
            try: ln, _d, _t, _s = _walk_valhalla_at(val.rstrip("/"), 53.6458, -1.78, 53.647, -1.778)
            except Exception as e: return False, "Valhalla did not answer: " + type(e).__name__
            return len(ln) >= 2, "Valhalla answered with a walking route." if len(ln) >= 2 else "Valhalla answered but found no route (is Great Britain loaded?)."
        elif k == "rail_ldb": return trains.test_key("dep", val)
        elif k == "rail_arr": return trains.test_key("arr", val)
        elif k == "rail_svc": return trains.test_svc(val, st.get("rail_ldb") or KEY_ENV.get("rail_ldb", ""))
        elif k == "telegram":
            if not re.fullmatch(r"\d{5,14}:[A-Za-z0-9_-]{30,60}", val): return False, "That does not look like a bot token."
            u = "https://api.telegram.org/bot" + val + "/getMe"
        elif k == "pushover":
            if not re.fullmatch(providers.KEY_RULES[k][0], val): return False, "That does not look like a Pushover app token."
            u = "https://api.pushover.net/1/apps/limits.json?" + urllib.parse.urlencode({"token": val})
        elif k.startswith("smtp_"): return providers.smtp_check()   # logs in with the saved mail settings (what is typed in the box is not used)
        elif k == "public_url":
            if not re.fullmatch(r"https?://[^\s/]+[^\s]*", val): return False, "That is not a web address."
            u = val.rstrip("/") + "/api/health"
        else: return False, "Unknown key."
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "bus-tracker-api/1.0"}), timeout=15) as r: code = r.status
        except urllib.error.HTTPError as e:
            code = e.code
            try: why = re.sub(r"\s+", " ", e.read(400).decode("utf-8", "replace")).replace(val, "***")[:160]
            except Exception: why = ""
        else: why = ""
        if k == "public_url": return (code < 500), ("Reachable (answered %d)." % code if code < 500 else "The address answered with an error (%d)." % code)
        if code == 200: return True, "Works. The service accepted the key."
        if code in (401, 403): return False, "Rejected. The service says this key is wrong or not active (%d)." % code
        if code == 429: return True, "The key looks valid, but the service says too many requests right now (429)."
        return False, "The service answered %d, so the test is inconclusive.%s" % (code, (" It said: " + why) if why else "")
    except Exception as e:
        return False, "Could not reach the service (%s)." % type(e).__name__


# The map's live buses come through here (nginx /bods proxies to it) so the key lives in the app, not in nginx.
BODS_CACHE = {}
BODS_CACHE_MAX = 200                  # hard cap on kept answers, whatever is asked for
BODS_CALLS, BODS_CALLS_MAX = [], 120  # at most this many real calls to BODS in any 60 seconds, all users together
BODS_USER_CALLS, BODS_USER_MAX = {}, 40  # ... and at most this many for one account, so one account cannot use up everyone's share
BODS_BODY_MAX = 512 * 1024            # answers bigger than this are passed on but not kept
BODS_READ_MAX = 8 * 1024 * 1024       # an answer bigger than this is refused (502): never read without a bound
BODS_SLOTS = threading.BoundedSemaphore(8)   # real calls to BODS running at the same moment
BODS_BOX_MAX = 0.5                    # degrees: widest and tallest area one request may ask for (the map asks for 0.3 or less)
BODS_BOUNDS = (-9.0, 49.5, 2.5, 61.0)  # west, south, east, north: Great Britain and a margin


def bods_box(text):
    """Turns "west,south,east,north" into a tidy string (4 decimals), or None if it is not a sensible area inside Great Britain."""
    if not re.fullmatch(r"[0-9.,+-]{0,80}", text): return None
    try:
        w, so, e, n = [float(x) for x in text.split(",")]
    except ValueError: return None
    if not all(math.isfinite(v) for v in (w, so, e, n)): return None
    bw, bs, be, bn = BODS_BOUNDS
    if not (bw <= w < e <= be and bs <= so < n <= bn) or e - w > BODS_BOX_MAX or n - so > BODS_BOX_MAX: return None
    return "%.4f,%.4f,%.4f,%.4f" % (w, so, e, n)


def bods_feed(args, who="", charge=None):
    box, line = args.get("boundingBox", ""), args.get("lineRef", "")
    if not (box or line) or not re.fullmatch(r"[A-Za-z0-9-]{0,8}", line) or "api_key" in args: return 400, b"bad request"
    if box:
        box = bods_box(box)
        if not box: return 400, b"bad request"
    if not KEY: return 503, b"no BODS key set"
    ck = (box, line); now = time.time()
    with LOCK:
        hit = BODS_CACHE.get(ck)
        if hit and now - hit[0] < 8: return 200, hit[1]
        BODS_CALLS[:] = [t for t in BODS_CALLS if now - t < 60]
        mine = BODS_USER_CALLS[who] = [t for t in BODS_USER_CALLS.get(who, []) if now - t < 60]
        if len(BODS_USER_CALLS) > 500:
            for k in [k for k, v in BODS_USER_CALLS.items() if not v or now - v[-1] >= 60]: BODS_USER_CALLS.pop(k, None)
        if len(BODS_CALLS) >= BODS_CALLS_MAX or len(mine) >= BODS_USER_MAX:   # too many real calls this minute: an answer up to two minutes old is better than none
            if hit and now - hit[0] < 120: return 200, hit[1]
            return 429, b"busy, try again shortly"
        if not BODS_SLOTS.acquire(blocking=False):   # too many calls already in flight: never queue up behind a slow feed
            if hit and now - hit[0] < 120: return 200, hit[1]
            return 429, b"busy, try again shortly"
        if charge and not charge():                  # the demo's hourly share is spent only when a real call is made
            BODS_SLOTS.release(); return 429, b"busy, try again shortly"
        BODS_CALLS.append(now); mine.append(now)
    q = {"api_key": KEY}
    if box: q["boundingBox"] = box
    if line: q["lineRef"] = line
    try:
        with urllib.request.urlopen(urllib.request.Request(BODS + "?" + urllib.parse.urlencode(q), headers={"User-Agent": "bus-tracker-api/1.0"}), timeout=25) as r: data = r.read(BODS_READ_MAX + 1)
        if len(data) > BODS_READ_MAX: raise ValueError("answer too large")
    except Exception as e:
        if hit and now - hit[0] < 120: return 200, hit[1]
        log("BODS feed failed:", e); return 502, b"feed unavailable"
    finally:
        BODS_SLOTS.release()
    if len(data) > BODS_BODY_MAX: return 200, data
    with LOCK:
        BODS_CACHE[ck] = (now, data)
        if len(BODS_CACHE) > BODS_CACHE_MAX:
            for k in [k for k, v in BODS_CACHE.items() if now - v[0] > 120]: BODS_CACHE.pop(k, None)
            for k in sorted(BODS_CACHE, key=lambda k: BODS_CACHE[k][0])[:max(0, len(BODS_CACHE) - BODS_CACHE_MAX)]: BODS_CACHE.pop(k, None)
    return 200, data


# ---------- timetable ----------
class TT:
    mtime = 0; data = None; stops = {}; trips = {}


TT_LOG = jlog_load("timetable", 60)   # [loaded at, file time, timetable date, stops, trips]


def timetable():
    try:
        m = os.path.getmtime(TT_PATH)
    except OSError:
        return None
    if m != TT.mtime:
        with open(TT_PATH) as f: d = json.load(f)
        TT.data = d
        TT.stops = {s[0]: i for i, s in enumerate(d["stops"])}
        TT.trips = {}
        for i, t in enumerate(d["trips"]):
            TT.trips[(str(t[0]).lower(), t[3], t[4])] = i
        TT.mtime = m
        log("timetable loaded:", len(d["stops"]), "stops", len(d["trips"]), "trips", d.get("date"))
        if not TT_LOG or TT_LOG[-1][1] != int(m):   # a restart loads the same file again: not a new entry
            TT_LOG.append([int(time.time()), int(m), d.get("date"), len(d["stops"]), len(d["trips"])]); del TT_LOG[:-log_keep("timetable")]; jlog_save("timetable", TT_LOG)
    return TT.data


# ---------- geometry (same maths as the page) ----------
def locate(d, trip, bus, ref=None):
    """(distance m, position along the trip in stops, scheduled seconds there) of the closest point on the route, or None.
    A route that doubles back (a loop, or the same road twice) has several points within reach: with ref (seconds of day) the one scheduled
    nearest that time wins, so a bus near the start of a loop is not taken for one at the end."""
    idx, tm = trip[5], trip[6]; stops = d["stops"]; best = None; near = []
    for k in range(len(idx)):
        a = stops[idx[k]]
        if k + 1 < len(idx):
            b = stops[idx[k + 1]]; f = seg_frac(bus["lat"], bus["lon"], a, b)
            dd = dist_m(bus["lat"], bus["lon"], a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f)
            c = (dd, k + f, tm[k] + (tm[k + 1] - tm[k]) * f)
        else:
            c = (dist_m(bus["lat"], bus["lon"], a[1], a[2]), k, tm[k])
        if best is None or c[0] < best[0]: best = c
        if c[0] <= 300: near.append(c)
    if ref is not None and len(near) > 1: return min(near, key=lambda c: abs(c[2] - ref))
    return best


def estimate(d, trip, bus, j):
    """Seconds late (negative = early), 'passed', or None when the bus is not on the route near here."""
    rec = parse_time(bus["time"]) if bus.get("time") else None
    now = uk_secs(rec) if rec else uk_secs(datetime.datetime.now(datetime.timezone.utc))
    best = locate(d, trip, bus, now)
    if best is None or best[0] > 300: return None
    if best[1] > j + 0.02: return "passed"
    return now - best[2]


# ---------- live buses ----------
def fetch_buses(lat, lon):
    box = f"{lon-.07:.5f},{lat-.04:.5f},{lon+.07:.5f},{lat+.04:.5f}"
    url = BODS + "?" + urllib.parse.urlencode({"boundingBox": box, "api_key": KEY})
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "bus-tracker-api/1.0"}), timeout=30) as r:
        root = ET.fromstring(r.read())
    out = []
    for va in root.iter():
        if not va.tag.endswith("VehicleActivity"): continue
        f = {}
        for e in va.iter():
            f.setdefault(e.tag.rsplit("}", 1)[-1], (e.text or "").strip())
        try:
            out.append({"id": f.get("VehicleRef", ""), "line": f.get("PublishedLineName") or f.get("LineRef", ""), "origin": f.get("OriginRef", ""),
                        "aimed": f.get("OriginAimedDepartureTime", ""), "lat": float(f["Latitude"]), "lon": float(f["Longitude"]),
                        "time": f.get("RecordedAtTime", "")})
        except (KeyError, ValueError):
            pass
    return out


def match_bus(buses, route, origin, start):
    best, bd = None, 121
    for b in buses:
        if (b["line"] or "").lower() != route.lower(): continue
        if b["origin"] and b["origin"] != origin: continue
        t = parse_time(b["aimed"]) if b["aimed"] else None
        if not t: continue
        dd = abs(uk_secs(t) - start)
        if dd < bd: best, bd = b, dd
    return best


# ---------- notify ----------
OUTBOX, OUT_LOCK, OUT_N = [], threading.Lock(), [0]


def outbox_add(title, message, link):
    """Browser notifications: the page polls /api/outbox and shows what is new (works without Gotify)."""
    with OUT_LOCK:
        OUT_N[0] += 1
        OUTBOX.append({"id": OUT_N[0], "t": int(time.time()), "title": title, "message": message, "link": link, "u": cur_uid()})
        del OUTBOX[:-50]
        return OUT_N[0]


NOTIFY_LOG = jlog_load("notify", 100)   # [time, channel, ok, title, detail]: what each send to Gotify or ntfy returned


def _sent(chan, ok, title, detail):
    NOTIFY_LOG.append([int(time.time()), chan, bool(ok), str(title)[:40], str(detail)[:120]]); del NOTIFY_LOG[:-log_keep("notify")]; jlog_save("notify", NOTIFY_LOG)
    return ok


def chan_on(name):
    """Settings page: is this route for alerts switched on? Everything is on until you switch it off."""
    return bool(((STATE.get("settings") or {}).get("send") or {}).get(name, True))


ROUTES = ("gotify", "ntfy", *providers.NAMES, "push")   # the order the backups are tried in


def route_ready(n):
    """Switched on on the Notifications page and set up (for Telegram, Pushover and email also set up by the server owner)."""
    if not chan_on(n): return False
    return bool(gurl() and gtok()) if n == "gotify" else bool(nurl() and ntopic()) if n == "ntfy" else push_set_up() if n == "push" else extra_set_up(n)


def ready_routes(): return [n for n in ROUTES if route_ready(n)]


def send_mode():
    """Settings page, How to send: "both" (every route at once, the default), or the name of one route to try first, the others being the backups in order."""
    m = (STATE.get("settings") or {}).get("mode")
    return m if m in ROUTES else "both"


def both_ready():
    """Two or more routes switched on and set up: the only time How to send matters."""
    return len(ready_routes()) >= 2


def send_order():
    """The routes in the order to try them (first choice, then the rest), or None when every route sends at once."""
    r = ready_routes(); m = send_mode()
    return [m] + [x for x in r if x != m] if m != "both" and len(r) >= 2 and m in r else None


ALERT_DEFAULTS = {"lead": 180, "early": 180, "ready": 300, "prio": {"leave": "loud", "coming": "normal", "off": "normal"}, "getoff": True}
PRIO_LEVELS = {"quiet": (4, 3), "normal": (8, 4), "loud": (10, 4)}   # (Gotify priority, ntfy priority). ntfy 5 would keep ringing until dismissed, so Loud only differs on Gotify
LEAD_CHOICES, EARLY_CHOICES, READY_CHOICES = (60, 120, 180, 300, 600), (0, 180, 300), (120, 300, 600, 900)


def alert_cfg():
    """Alerts settings with the defaults filled in (an untouched server behaves as it always did)."""
    a = (STATE.get("settings") or {}).get("alerts") or {}
    pr = a.get("prio") or {}
    return {"lead": a["lead"] if a.get("lead") in LEAD_CHOICES else (LEAD if LEAD else ALERT_DEFAULTS["lead"]),
            "early": a["early"] if a.get("early") in EARLY_CHOICES else ALERT_DEFAULTS["early"],
            "ready": a["ready"] if a.get("ready") in READY_CHOICES else ALERT_DEFAULTS["ready"],
            "prio": {k: (pr[k] if pr.get(k) in PRIO_LEVELS else v) for k, v in ALERT_DEFAULTS["prio"].items()},
            "getoff": a["getoff"] if isinstance(a.get("getoff"), bool) else ALERT_DEFAULTS["getoff"]}


def rule_walk(r):
    """Walk seconds of a set-off rule. Newer rules store it; older ones stored only lead = walk + 5 min."""
    if r.get("walk") is not None: return max(0, int(r["walk"]))
    return max(0, int(r.get("lead") or 0) - 300)


def rule_lead(r):
    """How long before the bus a set-off rule tells you: the walk plus the Settings time to get ready (0 for a rule with no set-off alert)."""
    return rule_walk(r) + alert_cfg()["ready"] if r.get("lead") else 0


def prio_of(kind):
    return PRIO_LEVELS[alert_cfg()["prio"][kind]]


QUIET_DEFAULT = {"on": False, "from": "22:00", "to": "06:00"}


def _hhmm_ok(v): return isinstance(v, str) and re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", v) is not None


def quiet_cfg():
    """Quiet hours (Settings, Alerts): off until switched on. They hold back the automatic notices (daily alert 'watching' messages, the stale timetable warning), never an alert for a bus."""
    q = (STATE.get("settings") or {}).get("quiet") or {}
    return {"on": q["on"] if isinstance(q.get("on"), bool) else QUIET_DEFAULT["on"],
            "from": q["from"] if _hhmm_ok(q.get("from")) else QUIET_DEFAULT["from"], "to": q["to"] if _hhmm_ok(q.get("to")) else QUIET_DEFAULT["to"]}


def quiet_now():
    q = quiet_cfg()
    if not q["on"] or q["from"] == q["to"]: return False
    n = datetime.datetime.now(LON); m = n.hour * 60 + n.minute
    a, b = (int(x) for x in q["from"].split(":")); c, d = (int(x) for x in q["to"].split(":"))
    a, b = a * 60 + b, c * 60 + d
    return a <= m < b if a < b else (m >= a or m < b)   # a window like 22:00 to 06:00 crosses midnight


def paused():
    """Pause all alerts (Settings, Alerts): True until the chosen time. -1 means until you resume."""
    u = (STATE.get("settings") or {}).get("pause") or 0
    return u == -1 or (isinstance(u, (int, float)) and u > time.time())


def pause_until(mode):
    now = datetime.datetime.now(LON)
    if mode == "today": end = (now + datetime.timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    elif mode == "morning":
        end = now.replace(hour=6, minute=0, second=0, microsecond=0)
        if end <= now: end += datetime.timedelta(days=1)
    elif mode == "forever": return -1
    elif isinstance(mode, str) and mode.startswith("at:"):   # "at:HH:MM": the next time the clock shows that (tomorrow if it has already passed today)
        try: h, m = (int(x) for x in mode[3:].split(":"))
        except ValueError: return 0
        if not (0 <= h < 24 and 0 <= m < 60): return 0
        end = now.replace(hour=h, minute=m, second=0, microsecond=0)
        if end <= now: end += datetime.timedelta(days=1)
    else: return 0
    return int(end.timestamp())


def settings_view():
    """What the Settings page shows. Tokens and the ntfy topic are never sent back, only whether they are set and where from (page or stack)."""
    c = lambda k: conn_src(k)
    return {"send": {"gotify": chan_on("gotify"), "ntfy": chan_on("ntfy"), **{n: chan_on(n) for n in providers.NAMES}, "push": chan_on("push")}, "set_up": {"gotify": bool(gurl() and gtok()), "ntfy": bool(nurl() and ntopic()), **{n: extra_set_up(n) for n in providers.NAMES}, "push": push_set_up()}, "extra": extra_view(), "mode": send_mode(), "mode_ready": both_ready(), "routes_ready": ready_routes(),
            "alerts": alert_cfg(), "alerts_default": ALERT_DEFAULTS, "logs": logs_view(), "quiet": quiet_cfg(), "quiet_default": QUIET_DEFAULT, "quiet_now": quiet_now(), "pause": {"on": paused(), "until": (STATE.get("settings") or {}).get("pause") or 0},
            "conn": {"gotify": {"url": gurl(), "url_src": c("gotify_url"), "token_set": bool(gtok()), "token_src": c("gotify_token")},
                     "ntfy": {"url": nurl(), "url_src": c("ntfy_url"), "topic_set": bool(ntopic()), "topic_src": c("ntfy_topic"), "token_set": bool(ntok()), "token_src": c("ntfy_token")}}}


# Telegram, Pushover and email (providers.py). What each person set is kept in their own secrets file: tg_chat (+ tg_name), po_user, email_to.
EXTRA_KEYS = {"telegram": ("tg_chat", "tg_name"), "pushover": ("po_user",), "email": ("email_to",)}


def extra_fields(name):
    return {"telegram": {"chat": SECRETS.get("tg_chat", "")}, "pushover": {"user": SECRETS.get("po_user", "")}, "email": {"to": SECRETS.get("email_to", "")}}[name]


def extra_set_up(name): return bool(providers.build_url(name, extra_fields(name)))


def extra_view():
    """For the Notifications page. Nothing secret: a Pushover key is only said to be set, an email address and a Telegram first name are the person's own."""
    admin = getattr(_CTX, "admin", True) if cur_uid() else True
    return {n: {"title": providers.TITLES[n], "available": providers.available(n), "set_up": extra_set_up(n), "admin": admin,
                **({"as": SECRETS.get("tg_name", "")} if n == "telegram" else {}), **({"to": SECRETS.get("email_to", ""), "pending": providers.email_pending(cur_uid() or "-")} if n == "email" else {})}
            for n in providers.NAMES} | {"push": push_view()}


def extra_one(n, title, message, link):
    """One message by Telegram, Pushover or email. True sent, False failed or over the hourly cap. Never raises."""
    try:
        if not providers.allow(cur_uid() or "-", n): _sent(n, False, title, "hourly limit reached"); return False
        ok, why = providers.send(n, title, message, link, extra_fields(n)); _sent(n, ok, title, why); return ok
    except Exception as e: log(n, "send error:", repr(e)); return False


def extra_notify(title, message, link):
    """Every alert also goes to the person's Telegram, Pushover and email when each is set up and switched on. A failure here never stops the other routes."""
    for n in providers.NAMES:
        if chan_on(n) and extra_set_up(n): extra_one(n, title, message, link)
    if chan_on("push") and push_set_up(): push_one(title, message, link)


# Web push (webpush.py): the person's subscribed devices are kept as text in their own secrets file under push_subs.
def push_set_up(): return bool(webpush.lib_ok() and webpush.load(SECRETS.get("push_subs", "")))


def push_view():
    """For the Notifications page: nothing secret, only a short id and a label for each device."""
    return {"title": "Web push", "available": webpush.lib_ok(), "set_up": push_set_up(), "devices": webpush.devices(SECRETS.get("push_subs", ""))}


def push_one(title, message, link):
    """One alert to every device this person subscribed. True when at least one push service accepted it. Never raises."""
    try:
        if not providers.allow(cur_uid() or "-", "push"): _sent("push", False, title, "hourly limit reached"); return False
        ok, gone, why = webpush.send(DATA, SECRETS.get("push_subs", ""), title, message, link, tag="bt-" + str(getattr(_CTX, "out_id", "") or int(time.time())))
        if gone:
            with LOCK:
                raw = SECRETS.get("push_subs", "")
                for ep in gone: raw = webpush.drop(raw, ep)
                SECRETS["push_subs"] = raw; _save_secrets()
        _sent("push", ok > 0, title, f"{ok} device{'s' if ok != 1 else ''}" if ok else why); return ok > 0
    except Exception as e: log("push send error:", repr(e)); return False


def route_send(n, title, message, link, priority, nprio):
    return bool(gotify_send(title, message, link, priority) if n == "gotify" else ntfy_send(title, message, link, nprio) if n == "ntfy" else push_one(title, message, link) if n == "push" else extra_one(n, title, message, link))


def tg_connected(uid, chat, first):
    """The Telegram poller found a person's chat from their start link: save it in their own settings."""
    def save():
        with LOCK: SECRETS["tg_chat"] = chat; SECRETS["tg_name"] = first; _save_secrets()
    if uid == "-": return save()
    u = next((u for u in accounts.users() if u["id"] == uid), None)
    if u:
        with as_user(u): save()


def ntfy_send(title, message, link, nprio, force=False):
    """Copy of every alert to a self-hosted ntfy server. Never affects the Gotify result. force: the Settings page test, which ignores the on/off switch."""
    if not (nurl() and ntopic()) or not (force or chan_on("ntfy")): return None
    body = {"topic": ntopic(), "title": title, "message": message, "priority": nprio}
    if link: body["click"] = link
    hdr = {"Content-Type": "application/json"}
    if ntok(): hdr["Authorization"] = "Bearer " + ntok()
    try:
        req = urllib.request.Request(nurl(), method="POST", data=json.dumps(body).encode(), headers=hdr)
        with safeurl.open_url(req, 10, private_ok()) as r: log("ntfy test sent:", r.status); return _sent("ntfy", 200 <= r.status < 300, title, f"HTTP {r.status}")
    except Exception as e:
        log("ntfy test failed:", e); return _sent("ntfy", False, title, e)


def notify(title, message, link=None, priority=8, nprio=4):
    """priority is the Gotify priority; nprio is the ntfy priority (1-5): 4 set-off, leave, get off and bus coming alerts and tests (5 would keep ringing until dismissed in the ntfy app, even after a tap opens the trip), 3 timetable warning, 2 watching."""
    _CTX.out_id = outbox_add(title, message, link)   # web push uses the same tag, so a page that is open does not show the same alert twice
    order = send_order()
    if order:   # How to send: the first choice only; each backup is tried, in order, only if the one before it failed
        for i, n in enumerate(order):
            if route_send(n, title, message, link, priority, nprio): return True
            if i + 1 < len(order): log(n, "failed, trying", order[i + 1])
        return False
    extra_notify(title, message, link)
    nok = ntfy_send(title, message, link, nprio)   # True sent, False failed, None not used (not set up or switched off)
    if not chan_on("gotify"): return nok is not False   # Gotify switched off on the Settings page: ntfy's result decides (nothing else to retry)
    if not (gurl() and gtok()):
        log("Gotify not configured; browser notification queued:", message); return True
    return gotify_send(title, message, link, priority)


def tell_admins(title, text):
    """A message for every admin (their Messages tab, and Gotify or ntfy if they have set that up)."""
    for a in accounts.users():
        if not a.get("admin") or a.get("disabled") or a.get("pending"): continue
        try:
            with as_user(a): notify(title, text, None, 5, 3)
        except Exception as e: log("Could not tell", a.get("name"), "-", title, ":", e)


def tell_admins_new_account(name):
    """Sign-ups need no approval, so every admin is told that someone made an account."""
    tell_admins("New account", f"{name} made an account. You can switch it off under Admin, People.")


def gotify_send(title, message, link, priority):
    body = {"title": title, "message": message, "priority": priority}
    if link:
        body["message"] = f"{message}\n\n[Open the map]({link})"
        body["extras"] = {"client::display": {"contentType": "text/markdown"},
                          "client::notification": {"click": {"url": link}}}
    req = urllib.request.Request(gurl() + "/message", method="POST",
                                 data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", "X-Gotify-Key": gtok()})
    try:
        with safeurl.open_url(req, 15, private_ok()) as r: return _sent("gotify", 200 <= r.status < 300, title, f"HTTP {r.status}")
    except Exception as e:
        log("Gotify failed:", e); return _sent("gotify", False, title, e)


def notify_one(channel):
    """Settings page: send one test message by one route only (ignores its on/off switch) and say what it answered."""
    t0 = int(time.time()); title = "Bus tracker test"; msg = "Test message from the Settings page. If you can read this, this route works."
    if channel == "gotify":
        if not (gurl() and gtok()): return {"ok": False, "detail": "not set up: it needs a URL and a token"}
        gotify_send(title, msg, None, 8)
    elif channel == "ntfy":
        if not (nurl() and ntopic()): return {"ok": False, "detail": "not set up: it needs a URL and a topic"}
        ntfy_send(title, msg, None, 4, force=True)
    elif channel == "push":
        if not push_set_up(): return {"ok": False, "detail": "no device is subscribed yet"}
        push_one(title, msg, None)
    elif channel in providers.NAMES:
        if not providers.available(channel): return {"ok": False, "detail": "the server owner has not set this up yet"}
        if not extra_set_up(channel): return {"ok": False, "detail": "not set up yet"}
        ok, why = providers.send(channel, title, msg, None, extra_fields(channel)); _sent(channel, ok, title, why)
    else: return {"ok": False, "detail": "unknown route"}
    got = [x for x in NOTIFY_LOG[-6:] if x[0] >= t0 and x[1] == channel and x[3] == title]
    return {"ok": bool(got and got[-1][2]), "detail": got[-1][4] if got else "nothing was sent"}


def notify_test():
    """Send one test message by every route (browser, Gotify, ntfy) and report what each said."""
    n0 = len(NOTIFY_LOG); t0 = int(time.time())
    notify("Bus tracker test", "Test message from the Status page. If you can read this, this route works.", None, 8, 4)
    got = [x for x in NOTIFY_LOG[-10:] if x[0] >= t0 and x[3] == "Bus tracker test"]
    out = [{"channel": "Browser", "ok": True, "detail": "queued: shows in the page if it is open and allowed"}]
    out.append({"channel": "Gotify", "ok": any(x[1] == "gotify" and x[2] for x in got) or not chan_on("gotify"), "detail": next((x[4] for x in got if x[1] == "gotify"), "switched off in Settings" if not chan_on("gotify") else "not set up (no GOTIFY_URL or token)")} )
    out.append({"channel": "ntfy", "ok": any(x[1] == "ntfy" and x[2] for x in got) or not chan_on("ntfy"), "detail": next((x[4] for x in got if x[1] == "ntfy"), "switched off in Settings" if not chan_on("ntfy") else "not set up (no NTFY_URL or topic)")})
    out.append({"channel": "Web push", "ok": any(x[1] == "push" and x[2] for x in got) or not chan_on("push") or not push_set_up(), "detail": next((x[4] for x in got if x[1] == "push"), "not set up or switched off")})
    for n in providers.NAMES:
        out.append({"channel": providers.TITLES[n], "ok": any(x[1] == n and x[2] for x in got) or not chan_on(n) or not extra_set_up(n), "detail": next((x[4] for x in got if x[1] == n), "switched off in Settings" if not chan_on(n) else "not set up")})
    return out


# ---------- watcher ----------
ALERT_LOG = jlog_load("alerts", 100)   # [time, alert, what the watcher did and why]
_al_seen = set()                       # alert ids already logged as watched
_al_held = set()                       # alert ids already logged as held by a pause
_al_late = set()                       # alert ids already logged as overdue
_al_errs = set()                       # alert ids whose check failure is already in the alert log
ALERT_ERR = [0, ""]                   # time and text of the last exception while checking an alert (the Status page shows it)


def _alog(al, text):
    ALERT_LOG.append([int(time.time()), str(al.get("label", ""))[:60], text]); del ALERT_LOG[:-log_keep("alerts")]; jlog_save("alerts", ALERT_LOG)


EARLY_CAP = 180   # seconds: how early a live bus can count as running (a bus 23 min early is waiting at a layover, not about to arrive)


def _check_one(al, d, today, now, cache, drop, ctx):
    si = TT.stops.get(al["stop"]); ti = TT.trips.get((al["route"].lower(), al["origin"], al["start"]))
    if al.get("date", "") > today: return  # set for a later day: kept until that day, then handled like any other alert
    if al.get("date") == today and d.get("date") != today: return  # still yesterday's timetable (before the 03:30 refresh): keep it until today's is loaded
    if al.get("date") != today or si is None or ti is None:
        _alog(al, "dropped: " + ("it is for another day" if al.get("date") != today else "its stop is not in today's timetable" if si is None else "its trip is not in today's timetable")); drop.add(al["id"]); return
    trip = d["trips"][ti]; j = trip[5].index(si) if si in trip[5] else -1
    if j < 0: _alog(al, "dropped: the trip does not call at the stop"); drop.add(al["id"]); return
    ts = trip[6][j]
    if now > ts + 3600: _alog(al, f"dropped: the {_hm(ts)} bus left more than an hour ago and no message was sent"); drop.add(al["id"]); return
    if si not in cache:
        st = d["stops"][si]
        try: cache[si] = fetch_buses(st[1], st[2])
        except Exception as e: log("BODS fetch failed:", e); cache[si] = []
    bus = match_bus(cache[si], trip[0], trip[3], trip[4])
    eta, ok = ts - now, False
    if bus:
        e = estimate(d, trip, bus, j)
        if e == "passed":
            lc = locate(d, trip, bus, uk_secs(datetime.datetime.now(datetime.timezone.utc)))
            _alog(al, "dropped: the bus has already passed the stop" + (" (alerts were paused, so no message was sent)" if paused() else "") + (f" (bus {int(lc[0])} m from the route, at stop {lc[1]:.1f} of the trip, this stop is number {j}, scheduled {_hm(int(lc[2]))} there)" if lc else "")); drop.add(al["id"]); return
        if e is not None: eta, ok = ts + max(e, -alert_cfg()["early"]) - now, True   # a bus parked early at the station will wait for its time, so it never counts as more than EARLY_CAP early
    al["eta"], al["ok"] = int(eta), ok
    away = None
    if bus:
        loc = locate(d, trip, bus, now)
        if loc and loc[0] <= 300: away = max(0, j - int(loc[1] + 0.02))
    lead = int(al.get("lead") or alert_cfg()["lead"])
    leave = al.get("leave")   # a set-off alert from a repeat: goes by the leave time at the latest
    if al["id"] not in _al_seen:
        _al_seen.add(al["id"]); fire = ts - lead if leave is None else min(ts - lead, int(leave))
        _alog(al, f"watching the {_hm(ts)} {trip[0]}: {'live' if ok else 'scheduled'}, about {max(0, round(eta / 60))} min away; will send by {_hm(fire)}" + (" (the leave time at the latest)" if leave is not None else ""))
    if (eta <= lead or (leave is not None and now >= leave)) and eta > -600 and paused() and al["id"] not in _al_held:
        _al_held.add(al["id"]); _alog(al, "held: alerts are paused (Settings, Alerts), so no message is sent")   # said once, so a pause is never silent
    if (eta <= lead or (leave is not None and now >= leave)) and eta > -600 and not paused():
        ctx["due"] = True      # from here an exception counts as a failed send
        mins = max(1, round(eta / 60))
        msg = f"{al['label']}: {'due now' if eta < 45 else 'about ' + str(mins) + ' min'}{'' if ok else ' (scheduled)'}"
        if al.get("off"):
            msg = f"Your stop is {d['stops'][si][3]}: the {al['route']} is {'due now' if eta < 45 else 'about ' + str(mins) + ' min away'}{'' if ok else ' (scheduled)'}"
        elif al.get("walk") is not None:
            due = now + eta; latest = due - int(al.get("walk") or 0) - 60; sn = d["stops"][si][3]
            msg = f"Leave {'now' if latest <= now else 'by ' + _hm(latest) + ' at the latest'} to reach {sn} for the {al['route']} due {_hm(due)}. {round(int(al.get('walk') or 0) / 60)} min walk.{'' if ok else ' (scheduled)'}{(' ' + al['then'][0].upper() + al['then'][1:] + ' (planned, not live).') if al.get('then') else ''}"
        elif al.get("lead"): msg = f"Time to leave: {al['label']}. Bus {'due now' if eta < 45 else 'in about ' + str(mins) + ' min'}{'' if ok else ' (scheduled)'}"
        if away is not None and away > 0 and eta >= 45: msg += f" · {away} stop{'s' if away != 1 else ''} away"
        if al.get("walk") is not None:   # a set-off alert: add a weather line for the walk (rain, frost or wind), never at the cost of the alert
            try:
                st = d["stops"][si]; wdata, _ = weather.forecast(st[1], st[2])
                wtxt = weather.walk_text(wdata, datetime.datetime.now(LON).replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=None) + datetime.timedelta(seconds=max(now, latest)), datetime.datetime.now(LON).replace(tzinfo=None)) if wdata else ""
                if wtxt: msg += "\n\n" + wtxt
            except Exception as e: log("weather line skipped:", e)
        if al.get("jid") and PUBLIC:
            link = f"{PUBLIC}/#repeat={urllib.parse.quote(str(al['jid']))}&route={urllib.parse.quote(trip[0])}"
        elif bus and PUBLIC:
            link = f"{PUBLIC}/#map=17/{bus['lat']:.5f}/{bus['lon']:.5f}&route={urllib.parse.quote(trip[0])}" + (f"&follow={urllib.parse.quote(bus['id'])}" if bus.get("id") else "")
        elif PUBLIC:
            st = d["stops"][si]; link = f"{PUBLIC}/#map=17/{st[1]:.5f}/{st[2]:.5f}&route={urllib.parse.quote(trip[0])}&plan=1"   # plan=1: the app reopens today's kept plan for this route (a "Get ready to leave" alert has no bus to follow yet)
        else:
            link = None
        if notify("Get ready to leave" if al.get("walk") is not None else "Get off soon" if al.get("off") else "Time to leave" if al.get("lead") else "Bus coming", msg, link, *prio_of("leave" if al.get("walk") is not None else "off" if al.get("off") else "coming")):   # ntfy priority 4 (plays once). 5 would ring until dismissed, and the ntfy app keeps ringing after a tap on the notification
            log("alert sent:", msg); _alog(al, f"sent ({'live' if ok else 'scheduled'}, bus due {_hm(now + eta)}): {msg}"); drop.add(al["id"])
            if al.get("then"):
                try: conn_add(d, al, trip, j, link)
                except Exception as e: log("connection watch not started:", repr(e))
        else:
            al["fails"] = al.get("fails", 0) + 1
            _alog(al, f"Gotify did not accept it (try {al['fails']} of 5)")
            if al["fails"] >= 5: _alog(al, "given up after 5 tries"); drop.add(al["id"])
    fire = ts - lead if leave is None else min(ts - lead, int(leave))
    if al["id"] not in drop and now > fire + 120 and eta > -600 and not paused() and al["id"] not in _al_late:
        _al_late.add(al["id"])      # the "will send by" time has gone and nothing was sent: say so once, and on Status
        _alog(al, f"not sent: it should have gone by {_hm(fire)} but has not (the watcher keeps trying)")
        ALERT_ERR[:] = [int(time.time()), (str(al.get("label", ""))[:40] + ": not sent by " + _hm(fire))[:200]]


def check_alerts():
    d = timetable()
    with LOCK:
        alerts = list(STATE["alerts"])
    if not alerts or not d: return
    today = datetime.datetime.now(LON).strftime("%Y-%m-%d")
    now = uk_secs(datetime.datetime.now(datetime.timezone.utc))
    cache, changed, drop = {}, False, set()
    for al in alerts:
        ctx = {}
        try: _check_one(al, d, today, now, cache, drop, ctx)
        except Exception as e:
            ALERT_ERR[:] = [int(time.time()), (str(al.get("label", ""))[:40] + ": " + repr(e))[:200]]
            log("alert check error:", al.get("label"), repr(e)[:200])
            if ctx.get("due"):     # it was due, so the message was not sent: count it like a refused send, never silently
                al["fails"] = al.get("fails", 0) + 1
                _alog(al, f"send failed: {repr(e)[:150]} (try {al['fails']} of 5)")
                if al["fails"] >= 5: _alog(al, "given up after 5 tries"); drop.add(al["id"])
            elif al["id"] not in _al_errs:
                _al_errs.add(al["id"]); _alog(al, f"check failed: {repr(e)[:150]} (it is tried again every cycle)")
    with LOCK:
        live = {a["id"]: a for a in alerts}
        STATE["alerts"] = [live[a["id"]] if a["id"] in live else a for a in STATE["alerts"] if a["id"] not in drop]
        save_state(STATE)


# ---------- the connecting bus: warn if a late first bus will miss the planned change ----------
CONNS = {}   # alert id -> a change being watched (kept in memory only: lost if the server restarts mid-trip)
THEN_RE = re.compile(r"change at (.+?) for the (\S+)", re.I)


def conn_add(d, al, trip, j, link):
    """After a set-off alert for a journey with a change goes out, remember the planned change (from the alert's 'then' hint) so the first bus can be checked live."""
    mt = THEN_RE.search(al.get("then") or "")
    if not mt: return False
    name, line2 = mt.group(1).strip(), mt.group(2).strip()
    jc = next((k for k in range(j + 1, len(trip[5])) if str(d["stops"][trip[5][k]][3]).lower() == name.lower()), None)
    if jc is None: return False
    tsc = trip[6][jc]; deps = []
    for t2 in d["trips"]:
        if str(t2[0]).lower() != line2.lower(): continue
        for k, sid in enumerate(t2[5][:-1]):
            if str(d["stops"][sid][3]).lower() == name.lower(): deps.append(t2[6][k])
    deps.sort()
    dep2 = next((x for x in deps if x >= tsc + 120), None)   # the planner's own margin: leave 2 min between arriving and the next bus
    if dep2 is None: return False
    nxt = next((x for x in deps if x > dep2), None)
    CONNS[al["id"]] = {"label": al.get("label", ""), "key": (str(trip[0]).lower(), trip[3], trip[4]), "jc": jc, "name": name, "line2": line2, "tsc": tsc, "dep2": dep2, "next2": nxt,
                       "stop": trip[5][jc], "link": link, "until": tsc + 900}
    _alog(al, f"watching the connection: {trip[0]} reaches {name} {_hm(tsc)}, then the {line2} at {_hm(dep2)}")
    return True


def check_connections():
    if not CONNS: return
    d = timetable()
    if not d: return
    now = uk_secs(datetime.datetime.now(datetime.timezone.utc)); cache = {}
    for cid, c in list(CONNS.items()):
        if now > c["until"]: CONNS.pop(cid, None); continue
        ti = TT.trips.get(c["key"])
        if ti is None or paused(): continue
        trip = d["trips"][ti]; sid = c["stop"]
        if sid not in cache:
            st = d["stops"][sid]
            try: cache[sid] = fetch_buses(st[1], st[2])
            except Exception as e: log("BODS fetch failed:", e); cache[sid] = []
        bus = match_bus(cache[sid], trip[0], trip[3], trip[4])
        if not bus: continue
        e = estimate(d, trip, bus, c["jc"])
        if e == "passed": CONNS.pop(cid, None); continue
        if not isinstance(e, (int, float)): continue
        arrive = c["tsc"] + max(e, -alert_cfg()["early"])
        if arrive + 60 > c["dep2"]:   # reaches the change less than a minute before the planned bus leaves, or after it
            msg = f"The {trip[0]} is running late: it should reach {c['name']} about {_hm(arrive)}, but your {c['line2']} leaves at {_hm(c['dep2'])}."
            if c["next2"] and c["next2"] > arrive: msg += f" The next {c['line2']} is at {_hm(c['next2'])}."
            if notify("Connection at risk", msg, c["link"], *prio_of("leave")):
                _alog({"label": c["label"]}, "sent: " + msg); CONNS.pop(cid, None)


# ---------- commute rules: set an alert for the first bus after a chosen time on chosen days ----------
_last_try = {}
COMMUTE_NOTE = {}   # rule id -> (time, why the last check did or did not make an alert), shown on the Status page
COMMUTE_ERR = [0, ""]   # time and text of the last exception in check_commutes


COMMUTE_LOG = jlog_load("commute", 100)   # [time, rule name, what happened], newest last: every change of result, so a missed alert can be explained afterwards
_cn_last = {}      # rule id -> the last result put in the log (check times removed, so a repeat of the same result is not logged again)
_cn_name = {}      # rule id -> rule name


def _cn(rid, text):
    COMMUTE_NOTE[rid] = (int(time.time()), text)
    key = re.sub(r"checked at \d\d:\d\d: ", "", text)
    if _cn_last.get(rid) == key: return
    _cn_last[rid] = key
    COMMUTE_LOG.append([int(time.time()), _cn_name.get(rid, ""), text]); del COMMUTE_LOG[:-log_keep("commute")]; jlog_save("commute", COMMUTE_LOG)
    log("daily alert", _cn_name.get(rid, rid) + ":", text)


def _hm(secs): return f"{int(secs) // 3600 % 24:02d}:{int(secs) % 3600 // 60:02d}"


_DAYN = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")


def skip_note(r, day):
    """Why a daily rule does not run today, in words: a week pattern says which week of the pattern this is, otherwise it lists the weekdays."""
    if r.get("shifts") and shift_kind(STATE.get("shifts"), day) is not None:
        return "not today: your shifts say " + _DAYN[day.weekday()] + " " + day.isoformat() + " is a day off"
    wk = r.get("weeks")
    if wk and r.get("anchor"):
        try:
            a = datetime.date.fromisoformat(r["anchor"]); i = (((day - datetime.timedelta(days=day.weekday())) - a).days // 7) % len(wk)
            runs = ", ".join(_DAYN[d] for d in sorted(set(wk[i]))) or "no days"
            return f"not today: this is week {i + 1} of its {len(wk)}-week pattern, and that week runs {runs} ({_DAYN[day.weekday()]} is not one of them)"
        except Exception as e: log("repeat week pattern not read, treated as plain days:", repr(e)[:100])
    return "not a day this one runs (it runs " + (", ".join(_DAYN[i] for i in sorted(set(r.get("days") or []))) or "no days") + ")"


def shift_kind(sh, day):
    """What the work rota (STATE["shifts"], the Shifts tab) says for this date: "-" off, "7" or "8" a shift; None when there is no usable rota. A swap for the date wins over the fortnight pattern."""
    try:
        swap = (sh.get("swaps") or {}).get(day.isoformat())
        if swap in ("-", "7", "8"): return swap
        a = datetime.date.fromisoformat(sh["anchor"])
        k = sh["pattern"][(day - a).days % 14]
        return k if k in ("-", "7", "8") else None
    except Exception: return None


def rule_runs(r, day):
    """Does daily rule r run on this date? A rule that follows the shifts (`shifts`) runs on the days the rota says are shifts (when no rota is saved, it uses its own days). A rule with a week pattern (`weeks`: one list of weekdays per week, counted from the Monday in `anchor`) follows it; any other rule uses its weekdays."""
    if r.get("shifts"):
        k = shift_kind(STATE.get("shifts"), day)
        if k is not None: return k != "-"
    wk = r.get("weeks")
    if wk and r.get("anchor"):
        try:
            a = datetime.date.fromisoformat(r["anchor"])
            return day.weekday() in wk[(((day - datetime.timedelta(days=day.weekday())) - a).days // 7) % len(wk)]
        except Exception as e: log("repeat week pattern not read, treated as plain days:", repr(e)[:100])
    return day.weekday() in r["days"]


_FEEDS, _FEEDS_LOCK = {}, threading.Lock()
FEED_AGE = 15      # seconds a live answer is shared between widgets


def live_feed(lat, lon):
    """fetch_buses for the widgets: the two sides of a road, and several screens, share one call to the live feed for a few seconds.
    The point is rounded (about a kilometre; the box is much wider), so stops next to each other ask for the same box."""
    key = (fetch_buses, round(lat, 2), round(lon, 2))
    with _FEEDS_LOCK:
        now = time.time()   # a slot that never got an answer (the live feed failed) is dropped by its creation time, so failures cannot pile up
        for k in [k for k, v in _FEEDS.items() if now - (v[1] if v[1] is not None else v[3]) >= FEED_AGE and not v[0].locked()]: _FEEDS.pop(k)
        slot = _FEEDS.setdefault(key, [threading.Lock(), None, None, now])   # lock, when fetched, buses, when made
    with slot[0]:                                                       # a second caller waits for the first one's answer
        if slot[1] is None or time.time() - slot[1] >= FEED_AGE:
            slot[2] = fetch_buses(key[1], key[2]); slot[1] = time.time()
        return slot[2]


def live_enrich(d, buses, idx, now):
    """Marks each bus {live, away} and moves its time to the live estimate when the BODS feed has that vehicle (never at the cost of the answer).
    Uses the same matching as the alerts: `ti` is the trip, `k` the stop's place in it."""
    st = d["stops"][idx]
    try: feed = live_feed(st[1], st[2])
    except Exception as e:
        log("next live skipped:", e); nextbus.STATS.update(err="live: " + repr(e)[:80], err_t=int(time.time())); return
    for b in buses:
        trip = d["trips"][b["ti"]]; j = b["k"]
        bus = match_bus(feed, trip[0], trip[3], trip[4])
        if not bus: continue
        e = estimate(d, trip, bus, j)
        if e is None or e == "passed": continue
        eta = trip[6][j] + max(e, -alert_cfg()["early"]) - now
        if bus.get("id"): b["veh"] = bus["id"]      # the vehicle, so a tap in the widget can open this bus live on the map
        b["live"] = True; b["mins"] = max(0, round(eta / 60)); b["time"] = nextbus.hhmm(now + max(0, eta))
        b["late"] = round(e / 60) if e >= 120 else 0
        loc = locate(d, trip, bus, now)
        if loc and loc[0] <= 300: b["away"] = max(0, j - int(loc[1] + 0.02))


def leave_live(d, it, trip, idx, now):
    """A bus due within the hour that the live feed has: marks the item {live, late} and moves the bus and leave times by how late (or early) it runs."""
    try:
        st = d["stops"][idx]
        bus = match_bus(live_feed(st[1], st[2]), trip[0], trip[3], trip[4])
        if not bus: return
        e = estimate(d, trip, bus, trip[5].index(idx))
        if e is None or e == "passed": return
        e = max(e, -alert_cfg()["early"])
        it["live"] = True
        it["late"] = int(e / 60)            # whole minutes, negative when early
        if abs(e) >= 120:                    # less than two minutes is on time
            it["bus"] += int(e); it["leave"] += int(e)
    except Exception as ex: log("leave list: live time skipped:", repr(ex)[:80])


def leave_trip(d, t, now, live=True):
    """A saved one-off trip as a leave-by item. The bus and stop come from the timetable when its first leg is found there."""
    leave = int(t["leave"]); first = t["legs"][0]
    it = {"name": str(t.get("title") or "")[:40], "leave": leave, "line": str(first["r"])[:12], "bus": None, "stop": "", "kind": "planned", "type": "trip", "id": str(t.get("id") or "")[:40]}
    if d:
        for tr in d["trips"]:
            if tr[0] != first["r"] or tr[3] != first["o"] or tr[4] != first["s"]: continue
            k = next((k for k, si in enumerate(tr[5]) if d["stops"][si][0] == first["a"]), None)
            if k is None: continue
            it.update(bus=int(tr[6][k]), stop=d["stops"][tr[5][k]][3])
            if live and -600 <= it["bus"] - now <= 3600: leave_live(d, it, tr, tr[5][k], now)
            break
    return it


def leave_list(n, now, nowdt, tomorrow=False):
    """The leave-by widget: the next `n` things to leave for today, soonest first: each daily repeat that runs today, each saved one-off trip for today and each one-off Last bus reminder.
    {"name", "leave" (second of the day), "mins", "line", "bus" (second of the day the bus is at the stop) and "stop"} plus "live" and "late" (minutes) when the bus is within the hour and on the live feed, with "bus" and "leave" already moved by it,
    "type" ("repeat", "trip" or "reminder") and "id" (the saved repeat's or saved trip's id on the site, which #repeat=ID / #trip=ID open; "" when there is none, as for a reminder or a repeat saved before ids were kept),
    and "kind": "usual" (a repeat more than an hour away: the bus is
    the one it would normally catch, the exact one is only worked out about an hour ahead), "set" (inside that hour) or "planned" (a one-off trip or a Last bus reminder). The bus is left out when none is found."""
    d = timetable()
    with LOCK:
        rules = [dict(r) for r in STATE.get("commutes") or []]; rems = [dict(r) for r in STATE.get("reminders") or []]
        trips = [dict(x) for x in (STATE.get("journeys") or {}).get("items") or [] if x.get("kind") == "trip"]
    today = nowdt.date(); out = []
    if tomorrow: today += datetime.timedelta(days=1); now = 0      # tomorrow: scheduled times only, from midnight, no live data and no one-off reminders
    for r in rules:
        try:
            if not r.get("on", True) or not rule_runs(r, today): continue
            t = int(r["time"]); mode = r.get("mode", "depart")
            it = {"name": str(r.get("name") or "")[:30], "leave": t, "line": "", "bus": None, "stop": "", "kind": "usual" if now < t - 3600 else "set", "type": "repeat", "id": str(r.get("jid") or "")[:40]}
            best = None
            if d and d.get("date") == today.strftime("%Y-%m-%d"):
                try: best = _commute_find(r, d, now)[0]
                except Exception as e: log("leave list: bus not found for", it["name"], repr(e)[:80])
            if best is not None:
                ts, tr, arr, ai, bi = best
                it.update(line=str(tr[0])[:12], bus=int(ts), stop=d["stops"][bi][3])
                if mode != "depart": it["leave"] = int(ts - rule_walk(r) - 60); it["kind"] = "usual" if now < it["leave"] - 3600 else "set"
                if not tomorrow and -600 <= ts - now <= 3600:
                    leave_live(d, it, tr, bi, now)
                    if it.get("late") and mode == "depart": it["kind"] = "usual" if now < it["leave"] - 3600 else "set"
            elif mode != "depart": continue      # an arrive-by repeat has no leave time without its bus
            if it["leave"] < now - 120: continue
            out.append(it)
        except (KeyError, TypeError, ValueError) as e: log("leave list: repeat skipped:", repr(e)[:80])
    day = today.strftime("%Y-%m-%d")
    for t in trips:
        try:
            if t.get("date") != day: continue
            it = leave_trip(d if d and d.get("date") == day else None, t, now, not tomorrow)
            if it["leave"] >= now - 120: out.append(it)
        except (KeyError, IndexError, TypeError, ValueError) as e: log("leave list: trip skipped:", repr(e)[:80])
    epoch = time.time()
    for r in ([] if tomorrow else rems):
        try:
            if r.get("kind") != "lastbus" or not epoch - 120 <= float(r["leave"]) <= epoch + 18 * 3600: continue
            lv = uk_secs(datetime.datetime.fromtimestamp(float(r["leave"]), datetime.timezone.utc)); bus = r.get("bus")
            out.append({"name": ("Last bus to " + str(r.get("dest") or "")).strip()[:30], "leave": lv, "line": str(r.get("line") or "")[:12],
                        "bus": uk_secs(datetime.datetime.fromtimestamp(float(bus), datetime.timezone.utc)) if bus else None, "stop": str(r.get("stop") or "")[:50], "kind": "planned", "type": "reminder", "id": ""})
        except (KeyError, TypeError, ValueError) as e: log("leave list: reminder skipped:", repr(e)[:80])
    out.sort(key=lambda x: x["leave"])
    for x in out: x["mins"] = max(0, (x["leave"] - now + 59) // 60)
    return {"items": out[:n], "now": now}


# What an API key may read (GET only). Each is a plain read of the key owner's own data or of bus times; nothing that changes, sends or spends anything.
KEY_PATHS = ("/api/next", "/api/next/near", "/api/next/leave", "/api/next/all", "/api/state", "/api/shifts", "/api/stops", "/api/stops/saved")


def next_near(la, lo, n, now, side=0, live=True):
    """The nearest-only widget: the stop nearest the phone (within 900 m, else the Home or Work stop for the time of day) with its next buses, the walk there,
    live or scheduled on each bus, whether it can still be caught, and the few warnings worth a line (leave-in, rain, last bus). Disruptions are no longer shown here (the owner, 23 Dec)."""
    d = timetable()
    with LOCK:
        pl = dict(STATE.get("places") or {}); pins = list(((STATE.get("journeys") or {}).get("myplaces")) or [])
    here = la is not None and 49.5 <= la <= 61 and -9 <= lo <= 2.5
    r = nextbus.near_buses(d, la, lo, n, now) if here else None
    label = "Nearest to you"
    if r is None:
        first, second = ("home", "work") if now < 12 * 3600 else ("work", "home")
        role = first if (pl.get(first) or any(p.get("role") == first for p in pins)) else second
        r = nextbus.next_buses(d, pl[role], n, now) if pl.get(role) else nextbus.pin_buses(d, [p for p in pins if p.get("role") == role], n, now)
        if r is None: return {"stop": None, "buses": [], "label": label, "note": "No bus stop near you, and no Home or Work stop or pin is saved."}
        label = ("Home stop" if role == "home" else "Work stop") + (" (nothing near you)" if here else " (no location)")
    code = (r.get("stop") or {}).get("code")
    idx = next((i for i, x in enumerate(d["stops"]) if str(x[0]) == str(code)), None) if code else None
    other = None
    if idx is not None:
        try: other = nextbus.partner_stop(d, idx)
        except Exception as e: log("widget partner stop skipped:", e)
    known = False
    if other is not None and here and label == "Nearest to you":
        # As on the map's pinned card: for a pair across a road (within 120 m) the stop on YOUR side of the road goes first, even when the one across is a few metres nearer.
        try:
            if nextbus._dist(d["stops"][idx][1], d["stops"][idx][2], d["stops"][other][1], d["stops"][other][2]) <= 120:
                sd = nextbus.your_side(d, idx, other, la, lo)
                if sd == "b":
                    idx, other = other, idx
                    r = nextbus.next_buses(d, d["stops"][idx][0], n, now); code = str(d["stops"][idx][0])
                known = sd is not None
        except Exception as e: log("widget side rule skipped:", e)
        if known: label = "This side"
    if side and other is not None:      # the stop across the road, as on the map's pinned card
        r = nextbus.next_buses(d, d["stops"][other][0], n, now); idx = other; code = str(d["stops"][other][0])
        label = "Other side" if known else "Other side of the road"
    r["label"] = label
    r["other"] = other is not None
    if live: next_extras(r, now)
    if idx is not None and r.get("buses"):
        if live: live_enrich(d, r["buses"], idx, now)
        if here:
            m = nextbus.walk_mins(nextbus._dist(la, lo, d["stops"][idx][1], d["stops"][idx][2])); r["walk"] = m
            for b in r["buses"]: b["soon"] = b["mins"] < m
        warns = []
        reach = next((b for b in r["buses"] if not b.get("soon")), None)
        if reach and now >= 17 * 3600 and nextbus.is_last(d, code, reach["line"], reach["secs"]):
            warns.insert(0, f"That is the last {reach['line']} tonight ({reach['time']})")
        if warns: r["warns"] = warns
    for b in r.get("buses") or []: b.pop("ti", None); b.pop("k", None); b.pop("secs", None)
    return r


def next_all(la, lo, n, now):
    """The widget's sections: Nearest to you (when the phone sent its position), Home and Work, each {label, stop, buses, ...}. A stop that is already shown under an
    earlier label is not repeated: its label gets the other name added. `leave` and `rain` come once for the whole answer."""
    d = timetable()
    with LOCK:
        pl = dict(STATE.get("places") or {}); pins = list(((STATE.get("journeys") or {}).get("myplaces")) or [])
    secs = []
    if la is not None and 49.5 <= la <= 61 and -9 <= lo <= 2.5:
        r = nextbus.near_buses(d, la, lo, n, now)
        secs.append(("Nearest to you", r if r is not None else {"stop": None, "buses": [], "note": "No bus stop within 900 m of you."}))
    for role, label in (("home", "Home"), ("work", "Work")):
        r = nextbus.next_buses(d, pl[role], n, now) if pl.get(role) else nextbus.pin_buses(d, [p for p in pins if p.get("role") == role], n, now)
        secs.append((label, r if r is not None else {"stop": None, "buses": [], "note": f"Save a {label} stop or pin in Bus Tracker."}))
    out = []
    for label, r in secs:
        code = (r.get("stop") or {}).get("code")
        dup = next((o for o in out if code and (o.get("stop") or {}).get("code") == code), None)
        if dup: dup["label"] += " · " + label; continue
        r = dict(r); r["label"] = label; out.append(r)
    ans = {"sections": out, "now": now}
    first = next((o for o in out if o.get("buses")), None)
    if first:   # extras for the first section that has a bus: lateness on every section's buses, leave-in and rain once
        for o in out:
            if o.get("buses"): next_extras(o, now)
        for k in ("leave", "rain"):
            if first.get(k): ans[k] = first.pop(k)
        for o in out:
            o.pop("leave", None); o.pop("rain", None)
    return ans


def next_extras(r, now):
    """Adds the widget's extras to a /api/next answer, each only when it matters and never at the cost of the answer: `late` on a bus (minutes, from the recorder),
    `leave` (the next daily leave-at journey today) and `rain` (a line when rain, ice or wind is forecast for the next hour at the stop)."""
    try:
        today = datetime.datetime.now(LON).date()
        with LOCK: rules = [dict(x) for x in STATE.get("commutes") or []]
        lv = nextbus.leave_next(rules, lambda x: rule_runs(x, today), now)
        if lv: r["leave"] = lv
    except Exception as e: log("next leave skipped:", e); nextbus.STATS.update(err="leave: " + repr(e)[:80], err_t=int(time.time()))
    st = r.get("stop"); d = timetable()
    if st and d and r.get("buses"):
        try:
            code = str(st["code"]); idx = next((i for i, x in enumerate(d["stops"]) if str(x[0]) == code), None)
            ep = int(time.time())
            rows = history.conn().execute("SELECT route, planned, actual FROM stop_times WHERE stop=? AND actual>?", (code, ep - nextbus.LATE_WITHIN)).fetchall() if history.ENABLED else []
            late = nextbus.lateness(rows, ep)
            for b in r["buses"]:
                if b["line"] in late: b["late"] = late[b["line"]]
        except Exception as e: log("next lateness skipped:", e); nextbus.STATS.update(err="late: " + repr(e)[:80], err_t=int(time.time()))
        try:
            if idx is not None:
                wdata, _ = weather.forecast(d["stops"][idx][1], d["stops"][idx][2])
                local = datetime.datetime.now(LON).replace(tzinfo=None)
                wtxt = weather.walk_text(wdata, local, local) if wdata else ""
                if wtxt: r["rain"] = wtxt
        except Exception as e: log("next weather skipped:", e); nextbus.STATS.update(err="rain: " + repr(e)[:80], err_t=int(time.time()))
    nextbus.STATS.update(calls=nextbus.STATS["calls"] + 1, t=int(time.time()), late=sum(1 for b in r.get("buses") or [] if b.get("late")), leave=bool(r.get("leave")), rain=bool(r.get("rain")))
    return r


def _commute_window(r):
    """(mode, first second to look, last second to look, walk seconds) for a daily alert."""
    mode = r.get("mode", "depart")
    lo, hi = (r["time"], r["time"] + 45 * 60) if mode == "depart" else (r["time"] - 90 * 60, r["time"])
    # A set-off alert has lead = walk to the stop + 5 min; for a leave-at rule only buses you can reach after that walk count (the 5 min is only the warning).
    walk = rule_walk(r) if mode == "depart" and r.get("lead") else 0
    if mode == "depart" and walk: lo = r["time"] - 900   # start looking 15 min before the leave time
    return mode, lo, hi, walk


def _same_place(d, idx):
    """Every stop with the same name within 400 m of stop idx (a place has stops on both sides of the road and in bays)."""
    nm, la, lo = d["stops"][idx][3], d["stops"][idx][1], d["stops"][idx][2]
    return {i for i, x in enumerate(d["stops"]) if x[3] == nm and dist_m(la, lo, x[1], x[2]) < 400} | {idx}


def _commute_find(r, d, now):
    """Look for the bus of a daily alert as at `now`. Returns (best, why, stop index, destination index); best is (time at stop, trip, arrival) or None, and why says what was seen when there is none."""
    mode, lo, hi, walk = _commute_window(r); to = r.get("to") or ""
    want = {x.lower() for x in re.split(r"[ ,]+", r.get("route", "")) if x}
    follow = bool(r.get("follow")) and mode == "depart" and bool(want)  # journey needs a change: follow the first bus of this line, ignore where it ends
    si = TT.stops.get(r["stop"]); tsi = TT.stops.get(to) if to and not follow else None
    tset = _same_place(d, tsi) if tsi is not None else None   # the planner may use another stop of the same place, so any of them counts
    if si is None or (to and not follow and tsi is None):
        return None, "a stop of this alert is not in the server's timetable (" + ("the start stop" if si is None else "the destination stop") + " " + str(r["stop"] if si is None else to) + ")", si, tsi
    sset = _same_place(d, si)   # the planner may board at another stop of the same place, so any of them counts
    best = None
    for t in d["trips"]:
        if want and str(t[0]).lower() not in want: continue
        j = next((k for k, x in enumerate(t[5]) if x in sset), None)
        if j is None: continue
        ts = t[6][j]; bi = t[5][j]
        if tset is not None:
            k = next((k for k in range(j + 1, len(t[5])) if t[5][k] in tset), None)
            if k is None: continue
            arr = t[6][k]; ai = t[5][k]
        else:
            arr = ai = None
        if mode == "depart":
            if max(r["time"], now) + walk - 60 <= ts <= r["time"] + walk + 45 * 60 and (best is None or ts < best[0]): best = (ts, t, arr, ai, bi)   # not a bus hours after the leave time
        else:
            if arr is not None and arr <= r["time"] and ts >= now - 60 and (best is None or arr > best[2]): best = (ts, t, arr, ai, bi)
    if best is not None: return best, "", si, tsi
    # Say what was seen, so "nothing found" can be told apart: stop not served, no trip on to the destination, or nothing in time.
    n_stop = n_both = 0; at_start = {}; at_end = {}
    for t in d["trips"]:
        if want and str(t[0]).lower() not in want: continue
        j = next((k for k, x in enumerate(t[5]) if x in sset), None)
        if tset is not None and any(x in tset for x in t[5]): at_end[str(t[0])] = at_end.get(str(t[0]), 0) + 1
        if j is None: continue
        n_stop += 1; at_start[str(t[0])] = at_start.get(str(t[0]), 0) + 1
        if tset is None or any(t[5][k] in tset for k in range(j + 1, len(t[5]))): n_both += 1
    top = lambda c: ", ".join(f"{k} x{v}" for k, v in sorted(c.items(), key=lambda kv: -kv[1])[:6]) or "none"
    seen = (f" Today {n_stop} trips call at {d['stops'][si][3]} ({len(sset)} stops of that name nearby)"
            + (f", {n_both} of them go on to {d['stops'][tsi][3]} ({len(tset)} stops of that name nearby)" if tsi is not None else "") + "."
            + f" Routes at the start: {top(at_start)}." + (f" Routes at the destination: {top(at_end)}." if tsi is not None else ""))
    return None, f"no {'bus on line ' + r['route'] + ' ' if follow else 'direct bus '}found from {d['stops'][si][3]}" + (f" to {d['stops'][tsi][3]}" if tsi is not None else "") + " in the window." + seen, si, tsi


def test_commutes():
    """Check every daily alert as if its window were open now. Nothing is sent or saved."""
    d = timetable(); out = []
    with LOCK: rules = [dict(r) for r in STATE["commutes"]]
    if not d: return [{"name": "", "text": "the server has no timetable"}]
    today = datetime.datetime.now(LON).strftime("%Y-%m-%d")
    for r in rules:
        try:
            mode, lo, hi, walk = _commute_window(r)
            best, why, si, tsi = _commute_find(r, d, lo)
            pre = "" if d.get("date") == today else f"The server's timetable is dated {d.get('date')}, not today. "
            if best is None: txt = pre + "at the start of its window: " + why
            else:
                ts, t, arr, ai, bi = best
                txt = pre + f"at the start of its window ({_hm(lo)}) it would make an alert for the {_hm(ts)} {t[0]} at {d['stops'][bi][3]} (stop {d['stops'][bi][0]})" + (f", arriving {_hm(arr)} at {d['stops'][ai][3]} (stop {d['stops'][ai][0]})" if arr is not None and ai is not None else "") + "."
            txt += f" ({'arrive by' if mode == 'arrive' else 'leave at'} {_hm(r['time'])}, {'on' if r.get('on', True) else 'PAUSED'}, stop {r['stop']}" + (f" to {r['to']}" if r.get("to") else "") + ")"
        except Exception as e: txt = "error: " + repr(e)[:200]
        out.append({"name": str(r.get("name", ""))[:30], "text": txt})
    return out


EARLY_SPARE = 120   # the planner wants you at the stop at least 2 minutes before the bus
EARLY_WINS = (5, 10, 15, 20, 30)   # minutes: how much earlier than the time you set a set-off may be suggested
EARLY_GAPS = (0, 10, 15, 20, 30)   # minutes: only tell me if the bus I would normally catch is at least this much later (0 = always)
_early_try = {}


def _commute_buses(r, d):
    """Every bus of a daily alert's stop (and line / destination, as _commute_find reads them) today, as (time at stop, trip, arrival, arrival stop, boarding stop), earliest first. No time window."""
    to = r.get("to") or ""
    want = {x.lower() for x in re.split(r"[ ,]+", r.get("route", "")) if x}
    follow = bool(r.get("follow")) and r.get("mode", "depart") == "depart" and bool(want)
    si = TT.stops.get(r["stop"]); tsi = TT.stops.get(to) if to and not follow else None
    if si is None or (to and not follow and tsi is None): return []
    sset = _same_place(d, si); tset = _same_place(d, tsi) if tsi is not None else None
    out = []
    for t in d["trips"]:
        if want and str(t[0]).lower() not in want: continue
        j = next((k for k, x in enumerate(t[5]) if x in sset), None)
        if j is None: continue
        arr = ai = None
        if tset is not None:
            k = next((k for k in range(j + 1, len(t[5])) if t[5][k] in tset), None)
            if k is None: continue
            arr = t[6][k]; ai = t[5][k]
        out.append((t[6][j], t, arr, ai, t[5][j]))
    out.sort(key=lambda x: x[0])
    return out


def early_find(r, d, now):
    """The 'set off earlier' check for a leave-at daily alert with a set-off alert. The bus you would normally catch is the first one you can reach if you leave at your time
    (walk + 2 min spare). If a bus just before it needs you to set off up to the rule's window earlier, and the normal bus is at least the rule's gap later, return what to tell you
    (dict) or None. Nothing is sent here."""
    if r.get("mode", "depart") != "depart" or not r.get("lead") or not r.get("early"): return None
    walk = rule_walk(r)
    if walk <= 0: return None
    win = int(r.get("early_win") or 600); gap = int(r.get("early_gap") if r.get("early_gap") is not None else 900)
    buses = _commute_buses(r, d)
    need = int(r["time"]) + walk + EARLY_SPARE            # a bus at or after this is reachable if you leave at your time
    normal = next((b for b in buses if b[0] >= need and b[0] <= need + 45 * 60), None)
    cands = [b for b in buses if need - win <= b[0] < need]
    if not cands: return None
    c = cands[-1]                                          # the latest of them: the smallest change to your plans
    leave = c[0] - walk - EARLY_SPARE
    if int(r["time"]) - leave < 60 or leave <= now: return None
    if normal is not None and normal[0] - c[0] < gap: return None
    si = c[4]
    return {"leave": int(leave), "time": int(r["time"]), "ts": int(c[0]), "line": str(c[1][0])[:12], "stop": d["stops"][si][3], "stopid": d["stops"][si][0],
            "next": int(normal[0]) if normal else None, "lat": d["stops"][si][1], "lon": d["stops"][si][2]}


REMIND_LEAD = 45 * 60   # the Last bus warning goes out this long before the leave-by time


def _hm_at(ts): return datetime.datetime.fromtimestamp(ts, LON).strftime("%H:%M")


def clean_reminder(b, now):
    """A one-off Last bus warning from the page: only plain fields are taken and the message is built here. Raises ValueError with what is wrong."""
    try: leave = int(b["leave"])
    except (KeyError, TypeError, ValueError): raise ValueError("leave must be a time")
    if not now - 600 < leave < now + 36 * 3600: raise ValueError("leave must be within the next day and a half")
    dest = re.sub(r"[\x00-\x1f]", " ", str(b.get("dest", ""))).strip()[:60]
    if not dest: raise ValueError("dest needed")
    out = {"kind": "lastbus", "leave": leave, "dest": dest, "stop": re.sub(r"[\x00-\x1f]", " ", str(b.get("stop", ""))).strip()[:50],
           "line": re.sub(r"[\x00-\x1f]", " ", str(b.get("line", ""))).strip()[:12]}
    for k, hi in (("walk", 3600), ("bus", None)):
        try: v = int(b.get(k) or 0)
        except (TypeError, ValueError): raise ValueError(k + " must be a number")
        out[k] = max(0, min(hi, v)) if hi else (v if now - 3600 < v < now + 40 * 3600 else 0)
    return out


def check_reminders(now=None):
    """Sends each one-off reminder (the Last bus warning) once, REMIND_LEAD before its leave time (at once if that has passed), then drops it ten minutes after the leave time.
    Paused or quiet: tried again on the next check, until the leave time passes."""
    now = time.time() if now is None else now
    with LOCK: items = list(STATE.get("reminders") or [])
    if not items: return
    keep = []; changed = False
    for r in items:
        if now > r["leave"] + 600: changed = True; continue
        if not r.get("sent") and now >= r["leave"] - REMIND_LEAD and not (paused() or quiet_now()):
            msg = f"Leave by {_hm_at(r['leave'])} to catch the last bus to {r['dest']}."
            if r.get("walk"): msg += f" Walk {max(1, round(r['walk'] / 60))} min" + (f" to {r['stop']}." if r.get("stop") else ".")
            if r.get("bus"): msg += f" The {r['line'] + ' ' if r.get('line') else ''}bus is due at {_hm_at(r['bus'])}."
            ok = notify(f"Last bus to {r['dest'][:40]}", msg, PUBLIC or None, 8, 4)
            if ok: r = dict(r, sent=True); changed = True
        keep.append(r)
    if changed:
        with LOCK: STATE["reminders"] = keep; save_state(STATE)


def check_early(r, d, now, today):
    """Keep r['early_now'] (shown on the repeat's card) up to date and send the 'set off earlier' notice once, one hour before the earlier set-off time (at once if that is under an hour away)."""
    if not r.get("early") or r.get("last") == today or not r.get("on", True): return
    if time.time() - _early_try.get(r["id"], 0) < 60: return
    _early_try[r["id"]] = time.time()
    cur = r.get("early_now") if (r.get("early_now") or {}).get("day") == today else None
    f = early_find(r, d, now)
    if f is None:
        if cur is not None or r.get("early_now") is not None: _set_early(r["id"], None)
        return
    sent = bool(cur and cur.get("sent") and cur.get("leave") == f["leave"] and cur.get("ts") == f["ts"])
    if not sent and now >= f["leave"] - 3600:
        link = f"{PUBLIC}/#map=17/{f['lat']:.5f}/{f['lon']:.5f}&route={urllib.parse.quote(f['line'])}" if PUBLIC else None
        msg = (f"Leave by {_hm(f['leave'])} (not {_hm(f['time'])}) to reach {f['stop']} for the {f['line']} due {_hm(f['ts'])}. "
               + (f"The next bus is {_hm(f['next'])}." if f["next"] is not None else "I can see no later bus."))
        if not (paused() or quiet_now()) and notify(f"Set off earlier today: {str(r.get('name', ''))[:30]}", msg, link, 8, 4):   # paused or quiet: try again on the next check, until the set-off time passes
            sent = True
            _cn(r["id"], f"early notice sent: leave {_hm(f['leave'])} for the {_hm(f['ts'])} {f['line']} (usual {_hm(f['time'])}, next bus {_hm(f['next']) if f['next'] is not None else 'none'})")
    new = {"day": today, "leave": f["leave"], "time": f["time"], "ts": f["ts"], "line": f["line"], "stop": f["stop"], "next": f["next"], "sent": sent}
    if cur != new: _set_early(r["id"], new)


def _set_early(rid, val):
    with LOCK:
        for x in STATE["commutes"]:
            if x["id"] == rid:
                if val is None: x.pop("early_now", None)
                else: x["early_now"] = val
        save_state(STATE)


def check_commutes():
    d = timetable()
    with LOCK: rules = [dict(r) for r in STATE["commutes"]]
    if not rules or not d: return
    nowdt = datetime.datetime.now(LON); today = nowdt.strftime("%Y-%m-%d")
    if d.get("date") != today:               # the timetable must be for today
        if nowdt.hour == 0 and nowdt.minute < 10 and d.get("date") == (nowdt - datetime.timedelta(days=1)).strftime("%Y-%m-%d"): return   # just after midnight the new day's timetable is about to be promoted: nothing worth logging
        for r in rules: _cn_name[r["id"]] = str(r.get("name", ""))[:30]; _cn(r["id"], f"skipped: the server's timetable is dated {d.get('date')}, not today")
        return
    now = nowdt.hour * 3600 + nowdt.minute * 60 + nowdt.second
    for r in rules:
        _cn_name[r["id"]] = str(r.get("name", ""))[:30]
        if not r.get("on", True): _cn(r["id"], "paused"); continue
        if r.get("last") == today: _cn(r["id"], "alert already made today"); continue
        if not rule_runs(r, nowdt.date()): _cn(r["id"], skip_note(r, nowdt.date())); continue
        try: check_early(r, d, now, today)
        except Exception as e: log("early set-off check failed:", repr(e))
        mode, lo, hi, walk = _commute_window(r)
        if now < lo or now > hi: _cn(r["id"], f"waiting: looks for a bus {_hm(lo)} to {_hm(hi)}"); continue
        if time.time() - _last_try.get(r["id"], 0) < 60: continue
        _last_try[r["id"]] = time.time()
        best, why, si, tsi = _commute_find(r, d, now)
        if best is None: _cn(r["id"], why if why.startswith("a stop") else f"checked at {_hm(now)}: {why}"); continue
        ts, t, arr, ai, bi = best; st = d["stops"][bi]; _cn(r["id"], f"made an alert for the {_hm(ts)} {t[0]} at {st[3]}")
        al = {"stop": d["stops"][bi][0], "route": str(t[0])[:12], "origin": t[3], "start": int(t[4]), "date": today,
              "label": f"{r['name']}: {t[0]} to {t[1] or '?'} at {st[3]}"[:120]}
        if r.get("jid"): al["jid"] = r["jid"]  # made from a saved repeat: the notification opens that planned journey
        if r.get("then"): al["then"] = str(r["then"])[:80]  # the planned change, added to the set-off message
        if r.get("lead"): al["lead"] = rule_lead(r)  # a leave alert: message this long before the bus, not 3 minutes
        if mode == "arrive" and r.get("lead"): al["walk"] = rule_walk(r)   # arrive-by: no leave time, but the message still gives the latest set-off
        if mode == "depart" and walk: al["leave"] = int(r["time"]); al["walk"] = int(walk)  # never later than the leave time; message gives the latest set-off
        with LOCK:
            if len(STATE["alerts"]) < lim("alerts") and not any(all(x[k] == al[k] for k in ("stop", "route", "origin", "start", "date")) and bool(x.get("lead")) == bool(al.get("lead")) for x in STATE["alerts"]):
                al["id"] = uuid.uuid4().hex[:10]; STATE["alerts"].append(al)
            for x in STATE["commutes"]:
                if x["id"] == r["id"]: x["last"] = today
            save_state(STATE)
        link = f"{PUBLIC}/#map=17/{st[1]:.5f}/{st[2]:.5f}&route={urllib.parse.quote(str(t[0]))}" if PUBLIC else None
        if r.get("lead") and (walk or mode == "arrive"):
            at = min(ts - rule_lead(r), r["time"]) if mode == "depart" else ts - rule_lead(r)
            tell = f"You'll be told by {_hm(at)}." if at > now else "Telling you now."
            paused() or quiet_now() or notify("Bus tracker", f"{r['name']}: watching the {_hm(ts)} {t[0]} at {st[3]}. {tell}", link, 4, 2)
        else:
            paused() or quiet_now() or notify("Bus tracker", f"{r['name']}: watching the {ts // 3600:02d}:{ts % 3600 // 60:02d} {t[0]} at {st[3]}" + (f", due at {d['stops'][ai][3]} {arr // 3600:02d}:{arr % 3600 // 60:02d}" if arr is not None else ""), link, 8, 2)


STALE_AFTER = 36 * 3600   # the timetable is rebuilt nightly; older than this means the job is failing
_last_stale_note = 0.0


def check_timetable_age():
    """Send one Gotify message a day while timetable.json is missing or stale."""
    global _last_stale_note
    now = time.time()
    if now - _last_stale_note < 24 * 3600 or quiet_now() or paused(): return   # held until quiet hours or a pause end: this runs again every few minutes
    try: age = now - os.path.getmtime(TT_PATH)
    except OSError: age = None
    if age is None or age > STALE_AFTER:
        _last_stale_note = now
        what = "is missing" if age is None else f"is {int(age // 3600)} hours old"
        fix = "Open Settings, Admin, Map data and press Update now." if age is None else "Open Settings, Admin, Map data and press Update now, or look at the Status page."
        notify("Bus tracker", f"The timetable {what}, so stop boards may be out of date. {fix}", None, 8, 3)


def train_inbox_loop():
    """Every minute look in the SFTP inbox for a finished timetable zip from Rail Data Marketplace and install it (then read and index it)."""
    while True:
        try: train_inbox_once()
        except Exception as e: log("train inbox error:", repr(e))
        time.sleep(60)


def train_inbox_once():
    rec = trainfile.inbox_scan(busy=trainfile.status()["busy"] or trainindex.status().get("busy", False))
    if rec and rec.get("ok"):
        log("train timetable received by SFTP:", rec["name"], rec["size"], "bytes")
        trainfile.start(); start_train_index()
    return rec


def train_age_loop():
    """Once a week while the uploaded train timetable file is over 14 days old, tell every admin (daytime only)."""
    while True:
        try:
            if 8 <= time.gmtime().tm_hour < 20 and trainfile.remind_due():
                d = trainfile.age_days()
                tell_admins("Train timetable file is old", f"The train timetable file was uploaded {d} days ago, so plans for tomorrow and later may be out of date. Upload a fresh one under Admin, Keys, Trains.")
                trainfile.remind_done()
        except Exception as e: log("train file age check error:", repr(e))
        time.sleep(3600)


def _day_json(date):
    """The bus timetable file for one date (today's, tomorrow's or an extra day's), or None."""
    for p in dict.fromkeys([areas.TT_PATH, areas.tom_path(), areas.day_path(date)]):
        try:
            with open(p) as f: d = json.load(f)
            if d.get("date") == date: return d
        except FileNotFoundError: pass       # that day simply has no file
        except Exception as e: log("timetable file not read:", p, repr(e)[:100])
    return None


def _timetable_files():
    return [areas.TT_PATH, areas.tom_path()] + [areas.day_path(x) for x in areas.extra_dates()]


def check_shifts():
    """The daily Shifts check: when the timetable files have changed (the nightly build) and have been still for 5 minutes, check every shift in the next 14 days that has a timetable, like the Shifts tab does,
    and message once about each shift that needs a lift (again only if its answer changes). Nothing is sent when every shift has a bus in and a bus home."""
    with LOCK:
        sh = STATE.get("shifts"); pins = list(((STATE.get("journeys") or {}).get("myplaces")) or []); done = dict(STATE.get("shiftcheck") or {}); pace = (STATE.get("prefs") or {}).get("bt-pace")
    if not sh: return
    mt = []
    for p in _timetable_files():
        try: mt.append(os.path.getmtime(p))
        except OSError: mt.append(0)
    today = datetime.datetime.now(LON).date()
    stamp = today.isoformat() + ":" + ",".join(str(int(m)) for m in mt)
    if done.get("stamp") == stamp or time.time() - max(mt or [0]) < 300: return
    try: wsp = float(pace) if pace else 1.25
    except (TypeError, ValueError): wsp = 1.25
    results = shiftcheck.scan(sh, pins, today, _day_json, wsp if 0.3 < wsp < 3 else 1.25)
    probs, told = shiftcheck.problems(results, done.get("told") or {})
    if probs:
        names = {"7": "7 am", "8": "8 am"}
        lines = [datetime.date.fromisoformat(d).strftime("%a %d %b") + " (" + names.get(k, "shift") + " start): " + t for d, k, t in probs]
        notify("Shift check: " + str(len(probs)) + (" shift needs" if len(probs) == 1 else " shifts need") + " a lift", "\n".join(lines) + "\nScheduled times from the timetable, not live ones.")
    log("shift check:", len(results), "days checked,", len(told), "need a lift,", len(probs), "reported")
    with LOCK:
        STATE["shiftcheck"] = {"stamp": stamp, "at": int(time.time()), "checked": len(results), "lifts": len(told), "told": told}; save_state(STATE)


def watcher():
    while True:
        def one_account():
            try: check_alerts()
            except Exception as e: log("watcher error:", repr(e))
            try: check_connections()
            except Exception as e: log("connection check error:", repr(e))
            try: check_commutes()
            except Exception as e:
                log("commute check error:", repr(e)); COMMUTE_ERR[:] = [int(time.time()), repr(e)[:200]]
            try: check_reminders()
            except Exception as e: log("reminder check error:", repr(e))
            try: check_shifts()
            except Exception as e: log("shift check error:", repr(e))
            if cur_owner():   # the stale timetable warning is for the first account only
                try: check_timetable_age()
                except Exception as e: log("timetable age check error:", repr(e))
        try: for_each_account(one_account)
        except Exception as e: log("watcher error:", repr(e))
        time.sleep(EVERY)


# ---------- HTTP ----------
def train_keep():
    """Station codes the timetable index keeps trains for: stations inside the installed map areas (a little padded); None = every station."""
    try: boxes = areas.area_boxes()
    except Exception: boxes = []
    if not boxes: return None
    out = set()
    for s, w, n, e in boxes: out.update(x[0] for x in trains.in_box((s - .05, w - .05, n + .05, e + .05)))
    return out or None


def start_train_index():
    return trainindex.start(trainfile._path(), train_keep())



class H(BaseHTTPRequestHandler):
    server_version = "bus-tracker-api"

    def log_message(self, *a): pass

    def send(self, code, obj=None):
        body = json.dumps(obj if obj is not None else {}).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store"); self.send_header("Content-Length", str(len(body)))
        self.end_headers(); self.wfile.write(body)

    def send_file(self, code, data, ctype):
        self.send_response(code); self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "private, max-age=86400"); self.send_header("Content-Length", str(len(data)))
        self.end_headers(); self.wfile.write(data)

    def body(self, cap=8192):
        if getattr(self, "_peek", None) is not None:   # already read by logs_change(): use that copy once
            raw, self._peek = self._peek, None; return json.loads(raw or b"{}")
        n = int(self.headers.get("Content-Length") or 0)
        if n > cap: raise ValueError("too big")
        return json.loads(self.rfile.read(n) or b"{}")

    # ----- accounts: every /api call except the login ones needs a signed-in account -----
    def client_ip(self):
        """The visitor's address: the last one the proxy in front added to X-Forwarded-For (the first can be made up by the visitor), else the socket."""
        xf = [x.strip() for x in (self.headers.get("X-Forwarded-For") or "").split(",") if x.strip()]
        return (xf[-1] if xf else self.client_address[0])[:64]

    def cross_site(self, method):
        """True for a change request that a browser sent from another site (CSRF). Browsers label every request: same-origin and none (typed address)
        are fine; same-site (a sibling address) and cross-site are not. Old browsers without the label are checked by their Origin header against the
        address the proxy forwarded. Scripts and curl send neither and are let through: they still need the sign-in cookie."""
        if method in ("GET", "HEAD", "OPTIONS"): return False
        sfs = (self.headers.get("Sec-Fetch-Site") or "").lower()
        if sfs: return sfs not in ("same-origin", "none")
        org, fh = self.headers.get("Origin"), (self.headers.get("X-Forwarded-Host") or "").split(",")[0].strip().lower()
        if org and fh: return urllib.parse.urlsplit(org).netloc.lower() != fh
        return False

    def cookie_token(self):
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == "bt_sess": return v
        return ""

    def api_key(self):
        """The key in "Authorization: Bearer btk_...", else "". Any other Authorization header (a proxy's own, say) is ignored."""
        kind, _, v = (self.headers.get("Authorization") or "").strip().partition(" ")
        v = v.strip()
        return v if kind.lower() == "bearer" and v.startswith(accounts.KEY_PREFIX) else ""

    def set_cookie(self, token, clear=False, remember=True):
        secure = "; Secure" if self.headers.get("X-Forwarded-Proto", "").lower() == "https" else ""
        age = "; Max-Age=0" if clear else f"; Max-Age={accounts.SESSION_DAYS * 86400}" if remember else ""   # not remembered: a browser-session cookie
        return f"bt_sess={'' if clear else token}; Path=/; HttpOnly; SameSite=Lax{age}{secure}"

    def send_auth(self, code, obj, cookie=None):
        body = json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Cache-Control", "no-store")
        if cookie: self.send_header("Set-Cookie", cookie)
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)

    def auth_call(self, method):
        """The /api/auth/* and /api/users calls. Returns True if it handled the request."""
        path = self.path.split("?")[0]
        tok = self.cookie_token(); me = accounts.user_for(tok)
        if path == "/api/auth/status" and method == "GET":
            if me and "update=1" in self.path: updatecheck.refresh(True)   # the small arrow next to the build number: look again now (at most once a minute)
            # The build label and update state are only for signed-in people (the sign-in screen shows no version line).
            ver = {"image": IMAGE, "update": updatecheck.public(), "update_ok": updatecheck.INFO["ok"]} if me else {}
            self.send_auth(200, {**ver, "setup": not accounts.has_users(), "signups": accounts.config()["signups"], "demo": accounts.config()["demo"], "user": dict(accounts.public(me), photo=me.get("photo", ""), **({"record": history.ENABLED} if me.get("admin") else {})) if me else None}); return True
        if path in ("/api/auth/setup", "/api/auth/login", "/api/auth/signup") and method == "POST":
            try: b = self.body()
            except ValueError: self.send_auth(400, {"error": "bad request"}); return True
            try:
                if path.endswith("setup"):
                    if accounts.has_users(): self.send_auth(403, {"error": "Accounts are already set up. Sign in."}); return True
                    u = accounts.create(str(b.get("name", "")), str(b.get("password", "")))
                    adopt_old_data(u["id"])
                elif path.endswith("signup"):
                    if not accounts.has_users() or not accounts.config()["signups"]: self.send_auth(403, {"error": "Sign-ups are switched off. Ask an admin to make you an account."}); return True
                    if not accounts.signup_try(self.client_ip()): self.send_auth(429, {"error": "Too many sign-up attempts from this address. Try again later."}); return True
                    u = accounts.create(str(b.get("name", "")), str(b.get("password", "")))   # sign-ups on = no approval step: the account works at once
                    accounts.audit(u["name"], "made an account (sign-ups are on)")
                    threading.Thread(target=tell_admins_new_account, args=(u["name"],), daemon=True).start()
                else:
                    u = accounts.verify(str(b.get("name", "")), str(b.get("password", "")), self.client_ip())
                    if not u: self.send_auth(401, {"error": "Wrong name or password"}); return True
                    if accounts.tfa_on(u):   # right password, two-factor on: no session yet, a ticket for the code step
                        self.send_auth(200, {"need2fa": True, "ticket": accounts.tfa_ticket(u, b.get("remember", True) is not False, self.client_ip())}); return True
            except accounts.DataFolderError as e: self.send_auth(500, {"error": str(e)}); return True
            except accounts.LockedOut as e: self.send_auth(429, {"error": str(e), "retry": e.seconds}); return True   # "retry" = seconds left, the sign-in screen counts down
            except PermissionError as e: self.send_auth(429, {"error": str(e)}); return True
            except ValueError as e: self.send_auth(400, {"error": str(e)}); return True
            rem = b.get("remember", True) is not False
            try: t = accounts.new_session(u["id"], accounts.SESSION_DAYS if rem else 1)
            except accounts.DataFolderError as e: self.send_auth(500, {"error": str(e)}); return True
            self.send_auth(200, {"user": accounts.public(u)}, self.set_cookie(t, remember=rem)); return True
        if path == "/api/auth/login2fa" and method == "POST":   # {"ticket", "code"}: the second step of signing in, an authenticator code or a backup code
            try:
                b = self.body(); tk = str(b.get("ticket", ""))
                r = accounts.tfa_login(tk, str(b.get("code", "")), self.client_ip())
            except ValueError: self.send_auth(400, {"error": "bad request"}); return True
            except accounts.LockedOut as e: self.send_auth(429, {"error": str(e), "retry": e.seconds}); return True
            except accounts.DataFolderError as e: self.send_auth(500, {"error": str(e)}); return True
            if not r: self.send_auth(401, {"error": "That code is not right.", "again": accounts.ticket_alive(tk)}); return True
            u, rem, how = r
            if how == "backup": accounts.audit(u["name"], "signed in with a backup code (%d left)" % len(u["tfa"]["backup"]))
            try: t = accounts.new_session(u["id"], accounts.SESSION_DAYS if rem else 1)
            except accounts.DataFolderError as e: self.send_auth(500, {"error": str(e)}); return True
            self.send_auth(200, {"user": accounts.public(u)}, self.set_cookie(t, remember=rem)); return True
        if path == "/api/auth/demo" and method == "POST":   # "Try the demo": signs in as the shared read-only demo account, if an admin switched it on
            if not accounts.has_users() or not accounts.config()["demo"]: self.send_auth(403, {"error": "The demo is not switched on."}); return True
            if not accounts.demo_try(self.client_ip()): self.send_auth(429, {"error": "Too many demo sign-ins from this address. Try again later."}); return True
            u = accounts.demo_user(); t = accounts.new_session(u["id"], 1)
            self.send_auth(200, {"user": accounts.public(u)}, self.set_cookie(t, remember=False)); return True
        if path == "/api/auth/logout" and method == "POST":
            accounts.end_session(tok); self.send_auth(200, {}, self.set_cookie("", clear=True)); return True
        if path.startswith("/api/auth/") or path.startswith("/api/users") or path.startswith("/api/keys"):
            if not me: self.send_auth(401, {"error": "login"}); return True
            if me.get("demo") and path not in ("/api/auth/setup-progress",): self.send_auth(403, {"error": "Not available in the demo"}); return True
            try:
                if path == "/api/auth/api-keys" and method == "GET": self.send_auth(200, {"keys": accounts.api_keys(me["id"])}); return True
                if path == "/api/auth/api-keys" and method == "POST":
                    name = str(self.body().get("name", "")); key = accounts.new_api_key(me["id"], name)
                    accounts.audit(me["name"], "made an API key"); self.send_auth(200, {"key": key, "keys": accounts.api_keys(me["id"])}); return True
                if path.startswith("/api/auth/api-keys/") and method == "DELETE":
                    accounts.drop_api_key(me["id"], path.rsplit("/", 1)[-1]); accounts.audit(me["name"], "removed an API key")
                    self.send_auth(200, {"keys": accounts.api_keys(me["id"])}); return True
                if path == "/api/auth/password" and method == "POST":
                    b = self.body(); u = accounts.verify(me["name"], str(b.get("old", "")), self.client_ip())
                    if not u: self.send_auth(400, {"error": "Your current password is wrong"}); return True
                    accounts.set_password(me["id"], str(b.get("new", ""))); accounts.end_all(me["id"], keep=tok); self.send_auth(200, {}); return True
                if path.startswith("/api/auth/2fa/") and method == "POST":   # two-factor set-up for your own account: begin, enable, disable, codes
                    b = self.body(); act = path.rsplit("/", 1)[-1]; ip = self.client_ip()
                    try:
                        if act == "begin": out = accounts.tfa_begin(me["id"], str(b.get("password", "")), ip)
                        elif act == "enable": out = {"codes": accounts.tfa_enable(me["id"], str(b.get("code", "")))}; accounts.audit(me["name"], "turned two-factor sign-in on")
                        elif act == "disable": accounts.tfa_disable(me["id"], str(b.get("password", "")), str(b.get("code", "")), ip); out = {}; accounts.audit(me["name"], "turned two-factor sign-in off")
                        elif act == "codes": out = {"codes": accounts.tfa_new_codes(me["id"], str(b.get("password", "")), str(b.get("code", "")), ip)}; accounts.audit(me["name"], "made new backup codes")
                        else: self.send_auth(404, {"error": "not found"}); return True
                    except accounts.LockedOut as e: self.send_auth(429, {"error": str(e), "retry": e.seconds}); return True
                    out["user"] = accounts.public(accounts.get(me["id"])); self.send_auth(200, out); return True
                if path == "/api/auth/ask-areas" and method == "POST":   # a person who finds no map areas can tell the admins (once an hour)
                    if not accounts.try_ask(me["id"]): self.send_auth(429, {"error": "You already told the admins. Give them a little while."}); return True
                    threading.Thread(target=tell_admins, args=("Map areas needed", f"{me['name']} says no map areas have been added yet. Add the areas people need under Admin, Map data."), daemon=True).start()
                    self.send_auth(200, {}); return True
                if path == "/api/auth/setup-progress" and method == "POST":
                    u = accounts.set_setup(me["id"], self.body()); self.send_auth(200, {"setup": u.get("setup") or {}}); return True
                if path == "/api/auth/photo" and method == "POST":
                    accounts.set_photo(me["id"], str(self.body(cap=60000).get("photo", ""))); self.send_auth(200, {"photo": accounts.get(me["id"]).get("photo", "")}); return True
                if not me.get("admin"): self.send_auth(403, {"error": "Only an admin can manage accounts"}); return True
                view = lambda: {"users": [accounts.public(u) for u in accounts.users()], "signups": accounts.config()["signups"], "demo": accounts.config()["demo"], "audit": accounts.audit_log()[-30:]}
                if path == "/api/keys" and method == "GET": self.send_auth(200, keys_view()); return True
                if path == "/api/keys/reveal" and method == "POST":
                    k = str(self.body().get("k", ""))
                    if k not in KEY_ENV: self.send_auth(400, {"error": "Unknown key"}); return True
                    st = keys_stored(); accounts.audit(me["name"], "viewed the " + k + " key"); self.send_auth(200, {"value": st.get(k) or KEY_ENV.get(k, "")}); return True
                if path == "/api/keys/trains-check" and method == "POST":   # the trains measuring spike (under /api/keys so it reaches this admin block): counts stations per installed area and times a few live boards
                    st = keys_stored(); ks = {n: st.get("rail_" + n) or KEY_ENV.get("rail_" + n, "") for n in ("ldb", "arr", "svc")}
                    if not ks["ldb"]: self.send_auth(400, {"error": "Save the Live Departure Board key first."}); return True
                    named = [(a.get("name") or a["id"], areas.area_box(a)) for a in areas.all_areas() if os.path.exists(areas.afile(a["id"]))]
                    res = trains.spike({"dep": ks["ldb"], "arr": ks["arr"], "svc": ks["svc"]}, named); accounts.audit(me["name"], "ran the trains check"); self.send_auth(200, {"lines": trains.summary(res), "result": res}); return True
                if path == "/api/keys/test" and method == "POST":
                    b = self.body(); ok, msg = keys_test(str(b.get("k", "")), str(b.get("value", ""))); self.send_auth(200, {"ok": ok, "msg": msg}); return True
                if path == "/api/keys" and method == "POST":
                    b = self.body(); keys_save(b); accounts.audit(me["name"], "changed the keys settings"); self.send_auth(200, keys_view()); return True
                if path == "/api/users" and method == "GET": self.send_auth(200, view()); return True
                if path == "/api/users/config" and method == "POST":
                    b = self.body()
                    if "signups" in b: on = bool(b["signups"]); accounts.set_signups(on); accounts.audit(me["name"], "turned sign-ups " + ("on" if on else "off"))
                    if "demo" in b:
                        on = bool(b["demo"]); accounts.set_demo(on); reset_demo(); accounts.audit(me["name"], "turned the demo account " + ("on" if on else "off"))
                    self.send_auth(200, view()); return True
                if path == "/api/users/signout-all" and method == "POST":
                    accounts.end_everyone(keep=tok); accounts.audit(me["name"], "signed everyone out"); self.send_auth(200, view()); return True
                if path == "/api/users" and method == "POST":
                    b = self.body(); u = accounts.create(str(b.get("name", "")), str(b.get("password", "")), bool(b.get("admin")))
                    accounts.audit(me["name"], "added " + u["name"]); self.send_auth(200, view()); return True
                parts = path.split("/")   # /api/users/<id> or /api/users/<id>/password
                if len(parts) >= 4 and parts[1] == "api" and parts[2] == "users":
                    uid = parts[3]; tgt = accounts.get(uid); nm = tgt["name"] if tgt else uid
                    if method == "DELETE" and len(parts) == 4:
                        wipe = "data=1" in self.path.partition("?")[2].split("&")
                        accounts.remove(uid); accounts.audit(me["name"], "removed " + nm + (" and deleted their data" if wipe else ""))
                        if wipe: wipe_account_data(uid)
                    elif method == "POST" and len(parts) == 5 and parts[4] == "rename": new = accounts.rename(uid, str(self.body().get("name", ""))); accounts.audit(me["name"], "renamed " + nm + " to " + new["name"])
                    elif method == "POST" and len(parts) == 5 and parts[4] == "limits": accounts.set_limits(uid, self.body()); accounts.audit(me["name"], "changed the limits for " + nm)
                    elif method == "POST" and len(parts) == 5 and parts[4] == "password": accounts.set_password(uid, str(self.body().get("password", ""))); accounts.end_all(uid); accounts.audit(me["name"], "reset the password of " + nm)
                    elif method == "POST" and len(parts) == 5 and parts[4] == "admin":
                        on = bool(self.body().get("admin"))
                        if tgt and tgt["id"] == me["id"] and not on: raise ValueError("You cannot take admin from yourself")
                        accounts.set_admin(uid, on); accounts.audit(me["name"], ("made " if on else "removed admin from ") + nm)
                    elif method == "POST" and len(parts) == 5 and parts[4] == "disabled":
                        on = bool(self.body().get("disabled"))
                        if tgt and tgt["id"] == me["id"] and on: raise ValueError("You cannot switch off your own account")
                        accounts.set_disabled(uid, on); accounts.audit(me["name"], ("switched off " if on else "switched on ") + nm)
                    elif method == "POST" and len(parts) == 5 and parts[4] == "approve": accounts.approve(uid); accounts.audit(me["name"], "approved " + nm)
                    elif method == "POST" and len(parts) == 5 and parts[4] == "tfa-reset": accounts.tfa_reset(uid); accounts.audit(me["name"], "switched off two-factor sign-in for " + nm)
                    else: self.send_auth(404, {"error": "not found"}); return True
                    self.send_auth(200, view()); return True
            except ValueError as e: self.send_auth(400, {"error": str(e)}); return True
        return False

    def logs_change(self):
        # a Settings > Logs save: peek at the body without using it up
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n > 8192: return False
            raw = self.rfile.read(n); self._peek = raw; return "logs" in json.loads(raw or b"{}")
        except Exception: return False

    def guarded(self, method):
        path = self.path.split("?")[0]
        if path == "/bods" and method == "GET":
            me = accounts.user_for(self.cookie_token())
            if not me: return self.send_auth(401, {"error": "login"})
            if me.get("demo") and not demo_allowed(method, path): return self.send_auth(403, {"error": "Not available in the demo"})
            code, data = bods_feed(dict(urllib.parse.parse_qsl(self.path.partition("?")[2])), me.get("id", ""), (lambda: demo_budget("/bods")) if me.get("demo") else None)
            self.send_response(code); self.send_header("Content-Type", "application/xml" if code == 200 else "text/plain"); self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data); return
        if not path.startswith("/api/") or (path == "/api/health" and method == "GET"): return getattr(self, "_do_" + method)()   # health needs no sign-in (the container healthcheck has none)
        given = self.api_key()
        if given:   # an API key stands in for a signed-in person, for the few reading calls below and nothing else
            if method != "GET" or path not in KEY_PATHS: return self.send_auth(403, {"error": "An API key can only read. This call is not open to it."})
            me = accounts.user_for_api_key(given)
            if not me: return self.send_auth(401, {"error": "That API key is not valid"})
            with as_user(me): return self._do_GET()
        if self.cross_site(method): return self.send_auth(403, {"error": "Blocked: this request came from another site"})
        if self.auth_call(method): return
        me = accounts.user_for(self.cookie_token())
        if not me: return self.send_auth(401, {"error": "login"})
        if me.get("demo") and not demo_allowed(method, path): return self.send_auth(403, {"error": "Not available in the demo"})
        if me.get("demo") and not demo_budget(path): return self.send_auth(429, {"error": "The demo has used its share of that for this hour. Try again later."})
        if method != "GET" and (path.startswith("/api/areas") or path == "/api/areas") and not me.get("admin"):
            return self.send_auth(403, {"error": "Only an admin can change the map data"})
        if path.startswith("/api/history") and not me.get("admin"):
            return self.send_auth(403, {"error": "Only an admin can see the lateness recorder"})
        if path.startswith("/api/history") and not history.ENABLED:
            return self.send_auth(404, {"error": "The bus record is switched off on this server"})
        if path.startswith("/api/trainfile") and not me.get("admin"):
            return self.send_auth(403, {"error": "Only an admin can manage the train timetable file"})
        if (path in ("/api/status", "/api/shape-report", "/api/cancellations") or (path == "/api/settings" and method == "POST" and self.logs_change())) and not me.get("admin"):
            return self.send_auth(403, {"error": "Only an admin can see the status and logs"})
        with as_user(me): return getattr(self, "_do_" + method)()

    def do_GET(self): self.guarded("GET")
    def do_PUT(self): self.guarded("PUT")
    def do_POST(self): self.guarded("POST")
    def do_DELETE(self): self.guarded("DELETE")

    def view(self):
        with LOCK:
            return {"prefs": STATE.get("prefs") or {}, "uid": cur_uid() or "", "owner": bool((accounts.get(cur_uid()) or {}).get("owner")) if cur_uid() else False, "demo": bool((accounts.get(cur_uid()) or {}).get("demo")) if cur_uid() else False, "favs": STATE["favs"], "places": STATE["places"], "commutes": STATE["commutes"], "alerts": STATE["alerts"], "journeys": journeys_view(), "notify": bool(gurl() and gtok()), "cfg": {"early": alert_cfg()["early"], "ready": alert_cfg()["ready"], "getoff": alert_cfg()["getoff"], "paused": paused()}}

    def _do_GET(self):
        if self.path.split("?")[0] == "/api/state": return self.send(200, self.view())
        if self.path.split("?")[0] == "/api/areas": return self.send(200, areas.status())
        if self.path == "/api/trainfile": return self.send(200, dict(trainfile.status(), index=trainindex.status(), inbox=trainfile.inbox_status()))
        if self.path.split("?")[0] == "/api/commutes/test": return self.send(200, {"results": test_commutes()})
        if self.path.split("?")[0] == "/api/shapes":     # /api/shapes?ids=region:SH1,region:SH2 (at most 40): {id: [lat, lon, lat, lon, ...]}
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("ids", [""])[0]
            got = {}
            for sid in [x for x in q.split(",") if x][:40]:
                tg, _, _ = sid.partition(":")
                if not re.fullmatch(r"[A-Za-z0-9_-]{1,24}", tg or "feed"): continue
                try:
                    fp = os.path.normpath(os.path.join(DATA, "shapes", (tg or "feed") + ".json"))
                    if not fp.startswith(os.path.normpath(os.path.join(DATA, "shapes")) + os.sep): continue
                    mt = os.path.getmtime(fp)
                    if tg not in SHAPES or SHAPES[tg][0] != mt:      # reload after the nightly build rewrites the file
                        with open(fp) as f: SHAPES[tg] = (mt, json.load(f))
                except (OSError, ValueError): continue
                if sid in SHAPES[tg][1]: got[sid] = SHAPES[tg][1][sid]
            return self.send(200, got)
        if self.path.split("?")[0] == "/api/shape-report":
            try:
                with open(os.path.join(DATA, "shape-report.json")) as f: rep = json.load(f)
                q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("route")
                if q:   # /api/shape-report?route=328 : just that route, per area
                    rt = q[0].strip().upper()
                    return self.send(200, {"route": rt, "per_area": {k: {n: v for n, v in (a.get("routes") or {}).items() if n.upper() == rt} for k, a in rep.get("areas", {}).items()}, "made": rep.get("made")})
                return self.send(200, rep)
            except (OSError, ValueError): return self.send(404, {"error": "No shape report yet. Press Update now in Map data and look again after it finishes."})
        if self.path == "/api/notify/push-key":   # the public half of the server's push key, which the browser needs to subscribe
            if not webpush.lib_ok(): return self.send(404, {"error": "Web push is not installed in this server image."})
            return self.send(200, {"key": webpush.keys(DATA)[1]})
        if self.path.split("?")[0] == "/api/outbox":
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try: since = int(q.get("since", ["-1"])[0])
            except ValueError: since = -1
            with OUT_LOCK:
                last = OUT_N[0]
                items = [x for x in OUTBOX if x["id"] > since and time.time() - x["t"] < 86400 and x.get("u") == cur_uid()] if since >= 0 else []
            return self.send(200, {"last": last, "items": items})
        if self.path.split("?")[0] == "/api/trains/file":   # how old the uploaded timetable file is (any signed-in user: the pop-over cards read it)
            return self.send(200, trainfile.age_info())
        if self.path.split("?")[0] == "/api/shifts":   # the work-shift rota (Shifts tab): null until it has been saved
            with LOCK: return self.send(200, {"shifts": STATE.get("shifts")})
        if self.path.split("?")[0] == "/api/stops/saved":   # the person's Home, Work and starred stops, with where they are
            with LOCK: pl = dict(STATE.get("places") or {})
            return self.send(200, {"items": nextbus.saved_stops(timetable(), pl)})
        if self.path.split("?")[0] == "/api/stops":   # stops by name (?q=, at least 3 letters; &lat=&lon= puts the nearest first)
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try: la, lo = float((qs.get("lat") or [""])[0]), float((qs.get("lon") or [""])[0])
            except ValueError: la = lo = None
            return self.send(200, {"items": nextbus.search_stops(timetable(), (qs.get("q") or [""])[0][:80], la, lo)})
        if self.path.split("?")[0] == "/api/next/near":   # the nearest-only widget (?lat=&lon= from the phone): stop, walk, buses with live / scheduled, late, warnings
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try: n = max(1, min(5, int((qs.get("n") or ["3"])[0])))
            except ValueError: n = 3
            try: la, lo = float((qs.get("lat") or [""])[0]), float((qs.get("lon") or [""])[0])
            except ValueError: la = lo = None
            return self.send(200, next_near(la, lo, n, uk_secs(datetime.datetime.now(datetime.timezone.utc)), 1 if (qs.get("side") or [""])[0] == "1" else 0, (qs.get("live") or [""])[0] != "0"))
        if self.path.split("?")[0] == "/api/next/leave":   # the leave-by widget: when to set off for the next repeats and planned trips (&n= items, default 2)
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try: n = max(1, min(4, int((qs.get("n") or ["2"])[0])))
            except ValueError: n = 2
            nowdt = datetime.datetime.now(LON)
            return self.send(200, leave_list(n, nowdt.hour * 3600 + nowdt.minute * 60 + nowdt.second, nowdt, (qs.get("day") or [""])[0] == "tomorrow"))
        if self.path.split("?")[0] == "/api/next/all":   # the widget: Nearest to you (?lat=&lon=), Home and Work, each with its next buses; &n= buses per section
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try: n = max(1, min(5, int((qs.get("n") or ["3"])[0])))
            except ValueError: n = 3
            try: la, lo = float((qs.get("lat") or [""])[0]), float((qs.get("lon") or [""])[0])
            except ValueError: la = lo = None
            return self.send(200, next_all(la, lo, n, uk_secs(datetime.datetime.now(datetime.timezone.utc))))
        if self.path.split("?")[0] == "/api/next":   # next scheduled buses at ?stop=CODE, or at the Home / Work stop by time of day; &n= how many (the Android widget and ongoing notification)
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            now = uk_secs(datetime.datetime.now(datetime.timezone.utc))
            with LOCK: pl = dict(STATE.get("places") or {})
            code = (qs.get("stop") or [""])[0] or nextbus.pick_stop(pl, now)
            try: n = int((qs.get("n") or ["4"])[0])
            except ValueError: n = 4
            try: la, lo = float((qs.get("lat") or [""])[0]), float((qs.get("lon") or [""])[0])
            except ValueError: la = lo = None
            if la is not None and 49.5 <= la <= 61 and -9 <= lo <= 2.5 and not (qs.get("stop") or [""])[0]:   # the phone's position: the stop nearest to it (the widget's "Nearest to me" mode)
                r = nextbus.near_buses(timetable(), la, lo, n, now)
                if r is not None: return self.send(200, next_extras(r, now))
                return self.send(200, {"stop": None, "buses": [], "role": "near", "note": "no bus stop within 900 m of you"})
            if not code:   # no Home / Work stop saved: use the Home / Work pins on the map (the nearest stop to the pin)
                with LOCK: pins = list(((STATE.get("journeys") or {}).get("myplaces")) or [])
                r = nextbus.pin_buses(timetable(), pins, n, now)
                if r is not None: return self.send(200, next_extras(r, now))
                return self.send(200, {"stop": None, "buses": [], "note": "no Home or Work stop or pin is saved"})
            r = nextbus.next_buses(timetable(), code, n, now)
            if not (qs.get("stop") or [""])[0]: r["role"] = "home" if code == (pl.get("home") or "") and (now < 12 * 3600 or not pl.get("work")) else "work"
            return self.send(200, next_extras(r, now))
        if self.path.split("?")[0] == "/api/timetable/days":   # which days' bus timetables can be loaded (today, tomorrow, the extra days): the Shifts check says "not checked" for the rest
            return self.send(200, {"days": areas.days_available()})
        if self.path.split("?")[0] == "/api/trains/scheduled":   # trains from the uploaded timetable file (tomorrow, or beyond the live board's 3 hours); no live delays
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            crs, to = (qs.get("crs") or [""])[0].upper(), (qs.get("to") or [""])[0].upper()
            try:
                datetime.date.fromisoformat((qs.get("date") or [""])[0]); frm = int((qs.get("from") or ["0"])[0])
                if not re.fullmatch(r"[A-Z]{3}", crs) or (to and not re.fullmatch(r"[A-Z]{3}", to)) or not 0 <= frm <= 100000: raise ValueError
            except ValueError: return self.send(400, {"error": "crs, date (YYYY-MM-DD) and from (seconds) are needed"})
            rows = trainindex.scheduled(crs, to, qs["date"][0], frm)
            if rows is None: return self.send(404, {"error": "No train timetable has been uploaded and indexed on this server."})
            return self.send(200, {"crs": crs, "credit": "Timetable data from National Rail", "scheduled": True, "departures": rows})
        if self.path.split("?")[0] in ("/api/trains/stations", "/api/trains/board"):   # next trains at a station; boards are cached 30 s and capped per minute (trains.view)
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query); st = keys_stored()
            kd, ka = st.get("rail_ldb") or KEY_ENV.get("rail_ldb", ""), st.get("rail_arr") or KEY_ENV.get("rail_arr", "")
            if self.path.startswith("/api/trains/stations") and qs.get("all"):   # every station once (about 2,600, small): the planner matches names as you type
                return self.send(200, {"on": bool(kd), "stations": [list(s) for s in trains.stations()] if kd else []})
            if self.path.startswith("/api/trains/stations") and qs.get("q"):   # a station by name, for the planner's destination box
                return self.send(200, {"on": bool(kd), "stations": trains.search(qs["q"][0]) if kd else []})
            if self.path.startswith("/api/trains/stations"):
                try: box = tuple(float(qs[k][0]) for k in ("s", "w", "n", "e"))
                except (KeyError, ValueError, IndexError): return self.send(400, {"error": "s, w, n and e are needed"})
                return self.send(200, {"on": bool(kd), "stations": trains.stations_in(box) if kd else []})
            code, body = trains.view((qs.get("crs") or [""])[0], kd, ka, (qs.get("arrivals") or ["0"])[0] == "1", to=(qs.get("to") or [""])[0], off=(qs.get("off") or ["0"])[0])
            return self.send(code, body)
        if self.path.split("?")[0] == "/api/disruptions": return self.send(200, disruptions.view())
        if self.path.split("?")[0] == "/api/cancellations": return self.send(200, cancellations.sample())
        if self.path.split("?")[0] == "/api/weather":
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try: la, lo = float(qs["lat"][0]), float(qs["lon"][0])
            except (KeyError, ValueError, IndexError): return self.send(400, {"error": "lat and lon are needed"})
            if not (49.5 <= la <= 61 and -9 <= lo <= 2.5): return self.send(400, {"error": "weather is only for the UK"})
            data, err = weather.forecast(la, lo)
            if not data: return self.send(502, {"error": "Weather is not available right now. " + err})
            body = dict(data)
            try:   # optional at=2026-11-18T07:02 (UK time): the hour of a walk, with a short line when rain, frost or wind matter
                when = datetime.datetime.strptime(qs["at"][0][:16], "%Y-%m-%dT%H:%M")
                body["at"] = weather.at(data, when); body["walk"] = weather.walk_text(data, when)
            except (KeyError, ValueError, IndexError): pass
            return self.send(200, body)
        if self.path.split("?")[0] == "/api/geocode":
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try: la, lo = float(qs["lat"][0]), float(qs["lon"][0])
            except (KeyError, ValueError, IndexError): la = lo = None
            st, body = geocode(qs.get("q", [""])[0], la, lo)
            return self.send(st, body)
        if self.path.split("?")[0] == "/api/pois":
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try: s, w, n, e = [float(qs[k][0]) for k in ("s", "w", "n", "e")]
            except (KeyError, ValueError, IndexError): return self.send(400, {"error": "s, w, n and e are needed"})
            try: st, body = pois(s, w, n, e, [x for x in qs.get("k", [""])[0].split(",") if x])
            except Exception as ex:   # an unhandled error here would drop the connection and the page would only see the proxy's 502
                log("pois crashed:", type(ex).__name__, ex)
                st, body = 500, {"error": "places failed: %s" % type(ex).__name__}
            return self.send(st, body)
        if self.path.split("?")[0] == "/api/walk":
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try: v = [float(qs[k][0]) for k in ("flat", "flon", "tlat", "tlon")]
            except (KeyError, ValueError, IndexError): return self.send(400, {"error": "flat, flon, tlat and tlon are needed"})
            st, body = walk_route(*v)
            return self.send(st, body)
        m = re.fullmatch(r"/api/notes/img/([A-Za-z0-9_-]{1,40}-[0-9]\.jpg)", self.path)
        if m:
            try:
                fp = os.path.normpath(os.path.join(IMG_DIR, m.group(1)))
                if not fp.startswith(os.path.normpath(IMG_DIR) + os.sep): return self.send(404, {"error": "not found"})
                with open(fp, "rb") as f: data = f.read()
            except OSError: return self.send(404, {"error": "not found"})
            return self.send_file(200, data, "image/jpeg")
        if self.path.split("?")[0] == "/api/notes":
            with LOCK: return self.send(200, {"items": list(STATE["notes"])})
        if self.path.split("?")[0] == "/api/health": return self.send(200, {"ok": True})
        if self.path.split("?")[0] == "/api/status":
            return self.send(200, dict(status_info("update=1" in self.path), seen_as={"ip": self.client_ip(), "proxy": bool(self.headers.get("X-Forwarded-For"))}))
        if self.path.split("?")[0] == "/api/settings": return self.send(200, settings_view())
        if self.path == "/api/history/flush": return self.send(200, history.histflush.status_async())      # the flush card's data, kept for 5 minutes (slow to work out on a big file)
        if self.path.split("?")[0] == "/api/history": return self.send(200, history.status_cached())
        if self.path.split("?")[0] == "/api/history/example":   # one worked example of a suspect route (admin only: checked in guarded())
            route = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("route", [""])[0][:30]
            return self.send(200, history.example(route) if route else {"error": "no route"})
        if self.path.startswith("/api/history/archive/") and self.path.endswith(".csv"):   # one archive month as a CSV, streamed (admin only: checked in guarded())
            mm = re.fullmatch(r"([0-9]{4})-([0-9]{2})", self.path[len("/api/history/archive/"):-4])
            month = "%04d-%02d" % (int(mm.group(1)), int(mm.group(2))) if mm else ""   # rebuilt from two numbers, so only digits and a dash can reach the file name header
            gen = history.histarchive.month_csv(month) if mm else None
            if gen is None: return self.send(404, {"error": "that month is not archived"})
            self.send_response(200); self.send_header("Content-Type", "text/csv; charset=utf-8"); self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Disposition", 'attachment; filename="bus-positions-%s.csv"' % month); self.send_header("Connection", "close"); self.end_headers()
            try:
                for chunk in gen: self.wfile.write(chunk.encode())
            except (BrokenPipeError, ConnectionResetError): pass
            self.close_connection = True; return
        if self.path in ("/api/history/stop_times.csv", "/api/history/gaps.csv", "/api/history/hashes.csv"):   # the open data: every stop time, the gaps and the daily hashes (admin only: checked in guarded())
            name = {"/api/history/stop_times.csv": "stop_times.csv", "/api/history/gaps.csv": "gaps.csv", "/api/history/hashes.csv": "hashes.csv"}[self.path]   # a fixed name, never the request text
            body = history.histproof.stop_times_all() if name == "stop_times.csv" else [history.histproof.gaps_csv() if name == "gaps.csv" else history.histproof.hashes_csv()]
            self.send_response(200); self.send_header("Content-Type", "text/csv; charset=utf-8"); self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Disposition", 'attachment; filename="bus-record-%s"' % name); self.send_header("Connection", "close"); self.end_headers()
            try:
                for chunk in body: self.wfile.write(chunk.encode())
            except (BrokenPipeError, ConnectionResetError): pass
            self.close_connection = True; return
        if self.path == "/api/history/flush_log.csv":   # the open flush log (admin only: checked in guarded())
            body = history.histflush.log_csv().encode()
            self.send_response(200); self.send_header("Content-Type", "text/csv; charset=utf-8"); self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Disposition", 'attachment; filename="bus-record-flush-log.csv"'); self.send_header("Content-Length", str(len(body))); self.end_headers()
            self.wfile.write(body); return
        if self.path.split("?")[0] == "/api/history/check.txt":   # the check report as plain text (admin only: checked in guarded()); never cached
            data = history.check_report(history.status_cached()).encode()
            self.send_response(200); self.send_header("Content-Type", "text/plain; charset=utf-8"); self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data); return
        if self.path.split("?")[0] == "/api/history/export.csv":   # admin only (checked in guarded()); a download, never cached
            try: days = int((urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("days") or ["1"])[0])
            except ValueError: days = 1
            data = history.export_csv(days).encode()
            self.send_response(200); self.send_header("Content-Type", "text/csv; charset=utf-8"); self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Disposition", 'attachment; filename="bus-history-%dd.csv"' % max(1, min(7, days))); self.send_header("Content-Length", str(len(data)))
            self.end_headers(); self.wfile.write(data); return
        self.send(404, {"error": "not found"})

    def _do_PUT(self):
        try:
            if self.path == "/api/places":
                pl = self.body()
                if not isinstance(pl, dict): raise ValueError
                clean = {k: str(pl[k])[:24] for k in ("home", "work") if isinstance(pl.get(k), str) and re.fullmatch(r"[A-Za-z0-9]{1,24}", pl[k])}
                stops = pl.get("stops")
                if isinstance(stops, list):
                    clean["stops"] = [{"id": x["id"], "name": str(x.get("name", ""))[:60]} for x in stops[:20]
                                      if isinstance(x, dict) and isinstance(x.get("id"), str) and re.fullmatch(r"[A-Za-z0-9]{1,24}", x["id"])]
                with LOCK: STATE["places"] = clean; save_state(STATE)
                return self.send(200, self.view())
            if self.path == "/api/journeys":
                j = clean_journeys(self.body())
                with LOCK: STATE["journeys"] = j; save_state(STATE)
                return self.send(200, self.view())
            if self.path == "/api/prefs":   # this account's device settings and read messages, so a new device starts with them (only the keys below; the whole set is replaced)
                pr = self.body(30000)   # bt-read (the read message ids) may be up to 20000 characters, so the usual 8 KB cap on a body refused the whole save
                if not isinstance(pr, dict): raise ValueError
                clean = {k: v for k, v in pr.items() if k in PREF_KEYS and isinstance(v, str) and len(v) <= (20000 if k == "bt-read" else 80 if k == "jstart" else 40)}
                with LOCK: STATE["prefs"] = clean; save_state(STATE)
                return self.send(200, {"prefs": clean})
            if self.path == "/api/shifts":
                sh = clean_shifts(self.body(30000))
                with LOCK: STATE["shifts"] = sh; save_state(STATE)
                return self.send(200, {"shifts": sh})
            if self.path == "/api/favs":
                favs = self.body()
                if not isinstance(favs, list): raise ValueError
                favs = [str(x)[:40] for x in favs if isinstance(x, str)][:50]
                with LOCK: STATE["favs"] = favs; save_state(STATE)
                return self.send(200, self.view())
        except Exception:
            return self.send(400, {"error": "bad request"})
        self.send(404, {"error": "not found"})

    def _do_POST(self):
        try:
            if self.path == "/api/history/archive":   # Run now / "I tested a restore" (admin only: checked in guarded())
                b = self.body()
                if b.get("run"): history.histarchive.start()
                if b.get("restore_tested"): history.histarchive.mark_restore_tested()
                if b.get("restore_check"): history.histarchive.restore_start()
                history.forget_status(); return self.send(200, {"ok": True})
            if self.path == "/api/history/flush":   # preview / run / lock the tuning flush (admin only: checked in guarded())
                b = self.body(); act = b.get("action"); who = getattr(_CTX, "name", "") or "admin"
                try:
                    if act == "preview": return self.send(200, history.histflush.preview(b.get("scope")))
                    if act == "run": return self.send(200, history.histflush.flush(b.get("scope"), b.get("reason"), b.get("confirm"), who))
                    if act == "lock": return self.send(200, history.histflush.set_tuning_end(b.get("date"), b.get("confirm"), who))
                except ValueError as e: return self.send(400, {"error": str(e)})
                return self.send(400, {"error": "unknown action"})
            if self.path == "/api/history/reseal":   # seal the first broken day again, logged (admin only: checked in guarded())
                b = self.body(); who = getattr(_CTX, "name", "") or "admin"
                try:
                    if b.get("action") == "note": r = history.histproof.reseal_note(b.get("date"), b.get("note"), who); history.forget_status(); return self.send(200, r)
                    r = history.histproof.reseal_start(b.get("date"), b.get("reason"), b.get("confirm"), who); return self.send(200, r)
                except ValueError as e: return self.send(400, {"error": str(e)})
            if self.path == "/api/history":   # the lateness recorder's on/off switch (admin only: checked in guarded())
                b = self.body(); history.set_on(None if b.get("on") is None else bool(b["on"]), b.get("stale"), b.get("daily")); history.forget_status(); return self.send(200, {"ok": True})
            if self.path.startswith("/api/areas"):
                try:
                    if self.path == "/api/areas/custom":
                        aid = areas.add_custom(self.body()); areas.start([aid])
                    elif self.path == "/api/areas/update": areas.start(areas.installed_ids())
                    elif self.path in ("/api/areas/install", "/api/areas/delete"):
                        ids = [str(x) for x in self.body().get("ids", []) if re.fullmatch(r"[A-Za-z0-9_]{1,24}", str(x))][:80]
                        if self.path.endswith("/install"): areas.start(ids)
                        else: areas.delete_many(ids)
                    else:
                        m = re.fullmatch(r"/api/areas/([A-Za-z0-9_]{1,24})/install", self.path)
                        if not m: return self.send(404, {"error": "not found"})
                        areas.start([m.group(1)])
                except RuntimeError: return self.send(409, {"error": "A download is already running"})
                except ValueError as e: return self.send(400, {"error": str(e)})
                return self.send(200, areas.status())
            if self.path == "/api/alerts":
                b = self.body()
                al = {"stop": str(b["stop"])[:30], "route": str(b["route"])[:12], "origin": str(b["origin"])[:30],
                      "start": int(b["start"]), "label": str(b.get("label", ""))[:120], "date": str(b["date"])[:10]}
                if b.get("lead"):  # a "time to leave" alert: fires this many seconds before the bus reaches the stop
                    al["lead"] = max(60, min(3600, int(b["lead"])))
                if b.get("off"): al["off"] = True   # a "get off soon" alert: the stop is where you leave the bus; fires LEAD seconds before it gets there
                with LOCK:
                    if len(STATE["alerts"]) >= lim("alerts"): return self.send(400, {"error": "too many alerts"})
                    for x in STATE["alerts"]:
                        if all(x[k] == al[k] for k in ("stop", "route", "origin", "start", "date")) and bool(x.get("lead")) == bool(al.get("lead")) and bool(x.get("off")) == bool(al.get("off")):
                            return self.send(200, self.view())
                    al["id"] = uuid.uuid4().hex[:10]; STATE["alerts"].append(al); save_state(STATE)
                return self.send(200, self.view())
            if self.path == "/api/reminders":   # {"leave": epoch seconds, "dest", "stop", "walk": secs, "line", "bus": epoch seconds}: the Last bus warning; one per account, a new one replaces it
                try: rem = clean_reminder(self.body(), time.time())
                except ValueError as e: return self.send(400, {"error": str(e)})
                rem["id"] = uuid.uuid4().hex[:10]
                with LOCK: STATE["reminders"] = [rem]; save_state(STATE)
                return self.send(200, {"ok": True, "warn": rem["leave"] - REMIND_LEAD, "notify": bool(gurl() and gtok()) or bool(nurl() and ntopic())})
            if self.path.startswith("/api/notify/") and self.path != "/api/notify/test":   # Telegram link, Pushover key, email address and code, forget one
                b = self.body(); uid = cur_uid() or "-"; act = self.path[len("/api/notify/"):]
                if act == "telegram/link":
                    link, secs = providers.tg_link(uid)
                    if not link: return self.send(400, {"error": "Telegram is not set up on this server yet."})
                    return self.send(200, {"link": link, "secs": secs})
                if act == "pushover":
                    key = providers.clean_pushover_user(b.get("user"))
                    if not key: return self.send(400, {"error": "A Pushover user key is 30 letters and numbers. It is on the front page of the Pushover app."})
                    with LOCK: SECRETS["po_user"] = key; _save_secrets()
                    return self.send(200, settings_view())
                if act == "email/begin":
                    to = providers.clean_email(b.get("email"))
                    code, why = providers.email_begin(uid, to)
                    if not code: return self.send(400, {"error": why})
                    ok, why = providers.send("email", "Bus tracker code", f"Your code is {code}. It works for 10 minutes. If you did not ask for it, ignore this message.", None, {"to": to})
                    if not ok: return self.send(502, {"error": "The email could not be sent: " + why})
                    return self.send(200, {"to": to})
                if act == "email/verify":
                    to, why = providers.email_verify(uid, b.get("code"))
                    if not to: return self.send(400, {"error": why})
                    with LOCK: SECRETS["email_to"] = to; _save_secrets()
                    return self.send(200, settings_view())
                if act == "push/subscribe":
                    if not webpush.lib_ok(): return self.send(400, {"error": "Web push is not installed in this server image."})
                    try: sub = webpush.clean_sub(b.get("subscription"))
                    except ValueError as e: return self.send(400, {"error": "That device could not be subscribed: " + str(e)})
                    with LOCK: SECRETS["push_subs"] = webpush.add(SECRETS.get("push_subs", ""), sub, b.get("label")); _save_secrets()
                    return self.send(200, settings_view())
                if act == "push/unsubscribe":
                    with LOCK: SECRETS["push_subs"] = webpush.drop(SECRETS.get("push_subs", ""), str(b.get("id") or b.get("endpoint") or "")); _save_secrets()
                    return self.send(200, settings_view())
                if act == "forget":
                    ch = b.get("channel")
                    if ch not in providers.NAMES: return self.send(400, {"error": "unknown route"})
                    with LOCK:
                        for k in EXTRA_KEYS[ch]: SECRETS.pop(k, None)
                        _save_secrets()
                    return self.send(200, settings_view())
                return self.send(404, {"error": "not found"})
            if self.path == "/api/notify/test":
                ch = self.body().get("channel")
                return self.send(200, notify_one(ch) if ch else {"results": notify_test()})
            if self.path == "/api/settings":   # {"send": {"gotify": bool, "ntfy": bool}}: only the keys sent are changed, so later settings can be added here
                body = self.body(); send = body.get("send"); cn = body.get("conn"); md = body.get("mode")
                lg = body.get("logs")
                if lg is not None:   # {"logs": {"keep": {name: n}, "clear": name | "all", "reset": true}}
                    if not isinstance(lg, dict): return self.send(400, {"error": "logs must be an object"})
                    keep, clr = lg.get("keep"), lg.get("clear")
                    if keep is not None and (not isinstance(keep, dict) or any(k not in LOGS or v not in LOGS[k][2] for k, v in keep.items())): return self.send(400, {"error": "unknown log or number to keep"})
                    if clr is not None and clr != "all" and clr not in LOGS: return self.send(400, {"error": "unknown log"})
                    with LOCK:
                        cur = STATE.setdefault("settings", {}).setdefault("logs", {})
                        if lg.get("reset"): cur.clear()
                        if keep: cur.update(keep)
                        save_state(STATE)
                    L = log_lists()
                    for n in L:
                        if clr in (n, "all"): L[n].clear()
                        else: del L[n][:-log_keep(n)]
                        if clr in (n, "all") or keep or lg.get("reset"): jlog_save(n, L[n])
                pz, ac, ar, qh = body.get("pause"), body.get("alerts"), body.get("alerts_reset"), body.get("quiet")
                if qh is not None:   # {"quiet": {"on": bool, "from": "HH:MM", "to": "HH:MM"}}: only the keys sent change
                    if not isinstance(qh, dict) or any(k not in QUIET_DEFAULT for k in qh): return self.send(400, {"error": "unknown quiet hours setting"})
                    if "on" in qh and not isinstance(qh["on"], bool): return self.send(400, {"error": "on must be true or false"})
                    if any(k in qh and not _hhmm_ok(qh[k]) for k in ("from", "to")): return self.send(400, {"error": "times must look like 22:00"})
                    with LOCK: STATE.setdefault("settings", {}).setdefault("quiet", {}).update(qh); save_state(STATE)
                if pz is not None:   # {"pause": "off" | "today" | "morning" | "at:HH:MM" | "forever"}
                    if pz not in ("off", "today", "morning", "forever"): return self.send(400, {"error": "pause must be off, today, morning or forever"})
                    with LOCK: STATE.setdefault("settings", {})["pause"] = pause_until(pz); save_state(STATE)
                if ac is not None:   # {"alerts": {"lead": secs, "early": secs, "prio": {"leave"|"coming"|"off": "quiet"|"normal"|"loud"}, "getoff": bool}}: only the keys sent change
                    if not isinstance(ac, dict) or any(k not in ALERT_DEFAULTS for k in ac): return self.send(400, {"error": "unknown alerts setting"})
                    if "lead" in ac and ac["lead"] not in LEAD_CHOICES: return self.send(400, {"error": "lead must be one of " + str(LEAD_CHOICES)})
                    if "early" in ac and ac["early"] not in EARLY_CHOICES: return self.send(400, {"error": "early must be one of " + str(EARLY_CHOICES)})
                    if "ready" in ac and ac["ready"] not in READY_CHOICES: return self.send(400, {"error": "ready must be one of " + str(READY_CHOICES)})
                    if "getoff" in ac and not isinstance(ac["getoff"], bool): return self.send(400, {"error": "getoff must be true or false"})
                    if "prio" in ac and (not isinstance(ac["prio"], dict) or any(k not in ALERT_DEFAULTS["prio"] or v not in PRIO_LEVELS for k, v in ac["prio"].items())): return self.send(400, {"error": "prio must use quiet, normal or loud for leave, coming and off"})
                    with LOCK:
                        cur = STATE.setdefault("settings", {}).setdefault("alerts", {})
                        for k, v in ac.items():
                            if k == "prio": cur.setdefault("prio", {}).update(v)
                            else: cur[k] = v
                        save_state(STATE)
                if ar is not None:   # {"alerts_reset": "timing" | "priorities" | "defaults" | "all"}: back to the defaults
                    groups = {"timing": ("lead", "early", "ready"), "priorities": ("prio",), "defaults": ("getoff",), "quiet": (), "all": ("lead", "early", "ready", "prio", "getoff")}
                    if ar not in groups: return self.send(400, {"error": "unknown section"})
                    with LOCK:
                        cur = STATE.setdefault("settings", {}).setdefault("alerts", {})
                        for k in groups[ar]: cur.pop(k, None)
                        if ar in ("quiet", "all"): STATE["settings"].pop("quiet", None)
                        save_state(STATE)
                if md is not None:   # {"mode": "both" | the name of a route to try first}
                    if md not in ("both", *ROUTES): return self.send(400, {"error": "mode must be both or one of " + ", ".join(ROUTES)})
                    with LOCK: STATE.setdefault("settings", {})["mode"] = md; save_state(STATE)
                if cn is not None:   # {"conn": {"gotify": {"url", "token"}, "ntfy": {"url", "topic", "token"}}}: only the fields sent change; "" goes back to the stack variable
                    if not isinstance(cn, dict): return self.send(400, {"error": "conn must be an object"})
                    new = {}
                    for ch, fields in cn.items():
                        if ch not in ("gotify", "ntfy") or not isinstance(fields, dict): return self.send(400, {"error": "unknown route " + str(ch)[:20]})
                        for f, v in fields.items():
                            key = ch + "_" + str(f)
                            if key not in CONN_KEYS: return self.send(400, {"error": "unknown field " + str(f)[:20]})
                            try:
                                new[key] = clean_conn(key, v)
                                if new[key] and key.endswith("_url"): safeurl.check_url(new[key], private_ok())
                            except (ValueError, safeurl.Blocked) as e: return self.send(400, {"error": f"{ch} {f}: {e}"})
                    with LOCK:
                        for k, v in new.items():
                            if v: SECRETS[k] = v
                            else: SECRETS.pop(k, None)
                        _save_secrets()
                if send is not None:
                    if not isinstance(send, dict) or any(k not in ("gotify", "ntfy", *providers.NAMES, "push") or not isinstance(v, bool) for k, v in send.items()): return self.send(400, {"error": "send must be {gotify: true/false, ntfy: true/false, telegram, pushover, email}"})
                    with LOCK:
                        cur = STATE.setdefault("settings", {}).setdefault("send", {}); cur.update(send); save_state(STATE)
                return self.send(200, settings_view())
            if self.path == "/api/commutes":
                b = self.body()
                name = str(b.get("name", "")).strip()[:30] or "Commute"
                stop = str(b["stop"]); route = str(b.get("route", "")).strip()[:30]
                days = sorted({int(x) for x in b["days"] if 0 <= int(x) <= 6})
                weeks = anchor = None
                if b.get("weeks"):   # a pattern of 2 to 4 weeks, each a list of weekdays (an empty list is a week with no alert); week 1 is the week of `anchor`
                    weeks = [sorted({int(x) for x in w if 0 <= int(x) <= 6}) for w in b["weeks"]][:4]
                    if len(weeks) < 2: raise ValueError
                    days = sorted(set().union(*weeks))
                    anchor = datetime.date.fromisoformat(str(b["anchor"])[:10]); anchor -= datetime.timedelta(days=anchor.weekday())
                hh, mm = str(b["time"]).split(":"); secs = int(hh) * 3600 + int(mm) * 60
                to = str(b.get("to") or ""); mode = "arrive" if b.get("mode") == "arrive" else "depart"
                if not re.fullmatch(r"[A-Za-z0-9]{1,24}", stop) or not re.fullmatch(r"[A-Za-z0-9 ,-]*", route) or not days or not 0 <= secs < 86400: raise ValueError
                if (to and not re.fullmatch(r"[A-Za-z0-9]{1,24}", to)) or (mode == "arrive" and not to): raise ValueError
                jid = str(b.get("jid") or "")
                if jid and not re.fullmatch(r"[A-Za-z0-9]{1,20}", jid): raise ValueError
                lead = max(60, min(3600, int(b["lead"]))) if b.get("lead") else 0
                walk = max(0, min(3600, int(b["walk"]))) if lead and b.get("walk") is not None else None   # the walk alone: the time to get ready comes from Settings
                follow_shifts = bool(b.get("shifts"))   # run on the days the Shifts tab says are shifts instead of the days above
                follow = bool(b.get("follow")) and mode == "depart" and bool(route.strip())
                then = re.sub(r"[^A-Za-z0-9 ,.'&()-]", "", _txt(b.get("then"), 80)).strip() if route.strip() else ""   # a planned change, e.g. 'then change at X for the 328': shown in the set-off message
                with LOCK:
                    if len(STATE["commutes"]) >= lim("commutes"): return self.send(400, {"error": "too many commutes"})
                    STATE["commutes"].append({"id": uuid.uuid4().hex[:10], "name": name, "stop": stop, "to": to, "mode": mode, "route": route, "days": days, "time": secs, "on": True, **({"weeks": weeks, "anchor": anchor.isoformat()} if weeks else {}), **({"jid": jid} if jid else {}), **({"shifts": True} if follow_shifts else {}), **({"lead": lead} if lead else {}), **({"walk": walk} if walk is not None else {}), **({"follow": True} if follow else {}), **({"then": then} if then else {})}); save_state(STATE)
                return self.send(200, self.view())
            if self.path.startswith("/api/commutes/") and self.path.endswith("/early"):   # a daily alert's "set off earlier" notice: on/off, window and gap (minutes)
                cid = self.path.split("/")[3]; b = self.body()
                on = bool(b.get("on")); win = int(b.get("win", 10)); gap = int(b.get("gap", 15))
                if win not in EARLY_WINS or gap not in EARLY_GAPS: raise ValueError
                with LOCK:
                    for x in STATE["commutes"]:
                        if x["id"] == cid:
                            if on and (x.get("mode", "depart") != "depart" or not x.get("lead")): return self.send(400, {"error": "Only a leave-at set-off alert can warn you to set off earlier"})
                            x["early"] = on; x["early_win"] = win * 60; x["early_gap"] = gap * 60; x.pop("early_now", None)
                    save_state(STATE)
                return self.send(200, self.view())
            if self.path.startswith("/api/commutes/") and self.path.endswith("/shifts"):   # {"on": bool}: make an existing daily alert follow the Shifts tab, or go back to its own days
                cid = self.path.split("/")[3]; on = bool(self.body().get("on"))
                with LOCK:
                    for x in STATE["commutes"]:
                        if x["id"] == cid:
                            if on: x["shifts"] = True
                            else: x.pop("shifts", None)
                    save_state(STATE)
                return self.send(200, self.view())
            if self.path.startswith("/api/commutes/") and self.path.endswith("/edit"):   # change a daily alert in place (same id, linked repeat, early-notice settings and shifts choice stay): any of name, time ("HH:MM"), mode, days
                cid = self.path.split("/")[3]; b = self.body()
                with LOCK:
                    for x in STATE["commutes"]:
                        if x["id"] != cid: continue
                        new = {}
                        if "name" in b: new["name"] = str(b["name"]).strip()[:30] or x.get("name", "Commute")
                        if "time" in b:
                            hh, mm = str(b["time"]).split(":"); secs = int(hh) * 3600 + int(mm) * 60
                            if not 0 <= secs < 86400: raise ValueError
                            new["time"] = secs
                        if "mode" in b:
                            if b["mode"] not in ("arrive", "depart") or (b["mode"] == "arrive" and not x.get("to")): raise ValueError
                            new["mode"] = b["mode"]
                            if b["mode"] == "arrive": new["follow"] = False
                        if "days" in b and not x.get("weeks"):   # a rota (weeks pattern) keeps its own days
                            days = sorted({int(d) for d in b["days"] if 0 <= int(d) <= 6})
                            if not days: raise ValueError
                            new["days"] = days
                        x.update(new); x.pop("early_now", None)
                        if x.get("mode") == "arrive": x["early"] = False
                    save_state(STATE)
                return self.send(200, self.view())
            if self.path.startswith("/api/commutes/") and self.path.endswith("/toggle"):
                cid = self.path.split("/")[3]
                with LOCK:
                    for x in STATE["commutes"]:
                        if x["id"] == cid: x["on"] = not x.get("on", True)
                    save_state(STATE)
                return self.send(200, self.view())
            if self.path == "/api/trainfile":
                if trainfile.status()["busy"]: return self.send(409, {"error": "The last file is still being read, try again in a minute"})
                trainfile.save(self.rfile, int(self.headers.get("Content-Length") or 0)); trainfile.start(); start_train_index()
                return self.send(200, dict(trainfile.status(), index=trainindex.status(), inbox=trainfile.inbox_status()))
            if self.path == "/api/trainfile/inbox":   # "Check now": look in the inbox straight away (twice, so a file that is already finished counts)
                train_inbox_once(); train_inbox_once()
                return self.send(200, dict(trainfile.status(), index=trainindex.status(), inbox=trainfile.inbox_status()))
            if self.path == "/api/trainfile/index":
                if not trainfile.status()["have"]: return self.send(409, {"error": "Upload the timetable zip first"})
                if not start_train_index(): return self.send(409, {"error": "The index is already being built"})
                return self.send(200, dict(trainfile.status(), index=trainindex.status(), inbox=trainfile.inbox_status()))
            m = re.fullmatch(r"/api/notes/([A-Za-z0-9_-]{1,40})/img", self.path)
            if m:
                n = int(self.headers.get("Content-Length") or 0)
                if n < 4 or n > 800000: raise ValueError("size")
                data = self.rfile.read(n)
                if data[:3] != b"\xff\xd8\xff": raise ValueError("not a jpeg")
                with LOCK:
                    note = next((x for x in STATE["notes"] if x["id"] == m.group(1)), None)
                    if not note: return self.send(404, {"error": "note not found"})
                    imgs = note.setdefault("imgs", [])
                    if len(imgs) >= 4: return self.send(409, {"error": "4 photos per note"})
                    k = next(i for i in range(4) if f"{note['id']}-{i}.jpg" not in imgs)
                    name = f"{note['id']}-{k}.jpg"
                    os.makedirs(IMG_DIR, exist_ok=True)
                    with open(os.path.join(IMG_DIR, name), "wb") as f: f.write(data)
                    imgs.append(name); save_state(STATE)
                    return self.send(200, {"items": list(STATE["notes"]), "name": name})
            if self.path == "/api/notes":
                b = self.body()
                nid = str(b.get("id", ""))[:40]
                txt = str(b.get("text", "")).strip()[:6000]
                if not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", nid) or not txt: raise ValueError
                kind = "report" if b.get("kind") == "report" else "note"
                try: t = int(b.get("t", 0))
                except (TypeError, ValueError): t = 0
                if not t: t = int(time.time() * 1000)
                with LOCK:
                    old = next((n for n in STATE["notes"] if n["id"] == nid), None)
                    if not old and len(STATE["notes"]) >= lim("notes"): return self.send(400, {"error": "too many notes"})
                    new = {"id": nid, "kind": kind, "text": txt, "t": t}
                    if old and old.get("imgs"): new["imgs"] = old["imgs"]
                    if old and old.get("num"):
                        new["num"] = old["num"]
                        if old.get("pfx"): new["pfx"] = old["pfx"]
                    else: STATE["fseq"] = STATE.get("fseq", 0) + 1; new["num"] = STATE["fseq"]; new["pfx"] = "FT"
                    srt = sorted([n for n in STATE["notes"] if n["id"] != nid] + [new], key=lambda n: n["t"])
                    for n in srt[:-500]: rm_imgs(n)
                    STATE["notes"] = srt[-500:]
                    save_state(STATE)
                    return self.send(200, {"items": list(STATE["notes"])})
            if self.path == "/api/notify-test":
                link, msg = (PUBLIC + "/") if PUBLIC else None, "Test message from the bus tracker"
                try:  # use a real live bus near the timetable centre so the test link also follows a bus
                    c = timetable()["centre"]; bs = [b for b in fetch_buses(c[0], c[1]) if b["id"]]
                    if bs and PUBLIC:
                        b = bs[0]; link = f"{PUBLIC}/#map=17/{b['lat']:.5f}/{b['lon']:.5f}&route={urllib.parse.quote(b['line'])}&follow={urllib.parse.quote(b['id'])}"
                        msg = f"Test: follow route {b['line']}"
                except Exception:
                    pass
                return self.send(200, {"sent": notify("Bus tracker", msg, link)})
        except Exception:
            return self.send(400, {"error": "bad request"})
        self.send(404, {"error": "not found"})

    def _do_DELETE(self):
        if self.path == "/api/trainfile":
            if trainfile.status()["busy"]: return self.send(409, {"error": "Still reading the file, try again in a minute"})
            trainfile.delete(); return self.send(200, dict(trainfile.status(), index=trainindex.status(), inbox=trainfile.inbox_status()))
        if self.path == "/api/trainfile/index":
            if trainindex.status()["busy"]: return self.send(409, {"error": "Still building, try again in a minute"})
            trainindex.delete(); return self.send(200, dict(trainfile.status(), index=trainindex.status(), inbox=trainfile.inbox_status()))
        if self.path.startswith("/api/areas/"):
            try: areas.delete(self.path.rsplit("/", 1)[-1])
            except RuntimeError: return self.send(409, {"error": "A download is running, try again when it has finished"})
            except ValueError as e: return self.send(400, {"error": str(e)})
            return self.send(200, areas.status())
        m = re.fullmatch(r"/api/notes/([A-Za-z0-9_-]{1,40})/img/([A-Za-z0-9_-]{1,40}-[0-9]\.jpg)", self.path)
        if m:
            code, payload = del_note_img(m.group(1), m.group(2))
            return self.send(code, payload)
        if self.path == "/api/notes" or self.path.startswith("/api/notes/"):
            nid = self.path.rsplit("/", 1)[-1] if self.path != "/api/notes" else None
            with LOCK:
                for n in STATE["notes"]:
                    if nid is None or n["id"] == nid: rm_imgs(n)
                STATE["notes"] = [n for n in STATE["notes"] if nid is not None and n["id"] != nid]; save_state(STATE)
                return self.send(200, {"items": list(STATE["notes"])})
        if self.path == "/api/reminders":
            with LOCK: STATE["reminders"] = []; save_state(STATE)
            return self.send(200, {"ok": True})
        if self.path.startswith("/api/alerts/"):
            aid = self.path.rsplit("/", 1)[-1]
            with LOCK:
                STATE["alerts"] = [a for a in STATE["alerts"] if a["id"] != aid]; save_state(STATE)
            return self.send(200, self.view())
        if self.path.startswith("/api/commutes/"):
            cid = self.path.rsplit("/", 1)[-1]
            with LOCK:
                STATE["commutes"] = [c for c in STATE["commutes"] if c["id"] != cid]; save_state(STATE)
            return self.send(200, self.view())
        self.send(404, {"error": "not found"})


# ----- the demo account: read-only apart from its own saved places, trips and stops; wiped every 24 hours -----
PREF_KEYS = ("bt-theme", "bt-style", "bt-pace", "bt-clock", "bt-start", "bt-text", "bt-pinshw", "bt-awake", "bt-read", "bt-autoupd", "jstart", "bt-shmode", "bt-backup-last", "bt-backup-snooze")
DEMO_GET = ("/bods", "/api/state", "/api/areas", "/api/shapes", "/api/outbox", "/api/disruptions", "/api/weather", "/api/geocode", "/api/pois", "/api/walk", "/api/shifts", "/api/timetable/days")
DEMO_PUT = ("/api/places", "/api/journeys", "/api/favs", "/api/shifts")


DEMO_CAP = {"/bods": 1500, "/api/geocode": 40, "/api/walk": 80, "/api/weather": 40}   # all demo visitors together, per hour: place search, walking routes and weather use the stack's keys and services
_DEMO_USED = {}


def demo_budget(path):
    """False once the demo has used its hourly share of a service that spends the stack's quota."""
    cap = DEMO_CAP.get(path)
    if cap is None: return True
    now = time.time()
    with LOCK:
        h = [t for t in _DEMO_USED.get(path, []) if now - t < 3600]
        if len(h) >= cap: _DEMO_USED[path] = h; return False
        h.append(now); _DEMO_USED[path] = h; return True


def demo_allowed(method, path):
    """What the demo user may call. Everything else (settings, alerts, repeats, notes, notification tests, map data, status, keys, accounts) is refused,
    so nothing can reach Gotify or ntfy, spend a download, or change what other people see."""
    if method == "GET": return path in DEMO_GET
    return method == "PUT" and path in DEMO_PUT


def reset_demo():
    """Forget everything the demo account saved and sign everyone out of it."""
    u = next((x for x in accounts.users() if x.get("demo")), None)
    if not u: return
    with LOCK:
        _USTATES.pop(u["id"], None); _USECRETS.pop(u["id"], None)
        import shutil; shutil.rmtree(_udir(u["id"]), ignore_errors=True)
    with OUT_LOCK: OUTBOX[:] = [x for x in OUTBOX if x.get("u") != u["id"]]
    accounts.end_all(u["id"])


def demo_loop():
    while True:
        time.sleep(600)
        try:
            if accounts.demo_due(): reset_demo(); accounts.demo_reset_stamp()
        except Exception as e: log("demo reset failed:", repr(e)[:100])


def warm_shapes():
    """Keep the route-shape files loaded so the first route drawn after a restart or the nightly build is not slow."""
    while True:
        try:
            d = os.path.join(DATA, "shapes")
            for fn in (os.listdir(d) if os.path.isdir(d) else []):
                if not fn.endswith(".json"): continue
                tg, fp = fn[:-5], os.path.join(d, fn)
                try:
                    mt = os.path.getmtime(fp)
                    if tg not in SHAPES or SHAPES[tg][0] != mt:
                        with open(fp) as f: SHAPES[tg] = (mt, json.load(f))
                except (OSError, ValueError): pass
        except Exception as e: log("warm_shapes:", repr(e)[:120])
        time.sleep(300)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    for d in data_check():
        if not d["ok"]: log("WARNING: cannot write to", d["path"], "(" + d["why"] + "). The app runs as user 1000: run  chown -R 1000:1000  on the folder behind it, then restart.")
    accounts.mark_existing_set_up()
    threading.Thread(target=watcher, daemon=True).start()
    threading.Thread(target=areas.nightly_loop, daemon=True).start()
    threading.Thread(target=train_age_loop, daemon=True).start()
    threading.Thread(target=train_inbox_loop, daemon=True).start()
    threading.Thread(target=disruptions.loop, daemon=True).start()
    threading.Thread(target=cancellations.loop, daemon=True).start()
    threading.Thread(target=updatecheck.loop, daemon=True).start()
    threading.Thread(target=providers.tg_loop, args=(tg_connected,), daemon=True).start()
    threading.Thread(target=warm_shapes, daemon=True).start()
    history.ENABLED = history.switch_info(DATA)["on"]
    if history.ENABLED:
        history.init(DATA, KEY, log, areas.area_boxes, timetable, sys.modules[__name__])   # the lateness recorder: its own thread, its own file
        threading.Thread(target=history.loop, daemon=True).start()
    else: log("bus record switched off (BUS_RECORD=0, or a new server with BUS_RECORD unset); no recorder, archive or history pages")
    threading.Thread(target=demo_loop, daemon=True).start()
    log(f"bus-tracker API on :{port}; Gotify {'on' if gurl() and gtok() else 'NOT configured'}; ntfy {'on' if nurl() and ntopic() else 'off'}; BODS key {'set' if KEY else 'MISSING'}")
    ThreadingHTTPServer(("0.0.0.0", port), H).serve_forever()
