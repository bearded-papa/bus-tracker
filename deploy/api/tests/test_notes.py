"""Tests for deleting one photo from a beta note (server.del_note_img).

Run from the repo folder (no installs, no network):
    python3 -m unittest discover -s deploy/api/tests -v

Uses a temp folder and made-up notes. Passing here does not prove the real server or the phone.
"""
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
TMP = tempfile.mkdtemp()
os.environ.setdefault("BODS_API_KEY", "x")
os.environ.setdefault("DATA_DIR", os.path.join(TMP, "data"))
os.environ.setdefault("TIMETABLE", os.path.join(TMP, "timetable.json"))
import server as s  # noqa: E402


class DeleteOnePhoto(unittest.TestCase):
    def setUp(self):
        self.img = tempfile.mkdtemp()
        self.old = (s.IMG_DIR, s.save_state, s.STATE["notes"])
        s.IMG_DIR = self.img
        s.save_state = lambda st: None
        s.STATE["notes"] = [{"id": "n1", "imgs": ["n1-0.jpg", "n1-2.jpg"]}, {"id": "n2", "imgs": ["n2-0.jpg"]}]
        for nm in ("n1-0.jpg", "n1-2.jpg", "n2-0.jpg"):
            with open(os.path.join(self.img, nm), "wb") as f: f.write(b"x")

    def tearDown(self):
        s.IMG_DIR, s.save_state, s.STATE["notes"] = self.old

    def test_removes_only_that_photo_and_its_file(self):
        code, out = s.del_note_img("n1", "n1-0.jpg")
        self.assertEqual(code, 200)
        self.assertEqual(s.STATE["notes"][0]["imgs"], ["n1-2.jpg"])
        self.assertFalse(os.path.exists(os.path.join(self.img, "n1-0.jpg")))
        self.assertTrue(os.path.exists(os.path.join(self.img, "n1-2.jpg")))
        self.assertTrue(os.path.exists(os.path.join(self.img, "n2-0.jpg")))

    def test_unknown_note_or_photo_is_404_and_changes_nothing(self):
        self.assertEqual(s.del_note_img("nope", "n1-0.jpg")[0], 404)
        self.assertEqual(s.del_note_img("n1", "n2-0.jpg")[0], 404)
        self.assertEqual(s.STATE["notes"][0]["imgs"], ["n1-0.jpg", "n1-2.jpg"])
        self.assertTrue(os.path.exists(os.path.join(self.img, "n2-0.jpg")))

    def test_freed_slot_is_used_by_the_next_upload(self):
        s.del_note_img("n1", "n1-0.jpg")
        imgs = s.STATE["notes"][0]["imgs"]
        k = next(i for i in range(4) if f"n1-{i}.jpg" not in imgs)
        self.assertEqual(k, 0)


if __name__ == "__main__":
    unittest.main()
