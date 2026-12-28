import base64, json, time
from pathlib import Path
import os, sys, tempfile, unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ["DATA_DIR"] = tempfile.mkdtemp()
import accounts as a  # noqa: E402


class Accounts(unittest.TestCase):
    def setUp(self):
        a.DATA = tempfile.mkdtemp(); a._FAILS.clear()

    def test_first_account_is_owner_and_admin_next_are_not(self):
        p = a.create("Alex", "correct horse"); q = a.create("Sam", "another long one")
        self.assertTrue(p["owner"] and p["admin"]); self.assertFalse(q["owner"] or q["admin"])

    def test_unwritable_data_folder_gives_a_plain_error_not_a_lockout(self):
        a.create("Alex", "correct horse")
        real = os.open
        def deny(*x, **k): raise PermissionError(13, "Permission denied", "/data/users.json.tmp")
        os.open = deny
        try:
            with self.assertRaises(a.DataFolderError) as c: a.verify("Alex", "correct horse")
        finally: os.open = real
        self.assertNotIn("Errno", str(c.exception)); self.assertIsInstance(c.exception, Exception); self.assertNotIsInstance(c.exception, PermissionError)

    def test_rules_and_duplicates(self):
        for n, pw in (("x", "longenough12"), ("Alex", "short"), ("bad/name", "longenough12")):
            with self.assertRaises(ValueError): a.create(n, pw)
        a.create("Alex", "longenough12")
        with self.assertRaises(ValueError): a.create("alex", "longenough12")

    def test_new_passwords_need_12_characters_but_old_short_ones_still_sign_in(self):
        with self.assertRaises(ValueError): a.create("Alex", "elevenchars")
        a.create("Alex", "twelvechars!")
        us = a.users(); us[0]["hash"] = a._hash("short1", us[0]["salt"]); a._write("users.json", {"users": us})   # an account made when 8 was enough
        self.assertTrue(a.verify("Alex", "short1"))

    def test_signup_tries_are_limited_per_address(self):
        a._SIGNUP_HITS.clear()
        self.assertTrue(all(a.signup_try("1.2.3.4") for _ in range(5)))
        self.assertFalse(a.signup_try("1.2.3.4")); self.assertTrue(a.signup_try("5.6.7.8"))

    def test_password_is_not_stored_and_login_works(self):
        a.create("Alex", "correct horse")
        self.assertNotIn("correct horse", Path(a._path("users.json")).read_text())
        self.assertEqual(a.verify("ALEX", "correct horse")["name"], "Alex")
        self.assertIsNone(a.verify("Alex", "wrong one"))
        self.assertIsNone(a.verify("nobody", "wrong one"))

    def test_five_wrong_tries_lock_the_name(self):
        a.create("Alex", "correct horse")
        for _ in range(5): a.verify("Alex", "nope nope")
        with self.assertRaises(PermissionError): a.verify("Alex", "correct horse")

    def test_lock_times_double_count_down_cap_and_start_again_after_a_good_sign_in(self):
        import unittest.mock as um
        a.create("Alex", "correct horse"); t = [1000.0]
        with um.patch.object(a.time, "time", lambda: t[0]):
            def lock():
                for _ in range(5): a.verify("Alex", "nope nope")
                with self.assertRaises(a.LockedOut) as c: a.verify("Alex", "correct horse")
                return c.exception
            e = lock(); self.assertEqual(e.seconds, 60); self.assertIsInstance(e, PermissionError); self.assertIn("1 min 00 s", str(e))
            t[0] += 30
            with self.assertRaises(a.LockedOut) as c: a.verify("Alex", "correct horse")
            self.assertEqual(c.exception.seconds, 30)                                        # it counts down
            t[0] += 31
            self.assertEqual(lock().seconds, 120); t[0] += 121                              # twice as long the second time...
            self.assertEqual(lock().seconds, 240); t[0] += 241                              # ...and again
            self.assertEqual(a.verify("Alex", "correct horse")["name"], "Alex")             # a good sign-in...
            self.assertEqual(lock().seconds, 60); t[0] += 61                                # ...starts again from a minute
            seen = []
            for _ in range(8): e = lock(); seen.append(e.seconds); t[0] += e.seconds + 1
            self.assertEqual(max(seen), a.LOCK_MAX); self.assertEqual(seen[-1], a.LOCK_MAX)   # never longer than an hour

    def test_a_stranger_cannot_lock_the_owner_out(self):
        a.create("Alex", "correct horse")
        for _ in range(5): a.verify("Alex", "nope nope", "1.2.3.4")
        with self.assertRaises(PermissionError): a.verify("Alex", "correct horse", "1.2.3.4")   # that address is locked
        self.assertEqual(a.verify("Alex", "correct horse", "5.6.7.8")["name"], "Alex")           # Alex, from his own address, still gets in

    def test_one_address_trying_many_names_is_locked(self):
        a.create("Alex", "correct horse")
        for i in range(a.IP_LIMIT): a.verify("name%d" % i, "nope nope", "9.9.9.9")
        with self.assertRaises(PermissionError): a.verify("Alex", "correct horse", "9.9.9.9")
        self.assertEqual(a.verify("Alex", "correct horse", "5.6.7.8")["name"], "Alex")

    def test_a_good_sign_in_does_not_clear_the_addresses_wrong_tries(self):
        a.create("Sam", "another long one")
        for i in range(a.IP_LIMIT - 1): a.verify("name%d" % i, "nope nope", "9.9.9.9")
        self.assertEqual(a.verify("Sam", "another long one", "9.9.9.9")["name"], "Sam")   # signing in to a real account in between...
        a.verify("name99", "nope nope", "9.9.9.9")                                          # ...does not give the guesser a fresh count
        with self.assertRaises(PermissionError): a.verify("Sam", "another long one", "9.9.9.9")

    def test_wrong_tries_are_forgotten_after_a_quiet_spell(self):
        a.create("Alex", "correct horse")
        for _ in range(4): a.verify("Alex", "nope nope", "1.2.3.4")
        a._FAILS[("name", "alex", "1.2.3.4")][2] -= a.FAIL_FORGET + 1
        a.verify("Alex", "nope nope", "1.2.3.4")   # the fifth wrong try, but the first of a new run
        self.assertEqual(a.verify("Alex", "correct horse", "1.2.3.4")["name"], "Alex")

    def test_sessions(self):
        u = a.create("Alex", "correct horse"); t = a.new_session(u["id"])
        self.assertEqual(a.user_for(t)["id"], u["id"]); self.assertNotIn(t, Path(a._path("sessions.json")).read_text())
        a.end_session(t); self.assertIsNone(a.user_for(t)); self.assertIsNone(a.user_for("junk"))

    def test_change_password_and_remove(self):
        a.create("Alex", "correct horse"); q = a.create("Sam", "another long one"); t = a.new_session(q["id"])
        a.set_password(q["id"], "brand new pass"); self.assertIsNone(a.verify("Sam", "another long one")); self.assertTrue(a.verify("Sam", "brand new pass"))
        a.remove(q["id"]); self.assertIsNone(a.user_for(t))
        with self.assertRaises(ValueError): a.remove(a.users()[0]["id"])


if __name__ == "__main__":
    unittest.main()


class TwoFactor(unittest.TestCase):
    """Authenticator codes (RFC 6238), one-time backup codes, the sign-in ticket and its lock."""
    def setUp(self):
        a.DATA = tempfile.mkdtemp(); a._FAILS.clear(); a._TICKETS.clear()
        self.u = a.create("Alex", "correct horse"); self.uid = self.u["id"]

    def on(self):
        s = a.tfa_begin(self.uid, "correct horse")["secret"]; self.secret = s
        self.codes = a.tfa_enable(self.uid, a.totp_at(s, int(time.time() // 30)))
        return a.get(self.uid)

    def test_codes_match_the_rfc_6238_examples(self):
        sec = base64.b32encode(b"12345678901234567890").decode()
        for t, want in ((59, "287082"), (1111111109, "081804"), (2000000000, "279037")): self.assertEqual(a.totp_at(sec, t // 30), want)

    def test_a_slow_clock_by_one_step_is_fine_but_not_two_and_a_code_works_once(self):
        sec = base64.b32encode(b"12345678901234567890").decode(); now = 1111111109
        self.assertEqual(a.totp_check(sec, "081804", 0, now), now // 30)
        self.assertEqual(a.totp_check(sec, "081804", 0, now + 25), now // 30)       # a step later: the previous step still counts
        self.assertIsNone(a.totp_check(sec, "081804", 0, now + 70))                # two steps on: too old
        self.assertIsNone(a.totp_check(sec, "081804", now // 30, now))             # already used
        self.assertIsNone(a.totp_check(sec, "08180", 0, now)); self.assertIsNone(a.totp_check(sec, "abcdef", 0, now))
        self.assertEqual(a.totp_check(sec, " 081 804 ", 0, now), now // 30)

    def test_setup_needs_a_right_code_before_it_turns_on(self):
        with self.assertRaises(ValueError): a.tfa_begin(self.uid, "wrong")            # a signed-in session alone cannot start it
        with self.assertRaises(ValueError): a.tfa_begin(self.uid, "")
        self.assertNotIn("tfa_setup", a.get(self.uid))
        info = a.tfa_begin(self.uid, "correct horse")
        self.assertIn("otpauth://totp/", info["uri"]); self.assertIn("secret=" + info["secret"], info["uri"])
        self.assertFalse(a.tfa_on(a.get(self.uid)))
        with self.assertRaises(ValueError): a.tfa_enable(self.uid, "000000")
        self.assertFalse(a.tfa_on(a.get(self.uid)))
        codes = a.tfa_enable(self.uid, a.totp_at(info["secret"], int(time.time() // 30)))
        self.assertEqual(len(codes), 10); self.assertTrue(a.tfa_on(a.get(self.uid)))
        with self.assertRaises(ValueError): a.tfa_begin(self.uid, "correct horse")                   # already on

    def test_backup_codes_are_stored_hashed_and_each_works_once(self):
        u = self.on()
        self.assertNotIn(self.codes[0].replace("-", ""), json.dumps(u)); self.assertNotIn(self.codes[0], json.dumps(u))
        self.assertEqual(a.tfa_use(self.uid, self.codes[0].upper()), "backup")      # case and the dash do not matter
        self.assertIsNone(a.tfa_use(self.uid, self.codes[0]))
        self.assertEqual(a.public(a.get(self.uid))["backup_left"], 9)

    def test_sign_in_needs_the_ticket_and_a_right_code(self):
        self.on()
        t = a.tfa_ticket(a.get(self.uid), True)
        self.assertIsNone(a.tfa_login(t, "123456"))
        r = a.tfa_login(t, self.codes[1]); self.assertEqual((r[0]["id"], r[1], r[2]), (self.uid, True, "backup"))
        self.assertIsNone(a.tfa_login(t, self.codes[2]))                            # a ticket is used once
        self.assertIsNone(a.tfa_login("nonsense", self.codes[2]))
        t2 = a.tfa_ticket(a.get(self.uid), False)
        self.assertEqual(a.tfa_login(t2, a.totp_at(self.secret, int(time.time() // 30) + 1))[2], "app")

    def test_wrong_codes_lock_only_the_address_that_knows_the_password(self):
        self.on(); u = a.get(self.uid)
        for _ in range(5):
            t = a.tfa_ticket(u, True, "1.1.1.1") if not a._locked((a._tfa_key(u, "1.1.1.1"),), time.time()) else None
            if t: a.tfa_login(t, "000000", "1.1.1.1")
        with self.assertRaises(a.LockedOut): a.tfa_ticket(u, True, "1.1.1.1")
        self.assertTrue(a.tfa_ticket(u, True, "2.2.2.2"))                           # someone else's address is not locked
        self.assertTrue(a.verify("Alex", "correct horse", "3.3.3.3"))              # and guessing codes never locks the password step for others

    def test_a_ticket_dies_after_five_wrong_codes(self):
        self.on(); t = a.tfa_ticket(a.get(self.uid), True, "9.9.9.9")
        for _ in range(4): self.assertIsNone(a.tfa_login(t, "000000", "9.9.9.9")); self.assertTrue(a.ticket_alive(t))
        a._FAILS.clear(); self.assertIsNone(a.tfa_login(t, "000000", "9.9.9.9")); self.assertFalse(a.ticket_alive(t))

    def test_turning_off_and_new_codes_need_the_password_and_a_code(self):
        self.on()
        with self.assertRaises(ValueError): a.tfa_disable(self.uid, "wrong password", self.codes[3])
        with self.assertRaises(ValueError): a.tfa_disable(self.uid, "correct horse", "000000")
        new = a.tfa_new_codes(self.uid, "correct horse", self.codes[3]); self.assertEqual(len(new), 10)
        self.assertIsNone(a.tfa_use(self.uid, self.codes[4]))                       # the old backup codes no longer work
        a.tfa_disable(self.uid, "correct horse", new[0]); self.assertFalse(a.tfa_on(a.get(self.uid)))

    def test_an_admin_reset_switches_it_off_and_signs_the_person_out(self):
        self.on(); tok = a.new_session(self.uid); a.tfa_reset(self.uid)
        self.assertFalse(a.tfa_on(a.get(self.uid))); self.assertIsNone(a.user_for(tok))
