"""A county keeps the stops inside its real border; radius 0 keeps every stop. Small made-up feed, says nothing about the real one."""
from pathlib import Path
import datetime, io, os, sys, unittest, zipfile
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import gtfs  # noqa: E402
import areas  # noqa: E402

SQUARE = [[53.0, -2.0], [53.0, -1.0], [54.0, -1.0], [54.0, -2.0], [53.0, -2.0]]   # lat 53-54, lon -2 to -1


def feed():
    b = io.BytesIO()
    files = {
        "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\nin1,Inside A,53.5,-1.5\nin2,Inside B,53.6,-1.4\nout1,Outside,53.5,-0.5\n",
        "routes.txt": "route_id,route_short_name,agency_id\nr1,1,a\n",
        "agency.txt": "agency_id,agency_name\na,A\n",
        "trips.txt": "route_id,service_id,trip_id,trip_headsign\nr1,wk,t1,Town\n",
        "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\nt1,08:00:00,08:00:00,in1,1\nt1,08:10:00,08:10:00,in2,2\nt1,08:20:00,08:20:00,out1,3\n",
        "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nwk,1,1,1,1,1,1,1,20260101,20271231\n",
    }
    with zipfile.ZipFile(b, "w") as z:
        for k, v in files.items(): z.writestr(k, v)
    p = os.path.join(os.environ.get("TMPDIR", "/tmp"), "county_border_test.zip"); Path(p).write_bytes(b.getvalue()); return p


class CountyBorder(unittest.TestCase):
    def test_inside(self):
        a = {"poly": [SQUARE]}
        self.assertTrue(gtfs.inside(53.5, -1.5, a)); self.assertFalse(gtfs.inside(53.5, -0.5, a)); self.assertFalse(gtfs.inside(52.9, -1.5, a))

    def test_build_keeps_only_stops_inside_the_border(self):
        day = datetime.date(2026, 12, 14)
        res = gtfs.build_areas(feed(), [{"id": "sq", "lat": 53.5, "lon": -1.5, "radius_km": 50, "poly": [SQUARE]},
                                        {"id": "all", "lat": 53.5, "lon": -1.5, "radius_km": 0}], day)
        self.assertEqual(sorted(s[0] for s in res["sq"]["stops"]), ["in1", "in2"])
        self.assertEqual(sorted(s[0] for s in res["all"]["stops"]), ["in1", "in2", "out1"])

    def test_every_county_has_a_border_and_a_region(self):
        cs = [p for p in areas.PRESETS if p.get("border")]
        self.assertGreaterEqual(len(cs), 40)
        for c in cs:
            self.assertIn(c["region"], areas.REGIONS); self.assertTrue(areas.BORDERS[c["id"]])


if __name__ == "__main__":
    unittest.main()
