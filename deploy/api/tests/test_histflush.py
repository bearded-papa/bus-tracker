"""The tuning flush (histflush.py): locked after the tuning period, reason and typed phrase needed, a checked snapshot first, an append-only hash-chained log. Made-up data only."""
import datetime, os, sys, tempfile, time, unittest
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.dirname(HERE))
TMP = tempfile.mkdtemp()
for k, v in (("BODS_API_KEY", "x"), ("DATA_DIR", os.path.join(TMP, "data")), ("TIMETABLE", os.path.join(TMP, "t.json"))): os.environ.setdefault(k, v)
import server, history, histproof, histflush, histarchive  # noqa: E402

def day(n): return (datetime.datetime.now(server.LON) - datetime.timedelta(days=n)).strftime("%Y-%m-%d")
REASON = "Bad matches while tuning, not real lateness"


class Flush(unittest.TestCase):
    def setUp(self):
        (history._db["c"].close() if history._db["c"] else None); history._db["c"] = None; histproof._daily.clear()
        history.DEP.update(data=os.path.join(TMP, "f" + str(id(self))), key="x", log=lambda *a: None, boxes=lambda: [], tt=lambda: None, lib=server)
        self.db = history.conn()

    def st(self, date, n, route="12", late=30, off=0):
        base = int(date.replace("-", "")) * 10 + off
        for i in range(n):
            self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", (date, route, "NOCX", "O1", base, "V1", i, "B", 1000 + i, 1000 + i + late, 30, "passed"))
        self.db.commit()

    def test_a_flush_needs_a_reason_and_the_exact_phrase_and_deletes_nothing_otherwise(self):
        self.st(day(3), 5)
        p = histflush.preview({"from": day(3), "to": day(3)}); self.assertEqual(p["rows"]["stop_times"], 5); self.assertEqual(p["phrase"], "FLUSH %d" % p["total"])
        with self.assertRaises(ValueError): histflush.flush({"from": day(3), "to": day(3)}, "short", p["phrase"], "Alex")
        with self.assertRaises(ValueError): histflush.flush({"from": day(3), "to": day(3)}, REASON, "FLUSH 1", "Alex")
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM stop_times").fetchone()[0], 5)
        self.assertEqual(histflush.log(self.db), [])

    def test_a_flush_snapshots_first_deletes_and_logs(self):
        self.st(day(3), 5); self.st(day(2), 4)
        sc = {"from": day(3), "to": day(3)}; p = histflush.preview(sc)
        r = histflush.flush(sc, REASON, p["phrase"], "Alex")
        self.assertEqual(r["removed"], p["total"])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM stop_times").fetchone()[0], 4)      # the other day stays
        self.assertTrue(os.path.exists(os.path.join(histarchive.bdir(), r["snapshot"])))             # the safety copy exists
        e = histflush.log(self.db); self.assertEqual((len(e), e[0]["kind"], e[0]["who"], e[0]["reason"]), (1, "flush", "Alex", REASON))
        self.assertEqual(histflush.verify_log(self.db), (True, 0))

    def test_today_is_never_flushed(self):
        self.st(day(0), 3); self.assertEqual(histflush.preview({"to": day(0)})["total"], 0)
        with self.assertRaises(ValueError): histflush.flush({"to": day(0)}, REASON, "FLUSH 0", "Alex")

    def test_the_lock_is_one_way_and_refuses_every_flush(self):
        self.st(day(3), 5)
        with self.assertRaises(ValueError): histflush.set_tuning_end(day(1), "lock", "Alex")      # exact phrase, upper case
        histflush.set_tuning_end(day(1), "LOCK", "Alex")
        with self.assertRaises(ValueError): histflush.set_tuning_end(day(0), "LOCK", "Alex")      # cannot be moved
        p = histflush.preview({"from": day(3), "to": day(3)}); self.assertFalse(p["open"])
        with self.assertRaises(ValueError): histflush.flush({"from": day(3), "to": day(3)}, REASON, p["phrase"], "Alex")
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM stop_times").fetchone()[0], 5)
        self.assertEqual(histflush.log(self.db)[0]["kind"], "lock"); self.assertEqual(histflush.status(self.db, force=True)["suggestions"], [])

    def test_the_log_cannot_be_edited_or_deleted_and_a_forged_entry_is_caught(self):
        histflush.set_tuning_end(day(1), "LOCK", "Alex")
        import sqlite3
        with self.assertRaises(sqlite3.DatabaseError): self.db.execute("UPDATE flush_log SET reason='x'")
        with self.assertRaises(sqlite3.DatabaseError): self.db.execute("DELETE FROM flush_log")
        self.db.execute("DROP TRIGGER flush_log_no_update"); self.db.execute("UPDATE flush_log SET reason='nothing happened'"); self.db.commit()       # someone with file access
        self.assertEqual(histflush.verify_log(self.db), (False, 1))

    def test_a_bad_match_flush_removes_only_suspect_stop_times(self):
        self.st(day(3), 4, late=30); self.st(day(3), 3, late=9000, off=1)      # 3 rows 150 minutes late
        p = histflush.preview({"suspect": True}); self.assertEqual((p["rows"], p["total"]), ({"stop_times": 3}, 3))
        histflush.flush({"suspect": True}, REASON, p["phrase"], "Alex")
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM stop_times").fetchone()[0], 4)

    def test_suggestions_have_ready_reasons(self):
        self.st(day(3), 4, late=30); self.st(day(3), 3, late=9000, off=1)
        for i in range(300): histproof.bump(day(4), "matched" if i < 60 else "unmatched")
        histproof.flush_daily(self.db); self.db.commit(); self.st(day(4), 2, off=2)
        s = {x["id"]: x for x in histflush.suggest(self.db)}
        self.assertIn("suspect", s); self.assertIn("day-" + day(4), s)
        for x in s.values(): self.assertGreaterEqual(len(x["reason"]), histflush.MIN_REASON)

    def test_suggestions_per_day_and_per_route_and_preview_by_day(self):
        self.st(day(3), 400, route="12", late=30); self.st(day(3), 100, route="77", late=9000, off=1)    # route 77 is 100% bad
        self.st(day(2), 600, route="12", late=30, off=2)
        histflush.forget(); s = {x["id"]: x for x in histflush.suggest(self.db)}
        self.assertIn("susday-" + day(3), s); self.assertNotIn("susday-" + day(2), s)
        self.assertEqual(s["susroute-77"]["scope"], {"suspect": True, "route": "77"}); self.assertEqual(s["susroute-77"]["rows"], 100)
        self.assertNotIn("susroute-12", s)
        p = histflush.preview({"from": day(3), "to": day(2)}); self.assertEqual([(x["date"], x["rows"]) for x in p["by_day"]], [(day(3), 500), (day(2), 600)])
        self.assertEqual(histflush.preview({"suspect": True, "route": "77"})["total"], 100)
        sd = histflush.status(self.db, force=True)["suspect_by_day"]; self.assertEqual((sd[0]["date"], sd[0]["suspect"]), (day(3), 100))

    def test_the_flush_status_is_kept_for_a_while_and_dropped_after_a_flush(self):
        self.st(day(3), 5); histflush.forget()
        a = histflush.status(self.db); self.st(day(2), 5, off=3)
        self.assertIs(histflush.status(self.db), a)                                  # kept
        sc = {"from": day(3), "to": day(3)}; histflush.flush(sc, REASON, histflush.preview(sc)["phrase"], "Alex")
        self.assertIsNot(histflush.status(self.db), a); self.assertEqual(len(histflush.status(self.db)["log"]), 1)

    def test_the_web_status_answers_at_once_and_fills_in_from_a_thread(self):
        self.st(day(3), 5); histflush.forget()
        r = histflush.status_async(); self.assertTrue(r.get("pending") or "log" in r)
        for _ in range(100):
            r = histflush.status_async()
            if "log" in r: break
            time.sleep(0.05)
        self.assertIn("log", r); self.assertTrue(r["open"])

    def test_the_day_hash_chain_is_rebuilt_after_a_flush(self):
        for n in (4, 3, 2): self.st(day(n), 3, off=n)
        histproof.nightly(day(1), self.db); self.assertTrue(histproof.verify(self.db)[0])
        sc = {"from": day(3), "to": day(3)}; histflush.flush(sc, REASON, histflush.preview(sc)["phrase"], "Alex")
        self.assertTrue(histproof.verify(self.db)[0])

    def test_the_next_snapshot_does_not_cry_wolf_about_flushed_rows(self):
        for i in range(1100): self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", (day(3), "12", "N", "O", i, "V", 0, "B", 1, 2, 30, "passed"))
        self.db.commit(); t0 = int(time.time()) - 600
        self.assertTrue(all(s["ok"] for s in histarchive.snapshot(t0)))
        sc = {"from": day(3), "to": day(3)}; histflush.flush(sc, REASON, histflush.preview(sc)["phrase"], "Alex")
        self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", (day(2), "12", "N", "O", 1, "V", 0, "B", 1, 2, 30, "passed")); self.db.commit()
        self.assertTrue(all(s["ok"] for s in histarchive.snapshot(int(time.time()))))


def tearDownModule():
    if history._db["c"]: history._db["c"].close()      # the last test's history file handle
    history._db["c"] = None


if __name__ == "__main__": unittest.main()
