"""Tests for the stage and timing record of a map data job (areas.run_job). Everything slow is replaced; made-up data only."""
import os
import sys
import tempfile
import types
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import areas  # noqa: E402


class JobTiming(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.logs = []
        areas.DATA, areas.TT_PATH = self.tmp, os.path.join(self.tmp, "timetable.json")
        areas._log = lambda *a: self.logs.append(" ".join(str(x) for x in a))
        os.makedirs(os.path.join(self.tmp, "tmp"), exist_ok=True)
        self.areas = [{"id": "h", "name": "Huddersfield", "region": "yorkshire", "lat": 1, "lon": 1, "radius_km": 12},
                      {"id": "b", "name": "Bradford", "region": "yorkshire", "lat": 2, "lon": 2, "radius_km": 12}]

    def run_it(self, build_rc=0):
        def fake_dl(region, dest):
            with open(dest, "wb") as f: f.write(b"x")
        run = mock.Mock(return_value=types.SimpleNamespace(returncode=build_rc, stderr="boom", stdout=""))
        with mock.patch.object(areas, "all_areas", return_value=self.areas), mock.patch.object(areas, "download", fake_dl), \
                mock.patch.object(areas.subprocess, "run", run), mock.patch.object(areas, "remerge", lambda: None):
            areas.JOB.update(running=True)
            areas.run_job(["h", "b"])

    def test_success_records_stages(self):
        self.run_it()
        h = areas.build_history()
        self.assertEqual(len(h), 1)
        self.assertTrue(h[0]["ok"])
        self.assertEqual([s[0].split(":")[0] for s in h[0]["stages"]], [areas.REGIONS.get("yorkshire", "Downloading yorkshire") and "Downloading " + areas.REGIONS.get("yorkshire", "yorkshire"), "Building today", "Building tomorrow", "Joining the areas"])
        self.assertEqual(areas.JOB["steps"], 4)
        self.assertTrue(any("map data timing: done" in m for m in self.logs))

    def test_failure_is_recorded(self):
        self.run_it(build_rc=1)
        h = areas.build_history()
        self.assertFalse(h[-1]["ok"])
        self.assertIn("boom", h[-1]["error"])

    def test_history_keeps_ten(self):
        for _ in range(12): self.run_it()
        self.assertEqual(len(areas.build_history()), 10)


if __name__ == "__main__":
    unittest.main()
