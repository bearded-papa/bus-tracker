"""Place search ranking (no network: the OS reply is made up)."""
import json, os, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
if "server" not in sys.modules:   # another test file may have imported it already, with its own made-up folders: leave those alone
    TMP = tempfile.mkdtemp()
    os.environ.update(BODS_API_KEY="x", DATA_DIR=os.path.join(TMP, "data"), TIMETABLE=os.path.join(TMP, "timetable.json"),
                      WEATHER_URL="http://127.0.0.1:9/forecast")
import server as m  # noqa: E402


def entry(name, kind, town, x, y):
    return {"GAZETTEER_ENTRY": {"NAME1": name, "LOCAL_TYPE": kind, "POPULATED_PLACE": town, "COUNTY_UNITARY": "West Yorkshire", "GEOMETRY_X": x, "GEOMETRY_Y": y}}


# BNG coordinates near Leeds (430000, 433000) and Drighlington (421500, 428500)
REPLY = {"results": [
    entry("Station Road", "Named Road", "Drighlington", 421500, 428500),
    entry("Station Road", "Named Road", "Morley", 426000, 427000),
    entry("Leeds Rail Station", "Railway Station", "Leeds", 429700, 433500),
    entry("Station Lane", "Section Of Named Road", "West Ardsley", 427000, 425000),
]}


class FakeResp:
    def __init__(self, d): self.d = d
    def __enter__(self): return self
    def __exit__(self, *a): return False
    def read(self, *a): return json.dumps(self.d).encode()


class Geocode(unittest.TestCase):
    def setUp(self):
        self.key = m.OSKEY; m.OSKEY = "k"   # a made-up key: nothing real is called
        m.GEO_CACHE.clear(); m.GEO_HITS.clear(); self.urls = []
        self.orig = m.urllib.request.urlopen
        def fake(url, timeout=0):
            self.urls.append(url); return FakeResp(REPLY)
        m.urllib.request.urlopen = fake
    def tearDown(self): m.urllib.request.urlopen = self.orig; m.OSKEY = self.key

    def test_train_station_is_asked_as_the_os_name(self):
        self.assertEqual(m.geo_query("Leeds Train Station"), "Leeds rail station")
        self.assertEqual(m.geo_query("leeds railway station"), "leeds rail station")
        self.assertEqual(m.geo_query("Bus Station"), "Bus Station")

    def test_the_real_station_beats_nearer_roads(self):
        st, body = m.geocode("Leeds Train Station", 53.7, -1.75)
        self.assertEqual(st, 200)
        self.assertEqual(body["items"][0]["name"], "Leeds Rail Station")
        self.assertIn("rail+station", self.urls[0].lower())

    def test_without_a_match_nearest_first_as_before(self):
        st, body = m.geocode("Station", 53.7, -1.75)   # every result holds the word: all in one group, nearest first
        d = [m._km(53.7, -1.75, i["lat"], i["lon"]) for i in body["items"]]
        self.assertEqual(d, sorted(d))

    def test_the_town_you_typed_counts(self):
        st, body = m.geocode("Station Road Morley")
        self.assertEqual(body["items"][0]["sub"].split(", ")[1], "Morley")


if __name__ == "__main__":
    unittest.main()
