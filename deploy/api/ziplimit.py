"""A wrapper that puts hard limits on reading a file that came out of an uploaded zip.

A zip says how big each file is, but that is only a claim, and a small upload can unpack to far more than it says. This counts the bytes that
really come out and stops at a cap, and it also stops at a deadline, so one bad upload cannot use up the disk, the memory or the server's time."""
import struct, time


class Limit(ValueError):
    """The file unpacks to more than allowed, or took too long."""


class Capped:
    def __init__(self, fh, max_bytes, deadline, left=None):
        self.fh, self.max, self.deadline, self.got = fh, max_bytes, deadline, 0
        self.shared = left   # an optional one-item list holding bytes left across several files

    def _take(self, b):
        n = len(b); self.got += n
        if self.shared is not None:
            self.shared[0] -= n
            if self.shared[0] < 0: raise Limit("The zip unpacks to more than the %d MB allowed" % (self.max >> 20))
        if self.got > self.max: raise Limit("A file in the zip unpacks to more than the %d MB allowed" % (self.max >> 20))
        if time.time() > self.deadline: raise Limit("Reading the zip took too long, so it was stopped")
        return b

    def read(self, n=-1):
        if n is None or n < 0 or n > (1 << 20): n = 1 << 20   # never ask for more than a megabyte at a time
        return self._take(self.fh.read(n))

    def readline(self, n=-1):
        return self._take(self.fh.readline(1 << 20 if n is None or n < 0 else min(n, 1 << 20)))

    def __iter__(self):
        while True:
            b = self.readline()
            if not b: return
            yield b

    def __enter__(self): return self
    def __exit__(self, *a): return False


MAX_MEMBERS = 2000   # a real timetable zip holds a handful of files; this only stops a zip made of a huge number of tiny entries


def entry_count(path):
    """How many entries the zip says it has, read from its end record without opening it (opening builds an object per entry, which is
    the very cost this guards against). None if no end record is found; a zip64 marker counts as over any limit."""
    with open(path, "rb") as f:
        f.seek(0, 2); size = f.tell(); n = min(size, 65536 + 22)
        f.seek(size - n); tail = f.read(n)
    i = tail.rfind(b"PK\x05\x06")
    if i < 0 or len(tail) - i < 22: return None
    total = struct.unpack("<H", tail[i + 10:i + 12])[0]
    return 1 << 30 if total == 0xFFFF else total


def check_members(path, limit=None):
    """Raise Limit before the zip is opened if it has more entries than allowed."""
    n = entry_count(path); lim = MAX_MEMBERS if limit is None else limit
    if n is not None and n > lim: raise Limit("The zip holds too many files (%s; at most %d are allowed)" % (n if n < 1 << 30 else "a huge number", lim))
