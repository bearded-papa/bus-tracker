"""Runs the small JavaScript tests in deploy/js-tests with node (skipped when node is not installed)."""
import os, shutil, subprocess, unittest

HERE = os.path.dirname(__file__)
JS = os.path.join(HERE, "..", "..", "js-tests")


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class JsTests(unittest.TestCase):
    def test_node_tests_pass(self):
        files = sorted(f for f in os.listdir(JS) if f.endswith(".test.js"))
        self.assertTrue(files, "no JavaScript tests found")
        r = subprocess.run(["node", "--test"] + [os.path.join(JS, f) for f in files], capture_output=True, text=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stdout[-1500:] + r.stderr[-500:])


if __name__ == "__main__":
    unittest.main()
