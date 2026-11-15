#!/usr/bin/env python3
"""Build bus-tracker timetable files from a BODS GTFS zip (python3 standard library only).

build_areas() reads the zip once and makes one timetable per area (stops within a radius of a centre, plus the
day's trips that call at them). merge() joins several area files into the single timetable.json the page loads.

Run as a script it builds areas in a separate process, so the API container gets its memory back afterwards:
  python3 gtfs.py build ZIP DAY OUTDIR AREAS_JSON      (AREAS_JSON: [{"id":..,"lat":..,"lon":..,"radius_km":..}])
"""
import csv, datetime, io, json, math, os, sys, zipfile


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


def active_services(zf, day):
    ymd = day.strftime("%Y%m%d")
    wd = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"][day.weekday()]
    on = set()
    names = set(zf.namelist())
    if "calendar.txt" in names:
        for r in rows(zf, "calendar.txt"):
            if r.get(wd) == "1" and r["start_date"] <= ymd <= r["end_date"]:
                on.add(r["service_id"])
    if "calendar_dates.txt" in names:
        for r in rows(zf, "calendar_dates.txt"):
            if r["date"] == ymd:
                (on.add if r["exception_type"] == "1" else on.discard)(r["service_id"])
    return on


def fill_times(ts):
    """Stops without a time get one interpolated between the neighbours that have one."""
    known = [i for i, t in enumerate(ts) if t is not None]
    if not known: return None
    for i, t in enumerate(ts):
        if t is not None: continue
        before = [k for k in known if k < i]
        after = [k for k in known if k > i]
        if before and after:
            a, b = before[-1], after[0]
            ts[i] = ts[a] + (ts[b] - ts[a]) * (i - a) / (b - a)
        else:
            ts[i] = ts[(before or after)[-1 if before else 0]]
    return [int(round(t)) for t in ts]


def build_areas(path, areas, day, log=lambda m: None):
    """areas: [{"id","lat","lon","radius_km"}]. Returns {id: timetable dict}."""
    zf = zipfile.ZipFile(path)
    near = {a["id"]: {} for a in areas}      # per area: stop_id -> index in that area's stop list
    stops = {a["id"]: [] for a in areas}
    union = {}                               # stop_id -> [area ids]
    for r in rows(zf, "stops.txt"):
        try:
            la, lo = float(r["stop_lat"]), float(r["stop_lon"])
        except (ValueError, KeyError):
            continue
        for a in areas:
            km = a["radius_km"]
            if abs(la - a["lat"]) > km / 111 or abs(lo - a["lon"]) > km / (111 * math.cos(rad(a["lat"]))): continue
            if dist_km(a["lat"], a["lon"], la, lo) > km: continue
            near[a["id"]][r["stop_id"]] = len(stops[a["id"]])
            stops[a["id"]].append([r["stop_id"], round(la, 5), round(lo, 5), (r.get("stop_name") or "").strip(),
                                   (r.get("platform_code") or r.get("stop_code") or "").strip()])
            union.setdefault(r["stop_id"], []).append(a["id"])
    log("stops: " + ", ".join(f"{k} {len(v)}" for k, v in stops.items()))

    noc, names = {}, set(zf.namelist())
    if "agency.txt" in names:
        for r in rows(zf, "agency.txt"):
            noc[r.get("agency_id", "")] = (r.get("agency_noc") or r.get("agency_id") or "").strip()
    route = {}
    for r in rows(zf, "routes.txt"):
        route[r["route_id"]] = ((r.get("route_short_name") or r.get("route_long_name") or "?").strip(), noc.get(r.get("agency_id", ""), ""))
    on = active_services(zf, day)
    # Yesterday's trips that run past midnight are stored as 24:10, 25:30...: they are still on the road early today,
    # so they are added too, shifted back a day (their early stops get negative times, which the page copes with).
    on_y = active_services(zf, day - datetime.timedelta(days=1))
    trips = {}                               # trip_id -> (route_id, headsign, shifts): only what is needed, to keep memory low
    for r in rows(zf, "trips.txt"):
        if r["route_id"] not in route: continue
        sh = ((0,) if r["service_id"] in on else ()) + ((86400,) if r["service_id"] in on_y else ())
        if sh:
            trips[r["trip_id"]] = (r["route_id"], (r.get("trip_headsign") or "").strip(), sh)
    log(f"{len(trips)} trips running on {day} (or late from the day before)")

    hit = {}                                 # trip_id -> area ids it calls in
    for r in rows(zf, "stop_times.txt"):
        ar = union.get(r["stop_id"])
        if ar is not None and r["trip_id"] in trips:
            hit.setdefault(r["trip_id"], set()).update(ar)
    times = {}
    for r in rows(zf, "stop_times.txt"):
        if r["trip_id"] in hit:
            times.setdefault(r["trip_id"], []).append((int(r["stop_sequence"]), r["stop_id"], secs(r.get("arrival_time")), secs(r.get("departure_time"))))

    out = {a["id"]: [] for a in areas}
    for tid, lst in times.items():
        lst.sort()
        ts = fill_times([(x[3] if x[3] is not None else x[2]) for x in lst])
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
                out[aid].append([name, head, op, lst[0][1], ts[0] - shift, idx, tt])
    made = datetime.datetime.now().isoformat(timespec="seconds")
    res = {}
    for a in areas:
        t = sorted(out[a["id"]], key=lambda x: (x[4], x[0]))
        res[a["id"]] = {"v": 1, "made": made, "date": str(day), "centre": [a["lat"], a["lon"]], "radius_km": a["radius_km"],
                        "stops": stops[a["id"]], "trips": t}
    return res


def merge(datas):
    """Join area timetables: stops de-duplicated by stop id; a trip seen in two areas keeps the copy with more stops."""
    datas = [d for d in datas if d]
    if not datas: return None
    stops, pos, best = [], {}, {}
    for d in datas:
        for t in d["trips"]:
            sids = [d["stops"][i][0] for i in t[5]]
            key = (t[0], t[3], t[4])
            if key in best and len(best[key][1]) >= len(sids): continue
            best[key] = (t, sids, d)
    trips = []
    for t, sids, d in best.values():
        idx = []
        for i in t[5]:
            s = d["stops"][i]
            if s[0] not in pos:
                pos[s[0]] = len(stops); stops.append(s)
            idx.append(pos[s[0]])
        trips.append([t[0], t[1], t[2], t[3], t[4], idx, t[6]])
    trips.sort(key=lambda x: (x[4], x[0]))
    first = datas[0]
    return {"v": 1, "made": max(d["made"] for d in datas), "date": first["date"], "centre": first["centre"],
            "radius_km": max(d["radius_km"] for d in datas), "stops": stops, "trips": trips}


def write_json(path, data):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w") as f: json.dump(data, f, separators=(",", ":"))
    os.replace(tmp, path)


if __name__ == "__main__":
    if len(sys.argv) != 6 or sys.argv[1] != "build":
        sys.exit(__doc__)
    _, _, zpath, day, outdir, ajson = sys.argv
    res = build_areas(zpath, json.loads(ajson), datetime.date.fromisoformat(day), lambda m: print(m, flush=True))
    for aid, d in res.items():
        write_json(os.path.join(outdir, aid + ".json"), d)
        print(f"wrote {aid}: {len(d['stops'])} stops, {len(d['trips'])} trips", flush=True)
