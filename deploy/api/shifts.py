"""The work-shift rota kept for the Shifts tab (one per account, in that account's state file as `shifts`).

{"anchor": "YYYY-MM-DD" (the Monday of week 1), "pattern": 14 entries, one per day of the fortnight from that Monday: "-" off, "7" a 7 am start, "8" an 8 am start,
 "types": {"7": {"start": "HH:MM", "finish": "HH:MM"}, "8": {...}}, "home": place, "work": place, "swaps": {"YYYY-MM-DD": "-" | "7" | "8"}}
A place is {"name", "lat", "lon"}. The times and places are entered by the person in the app; nothing here has a default."""
import datetime, re

HM = re.compile(r"([01]\d|2[0-3]):[0-5]\d")
YMD = re.compile(r"20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])")


def _hm(v): return v if isinstance(v, str) and HM.fullmatch(v) else ""


def _ymd(v):
    if not (isinstance(v, str) and YMD.fullmatch(v)): return None
    try: datetime.date.fromisoformat(v)
    except ValueError: return None
    return v


def _place(v):
    if not isinstance(v, dict): return None
    try: la, lo = float(v["lat"]), float(v["lon"])
    except (KeyError, TypeError, ValueError): return None
    if not (-90 <= la <= 90 and -180 <= lo <= 180): return None
    return {"name": re.sub(r"[<>]", "", str(v.get("name", "")))[:60], "lat": round(la, 5), "lon": round(lo, 5)}


def clean_shifts(b):
    """Validate and trim a rota. A wrong shape raises ValueError; unknown fields are dropped."""
    if not isinstance(b, dict): raise ValueError
    pat = b.get("pattern")
    if not isinstance(pat, list) or len(pat) != 14 or any(x not in ("-", "7", "8") for x in pat): raise ValueError
    anchor = _ymd(b.get("anchor"))
    if not anchor or datetime.date.fromisoformat(anchor).weekday() != 0: raise ValueError
    types = {}
    for k in ("7", "8"):
        t = (b.get("types") or {}).get(k) if isinstance(b.get("types"), dict) else None
        t = t if isinstance(t, dict) else {}
        types[k] = {"start": _hm(t.get("start")), "finish": _hm(t.get("finish"))}
    sw = b.get("swaps") if isinstance(b.get("swaps"), dict) else {}
    swaps = {d: v for d, v in sw.items() if _ymd(d) and v in ("-", "7", "8")}
    keep = sorted(swaps)[-400:]
    return {"anchor": anchor, "pattern": list(pat), "types": types, "home": _place(b.get("home")), "work": _place(b.get("work")), "swaps": {d: swaps[d] for d in keep}}
