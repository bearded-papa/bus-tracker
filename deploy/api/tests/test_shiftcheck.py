import datetime, os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import shiftcheck as sc

H = 3600


def world(trips):
    # H (53.0, -1.0), M (53.005, -1.0) a change stop about 1.3 km away, W (53.01, -1.0)
    stops = [["H", 53.0, -1.0, "Home"], ["M", 53.012, -1.0, "Mid"], ["W", 53.024, -1.0, "Work"]]
    return {"date": "2026-12-23", "stops": stops, "trips": trips}


def trip(line, stops, times): return [line, "x", "op", 0, times[0], stops, times, 0]


class Check(unittest.TestCase):
    HOME, WORK = (53.0001, -1.0), (53.024, -1.0)

    def test_direct_bus_in_and_home_is_ok(self):
        d = world([trip("1", [0, 2], [6 * H + 1800, 7 * H]), trip("2", [2, 0], [15 * H + 600, 15 * H + 1800])])
        r = sc.check(sc.Day(d), self.HOME, self.WORK, 7 * H + 1800, 15 * H)
        self.assertEqual(r["state"], "ok"); self.assertEqual(r["in"]["n"], 1); self.assertEqual(r["home"]["n"], 1)

    def test_bus_too_late_is_a_lift(self):
        d = world([trip("1", [0, 2], [7 * H + 1500, 8 * H]), trip("2", [2, 0], [15 * H + 600, 15 * H + 1800])])
        r = sc.check(sc.Day(d), self.HOME, self.WORK, 7 * H + 1800, 15 * H)
        self.assertEqual(r["state"], "lift"); self.assertTrue(r["noIn"]); self.assertFalse(r["noHome"])

    def test_no_bus_home_is_a_lift(self):
        d = world([trip("1", [0, 2], [6 * H + 1800, 7 * H])])
        r = sc.check(sc.Day(d), self.HOME, self.WORK, 7 * H + 1800, 15 * H)
        self.assertTrue(r["noHome"]); self.assertFalse(r["noIn"])

    def test_one_change_counts(self):
        d = world([trip("1", [0, 1], [6 * H, 6 * H + 600]), trip("2", [1, 2], [6 * H + 1200, 6 * H + 1800]), trip("3", [2, 0], [15 * H + 600, 16 * H])])
        r = sc.check(sc.Day(d), self.HOME, self.WORK, 7 * H, 15 * H)
        self.assertEqual(r["in"]["n"], 1); self.assertEqual(r["state"], "ok")

    def test_a_connection_that_leaves_before_you_arrive_is_no_way_in(self):
        d = world([trip("1", [0, 1], [6 * H, 6 * H + 1200]), trip("2", [1, 2], [6 * H + 600, 6 * H + 1800]), trip("3", [2, 0], [15 * H + 600, 16 * H])])
        self.assertTrue(sc.check(sc.Day(d), self.HOME, self.WORK, 7 * H, 15 * H)["noIn"])

    def test_no_stop_near_a_place_is_unchecked_never_fine(self):
        d = world([trip("1", [0, 2], [6 * H, 7 * H])])
        self.assertEqual(sc.check(sc.Day(d), (60.0, 5.0), self.WORK, 7 * H, 15 * H)["state"], "unchecked")


class Scan(unittest.TestCase):
    ROTA = {"anchor": "2026-12-21", "pattern": ["8", "8", "8", "-", "-", "-", "-"] + ["-"] * 7, "types": {"7": {"start": "07:00", "finish": "15:00"}, "8": {"start": "08:00", "finish": "16:30"}},
            "home": {"lat": 53.0001, "lon": -1.0}, "work": {"lat": 53.024, "lon": -1.0}, "swaps": {}}

    def test_checks_only_shift_days_that_have_a_timetable(self):
        have = {"2026-12-23": world([trip("1", [0, 2], [7 * H, 7 * H + 900]), trip("2", [2, 0], [16 * H + 1800, 17 * H])])}
        r = sc.scan(self.ROTA, [], datetime.date(2026, 12, 22), have.get)
        self.assertEqual(sorted(r), ["2026-12-23"]); self.assertEqual(r["2026-12-23"]["state"], "ok")   # the 22nd and 21st: 22nd is a shift but has no file

    def test_uses_the_map_pins_when_the_rota_has_no_places(self):
        rota = dict(self.ROTA, home=None, work=None)
        pins = [{"role": "home", "lat": 53.0001, "lon": -1.0}, {"role": "work", "lat": 53.024, "lon": -1.0}]
        d = world([trip("1", [0, 2], [7 * H, 7 * H + 900])])
        r = sc.scan(rota, pins, datetime.date(2026, 12, 23), lambda x: d if x == "2026-12-23" else None)
        self.assertTrue(r["2026-12-23"]["noHome"])
        self.assertEqual(sc.scan(rota, [], datetime.date(2026, 12, 23), lambda x: d), {})   # no places at all: nothing to check

    def test_problems_are_reported_once_until_they_change(self):
        res = {"2026-12-23": {"state": "lift", "noIn": True, "noHome": False, "kind": "8"}, "2026-12-24": {"state": "ok", "kind": "8"}}
        p, told = sc.problems(res, {})
        self.assertEqual(len(p), 1); self.assertIn("in on time", p[0][2])
        p2, told2 = sc.problems(res, told)
        self.assertEqual(p2, []); self.assertEqual(told2, told)
        res["2026-12-23"]["noHome"] = True
        p3, _ = sc.problems(res, told)
        self.assertEqual(len(p3), 1); self.assertIn("none gets you home", p3[0][2])


if __name__ == "__main__":
    unittest.main()
