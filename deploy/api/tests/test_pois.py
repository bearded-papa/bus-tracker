"""Places of interest for the map (no network: the Overpass reply is made up)."""
import json, os, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
if "server" not in sys.modules:   # another test file may have imported it already with its own made-up folders
    TMP = tempfile.mkdtemp()
    os.environ.update(BODS_API_KEY="x", DATA_DIR=os.path.join(TMP, "data"), TIMETABLE=os.path.join(TMP, "timetable.json"), WEATHER_URL="http://127.0.0.1:9/forecast")
import server as m  # noqa: E402

REPLY = {"elements": [
    {"type": "node", "lat": 53.6455, "lon": -1.7830, "tags": {"amenity": "cinema", "name": "Odeon"}},
    {"type": "way", "center": {"lat": 53.6460, "lon": -1.7800}, "tags": {"shop": "mall", "name": "Kingsgate"}},
    {"type": "node", "lat": 53.6480, "lon": -1.7850, "tags": {"railway": "station", "name": "Huddersfield"}},
    {"type": "node", "lat": 53.6490, "lon": -1.7860, "tags": {"amenity": "cinema"}},                       # no name: skipped
    {"type": "node", "lat": 53.6500, "lon": -1.7870, "tags": {"amenity": "bank", "name": "Not asked for"}},  # kind not asked for
    {"type": "node", "lat": 53.6455, "lon": -1.7830, "tags": {"amenity": "cinema", "name": "Odeon"}},      # the same place twice
]}


class FakeResp:
    def __init__(self, d): self.d = d
    def __enter__(self): return self
    def __exit__(self, *a): return False
    def read(self, *a): return json.dumps(self.d).encode()


class Pois(unittest.TestCase):
    def setUp(self):
        m.POI_CACHE.clear(); m.POI_HITS.clear(); m._POI_LAST[0] = 0; self.reqs = []
        self.on = m.OSM_ON; m.OSM_ON = True
        self.orig = m.urllib.request.urlopen
        def fake(req, timeout=0):
            self.reqs.append(req); return FakeResp(REPLY)
        m.urllib.request.urlopen = fake
    def tearDown(self): m.urllib.request.urlopen = self.orig; m.OSM_ON = self.on

    def test_named_places_of_the_chosen_kinds_only(self):
        st, body = m.pois(53.64, -1.80, 53.66, -1.76, ["ci", "sh", "st"])
        self.assertEqual(st, 200)
        self.assertEqual(sorted(i["name"] for i in body["items"]), ["Huddersfield", "Kingsgate", "Odeon"])
        odeon = next(i for i in body["items"] if i["name"] == "Odeon")
        self.assertEqual((odeon["k"], odeon["g"], odeon["kind"]), ("ci", "s", "cinema"))
        mall = next(i for i in body["items"] if i["name"] == "Kingsgate")
        self.assertEqual((mall["lat"], mall["lon"]), (53.646, -1.78))   # a building: its centre

    def test_the_query_asks_for_the_rounded_box_and_the_kinds(self):
        m.pois(53.6412, -1.7988, 53.6588, -1.7612, ["ci"])
        body = self.reqs[0].data.decode()
        self.assertIn("53.64%2C-1.80%2C53.66%2C-1.76", body)
        self.assertIn("%22amenity%22%3D%22cinema%22", body); self.assertIn("%22amenity%22%3D%22theatre%22", body)
        self.assertIn("%22name%22", body); self.assertNotIn("~", body)

    def test_a_repeat_comes_from_the_cache(self):
        m.pois(53.64, -1.80, 53.66, -1.76, ["ci"]); m.pois(53.6401, -1.7999, 53.6599, -1.7601, ["ci"])
        self.assertEqual(len(self.reqs), 1)

    def test_a_box_too_big_is_refused(self):
        st, body = m.pois(53.0, -2.0, 54.0, -1.0, ["ci"])
        self.assertEqual(st, 400); self.assertEqual(self.reqs, [])

    def test_no_kinds_asks_nothing(self):
        self.assertEqual(m.pois(53.64, -1.80, 53.66, -1.76, ["nonsense"]), (200, {"items": []}))
        self.assertEqual(self.reqs, [])

    def test_overpass_down_is_an_error_that_says_why(self):
        m.urllib.request.urlopen = lambda req, timeout=0: (_ for _ in ()).throw(OSError("down"))
        st, body = m.pois(53.64, -1.80, 53.66, -1.76, ["ci"])
        self.assertEqual(st, 502); self.assertIn("OSError", body["error"])

    def test_the_next_server_is_tried_when_the_first_fails(self):
        urls = m.OVERPASS_URLS; m.OVERPASS_URLS = ["http://one.invalid/x", "http://two.invalid/x"]
        def fake(req, timeout=0):
            self.reqs.append(req)
            if "one.invalid" in req.full_url: raise m.urllib.error.HTTPError(req.full_url, 429, "busy", {}, None)
            return FakeResp(REPLY)
        m.urllib.request.urlopen = fake
        try:
            st, body = m.pois(53.64, -1.80, 53.66, -1.76, ["ci"])
        finally: m.OVERPASS_URLS = urls
        self.assertEqual(st, 200); self.assertEqual(len(self.reqs), 2); self.assertTrue(body["items"])

    def test_both_servers_failing_are_named_with_what_they_sent(self):
        urls = m.OVERPASS_URLS; m.OVERPASS_URLS = ["http://one.invalid/x", "http://two.invalid/x"]
        class Page(FakeResp):
            def read(self, *a): return b"<html><body><p>OSM3S Response. The data included is from openstreetmap.</p><p><strong>Error</strong>: runtime error: Query timed out</p></body></html>"
        def fake(req, timeout=0):
            if "one.invalid" in req.full_url: raise m.urllib.error.HTTPError(req.full_url, 429, "busy", {}, None)
            return Page(None)
        m.urllib.request.urlopen = fake
        try:
            st, body = m.pois(53.64, -1.80, 53.66, -1.76, ["ci"])
        finally: m.OVERPASS_URLS = urls
        self.assertEqual(st, 502)
        self.assertIn("one.invalid returned 429", body["error"])
        self.assertIn("two.invalid sent something that is not JSON: Error : runtime error: Query timed out", body["error"])

    def test_switched_off_with_osm_search_0(self):
        m.OSM_ON = False
        self.assertEqual(m.pois(53.64, -1.80, 53.66, -1.76, ["ci"]), (200, {"items": []}))
        self.assertEqual(self.reqs, [])


if __name__ == "__main__":
    unittest.main()
