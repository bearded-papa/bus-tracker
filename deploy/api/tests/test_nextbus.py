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


class PinBuses(unittest.TestCase):
    D = NextBuses.D

    def test_uses_the_pin_nearest_stop_before_midday_and_work_pin_after(self):
        pins = [{"role": "home", "lat": 53.0004, "lon": -1.0}, {"role": "work", "lat": 53.2, "lon": -1.0002}]
        r = nextbus.pin_buses(self.D, pins, 4, 6 * 3600)
        self.assertEqual(r["stop"]["code"], "H1")
        r2 = nextbus.pin_buses(self.D, pins, 4, 13 * 3600)
        self.assertEqual(r2["stop"]["code"], "W1")

    def test_no_pin_or_no_stop_near_gives_none(self):
        self.assertIsNone(nextbus.pin_buses(self.D, [], 4, 6 * 3600))
        self.assertIsNone(nextbus.pin_buses(self.D, [{"role": "home", "lat": 54.0, "lon": -1.0}], 4, 6 * 3600))

    def test_falls_back_to_the_other_pin(self):
        r = nextbus.pin_buses(self.D, [{"role": "work", "lat": 53.2, "lon": -1.0}], 4, 6 * 3600)
        self.assertEqual(r["stop"]["code"], "W1")


class WidgetExtras(unittest.TestCase):
    def test_lateness_keeps_the_latest_bus_of_each_line_and_only_when_late(self):
        now = 100000
        rows = [("6", now - 3000, now - 2900), ("6", now - 1000, now - 760),    # first too old (>45 min); second: 4 min late (240 s)
                ("7", now - 900, now - 880), ("8", now - 600, now - 540)]       # 7: 20 s late, 8: 1 min late: both below the 2 min bar
        self.assertEqual(nextbus.lateness(rows, now), {"6": 4})
        self.assertEqual(nextbus.lateness([("6", now - 5000, now - 4000)], now), {})

    def test_leave_next_picks_the_soonest_depart_rule_for_today(self):
        now = 7 * 3600
        rules = [{"name": "Work", "time": now + 600, "mode": "depart"}, {"name": "Later", "time": now + 3600, "mode": "depart"},
                 {"name": "Arrive", "time": now + 300, "mode": "arrive"}, {"name": "Off", "time": now + 200, "on": False},
                 {"name": "Not today", "time": now + 100}, {"name": "Past", "time": now - 3600}]
        r = nextbus.leave_next(rules, lambda x: x["name"] != "Not today", now)
        self.assertEqual((r["name"], r["mins"]), ("Work", 10))
        self.assertIsNone(nextbus.leave_next([], lambda x: True, now))
        self.assertIsNone(nextbus.leave_next(rules[3:], lambda x: False, now))


class NearMe(unittest.TestCase):
    D = NextBuses.D

    def test_nearest_stop_to_a_position_with_a_bus_left(self):
        r = nextbus.near_buses(self.D, 53.001, -1.0, 4, 6 * 3600)          # next to the Home Road stop
        self.assertEqual((r["stop"]["name"], r["role"]), ("Home Road", "near"))
        self.assertEqual(r["buses"][0]["line"], "10")

    def test_nothing_within_900_m_gives_none(self):
        self.assertIsNone(nextbus.near_buses(self.D, 54.5, -1.0, 4, 6 * 3600))

    def test_pin_answers_name_the_role(self):
        r = nextbus.pin_buses(self.D, [{"role": "work", "lat": 53.2, "lon": -1.0}], 4, 13 * 3600)
        self.assertEqual(r["role"], "work")
