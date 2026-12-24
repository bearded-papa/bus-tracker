#!/usr/bin/env python3
"""Build bus-tracker timetable files from a BODS GTFS zip (python3 standard library only).

build_areas() reads the zip once and makes one timetable per area (stops within a radius of a centre, plus the
day's trips that call at them). merge() joins several area files into the single timetable.json the page loads.

Run as a script it builds areas in a separate process, so the API container gets its memory back afterwards:
  python3 gtfs.py build ZIP DAY OUTDIR AREAS_JSON [DAY2 OUTDIR2 [DAY3 OUTDIR3 ...]]      (AREAS_JSON: [{"id":..,"lat":..,"lon":..,"radius_km":..}]; the later days are built from the same read of the feed)
"""
import csv, datetime, io, json, math, os, re, sys, zipfile
from pathlib import Path


def rad(x): return x * math.pi / 180


def dist_km(a, b, c, d):
    x, y = rad(c - a), rad(d - b)
    q = math.sin(x / 2) ** 2 + math.cos(rad(a)) * math.cos(rad(c)) * math.sin(y / 2) ** 2
    return 12742 * math.asin(math.sqrt(q))


def secs(t):
    t = (t or "").strip()
    if not t: return None
    h, m, s = (t.split(":") + ["0", "0"])[:3]
    return int(h) * 3600 + int(m) * 60 + int(s)


def rows(zf, name):
    with zf.open(name) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig", newline=""))


def fast(zf, name, *fields):
    """Like rows(), but yields plain tuples of just the named columns (a missing column gives ""). Much quicker on the big files,
    because no dict is built for every row."""
    with zf.open(name) as f:
        rd = csv.reader(io.TextIOWrapper(f, encoding="utf-8-sig", newline=""))
        head = next(rd, None) or []
        n = len(head)
        ix = [head.index(x) if x in head else n for x in fields]
        pad = [""] if any(i == n for i in ix) else None
        for r in rd:
            if pad:
                r = r + pad
            try:
                yield tuple([r[i] for i in ix])
            except IndexError:      # a short row: skip it, as a broken line would not have parsed into anything useful
                continue


def frequencies_note(zf):
    """One line for the build log: does this feed use frequencies.txt (trips given as "every N minutes")? The builder ignores that file."""
    if "frequencies.txt" not in zf.namelist(): return "frequencies.txt: not in this feed"
    n = sum(1 for _ in rows(zf, "frequencies.txt"))
    return f"frequencies.txt: {n} rows in this feed (not used by the builder)" if n else "frequencies.txt: in this feed but empty"


def _easter(y):
    a, b, c = y % 19, y // 100, y % 100
    d, e = b // 4, b % 4
    g = (b - (b + 8) // 25 + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 19 * l) // 433
    n = h + l - 7 * m + 114
    return datetime.date(y, n // 31, n % 31 + 1)


def bank_holiday(day):
    """The England bank holiday name for a date, or "". Substitute days are named too, because buses run the holiday timetable on them."""
    y = day.year
    mon = lambda d: d + datetime.timedelta(days=-d.weekday() % 7)      # the Monday on or after d
    last_mon = lambda m: (lambda d: d - datetime.timedelta(days=d.weekday()))(datetime.date(y, m + 1, 1) - datetime.timedelta(days=1)) if m < 12 else None
    hol = {}
    ny = datetime.date(y, 1, 1)
    hol[ny if ny.weekday() < 5 else mon(ny)] = "New Year's Day"
    e = _easter(y)
    hol[e - datetime.timedelta(days=2)] = "Good Friday"
    hol[e + datetime.timedelta(days=1)] = "Easter Monday"
    hol[mon(datetime.date(y, 5, 1))] = "Early May bank holiday"
    hol[last_mon(5)] = "Spring bank holiday"
    hol[last_mon(8)] = "Summer bank holiday"
    xmas, box = datetime.date(y, 12, 25), datetime.date(y, 12, 26)
    hol[xmas] = "Christmas Day"; hol[box] = "Boxing Day"
    sub = box + datetime.timedelta(days=1)
    for d, n in ((xmas, "Christmas Day"), (box, "Boxing Day")):
        if d.weekday() >= 5:
            while sub in hol or sub.weekday() >= 5: sub += datetime.timedelta(days=1)
            hol[sub] = n + " (bank holiday)"
    if day.month == 1 and day.day in (2, 3) and day.weekday() == 0 and not hol.get(day):
        hol[day] = "New Year's Day (bank holiday)"
    return hol.get(day, "")


def special_day(zf, day):
    """None for an ordinary day. Otherwise {"name", "note"}: a bank holiday, or a day when the feed's calendar exceptions change many services."""
    name = bank_holiday(day)
    if not name:
        base = active_services(zf, day, False)
        if len(base) >= 8:
            ymd = day.strftime("%Y%m%d")
            if "calendar_dates.txt" in zf.namelist():
                cut = sum(1 for r in rows(zf, "calendar_dates.txt") if r["date"] == ymd and r["exception_type"] == "2" and r["service_id"] in base)
                if cut * 4 >= len(base): name = "Changed timetable"
    if not name: return None
    return {"name": name, "note": "special timetable, fewer buses" if name != "Changed timetable" else "many services are changed today"}


def active_services(zf, day, exceptions=True):
    ymd = day.strftime("%Y%m%d")
    wd = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"][day.weekday()]
    on = set()
    names = set(zf.namelist())
    if "calendar.txt" in names:
        for r in rows(zf, "calendar.txt"):
            if r.get(wd) == "1" and r["start_date"] <= ymd <= r["end_date"]:
                on.add(r["service_id"])
    if exceptions and "calendar_dates.txt" in names:
        for r in rows(zf, "calendar_dates.txt"):
            if r["date"] == ymd:
                (on.add if r["exception_type"] == "1" else on.discard)(r["service_id"])
    return on


def fill_times(ts):
    """Stops without a time get one interpolated between the neighbours that have one (one pass each way)."""
    n = len(ts)
    if not any(t is not None for t in ts): return None
    prev, nxt, last = [None] * n, [None] * n, None
    for i in range(n):
        if ts[i] is not None: last = i
        prev[i] = last
    last = None
    for i in range(n - 1, -1, -1):
        if ts[i] is not None: last = i
        nxt[i] = last
    for i, t in enumerate(ts):
        if t is not None: continue
        a, b = prev[i], nxt[i]
        if a is not None and b is not None:
            ts[i] = ts[a] + (ts[b] - ts[a]) * (i - a) / (b - a)
        else:
            ts[i] = ts[a if a is not None else b]
    return [int(round(t)) for t in ts]


def build_areas(path, areas, day, log=lambda m: None, report=None, shapes_out=None, tag=""):
    """areas: [{"id","lat","lon","radius_km"}]. Returns {id: timetable dict} for one day."""
    return build_days(path, areas, [day], log, report, shapes_out, tag)[day]


def inside(la, lo, a):
    """Is the point inside one of the area's border rings ([[lat, lon], ...])? The box of each ring is worked out once and kept on the area."""
    bx = a.get("_box")
    if bx is None:
        bx = a["_box"] = [(min(p[0] for p in r), max(p[0] for p in r), min(p[1] for p in r), max(p[1] for p in r)) for r in a["poly"]]
    for r, (y0, y1, x0, x1) in zip(a["poly"], bx):
        if la < y0 or la > y1 or lo < x0 or lo > x1: continue
        c = False; j = len(r) - 1
        for i in range(len(r)):
            if (r[i][0] > la) != (r[j][0] > la) and lo < (r[j][1] - r[i][1]) * (la - r[i][0]) / (r[j][0] - r[i][0]) + r[i][1]: c = not c
            j = i
        if c: return True
    return False


def build_days(path, areas, days, log=lambda m: None, report=None, shapes_out=None, tag=""):
    """The same as build_areas for several days at once (today and tomorrow), reading the big stop_times.txt only twice in total
    instead of twice per day. Returns {day: {id: timetable dict}}. The report is made for the first day. If a later day fails,
    it is left out (and logged) so the first day is still returned."""
    zf = zipfile.ZipFile(path)
    near = {a["id"]: {} for a in areas}      # per area: stop_id -> index in that area's stop list
    stops = {a["id"]: [] for a in areas}
    union = {}                               # stop_id -> [area ids]
    for sid, sla, slo, sname, splat, scode in fast(zf, "stops.txt", "stop_id", "stop_lat", "stop_lon", "stop_name", "platform_code", "stop_code"):
        try:
            la, lo = float(sla), float(slo)
        except ValueError:
            continue
        for a in areas:
            km = a["radius_km"]
            if a.get("poly"):      # a real border: the stop must be inside one of its rings
                if not inside(la, lo, a): continue
            elif km:      # radius 0 means the whole region: every stop in the file is kept
                if abs(la - a["lat"]) > km / 111 or abs(lo - a["lon"]) > km / (111 * math.cos(rad(a["lat"]))): continue
                if dist_km(a["lat"], a["lon"], la, lo) > km: continue
            near[a["id"]][sid] = len(stops[a["id"]])
            stops[a["id"]].append([sid, round(la, 5), round(lo, 5), (sname or "").strip(), (splat or scode or "").strip()])
            union.setdefault(sid, []).append(a["id"])
    log("stops: " + ", ".join(f"{k} {len(v)}" for k, v in stops.items()))
    try: log(frequencies_note(zf))
    except Exception as e: log(f"frequencies check failed: {e}")

    noc, names = {}, set(zf.namelist())
    if "agency.txt" in names:
        for r in rows(zf, "agency.txt"):
            noc[r.get("agency_id", "")] = (r.get("agency_noc") or r.get("agency_id") or "").strip()
    route = {}
    for r in rows(zf, "routes.txt"):
        route[r["route_id"]] = ((r.get("route_short_name") or r.get("route_long_name") or "?").strip(), noc.get(r.get("agency_id", ""), ""))
    # Yesterday's trips that run past midnight are stored as 24:10, 25:30...: they are still on the road early today,
    # so they are added too, shifted back a day (their early stops get negative times, which the page copes with).
    on = [active_services(zf, d) for d in days]
    on_y = [active_services(zf, d - datetime.timedelta(days=1)) for d in days]
    special = [special_day(zf, d) for d in days]       # {"name","note"} for a bank holiday or a changed day, else None
    tripsD = [{} for _ in days]              # per day: trip_id -> (route_id, headsign, shifts): only what is needed, to keep memory low
    alltrips = set()                         # trips running on any of the days
    tshape = {}                              # trip_id -> shape_id (only counted in the shape report, and used to draw)
    for rid, svc, tid, head, shid in fast(zf, "trips.txt", "route_id", "service_id", "trip_id", "trip_headsign", "shape_id"):
        if rid not in route: continue
        used = False
        for k in range(len(days)):
            sh = ((0,) if svc in on[k] else ()) + ((86400,) if svc in on_y[k] else ())
            if sh:
                tripsD[k][tid] = (rid, head.strip(), sh); used = True
        if used:
            alltrips.add(tid); tshape[tid] = shid.strip()
    for k, d in enumerate(days):
        log(f"{len(tripsD[k])} trips running on {d} (or late from the day before)")

    hit = {}                                 # trip_id -> area ids it calls in
    for tid, sid in fast(zf, "stop_times.txt", "trip_id", "stop_id"):
        ar = union.get(sid)
        if ar is not None and tid in alltrips:
            hit.setdefault(tid, set()).update(ar)
    shp = {}                                 # shape_id -> points in shape_pt_sequence order, only for shapes this build's trips use
    try:
        need = {tshape[t] for t in hit if tshape.get(t)}
        if need and "shapes.txt" in names: shp = load_shapes(zf, need)
    except Exception as e: log(f"shapes failed: {e}")
    if report is not None:
        try:
            h0 = {t: h for t, h in hit.items() if t in tripsD[0]}
            shape_report(areas, h0, tripsD[0], tshape, route, days[0], report, log, shp, "shapes.txt" in names)
        except Exception as e: log(f"shape report failed: {e}")
    if shapes_out is not None:               # simplified road lines, saved by the caller; trips only get a key when their shape was found
        for sid, pts in shp.items():
            shapes_out[(tag + ":" if tag else "") + sid] = simplify(pairs(pts))
    shp = set(shp)                           # only the shape ids are needed from here on: free the points (the biggest thing held in memory)
    times = {}
    for tid, sq, sid, arr, dep in fast(zf, "stop_times.txt", "trip_id", "stop_sequence", "stop_id", "arrival_time", "departure_time"):
        if tid in hit:
            times.setdefault(tid, []).append((int(sq), sid, secs(arr), secs(dep)))
    for lst in times.values(): lst.sort()
    fts = {}                                 # trip_id -> its times with the gaps filled (the same for every day)
    for tid, lst in times.items():
        fts[tid] = fill_times([(x[3] if x[3] is not None else x[2]) for x in lst])
    made = datetime.datetime.now().isoformat(timespec="seconds")

    def assemble(k):
        trips = tripsD[k]
        out = {a["id"]: [] for a in areas}
        for tid, lst in times.items():
            if tid not in trips: continue
            ts = fts[tid]
            if ts is None: continue
            rid, head, shifts = trips[tid]
            name, op = route[rid]
            for shift in shifts:
                if shift and max(ts) < shift: continue      # yesterday's trip that finished before midnight
                for aid in hit[tid]:
                    idx, tt = [], []
                    for (sq, sid, _, _), t in zip(lst, ts):
                        if sid in near[aid]:
                            idx.append(near[aid][sid]); tt.append(t - shift)
                    if shift and max(tt) < 0: continue      # already past this area by midnight
                    row = [name, head, op, lst[0][1], ts[0] - shift, idx, tt]
                    if tshape.get(tid) in shp: row.append((tag + ":" if tag else "") + tshape[tid])     # 8th item: shape key (optional)
                    out[aid].append(row)
        res = {}
        for a in areas:
            t = sorted(out[a["id"]], key=lambda x: (x[4], x[0]))
            res[a["id"]] = {"v": 1, "made": made, "date": str(days[k]), "centre": [a["lat"], a["lon"]], "radius_km": a["radius_km"],
                            "stops": stops[a["id"]], "trips": t}
            if special[k]: res[a["id"]]["special"] = special[k]
        return res

    result = {}
    for k, d in enumerate(days):
        try:
            result[d] = assemble(k)
        except Exception as e:
            if k == 0: raise
            log(f"building {d} failed: {e}")
    return result


def load_shapes(zf, need):
    """Read shapes.txt once: {shape_id: flat array [lat, lon, lat, lon...]} in shape_pt_sequence order, only for the ids in `need`.
    Kept as arrays of doubles (16 bytes a point) rather than lists of tuples (about 100 bytes a point): the build ran the 768 MB container out of memory."""
    from array import array
    raw = {}
    for r in rows(zf, "shapes.txt"):
        sid = r.get("shape_id")
        if sid not in need: continue
        try: sq, la, lo = float(r["shape_pt_sequence"]), float(r["shape_pt_lat"]), float(r["shape_pt_lon"])
        except (ValueError, KeyError): continue
        t = raw.get(sid)
        if t is None: t = raw[sid] = (array("d"), array("d"), array("d"))
        t[0].append(sq); t[1].append(la); t[2].append(lo)
    out = {}
    for sid in list(raw):
        sq, la, lo = raw.pop(sid)
        order = sorted(range(len(sq)), key=sq.__getitem__)
        flat = array("d")
        for k in order: flat.append(la[k]); flat.append(lo[k])
        out[sid] = flat
    return out


def pairs(flat):
    """A flat [lat, lon, lat, lon...] array as a list of (lat, lon)."""
    return [(flat[i], flat[i + 1]) for i in range(0, len(flat) - 1, 2)]


def simplify(pts, tol_m=6.0):
    """Douglas-Peucker: drop points that lie within tol_m metres of the line, keep the ends. Returns a flat [lat, lon, lat, lon...]
    list rounded to 5 places (about a metre). A 6 m tolerance keeps the line on the road at any zoom the map allows."""
    n = len(pts)
    if n <= 2: return [round(v, 5) for p in pts for v in p]
    k = math.cos(rad(pts[0][0]))
    xy = [(p[1] * 111320.0 * k, p[0] * 110574.0) for p in pts]
    keep = [False] * n; keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    while stack:
        a, b = stack.pop()
        if b <= a + 1: continue
        ax, ay = xy[a]; bx, by = xy[b]; dx, dy = bx - ax, by - ay; ln = dx * dx + dy * dy
        best, bi = -1.0, -1
        for i in range(a + 1, b):
            px, py = xy[i]
            if ln == 0: d = math.hypot(px - ax, py - ay)
            else:
                t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / ln))
                d = math.hypot(px - (ax + t * dx), py - (ay + t * dy))
            if d > best: best, bi = d, i
        if best > tol_m:
            keep[bi] = True; stack.append((a, bi)); stack.append((bi, b))
    return [round(v, 5) for i, p in enumerate(pts) if keep[i] for v in p]


def shape_report(areas, hit, trips, tshape, route, day, report, log, shp, have_file):
    """Count how many running trips have a shape in the feed (shapes.txt), per area: does the feed have road lines worth drawing?"""
    per = {a["id"]: {"trips": 0, "with_shape": 0, "ids": set(), "no_shape_routes": {}, "routes": {}} for a in areas}
    for tid, ars in hit.items():
        sid, rname = tshape.get(tid, ""), route[trips[tid][0]][0]
        for aid in ars:
            d = per[aid]; d["trips"] += 1
            rr = d["routes"].setdefault(rname, [0, 0]); rr[1] += 1
            if sid: d["with_shape"] += 1; d["ids"].add(sid); rr[0] += 1
            else: d["no_shape_routes"][rname] = d["no_shape_routes"].get(rname, 0) + 1
    km = {sid: sum(dist_km(f[i], f[i + 1], f[i + 2], f[i + 3]) for i in range(0, len(f) - 3, 2)) for sid, f in shp.items()}
    out = {}
    for aid, d in per.items():
        found = [i for i in d["ids"] if i in shp]
        tp, tk = sum(len(shp[i]) // 2 for i in found), sum(km.get(i, 0.0) for i in found)
        cover = d["with_shape"] / d["trips"] if d["trips"] else 0
        ppk = round(tp / tk, 1) if tk else 0
        out[aid] = {"trips": d["trips"], "trips_with_shape_id": d["with_shape"], "trips_without_shape_id": d["trips"] - d["with_shape"],
                    "distinct_shapes_used": len(d["ids"]), "shapes_found_in_file": len(found),
                    "avg_points_per_shape": round(tp / len(found), 1) if found else 0, "points_per_km": ppk,
                    "routes_without_shape": sorted(d["no_shape_routes"], key=lambda k: -d["no_shape_routes"][k])[:20],
                    "routes": {k: f"{v[0]}/{v[1]} trips have a shape" for k, v in sorted(d["routes"].items())},
                    "verdict": ("good: draw the real shapes" if cover >= 0.9 and len(found) >= 0.95 * len(d["ids"]) and ppk >= 10 else
                                "patchy: draw shapes where present, fall back elsewhere" if cover >= 0.5 and found else
                                "poor: shapes not worth using for this area")}
    report.update({"made": datetime.datetime.now().isoformat(timespec="seconds"), "date": str(day), "shapes_txt_in_feed": have_file, "areas": out,
                   "how_to_read": "points_per_km 10 or more means the line follows the road; under about 3 means mostly straight lines between stops."})
    log("shape report: " + "; ".join(f"{k} {v['trips_with_shape_id']}/{v['trips']} trips have a shape, {v['points_per_km']} pts/km: {v['verdict']}" for k, v in out.items()))

def merge(datas):
    """Join area timetables: stops de-duplicated by stop id. A trip seen in two areas (a bus that runs from one area into the next)
    is joined into one trip with the stops of both, in time order; before, only the copy with more stops was kept, which cut the
    bus off at the edge of one area and left no way to change onto buses in the next."""
    datas = [d for d in datas if d]
    if not datas: return None
    stops, pos = [], {}
    groups = {}                              # (route, first stop id, start time) -> [(trip, area data)], in area order
    for d in datas:
        for t in d["trips"]:
            groups.setdefault((t[0], t[3], t[4]), []).append((t, d))
    trips = []
    for copies in groups.values():
        t0 = copies[0][0]
        if len(copies) == 1:
            pairs = [(copies[0][1]["stops"][i], tm) for i, tm in zip(t0[5], t0[6])]
        else:
            seen, pairs = set(), []
            for t, d in copies:
                for i, tm in zip(t[5], t[6]):
                    st = d["stops"][i]
                    if (st[0], tm) in seen: continue     # the same call, seen from both areas
                    seen.add((st[0], tm)); pairs.append((st, tm))
            pairs = [p for _, p in sorted(enumerate(pairs), key=lambda e: (e[1][1], e[0]))]    # by time, ties in the order met
        idx, tt = [], []
        for st, tm in pairs:
            if st[0] not in pos:
                pos[st[0]] = len(stops); stops.append(st)
            idx.append(pos[st[0]]); tt.append(tm)
        shape = next((t[7] for t, _ in copies if len(t) > 7), None)
        row = [t0[0], t0[1], t0[2], t0[3], t0[4], idx, tt]
        if shape is not None: row.append(shape)
        trips.append(row)
    trips.sort(key=lambda x: (x[4], x[0]))
    first = datas[0]
    return {"v": 1, "made": max(d["made"] for d in datas), "date": first["date"], "centre": first["centre"],
            "radius_km": max(d["radius_km"] for d in datas), "stops": stops, "trips": trips,
            **({"special": first["special"]} if first.get("special") else {})}


def write_json(path, data):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w") as f: json.dump(data, f, separators=(",", ":"))
    os.replace(tmp, path)


if __name__ == "__main__":
    if len(sys.argv) < 6 or len(sys.argv) % 2 or sys.argv[1] != "build":
        sys.exit(__doc__)
    zpath, day, outdir, ajson = sys.argv[2:6]
    if ajson.startswith("@"):       # the areas are in a file (county borders make them too long for the command line)
        with open(ajson[1:]) as f: ajson = f.read()
    jobs = [(datetime.date.fromisoformat(day), outdir)]
    for k in range(6, len(sys.argv) - 1, 2): jobs.append((datetime.date.fromisoformat(sys.argv[k]), sys.argv[k + 1]))   # more days (tomorrow, then the extra days) from the same read of the feed
    rep = {} if os.path.basename(os.path.abspath(outdir)) == "areas" else None     # only today's build reports, not the tomorrow one
    tag = re.sub(r"[^A-Za-z0-9_-]", "", os.path.splitext(os.path.basename(zpath))[0])[:24]       # the region name: keeps shape ids from different downloads apart
    shp_out = {}
    allres = build_days(zpath, json.loads(ajson), [j[0] for j in jobs], lambda m: print(m, flush=True), rep, shp_out, tag)
    try:
        import resource      # this build process alone (Linux gives KB), so the Status page can show how close one build gets to the container limit
        print("peak memory %d MB" % round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024), flush=True)
    except Exception: pass
    if shp_out:    # DATA_DIR/shapes/<region>.json: kept between builds and added to, because today's and tomorrow's trips use different shapes
        up = os.path.abspath(outdir)
        while os.path.basename(up) != "areas" and os.path.dirname(up) != up: up = os.path.dirname(up)     # DATA/areas is the folder of today's build; the shapes folder sits beside it
        sdir = os.path.join(os.path.dirname(up), "shapes")
        spath = os.path.join(sdir, (tag or "feed") + ".json")
        try: old = json.loads(Path(spath).read_text()) if os.path.exists(spath) else {}
        except Exception: old = {}
        old.update(shp_out); write_json(spath, old)
        print(f"wrote {len(shp_out)} shapes to {spath} ({len(old)} in the file)", flush=True)
    if rep:
        rpath = os.path.join(os.path.dirname(os.path.abspath(outdir)), "shape-report.json")
        try: prev = json.loads(Path(rpath).read_text()).get("areas", {}) if os.path.exists(rpath) else {}
        except Exception: prev = {}
        prev.update(rep.get("areas", {})); rep["areas"] = prev      # keep other areas from earlier builds
        write_json(rpath, rep)
    for d, od in jobs:
        for aid, dd in (allres.get(d) or {}).items():
            write_json(os.path.join(od, aid + ".json"), dd)
            print(f"wrote {aid} for {d}: {len(dd['stops'])} stops, {len(dd['trips'])} trips", flush=True)
