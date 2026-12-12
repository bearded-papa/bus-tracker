"""Builds a tiny made-up .osm.pbf file for the tests (the same wire format Geofabrik's files use)."""
import struct, zlib


def varint(n):
    n &= (1 << 64) - 1
    out = bytearray()
    while True:
        b = n & 127; n >>= 7
        if n: out.append(b | 128)
        else: out.append(b); return bytes(out)


def zz(n): return (n << 1) ^ (n >> 63)
def fld(num, wt, payload):
    tag = varint((num << 3) | wt)
    if wt == 0: return tag + varint(payload)
    return tag + varint(len(payload)) + payload
def packed(vals): return b"".join(varint(v) for v in vals)
def deltas(vals):
    out, prev = [], 0
    for v in vals: out.append(zz(v - prev)); prev = v
    return packed(out)
def raw(deg): return int(round(deg * 1e7))      # granularity 100 nanodegrees


def block(strings, groups):
    st = b"".join(fld(1, 2, s.encode()) for s in strings)
    return fld(1, 2, st) + b"".join(fld(2, 2, g) for g in groups) + fld(17, 0, 100)


def dense(nodes):
    """nodes: [(id, lat, lon, [(key index, value index), ...])]"""
    kv = []
    for _, _, _, tags in nodes:
        for k, v in tags: kv += [k, v]
        kv.append(0)
    body = fld(1, 2, deltas([n[0] for n in nodes])) + fld(8, 2, deltas([raw(n[1]) for n in nodes])) + fld(9, 2, deltas([raw(n[2]) for n in nodes]))
    if any(n[3] for n in nodes): body += fld(10, 2, packed(kv))
    return fld(2, 2, body)


def way(wid, tags, refs):
    return fld(3, 2, fld(1, 0, wid) + fld(2, 2, packed([k for k, _ in tags])) + fld(3, 2, packed([v for _, v in tags])) + fld(8, 2, deltas(refs)))


def blob(kind, data, compress=True):
    body = (fld(3, 2, zlib.compress(data)) + fld(2, 0, len(data))) if compress else fld(1, 2, data)
    hdr = fld(1, 2, kind.encode()) + fld(3, 0, len(body))
    return struct.pack(">I", len(hdr)) + hdr + body


def pbf(path, blocks):
    with open(path, "wb") as f:
        f.write(blob("OSMHeader", fld(4, 2, b"OsmSchema-V0.6") + fld(4, 2, b"DenseNodes")))
        for b in blocks: f.write(blob("OSMData", b))
