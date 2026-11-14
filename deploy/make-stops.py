#!/usr/bin/env python3
"""Build site/data/stops.json (bus stops around your map) from the official NaPTAN list.

Run it on the Pi 4 inside the clone; it writes a file the site serves itself, so stops no
longer depend on any live map server. The file is not committed (site/data/.gitignore).

    python3 deploy/make-stops.py                  # area around LAT/LON in site/config.js, 40 km
    python3 deploy/make-stops.py --radius-km 80
    python3 deploy/make-stops.py --lat 53.48 --lon -2.24 --radius-km 30
    python3 deploy/make-stops.py --csv Stops.csv  # use a NaPTAN CSV you already downloaded

Source: https://naptan.api.dft.gov.uk/v1/access-nodes?dataFormat=csv (national NaPTAN, Open Government Licence).
Re-run now and then (monthly is plenty) to pick up new stops. Uses only the Python standard library.
"""
import argparse, csv, io, json, math, os, re, sys, tempfile, time, urllib.request, zipfile

URL = "https://naptan.api.dft.gov.uk/v1/access-nodes?dataFormat=csv"
BUS_TYPES = {"BCT", "BCS", "BCQ"}          # on-street bus/coach stops, bus station bays
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")


def config_latlon():
    try:
        txt = open(os.path.join(ROOT, "site", "config.js")).read()
        return float(re.search(r"LAT:\s*(-?[\d.]+)", txt).group(1)), float(re.search(r"LON:\s*(-?[\d.]+)", txt).group(1))
    except Exception:
        return None


def download(dest):
    req = urllib.request.Request(URL, headers={"User-Agent": "bus-tracker/1.0 (https://pauloakes.uk)"})
    print("Downloading NaPTAN (this can be 100 MB or more)...", file=sys.stderr)
    with urllib.request.urlopen(req, timeout=120) as r, open(dest, "wb") as f:
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)


def open_csv(path):
    with open(path, "rb") as f:
        magic = f.read(2)
    if magic == b"PK":                      # zipped CSV
        z = zipfile.ZipFile(path)
        name = next((n for n in z.namelist() if n.lower().endswith(".csv")), z.namelist()[0])
        return io.TextIOWrapper(z.open(name), encoding="utf-8-sig", newline="")
    return open(path, encoding="utf-8-sig", newline="")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--lat", type=float)
    ap.add_argument("--lon", type=float)
    ap.add_argument("--radius-km", type=float, default=40)
    ap.add_argument("--csv", help="use this NaPTAN CSV (or zip) instead of downloading")
    ap.add_argument("--out", default=os.path.join(ROOT, "site", "data", "stops.json"))
    a = ap.parse_args()

    lat, lon = a.lat, a.lon
    if lat is None or lon is None:
        c = config_latlon()
        if not c:
            sys.exit("Give --lat and --lon (could not read them from site/config.js)")
        lat, lon = c
    dlat = a.radius_km / 111.0
    dlon = a.radius_km / (111.0 * max(0.2, math.cos(math.radians(lat))))
    s, n, w, e = lat - dlat, lat + dlat, lon - dlon, lon + dlon

    tmp = None
    src = a.csv
    if not src:
        fd, tmp = tempfile.mkstemp(suffix=".csv")
        os.close(fd)
        download(tmp)
        src = tmp
    try:
        stops, seen = [], 0
        with open_csv(src) as f:
            rd = csv.DictReader(f)
            need = {"Latitude", "Longitude", "StopType"}
            if not need <= set(rd.fieldnames or []):
                sys.exit("Unexpected columns: %s" % (rd.fieldnames,))
            for r in rd:
                seen += 1
                if r.get("StopType") not in BUS_TYPES:
                    continue
                if (r.get("Status") or "active").lower() not in ("active", ""):
                    continue
                try:
                    la, lo = float(r["Latitude"]), float(r["Longitude"])
                except ValueError:
                    continue
                if not (s <= la <= n and w <= lo <= e):
                    continue
                name = (r.get("CommonName") or "").strip()
                street = (r.get("Street") or "").strip()
                if street and street.lower() not in name.lower():
                    name = f"{name} ({street})" if name else street
                stops.append([round(la, 6), round(lo, 6), name, (r.get("Indicator") or "").strip(), (r.get("ATCOCode") or "").strip()])
    finally:
        if tmp and os.path.exists(tmp):
            os.remove(tmp)

    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    tmpout = a.out + ".tmp"
    with open(tmpout, "w", encoding="utf-8") as f:
        json.dump({"v": 1, "made": time.strftime("%Y-%m-%d %H:%M"), "centre": [lat, lon], "radius_km": a.radius_km, "stops": stops},
                  f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmpout, a.out)       # swap in the new file in one step
    print(f"Read {seen} NaPTAN rows, kept {len(stops)} bus stops within {a.radius_km:g} km of {lat:.4f},{lon:.4f}.")
    print(f"Wrote {a.out} ({os.path.getsize(a.out)/1e6:.1f} MB)")


if __name__ == "__main__":
    main()
