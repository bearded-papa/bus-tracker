"""The next scheduled buses at one stop, for the Android widget and the ongoing notification (the app cannot work them out itself: the timetable is read by the website).

next_buses(d, code, n, now) takes today's timetable (the same dict the server loads: "stops" are [id, lat, lon, name, code], "trips" are
[line, headsign, operator, originKey, startSecs, stopIdxArray, timesArray, shapeKey]) and the time of day in seconds. Times are timetable times, not live ones."""


def hhmm(secs):
    secs = int(secs)
    return f"{secs // 3600 % 24:02d}:{secs % 3600 // 60:02d}"


def pick_stop(places, now):
    """Which of the person's stops to show: the Home stop before midday (setting off for work), the Work stop after it. Falls back to the other one."""
    first, second = ("home", "work") if now < 12 * 3600 else ("work", "home")
    return (places or {}).get(first) or (places or {}).get(second) or ""


def next_buses(d, code, n=4, now=0):
    if not d or not d.get("stops"): return {"error": "no timetable", "buses": []}
    idx = next((i for i, s in enumerate(d["stops"]) if str(s[0]) == str(code)), None)
    if idx is None: return {"stop": None, "buses": []}
    out = []
    for ti, t in enumerate(d.get("trips", [])):
        stops, times = t[5], t[6]
        try: k = stops.index(idx)
        except ValueError: continue
        if k >= len(stops) - 1: continue          # the trip ends here: nobody boards
        secs = times[k]
        if secs >= now: out.append((secs, str(t[0]), str(t[1] or ""), ti, k))
    out.sort()
    s = d["stops"][idx]
    return {"stop": {"code": str(code), "name": s[3]}, "date": d.get("date"), "now": now,
            "buses": [{"line": l, "to": h, "secs": secs, "time": hhmm(secs), "mins": max(0, (secs - now + 59) // 60), "ti": ti, "k": k} for secs, l, h, ti, k in out[:max(1, min(8, int(n)))]]}


def _dist(la1, lo1, la2, lo2):
    import math
    dy = (la2 - la1) * 111320.0
    dx = (lo2 - lo1) * 111320.0 * math.cos(math.radians((la1 + la2) / 2))
    return math.hypot(dx, dy)


def pin_buses(d, pins, n, now, maxm=900):
    """Next buses at the stop nearest the Home map pin before midday (the Work pin after it, else the other one): the first of the five nearest stops within maxm that has a bus
    left today. None when there is no usable pin or no stop near it."""
    if not d or not d.get("stops"): return None
    first, second = ("home", "work") if now < 12 * 3600 else ("work", "home")
    for role in (first, second):
        pin = next((p for p in (pins or []) if p.get("role") == role and p.get("lat") is not None and p.get("lon") is not None), None)
        if not pin: continue
        near = sorted((_dist(pin["lat"], pin["lon"], s[1], s[2]), str(s[0])) for s in d["stops"])
        near = [c for dd, c in near[:5] if dd <= maxm] if near and near[0][0] <= maxm else []
        best = None
        for c in near:
            r = next_buses(d, c, n, now)
            r["role"] = role
            if best is None: best = r
            if r.get("buses"): return r
        if best is not None: return best
    return None


def near_buses(d, lat, lon, n, now, maxm=900):
    """Next buses at the stop nearest a place (the phone's position): the first of the five nearest stops within maxm that has a bus left. None when no stop is that close."""
    r = pin_buses(d, [{"role": "home", "lat": lat, "lon": lon}], n, now, maxm)
    if r is not None: r["role"] = "near"
    return r


LATE_MIN = 2          # minutes: a bus counts as late on the widget only from here
LATE_WITHIN = 2700    # seconds: only a bus seen at this stop in the last 45 minutes tells us anything


def lateness(rows, now_epoch):
    """{line: minutes late} from recorder rows (route, planned, actual) at one stop: the most recent bus of each line seen in the last 45 minutes,
    kept only when it is LATE_MIN or more late. Times are the recorder's, not a forecast for the next bus."""
    best = {}
    for route, planned, actual in rows:
        if actual is None or planned is None or now_epoch - actual > LATE_WITHIN: continue
        if route not in best or actual > best[route][0]: best[route] = (actual, round((actual - planned) / 60))
    return {k: v[1] for k, v in best.items() if v[1] >= LATE_MIN}


def leave_next(rules, runs_today, now, ahead=3 * 3600):
    """The next daily "leave at" rule of the person's for today: {"name", "secs", "mins"} for the soonest one from 2 minutes ago to `ahead` seconds away, else None.
    Only rules that are on and run today count; "arrive by" rules have no fixed leave time here so they are left out."""
    best = None
    for r in rules or []:
        try:
            if r.get("mode", "depart") != "depart" or not r.get("on", True) or not runs_today(r): continue
            t = int(r["time"])
        except (KeyError, TypeError, ValueError): continue
        if not now - 120 <= t <= now + ahead: continue
        if best is None or t < best["secs"]: best = {"name": str(r.get("name") or "")[:30], "secs": t, "mins": max(0, (t - now + 59) // 60)}
    return best


STATS = {"calls": 0, "t": 0, "late": 0, "leave": False, "rain": False, "err": "", "err_t": 0}   # what the last widget / notification answer carried, for the Status page


def is_last(d, code, line, secs):
    """True when no later bus of this line leaves this stop today (a trip that ends here does not count)."""
    idx = next((i for i, s in enumerate(d["stops"]) if str(s[0]) == str(code)), None)
    if idx is None: return False
    for t in d.get("trips", []):
        if str(t[0]) != str(line): continue
        stops, times = t[5], t[6]
        try: k = stops.index(idx)
        except ValueError: continue
        if k < len(stops) - 1 and times[k] > secs: return False
    return True


WALK_PER_MIN = 80      # metres a minute on foot
WALK_DETOUR = 1.25     # streets are longer than the straight line


def walk_mins(metres):
    """Whole minutes to walk `metres` in a straight line on real streets (at least 1)."""
    return max(1, int(-(-metres * WALK_DETOUR // WALK_PER_MIN)))
