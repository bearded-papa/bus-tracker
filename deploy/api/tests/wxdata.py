"""A made-up Open-Meteo answer for the weather tests (not real data)."""
import datetime


def raw_forecast(wet=(), cur_hour=13, temp=6, wind=10, start="2026-11-18"):
    """Six days of hourly data from midnight on `start`; hours in `wet` (hour of the first day) are rainy."""
    d0 = datetime.datetime.strptime(start, "%Y-%m-%d")
    times = [(d0 + datetime.timedelta(hours=i)).strftime("%Y-%m-%dT%H:%M") for i in range(144)]
    isw = lambda i: i < 24 and i in wet
    return {
        "current": {"time": f"{start}T{cur_hour:02d}:00", "temperature_2m": temp, "apparent_temperature": temp - 3, "weather_code": 63 if isw(cur_hour) else 2,
                    "wind_speed_10m": wind, "precipitation": 0.4 if isw(cur_hour) else 0},
        "hourly": {"time": times, "temperature_2m": [temp] * 144, "precipitation_probability": [80 if isw(i) else 5 for i in range(144)],
                   "precipitation": [0.6 if isw(i) else 0 for i in range(144)], "weather_code": [63 if isw(i) else 2 for i in range(144)],
                   "wind_speed_10m": [wind] * 144},
        "daily": {"time": [(d0 + datetime.timedelta(days=i)).strftime("%Y-%m-%d") for i in range(6)], "weather_code": [3, 3, 63, 2, 2, 1],
                  "temperature_2m_max": [8, 8, 7, 9, 10, 11], "temperature_2m_min": [3, 3, 4, 2, 2, 5], "precipitation_probability_max": [70, 20, 80, 10, 10, 5]},
    }
