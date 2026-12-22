"""The home screen widget: its key, what it is told, and that the key opens nothing else."""
import http.client, json, os, unittest
from unittest import mock

import test_alerts as ta
import test_accounts_http as tah
import widget as w

m, hms, stop, trip = ta.m, ta.hms, ta.stop, ta.trip
hm = lambda t: f"{t // 3600:02d}:{t % 3600 // 60:02d}"


def j(due, walk=360, **k): return {"name": "Work", "line": "501", "stop": "Clock Tower", "due": due, "walk": walk, "late": 0, "to": "Town", "arr": due + 780, "next": due + 1260, "link": "/#x", **k}


class Cards(unittest.TestCase):
    def test_a_journey_goes_leave_then_bus_then_gone(self):
        due = hms(7, 48); cs = w.cards([j(due)], hm, "quiet")
        self.assertEqual([c["kind"] for c in cs], ["leave", "bus", "gone", "quiet"])
        leave = due - 360 - 60
        self.assertEqual((cs[0]["from"], cs[0]["until"], cs[0]["count"]), (leave - 3600, leave, leave))
        self.assertEqual((cs[1]["from"], cs[1]["until"], cs[1]["count"]), (leave, due, due))
        self.assertEqual(cs[2]["until"], due + 780)
        self.assertEqual(cs[0]["text"], "501 from Clock Tower at 07:48. On time.")
        self.assertEqual(cs[2]["text"], "It reaches Town at 08:01. Missed it? The next is at 08:09.")

    def test_lateness_words(self):
        for late, say in ((None, "Timetable time"), (0, "On time"), (80, "On time"), (540, "Running 9 min late"), (-180, "Running 3 min early")): self.assertEqual(w._late({"late": late}), say)

    def test_cards_never_overlap(self):
        a = hms(8); cs = w.cards([j(a), j(a + 300, name="Same time"), j(a + 2400, name="Later")], hm)
        timed = cs[:-1]
        self.assertNotIn("Same time", [c["name"] for c in timed]); self.assertIn("Later", [c["name"] for c in timed])
        for x, y in zip(timed, timed[1:]): self.assertLessEqual(x["until"], y["from"])
        self.assertTrue(all(c["until"] > c["from"] for c in timed))

    def test_no_walk_and_no_arrival(self):
        cs = w.cards([j(hms(8), 0, arr=0, next=0)], hm)
        self.assertEqual([c["kind"] for c in cs], ["bus", "gone", "quiet"]); self.assertEqual(cs[1]["text"], ""); self.assertEqual(cs[1]["until"], hms(8) + w.MISSED)

    def test_next_check(self):
        cs = w.cards([j(hms(8))], hm)
        self.assertEqual(w.next_check(cs, hms(7, 30)), w.SOON)
        self.assertEqual(w.next_check(cs, hms(3)), w.IDLE)
        self.assertEqual(w.next_check(cs, cs[0]["from"] - 200), 200)
        self.assertEqual(w.next_check(cs, cs[0]["from"] - 5), 60)


class View(ta.Base):
    def setUp(self):
        super().setUp()
        self.d = ta.load([stop("A", "Clock Tower"), stop("B", "Town", 53.65, -1.78)],
                         [trip("501", hms(7, 48), [0, 1], [hms(7, 48), hms(8, 1)]), trip("501", hms(8, 9), [0, 1], [hms(8, 9), hms(8, 22)])])
        p = mock.patch.object(m.weather, "forecast", return_value=(None, "")); self.fc = p.start(); self.addCleanup(p.stop)
        # other test files leave their own fake live buses on the server, so set "no live bus" here
        for name, value in (("fetch_buses", []), ("match_bus", None)):
            q = mock.patch.object(m, name, return_value=value); q.start(); self.addCleanup(q.stop)

    def rule(self, **k): return {"id": "r1", "name": "Work", "stop": "A", "to": "B", "mode": "depart", "route": "", "days": [0, 1, 2, 3, 4], "time": hms(7, 40), "walk": 360, "lead": 660, "on": True, **k}
    def at(self, t, **k): m.STATE["commutes"] = [self.rule(**k)]; ta.CLOCK.t = t; return m.widget_view()
    def shown(self, v): return next((c for c in v["cards"] if c["from"] <= v["now"] < c["until"]), v["cards"][-1])

    def test_leave_card_before_the_bus(self):
        v = self.at(hms(7, 30)); c = self.shown(v)
        self.assertTrue(v["ok"]); self.assertEqual((c["kind"], c["count"] - v["now"]), ("leave", 11 * 60)); self.assertIn("501 from Clock Tower at 07:48. Timetable time.", c["text"])

    def test_live_bus_moves_the_times(self):
        late = {"line": "501"}
        with mock.patch.object(m, "match_bus", return_value=late), mock.patch.object(m, "estimate", return_value=540):
            c = self.shown(self.at(hms(7, 30)))
        self.assertIn("at 07:57. Running 9 min late.", c["text"])

    def test_after_the_bus_and_after_arriving(self):
        self.assertEqual(self.shown(self.at(hms(7, 50)))["kind"], "gone")
        self.assertIn("The next is at 08:09", self.shown(self.at(hms(7, 50)))["text"])
        self.assertEqual(self.shown(self.at(hms(8, 5)))["text"], "Next: Work, tomorrow, leave at 07:40.")

    def test_arrive_by(self):
        self.assertIn("at 07:48", self.shown(self.at(hms(7, 30), mode="arrive", time=hms(8, 15)))["text"])

    def test_quiet_before_paused_and_other_days(self):
        self.assertEqual(self.shown(self.at(hms(5)))["text"], "Next: Work. Leave at 07:41 for the 501 at 07:48.")
        self.assertEqual(self.shown(self.at(hms(7, 30), on=False))["text"], "No saved journeys coming up.")
        self.assertEqual(self.shown(self.at(hms(7, 30), days=[4]))["text"], "Next: Work, Fri, leave at 07:40.")   # TODAY is a Wednesday

    def test_yesterdays_timetable_is_not_used(self):
        self.d["date"] = "2026-11-17"
        with mock.patch.object(m, "timetable", return_value=self.d): v = self.at(hms(7, 30))
        self.assertFalse(v["ok"]); self.assertIn("isn't loaded", self.shown(v)["text"])

    def test_rain_note(self):
        self.fc.return_value = ({"hours": [{"t": "2026-11-18T07:00", "mm": 0.6, "pp": 80, "ic": "🌧"}]}, "")
        self.assertEqual(self.shown(self.at(hms(7, 30)))["note"], "Rain likely around 07:00. Take a coat.")

    def test_a_broken_repeat_or_slow_feed_does_not_break_it(self):
        m.STATE["commutes"] = [self.rule(stop="ZZ", id="bad"), self.rule()]; ta.CLOCK.t = hms(7, 30)
        import time
        with mock.patch.object(m, "fetch_buses", side_effect=lambda a, b: time.sleep(1)), mock.patch.object(m, "WIDGET_WAIT", .05): v = m.widget_view()
        self.assertEqual(self.shown(v)["kind"], "leave")


class Keys(unittest.TestCase):
    setUp, tearDown, call = tah.Http.setUp, tah.Http.tearDown, tah.Http.call   # the same temporary server, without running that file's tests again

    def ask(self, key, path="/api/widget", method="GET"):
        c = http.client.HTTPConnection("127.0.0.1", self.port); c.request(method, path, headers={"X-Widget-Key": key} if key else {}); r = c.getresponse(); return r.status, json.loads(r.read() or b"{}")

    def test_key_reads_the_widget_and_nothing_else(self):
        _, _, tok, _ = self.call("POST", "/api/auth/setup", {"name": "Paul", "password": "correct horse battery"})
        self.assertEqual(self.call("POST", "/api/widget/key", {})[0], 401)   # needs a sign-in
        self.assertFalse(self.call("GET", "/api/widget/key", cookie=tok)[1]["on"])
        key = self.call("POST", "/api/widget/key", {}, tok)[1]["key"]
        st, d = self.ask(key); self.assertEqual((st, d["v"]), (200, 1)); self.assertEqual(d["cards"][-1]["kind"], "quiet")
        for bad in ("", "btw_" + "a" * 43, key[:-1], key + "x"): self.assertEqual(self.ask(bad)[0], 401)
        for path in ("/api/state", "/api/widget/key", "/api/settings", "/api/keys", "/bods"): self.assertEqual(self.ask(key, path)[0], 401, path)
        for method in ("POST", "PUT", "DELETE"): self.assertEqual(self.ask(key, method=method)[0], 401, method)
        self.assertEqual(self.call("GET", "/api/widget", cookie=tok)[0], 401)   # a sign-in is not a widget key either
        with open(os.path.join(self.tmp, w.FILE)) as f: self.assertNotIn(key, f.read())
        info = self.call("GET", "/api/widget/key", cookie=tok)[1]; self.assertTrue(info["on"] and info["seen"]); self.assertNotIn("key", info)
        new = self.call("POST", "/api/widget/key", {}, tok)[1]["key"]
        self.assertEqual((self.ask(key)[0], self.ask(new)[0]), (401, 200))
        self.assertFalse(self.call("DELETE", "/api/widget/key", None, tok)[1]["on"]); self.assertEqual(self.ask(new)[0], 401)

    def test_a_switched_off_account_has_no_widget(self):
        _, _, tok, _ = self.call("POST", "/api/auth/setup", {"name": "Paul", "password": "correct horse battery"})
        key = self.call("POST", "/api/widget/key", {}, tok)[1]["key"]; u = m.accounts.users()[0]
        for flag in ("disabled", "pending", "demo"):
            with mock.patch.object(m.accounts, "get", return_value={**u, flag: True}): self.assertEqual(self.ask(key)[0], 401, flag)


if __name__ == "__main__":
    unittest.main()
