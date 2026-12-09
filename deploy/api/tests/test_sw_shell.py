"""The offline file list in site/sw.js must name every file the page loads (a missed file breaks offline)."""
import os, re, unittest

SITE = os.path.join(os.path.dirname(__file__), "..", "..", "..", "site")


class SwShell(unittest.TestCase):
    def shell(self):
        with open(os.path.join(SITE, "sw.js")) as f:
            txt = f.read()
        m = re.search(r"const SHELL=\[(.*?)\];", txt, re.S)
        self.assertTrue(m, "SHELL list not found in sw.js")
        return set(re.findall(r"'([^']+)'", m.group(1)))

    def test_listed_files_exist(self):
        for f in self.shell():
            if f == "./":
                continue
            self.assertTrue(os.path.exists(os.path.join(SITE, f)), f"sw.js lists {f} but it is not in site/")

    def test_every_script_and_page_module_is_listed(self):
        shell = self.shell()
        for d in ("js", "pages"):
            for f in sorted(os.listdir(os.path.join(SITE, d))):
                if f.endswith(".js"):
                    self.assertIn(f"{d}/{f}", shell, f"{d}/{f} is missing from SHELL in sw.js")
        self.assertIn("style.css", shell)


if __name__ == "__main__":
    unittest.main()
