"""Tests for the optional Valhalla walking router in server.py (fake Valhalla on 127.0.0.1; says nothing about a real server)."""
import json, os, sys, threading, unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ.setdefault("DATA_DIR", "/tmp/bt-valhalla-test")
import server  # noqa: E402

def enc(pts):
    out, la, lo = "", 0, 0
    for x, y in pts:
        for v, prev in ((round(x * 1e6), la), (round(y * 1e6), lo)):
            d = v - prev; d = ~(d << 1) if d < 0 else d << 1
            while d >= 0x20: out += chr((0x20 | (d & 0x1f)) + 63); d >>= 5
            out += chr(d + 63)
        la, lo = round(x * 1e6), round(y * 1e6)
    return out

PTS = [[53.6458, -1.78], [53.6464, -1.779], [53.647, -1.778]]
SEEN = []
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        SEEN.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
        if self.path != "/route": self.send_response(404); self.end_headers(); return
        body = json.dumps({"trip": {"summary": {"length": 0.25, "time": 200}, "legs": [{"shape": enc(PTS), "maneuvers": [
            {"instruction": "Walk north on High Street.", "length": 0.15}, {"instruction": "You have arrived.", "length": 0.1}]}]}}).encode()
        self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)

class T(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
    @classmethod
    def tearDownClass(cls): cls.srv.shutdown()
    def setUp(self):
        self.old = (server.VALHALLA, server._walk_osrm, server._walk_save_soon, dict(server.WALK_CACHE), server.WALK_DAY[:])
        server.WALK_CACHE.clear(); server.WALK_MIN[:] = []; SEEN.clear()
        server._walk_save_soon = lambda: None
        self.osrm_calls = 0
        def osrm(a, b, c, d): self.osrm_calls += 1; return [[1, 1], [2, 2]], 100.0, 80.0, []
        server._walk_osrm = osrm
    def tearDown(self):
        server.VALHALLA, server._walk_osrm, server._walk_save_soon = self.old[:3]
        server.WALK_CACHE.clear(); server.WALK_CACHE.update(self.old[3]); server.WALK_DAY[:] = self.old[4]

    def test_polyline6_decodes(self):
        self.assertEqual(server._poly6(enc(PTS)), PTS)

    def test_valhalla_first_same_shape(self):
        server.VALHALLA = "http://127.0.0.1:%d" % self.srv.server_port
        st, out = server.walk_route(53.6458, -1.78, 53.647, -1.778)
        self.assertEqual(st, 200); self.assertEqual(self.osrm_calls, 0)
        self.assertEqual(out, {"dist": 250, "dur": 200, "line": PTS, "steps": [["Walk north on High Street.", 150], ["You have arrived.", 100]]})
        self.assertEqual(SEEN[0]["costing"], "pedestrian"); self.assertEqual(SEEN[0]["costing_options"]["pedestrian"]["walking_speed"], 4.5)
        self.assertTrue(all(k.startswith("v4:") for k in server.WALK_CACHE))

    def test_falls_back_to_osrm(self):
        server.VALHALLA = "http://127.0.0.1:1"
        st, out = server.walk_route(53.6458, -1.78, 53.647, -1.778)
        self.assertEqual((st, self.osrm_calls, out["dist"]), (200, 1, 100))

    def test_unset_behaves_as_before(self):
        server.VALHALLA = ""
        st, out = server.walk_route(53.6458, -1.78, 53.647, -1.778)
        self.assertEqual((st, self.osrm_calls, SEEN), (200, 1, []))
        self.assertTrue(all(k.startswith("v3:") for k in server.WALK_CACHE))

    def test_old_cached_route_not_reused_when_set(self):
        server.VALHALLA = "http://127.0.0.1:%d" % self.srv.server_port
        server.WALK_CACHE["v3:53.64580,-1.78000,53.64700,-1.77800"] = {"dist": 1, "dur": 1, "line": [], "steps": []}
        self.assertEqual(server.walk_route(53.6458, -1.78, 53.647, -1.778)[1]["dist"], 250)

    def test_set_from_keys_page(self):
        import tempfile
        keep = (server.KEYS_FILE, dict(server.KEY_ENV)); server.KEYS_FILE = os.path.join(tempfile.mkdtemp(), "keys.json"); server.KEY_ENV["valhalla"] = ""
        try:
            addr = "http://127.0.0.1:%d" % self.srv.server_port
            with self.assertRaises(ValueError): server.keys_save({"valhalla": "javascript:alert(1)"})
            ok, msg = server.keys_test("valhalla", addr); self.assertTrue(ok, msg)
            server.keys_save({"valhalla": addr + "/"})
            self.assertEqual(server.VALHALLA, addr); self.assertEqual(server.keys_view()["valhalla"]["from"], "app")
            self.assertEqual(server.walk_route(53.6458, -1.78, 53.647, -1.778)[1]["dist"], 250)
            server.keys_save({"valhalla": ""}); self.assertEqual(server.VALHALLA, "")
        finally:
            server.KEYS_FILE = keep[0]; server.KEY_ENV.update(keep[1]); server.keys_apply()

if __name__ == "__main__": unittest.main()
