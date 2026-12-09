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

    def test_rules_and_duplicates(self):
        for n, pw in (("x", "longenough"), ("Paul", "short"), ("bad/name", "longenough")):
            with self.assertRaises(ValueError): a.create(n, pw)
        a.create("Paul", "longenough")
        with self.assertRaises(ValueError): a.create("paul", "longenough")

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
