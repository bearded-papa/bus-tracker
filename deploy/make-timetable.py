#!/usr/bin/env python3
"""Build site/data/timetable.json (bus stops plus today's scheduled trips near you) from a BODS GTFS timetable.

The page uses it for the stop boards: scheduled times, and live times worked out from the buses' positions.

Usage (stdlib only, run on the Pi 4 in the repo folder):
  python3 deploy/make-timetable.py --lat 53.639 --lon=-1.807 --radius-km 12
  python3 deploy/make-timetable.py --lat 53.639 --lon=-1.807 --zip yorkshire.zip      # a file you downloaded yourself

Download: by default the Yorkshire GTFS file from the Bus Open Data Service, using BODS_API_KEY from the
environment if it is set. If BODS refuses the download, get the regional GTFS zip from the BODS website
(Timetables data > Download regional and national data sets in GTFS format) and pass it with --zip.
Run it nightly (see the README) so the day's trips are current.
"""
import argparse, csv, datetime, io, json, math, os, re, sys, tempfile, urllib.parse, urllib.request, zipfile

DEFAULT_URL = "https://data.bus-data.dft.gov.uk/timetable/download/gtfs-file/yorkshire/"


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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--lat", type=float, required=True)
    ap.add_argument("--lon", type=float, required=True)
    ap.add_argument("--radius-km", type=float, default=12)
    ap.add_argument("--zip", help="a GTFS zip you already have")
    ap.add_argument("--url", default=DEFAULT_URL)
    ap.add_argument("--date", help="YYYY-MM-DD (default: today, UK time)")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "site", "data", "timetable.json"))
    a = ap.parse_args()

    if a.date:
        day = datetime.date.fromisoformat(a.date)
    else:
        try:
            from zoneinfo import ZoneInfo
            day = datetime.datetime.now(ZoneInfo("Europe/London")).date()
        except Exception:
            day = datetime.date.today()

    tmp = None
    path = a.zip
    if not path:
        url = a.url
        key = os.environ.get("BODS_API_KEY")
        if key and "api_key=" not in url:
            url += ("&" if "?" in url else "?") + "api_key=" + urllib.parse.quote(key)
        print("Downloading the timetable (this can take a few minutes)...", file=sys.stderr)
        fd, tmp = tempfile.mkstemp(suffix=".zip"); os.close(fd)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "bus-tracker/1.0"})
            with urllib.request.urlopen(req, timeout=600) as r, open(tmp, "wb") as f:
                while True:
                    chunk = r.read(1 << 20)
                    if not chunk: break
                    f.write(chunk)
        except Exception as e:
            os.remove(tmp)
            sys.exit(f"Download failed: {e}\nDownload the regional GTFS zip from the BODS website and pass it with --zip FILE.")
        path = tmp

    try:
        zf = zipfile.ZipFile(path)
        # stops near you
        near, stops = {}, []
        for r in rows(zf, "stops.txt"):
            try:
                la, lo = float(r["stop_lat"]), float(r["stop_lon"])
            except (ValueError, KeyError):
                continue
            if abs(la - a.lat) > a.radius_km / 111 or abs(lo - a.lon) > a.radius_km / (111 * math.cos(rad(a.lat))): continue
            if dist_km(a.lat, a.lon, la, lo) > a.radius_km: continue
            near[r["stop_id"]] = len(stops)
            stops.append([r["stop_id"], round(la, 5), round(lo, 5), (r.get("stop_name") or "").strip(), (r.get("platform_code") or r.get("stop_code") or "").strip()])
        print(f"{len(stops)} stops within {a.radius_km} km", file=sys.stderr)

        # routes, operators, today's trips
        noc = {}
        names = set(zf.namelist())
        if "agency.txt" in names:
            for r in rows(zf, "agency.txt"):
                noc[r.get("agency_id", "")] = (r.get("agency_noc") or r.get("agency_id") or "").strip()
        route = {}
        for r in rows(zf, "routes.txt"):
            route[r["route_id"]] = ((r.get("route_short_name") or r.get("route_long_name") or "?").strip(), noc.get(r.get("agency_id", ""), ""))
        on = active_services(zf, day)
        trips = {}
        for r in rows(zf, "trips.txt"):
            if r["service_id"] in on and r["route_id"] in route:
                trips[r["trip_id"]] = r
        print(f"{len(trips)} trips running on {day}", file=sys.stderr)

        hit = set()
        for r in rows(zf, "stop_times.txt"):
            if r["stop_id"] in near and r["trip_id"] in trips: hit.add(r["trip_id"])
        times = {}
        for r in rows(zf, "stop_times.txt"):
            if r["trip_id"] in hit:
                times.setdefault(r["trip_id"], []).append((int(r["stop_sequence"]), r["stop_id"], secs(r.get("arrival_time")), secs(r.get("departure_time"))))

        out_trips = []
        for tid, lst in times.items():
            lst.sort()
            ts = fill_times([(x[3] if x[3] is not None else x[2]) for x in lst])
            if ts is None: continue
            idx, tt = [], []
            for (sq, sid, _, _), t in zip(lst, ts):
                if sid in near:
                    idx.append(near[sid]); tt.append(t)
            tr = trips[tid]
            name, op = route[tr["route_id"]]
            out_trips.append([name, (tr.get("trip_headsign") or "").strip(), op, lst[0][1], ts[0], idx, tt])
        out_trips.sort(key=lambda x: (x[4], x[0]))
        data = {"v": 1, "made": datetime.datetime.now().isoformat(timespec="seconds"), "date": str(day),
                "centre": [a.lat, a.lon], "radius_km": a.radius_km, "stops": stops, "trips": out_trips}
        out = os.path.abspath(a.out)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        t2 = out + ".tmp"
        with open(t2, "w") as f: json.dump(data, f, separators=(",", ":"))
        os.replace(t2, out)
        print(f"Wrote {out}: {len(stops)} stops, {len(out_trips)} trips, {os.path.getsize(out)/1e6:.1f} MB")
    finally:
        if tmp and os.path.exists(tmp): os.remove(tmp)


if __name__ == "__main__":
    main()
