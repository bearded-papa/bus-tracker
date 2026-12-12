"""The saved copy of places of interest and its nightly download (no network: the Overpass replies are made up)."""
import json, os, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
if "server" not in sys.modules:
    TMP = tempfile.mkdtemp()
    os.environ.update(BODS_API_KEY="x", DATA_DIR=os.path.join(TMP, "data"), TIMETABLE=os.path.join(TMP, "timetable.json"), WEATHER_URL="http://127.0.0.1:9/forecast")
import places as p   # noqa: E402
import server as m   # noqa: E402

BOX = (53.64, -1.79, 53.66, -1.76)        # about Huddersfield: one tile


def reply(*names):
    return {"elements": [{"type": "node", "lat": 53.6455 + i * 0.001, "lon": -1.7830, "tags": {"amenity": "cinema", "name": n}} for i, n in enumerate(names)]}


class Resp:
    def __init__(self, d): self.raw = d if isinstance(d, bytes) else json.dumps(d).encode()
    def __enter__(self): return self
    def __exit__(self, *a): return False
    def read(self, *a): return self.raw


class Places(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.keep = (p.DATA, p.URLS, p.LAST.copy(), p.SPACING, p.WAITS, m.OSM_ON)
        p.DATA = self.dir; p.URLS = ["http://one.invalid/x", "http://two.invalid/x"]; p.SPACING = 0; p.WAITS = (0, 0, 0); m.OSM_ON = True
        p._STORE.update(mt=None, tiles={}, made=0)
        self.orig = p.urllib.request.urlopen; self.reqs = []
        self.reply = lambda req: reply("Odeon", "Cineworld")
        def fake(req, timeout=0):
            self.reqs.append(req); return Resp(self.reply(req))
        p.urllib.request.urlopen = fake
        self.nosleep = lambda s: None
    def tearDown(self):
        p.urllib.request.urlopen = self.orig
        p.DATA, p.URLS, last, p.SPACING, p.WAITS, m.OSM_ON = self.keep
        p.LAST.clear(); p.LAST.update(last); p._STORE.update(mt=None, tiles={}, made=0)

    def test_a_tile_is_downloaded_saved_and_read_back(self):
        r = p.refresh([BOX], sleep=self.nosleep)
        self.assertEqual((r["ok"], r["failed"]), (1, 0))
        got = p.query(*BOX, {"ci"})
        self.assertEqual({x["name"] for x in got}, {"Odeon", "Cineworld"})
        self.assertEqual(got[0]["g"], "s")

    def test_the_query_is_light_and_asks_for_one_tile(self):
        p.refresh([BOX], sleep=self.nosleep)
        body = self.reqs[0].data.decode()
        self.assertIn("%22amenity%22%3D%22cinema%22", body); self.assertIn("%22name%22", body); self.assertNotIn("~", body)
        self.assertIn("53.6000%2C-1.8000%2C53.8000%2C-1.5000", body)

    def test_nothing_saved_outside_the_downloaded_tiles(self):
        p.refresh([BOX], sleep=self.nosleep)
        self.assertIsNone(p.query(54.5, -1.0, 54.52, -0.98, {"ci"}))

    def test_nearest_the_middle_first_and_only_the_kinds_asked_for(self):
        self.reply = lambda req: {"elements": reply("Far")["elements"] + [
            {"type": "node", "lat": 53.6500, "lon": -1.7800, "tags": {"amenity": "cinema", "name": "Near"}},
            {"type": "node", "lat": 53.6501, "lon": -1.7800, "tags": {"amenity": "bank", "name": "Bank"}}]}
        p.refresh([BOX], sleep=self.nosleep)
        self.assertEqual([x["name"] for x in p.query(*BOX, {"ci"})], ["Near", "Far"])

    def test_a_failed_tile_keeps_its_old_places(self):
        p.refresh([BOX], sleep=self.nosleep)
        def down(req, timeout=0): raise OSError("down")
        p.urllib.request.urlopen = down
        r = p.refresh([BOX], sleep=self.nosleep, fresh=0)
        self.assertEqual((r["ok"], r["failed"]), (0, 1)); self.assertIn("OSError", r["error"])
        self.assertEqual(len(p.query(*BOX, {"ci"})), 2)

    def test_a_tile_gets_four_tries_across_both_servers_and_names_each_failure(self):
        urls = []
        def fake(req, timeout=0):
            urls.append(req.full_url)
            if "one.invalid" in req.full_url: raise p.urllib.error.HTTPError(req.full_url, 502, "bad", {}, None)
            return Resp(b"<html><p>OSM3S Response</p><p>Error: runtime error: open64: 2 No such file</p></html>")
        p.urllib.request.urlopen = fake
        with self.assertRaises(RuntimeError) as c: p.fetch_tile(p.tile_box(*p.tile_of(53.65, -1.78)), self.nosleep)
        self.assertEqual(len(urls), 4)
        self.assertIn("one.invalid returned 502", str(c.exception)); self.assertIn("runtime error: open64", str(c.exception))

    def test_a_second_try_can_succeed(self):
        n = [0]
        def fake(req, timeout=0):
            n[0] += 1
            if n[0] == 1: raise OSError("busy")
            return Resp(reply("Odeon"))
        p.urllib.request.urlopen = fake
        self.assertEqual(len(p.fetch_tile(p.tile_box(*p.tile_of(53.65, -1.78)), self.nosleep)), 1)

    def test_fresh_tiles_are_skipped_and_unused_ones_dropped(self):
        p.refresh([BOX], sleep=self.nosleep)
        n = len(self.reqs)
        r = p.refresh([BOX], sleep=self.nosleep)
        self.assertEqual(len(self.reqs), n); self.assertEqual(r["skipped"], 1)
        p.refresh([(54.5, -1.0, 54.52, -0.98)], sleep=self.nosleep)
        self.assertIsNone(p.query(*BOX, {"ci"}))

    def test_progress_is_reported_while_it_runs_and_in_the_map_data_status(self):
        import areas
        seen = []
        def fake(req, timeout=0):
            seen.append(dict(p.PROG)); return Resp(reply("Odeon"))
        p.urllib.request.urlopen = fake
        p.refresh([(53.64, -1.79, 53.66, -1.76)], sleep=self.nosleep)
        self.assertTrue(seen[0]["running"]); self.assertEqual((seen[0]["done"], seen[0]["total"]), (0, 1))
        self.assertFalse(p.PROG["running"]); self.assertEqual((p.PROG["done"], p.PROG["total"]), (1, 1))
        pl = areas.status()["places"]
        self.assertEqual((pl["running"], pl["saved"], pl["total"]), (False, 1, 1))

    def test_it_stops_at_the_time_budget(self):
        clock = [1e9]
        def now(): clock[0] += 1000; return clock[0]
        r = p.refresh([(53.0, -2.0, 54.0, -1.0)], sleep=self.nosleep, now=now)
        self.assertIn("ran out of time", r["error"]); self.assertLess(r["ok"], r["tiles"])

    def test_the_map_layer_uses_the_saved_copy_without_asking_overpass(self):
        p.refresh([BOX], sleep=self.nosleep)
        n = len(self.reqs)
        st, body = m.pois(53.6412, -1.7988, 53.6588, -1.7612, ["ci"])
        self.assertEqual(st, 200); self.assertEqual(body["src"], "saved"); self.assertEqual(len(body["items"]), 2)
        self.assertEqual(len(self.reqs), n)

    def test_outside_the_saved_areas_it_asks_overpass_live(self):
        m.POI_CACHE.clear(); m.POI_HITS.clear(); m._POI_LAST[0] = 0
        orig = m.urllib.request.urlopen
        m.urllib.request.urlopen = lambda req, timeout=0: Resp(reply("Live"))
        try: st, body = m.pois(54.50, -1.00, 54.52, -0.98, ["ci"])
        finally: m.urllib.request.urlopen = orig
        self.assertEqual(st, 200); self.assertNotIn("src", body); self.assertEqual(body["items"][0]["name"], "Live")


class AreaBoxes(unittest.TestCase):
    def test_an_installed_circle_area_and_a_whole_region_give_boxes(self):
        import areas
        d = tempfile.mkdtemp(); keep = areas.DATA; areas.DATA = d
        try:
            os.makedirs(areas.adir(), exist_ok=True)
            self.assertEqual(areas.area_boxes(), [])
            custom = {"id": "c1", "name": "Mine", "region": "yorkshire", "lat": 53.6, "lon": -1.8, "radius_km": 10}
            json.dump([custom], open(areas.cfile(), "w")); open(areas.afile("c1"), "w").write("{}"); open(areas.afile("r_yorkshire"), "w").write("{}")
            boxes = areas.area_boxes()
            self.assertEqual(len(boxes), 2)
            self.assertTrue(any(abs(b[0] - (53.6 - 10 / 111.0)) < 1e-6 for b in boxes))
            self.assertTrue(any(b[2] - b[0] > 1 for b in boxes))     # the whole region is big
        finally: areas.DATA = keep


if __name__ == "__main__": unittest.main()
