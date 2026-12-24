import os, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import areas


class LegacyFlag(unittest.TestCase):
    def test_downloaded_old_town_is_marked_legacy(self):
        d = tempfile.mkdtemp(); areas.DATA = d; os.makedirs(d + "/areas")
        Path(d + "/areas/huddersfield.json").write_text('{"made":"x","date":"2026-12-12"}')
        rows = {a["id"]: a for a in areas.status()["areas"]}
        self.assertTrue(rows["huddersfield"]["legacy"])
        self.assertFalse(rows["k_west_yorkshire"]["legacy"])
        self.assertTrue(rows["r_yorkshire"]["whole"])


if __name__ == "__main__":
    unittest.main()
