#!/usr/bin/env python3
"""bus-tracker API: keeps your saved routes and bus alerts on the server, and sends alerts through Gotify.

Standard library only. Reached only through nginx (/api/), which sits behind Pangolin's login, so there is
no login code here. Single user: everyone who gets through the login shares one state.

Environment:
  BODS_API_KEY     key for the live bus feed (same variable the nginx container uses)
  OS_API_KEY       optional: OS Data Hub key (Places API) so the search box can find street addresses
  GOTIFY_URL       e.g. https://gotify.example.com   (alerts are pushed here)
  GOTIFY_TOKEN     a Gotify application token
  DATA_DIR         where state.json lives (default /data)
  TIMETABLE        path to timetable.json made by make-timetable.py (default /site/data/timetable.json)
                   (the Map data page also writes it, so mount that folder read-write; areas live in DATA_DIR/areas)
  PUBLIC_URL       the address you open the bus tracker at (e.g. https://bus.example.com); alerts then carry a link
  ALERT_LEAD_SECONDS (default 180), POLL_SECONDS (default 10)
"""
import areas, disruptions, re, datetime, json, math, os, sys, threading, time, urllib.error, urllib.parse, urllib.request, uuid
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from zoneinfo import ZoneInfo

DATA = os.environ.get("DATA_DIR", "/data")
TT_PATH = os.environ.get("TIMETABLE", "/site/data/timetable.json")
KEY = os.environ.get("BODS_API_KEY", "")
OSKEY = os.environ.get("OS_API_KEY", "")
GURL = os.environ.get("GOTIFY_URL", "").rstrip("/")
GTOK = os.environ.get("GOTIFY_TOKEN", "")
PUBLIC = os.environ.get("PUBLIC_URL", "").rstrip("/")
LEAD = int(os.environ.get("ALERT_LEAD_SECONDS", "180"))
EVERY = int(os.environ.get("POLL_SECONDS", "10"))
BODS = "https://data.bus-data.dft.gov.uk/api/v1/datafeed/"
LON = ZoneInfo("Europe/London")
LOCK = threading.RLock()
STATE_FILE = os.path.join(DATA, "state.json")


def log(*a): print(time.strftime("%H:%M:%S"), *a, flush=True)


# ---------- address search (OS Places API) ----------
GEO_CACHE, GEO_HITS = {}, []
GEO_MAX_PER_HOUR = 300  # safety cap so a runaway page cannot burn the OS quota


def _title(t):
    out = []
    for w in t.split(" "):
        out.append(w if re.fullmatch(r"[A-Z]{1,2}\d[A-Z\d]?", w) or re.fullmatch(r"\d[A-Z]{2}", w) else w.capitalize())
    return " ".join(out)


def geocode(q):
    """Free-text UK address search. Returns (status, body). The key never leaves this container."""
    if not OSKEY: return 501, {"error": "OS_API_KEY is not set"}
    q = " ".join(q.split())[:80]
    if len(q) < 3: return 200, {"items": []}
    now = time.time()
    hit = GEO_CACHE.get(q.lower())
    if hit and now - hit[0] < 3600: return 200, {"items": hit[1]}
    GEO_HITS[:] = [t for t in GEO_HITS if now - t < 3600]
    if len(GEO_HITS) >= GEO_MAX_PER_HOUR: return 429, {"error": "address search limit reached for this hour"}
    GEO_HITS.append(now)
    url = "https://api.os.uk/search/places/v1/find?" + urllib.parse.urlencode({"query": q, "maxresults": 6, "output_srs": "WGS84", "key": OSKEY})
    try:
        with urllib.request.urlopen(url, timeout=8) as r: data = json.load(r)
    except urllib.error.HTTPError as e:
        log("geocode: OS API returned", e.code)
        return 502, {"error": "OS API returned %s" % e.code}
    except Exception as e:
        log("geocode failed:", type(e).__name__)
        return 502, {"error": "OS API unreachable"}
    items = []
    for x in data.get("results") or []:
        d = x.get("DPA") or {}
        if d.get("LAT") is None or d.get("LNG") is None: continue
        parts = [p.strip() for p in str(d.get("ADDRESS", "")).split(",") if p.strip()]
        if not parts: continue
        name = parts.pop(0)
        if re.fullmatch(r"\d+[A-Za-z]?", name) and len(parts) > 1: name += " " + parts.pop(0)
        items.append({"name": _title(name), "sub": ", ".join(_title(p) if i < len(parts) - 1 else p for i, p in enumerate(parts)), "lat": float(d["LAT"]), "lon": float(d["LNG"])})
    if len(GEO_CACHE) > 200: GEO_CACHE.clear()
    GEO_CACHE[q.lower()] = (now, items)
    return 200, {"items": items}


# ---------- state ----------
def load_state():
    try:
        with open(STATE_FILE) as f:
            s = json.load(f)
    except Exception:
        s = {}
    s.setdefault("favs", []); s.setdefault("alerts", []); s.setdefault("places", {}); s.setdefault("commutes", [])
    return s


def save_state(s):
    os.makedirs(DATA, exist_ok=True)
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w") as f: json.dump(s, f)
    os.replace(tmp, STATE_FILE)


STATE = load_state()
areas.init(DATA, TT_PATH, KEY, log)
disruptions.init(KEY, log)


# ---------- timetable ----------
class TT:
    mtime = 0; data = None; stops = {}; trips = {}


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
    return TT.data


# ---------- geometry (same maths as the page) ----------
def rad(x): return x * math.pi / 180


def dist_m(a, b, c, d):
    x, y = rad(c - a), rad(d - b)
    q = math.sin(x / 2) ** 2 + math.cos(rad(a)) * math.cos(rad(c)) * math.sin(y / 2) ** 2
    return 12742000 * math.asin(math.sqrt(q))


def seg_frac(lat, lon, a, b):
    c = math.cos(rad(a[1])); ax, bx = a[2] * c, b[2] * c
    dx, dy = bx - ax, b[1] - a[1]; q = dx * dx + dy * dy
    if not q: return 0
    return max(0, min(1, ((lon * c - ax) * dx + (lat - a[1]) * dy) / q))


def uk_secs(dt):
    d = dt.astimezone(LON)
    return d.hour * 3600 + d.minute * 60 + d.second


def parse_time(s):
    try:
        return datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))
    except Exception:
        return None


def locate(d, trip, bus):
    """(distance m, position along the trip in stops, scheduled seconds there) of the closest point on the route, or None."""
    idx, tm = trip[5], trip[6]; stops = d["stops"]; best = None
    for k in range(len(idx)):
        a = stops[idx[k]]
        if k + 1 < len(idx):
            b = stops[idx[k + 1]]; f = seg_frac(bus["lat"], bus["lon"], a, b)
            dd = dist_m(bus["lat"], bus["lon"], a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f)
            if best is None or dd < best[0]: best = (dd, k + f, tm[k] + (tm[k + 1] - tm[k]) * f)
        else:
            dd = dist_m(bus["lat"], bus["lon"], a[1], a[2])
            if best is None or dd < best[0]: best = (dd, k, tm[k])
    return best


def estimate(d, trip, bus, j):
    """Seconds late (negative = early), 'passed', or None when the bus is not on the route near here."""
    best = locate(d, trip, bus)
    if best is None or best[0] > 300: return None
    if best[1] > j + 0.02: return "passed"
    rec = parse_time(bus["time"]) if bus.get("time") else None
    now = uk_secs(rec) if rec else uk_secs(datetime.datetime.now(datetime.timezone.utc))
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
        OUTBOX.append({"id": OUT_N[0], "t": int(time.time()), "title": title, "message": message, "link": link})
        del OUTBOX[:-50]


def notify(title, message, link=None):
    outbox_add(title, message, link)
    if not (GURL and GTOK):
        log("Gotify not configured; browser notification queued:", message); return True
    body = {"title": title, "message": message, "priority": 8}
    if link:
        body["message"] = f"{message}\n\n[Open the map]({link})"
        body["extras"] = {"client::display": {"contentType": "text/markdown"},
                          "client::notification": {"click": {"url": link}}}
    req = urllib.request.Request(GURL + "/message", method="POST",
                                 data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", "X-Gotify-Key": GTOK})
    try:
        with urllib.request.urlopen(req, timeout=15) as r: return 200 <= r.status < 300
    except Exception as e:
        log("Gotify failed:", e); return False


# ---------- watcher ----------
def check_alerts():
    d = timetable()
    with LOCK:
        alerts = list(STATE["alerts"])
    if not alerts or not d: return
    today = datetime.datetime.now(LON).strftime("%Y-%m-%d")
    now = uk_secs(datetime.datetime.now(datetime.timezone.utc))
    cache, changed, drop = {}, False, set()
    for al in alerts:
        si = TT.stops.get(al["stop"]); ti = TT.trips.get((al["route"].lower(), al["origin"], al["start"]))
        if al.get("date") != today or si is None or ti is None:
            drop.add(al["id"]); continue
        trip = d["trips"][ti]; j = trip[5].index(si) if si in trip[5] else -1
        if j < 0: drop.add(al["id"]); continue
        ts = trip[6][j]
        if now > ts + 3600: drop.add(al["id"]); continue
        if si not in cache:
            st = d["stops"][si]
            try: cache[si] = fetch_buses(st[1], st[2])
            except Exception as e: log("BODS fetch failed:", e); cache[si] = []
        bus = match_bus(cache[si], trip[0], trip[3], trip[4])
        eta, ok = ts - now, False
        if bus:
            e = estimate(d, trip, bus, j)
            if e == "passed": drop.add(al["id"]); continue
            if e is not None: eta, ok = ts + e - now, True
        al["eta"], al["ok"] = int(eta), ok
        away = None
        if bus:
            loc = locate(d, trip, bus)
            if loc and loc[0] <= 300: away = max(0, j - int(loc[1] + 0.02))
        if eta <= LEAD and eta > -600:
            mins = max(1, round(eta / 60))
            msg = f"{al['label']}: {'due now' if eta < 45 else 'about ' + str(mins) + ' min'}{'' if ok else ' (scheduled)'}"
            if away is not None and away > 0 and eta >= 45: msg += f" · {away} stop{'s' if away != 1 else ''} away"
            if bus and PUBLIC:
                link = f"{PUBLIC}/#map=17/{bus['lat']:.5f}/{bus['lon']:.5f}&route={urllib.parse.quote(trip[0])}" + (f"&follow={urllib.parse.quote(bus['id'])}" if bus.get("id") else "")
            elif PUBLIC:
                st = d["stops"][si]; link = f"{PUBLIC}/#map=17/{st[1]:.5f}/{st[2]:.5f}&route={urllib.parse.quote(trip[0])}"
            else:
                link = None
            if notify("Bus coming", msg, link):
                log("alert sent:", msg); drop.add(al["id"])
            else:
                al["fails"] = al.get("fails", 0) + 1
                if al["fails"] >= 5: drop.add(al["id"])
        changed = True
    with LOCK:
        live = {a["id"]: a for a in alerts}
        STATE["alerts"] = [live[a["id"]] if a["id"] in live else a for a in STATE["alerts"] if a["id"] not in drop]
        save_state(STATE)


# ---------- commute rules: set an alert for the first bus after a chosen time on chosen days ----------
_last_try = {}


def check_commutes():
    d = timetable()
    with LOCK: rules = [dict(r) for r in STATE["commutes"]]
    if not rules or not d: return
    nowdt = datetime.datetime.now(LON); today = nowdt.strftime("%Y-%m-%d")
    if d.get("date") != today: return        # the timetable must be for today
    now = nowdt.hour * 3600 + nowdt.minute * 60 + nowdt.second
    for r in rules:
        if not r.get("on", True) or r.get("last") == today or nowdt.weekday() not in r["days"]: continue
        mode = r.get("mode", "depart"); to = r.get("to") or ""
        lo, hi = (r["time"], r["time"] + 45 * 60) if mode == "depart" else (r["time"] - 90 * 60, r["time"])
        if now < lo or now > hi: continue
        if time.time() - _last_try.get(r["id"], 0) < 60: continue
        _last_try[r["id"]] = time.time()
        si = TT.stops.get(r["stop"]); tsi = TT.stops.get(to) if to else None
        if si is None or (to and tsi is None): continue
        want = {x.lower() for x in re.split(r"[ ,]+", r.get("route", "")) if x}
        best = None
        for t in d["trips"]:
            if want and str(t[0]).lower() not in want: continue
            if si not in t[5]: continue
            j = t[5].index(si); ts = t[6][j]
            if tsi is not None:
                if tsi not in t[5] or t[5].index(tsi) <= j: continue
                arr = t[6][t[5].index(tsi)]
            else:
                arr = None
            if mode == "depart":
                if ts >= max(r["time"], now) - 60 and (best is None or ts < best[0]): best = (ts, t, arr)
            else:
                if arr is not None and arr <= r["time"] and ts >= now - 60 and (best is None or arr > best[2]): best = (ts, t, arr)
        if best is None: continue
        ts, t, arr = best; st = d["stops"][si]
        al = {"stop": r["stop"], "route": str(t[0])[:12], "origin": t[3], "start": int(t[4]), "date": today,
              "label": f"{r['name']}: {t[0]} to {t[1] or '?'} at {st[3]}"[:120]}
        with LOCK:
            if len(STATE["alerts"]) < 20 and not any(all(x[k] == al[k] for k in ("stop", "route", "origin", "start", "date")) for x in STATE["alerts"]):
                al["id"] = uuid.uuid4().hex[:10]; STATE["alerts"].append(al)
            for x in STATE["commutes"]:
                if x["id"] == r["id"]: x["last"] = today
            save_state(STATE)
        link = f"{PUBLIC}/#map=17/{st[1]:.5f}/{st[2]:.5f}&route={urllib.parse.quote(str(t[0]))}" if PUBLIC else None
        notify("Bus tracker", f"{r['name']}: watching the {ts // 3600:02d}:{ts % 3600 // 60:02d} {t[0]} at {st[3]}" + (f", due at {d['stops'][tsi][3]} {arr // 3600:02d}:{arr % 3600 // 60:02d}" if arr is not None else ""), link)


STALE_AFTER = 36 * 3600   # the timetable is rebuilt nightly; older than this means the job is failing
_last_stale_note = 0.0


def check_timetable_age():
    """Send one Gotify message a day while timetable.json is missing or stale."""
    global _last_stale_note
    now = time.time()
    if now - _last_stale_note < 24 * 3600: return
    try: age = now - os.path.getmtime(TT_PATH)
    except OSError: age = None
    if age is None or age > STALE_AFTER:
        _last_stale_note = now
        what = "is missing" if age is None else f"is {int(age // 3600)} hours old"
        notify("Bus tracker", f"The timetable {what}, so stop boards may be out of date. Check bus-tracker-timetable.service.")


def watcher():
    while True:
        try: check_alerts()
        except Exception as e: log("watcher error:", repr(e))
        try: check_commutes()
        except Exception as e: log("commute check error:", repr(e))
        try: check_timetable_age()
        except Exception as e: log("timetable age check error:", repr(e))
        time.sleep(EVERY)


# ---------- HTTP ----------
class H(BaseHTTPRequestHandler):
    server_version = "bus-tracker-api"

    def log_message(self, *a): pass

    def send(self, code, obj=None):
        body = json.dumps(obj if obj is not None else {}).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store"); self.send_header("Content-Length", str(len(body)))
        self.end_headers(); self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 8192: raise ValueError("too big")
        return json.loads(self.rfile.read(n) or b"{}")

    def view(self):
        with LOCK:
            return {"favs": STATE["favs"], "places": STATE["places"], "commutes": STATE["commutes"], "alerts": STATE["alerts"], "notify": bool(GURL and GTOK)}

    def do_GET(self):
        if self.path.split("?")[0] == "/api/state": return self.send(200, self.view())
        if self.path.split("?")[0] == "/api/areas": return self.send(200, areas.status())
        if self.path.split("?")[0] == "/api/outbox":
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try: since = int(q.get("since", ["-1"])[0])
            except ValueError: since = -1
            with OUT_LOCK:
                last = OUT_N[0]
                items = [x for x in OUTBOX if x["id"] > since and time.time() - x["t"] < 86400] if since >= 0 else []
            return self.send(200, {"last": last, "items": items})
        if self.path.split("?")[0] == "/api/disruptions": return self.send(200, disruptions.view())
        if self.path.split("?")[0] == "/api/geocode":
            st, body = geocode(urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("q", [""])[0])
            return self.send(st, body)
        if self.path.split("?")[0] == "/api/health": return self.send(200, {"ok": True})
        self.send(404, {"error": "not found"})

    def do_PUT(self):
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
            if self.path == "/api/favs":
                favs = self.body()
                if not isinstance(favs, list): raise ValueError
                favs = [str(x)[:40] for x in favs if isinstance(x, str)][:50]
                with LOCK: STATE["favs"] = favs; save_state(STATE)
                return self.send(200, self.view())
        except Exception:
            return self.send(400, {"error": "bad request"})
        self.send(404, {"error": "not found"})

    def do_POST(self):
        try:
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
                with LOCK:
                    if len(STATE["alerts"]) >= 20: return self.send(400, {"error": "too many alerts"})
                    for x in STATE["alerts"]:
                        if all(x[k] == al[k] for k in ("stop", "route", "origin", "start", "date")):
                            return self.send(200, self.view())
                    al["id"] = uuid.uuid4().hex[:10]; STATE["alerts"].append(al); save_state(STATE)
                return self.send(200, self.view())
            if self.path == "/api/commutes":
                b = self.body()
                name = str(b.get("name", "")).strip()[:30] or "Commute"
                stop = str(b["stop"]); route = str(b.get("route", "")).strip()[:30]
                days = sorted({int(x) for x in b["days"] if 0 <= int(x) <= 6})
                hh, mm = str(b["time"]).split(":"); secs = int(hh) * 3600 + int(mm) * 60
                to = str(b.get("to") or ""); mode = "arrive" if b.get("mode") == "arrive" else "depart"
                if not re.fullmatch(r"[A-Za-z0-9]{1,24}", stop) or not re.fullmatch(r"[A-Za-z0-9 ,-]*", route) or not days or not 0 <= secs < 86400: raise ValueError
                if (to and not re.fullmatch(r"[A-Za-z0-9]{1,24}", to)) or (mode == "arrive" and not to): raise ValueError
                with LOCK:
                    if len(STATE["commutes"]) >= 10: return self.send(400, {"error": "too many commutes"})
                    STATE["commutes"].append({"id": uuid.uuid4().hex[:10], "name": name, "stop": stop, "to": to, "mode": mode, "route": route, "days": days, "time": secs, "on": True}); save_state(STATE)
                return self.send(200, self.view())
            if self.path.startswith("/api/commutes/") and self.path.endswith("/toggle"):
                cid = self.path.split("/")[3]
                with LOCK:
                    for x in STATE["commutes"]:
                        if x["id"] == cid: x["on"] = not x.get("on", True)
                    save_state(STATE)
                return self.send(200, self.view())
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

    def do_DELETE(self):
        if self.path.startswith("/api/areas/"):
            try: areas.delete(self.path.rsplit("/", 1)[-1])
            except RuntimeError: return self.send(409, {"error": "A download is running, try again when it has finished"})
            except ValueError as e: return self.send(400, {"error": str(e)})
            return self.send(200, areas.status())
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


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    threading.Thread(target=watcher, daemon=True).start()
    threading.Thread(target=areas.nightly_loop, daemon=True).start()
    threading.Thread(target=disruptions.loop, daemon=True).start()
    log(f"bus-tracker API on :{port}; Gotify {'on' if GURL and GTOK else 'NOT configured'}; BODS key {'set' if KEY else 'MISSING'}")
    ThreadingHTTPServer(("0.0.0.0", port), H).serve_forever()
