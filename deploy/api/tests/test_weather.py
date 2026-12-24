"""Tests for weather.py: shaping the forecast, the rain banner, caching, and the short walk line.

Run from the repo folder (no installs, no network):
    python3 -m unittest discover -s deploy/api/tests -v

Uses made-up forecasts and a fake service on 127.0.0.1. Passing here does not prove anything about the real
Open-Meteo service or the phone.
"""
import datetime
import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import weather as w  # noqa: E402
from wxdata import raw_forecast  # noqa: E402

HITS, REPLY = [], {"code": 200, "body": raw_forecast(wet=range(16, 20))}


class Fake(BaseHTTPRequestHandler):
    def do_GET(self):
        HITS.append(self.path)
        self.send_response(REPLY["code"]); self.end_headers(); self.wfile.write(json.dumps(REPLY["body"]).encode())

    def log_message(self, *a): pass


SRV = HTTPServer(("127.0.0.1", 0), Fake)
threading.Thread(target=SRV.serve_forever, daemon=True).start()
w.URL = f"http://127.0.0.1:{SRV.server_address[1]}/forecast"
NOW = datetime.datetime(2026, 11, 18, 13, 5)


def shaped(**k): return w._shape(raw_forecast(**k), 53.64, -1.8, 0)


class Shape(unittest.TestCase):
    def test_now_hours_and_five_days(self):
        d = shaped(wet=range(16, 20))
        self.assertEqual((d["now"]["temp"], d["now"]["feels"], d["now"]["tx"]), (6, 3, "Partly cloudy"))
        self.assertEqual(d["hours"][0]["t"], "2026-11-18T13:00")       # starts at the current hour, not midnight
        self.assertEqual(len(d["days"]), 5); self.assertEqual(d["days"][0]["date"], "2026-11-19"); self.assertEqual(d["today"]["date"], "2026-11-18")
        self.assertEqual((d["days"][1]["ic"], d["days"][1]["pp"]), ("🌧", 80))

    def test_banner_variants(self):
        self.assertEqual(shaped(wet=range(16, 21))["banner"], "Dry until 16:00, then rain until about 21:00")
        self.assertEqual(shaped(wet=())["banner"], "Dry for the rest of today")
        self.assertEqual(shaped(wet=range(13, 16))["banner"], "Rain now, easing about 16:00")
        self.assertEqual(shaped(wet=range(13, 24))["banner"], "Rain for the rest of today")
        self.assertEqual(shaped(wet=range(16, 24))["banner"], "Dry until 16:00, then rain for the rest of today")

    def test_unknown_weather_code_does_not_crash(self):
        self.assertEqual(w.describe(1234)[1], "Unknown")


class WalkLine(unittest.TestCase):
    def line(self, hour, **k): return w.walk_text(shaped(cur_hour=13, **k), datetime.datetime(2026, 11, 18, hour, 2), NOW)

    def test_future_rain_gives_time_and_coat(self):
        self.assertEqual(self.line(17, wet=range(16, 20)), "🌧 Rain around 17:00, 6°C. Take a coat.")

    def test_rain_in_the_current_hour_says_now(self):
        self.assertTrue(self.line(13, wet=range(13, 15)).startswith("🌧 Rain now"))

    def test_dry_mild_calm_says_nothing(self):
        self.assertEqual(self.line(17, wet=()), "")

    def test_frost_and_wind(self):
        self.assertIn("Cold, watch for ice", self.line(17, temp=0))
        self.assertIn("windy, 35 mph", self.line(17, wind=35))

    def test_hour_not_in_forecast_says_nothing(self):
        self.assertEqual(w.walk_text(shaped(), datetime.datetime(2026, 11, 30, 9, 0), NOW), "")


class Fetch(unittest.TestCase):
    def setUp(self):
        w._cache.clear(); w._hits.clear(); HITS.clear(); REPLY.update(code=200, body=raw_forecast(wet=range(16, 20)))
        for k in ("ok", "fail"): w.STATS[k] = 0

    def test_fetches_once_then_uses_the_cache_for_15_minutes(self):
        d, err = w.forecast(53.6401, -1.8001, now=1000); self.assertTrue(d); self.assertEqual(err, "")
        w.forecast(53.6399, -1.7999, now=1800)                        # same place to 2 decimals, 13 min later
        self.assertEqual(len(HITS), 1)
        w.forecast(53.64, -1.8, now=1000 + 901); self.assertEqual(len(HITS), 2)
        self.assertIn("latitude=53.64", HITS[0]); self.assertIn("forecast_days=6", HITS[0]); self.assertIn("wind_speed_unit=mph", HITS[0])

    def test_failure_is_remembered_for_5_minutes_and_does_not_raise(self):
        REPLY.update(code=500, body={})
        d, err = w.forecast(53.64, -1.8, now=1000); self.assertIsNone(d); self.assertTrue(err)
        w.forecast(53.64, -1.8, now=1200); self.assertEqual(len(HITS), 1)
        w.forecast(53.64, -1.8, now=1301); self.assertEqual(len(HITS), 2)
        self.assertEqual(w.STATS["fail"], 2); self.assertTrue(w.STATS["last_error"])

    def test_an_old_forecast_is_used_when_a_refresh_fails(self):
        w.forecast(53.64, -1.8, now=1000)
        REPLY.update(code=500, body={})
        d, err = w.forecast(53.64, -1.8, now=1000 + 1000)
        self.assertTrue(d); self.assertTrue(err)

    def test_hourly_cap_stops_a_runaway(self):
        for i in range(w.MAX_PER_HOUR): w.forecast(50 + i * 0.1, -1.8, now=1000)
        d, err = w.forecast(60.0, -1.8, now=1001)
        self.assertIsNone(d); self.assertIn("too many", err)


def tearDownModule():
    SRV.shutdown(); SRV.server_close()


if __name__ == "__main__":
    unittest.main()
