"""The bus record archive (histarchive.py): the nightly copy of raw positions, the clean-up that waits for it, checked snapshots and the status the Admin page shows. Made-up data only."""
import datetime, os, sqlite3, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.dirname(HERE))
TMP = tempfile.mkdtemp()
for k, v in (("BODS_API_KEY", "x"), ("DATA_DIR", os.path.join(TMP, "data")), ("TIMETABLE", os.path.join(TMP, "t.json"))): os.environ.setdefault(k, v)
import server, history, histarchive  # noqa: E402

NOW = 1798041600       # 2026-12-23 16:00 UTC
DAY = 86400


class Archive(unittest.TestCase):
    def setUp(self):
        history._db["c"] = None; history.STATE.clear()
        history.ST["archive_told"] = ""; histarchive.RUN["running"] = False
        history.DEP.update(data=os.path.join(TMP, "a" + str(id(self))), key="x", log=lambda *a: None, boxes=lambda: [], tt=lambda: None, lib=server)
        self.told = []; self.old_tell = history.tell; history.tell = lambda t, x: self.told.append(t)
        self.db = history.conn()

    def tearDown(self): history.tell = self.old_tell

    def add(self, ts, vid="V", n=1):
        for i in range(n): self.db.execute("INSERT INTO positions VALUES(?,?,?,?,?,?)", (ts, vid + str(i), "12", 53.6, -1.8, ts - 5))
        self.db.commit()

    def count(self): return self.db.execute("SELECT COUNT(*) FROM positions").fetchone()[0]

    def test_old_positions_are_copied_by_month_and_only_then_deleted(self):
        old1, old2, fresh = NOW - 5 * DAY, NOW - 3 * DAY, NOW - 3600
        self.add(old1, n=3); self.add(old2, n=2); self.add(fresh, n=4)
        history.prune(NOW, self.db); self.assertEqual(self.count(), 9)              # nothing archived yet: nothing deleted
        self.assertEqual(histarchive.copy_positions(NOW), 5)
        self.assertEqual(histarchive.archived_to(), old2)
        history.prune(NOW, self.db); self.assertEqual(self.count(), 4)              # only the fresh ones are left
        c = sqlite3.connect(histarchive.apath("2026-12")); self.assertEqual(c.execute("SELECT COUNT(*) FROM positions").fetchone()[0], 5); c.close()

    def test_a_second_run_copies_nothing_twice(self):
        self.add(NOW - 4 * DAY, n=3)
        self.assertEqual(histarchive.copy_positions(NOW), 3)
        self.assertEqual(histarchive.copy_positions(NOW), 0)
        self.add(NOW - 3 * DAY, n=2)
        self.assertEqual(histarchive.copy_positions(NOW), 2)
        c = sqlite3.connect(histarchive.apath("2026-12")); self.assertEqual(c.execute("SELECT COUNT(*) FROM positions").fetchone()[0], 5); c.close()

    def test_a_month_boundary_goes_to_two_files(self):
        dec31 = int(datetime.datetime(2026, 12, 31, 23, 59, tzinfo=datetime.timezone.utc).timestamp()); jan1 = dec31 + 120
        self.add(dec31); self.add(jan1)
        histarchive.copy_positions(jan1 + 5 * DAY)
        self.assertEqual([f["month"] for f in histarchive.status(jan1 + 5 * DAY)["files"]], ["2026-12", "2027-01"])

    def test_big_batches_do_not_lose_rows_that_share_a_time(self):
        old = histarchive.BATCH; histarchive.BATCH = 4
        try:
            for t in (NOW - 4 * DAY, NOW - 4 * DAY + 1, NOW - 4 * DAY + 2): self.add(t, vid="B", n=3)    # three rows at each of three times, batches of four
            self.assertEqual(histarchive.copy_positions(NOW), 9)
        finally: histarchive.BATCH = old

    def test_a_failed_copy_keeps_the_positions(self):
        self.add(NOW - 4 * DAY, n=3)
        real = histarchive._open_month
        def boom(m): raise sqlite3.OperationalError("disk full")
        histarchive._open_month = boom
        try: res = histarchive.run(NOW)
        finally: histarchive._open_month = real
        self.assertFalse(res["ok"]); self.assertIn("disk full", res["error"])
        self.assertEqual(histarchive.archived_to(), 0)
        history.prune(NOW, self.db); self.assertEqual(self.count(), 3)
        self.assertEqual(self.told, ["Bus archive problem"])
        histarchive._open_month = boom
        try: histarchive.run(NOW)
        finally: histarchive._open_month = real
        self.assertEqual(self.told, ["Bus archive problem"])      # told once a day, not at every try

    def test_the_nightly_run_copies_snapshots_and_checks(self):
        self.add(NOW - 4 * DAY, n=3)
        self.db.execute("INSERT INTO stop_times VALUES('2026-12-19','12','NOCX','O1',1,'V1',1,'B',10,20,30,'passed')"); self.db.commit()
        res = histarchive.run(NOW)
        self.assertTrue(res["ok"], res["error"]); self.assertEqual(res["copied"], 3)
        self.assertEqual(sorted(s["name"] for s in res["snapshots"]), ["archive", "history"])
        self.assertTrue(all(s["ok"] and s["check"] == "ok" for s in res["snapshots"]))
        h = [s for s in res["snapshots"] if s["name"] == "history"][0]; self.assertEqual(h["counts"]["stop_times"], 1)
        st = histarchive.status(NOW + 60)
        self.assertEqual((st["last"]["ok"], st["running"], st["fetch_state"], st["restore_due"]), (True, False, "never", True))

    def test_only_the_newest_seven_snapshots_are_kept_and_a_shrinking_copy_is_flagged(self):
        self.db.executemany("INSERT INTO stop_times VALUES('2026-12-19','12','NOCX','O1',?,'V1',1,'B',10,20,30,'passed')", [(i,) for i in range(2000)]); self.db.commit()
        for i in range(9): histarchive.snapshot(NOW + i * 60)
        self.assertEqual(len([f for f in os.listdir(histarchive.bdir()) if f.startswith("history-")]), histarchive.KEEP_SNAPSHOTS)
        self.db.execute("DELETE FROM stop_times WHERE aimed<1500"); self.db.commit()      # most of the day's rows vanish
        last = histarchive.snapshot(NOW + 10 * 60)[0]
        self.assertFalse(last["ok"]); self.assertIn("fell", last["check"])

    def test_fetch_marker_and_restore_test_show_in_the_status(self):
        os.makedirs(histarchive.adir(), exist_ok=True)
        m = os.path.join(histarchive.adir(), ".fetched"); open(m, "w").close()
        for age, want in ((3600, "ok"), (3 * DAY, "amber"), (5 * DAY, "red")):
            os.utime(m, (NOW - age, NOW - age)); self.assertEqual(histarchive.status(NOW)["fetch_state"], want)
        histarchive.mark_restore_tested(NOW); self.assertFalse(histarchive.status(NOW + DAY)["restore_due"]); self.assertTrue(histarchive.status(NOW + 40 * DAY)["restore_due"])

    def test_month_csv_streams_rows_and_refuses_odd_names(self):
        self.add(NOW - 4 * DAY, n=2); histarchive.copy_positions(NOW)
        text = "".join(histarchive.month_csv("2026-12")).splitlines()
        self.assertEqual((len(text), text[0].split(",")[0]), (3, "time_utc"))
        for bad in ("../x", "2026-1", "2026/12", "2025-01"): self.assertIsNone(histarchive.month_csv(bad))

    def test_nightly_starts_once_a_day_after_half_past_three(self):
        started = []; real = histarchive.start; histarchive.start = lambda now=None: started.append(1)
        try:
            lt = lambda h, m: datetime.datetime(2026, 12, 23, h, m, tzinfo=server.LON)
            histarchive.nightly(lt(3, 10)); self.assertEqual(started, [])
            histarchive.nightly(lt(3, 31)); histarchive.nightly(lt(9, 0)); self.assertEqual(started, [1])
        finally: histarchive.start = real


if __name__ == "__main__": unittest.main()
