"""Saved places of interest: reading a .osm.pbf file, the weekly download, and what the map layer gets back. No network: the files are made up."""
import json, os, shutil, sys, tempfile, unittest, urllib.error
from pathlib import Path
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE)); sys.path.insert(0, HERE)
if "server" not in sys.modules:
    TMP = tempfile.mkdtemp()
    os.environ.update(BODS_API_KEY="x", DATA_DIR=os.path.join(TMP, "data"), TIMETABLE=os.path.join(TMP, "timetable.json"), WEATHER_URL="http://127.0.0.1:9/forecast")
import places as p   # noqa: E402
import server as m   # noqa: E402
import pbfmaker as pm   # noqa: E402

BOX = [53.60, -1.85, 53.70, -1.70]            # about Huddersfield
STR = ["", "amenity", "cinema", "name", "Odeon", "bank", "Lloyds", "shop", "mall", "Kingsgate", "highway", "residential", "pub", "Old Pub", "railway", "station", "Huddersfield"]


def make(path):
    """Node block 1 (ids 1..), node block 2 (ids 100..) and a block of ways. Stored the way real files are: nodes, then ways."""
    n1 = pm.dense([
        (1, 53.6455, -1.7830, [(1, 2), (3, 4)]),                  # cinema Odeon
        (2, 53.6500, -1.7900, []),                                # nothing
        (3, 54.5000, -1.0000, [(1, 5), (3, 6)]),                  # bank Lloyds, outside the box
        (4, 53.6510, -1.7910, [(10, 11)]),                        # a residential road point: not a place
        (5, 53.6480, -1.7850, [(14, 15), (3, 16)])])              # railway station Huddersfield
    n2 = pm.dense([(100, 53.6600, -1.7700, []), (101, 53.6600, -1.7680, []), (102, 53.6620, -1.7680, []), (103, 53.6620, -1.7700, [])])
    ways = pm.way(7, [(7, 8), (3, 9)], [100, 101, 102, 103, 100]) + pm.way(8, [(1, 12)], [100, 101]) + pm.way(9, [(1, 12), (3, 13)], [1, 2])
    pm.pbf(path, [pm.block(STR, [n1]), pm.block(STR, [n2]), pm.block(STR, [ways])])


class Reader(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(); self.f = os.path.join(self.d, "x.osm.pbf")

    def test_places_come_out_of_nodes_and_ways(self):
        make(self.f)
        items = p.parse_pbf(self.f, [BOX])
        by = {i[1]: i for i in items}
        self.assertEqual(set(by), {"Odeon", "Huddersfield", "Kingsgate", "Old Pub"})      # not Lloyds (outside), not the unnamed pub, not the road point
        self.assertEqual(by["Odeon"][:3], ["ci", "Odeon", "cinema"])
        self.assertAlmostEqual(by["Odeon"][3], 53.6455, 5); self.assertAlmostEqual(by["Odeon"][4], -1.7830, 5)
        self.assertEqual(by["Huddersfield"][:3], ["st", "Huddersfield", "station"])
        k = by["Kingsgate"]; self.assertEqual(k[0], "sh")
        self.assertTrue(53.659 < k[3] < 53.663 and -1.771 < k[4] < -1.767)                # the middle of its corner points, found in the second block of nodes

    def test_boxes_decide_what_is_kept(self):
        make(self.f)
        self.assertEqual([i[1] for i in p.parse_pbf(self.f, [[54.4, -1.1, 54.6, -0.9]])], ["Lloyds"])
        self.assertEqual(p.parse_pbf(self.f, [[0, 0, 1, 1]]), [])

    def test_progress_reaches_100(self):
        make(self.f); seen = []
        p.parse_pbf(self.f, [BOX], seen.append)
        self.assertEqual(seen[-1], 100); self.assertEqual(seen, sorted(seen))

    def test_the_reader_runs_as_its_own_process(self):
        make(self.f); keep = dict(p.PROG)
        items = p.read_file(self.f, [BOX])
        self.assertEqual({i[1] for i in items}, {"Odeon", "Huddersfield", "Kingsgate", "Old Pub"})
        self.assertEqual(p.PROG["done"], 100)
        self.assertFalse(os.path.exists(self.f + ".places.json"))
        p.PROG.update(keep)

    def test_a_file_that_is_not_a_map_file_fails_with_a_message(self):
        Path(self.f).write_bytes(b"this is not a map file at all, just some text to read")
        with self.assertRaises(RuntimeError) as c: p.read_file(self.f, [BOX])
        self.assertIn("reading failed", str(c.exception))


class Saved(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.keep = (p.DATA, p.LAST.copy(), m.OSM_ON)
        p.DATA = self.dir; m.OSM_ON = True
        p._STORE.update(mt=None, made=0, slugs={}, items=[], lats=[])
        self.pbf = os.path.join(self.dir, "src.osm.pbf"); make(self.pbf)
        self.urls = []
        def fetch(url, dest):
            self.urls.append(url); os.makedirs(os.path.dirname(dest), exist_ok=True); shutil.copy(self.pbf, dest)
        self.fetch = fetch
    def tearDown(self):
        p.DATA, last, m.OSM_ON = self.keep
        p.LAST.clear(); p.LAST.update(last); p._STORE.update(mt=None, made=0, slugs={}, items=[], lats=[])

    def run_it(self, by, **kw):
        return p.refresh(by, urls={"west-yorkshire": "http://x.invalid/wy.osm.pbf"}, fetch=kw.pop("fetch", self.fetch), **kw)

    def test_a_county_is_downloaded_read_saved_and_served(self):
        r = self.run_it({"west-yorkshire": [BOX]})
        self.assertEqual((r["ok"], r["failed"]), (1, 0)); self.assertEqual(self.urls, ["http://x.invalid/wy.osm.pbf"])
        got = p.query(53.64, -1.80, 53.66, -1.76, {"ci", "st"})
        self.assertEqual({x["name"] for x in got}, {"Odeon", "Huddersfield"})
        self.assertEqual(got[0]["g"], "s" if got[0]["k"] == "ci" else "t")
        self.assertFalse(p.PROG["running"]); self.assertEqual(p.stats()["counties"], 1)

    def test_nearest_the_middle_first_and_only_the_kinds_asked_for(self):
        self.run_it({"west-yorkshire": [BOX]})
        got = p.query(53.640, -1.790, 53.660, -1.770, {"ci", "st"})
        self.assertEqual([x["name"] for x in got][:2], ["Huddersfield", "Odeon"])
        self.assertEqual({x["k"] for x in p.query(53.60, -1.85, 53.70, -1.70, {"pu"})}, {"pu"})

    def test_nothing_is_served_outside_the_saved_areas(self):
        self.run_it({"west-yorkshire": [BOX]})
        self.assertIsNone(p.query(54.5, -1.0, 54.52, -0.98, {"ci"}))

    def test_a_recent_county_is_left_alone_and_an_old_one_is_read_again(self):
        self.run_it({"west-yorkshire": [BOX]}); self.run_it({"west-yorkshire": [BOX]})
        self.assertEqual(len(self.urls), 1)
        self.run_it({"west-yorkshire": [BOX]}, fresh=0)
        self.assertEqual(len(self.urls), 2)

    def test_a_bigger_area_in_the_same_county_reads_it_again(self):
        self.run_it({"west-yorkshire": [BOX]}); self.run_it({"west-yorkshire": [BOX, [54.4, -1.1, 54.6, -0.9]]})
        self.assertEqual(len(self.urls), 2)

    def test_a_failed_download_keeps_the_old_places_and_says_why(self):
        self.run_it({"west-yorkshire": [BOX]})
        def down(url, dest): raise urllib.error.HTTPError(url, 404, "no", {}, None)
        r = self.run_it({"west-yorkshire": [BOX]}, fresh=0, fetch=down)
        self.assertEqual((r["ok"], r["failed"]), (0, 1)); self.assertIn("West Yorkshire: the download returned 404", r["error"])
        self.assertTrue(p.query(53.64, -1.80, 53.66, -1.76, {"ci"}))

    def test_a_county_no_longer_in_a_downloaded_area_is_dropped(self):
        self.run_it({"west-yorkshire": [BOX]}); self.run_it({"durham": [[54.4, -1.1, 54.6, -0.9]]})
        self.assertEqual(set(p._load()["slugs"]), {"durham"})

    def test_the_usual_address_is_used_when_geofabrik_does_not_list_a_county(self):
        p.refresh({"kent": [BOX]}, urls={}, fetch=self.fetch)
        self.assertEqual(self.urls, ["https://download.geofabrik.de/europe/united-kingdom/england/kent/kent-latest.osm.pbf"])

    def test_a_county_is_due_when_missing_old_or_not_covering_its_boxes(self):
        by = {"west-yorkshire": [BOX]}
        self.assertTrue(p.is_due(by))
        self.run_it(by)
        self.assertFalse(p.is_due(by))
        self.assertTrue(p.is_due({"west-yorkshire": [BOX, [54.4, -1.1, 54.6, -0.9]]}))
        self.assertTrue(p.is_due(by, now=lambda: __import__("time").time() + 7 * 24 * 3600))

    def test_progress_names_each_county_and_stage(self):
        seen = []
        def fetch(url, dest):
            seen.append((p.PROG["stage"], p.PROG["n"], p.PROG["of"])); self.fetch(url, dest)
        p.refresh({"kent": [BOX], "surrey": [BOX]}, urls={}, fetch=fetch)
        self.assertEqual(seen, [("Downloading Kent", 1, 2), ("Downloading Surrey", 2, 2)])

    def test_geofabriks_list_is_read(self):
        idx = {"features": [{"properties": {"id": "kent", "parent": "england", "urls": {"pbf": "https://x/kent.pbf"}}},
                            {"properties": {"id": "wales", "parent": "great-britain", "urls": {"pbf": "https://x/wales.pbf"}}}]}
        class R:
            def __enter__(s): return s
            def __exit__(s, *a): return False
            def read(s, *a): return json.dumps(idx).encode()
        orig = p.urllib.request.urlopen; p.urllib.request.urlopen = lambda *a, **k: R()
        try: self.assertEqual(p.file_urls(), {"kent": "https://x/kent.pbf"})
        finally: p.urllib.request.urlopen = orig
        def bad(*a, **k): raise OSError("down")
        p.urllib.request.urlopen = bad
        try: self.assertEqual(p.file_urls(), {})
        finally: p.urllib.request.urlopen = orig

    def test_the_map_layer_uses_the_saved_copy(self):
        self.run_it({"west-yorkshire": [BOX]})
        st, body = m.pois(53.6412, -1.7988, 53.6588, -1.7612, ["ci"])
        self.assertEqual((st, body["src"], len(body["items"])), (200, "saved", 1))
        st, body = m.pois(54.50, -1.00, 54.52, -0.98, ["ci"])
        self.assertEqual((st, body), (200, {"items": [], "src": "none"}))
        self.assertEqual(m.pois(53.0, -1.0, 54.0, 0.0, ["ci"])[0], 400)
        self.assertEqual(m.pois(53.64, -1.80, 53.66, -1.76, [])[1], {"items": []})

    def test_progress_is_in_the_map_data_status(self):
        import areas
        self.run_it({"west-yorkshire": [BOX]})
        pl = areas.status()["places"]
        self.assertEqual((pl["running"], pl["saved"] > 0), (False, True))


class AreaSlugs(unittest.TestCase):
    def test_counties_and_regions_map_to_geofabrik_extracts(self):
        import areas
        d = tempfile.mkdtemp(); keep = areas.DATA; areas.DATA = d
        try:
            os.makedirs(areas.adir(), exist_ok=True)
            for i in ("k_west_yorkshire", "k_bristol_and_bath", "r_north_east"): Path(areas.afile(i)).write_text("{}")
            custom = {"id": "c1", "name": "Mine", "region": "yorkshire", "lat": 53.65, "lon": -1.78, "radius_km": 3}
            Path(areas.cfile()).write_text(json.dumps([custom])); Path(areas.afile("c1")).write_text("{}")
            by = areas.area_boxes_by_slug()
            self.assertIn("west-yorkshire", by); self.assertEqual(len(by["west-yorkshire"]), 2)      # the county and the small circle inside it
            self.assertTrue({"bristol", "somerset"} <= set(by))
            self.assertTrue({"northumberland", "durham", "tyne-and-wear"} <= set(by))                # a whole region = all its counties
            self.assertNotIn("kent", by)
        finally: areas.DATA = keep

    def test_every_county_has_geofabrik_extracts(self):
        import areas
        self.assertEqual({c["id"] for c in areas._CJ}, set(areas.COUNTY_SLUGS))


if __name__ == "__main__": unittest.main()


class Kinds(unittest.TestCase):
    def test_pubs_cafes_and_the_new_kinds_are_told_apart(self):
        want = {("amenity", "pub"): "pu", ("amenity", "bar"): "pu", ("amenity", "cafe"): "cf", ("amenity", "restaurant"): "re",
                ("amenity", "fast_food"): "re", ("shop", "convenience"): "lo", ("shop", "bakery"): "lo", ("shop", "alcohol"): "lo",
                ("amenity", "post_office"): "po", ("amenity", "doctors"): "dc", ("amenity", "dentist"): "dc",
                ("leisure", "park"): "le", ("leisure", "sports_centre"): "le", ("amenity", "school"): "sc", ("shop", "supermarket"): "su"}
        for (key, val), k in want.items(): self.assertEqual(p.poi_kind({key: val}), k, (key, val))
        self.assertIsNone(p.poi_kind({"leisure": "pitch"}))

    def test_every_kind_is_in_one_of_five_groups(self):
        self.assertEqual({g for g, _ in p.POI_KINDS.values()}, {"t", "f", "s", "h", "l"})

    def test_a_park_keeps_its_leisure_word_and_needs_a_name(self):
        self.assertEqual(p._item({"leisure": "park", "name": "Greenhead Park"}, 53.64, -1.79)[:3], ["le", "Greenhead Park", "park"])
        self.assertIsNone(p._item({"leisure": "park"}, 53.64, -1.79))

    def test_a_county_saved_with_an_older_kinds_list_is_read_again(self):
        by = {"west-yorkshire": [BOX]}
        saved = {"west-yorkshire": {"at": 1000, "boxes": [BOX], "items": []}}
        self.assertEqual(p._due(by, saved, 1001), ["west-yorkshire"])
        saved["west-yorkshire"]["v"] = p.KINDS_V
        self.assertEqual(p._due(by, saved, 1001), [])
