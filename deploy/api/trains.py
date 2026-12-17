"""Trains (Rail Data Marketplace). Step 1 of the trains work is a measuring spike only: nothing here is used by the planner yet.

stations.json (see STATIONS-NOTICE.txt) says where the stations are, so the spike can count the ones inside each installed map area and then ask
the Live Departure Board about a handful of them, timing the calls and noting what each answer contains."""
import json, os, statistics, time, urllib.error, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
BASES = {"dep": "https://api1.raildata.org.uk/1010-live-departure-board-dep1_2/LDBWS/api/20220120/",    # each Marketplace product has its own address and its own consumer key (sent as x-apikey)
         "arr": "https://api1.raildata.org.uk/1010-live-arrival-board-arr/LDBWS/api/20220120/",
         "svc": "https://api1.raildata.org.uk/1010-service-details1_2/LDBWS/api/20220120/"}
TITLES = {"dep": "Live Departure Board", "arr": "Live Arrival Board", "svc": "Service Details"}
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


def _get(kind, op, arg, key, params=None, bases=None):
    """One call to one Marketplace product: (seconds, bytes, parsed answer or None, error text or '')."""
    t0 = time.time()
    try:
        url = (bases or BASES)[kind] + op + "/" + urllib.parse.quote(arg, safe="") + (("?" + urllib.parse.urlencode(params)) if params else "")
        req = urllib.request.Request(url, headers={"x-apikey": key, "User-Agent": "bus-tracker-api/1.0"})
        with urllib.request.urlopen(req, timeout=15) as r: raw = r.read()
        return time.time() - t0, len(raw), json.loads(raw.decode("utf-8", "replace")), ""
    except urllib.error.HTTPError as e: return time.time() - t0, 0, None, "HTTP %d" % e.code
    except Exception as e: return time.time() - t0, 0, None, type(e).__name__


def _board(key, crs, rows=10, bases=None, kind="dep"):
    return _get(kind, "GetDepBoardWithDetails" if kind == "dep" else "GetArrBoardWithDetails", crs, key, {"numRows": rows}, bases)


def test_key(kind, key, bases=None):
    """Settings > Keys > Trains: try one product's key and say what came back (and how fast). Returns (ok, message); never echoes the key.
    The Service Details key is tried on a real train, so it also needs the departure key (to find one)."""
    def bad(err):
        if err in ("HTTP 401", "HTTP 403"): return False, "Rejected (%s). Use the Consumer key from this product's Specification tab, and check you subscribed to %s." % (err[5:], TITLES[kind])
        if err == "HTTP 429": return True, "The key looks valid, but the service says too many requests right now (429)."
        return False, ("The service answered %s, so the test is inconclusive." % err[5:]) if err.startswith("HTTP") else "Could not reach the service (%s)." % err
    if kind == "svc":
        raise ValueError("use test_svc")
    secs, _n, data, err = _board(key, "HUD", 3, bases, kind)
    if err: return bad(err)
    n = len((data or {}).get("trainServices") or [])
    word = "next train" if kind == "dep" else "arriving train"
    return True, "Works. %s %s%s at Huddersfield (HUD) in %.1f s. Nothing is shown in the app yet." % (n if n else "No", word, "" if n == 1 else "s", secs)


def test_svc(svc_key, dep_key, bases=None):
    if not dep_key: return False, "Save the Live Departure Board key first: this test looks up one real train with it."
    _s, _n, data, err = _board(dep_key, "HUD", 3, bases)
    sv = ((data or {}).get("trainServices") or []) if not err else []
    if not sv or not sv[0].get("serviceID"): return False, "No train was running at Huddersfield just now to look up, so the Service Details key could not be tried. Try again in a few minutes."
    secs, _n, d2, err = _get("svc", "GetServiceDetails", str(sv[0]["serviceID"]), svc_key, None, bases)
    if err in ("HTTP 401", "HTTP 403"): return False, "Rejected (%s). Use the Consumer key from the Service Details product's Specification tab." % err[5:]
    if err: return False, "The service answered %s, so the test is inconclusive." % err
    return True, "Works. Full details for one Huddersfield train in %.1f s. Nothing is shown in the app yet." % secs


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


def spike(keys, boxes_named, bases=None, sample=6, pause=0.3):
    """keys: {"dep": ..., "arr": ..., "svc": ...} (arr and svc optional). boxes_named: [(area name, (south, west, north, east))].
    Counts stations per area, times the departure board for a few of them and, where those keys are set, the arrival board and one train's full details. Never raises."""
    st = stations()
    areas = []
    picks = []
    for name, box in boxes_named:
        inside = in_box(box, st)
        areas.append({"area": name, "stations": len(inside), "examples": [x[1] for x in inside[:6]]})
        if inside and len(picks) < sample and inside[0][0] not in [p[0] for p in picks]: picks.append(inside[0])
    if not any(p[0] == "HUD" for p in picks) and any(x[0] == "HUD" for x in st): picks = [next(x for x in st if x[0] == "HUD")] + picks[:sample - 1]
    calls, errs, shape, first_id = [], [], None, None
    for crs, nm, _la, _lo in picks:
        secs, size, data, err = _board(keys["dep"], crs, bases=bases)
        if err: errs.append(f"{crs} {err}")
        else:
            calls.append({"crs": crs, "name": nm, "secs": round(secs, 2), "bytes": size, "services": len(data.get("trainServices") or [])})
            shape = shape or _shape(data)
            sv = (data.get("trainServices") or [])
            if not first_id and sv and isinstance(sv[0], dict): first_id = sv[0].get("serviceID")
        time.sleep(pause)
    extra = {}
    if keys.get("arr"):
        secs, size, data, err = _board(keys["arr"], picks[0][0] if picks else "HUD", bases=bases, kind="arr")
        extra["arrival"] = {"error": err} if err else {"secs": round(secs, 2), "bytes": size, "services": len((data or {}).get("trainServices") or []), "shape": _shape(data)}
    if keys.get("svc") and first_id:
        secs, size, data, err = _get("svc", "GetServiceDetails", str(first_id), keys["svc"], None, bases)
        extra["service"] = {"error": err} if err else {"secs": round(secs, 2), "bytes": size, "fields": sorted((data or {}).keys())[:40]}
    secs = [c["secs"] for c in calls]
    return {"stations_total": len(st), "areas": areas, "areas_with_stations": sum(1 for a in areas if a["stations"]), "stations_in_areas": sum(a["stations"] for a in areas),
            "calls": calls, "errors": errs, "median_secs": round(statistics.median(secs), 2) if secs else None, "max_secs": max(secs) if secs else None,
            "avg_bytes": int(sum(c["bytes"] for c in calls) / len(calls)) if calls else None, "shape": shape, **extra}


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
    a = r.get("arrival")
    if a: L.append("Arrival board: " + (("failed (%s)" % a["error"]) if a.get("error") else "%d trains, %s s, %d bytes. Each has: %s." % (a["services"], a["secs"], a["bytes"], ", ".join((a["shape"] or {}).get("fields") or []))))
    v = r.get("service")
    if v: L.append("Service details: " + (("failed (%s)" % v["error"]) if v.get("error") else "%s s, %d bytes. Fields: %s." % (v["secs"], v["bytes"], ", ".join(v["fields"]))))
    if r["errors"]: L.append("Problems: " + "; ".join(r["errors"][:6]))
    return L
