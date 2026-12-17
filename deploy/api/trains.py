"""Trains (Rail Data Marketplace). Step 1 of the trains work is a measuring spike only: nothing here is used by the planner yet.

stations.json (see STATIONS-NOTICE.txt) says where the stations are, so the spike can count the ones inside each installed map area and then ask
the Live Departure Board about a handful of them, timing the calls and noting what each answer contains."""
import json, os, statistics, time, urllib.error, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
LDB = "https://api1.raildata.org.uk/1010-live-departure-board-dep1_2/LDBWS/api/20220120/"
_ST = []


def stations():
    """[(crs, name, lat, lon)] for every station in stations.json (loaded once)."""
    if not _ST:
        try:
            with open(os.path.join(HERE, "stations.json"), encoding="utf-8") as f: _ST.extend(tuple(s) for s in json.load(f))
        except (OSError, ValueError): pass
    return _ST


def in_box(box, st=None):
    """Stations inside (south, west, north, east)."""
    s, w, n, e = box
    return [x for x in (st or stations()) if s <= x[2] <= n and w <= x[3] <= e]


def _board(key, crs, rows=10, ldb=None):
    """One Live Departure Board call: (seconds, bytes, parsed answer or None, error text or '')."""
    t0 = time.time()
    try:
        req = urllib.request.Request((ldb or LDB) + "GetDepBoardWithDetails/" + urllib.parse.quote(crs) + "?" + urllib.parse.urlencode({"numRows": rows}), headers={"x-apikey": key, "User-Agent": "bus-tracker-api/1.0"})
        with urllib.request.urlopen(req, timeout=15) as r: raw = r.read()
        return time.time() - t0, len(raw), json.loads(raw.decode("utf-8", "replace")), ""
    except urllib.error.HTTPError as e: return time.time() - t0, 0, None, "HTTP %d" % e.code
    except Exception as e: return time.time() - t0, 0, None, type(e).__name__


def _shape(data):
    """What one board answer contains: the field names of a service and whether later calling points (with times) are in it."""
    svc = ((data or {}).get("trainServices") or [])
    first = svc[0] if svc and isinstance(svc[0], dict) else {}
    cps = first.get("subsequentCallingPoints")
    n_cp = 0
    try: n_cp = sum(len(g.get("callingPoint") or []) for g in cps or [])
    except Exception: pass
    return {"services": len(svc), "fields": sorted(first.keys())[:40], "calling_points_first_service": n_cp,
            "board_fields": sorted(k for k in (data or {}) if k != "trainServices")[:20]}


def spike(key, boxes_named, ldb=None, sample=6, pause=0.3):
    """boxes_named: [(area name, (south, west, north, east))]. Counts stations per area and times the board for a few of them. Never raises."""
    st = stations()
    areas = []
    picks = []
    for name, box in boxes_named:
        inside = in_box(box, st)
        areas.append({"area": name, "stations": len(inside), "examples": [x[1] for x in inside[:6]]})
        if inside and len(picks) < sample and inside[0][0] not in [p[0] for p in picks]: picks.append(inside[0])
    if not any(p[0] == "HUD" for p in picks) and any(x[0] == "HUD" for x in st): picks = [next(x for x in st if x[0] == "HUD")] + picks[:sample - 1]
    calls, errs, shape = [], [], None
    for crs, nm, _la, _lo in picks:
        secs, size, data, err = _board(key, crs, ldb=ldb)
        if err: errs.append(f"{crs} {err}")
        else:
            calls.append({"crs": crs, "name": nm, "secs": round(secs, 2), "bytes": size, "services": len(data.get("trainServices") or [])})
            shape = shape or _shape(data)
        time.sleep(pause)
    secs = [c["secs"] for c in calls]
    return {"stations_total": len(st), "areas": areas, "areas_with_stations": sum(1 for a in areas if a["stations"]), "stations_in_areas": sum(a["stations"] for a in areas),
            "calls": calls, "errors": errs, "median_secs": round(statistics.median(secs), 2) if secs else None, "max_secs": max(secs) if secs else None,
            "avg_bytes": int(sum(c["bytes"] for c in calls) / len(calls)) if calls else None, "shape": shape}


def summary(r):
    """The result as short plain lines for the Keys page."""
    if not r["stations_total"]: return ["The station list is missing from this server image."]
    L = [f"{r['stations_total']} stations known. {r['stations_in_areas']} lie inside your {len(r['areas'])} installed map area(s); {r['areas_with_stations']} of those areas have at least one."]
    for a in r["areas"][:12]: L.append(f"  {a['area']}: {a['stations']} station(s)" + (" e.g. " + ", ".join(a["examples"][:3]) if a["examples"] else ""))
    if r["calls"]:
        L.append(f"Live board: {len(r['calls'])} stations asked, median {r['median_secs']} s, slowest {r['max_secs']} s, about {r['avg_bytes']} bytes each.")
        for c in r["calls"]: L.append(f"  {c['crs']} {c['name']}: {c['services']} trains, {c['secs']} s")
        sh = r["shape"] or {}
        L.append(f"Each train has: {', '.join(sh.get('fields') or [])}.")
        L.append("Later calling points with times: " + ("yes (%d on the first train)" % sh["calling_points_first_service"] if sh.get("calling_points_first_service") else "not in the answer"))
    if r["errors"]: L.append("Problems: " + "; ".join(r["errors"][:6]))
    return L
