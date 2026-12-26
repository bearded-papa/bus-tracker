"""Credibility of the bus record (histproof.py): method log and its fingerprint, chained daily hashes, daily match counts, timetable log, too-little-data list, downloads. Made-up data only."""
import sqlite3, os, sys, tempfile, time, unittest
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.dirname(HERE))
TMP = tempfile.mkdtemp()
for k, v in (("BODS_API_KEY", "x"), ("DATA_DIR", os.path.join(TMP, "data")), ("TIMETABLE", os.path.join(TMP, "t.json"))): os.environ.setdefault(k, v)
import server, history, histproof  # noqa: E402


class Proof(unittest.TestCase):
    def setUp(self):
        (history._db["c"].close() if history._db["c"] else None); history._db["c"] = None; histproof._daily.clear()
        history.DEP.update(data=os.path.join(TMP, "p" + str(id(self))), key="x", log=lambda *a: None, boxes=lambda: [], tt=lambda: None, lib=server)
        self.db = history.conn()

    def st(self, date, n, route="12", late=30):
        base = int(date.replace("-", "")) * 10      # a different run for each date, so the rows do not collide
        for i in range(n):
            self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", (date, route, "NOCX", "O1", base, "V1", i, "B", 1000 + i, 1000 + i + late, 30, "passed"))
        self.db.commit()

    def test_the_rules_in_the_code_match_the_newest_method_log_entry(self):
        # If this fails, the matching rules changed: add an entry to histproof.METHOD_LOG (version, date, what, why) and set its fp to the new fingerprint.
        self.assertEqual(histproof.fingerprint(), histproof.METHOD_LOG[-1]["fp"])

    def test_method_log_is_stored_and_stamps_rows_by_time(self):
        rows = self.db.execute("SELECT version FROM method_log ORDER BY at, rowid").fetchall()
        self.assertEqual([r[0] for r in rows], [m["version"] for m in histproof.METHOD_LOG])
        self.db.execute("UPDATE method_log SET at=100 WHERE version='1'"); self.db.execute("UPDATE method_log SET at=200 WHERE version='2'"); self.db.commit()
        self.assertEqual((histproof.method_at(self.db, 150), histproof.method_at(self.db, 250), histproof.method_at(self.db, 50)), ("1", "2", ""))

    def test_a_rule_change_without_a_log_entry_is_recorded_as_unlogged(self):
        real = histproof.fingerprint
        histproof.fingerprint = lambda: "deadbeef0000"
        try: histproof.record_method(self.db); st = histproof.status(self.db)
        finally: histproof.fingerprint = real
        self.assertFalse(st["method_ok"]); self.assertEqual(st["method_log"][-1]["version"], "unlogged")

    def test_daily_hashes_chain_and_any_edit_breaks_them(self):
        self.st("2026-12-20", 3); self.st("2026-12-21", 2); self.st("2026-12-22", 4)
        self.assertEqual(histproof.nightly("2026-12-22", self.db), ["2026-12-20", "2026-12-21", "2026-12-22"])
        self.assertEqual(histproof.nightly("2026-12-22", self.db), [])                      # once each
        self.assertEqual(histproof.verify(self.db), (True, "", 3))
        h = self.db.execute("SELECT prev FROM day_hashes ORDER BY date").fetchall(); self.assertEqual(h[0][0], "genesis")
        self.db.execute("UPDATE stop_times SET actual=actual+600 WHERE service_date='2026-12-21' AND stop_idx=0"); self.db.commit()   # someone edits a past row
        ok, bad, n = histproof.verify(self.db); self.assertEqual((ok, bad), (False, "2026-12-21"))

    def test_a_day_that_gains_rows_after_it_was_sealed_is_explained_with_numbers(self):
        self.st("2026-12-20", 3); histproof.nightly("2026-12-20", self.db)
        at = self.db.execute("SELECT at FROM day_hashes").fetchone()[0]
        self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", ("2026-12-20", "34", "FLDS", "O1", 5, "V9", 0, "B", at - 90000, at + 600, 30, "passed")); self.db.commit()   # a bus saved under the wrong day, after the seal
        ok, bad, n = histproof.verify(self.db); self.assertEqual((ok, bad), (False, "2026-12-20"))
        w = histproof.status(self.db)["chain"]["why"]
        self.assertEqual((w["rows_then"], w["rows_now"], w["late"]), (3, 4, 1))
        self.db.execute("INSERT INTO gaps VALUES(?,?,?)", (1, 2, "feed or recorder was down: timed out")); self.db.execute("INSERT INTO gaps VALUES(?,?,?)", (3, 4, "feed or recorder was down: timed out"))
        self.db.execute("INSERT INTO gaps VALUES(?,?,?)", (5, 6, "feed or recorder was down: IndexError('list index out of range')")); self.db.commit()
        k = histproof.status(self.db)["gap_kinds"]; self.assertEqual((k[0]["n"], k[1]["n"]), (2, 1))

    def test_a_broken_day_can_be_resealed_in_the_open_and_the_chain_verifies_again(self):
        self.st("2026-12-20", 3); self.st("2026-12-21", 2); histproof.nightly("2026-12-21", self.db)
        before = self.db.execute("SELECT hash FROM day_hashes ORDER BY date").fetchall()
        self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", ("2026-12-20", "34", "FLDS", "O1", 5, "V9", 0, "B", 1, 2, 30, "passed")); self.db.commit()
        self.assertFalse(histproof.verify(self.db)[0])
        good = "Rows were saved under this day after it was sealed: wrong date in the feed."
        for args in (("2026-12-21", good, "RESEAL 2026-12-21"), ("2026-12-20", "short", "RESEAL 2026-12-20"), ("2026-12-20", good, "reseal")):
            with self.assertRaises(ValueError): histproof.reseal(*args, "alex", db=self.db)
        self.assertFalse(histproof.verify(self.db)[0])
        r = histproof.reseal("2026-12-20", good, "RESEAL 2026-12-20", "alex", db=self.db)
        self.assertEqual((r["old_rows"], r["new_rows"], r["rechained"]), (3, 4, 1))
        self.assertTrue(histproof.verify(self.db)[0])
        st = histproof.status(self.db); e = st["reseals"][0]
        self.assertEqual((e["date"], e["old_rows"], e["new_rows"], e["old_hash"]), ("2026-12-20", 3, 4, before[0][0]))
        with self.assertRaises(ValueError): histproof.reseal("2026-12-20", good, "RESEAL 2026-12-20", "alex", db=self.db)   # nothing left to re-seal

    def test_the_reseal_runs_in_the_background_and_reports_when_done(self):
        self.st("2026-12-20", 3); histproof.nightly("2026-12-20", self.db)
        self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", ("2026-12-20", "34", "FLDS", "O1", 5, "V9", 0, "B", 1, 2, 30, "passed")); self.db.commit()
        with self.assertRaises(ValueError): histproof.reseal_start("2026-12-20", "short", "RESEAL 2026-12-20", "alex")
        with self.assertRaises(ValueError): histproof.reseal_start("2026-12-20", "x" * 30, "no", "alex")
        histproof.reseal_start("2026-12-20", "Rows were saved after the seal: wrong date.", "RESEAL 2026-12-20", "alex")
        for _ in range(100):
            if histproof._JOB["state"] != "running": break
            time.sleep(0.05)
        self.assertEqual(histproof._JOB["state"], "done", histproof._JOB); self.assertEqual(histproof._JOB["result"]["new_rows"], 4)
        self.assertTrue(histproof.verify(self.db)[0])

    def test_a_value_changed_after_the_seal_names_the_table(self):
        self.st("2026-12-20", 3)
        self.db.execute("INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?)", ("2026-12-20", "12", "NOCX", "O1", 20261220 * 10, "V1", 1000, 2000, 5)); self.db.commit()
        histproof.nightly("2026-12-20", self.db)
        self.db.execute("UPDATE runs SET last_seen=last_seen+99 WHERE service_date='2026-12-20'"); self.db.commit()
        w = histproof.status(self.db)["chain"]["why"]
        self.assertEqual((w["rows_then"], w["rows_now"], w["changed"]), (4, 4, ["runs"]))

    def test_a_correction_note_is_added_beside_a_reseal_and_never_edits_it(self):
        self.st("2026-12-20", 3)
        self.db.execute("INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?)", ("2026-12-20", "12", "NOCX", "O1", 20261220 * 10, "V1", 1000, 2000, 5)); self.db.commit()
        histproof.nightly("2026-12-20", self.db)
        self.db.execute("UPDATE runs SET samples=samples+1"); self.db.commit()
        with self.assertRaises(ValueError): histproof.reseal_note("2026-12-20", "x" * 30, "alex", db=self.db)     # not re-sealed yet
        histproof.reseal("2026-12-20", "A value changed after the seal.", "RESEAL 2026-12-20", "alex", db=self.db)
        with self.assertRaises(ValueError): histproof.reseal_note("2026-12-20", "short", "alex", db=self.db)
        histproof.reseal_note("2026-12-20", "Correction: the row count did not change.", "alex", db=self.db)
        e = histproof.status(self.db)["reseals"]
        self.assertEqual([x["kind"] for x in e], ["reseal", "note"]); self.assertEqual(e[0]["reason"], "A value changed after the seal.")
        self.assertTrue(histproof.verify(self.db)[0])

    def test_an_older_history_file_gets_the_new_columns(self):
        c = sqlite3.connect(":memory:")
        c.executescript("CREATE TABLE day_hashes(date TEXT PRIMARY KEY, hash TEXT, prev TEXT, rows INTEGER, at INTEGER); CREATE TABLE reseal_log(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, who TEXT, date TEXT, reason TEXT, old_hash TEXT, old_rows INTEGER, new_hash TEXT, new_rows INTEGER, rechained INTEGER, prev TEXT, hash TEXT);")
        histproof.schema(c)
        self.assertTrue({"st", "rn"} <= {r[1] for r in c.execute("PRAGMA table_info(day_hashes)")}); self.assertIn("kind", {r[1] for r in c.execute("PRAGMA table_info(reseal_log)")})
        c.close()

    def test_a_second_broken_day_blocks_the_reseal(self):
        self.st("2026-12-20", 3); self.st("2026-12-21", 2); histproof.nightly("2026-12-21", self.db)
        self.db.execute("DELETE FROM stop_times WHERE service_date='2026-12-21' AND stop_idx=1")
        self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", ("2026-12-20", "34", "FLDS", "O1", 5, "V9", 0, "B", 1, 2, 30, "passed")); self.db.commit()
        with self.assertRaises(ValueError): histproof.reseal("2026-12-20", "x" * 30, "RESEAL 2026-12-20", "alex", db=self.db)
        self.assertEqual(histproof.verify(self.db)[1], "2026-12-20"); self.assertEqual(histproof.status(self.db)["reseals"], [])

    def test_deleting_a_row_is_also_caught(self):
        self.st("2026-12-20", 3); histproof.nightly("2026-12-20", self.db)
        self.db.execute("DELETE FROM stop_times WHERE stop_idx=2"); self.db.commit()
        self.assertFalse(histproof.verify(self.db)[0])

    def test_daily_match_counts_add_up_across_polls(self):
        histproof.bump("2026-12-22", "matched"); histproof.bump("2026-12-22", "unmatched"); histproof.flush_daily(self.db)
        histproof.bump("2026-12-22", "matched"); histproof.bump("2026-12-23", "outside"); histproof.flush_daily(self.db); self.db.commit()
        t = histproof.status(self.db)["trend"]
        self.assertEqual([(x["date"], x["matched"], x["unmatched"], x["outside"]) for x in t], [("2026-12-22", 2, 1, 0), ("2026-12-23", 0, 0, 1)])

    def test_a_new_timetable_file_is_logged_once(self):
        d = {"date": "2026-12-22", "trips": [1, 2], "stops": [1]}
        histproof.timetable_seen(d, 111, self.db); histproof.timetable_seen(d, 111, self.db); histproof.timetable_seen(d, 222, self.db); self.db.commit()
        self.assertEqual(len(histproof.status(self.db)["timetables"]), 2)

    def test_routes_with_too_little_data_are_listed(self):
        self.db.execute("INSERT INTO trips VALUES('2026-12-22','12','NOCX','O1',1,5,'seen')"); self.db.execute("INSERT INTO trips VALUES('2026-12-22','99','NOCX','O1',1,5,'none')")
        self.db.execute("INSERT INTO meta VALUES('closed:2026-12-22','2')"); self.db.commit()
        self.st("2026-12-22", 40, route="12", late=10); self.db.execute("UPDATE stop_times SET actual=?", (int(time.time()),)); self.db.commit()
        s = histproof.status(self.db); self.assertEqual([x["route"] for x in s["cannot_judge"]], ["99"]); self.assertEqual(s["cannot_judge_total"], 1)

    def test_downloads_carry_the_method_and_every_row(self):
        self.st("2026-12-22", 3, late=10)
        now = int(time.time()); self.db.execute("UPDATE stop_times SET actual=?", (now,)); self.db.commit()
        text = "".join(histproof.stop_times_all()).splitlines()
        self.assertEqual((len(text), text[0].split(",")[-1], text[1].split(",")[-1]), (4, "method", histproof.METHOD_LOG[-1]["version"]))
        self.assertTrue(history.export_csv(1).splitlines()[0].endswith("method"))
        self.db.execute("INSERT INTO gaps VALUES(1,2,'feed down')"); self.db.commit()
        self.assertIn("feed down", histproof.gaps_csv())


def tearDownModule():
    if history._db["c"]: history._db["c"].close()      # the last test's history file handle
    history._db["c"] = None


if __name__ == "__main__": unittest.main()
