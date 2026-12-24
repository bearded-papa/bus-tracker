"""Places of interest (stations, cinemas, shops...) saved on the server from OpenStreetMap data files from Geofabrik.

Geofabrik publishes a free extract for each English county (updated daily). About once a week, for each county that touches a downloaded area, the
server downloads that file, reads the named places out of it (a separate process, so its memory is freed afterwards) and keeps only the places inside
the downloaded areas in DATA_DIR/places.json. The map layer reads this saved copy. A county that fails keeps its previous places.

The reader below understands just enough of the .osm.pbf format (protocol buffers inside zlib blocks) and needs nothing but the Python standard library.
Places that are nodes and ways are read; places drawn as relations (a few large multi-part sites) are not.
Run as a script ("python places.py parse in.osm.pbf out.json boxes.json") it is the reading process.
"""
import bisect, json, os, struct, subprocess, sys, threading, time, urllib.error, urllib.request, zlib

# category -> (map group, OpenStreetMap tag filters). Groups colour the pins: t transport, s shops and fun, g services.
# group: t getting around, f food and drink, s shops, h health and services, l learning and fun
POI_KINDS = {
    "st": ("t", [("railway", "station")]),
    "bu": ("t", [("amenity", "bus_station")]),
    "pu": ("f", [("amenity", "pub|bar")]),
    "cf": ("f", [("amenity", "cafe")]),
    "re": ("f", [("amenity", "restaurant|fast_food")]),
    "sh": ("s", [("shop", "mall|department_store")]),
    "su": ("s", [("shop", "supermarket")]),
    "lo": ("s", [("shop", "convenience|bakery|butcher|greengrocer|newsagent|alcohol")]),
    "ho": ("h", [("amenity", "hospital")]),
    "ph": ("h", [("amenity", "pharmacy")]),
    "dc": ("h", [("amenity", "doctors|dentist")]),
    "po": ("h", [("amenity", "post_office")]),
    "ba": ("h", [("amenity", "bank")]),
    "li": ("l", [("amenity", "library")]),
    "sc": ("l", [("amenity", "school|college|university")]),
    "ci": ("l", [("amenity", "cinema|theatre")]),
    "le": ("l", [("leisure", "sports_centre|park")]),
}
KINDS_V = 2        # bump when the kinds change: counties saved with an older list are read again once
INDEX_URL = os.environ.get("GEOFABRIK_INDEX", "https://download.geofabrik.de/index-v1-nogeom.json")
FILE_URL = os.environ.get("GEOFABRIK_URL_TEMPLATE", "https://download.geofabrik.de/europe/united-kingdom/england/{0}/{0}-latest.osm.pbf")
ENABLED = os.environ.get("OSM_SEARCH", "1") != "0"
UA = "bus-tracker/1.0 (private journey planner; github.com/bearded-papa/bus-tracker)"
FRESH = 6 * 24 * 3600          # a county is read again when its places are older than this (about weekly)
PARSE_TIMEOUT = 3 * 3600

DATA = "/data"
_log = print
_LOCK = threading.RLock()
_STORE = {"mt": None, "made": 0, "slugs": {}, "items": [], "lats": []}
RUNNING = threading.Lock()
PROG = {"running": False, "stage": "", "done": 0, "total": 0, "unit": "", "n": 0, "of": 0, "failed": 0}      # shown on the Map data page while it runs
LAST = {"at": 0, "ok": 0, "failed": 0, "slugs": 0, "error": "", "seconds": 0}


def init(data_dir, log):
    global DATA, _log
    DATA, _log = data_dir, log


def poi_kind(tags):
    """Which category an OpenStreetMap element belongs to, or None."""
    for k, (_, filters) in POI_KINDS.items():
        for key, vals in filters:
            if tags.get(key) in vals.split("|"): return k
    return None


_KEYS = {"amenity", "shop", "railway", "leisure", "name"}


def _inside(la, lo, boxes):
    for s, w, n, e in boxes:
        if s <= la <= n and w <= lo <= e: return True
    return False


# ---------- reading a .osm.pbf file ----------
def _vi(buf, i):
    b = buf[i]; i += 1
    if b < 128: return b, i
    r = b & 127; sh = 7
    while True:
        b = buf[i]; i += 1
        r |= (b & 127) << sh
        if b < 128: return r, i
        sh += 7


def _fields(buf, i, end):
    """The fields of one protocol-buffer message: (field number, 0, integer) or (field number, 2, (start, end)); fixed-size fields are skipped."""
    while i < end:
        tag, i = _vi(buf, i)
        fn, wt = tag >> 3, tag & 7
        if wt == 0:
            v, i = _vi(buf, i); yield fn, 0, v
        elif wt == 2:
            ln, i = _vi(buf, i); yield fn, 2, (i, i + ln); i += ln
        elif wt == 1: i += 8
        elif wt == 5: i += 4
        else: raise ValueError("bad protobuf field type %d" % wt)


def _packed(buf, s, e):
    out = []; ap = out.append; i = s
    while i < e:
        b = buf[i]; i += 1
        if b < 128: ap(b); continue
        r = b & 127; sh = 7
        while True:
            b = buf[i]; i += 1
            r |= (b & 127) << sh
            if b < 128: break
            sh += 7
        ap(r)
    return out


def _zz(v): return (v >> 1) ^ -(v & 1)
def _i64(v): return v - (1 << 64) if v >= (1 << 63) else v


def _deltas(buf, s, e):
    """A packed array of zig-zag deltas turned into the running values."""
    out = []; ap = out.append; acc = 0
    for v in _packed(buf, s, e):
        acc += (v >> 1) ^ -(v & 1); ap(acc)
    return out


def _blobs(f):
    """(file offset, blob type, blob bytes) for every block in the file."""
    while True:
        off = f.tell()
        h = f.read(4)
        if len(h) < 4: return
        hd = f.read(struct.unpack(">I", h)[0])
        typ, dsz = "", 0
        for fn, wt, v in _fields(hd, 0, len(hd)):
            if fn == 1: typ = hd[v[0]:v[1]].decode("utf-8", "replace")
            elif fn == 3: dsz = v
        yield off, typ, f.read(dsz)


def _inflate(blob):
    for fn, wt, v in _fields(blob, 0, len(blob)):
        if fn == 1: return blob[v[0]:v[1]]
        if fn == 3: return zlib.decompress(blob[v[0]:v[1]])
        if fn in (4, 5, 6, 7): raise ValueError("this file uses a compression the reader does not know")
    return b""


class _Block:
    """One PrimitiveBlock: its strings, its groups, and how to turn stored numbers into degrees."""
    def __init__(self, data):
        self.d = data; self.strings = []; self.groups = []; gran, lat0, lon0 = 100, 0, 0
        for fn, wt, v in _fields(data, 0, len(data)):
            if fn == 1:
                for f2, w2, v2 in _fields(data, v[0], v[1]):
                    if f2 == 1: self.strings.append(data[v2[0]:v2[1]].decode("utf-8", "replace"))
            elif fn == 2: self.groups.append(v)
            elif fn == 17: gran = v
            elif fn == 19: lat0 = _i64(v)
            elif fn == 20: lon0 = _i64(v)
        self.kidx = {i: s for i, s in enumerate(self.strings) if s in _KEYS}
        self.gran, self.lat0, self.lon0 = gran, lat0, lon0
    def lat(self, raw): return 1e-9 * (self.lat0 + self.gran * raw)
    def lon(self, raw): return 1e-9 * (self.lon0 + self.gran * raw)
    def tags(self, keys, vals):
        t = {}
        for k, v in zip(keys, vals):
            n = self.kidx.get(k)
            if n: t[n] = self.strings[v]
        return t


def _first_id(blk):
    """First node id in a block of nodes (ids are sorted, so this says which ids the block covers), or None for a block of ways."""
    d = blk.d
    for s, e in blk.groups:
        for fn, wt, v in _fields(d, s, e):
            if fn == 2:
                for f2, w2, v2 in _fields(d, v[0], v[1]):
                    if f2 == 1:
                        x, _ = _vi(d, v2[0]); return _zz(x)
            elif fn == 1:
                for f2, w2, v2 in _fields(d, v[0], v[1]):
                    if f2 == 1: return _zz(v2)
    return None


def _node_rows(blk, want=None):
    """Nodes of a block: yields (id, lat, lon, tags) for nodes that carry a tag we look at, and for ids in `want`."""
    d = blk.d
    for s, e in blk.groups:
        for fn, wt, v in _fields(d, s, e):
            if fn == 2:        # dense nodes
                ids = lat = lon = kv = None
                for f2, w2, v2 in _fields(d, v[0], v[1]):
                    if f2 == 1: ids = v2
                    elif f2 == 8: lat = v2
                    elif f2 == 9: lon = v2
                    elif f2 == 10: kv = v2
                tmap = {}                        # index in block -> the tags we look at
                if kv:
                    arr = _packed(d, kv[0], kv[1]); idx = 0; i = 0; n = len(arr)
                    while i < n:
                        if arr[i] == 0: idx += 1; i += 1; continue
                        t = {}
                        while i < n and arr[i] != 0:
                            kn = blk.kidx.get(arr[i])
                            if kn: t[kn] = blk.strings[arr[i + 1]]
                            i += 2
                        if t: tmap[idx] = t
                if not tmap and want is None: continue       # nothing here to read: the coordinates are not decoded at all
                if not (ids and lat and lon): continue
                idl = _deltas(d, ids[0], ids[1])
                la = _deltas(d, lat[0], lat[1]); lo = _deltas(d, lon[0], lon[1])
                for i, nid in enumerate(idl):
                    t = tmap.get(i)
                    if t is not None or (want is not None and nid in want):
                        yield nid, blk.lat(la[i]), blk.lon(lo[i]), t or {}
            elif fn == 1:      # plain nodes (rare)
                nid = la = lo = 0; keys = vals = None
                for f2, w2, v2 in _fields(d, v[0], v[1]):
                    if f2 == 1: nid = _zz(v2)
                    elif f2 == 2: keys = _packed(d, v2[0], v2[1])
                    elif f2 == 3: vals = _packed(d, v2[0], v2[1])
                    elif f2 == 8: la = _zz(v2)
                    elif f2 == 9: lo = _zz(v2)
                t = blk.tags(keys, vals) if keys and vals else {}
                if t or (want is not None and nid in want): yield nid, blk.lat(la), blk.lon(lo), t


def _ways(blk):
    """Ways with a name and a kind of place we want: yields (tags, [3 node ids])."""
    d = blk.d
    for s, e in blk.groups:
        for fn, wt, v in _fields(d, s, e):
            if fn != 3: continue
            keys = vals = refs = None
            for f2, w2, v2 in _fields(d, v[0], v[1]):
                if f2 == 2: keys = v2
                elif f2 == 3: vals = v2
                elif f2 == 8: refs = v2
            if not keys or not vals or not refs: continue
            t = blk.tags(_packed(d, keys[0], keys[1]), _packed(d, vals[0], vals[1]))
            if not t.get("name") or poi_kind(t) is None: continue
            r = _deltas(d, refs[0], refs[1])
            if not r: continue
            n = len(r)
            yield t, [r[0], r[n // 3], r[(2 * n) // 3]]


def _item(t, la, lo):
    k = poi_kind(t)
    name = (t.get("name") or "").strip()
    if not k or not name: return None
    kind = next((t.get(a) for a in ("amenity", "shop", "railway", "leisure") if t.get(a)), "")
    return [k, name[:80], str(kind).replace("_", " "), round(la, 6), round(lo, 6)]


def parse_pbf(path, boxes, progress=lambda pc: None):
    """Named places (nodes and ways) inside the boxes from a .osm.pbf file: a list of [kind, name, what, lat, lon]. progress gets 0 to 100."""
    size = os.path.getsize(path) or 1
    items, seen = [], set()
    def add(t, la, lo):
        if not _inside(la, lo, boxes): return
        it = _item(t, la, lo)
        if not it: return
        key = (it[1].lower(), it[0], round(la, 3), round(lo, 3))
        if key in seen: return
        seen.add(key); items.append(it)
    ways, wanted = [], set()
    node_blocks = []            # (file offset, first node id) of each block of nodes, in file order
    last = -1
    with open(path, "rb") as f:
        for off, typ, blob in _blobs(f):
            pc = int(85 * off / size)
            if pc != last: last = pc; progress(pc)
            if typ != "OSMData": continue
            blk = _Block(_inflate(blob))
            fid = _first_id(blk)
            if fid is not None:
                node_blocks.append((off, fid))
                for nid, la, lo, t in _node_rows(blk):
                    if t: add(t, la, lo)
            for t, ids in _ways(blk):
                ways.append((t, ids)); wanted.update(ids)
        # second look: the coordinates of the points that make up the places drawn as ways
        coords = {}
        if wanted and node_blocks:
            firsts = [b[1] for b in node_blocks]
            need = {}
            for nid in wanted:
                bi = bisect.bisect_right(firsts, nid) - 1
                if bi >= 0: need.setdefault(bi, set()).add(nid)
            done = 0
            for bi in sorted(need):
                f.seek(node_blocks[bi][0])
                off, typ, blob = next(_blobs(f))
                blk = _Block(_inflate(blob))
                for nid, la, lo, t in _node_rows(blk, want=need[bi]):
                    if nid in need[bi]: coords[nid] = (la, lo)
                done += 1
                pc = 85 + int(15 * done / len(need))
                if pc != last: last = pc; progress(pc)
    for t, ids in ways:
        pts = [coords[i] for i in ids if i in coords]
        if pts: add(t, sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))
    progress(100)
    return items


# ---------- the saved copy ----------
def pfile(): return os.path.join(DATA, "places.json")


def _load():
    """The saved places, re-read only when the file changed."""
    with _LOCK:
        try: mt = os.stat(pfile()).st_mtime
        except OSError: _STORE.update(mt=None, made=0, slugs={}, items=[], lats=[]); return _STORE
        if mt == _STORE["mt"]: return _STORE
        try:
            with open(pfile()) as f: d = json.load(f)
        except (OSError, ValueError): d = {}
        slugs = d.get("slugs") or {}
        seen, items = set(), []
        for sl in slugs.values():
            for it in sl.get("items") or []:
                key = (it[1].lower(), it[0], round(it[3], 3), round(it[4], 3))
                if key not in seen: seen.add(key); items.append(it)
        items.sort(key=lambda it: it[3])
        _STORE.update(mt=mt, made=d.get("made") or 0, slugs=slugs, items=items, lats=[it[3] for it in items])
        return _STORE


def _save(slugs):
    tmp = pfile() + ".tmp"
    os.makedirs(os.path.dirname(os.path.abspath(pfile())), exist_ok=True)
    with open(tmp, "w") as f: json.dump({"made": int(time.time()), "slugs": slugs}, f, separators=(",", ":"))
    os.replace(tmp, pfile())
    with _LOCK: _STORE["mt"] = None      # re-read next time


def query(s, w, n, e, kinds, limit=150):
    """Saved places of these kinds inside the box, nearest the middle first; None when the middle of the box is not inside a saved area."""
    st = _load()
    cy, cx = (s + n) / 2, (w + e) / 2
    if not any(_inside(cy, cx, sl.get("boxes") or []) for sl in st["slugs"].values()): return None
    lats = st["lats"]; items = st["items"]
    out = [it for it in items[bisect.bisect_left(lats, s):bisect.bisect_right(lats, n)] if it[0] in kinds and w <= it[4] <= e]
    out.sort(key=lambda it: (it[3] - cy) ** 2 + ((it[4] - cx) * 0.6) ** 2)
    return [{"k": k, "g": POI_KINDS[k][0], "name": name, "kind": kind, "lat": la, "lon": lo} for k, name, kind, la, lo in out[:limit]]


_SKIP = {"train", "railway"}      # a station is saved as "station", so these words of a search would never match


def find(q, near=None, limit=8):
    """Saved places whose name (and kind, such as "cafe") holds every word of the search: the same places the map layer shows, so they can be searched too.
    Nearest the map centre first when `near` is (lat, lon), else the shortest name."""
    words = [w for w in q.lower().split() if w not in _SKIP]
    if not words: return []
    hits = []
    for it in _load()["items"]:
        hay = (it[1] + " " + it[2]).lower()
        if all(w in hay for w in words): hits.append(it)
    if near: hits.sort(key=lambda it: (it[3] - near[0]) ** 2 + ((it[4] - near[1]) * 0.6) ** 2)
    else: hits.sort(key=lambda it: len(it[1]))
    return [{"name": it[1], "sub": it[2], "lat": it[3], "lon": it[4]} for it in hits[:limit]]


def stats():
    st = _load()
    return {"places": len(st["items"]), "counties": len(st["slugs"]), "made": st["made"], "last": dict(LAST)}


# ---------- getting and reading the files ----------
def _pretty(slug): return slug.replace("-", " ").title()


def file_urls():
    """{county slug: download address}, from Geofabrik's own list so a moved file is still found; empty (the usual address pattern is used) if the list cannot be read."""
    try:
        req = urllib.request.Request(INDEX_URL, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=60) as r: d = json.load(r)
        return {ft["properties"]["id"]: ft["properties"]["urls"]["pbf"] for ft in d.get("features", [])
                if (ft.get("properties") or {}).get("parent") == "england" and ((ft["properties"].get("urls") or {}).get("pbf"))}
    except Exception as ex:
        _log("places: Geofabrik list not read (%s), using the usual addresses" % type(ex).__name__)
        return {}


def download(url, dest):
    os.makedirs(os.path.dirname(os.path.abspath(dest)), exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r, open(dest, "wb") as f:
        total = int(r.headers.get("Content-Length") or 0)
        PROG.update(unit="bytes", done=0, total=total)
        while True:
            chunk = r.read(1 << 20)
            if not chunk: break
            f.write(chunk); PROG["done"] += len(chunk)


def read_file(path, boxes):
    """Run the reader in its own process (its memory is freed when it ends) and follow its progress."""
    bf = path + ".boxes.json"; out = path + ".places.json"
    with open(bf, "w") as f: json.dump(boxes, f)
    PROG.update(unit="percent", done=0, total=100)
    p = None
    try:
        p = subprocess.Popen([sys.executable, "-I", os.path.abspath(__file__), "parse", path, out, bf], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                             preexec_fn=(lambda: os.nice(10)) if hasattr(os, "nice") else None)
        t0 = time.time()
        for line in p.stdout:
            if line.startswith("p "):
                try: PROG["done"] = int(line[2:])
                except ValueError: pass
            if time.time() - t0 > PARSE_TIMEOUT: p.kill(); raise RuntimeError("reading took too long")
        err = p.stderr.read(); p.wait()
        if p.returncode:
            raise RuntimeError(("reading failed: " + ((err.strip().splitlines() or [""])[-1][:160])) if p.returncode > 0 else "reading was killed (probably out of memory)")
        with open(out) as f: return json.load(f)["items"]
    finally:
        if p is not None:
            if p.poll() is None: p.kill()
            p.wait()
            for pipe in (p.stdout, p.stderr):      # closed here so a failed read does not leave them open
                if pipe: pipe.close()
        for x in (bf, out):
            try: os.remove(x)
            except OSError: pass


def _due(by_slug, saved, now, fresh=FRESH):
    """The counties whose places are missing, older than `fresh` seconds, or do not yet cover all their boxes."""
    def covered(sl, boxes): return all(any(b[0] >= o[0] and b[1] >= o[1] and b[2] <= o[2] and b[3] <= o[3] for o in sl.get("boxes") or []) for b in boxes)
    return [s for s in sorted(by_slug) if s not in saved or now - saved[s].get("at", 0) >= fresh or saved[s].get("v") != KINDS_V or not covered(saved[s], by_slug[s])]


def is_due(by_slug, now=time.time):
    return bool(_due(by_slug, _load()["slugs"], now()))


def refresh(by_slug, urls=None, fresh=FRESH, now=time.time, fetch=download, reader=read_file):
    """Bring the saved places up to date for {county slug: [boxes]}. A county is skipped when its places are recent and its boxes are still covered. Never raises."""
    t0 = now()
    res = {"at": int(t0), "ok": 0, "failed": 0, "slugs": 0, "error": "", "seconds": 0}
    PROG.update(running=True, stage="Getting ready", done=0, total=0, unit="", n=0, of=0, failed=0)
    try:
        before = _load()["slugs"]
        saved = {k: dict(v) for k, v in before.items() if k in by_slug}
        due = _due(by_slug, saved, t0, fresh)
        res["slugs"] = len(due)
        if len(saved) != len(before): _save(saved)       # counties no longer inside a downloaded area
        if due:
            urls = urls if urls is not None else file_urls()
            PROG["of"] = len(due)
        for i, slug in enumerate(due):
            PROG.update(n=i + 1, stage="Downloading " + _pretty(slug), done=0, total=0, unit="")
            pbf = os.path.join(DATA, "tmp", "places-" + slug + ".osm.pbf")
            try:
                fetch(urls.get(slug) or FILE_URL.format(slug), pbf)
                PROG.update(stage="Reading " + _pretty(slug), done=0, total=100, unit="percent")
                items = reader(pbf, by_slug[slug])
                saved[slug] = {"at": int(now()), "v": KINDS_V, "boxes": by_slug[slug], "items": items}
                _save(saved); res["ok"] += 1
            except urllib.error.HTTPError as ex:
                res["failed"] += 1; res["error"] = "%s: the download returned %s" % (_pretty(slug), ex.code)
            except Exception as ex:
                res["failed"] += 1
                res["error"] = ("%s: %s" % (_pretty(slug), ex))[:300] if isinstance(ex, RuntimeError) else "%s: %s" % (_pretty(slug), type(ex).__name__)
            if res["failed"]: PROG["failed"] = res["failed"]
            try: os.remove(pbf)
            except OSError: pass
    except Exception as ex:
        res["error"] = ("%s: %s" % (type(ex).__name__, ex))[:300]
        _log("places refresh crashed:", res["error"])
    if res["error"]: _log("places:", res["error"])
    res["seconds"] = round(now() - t0, 1)
    LAST.update(res); PROG.update(running=False, stage="", failed=res["failed"])
    _log("places: %d counties read, %d failed, in %.0f s" % (res["ok"], res["failed"], res["seconds"]))
    return res


def _main(argv):
    if len(argv) != 5 or argv[1] != "parse": sys.exit("usage: places.py parse in.osm.pbf out.json boxes.json")
    with open(argv[4]) as f: boxes = json.load(f)
    def prog(pc): print("p %d" % pc, flush=True)
    items = parse_pbf(argv[2], boxes, prog)
    tmp = argv[3] + ".tmp"
    with open(tmp, "w") as f: json.dump({"items": items}, f, separators=(",", ":"))
    os.replace(tmp, argv[3])
    print("done %d" % len(items), flush=True)


if __name__ == "__main__": _main(sys.argv)
