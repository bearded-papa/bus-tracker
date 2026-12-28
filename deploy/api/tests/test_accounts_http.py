"""Signing in over HTTP, each account's own data and settings, and the admin-only calls."""
import time
from pathlib import Path
import http.client, json, os, tempfile, threading, unittest, unittest.mock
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

    def call_h(self, method, path, body, headers):
        c = http.client.HTTPConnection("127.0.0.1", self.port); h = {"Content-Type": "application/json"}; h.update(headers)
        c.request(method, path, json.dumps(body), h); r = c.getresponse(); r.read(); return r.status

    def bearer(self, method, path, key):
        return self.call_h(method, path, None, {"Authorization": "Bearer " + key})

    def test_api_keys_read_only_and_revocable(self):
        _, _, tok, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
        self.assertEqual(self.call("POST", "/api/auth/api-keys", {"name": " "}, cookie=tok)[0], 400)
        self.assertEqual(self.call("POST", "/api/auth/api-keys", {"name": "x"})[0], 401)   # not signed in
        code, made, _, _ = self.call("POST", "/api/auth/api-keys", {"name": "Home screen"}, cookie=tok)
        self.assertEqual(code, 200); key = made["key"]; kid = made["keys"][0]["id"]
        self.assertTrue(key.startswith("btk_")); self.assertNotIn("hash", made["keys"][0])
        with open(self.tmp + "/users.json") as f: self.assertNotIn(key, f.read())
        for path in ("/api/state", "/api/shifts", "/api/stops?q=church", "/api/stops/saved"): self.assertEqual(self.bearer("GET", path, key), 200, path)
        self.assertTrue(self.call("GET", "/api/auth/api-keys", cookie=tok)[1]["keys"][0]["used"])
        # reading only: no changes, no account pages, no admin pages, no calls that send or spend
        for method, path in (("POST", "/api/state"), ("GET", "/api/auth/api-keys"), ("POST", "/api/auth/api-keys"), ("GET", "/api/users"), ("GET", "/api/keys"), ("GET", "/api/status"), ("GET", "/api/commutes/test"), ("GET", "/bods")):
            self.assertIn(self.bearer(method, path, key), (401, 403), method + " " + path)
        self.assertEqual(self.bearer("GET", "/api/state", key + "x"), 401)
        self.assertEqual(self.bearer("GET", "/api/state", "someone-elses-proxy-token"), 401)   # not ours: falls back to the sign-in cookie
        self.assertEqual(self.call("DELETE", "/api/auth/api-keys/" + kid, cookie=tok)[1]["keys"], [])
        self.assertEqual(self.bearer("GET", "/api/state", key), 401)

    def test_api_keys_follow_the_account(self):
        _, _, admin, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
        self.call("POST", "/api/users", {"name": "Sam", "password": "battery staple"}, cookie=admin)
        _, _, sam, _ = self.call("POST", "/api/auth/login", {"name": "Sam", "password": "battery staple"})
        uid = next(u["id"] for u in m.accounts.users() if u["name"] == "Sam")
        make = lambda: self.call("POST", "/api/auth/api-keys", {"name": "a"}, cookie=sam)[1]["key"]
        key = make()
        self.call("POST", "/api/auth/password", {"old": "battery staple", "new": "battery staple two"}, cookie=sam)
        self.assertEqual(self.bearer("GET", "/api/state", key), 200)    # your own password change keeps them
        self.call("POST", f"/api/users/{uid}/disabled", {"disabled": True}, cookie=admin)
        self.assertEqual(self.bearer("GET", "/api/state", key), 401)
        self.call("POST", f"/api/users/{uid}/disabled", {"disabled": False}, cookie=admin)
        self.assertEqual(self.bearer("GET", "/api/state", key), 401)    # switching off removed it for good
        _, _, sam, _ = self.call("POST", "/api/auth/login", {"name": "Sam", "password": "battery staple two"})
        key = make()
        self.call("POST", "/api/users/signout-all", {}, cookie=admin)
        self.assertEqual(self.bearer("GET", "/api/state", key), 401)
        for _ in range(m.accounts.MAX_API_KEYS): m.accounts.new_api_key(uid, "k")
        self.assertRaises(ValueError, m.accounts.new_api_key, uid, "one too many")

    def test_bus_record_switch(self):
        """While the bus record is switched off its calls answer 404 (admin only otherwise), and the admin flag tells the page to hide its rows."""
        h = m.history; keep = h.ENABLED
        try:
            _, _, tok, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
            h.ENABLED = False
            self.assertEqual(self.call("GET", "/api/history", cookie=tok)[0], 404)
            self.assertEqual(self.call("GET", "/api/history/stop_times.csv", cookie=tok)[0], 404)
            self.assertEqual(self.call("GET", "/api/history/switch", cookie=tok)[0], 404)   # the old switch endpoint is gone
            self.assertFalse(self.call("GET", "/api/auth/status", cookie=tok)[1]["user"]["record"])
            h.ENABLED = True
            self.assertTrue(self.call("GET", "/api/auth/status", cookie=tok)[1]["user"]["record"])
            self.assertNotEqual(self.call("GET", "/api/history")[0], 200)   # not signed in
        finally: h.ENABLED = keep

    def test_check_report_is_admin_only_plain_text(self):
        """GET /api/history/check.txt: 404 while the bus record is off, not for signed-out callers, plain text for an admin."""
        h = m.history; keep = h.ENABLED
        def raw(cookie=""):
            c = http.client.HTTPConnection("127.0.0.1", self.port); c.request("GET", "/api/history/check.txt", None, {"Cookie": "bt_sess=" + cookie} if cookie else {})
            r = c.getresponse(); return r.status, r.getheader("Content-Type") or "", r.read().decode()
        try:
            _, _, tok, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
            h.ENABLED = False
            self.assertEqual(raw(tok)[0], 404)
            h.ENABLED = True
            self.assertNotEqual(raw()[0], 200)
            st, ctype, body = raw(tok)
            self.assertEqual(st, 200); self.assertTrue(ctype.startswith("text/plain"))
            self.assertIn("BUS HISTORY CHECK REPORT", body); self.assertIn("SUSPECT TIMES", body)
        finally: h.ENABLED = keep

    def test_changes_from_another_site_are_blocked(self):
        b = {"name": "Alex", "password": "correct horse"}
        self.assertEqual(self.call_h("POST", "/api/auth/setup", b, {"Sec-Fetch-Site": "cross-site"}), 403)
        self.assertEqual(self.call_h("POST", "/api/auth/setup", b, {"Sec-Fetch-Site": "same-site"}), 403)
        self.assertEqual(self.call_h("POST", "/api/auth/setup", b, {"Origin": "https://evil.example", "X-Forwarded-Host": "bus.example"}), 403)
        self.assertFalse(self.call("GET", "/api/auth/status")[1].get("user"))
        self.assertEqual(self.call_h("POST", "/api/auth/setup", b, {"Sec-Fetch-Site": "same-origin"}), 200)

    def test_changes_without_browser_labels_still_work(self):
        self.assertEqual(self.call_h("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"}, {}), 200)
        self.assertEqual(self.call_h("POST", "/api/auth/login", {"name": "Alex", "password": "correct horse"}, {"Origin": "https://bus.example", "X-Forwarded-Host": "bus.example"}), 200)

    def test_nothing_without_signing_in_and_first_account_adopts_old_data(self):
        self.assertEqual(self.call("GET", "/api/state")[0], 401)
        self.assertTrue(self.call("GET", "/api/auth/status")[1]["setup"])
        st, d, tok, sc = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
        self.assertEqual(st, 200); self.assertTrue(tok); self.assertIn("HttpOnly", sc); self.assertIn("SameSite=Lax", sc)
        self.assertEqual(self.call("GET", "/api/state", cookie=tok)[1]["places"]["home"]["label"], "Home")
        self.assertEqual(self.call("POST", "/api/auth/setup", {"name": "Eve", "password": "correct horse"})[0], 403)   # only once

    def test_accounts_do_not_see_each_others_data_or_notifications(self):
        _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
        self.assertEqual(self.call("POST", "/api/users", {"name": "Sam", "password": "another long one"}, p)[0], 200)
        st, _, s, _ = self.call("POST", "/api/auth/login", {"name": "Sam", "password": "another long one"}); self.assertEqual(st, 200)
        self.assertEqual(self.call("GET", "/api/state", cookie=s)[1]["places"], {})          # Sam starts empty, not with Alex's Home
        self.call("PUT", "/api/favs", {"favs": []}, s)
        self.assertEqual(self.call("POST", "/api/settings", {"send": {"gotify": False}}, s)[0], 200)
        self.assertTrue(self.call("GET", "/api/settings", cookie=p)[1]["send"]["gotify"])    # Alex's switch is untouched
        with m.as_user(m.accounts.users()[0]): m.outbox_add("Alex only", "x", None)
        self.assertEqual([x["title"] for x in self.call("GET", "/api/outbox?since=0", cookie=p)[1]["items"]], ["Alex only"])
        self.assertEqual(self.call("GET", "/api/outbox?since=0", cookie=s)[1]["items"], [])

    def test_notification_details_are_per_account_and_the_stack_variables_are_the_owners(self):
        keep = (m.GURL, m.GTOK); m.GURL, m.GTOK = "http://stack-g", "stackt"
        try:
            _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
            self.call("POST", "/api/users", {"name": "Sam", "password": "another long one"}, p)
            _, _, s, _ = self.call("POST", "/api/auth/login", {"name": "Sam", "password": "another long one"})
            self.assertTrue(self.call("GET", "/api/settings", cookie=p)[1]["set_up"]["gotify"])
            self.assertFalse(self.call("GET", "/api/settings", cookie=s)[1]["set_up"]["gotify"])   # Sam does not send to Alex's Gotify
        finally: m.GURL, m.GTOK = keep

    def test_only_an_admin_manages_accounts_and_map_data(self):
        _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
        self.call("POST", "/api/users", {"name": "Sam", "password": "another long one"}, p)
        _, _, s, _ = self.call("POST", "/api/auth/login", {"name": "Sam", "password": "another long one"})
        self.assertEqual(self.call("GET", "/api/users", cookie=s)[0], 403)
        self.assertEqual(self.call("POST", "/api/users", {"name": "X1", "password": "longenough"}, s)[0], 403)
        self.assertEqual(self.call("POST", "/api/areas/update", {}, s)[0], 403)
        self.assertEqual(self.call("GET", "/api/users", cookie=p)[0], 200)

    def test_locked_out_sign_in_says_how_many_seconds_are_left(self):
        self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
        for _ in range(5): self.assertEqual(self.call("POST", "/api/auth/login", {"name": "Alex", "password": "nope nope"})[0], 401)
        st, d, _, _ = self.call("POST", "/api/auth/login", {"name": "Alex", "password": "correct horse"})
        self.assertEqual(st, 429); self.assertTrue(55 <= d["retry"] <= 60); self.assertIn("Try again in", d["error"])

    def test_image_version_is_on_the_sign_in_status_and_the_admin_status(self):
        _, d, p, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
        st, d, _, _ = self.call("GET", "/api/auth/status"); self.assertEqual(st, 200)
        for k in ("image", "update", "update_ok"): self.assertNotIn(k, d)   # signed-out callers learn no build or update state
        self.assertIn("setup", d); self.assertIn("signups", d); self.assertIn("demo", d)
        st, d1, _, _ = self.call("GET", "/api/auth/status", cookie=p); self.assertTrue(d1["image"]); self.assertIn("update_ok", d1)
        st, d2, _, _ = self.call("GET", "/api/status", cookie=p); self.assertEqual(d2["image"], d1["image"])
        self.assertIn("ip", d2["seen_as"]); self.assertIn("proxy", d2["seen_as"])
        import os
        os.environ["BUS_VERSION"] = "0.1.0-beta.1"; os.environ["BUS_COMMIT"] = "4c1a9e2f00ddee"
        try: self.assertEqual(m._image_label(), "0.1.0-beta.1 \u00b7 4c1a9e2")
        finally: os.environ.pop("BUS_VERSION"); os.environ.pop("BUS_COMMIT")
        self.assertEqual(m._image_label(), "dev")

    def test_data_check_says_which_folder_cannot_be_written(self):
        import unittest.mock as um
        ok = m.data_check(); self.assertTrue(ok and all(d["ok"] for d in ok))
        def deny(*x, **k): raise PermissionError(13, "Permission denied")
        with um.patch.object(m.tempfile, "mkstemp", deny): bad = m.data_check()
        self.assertTrue(all(not d["ok"] and d["why"] == "Permission denied" for d in bad))
        _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
        st, d, _, _ = self.call("GET", "/api/status", cookie=p); self.assertTrue(d["data_check"] and d["data_check"][0]["ok"])

    def test_wrong_password_logout_and_password_change(self):
        _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
        self.assertEqual(self.call("POST", "/api/auth/login", {"name": "Alex", "password": "nope nope"})[0], 401)
        self.assertEqual(self.call("POST", "/api/auth/password", {"old": "bad old", "new": "brand new pass"}, p)[0], 400)
        self.assertEqual(self.call("POST", "/api/auth/password", {"old": "correct horse", "new": "brand new pass"}, p)[0], 200)
        self.assertEqual(self.call("POST", "/api/auth/login", {"name": "Alex", "password": "brand new pass"})[0], 200)
        self.call("POST", "/api/auth/logout", {}, p); self.assertEqual(self.call("GET", "/api/state", cookie=p)[0], 401)

    def test_profile_photo(self):
        p, s, sam = self.make_two()
        ph = "data:image/jpeg;base64,/9j/4AAQSkZJRg=="
        self.assertEqual(self.call("POST", "/api/auth/photo", {"photo": ph}, s)[0], 200)             # any signed-in account, not just admins
        self.assertEqual(self.call("GET", "/api/auth/status", cookie=s)[1]["user"]["photo"], ph)
        self.assertEqual(self.call("GET", "/api/auth/status", cookie=p)[1]["user"]["photo"], "")      # each account has its own
        self.assertEqual(self.call("POST", "/api/auth/photo", {"photo": "data:text/html;base64,AAAA"}, s)[0], 400)
        self.assertEqual(self.call("POST", "/api/auth/photo", {"photo": "data:image/jpeg;base64," + "A" * 41000}, s)[0], 400)
        self.assertEqual(self.call("POST", "/api/auth/photo", {"photo": ""}, s)[0], 200)
        self.assertEqual(self.call("GET", "/api/auth/status", cookie=s)[1]["user"]["photo"], "")
        self.assertNotIn("photo", self.call("GET", "/api/users", cookie=p)[1]["users"][1])           # the admin list does not carry pictures

    def make_two(self):
        _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
        self.call("POST", "/api/users", {"name": "Sam", "password": "another long one"}, p)
        _, _, s, _ = self.call("POST", "/api/auth/login", {"name": "Sam", "password": "another long one"})
        return p, s, m.accounts.users()[1]["id"]

    def test_signups_are_off_by_default_and_work_at_once_when_on(self):
        p, s, sam = self.make_two()
        self.assertEqual(self.call("POST", "/api/auth/signup", {"name": "Joe", "password": "joes password"})[0], 403)
        self.assertFalse(self.call("GET", "/api/auth/status")[1]["signups"])
        self.assertEqual(self.call("POST", "/api/users/config", {"signups": True}, s)[0], 403)   # not an admin
        self.assertTrue(self.call("POST", "/api/users/config", {"signups": True}, p)[1]["signups"])
        st, d, tok, _ = self.call("POST", "/api/auth/signup", {"name": "Joe", "password": "joes password"})
        self.assertEqual(st, 200); self.assertEqual(d["user"]["name"], "Joe"); self.assertFalse(d["user"]["pending"]); self.assertFalse(d["user"]["admin"])
        self.assertTrue(tok)                                                                       # signed in straight away, no approval step
        self.assertEqual(self.call("POST", "/api/auth/login", {"name": "Joe", "password": "joes password"})[0], 200)
        joe = [u for u in self.call("GET", "/api/users", cookie=p)[1]["users"] if u["name"] == "Joe"][0]
        self.assertFalse(joe["pending"])
        for _ in range(40):                                                                         # the admin is told (a message in their inbox); the note is sent on a thread
            msgs = [x["title"] for x in self.call("GET", "/api/outbox?since=0", cookie=p)[1]["items"]]
            if "New account" in msgs: break
            time.sleep(0.1)
        self.assertIn("New account", msgs)
        self.call("POST", "/api/users/config", {"signups": False}, p)
        self.assertEqual(self.call("POST", "/api/auth/signup", {"name": "Ann", "password": "anns password"})[0], 403)

    def test_setup_progress_and_ask_areas(self):
        p, s, sam = self.make_two()
        st, d, _, _ = self.call("POST", "/api/auth/setup-progress", {"steps": ["alerts", "hide-opt"], "step": "places"}, s)
        self.assertEqual(st, 200); self.assertEqual(d["setup"]["step"], "places"); self.assertEqual(d["setup"]["steps"], ["alerts", "hide-opt"])
        self.assertEqual(self.call("POST", "/api/auth/setup-progress", {"step": "Bad Step!"}, s)[0], 400)
        self.assertEqual(self.call("POST", "/api/auth/setup-progress", {"steps": ["ok", "NOPE"]}, s)[0], 400)
        self.assertTrue(self.call("POST", "/api/auth/setup-progress", {"done": True, "step": ""}, s)[1]["setup"]["done"])
        self.assertEqual(self.call("POST", "/api/auth/ask-areas", {}, s)[0], 200)
        self.assertEqual(self.call("POST", "/api/auth/ask-areas", {}, s)[0], 429)                   # once an hour
        for _ in range(40):
            msgs = [x["title"] for x in self.call("GET", "/api/outbox?since=0", cookie=p)[1]["items"]]
            if "Map areas needed" in msgs: break
            time.sleep(0.1)
        self.assertIn("Map areas needed", msgs)

    def test_demo_account_is_read_only_and_resets(self):
        p, s, sam = self.make_two()
        self.assertEqual(self.call("POST", "/api/auth/demo", {})[0], 403)                          # off by default
        self.assertEqual(self.call("POST", "/api/users/config", {"demo": True}, s)[0], 403)       # admins only
        self.assertTrue(self.call("POST", "/api/users/config", {"demo": True}, p)[1]["demo"])
        self.assertTrue(self.call("GET", "/api/auth/status")[1]["demo"])
        st, d, tok, _ = self.call("POST", "/api/auth/demo", {})
        self.assertEqual(st, 200); self.assertTrue(d["user"]["demo"]); self.assertFalse(d["user"]["admin"]); self.assertTrue(tok)
        did = d["user"]["id"]
        self.assertEqual(self.call("POST", "/api/auth/login", {"name": d["user"]["name"], "password": "anything at all"})[0], 401)   # no password sign-in
        self.assertTrue(self.call("GET", "/api/state", cookie=tok)[1]["demo"])                  # the page is told, so it ignores what the browser kept for a real account
        self.assertFalse(self.call("GET", "/api/state", cookie=p)[1]["demo"])
        owner, other = self.call("GET", "/api/state", cookie=p)[1], self.call("GET", "/api/state", cookie=s)[1]
        self.assertTrue(owner["owner"]); self.assertFalse(other["owner"]); self.assertNotEqual(owner["uid"], other["uid"]); self.assertTrue(owner["uid"])   # the page tags its saved copy with this
        self.assertEqual(self.call("PUT", "/api/favs", ["ABC123"], tok)[0], 200)                  # its own saved stops are fine
        m._DEMO_USED["/api/walk"] = [time.time()] * m.DEMO_CAP["/api/walk"]                       # the demo's hourly share of walking routes is used up
        self.assertEqual(self.call("GET", "/api/walk?a=1", cookie=tok)[0], 429)
        m._DEMO_USED.clear()
        for method, path, body in [("GET", "/api/settings", None), ("POST", "/api/settings", {"send": {"gotify": True}}), ("POST", "/api/notify/test", {"channel": "gotify"}),
                                   ("POST", "/api/alerts", {}), ("POST", "/api/commutes", {}), ("GET", "/api/commutes/test", None), ("POST", "/api/notes", {}),
                                   ("POST", "/api/areas/install", {"ids": ["x"]}), ("GET", "/api/status", None), ("GET", "/api/keys", None), ("GET", "/api/users", None),
                                   ("POST", "/api/users/config", {"signups": True}), ("POST", "/api/auth/password", {"old": "a", "new": "b" * 9}), ("POST", "/api/auth/photo", {"photo": "x"}),
                                   ("POST", "/api/auth/ask-areas", {})]:
            self.assertEqual(self.call(method, path, body, tok)[0], 403, (method, path))
        self.assertEqual(self.call("POST", f"/api/users/{did}/admin", {"admin": True}, p)[0], 400)   # can never be an admin
        self.assertEqual(self.call("POST", f"/api/users/{did}/password", {"password": "a long password"}, p)[0], 400)
        m.reset_demo()                                                                             # the 24-hour wipe: signed out and saved stops gone
        self.assertEqual(self.call("GET", "/api/state", cookie=tok)[0], 401)
        st, d, tok2, _ = self.call("POST", "/api/auth/demo", {})
        self.assertEqual(self.call("GET", "/api/state", cookie=tok2)[1].get("favs"), [])
        self.assertFalse(m.accounts.demo_due())
        c = m.accounts._read("accounts-config.json", {}); c["demo_reset"] = int(time.time()) - 25 * 3600; m.accounts._write("accounts-config.json", c)
        self.assertTrue(m.accounts.demo_due())
        self.call("POST", "/api/users/config", {"demo": False}, p)
        self.assertEqual(self.call("GET", "/api/state", cookie=tok2)[0], 401)                      # switching it off signs the demo out
        self.assertEqual(self.call("POST", "/api/auth/demo", {})[0], 403)

    def test_editing_a_daily_alert_updates_it_in_place(self):
        p, s, sam = self.make_two()
        mk = {"name": "Home to Work", "stop": "H1", "to": "W1", "mode": "depart", "route": "10", "days": [0, 1, 2], "time": "07:30", "jid": "abc123", "lead": 600}
        d = self.call("POST", "/api/commutes", mk, p)[1]
        self.assertEqual(len(d["commutes"]), 1)
        cid = d["commutes"][0]["id"]
        self.assertEqual(self.call("POST", f"/api/commutes/{cid}/early", {"on": True, "win": 10, "gap": 15}, p)[0], 200)
        d = self.call("POST", f"/api/commutes/{cid}/edit", {"name": "Morning run", "time": "08:05", "days": [0, 1, 2, 3, 4]}, p)[1]
        self.assertEqual(len(d["commutes"]), 1)                                       # updated, not duplicated
        c = d["commutes"][0]
        self.assertEqual((c["id"], c["jid"], c["name"], c["time"], c["days"]), (cid, "abc123", "Morning run", 8 * 3600 + 300, [0, 1, 2, 3, 4]))
        self.assertTrue(c["early"])                                                   # its other settings are kept
        self.assertEqual(self.call("POST", f"/api/commutes/{cid}/edit", {"time": "25:99"}, p)[0], 400)
        self.assertEqual(self.call("POST", f"/api/commutes/{cid}/edit", {"days": []}, p)[0], 400)
        self.assertEqual(self.call("POST", f"/api/commutes/{cid}/edit", {"mode": "arrive"}, p)[1]["commutes"][0]["mode"], "arrive")

    def test_shifts_are_kept_on_the_account(self):
        p, s, sam = self.make_two()
        self.assertEqual(self.call("GET", "/api/shifts", cookie=p)[1], {"shifts": None})
        ok = {"anchor": "2026-12-14", "pattern": ["7", "7", "-", "8", "8", "-", "-"] * 2, "types": {"7": {"start": "07:00", "finish": "15:30"}, "8": {"start": "08:00", "finish": "99:99"}},
              "home": {"name": "Home <b>", "lat": 53.64, "lon": -1.78}, "work": None, "swaps": {"2026-12-25": "-", "bad": "7", "2026-12-26": "x"}}
        st, d, _, _ = self.call("PUT", "/api/shifts", ok, p)
        self.assertEqual(st, 200)
        sh = d["shifts"]
        self.assertEqual(sh["types"]["8"], {"start": "08:00", "finish": ""})              # a bad time is dropped, not kept
        self.assertEqual(sh["swaps"], {"2026-12-25": "-"}); self.assertEqual(sh["home"]["name"], "Home b"); self.assertIsNone(sh["work"])
        self.assertEqual(self.call("GET", "/api/shifts", cookie=p)[1]["shifts"], sh)
        self.assertEqual(self.call("GET", "/api/shifts", cookie=s)[1], {"shifts": None})   # each account has its own
        for bad in ({**ok, "anchor": "2026-12-15"}, {**ok, "pattern": ["7"] * 13}, {**ok, "pattern": ["9"] * 14}, []):
            self.assertEqual(self.call("PUT", "/api/shifts", bad, p)[0], 400)

    def test_prefs_are_kept_on_the_account(self):
        p, s, sam = self.make_two()
        self.assertEqual(self.call("GET", "/api/state", cookie=p)[1]["prefs"], {})
        st, d, _, _ = self.call("PUT", "/api/prefs", {"bt-theme": "dark", "bt-clock": "12", "bt-read": '["a"]', "bt-places": "{}", "bt-pace": 5}, p)
        self.assertEqual(st, 200); self.assertEqual(d["prefs"], {"bt-theme": "dark", "bt-clock": "12", "bt-read": '["a"]'})   # only known keys, only text
        self.assertEqual(self.call("GET", "/api/state", cookie=p)[1]["prefs"]["bt-theme"], "dark")
        self.assertEqual(self.call("GET", "/api/state", cookie=s)[1]["prefs"], {})                        # each account has its own
        self.call("PUT", "/api/prefs", {"bt-theme": "light"}, p)
        self.assertEqual(self.call("GET", "/api/state", cookie=p)[1]["prefs"], {"bt-theme": "light"})   # the whole set is replaced
        self.assertEqual(self.call("PUT", "/api/prefs", {"bt-theme": "x" * 200}, p)[1]["prefs"], {})
        self.assertEqual(self.call("PUT", "/api/prefs", {"jstart": "Fartown Bar"}, p)[1]["prefs"], {"jstart": "Fartown Bar"})   # the Start from stop follows the account to every device
        self.assertEqual(self.call("GET", "/api/state", cookie=p)[1]["prefs"]["jstart"], "Fartown Bar")
        self.assertEqual(self.call("PUT", "/api/prefs", {"jstart": "y" * 200}, p)[1]["prefs"], {})
        big = self.call("PUT", "/api/prefs", {"bt-read": "m" * 15000, "jstart": "Fartown Bar"}, p)   # a long read-messages list used to make the whole save fail with 400
        self.assertEqual(big[0], 200); self.assertEqual(len(big[1]["prefs"]["bt-read"]), 15000); self.assertEqual(big[1]["prefs"]["jstart"], "Fartown Bar")
        self.call("POST", "/api/users/config", {"demo": True}, p)
        tok = self.call("POST", "/api/auth/demo", {})[2]
        self.assertEqual(self.call("PUT", "/api/prefs", {"bt-theme": "dark"}, tok)[0], 403)              # the demo keeps its settings in the browser only

    def test_disable_admin_and_sign_out_everyone(self):
        p, s, sam = self.make_two()
        self.assertEqual(self.call("POST", f"/api/users/{sam}/admin", {"admin": True}, p)[0], 200)
        self.assertEqual(self.call("GET", "/api/users", cookie=s)[0], 200)                    # Sam is an admin now
        self.assertEqual(self.call("POST", f"/api/users/{sam}/admin", {"admin": False}, p)[0], 200)
        owner = m.accounts.users()[0]["id"]
        self.assertEqual(self.call("POST", f"/api/users/{owner}/admin", {"admin": False}, p)[0], 400)    # the owner stays admin
        self.assertEqual(self.call("POST", f"/api/users/{owner}/disabled", {"disabled": True}, p)[0], 400)
        self.assertEqual(self.call("POST", f"/api/users/{sam}/disabled", {"disabled": True}, p)[0], 200)
        self.assertEqual(self.call("GET", "/api/state", cookie=s)[0], 401)                    # signed out at once
        self.assertEqual(self.call("POST", "/api/auth/login", {"name": "Sam", "password": "another long one"})[0], 429)
        self.call("POST", f"/api/users/{sam}/disabled", {"disabled": False}, p)
        _, _, s2, _ = self.call("POST", "/api/auth/login", {"name": "Sam", "password": "another long one"})
        self.assertEqual(self.call("POST", "/api/users/signout-all", {}, p)[0], 200)
        self.assertEqual(self.call("GET", "/api/state", cookie=s2)[0], 401); self.assertEqual(self.call("GET", "/api/state", cookie=p)[0], 200)
        log = self.call("GET", "/api/users", cookie=p)[1]["audit"]
        self.assertTrue(any("signed everyone out" in x[2] for x in log))

    def test_status_and_logs_are_admin_only(self):
        p, s, sam = self.make_two()
        self.assertEqual(self.call("GET", "/api/status", cookie=s)[0], 403)
        self.assertEqual(self.call("POST", "/api/settings", {"logs": {"clear": "all"}}, s)[0], 403)
        self.assertEqual(self.call("POST", "/api/settings", {"send": {"gotify": False}}, s)[0], 200)   # an ordinary setting still works
        self.assertEqual(self.call("GET", "/api/status", cookie=p)[0], 200)

    def test_status_reports_pause_trains_and_routes(self):
        p, s, sam = self.make_two()
        c, out = self.call("GET", "/api/status", cookie=p)[:2]
        self.assertEqual(c, 200)
        self.assertIn("on", out["paused"]); self.assertEqual(set(out["routes"]), {"telegram", "pushover", "email"})
        self.assertIn("index", out["trains"]); self.assertIn("inbox", out["trains"])

    def test_train_timetable_file_is_admin_only_and_uploads(self):
        import io, zipfile, time as _t, trainfile
        p, s, sam = self.make_two()
        keep = os.environ.get("DATA_DIR"); os.environ["DATA_DIR"] = self.tmp
        try:
            self.assertEqual(self.call("GET", "/api/trainfile", cookie=s)[0], 403)
            self.assertEqual(self.call("DELETE", "/api/trainfile", None, s)[0], 403)
            b = io.BytesIO()
            with zipfile.ZipFile(b, "w") as z: z.writestr("a.MCA", "HD" + " " * 78 + "\n" + "LOHUDDRSFD".ljust(80) + "\n")
            data = b.getvalue()
            def up(cookie, body):
                c = http.client.HTTPConnection("127.0.0.1", self.port); c.request("POST", "/api/trainfile", body, {"Cookie": "bt_sess=" + cookie, "Content-Type": "application/octet-stream"})
                r = c.getresponse(); r.read(); return r.status
            self.assertEqual(up(s, data), 403)
            self.assertEqual(up(p, b"x" * 300), 400)
            self.assertEqual(up(p, data), 200)
            for _ in range(100):
                if not self.call("GET", "/api/trainfile", cookie=p)[1]["busy"]: break
                _t.sleep(0.05)
            d = self.call("GET", "/api/trainfile", cookie=p)[1]
            self.assertTrue(d["have"]); self.assertEqual(d["report"]["records"]["LO"], 1)
            self.assertFalse(self.call("DELETE", "/api/trainfile", None, p)[1]["have"])
        finally:
            if keep is None: os.environ.pop("DATA_DIR", None)
            else: os.environ["DATA_DIR"] = keep

    def test_train_index_builds_after_upload_and_is_admin_only(self):
        import io, zipfile, time as _t, test_trainindex as tix
        p, s, sam = self.make_two()
        keep = os.environ.get("DATA_DIR"); os.environ["DATA_DIR"] = self.tmp
        try:
            tix.make_zip(self.tmp + "/up.zip"); data = Path(self.tmp + "/up.zip").read_bytes()
            c = http.client.HTTPConnection("127.0.0.1", self.port); c.request("POST", "/api/trainfile", data, {"Cookie": "bt_sess=" + p, "Content-Type": "application/octet-stream"})
            r = c.getresponse(); r.read(); self.assertEqual(r.status, 200)
            for _ in range(200):
                d = self.call("GET", "/api/trainfile", cookie=p)[1]
                if not d["busy"] and not d["index"]["busy"] and d["index"].get("report"): break
                _t.sleep(0.05)
            self.assertTrue(d["index"]["report"]["ok"]); self.assertEqual(d["index"]["report"]["schedules"], 5)
            self.assertEqual(self.call("POST", "/api/trainfile/index", {}, s)[0], 403)
            self.assertEqual(self.call("DELETE", "/api/trainfile/index", None, s)[0], 403)
            self.assertEqual(self.call("POST", "/api/trainfile/index", {}, p)[0], 200)
            for _ in range(200):
                if not self.call("GET", "/api/trainfile", cookie=p)[1]["index"]["busy"]: break
                _t.sleep(0.05)
            self.assertFalse(self.call("DELETE", "/api/trainfile/index", None, p)[1]["index"]["have"])
        finally:
            if keep is None: os.environ.pop("DATA_DIR", None)
            else: os.environ["DATA_DIR"] = keep

    def test_sftp_inbox_is_admin_only_and_installs_the_file(self):
        import test_trainfile as ttf
        p, s, sam = self.make_two()
        keep = os.environ.get("DATA_DIR"); os.environ["DATA_DIR"] = self.tmp
        inbox = self.tmp + "/inbox"; os.makedirs(inbox); os.environ["TRAIN_INBOX"] = inbox
        try:
            self.assertEqual(self.call("POST", "/api/trainfile/inbox", {}, s)[0], 403)
            d = self.call("GET", "/api/trainfile", cookie=p)[1]
            self.assertEqual((d["inbox"]["dir"], d["inbox"]["waiting"], d["inbox"]["last"]), (inbox, [], None))
            with open(inbox + "/timetable_full.zip", "wb") as f: f.write(ttf.cif_zip())
            m.trainfile._SEEN.clear()
            st, d, _, _ = self.call("POST", "/api/trainfile/inbox", {}, p)
            self.assertEqual(st, 200); self.assertTrue(d["inbox"]["last"]["ok"]); self.assertTrue(d["have"])
            self.assertEqual(os.listdir(inbox), [])
        finally:
            os.environ.pop("TRAIN_INBOX", None)
            if keep is None: os.environ.pop("DATA_DIR", None)
            else: os.environ["DATA_DIR"] = keep

    def test_train_file_age_is_open_to_signed_in_users(self):
        p, s, sam = self.make_two()
        keep = os.environ.get("DATA_DIR"); os.environ["DATA_DIR"] = self.tmp
        try:
            st, d, _, _ = self.call("GET", "/api/trains/file", cookie=s)
            self.assertEqual((st, d["have"], d["old"], d["stale"]), (200, False, False, False))
            os.makedirs(self.tmp + "/trains", exist_ok=True); Path(self.tmp + "/trains/timetable.zip").write_bytes(b"x")
            os.utime(self.tmp + "/trains/timetable.zip", (time.time() - 40 * 86400,) * 2)
            st, d, _, _ = self.call("GET", "/api/trains/file", cookie=s)
            self.assertEqual((st, d["days"], d["old"], d["stale"]), (200, 40, True, True))
            self.assertEqual(self.call("GET", "/api/trains/file", cookie="")[0], 401)
        finally:
            if keep is None: os.environ.pop("DATA_DIR", None)
            else: os.environ["DATA_DIR"] = keep

    def test_scheduled_trains_come_from_the_index(self):
        import time as _t, test_trainindex as tix
        p, s, sam = self.make_two()
        keep = os.environ.get("DATA_DIR"); os.environ["DATA_DIR"] = self.tmp
        try:
            q = "/api/trains/scheduled?crs=HUD&to=LDS&date=2026-12-14&from=32400"
            self.assertEqual(self.call("GET", q, cookie=p)[0], 404)                      # nothing indexed yet
            os.makedirs(self.tmp + "/trains", exist_ok=True); tix.make_zip(self.tmp + "/trains/timetable.zip")
            m.trainindex.start(self.tmp + "/trains/timetable.zip", None)
            for _ in range(200):
                if not m.trainindex.status()["busy"]: break
                _t.sleep(0.05)
            st, d, _, _ = self.call("GET", q, cookie=s)                                   # any signed-in user, not only admins
            self.assertEqual(st, 200); self.assertTrue(d["scheduled"])
            r = d["departures"][0]
            self.assertEqual((r["time"], r["plat"], r["place"], r["est"], r["ds"]), ("10:00", "4", "Leeds", "scheduled", 36000))
            self.assertEqual([c["c"] for c in r["calls"]], ["DEW", "LDS"]); self.assertEqual(r["calls"][-1]["s"], 37800)
            self.assertEqual(self.call("GET", q.replace("14", "19"), cookie=s)[1]["departures"], [])   # Saturday
            self.assertEqual(self.call("GET", "/api/trains/scheduled?crs=HUD&date=nope&from=1", cookie=s)[0], 400)
            self.assertEqual(self.call("GET", q, cookie="")[0], 401)
        finally:
            if keep is None: os.environ.pop("DATA_DIR", None)
            else: os.environ["DATA_DIR"] = keep

    def test_rename_limits_and_delete_data(self):
        p, s, sam = self.make_two()
        self.assertEqual(self.call("POST", f"/api/users/{sam}/rename", {"name": "Alex"}, p)[0], 400)      # taken
        self.assertEqual(self.call("POST", f"/api/users/{sam}/rename", {"name": "Samantha"}, p)[0], 200)
        self.assertEqual(self.call("GET", "/api/state", cookie=s)[0], 200)                                # still signed in
        self.assertEqual(self.call("POST", f"/api/users/{sam}/limits", {"alerts": 0, "commutes": 1}, s)[0], 403)
        self.assertEqual(self.call("POST", f"/api/users/{sam}/limits", {"alerts": 9999}, p)[0], 400)
        v = self.call("POST", f"/api/users/{sam}/limits", {"alerts": 0}, p)[1]
        self.assertEqual([u for u in v["users"] if u["id"] == sam][0]["limits"]["alerts"], 0)
        al = {"stop": "S1", "route": "363", "origin": "S0", "start": 36000, "label": "x", "date": "2026-12-10"}
        self.assertEqual(self.call("POST", "/api/alerts", al, s)[0], 400)                                 # Sam's cap is 0
        d = os.path.join(m.DATA, "users", sam); os.makedirs(d, exist_ok=True); Path(os.path.join(d, "state.json")).write_text("{}")
        self.assertEqual(self.call("DELETE", f"/api/users/{sam}?data=1", None, p)[0], 200)
        self.assertFalse(os.path.exists(d))
        self.assertTrue(any("deleted their data" in x[2] for x in self.call("GET", "/api/users", cookie=p)[1]["audit"]))

    def test_trains_check_is_admin_only_needs_the_key_and_returns_lines(self):
        p, s, sam = self.make_two()
        self.assertEqual(self.call("POST", "/api/keys/trains-check", {}, s)[0], 403)
        with unittest.mock.patch.object(m, "keys_stored", lambda: {}), unittest.mock.patch.dict(m.KEY_ENV, {"rail_ldb": ""}):
            self.assertEqual(self.call("POST", "/api/keys/trains-check", {}, p)[0], 400)
        fake = {"stations_total": 1, "areas": [], "areas_with_stations": 0, "stations_in_areas": 0, "calls": [], "errors": [], "median_secs": None, "max_secs": None, "avg_bytes": None, "shape": None}
        with unittest.mock.patch.object(m, "keys_stored", lambda: {"rail_ldb": "k123456789"}), unittest.mock.patch.object(m.trains, "spike", lambda keys, named, **kw: fake):
            st, v, _, _ = self.call("POST", "/api/keys/trains-check", {}, p)
        self.assertEqual(st, 200); self.assertTrue(v["lines"]); self.assertNotIn("k123456789", json.dumps(v))

    def test_station_endpoints_need_sign_in_and_the_key_and_hide_it(self):
        p, s, sam = self.make_two()
        self.assertEqual(self.call("GET", "/api/trains/stations?s=53.6&w=-1.85&n=53.7&e=-1.7")[0], 401)
        with unittest.mock.patch.object(m, "keys_stored", lambda: {}), unittest.mock.patch.dict(m.KEY_ENV, {"rail_ldb": "", "rail_arr": ""}):
            st, v, _, _ = self.call("GET", "/api/trains/stations?s=53.6&w=-1.85&n=53.7&e=-1.7", cookie=s)
            self.assertEqual((st, v["on"], v["stations"]), (200, False, []))
            self.assertEqual(self.call("GET", "/api/trains/board?crs=HUD", cookie=s)[0], 404)
        seen = {}
        def fake(crs, kd, ka, arrivals=False, **kw): seen.update(crs=crs, kd=kd, arr=arrivals); return 200, {"crs": crs, "departures": []}
        with unittest.mock.patch.object(m, "keys_stored", lambda: {"rail_ldb": "k123456789"}), unittest.mock.patch.object(m.trains, "view", fake):
            st, v, _, _ = self.call("GET", "/api/trains/stations?s=53.6&w=-1.85&n=53.7&e=-1.7", cookie=s)
            self.assertTrue(v["on"]); self.assertIn("HUD", [x["crs"] for x in v["stations"]])
            self.assertEqual(self.call("GET", "/api/trains/stations?s=x", cookie=s)[0], 400)
            st, v, _, _ = self.call("GET", "/api/trains/stations?q=hudders", cookie=s); self.assertIn("HUD", [x["crs"] for x in v["stations"]])
            st, v, _, _ = self.call("GET", "/api/trains/stations?all=1", cookie=s); self.assertGreater(len(v["stations"]), 2000); self.assertEqual(len(v["stations"][0]), 4)
            st, v, _, _ = self.call("GET", "/api/trains/board?crs=HUD&arrivals=1", cookie=s)
        self.assertEqual((st, seen["crs"], seen["arr"]), (200, "HUD", True)); self.assertNotIn("k123456789", json.dumps(v))

    def test_keys_page_and_bods_feed(self):
        p, s, sam = self.make_two()
        self.assertEqual(self.call("GET", "/api/keys", cookie=s)[0], 403)
        self.assertEqual(self.call("POST", "/api/keys", {"os": "abcdefgh1234"}, s)[0], 403)
        st, v, _, _ = self.call("GET", "/api/keys", cookie=p)
        self.assertEqual(st, 200); self.assertNotIn("abcdefgh1234", json.dumps(v))
        self.assertEqual(self.call("POST", "/api/keys", {"os": "bad key!"}, p)[0], 400)
        self.assertEqual(self.call("POST", "/api/keys", {"public_url": "javascript:x"}, p)[0], 400)
        st, v, _, _ = self.call("POST", "/api/keys", {"os": "abcdefgh1234", "public_url": "https://bus.example.com"}, p)
        self.assertEqual((st, v["os"]["from"], v["public_url"]["value"]), (200, "app", "https://bus.example.com"))
        self.assertNotIn("abcdefgh1234", json.dumps(v)); self.assertEqual(m.OSKEY, "abcdefgh1234"); self.assertEqual(m.PUBLIC, "https://bus.example.com")
        self.assertEqual(oct(os.stat(m.KEYS_FILE).st_mode & 0o777), "0o600")
        st, v, _, _ = self.call("POST", "/api/keys", {"os": "", "public_url": ""}, p)
        self.assertEqual(m.OSKEY, ""); self.assertEqual(v["os"]["from"], "")
        self.assertEqual(m.bods_feed({"boundingBox": "-1.8,53.6,-1.7,53.7", "api_key": "x"})[0], 400)
        self.assertEqual(m.bods_feed({})[0], 400); self.assertEqual(m.bods_feed({"lineRef": "a b"})[0], 400)
        self.assertEqual(self.call("GET", "/bods?boundingBox=1,2,3,4")[0], 401)

    def test_watcher_skips_switched_off_accounts(self):
        p, s, sam = self.make_two()
        uid = [u["id"] for u in m.accounts.users() if u["name"] == "Sam"][0]
        self.call("POST", "/api/users/" + uid + "/disabled", {"disabled": True}, p)
        seen = []; m.for_each_account(lambda: seen.append(m.cur_uid()))
        self.assertNotIn(uid, seen); self.assertEqual(len(seen), 1)

    def test_keys_reveal_and_test(self):
        p, s, sam = self.make_two()
        self.call("POST", "/api/keys", {"os": "abcdefgh1234"}, p)
        self.assertEqual(self.call("POST", "/api/keys/reveal", {"k": "os"}, s)[0], 403)
        self.assertEqual(self.call("POST", "/api/keys/test", {"k": "os"}, s)[0], 403)
        st, v, _, _ = self.call("POST", "/api/keys/reveal", {"k": "os"}, p)
        self.assertEqual((st, v["value"]), (200, "abcdefgh1234"))
        self.assertEqual(self.call("POST", "/api/keys/reveal", {"k": "nope"}, p)[0], 400)
        self.assertTrue(any("viewed the os key" in str(x) for x in m.accounts.audit_log()))
        seen = []
        class R:
            def __init__(s, c): s.status = c
            def __enter__(s): return s
            def __exit__(s, *a): pass
        real = m.urllib.request.urlopen
        try:
            for code, ok in ((200, True), (401, False)):
                def fake(req, timeout=0, code=code):
                    seen.append(req.full_url)
                    if code == 200: return R(200)
                    raise m.urllib.error.HTTPError(req.full_url, code, "x", {}, None)
                m.urllib.request.urlopen = fake
                st, v, _, _ = self.call("POST", "/api/keys/test", {"k": "os", "value": "typedkey123"}, p)
                self.assertEqual((st, v["ok"]), (200, ok)); self.assertNotIn("typedkey123", json.dumps(v))
        finally: m.urllib.request.urlopen = real
        self.assertIn("key=typedkey123", seen[0])
        self.assertFalse(self.call("POST", "/api/keys/test", {"k": "bods"}, p)[1]["ok"] and m.KEY == "")

    def test_health_needs_no_sign_in(self):
        self.assertEqual(self.call("GET", "/api/health")[0], 200)
        self.assertEqual(self.call("GET", "/api/state")[0], 401)

    def test_watcher_runs_for_every_account(self):
        _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
        self.call("POST", "/api/users", {"name": "Sam", "password": "another long one"}, p)
        seen = []; m.for_each_account(lambda: seen.append(m.cur_uid()))
        self.assertEqual(len(seen), 2); self.assertEqual(len(set(seen)), 2); self.assertIsNone(m.cur_uid())



    def test_two_factor_sign_in_end_to_end(self):
        _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
        self.call("POST", "/api/users", {"name": "Sam", "password": "another long one"}, p)
        _, _, s, _ = self.call("POST", "/api/auth/login", {"name": "Sam", "password": "another long one"})
        self.assertEqual(self.call("POST", "/api/auth/2fa/begin", {}, s)[0], 400)                                    # no password: refused
        self.assertEqual(self.call("POST", "/api/auth/2fa/begin", {"password": "not it"}, s)[0], 400)
        st, info, _, _ = self.call("POST", "/api/auth/2fa/begin", {"password": "another long one"}, s); self.assertEqual(st, 200)
        code = lambda: m.accounts.totp_at(info["secret"], int(time.time() // 30))
        self.assertEqual(self.call("POST", "/api/auth/2fa/enable", {"code": "000000"}, s)[0], 400)
        st, en, _, _ = self.call("POST", "/api/auth/2fa/enable", {"code": code()}, s)
        self.assertEqual((st, len(en["codes"]), en["user"]["tfa"]), (200, 10, True))
        # signing in now: password alone gives a ticket and no cookie
        st, d, tok, sc = self.call("POST", "/api/auth/login", {"name": "Sam", "password": "another long one"})
        self.assertEqual((st, d.get("need2fa"), tok), (200, True, "")); self.assertNotIn("user", d)
        self.assertEqual(self.call("GET", "/api/state")[0], 401)
        st, d, _, _ = self.call("POST", "/api/auth/login2fa", {"ticket": d["ticket"], "code": "000000"}); self.assertEqual((st, d["again"]), (401, True))
        _, d, _, _ = self.call("POST", "/api/auth/login", {"name": "Sam", "password": "another long one"})
        st, ok, tok, sc = self.call("POST", "/api/auth/login2fa", {"ticket": d["ticket"], "code": en["codes"][0]})
        self.assertEqual(st, 200); self.assertTrue(tok); self.assertEqual(ok["user"]["backup_left"], 9)
        self.assertEqual(self.call("GET", "/api/state", cookie=tok)[0], 200)
        # Alex (no two-factor) is unchanged
        self.assertTrue(self.call("POST", "/api/auth/login", {"name": "Alex", "password": "correct horse"})[2])
        # turning off needs the password and a code; an admin can reset
        self.assertEqual(self.call("POST", "/api/auth/2fa/disable", {"password": "another long one", "code": "000000"}, tok)[0], 400)
        sid = [u for u in self.call("GET", "/api/users", cookie=p)[1]["users"] if u["name"] == "Sam"][0]
        self.assertTrue(sid["tfa"])
        self.assertEqual(self.call("POST", "/api/users/" + sid["id"] + "/tfa-reset", {}, p)[0], 200)
        self.assertTrue(self.call("POST", "/api/auth/login", {"name": "Sam", "password": "another long one"})[2])

    def test_telegram_pushover_and_email_routes(self):
        import providers
        env = {"TELEGRAM_BOT_TOKEN": "123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ_abc12345", "PUSHOVER_APP_TOKEN": "a" * 30, "SMTP_HOST": "smtp.example.com", "SMTP_USER": "u", "SMTP_PASS": "p", "SMTP_FROM": "bus@example.com"}
        sent = []
        def fake_send(name, title, message, link, fields): sent.append((name, title, message, dict(fields))); return True, "sent"
        sam = lambda: next(u for u in m.accounts.users() if u["name"] == "Sam")
        with unittest.mock.patch.dict(os.environ, env), unittest.mock.patch.object(providers, "send", fake_send), unittest.mock.patch.object(providers, "_tg_call", return_value={"result": {"username": "bus_bot"}}):
            _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
            self.call("POST", "/api/users", {"name": "Sam", "password": "another long one"}, p)
            _, _, s, _ = self.call("POST", "/api/auth/login", {"name": "Sam", "password": "another long one"})
            v = self.call("GET", "/api/settings", cookie=s)[1]
            self.assertTrue(all(v["extra"][n]["available"] and not v["extra"][n]["set_up"] for n in providers.NAMES)); self.assertFalse(v["set_up"]["telegram"])
            # Telegram: a one-time link, then the poller saves the chat in Sam's own settings
            st, d, _, _ = self.call("POST", "/api/notify/telegram/link", {}, s); self.assertEqual(st, 200); self.assertTrue(d["link"].startswith("https://t.me/bus_bot?start="))
            uid = providers.tg_claim(d["link"].split("=")[1]); self.assertEqual(uid, sam()["id"])
            m.tg_connected(uid, "4242", "Sam")
            v = self.call("GET", "/api/settings", cookie=s)[1]; self.assertTrue(v["set_up"]["telegram"]); self.assertEqual(v["extra"]["telegram"]["as"], "Sam")
            self.assertFalse(self.call("GET", "/api/settings", cookie=p)[1]["set_up"]["telegram"])   # Alex's own settings are untouched
            # Pushover: a bad key is refused, a good one kept (and never sent back)
            self.assertEqual(self.call("POST", "/api/notify/pushover", {"user": "bad"}, s)[0], 400)
            v = self.call("POST", "/api/notify/pushover", {"user": "u" * 30}, s)[1]; self.assertTrue(v["set_up"]["pushover"]); self.assertNotIn("u" * 30, json.dumps(v))
            # Email: the address is used only after the code that was mailed to it is typed back
            self.assertEqual(self.call("POST", "/api/notify/email/begin", {"email": "nonsense"}, s)[0], 400)
            self.assertEqual(self.call("POST", "/api/notify/email/begin", {"email": "sam@example.com"}, s)[0], 200)
            code = [x for x in sent if x[1] == "Bus tracker code"][-1][2].split("Your code is ")[1][:6]
            self.assertFalse(self.call("GET", "/api/settings", cookie=s)[1]["set_up"]["email"])
            self.assertEqual(self.call("POST", "/api/notify/email/verify", {"code": "000000" if code != "000000" else "111111"}, s)[0], 400)
            self.assertTrue(self.call("POST", "/api/notify/email/verify", {"code": code}, s)[1]["set_up"]["email"])
            # an alert now reaches all three; switching one off stops that one only
            sent.clear()
            with m.as_user(sam()): m.notify("Leave now", "The 384 is due", None, 8, 4)
            self.assertEqual(sorted(x[0] for x in sent), ["email", "pushover", "telegram"]); self.assertEqual([x for x in sent if x[0] == "telegram"][0][3], {"chat": "4242"})
            self.assertEqual(self.call("POST", "/api/settings", {"send": {"email": False}}, s)[0], 200); sent.clear()
            with m.as_user(sam()): m.notify("Leave now", "x", None, 8, 4)
            self.assertEqual(sorted(x[0] for x in sent), ["pushover", "telegram"])
            # the test button and forgetting
            st, r, _, _ = self.call("POST", "/api/notify/test", {"channel": "telegram"}, s); self.assertEqual((st, r["ok"]), (200, True))
            self.assertFalse(self.call("POST", "/api/notify/forget", {"channel": "telegram"}, s)[1]["set_up"]["telegram"])
            self.assertFalse(self.call("POST", "/api/notify/test", {"channel": "telegram"}, s)[1]["ok"])
        with unittest.mock.patch.dict(os.environ, {"TELEGRAM_BOT_TOKEN": ""}):   # the owner has not set Telegram up
            self.assertEqual(self.call("POST", "/api/notify/telegram/link", {}, s)[0], 400)

    def test_telegram_bot_token_on_the_keys_page(self):
        import providers
        tok = "123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ_abc12345"
        with unittest.mock.patch.dict(os.environ, {"TELEGRAM_BOT_TOKEN": ""}):
            keep = (providers.TOKENS.copy(), dict(m.KEY_ENV)); m.KEY_ENV["telegram"] = ""
            try:
                _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
                self.assertFalse(providers.available("telegram")); self.assertFalse(self.call("GET", "/api/keys", cookie=p)[1]["telegram"]["set"])
                self.assertEqual(self.call("POST", "/api/keys", {"telegram": "not a token"}, p)[0], 400)
                st, v, _, _ = self.call("POST", "/api/keys", {"telegram": tok}, p); self.assertEqual(st, 200)
                self.assertEqual(v["telegram"], {"set": True, "from": "app"}); self.assertNotIn(tok, json.dumps(v))
                self.assertTrue(providers.available("telegram"))   # used straight away
                with unittest.mock.patch.object(m.urllib.request, "urlopen") as uo:
                    uo.return_value.__enter__.return_value.status = 200
                    self.assertTrue(self.call("POST", "/api/keys/test", {"k": "telegram", "value": ""}, p)[1]["ok"])
                    self.assertIn("/bot" + tok + "/getMe", uo.call_args.args[0].full_url)
                self.assertEqual(self.call("POST", "/api/keys", {"telegram": ""}, p)[0], 200); self.assertFalse(providers.available("telegram"))
                # Pushover and the mail account too: checked, used straight away, secrets not shown back
                with unittest.mock.patch.dict(os.environ, {"PUSHOVER_APP_TOKEN": "", "SMTP_HOST": "", "SMTP_USER": "", "SMTP_PASS": "", "SMTP_FROM": "", "SMTP_PORT": ""}):
                    self.assertEqual(self.call("POST", "/api/keys", {"pushover": "short"}, p)[0], 400)
                    self.assertEqual(self.call("POST", "/api/keys", {"smtp_port": "99999"}, p)[0], 400)
                    self.assertEqual(self.call("POST", "/api/keys", {"smtp_from": "not-an-address"}, p)[0], 400)
                    self.assertEqual(self.call("POST", "/api/keys", {"smtp_host": "smtp.example.com/x"}, p)[0], 400)
                    self.assertFalse(providers.available("pushover")); self.assertFalse(providers.available("email"))
                    st, v, _, _ = self.call("POST", "/api/keys", {"pushover": "p" * 30, "smtp_host": "smtp.example.com", "smtp_port": "465", "smtp_user": "bus@example.com", "smtp_pass": "app pass word", "smtp_from": "bus@example.com"}, p)
                    self.assertEqual(st, 200); self.assertTrue(providers.available("pushover")); self.assertTrue(providers.available("email"))
                    self.assertEqual(v["smtp_host"]["value"], "smtp.example.com"); self.assertEqual(v["smtp_pass"], {"set": True, "from": "app"}); self.assertNotIn("app pass word", json.dumps(v)); self.assertNotIn("p" * 30, json.dumps(v))
                    self.assertIn("mode=ssl", providers.build_url("email", {"to": "me@example.com"}))
                    with unittest.mock.patch("smtplib.SMTP_SSL") as ss:   # Test logs in (nothing is sent)
                        self.assertTrue(self.call("POST", "/api/keys/test", {"k": "smtp_host"}, p)[1]["ok"]); ss.return_value.login.assert_called_with("bus@example.com", "app pass word")
                    self.call("POST", "/api/keys", {k: "" for k in ("pushover", "smtp_host", "smtp_port", "smtp_user", "smtp_pass", "smtp_from")}, p)
                    self.assertFalse(providers.available("pushover")); self.assertFalse(providers.available("email"))
            finally:
                providers.TOKENS.clear(); providers.TOKENS.update(keep[0]); m.KEY_ENV.update(keep[1])

    def raw_get(self, path, cookie=""):
        c = http.client.HTTPConnection("127.0.0.1", self.port); c.request("GET", path, headers={"Cookie": "bt_sess=" + cookie} if cookie else {})
        r = c.getresponse(); return r.status, r.read()

    def bods_stub(self):
        """A fake BODS and a key, so the live-bus route can be called through the real guard; returns how many real calls were made."""
        calls = []; reads = []; body = [b"<xml/>"]; self.reads, self.body = reads, body
        class R:
            def __enter__(s): return s
            def __exit__(s, *a): return False
            def read(s, n=-1): reads.append(n); b = body[0]; return b if n < 0 else b[:n]
        def fake(req, timeout=0):
            calls.append(req.full_url)
            if body[0] is None: raise OSError("down")
            return R()
        for obj, name, val in ((m, "KEY", "testkey"), (m.urllib.request, "urlopen", fake), (m, "BODS_CACHE_MAX", m.BODS_CACHE_MAX), (m, "BODS_CALLS_MAX", m.BODS_CALLS_MAX), (m, "BODS_USER_MAX", m.BODS_USER_MAX), (m, "BODS_READ_MAX", m.BODS_READ_MAX), (m, "BODS_SLOTS", m.BODS_SLOTS)):
            patcher = unittest.mock.patch.object(obj, name, val); patcher.start(); self.addCleanup(patcher.stop)
        m.BODS_CACHE.clear(); m.BODS_CALLS.clear(); m._DEMO_USED.clear()
        self.addCleanup(m.BODS_CACHE.clear); self.addCleanup(m.BODS_CALLS.clear); self.addCleanup(m._DEMO_USED.clear)
        return calls

    def test_bods_box_must_be_a_sensible_area(self):
        self.assertEqual(m.bods_box("-1.80000,53.60000,-1.70000,53.70000"), "-1.8000,53.6000,-1.7000,53.7000")
        for bad in ("", "1,2,3", "a,b,c,d", "-1.8,53.7,-1.7,53.6", "-1.7,53.6,-1.8,53.7", "-1.8,53.6,-1.8,53.7",            # empty, wrong count, not numbers, upside down, no width
                    "-1.8,53.6,-1.2,53.7", "-1.8,53.0,-1.7,54.0",                                                           # wider or taller than 0.5 degrees
                    "10,53.6,10.1,53.7", "-1.8,10,-1.7,10.1", "-1.8,-53.7,-1.7,-53.6",                                       # outside Great Britain
                    "nan,53.6,-1.7,53.7", "inf,53.6,-1.7,53.7", "-1.8,53.6,-1.7,53.7,9", "1e3,53.6,-1.7,53.7"):
            self.assertIsNone(m.bods_box(bad), bad)
        self.assertEqual(m.bods_feed({"boundingBox": "-1.8,53.0,-1.7,54.0"})[0], 400)

    def test_bods_goes_through_the_demo_rules_and_has_hard_limits(self):
        calls = self.bods_stub(); p, s, sam = self.make_two()
        box = "/bods?boundingBox=-1.80000,53.60000,-1.70000,53.70000"
        self.assertEqual(self.raw_get(box)[0], 401)                                         # not signed in
        self.assertEqual(self.raw_get(box, s)[0], 200)                                      # an ordinary account
        self.assertEqual(self.raw_get("/bods?boundingBox=-1.8,53.0,-1.7,54.0", s)[0], 400)   # too big an area
        self.call("POST", "/api/users/config", {"demo": True}, p); tok = self.call("POST", "/api/auth/demo", {})[2]
        m.BODS_CACHE.clear()
        self.assertEqual(self.raw_get(box, tok)[0], 200)                                    # the demo may see live buses ...
        self.assertEqual(len(m._DEMO_USED.get("/bods", [])), 1)                             # ... and the real call counts against the demo's hourly share
        self.assertEqual(self.raw_get(box, tok)[0], 200); self.assertEqual(len(m._DEMO_USED["/bods"]), 1)   # a cached answer costs nothing
        self.assertEqual(self.raw_get("/bods?boundingBox=-1.8,53.0,-1.7,54.0", tok)[0], 400); self.assertEqual(len(m._DEMO_USED["/bods"]), 1)   # nor does a refused request
        m._DEMO_USED["/bods"] = [time.time()] * m.DEMO_CAP["/bods"]; m.BODS_CACHE.clear()
        n = len(calls); self.assertEqual(self.raw_get(box, tok)[0], 429); self.assertEqual(len(calls), n)   # used up: refused before any BODS call
        self.assertEqual(self.raw_get(box, s)[0], 200)                                      # other accounts are not held back by the demo's limit
        m.DEMO_GET = tuple(x for x in m.DEMO_GET if x != "/bods"); m._DEMO_USED.clear()
        try: self.assertEqual(self.raw_get(box, tok)[0], 403)                               # the allow-list is what decides, through the real guard
        finally: m.DEMO_GET = ("/bods",) + m.DEMO_GET

    def test_bods_cache_has_a_hard_cap_and_calls_are_rate_limited(self):
        calls = self.bods_stub(); m.BODS_CACHE_MAX = 5; m.BODS_CALLS_MAX = 1000; m.BODS_USER_MAX = 1000
        for i in range(40):                                                                  # 40 different areas, all fresh: the cache must not grow past its cap
            lat = 53.0 + i * 0.01; self.assertEqual(m.bods_feed({"boundingBox": "-1.8,%.2f,-1.7,%.2f" % (lat, lat + 0.1)})[0], 200)
        self.assertLessEqual(len(m.BODS_CACHE), 5); self.assertEqual(len(calls), 40)
        m.BODS_CACHE.clear(); m.BODS_CALLS.clear(); m.BODS_USER_CALLS.clear(); calls.clear(); m.BODS_CALLS_MAX = 3
        for i in range(3): self.assertEqual(m.bods_feed({"lineRef": "L%d" % i})[0], 200)
        self.assertEqual(m.bods_feed({"lineRef": "L9"})[0], 429)                             # a fourth real call within the minute is refused ...
        self.assertEqual(len(calls), 3)
        m.BODS_CACHE[("", "L0")] = (time.time() - 30, b"<old/>")                              # ... unless an answer under two minutes old exists
        self.assertEqual(m.bods_feed({"lineRef": "L0"}), (200, b"<old/>"))
        self.assertEqual(len(calls), 3)
        m.BODS_CACHE.clear(); m.BODS_CALLS.clear(); m.BODS_USER_CALLS.clear(); calls.clear(); m.BODS_CALLS_MAX = 1000; m.BODS_USER_MAX = 2
        for i in range(2): self.assertEqual(m.bods_feed({"lineRef": "U%d" % i}, "alex")[0], 200)
        self.assertEqual(m.bods_feed({"lineRef": "U9"}, "alex")[0], 429)                      # one account cannot use up everyone's share ...
        self.assertEqual(m.bods_feed({"lineRef": "U9"}, "sam")[0], 200)                       # ... another still gets through
        with unittest.mock.patch.object(m, "BODS_BODY_MAX", 3):                               # a very large answer is passed on but not kept
            self.assertEqual(m.bods_feed({"lineRef": "BIG"}, "sam"), (200, b"<xml/>")); self.assertNotIn(("", "BIG"), m.BODS_CACHE)
        m.BODS_USER_CALLS.clear()

    def test_bods_answer_read_is_bounded_and_calls_in_flight_are_limited(self):
        calls = self.bods_stub(); m.BODS_READ_MAX = 10; m.BODS_SLOTS = threading.BoundedSemaphore(2)
        self.body[0] = b"x" * 50
        self.assertEqual(m.bods_feed({"lineRef": "BIG"}, "a")[0], 502)                       # an oversized answer is refused ...
        self.assertEqual(self.reads, [11])                                                    # ... after reading at most one byte past the limit, never all of it
        m.BODS_CACHE[("", "BIG")] = (time.time() - 30, b"<old/>")
        self.assertEqual(m.bods_feed({"lineRef": "BIG"}, "a"), (200, b"<old/>"))             # a recent answer is served instead of an error
        self.body[0] = b"<ok/>"; self.assertEqual(m.bods_feed({"lineRef": "OK"}, "a"), (200, b"<ok/>"))
        for _ in range(2): self.assertTrue(m.BODS_SLOTS.acquire(blocking=False))             # the slots are free again after success and after refusal
        for _ in range(2): m.BODS_SLOTS.release()
        self.body[0] = None; self.assertEqual(m.bods_feed({"lineRef": "DOWN"}, "a")[0], 502)   # ... and after a failed call
        for _ in range(2): self.assertTrue(m.BODS_SLOTS.acquire(blocking=False))
        n = len(calls)                                                                        # both slots busy: no new call, a recent answer or 429
        self.assertEqual(m.bods_feed({"lineRef": "NEW"}, "a")[0], 429)
        m.BODS_CACHE[("", "NEW")] = (time.time() - 30, b"<recent/>")
        self.assertEqual(m.bods_feed({"lineRef": "NEW"}, "a"), (200, b"<recent/>")); self.assertEqual(len(calls), n)
        for _ in range(2): m.BODS_SLOTS.release()
        self.assertEqual(m.bods_feed({"lineRef": "L2"}, "a", charge=lambda: False)[0], 429)   # a demo share that is spent also gives the slot back
        for _ in range(2): self.assertTrue(m.BODS_SLOTS.acquire(blocking=False))
        for _ in range(2): m.BODS_SLOTS.release()

    def test_notification_addresses_on_a_private_network_are_for_admins_only(self):
        import test_safeurl
        p, s, sam = self.make_two(); srv = test_safeurl.serve(); self.addCleanup(srv.server_close); self.addCleanup(srv.shutdown)
        priv = "http://127.0.0.1:%d" % srv.server_address[1]
        for ch, body in (("gotify", {"url": priv}), ("ntfy", {"url": "http://169.254.169.254/x"})):
            st, v, _, _ = self.call("POST", "/api/settings", {"conn": {ch: body}}, s)
            self.assertEqual(st, 400, ch); self.assertIn("private network" if ch == "gotify" else "not usable", v["error"])   # an ordinary account is told why
        self.assertEqual(self.call("POST", "/api/settings", {"conn": {"gotify": {"url": "http://1.1.1.1:8080"}}}, s)[0], 200)   # a public address is fine
        self.assertEqual(self.call("POST", "/api/settings", {"conn": {"gotify": {"url": priv, "token": "tok"}}}, p)[0], 200)      # an admin may use the home network ...
        self.assertEqual(self.call("POST", "/api/settings", {"conn": {"ntfy": {"url": "http://169.254.169.254/x"}}}, p)[0], 400)  # ... but never the metadata address
        users = {u["name"]: u for u in m.accounts.users()}
        with m.as_user(users["Sam"]):                                                      # an address stored before this rule, or by another route, is still refused when sending
            m.SECRETS["gotify_url"] = priv; m.SECRETS["gotify_token"] = "t"
            self.assertFalse(m.gotify_send("t", "x", None, 5))
        self.assertEqual(srv.hits, []); self.assertIn("private network", m.NOTIFY_LOG[-1][4])
        with m.as_user(users["Alex"]):
            m.SECRETS["gotify_url"] = priv; m.SECRETS["gotify_token"] = "t"
            self.assertTrue(m.gotify_send("t", "x", None, 5))
        self.assertEqual(srv.hits, ["/message"])


    def test_each_accounts_saved_files_are_private_to_the_server_user(self):
        _, _, p, _ = self.call("POST", "/api/auth/setup", {"name": "Alex", "password": "correct horse"})
        self.assertEqual(self.call("POST", "/api/users", {"name": "Sam", "password": "another long one"}, p)[0], 200)
        st, _, s, _ = self.call("POST", "/api/auth/login", {"name": "Sam", "password": "another long one"}); self.assertEqual(st, 200)
        sam = [u for u in m.accounts.users() if u["name"] == "Sam"][0]["id"]; d = os.path.join(m.DATA, "users", sam)
        os.makedirs(d, mode=0o755, exist_ok=True); os.chmod(d, 0o755); os.chmod(os.path.join(m.DATA, "users"), 0o755)   # as an older version left them
        with open(os.path.join(d, "state.json"), "w") as f: f.write("{}")
        os.chmod(os.path.join(d, "state.json"), 0o644)
        self.assertEqual(self.call("POST", "/api/settings", {"send": {"gotify": False}}, s)[0], 200)
        self.call("PUT", "/api/favs", {"favs": []}, s)
        mode = lambda x: os.stat(x).st_mode & 0o777
        self.assertEqual(mode(d), 0o700); self.assertEqual(mode(os.path.join(m.DATA, "users")), 0o700)
        for f in os.listdir(d): self.assertEqual(mode(os.path.join(d, f)), 0o600, f)
        self.assertIn("state.json", os.listdir(d))


class WalkCacheSave(unittest.TestCase):
    """The walk cache is saved outside the shared lock and not more often than every few seconds."""
    def setUp(self):
        self.keep = (m.WALK_FILE, m.WALK_SAVE_EVERY, dict(m.WALK_CACHE)); self.tmp = tempfile.mkdtemp()
        m.WALK_FILE = self.tmp + "/walk-cache.json"; m._WALK_SAVE.update(last=0.0, timer=None)

    def tearDown(self):
        t = m._WALK_SAVE["timer"]
        if t: t.cancel()
        m._WALK_SAVE.update(last=0.0, timer=None)
        m.WALK_FILE, m.WALK_SAVE_EVERY = self.keep[0], self.keep[1]; m.WALK_CACHE.clear(); m.WALK_CACHE.update(self.keep[2])

    def test_save_does_not_hold_the_lock_and_includes_new_entries(self):
        m.WALK_CACHE["v3:test"] = {"dist": 1}
        seen = []
        real = m.json.dump
        def spy(obj, f, *a, **k):
            seen.append(m.LOCK._is_owned()); return real(obj, f, *a, **k)
        with unittest.mock.patch.object(m.json, "dump", spy):
            m._walk_save_now()
        self.assertEqual(seen, [False])   # the file was written with the lock released
        with open(m.WALK_FILE) as f:
            self.assertEqual(json.load(f)["v3:test"], {"dist": 1})

    def test_a_burst_of_misses_schedules_one_save(self):
        m.WALK_SAVE_EVERY = 60.0; m._WALK_SAVE["last"] = time.time()
        m._walk_save_soon(); first = m._WALK_SAVE["timer"]; m._walk_save_soon()
        self.assertIsNotNone(first); self.assertIs(m._WALK_SAVE["timer"], first)   # the second miss reuses the scheduled save


if __name__ == "__main__":
    unittest.main()
