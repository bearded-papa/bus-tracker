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

    def run_it(self, build_rc=0, stdout=""):
        def fake_dl(region, dest):
            with open(dest, "wb") as f: f.write(b"x")
        run = mock.Mock(return_value=types.SimpleNamespace(returncode=build_rc, stderr="boom", stdout=stdout))
        with mock.patch.object(areas, "all_areas", return_value=self.areas), mock.patch.object(areas, "download", fake_dl), \
                mock.patch.object(areas.subprocess, "run", run), mock.patch.object(areas, "remerge", lambda: None):
            areas.JOB.update(running=True)
            areas.run_job(["h", "b"])

    def test_peak_memory_is_the_builds_own(self):
        self.run_it(stdout="wrote 3 shapes\npeak memory 836 MB\n")
        self.assertEqual(areas.build_history()[-1]["peak_mb"], 836)

    def test_no_peak_reported_means_none(self):
        self.run_it()
        self.assertIsNone(areas.build_history()[-1]["peak_mb"])

    def test_success_records_stages(self):
        self.run_it()
        h = areas.build_history()
        self.assertEqual(len(h), 1)
        self.assertTrue(h[0]["ok"])
        self.assertEqual([s[0].split(":")[0] for s in h[0]["stages"]], [areas.REGIONS.get("yorkshire", "Downloading yorkshire") and "Downloading " + areas.REGIONS.get("yorkshire", "yorkshire"), "Building today and tomorrow", "Joining the areas"])
        self.assertEqual(areas.JOB["steps"], 3)
        self.assertTrue(any("map data timing: done" in m for m in self.logs))

    def test_failure_is_recorded(self):
        self.run_it(build_rc=1)
        h = areas.build_history()
        self.assertFalse(h[-1]["ok"])
        self.assertIn("boom", h[-1]["error"])

    def test_history_keeps_ten(self):
        for _ in range(12): self.run_it()
        self.assertEqual(len(areas.build_history()), 10)


class Estimates(unittest.TestCase):
    def rec(self, ok, stages, total):
        return {"at": 1, "ok": ok, "total": total, "stages": stages, "areas": [], "error": None}

    def test_only_matching_successful_runs_count(self):
        plan = ["Downloading X", "Building today and tomorrow", "Joining the areas"]
        good = self.rec(True, [["Downloading X", 90.0], ["Building today and tomorrow: A, B", 300.0], ["Joining the areas", 30.0]], 420.0)
        old_style = self.rec(True, [["Downloading X", 90.0], ["Building today: A", 300.0], ["Building tomorrow: A", 300.0], ["Joining the areas", 30.0]], 720.0)
        failed = self.rec(False, good["stages"], 100.0)
        got = areas.similar_runs(plan, [old_style, failed, good])
        self.assertEqual(got, [good])
        self.assertEqual(areas.average([h["total"] for h in got]), 420)
        self.assertEqual(areas.average([h["stages"][1][1] for h in got]), 300)

    def test_no_history_gives_zero(self):
        self.assertEqual(areas.similar_runs(["a"], []), [])
        self.assertEqual(areas.average([]), 0)

    def test_keeps_last_three(self):
        plan = ["Joining the areas"]
        runs = [self.rec(True, [["Joining the areas", float(i)]], float(i)) for i in range(1, 6)]
        self.assertEqual([h["total"] for h in areas.similar_runs(plan, runs)], [3.0, 4.0, 5.0])


class Rates(unittest.TestCase):
    def test_rates_and_estimate(self):
        h = [{"ok": True, "total": 1, "stages": [["Downloading X", 100.0, 100.0], ["Building today and tomorrow: A", 300.0, 100.0], ["Joining the areas", 30.0, 0.0]]}]
        rt = areas.rates(h)
        self.assertAlmostEqual(rt["dl"], 1.0)
        self.assertAlmostEqual(rt["build"], 3.0)
        self.assertEqual(rt["join"], 30)
        mb = areas.MB
        self.assertEqual(areas.estimate(rt, [200 * mb]), 830)            # 200 MB at 4 s per MB, plus 30 s to join
        self.assertEqual(areas.estimate(rt, [100 * mb, 50 * mb]), 630)   # two feeds
        self.assertEqual(areas.estimate(rt, [None]), 0)                  # size not known yet
        self.assertEqual(areas.estimate(None, [100 * mb]), 0)

    def test_no_rate_without_sizes(self):
        old = [{"ok": True, "total": 1, "stages": [["Downloading X", 100.0], ["Building today: A", 300.0]]}]
        self.assertIsNone(areas.rates(old))
        self.assertIsNone(areas.rates([]))


if __name__ == "__main__":
    unittest.main()
