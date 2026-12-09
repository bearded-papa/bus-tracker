"""Accounts and sessions for the bus tracker (stdlib only).

Users live in DATA/users.json (name, salt, password hash, admin flag, owner flag), sessions in DATA/sessions.json (only a hash of each
token is kept). The first account created is the owner: it adopts everything saved before accounts existed and keeps the stack-variable
fallbacks (Gotify, ntfy). Each account's own data lives in DATA/users/<id>/ (see server.py).
"""
import hashlib, hmac, json, os, re, secrets, threading, time

DATA = os.environ.get("DATA_DIR", "/data")
LOCK = threading.RLock()
SESSION_DAYS = 30
ITER = 200_000
NAME_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9 ._-]{1,29}")
MIN_PW = 8
_FAILS = {}   # lower-case name -> [count, locked-until]: slows down guessing a password


def _path(n): return os.path.join(DATA, n)


def _read(n, default):
    try:
        with open(_path(n)) as f: return json.load(f)
    except (OSError, ValueError): return default


def _write(n, obj):
    os.makedirs(DATA, exist_ok=True)
    tmp = _path(n) + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f: json.dump(obj, f)
    os.replace(tmp, _path(n))


def _hash(pw, salt): return hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), ITER).hex()
def _tok(t): return hashlib.sha256(t.encode()).hexdigest()


def users(): return _read("users.json", {"users": []})["users"]
def has_users(): return bool(users())
def get(uid): return next((u for u in users() if u["id"] == uid), None)
def public(u): return {"id": u["id"], "name": u["name"], "admin": bool(u.get("admin")), "owner": bool(u.get("owner"))}


def _check(name, pw):
    if not NAME_RE.fullmatch(name or ""): raise ValueError("User names are 2 to 30 letters, numbers, spaces, dots, dashes or underscores")
    if len(pw or "") < MIN_PW: raise ValueError(f"Passwords need at least {MIN_PW} characters")


def create(name, pw, admin=False):
    name = (name or "").strip(); _check(name, pw)
    with LOCK:
        us = users()
        if any(u["name"].lower() == name.lower() for u in us): raise ValueError("That user name is taken")
        salt = secrets.token_hex(16); first = not us
        u = {"id": secrets.token_hex(5), "name": name, "salt": salt, "hash": _hash(pw, salt), "admin": admin or first, "owner": first, "created": int(time.time())}
        us.append(u); _write("users.json", {"users": us})
        return u


def verify(name, pw):
    """The user for a right name and password, else None. Five wrong tries in a row lock that name for a minute, doubling each time."""
    key = (name or "").strip().lower(); now = time.time()
    with LOCK:
        f = _FAILS.get(key)
        if f and f[1] > now: raise PermissionError("Too many tries. Wait a minute and try again.")
        u = next((x for x in users() if x["name"].lower() == key), None)
        ok = u is not None and hmac.compare_digest(_hash(pw or "", u["salt"]), u["hash"])
        if u is None: _hash(pw or "", "00" * 16)   # similar time whether or not the name exists
        if ok: _FAILS.pop(key, None); return u
        c = (f[0] if f else 0) + 1
        _FAILS[key] = [c, now + 60 * 2 ** (c // 5 - 1) if c >= 5 and c % 5 == 0 else 0]
        return None


def new_session(uid):
    t = secrets.token_urlsafe(32)
    with LOCK:
        s = _read("sessions.json", {}); now = time.time()
        s = {k: v for k, v in s.items() if v["exp"] > now}
        s[_tok(t)] = {"uid": uid, "exp": now + SESSION_DAYS * 86400}
        _write("sessions.json", s)
    return t


def user_for(token):
    if not token: return None
    s = _read("sessions.json", {}).get(_tok(token))
    if not s or s["exp"] < time.time(): return None
    return get(s["uid"])


def end_session(token):
    with LOCK:
        s = _read("sessions.json", {})
        if s.pop(_tok(token or ""), None) is not None: _write("sessions.json", s)


def end_all(uid, keep=None):
    with LOCK:
        s = _read("sessions.json", {})
        s = {k: v for k, v in s.items() if v["uid"] != uid or k == _tok(keep or "")}
        _write("sessions.json", s)


def set_password(uid, pw):
    _check("ok", pw)
    with LOCK:
        us = users(); u = next((x for x in us if x["id"] == uid), None)
        if not u: raise ValueError("No such user")
        u["salt"] = secrets.token_hex(16); u["hash"] = _hash(pw, u["salt"]); _write("users.json", {"users": us})


def remove(uid):
    with LOCK:
        us = users(); u = next((x for x in us if x["id"] == uid), None)
        if not u: raise ValueError("No such user")
        if u.get("owner"): raise ValueError("The first account cannot be removed")
        _write("users.json", {"users": [x for x in us if x["id"] != uid]}); end_all(uid)
