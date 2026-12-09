"""Signing in over HTTP, each account's own data and settings, and the admin-only calls."""
import http.client, json, os, tempfile, threading, unittest
from http.server import ThreadingHTTPServer

import test_alerts as ta

m = ta.m


REAL_SAVE = m.save_state   # captured at import, before other tests replace it


class Http(unittest.TestCase):
    def setUp(self):
        self.keep = (m.DATA, m.STATE_FILE, m.SECRETS_FILE, m.accounts.DATA, m.save_state)
        self.tmp = tempfile.mkdtemp()
        m.DATA = m.accounts.DATA = self.tmp; m.STATE_FILE = self.tmp + "/state.json"; m.SECRETS_FILE = self.tmp + "/secrets.json"
        m.save_state = REAL_SAVE   # the real one: files go to the temp folder (the other tests replace it)
        m._USTATES.clear(); m._USECRETS.clear(); m.accounts._FAILS.clear()
        m._DEFAULT_STATE.clear(); m._DEFAULT_STATE.update(m.load_state(self.tmp + "/none.json")); m._DEFAULT_STATE["places"] = {"home": {"lat": 53.6, "lon": -1.8, "label": "Home"}}
        m.OUTBOX.clear()
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), m.H); self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def tearDown(self):
        self.srv.shutdown(); self.srv.server_close()
        m.DATA, m.STATE_FILE, m.SECRETS_FILE, m.accounts.DATA, m.save_state = self.keep
        m._USTATES.clear(); m._USECRETS.clear()

    def call(self, method, path, body=None, cookie=""):
        c = http.client.HTTPConnection("127.0.0.1", self.port); h = {"Content-Type": "application/json"}
        if cookie: h["Cookie"] = "bt_sess=" + cookie
        c.request(method, path, json.dumps(body) if body is not None else None, h); r = c.getresponse(); data = json.loads(r.read() or b"{}")
        sc = r.getheader("Set-Cookie") or ""; tok = sc.split(";")[0].split("=", 1)[1] if sc.startswith("bt_sess=") else ""
        return r.status, data, tok, sc

    def test_nothing_without_signing_in_and_first_account_adopts_old_data(self):
        self.assertEqual(self.call("GET", "/api/state")[0], 401)
        self.assertTrue(self.call("GET", "/api/auth/status")[1]["setup"])
        st, d, tok, sc = self.call("POST", "/api/auth/setup", {"name": "Paul", "password": "correct horse"})
        self.assertEqual(st, 200); self.assertTrue(tok); self.assertIn("HttpOnly", sc); self.assertIn("SameSite=Lax", sc)
        self.assertEqual(self.call("GET", "/api/state", cookie=tok)[1]["places"]["home"]["label"], "Home")
        self.assertEqual(self.call("POST", "/api/auth/setup", {"name": "Eve", "password": "correct horse"})[0], 403)   # only once

    def test_accounts_do_not_see_each_others_data_or_notifications(self):
        _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Paul", "password": "correct horse"})
        self.assertEqual(self.call("POST", "/api/users", {"name": "Sam", "password": "another long one"}, p)[0], 200)
        st, _, s, _ = self.call("POST", "/api/auth/login", {"name": "Sam", "password": "another long one"}); self.assertEqual(st, 200)
        self.assertEqual(self.call("GET", "/api/state", cookie=s)[1]["places"], {})          # Sam starts empty, not with Paul's Home
        self.call("PUT", "/api/favs", {"favs": []}, s)
        self.assertEqual(self.call("POST", "/api/settings", {"send": {"gotify": False}}, s)[0], 200)
        self.assertTrue(self.call("GET", "/api/settings", cookie=p)[1]["send"]["gotify"])    # Paul's switch is untouched
        with m.as_user(m.accounts.users()[0]): m.outbox_add("Paul only", "x", None)
        self.assertEqual([x["title"] for x in self.call("GET", "/api/outbox?since=0", cookie=p)[1]["items"]], ["Paul only"])
        self.assertEqual(self.call("GET", "/api/outbox?since=0", cookie=s)[1]["items"], [])

    def test_notification_details_are_per_account_and_the_stack_variables_are_the_owners(self):
        keep = (m.GURL, m.GTOK); m.GURL, m.GTOK = "http://stack-g", "stackt"
        try:
            _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Paul", "password": "correct horse"})
            self.call("POST", "/api/users", {"name": "Sam", "password": "another long one"}, p)
            _, _, s, _ = self.call("POST", "/api/auth/login", {"name": "Sam", "password": "another long one"})
            self.assertTrue(self.call("GET", "/api/settings", cookie=p)[1]["set_up"]["gotify"])
            self.assertFalse(self.call("GET", "/api/settings", cookie=s)[1]["set_up"]["gotify"])   # Sam does not send to Paul's Gotify
        finally: m.GURL, m.GTOK = keep

    def test_only_an_admin_manages_accounts_and_map_data(self):
        _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Paul", "password": "correct horse"})
        self.call("POST", "/api/users", {"name": "Sam", "password": "another long one"}, p)
        _, _, s, _ = self.call("POST", "/api/auth/login", {"name": "Sam", "password": "another long one"})
        self.assertEqual(self.call("GET", "/api/users", cookie=s)[0], 403)
        self.assertEqual(self.call("POST", "/api/users", {"name": "X1", "password": "longenough"}, s)[0], 403)
        self.assertEqual(self.call("POST", "/api/areas/update", {}, s)[0], 403)
        self.assertEqual(self.call("GET", "/api/users", cookie=p)[0], 200)

    def test_wrong_password_logout_and_password_change(self):
        _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Paul", "password": "correct horse"})
        self.assertEqual(self.call("POST", "/api/auth/login", {"name": "Paul", "password": "nope nope"})[0], 401)
        self.assertEqual(self.call("POST", "/api/auth/password", {"old": "bad old", "new": "brand new pass"}, p)[0], 400)
        self.assertEqual(self.call("POST", "/api/auth/password", {"old": "correct horse", "new": "brand new pass"}, p)[0], 200)
        self.assertEqual(self.call("POST", "/api/auth/login", {"name": "Paul", "password": "brand new pass"})[0], 200)
        self.call("POST", "/api/auth/logout", {}, p); self.assertEqual(self.call("GET", "/api/state", cookie=p)[0], 401)

    def test_watcher_runs_for_every_account(self):
        _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Paul", "password": "correct horse"})
        self.call("POST", "/api/users", {"name": "Sam", "password": "another long one"}, p)
        seen = []; m.for_each_account(lambda: seen.append(m.cur_uid()))
        self.assertEqual(len(seen), 2); self.assertEqual(len(set(seen)), 2); self.assertIsNone(m.cur_uid())


if __name__ == "__main__":
    unittest.main()
