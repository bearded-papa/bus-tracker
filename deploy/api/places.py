"""Places of interest (stations, cinemas, shops...) saved on the server from OpenStreetMap, so the map layer does not depend on a busy public server.

Every night, after the timetable update, the places inside the downloaded areas are fetched from Overpass in small tiles (a fixed grid) and
saved in DATA_DIR/places.json. A tile that cannot be fetched keeps its previous places, so one bad night loses nothing. The map layer reads
this saved copy; only a look outside the downloaded areas asks Overpass live (see server.pois).
"""
import json, math, os, re, threading, time, urllib.error, urllib.parse, urllib.request

# category -> (map group, OpenStreetMap tag filters). Groups colour the pins: t transport, s shops and fun, g services.
POI_KINDS = {
    "st": ("t", [("railway", "station")]),
    "bu": ("t", [("amenity", "bus_station")]),
    "ci": ("s", [("amenity", "cinema|theatre")]),
    "sh": ("s", [("shop", "mall|department_store")]),
    "su": ("s", [("shop", "supermarket")]),
    "pu": ("s", [("amenity", "pub|cafe|bar")]),
    "ho": ("g", [("amenity", "hospital")]),
    "ph": ("g", [("amenity", "pharmacy")]),
    "sc": ("g", [("amenity", "school|college|university")]),
    "li": ("g", [("amenity", "library")]),
    "ba": ("g", [("amenity", "bank")]),
}
# one or more Overpass servers, comma separated: the next is tried when one fails (kumi.systems is now called private.coffee)
URLS = [u.strip() for u in os.environ.get("OVERPASS_URL", "https://overpass-api.de/api/interpreter,https://overpass.private.coffee/api/interpreter").split(",") if u.strip()]
ENABLED = os.environ.get("OSM_SEARCH", "1") != "0"
UA = "bus-tracker/1.0 (private journey planner; github.com/bearded-papa/bus-tracker)"
TILE_LAT, TILE_LON = 0.2, 0.3          # the fixed grid, about 22 km by 19 km
TILE_MAX_ITEMS = 10000
BUDGET = 45 * 60                        # seconds one nightly run may spend; tiles not reached keep their old places
SPACING = 3.0                           # seconds between requests to a public server
WAITS = (5, 15, 30)                     # pauses before the 2nd, 3rd and 4th try of a tile

DATA = "/data"
_log = print
_LOCK = threading.RLock()
_STORE = {"mt": None, "tiles": {}, "made": 0}
PROG = {"running": False, "done": 0, "total": 0, "ok": 0, "failed": 0}      # shown on the Map data page while a download runs
LAST = {"at": 0, "ok": 0, "failed": 0, "tiles": 0, "error": "", "seconds": 0}


def init(data_dir, log):
    global DATA, _log
    DATA, _log = data_dir, log


def poi_kind(tags):
    """Which category an OpenStreetMap element belongs to, or None."""
    for k, (_, filters) in POI_KINDS.items():
        for key, vals in filters:
            if tags.get(key) in vals.split("|"): return k
    return None


def pfile(): return os.path.join(DATA, "places.json")


def tile_key(iy, ix): return "%d,%d" % (iy, ix)
def tile_box(iy, ix): return (iy * TILE_LAT, ix * TILE_LON, (iy + 1) * TILE_LAT, (ix + 1) * TILE_LON)   # south, west, north, east
def tile_of(lat, lon): return math.floor(lat / TILE_LAT), math.floor(lon / TILE_LON)


def tiles_for(boxes):
    """Tiles that touch any (south, west, north, east) box."""
    out = set()
    for s, w, n, e in boxes:
        y0, x0 = tile_of(s, w); y1, x1 = tile_of(n, e)
        for iy in range(y0, y1 + 1):
            for ix in range(x0, x1 + 1): out.add((iy, ix))
    return out


# ---------- the saved copy ----------
def _load():
    """The saved places, re-read only when the file changed."""
    with _LOCK:
        try: mt = os.stat(pfile()).st_mtime
        except OSError: _STORE.update(mt=None, tiles={}, made=0); return _STORE
        if mt == _STORE["mt"]: return _STORE
        try:
            with open(pfile()) as f: d = json.load(f)
            _STORE.update(mt=mt, tiles=d.get("tiles") or {}, made=d.get("made") or 0)
        except (OSError, ValueError):
            _STORE.update(mt=None, tiles={}, made=0)
        return _STORE


def _save(tiles, made):
    tmp = pfile() + ".tmp"
    os.makedirs(os.path.dirname(os.path.abspath(pfile())), exist_ok=True)
    with open(tmp, "w") as f: json.dump({"made": made, "tiles": tiles}, f, separators=(",", ":"))
    os.replace(tmp, pfile())
    with _LOCK: _STORE["mt"] = None      # re-read next time


def query(s, w, n, e, kinds, limit=150):
    """Saved places of these kinds inside the box, nearest the middle first; None when the middle of the box is not covered by the saved copy."""
    st = _load()["tiles"]
    cy, cx = (s + n) / 2, (w + e) / 2
    if tile_key(*tile_of(cy, cx)) not in st: return None
    out = []
    for iy, ix in tiles_for([(s, w, n, e)]):
        for k, name, kind, la, lo in (st.get(tile_key(iy, ix)) or {}).get("items") or []:
            if k in kinds and s <= la <= n and w <= lo <= e: out.append((k, name, kind, la, lo))
    out.sort(key=lambda t: (t[3] - cy) ** 2 + ((t[4] - cx) * 0.6) ** 2)
    return [{"k": k, "g": POI_KINDS[k][0], "name": name, "kind": kind, "lat": la, "lon": lo} for k, name, kind, la, lo in out[:limit]]


def stats():
    st = _load()
    return {"tiles": len(st["tiles"]), "places": sum(len(t.get("items") or []) for t in st["tiles"].values()), "made": st["made"], "last": dict(LAST)}


# ---------- fetching ----------
def _tile_query(box):
    b = "%.4f,%.4f,%.4f,%.4f" % box
    parts = "".join('nwr["%s"="%s"]["name"](%s);' % (key, v, b) for _, filters in POI_KINDS.values() for key, vals in filters for v in vals.split("|"))
    return "[out:json][timeout:60];(%s);out center %d;" % (parts, TILE_MAX_ITEMS)


def _parse(data):
    items, seen = [], set()
    for el in data.get("elements") or []:
        tags = el.get("tags") or {}
        name = str(tags.get("name") or "").strip()
        k = poi_kind(tags)
        c = el.get("center") or el
        try: la, lo = float(c["lat"]), float(c["lon"])
        except (KeyError, TypeError, ValueError): continue
        if not name or not k: continue
        key = (name.lower(), k, round(la, 3), round(lo, 3))
        if key in seen: continue
        seen.add(key)
        kind = next((tags.get(a) for a in ("amenity", "shop", "railway") if tags.get(a)), "")
        items.append([k, name[:80], str(kind).replace("_", " "), round(la, 6), round(lo, 6)])
    return items


def _why(raw, ex):
    if isinstance(ex, urllib.error.HTTPError): return "returned %s" % ex.code
    if isinstance(ex, json.JSONDecodeError):
        snip = " ".join(re.sub(r"<[^>]+>", " ", raw[:4000].decode("utf-8", "replace")).split())
        m = re.search(r"(runtime error|remark|error)\b.*", snip, re.I)
        return "sent something that is not JSON: %s" % ((m.group(0) if m else snip)[:100] or "(empty)")
    return type(ex).__name__


def fetch_tile(box, sleep=time.sleep):
    """The places in one tile; raises RuntimeError naming each server's failure after four tries."""
    body = urllib.parse.urlencode({"data": _tile_query(box)}).encode()
    fails = []
    for attempt in range(len(WAITS) + 1):
        if attempt: sleep(WAITS[attempt - 1])
        url = URLS[attempt % len(URLS)]
        host = urllib.parse.urlparse(url).hostname
        raw = b""
        try:
            req = urllib.request.Request(url, data=body, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=75) as r: raw = r.read(30_000_000)
            return _parse(json.loads(raw))
        except Exception as ex:
            fails.append("%s %s" % (host, _why(raw, ex)))
    raise RuntimeError("; ".join(dict.fromkeys(fails))[:300])


RUNNING = threading.Lock()


def refresh(boxes, progress=None, sleep=time.sleep, now=time.time, fresh=12 * 3600):
    """Fetch every tile touching the boxes, oldest first, within BUDGET seconds; a tile fetched less than `fresh` seconds ago is left alone. Returns the stats; never raises."""
    t0 = now()
    PROG.update(running=True, done=0, total=0, ok=0, failed=0)
    res = {"at": int(t0), "ok": 0, "failed": 0, "tiles": 0, "error": "", "seconds": 0}
    try:
        need = sorted(tiles_for(boxes))
        st = _load()
        tiles = {k: v for k, v in st["tiles"].items()}
        keys = [tile_key(*t) for t in need]
        order = sorted(zip(need, keys), key=lambda p: (tiles.get(p[1]) or {}).get("at", 0))
        order = [p for p in order if t0 - (tiles.get(p[1]) or {}).get("at", 0) >= fresh]
        res["tiles"] = len(order); res["skipped"] = len(need) - len(order); PROG["total"] = len(order)
        for i, ((iy, ix), key) in enumerate(order):
            if now() - t0 > BUDGET:
                res["error"] = res["error"] or "ran out of time; %d tiles keep yesterday's places" % (len(order) - i)
                break
            PROG["done"] = i
            if progress: progress(i, len(order))
            try:
                items = fetch_tile(tile_box(iy, ix), sleep)
                tiles[key] = {"at": int(now()), "items": items}; res["ok"] += 1
            except Exception as ex:
                res["failed"] += 1; res["error"] = str(ex)[:300]
                _log("places: tile", key, "failed:", res["error"])
            PROG.update(done=i + 1, ok=res["ok"], failed=res["failed"])
            if (i + 1) % 10 == 0: _save(tiles, int(now()))
            sleep(SPACING)
        for key in [k for k in tiles if k not in set(keys)]: del tiles[key]       # tiles no longer inside a downloaded area
        if res["ok"] or len(tiles) != len(st["tiles"]): _save(tiles, int(now()))
    except Exception as ex:
        res["error"] = ("%s: %s" % (type(ex).__name__, ex))[:300]
        _log("places refresh crashed:", res["error"])
    res["seconds"] = round(now() - t0, 1)
    LAST.update(res); PROG["running"] = False
    _log("places: %d of %d tiles fetched, %d failed, %d already fresh, in %.0f s" % (res["ok"], res["tiles"], res["failed"], res.get("skipped", 0), res["seconds"]))
    return res
