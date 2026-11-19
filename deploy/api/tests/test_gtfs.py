"""Tests for gtfs.frequencies_note (the build-log line about frequencies.txt).

Run from the repo folder: python3 -m unittest discover -s deploy/api/tests -v
Uses small made-up zips; says nothing about the real feed.
"""
import io
import os
import sys
import unittest
import zipfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import gtfs  # noqa: E402


def zf(files):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        for k, v in files.items(): z.writestr(k, v)
    return zipfile.ZipFile(io.BytesIO(b.getvalue()))


class FrequenciesNote(unittest.TestCase):
    def test_missing(self):
        self.assertIn("not in this feed", gtfs.frequencies_note(zf({"trips.txt": "a\n"})))

    def test_empty(self):
        self.assertIn("empty", gtfs.frequencies_note(zf({"frequencies.txt": "trip_id,start_time\n"})))

    def test_rows_counted(self):
        r = gtfs.frequencies_note(zf({"frequencies.txt": "trip_id,start_time\nt1,06:00:00\nt2,07:00:00\n"}))
        self.assertIn("2 rows", r)


import datetime  # noqa: E402

CAL = ("service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
       "wk,1,1,1,1,1,0,0,20261101,20261231\n"
       "sat,0,0,0,0,0,1,0,20261101,20261231\n"
       "sun,0,0,0,0,0,0,1,20261101,20261231\n")


class ActiveServices(unittest.TestCase):
    def days(self, y, m, d, dates=""):
        files = {"calendar.txt": CAL}
        if dates: files["calendar_dates.txt"] = "service_id,date,exception_type\n" + dates
        return gtfs.active_services(zf(files), datetime.date(y, m, d))

    def test_weekday_saturday_sunday(self):
        self.assertEqual(self.days(2026, 11, 19), {"wk"})
        self.assertEqual(self.days(2026, 11, 21), {"sat"})
        self.assertEqual(self.days(2026, 11, 22), {"sun"})

    def test_bank_holiday_runs_the_sunday_service(self):
        # Christmas Day 2026 is a Friday: weekday service removed, Sunday service added
        self.assertEqual(self.days(2026, 12, 25, "wk,20261225,2\nsun,20261225,1\n"), {"sun"})

    def test_school_holiday_removal_only_affects_that_day(self):
        d = "wk,20261223,2\n"
        self.assertEqual(self.days(2026, 12, 23, d), set())
        self.assertEqual(self.days(2026, 12, 22, d), {"wk"})

    def test_outside_the_date_range_nothing_runs(self):
        self.assertEqual(self.days(2027, 1, 4), set())


if __name__ == "__main__":
    unittest.main()
