"""The map layer's answer from the saved places (the route function): kinds, limits and what happens outside the saved areas."""
import os, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
if "server" not in sys.modules:   # another test file may have imported it already with its own made-up folders
    TMP = tempfile.mkdtemp()
    os.environ.update(BODS_API_KEY="x", DATA_DIR=os.path.join(TMP, "data"), TIMETABLE=os.path.join(TMP, "timetable.json"), WEATHER_URL="http://127.0.0.1:9/forecast")
import places as pl  # noqa: E402
import server as m   # noqa: E402

ITEMS = [["ci", "Odeon", "cinema", 53.6455, -1.7830], ["sh", "Kingsgate", "mall", 53.6460, -1.7800], ["st", "Huddersfield", "station", 53.6480, -1.7850],
         ["ba", "Not asked for", "bank", 53.6500, -1.7870]]


def store(items=ITEMS, boxes=((53.6, -1.85, 53.7, -1.7),)):
    pl._save({"west-yorkshire": {"at": 1, "boxes": [list(b) for b in boxes], "items": items}})


class Pois(unittest.TestCase):
    def setUp(self):
        self.keep = (pl.DATA, m.OSM_ON); pl.DATA = tempfile.mkdtemp(); m.OSM_ON = True
        pl._STORE.update(mt=None, made=0, slugs={}, items=[], lats=[]); store()
    def tearDown(self):
        pl.DATA, m.OSM_ON = self.keep; pl._STORE.update(mt=None, made=0, slugs={}, items=[], lats=[])

    def test_named_places_of_the_chosen_kinds_only(self):
        st, body = m.pois(53.6412, -1.7988, 53.6588, -1.7612, ["ci", "sh", "st"])
        self.assertEqual(st, 200); self.assertEqual({i["name"] for i in body["items"]}, {"Odeon", "Kingsgate", "Huddersfield"})
        self.assertEqual(body["src"], "saved")
        self.assertEqual({i["g"] for i in body["items"]}, {"l", "s", "t"})

    def test_a_box_too_big_is_refused(self):
        self.assertEqual(m.pois(53.5, -2.0, 53.9, -1.5, ["ci"])[0], 400)

    def test_no_kinds_asks_nothing(self):
        self.assertEqual(m.pois(53.64, -1.80, 53.66, -1.76, []), (200, {"items": []}))

    def test_unknown_kinds_are_ignored(self):
        self.assertEqual(m.pois(53.64, -1.80, 53.66, -1.76, ["zz"]), (200, {"items": []}))

    def test_outside_the_saved_areas_it_says_so(self):
        self.assertEqual(m.pois(54.50, -1.00, 54.52, -0.98, ["ci"]), (200, {"items": [], "src": "none"}))

    def test_switched_off_with_osm_search_0(self):
        m.OSM_ON = False
        self.assertEqual(m.pois(53.64, -1.80, 53.66, -1.76, ["ci"]), (200, {"items": []}))

    def test_at_most_150_places_nearest_first(self):
        many = [["pu", "Pub %d" % i, "pub", 53.64 + i * 0.00006, -1.78] for i in range(300)]
        store(many)
        body = m.pois(53.64, -1.80, 53.66, -1.76, ["pu"])[1]
        self.assertEqual(len(body["items"]), 150)


if __name__ == "__main__": unittest.main()
