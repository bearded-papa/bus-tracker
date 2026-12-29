"""The lateness recorder (history.py): tiles, matching, passing times, the end-of-day count, status. Made-up data only: proves nothing about the real timetable.
Run: python3 -m unittest discover -s deploy/api/tests -v"""
from pathlib import Path
import os, sqlite3, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.dirname(HERE))
TMP = tempfile.mkdtemp()
for k, v in (("BODS_API_KEY", "x"), ("DATA_DIR", os.path.join(TMP, "data")), ("TIMETABLE", os.path.join(TMP, "t.json"))): os.environ.setdefault(k, v)
import server, history  # noqa: E402

STOPS = [["A", 53.6400, -1.8000, "A"], ["B", 53.6500, -1.8000, "B"], ["C", 53.6500, -1.7800, "C"]]
TRIP = ["12", "Town", "NOCX", "O1", 54000, [0, 1, 2], [54000, 54300, 54600]]   # 15:00 A, 15:05 B, 15:10 C
D = {"date": "2026-12-22", "stops": STOPS, "trips": [TRIP]}
AIMED = "2026-12-22T15:00:00+00:00"


def bus(t, lat, lon, op="NOCX", line="12", vid="V1", origin="O1"):
    return {"id": vid, "line": line, "op": op, "origin": origin, "aimed": AIMED, "lat": lat, "lon": lon, "time": f"2026-12-22T{t}+00:00"}


class Recorder(unittest.TestCase):
    def setUp(self):
        (history._db["c"].close() if history._db["c"] else None); history._db["c"] = None; history.STATE.clear(); history.ST["unm"] = {}; history.IDX.update(mt=None, by={})
        for k in history.ST:
            if isinstance(history.ST[k], int) and k != "on": history.ST[k] = 0
        history.DEP.update(data=os.path.join(TMP, "h" + str(id(self))), key="x", log=lambda *a: None, boxes=lambda: [], tt=lambda: D, lib=server)
        self.db = history.conn()
        self.now = 1766415600   # 2026-12-22 15:00 UTC

    def feed(self, buses):
        return history.process(buses, self.now + 7200, D, 1, self.db)

    def test_tiles_join_overlaps_and_cut_big_areas(self):
        self.assertEqual(len(history.tiles([(53.0, -2.0, 53.2, -1.8), (53.1, -1.9, 53.3, -1.7)])), 1)
        self.assertEqual(len(history.tiles([(53.0, -2.0, 53.1, -1.9), (54.0, -2.0, 54.1, -1.9)])), 2)
        self.assertGreater(len(history.tiles([(52.0, -3.0, 54.0, 0.0)])), 4)
        self.assertEqual(history.tiles([]), [])

    def test_a_bus_leaving_and_passing_a_stop_is_saved_with_its_lateness(self):
        self.feed([bus("15:00:30", 53.6400, -1.8000)])                # at the first stop
        self.feed([bus("15:02:00", 53.6410, -1.8000)])                # moved off: leaves at 15:02 (2 min late)
        self.feed([bus("15:08:00", 53.6505, -1.7999)])                # just past B
        rows = self.db.execute("SELECT stop_idx, kind, planned, actual, gap FROM stop_times ORDER BY stop_idx").fetchall()
        self.assertEqual([r[0] for r in rows], [0, 1])
        self.assertEqual(rows[0][1], "left"); self.assertEqual(rows[0][3] - rows[0][2], 120)
        self.assertEqual(rows[1][1], "passed"); self.assertTrue(120 <= rows[1][3] - rows[1][2] <= 420)
        self.assertEqual(rows[1][4], 360)    # the two sightings it was worked out from were six minutes apart

    def test_the_same_position_twice_saves_nothing_new(self):
        b = bus("15:00:30", 53.6400, -1.8000)
        self.feed([b]); self.feed([b])
        self.assertEqual(self.db.execute("SELECT samples FROM runs").fetchone()[0], 1)

    def test_a_gap_longer_than_ten_minutes_is_not_joined(self):
        self.feed([bus("15:01:00", 53.6410, -1.8000)])
        self.feed([bus("15:20:00", 53.6505, -1.7999)])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM stop_times").fetchone()[0], 0)

    def test_another_operator_on_the_same_route_number_is_not_matched(self):
        self.feed([bus("15:01:00", 53.6410, -1.8000, op="OTHER")])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM runs").fetchone()[0], 0)
        self.assertEqual(history.ST["unmatched"], 1)

    def test_a_bus_far_from_the_line_is_not_on_the_trip(self):
        self.feed([bus("15:01:00", 53.6410, -1.8000)]); self.feed([bus("15:08:00", 53.70, -1.70)])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM stop_times").fetchone()[0], 0)

    def test_end_of_day_marks_seen_partly_and_no_sign(self):
        t2 = ["12", "Town", "NOCX", "O1", 57600, [0, 1, 2], [57600, 57900, 58200]]   # 16:00: never seen
        d = dict(D, trips=[TRIP, t2])
        history.register_day(d, self.db)
        self.feed([bus("15:00:30", 53.6400, -1.8000)]); self.feed([bus("15:01:00", 53.6410, -1.8000)]); self.feed([bus("15:06:00", 53.6505, -1.7999)])   # 2 of 3 stops recorded
        history.close_day("2026-12-22", self.db)
        st = dict(self.db.execute("SELECT planned, status FROM trips").fetchall())
        self.assertEqual(sorted(st.values()), ["none", "seen"])
        self.assertEqual(history.close_day("2026-12-22", self.db), 0)   # only once

    def test_yesterdays_late_trips_are_not_planned_again_today(self):
        d = dict(D, trips=[TRIP, ["12", "x", "NOCX", "O1", -600, [0, 1], [-600, 100]]])
        self.assertEqual(history.register_day(d, self.db), 1)

    def test_status_and_prune(self):
        self.feed([bus("15:01:00", 53.6410, -1.8000)]); self.db.commit()
        s = history.status(); self.assertEqual(s["runs"], 1); self.assertGreater(s["file_bytes"], 0)
        self.assertEqual(set(s["tables"]), {"trips", "gaps", "day_hashes", "flush_log"}); self.assertEqual(sum(x["rows"] for x in s["pos_days"]), s["positions"]); self.assertEqual(len(s["pos_span"]), 2)   # the Data archive page's extra figures
        self.assertEqual(set(s["coverage"]), {"day", "green", "amber", "red", "routes", "list"})
        later = self.now + 7200 + 3 * 86400
        history.prune(later, self.db)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM positions").fetchone()[0], 1)    # not archived yet, so it is kept
        import histarchive; histarchive.copy_positions(later)
        history.prune(later, self.db)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM positions").fetchone()[0], 0)    # archived and counted: now it goes

    def test_the_off_switch_is_remembered(self):
        history.set_on(False); history.ST["on"] = True
        history.init(history.DEP["data"], "x", lambda *a: None, lambda: [], lambda: D, server)
        self.assertFalse(history.ST["on"]); history.set_on(True)

    def test_a_safe_copy_for_backups(self):
        self.feed([bus("15:01:00", 53.6410, -1.8000)])
        self.assertTrue(history.backup()); self.assertTrue(os.path.exists(os.path.join(history.hdir(), "history-backup.sqlite")))

    def test_stale_recorder_message_is_sent_once_and_rearms(self):
        sent = []; old = history.tell; history.tell = lambda a, b: sent.append(a)
        try:
            history.ST.update(started=1000, last_bus=1000, on=True)
            history.watch(1000 + 600); self.assertEqual(sent, [])            # only 10 minutes quiet
            history.watch(1000 + 2000); history.watch(1000 + 2100); self.assertEqual(len(sent), 1)   # told once
            history.ST["last_bus"] = 1000 + 2200; history.watch(1000 + 2300); self.assertEqual(history.ST["stale_told"], 0)   # buses are back
            history.watch(1000 + 2300 + 2000); self.assertEqual(len(sent), 2)
            history.ST["notes"]["stale"] = False; history.ST["stale_told"] = 0; history.watch(1000 + 9000); self.assertEqual(len(sent), 2)   # switched off
        finally: history.tell = old; history.ST["notes"]["stale"] = True

    def test_daily_summary_once_and_only_when_there_is_data(self):
        sent = []; old = history.tell; history.tell = lambda a, b: sent.append((a, b))
        try:
            history.register_day(D, self.db)
            self.feed([bus("15:00:30", 53.6400, -1.8000)]); self.feed([bus("15:01:00", 53.6410, -1.8000)]); self.feed([bus("15:06:00", 53.6505, -1.7999)])
            history.close_day("2026-12-22", self.db)
            self.assertTrue(history.daily_summary("2026-12-22", self.db)); self.assertFalse(history.daily_summary("2026-12-22", self.db))
            self.assertEqual(len(sent), 1); self.assertIn("1 of 1 planned trips seen", sent[0][1])
            history.ST["daily_told"] = ""; history.init(history.DEP["data"], "x", lambda *a: None, lambda: [], lambda: D, server)   # a restart: it remembers it was sent
            self.assertEqual(history.ST["daily_told"], "2026-12-22"); self.assertFalse(history.daily_summary("2026-12-22", self.db)); self.assertEqual(len(sent), 1)
        finally: history.tell = old; history.ST["daily_told"] = ""

    def test_operator_and_stop_tables_csv_and_brief(self):
        for i in range(25):   # 25 stop times for one company: 20 on time, 5 ten minutes late
            self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", ("2026-12-22", "12", "NOCX", "O1", i, "V1", 1, "B", (lambda n: n - (600 if i < 5 else 30))(int(__import__("time").time())), int(__import__("time").time()), 30, "passed"))
        self.db.commit()
        s = history.status(); o = s["operators"][0]
        self.assertEqual((o["op"], o["rows"], o["on_time"]), ("NOCX", 25, 0.8))
        self.assertEqual(s["stops"], [])    # under 30 passes: not shown
        text = history.export_csv(1).splitlines(); self.assertEqual(len(text), 26); self.assertTrue(text[0].startswith("service_date,route"))
        b = history.brief(); self.assertTrue(b["key"]); self.assertIn("disk_low", b)
        self.assertEqual(history.export_csv(99).splitlines()[0], text[0])    # a silly number of days is capped, not an error

    def test_plan_countdown_messages_once_each(self):
        sent = []; old = history.tell; history.tell = lambda a, b: sent.append(a)
        try:
            self.assertEqual(history.plan()["since"], 0); history.check_stages(10 ** 10); self.assertEqual(sent, [])   # nothing before the first bus
            history.ST["since"] = 1000; history.ST["stages_told"] = []
            history.check_stages(1000 + 3600); self.assertEqual(sent, [])
            history.check_stages(1000 + 86400 + 5); history.check_stages(1000 + 86400 + 60); self.assertEqual(sent, ["Bus history: Day 1 check"])
            history.check_stages(1000 + 15 * 86400); self.assertEqual(len(sent), 3)
            p = history.plan(1000 + 100); self.assertEqual([x["told"] for x in p["stages"]], [True, True, True]); self.assertEqual(p["stages"][1]["due"], 1000 + 7 * 86400)
        finally: history.tell = old; history.ST["since"] = 0; history.ST["stages_told"] = []

    def test_suspect_times_are_listed_and_left_out_of_the_averages(self):
        import time as _t
        now = int(_t.time())
        for i in range(40):   # 40 stop times of one company that are 90 minutes late: a bad match, not lateness
            self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", ("2026-12-22", "36", "BAD", "O1", i, "V2", 1, "B", now - 5400, now, 30, "passed"))
        for i in range(25):   # and 25 that are one minute late
            self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", ("2026-12-22", "12", "OKX", "O1", 100 + i, "V1", 1, "B", now - 60, now, 30, "passed"))
        self.db.commit(); s = history.status()
        self.assertEqual([o["op"] for o in s["operators"]], ["OKX"])      # the bad company is not in the averages
        self.assertEqual(s["stops"], [])                                    # 40 suspect passes at stop B do not make it the latest stop
        self.assertEqual(s["suspect_total"], 40)
        self.assertEqual((s["suspects"][0]["route"], s["suspects"][0]["avg_late"], s["suspects"][0]["buses"]), ("36", 90, 1))

    def test_the_current_version_table_counts_only_runs_first_seen_since_the_version_began(self):
        import time as _t
        now = int(_t.time())
        self.db.execute("CREATE TABLE IF NOT EXISTS method_log(version TEXT, at INTEGER, fp TEXT, what TEXT, why TEXT)")
        self.db.execute("INSERT INTO method_log VALUES('4', ?, 'f', 'w', 'y')", (now - 3600,))
        self.db.execute("INSERT INTO method_log VALUES('shift ABCD', ?, 'f', 'w', 'y')", (now - 60,))   # a learned shift must not restart the count
        for veh, seen in (("OLD", now - 7200), ("NEW", now - 1800)):   # one run saved before the version began, one after; both far too late
            self.db.execute("INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?)", ("2026-12-22", "34", "X", "O1", 1, veh, seen, seen, 5))
            for i in range(10):
                self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", ("2026-12-22", "34", "X", "O1", 1, veh, i, "B", now - 5400, now, 30, "passed"))
        self.db.commit(); s = history.status()
        self.assertEqual(s["suspect_total"], 20)                                  # the 7-day table mixes both
        self.assertEqual((s["rows_now"], s["suspects_now_total"]), (10, 10))      # the new table has only the newer run
        self.assertEqual((s["suspects_now"][0]["route"], s["suspects_now"][0]["rows"], s["suspects_now"][0]["share"]), ("34", 10, 1.0))
        self.assertIn("since the newest recorder version began", history.check_report(s))

    def test_a_route_with_nothing_seen_says_what_the_feed_calls_its_lines(self):
        history.ST["live"] = {"NOCX": {"X1": 5, "7": 2}}
        self.db.execute("INSERT INTO trips VALUES(?,?,?,?,?,?,?)", ("2026-12-22", "Yellow Line", "NOCX", "O1", 1000, 5, "none"))
        self.db.execute("INSERT INTO meta VALUES(?,?)", ("closed:2026-12-22", "1")); self.db.commit()
        try:
            r = [x for x in history.status()["routes"] if x["route"] == "Yellow Line"][0]
            self.assertEqual((r["op"], r["live_name"], r["op_lines"]), ("NOCX", False, ["X1", "7"]))
        finally: history.ST["live"] = {}

    def test_routes_the_feed_never_names_are_counted_apart_and_suspect_routes_show_their_share(self):
        import time as _t
        now = int(_t.time()); history.ST["live"] = {"NOCX": {"X1": 5}}; polls = history.ST["polls"]; history.ST["polls"] = 50
        try:
            for n, (r, st) in enumerate((("Yellow Line", "none"), ("Yellow Line", "none"), ("X1", "seen"), ("X1", "seen"), ("X1", "none"))):
                self.db.execute("INSERT INTO trips VALUES(?,?,?,?,?,?,?)", ("2026-12-22", r, "NOCX", "O1", now + n, 5, st))
            self.db.execute("INSERT INTO meta VALUES(?,?)", ("closed:2026-12-22", "1"))
            for i in range(10):    # route 36: 4 of 10 times are 90 minutes late
                self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", ("2026-12-22", "36", "BAD", "O1", i, "V2", 1, "B", now - 5400 if i < 4 else now - 60, now, 30, "passed"))
            self.db.commit(); s = history.status()
            self.assertEqual([x["route"] for x in s["notfeed"]["routes"]], ["Yellow Line"]); self.assertEqual((s["notfeed"]["trips"], s["notfeed"]["of"]), (2, 5))
            self.assertEqual(s["notfeed"]["seen_share"], round(2 / 3, 3))                         # 2 of the 3 trips the feed could show were seen
            self.assertEqual(s["suspects"][0]["share"], 0.4)
        finally: history.ST["live"] = {}; history.ST["polls"] = polls

    def test_a_company_with_lots_of_suspect_times_gets_one_message_a_day_and_routes_are_ranked(self):
        import time as _t
        now = int(_t.time()); told = []; real = history.tell; history.tell = lambda title, text: told.append((title, text))
        keep_min = (history.ODD_MIN_TIMES, history.ODD_MIN_BUSES); history.ODD_MIN_TIMES = history.ODD_MIN_BUSES = 1      # this fixture is small; the sample-size rule has its own tests (OddCompanyAlert)
        try:
            for i in range(60):   # 60 stop times 90 minutes late: a feed quirk
                self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", ("2026-12-22", "36", "BAD", "O1", i, "V2", 1, "B", now - 5400, now, 30, "passed"))
            for i in range(120):  # 120 on time ones on route 12 and 120 five-minute-late ones on route 14
                self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", ("2026-12-22", "12", "OKX", "O1", 1000 + i, "V1", 1, "B", now - 60, now, 30, "passed"))
                self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", ("2026-12-22", "14", "OKX", "O1", 2000 + i, "V3", 1, "B", now - 600, now, 30, "passed"))
            self.db.commit(); history.ST["odd_at"] = 0; history.ST["odd_told"] = set()
            history.feed_watch(now)
            for _ in range(60):
                if told: break
                _t.sleep(0.05)
            self.assertEqual(len(told), 1); self.assertIn("BAD", told[0][0])
            history.ST["odd_at"] = 0; history.feed_watch(now); _t.sleep(0.5); self.assertEqual(len(told), 1)       # not again the same day
            p = history.status()["punctuality"]
            self.assertEqual((p["worst"][0]["route"], p["worst"][0]["on_time"]), ("14", 0.0)); self.assertEqual(p["routes"], 2)   # route 36 is all suspect, so it is not ranked
            self.assertIn("feedcounts", history.status())
        finally: history.tell = real; history.ODD_MIN_TIMES, history.ODD_MIN_BUSES = keep_min

    def test_unmatched_buses_are_counted_once_per_run_and_listed(self):
        for t in ("15:01:00", "15:01:30", "15:02:00"): self.feed([bus(t, 53.6410, -1.8000, line="99", vid="V9")])   # the same unmatched bus on three checks
        self.assertEqual(history.ST["unmatched"], 1)
        self.feed([bus("15:01:00", 53.6410, -1.8000)])
        self.db.commit(); u = history.status()["unmatched_routes"]
        self.assertEqual((u[0]["route"], u[0]["buses"]), ("99", 1)); self.assertEqual(history.ST["matched"], 1)
        self.assertEqual(u[0]["why"], "line")                                  # no route 99 in the test timetable
        self.feed([bus("15:03:00", 53.6410, -1.8000, line="99", vid="V8", origin="9999NOWHERE")])
        self.db.commit(); st = history.status()
        self.assertEqual(st["outside"], 1)                                     # starts at a stop that is not in the downloaded areas
        self.assertLess(st["matched_share"], st["matched_share_inside"])


    def test_one_slow_box_does_not_lose_the_whole_check(self):
        calls = []
        def flaky(box):
            calls.append(box)
            if box == "b1" and calls.count("b1") == 1: raise TimeoutError("slow")      # first try of b1 times out, the retry works
            if box == "b3": raise TimeoutError("always slow")                            # b3 never answers
            return [bus("15:01:00", 53.6410, -1.8000, vid="V" + box)]
        old = (history.fetch, history.tiles); history.fetch = flaky; history.tiles = lambda b: b
        history.DEP.update(boxes=lambda: ["b1", "b2", "b3"])
        try:
            history.poll_once(self.now + 7200)                                           # does not raise: two of three boxes answered
            self.assertEqual(history.ST["box_errors"], 1)
            self.assertEqual(history.ST["buses"], 2)
            history.fetch = lambda box: (_ for _ in ()).throw(TimeoutError("down"))
            with self.assertRaises(TimeoutError): history.poll_once(self.now + 7300)     # every box failed: the feed is down
        finally:
            history.fetch, history.tiles = old


    def test_a_suspect_route_gives_one_worked_example(self):
        import time as _t
        now = int(_t.time()); day = _t.strftime("%Y-%m-%d", _t.gmtime(now))
        for i in range(3): self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", (day, "34", "FLDS", "O1", now - 3600, "V9", i, "A", now - 3600 + i * 300, now - 3600 + i * 300 + (86000 if i else 60), 30, "passed"))
        self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", (day, "34", "FLDS", "O1", now - 7200, "V8", 0, "A", now - 7200, now - 7200 + 3, 30, "left"))
        self.db.commit()
        x = history.example("34"); self.assertEqual(x["vehicle"], "V9"); self.assertEqual(len(x["rows"]), 3); self.assertEqual(x["suspect_rows"], 2)
        self.assertEqual([r["suspect"] for r in x["rows"]], [False, True, True]); self.assertEqual(history.example("nope")["rows"], [])

    def test_a_leap_along_the_trip_in_one_check_is_not_stamped_as_every_stop_passed(self):
        history.ST["jumps"] = 0
        self.feed([bus("15:00:30", 53.6400, -1.8000)])
        self.feed([bus("15:01:00", 53.6500, -1.7800)])              # 30 s later the position is at the last stop: ten minutes of timetable in half a minute
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM stop_times").fetchone()[0], 0); self.assertEqual(history.ST["jumps"], 1)
        self.feed([bus("15:02:00", 53.6500, -1.7800)])              # nothing more to record from there either
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM stop_times").fetchone()[0], 0)

    def test_a_company_whose_planned_start_runs_an_hour_out_is_corrected_once_enough_buses_show_it(self):
        history.SHIFT.clear(); history.EVID.clear()
        EARLY = ["12", "Town", "NOCX", "O1", 50400, [0, 1, 2], [50400, 50700, 51000]]          # the trip an hour before: 14:00
        D2 = {"date": "2026-12-22", "stops": STOPS, "trips": [EARLY, TRIP]}
        def one(vid, t, lat, lon, aimed): b = bus(t, lat, lon, vid=vid); b["aimed"] = aimed; return b
        for i in range(8):                                                                       # the feed says 14:00; the bus really starts the 15:00 trip
            history.process([one("V%d" % i, "15:00:30", 53.6400, -1.8000, "2026-12-22T14:00:00+00:00")], self.now + 7200, D2, 1, self.db)
        self.assertEqual(history.SHIFT.get("NOCX"), 3600)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM method_log WHERE version='shift NOCX'").fetchone()[0], 1)       # the change is dated in the method log
        history.process([one("V9", "15:00:30", 53.6400, -1.8000, "2026-12-22T14:00:00+00:00")], self.now + 7300, D2, 1, self.db)
        history.process([one("V9", "15:02:00", 53.6410, -1.8000, "2026-12-22T14:00:00+00:00")], self.now + 7400, D2, 1, self.db)
        r = self.db.execute("SELECT planned, actual FROM stop_times WHERE vehicle='V9'").fetchall()
        self.assertEqual(len(r), 1); self.assertEqual(r[0][1] - r[0][0], 120)                   # planned 15:00, left 15:02: two minutes late, not an hour
        history.SHIFT.clear(); history.EVID.clear()

    def test_a_run_far_from_its_matched_trip_is_saved_under_the_trip_it_really_fits(self):
        history.SHIFT.clear(); history.EVID.clear(); history.ST["refit"] = 0
        EARLY = ["12", "Town", "NOCX", "O1", 50400, [0, 1, 2], [50400, 50700, 51000]]          # 14:00; the feed's planned start (stale) says 14:00 but the bus starts the 15:00 trip
        D2 = {"date": "2026-12-22", "stops": STOPS, "trips": [EARLY, TRIP]}
        def one(t, lat, lon): b = bus(t, lat, lon, vid="R1"); b["aimed"] = "2026-12-22T14:00:00+00:00"; return b
        history.process([one("15:00:30", 53.6400, -1.8000)], self.now + 7200, D2, 1, self.db)
        history.process([one("15:02:00", 53.6410, -1.8000)], self.now + 7300, D2, 1, self.db)
        r = self.db.execute("SELECT planned, actual FROM stop_times WHERE vehicle='R1'").fetchall()
        self.assertEqual(len(r), 1); self.assertEqual(r[0][1] - r[0][0], 120); self.assertEqual(history.ST["refit"], 1)     # two minutes late on the 15:00 trip, not an hour
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM runs WHERE vehicle='R1' AND aimed=?", (int(server.parse_time("2026-12-22T15:00:00+00:00").timestamp()),)).fetchone()[0], 1)    # saved under the 15:00 start
        history.EVID.clear()

    def test_a_run_with_no_better_trip_stays_as_matched(self):
        history.SHIFT.clear(); history.EVID.clear(); history.ST["refit"] = 0
        EARLY = ["12", "Town", "NOCX", "O1", 36000, [0, 1, 2], [36000, 36300, 36600]]          # 10:00: nothing near 15:00 to fit
        D2 = {"date": "2026-12-22", "stops": STOPS, "trips": [EARLY]}
        b = bus("15:00:30", 53.6400, -1.8000, vid="R2"); b["aimed"] = "2026-12-22T10:00:00+00:00"
        history.process([b], self.now + 7200, D2, 1, self.db)
        self.assertEqual(history.ST["refit"], 0); history.EVID.clear()

    def test_buses_that_fit_the_timetable_as_given_never_switch_a_correction_on(self):
        history.SHIFT.clear(); history.EVID.clear()
        for i in range(12):
            history.process([bus("15:00:30", 53.6400, -1.8000, vid="W%d" % i)], self.now + 7200, D, 1, self.db)
        self.assertEqual(history.SHIFT, {}); self.assertEqual(history.EVID["NOCX"]["ok"], 12)
        history.EVID.clear()

    def test_a_planned_start_with_yesterdays_date_is_moved_to_the_right_day(self):
        b = bus("15:00:30", 53.6400, -1.8000); b["aimed"] = "2026-12-21T15:00:00+00:00"            # the right time of day, a day early
        history.process([b], self.now + 7200, D, 1, self.db)
        b2 = bus("15:02:00", 53.6410, -1.8000); b2["aimed"] = "2026-12-21T15:00:00+00:00"
        history.process([b2], self.now + 7300, D, 1, self.db)
        r = self.db.execute("SELECT planned, actual FROM stop_times").fetchall()
        self.assertEqual(len(r), 1); self.assertEqual(r[0][1] - r[0][0], 120)                      # two minutes late, not 24 hours

    def test_what_the_feed_says_about_a_run_is_kept_once_and_shown_in_the_example(self):
        b = bus("15:00:30", 53.6400, -1.8000); b["ref"] = {"DatedVehicleJourneyRef": "VJ42", "BlockRef": "B7"}
        self.feed([b]); self.feed([dict(b, time="2026-12-22T15:01:00+00:00")])
        r = self.db.execute("SELECT route, raw_aimed, matched, refs FROM feed_refs").fetchall()
        self.assertEqual(len(r), 1); self.assertEqual(r[0][0], "12"); self.assertEqual(r[0][1], AIMED); self.assertEqual(r[0][2], 1); self.assertIn("VJ42", r[0][3])
        import time as _t
        ae = self.db.execute("SELECT aimed FROM feed_refs").fetchone()[0]; day = _t.strftime("%Y-%m-%d", _t.gmtime(_t.time()))
        self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", (day, "12", "NOCX", "O1", ae, "V1", 1, "B", int(_t.time()) - 4000, int(_t.time()) - 100, 30, "passed")); self.db.commit()
        self.assertEqual(history.example("12")["sent"]["DatedVehicleJourneyRef"], "VJ42")                 # shown on the example run
        u = bus("15:00:30", 53.6400, -1.8000, line="99", vid="V2"); u["ref"] = {"BlockRef": "B8"}
        self.feed([u]); self.assertEqual(self.db.execute("SELECT matched FROM feed_refs WHERE route='99'").fetchone()[0], 0)    # an unmatched bus keeps its references too

    def test_a_new_timetable_file_keeps_running_buses_on_their_trips_and_never_raises(self):
        """At midnight a different timetable file is loaded: the remembered trip positions must follow the trips, not stay as list positions (that was an IndexError for nearly an hour)."""
        OTHER = ["99", "Elsewhere", "NOCX", "O9", 40000, [0, 1], [40000, 40300]]
        self.feed([bus("15:00:30", 53.6400, -1.8000)])                                         # run starts on file 1 (trip 0)
        D2 = {"date": "2026-12-23", "stops": STOPS, "trips": [OTHER, TRIP]}                    # file 2: the same trip is now position 1
        history.process([bus("15:02:00", 53.6410, -1.8000)], self.now + 7300, D2, 2, self.db)
        history.process([bus("15:08:00", 53.6505, -1.7999)], self.now + 7500, D2, 2, self.db)
        rows = self.db.execute("SELECT route, stop_idx FROM stop_times ORDER BY stop_idx").fetchall()
        self.assertEqual([r[0] for r in rows], ["12"] * len(rows)); self.assertTrue(rows)       # the stop times belong to route 12, not to the other trip
        D3 = {"date": "2026-12-24", "stops": STOPS, "trips": [OTHER]}                          # file 3 is shorter and lacks the trip: no IndexError, the run is simply matched again (and not found)
        history.process([bus("15:09:00", 53.6506, -1.7990)], self.now + 7600, D3, 3, self.db)
        self.assertTrue(all(v["ti"] is None for v in history.STATE.values()))

    def test_the_web_status_is_kept_answered_at_once_and_pending_while_the_first_one_is_worked_out(self):
        import time as _t
        real, oldw = history.status, history.WAIT
        history.CACHE.update(v=None, at=0, busy=False); history.WAIT = 0.05
        def slow(): _t.sleep(0.4); return {"rows": 7}
        history.status = slow
        try:
            r = history.status_cached(); self.assertTrue(r["pending"]); self.assertIn("on", r)            # no answer yet: pending, but the live switches are there
            for _ in range(50):
                if not history.CACHE["busy"]: break
                _t.sleep(0.05)
            r = history.status_cached(); self.assertEqual(r["rows"], 7); self.assertNotIn("pending", r)    # worked out: sent at once
            history.ST["on"] = not history.ST["on"]; self.assertEqual(history.status_cached()["on"], history.ST["on"])   # live fields are never stale
            history.ST["on"] = not history.ST["on"]
            history.CACHE["at"] = 0; t0 = _t.time(); r = history.status_cached(); self.assertLess(_t.time() - t0, 0.3); self.assertEqual(r["rows"], 7)   # old answer: sent at once, refreshed behind it
        finally:
            history.status, history.WAIT = real, oldw
            for _ in range(50):
                if not history.CACHE["busy"]: break
                _t.sleep(0.05)
            history.CACHE.update(v=None, at=0, busy=False)



class BusRecordSwitch(unittest.TestCase):
    """The bus record switch: BUS_RECORD first, then 'this server already has a record', otherwise off."""
    def setUp(self):
        self.d = tempfile.mkdtemp(); self.env = os.environ.pop("BUS_RECORD", None)
    def tearDown(self):
        os.environ.pop("BUS_RECORD", None)
        if self.env is not None: os.environ["BUS_RECORD"] = self.env
    def _record(self):
        os.makedirs(os.path.join(self.d, "history")); open(os.path.join(self.d, "history", "history.sqlite"), "w").close()
    def test_fresh_server_is_off(self):
        i = history.switch_info(self.d); self.assertFalse(i["on"]); self.assertEqual(i["source"], "default")
    def test_existing_record_stays_on(self):
        self._record(); i = history.switch_info(self.d); self.assertTrue(i["on"]); self.assertEqual(i["source"], "existing")
    def test_environment_wins_both_ways(self):
        os.environ["BUS_RECORD"] = "1"; i = history.switch_info(self.d); self.assertTrue(i["on"]); self.assertEqual(i["source"], "env")
        self._record(); os.environ["BUS_RECORD"] = "off"; self.assertFalse(history.switch_info(self.d)["on"])
    def test_an_old_saved_file_is_ignored(self):
        Path(os.path.join(self.d, "bus-record.json")).write_text('{"on": true}')
        self.assertFalse(history.switch_info(self.d)["on"])
    def test_brief_when_off(self):
        history.ENABLED = False
        try: b = history.brief()
        finally: history.ENABLED = True
        self.assertTrue(b["off"]); self.assertFalse(b["on"]); self.assertFalse(b["key"])


class SuspectDaysAndReport(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("CREATE TABLE stop_times(service_date,route,operator,origin,vehicle,stop,planned,actual,kind,gap)")
        for d, bad in (("2026-12-23", 10), ("2026-12-24", 2)):
            for i in range(40): self.db.execute("INSERT INTO stop_times VALUES(?,?,?,?,?,?,?,?,?,?)", (d, "384", "X", "o", "v", "s", 1000, 1000 + (5000 if i < bad else 60), "passed", 0))
    def tearDown(self): self.db.close()
    def test_suspect_share_per_day_with_worst_routes(self):
        days = history.suspect_days(self.db)
        self.assertEqual([x["date"] for x in days], ["2026-12-23", "2026-12-24"])
        self.assertEqual((days[0]["suspect"], days[0]["rows"], days[0]["share"]), (10, 40, 0.25))
        self.assertEqual(days[1]["worst"][0]["route"], "384"); self.assertLess(days[1]["share"], days[0]["share"])
    def test_report_shows_a_small_share_with_decimals(self):
        txt = history.check_report({"suspect_days": [{"date": "2026-12-24", "rows": 694079, "suspect": 1241, "share": 0.0018, "worst": []}]})
        self.assertIn("1241 of 694079 (0.18%)", txt)
    def test_report_text_has_the_sections_and_survives_missing_fields(self):
        txt = history.check_report({"on": True, "suspect_days": history.suspect_days(self.db), "gaps": [], "proof": {"method_log": [{"version": "4", "at": 1000, "what": "w"}]}})
        for part in ("BUS HISTORY CHECK REPORT", "RECORDER VERSIONS", "SUSPECT TIMES", "2026-12-23: 10 of 40 (25.00%)", "TIMES RECORDING STOPPED", "- none", "COPIES AND ARCHIVE"): self.assertIn(part, txt)
        self.assertIn("BUS HISTORY CHECK REPORT", history.check_report({}))


class OddCompanyAlert(unittest.TestCase):
    def test_small_sample_does_not_alarm(self):
        self.assertFalse(history.odd_company(210, 148, 2))        # the 9C case: two buses, 210 times
        self.assertFalse(history.odd_company(400, 300, 8))        # too few times
    def test_a_real_feed_problem_still_does(self):
        self.assertTrue(history.odd_company(2000, 900, 30))
    def test_a_small_share_does_not(self):
        self.assertFalse(history.odd_company(5000, 200, 30))


def tearDownModule():
    if history._db["c"]: history._db["c"].close()      # the last test's history file handle
    history._db["c"] = None


if __name__ == "__main__":
    unittest.main()
