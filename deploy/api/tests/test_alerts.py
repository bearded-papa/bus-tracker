"""Tests for the alert logic in server.py: daily alert search, alert watcher, notifications and saved logs.

Run from the repo folder (no installs, no network):
    python3 -m unittest discover -s deploy/api/tests -v

Everything runs against a made-up timetable and a fake Gotify/ntfy server on 127.0.0.1.
Passing here does not prove anything about the real timetable, the server or the phone.
"""
import time, datetime
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

# ---- fake Gotify + ntfy: /message always 200, anything else 403 (so ntfy "fails") ----
HITS = []


class Fake(BaseHTTPRequestHandler):
    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0)); body = self.rfile.read(n)
        HITS.append((self.path, self.headers.get("Authorization"), json.loads(body or b"{}")))
        self.send_response(200 if self.path.startswith("/message") else 403); self.end_headers(); self.wfile.write(b"{}")

    def log_message(self, *a): pass


SRV = HTTPServer(("127.0.0.1", 0), Fake)
threading.Thread(target=SRV.serve_forever, daemon=True).start()
PORT = SRV.server_address[1]
TMP = tempfile.mkdtemp()
os.environ.update(BODS_API_KEY="x", DATA_DIR=os.path.join(TMP, "data"), TIMETABLE=os.path.join(TMP, "timetable.json"),
                  GOTIFY_URL=f"http://127.0.0.1:{PORT}", GOTIFY_TOKEN="gt",
                  NTFY_URL=f"http://127.0.0.1:{PORT}/ntfy", NTFY_TOPIC="bus-tracker", NTFY_TOKEN="tk_test",
                  WEATHER_URL="http://127.0.0.1:9/forecast")   # nothing listens there: weather fails fast and the alert goes out without it
import server as m  # noqa: E402  (needs the environment above)

LON = m.LON
TODAY = "2026-11-18"


def hms(h, mi=0, s=0): return h * 3600 + mi * 60 + s


class Clock:
    """Replaces server.datetime so 'now' is a time of day on TODAY (London)."""
    def __init__(self): self.t = hms(12)
    def install(self):
        clock = self

        class DT(datetime.datetime):
            @classmethod
            def now(cls, tz=None):
                b = datetime.datetime(2026, 11, 18, clock.t // 3600, clock.t % 3600 // 60, clock.t % 60, tzinfo=LON)
                return b.astimezone(tz) if tz else b
        m.datetime = type("dt", (), {"datetime": DT, "date": datetime.date, "timezone": datetime.timezone,
                                     "timedelta": datetime.timedelta, "fromisoformat": datetime.datetime.fromisoformat})


CLOCK = Clock(); CLOCK.install()


def stop(i, name, lat=53.6, lon=-1.8): return [i, lat, lon, name]


def trip(route, start, stops, times, origin="S1"): return [route, "X", 0, origin, start, stops, times]


def load(stops, trips):
    d = {"date": TODAY, "stops": stops, "trips": trips}
    m.timetable = lambda: d
    m.TT.stops = {s[0]: i for i, s in enumerate(stops)}
    m.TT.trips = {(str(t[0]).lower(), t[3], t[4]): i for i, t in enumerate(trips)}
    return d


def rule(**k):
    r = {"id": "r1", "name": "Rule", "on": True, "days": list(range(7)), "mode": "arrive", "time": hms(7, 45), "stop": "A", "to": "B", "route": ""}
    r.update(k); return r


class Base(unittest.TestCase):
    def setUp(self):
        HITS.clear(); CLOCK.t = hms(12)
        m.STATE["commutes"] = []; m.STATE["alerts"] = []
        m._last_try.clear(); m._cn_last.clear(); m._al_seen.clear(); m.COMMUTE_NOTE.clear()
        for lst in (m.COMMUTE_LOG, m.NOTIFY_LOG, m.ALERT_LOG): lst.clear()
        m.save_state = lambda s: None
        m.fetch_buses = lambda a, b: []
        self.sent = []
        m.notify = lambda title, message, link=None, priority=8, nprio=4: self.sent.append((title, message, priority, nprio)) or True


class SamePlace(Base):
    def test_same_name_nearby_counts_far_does_not(self):
        d = load([stop("A", "George Street"), stop("A2", "George Street", 53.6003, -1.8004), stop("F", "George Street", 54.5, -1.8), stop("O", "Other")], [])
        self.assertEqual(m._same_place(d, 0), {0, 1})


class DailySearch(Base):
    def setUp(self):
        super().setUp()
        # George Street has a stop on each side (A, A2); Woodhouse Hill too (B, B2). The 328 uses the "other" ones.
        self.d = load([stop("A", "George Street"), stop("A2", "George Street", 53.6003, -1.8004),
                       stop("B", "Woodhouse Hill", 53.7, -1.7), stop("B2", "Woodhouse Hill", 53.7002, -1.7003), stop("T", "Town", 53.9, -1.5)],
                      [trip("328", 0, [1, 3], [hms(6, 59), hms(7, 19)]), trip("328", 1, [1, 3], [hms(7, 17), hms(7, 37)]),
                       trip("328", 2, [1, 3], [hms(7, 50), hms(8, 10)]), trip("363", 3, [0, 4], [hms(6, 30), hms(6, 50)])])

    def test_arrive_by_picks_latest_bus_that_still_arrives_in_time_at_any_stop_of_the_place(self):
        best, why, si, tsi = m._commute_find(rule(), self.d, hms(6, 15))
        self.assertEqual((best[0], best[2]), (hms(7, 17), hms(7, 37)))    # not the 07:50, which arrives after 07:45
        self.assertEqual((self.d["stops"][best[4]][0], self.d["stops"][best[3]][0]), ("A2", "B2"))   # the stops it really uses

    def test_nothing_in_time_says_what_was_seen(self):
        best, why, *_ = m._commute_find(rule(time=hms(6, 40)), self.d, hms(5, 10))
        self.assertIsNone(best)
        self.assertIn("no direct bus found from George Street to Woodhouse Hill", why)
        self.assertIn("4 trips call at George Street", why); self.assertIn("3 of them go on to Woodhouse Hill", why)

    def test_unknown_stop_is_named(self):
        best, why, *_ = m._commute_find(rule(stop="ZZ"), self.d, hms(6, 15))
        self.assertIsNone(best); self.assertIn("not in the server's timetable", why); self.assertIn("ZZ", why)

    def test_leave_at_never_picks_a_bus_hours_later(self):
        d = load([stop("F", "Fartown Bar"), stop("G", "George Street", 53.7, -1.7), stop("T", "Town", 53.9, -1.5)],
                 [trip("328", 0, [0, 1], [hms(23, 8), hms(23, 29)]), trip("363", 1, [0, 2], [hms(20, 13), hms(20, 22)])])
        base = dict(mode="depart", time=hms(20), stop="F", to="G", lead=17 * 60)
        best, why, *_ = m._commute_find(rule(**base), d, hms(19, 45))
        self.assertIsNone(best)                                            # only the 23:08 goes to George Street: too late to count
        best, why, *_ = m._commute_find(rule(route="363", follow=True, **base), d, hms(19, 45))
        self.assertEqual(best[0], hms(20, 13))                              # following the first bus of the journey (a change follows)

    def test_leave_at_only_buses_you_can_reach(self):
        d = load([stop("A", "Stop"), stop("B", "Dest", 53.7, -1.7)],
                 [trip("1", 0, [0, 1], [hms(20, 5), hms(20, 30)]), trip("1", 1, [0, 1], [hms(20, 13), hms(20, 40)])])
        best, *_ = m._commute_find(rule(mode="depart", time=hms(20), lead=17 * 60), d, hms(19, 45))
        self.assertEqual(best[0], hms(20, 13))                              # 12 min walk from 20:00: the 20:05 cannot be reached


class DailyChecks(Base):
    def setUp(self):
        super().setUp()
        self.d = load([stop("A", "George Street"), stop("B", "Woodhouse Hill", 53.7, -1.7)], [trip("328", 0, [0, 1], [hms(7, 17), hms(7, 37)])])

    def run_check(self, r, t):
        m.STATE["commutes"] = [r]; CLOCK.t = t; m.check_commutes()

    def note(self): return m.COMMUTE_NOTE["r1"][1]

    def test_quiet_hours_skip_the_watching_notice_but_still_make_the_alert(self):
        m.STATE["settings"] = {"quiet": {"on": True, "from": "06:00", "to": "07:00"}}
        self.run_check(rule(lead=7 * 60), hms(6, 20))
        self.assertEqual(len(m.STATE["alerts"]), 1); self.assertFalse(self.sent); m.STATE["settings"] = {}

    def test_time_to_get_ready_comes_from_settings(self):
        m.STATE["settings"] = {"alerts": {"ready": 600}}   # 10 min to get ready, walk 2 min stored on the rule
        self.run_check(rule(lead=7 * 60, walk=120), hms(6, 20))
        al = m.STATE["alerts"][0]; self.assertEqual((al["lead"], al["walk"]), (12 * 60, 120))
        self.assertIn("You'll be told by 07:05.", self.sent[0][1]); m.STATE["settings"] = {}

    def test_older_rule_without_a_stored_walk_still_works(self):
        self.assertEqual((m.rule_walk({"lead": 420}), m.rule_lead({"lead": 420})), (120, 420))   # default 5 min
        m.STATE["settings"] = {"alerts": {"ready": 900}}
        self.assertEqual((m.rule_walk({"lead": 420}), m.rule_lead({"lead": 420})), (120, 1020)); m.STATE["settings"] = {}
        self.assertEqual(m.rule_lead({}), 0)

    def test_ready_setting_choices_and_reset(self):
        self.assertEqual(m.alert_cfg()["ready"], 300)
        m.STATE["settings"] = {"alerts": {"ready": 777}}; self.assertEqual(m.alert_cfg()["ready"], 300)   # not one of the choices
        m.STATE["settings"] = {"alerts": {"ready": 600}}; self.assertEqual(m.alert_cfg()["ready"], 600); m.STATE["settings"] = {}

    def test_makes_the_alert_inside_the_window(self):
        self.run_check(rule(lead=7 * 60), hms(6, 20))
        self.assertEqual(len(m.STATE["alerts"]), 1)
        self.assertEqual(m.STATE["alerts"][0]["stop"], "A"); self.assertEqual(m.STATE["alerts"][0]["walk"], 120)
        self.assertIn("watching the 07:17 328 at George Street. You'll be told by 07:10.", self.sent[0][1])
        self.assertEqual((self.sent[0][2], self.sent[0][3]), (4, 2))        # quiet "watching" message: Gotify 4, ntfy low (2)

    def test_waits_outside_the_window(self):
        self.run_check(rule(), hms(5, 0)); self.assertIn("waiting: looks for a bus 06:15 to 07:45", self.note()); self.assertFalse(m.STATE["alerts"])
        m._last_try.clear(); self.run_check(rule(), hms(9, 0)); self.assertFalse(m.STATE["alerts"])

    def test_skips_a_day_it_does_not_run_paused_and_already_made(self):
        self.run_check(rule(days=[0, 1]), hms(6, 20)); self.assertEqual(self.note(), "not a day this one runs (it runs Mon, Tue)")     # 18 Nov 2026 is a Wednesday
        self.run_check(rule(on=False), hms(6, 20)); self.assertEqual(self.note(), "paused")
        self.run_check(rule(last=TODAY), hms(6, 20)); self.assertEqual(self.note(), "alert already made today")
        self.assertFalse(m.STATE["alerts"])

    def test_old_timetable_is_skipped(self):
        self.d["date"] = "2026-11-17"; self.run_check(rule(), hms(6, 20)); self.assertIn("not today", self.note()); self.assertFalse(m.STATE["alerts"])

    def test_log_records_a_result_once_not_every_check(self):
        for t in (hms(5, 0), hms(5, 1), hms(5, 2)): m._last_try.clear(); self.run_check(rule(), t)
        self.assertEqual(len(m.COMMUTE_LOG), 1)

    def test_test_button_sends_nothing_and_saves_nothing(self):
        m.STATE["commutes"] = [rule(), rule(id="r2", name="Bad", stop="ZZ")]
        out = m.test_commutes()
        self.assertIn("would make an alert for the 07:17 328 at George Street", out[0]["text"]); self.assertIn("not in the server's timetable", out[1]["text"])
        self.assertFalse(self.sent); self.assertFalse(m.STATE["alerts"])


class WeekPatterns(unittest.TestCase):
    ROTA = {"days": [0, 1, 2, 3, 5, 6], "weeks": [[2, 3], [0, 1, 5, 6]], "anchor": "2026-11-16"}   # week 1 starts Mon 16 Nov

    def runs(self, r, y, mo, d): return m.rule_runs(r, datetime.date(y, mo, d))

    def test_two_week_rota_follows_the_pattern_from_the_anchor_monday(self):
        r = self.ROTA
        self.assertTrue(self.runs(r, 2026, 11, 18)); self.assertTrue(self.runs(r, 2026, 11, 19))     # Wed, Thu of week 1
        self.assertFalse(self.runs(r, 2026, 11, 17)); self.assertFalse(self.runs(r, 2026, 11, 20))   # Tue, Fri of week 1
        self.assertTrue(self.runs(r, 2026, 11, 23)); self.assertTrue(self.runs(r, 2026, 11, 29))     # Mon, Sun of week 2
        self.assertFalse(self.runs(r, 2026, 11, 25))                                                  # Wed of week 2
        self.assertTrue(self.runs(r, 2026, 12, 2))                                                    # Wed of week 3 = week 1 again

    def test_same_days_every_third_week(self):
        r = {"days": [0], "weeks": [[0], [], []], "anchor": "2026-11-16"}
        self.assertTrue(self.runs(r, 2026, 11, 16)); self.assertFalse(self.runs(r, 2026, 11, 23)); self.assertFalse(self.runs(r, 2026, 11, 30)); self.assertTrue(self.runs(r, 2026, 12, 7))

    def test_dates_before_the_anchor_still_follow_the_pattern(self):
        self.assertFalse(self.runs(self.ROTA, 2026, 11, 11)); self.assertTrue(self.runs(self.ROTA, 2026, 11, 10))   # the week before acts as week 2: Wed 11 Nov no, Tue 10 Nov yes

    def test_a_rule_without_weeks_uses_its_weekdays(self):
        r = {"days": [0, 1, 2, 3, 4]}
        self.assertTrue(self.runs(r, 2026, 11, 18)); self.assertFalse(self.runs(r, 2026, 11, 21))


class FollowShifts(unittest.TestCase):
    SH = {"anchor": "2026-12-14", "pattern": ["-", "-", "7", "7", "7", "-", "-"] + ["7", "7", "-", "-", "-", "8", "-"], "swaps": {"2026-12-16": "-", "2026-12-17": "-"}}

    def setUp(self): self.saved = m.STATE.get("shifts"); m.STATE["shifts"] = self.SH
    def tearDown(self):
        if self.saved is None: m.STATE.pop("shifts", None)
        else: m.STATE["shifts"] = self.saved

    def runs(self, r, y, mo, d): return m.rule_runs(r, datetime.date(y, mo, d))

    def test_a_rule_that_follows_shifts_runs_only_on_shift_days(self):
        r = {"days": [0, 1, 2, 3, 4], "shifts": True}
        self.assertFalse(self.runs(r, 2026, 12, 14))   # Mon week 1: off
        self.assertTrue(self.runs(r, 2026, 12, 18))    # Fri week 1: 7am
        self.assertTrue(self.runs(r, 2026, 12, 21))    # Mon week 2: 7am (its own days would also say yes)
        self.assertTrue(self.runs(r, 2026, 12, 26))    # Sat week 2: 8am (its own days say no)
        self.assertTrue(self.runs(r, 2026, 12, 22))    # Tue week 2: 7am
        self.assertFalse(self.runs(r, 2026, 12, 23))   # Wed week 2: off (its own days would say yes)

    def test_swaps_win_over_the_pattern(self):
        r = {"days": [0, 1, 2, 3, 4], "shifts": True}
        self.assertFalse(self.runs(r, 2026, 12, 16)); self.assertFalse(self.runs(r, 2026, 12, 17))   # 7am days swapped to off

    def test_without_a_rota_it_uses_its_own_days(self):
        m.STATE.pop("shifts", None)
        r = {"days": [0], "shifts": True}
        self.assertTrue(self.runs(r, 2026, 12, 14)); self.assertFalse(self.runs(r, 2026, 12, 15))

    def test_a_rule_that_does_not_follow_ignores_the_rota(self):
        r = {"days": [0]}
        self.assertTrue(self.runs(r, 2026, 12, 14))
        self.assertIn("day off", m.skip_note({"days": [0], "shifts": True}, datetime.date(2026, 12, 14)))


REAL_NOTIFY = m.notify   # Base.setUp swaps m.notify for a recorder; the switch tests need the real one


class Switches(Base):
    """Settings page: Gotify and ntfy can each be switched off."""
    class R:
        status = 200
        def __enter__(self): return self
        def __exit__(self, *a): pass

    def setUp(self):
        super().setUp()
        self.urls = []; self.keep = (m.GURL, m.GTOK, m.NURL, m.NTOPIC, m.safeurl.open_url, m.notify, m.STATE.get("settings"))
        m.GURL, m.GTOK, m.NURL, m.NTOPIC = "http://g", "t", "http://n", "topic"
        m.safeurl.open_url = lambda req, timeout=0, allow_private=False: self.urls.append(req.full_url) or self.R()
        m.notify = REAL_NOTIFY; m.STATE["settings"] = {}

    def tearDown(self):
        m.GURL, m.GTOK, m.NURL, m.NTOPIC, m.safeurl.open_url, m.notify, st = self.keep
        m.STATE["settings"] = st or {}
        m.NOTIFY_LOG.clear(); m.jlog_save("notify", m.NOTIFY_LOG)   # the log file is shared with the fresh-import tests, which look for sends made this second

    def test_both_on_by_default(self):
        self.assertTrue(m.notify("t", "x")); self.assertEqual(sorted(self.urls), ["http://g/message", "http://n"])

    def test_first_choice_ntfy_sends_only_ntfy_when_it_works(self):
        m.STATE["settings"] = {"mode": "ntfy"}
        self.assertTrue(m.notify("t", "x")); self.assertEqual(self.urls, ["http://n"])

    def test_first_choice_gotify_sends_only_gotify_when_it_works(self):
        m.STATE["settings"] = {"mode": "gotify"}
        self.assertTrue(m.notify("t", "x")); self.assertEqual(self.urls, ["http://g/message"])

    def test_first_choice_falls_back_to_the_other_when_it_fails(self):
        m.STATE["settings"] = {"mode": "ntfy"}
        def fake(req, timeout=0, allow_private=False):
            self.urls.append(req.full_url)
            if req.full_url == "http://n": raise OSError("down")
            return self.R()
        m.safeurl.open_url = fake
        self.assertTrue(m.notify("t", "x")); self.assertEqual(self.urls, ["http://n", "http://g/message"])

    def test_first_choice_can_be_a_newer_route_and_backups_follow_in_order(self):
        import unittest.mock as um
        sent = []
        def fake_send(n, title, msg, link, fields): sent.append(n); return (n != "telegram"), "x"
        with um.patch.object(m.providers, "send", fake_send), um.patch.object(m, "extra_set_up", lambda n: n in ("telegram", "email")):
            self.assertEqual(m.ready_routes(), ["gotify", "ntfy", "telegram", "email"])
            m.STATE["settings"] = {"mode": "telegram"}
            self.assertEqual(m.send_order(), ["telegram", "gotify", "ntfy", "email"])
            self.assertTrue(m.notify("t", "x"))   # Telegram fails, Gotify takes over and the rest are not used
            self.assertEqual(sent, ["telegram"]); self.assertEqual(self.urls, ["http://g/message"])
            m.STATE["settings"] = {"mode": "email", "send": {"email": False}}   # a first choice that is switched off is ignored: everything sends at once
            self.assertIsNone(m.send_order())
            m.STATE["settings"] = {}; self.assertIsNone(m.send_order())

    def test_first_choice_ignored_unless_both_are_on(self):
        m.STATE["settings"] = {"mode": "ntfy", "send": {"ntfy": False}}
        self.assertTrue(m.notify("t", "x")); self.assertEqual(self.urls, ["http://g/message"])
        self.assertFalse(m.settings_view()["mode_ready"])

    def test_mode_saved_and_shown_and_bad_value_refused(self):
        m.STATE["settings"] = {}
        self.assertEqual(m.settings_view()["mode"], "both"); self.assertTrue(m.settings_view()["mode_ready"])
        m.STATE["settings"] = {"mode": "nonsense"}; self.assertEqual(m.settings_view()["mode"], "both")

    def test_gotify_off_sends_only_ntfy_and_still_counts_as_sent(self):
        m.STATE["settings"] = {"send": {"gotify": False}}
        self.assertTrue(m.notify("t", "x")); self.assertEqual(self.urls, ["http://n"])

    def test_ntfy_off_sends_only_gotify(self):
        m.STATE["settings"] = {"send": {"ntfy": False}}
        self.assertTrue(m.notify("t", "x")); self.assertEqual(self.urls, ["http://g/message"])

    def test_both_off_sends_nothing_but_does_not_fail_the_alert(self):
        m.STATE["settings"] = {"send": {"gotify": False, "ntfy": False}}
        self.assertTrue(m.notify("t", "x")); self.assertEqual(self.urls, [])

    def test_gotify_off_and_ntfy_failing_is_a_failure_to_retry(self):
        m.STATE["settings"] = {"send": {"gotify": False}}
        def boom(req, timeout=0, allow_private=False): raise OSError("down")
        m.safeurl.open_url = boom
        self.assertFalse(m.notify("t", "x"))

    def test_the_test_message_says_which_is_switched_off(self):
        m.STATE["settings"] = {"send": {"ntfy": False}}
        res = {x["channel"]: x for x in m.notify_test()}
        self.assertEqual(res["ntfy"]["detail"], "switched off in Settings"); self.assertTrue(res["Gotify"]["ok"])


class ConnDetails(Base):
    """Gotify and ntfy details typed into the Settings page: kept in a private file, win over the stack variables, never sent back."""
    def setUp(self):
        super().setUp()
        import tempfile
        self.keep = (m.GURL, m.GTOK, m.NURL, m.NTOPIC, m.NTOK, m.SECRETS_FILE, dict(m.SECRETS), m.safeurl.open_url, m.DATA)
        self.tmp = tempfile.mkdtemp(); m.DATA = self.tmp; m.SECRETS_FILE = self.tmp + "/secrets.json"; m.SECRETS.clear()
        m.GURL, m.GTOK, m.NURL, m.NTOPIC, m.NTOK = "http://stack-g", "stackt", "", "", ""

    def tearDown(self):
        m.GURL, m.GTOK, m.NURL, m.NTOPIC, m.NTOK, m.SECRETS_FILE, sec, m.safeurl.open_url, m.DATA = self.keep
        m.SECRETS.clear(); m.SECRETS.update(sec)
        m.NOTIFY_LOG.clear(); m.jlog_save("notify", m.NOTIFY_LOG)

    def test_stack_variables_are_used_until_the_page_has_a_value(self):
        self.assertEqual((m.gurl(), m.gtok(), m.conn_src("gotify_url")), ("http://stack-g", "stackt", "stack"))
        m.SECRETS["gotify_url"] = "https://page-g/"; m.SECRETS["gotify_token"] = "paget"
        self.assertEqual((m.gurl(), m.gtok(), m.conn_src("gotify_url")), ("https://page-g", "paget", "page"))

    def test_view_never_contains_a_token_or_the_topic(self):
        m.SECRETS.update({"gotify_token": "SECRET-TOKEN", "ntfy_url": "https://n", "ntfy_topic": "SECRET-TOPIC", "ntfy_token": "SECRET-NTOK"})
        v = json.dumps(m.settings_view())
        for secret in ("SECRET-TOKEN", "SECRET-TOPIC", "SECRET-NTOK", "stackt"): self.assertNotIn(secret, v)
        self.assertTrue(m.settings_view()["conn"]["ntfy"]["topic_set"]); self.assertEqual(m.settings_view()["conn"]["ntfy"]["url"], "https://n")

    def test_validation(self):
        self.assertEqual(m.clean_conn("gotify_url", " https://g.example.com/x "), "https://g.example.com/x")
        self.assertEqual(m.clean_conn("ntfy_topic", ""), "")
        for key, bad in (("gotify_url", "ftp://x"), ("gotify_url", "javascript:alert(1)"), ("ntfy_topic", "has space"), ("ntfy_topic", "a/b"), ("gotify_token", "two words"), ("gotify_token", "x" * 201)):
            with self.assertRaises(ValueError): m.clean_conn(key, bad)

    def test_saved_file_is_private_and_survives_a_restart(self):
        m.SECRETS["ntfy_topic"] = "abc"; m._save_secrets()
        self.assertEqual(os.stat(m.SECRETS_FILE).st_mode & 0o777, 0o600)
        m.SECRETS.clear(); m.SECRETS.update(m._load_secrets()); self.assertEqual(m.ntopic(), "abc")

    def test_telegram_pushover_and_email_details_survive_a_restart(self):
        m.SECRETS.update({"tg_chat": "12345", "tg_name": "Alex", "po_user": "u" * 30, "email_to": "p@example.com", "ntfy_topic": "abc"}); m._save_secrets()
        m.SECRETS.clear(); m.SECRETS.update(m._load_secrets())   # what the server does when it starts
        self.assertEqual((m.SECRETS.get("tg_chat"), m.SECRETS.get("tg_name"), m.SECRETS.get("po_user"), m.SECRETS.get("email_to")), ("12345", "Alex", "u" * 30, "p@example.com"))

    def test_send_test_uses_one_route_only_and_ignores_the_switch(self):
        calls = []
        class R:
            status = 200
            def __enter__(s): return s
            def __exit__(s, *a): pass
        m.safeurl.open_url = lambda req, timeout=0, allow_private=False: calls.append(req.full_url) or R()
        m.STATE["settings"] = {"send": {"ntfy": False}}
        m.SECRETS.update({"ntfy_url": "http://n", "ntfy_topic": "t"})
        try:
            r = m.notify_one("ntfy")
            self.assertTrue(r["ok"]); self.assertEqual(calls, ["http://n"])      # sent although switched off, and Gotify was not touched
            self.assertFalse(m.notify_one("nope")["ok"])
        finally: m.STATE["settings"] = {}

    def test_not_set_up_says_what_is_missing(self):
        m.GURL = ""; self.assertIn("needs a URL and a token", m.notify_one("gotify")["detail"])


class LogSettings(Base):
    """Settings > Logs: how many entries each log keeps, and clearing them."""
    def tearDown(self):
        m.STATE["settings"] = {}; m.ALERT_LOG.clear(); m.NOTIFY_LOG.clear(); m.jlog_save("alerts", m.ALERT_LOG); m.jlog_save("notify", m.NOTIFY_LOG)

    def test_defaults_are_what_the_pi_always_kept(self):
        m.STATE["settings"] = {}
        self.assertEqual({v["name"]: v["keep"] for v in m.logs_view()}, {"commute": 80, "alerts": 80, "notify": 60, "timetable": 30})

    def test_keep_changes_how_many_entries_stay(self):
        m.STATE["settings"] = {"logs": {"alerts": 30}}; m.ALERT_LOG.clear()
        for i in range(45): m._alog({"label": "x", "id": "z"}, f"entry {i}")
        self.assertEqual(len(m.ALERT_LOG), 30); self.assertIn("entry 44", m.ALERT_LOG[-1][2])

    def test_bad_keep_falls_back_to_the_default(self):
        m.STATE["settings"] = {"logs": {"alerts": 7, "bogus": 1}}; self.assertEqual(m.log_keep("alerts"), 80)


class Watcher(Base):
    def setUp(self):
        super().setUp()
        self.d = load([stop("F", "Fartown Bar")], [trip("363", 0, [0], [hms(20, 13)])])

    def alert(self, **k):
        a = {"id": "a1", "stop": "F", "route": "363", "origin": "S1", "start": 0, "date": TODAY, "label": "Work → Home: 363 to X at Fartown Bar",
             "lead": 17 * 60, "leave": hms(20), "walk": 12 * 60}
        a.update(k); return a

    def watch(self, t, **k):
        m.STATE["alerts"] = [self.alert(**k)]; CLOCK.t = t; m.check_alerts()

    def test_waits_until_lead_time_before_the_bus(self):
        self.watch(hms(19, 50)); self.assertFalse(self.sent)
        self.assertIn("watching the 20:13 363: scheduled", m.ALERT_LOG[0][2]); self.assertIn("will send by 19:56", m.ALERT_LOG[0][2])

    def test_sends_with_latest_set_off_and_gotify_top_priority(self):
        self.watch(hms(19, 56, 30))
        title, msg, gp, np_ = self.sent[0]
        self.assertEqual(title, "Get ready to leave"); self.assertEqual((gp, np_), (10, 4))   # ntfy 4: plays once (5 rings until dismissed)
        self.assertIn("Leave by 20:00 at the latest to reach Fartown Bar for the 363 due 20:13. 12 min walk. (scheduled)", msg)
        self.assertFalse(m.STATE["alerts"])                                  # done: removed once sent

    def test_never_later_than_the_leave_time(self):
        d = load([stop("F", "Fartown Bar")], [trip("363", 0, [0], [hms(20, 40)])])    # bus far later than leave time + lead
        self.watch(hms(19, 59)); self.assertFalse(self.sent)
        self.watch(hms(20, 0, 5)); self.assertEqual(self.sent[0][0], "Get ready to leave")

    def test_alert_settings_change_lead_and_priority_and_defaults_are_unchanged(self):
        m.STATE["settings"] = {}
        self.watch(hms(20, 11), lead=0, leave=None, walk=None); self.assertEqual(self.sent[0][2:], (8, 4))   # default: bus coming is Gotify 8, ntfy 4
        self.sent.clear(); m.STATE["settings"] = {"alerts": {"lead": 600, "prio": {"coming": "loud"}}}
        self.watch(hms(20, 4), lead=0, leave=None, walk=None); self.assertEqual(self.sent[0][2:], (10, 4))   # 9 min away is inside the 10 min lead
        m.STATE["settings"] = {}

    def test_quiet_priority(self):
        m.STATE["settings"] = {"alerts": {"prio": {"leave": "quiet"}}}
        self.watch(hms(19, 56, 30)); self.assertEqual(self.sent[0][2:], (4, 3)); m.STATE["settings"] = {}

    def test_pause_holds_alerts_back_and_keeps_them(self):
        m.STATE["settings"] = {"pause": -1}
        self.watch(hms(19, 56, 30)); self.assertFalse(self.sent); self.assertTrue(m.STATE["alerts"])   # kept, nothing sent
        m.STATE["settings"] = {}; self.watch(hms(19, 56, 40)); self.assertTrue(self.sent)

    def test_pause_ends_by_itself_and_rejects_nothing_else(self):
        m.STATE["settings"] = {"pause": int(time.time()) - 5}; self.assertFalse(m.paused())
        m.STATE["settings"] = {"pause": int(time.time()) + 600}; self.assertTrue(m.paused()); m.STATE["settings"] = {}
        self.assertEqual(m.pause_until("off"), 0); self.assertEqual(m.pause_until("forever"), -1)
        now = m.datetime.datetime.now(LON).timestamp()   # the test clock, not the real one
        self.assertGreater(m.pause_until("morning"), now); self.assertGreater(m.pause_until("today"), now)
        a = m.pause_until("at:06:30"); self.assertGreater(a, now); self.assertLessEqual(a, now + 86400 + 60)   # the next 06:30, never more than a day away
        self.assertEqual(datetime.datetime.fromtimestamp(a, m.LON).strftime("%H:%M"), "06:30")
        for bad in ("at:25:00", "at:ab", "at:12:61", "nonsense"): self.assertEqual(m.pause_until(bad), 0)

    def test_cfg_ignores_bad_values_and_view_shows_defaults(self):
        m.STATE["settings"] = {"alerts": {"lead": 7, "early": 99, "prio": {"leave": "shout"}, "getoff": "yes"}}
        self.assertEqual(m.alert_cfg(), {"lead": 180, "early": 180, "ready": 300, "prio": {"leave": "loud", "coming": "normal", "off": "normal"}, "getoff": True})
        self.assertEqual(m.settings_view()["alerts_default"]["early"], 180); m.STATE["settings"] = {}

    def test_quiet_hours_never_hold_a_bus_alert(self):
        m.STATE["settings"] = {"quiet": {"on": True, "from": "19:00", "to": "21:00"}}
        self.watch(hms(19, 56, 30)); self.assertTrue(self.sent); m.STATE["settings"] = {}

    def test_quiet_window_crosses_midnight_and_is_off_by_default(self):
        m.STATE["settings"] = {}
        for t in (hms(23), hms(3)): CLOCK.t = t; self.assertFalse(m.quiet_now())
        m.STATE["settings"] = {"quiet": {"on": True}}   # 22:00 to 06:00 by default
        for t, want in ((hms(21, 59), False), (hms(22), True), (hms(3), True), (hms(5, 59), True), (hms(6), False), (hms(12), False)):
            CLOCK.t = t; self.assertEqual(m.quiet_now(), want, t)
        m.STATE["settings"] = {"quiet": {"on": True, "from": "bad", "to": "25:00"}}; CLOCK.t = hms(23); self.assertTrue(m.quiet_now())   # bad times fall back to the defaults
        m.STATE["settings"] = {"quiet": {"on": True, "from": "08:00", "to": "08:00"}}; CLOCK.t = hms(8, 30); self.assertFalse(m.quiet_now())
        m.STATE["settings"] = {}

    def test_stale_timetable_warning_waits_for_quiet_hours_to_end(self):
        keep = (m.TT_PATH, m._last_stale_note); m.TT_PATH = "/nonexistent/timetable.json"; m._last_stale_note = 0.0
        try:
            m.STATE["settings"] = {"quiet": {"on": True}}; CLOCK.t = hms(3); m.check_timetable_age(); self.assertFalse(self.sent)
            CLOCK.t = hms(6, 5); m.check_timetable_age(); self.assertEqual(len(self.sent), 1); self.assertIn("timetable", self.sent[0][1])
        finally: m.TT_PATH, m._last_stale_note = keep; m.STATE["settings"] = {}

    def test_set_off_alert_gets_a_weather_line_when_rain_is_due(self):
        import weather
        from wxdata import raw_forecast
        orig = m.weather.forecast
        m.weather.forecast = lambda lat, lon, now=None: (weather._shape(raw_forecast(wet=range(19, 22), cur_hour=19), lat, lon, 0), "")
        try: self.watch(hms(19, 56, 30))
        finally: m.weather.forecast = orig
        msg = self.sent[0][1]
        self.assertIn("Leave by 20:00 at the latest", msg)
        self.assertIn("Rain around 20:00", msg); self.assertIn("Take a coat.", msg)

    def test_weather_failure_never_stops_the_alert(self):
        self.watch(hms(19, 56, 30))        # WEATHER_URL points at a dead port in these tests
        self.assertEqual(self.sent[0][0], "Get ready to leave"); self.assertNotIn("Take a coat", self.sent[0][1])

    def test_bus_waiting_at_the_station_23_min_early_is_not_due(self):
        orig = (m.fetch_buses, m.match_bus, m.estimate, m.locate)
        m.fetch_buses = lambda a, b: [{}]; m.match_bus = lambda *a: {"lat": 53.6, "lon": -1.8}
        m.estimate = lambda *a: -23 * 60; m.locate = lambda *a: None
        try:
            self.watch(hms(19, 50), lead=None, leave=None, walk=None)          # bus 20:13 reported 23 min early: counted as 3 min early (20:10), not due 19:50
            self.assertFalse(self.sent); self.assertIn("live", m.ALERT_LOG[0][2])
            self.watch(hms(20, 7), lead=None, leave=None, walk=None)           # 20:10 less the 5 min lead = 20:05: now it is time
            self.assertEqual(self.sent[0][0], "Bus coming")
        finally:
            m.fetch_buses, m.match_bus, m.estimate, m.locate = orig

    def test_plain_bus_coming_alert(self):
        self.watch(hms(20, 11), lead=None, leave=None, walk=None, label="363 at Fartown Bar")
        self.assertEqual((self.sent[0][0], self.sent[0][3]), ("Bus coming", 4))

    def test_get_off_alert_waits_then_names_the_stop(self):
        k = dict(lead=None, leave=None, walk=None, off=True, label="Get off at Fartown Bar (363)")
        self.watch(hms(20, 0), **k); self.assertFalse(self.sent)                       # 13 min before: quiet
        self.watch(hms(20, 11), **k)
        title, msg, gp, np_ = self.sent[0]
        self.assertEqual((title, gp, np_), ("Get off soon", 8, 4))
        self.assertIn("Your stop is Fartown Bar: the 363 is about 2 min away (scheduled)", msg)
        self.assertNotIn("Get off at", msg); self.assertFalse(m.STATE["alerts"])       # sent once, then removed

    def test_a_send_that_raises_is_logged_counted_and_given_up_never_silent(self):
        def boom(*a, **k): raise RuntimeError("gotify exploded")
        m.notify = boom; m.ALERT_ERR[:] = [0, ""]
        m.STATE["alerts"] = [self.alert()]; CLOCK.t = hms(19, 56, 30)
        for n in range(1, 5):
            m.check_alerts()
            self.assertEqual(len(m.STATE["alerts"]), 1)                         # kept for another try
            self.assertIn(f"send failed: RuntimeError('gotify exploded') (try {n} of 5)", m.ALERT_LOG[-1][2])
        m.check_alerts()
        self.assertFalse(m.STATE["alerts"]); self.assertIn("given up after 5 tries", m.ALERT_LOG[-1][2])
        self.assertIn("gotify exploded", m.ALERT_ERR[1]); self.assertTrue(m.ALERT_ERR[0])

    def test_one_alert_that_raises_does_not_stop_the_others(self):
        orig = m.match_bus
        m.STATE["alerts"] = [self.alert(id="bad", label="bad one"), self.alert(id="good", label="good one")]
        calls = []
        def flaky(*a):
            calls.append(1)
            if len(calls) == 1: raise ValueError("odd bus data")      # only the first alert's check hits the bad data
            return None
        m.match_bus = flaky
        try:
            CLOCK.t = hms(19, 56, 30); m.check_alerts()
        finally:
            m.match_bus = orig
        self.assertTrue(any("check failed" in x[2] and "odd bus data" in x[2] for x in m.ALERT_LOG))   # the first alert's error is written down
        self.assertEqual([x[0] for x in self.sent], ["Get ready to leave"])                       # the second one still went out

    def test_overdue_alert_says_so_once_and_shows_on_status(self):
        m.notify = lambda *a, **k: False              # the send is refused every time
        m.ALERT_ERR[:] = [0, ""]; m.STATE["alerts"] = [self.alert()]; CLOCK.t = hms(19, 59)
        m.check_alerts()
        self.assertTrue(any(x[2].startswith("not sent: it should have gone by 19:56") for x in m.ALERT_LOG)); self.assertIn("not sent by 19:56", m.ALERT_ERR[1])
        n = sum(1 for x in m.ALERT_LOG if x[2].startswith("not sent"))
        m.check_alerts(); self.assertEqual(sum(1 for x in m.ALERT_LOG if x[2].startswith("not sent")), n)   # not repeated

    def test_drops_an_alert_whose_trip_is_gone_and_says_why(self):
        self.watch(hms(19, 50), start=9); self.assertFalse(m.STATE["alerts"]); self.assertIn("dropped", m.ALERT_LOG[-1][2])


class NotifyReal(unittest.TestCase):
    """notify() is replaced in the other tests, so take the real one from a fresh import."""
    @classmethod
    def setUpClass(cls):
        import importlib.util
        spec = importlib.util.spec_from_file_location("server_real", os.path.join(os.path.dirname(HERE), "server.py"))
        cls.real = importlib.util.module_from_spec(spec); spec.loader.exec_module(cls.real)

    def test_results_logged_per_route_and_ntfy_failure_is_visible(self):
        HITS.clear(); r = self.real
        out = r.notify_test()
        by = {x["channel"]: x for x in out}
        self.assertTrue(by["Gotify"]["ok"]); self.assertFalse(by["ntfy"]["ok"]); self.assertIn("403", by["ntfy"]["detail"])
        ntfy = [h for h in HITS if h[0].startswith("/ntfy")][0]
        self.assertEqual(ntfy[1], "Bearer tk_test"); self.assertEqual((ntfy[2]["topic"], ntfy[2]["priority"]), ("bus-tracker", 4))

    def test_ntfy_priority_by_kind(self):
        HITS.clear(); self.real.notify("Get ready to leave", "x", None, 10, 5)
        self.assertEqual([h[2]["priority"] for h in HITS if h[0].startswith("/ntfy")], [5])


class SavedLogs(unittest.TestCase):
    def test_round_trip_and_cap(self):
        m.jlog_save("t", [[1, "a", "b"]] * 5); self.assertEqual(m.jlog_load("t", 3), [[1, "a", "b"]] * 3)
        self.assertEqual(m.jlog_load("missing", 3), [])

    def test_timetable_load_logged_once_per_file(self):
        # timetable() is replaced by load() in the other tests, so use a fresh copy of the module
        import importlib.util
        with open(m.TT_PATH, "w") as f: json.dump({"date": TODAY, "stops": [stop("A", "x")], "trips": []}, f)
        spec = importlib.util.spec_from_file_location("server_tt", os.path.join(os.path.dirname(HERE), "server.py"))
        t = importlib.util.module_from_spec(spec); spec.loader.exec_module(t)
        t.TT_LOG.clear(); t.TT.mtime = 0
        t.timetable(); t.timetable()
        self.assertEqual(len(t.TT_LOG), 1)



class SkipNote(unittest.TestCase):
    def test_a_week_pattern_names_the_week_and_days(self):
        import datetime as dt
        r = {"days": [0, 1, 2, 3, 4, 5], "weeks": [[0, 1, 2, 3, 4, 5], []], "anchor": "2026-12-14"}
        self.assertIn("week 2 of its 2-week pattern", m.skip_note(r, dt.date(2026, 12, 22)))   # Tuesday of the off week
        self.assertIn("no days", m.skip_note(r, dt.date(2026, 12, 22)))
        self.assertIn("(it runs Mon, Tue)", m.skip_note({"days": [0, 1]}, dt.date(2026, 11, 18)))


def tearDownModule():
    SRV.shutdown(); SRV.server_close()


if __name__ == "__main__":
    unittest.main()


class EarlySetOff(Base):
    """'Set off earlier' notice: leave-at 20:00, 12 min walk. Buses at the stop: 20:08 (needs a 19:54 set-off with the 2 min spare), 20:13 (19:59), 20:31."""
    def setUp(self):
        super().setUp()
        self.d = load([stop("A", "Fartown Bar"), stop("B", "Home", 53.7, -1.7)],
                      [trip("363", 0, [0, 1], [hms(20, 8), hms(20, 30)]), trip("363", 1, [0, 1], [hms(20, 31), hms(20, 50)]), trip("363", 2, [0, 1], [hms(20, 13), hms(20, 40)])])
        self.base = dict(mode="depart", time=hms(20), lead=17 * 60, walk=12 * 60, early=True, early_win=600, early_gap=900)

    def r(self, **k): return rule(**{**self.base, **k})

    def test_bus_that_needs_an_earlier_set_off_is_found(self):
        # normal bus = first reachable at 20:00 (>= 20:14) = 20:31; the 20:13 needs leave 19:59 (1 min earlier), the 20:08 leave 19:54; the latest candidate is the 20:13
        f = m.early_find(self.r(), self.d, hms(18))
        self.assertEqual((f["leave"], f["ts"], f["next"]), (hms(19, 59), hms(20, 13), hms(20, 31)))

    def test_gap_hides_it_when_the_normal_bus_is_close(self):
        f = m.early_find(self.r(early_gap=30 * 60), self.d, hms(18))
        self.assertIsNone(f)                                  # normal bus is only 18 min after the 20:13
        self.assertIsNotNone(m.early_find(self.r(early_gap=0), self.d, hms(18)))   # 0 = always

    def test_window_limits_how_far_back_it_looks(self):
        self.assertEqual(m.early_find(self.r(early_win=300), self.d, hms(18))["ts"], hms(20, 13))   # 5 min: only the 20:13 (1 min earlier) fits
        d2 = load([stop("A", "Fartown Bar"), stop("B", "Home", 53.7, -1.7)], [trip("363", 0, [0, 1], [hms(20, 8), hms(20, 30)]), trip("363", 1, [0, 1], [hms(20, 31), hms(20, 50)])])
        self.assertIsNone(m.early_find(self.r(early_win=300), d2, hms(18)))      # the 20:08 needs 6 min earlier: outside a 5 min window
        self.assertEqual(m.early_find(self.r(early_win=600), d2, hms(18))["ts"], hms(20, 8))

    def test_off_arrive_by_and_no_set_off_alert_do_nothing(self):
        for k in (dict(early=False), dict(mode="arrive", to="B"), dict(lead=0)):
            self.assertIsNone(m.early_find(self.r(**k), self.d, hms(18)))

    def test_nothing_when_the_set_off_time_has_passed(self):
        self.assertIsNone(m.early_find(self.r(), self.d, hms(19, 59, 30)))

    def test_notice_is_sent_once_an_hour_before_and_only_once(self):
        r = self.r(); m.STATE["commutes"] = [r]
        m._early_try.clear(); CLOCK.t = hms(18, 30); m.check_commutes()
        self.assertFalse(self.sent)                                              # leave 19:59: the notice is due from 18:59
        self.assertEqual(r["early_now"]["leave"], hms(19, 59)); self.assertFalse(r["early_now"]["sent"])   # but the card already knows
        m._early_try.clear(); CLOCK.t = hms(19, 0); m.check_commutes()
        self.assertEqual(len(self.sent), 1); self.assertTrue(self.sent[0][0].startswith("Set off earlier today"))
        self.assertIn("Leave by 19:59 (not 20:00)", self.sent[0][1]); self.assertIn("The next bus is 20:31", self.sent[0][1])
        m._early_try.clear(); CLOCK.t = hms(19, 10); m.check_commutes()
        self.assertEqual(len(self.sent), 1)                                      # not again

    def test_under_an_hour_away_it_goes_at_once(self):
        r = self.r(early_win=600); m.STATE["commutes"] = [r]
        m._early_try.clear(); CLOCK.t = hms(19, 40); m.check_commutes()
        self.assertEqual(len(self.sent), 1)

    def test_paused_or_quiet_waits_and_tries_again(self):
        m.STATE["settings"] = {"quiet": {"on": True, "from": "18:00", "to": "19:30"}}
        r = self.r(); m.STATE["commutes"] = [r]
        m._early_try.clear(); CLOCK.t = hms(19, 0); m.check_commutes()
        self.assertFalse(self.sent); self.assertFalse(r["early_now"]["sent"])
        m._early_try.clear(); CLOCK.t = hms(19, 40); m.check_commutes()
        self.assertEqual(len(self.sent), 1); m.STATE["settings"] = {}


class LastBusReminder(Base):
    """The Last bus warning is held on the server and sent once, 45 min before the leave-by time (Gotify/ntfy via notify)."""
    NOW = 1_800_000_000

    def setUp(self):
        super().setUp()
        m.STATE["reminders"] = []; self._paused, self._quiet = m.paused, m.quiet_now
        m.paused = lambda: False; m.quiet_now = lambda: False

    def tearDown(self):
        m.paused, m.quiet_now = self._paused, self._quiet

    def rem(self, **k):
        return m.clean_reminder({"leave": self.NOW + 3600, "dest": "John's", "stop": "Fartown Bar", "walk": 420, "line": "363", "bus": self.NOW + 3900, **k}, self.NOW)

    def test_clean_checks_and_caps(self):
        r = self.rem(dest="x" * 200, line="L" * 40, walk=99999)
        self.assertEqual((len(r["dest"]), len(r["line"]), r["walk"]), (60, 12, 3600))
        for bad in ({"leave": "soon"}, {"leave": self.NOW - 3000}, {"leave": self.NOW + 40 * 3600}, {"dest": " "}):
            with self.assertRaises(ValueError): self.rem(**bad)
        self.assertEqual(self.rem(bus=5)["bus"], 0)        # a bus time far from now is ignored, not trusted

    def test_nothing_before_the_warning_time_then_one_message(self):
        m.STATE["reminders"] = [dict(self.rem(), id="r")]
        m.check_reminders(self.NOW)                          # leave is an hour away: the warning is due in 15 min
        self.assertEqual(self.sent, [])
        m.check_reminders(self.NOW + 16 * 60)
        self.assertEqual(len(self.sent), 1)
        self.assertIn("Leave by", self.sent[0][1]); self.assertIn("last bus to John's", self.sent[0][1]); self.assertIn("Walk 7 min to Fartown Bar", self.sent[0][1])
        m.check_reminders(self.NOW + 20 * 60)
        self.assertEqual(len(self.sent), 1)                  # sent only once

    def test_sent_at_once_when_the_warning_time_has_passed_and_dropped_after_the_leave_time(self):
        m.STATE["reminders"] = [dict(self.rem(leave=self.NOW + 600), id="r")]
        m.check_reminders(self.NOW)
        self.assertEqual(len(self.sent), 1)
        m.check_reminders(self.NOW + 600 + 601)
        self.assertEqual(m.STATE["reminders"], [])

    def test_paused_or_quiet_waits_and_a_failed_send_is_retried(self):
        m.STATE["reminders"] = [dict(self.rem(), id="r")]
        m.paused = lambda: True
        m.check_reminders(self.NOW + 30 * 60); self.assertEqual(self.sent, [])
        m.paused = lambda: False
        m.notify = lambda *a, **k: False
        m.check_reminders(self.NOW + 31 * 60); self.assertFalse(m.STATE["reminders"][0].get("sent"))
        m.notify = lambda title, message, link=None, priority=8, nprio=4: self.sent.append((title, message)) or True
        m.check_reminders(self.NOW + 32 * 60); self.assertEqual(len(self.sent), 1)
