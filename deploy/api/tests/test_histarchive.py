"""The bus record archive (histarchive.py): the nightly copy of raw positions, the clean-up that waits for it, checked snapshots and the status the Admin page shows. Made-up data only."""
import datetime, os, sqlite3, sys, tempfile, time, unittest
from pathlib import Path
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.dirname(HERE))
TMP = tempfile.mkdtemp()
for k, v in (("BODS_API_KEY", "x"), ("DATA_DIR", os.path.join(TMP, "data")), ("TIMETABLE", os.path.join(TMP, "t.json"))): os.environ.setdefault(k, v)
import server, history, histarchive  # noqa: E402

NOW = 1798041600       # 2026-12-23 16:00 UTC
DAY = 86400


class Archive(unittest.TestCase):
    def setUp(self):
        (history._db["c"].close() if history._db["c"] else None); history._db["c"] = None; history.STATE.clear()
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

    def stop(self, n):
        for i in range(n): self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", ("2026-12-22", "12", "N", "O", i, "V", 0, "B", 1, 2, 30, "passed"))
        self.db.commit()

    def test_a_fall_in_raw_positions_after_the_nightly_prune_is_not_a_failed_snapshot_but_a_fall_in_stop_times_is(self):
        self.stop(2000)
        self.db.executemany("INSERT INTO positions(ts, vehicle, route, lat, lon, rec) VALUES(?,?,?,?,?,?)", [(NOW - 5 * DAY + i, "V", "12", 53.0, -1.0, NOW) for i in range(2000)]); self.db.commit()
        self.assertTrue(all(s["ok"] for s in histarchive.snapshot(NOW - 1200)))
        self.db.execute("DELETE FROM positions WHERE ts<?", (NOW - 5 * DAY + 1500,)); self.db.commit()          # what history.prune does once rows are archived
        self.assertTrue(all(s["ok"] for s in histarchive.snapshot(NOW - 900)))
        self.db.execute("DELETE FROM stop_times WHERE aimed<1500"); self.db.commit()
        bad = [s for s in histarchive.snapshot(NOW - 600) if s["name"] == "history"][0]
        self.assertFalse(bad["ok"]); self.assertIn("stop_times rows fell", bad["check"])

    def test_the_restore_check_opens_the_newest_snapshot_and_records_a_pass(self):
        self.assertFalse(histarchive.restore_check(NOW)["ok"])                       # no snapshot yet
        self.stop(50); histarchive.snapshot(NOW - 600)
        r = histarchive.restore_check(NOW); self.assertTrue(r["ok"], r["why"]); self.assertEqual(r["counts"]["stop_times"], 50)
        st = histarchive.status(NOW); self.assertEqual(st["restore_tested"], NOW); self.assertTrue(st["restore_check"]["ok"]); self.assertFalse(st["restore_due"])

    def test_the_restore_check_can_run_in_a_thread_and_says_so_while_it_runs(self):
        import time as _t
        self.stop(50); histarchive.snapshot(NOW - 600)
        self.assertTrue(histarchive.restore_start(NOW)); 
        for _ in range(100):
            if not histarchive.RESTORE["running"]: break
            _t.sleep(0.05)
        st = histarchive.status(NOW); self.assertFalse(st["restore_running"]); self.assertTrue(st["restore_check"]["ok"]); self.assertEqual(st["restore_tested"], NOW)
        histarchive.RESTORE["running"] = True
        try: self.assertFalse(histarchive.restore_start(NOW)); self.assertTrue(histarchive.status(NOW)["restore_running"])
        finally: histarchive.RESTORE["running"] = False

    def test_the_restore_check_fails_on_a_damaged_snapshot_and_records_no_pass(self):
        self.stop(50); histarchive.snapshot(NOW - 600)
        f = os.path.join(histarchive.bdir(), sorted(x for x in os.listdir(histarchive.bdir()) if x.startswith("history-"))[-1])
        with open(f, "r+b") as fh: fh.truncate(2048)
        r = histarchive.restore_check(NOW); self.assertFalse(r["ok"]); self.assertEqual(histarchive.status(NOW)["restore_tested"], 0)

    def test_admin_messages_for_a_silent_fetch_and_a_filling_disk_are_sent_once_a_day(self):
        day = datetime.date.fromtimestamp(NOW).isoformat(); history.ST.update(fetch_told="", forecast_told="")
        self.add(NOW - 4 * DAY, n=3); histarchive.copy_positions(NOW)
        open(os.path.join(histarchive.adir(), ".fetched"), "w").close(); os.utime(os.path.join(histarchive.adir(), ".fetched"), (NOW - 6 * DAY, NOW - 6 * DAY))
        history.archive_watch(NOW); history.archive_watch(NOW)
        self.assertEqual(self.told.count("Bus archive not copied off this server"), 1)
        histarchive.status = (lambda real: lambda now=None: {**real(now), "growth": 10 ** 12})(histarchive.status)
        try: history.archive_watch(NOW)
        finally: import importlib; importlib.reload(histarchive)
        self.assertEqual(self.told.count("Bus archive will fill the disk"), 1)

    def test_finished_days_are_exported_once_by_month_and_a_flush_removes_them(self):
        self.stop(5)                                                                  # service_date 2026-12-22
        self.assertEqual(histarchive.export_records(NOW, "2026-12-23"), 1)
        self.assertEqual(histarchive.export_records(NOW, "2026-12-23"), 0)             # nothing twice
        c = sqlite3.connect(histarchive.rpath("2026-12")); self.assertEqual(c.execute("SELECT COUNT(*) FROM stop_times").fetchone()[0], 5); c.close()
        self.assertEqual(histarchive.export_records(NOW, "2026-12-22"), 0)             # today is not finished: not exported
        self.db.execute("INSERT INTO flush_log(at, kind, who, reason, scope, rows, total, snapshot, prev, hash) VALUES(?,?,?,?,?,?,?,?,?,?)", (int(time.time()) + 5, "flush", "p", "r" * 12, "{}", "{}", 5, "s", "genesis", "h"))
        self.db.execute("DELETE FROM stop_times"); self.db.commit()
        histarchive.export_records(NOW, "2026-12-23")
        c = sqlite3.connect(histarchive.rpath("2026-12")); self.assertEqual(c.execute("SELECT COUNT(*) FROM days").fetchone()[0], 0); c.close()

    def test_the_proof_tables_and_the_timetable_are_kept_and_shown(self):
        tt = os.path.join(TMP, "t.json"); Path(tt).write_text('{"date":"2026-12-23","stops":[],"trips":[]}')
        server.TT_PATH = tt
        self.assertEqual(histarchive.keep_timetable(NOW), 1); self.assertEqual(histarchive.keep_timetable(NOW + 60), 0)    # same content: no second copy
        Path(tt).write_text('{"date":"2026-12-24","stops":[],"trips":[]}')
        self.assertEqual(histarchive.keep_timetable(NOW + 120), 1)
        histarchive.export_proof(NOW)
        c = sqlite3.connect(histarchive.ppath()); self.assertEqual(c.execute("SELECT COUNT(*) FROM method_log").fetchone()[0] >= 0, True); c.close()
        k = histarchive.status(NOW)["kept"]; self.assertEqual(k["timetables"]["count"], 2); self.assertTrue(k["proof"]["bytes"] > 0)
        self.stop(3); histarchive.export_records(NOW, "2026-12-23")
        self.assertEqual(histarchive.status(NOW)["kept"]["records"][0]["stop_times"], 3)

    def test_the_nightly_run_makes_all_the_permanent_copies(self):
        self.stop(4); r = histarchive.run(NOW + DAY * 2)
        self.assertEqual(r.get("records_error"), None, r); self.assertEqual(r.get("proof_error"), None, r)

    def test_the_drive_copy_is_off_until_set_refuses_an_unmounted_folder_and_copies_only_changes(self):
        self.assertIsNone(histarchive.copy_to_drive(NOW)); self.assertFalse(histarchive.status(NOW)["drive"]["set"])
        d = os.path.join(TMP, "drive" + str(id(self))); os.makedirs(d); os.environ["ARCHIVE_COPY_DIR"] = d
        try:
            os.makedirs(histarchive.adir(), exist_ok=True); Path(os.path.join(histarchive.adir(), "positions-2026-12.sqlite")).write_text("x" * 10)
            r = histarchive.copy_to_drive(NOW); self.assertFalse(r["ok"]); self.assertIn("not a mounted drive", r["error"])      # a plain folder is not a mount
            self.assertFalse(os.path.exists(os.path.join(d, "bus-tracker")))
            open(os.path.join(d, ".bus-tracker-ok"), "w").close()
            r = histarchive.copy_to_drive(NOW); self.assertTrue(r["ok"], r); self.assertEqual(r["files"], 1)
            self.assertEqual(Path(os.path.join(d, "bus-tracker", "archive", "positions-2026-12.sqlite")).read_text(), "x" * 10)
            self.assertEqual(histarchive.copy_to_drive(NOW + 60)["files"], 0)                                                 # nothing new: nothing copied
            self.assertTrue(histarchive.status(NOW)["drive"]["set"])
        finally: del os.environ["ARCHIVE_COPY_DIR"]

    def test_a_good_drive_copy_counts_as_a_copy_and_a_failed_one_does_not(self):
        os.makedirs(histarchive.adir(), exist_ok=True)
        import json
        with open(os.path.join(histarchive.adir(), "last_run.json"), "w") as f: json.dump({"at": NOW - 3600, "ok": True, "drive": {"at": NOW - 3600, "ok": True}}, f)
        st = histarchive.status(NOW); self.assertEqual(st["fetch_state"], "ok"); self.assertEqual(st["copied_by"], "drive"); self.assertEqual(st["fetched"], 0)
        with open(os.path.join(histarchive.adir(), "last_run.json"), "w") as f: json.dump({"at": NOW - 3600, "ok": False, "drive": {"at": NOW - 3600, "ok": False, "error": "x"}}, f)
        self.assertEqual(histarchive.status(NOW)["fetch_state"], "never")
        mk = os.path.join(histarchive.adir(), ".fetched"); open(mk, "w").close(); os.utime(mk, (NOW - 3 * DAY, NOW - 3 * DAY))
        self.assertEqual(histarchive.status(NOW)["fetch_state"], "amber"); self.assertEqual(histarchive.status(NOW)["copied_by"], "machine")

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


class PathGuards(unittest.TestCase):
    def test_archive_and_area_paths_stay_inside_their_folders(self):
        import areas
        self.assertTrue(histarchive.apath("2026-12").startswith(histarchive.adir() + os.sep))
        with self.assertRaises(ValueError): histarchive.apath("x/../../..")
        self.assertIsNone(histarchive.month_csv("../../x"))
        self.assertTrue(areas.afile("c1234abcd").startswith(areas.adir() + os.sep))
        with self.assertRaises(ValueError): areas.afile("../secret")


def tearDownModule():
    if history._db["c"]: history._db["c"].close()      # the last test's history file handle
    history._db["c"] = None


if __name__ == "__main__": unittest.main()
