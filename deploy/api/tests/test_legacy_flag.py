import os, sys, tempfile, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import areas


class LegacyFlag(unittest.TestCase):
    def test_downloaded_old_town_is_marked_legacy(self):
        d = tempfile.mkdtemp(); areas.DATA = d; os.makedirs(d + "/areas")
        open(d + "/areas/huddersfield.json", "w").write('{"made":"x","date":"2026-12-12"}')
        rows = {a["id"]: a for a in areas.status()["areas"]}
        self.assertTrue(rows["huddersfield"]["legacy"])
        self.assertFalse(rows["k_west_yorkshire"]["legacy"])
        self.assertTrue(rows["r_yorkshire"]["whole"])


if __name__ == "__main__":
    unittest.main()
