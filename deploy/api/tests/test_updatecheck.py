import os, sys, unittest, urllib.error
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import updatecheck as u


def fake(rels, status, files=None):
    def get(path):
        if path.startswith("/releases"): return rels
        return {"status": status} if files is None else {"status": status, "files": [{"filename": f} for f in files]}
    return get


REL = [{"tag_name": "v0.3.0-beta.5", "html_url": "https://github.com/x/y/releases/tag/v0.3.0-beta.5", "published_at": "2026-12-13T10:00:00Z"}]


class UpdateCheck(unittest.TestCase):
    def test_behind_is_an_update(self):
        r = u.check("abc1234", fake(REL, "behind"))
        self.assertTrue(r["ok"] and r["update"]); self.assertEqual(r["tag"], "v0.3.0-beta.5"); self.assertEqual(r["date"], "2026-12-13")
        self.assertEqual(u.public(), {"tag": "v0.3.0-beta.5", "url": REL[0]["html_url"]})

    def test_release_that_only_changed_workflows_is_not_an_update(self):
        r = u.check("abc1234", fake(REL, "behind", [".github/workflows/release.yml", "README.md"])); self.assertTrue(r["ok"]); self.assertFalse(r["update"])
        r = u.check("abc1234", fake(REL, "behind", [".github/workflows/release.yml", "site/js/map.js"])); self.assertTrue(r["update"])

    def test_identical_or_ahead_is_up_to_date(self):
        for st in ("identical", "ahead", "diverged"):
            r = u.check("abc1234", fake(REL, st)); self.assertTrue(r["ok"]); self.assertFalse(r["update"]); self.assertIsNone(u.public())

    def test_drafts_skipped_and_none(self):
        r = u.check("abc1234", fake([dict(REL[0], draft=True)], "behind")); self.assertFalse(r["ok"]); self.assertIn("no releases", r["why"])

    def test_no_commit_label(self):
        r = u.check("", fake(REL, "behind")); self.assertFalse(r["ok"] or r["update"])

    def test_private_repo_hint_and_errors(self):
        def nf(path): raise urllib.error.HTTPError("u", 404, "nf", {}, None)
        os.environ.pop("GITHUB_TOKEN", None)
        r = u.check("abc1234", nf); self.assertFalse(r["ok"]); self.assertIn("GITHUB_TOKEN", r["why"])
        def down(path): raise OSError("no route")
        r = u.check("abc1234", down); self.assertIn("could not reach", r["why"])


if __name__ == "__main__": unittest.main()
