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


def search_stops(d, q, lat=None, lon=None, limit=12):
    """Stops whose name holds every word of q, nearest first when a point is given, else by name. A pair of the same name
    within 200 m (the two sides of a road) comes once. Each is {code, name, lat, lon}, with metres when a point is given."""
    words = str(q or "").lower().split()
    if not d or not d.get("stops") or len("".join(words)) < 3: return []
    near = lat is not None and lon is not None
    found = []
    for s in d["stops"]:
        name = str(s[3] or "")
        low = name.lower()
        if all(w in low for w in words):
            found.append((_dist(lat, lon, s[1], s[2]) if near else 0, low, str(s[0]), name, s[1], s[2]))
    found.sort()
    out, seen = [], {}
    for dist, low, code, name, la, lo in found:
        if any(_dist(la, lo, a, b) <= 200 for a, b in seen.get(low, [])): continue
        seen.setdefault(low, []).append((la, lo))
        item = {"code": code, "name": name, "lat": la, "lon": lo}
        if near: item["metres"] = int(round(dist))
        out.append(item)
        if len(out) >= limit: break
    return out


def saved_stops(d, places):
    """The person's saved stops (Home, Work, then the starred ones) with where each is: [{code, name, lat, lon}]."""
    if not d or not d.get("stops"): return []
    p = places or {}
    codes = [p.get("home"), p.get("work")] + [x.get("id") for x in p.get("stops") or [] if isinstance(x, dict)]
    codes = list(dict.fromkeys(str(c) for c in codes if c))
    by = {str(s[0]): s for s in d["stops"] if str(s[0]) in codes}
    return [{"code": c, "name": str(by[c][3] or ""), "lat": by[c][1], "lon": by[c][2]} for c in codes if c in by]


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


def _bearing(a, b, c, e):
    import math
    y = math.sin(math.radians(e - b)) * math.cos(math.radians(c))
    x = math.cos(math.radians(a)) * math.sin(math.radians(c)) - math.sin(math.radians(a)) * math.cos(math.radians(c)) * math.cos(math.radians(e - b))
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def _stop_bearings(d, cand):
    """Direction of travel at each stop of `cand` (indexes): the commonest of its first 12 trips' legs, as the page works it out. {index: bearing or None}."""
    st = d["stops"]
    seen = {i: [] for i in cand}
    open_ = set(cand)
    for t in d.get("trips", []):
        sq = t[5]
        if not any(i in open_ for i in sq): continue
        for k, i in enumerate(sq):
            if i in open_:
                a = st[i if k + 1 < len(sq) else sq[k - 1]]; c = st[sq[k + 1] if k + 1 < len(sq) else i]
                if k + 1 >= len(sq) and k == 0: continue
                if _dist(a[1], a[2], c[1], c[2]) < 5: continue
                seen[i].append(_bearing(a[1], a[2], c[1], c[2]))
                if len(seen[i]) >= 12: open_.discard(i)
        if not open_: break
    out = {}
    for i in cand:
        v = seen.get(i) or []
        if not v: out[i] = None; continue
        cnt = {}
        first = {}
        for g in v:
            q = round(g / 45) % 8; cnt[q] = cnt.get(q, 0) + 1; first.setdefault(q, g)
        out[i] = first[max(cnt, key=lambda q: cnt[q])]
    return out


def partner_stop(d, idx, maxapart=250):
    """The stop on the other side of the road, as the map's pinned card pairs them (pinPick): within maxapart metres, buses going the opposite way
    (90 degrees round, 60 when the name is the same; the same name also wins a near tie by 40 m). Direction at a stop = the commonest of its first 12 trips' legs,
    as the page works it out. Returns the stop index or None."""
    st = d["stops"]
    s = st[idx]
    cand = {i for i, x in enumerate(st) if abs(x[1] - s[1]) < 0.004 and abs(x[2] - s[2]) < 0.007 and _dist(s[1], s[2], x[1], x[2]) <= maxapart}
    cand.add(idx)
    brgs = _stop_bearings(d, cand)
    b0 = brgs[idx]
    if b0 is None: return None
    nm = lambda x: " ".join(str(x[3] or "").strip().lower().split())
    best, bs = None, 1e9
    for i in cand:
        if i == idx: continue
        b1 = brgs[i]
        if b1 is None: continue
        same = nm(st[i]) == nm(s)
        df = abs(((b0 - b1) % 360 + 540) % 360 - 180)
        if df < (60 if same else 90): continue
        sc = _dist(s[1], s[2], st[i][1], st[i][2]) - (40 if same else 0)
        if sc < bs: best, bs = i, sc
    return best


def your_side(d, a, b, la, lo):
    """Which of two stops across a road is on the person's own side, as the map card's pinSide works it out: stop `a`'s direction of travel runs along the road,
    buses keep left, so a stop is at the left kerb; standing to the left of `a`'s direction, measured from the middle of the pair, you are on a's side.
    'a', 'b', or None when you are about on the middle line or a's direction is unknown."""
    import math
    st = d["stops"]
    bearing = _stop_bearings(d, {a})[a]
    if bearing is None: return None
    s, t = st[a], st[b]
    mlat, mlon = (s[1] + t[1]) / 2, (s[2] + t[2]) / 2
    cl = math.cos(math.radians(mlat))
    ux, uy = (lo - mlon) * cl * 111320, (la - mlat) * 110540
    r = math.radians(bearing); dx, dy = math.sin(r), math.cos(r)
    left = -dy * ux + dx * uy
    return None if abs(left) < 3 else ("a" if left > 0 else "b")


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


WALK_PER_MIN = 75      # metres a minute on foot (the page's default pace of 1.25 m/s)
WALK_DETOUR = 1.25     # streets are longer than the straight line


def walk_mins(metres):
    """Whole minutes to walk `metres` in a straight line on real streets (at least 1)."""
    return max(1, int(metres * WALK_DETOUR / WALK_PER_MIN + 0.5))   # rounded to the nearest minute, as the map card does
