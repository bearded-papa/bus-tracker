"""Web push: alerts that reach a phone or browser even when the app is closed.

The server makes its own VAPID key pair the first time it is used (DATA/vapid.json, private to the server) and hands out only the public half.
Each person's devices subscribe from the Notifications page; a subscription (push service address plus two keys) is kept in their own secrets file
under push_subs. A subscription address is only ever called if it belongs to a known browser push service (ALLOWED_HOSTS), so nobody can make
the server call any host they like. pywebpush is imported only when something is sent."""
import base64, hashlib, json, os, re, threading, time, urllib.parse

ALLOWED_HOSTS = ("fcm.googleapis.com", "updates.push.services.mozilla.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com", "push.mozaws.net")
MAX_DEVICES = 8
SUBJECT = "https://github.com"   # the VAPID contact: py_vapid only accepts a bare web address or mailto:, and no personal details go in it

_LOCK = threading.Lock()
_KEYS = {}   # data folder -> (Vapid object, public key string)


def lib_ok():
    try: import pywebpush, py_vapid  # noqa: F401
    except ImportError: return False
    return True


def _b64u(b): return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def keys(data_dir):
    """(Vapid key object, public key in the form the browser wants). Made on first use and kept in DATA/vapid.json."""
    with _LOCK:
        if data_dir in _KEYS: return _KEYS[data_dir]
        from py_vapid import Vapid
        from cryptography.hazmat.primitives import serialization as S
        path = os.path.join(data_dir, "vapid.pem")
        v = Vapid()
        if os.path.exists(path): v = Vapid.from_file(path)
        else:
            v.generate_keys(); os.makedirs(data_dir, exist_ok=True)
            tmp = path + ".tmp"; fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "wb") as f: f.write(v.private_pem())
            os.replace(tmp, path)
        pub = _b64u(v.public_key.public_bytes(S.Encoding.X962, S.PublicFormat.UncompressedPoint))
        _KEYS[data_dir] = (v, pub); return _KEYS[data_dir]


def clean_endpoint(ep):
    """The push service address, only if it is https on a known push service. Raises ValueError otherwise."""
    ep = str(ep or "").strip()
    if len(ep) > 600: raise ValueError("push address too long")
    u = urllib.parse.urlsplit(ep)
    h = (u.hostname or "").lower()
    if u.scheme != "https" or u.username or u.password or u.port not in (None, 443) or not h: raise ValueError("not a push address")
    if not any(h == a or h.endswith("." + a) for a in ALLOWED_HOSTS): raise ValueError("that push service is not allowed")
    return ep


def clean_key(k, n_min, n_max):
    k = str(k or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]{%d,%d}" % (n_min, n_max), k): raise ValueError("bad key")
    return k


def clean_sub(d):
    """A subscription from the browser ({endpoint, keys: {p256dh, auth}}) made safe to keep."""
    if not isinstance(d, dict) or not isinstance(d.get("keys"), dict): raise ValueError("not a subscription")
    return {"endpoint": clean_endpoint(d.get("endpoint")), "p256dh": clean_key(d["keys"].get("p256dh"), 80, 100), "auth": clean_key(d["keys"].get("auth"), 16, 30)}


def dev_id(endpoint): return hashlib.sha256(endpoint.encode()).hexdigest()[:12]


def load(raw):
    try: l = json.loads(raw or "[]")
    except ValueError: return []
    return [s for s in l if isinstance(s, dict) and s.get("endpoint")] if isinstance(l, list) else []


def add(raw, sub, label, now=None):
    """The new list (as text) with this device added, or replaced when its address is already there. The oldest goes when there are too many."""
    l = [s for s in load(raw) if s["endpoint"] != sub["endpoint"]]
    l.append({**sub, "label": str(label or "Device")[:40], "added": int(now or time.time())})
    return json.dumps(l[-MAX_DEVICES:])


def drop(raw, endpoint_or_id):
    return json.dumps([s for s in load(raw) if s["endpoint"] != endpoint_or_id and dev_id(s["endpoint"]) != endpoint_or_id])


def devices(raw): return [{"id": dev_id(s["endpoint"]), "label": s.get("label", "Device"), "added": s.get("added", 0)} for s in load(raw)]


def _call(sub, data, vapid, ttl):
    from pywebpush import webpush
    return webpush({"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}}, data=data, vapid_private_key=vapid,
                   vapid_claims={"sub": SUBJECT}, ttl=ttl, timeout=10)


def send(data_dir, raw, title, message, link=None, ttl=3600, tag=None):
    """One alert to every device in the list. Returns (devices reached, addresses to forget because the service says they are gone, short detail)."""
    subs = load(raw)
    if not subs: return 0, [], "no device is subscribed"
    if not lib_ok(): return 0, [], "pywebpush is not installed in this server image"
    vapid = keys(data_dir)[0]
    body = json.dumps({"title": str(title)[:100], "body": str(message)[:300], "url": link or "", "tag": tag or "bt-" + str(int(time.time()))})
    ok, gone, why = 0, [], ""
    for s in subs:
        try: clean_endpoint(s["endpoint"]); _call(s, body, vapid, ttl); ok += 1
        except Exception as e:
            code = getattr(getattr(e, "response", None), "status_code", None)
            if code in (404, 410): gone.append(s["endpoint"]); why = "a device was removed by its push service"
            else: why = "push service answered " + str(code) if code else type(e).__name__
    return ok, gone, why or "sent"
