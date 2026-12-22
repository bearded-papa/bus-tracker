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
    for t in d.get("trips", []):
        stops, times = t[5], t[6]
        try: k = stops.index(idx)
        except ValueError: continue
        if k >= len(stops) - 1: continue          # the trip ends here: nobody boards
        secs = times[k]
        if secs >= now: out.append((secs, str(t[0]), str(t[1] or "")))
    out.sort()
    s = d["stops"][idx]
    return {"stop": {"code": str(code), "name": s[3]}, "date": d.get("date"), "now": now,
            "buses": [{"line": l, "to": h, "secs": secs, "time": hhmm(secs), "mins": max(0, (secs - now + 59) // 60)} for secs, l, h in out[:max(1, min(8, int(n)))]]}
