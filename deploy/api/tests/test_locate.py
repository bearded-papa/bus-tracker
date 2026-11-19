"""locate() and estimate() on a route that doubles back (a loop): the bus near the start must not be taken for one at the end.
Run: python3 -m unittest discover -s deploy/api/tests -v   (made-up data only; proves nothing about the real timetable)"""
import os, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.dirname(HERE))
TMP = tempfile.mkdtemp()
for k, v in (("BODS_API_KEY", "x"), ("DATA_DIR", os.path.join(TMP, "data")), ("TIMETABLE", os.path.join(TMP, "t.json"))): os.environ.setdefault(k, v)   # never override the other test files
import server  # noqa: E402

# stops: [code, lat, lon, name]; the trip leaves A, goes out to B and C and comes back past A's road to D (the same place as A)
STOPS = {0: ["A", 53.6400, -1.8000, "A"], 1: ["B", 53.6500, -1.8000, "B"], 2: ["C", 53.6500, -1.7800, "C"], 3: ["D", 53.6401, -1.8001, "D"]}
D = {"stops": STOPS}
TRIP = ("387", "x", 0, "O", 54000, [0, 1, 2, 3], [54000, 54300, 54600, 54900])   # 15:00 A, 15:05 B, 15:10 C, 15:15 D (same spot as A)


class LocateLoop(unittest.TestCase):
    bus = {"lat": 53.6400, "lon": -1.8000}

    def test_without_a_time_the_nearest_point_wins(self):
        self.assertIsNotNone(server.locate(D, TRIP, self.bus))

    def test_time_picks_the_start_when_the_bus_has_only_just_left(self):
        lc = server.locate(D, TRIP, self.bus, 54060)   # 15:01
        self.assertLess(lc[1], 0.5)

    def test_time_picks_the_end_when_the_trip_is_nearly_over(self):
        lc = server.locate(D, TRIP, self.bus, 54850)   # 15:14
        self.assertGreater(lc[1], 2.5)


if __name__ == "__main__":
    unittest.main()
