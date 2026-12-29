"""The nearest-only widget answer (server.next_near): stop choice, walk, can-I-catch-it, live times and the last-bus warning. Made-up timetable and feed."""
import os, sys, tempfile, time, unittest
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.dirname(HERE))
TMP = tempfile.mkdtemp()
for k, v in (("BODS_API_KEY", "x"), ("DATA_DIR", os.path.join(TMP, "data")), ("TIMETABLE", os.path.join(TMP, "t.json"))): os.environ.setdefault(k, v)
import server, nextbus  # noqa: E402

D = {"date": "2026-12-22",
     "stops": [["H1", 53.0, -1.0, "Home Road", "h1"], ["M1", 53.1, -1.0, "Middle", "m1"], ["W1", 53.2, -1.0, "Work Gate", "w1"]],
     "trips": [["10", "Work", "X", "O", 25200, [0, 1, 2], [25200, 25800, 26400], 0],    # 07:00 from Home Road
               ["10", "Work", "X", "O", 25320, [0, 1, 2], [25320, 25920, 26520], 0],    # 07:02
               ["10", "Work", "X", "O", 28800, [0, 1, 2], [28800, 29400, 30000], 0]]}   # 08:00


D2 = {"date": "2026-12-22",
      "stops": [["A", 53.0, -1.0, "Chestnut Centre", "a"], ["B", 53.0, -1.0008, "Chestnut Centre", "b"], ["N", 53.01, -1.0, "North", "n"], ["S", 52.99, -1.0, "South", "s"], ["Far", 53.0, -1.02, "Chestnut Centre", "f"]],
      "trips": [["10", "North", "X", "O", 25200, [3, 0, 2], [24900, 25200, 25500], 0],     # northbound past A
                ["11", "South", "X", "O", 25260, [2, 1, 3], [24960, 25260, 25560], 0]]}     # southbound past B (80 m west)


# A road running north to south with a stop on each kerb, one a little further along: buses keep left, so the northbound stop (A) is on the west kerb and the southbound one (B) on the east.
D3 = {"date": "2026-12-22",
      "stops": [["A", 53.0000, -1.0003, "Chestnut Centre", "a"], ["B", 53.0007, -0.9997, "Chestnut Centre", "b"], ["N", 53.01, -1.0, "North", "n"], ["S", 52.99, -1.0, "South", "s"]],
      "trips": [["10", "North", "X", "O", 25200, [3, 0, 2], [24900, 25200, 25500], 0],     # northbound past A
                ["11", "South", "X", "O", 25260, [2, 1, 3], [24960, 25260, 25560], 0]]}     # southbound past B


class YourSide(unittest.TestCase):
    """The widget leads with the stop on the person's own side of the road, as the map card does, even when the one across is a few metres nearer."""
    def run_near(self, la, lo, side=0):
        old = (server.timetable, server.fetch_buses, server.weather.forecast, server.match_bus, server.STATE.get("settings"))
        try:
            server.timetable = lambda: D3; server.fetch_buses = lambda a, b: []; server.weather.forecast = lambda a, b: (None, "x")
            server.match_bus = lambda feed, route, origin, start: None; server.STATE["settings"] = {}
            return server.next_near(la, lo, 3, 25000, side)
        finally:
            server.timetable, server.fetch_buses, server.weather.forecast, server.match_bus, server.STATE["settings"] = old

    def test_west_side_walker_gets_the_west_stop_though_the_east_one_is_nearer(self):
        la, lo = 53.0006, -1.0004
        self.assertLess(nextbus._dist(la, lo, 53.0007, -0.9997), nextbus._dist(la, lo, 53.0, -1.0003))   # B is the nearer by distance
        self.assertEqual(nextbus.your_side(D3, 0, 1, la, lo), "a")
        a = self.run_near(la, lo)
        self.assertEqual((a["stop"]["code"], a["label"], a["other"]), ("A", "This side", True))
        b = self.run_near(la, lo, 1)
        self.assertEqual((b["stop"]["code"], b["label"]), ("B", "Other side"))

    def test_east_side_walker_gets_the_east_stop(self):
        la, lo = 53.0001, -0.9996
        self.assertLess(nextbus._dist(la, lo, 53.0, -1.0003), nextbus._dist(la, lo, 53.0007, -0.9997))   # A is the nearer by distance
        a = self.run_near(la, lo)
        self.assertEqual((a["stop"]["code"], a["label"]), ("B", "This side"))
        self.assertEqual(self.run_near(la, lo, 1)["stop"]["code"], "A")

    def test_walk_minutes_round_to_the_nearest_minute_like_the_card(self):
        self.assertEqual([nextbus.walk_mins(m) for m in (10, 105, 232)], [1, 2, 4])   # straight-line metres, detour 1.25, 75 m a minute


class Quicker(unittest.TestCase):
    """live=0 answers from the timetable alone, and close stops share one live call."""
    def test_timetable_only_asks_nothing_outside(self):
        def never(*a): raise AssertionError("asked")
        old = (server.timetable, server.fetch_buses, server.weather.forecast, server.STATE.get("settings"))
        try:
            server.timetable = lambda: D3; server.fetch_buses = never; server.weather.forecast = never; server.STATE["settings"] = {}
            r = server.next_near(53.0001, -0.9996, 3, 25000, 0, False)
            self.assertTrue(r["buses"])
            self.assertFalse(any(b.get("live") for b in r["buses"]))
        finally:
            server.timetable, server.fetch_buses, server.weather.forecast, server.STATE["settings"] = old

    def test_one_live_call_for_stops_side_by_side(self):
        asked, old = [], server.fetch_buses
        try:
            server.fetch_buses = lambda la, lo: asked.append((la, lo)) or []
            server.live_feed(53.0001, -1.0001); server.live_feed(53.0007, -0.9997)
            self.assertEqual(asked, [(53.0, -1.0)])
        finally:
            server.fetch_buses = old


class FeedCache(unittest.TestCase):
    def test_failed_live_calls_do_not_pile_up(self):
        old, olda = server.fetch_buses, server.FEED_AGE
        def boom(la, lo): raise OSError("down")
        try:
            server.fetch_buses = boom; server.FEED_AGE = 0.05; server._FEEDS.clear()
            for k in range(30):
                with self.assertRaises(OSError): server.live_feed(50.0 + k * 0.1, -1.0)
            self.assertEqual(len(server._FEEDS), 30)
            time.sleep(0.1)
            with self.assertRaises(OSError): server.live_feed(60.0, -1.0)
            self.assertEqual(len(server._FEEDS), 1)           # the old empty ones went when the next call came
        finally:
            server.fetch_buses, server.FEED_AGE = old, olda; server._FEEDS.clear()


class OtherSide(unittest.TestCase):
    def test_partner_is_the_opposite_direction_stop_nearby(self):
        self.assertEqual(nextbus.partner_stop(D2, 0), 1)
        self.assertEqual(nextbus.partner_stop(D2, 1), 0)
        self.assertIsNone(nextbus.partner_stop(D2, 4))      # the same name 1.4 km away is too far, and it has no trips
        self.assertIsNone(nextbus.partner_stop(D, 0))        # a single line of stops: nobody across the road

    def test_side_flips_the_answer(self):
        old = (server.timetable, server.fetch_buses, server.weather.forecast, server.match_bus, server.estimate, server.locate, server.STATE.get("settings"))
        try:
            server.timetable = lambda: D2; server.fetch_buses = lambda a, b: []; server.weather.forecast = lambda a, b: (None, "x")
            server.match_bus = lambda feed, route, origin, start: None; server.STATE["settings"] = {}
            a = server.next_near(53.0, -0.9995, 3, 25000)
            # A is northbound, so its own kerb is to the west of the road; this walker is east of the middle of the pair, so B (southbound) is on their side
            self.assertEqual((a["stop"]["code"], a["other"], a["label"]), ("B", True, "This side"))
            b = server.next_near(53.0, -0.9995, 3, 25000, 1)
            self.assertEqual((b["stop"]["code"], b["other"], b["label"]), ("A", True, "Other side"))
            self.assertEqual(b["walk"], 1)
        finally:
            server.timetable, server.fetch_buses, server.weather.forecast, server.match_bus, server.estimate, server.locate, server.STATE["settings"] = old


class NextNear(unittest.TestCase):
    def setUp(self):
        self.old = (server.timetable, server.fetch_buses, server.weather.forecast, server.match_bus, server.estimate, server.locate, server.STATE.get("settings"))
        server.timetable = lambda: D; server.fetch_buses = lambda a, b: []; server.weather.forecast = lambda a, b: (None, "x")
        server.match_bus = lambda feed, route, origin, start: None   # other test files patch these and may leave them behind
        server.STATE["settings"] = {}
        server.STATE["places"] = {"home": "H1", "work": "W1"}

    def tearDown(self):
        server.timetable, server.fetch_buses, server.weather.forecast, server.match_bus, server.estimate, server.locate, server.STATE["settings"] = self.old; server.STATE["places"] = {}

    def test_nearest_stop_with_walk_and_buses_too_soon_marked(self):
        r = server.next_near(53.0, -1.0035, 3, 25200 - 120)   # about 250 m from the stop: a 4 minute walk; 07:00 is 2 min away, 07:02 is 4
        self.assertEqual((r["label"], r["stop"]["code"]), ("Nearest to you", "H1"))
        self.assertEqual(r["walk"], 4)
        self.assertEqual([b["soon"] for b in r["buses"]], [True, False, False])
        self.assertNotIn("ti", r["buses"][0])

    def test_no_location_falls_back_to_the_home_stop_before_midday(self):
        r = server.next_near(None, None, 3, 6 * 3600)
        self.assertEqual((r["label"], r["stop"]["code"]), ("Home stop (no location)", "H1"))
        self.assertNotIn("walk", r)

    def test_nothing_near_says_so_in_the_label(self):
        r = server.next_near(54.5, -1.0, 3, 6 * 3600)
        self.assertEqual(r["label"], "Home stop (nothing near you)")

    def test_a_live_bus_moves_the_time_and_says_how_far_away(self):
        server.fetch_buses = lambda a, b: [{"id": "V", "line": "10", "origin": "O", "aimed": "x", "lat": 53.0, "lon": -1.0, "time": ""}]
        server.match_bus = lambda feed, route, origin, start: feed[0] if start == 25200 else None
        server.estimate = lambda d, trip, bus, j: 240            # 4 minutes late
        server.locate = lambda d, trip, bus, now: (20, 0.0, 25200)
        r = server.next_near(53.0, -1.0, 3, 25200 - 600)
        b = r["buses"][0]
        self.assertTrue(b["live"]); self.assertEqual((b["mins"], b["late"], b["away"]), (14, 4, 0)); self.assertEqual(b["time"], "07:04")
        self.assertNotIn("live", r["buses"][1])
        self.assertEqual(b["veh"], "V")                  # the widget opens this vehicle on the map
        self.assertNotIn("veh", r["buses"][1])           # a scheduled-only bus has none: the tap opens its route instead

    def test_last_bus_warning_only_in_the_evening(self):
        late = 19 * 3600
        D["trips"].append(["10", "Work", "X", "O", late + 600, [0, 1, 2], [late + 600, late + 1200, late + 1800], 0])
        try:
            r = server.next_near(53.0, -1.0, 3, late)
            self.assertIn("last 10 tonight (19:10)", " ".join(r.get("warns") or []))
            self.assertNotIn("warns", server.next_near(53.0, -1.0, 3, 6 * 3600))
        finally: D["trips"].pop()

    def test_a_disruption_is_not_a_widget_line(self):
        old = server.disruptions.view
        server.disruptions.view = lambda: {"items": [{"summary": "Roadworks on the A62", "stops": [str(D["stops"][0][0])], "lines": ["10"]}]}
        try:
            r = server.next_near(53.0, -1.0, 3, 6 * 3600)
            self.assertNotIn("Roadworks", " ".join(r.get("warns") or []))
            self.assertNotIn("warns", r)
        finally: server.disruptions.view = old


def tearDownModule():
    import history
    if history._db["c"]: history._db["c"].close()      # opened by the next-bus lateness lookup
    history._db["c"] = None


if __name__ == "__main__": unittest.main()


class LeaveList(unittest.TestCase):
    """The leave-by widget: next repeats and planned trips, soonest first, the bus marked usual until the hour before."""
    def run_leave(self, rules, rems, now=6 * 3600, found=None, late=None, tomorrow=False):
        import datetime
        old = (server.timetable, server._commute_find, server.STATE.get("commutes"), server.STATE.get("reminders"))
        outside = (server.fetch_buses, server.match_bus, server.estimate)
        try:
            d = {"date": "2026-12-23", "stops": [["H1", 53.0, -1.0, "Chestnut Centre", "h"]], "trips": []}
            server.timetable = lambda: d; server.STATE["commutes"] = rules; server.STATE["reminders"] = rems
            server._commute_find = lambda r, dd, nw: (found, "", 0, None)
            server.fetch_buses = lambda a, b: []; server.match_bus = lambda *a: {} if late is None else {"id": "1"}; server.estimate = lambda *a: late
            return server.leave_list(2, now, datetime.datetime(2026, 12, 23, now // 3600, 0, tzinfo=server.LON), tomorrow)   # a Wednesday
        finally:
            server.timetable, server._commute_find, server.STATE["commutes"], server.STATE["reminders"] = old
            server.fetch_buses, server.match_bus, server.estimate = outside

    def rule(self, name, t, **k):
        r = {"id": name, "name": name, "time": t, "mode": "depart", "on": True, "days": [0, 1, 2, 3, 4, 5, 6]}; r.update(k); return r

    def test_next_two_soonest_first_with_the_bus(self):
        tr = ["328", "Work", "X", "O", 25140, [0], [25140], 0]
        out = self.run_leave([self.rule("Work to Home", 16 * 3600 + 2040), self.rule("Home to Work", 6 * 3600 + 3360), self.rule("Late", 20 * 3600)], [], found=(25140, tr, None, None, 0))
        self.assertEqual([i["name"] for i in out["items"]], ["Home to Work", "Work to Home"])
        a = out["items"][0]
        self.assertEqual((a["leave"], a["line"], a["bus"], a["stop"], a["mins"]), (6 * 3600 + 3360, "328", 25140, "Chestnut Centre", 56))

    def test_tomorrow_lists_scheduled_times_only(self):
        rules = [self.rule("Early", 5 * 3600, days=[3]), self.rule("Today only", 8 * 3600, days=[2]), self.rule("Any", 9 * 3600, jid="j1")]
        rems = [{"kind": "lastbus", "leave": __import__("time").time() + 600, "dest": "X"}]
        out = self.run_leave(rules, rems, now=12 * 3600, late=300, tomorrow=True)    # Wednesday 12:00, so tomorrow is Thursday
        self.assertEqual([(i["name"], i["leave"], i["mins"], i["type"], i["id"]) for i in out["items"]], [("Early", 5 * 3600, 300, "repeat", ""), ("Any", 9 * 3600, 540, "repeat", "j1")])
        self.assertTrue(all("live" not in i for i in out["items"]))
        self.assertEqual(len(self.run_leave(rules, rems, now=12 * 3600)["items"]), 1)    # today unchanged: only the reminder is still ahead

    def test_items_carry_the_type_and_saved_id(self):
        out = self.run_leave([self.rule("Work", 6 * 3600 + 1200, jid="abc")], [])
        self.assertEqual((out["items"][0]["type"], out["items"][0]["id"]), ("repeat", "abc"))

    def test_a_late_bus_moves_the_bus_and_leave_times(self):
        tr = ["328", "Work", "X", "O", 23400, [0], [23400], 0]
        def one(late): return self.run_leave([self.rule("Work", 6 * 3600 + 1200)], [], found=(23400, tr, None, None, 0), late=late)["items"][0]
        a = one(240)
        self.assertEqual((a["live"], a["late"], a["bus"], a["leave"]), (True, 4, 23640, 6 * 3600 + 1440))
        b = one(60)    # under two minutes: on time, nothing moves
        self.assertEqual((b["live"], b["late"], b["bus"], b["leave"]), (True, 1, 23400, 6 * 3600 + 1200))
        self.assertNotIn("live", one(None))

    def test_more_than_an_hour_ahead_is_usual_then_set(self):
        far = self.run_leave([self.rule("A", 9 * 3600)], [])["items"][0]
        near = self.run_leave([self.rule("A", 6 * 3600 + 1800)], [])["items"][0]
        self.assertEqual((far["kind"], near["kind"]), ("usual", "set"))
        self.assertIsNone(far["bus"])      # no bus found: the time is still shown

    def test_paused_and_other_day_repeats_and_past_ones_are_left_out(self):
        out = self.run_leave([self.rule("P", 8 * 3600, on=False), self.rule("D", 8 * 3600, days=[0]), self.rule("Gone", 5 * 3600)], [])
        self.assertEqual(out["items"], [])

    def test_last_bus_reminder_counts_as_planned(self):
        import time as _t
        out = self.run_leave([], [{"kind": "lastbus", "leave": _t.time() + 600, "dest": "Home", "stop": "Market St", "line": "360", "bus": _t.time() + 1500}])
        self.assertEqual((out["items"][0]["kind"], out["items"][0]["name"], out["items"][0]["line"]), ("planned", "Last bus to Home", "360"))

    def test_a_saved_one_off_today_comes_before_a_later_repeat(self):
        import time as _t
        trip = lambda day, leave: {"kind": "trip", "id": "t", "title": "Home → Town", "date": day, "leave": leave,
                                   "legs": [{"r": "328", "o": "O", "s": 25000, "a": "H1", "b": "H2"}], "expires": _t.time() * 1000 + 3600000}
        old = server.STATE.get("journeys")
        server.STATE["journeys"] = {"items": [trip("2026-12-23", 8 * 3600), trip("2026-12-24", 7 * 3600)]}
        try: out = self.run_leave([self.rule("Work", 9 * 3600)], [])
        finally: server.STATE["journeys"] = old
        self.assertEqual([(i["name"], i["leave"], i["kind"]) for i in out["items"]], [("Home → Town", 8 * 3600, "planned"), ("Work", 9 * 3600, "usual")])

    def test_a_one_off_gets_its_bus_and_stop_from_the_timetable(self):
        d = {"stops": [["H1", 53.0, -1.0, "Chestnut Centre", "h"]], "trips": [["328", "Town", "X", "O", 25000, [0], [25140], 0]]}
        it = server.leave_trip(d, {"title": "Home → Town", "leave": 8 * 3600, "legs": [{"r": "328", "o": "O", "s": 25000, "a": "H1"}]}, 0)
        self.assertEqual((it["bus"], it["stop"], it["line"]), (25140, "Chestnut Centre", "328"))
