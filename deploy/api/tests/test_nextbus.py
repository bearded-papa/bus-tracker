import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import nextbus


class NextBuses(unittest.TestCase):
    D = {"date": "2026-12-22",
         "stops": [["H1", 53.0, -1.0, "Home Road", "h1"], ["M1", 53.1, -1.0, "Middle", "m1"], ["W1", 53.2, -1.0, "Work Gate", "w1"]],
         "trips": [["10", "Work", "X", 0, 25200, [0, 1, 2], [25200, 25800, 26400], 0],      # 07:00 from Home
                   ["10", "Work", "X", 0, 28800, [0, 1, 2], [28800, 29400, 30000], 0],      # 08:00
                   ["20", "Home", "X", 0, 27000, [2, 1, 0], [27000, 27600, 28200], 0],      # towards Home: Home is its last stop
                   ["30", "Elsewhere", "X", 0, 26000, [1, 2], [26000, 26600], 0]]}

    def test_lists_the_next_departures_in_time_order(self):
        r = nextbus.next_buses(self.D, "H1", 4, 6 * 3600)
        self.assertEqual([b["time"] for b in r["buses"]], ["07:00", "08:00"])
        self.assertEqual(r["buses"][0]["mins"], 60); self.assertEqual(r["stop"]["name"], "Home Road")

    def test_past_buses_and_buses_that_end_here_are_left_out(self):
        r = nextbus.next_buses(self.D, "H1", 4, 7 * 3600 + 60)
        self.assertEqual([b["line"] for b in r["buses"]], ["10"])          # the 07:00 has gone; line 20 ends at Home
        r2 = nextbus.next_buses(self.D, "W1", 4, 6 * 3600)
        self.assertEqual([b["line"] for b in r2["buses"]], ["20"])          # lines 10 and 30 end at Work

    def test_a_middle_stop_sees_both_directions_and_n_limits_the_list(self):
        r = nextbus.next_buses(self.D, "M1", 2, 6 * 3600)
        self.assertEqual([b["time"] for b in r["buses"]], ["07:10", "07:13"]); self.assertEqual(len(r["buses"]), 2)   # line 10 at 07:10, line 30 starts here at 07:13; n=2 stops the list there

    def test_unknown_stop_and_no_timetable(self):
        self.assertEqual(nextbus.next_buses(self.D, "NOPE", 3, 0)["buses"], [])
        self.assertIn("error", nextbus.next_buses(None, "H1", 3, 0))

    def test_home_before_midday_work_after(self):
        p = {"home": "H1", "work": "W1"}
        self.assertEqual(nextbus.pick_stop(p, 8 * 3600), "H1"); self.assertEqual(nextbus.pick_stop(p, 17 * 3600), "W1")
        self.assertEqual(nextbus.pick_stop({"work": "W1"}, 8 * 3600), "W1"); self.assertEqual(nextbus.pick_stop({}, 8 * 3600), "")


if __name__ == "__main__": unittest.main()
