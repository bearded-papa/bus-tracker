"""The Shifts check on the server: for a day's timetable, is there a bus that gets you to work by the start of the shift, and one home after it finishes?

A port of the page's check (site/js/plan-core.js pcSearch + pcOneChange, site/js/shift-core.js shCheck and shVerdict), direct buses and one change only, so a morning message
and the calendar agree. Times are seconds after midnight. A timetable d is {"stops": [[code, lat, lon, name, ...]], "trips": [[line, head, op, dir, start, [stop numbers], [times], ...]]}."""
import math

WALKMAX = 400          # metres you will walk to change bus (the planner's value)
MAXWAIT = 60           # longest wait to change, minutes
ARR_BACK = 7200        # arrive-by: the first bus may leave up to two hours before
LATER_SPAN = 3600      # leave-after: first buses within an hour after you can be there


def dist(a, b, c, d):
    r = math.radians; x = r(c - a); y = r(d - b)
    q = math.sin(x / 2) ** 2 + math.cos(r(a)) * math.cos(r(c)) * math.sin(y / 2) ** 2
    return 12742000 * math.asin(math.sqrt(q))


class Day:
    """A day's timetable with the two lookups the search needs: trips calling at each stop, and a grid of stops (about 0.01 degree cells)."""
    def __init__(self, d):
        self.stops = d["stops"]; self.trips = d["trips"]
        self.at = {}
        for ti, t in enumerate(self.trips):
            for s in t[5]: self.at.setdefault(s, []).append(ti)
        self.grid = {}
        for i, s in enumerate(self.stops): self.grid.setdefault((math.floor(s[1] * 100), math.floor(s[2] * 100)), []).append(i)

    def around(self, x, within=WALKMAX):
        """Stop x and the stops within `within` metres of it, as [(stop, metres)]."""
        la, lo = self.stops[x][1], self.stops[x][2]; r = []
        for a in range(math.floor((la - .0045) * 100), math.floor((la + .0045) * 100) + 1):
            for b in range(math.floor((lo - .0075) * 100), math.floor((lo + .0075) * 100) + 1):
                for y in self.grid.get((a, b), ()):
                    dd = 0 if y == x else dist(la, lo, self.stops[y][1], self.stops[y][2])
                    if dd <= within: r.append((y, dd))
        return r

    def near(self, lat, lon):
        """The nearest stops to a place: within 800 m, at most 10; else the nearest 3 within 3 km. [(stop, metres)]."""
        allv = sorted(((dist(lat, lon, s[1], s[2]), i) for i, s in enumerate(self.stops) if abs(s[1] - lat) < .03 and abs(s[2] - lon) < .05))
        allv = [(i, d) for d, i in allv if d <= 3000]
        close = [(i, d) for i, d in allv if d <= 800][:10]
        return close if close else allv[:3]


def _one_change(day, cand, F, B, walkspd, cx):
    """One-change journeys from the candidate first trips (those leaving F) to B. cand: dicts with ti, tr, ts, jf. Returns dicts with r (the candidate), o (second trip) and arr."""
    trips = day.trips
    toB = cx.get("toB")
    if toB is None:
        toB = cx["toB"] = {}
        for ti in day.at.get(B, ()):
            tr = trips[ti]; st = tr[5]
            jb = len(st) - 1 - st[::-1].index(B)
            for jx in range(jb):
                si = st[jx]
                if si == B: continue
                toB.setdefault(si, []).append((ti, tr, jx, jb))
    near = cx.setdefault("near", {})

    def around(X):
        r = near.get(X)
        if r is None:
            r = near[X] = [(y, dd) for y, dd in day.around(X) if y in toB]
        return r
    out = []
    for r in cand:
        tr = r["tr"]; st = tr[5]; jf = st.index(F); best = None
        for jx in range(jf + 1, len(st)):
            X = st[jx]; a1 = tr[6][jx]
            for Y, dd in around(X):
                walk = round(dd / walkspd)
                for (oti, otr, ojx, ojb) in toB[Y]:
                    if oti == r["ti"] or otr[0] == tr[0]: continue
                    d2 = otr[6][ojx]
                    if d2 < a1 + walk + 120 or d2 > a1 + walk + MAXWAIT * 60: continue
                    arr = otr[6][ojb]
                    if best is None or arr < best["arr"] or (arr == best["arr"] and dd < best["dd"]):
                        best = {"r": r, "arr": arr, "dd": dd, "oti": oti}
        if best: out.append(best)
    out.sort(key=lambda c: (c["arr"], -c["r"]["ts"]))
    seen = {}; res = []
    for c in out:
        n = seen.get(c["oti"], 0)
        if n >= 2: continue
        seen[c["oti"]] = n + 1; res.append(c)
    return res


def _run(day, FL, TL, T, arr, walkspd):
    """The search the page makes for one direction: arr True = arrive by T; False = leave at or after T. Returns {n, leave, arrive} for the best way (n = distinct first buses)."""
    t0 = T; by = {}; cxs = {}
    for fi, (fstop, fd) in enumerate(FL):
        wf = round(fd / walkspd); cand = []
        for ti in day.at.get(fstop, ()):
            tr = day.trips[ti]; jf = tr[5].index(fstop); ts = tr[6][jf]
            if arr:
                if ts < T - ARR_BACK or ts > T: continue
            elif ts < t0 + wf or ts > t0 + LATER_SPAN: continue
            cand.append({"ti": ti, "tr": tr, "ts": ts, "jf": jf})
        if not cand: continue
        for tstop, td in TL:
            if tstop == fstop: continue
            wt = round(td / walkspd); rest = []
            for r in cand:
                st = r["tr"][5]
                jt = len(st) - 1 - st[::-1].index(tstop) if tstop in st else -1
                if jt > r["jf"]:
                    there = r["tr"][6][jt] + wt
                    if arr and there > T: continue
                    _take(by, r["ti"], r["ts"] - wf, there, arr)
                else: rest.append(r)
            if not rest: continue
            cx = cxs.setdefault(tstop, {})
            for c in _one_change(day, rest, fstop, tstop, walkspd, cx):
                there = c["arr"] + wt
                if arr and there > T: continue
                _take(by, c["r"]["ti"], c["r"]["ts"] - wf, there, arr)
    vals = list(by.values())
    if not vals: return {"n": 0, "leave": None, "arrive": None}
    best = max(vals, key=lambda v: v[0]) if arr else min(vals, key=lambda v: v[1])   # latest set-off in / earliest arrival home
    return {"n": len(vals), "leave": best[0], "arrive": best[1]}


def _take(by, first, leave, there, arr):
    """Keep, per first bus, the best way: arrive by = the latest set-off; leave after = the earliest arrival (the page's rule)."""
    o = by.get(first)
    if o is None or (leave > o[0] if arr else there < o[1]): by[first] = (leave, there)


def check(day, home, work, start, finish, walkspd=1.25):
    """One day's answer for a shift starting at `start` and finishing at `finish` (seconds). home / work are (lat, lon). Returns {"in": {...}, "home": {...}, "state": "ok"|"lift"|"unchecked", "noIn", "noHome"}."""
    hl = day.near(*home); wl = day.near(*work)
    if not hl or not wl: return {"state": "unchecked", "why": "no bus stops near " + ("home" if not hl else "work")}
    a = _run(day, hl, wl, start, True, walkspd)
    b = _run(day, wl, hl, finish, False, walkspd)
    no_in, no_home = not a["n"], not b["n"]
    return {"in": a, "home": b, "state": "lift" if no_in or no_home else "ok", "noIn": no_in, "noHome": no_home}


# ---------- the daily run ----------
def secs(hm):
    try: h, m = hm.split(":"); return int(h) * 3600 + int(m) * 60
    except Exception: return None


def kind_of(sh, day):
    """The rota's answer for a date ("-", "7", "8"; None when unusable). The same rule as server.shift_kind, kept here so this module stands alone."""
    import datetime
    try:
        swap = (sh.get("swaps") or {}).get(day.isoformat())
        if swap in ("-", "7", "8"): return swap
        a = datetime.date.fromisoformat(sh["anchor"])
        k = sh["pattern"][(day - a).days % 14]
        return k if k in ("-", "7", "8") else None
    except Exception: return None


def places_of(sh, pins):
    """(home, work) as (lat, lon): the rota's own places, else the Home / Work map pins. None for one that is missing."""
    def one(role):
        p = (sh or {}).get(role)
        if p and p.get("lat") is not None and p.get("lon") is not None: return (float(p["lat"]), float(p["lon"]))
        for q in pins or []:
            if q.get("role") == role and q.get("lat") is not None and q.get("lon") is not None: return (float(q["lat"]), float(q["lon"]))
        return None
    return one("home"), one("work")


def scan(sh, pins, today, load, walkspd=1.25, horizon=14):
    """Check every shift from today for `horizon` days. load(date) -> a timetable dict for that date, or None when the server has none. Returns {date: result}."""
    import datetime
    home, work = places_of(sh, pins)
    if not home or not work: return {}
    out = {}
    for k in range(horizon):
        day = today + datetime.timedelta(days=k); kind = kind_of(sh, day)
        if kind in (None, "-"): continue
        t = (sh.get("types") or {}).get(kind) or {}
        st, fin = secs(t.get("start", "")), secs(t.get("finish", ""))
        if st is None or fin is None: continue
        d = load(day.isoformat())
        if not d: continue
        try: r = check(Day(d), home, work, st, fin, walkspd)
        except Exception as e: r = {"state": "unchecked", "why": "check failed (%s)" % str(e)[:60]}
        r["kind"] = kind; out[day.isoformat()] = r
        del d
    return out


def problems(results, told):
    """Shifts that need a lift and have not been reported in this form already. told: {date: signature}. Returns ([(date, kind, text)], new told)."""
    new = {}; out = []
    for date in sorted(results):
        r = results[date]
        if r.get("state") != "lift": continue
        sig = ("in" if r.get("noIn") else "") + ("home" if r.get("noHome") else "")
        new[date] = sig
        if told.get(date) == sig: continue
        text = "no bus gets you in on time and none gets you home" if r.get("noIn") and r.get("noHome") else "no bus gets you in on time" if r.get("noIn") else "no bus gets you home"
        out.append((date, r.get("kind"), text))
    return out, new
