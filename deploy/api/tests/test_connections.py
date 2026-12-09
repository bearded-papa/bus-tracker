"""The connecting-bus watcher: after a set-off alert with a planned change, warn if the first bus will miss it."""
import unittest

import test_alerts as ta
from test_alerts import hms, stop, trip

m = ta.m


class Connections(ta.Base):
    def setUp(self):
        super().setUp()
        m.CONNS.clear()
        self.d = ta.load([stop("A", "George Street"), stop("C", "Fartown Bar"), stop("C2", "Fartown Bar"), stop("D", "Woodhouse Hill")],
                         [trip("363", hms(7, 0), [0, 1, 3], [hms(7, 0), hms(7, 20), hms(7, 40)]),
                          trip("328", hms(7, 25), [2, 3], [hms(7, 25), hms(7, 50)], origin="S2"),
                          trip("328", hms(7, 55), [2, 3], [hms(7, 55), hms(8, 20)], origin="S3")])
        self.first = self.d["trips"][0]
        self.al = {"id": "a1", "label": "Work to Home", "then": "then change at Fartown Bar for the 328 (planned, not live)"}
        m.fetch_buses = lambda a, b: [{}]
        m.match_bus = lambda *a: {"lat": 53.6, "lon": -1.8}

    def test_plans_the_change_from_the_alert_text(self):
        self.assertTrue(m.conn_add(self.d, self.al, self.first, 0, None))
        c = m.CONNS["a1"]
        self.assertEqual((c["tsc"], c["dep2"], c["next2"], c["line2"]), (hms(7, 20), hms(7, 25), hms(7, 55), "328"))

    def test_late_first_bus_sends_one_warning_with_the_next_bus(self):
        m.conn_add(self.d, self.al, self.first, 0, None)
        ta.CLOCK.t = hms(7, 10); m.estimate = lambda *a: 360   # 6 min late: reaches the change at 07:26, the 328 left at 07:25
        m.check_connections()
        self.assertEqual(len(self.sent), 1)
        self.assertEqual(self.sent[0][0], "Connection at risk")
        self.assertIn("about 07:26", self.sent[0][1]); self.assertIn("leaves at 07:25", self.sent[0][1]); self.assertIn("next 328 is at 07:55", self.sent[0][1])
        m.check_connections(); self.assertEqual(len(self.sent), 1)   # told once

    def test_a_little_late_is_fine(self):
        m.conn_add(self.d, self.al, self.first, 0, None)
        ta.CLOCK.t = hms(7, 10); m.estimate = lambda *a: 120
        m.check_connections()
        self.assertEqual(self.sent, [])

    def test_no_planned_change_means_nothing_watched(self):
        self.assertFalse(m.conn_add(self.d, {"id": "a2", "label": "x"}, self.first, 0, None))
        self.assertEqual(m.CONNS, {})

    def test_stops_watching_after_the_change_time(self):
        m.conn_add(self.d, self.al, self.first, 0, None)
        ta.CLOCK.t = hms(8, 0); m.estimate = lambda *a: 600
        m.check_connections()
        self.assertEqual(m.CONNS, {}); self.assertEqual(self.sent, [])


if __name__ == "__main__":
    unittest.main()
