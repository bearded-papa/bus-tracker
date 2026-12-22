"""The Android home screen widget: its keys, and what it should say (stdlib only).

The widget cannot get past a sign-in page, so it has a key of its own. A key can do one thing: read GET /api/widget for the account that made it.
Only a hash of each key is kept, in DATA/widget-keys.json, one key per account; making a new one cancels the old one.

What to show is worked out here, not on the phone. The answer is a list of cards, each with the time it applies from and until, so the phone can move on
to the next card by itself between visits. server.py finds the buses (journeys below); this file only turns them into words and times.
"""
import json, re, secrets, time
import accounts

FILE = "widget-keys.json"
HEAD = 3600          # a journey takes over the widget this long before you need to leave
MISSED = 600         # with no arrival time, "has gone" stays this long
SOON, IDLE = 300, 900   # seconds until the phone should ask again: near a journey, and otherwise
SPARE = 60           # the set-off alerts allow a minute at the stop, so the widget does too


# ---------- keys ----------
def _keys():
    d = accounts._read(FILE, {})
    return d if isinstance(d, dict) else {}


def make_key(uid):
    key = "btw_" + secrets.token_urlsafe(32)
    with accounts.LOCK:
        d = {h: v for h, v in _keys().items() if v.get("uid") != uid}
        d[accounts._tok(key)] = {"uid": uid, "made": int(time.time())}
        accounts._write(FILE, d)
    return key


def drop_key(uid):
    with accounts.LOCK:
        d = _keys(); left = {h: v for h, v in d.items() if v.get("uid") != uid}
        if left != d: accounts._write(FILE, left)


_SEEN = {}   # uid -> when the widget last asked (kept in memory: writing a file at every visit would wear the disk for nothing)


def info(uid):
    k = next((v for v in _keys().values() if v.get("uid") == uid), None)
    return {"on": bool(k), "made": k["made"] if k else 0, "seen": _SEEN.get(uid, 0)}


def user_for(key):
    """The account a key belongs to, or None. A removed, switched off, waiting or demo account has no widget."""
    if not re.fullmatch(r"btw_[A-Za-z0-9_-]{43}", key or ""): return None
    k = _keys().get(accounts._tok(key)); u = accounts.get(k["uid"]) if k else None
    if not u or u.get("disabled") or u.get("pending") or u.get("demo"): return None
    _SEEN[u["id"]] = int(time.time())
    return u


# ---------- words ----------
def _late(j):
    if j.get("late") is None: return "Timetable time"
    m = round(j["late"] / 60)
    return "On time" if -1 <= m <= 1 else f"Running {m} min late" if m > 0 else f"Running {-m} min early"


def cards(journeys, hm, quiet="", note=""):
    """journeys: today's, soonest first: {"name", "line", "stop", "due", "walk", "late" (None when not live), "to", "arr", "next", "link"}; times are epoch seconds.
    hm turns epoch seconds into HH:MM. Returns cards in time order with no gaps the phone has to think about: whatever is not covered shows the last one, "quiet"."""
    out, free = [], 0
    for j in sorted(journeys, key=lambda x: x["due"]):
        due, leave = j["due"], j["due"] - j["walk"] - (SPARE if j["walk"] else 0)
        end = (j["arr"] if j.get("arr") else due + MISSED)
        if due <= free: continue   # two saved journeys for the same few minutes: the first one keeps the screen
        base = {"name": j["name"], "link": j.get("link") or "", "note": note}
        bus = f"{j['line']} from {j['stop']} at {hm(due)}"
        if j["walk"]:
            out.append({**base, "kind": "leave", "from": max(free, leave - HEAD), "until": leave, "count": leave, "title": "Leave in", "text": bus + ". " + _late(j) + "."})
            out.append({**base, "kind": "bus", "from": max(free, leave), "until": due, "count": due, "title": "Bus in", "text": bus + ". " + _late(j) + "."})
        else:
            out.append({**base, "kind": "bus", "from": max(free, due - HEAD), "until": due, "count": due, "title": "Bus in", "text": bus + ". " + _late(j) + "."})
        text = (f"It reaches {j['to']} at {hm(j['arr'])}." if j.get("arr") and j.get("to") else "") + (f" Missed it? The next is at {hm(j['next'])}." if j.get("next") else "")
        out.append({**base, "kind": "gone", "from": max(free, due), "until": end, "count": 0, "title": f"The {hm(due)} has gone", "text": text.strip(), "note": ""})
        free = end
    out = [c for c in out if c["until"] > c["from"]]
    return out + [{"kind": "quiet", "from": 0, "until": 0, "count": 0, "name": "", "title": "Nothing needs you", "text": quiet, "note": note, "link": ""}]


def next_check(cs, now):
    """How long the phone should wait before asking again: every few minutes while a journey is close, otherwise longer (but not past the start of one)."""
    live = [c for c in cs if c["kind"] in ("leave", "bus")]
    if any(c["from"] <= now < c["until"] for c in live): return SOON
    starts = [c["from"] - now for c in live if c["from"] > now]
    return int(max(60, min([IDLE] + starts)))
