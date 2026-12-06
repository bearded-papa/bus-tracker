import unittest, sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import server

LEG = {"r": "363", "o": "A", "s": 100, "a": "B", "b": "C"}
def trip(i):
    return {"kind": "trip", "id": str(i), "title": "t", "date": "2026-12-10", "leave": 1, "arrive": 2, "lines": ["x"], "legs": [LEG], "expires": 9999999999999}

class KeptPlans(unittest.TestCase):
    def test_kept_is_cleaned_and_capped(self):
        j = server.clean_journeys({"items": [], "kept": [trip(i) for i in range(14)] + [{"bad": 1}]})
        self.assertEqual(len(j["kept"]), 10)
        self.assertEqual(j["kept"][0]["legs"][0]["r"], "363")
    def test_missing_kept_is_empty(self):
        self.assertEqual(server.clean_journeys({"items": []})["kept"], [])
    def test_trip_items_still_cleaned(self):
        j = server.clean_journeys({"items": [trip(1)]})
        self.assertEqual(j["items"][0]["kind"], "trip")

if __name__ == "__main__":
    unittest.main()
