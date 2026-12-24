"""Telegram, Pushover and email alert routes (providers.py): checks on what is typed, the Apprise address, one-time codes, hourly caps."""
import importlib.util, os, sys, types, unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import providers as p

TOKEN = "123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ_abc12345"
ENV = {"TELEGRAM_BOT_TOKEN": TOKEN, "PUSHOVER_APP_TOKEN": "a" * 30, "SMTP_HOST": "smtp.example.com", "SMTP_PORT": "587", "SMTP_USER": "bus@example.com", "SMTP_PASS": "p@ss word", "SMTP_FROM": "bus@example.com"}
KEY = "u" * 30


class Base(unittest.TestCase):
    def setUp(self):
        self.env = mock.patch.dict(os.environ, ENV); self.env.start(); self.addCleanup(self.env.stop)
        for d in (p._TG, p._EMAIL, p._SENT): d.clear()
        p._BOT.update(name="", at=0)


class Checks(Base):
    def test_what_people_type(self):
        self.assertEqual(p.clean_email(" me@example.co.uk "), "me@example.co.uk")
        for bad in ("", "me", "me@", "a b@example.com", "me@example", "me@@example.com", "me..x@example.com", "me@example.com\nBcc: x@y.com", "x" * 250 + "@example.com"): self.assertEqual(p.clean_email(bad), "", bad)
        self.assertEqual(p.clean_pushover_user(KEY), KEY); self.assertEqual(p.clean_pushover_user(KEY + "x"), ""); self.assertEqual(p.clean_pushover_user("a/b" + "c" * 27), "")
        self.assertEqual(p.clean_chat("-1001234"), "-1001234"); self.assertEqual(p.clean_chat("12;rm"), "")

    def test_owner_set_up(self):
        self.assertTrue(all(p.available(n) for n in p.NAMES))
        with mock.patch.dict(os.environ, {"TELEGRAM_BOT_TOKEN": "nope", "SMTP_PASS": "", "PUSHOVER_APP_TOKEN": ""}):
            self.assertFalse(any(p.available(n) for n in p.NAMES))

    def test_addresses_are_built_from_fixed_schemes(self):
        self.assertTrue(p.build_url("telegram", {"chat": "42"}).startswith("tgram://" + TOKEN + "/42?"))
        self.assertEqual(p.build_url("telegram", {"chat": "json://evil"}), "")
        self.assertTrue(p.build_url("pushover", {"user": KEY}).startswith("pover://" + KEY + "@" + "a" * 30))
        e = p.build_url("email", {"to": "me@example.com"})
        self.assertTrue(e.startswith("mailtos://bus%40example.com:p%40ss%20word@smtp.example.com:587?") and "to=me%40example.com" in e and "mode=starttls" in e)
        with mock.patch.dict(os.environ, {"SMTP_PORT": "465"}): self.assertIn("mode=ssl", p.build_url("email", {"to": "me@example.com"}))
        # a person cannot choose the mail server or add recipients through the address
        self.assertEqual(p.build_url("email", {"to": "me@example.com&to=x@y.com\nBcc: z@z.com"}), "")
        self.assertEqual(p.build_url("email", {"host": "evil.example", "to": ""}), "")

    @unittest.skipUnless(importlib.util.find_spec("apprise"), "the real Apprise is only installed in the image (deploy/api/requirements.txt), not in the CI test job")
    def test_apprise_accepts_every_address(self):
        import apprise
        for n, f in (("telegram", {"chat": "42"}), ("pushover", {"user": KEY}), ("email", {"to": "me@example.com"})):
            self.assertTrue(apprise.Apprise().add(p.build_url(n, f)), n)

    def test_send_goes_through_apprise_and_hides_secrets(self):
        apprise = types.ModuleType("apprise")   # a stand-in, so this runs where the real one is not installed
        class Apprise:
            def add(self, url): return bool(url)
            def notify(self, title="", body=""): return True
        apprise.Apprise = Apprise
        patch = mock.patch.dict(sys.modules, {"apprise": apprise}); patch.start(); self.addCleanup(patch.stop)
        with mock.patch.object(Apprise, "notify", return_value=True) as nt:
            self.assertEqual(p.send("telegram", "Leave now", "The 384 is due", "https://x.example/t", {"chat": "42"}), (True, "sent"))
            self.assertEqual(nt.call_args.kwargs["title"], "Leave now"); self.assertIn("https://x.example/t", nt.call_args.kwargs["body"])
        self.assertEqual(p.send("pushover", "t", "m", None, {"user": ""}), (False, "not set up"))
        def boom(*a, **k): raise RuntimeError("failed with " + TOKEN)
        with mock.patch.object(Apprise, "notify", boom):
            ok, why = p.send("telegram", "t", "m", None, {"chat": "42"}); self.assertFalse(ok); self.assertNotIn(TOKEN, why)
        with mock.patch.dict(sys.modules, {"apprise": None}): self.assertEqual(p.send("telegram", "t", "m", None, {"chat": "42"})[0], False)   # not installed: says so, never raises

    def test_hourly_cap(self):
        for i in range(30): self.assertTrue(p.allow("u1", "email", 1000 + i))
        self.assertFalse(p.allow("u1", "email", 1100)); self.assertTrue(p.allow("u2", "email", 1100)); self.assertTrue(p.allow("u1", "telegram", 1100))
        self.assertTrue(p.allow("u1", "email", 1000 + 3700))


class TelegramLink(Base):
    def test_link_is_one_time_and_one_per_person(self):
        with mock.patch.object(p, "_tg_call", return_value={"result": {"username": "bus_tracker_bot"}}):
            l1, secs = p.tg_link("u1", 1000); self.assertTrue(l1.startswith("https://t.me/bus_tracker_bot?start=")); self.assertEqual(secs, 600)
            l2, _ = p.tg_link("u1", 1001); c1, c2 = l1.split("=")[1], l2.split("=")[1]
        self.assertIsNone(p.tg_claim(c1, 1002))   # replaced by the newer one
        self.assertEqual(p.tg_claim(c2, 1002), "u1"); self.assertIsNone(p.tg_claim(c2, 1003))   # used up
        with mock.patch.object(p, "_tg_call", return_value={"result": {"username": "bus_tracker_bot"}}):
            c3 = p.tg_link("u1", 1000)[0].split("=")[1]
        self.assertIsNone(p.tg_claim(c3, 1000 + 601))   # run out

    def test_no_link_without_a_bot(self):
        with mock.patch.dict(os.environ, {"TELEGRAM_BOT_TOKEN": ""}): self.assertEqual(p.tg_link("u1"), ("", 0))

    def test_start_message_connects_the_chat(self):
        with mock.patch.object(p, "_tg_call", return_value={"result": {"username": "bus_tracker_bot"}}): code = p.tg_link("u1")[0].split("=")[1]
        upd = {"result": [{"update_id": 5, "message": {"chat": {"id": 99, "type": "group"}, "text": "/start " + code}},      # a group is ignored
                          {"update_id": 6, "message": {"chat": {"id": 42, "type": "private"}, "from": {"first_name": "Alex"}, "text": "/start wrongcode"}},
                          {"update_id": 7, "message": {"chat": {"id": 42, "type": "private"}, "from": {"first_name": "Alex"}, "text": "/start " + code}}]}
        calls, got = [], []
        def fake(method, params=None, timeout=15): calls.append(method); return upd if method == "getUpdates" else {}
        with mock.patch.object(p, "_tg_call", fake): off = p.tg_poll_once(None, lambda *a: got.append(a))
        self.assertEqual(off, 8); self.assertEqual(got, [("u1", "42", "Alex")]); self.assertEqual(calls, ["getUpdates", "sendMessage"])


class EmailCode(Base):
    def test_code_confirms_the_address_once(self):
        code, why = p.email_begin("u1", "me@example.com", 1000); self.assertEqual(len(code), 6, why)
        self.assertEqual(p.email_pending("u1", 1001), "me@example.com")
        self.assertEqual(p.email_verify("u1", "000000" if code != "000000" else "111111", 1002)[0], "")
        self.assertEqual(p.email_verify("u1", code, 1003), ("me@example.com", "")); self.assertEqual(p.email_verify("u1", code, 1004)[0], "")

    def test_wrong_guesses_and_time_run_out(self):
        code, _ = p.email_begin("u1", "me@example.com", 1000)
        for i in range(5): p.email_verify("u1", "999999" if code != "999999" else "888888", 1001)
        self.assertEqual(p.email_verify("u1", code, 1002)[0], "")   # locked after five wrong tries
        code, _ = p.email_begin("u1", "me@example.com", 1003); self.assertEqual(p.email_verify("u1", code, 1003 + 601)[0], "")

    def test_few_codes_per_hour_and_bad_addresses(self):
        for i in range(3): self.assertTrue(p.email_begin("u1", "me@example.com", 1000 + i)[0])
        code, why = p.email_begin("u1", "me@example.com", 1010); self.assertEqual(code, ""); self.assertIn("Too many", why)
        self.assertTrue(p.email_begin("u1", "me@example.com", 1000 + 3700)[0])
        self.assertEqual(p.email_begin("u2", "nonsense", 1000)[0], "")
        with mock.patch.dict(os.environ, {"SMTP_HOST": ""}): self.assertEqual(p.email_begin("u3", "me@example.com", 1000)[0], "")


if __name__ == "__main__": unittest.main()
