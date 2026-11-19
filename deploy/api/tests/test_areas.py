"""Tests for areas.promote_tomorrow: after midnight the server switches to the build made for today.

Run from the repo folder (no installs, no network):
    python3 -m unittest discover -s deploy/api/tests -v

Uses made-up timetable files in a temp folder. Passing here does not prove the real nightly build or the Pi.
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


if __name__ == "__main__":
    unittest.main()
