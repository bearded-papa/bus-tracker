import io, os, sys, tempfile, time, unittest, zipfile
from pathlib import Path
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import trainfile


def cif_zip():
    hd = "HDTPS.UCFCATE.PD2611151511262611160 DFTTBFULL     FA151126141126".ljust(80)
    bs = ("BSNC12345" + "261117" + "270101" + "1111100").ljust(79) + "P"
    bx = "BX         SN".ljust(80)
    lines = [hd, bs, bx, "LOHUDDRSFD 1000 10001         TB".ljust(80), "LTLEEDS   1030 10301     TF".ljust(80), "ZZ".ljust(80)]
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z: z.writestr("RJTTF123.MCA", "\n".join(lines) + "\n")
    return b.getvalue()


class TrainFile(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(); self.keep = os.environ.get("DATA_DIR"); os.environ["DATA_DIR"] = self.tmp

    def tearDown(self):
        if self.keep is None: os.environ.pop("DATA_DIR", None)
        else: os.environ["DATA_DIR"] = self.keep

    def wait(self):
        for _ in range(100):
            if not trainfile.status()["busy"]: return
            time.sleep(0.05)

    def test_cif_report(self):
        data = cif_zip(); self.assertEqual(trainfile.save(io.BytesIO(data), len(data)), len(data))
        self.assertTrue(trainfile.start()); self.wait()
        r = trainfile.status()["report"]
        self.assertEqual(r["kind"], "CIF"); self.assertEqual(r["records"]["LO"], 1); self.assertEqual(r["records"]["BS"], 1)
        self.assertEqual(r["schedule_dates_yymmdd"], ["261117", "270101"]); self.assertEqual(r["stp_indicators"], {"P": 1})
        self.assertEqual(r["members"][0]["name"], "RJTTF123.MCA")

    def test_scan_stops_at_the_real_unpacked_size(self):
        data = cif_zip(); trainfile.save(io.BytesIO(data), len(data)); old = trainfile.MAX_READ
        try:
            trainfile.MAX_READ = 300          # the zip's own sizes are under this only if they lie; the real bytes are over it
            real = zipfile.ZipFile(io.BytesIO(data)).infolist()
            self.assertTrue(real[0].file_size > 0)
            trainfile.MAX_READ = max(1, real[0].file_size // 2) if len(real) == 1 else 300
            trainfile.start(); self.wait()
        finally: trainfile.MAX_READ = old
        rep = trainfile.status()["report"]
        self.assertTrue("error" in rep or "note" in rep, rep)

    def test_scan_refuses_a_zip_with_too_many_entries(self):
        import ziplimit
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            for k in range(ziplimit.MAX_MEMBERS + 20): z.writestr("e%d" % k, "")
        data = buf.getvalue(); trainfile.save(io.BytesIO(data), len(data)); trainfile.start(); self.wait()
        self.assertIn("too many files", trainfile.status()["report"]["error"])

    def test_rejects_non_zip_and_bad_size(self):
        with self.assertRaises(ValueError): trainfile.save(io.BytesIO(b"x" * 500), 500)
        with self.assertRaises(ValueError): trainfile.save(io.BytesIO(b""), 5)
        self.assertFalse(trainfile.status()["have"])

    def test_truncated_upload_leaves_nothing(self):
        data = cif_zip()
        with self.assertRaises(ValueError): trainfile.save(io.BytesIO(data[:150]), len(data))
        self.assertFalse(trainfile.status()["have"]); self.assertFalse(os.path.exists(trainfile._path() + ".part"))

    def test_delete_and_corrupt_zip_reported(self):
        d = b"PK\x03\x04" + b"junk" * 50; trainfile.save(io.BytesIO(d), len(d)); trainfile.start(); self.wait()
        self.assertIn("error", trainfile.status()["report"])
        trainfile.delete(); self.assertFalse(trainfile.status()["have"])

    def test_age_and_weekly_reminder(self):
        self.assertEqual(trainfile.age_info(), {"have": False, "days": None, "old": False, "stale": False})
        self.assertFalse(trainfile.remind_due())
        os.makedirs(os.path.join(self.tmp, "trains")); Path(trainfile._path()).write_bytes(b"x")
        now = time.time()
        for days, old, stale in ((3, False, False), (14, True, False), (29, True, False), (30, True, True)):
            os.utime(trainfile._path(), (now - days * 86400 - 60,) * 2)
            i = trainfile.age_info(now); self.assertEqual((i["days"], i["old"], i["stale"]), (days, old, stale))
        self.assertTrue(trainfile.remind_due(now))
        trainfile.remind_done(now); self.assertFalse(trainfile.remind_due(now + 6 * 86400)); self.assertTrue(trainfile.remind_due(now + 7 * 86400 + 1))
        os.utime(trainfile._path(), (now - 3 * 86400,) * 2); self.assertFalse(trainfile.remind_due(now + 30 * 86400 - 40 * 86400 + 0))

    def test_inbox_picks_up_a_finished_zip(self):
        inbox = os.path.join(self.tmp, "in"); os.makedirs(inbox); os.environ["TRAIN_INBOX"] = inbox
        try:
            self.assertIsNone(trainfile.inbox_scan(busy=False))                     # empty
            z = os.path.join(inbox, "timetable_full.zip"); Path(z).write_bytes(cif_zip())
            os.utime(z, (1000, 1000))                                                # the sender's old file date
            trainfile._SEEN.clear()
            self.assertIsNone(trainfile.inbox_scan())                                # first sight: it may still be arriving
            self.assertIsNone(trainfile.inbox_scan(busy=True))                       # finished, but a file is being read
            rec = trainfile.inbox_scan()
            self.assertTrue(rec["ok"]); self.assertEqual(rec["name"], "timetable_full.zip")
            self.assertTrue(trainfile.status()["have"]); self.assertFalse(os.path.exists(z))
            self.assertEqual(trainfile.age_days(), 0)                                # counted from arrival, not the old file date
            self.assertEqual(trainfile.inbox_status()["last"]["name"], "timetable_full.zip")
            # growing file is left alone; a non-zip is set aside
            g = os.path.join(inbox, "next.zip"); Path(g).write_bytes(b"PK\x03\x04" + b"x" * 200)
            trainfile._SEEN.clear(); trainfile.inbox_scan()
            with open(g, "ab") as fh: fh.write(b"more")
            self.assertIsNone(trainfile.inbox_scan())
            b = os.path.join(inbox, "bad.zip"); Path(b).write_bytes(b"not a zip at all " * 20)
            os.remove(g); trainfile._SEEN.clear(); trainfile.inbox_scan(); rec = trainfile.inbox_scan()
            self.assertFalse(rec["ok"]); self.assertTrue(os.path.exists(b + ".rejected")); self.assertTrue(trainfile.status()["have"])
        finally: os.environ.pop("TRAIN_INBOX", None)


if __name__ == "__main__":
    unittest.main()
