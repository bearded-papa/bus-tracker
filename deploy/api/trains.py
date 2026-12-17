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


def _board(key, crs, rows=10, bases=None, kind="dep", to=None, off=0):
    params = {"numRows": rows}
    if off and kind == "dep": params.update({"timeOffset": off, "timeWindow": 120})   # a later window: trains leaving off minutes from now
    if to and kind == "dep": params.update({"filterCrs": to, "filterType": "to"})   # only trains that call at that station, so a busy station's next 10 trains are not all going elsewhere
    return _get(kind, "GetDepBoardWithDetails" if kind == "dep" else "GetArrBoardWithDetails", crs, key, params, bases)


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


# ---- Next trains at a station (what the app's station sheet asks for) ----
import re, threading
_CACHE, _CALLS, _LK = {}, [], threading.Lock()
_FILLER = {"station", "stations", "railway", "rail", "train", "trains", "stn", "the"}
TTL = 30            # seconds a board is reused, so many people tapping one station cost one call
MAX_PER_MIN = 60    # calls to the Marketplace per minute in total


def stations_in(box):
    """[{crs, name, lat, lon}] inside (south, west, north, east), capped so a zoomed-out map cannot ask for all of them."""
    return [{"crs": c, "name": n, "lat": la, "lon": lo} for c, n, la, lo in in_box(box)[:400]]


def search(q, limit=6):
    """Stations whose name contains q (3+ letters), best matches first: a name that starts with it comes before one that only contains it."""
    words = [w for w in re.findall(r"[a-z0-9]+", (q or "").lower()) if w not in _FILLER]   # "Leeds railway station" and "Leeds train" both mean Leeds
    if not words or len("".join(words)) < 3: return []
    def has(name):
        parts = re.findall(r"[a-z0-9]+", name.lower())
        return all(any(p.startswith(w) for p in parts) for w in words)
    hit = [x for x in stations() if has(x[1])]
    first = words[0]
    hit.sort(key=lambda x: (not x[1].lower().startswith(first), len(x[1])))
    return [{"crs": c, "name": n, "lat": la, "lon": lo} for c, n, la, lo in hit[:limit]]


def _name(x):
    """A destination or origin is a list of places in the answer; show them joined (a train that splits has two)."""
    if isinstance(x, list): return " & ".join(str(p.get("locationName") or "") for p in x if isinstance(p, dict) and p.get("locationName"))
    return str(x or "")


def _calls(groups):
    out = []
    for g in groups or []:
        for p in (g.get("callingPoint") or []) if isinstance(g, dict) else []:
            if isinstance(p, dict) and p.get("locationName"): out.append({"c": str(p.get("crs") or ""), "n": str(p["locationName"]), "t": str(p.get("st") or p.get("sta") or ""), "e": str(p.get("et") or p.get("at") or "")})
    return out[:14]


def _row(s, arriving):
    if arriving: t, e, place, calls = s.get("sta"), s.get("eta"), s.get("origin"), s.get("previousCallingPoints")
    else: t, e, place, calls = s.get("std"), s.get("etd"), s.get("destination"), s.get("subsequentCallingPoints")
    return {"time": str(t or ""), "est": str(e or ""), "place": _name(place), "plat": str(s.get("platform") or ""), "cancelled": bool(s.get("isCancelled") or s.get("filterLocationCancelled")),
            "why": str(s.get("delayReason") or ""), "op": str(s.get("operator") or ""), "len": s.get("length") or 0, "calls": _calls(calls)}


def view(crs, dep_key, arr_key, arrivals=False, bases=None, now=None, to=None, off=0):
    """(http status, body) for one station: next trains, and the next arrivals when asked for and the arrival key is set.
    Reuses an answer for TTL seconds and limits the calls made per minute. Never returns a key."""
    crs = (crs or "").strip().upper()
    if not re.fullmatch(r"[A-Z]{3}", crs) or not any(s[0] == crs for s in stations()): return 404, {"error": "No such station."}
    if not dep_key: return 404, {"error": "Trains are not set up on this server."}
    to = (to or "").strip().upper() or None
    try: off = max(0, min(119, int(off or 0)))
    except (TypeError, ValueError): return 400, {"error": "Bad time offset."}
    if to and (not re.fullmatch(r"[A-Z]{3}", to) or not any(s[0] == to for s in stations())): return 404, {"error": "No such station."}
    now = now if now is not None else time.time()
    out = {"crs": crs, "name": next(s[1] for s in stations() if s[0] == crs), "credit": "Data provided by National Rail"}
    for kind, key in (("dep", dep_key),) + ((("arr", arr_key),) if arrivals and arr_key else ()):
        with _LK:
            hit = _CACHE.get((crs, kind, to if kind == "dep" else None, off if kind == "dep" else 0))
            if hit and now - hit[0] < TTL: data, at = hit[1], hit[0]
            else:
                _CALLS[:] = [t for t in _CALLS if now - t < 60]
                if len(_CALLS) >= MAX_PER_MIN: return 429, {"error": "Lots of train lookups just now. Try again in a minute."}
                _CALLS.append(now); data = None
        if data is None:
            _s, _n, data, err = _board(key, crs, 10 if to else 8, bases, kind, to, off)
            if err: return 502, {"error": "The train service did not answer (%s). Try again in a minute." % err}
            at = now
            with _LK:
                _CACHE[(crs, kind, to if kind == "dep" else None, off if kind == "dep" else 0)] = (now, data)
                for k in [k for k, v in _CACHE.items() if now - v[0] > 300]: _CACHE.pop(k, None)
        out["departures" if kind == "dep" else "arrivals"] = [_row(s, kind == "arr") for s in ((data or {}).get("trainServices") or []) if isinstance(s, dict)][:10 if to else 8]
        out["updated" if kind == "dep" else "arr_updated"] = int(at)
        if (data or {}).get("nrccMessages"): out.setdefault("notes", []).extend(str(m.get("value") if isinstance(m, dict) else m)[:300] for m in (data["nrccMessages"] or [])[:2])
    out["arrivals_available"] = bool(arr_key)
    return 200, out
