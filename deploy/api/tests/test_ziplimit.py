import io, os, sys, time, unittest, gzip
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import ziplimit as zl


class Capped(unittest.TestCase):
    def test_counts_real_bytes_and_stops_at_the_cap(self):
        c = zl.Capped(io.BytesIO(b"abc\n" * 1000), 100, time.time() + 60)
        with self.assertRaises(zl.Limit):
            for _ in c: pass

    def test_a_small_gzip_that_unpacks_huge_is_stopped(self):
        raw = gzip.compress(b"x" * (50 << 20))       # about 50 kB packed, 50 MB unpacked, one line with no newline
        self.assertLess(len(raw), 200000)
        c = zl.Capped(gzip.GzipFile(fileobj=io.BytesIO(raw)), 5 << 20, time.time() + 60)
        with self.assertRaises(zl.Limit):
            for _ in c: pass

    def test_shared_budget_across_files_and_the_deadline(self):
        left = [250]
        for _ in range(2):
            for _ in zl.Capped(io.BytesIO(b"a\n" * 60), 10000, time.time() + 60, left): pass
        with self.assertRaises(zl.Limit):
            for _ in zl.Capped(io.BytesIO(b"a\n" * 60), 10000, time.time() + 60, left): pass
        with self.assertRaises(zl.Limit): zl.Capped(io.BytesIO(b"a\n"), 10000, time.time() - 1).readline()

    def test_normal_use_passes_lines_through(self):
        self.assertEqual(list(zl.Capped(io.BytesIO(b"one\ntwo\n"), 100, time.time() + 60)), [b"one\n", b"two\n"])
        self.assertEqual(zl.Capped(io.BytesIO(b"abcdef"), 100, time.time() + 60).read(3), b"abc")


if __name__ == "__main__": unittest.main()
