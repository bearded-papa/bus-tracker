"""Tests for areas.promote_tomorrow: after midnight the server switches to the build made for today.

Run from the repo folder (no installs, no network):
    python3 -m unittest discover -s deploy/api/tests -v

Uses made-up timetable files in a temp folder. Passing here does not prove the real nightly build or a real server.
"""
import datetime
import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import areas  # noqa: E402
import gtfs  # noqa: E402


class PromoteTomorrow(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.tt = os.path.join(self.tmp.name, "timetable.json")
        areas.init(self.tmp.name, self.tt, "", lambda *a: None)
        self.today = areas.today()
        self.day = datetime.timedelta(days=1)

    def tearDown(self): self.tmp.cleanup()

    def write(self, path, date, stops=1):
        with open(path, "w") as f: json.dump({"date": str(date), "stops": [[i] for i in range(stops)], "trips": []}, f)

    def read(self):
        with open(self.tt) as f: return json.load(f)

    def test_switches_when_timetable_is_yesterdays_and_tomorrows_file_is_for_today(self):
        self.write(self.tt, self.today - self.day, 1)
        self.write(areas.tom_path(), self.today, 5)
        self.assertTrue(areas.promote_tomorrow())
        self.assertEqual(self.read()["date"], str(self.today))
        self.assertEqual(len(self.read()["stops"]), 5)

    def test_leaves_a_current_timetable_alone(self):
        self.write(self.tt, self.today, 1)
        self.write(areas.tom_path(), self.today + self.day, 5)
        self.assertFalse(areas.promote_tomorrow())
        self.assertEqual(len(self.read()["stops"]), 1)

    def test_ignores_a_tomorrow_file_for_the_wrong_day(self):
        self.write(self.tt, self.today - self.day, 1)
        self.write(areas.tom_path(), self.today - self.day, 5)
        self.assertFalse(areas.promote_tomorrow())
        self.assertEqual(len(self.read()["stops"]), 1)

    def test_no_tomorrow_file_is_fine(self):
        self.write(self.tt, self.today - self.day, 1)
        self.assertFalse(areas.promote_tomorrow())


class ExtraDays(unittest.TestCase):
    """The seven-day timetables: one merged file per extra day, only when complete; old ones removed; days_available lists what can be loaded."""
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.tt = os.path.join(self.tmp.name, "site", "timetable.json"); os.makedirs(os.path.dirname(self.tt))
        areas.init(self.tmp.name, self.tt, "", lambda *a: None)
        self.aid = areas.PRESETS[0]["id"]; os.makedirs(areas.adir(), exist_ok=True)
        self.today = areas.today()

    def tearDown(self): self.tmp.cleanup()

    def day(self, date, trips):
        return {"v": 1, "made": "2026-12-22T03:30:00", "date": str(date), "centre": [0, 0], "radius_km": 12, "stops": [["A", 0, 0, "A", ""], ["B", 0, 0, "B", ""]],
                "trips": [["1", "H", "OP", "A", 100 + k, [0, 1], [100 + k, 200 + k]] for k in range(trips)]}

    def put(self, path, d):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f: json.dump(d, f)

    def test_complete_days_are_merged_thin_and_wrong_days_are_not(self):
        self.put(areas.afile(self.aid), self.day(self.today, 100)); self.put(self.tt, self.day(self.today, 100))
        d0, d1, d2 = areas.extra_dates()[:3]
        self.put(os.path.join(areas.day_dir(d0), self.aid + ".json"), self.day(d0, 40))       # a quiet day, still fine
        self.put(os.path.join(areas.day_dir(d1), self.aid + ".json"), self.day(d1, 3))        # 3 trips against 100: an incomplete feed
        self.put(os.path.join(areas.day_dir(d2), self.aid + ".json"), self.day(d0, 50))       # built for the wrong date
        areas.remerge_extra()
        self.assertTrue(os.path.exists(areas.day_path(d0)))
        self.assertFalse(os.path.exists(areas.day_path(d1))); self.assertFalse(os.path.exists(areas.day_path(d2)))
        got = {x["date"]: x["trips"] for x in areas.days_available()}
        self.assertEqual(got, {str(self.today): 100, d0: 40})

    def test_old_extra_days_are_cleared_and_a_file_for_tomorrow_still_counts(self):
        self.put(areas.afile(self.aid), self.day(self.today, 100)); self.put(self.tt, self.day(self.today, 100))
        old = (self.today - datetime.timedelta(days=1)).isoformat()
        self.put(areas.day_path(old), self.day(old, 50)); self.put(os.path.join(areas.day_dir(old), self.aid + ".json"), self.day(old, 50))
        areas.remerge_extra()
        self.assertFalse(os.path.exists(areas.day_path(old))); self.assertFalse(os.path.exists(areas.day_dir(old)))
        tom = (self.today + datetime.timedelta(days=1)).isoformat()      # after midnight, before the 03:30 build: only the old extra-day file exists
        self.put(areas.day_path(tom), self.day(tom, 60))
        self.assertIn(tom, [x["date"] for x in areas.days_available()])


if __name__ == "__main__":
    unittest.main()


class SpecialInDays(unittest.TestCase):
    def test_special_day_is_listed_and_merge_keeps_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            tt = os.path.join(tmp, "site", "timetable.json"); os.makedirs(os.path.dirname(tt))
            areas.init(tmp, tt, "", lambda *a: None)
            today = areas.today()
            d = {"v": 1, "made": "2026-12-22T03:30:00", "date": str(today), "centre": [0, 0], "radius_km": 12, "stops": [["A", 0, 0, "A", ""]],
                 "trips": [["1", "H", "OP", "A", 100, [0], [100]]], "special": {"name": "Boxing Day", "note": "x"}}
            with open(tt, "w") as f: json.dump(d, f)
            self.assertEqual(areas.days_available()[0]["special"]["name"], "Boxing Day")
            self.assertEqual(gtfs.merge([d, d])["special"]["name"], "Boxing Day")
            del d["special"]
            with open(tt, "w") as f: json.dump(d, f)
            self.assertNotIn("special", areas.days_available()[0])
