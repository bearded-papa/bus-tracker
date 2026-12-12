"""/api/pois over HTTP through the sign-in check (the route, not just the function): saved places, and a crash inside it must still answer with JSON."""
import http.client, json, tempfile, threading, unittest
from http.server import ThreadingHTTPServer

import test_alerts as ta
import places as pl
import test_pois as tp

m = ta.m
REAL_SAVE = m.save_state


class PoisHttp(unittest.TestCase):
    def setUp(self):
        self.keep = (m.DATA, m.STATE_FILE, m.SECRETS_FILE, m.accounts.DATA, m.save_state)
        self.tmp = tempfile.mkdtemp()
        m.DATA = m.accounts.DATA = self.tmp; m.STATE_FILE = self.tmp + "/state.json"; m.SECRETS_FILE = self.tmp + "/secrets.json"
        m.save_state = REAL_SAVE
        m._USTATES.clear(); m._USECRETS.clear(); m.accounts._FAILS.clear()
        m._DEFAULT_STATE.clear(); m._DEFAULT_STATE.update(m.load_state(self.tmp + "/none.json"))
        self.on = m.OSM_ON; m.OSM_ON = True; self.pdata = pl.DATA; pl.DATA = self.tmp
        pl._STORE.update(mt=None, made=0, slugs={}, items=[], lats=[]); tp.store()
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), m.H); self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        c = http.client.HTTPConnection("127.0.0.1", self.port)
        c.request("POST", "/api/auth/setup", json.dumps({"name": "Paul", "password": "correct horse"}), {"Content-Type": "application/json"})
        r = c.getresponse(); r.read(); self.tok = (r.getheader("Set-Cookie") or "").split(";")[0].split("=", 1)[1]

    def tearDown(self):
        self.srv.shutdown(); self.srv.server_close(); m.OSM_ON = self.on; pl.DATA = self.pdata; pl._STORE.update(mt=None, made=0, slugs={}, items=[], lats=[])
        m.DATA, m.STATE_FILE, m.SECRETS_FILE, m.accounts.DATA, m.save_state = self.keep
        m._USTATES.clear(); m._USECRETS.clear()

    def get(self, path):
        c = http.client.HTTPConnection("127.0.0.1", self.port)
        c.request("GET", path, headers={"Cookie": "bt_sess=" + self.tok}); r = c.getresponse()
        return r.status, json.loads(r.read() or b"{}")

    def test_pois_over_http(self):
        st, body = self.get("/api/pois?s=53.64&w=-1.80&n=53.66&e=-1.76&k=ci,sh,st")
        self.assertEqual(st, 200); self.assertEqual(len(body["items"]), 3); self.assertEqual(body["src"], "saved")

    def test_a_missing_box_is_a_400_not_a_dropped_connection(self):
        self.assertEqual(self.get("/api/pois?k=ci")[0], 400)

    def test_a_crash_inside_answers_json(self):
        real = m.pois
        m.pois = lambda *a: 1 / 0
        try: st, body = self.get("/api/pois?s=53.64&w=-1.80&n=53.66&e=-1.76&k=ci")
        finally: m.pois = real
        self.assertEqual(st, 500); self.assertIn("ZeroDivisionError", body["error"])


if __name__ == "__main__":
    unittest.main()
