"""Weather for the bus tracker.

Fetches a forecast from Open-Meteo (free, no key), keeps it for 15 minutes and turns it into the small shape the
Weather page, the journey sheet and the set-off alert use. Nothing here is needed for the buses to work: any failure
returns None or an error and the caller carries on without weather.

Times are UK local time. Wind is in mph, temperatures in degrees C.
"""
import datetime, json, os, threading, time, urllib.parse, urllib.request
from zoneinfo import ZoneInfo

LON = ZoneInfo("Europe/London")
URL = os.environ.get("WEATHER_URL", "https://api.open-meteo.com/v1/forecast")
TTL = 900            # a forecast is reused for 15 minutes
FAIL_TTL = 300       # after a failed fetch, do not try that spot again for 5 minutes
MAX_PLACES = 40      # most places kept at once
MAX_PER_HOUR = 90    # safety cap on real fetches so a runaway page cannot hammer the service
_cache = {}          # (lat, lon rounded to 2 places) -> (fetched at, data or None, error text)
_hits = []           # times of real fetches
_lock = threading.Lock()
STATS = {"ok": 0, "fail": 0, "last_ok": 0, "last_error": "", "last_error_t": 0}

# Open-Meteo WMO weather code -> (emoji, words)
_CODES = {0: ("☀️", "Clear"), 1: ("🌤", "Mainly clear"), 2: ("⛅", "Partly cloudy"), 3: ("☁️", "Overcast"),
          45: ("🌫", "Fog"), 48: ("🌫", "Freezing fog"),
          51: ("🌦", "Light drizzle"), 53: ("🌦", "Drizzle"), 55: ("🌦", "Heavy drizzle"), 56: ("🌧", "Freezing drizzle"), 57: ("🌧", "Freezing drizzle"),
          61: ("🌧", "Light rain"), 63: ("🌧", "Rain"), 65: ("🌧", "Heavy rain"), 66: ("🌧", "Freezing rain"), 67: ("🌧", "Freezing rain"),
          71: ("🌨", "Light snow"), 73: ("❄️", "Snow"), 75: ("❄️", "Heavy snow"), 77: ("❄️", "Snow grains"),
          80: ("🌦", "Light showers"), 81: ("🌧", "Showers"), 82: ("🌧", "Heavy showers"),
          85: ("🌨", "Snow showers"), 86: ("🌨", "Heavy snow showers"), 95: ("⛈", "Thunderstorm"), 96: ("⛈", "Thunderstorm and hail"), 99: ("⛈", "Thunderstorm and hail")}


def describe(code):
    return _CODES.get(code, ("🌡", "Unknown"))


def is_wet(h):
    """An hour counts as wet when real rain or snow is forecast, or the chance is high."""
    return (h.get("mm") or 0) >= 0.2 or (h.get("pp") or 0) >= 60


def _num(v, nd=0):
    try: return round(float(v), nd) if nd else int(round(float(v)))
    except (TypeError, ValueError): return None


def _url(lat, lon):
    q = {"latitude": f"{lat:.2f}", "longitude": f"{lon:.2f}", "timezone": "Europe/London", "wind_speed_unit": "mph", "forecast_days": 6,
         "current": "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation",
         "hourly": "temperature_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m",
         "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max"}
    return URL + "?" + urllib.parse.urlencode(q)


def _shape(raw, lat, lon, now_ts):
    """Turn Open-Meteo's answer into: now, hours (from the current hour, up to 36), days (the next 5), today's high and low."""
    cur, hr, dy = raw["current"], raw["hourly"], raw["daily"]
    ic, tx = describe(cur.get("weather_code"))
    out = {"lat": round(lat, 4), "lon": round(lon, 4), "fetched": int(now_ts),
           "now": {"temp": _num(cur.get("temperature_2m")), "feels": _num(cur.get("apparent_temperature")), "wind": _num(cur.get("wind_speed_10m")),
                   "mm": _num(cur.get("precipitation"), 1), "ic": ic, "tx": tx}}
    cur_hour = str(cur.get("time", ""))[:13]
    hours = []
    for i, t in enumerate(hr["time"]):
        if t[:13] < cur_hour: continue
        h_ic, h_tx = describe(hr["weather_code"][i])
        hours.append({"t": t, "temp": _num(hr["temperature_2m"][i]), "pp": _num(hr["precipitation_probability"][i]), "mm": _num(hr["precipitation"][i], 1),
                      "wind": _num(hr["wind_speed_10m"][i]), "ic": h_ic, "tx": h_tx})
        if len(hours) >= 36: break
    out["hours"] = hours
    days = []
    for i, dte in enumerate(dy["time"]):
        d_ic, d_tx = describe(dy["weather_code"][i])
        days.append({"date": dte, "hi": _num(dy["temperature_2m_max"][i]), "lo": _num(dy["temperature_2m_min"][i]), "pp": _num(dy["precipitation_probability_max"][i]), "ic": d_ic, "tx": d_tx})
    out["today"] = days[0] if days else None
    out["days"] = days[1:6]
    out["banner"] = banner(hours)
    return out


def _slot(h):
    return datetime.datetime.strptime(h["t"][:16], "%Y-%m-%dT%H:%M")


def banner(hours):
    """One line saying when it rains today: 'Dry until 16:00, then rain until about 21:00'."""
    if not hours: return ""
    day = hours[0]["t"][:10]
    today = [h for h in hours if h["t"][:10] == day]
    wet = [is_wet(h) for h in today]
    if not any(wet): return "Dry for the rest of today"
    first = wet.index(True)
    last = len(wet) - 1 - wet[::-1].index(True)
    end = f"{(_slot(today[last]).hour + 1) % 24:02d}:00"
    if first == 0:
        return "Rain now, easing about " + end if last < len(today) - 1 else "Rain for the rest of today"
    start = f"{_slot(today[first]).hour:02d}:00"
    if last == len(today) - 1: return f"Dry until {start}, then rain for the rest of today"
    return f"Dry until {start}, then rain until about {end}"


def forecast(lat, lon, now=None):
    """The shaped forecast for a place, from cache when fresh. Returns (data, error). Never raises."""
    now = time.time() if now is None else now
    key = (round(lat, 2), round(lon, 2))
    with _lock:
        got = _cache.get(key)
        if got and now - got[0] < (TTL if got[1] else FAIL_TTL): return got[1], got[2]
        _hits[:] = [t for t in _hits if now - t < 3600]
        if len(_hits) >= MAX_PER_HOUR:
            return (got[1], "too many weather lookups this hour") if got and got[1] else (None, "too many weather lookups this hour")
        _hits.append(now)
    try:
        req = urllib.request.Request(_url(lat, lon), headers={"User-Agent": "bus-tracker-api/1.0"})
        with urllib.request.urlopen(req, timeout=6) as r: raw = json.load(r)
        data, err = _shape(raw, lat, lon, now), ""
        STATS["ok"] += 1; STATS["last_ok"] = int(now)
    except Exception as e:
        data, err = None, f"{type(e).__name__}: {e}"[:160]
        STATS["fail"] += 1; STATS["last_error"] = err; STATS["last_error_t"] = int(now)
        if got and got[1] and now - got[0] < 6 * 3600: data = got[1]   # an old forecast is better than none
    with _lock:
        if len(_cache) >= MAX_PLACES and key not in _cache: _cache.pop(min(_cache, key=lambda k: _cache[k][0]))
        _cache[key] = (now, data, err)
    return data, err


def at(data, when):
    """The hourly entry covering a UK local datetime, or None."""
    if not data: return None
    stamp = when.strftime("%Y-%m-%dT%H")
    for h in data["hours"]:
        if h["t"][:13] == stamp: return h
    return None


def walk_text(data, when, now=None):
    """A short line for a walk starting at `when` (UK local datetime): rain, frost or wind. '' when nothing is worth saying."""
    h = at(data, when)
    if not h: return ""
    now = now or datetime.datetime.now(LON).replace(tzinfo=None)
    parts, bits = [], []
    if is_wet(h):
        snow = h["ic"] in ("🌨", "❄️")
        word = "Snow" if snow else "Rain"
        parts.append(f"{word} now" if _slot(h) <= now else f"{word} around {_slot(h).strftime('%H:%M')}")
        bits.append("Take a coat.")
    if h["temp"] is not None and h["temp"] <= 1: parts.append("Cold, watch for ice")
    if h["wind"] is not None and h["wind"] >= 30: parts.append(f"windy, {h['wind']} mph")
    if not parts: return ""
    icon = h["ic"] if is_wet(h) else ("🥶" if h["temp"] is not None and h["temp"] <= 1 else "💨")
    line = f"{icon} " + ", ".join(parts)
    if h["temp"] is not None and is_wet(h): line += f", {h['temp']}°C"
    return line + "." + ((" " + bits[0]) if bits else "")
