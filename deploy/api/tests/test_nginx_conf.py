import os, re, unittest

CONF = os.path.join(os.path.dirname(__file__), "..", "..", "default.conf.template")


def blocks(text):
    """{location line: body} for each top-level location block (the blocks have no nested braces)."""
    return {m.group(1).strip(): m.group(2) for m in re.finditer(r"location\s+([^{]+)\{([^}]*)\}", text)}


class Conf(unittest.TestCase):
    def test_prefs_and_shifts_have_a_body_limit_that_fits_what_the_api_accepts(self):
        b = blocks(open(CONF).read())
        k = [x for x in b if "prefs" in x]
        self.assertEqual(len(k), 1)
        self.assertIn("shifts", k[0])
        m = re.search(r"client_max_body_size\s+(\d+)k", b[k[0]])
        self.assertTrue(m and int(m.group(1)) * 1024 >= 30000 + 2048, "room for the 30 000 byte body the API takes, plus its envelope")
        general = re.search(r"client_max_body_size\s+(\d+)k", b["/api/"])
        self.assertEqual(general.group(1), "16")           # everything else stays at 16k

    def test_the_new_location_keeps_the_same_headers_as_the_general_one(self):
        b = blocks(open(CONF).read()); new = b[[x for x in b if "prefs" in x][0]]; old = b["/api/"]
        for h in ("X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Content-Security-Policy", "Strict-Transport-Security", "Cache-Control"):
            self.assertIn(h, new, h); self.assertIn(h, old, h)


if __name__ == "__main__": unittest.main()
