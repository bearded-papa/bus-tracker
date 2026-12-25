"""Place search ranking (no network: the OS reply is made up)."""
import json, os, sys, tempfile, unittest, urllib.parse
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
    entry("Leeds", "Railway Station", "Leeds", 429700, 433500),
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
        self.osm = []; self.osm_down = False; self.osm_on = m.OSM_ON; m.OSM_ON = True; m._OSM_LAST[0] = 0
        def fake(url, timeout=0):
            u = url if isinstance(url, str) else url.full_url
            self.urls.append(u)
            if "nominatim" in u:
                if self.osm_down: raise OSError("down")
                return FakeResp(self.osm)
            return FakeResp(REPLY)
        m.urllib.request.urlopen = fake
    def tearDown(self): m.urllib.request.urlopen = self.orig; m.OSKEY = self.key; m.OSM_ON = self.osm_on

    def test_train_station_is_asked_as_the_os_name(self):
        self.assertEqual(m.geo_query("Leeds Train Station"), "Leeds railway station")
        self.assertEqual(m.geo_query("leeds railway station"), "leeds railway station")
        self.assertEqual(m.geo_query("Bus Station"), "Bus Station")

    def test_the_real_station_beats_nearer_roads(self):
        st, body = m.geocode("Leeds Train Station", 53.7, -1.75)
        self.assertEqual(st, 200)
        self.assertEqual(body["items"][0]["name"], "Leeds")
        self.assertTrue(any("railway+station" in u.lower() for u in self.urls if urllib.parse.urlparse(u).hostname == "api.os.uk"))

    def test_railway_station_typed_in_full_still_finds_it(self):
        self.osm = [{"lat": "53.7950", "lon": "-1.5480", "name": "Leeds Railway Station", "type": "station", "address": {"city": "Leeds", "county": "West Yorkshire"}}]
        st, body = m.geocode("leeds railway station", 53.7, -1.75)
        names = [i["name"] for i in body["items"]]
        self.assertIn("Leeds", names[:2]); self.assertIn("Leeds Railway Station", names[:2])   # both above the Station Roads

    def test_without_a_match_nearest_first_as_before(self):
        st, body = m.geocode("Station", 53.7, -1.75)   # every result holds the word: one group; places first, then streets, each nearest first
        items = body["items"]; flags = [m._streety(i) for i in items]
        self.assertEqual(flags, sorted(flags))
        for want in (False, True):
            d = [m._km(53.7, -1.75, i["lat"], i["lon"]) for i in items if m._streety(i) == want]
            self.assertEqual(d, sorted(d))

    def test_a_place_beats_a_street_unless_you_typed_a_street_word(self):
        rows = [({"name": "Park Road", "sub": "Named Road, Leeds", "lat": 53.7, "lon": -1.7}, 0), ({"name": "Parkside Cafe", "sub": "Cafe, Leeds", "lat": 53.8, "lon": -1.6}, 1)]
        self.assertEqual([i["name"] for i in m.geo_rank(rows, "park", (53.7, -1.7))], ["Parkside Cafe", "Park Road"])
        self.assertEqual([i["name"] for i in m.geo_rank(rows, "park road", (53.7, -1.7))][0], "Park Road")

    def test_the_town_you_typed_counts(self):
        st, body = m.geocode("Station Road Morley")
        self.assertEqual(body["items"][0]["sub"].split(", ")[1], "Morley")

    def test_a_cinema_comes_from_openstreetmap(self):
        self.osm = [{"lat": "53.6455", "lon": "-1.7830", "name": "Odeon", "type": "cinema", "category": "amenity", "address": {"town": "Huddersfield", "county": "West Yorkshire"}}]
        st, body = m.geocode("odeon cinema huddersfield", 53.645, -1.78)
        self.assertEqual(st, 200)
        self.assertEqual(body["items"][0]["name"], "Odeon")
        self.assertEqual(body["items"][0]["sub"], "cinema, Huddersfield, West Yorkshire")
        self.assertTrue(any("nominatim" in u for u in self.urls))
        self.assertTrue(any("viewbox" in u for u in self.urls))

    def test_the_same_place_from_both_sources_is_listed_once(self):
        la, lo = m.bng_to_wgs84(429700, 433500)   # the same spot the OS reply gives
        self.osm = [{"lat": str(la + .0005), "lon": str(lo), "name": "Leeds", "type": "station", "address": {"city": "Leeds"}}]
        st, body = m.geocode("Leeds Train Station", 53.7, -1.75)
        self.assertEqual([i["name"] for i in body["items"]].count("Leeds"), 1)

    def test_openstreetmap_down_the_os_results_still_come(self):
        self.osm_down = True
        st, body = m.geocode("Leeds Train Station", 53.7, -1.75)
        self.assertEqual(st, 200); self.assertEqual(body["items"][0]["name"], "Leeds")

    def test_nothing_asked_when_openstreetmap_is_switched_off(self):
        m.OSM_ON = False
        m.geocode("Leeds Train Station")
        self.assertFalse(any("nominatim" in u for u in self.urls))

    def test_both_down_is_an_error_not_an_empty_list(self):
        self.osm_down = True
        m.urllib.request.urlopen = lambda url, timeout=0: (_ for _ in ()).throw(OSError("down"))
        st, body = m.geocode("Leeds Train Station")
        self.assertEqual(st, 502)


class Streets(unittest.TestCase):
    def test_places_come_before_streets_even_when_the_street_is_nearer(self):
        rows = [({"name": "Railway Street", "sub": "Named Road, Leeds", "lat": 53.646, "lon": -1.78}, 0),
                ({"name": "Leeds", "sub": "Railway Station, Leeds", "lat": 53.795, "lon": -1.547}, 1),
                ({"name": "Railway Close", "sub": "Named Road, Leeds", "lat": 53.647, "lon": -1.781}, 2),
                ({"name": "Leeds Railway Station", "sub": "train station, Leeds", "lat": 53.796, "lon": -1.548}, 3)]
        names = [i["name"] for i in m.geo_rank(rows, "leeds railway station", (53.645, -1.78))]
        self.assertEqual(names[:2], ["Leeds", "Leeds Railway Station"]); self.assertEqual(set(names[2:]), {"Railway Street", "Railway Close"})

    def test_what_counts_as_a_street(self):
        self.assertTrue(m._streety({"name": "Station Road", "sub": "Named Road, Morley"}))
        self.assertTrue(m._streety({"name": "Elm Close", "sub": "somewhere"}))
        self.assertFalse(m._streety({"name": "Leeds", "sub": "Railway Station, Leeds"}))
        self.assertFalse(m._streety({"name": "Roadside Cafe", "sub": "cafe, Leeds"}))


if __name__ == "__main__":
    unittest.main()


class SavedPlacesSearch(Geocode):
    def setUp(self):
        super().setUp()
        import places as pl, tempfile
        self.pl, self.keep = pl, pl.DATA
        pl.DATA = tempfile.mkdtemp(); pl._STORE.update(mt=None, made=0, slugs={}, items=[], lats=[])
        pl._save({"west-yorkshire": {"at": 1, "v": pl.KINDS_V, "boxes": [[53.6, -1.85, 53.7, -1.7]], "items": [
            ["cf", "Pip's Cafe", "cafe", 53.6460, -1.7790], ["cf", "Far Cafe", "cafe", 53.69, -1.71], ["su", "Aldi", "supermarket", 53.640, -1.790]]}})
    def tearDown(self):
        self.pl.DATA = self.keep; self.pl._STORE.update(mt=None, made=0, slugs={}, items=[], lats=[]); super().tearDown()

    def test_a_saved_place_is_found_by_name_and_by_kind(self):
        self.assertEqual([i["name"] for i in self.pl.find("pip")], ["Pip's Cafe"])
        self.assertEqual({i["name"] for i in self.pl.find("cafe")}, {"Pip's Cafe", "Far Cafe"})
        self.assertEqual(self.pl.find("cafe", (53.646, -1.779))[0]["name"], "Pip's Cafe")
        self.assertEqual(self.pl.find("zzz"), [])

    def test_the_place_search_lists_saved_places(self):
        st, body = m.geocode("Aldi", 53.645, -1.78)
        self.assertEqual(st, 200); self.assertIn("Aldi", [i["name"] for i in body["items"]])

    def test_saved_places_still_answer_when_both_services_are_down(self):
        self.osm_down = True; m.OSKEY = ""
        st, body = m.geocode("Pip's Cafe", 53.645, -1.78)
        self.assertEqual(st, 200); self.assertEqual(body["items"][0]["name"], "Pip's Cafe")
