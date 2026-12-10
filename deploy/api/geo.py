"""Pure geometry, grid and time helpers (no state, no network): moved out of server.py so they can be read and tested on their own."""
import datetime, math
from zoneinfo import ZoneInfo

LON = ZoneInfo("Europe/London")


def bng_to_wgs84(E, N):
    """British National Grid (OSGB36) to WGS84 latitude/longitude, good to a few metres."""
    a, b, F0 = 6377563.396, 6356256.909, 0.9996012717
    lat0, lon0, N0, E0 = math.radians(49), math.radians(-2), -100000.0, 400000.0
    e2 = 1 - b * b / (a * a)
    n = (a - b) / (a + b)
    lat, M = lat0, 0.0
    for _ in range(100):
        lat = (N - N0 - M) / (a * F0) + lat
        Ma = (1 + n + 1.25 * n ** 2 + 1.25 * n ** 3) * (lat - lat0)
        Mb = (3 * n + 3 * n ** 2 + 21 / 8 * n ** 3) * math.sin(lat - lat0) * math.cos(lat + lat0)
        Mc = (15 / 8 * n ** 2 + 15 / 8 * n ** 3) * math.sin(2 * (lat - lat0)) * math.cos(2 * (lat + lat0))
        Md = 35 / 24 * n ** 3 * math.sin(3 * (lat - lat0)) * math.cos(3 * (lat + lat0))
        M = b * F0 * (Ma - Mb + Mc - Md)
        if abs(N - N0 - M) < 1e-5: break
    s, c = math.sin(lat), math.cos(lat)
    t = s / c
    nu = a * F0 / math.sqrt(1 - e2 * s * s)
    rho = a * F0 * (1 - e2) / (1 - e2 * s * s) ** 1.5
    eta2 = nu / rho - 1
    sec = 1 / c
    VII = t / (2 * rho * nu)
    VIII = t / (24 * rho * nu ** 3) * (5 + 3 * t ** 2 + eta2 - 9 * t ** 2 * eta2)
    IX = t / (720 * rho * nu ** 5) * (61 + 90 * t ** 2 + 45 * t ** 4)
    X = sec / nu
    XI = sec / (6 * nu ** 3) * (nu / rho + 2 * t ** 2)
    XII = sec / (120 * nu ** 5) * (5 + 28 * t ** 2 + 24 * t ** 4)
    XIIA = sec / (5040 * nu ** 7) * (61 + 662 * t ** 2 + 1320 * t ** 4 + 720 * t ** 6)
    dE = E - E0
    phi = lat - VII * dE ** 2 + VIII * dE ** 4 - IX * dE ** 6
    lam = lon0 + X * dE - XI * dE ** 3 + XII * dE ** 5 - XIIA * dE ** 7
    # Helmert shift OSGB36 -> WGS84 (cartesian)
    sp, cp = math.sin(phi), math.cos(phi)
    v = a / math.sqrt(1 - e2 * sp * sp)
    x, y, z = v * cp * math.cos(lam), v * cp * math.sin(lam), v * (1 - e2) * sp
    sc = 1 + 20.4894e-6
    arc = math.pi / (180 * 3600)
    rx, ry, rz = -0.1502 * arc, -0.2470 * arc, -0.8421 * arc
    x2 = -446.448 + x * sc - y * rz + z * ry
    y2 = 125.157 + x * rz + y * sc - z * rx
    z2 = -542.060 - x * ry + y * rx + z * sc
    A, B = 6378137.0, 6356752.3141
    E2 = 1 - B * B / (A * A)
    p = math.hypot(x2, y2)
    ph = math.atan2(z2, p * (1 - E2))
    for _ in range(10):
        nn = A / math.sqrt(1 - E2 * math.sin(ph) ** 2)
        ph = math.atan2(z2 + E2 * nn * math.sin(ph), p)
    return math.degrees(ph), math.degrees(math.atan2(y2, x2))


def _km(a, b, c, d):
    return math.hypot((c - a) * 111.2, (d - b) * 111.2 * math.cos(math.radians(a)))


# ---------- geometry (same maths as the page) ----------
def rad(x): return x * math.pi / 180


def dist_m(a, b, c, d):
    x, y = rad(c - a), rad(d - b)
    q = math.sin(x / 2) ** 2 + math.cos(rad(a)) * math.cos(rad(c)) * math.sin(y / 2) ** 2
    return 12742000 * math.asin(math.sqrt(q))


def seg_frac(lat, lon, a, b):
    c = math.cos(rad(a[1])); ax, bx = a[2] * c, b[2] * c
    dx, dy = bx - ax, b[1] - a[1]; q = dx * dx + dy * dy
    if not q: return 0
    return max(0, min(1, ((lon * c - ax) * dx + (lat - a[1]) * dy) / q))


def uk_secs(dt):
    d = dt.astimezone(LON)
    return d.hour * 3600 + d.minute * 60 + d.second


def parse_time(s):
    try:
        return datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))
    except Exception:
        return None
