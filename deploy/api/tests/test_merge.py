"""Tests for gtfs.merge (joining area timetables). Run: python3 -m unittest discover -s deploy/api/tests -v. Made-up data only."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import gtfs  # noqa: E402


class MergeAreas(unittest.TestCase):
    def area(self, aid, stops, trips):
        return {"v": 1, "made": "2026-11-19T03:30:00", "date": "2026-11-20", "centre": [0, 0], "radius_km": 12,
                "stops": [[s, 0, 0, s, ""] for s in stops], "trips": trips}

    def test_trip_across_two_areas_is_joined(self):
        a = self.area("h", ["A", "B", "C"], [["X63", "Brad", "FWY", "A", 100, [0, 1, 2], [100, 200, 300]]])
        b = self.area("b", ["C", "D", "E"], [["X63", "Brad", "FWY", "A", 100, [0, 1, 2], [300, 400, 500]]])
        m = gtfs.merge([a, b])
        self.assertEqual(len(m["trips"]), 1)
        t = m["trips"][0]
        self.assertEqual([m["stops"][i][0] for i in t[5]], ["A", "B", "C", "D", "E"])
        self.assertEqual(t[6], [100, 200, 300, 400, 500])

    def test_loop_keeps_repeated_stop(self):
        a = self.area("h", ["A", "B"], [["645", "Loop", "FWY", "A", 100, [0, 1, 0], [100, 200, 300]]])
        b = self.area("b", ["B", "C"], [["645", "Loop", "FWY", "A", 100, [0, 1], [200, 250]]])
        t = gtfs.merge([a, b])["trips"][0]
        m = gtfs.merge([a, b])
        self.assertEqual([m["stops"][i][0] for i in t[5]], ["A", "B", "C", "A"])

    def test_single_area_trips_unchanged(self):
        a = self.area("h", ["A", "B"], [["1", "H", "FWY", "A", 100, [0, 1], [100, 200]]])
        b = self.area("b", ["C", "D"], [["2", "H", "FWY", "C", 150, [0, 1], [150, 250]]])
        m = gtfs.merge([a, b])
        self.assertEqual(len(m["trips"]), 2)
        self.assertEqual(sorted(s[0] for s in m["stops"]), ["A", "B", "C", "D"])

    def test_shape_key_kept(self):
        a = self.area("h", ["A", "B"], [["1", "H", "FWY", "A", 100, [0, 1], [100, 200], "k1"]])
        self.assertEqual(gtfs.merge([a])["trips"][0][7], "k1")


if __name__ == "__main__":
    unittest.main()
