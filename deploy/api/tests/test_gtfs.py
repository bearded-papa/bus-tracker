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


if __name__ == "__main__":
    unittest.main()
