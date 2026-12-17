"""Web push (webpush.py and its use in server.py): what a subscription may be, how the list is kept, sending, and the order of routes.
The send itself is faked here (CI has no pywebpush); the real-library test below only runs where pywebpush is installed (the image, a dev machine)."""
import base64, importlib.util, json, os, sys, tempfile, threading, unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
TMP = tempfile.mkdtemp()
os.environ.setdefault("BODS_API_KEY", "x"); os.environ.setdefault("DATA_DIR", os.path.join(TMP, "data")); os.environ.setdefault("TIMETABLE", os.path.join(TMP, "timetable.json"))
import webpush as w
import server as m  # noqa: E402

EP = "https://fcm.googleapis.com/fcm/send/abc123"
SUB = {"endpoint": EP, "keys": {"p256dh": "B" + "a" * 86, "auth": "b" * 22}}


class Checks(unittest.TestCase):
    def test_only_known_push_services_are_accepted(self):
        for ok in (EP, "https://updates.push.services.mozilla.com/wpush/v2/xyz", "https://web.push.apple.com/Q123", "https://wns2-par02p.notify.windows.com/w/?token=x"):
            self.assertEqual(w.clean_endpoint(ok), ok)
        for bad in ("http://fcm.googleapis.com/x", "https://evil.example.com/x", "https://fcm.googleapis.com.evil.com/x", "https://127.0.0.1/x", "https://user:pw@fcm.googleapis.com/x",
                    "https://fcm.googleapis.com:8443/x", "javascript:alert(1)", "", "https://" + "a" * 700 + ".googleapis.com/"):
            with self.assertRaises(ValueError): w.clean_endpoint(bad)

    def test_subscription_must_have_both_keys(self):
        self.assertEqual(w.clean_sub(SUB)["endpoint"], EP)
        for bad in ({}, {"endpoint": EP}, {"endpoint": EP, "keys": {"p256dh": "x", "auth": "y"}}, {"endpoint": EP, "keys": {"p256dh": "B" + "a" * 86, "auth": "bad key!"}}, "text"):
            with self.assertRaises(ValueError): w.clean_sub(bad)

    def test_devices_are_added_replaced_capped_and_dropped(self):
        raw = ""
        s = w.clean_sub(SUB)
        raw = w.add(raw, s, "Pixel"); raw = w.add(raw, s, "Pixel again")
        self.assertEqual([d["label"] for d in w.devices(raw)], ["Pixel again"])
        for i in range(12): raw = w.add(raw, {**s, "endpoint": EP + str(i)}, "d" + str(i))
        self.assertEqual(len(w.load(raw)), w.MAX_DEVICES)
        one = w.devices(raw)[-1]["id"]; raw = w.drop(raw, one)
        self.assertNotIn(one, [d["id"] for d in w.devices(raw)])
        self.assertNotIn(EP, json.dumps(w.devices(raw)))   # the page only ever gets a short id and a label

    def test_garbage_in_the_file_is_ignored(self):
        self.assertEqual(w.load("not json"), []); self.assertEqual(w.load('{"a":1}'), []); self.assertEqual(w.load('[1, {"x":2}]'), [])


class Sending(unittest.TestCase):
    def setUp(self):
        self.keep = (m.SECRETS_FILE, dict(m.SECRETS), m.DATA)
        self.tmp = tempfile.mkdtemp(); m.DATA = self.tmp; m.SECRETS_FILE = self.tmp + "/secrets.json"; m.SECRETS.clear()
        w._KEYS.clear(); m.providers._SENT.clear()
        p = mock.patch.object(w, "lib_ok", return_value=True); p.start(); self.addCleanup(p.stop)

    def tearDown(self):
        m.SECRETS_FILE, sec, m.DATA = self.keep; m.SECRETS.clear(); m.SECRETS.update(sec); m.NOTIFY_LOG.clear(); m.jlog_save("notify", m.NOTIFY_LOG)

    def subscribe(self, *eps):
        raw = ""
        for e in eps: raw = w.add(raw, w.clean_sub({**SUB, "endpoint": e}), "d")
        m.SECRETS["push_subs"] = raw; m._save_secrets()

    def test_survives_a_restart(self):
        self.subscribe(EP)
        m.SECRETS.clear(); m.SECRETS.update(m._load_secrets())
        self.assertTrue(m.push_set_up())

    def test_sends_to_every_device_and_forgets_dead_ones(self):
        gone_ep = "https://fcm.googleapis.com/fcm/send/gone"
        self.subscribe(EP, gone_ep); sent = []
        class Gone(Exception): response = mock.Mock(status_code=410)
        def fake(sub, data, vapid, ttl):
            if sub["endpoint"] == gone_ep: raise Gone()
            sent.append(json.loads(data))
        with mock.patch.object(w, "keys", return_value=(object(), "k")), mock.patch.object(w, "_call", fake):
            self.assertTrue(m.push_one("Leave now", "Bus 363", "https://x/y"))
        self.assertEqual(sent[0]["title"], "Leave now"); self.assertEqual(sent[0]["url"], "https://x/y")
        self.assertEqual([s["endpoint"] for s in w.load(m.SECRETS["push_subs"])], [EP])
        self.assertTrue(m.NOTIFY_LOG[-1][1] == "push" and m.NOTIFY_LOG[-1][2])

    def test_a_failing_service_is_reported_not_raised(self):
        self.subscribe(EP)
        with mock.patch.object(w, "keys", return_value=(object(), "k")), mock.patch.object(w, "_call", side_effect=RuntimeError("down")):
            self.assertFalse(m.push_one("t", "m", None))
        self.assertFalse(m.NOTIFY_LOG[-1][2]); self.assertEqual(m.NOTIFY_LOG[-1][1], "push")

    def test_no_device_means_not_ready(self):
        self.assertFalse(m.route_ready("push")); self.assertNotIn("push", m.ready_routes())
        self.subscribe(EP); self.assertTrue(m.route_ready("push"))
        m.STATE.setdefault("settings", {}).setdefault("send", {})["push"] = False
        try: self.assertFalse(m.route_ready("push"))
        finally: m.STATE["settings"]["send"].pop("push")

    def test_push_can_be_the_first_choice_with_backups_after_it(self):
        self.subscribe(EP); m.SECRETS["tg_chat"] = "12345"
        with mock.patch.object(m, "extra_set_up", lambda n: n == "telegram"), mock.patch.object(m, "gurl", lambda: ""), mock.patch.object(m, "nurl", lambda: ""):
            m.STATE.setdefault("settings", {})["mode"] = "push"
            try: self.assertEqual(m.send_order(), ["push", "telegram"])
            finally: m.STATE["settings"].pop("mode")

    def test_settings_view_lists_devices_without_addresses(self):
        self.subscribe(EP); v = m.settings_view()
        self.assertTrue(v["set_up"]["push"]); self.assertTrue(v["send"]["push"])
        self.assertEqual(len(v["extra"]["push"]["devices"]), 1); self.assertNotIn("fcm.googleapis", json.dumps(v))


@unittest.skipUnless(importlib.util.find_spec("pywebpush") and importlib.util.find_spec("http_ece"), "the real pywebpush is only installed in the image (deploy/api/requirements.txt), not in the CI test job")
class RealLibrary(unittest.TestCase):
    def test_message_is_encrypted_signed_and_readable_by_the_device(self):
        import http_ece
        from cryptography.hazmat.primitives import serialization as S
        from cryptography.hazmat.primitives.asymmetric import ec
        got = {}
        class H(BaseHTTPRequestHandler):
            def do_POST(s): got["body"] = s.rfile.read(int(s.headers["Content-Length"])); got["auth"] = s.headers.get("Authorization"); s.send_response(201); s.end_headers()
            def log_message(*a): pass
        srv = HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start(); self.addCleanup(srv.shutdown)
        priv = ec.generate_private_key(ec.SECP256R1()); pub = priv.public_key().public_bytes(S.Encoding.X962, S.PublicFormat.UncompressedPoint); auth = os.urandom(16)
        b = lambda x: base64.urlsafe_b64encode(x).rstrip(b"=").decode()
        raw = json.dumps([{"endpoint": f"http://127.0.0.1:{srv.server_port}/x", "p256dh": b(pub), "auth": b(auth)}])
        with mock.patch.object(w, "clean_endpoint", lambda e: e):   # the fake push service is plain http on this machine
            ok, gone, why = w.send(tempfile.mkdtemp(), raw, "Leave now", "Bus 363 in 3 min", "https://x/y")
        self.assertEqual((ok, gone), (1, []))
        self.assertTrue(got["auth"].startswith("vapid t="))
        self.assertEqual(json.loads(http_ece.decrypt(got["body"], private_key=priv, auth_secret=auth))["body"], "Bus 363 in 3 min")


if __name__ == "__main__":
    unittest.main()
