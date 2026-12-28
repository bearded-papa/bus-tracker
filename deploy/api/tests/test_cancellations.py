import os, sys, tempfile, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import cancellations as C

SX = b"""<Siri xmlns="http://www.siri.org.uk/siri"><ServiceDelivery><SituationExchangeDelivery><Situations>
<PtSituationElement><SituationNumber>1</SituationNumber><Progress>open</Progress><Consequences><Consequence><Condition>cancelled</Condition></Consequence></Consequences>
 <Affects><Operators><AffectedOperator><OperatorRef>AAA</OperatorRef></AffectedOperator></Operators>
 <VehicleJourneys>
  <AffectedVehicleJourney><LineRef>10</LineRef><Origins></Origins><Calls><Call><StopPointRef>S2</StopPointRef><Order>2</Order></Call><Call><StopPointRef>S1</StopPointRef><Order>1</Order></Call></Calls><OriginAimedDepartureTime>2026-12-28T07:10:00Z</OriginAimedDepartureTime></AffectedVehicleJourney>
  <AffectedVehicleJourney><LineRef>11</LineRef><Calls><Call><StopPointRef>S9</StopPointRef><Order>1</Order></Call></Calls><OriginAimedDepartureTime>2026-12-28T08:00:00Z</OriginAimedDepartureTime></AffectedVehicleJourney>
 </VehicleJourneys></Affects></PtSituationElement>
</Situations></SituationExchangeDelivery></ServiceDelivery></Siri>"""


class Cancellations(unittest.TestCase):
    def setUp(self):
        C._days.clear(); C._loaded[0] = False
        C.DATA.update(dir=None, ids=lambda: {"S1": 1}, seen=None, made=None, error=None)

    def test_parse_splits_a_situation_into_its_journeys_with_the_operator(self):
        recs, fields = C.parse(SX)
        self.assertEqual([(r["line"], r["op"], r["origin"], r["cancel"]) for r in recs], [("10", "AAA", "S1", True), ("11", "AAA", "S9", True)])
        self.assertIn("AffectedVehicleJourney", fields)

    def test_counts_by_operator_and_only_the_downloaded_area_counts_as_inside(self):
        recs, _ = C.parse(SX); now = 1798000000
        C.DATA["seen"] = lambda route, origin, aimed: "none"
        C.apply(recs, now); C.apply(recs, now)             # a second fetch of the same trips adds nothing
        s = C.summary()
        self.assertEqual(s["by_op"], {"AAA": {"all": 2, "area": 1}}); self.assertEqual(s["total"], 2)

    def test_a_cancelled_trip_the_recorder_saw_running_is_reported(self):
        recs, _ = C.parse(SX)
        C.DATA["seen"] = lambda route, origin, aimed: "seen"
        C.apply(recs, 1798000000 + 10 * 86400)
        self.assertEqual(C.summary()["compare"], {"seen": 1})

    def test_future_trip_is_pending_and_no_recorder_is_cannot_tell(self):
        recs, _ = C.parse(SX)
        C.apply(recs, 1)                                    # long before the planned start
        self.assertEqual(C.summary()["compare"], {"pending": 1})
        C._days.clear(); C.DATA["seen"] = None; C.apply(recs, 1798000000 + 10 * 86400)
        self.assertEqual(C.summary()["compare"], {"n/a": 1})

    def test_unknown_area_when_there_is_no_timetable_and_garbage_xml_raises(self):
        recs, _ = C.parse(SX); C.DATA["ids"] = lambda: None; C.apply(recs, 5)
        self.assertEqual(C.summary()["by_op"]["AAA"]["area"], 0)
        with self.assertRaises(Exception): C.parse(b"not xml")

    def test_failed_fetch_is_an_error_not_an_empty_list_and_sample_is_saved_once(self):
        with tempfile.TemporaryDirectory() as d:
            C.DATA["dir"] = d; recs, f = C.parse(SX)
            C._save_sample([SX], recs, f); C._save_sample([b"<x/>"], recs, f)
            self.assertIn("AffectedVehicleJourney", C.sample()["fields"]); self.assertIn("Siri", C.sample()["xml"])
            C._days.clear(); C._loaded[0] = False; C.apply(recs, 5); C._save_days(); C._days.clear(); C._load_days()
            self.assertEqual(C.summary()["total"], 2)
        C.fetch_xml = lambda: (_ for _ in ()).throw(OSError("down")); C.KEY = "k"; C.refresh()
        self.assertIn("down", C.brief()["error"])


if __name__ == "__main__": unittest.main()
