import os, sys, tempfile, unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ["DATA_DIR"] = tempfile.mkdtemp()
import accounts as a  # noqa: E402


class Accounts(unittest.TestCase):
    def setUp(self):
        a.DATA = tempfile.mkdtemp(); a._FAILS.clear()

    def test_first_account_is_owner_and_admin_next_are_not(self):
        p = a.create("Paul", "correct horse"); q = a.create("Sam", "another long one")
        self.assertTrue(p["owner"] and p["admin"]); self.assertFalse(q["owner"] or q["admin"])

    def test_unwritable_data_folder_gives_a_plain_error_not_a_lockout(self):
        a.create("Paul", "correct horse")
        real = os.open
        def deny(*x, **k): raise PermissionError(13, "Permission denied", "/data/users.json.tmp")
        os.open = deny
        try:
            with self.assertRaises(a.DataFolderError) as c: a.verify("Paul", "correct horse")
        finally: os.open = real
        self.assertNotIn("Errno", str(c.exception)); self.assertIsInstance(c.exception, Exception); self.assertNotIsInstance(c.exception, PermissionError)

    def test_rules_and_duplicates(self):
        for n, pw in (("x", "longenough12"), ("Paul", "short"), ("bad/name", "longenough12")):
            with self.assertRaises(ValueError): a.create(n, pw)
        a.create("Paul", "longenough12")
        with self.assertRaises(ValueError): a.create("paul", "longenough12")

    def test_new_passwords_need_12_characters_but_old_short_ones_still_sign_in(self):
        with self.assertRaises(ValueError): a.create("Paul", "elevenchars")
        a.create("Paul", "twelvechars!")
        us = a.users(); us[0]["hash"] = a._hash("short1", us[0]["salt"]); a._write("users.json", {"users": us})   # an account made when 8 was enough
        self.assertTrue(a.verify("Paul", "short1"))

    def test_signup_tries_are_limited_per_address(self):
        a._SIGNUP_HITS.clear()
        self.assertTrue(all(a.signup_try("1.2.3.4") for _ in range(5)))
        self.assertFalse(a.signup_try("1.2.3.4")); self.assertTrue(a.signup_try("5.6.7.8"))

    def test_password_is_not_stored_and_login_works(self):
        a.create("Paul", "correct horse")
        self.assertNotIn("correct horse", open(a._path("users.json")).read())
        self.assertEqual(a.verify("PAUL", "correct horse")["name"], "Paul")
        self.assertIsNone(a.verify("Paul", "wrong one"))
        self.assertIsNone(a.verify("nobody", "wrong one"))

    def test_five_wrong_tries_lock_the_name(self):
        a.create("Paul", "correct horse")
        for _ in range(5): a.verify("Paul", "nope nope")
        with self.assertRaises(PermissionError): a.verify("Paul", "correct horse")

    def test_lock_times_double_count_down_cap_and_start_again_after_a_good_sign_in(self):
        import unittest.mock as um
        a.create("Paul", "correct horse"); t = [1000.0]
        with um.patch.object(a.time, "time", lambda: t[0]):
            def lock():
                for _ in range(5): a.verify("Paul", "nope nope")
                with self.assertRaises(a.LockedOut) as c: a.verify("Paul", "correct horse")
                return c.exception
            e = lock(); self.assertEqual(e.seconds, 60); self.assertIsInstance(e, PermissionError); self.assertIn("1 min 00 s", str(e))
            t[0] += 30
            with self.assertRaises(a.LockedOut) as c: a.verify("Paul", "correct horse")
            self.assertEqual(c.exception.seconds, 30)                                        # it counts down
            t[0] += 31
            self.assertEqual(lock().seconds, 120); t[0] += 121                              # twice as long the second time...
            self.assertEqual(lock().seconds, 240); t[0] += 241                              # ...and again
            self.assertEqual(a.verify("Paul", "correct horse")["name"], "Paul")             # a good sign-in...
            self.assertEqual(lock().seconds, 60); t[0] += 61                                # ...starts again from a minute
            seen = []
            for _ in range(8): e = lock(); seen.append(e.seconds); t[0] += e.seconds + 1
            self.assertEqual(max(seen), a.LOCK_MAX); self.assertEqual(seen[-1], a.LOCK_MAX)   # never longer than an hour

    def test_a_stranger_cannot_lock_the_owner_out(self):
        a.create("Paul", "correct horse")
        for _ in range(5): a.verify("Paul", "nope nope", "1.2.3.4")
        with self.assertRaises(PermissionError): a.verify("Paul", "correct horse", "1.2.3.4")   # that address is locked
        self.assertEqual(a.verify("Paul", "correct horse", "5.6.7.8")["name"], "Paul")           # Paul, from his own address, still gets in

    def test_one_address_trying_many_names_is_locked(self):
        a.create("Paul", "correct horse")
        for i in range(a.IP_LIMIT): a.verify("name%d" % i, "nope nope", "9.9.9.9")
        with self.assertRaises(PermissionError): a.verify("Paul", "correct horse", "9.9.9.9")
        self.assertEqual(a.verify("Paul", "correct horse", "5.6.7.8")["name"], "Paul")

    def test_a_good_sign_in_does_not_clear_the_addresses_wrong_tries(self):
        a.create("Sam", "another long one")
        for i in range(a.IP_LIMIT - 1): a.verify("name%d" % i, "nope nope", "9.9.9.9")
        self.assertEqual(a.verify("Sam", "another long one", "9.9.9.9")["name"], "Sam")   # signing in to a real account in between...
        a.verify("name99", "nope nope", "9.9.9.9")                                          # ...does not give the guesser a fresh count
        with self.assertRaises(PermissionError): a.verify("Sam", "another long one", "9.9.9.9")

    def test_wrong_tries_are_forgotten_after_a_quiet_spell(self):
        a.create("Paul", "correct horse")
        for _ in range(4): a.verify("Paul", "nope nope", "1.2.3.4")
        a._FAILS[("name", "paul", "1.2.3.4")][2] -= a.FAIL_FORGET + 1
        a.verify("Paul", "nope nope", "1.2.3.4")   # the fifth wrong try, but the first of a new run
        self.assertEqual(a.verify("Paul", "correct horse", "1.2.3.4")["name"], "Paul")

    def test_sessions(self):
        u = a.create("Paul", "correct horse"); t = a.new_session(u["id"])
        self.assertEqual(a.user_for(t)["id"], u["id"]); self.assertNotIn(t, open(a._path("sessions.json")).read())
        a.end_session(t); self.assertIsNone(a.user_for(t)); self.assertIsNone(a.user_for("junk"))

    def test_change_password_and_remove(self):
        a.create("Paul", "correct horse"); q = a.create("Sam", "another long one"); t = a.new_session(q["id"])
        a.set_password(q["id"], "brand new pass"); self.assertIsNone(a.verify("Sam", "another long one")); self.assertTrue(a.verify("Sam", "brand new pass"))
        a.remove(q["id"]); self.assertIsNone(a.user_for(t))
        with self.assertRaises(ValueError): a.remove(a.users()[0]["id"])


if __name__ == "__main__":
    unittest.main()
