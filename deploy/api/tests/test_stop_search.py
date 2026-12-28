"""Stops by name, as /api/stops gives them."""
import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import nextbus

D = {"stops": [["1", 53.6400, -1.7800, "Church Street"], ["2", 53.6401, -1.7801, "Church Street"],
               ["3", 53.7000, -1.7000, "Church Street"], ["4", 53.6500, -1.7800, "Station Road"]]}


class Search(unittest.TestCase):
    def test_nearest_first_and_pairs_once(self):
        r = nextbus.search_stops(D, "church", 53.70, -1.70)
        self.assertEqual((len(r), r[0]["code"]), (2, "3"))
        self.assertLess(r[0]["metres"], r[1]["metres"])

    def test_every_word_and_three_letters(self):
        self.assertEqual([x["code"] for x in nextbus.search_stops(D, "road STAT")], ["4"])
        self.assertEqual(nextbus.search_stops(D, "ch"), [])
        self.assertEqual(nextbus.search_stops(D, "church road"), [])
        self.assertEqual(nextbus.search_stops(None, "church"), [])


if __name__ == "__main__":
    unittest.main()
