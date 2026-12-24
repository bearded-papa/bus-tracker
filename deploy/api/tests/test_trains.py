"""The trains measuring spike (trains.py): stations per area from stations.json, a few timed live boards against a fake service, and the plain-language summary."""
import json, os, sys, threading, unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import trains as t

BOARD = {"generatedAt": "2026-12-17T09:00:00", "locationName": "Huddersfield", "trainServices": [
    {"std": "09:12", "etd": "On time", "platform": "2", "operator": "TransPennine Express", "serviceID": "abc", "destination": [{"locationName": "Manchester"}],
     "subsequentCallingPoints": [{"callingPoint": [{"locationName": "Stalybridge", "crs": "SYB", "st": "09:30", "et": "On time"}, {"locationName": "Manchester", "crs": "MCV", "st": "09:50", "et": "On time"}]}]}]}
SEEN = []


class Fake(BaseHTTPRequestHandler):
    def do_GET(self):
        SEEN.append((self.path, self.headers.get("x-apikey")))
        if "ZZZ" in self.path: self.send_response(500); self.end_headers(); return
        self.send_response(200); self.end_headers(); self.wfile.write(json.dumps({"locationName": "Huddersfield"} if "/svc/" in self.path else BOARD).encode())
    def log_message(self, *a): pass


class Spike(unittest.TestCase):
    def setUp(self):
        self.srv = HTTPServer(("127.0.0.1", 0), Fake); threading.Thread(target=self.srv.serve_forever, daemon=True).start(); self.addCleanup(self.srv.server_close); self.addCleanup(self.srv.shutdown)
        u = f"http://127.0.0.1:{self.srv.server_port}/"; self.bases = {"dep": u + "dep/", "arr": u + "arr/", "svc": u + "svc/"}; SEEN.clear()

    def test_station_list_is_there_and_finds_stations_in_a_box(self):
        self.assertGreater(len(t.stations()), 2000)
        hud = t.in_box((53.60, -1.85, 53.70, -1.70))
        self.assertIn("HUD", [x[0] for x in hud]); self.assertEqual(t.in_box((0, 0, 1, 1)), [])

    def test_spike_counts_stations_times_boards_and_reads_the_shape(self):
        r = t.spike({"dep": "k123", "arr": "k123", "svc": "k123"}, [("Huddersfield", (53.60, -1.85, 53.70, -1.70)), ("Empty sea", (0, 0, 1, 1))], bases=self.bases, pause=0)
        self.assertEqual(r["areas_with_stations"], 1); self.assertGreater(r["areas"][0]["stations"], 2); self.assertEqual(r["areas"][1]["stations"], 0)
        self.assertTrue(r["calls"]); self.assertEqual(r["errors"], [])
        self.assertTrue(all(p[1] == "k123" for p in SEEN)); self.assertTrue(all("k123" not in p[0] for p in SEEN))   # key in the header only
        self.assertEqual(r["shape"]["calling_points_first_service"], 2); self.assertIn("platform", r["shape"]["fields"])
        self.assertIn("arrival", r); self.assertIn("service", r); self.assertTrue(any("/svc/GetServiceDetails/" in p[0] for p in SEEN)); self.assertTrue(any("/arr/GetArrBoardWithDetails/" in p[0] for p in SEEN))
        txt = "\n".join(t.summary(r)); self.assertIn("Arrival board", txt); self.assertIn("Service details", txt); self.assertIn("Huddersfield", txt); self.assertIn("yes (2", txt); self.assertNotIn("k123", txt)

    def test_a_failing_board_is_reported_not_raised(self):
        r = t.spike({"dep": "k"}, [("A", (53.60, -1.85, 53.70, -1.70))], bases={"dep": "http://127.0.0.1:9/"}, pause=0)
        self.assertTrue(r["errors"]); self.assertIn("Problems", "\n".join(t.summary(r)))


class Station(unittest.TestCase):
    def setUp(self):
        self.srv = HTTPServer(("127.0.0.1", 0), Fake); threading.Thread(target=self.srv.serve_forever, daemon=True).start(); self.addCleanup(self.srv.server_close); self.addCleanup(self.srv.shutdown)
        u = f"http://127.0.0.1:{self.srv.server_port}/"; self.bases = {"dep": u + "dep/", "arr": u + "arr/", "svc": u + "svc/"}; SEEN.clear()
        t._CACHE.clear(); t._CALLS.clear()

    def test_a_board_is_tidied_into_rows_with_calling_points(self):
        code, b = t.view("hud", "k1", "", bases=self.bases)
        self.assertEqual(code, 200); self.assertEqual(b["name"], "Huddersfield")
        r = b["departures"][0]
        self.assertEqual((r["time"], r["est"], r["place"], r["plat"], r["cancelled"]), ("09:12", "On time", "Manchester", "2", False))
        self.assertEqual([c["n"] for c in r["calls"]], ["Stalybridge", "Manchester"]); self.assertEqual(r["calls"][0]["t"], "09:30"); self.assertEqual([c["c"] for c in r["calls"]], ["SYB", "MCV"])
        self.assertNotIn("arrivals", b); self.assertFalse(b["arrivals_available"]); self.assertNotIn("k1", json.dumps(b))
        self.assertEqual(b["credit"], "Data provided by National Rail")

    def test_arrivals_only_when_asked_and_keyed_and_the_answer_is_reused_for_30_seconds(self):
        t.view("HUD", "k1", "k2", arrivals=True, bases=self.bases, now=1000)
        n = len(SEEN); self.assertEqual(n, 2)
        code, b = t.view("HUD", "k1", "k2", arrivals=True, bases=self.bases, now=1010)
        self.assertEqual(len(SEEN), n); self.assertIn("arrivals", b)
        t.view("HUD", "k1", "k2", arrivals=True, bases=self.bases, now=1040); self.assertEqual(len(SEEN), n + 2)

    def test_a_board_towards_a_station_asks_the_service_to_filter_and_is_cached_apart(self):
        t.view("HUD", "k1", "", bases=self.bases, now=1000); t.view("HUD", "k1", "", bases=self.bases, now=1001, to="LDS")
        self.assertEqual(len(SEEN), 2)
        self.assertNotIn("filterCrs", SEEN[0][0]); self.assertIn("filterCrs=LDS", SEEN[1][0]); self.assertIn("filterType=to", SEEN[1][0]); self.assertIn("numRows=10", SEEN[1][0])
        t.view("HUD", "k1", "", bases=self.bases, now=1002, to="lds"); self.assertEqual(len(SEEN), 2)
        self.assertEqual(t.view("HUD", "k1", "", bases=self.bases, to="Q1")[0], 404); self.assertEqual(t.view("HUD", "k1", "", bases=self.bases, to="QQQ")[0], 404)

    def test_a_later_window_asks_for_a_time_offset_and_is_cached_apart(self):
        t.view("HUD", "k1", "", bases=self.bases, now=1000, off="90"); t.view("HUD", "k1", "", bases=self.bases, now=1001)
        self.assertEqual(len(SEEN), 2); self.assertIn("timeOffset=90", SEEN[0][0]); self.assertIn("timeWindow=120", SEEN[0][0]); self.assertNotIn("timeOffset", SEEN[1][0])
        t.view("HUD", "k1", "", bases=self.bases, now=1002, off="500"); self.assertIn("timeOffset=119", SEEN[-1][0])
        self.assertEqual(t.view("HUD", "k1", "", bases=self.bases, off="x")[0], 400)

    def test_bad_station_no_key_and_the_per_minute_cap(self):
        self.assertEqual(t.view("../x", "k", "")[0], 404); self.assertEqual(t.view("QQQ", "k", "")[0], 404)
        self.assertEqual(t.view("HUD", "", "")[0], 404)
        codes = [t.view(c[0], "k1", "", bases=self.bases, now=5000)[0] for c in t.stations()[:t.MAX_PER_MIN + 3]]
        self.assertEqual(codes.count(200), t.MAX_PER_MIN); self.assertEqual(codes[-1], 429)

    def test_a_dead_service_is_a_502_not_a_crash(self):
        self.assertEqual(t.view("HUD", "k", "", bases={"dep": "http://127.0.0.1:9/"})[0], 502)

    def test_station_search_by_name(self):
        s = t.search("hudders"); self.assertIn("HUD", [x["crs"] for x in s]); self.assertEqual(set(s[0]), {"crs", "name", "lat", "lon"})
        for q in ("Leeds railway", "leeds train", "Leeds Railway Station", "leeds station"): self.assertEqual(t.search(q)[0]["crs"], "LDS", q)
        self.assertEqual(t.search("railway station"), []); self.assertEqual(t.search("train"), [])
        self.assertEqual(t.search("hu"), []); self.assertEqual(t.search(""), []); self.assertLessEqual(len(t.search("sta")), 6)
        self.assertTrue(t.search("leeds")[0]["name"].lower().startswith("leeds"))

    def test_stations_in_a_box_are_capped_and_tidy(self):
        s = t.stations_in((53.60, -1.85, 53.70, -1.70)); self.assertIn("HUD", [x["crs"] for x in s]); self.assertEqual(set(s[0]), {"crs", "name", "lat", "lon"})
        self.assertLessEqual(len(t.stations_in((49, -9, 61, 2))), 400)


if __name__ == "__main__":
    unittest.main()
