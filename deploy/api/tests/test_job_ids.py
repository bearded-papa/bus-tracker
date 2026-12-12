import os, sys, tempfile, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import areas


class JobIds(unittest.TestCase):
    def test_job_lists_the_areas_being_built(self):
        areas.DATA = tempfile.mkdtemp()
        ran = []
        orig = areas.run_job
        areas.run_job = lambda ids: ran.append(ids)   # the page only needs to know what was asked for, not a real build
        try:
            with areas.LOCK: areas.JOB["running"] = False
            areas.start(["k_west_yorkshire", "r_north_west", "nonsense"])
            self.assertEqual(areas.status()["job"]["ids"], ["k_west_yorkshire", "r_north_west"])
        finally:
            areas.run_job = orig
            with areas.LOCK: areas.JOB.update(running=False, ids=[])


if __name__ == "__main__":
    unittest.main()
