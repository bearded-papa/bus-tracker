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



class SpecialDayTests(unittest.TestCase):
    def test_bank_holiday_names(self):
        import datetime
        f = lambda s: gtfs.bank_holiday(datetime.date.fromisoformat(s))
        self.assertEqual(f("2026-12-25"), "Christmas Day")
        self.assertEqual(f("2026-12-26"), "Boxing Day")
        self.assertEqual(f("2026-12-28"), "Boxing Day (bank holiday)")
        self.assertEqual(f("2027-03-26"), "Good Friday")
        self.assertEqual(f("2027-03-29"), "Easter Monday")
        self.assertEqual(f("2026-12-29"), "")
        self.assertEqual(f("2027-12-27"), "Christmas Day (bank holiday)")

    def test_easter(self):
        import datetime
        self.assertEqual(gtfs._easter(2027), datetime.date(2027, 3, 28))
        self.assertEqual(gtfs._easter(2026), datetime.date(2026, 4, 5))

    def test_changed_day_is_special_without_a_bank_holiday(self):
        cal = "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n" + "".join(f"s{n},1,1,1,1,1,0,0,20261101,20261231\n" for n in range(8))
        dates = "service_id,date,exception_type\n" + "".join(f"s{n},20261222,2\n" for n in range(3))
        z = zf({"calendar.txt": cal, "calendar_dates.txt": dates})
        self.assertEqual(gtfs.special_day(z, datetime.date(2026, 12, 22))["name"], "Changed timetable")
        self.assertIsNone(gtfs.special_day(z, datetime.date(2026, 12, 21)))

    def test_bank_holiday_is_special(self):
        z = zf({"calendar.txt": CAL})
        self.assertEqual(gtfs.special_day(z, datetime.date(2026, 12, 26))["name"], "Boxing Day")
        self.assertIsNone(gtfs.special_day(z, datetime.date(2026, 12, 29)))


class FillTimes(unittest.TestCase):
    def test_interpolates_and_edges(self):
        self.assertEqual(gtfs.fill_times([100, None, None, 400]), [100, 200, 300, 400])
        self.assertEqual(gtfs.fill_times([None, 100, None, 300, None]), [100, 100, 200, 300, 300])   # ends copy the nearest known time
        self.assertEqual(gtfs.fill_times([5, 9]), [5, 9])
        self.assertIsNone(gtfs.fill_times([None, None]))

    def test_long_trip_with_many_gaps_is_fast(self):
        ts = [0] + [None] * 20000 + [20001]
        out = gtfs.fill_times(ts)
        self.assertEqual(out[10000], 10000); self.assertEqual(len(out), 20002)


if __name__ == "__main__":
    unittest.main()

