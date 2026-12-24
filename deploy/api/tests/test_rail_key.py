"""Settings > Keys > Trains: the Live Departure Board consumer key is stored like the other keys and tested against a (fake here) Rail Data Marketplace."""
import json, os, sys, tempfile, threading, unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
TMP = tempfile.mkdtemp()
os.environ.setdefault("BODS_API_KEY", "x"); os.environ.setdefault("DATA_DIR", os.path.join(TMP, "data")); os.environ.setdefault("TIMETABLE", os.path.join(TMP, "timetable.json"))
import server as m  # noqa: E402

SEEN = []


class Fake(BaseHTTPRequestHandler):
    def do_GET(self):
        SEEN.append((self.path, self.headers.get("x-apikey")))
        if self.headers.get("x-apikey") not in ("goodkey123", "arrkey123", "svckey123"):
            self.send_response(401); self.end_headers(); self.wfile.write(b'{"message":"bad goodkey123x"}'); return
        self.send_response(200); self.end_headers()
        if "/svc/" in self.path: self.wfile.write(json.dumps({"locationName": "Huddersfield", "std": "08:12"}).encode()); return
        self.wfile.write(json.dumps({"trainServices": [{"std": "08:12", "serviceID": "abc123_"}, {"std": "08:40", "serviceID": "def456_"}]}).encode())
    def log_message(self, *a): pass


class RailKey(unittest.TestCase):
    def setUp(self):
        self.srv = HTTPServer(("127.0.0.1", 0), Fake); threading.Thread(target=self.srv.serve_forever, daemon=True).start(); self.addCleanup(self.srv.server_close); self.addCleanup(self.srv.shutdown)
        u = f"http://127.0.0.1:{self.srv.server_port}/"; p = mock.patch.dict(m.trains.BASES, {"dep": u + "dep/", "arr": u + "arr/", "svc": u + "svc/"}); p.start(); self.addCleanup(p.stop)
        self.keep = (m.KEYS_FILE, dict(m.KEY_ENV)); m.KEYS_FILE = os.path.join(tempfile.mkdtemp(), "keys.json")
        self.addCleanup(lambda: (setattr(m, "KEYS_FILE", self.keep[0]), m.KEY_ENV.update(self.keep[1])))
        SEEN.clear()

    def test_good_key_works_and_is_sent_in_the_header_only(self):
        ok, msg = m.keys_test("rail_ldb", "goodkey123")
        self.assertTrue(ok, msg); self.assertIn("2 next trains", msg); self.assertNotIn("goodkey123", msg)
        self.assertEqual(SEEN[-1][1], "goodkey123"); self.assertNotIn("goodkey123", SEEN[-1][0])   # never in the web address
        self.assertIn("GetDepBoardWithDetails/HUD", SEEN[-1][0])

    def test_wrong_key_is_rejected_and_not_echoed(self):
        ok, msg = m.keys_test("rail_ldb", "wrongkey999")
        self.assertFalse(ok); self.assertIn("Rejected", msg); self.assertNotIn("wrongkey999", msg)

    def test_arrival_and_service_keys_are_tried_on_their_own_products(self):
        ok, msg = m.keys_test("rail_arr", "arrkey123"); self.assertTrue(ok, msg); self.assertIn("arriving train", msg); self.assertIn("/arr/GetArrBoardWithDetails/HUD", SEEN[-1][0])
        m.keys_save({"rail_ldb": "goodkey123"})
        ok, msg = m.keys_test("rail_svc", "svckey123"); self.assertTrue(ok, msg); self.assertIn("/svc/GetServiceDetails/abc123_", SEEN[-1][0]); self.assertEqual(SEEN[-1][1], "svckey123")
        self.assertFalse(m.keys_test("rail_arr", "wrongkey999")[0])
        m.keys_save({"rail_ldb": ""}); m.KEY_ENV["rail_ldb"] = ""
        self.assertIn("Departure Board key first", m.keys_test("rail_svc", "svckey123")[1])

    def test_nothing_to_test(self):
        m.KEY_ENV["rail_ldb"] = ""
        self.assertFalse(m.keys_test("rail_ldb", "")[0])

    def test_saved_with_the_other_keys_and_never_shown_back(self):
        m.keys_save({"rail_ldb": "goodkey123"})
        v = m.keys_view()["rail_ldb"]
        self.assertEqual((v["set"], v["from"]), (True, "app")); self.assertNotIn("goodkey123", json.dumps(m.keys_view()))
        with self.assertRaises(ValueError): m.keys_save({"rail_ldb": "bad key!"})
        m.keys_save({"rail_ldb": ""}); self.assertFalse(m.keys_view()["rail_ldb"]["set"] and m.keys_view()["rail_ldb"]["from"] == "app")


if __name__ == "__main__":
    unittest.main()
