"""Checks and tidies the saved journeys, places and trips that the page sends (no state, no network). Moved out of server.py."""


def _dropped(what, e):
    """A saved item that did not pass the checks is left out of the save: say so in the server log instead of losing it silently."""
    import time
    print(time.strftime("%H:%M:%S"), "journeys: dropped a", what, "that did not pass the checks:", repr(e)[:100], flush=True)


def _txt(v, n): return str(v)[:n] if isinstance(v, (str, int, float)) else ""
def _num(v):
    if isinstance(v, bool) or not isinstance(v, (int, float)): raise ValueError
    return v
def _pt(p):
    return {"lat": round(float(_num(p["lat"])), 6), "lon": round(float(_num(p["lon"])), 6), "label": _txt(p.get("label"), 60)}
def _trip(x):
    ends = x.get("ends")
    if isinstance(ends, dict):
        ends = {k: ([round(float(_num(ends[k][0])), 6), round(float(_num(ends[k][1])), 6)] if isinstance(ends.get(k), list) and len(ends[k]) == 2 else None) for k in ("f", "t")}
    else: ends = None
    walk = x.get("walk")
    walk = [_txt(walk[0], 30), _txt(walk[1], 30)] if isinstance(walk, list) and len(walk) == 2 else None
    legs = [{"r": _txt(l["r"], 12), "o": _txt(l["o"], 30), "s": _num(l["s"]), "a": _txt(l["a"], 30), "b": _txt(l["b"], 30)} for l in x["legs"][:3]]
    if not legs: raise ValueError
    return {"kind": "trip", "id": _txt(x.get("id"), 20), "title": _txt(x.get("title"), 120), "date": _txt(x.get("date"), 10),
            "leave": int(_num(x["leave"])), "arrive": int(_num(x["arrive"])), "lines": [_txt(l, 90) for l in (x.get("lines") or [])[:16]],
            "legs": legs, "walk": walk, "ends": ends, "expires": int(_num(x["expires"]))}
def clean_journeys(b):
    if not isinstance(b, dict): raise ValueError
    items = []
    for x in (b.get("items") or [])[:40]:
        try:
            if x.get("kind") == "route":
                items.append({"kind": "route", "id": _txt(x.get("id"), 20), "name": _txt(x.get("name"), 120), "from": _pt(x["from"]), "to": _pt(x["to"]),
                              "when": None if x.get("when") is None else int(_num(x["when"])), "arrive": bool(x.get("arrive"))})
            elif x.get("kind") == "trip":
                items.append(_trip(x))
        except Exception as e:
            _dropped("saved route or trip", e)
    places = []
    for p in (b.get("myplaces") or [])[:30]:
        try:
            q = _pt(p)
            if p.get("role") in ("home", "work"): q["role"] = p["role"]
            places.append(q)
        except Exception as e: _dropped("map place", e)
    recents = []
    for p in (b.get("recents") or [])[:6]:
        try: recents.append(_pt(p))
        except Exception as e: _dropped("recent place", e)
    # plans kept for one-off alert notifications (so any device can open them): same shape as a trip, newest ten
    kept = []
    for x in (b.get("kept") or [])[:10]:
        try: kept.append(_trip(x))
        except Exception as e: _dropped("kept plan", e)
    return {"items": items, "myplaces": places, "recents": recents, "kept": kept}
