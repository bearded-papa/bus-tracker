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
        self.srv = HTTPServer(("127.0.0.1", 0), Fake); threading.Thread(target=self.srv.serve_forever, daemon=True).start(); self.addCleanup(self.srv.shutdown)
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


if __name__ == "__main__":
    unittest.main()
