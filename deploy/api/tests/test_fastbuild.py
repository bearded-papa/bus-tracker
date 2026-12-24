"""Tests for the faster timetable build: the column reader and building two days from one read of the feed. Made-up data only."""
import datetime
from pathlib import Path
import io
import os
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import gtfs  # noqa: E402


def feed(files):
    p = os.path.join(tempfile.mkdtemp(), "f.zip")
    with zipfile.ZipFile(p, "w") as z:
        for k, v in files.items(): z.writestr(k, v)
    return p


FILES = {
    "stops.txt": "\ufeffstop_id,stop_name,stop_lat,stop_lon\nA,Alpha,53.64,-1.80\nB,Beta,53.65,-1.81\nC,Far,10,10\nD,,,\n",
    "routes.txt": "route_id,route_short_name\nR1,328\n",
    "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
                    "WK,1,1,1,1,1,0,0,20260101,20261231\nTH,0,0,0,0,1,0,0,20260101,20261231\n",
    "trips.txt": "route_id,service_id,trip_id\nR1,WK,T1\nR1,TH,T2\n",
    "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT1,08:00:00,08:00:00,A,1\nT1,08:05:00,08:05:00,B,2\n"
                      "T1,08:09:00,08:09:00,C,3\nT1,short\nT2,09:00:00,09:00:00,A,1\nT2,09:05:00,09:05:00,B,2\n",
}
AREAS = [{"id": "h", "lat": 53.645, "lon": -1.805, "radius_km": 5}]
THU, FRI = datetime.date(2026, 11, 19), datetime.date(2026, 11, 20)     # Thursday, Friday


class Fast(unittest.TestCase):
    def test_columns_in_order_and_missing_column(self):
        z = zipfile.ZipFile(feed({"a.txt": "x,y,z\n1,2,3\n4,5\n6,7,8\n"}))
        self.assertEqual(list(gtfs.fast(z, "a.txt", "z", "x")), [("3", "1"), ("8", "6")])     # the short row is skipped
        self.assertEqual(list(gtfs.fast(z, "a.txt", "x", "nope")), [("1", ""), ("6", "")])     # still skipping the short row

    def test_bom_and_quotes(self):
        z = zipfile.ZipFile(feed({"a.txt": "\ufeffid,name\n1,\"a, b\"\n"}))
        self.assertEqual(list(gtfs.fast(z, "a.txt", "id", "name")), [("1", "a, b")])


class TwoDays(unittest.TestCase):
    def test_both_days_from_one_build(self):
        both = gtfs.build_days(feed(FILES), AREAS, [THU, FRI])
        self.assertEqual(sorted(both), [THU, FRI])
        thu, fri = both[THU]["h"], both[FRI]["h"]
        self.assertEqual([t[0] for t in thu["trips"]], ["328"])       # T1 only on Thursday
        self.assertEqual(len(fri["trips"]), 2)                      # T1 and T2 on Friday
        self.assertEqual(thu["date"], "2026-11-19")
        self.assertEqual([s[0] for s in thu["stops"]], ["A", "B"])  # C is outside the radius, D has no position

    def test_same_as_one_day_at_a_time(self):
        z = feed(FILES)
        both = gtfs.build_days(z, AREAS, [THU, FRI])
        for d in (THU, FRI):
            one = gtfs.build_areas(z, AREAS, d)
            for k in ("stops", "trips", "date"):
                self.assertEqual(both[d]["h"][k], one["h"][k])


class CommandLine(unittest.TestCase):
    def test_a_third_and_fourth_day_come_from_the_same_command(self):
        import json, subprocess
        out = tempfile.mkdtemp(); areas_dir = os.path.join(out, "areas"); sub = [os.path.join(areas_dir, "days", d) for d in ("2026-11-21", "2026-11-22", "2026-11-23")]
        af = os.path.join(out, "a.json"); Path(af).write_text(json.dumps(AREAS))
        args = [sys.executable, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "gtfs.py"), "build", feed(FILES), "2026-11-20", os.path.join(areas_dir, "tomorrow"), "@" + af,
                "2026-11-21", sub[0], "2026-11-22", sub[1], "2026-11-23", sub[2]]
        for d in [os.path.join(areas_dir, "tomorrow")] + sub: os.makedirs(d)
        p = subprocess.run(args, capture_output=True, text=True)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(len(json.loads(Path(os.path.join(areas_dir, "tomorrow", "h.json")).read_text())["trips"]), 2)     # Friday: both trips
        self.assertEqual(len(json.loads(Path(os.path.join(sub[0], "h.json")).read_text())["trips"]), 0)                       # Saturday: none run
        self.assertEqual(len(json.loads(Path(os.path.join(sub[2], "h.json")).read_text())["trips"]), 1)                       # Monday: the weekday trip


if __name__ == "__main__":
    unittest.main()
