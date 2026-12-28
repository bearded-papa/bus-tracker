import datetime, io, os, sys, tempfile, time, unittest, zipfile
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import trainindex as ti


def msn(name, tiploc, crs):
    return ("A    " + name.ljust(30) + "0" + tiploc.ljust(7) + crs + "   " + crs + " 14000 16000 ").ljust(80)


def bs(uid, d1, d2, days, stp, txn="N"):
    return ("BS" + txn + uid + d1 + d2 + days).ljust(79) + stp


def lo(tip, t, plat=""): return ("LO" + tip.ljust(7) + " " + t + t[:4] + plat.ljust(3)).ljust(80)
def li(tip, a, d, plat=""): return ("LI" + tip.ljust(7) + " " + a + d + " " * 5 + a[:4] + d[:4] + plat.ljust(3)).ljust(80)
def lp(tip, p): return ("LI" + tip.ljust(7) + " " + " " * 10 + p + " " + "0000" + "0000").ljust(80)
def lt(tip, t, plat=""): return ("LT" + tip.ljust(7) + " " + t + t[:4] + plat.ljust(3)).ljust(80)


MSN = [msn("HUDDERSFIELD", "HUDDRSF", "HUD"), msn("DEWSBURY", "DEWSBRY", "DEW"), msn("LEEDS", "LEEDS", "LDS"), msn("PENZANCE", "PENZNCE", "PNZ"), msn("PADDINGTON", "PADTON", "PAD")]


def rows():
    r = []
    # permanent Mon-Fri 2026-12-14..2027-06-30: HUD 10:00 -> DEW 10:11 (passes a signal) -> LDS 10:30
    r += [bs("A00001", "261214", "270630", "1111100", "P"), "BX         NT".ljust(80), lo("HUDDRSF", "1000 ", "4"), lp("SIGNAL", "1005"),
          li("DEWSBRY", "1011 ", "1012 "), lt("LEEDS", "1030 ", "8")]
    # overlay on 2026-12-21 only: an hour later
    r += [bs("A00001", "261221", "261221", "1000000", "O"), "BX         NT".ljust(80), lo("HUDDRSF", "1100 ", "4"), lt("LEEDS", "1130 ", "8")]
    # cancellation on 2026-12-22
    r += [bs("A00001", "261222", "261222", "0100000", "C")]
    # night train past midnight 23:50 HUD -> LDS 00:20, daily
    r += [bs("B00002", "261201", "270101", "1111111", "P"), "BX         XC".ljust(80), lo("HUDDRSF", "2350 "), lt("LEEDS", "0020 ")]
    # far away train (not kept)
    r += [bs("C00003", "261201", "270101", "1111111", "P"), "BX         GW".ljust(80), lo("PADTON", "0900 "), lt("PENZNCE", "1400 ")]
    return r


def make_zip(path):
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("RJTTF1.MSN", "\n".join(["/!! Start of file".ljust(80)] + MSN) + "\n")
        z.writestr("RJTTF1.MCA", "\n".join(["HDTPS.UCFCATE.PD2612151511262612150 DFTTBFULL".ljust(80)] + rows() + ["ZZ".ljust(80)]) + "\n")


D = lambda y, m, d: datetime.date(y, m, d).toordinal()


class Index(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(); self.zip = self.tmp + "/t.zip"; make_zip(self.zip)

    def build(self, keep=None):
        out = self.tmp + "/t.sqlite"; rep = ti.build(self.zip, out, keep)
        import sqlite3; db = sqlite3.connect(out); self.addCleanup(db.close); return rep, db

    def test_station_master(self):
        tip, names = ti.parse_msn(MSN)
        self.assertEqual(tip["HUDDRSF"], "HUD"); self.assertEqual(names["LDS"], "Leeds")

    def test_overlay_cancel_and_weekday_rules(self):
        rep, db = self.build()
        self.assertTrue(rep["ok"]); self.assertEqual(rep["stp"], {"P": 3, "O": 1, "C": 1})
        mon = ti.departures(db, "HUD", D(2026, 12, 14), 9 * 3600, 12 * 3600, to="LDS")
        self.assertEqual([(r["dep"], r["plat"]) for r in mon], [(36000, "4")])           # Monday: the permanent 10:00
        self.assertEqual([c["crs"] for c in mon[0]["calls"]], ["DEW", "LDS"])             # the signal pass is not a stop
        self.assertEqual(mon[0]["calls"][-1]["arr"], 10 * 3600 + 1800)
        ov = ti.departures(db, "HUD", D(2026, 12, 21), 9 * 3600, 12 * 3600, to="LDS")
        self.assertEqual([r["dep"] for r in ov], [39600])                                 # the overlay replaces it on that day
        self.assertEqual(ti.departures(db, "HUD", D(2026, 12, 22), 9 * 3600, 12 * 3600, to="LDS"), [])   # cancelled
        self.assertEqual(ti.departures(db, "HUD", D(2026, 12, 19), 9 * 3600, 12 * 3600, to="LDS"), [])   # Saturday: not running
        self.assertEqual(ti.departures(db, "HUD", D(2026, 12, 14), 9 * 3600, 12 * 3600, to="PAD"), [])

    def test_past_midnight_and_next_day_window(self):
        rep, db = self.build()
        r = ti.departures(db, "HUD", D(2026, 12, 15), 23 * 3600, 24 * 3600 - 1, to="LDS")[0]
        self.assertEqual((r["dep"], r["calls"][-1]["arr"]), (23 * 3600 + 3000, 24 * 3600 + 1200))   # arrives 00:20 the next day
        # the same train, asked about at 00:10-00:30 on the 16th, is the one that left on the 15th (not listed from Huddersfield, it left 00:20 earlier)
        self.assertEqual(ti.departures(db, "LDS", D(2026, 12, 16), 0, 1800), [])           # terminates there: nothing departs

    def test_keep_filter_drops_far_trains_but_keeps_cancellations(self):
        rep, db = self.build(keep={"HUD", "LDS", "DEW"})
        self.assertEqual(rep["stp"], {"P": 2, "O": 1, "C": 1})
        self.assertEqual(db.execute("SELECT count(*) FROM sched WHERE uid='C00003'").fetchone()[0], 0)

    def test_a_zip_that_unpacks_to_more_than_allowed_is_stopped_and_leaves_nothing(self):
        import ziplimit
        out = self.tmp + "/big.sqlite"
        old = ti.BUILD_MAX_BYTES
        try:
            ti.BUILD_MAX_BYTES = 500          # the real files unpack to more than this, whatever the zip's own sizes say
            with self.assertRaises(ziplimit.Limit): ti.build(self.zip, out)
        finally: ti.BUILD_MAX_BYTES = old
        self.assertEqual([f for f in os.listdir(self.tmp) if f.startswith("big")], [])
        old = ti.BUILD_MAX_SECONDS
        try:
            ti.BUILD_MAX_SECONDS = -1          # already past the deadline
            with self.assertRaises(ziplimit.Limit): ti.build(self.zip, out)
        finally: ti.BUILD_MAX_SECONDS = old
        self.assertEqual([f for f in os.listdir(self.tmp) if f.startswith("big")], [])
        self.assertEqual(ti.build(self.zip, out)["schedules"], 5)     # and the normal build still works

    def test_a_zip_of_thousands_of_tiny_files_is_refused_before_it_is_scanned_and_the_old_index_stays(self):
        import ziplimit
        out = self.tmp + "/keep.sqlite"; ti.build(self.zip, out); before = open(out, "rb").read()
        many = self.tmp + "/many.zip"
        with zipfile.ZipFile(many, "w") as z:
            for k in range(ziplimit.MAX_MEMBERS + 50): z.writestr("f%d.txt" % k, "")
        self.assertGreater(ziplimit.entry_count(many), ziplimit.MAX_MEMBERS)
        with self.assertRaises(ziplimit.Limit): ti.build(many, out)
        self.assertEqual(open(out, "rb").read(), before)                  # the index already in use is untouched
        self.assertEqual([f for f in os.listdir(self.tmp) if f.endswith(".part")], [])
        zz = zipfile.ZipFile(many)                                         # and a caller that already has the zip open is stopped in discovery too
        with self.assertRaises(ziplimit.Limit): ti.find_files(zz)
        with self.assertRaises(ziplimit.Limit): ti.find_files(zipfile.ZipFile(self.zip), time.time() - 1)
        self.assertEqual(ti.build(self.zip, out)["schedules"], 5)         # a normal zip still builds

    def test_a_failed_background_build_keeps_the_old_index_and_says_why(self):
        import ziplimit
        os.environ["DATA_DIR"] = self.tmp;
        out = ti.db_path(); os.makedirs(os.path.dirname(out), exist_ok=True)
        ti.build(self.zip, out); before = open(out, "rb").read()
        many = self.tmp + "/many2.zip"
        with zipfile.ZipFile(many, "w") as z:
            for k in range(ziplimit.MAX_MEMBERS + 5): z.writestr("g%d" % k, "")
        ti._run(many, None)
        self.assertEqual(open(out, "rb").read(), before)
        self.assertIn("too many files", ti.status()["report"]["error"])

    def test_rdm_file_names_with_txt_extension(self):
        z0 = zipfile.ZipFile(self.zip); msn_t, mca_t = z0.read("RJTTF1.MSN"), z0.read("RJTTF1.MCA"); z0.close()
        zp = self.tmp + "/rdm.zip"
        with zipfile.ZipFile(zp, "w") as z:
            z.writestr("RJTTF053SET.txt", "/!! Start of file\n/!! Content type:  CIF Set Details\n")
            z.writestr("RJTTF053MSN.txt", msn_t); z.writestr("RJTTF053ALF.txt", "M=WALK,O=AFK,D=ASI,T=5\n")
            z.writestr("RJTTF053MCA.txt", mca_t)
        rep = ti.build(zp, self.tmp + "/r.sqlite"); self.assertEqual(rep["schedules"], 5)
        zq = self.tmp + "/odd.zip"       # no helpful names at all: found by what is inside
        with zipfile.ZipFile(zq, "w") as z:
            z.writestr("a.dat", "/!! Start of file\n/!! Content type:  msnf\n".ljust(1200) + msn_t.decode()); z.writestr("b.dat", mca_t)
        self.assertEqual(ti.build(zq, self.tmp + "/q.sqlite")["schedules"], 5)

    def test_missing_files_and_sample(self):
        with zipfile.ZipFile(self.tmp + "/x.zip", "w") as z: z.writestr("a.txt", "x")
        with self.assertRaises(ValueError): ti.build(self.tmp + "/x.zip", self.tmp + "/o.sqlite")
        self.assertTrue(ti.hhmm("1015H") == 36900 and ti.hhmm("0000") is None and ti.hhmm("    ") is None)

    def test_background_build_writes_report(self):
        keep = os.environ.get("DATA_DIR"); os.environ["DATA_DIR"] = self.tmp
        try:
            os.makedirs(self.tmp + "/trains", exist_ok=True)
            self.assertTrue(ti.start(self.zip, None))
            for _ in range(100):
                if not ti.status()["busy"]: break
                time.sleep(0.05)
            st = ti.status(); self.assertTrue(st["have"]); self.assertTrue(st["report"]["ok"]); self.assertEqual(st["report"]["schedules"], 5)
            ti.delete(); self.assertFalse(ti.status()["have"])
        finally:
            if keep is None: os.environ.pop("DATA_DIR", None)
            else: os.environ["DATA_DIR"] = keep


if __name__ == "__main__":
    unittest.main()
