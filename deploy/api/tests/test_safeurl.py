"""Calls to an address an account typed in: private networks only for admins, no redirects, and the connection goes to the address that was checked."""
import http.server, socket, threading, unittest, unittest.mock, urllib.error, urllib.request

import test_alerts as ta
m = ta.m
import safeurl


class Hits(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self): self.server.hits.append(self.path); self.send_response(302 if self.path == "/go" else 200); self.send_header("Location", self.server.target); self.send_header("Content-Length", "2"); self.end_headers(); self.wfile.write(b"ok")
    do_POST = do_GET


def serve():
    s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Hits); s.hits = []; s.target = ""
    threading.Thread(target=s.serve_forever, daemon=True).start(); return s


class Classify(unittest.TestCase):
    def test_which_addresses_may_be_used(self):
        for a in ("1.1.1.1", "93.184.216.34", "2606:4700:4700::1111"):
            self.assertIsNone(safeurl.classify(a, False), a)
        for a in ("127.0.0.1", "10.1.2.3", "192.168.1.1", "172.16.0.1", "100.64.0.1", "::1", "fc00::1", "::ffff:10.0.0.1", "::ffff:127.0.0.1"):
            self.assertIsNotNone(safeurl.classify(a, False), a)      # private, loopback, shared (Tailscale) and mapped forms: refused for ordinary accounts
            self.assertIsNone(safeurl.classify(a, True), a)          # ... and fine for an admin
        for a in ("fec0::1", "2002:0a00:0001::", "64:ff9b::a00:1"):        # old site-local, and a private address wrapped in a 6to4 or NAT64 prefix
            self.assertIsNotNone(safeurl.classify(a, False), a)
        self.assertIsNone(safeurl.classify("2002:0101:0101::", False)); self.assertIsNone(safeurl.classify("64:ff9b::101:101", False))   # ... a public one inside is fine
        for a in ("2002:a9fe:a9fe::", "64:ff9b::a9fe:a9fe"): self.assertIsNotNone(safeurl.classify(a, True), a)                          # the metadata address wrapped: never
        for a in ("169.254.169.254", "fe80::1", "0.0.0.0", "::", "224.0.0.1", "ff02::1", "240.0.0.1", "::ffff:169.254.169.254"):
            self.assertIsNotNone(safeurl.classify(a, True), a)       # never, not even for an admin: metadata address, link-local, multicast, reserved

    def test_names_are_looked_at_by_what_they_resolve_to(self):
        with self.assertRaises(safeurl.Blocked): safeurl.check_url("http://localhost:9/", False)
        safeurl.check_url("http://localhost:9/", True)
        with self.assertRaises(safeurl.Blocked): safeurl.check_url("http://169.254.169.254/latest", True)
        for odd in ("http://2130706433/", "http://0x7f.1/", "http://0177.0.0.1/", "http://[::ffff:127.0.0.1]/", "http://[::1]:9/", "http://127.1/"):
            with self.assertRaises(safeurl.Blocked, msg=odd): safeurl.check_url(odd, False)         # every way of writing the loopback address
        safeurl.check_url("http://1.1.1.1/", False)
        for bad in ("ftp://1.1.1.1/", "http://user:pw@1.1.1.1/", "http:///x", "file:///etc/passwd"):
            with self.assertRaises(safeurl.Blocked): safeurl.check_url(bad, True)
        safeurl.check_url("http://no-such-name.invalid/", False)      # a name that cannot be found is left for the send to fail on


class Calls(unittest.TestCase):
    def setUp(self): self.a, self.b = serve(), serve(); [(self.addCleanup(s.server_close), self.addCleanup(s.shutdown)) for s in (self.a, self.b)]

    def test_private_address_is_refused_before_any_connection(self):
        url = "http://127.0.0.1:%d/hello" % self.a.server_address[1]
        with self.assertRaises(safeurl.Blocked): safeurl.open_url(urllib.request.Request(url), 3, False)
        self.assertEqual(self.a.hits, [])
        with safeurl.open_url(urllib.request.Request(url), 3, True) as r: self.assertEqual(r.status, 200)      # an admin may
        self.assertEqual(self.a.hits, ["/hello"])

    def test_redirects_are_not_followed(self):
        self.a.target = "http://127.0.0.1:%d/secret" % self.b.server_address[1]
        with self.assertRaises(urllib.error.HTTPError) as c: safeurl.open_url(urllib.request.Request("http://127.0.0.1:%d/go" % self.a.server_address[1]), 3, True)
        self.assertEqual(c.exception.code, 302); self.assertEqual(self.b.hits, [])

    def test_the_connection_goes_to_the_address_that_was_checked(self):
        port = self.a.server_address[1]; seen = []; real = socket.getaddrinfo
        def fake(host, p, *args, **kw):
            if host == "rebind.example": seen.append(host); return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", port))]
            return real(host, p, *args, **kw)
        with unittest.mock.patch.object(socket, "getaddrinfo", fake):
            with self.assertRaises(safeurl.Blocked): safeurl.open_url(urllib.request.Request("http://rebind.example:%d/x" % port), 3, False)
            self.assertEqual(self.a.hits, [])
            with safeurl.open_url(urllib.request.Request("http://rebind.example:%d/y" % port), 3, True) as r: self.assertEqual(r.status, 200)
        self.assertEqual(seen, ["rebind.example", "rebind.example"])      # one lookup per connection: the one that is checked is the one that is used

    def test_https_still_checks_the_certificate_against_the_typed_name(self):
        ctx = unittest.mock.MagicMock()
        with unittest.mock.patch.object(safeurl, "_connect", return_value="raw") as c:
            conn = safeurl._SConn("gotify.example.com", 443, context=ctx, allow_private=False); conn.connect()
        c.assert_called_once_with("gotify.example.com", 443, unittest.mock.ANY, False)
        ctx.wrap_socket.assert_called_once_with("raw", server_hostname="gotify.example.com")


if __name__ == "__main__": unittest.main()
