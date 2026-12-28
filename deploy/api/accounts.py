"""Accounts and sessions for the bus tracker (stdlib only).

Users live in DATA/users.json (name, salt, password hash, admin flag, owner flag), sessions in DATA/sessions.json (only a hash of each
token is kept). The first account created is the owner: it adopts everything saved before accounts existed and keeps the stack-variable
fallbacks (Gotify, ntfy). Each account's own data lives in DATA/users/<id>/ (see server.py).
"""
import base64, hashlib, hmac, json, os, re, secrets, struct, threading, time
import urllib.parse

DATA = os.environ.get("DATA_DIR", "/data")
LOCK = threading.RLock()
SESSION_DAYS = 30
ITER = 200_000
NAME_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9 ._-]{1,29}")
MIN_PW = 12   # new passwords only: signing in never checks the length, so older shorter passwords still work
_FAILS = {}   # ("name", lower-case name, client address) or ("ip", client address) -> [wrong tries, locked-until, last wrong try]: slows down guessing a password
FAIL_FORGET = 900   # wrong tries are forgotten after 15 quiet minutes
IP_LIMIT = 20       # wrong tries from one address (any names) before that address is locked out


def _path(n): return os.path.join(DATA, n)


def _read(n, default):
    try:
        with open(_path(n)) as f: return json.load(f)
    except (OSError, ValueError): return default


class DataFolderError(Exception):
    """The data folder can't be written (usually its owner is wrong: the app runs as user 1000). Kept apart from PermissionError, which
    this file also uses for "too many tries", so a folder problem is never shown to a person as if it were a lock-out."""


def _write(n, obj):
    try:
        os.makedirs(DATA, exist_ok=True)
        tmp = _path(n) + ".tmp"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f: json.dump(obj, f)
        os.replace(tmp, _path(n))
    except OSError as e:
        print("data folder not writable:", repr(e), flush=True)
        raise DataFolderError("The server can't save its data. Ask whoever runs it to check the permissions on the data folder.") from e


def _hash(pw, salt): return hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), ITER).hex()
def _tok(t): return hashlib.sha256(t.encode()).hexdigest()


def users(): return _read("users.json", {"users": []})["users"]
def has_users(): return bool(users())
def get(uid): return next((u for u in users() if u["id"] == uid), None)
DEFAULT_LIMITS = {"alerts": 20, "commutes": 10, "notes": 500}
LIMIT_MAX = {"alerts": 100, "commutes": 50, "notes": 2000}


def limits(u):
    """How many saved alerts, commutes and notes an account may keep (the admin can change these per person)."""
    got = (u or {}).get("limits") or {}
    return {k: max(0, min(LIMIT_MAX[k], int(got.get(k, d)))) for k, d in DEFAULT_LIMITS.items()}


def public(u): return {"id": u["id"], "name": u["name"], "admin": bool(u.get("admin")), "owner": bool(u.get("owner")), "disabled": bool(u.get("disabled")), "pending": bool(u.get("pending")), "last": u.get("last", 0), "created": u.get("created", 0), "demo": bool(u.get("demo")), "limits": limits(u), "setup": u.get("setup") or {}, "tfa": tfa_on(u), "backup_left": len((u.get("tfa") or {}).get("backup") or [])}


# ----- settings that belong to the whole server (admin): are sign-ups open? -----
def config():
    c = _read("accounts-config.json", {})
    return {"signups": bool(c.get("signups")), "demo": bool(c.get("demo"))}


def set_signups(on):
    with LOCK: c = _read("accounts-config.json", {}); c["signups"] = bool(on); _write("accounts-config.json", c)


# ----- the demo account: one shared read-only user that anyone who can reach the sign-in screen may try; the server wipes it every 24 hours -----
DEMO_EVERY = 24 * 3600
_SIGNUP_HITS = {}   # address -> sign-ups made in the last hour
_DEMO_HITS = {}   # address -> times it started a demo in the last hour


def set_demo(on):
    with LOCK:
        c = _read("accounts-config.json", {}); c["demo"] = bool(on); c["demo_reset"] = int(time.time()); _write("accounts-config.json", c)


def demo_due(now=None):
    """True when the demo is on and its last wipe was 24 hours or more ago."""
    c = _read("accounts-config.json", {})
    return bool(c.get("demo")) and (now or time.time()) - int(c.get("demo_reset", 0)) >= DEMO_EVERY


def demo_reset_stamp():
    with LOCK: c = _read("accounts-config.json", {}); c["demo_reset"] = int(time.time()); _write("accounts-config.json", c)


def demo_try(ip, limit=30):
    """False once an address has started the demo `limit` times in an hour."""
    now = time.time()
    with LOCK:
        h = [t for t in _DEMO_HITS.get(ip, []) if now - t < 3600]
        if len(h) >= limit: _DEMO_HITS[ip] = h; return False
        h.append(now); _DEMO_HITS[ip] = h
        if len(_DEMO_HITS) > 2000:
            for k in [k for k, v in _DEMO_HITS.items() if not v or now - v[-1] >= 3600]: _DEMO_HITS.pop(k, None)
        return True


def signup_try(ip, limit=5):
    """False once an address has made `limit` sign-up attempts in an hour (counts every try, good or bad)."""
    now = time.time()
    with LOCK:
        h = [t for t in _SIGNUP_HITS.get(ip, []) if now - t < 3600]
        if len(h) >= limit: _SIGNUP_HITS[ip] = h; return False
        h.append(now); _SIGNUP_HITS[ip] = h
        if len(_SIGNUP_HITS) > 2000:
            for k in [k for k, v in _SIGNUP_HITS.items() if not v or now - v[-1] >= 3600]: _SIGNUP_HITS.pop(k, None)
        return True


def demo_user():
    """The demo account, made on first use. It has a password nobody knows (it can only be entered through the demo button), is never an admin
    and starts with the first-run guide already done."""
    with LOCK:
        us = users(); u = next((x for x in us if x.get("demo")), None)
        if u: return u
        name = "Demo"
        while any(x["name"].lower() == name.lower() for x in us): name += "_"
        salt = secrets.token_hex(16)
        u = {"id": secrets.token_hex(5), "name": name, "salt": salt, "hash": _hash(secrets.token_urlsafe(32), salt), "admin": False, "owner": False, "demo": True,
             "created": int(time.time()), "setup": {"done": True, "steps": ["hide"]}}
        us.append(u); _write("users.json", {"users": us}); return u


# ----- a short record of who did what (admins read it) -----
def audit(who, text):
    with LOCK:
        a = _read("accounts-audit.json", []); a.append([int(time.time()), str(who)[:30], str(text)[:140]]); _write("accounts-audit.json", a[-100:])


def audit_log(): return _read("accounts-audit.json", [])


def _check(name, pw):
    if not NAME_RE.fullmatch(name or ""): raise ValueError("User names are 2 to 30 letters, numbers, spaces, dots, dashes or underscores")
    if len(pw or "") < MIN_PW: raise ValueError(f"Passwords need at least {MIN_PW} characters")


def create(name, pw, admin=False, pending=False):
    name = (name or "").strip(); _check(name, pw)
    with LOCK:
        us = users()
        if any(u["name"].lower() == name.lower() for u in us): raise ValueError("That user name is taken")
        salt = secrets.token_hex(16); first = not us
        u = {"id": secrets.token_hex(5), "name": name, "salt": salt, "hash": _hash(pw, salt), "admin": admin or first, "owner": first, "created": int(time.time()), **({"pending": True} if pending else {})}
        us.append(u); _write("users.json", {"users": us})
        return u


LOCK_MAX = 3600   # the longest a lock can get: an hour


class LockedOut(PermissionError):
    """Too many wrong tries. `seconds` is how long is left, so the sign-in screen can count down."""
    def __init__(self, seconds):
        self.seconds = max(1, int(seconds + 0.999))
        super().__init__("Too many tries. Try again in %s." % wait_text(self.seconds))


def wait_text(s): return "%d s" % s if s < 60 else "%d min %02d s" % (s // 60, s % 60)


def _locked(keys, now):
    return any((_FAILS.get(k) or [0, 0, 0])[1] > now for k in keys)


def _left(keys, now): return max([(_FAILS.get(k) or [0, 0, 0])[1] - now for k in keys] + [0])


def _strike(key, limit, now):
    """Count one wrong try for a key; every `limit` wrong tries in a row lock it, for a minute the first time and twice as long each time
    after that (up to an hour). The tries are forgotten after 15 quiet minutes counted from the end of the last lock, so a long lock does
    not wipe its own history."""
    f = _FAILS.get(key)
    c = (f[0] if f and now - max(f[2], f[1]) < FAIL_FORGET else 0) + 1
    _FAILS[key] = [c, now + min(LOCK_MAX, 60 * 2 ** (c // limit - 1)) if c % limit == 0 else (f[1] if f and f[1] > now else 0), now]


def verify(name, pw, ip=""):
    """The user for a right name and password, else None. Five wrong tries for one name from one address lock that name for that address for a
    minute (doubling each time, up to an hour, and starting again from a minute after a good sign-in), and 20 wrong tries from one address lock the whole address. Someone guessing from elsewhere cannot lock the real
    person out of their own account."""
    name_key = ("name", (name or "").strip().lower(), ip or ""); ip_key = ("ip", ip or ""); key = name_key[1]; now = time.time()
    with LOCK:
        if _locked((name_key, ip_key), now): raise LockedOut(_left((name_key, ip_key), now))
        u = next((x for x in users() if x["name"].lower() == key), None)
        ok = u is not None and not u.get("demo") and hmac.compare_digest(_hash(pw or "", u["salt"]), u["hash"])
        if u is None: _hash(pw or "", "00" * 16)   # similar time whether or not the name exists
        if ok:
            _FAILS.pop(name_key, None)   # a good sign-in starts this name's lock times again from a minute. The address's own count is kept: signing in to your own account must not wipe out a run of wrong guesses
            if u.get("pending"): raise PermissionError("Your account is waiting for an admin to approve it.")
            if u.get("disabled"): raise PermissionError("This account is switched off. Ask an admin.")
            u["last"] = int(time.time()); us = users()
            for x in us:
                if x["id"] == u["id"]: x["last"] = u["last"]
            _write("users.json", {"users": us}); return u
        _strike(name_key, 5, now); _strike(ip_key, IP_LIMIT, now)
        if len(_FAILS) > 5000:   # never grow without limit: drop what has been forgotten
            for k in [k for k, v in _FAILS.items() if now - v[2] >= FAIL_FORGET and v[1] <= now]: _FAILS.pop(k, None)
        return None


# ----- two-factor sign-in (16 Dec): authenticator-app codes (TOTP, RFC 6238) and one-time backup codes, standard library only -----
# A user record gets "tfa": {"secret" (base32), "backup": [sha256 of each unused backup code], "last": the newest time step used}. While it is being set up the record holds
# "tfa_setup": {"secret", "exp", "fails"} instead. After a right password the sign-in hands out a short-lived ticket (kept in memory, so a restart just means signing in again),
# and the code is checked against that ticket. Wrong codes are counted under their own key, which a right password does not clear, and only someone who already has the password
# can reach it, so nobody can lock another person out by guessing codes for their name.
TFA_STEP = 30
TICKET_LIFE = 300
TICKET_TRIES = 5
BACKUP_COUNT = 10
_BACKUP_CHARS = "abcdefghjkmnpqrstuvwxyz23456789"   # no 0/o, 1/l/i
_TICKETS = {}   # sha256(ticket) -> {"uid", "exp", "rem", "fails"}


def tfa_on(u): return bool((u or {}).get("tfa"))


def totp_at(secret, counter):
    d = hmac.new(base64.b32decode(secret), struct.pack(">Q", counter), "sha1").digest()
    o = d[-1] & 15
    return "%06d" % ((struct.unpack(">I", d[o:o + 4])[0] & 0x7FFFFFFF) % 1_000_000)


def totp_check(secret, code, last=0, now=None):
    """The time step a 6-digit code belongs to (this step, or one either side for a slow clock), if it is newer than the last one used; else None."""
    code = re.sub(r"\s", "", str(code or ""))
    if not re.fullmatch(r"[0-9]{6}", code): return None
    c0 = int((time.time() if now is None else now) // TFA_STEP); found = None
    for c in (c0 - 1, c0, c0 + 1):
        if hmac.compare_digest(totp_at(secret, c), code) and c > last: found = c
    return found


def _norm_backup(code): return re.sub(r"[^a-z0-9]", "", str(code or "").lower())
def _hash_backup(code): return hashlib.sha256(_norm_backup(code).encode()).hexdigest()


def _new_backup_codes():
    codes = []
    for _ in range(BACKUP_COUNT):
        c = "".join(secrets.choice(_BACKUP_CHARS) for _ in range(10)); codes.append(c[:5] + "-" + c[5:])
    return codes


def _set_user(uid, fn):
    with LOCK:
        us = users(); u = next((x for x in us if x["id"] == uid), None)
        if not u: raise ValueError("No such user")
        fn(u); _write("users.json", {"users": us}); return u


def tfa_begin(uid, pw, ip=""):
    """Start setting up: a new secret to scan or type. Needs the account's password (a signed-in session alone is not enough), and wrong ones count against the same lock as the other two-factor changes. Nothing is switched on until a code from the new secret has been checked."""
    u = get(uid)
    if not u or u.get("demo"): raise ValueError("Not available for this account")
    if tfa_on(u): raise ValueError("Two-factor sign-in is already on")
    now = time.time()
    with LOCK:
        _tfa_guard(u, ip, now)
        if not hmac.compare_digest(_hash(pw or "", u["salt"]), u["hash"]):
            _tfa_wrong(u, ip, now)
            raise ValueError("Your password is wrong")
    secret = base64.b32encode(secrets.token_bytes(20)).decode()
    _set_user(uid, lambda x: x.__setitem__("tfa_setup", {"secret": secret, "exp": int(time.time()) + 900, "fails": 0}))
    label = urllib.parse.quote("Bus tracker:" + u["name"], safe=":")
    return {"secret": secret, "uri": "otpauth://totp/%s?secret=%s&issuer=Bus%%20tracker&algorithm=SHA1&digits=6&period=30" % (label, secret)}


def tfa_enable(uid, code):
    """Switch it on once a right code from the new secret is given. Returns the backup codes, which are never shown again."""
    out = {}
    def go(x):
        s = x.get("tfa_setup")
        if not s or s["exp"] < time.time(): raise ValueError("The set-up timed out. Start again.")
        c = totp_check(s["secret"], code)
        if c is None:
            s["fails"] = s.get("fails", 0) + 1
            if s["fails"] >= 10: x.pop("tfa_setup", None)
            out["bad"] = True; return
        out["codes"] = _new_backup_codes()
        x["tfa"] = {"secret": s["secret"], "backup": [_hash_backup(k) for k in out["codes"]], "last": c, "since": int(time.time())}
        x.pop("tfa_setup", None)
    _set_user(uid, go)
    if out.get("bad"): raise ValueError("That code is not right. Check the clock on your phone and try the next code.")
    return out["codes"]


def tfa_use(uid, code):
    """Check a code for this account: 'app' for a good authenticator code, 'backup' for an unused backup code (which is then used up), else None."""
    with LOCK:
        us = users(); u = next((x for x in us if x["id"] == uid), None); t = (u or {}).get("tfa")
        if not t: return None
        c = totp_check(t["secret"], code, t.get("last", 0))
        if c is not None:
            t["last"] = c; _write("users.json", {"users": us}); return "app"
        n = _norm_backup(code); h = hashlib.sha256(n.encode()).hexdigest()
        if len(n) == 10 and h in t.get("backup", []):
            t["backup"].remove(h); _write("users.json", {"users": us}); return "backup"
        return None


def _tfa_key(u, ip): return ("tfa", u["name"].lower(), ip or "")


def _tfa_guard(u, ip, now):
    k = _tfa_key(u, ip)
    if _locked((k, ("ip", ip or "")), now): raise LockedOut(_left((k, ("ip", ip or "")), now))


def _tfa_wrong(u, ip, now):
    _strike(_tfa_key(u, ip), 5, now); _strike(("ip", ip or ""), IP_LIMIT, now)


def tfa_ticket(u, rem, ip=""):
    """After a right password for an account with two-factor on: a one-time ticket for the code step."""
    now = time.time(); _tfa_guard(u, ip, now)
    t = secrets.token_urlsafe(24)
    with LOCK:
        for k in [k for k, v in _TICKETS.items() if v["exp"] < now]: _TICKETS.pop(k, None)
        if len(_TICKETS) > 2000: _TICKETS.clear()
        _TICKETS[_tok(t)] = {"uid": u["id"], "exp": now + TICKET_LIFE, "rem": bool(rem), "fails": 0}
    return t


def ticket_alive(ticket):
    t = _TICKETS.get(_tok(ticket or "")); return bool(t and t["exp"] >= time.time())


def tfa_login(ticket, code, ip=""):
    """(user, stay signed in, how) for a right code on a good ticket; None for a wrong code or a dead ticket. Raises LockedOut after too many wrong codes."""
    now = time.time(); k = _tok(ticket or "")
    with LOCK:
        t = _TICKETS.get(k)
        if not t or t["exp"] < now: _TICKETS.pop(k, None); return None
        u = get(t["uid"])
        if not u or not tfa_on(u) or u.get("disabled") or u.get("pending"): _TICKETS.pop(k, None); return None
        _tfa_guard(u, ip, now)
        how = tfa_use(u["id"], code)
        if how:
            _TICKETS.pop(k, None); _FAILS.pop(_tfa_key(u, ip), None)
            try: _set_user(u["id"], lambda x: x.__setitem__("last", int(now)))
            except Exception: pass
            return get(u["id"]), t["rem"], how
        t["fails"] += 1; _tfa_wrong(u, ip, now)
        if t["fails"] >= TICKET_TRIES: _TICKETS.pop(k, None)
        return None


def _tfa_confirm(uid, pw, code, ip):
    """Password and a code, for the changes that weaken or renew two-factor. Wrong ones count against the same lock."""
    now = time.time(); u = get(uid)
    if not u or not tfa_on(u): raise ValueError("Two-factor sign-in is not on")
    with LOCK:
        _tfa_guard(u, ip, now)
        if hmac.compare_digest(_hash(pw or "", u["salt"]), u["hash"]) and tfa_use(uid, code): return u
        _tfa_wrong(u, ip, now)
    raise ValueError("Your password or code is wrong")


def tfa_disable(uid, pw, code, ip=""):
    _tfa_confirm(uid, pw, code, ip)
    _set_user(uid, lambda x: (x.pop("tfa", None), x.pop("tfa_setup", None)))


def tfa_new_codes(uid, pw, code, ip=""):
    _tfa_confirm(uid, pw, code, ip); codes = _new_backup_codes()
    _set_user(uid, lambda x: x["tfa"].__setitem__("backup", [_hash_backup(k) for k in codes]))
    return codes


def tfa_reset(uid):
    """An admin switches it off for someone who lost their phone and backup codes; that person is signed out everywhere."""
    _set_user(uid, lambda x: (x.pop("tfa", None), x.pop("tfa_setup", None))); end_all(uid)


def new_session(uid, days=SESSION_DAYS):
    t = secrets.token_urlsafe(32)
    with LOCK:
        s = _read("sessions.json", {}); now = time.time()
        s = {k: v for k, v in s.items() if v["exp"] > now}
        s[_tok(t)] = {"uid": uid, "exp": now + days * 86400}
        _write("sessions.json", s)
    return t


def user_for(token):
    if not token: return None
    s = _read("sessions.json", {}).get(_tok(token))
    if not s or s["exp"] < time.time(): return None
    u = get(s["uid"])
    return None if not u or u.get("disabled") or u.get("pending") else u


def end_session(token):
    with LOCK:
        s = _read("sessions.json", {})
        if s.pop(_tok(token or ""), None) is not None: _write("sessions.json", s)


def end_all(uid, keep=None):
    """Sign an account out everywhere except the session in keep. With no session to keep (an admin's reset, switching the account off) its API keys go too."""
    if keep is None: drop_api_keys(uid)
    with LOCK:
        s = _read("sessions.json", {})
        s = {k: v for k, v in s.items() if v["uid"] != uid or k == _tok(keep or "")}
        _write("sessions.json", s)


def set_password(uid, pw):
    _check("ok", pw)
    with LOCK:
        us = users(); u = next((x for x in us if x["id"] == uid), None)
        if not u: raise ValueError("No such user")
        if u.get("demo"): raise ValueError("The demo account has no password")
        u["salt"] = secrets.token_hex(16); u["hash"] = _hash(pw, u["salt"]); _write("users.json", {"users": us})


def remove(uid):
    with LOCK:
        us = users(); u = next((x for x in us if x["id"] == uid), None)
        if not u: raise ValueError("No such user")
        if u.get("owner"): raise ValueError("The first account cannot be removed")
        _write("users.json", {"users": [x for x in us if x["id"] != uid]}); end_all(uid)


def _update(uid, **k):
    with LOCK:
        us = users(); u = next((x for x in us if x["id"] == uid), None)
        if not u: raise ValueError("No such user")
        u.update(k); _write("users.json", {"users": us}); return u


def set_admin(uid, on):
    u = get(uid)
    if not u: raise ValueError("No such user")
    if u.get("demo"): raise ValueError("The demo account can never be an admin")
    if u.get("owner") and not on: raise ValueError("The first account always stays an admin")
    return _update(uid, admin=bool(on))


def set_disabled(uid, on):
    u = get(uid)
    if not u: raise ValueError("No such user")
    if u.get("owner") and on: raise ValueError("The first account cannot be switched off")
    if on: end_all(uid)
    return _update(uid, disabled=bool(on))


def approve(uid):
    u = get(uid)
    if not u: raise ValueError("No such user")
    return _update(uid, pending=False)


def end_everyone(keep=None):
    """Sign every account out on every device (except the session in keep): for a lost phone."""
    with LOCK:
        k = _tok(keep or "")
        _write("sessions.json", {t: v for t, v in _read("sessions.json", {}).items() if t == k})
        us = users()
        held = [u.pop("api_keys") for u in us if "api_keys" in u]
        if held: _write("users.json", {"users": us})


def set_limits(uid, new):
    if not isinstance(new, dict): raise ValueError("Limits must be numbers")
    u = get(uid)
    if not u: raise ValueError("No such user")
    cur = limits(u)
    for k in DEFAULT_LIMITS:
        if k in new:
            try: v = int(new[k])
            except (TypeError, ValueError): raise ValueError("Limits must be whole numbers")
            if not 0 <= v <= LIMIT_MAX[k]: raise ValueError(f"{k} can be 0 to {LIMIT_MAX[k]}")
            cur[k] = v
    return _update(uid, limits=cur)


PHOTO_RE = re.compile(r"data:image/jpeg;base64,[A-Za-z0-9+/=]+")
def mark_existing_set_up():
    """Once, when this version first starts: accounts that already exist skip the first-run wizard (only accounts made later see it)."""
    with LOCK:
        if _read("setup-migrated.json", None) is not None: return
        us = users()
        for u in us:
            if "setup" not in u: u["setup"] = {"done": True, "steps": ["hide"]}
        if us: _write("users.json", {"users": us})
        _write("setup-migrated.json", {"at": int(time.time())})


def set_setup(uid, new):
    """First-run progress for one account: {"done": bool, "steps": ["areas", "bods", ...]} (steps the person has finished or skipped)."""
    if not isinstance(new, dict): raise ValueError("Bad setup record")
    u = get(uid)
    if not u: raise ValueError("No such user")
    cur = dict(u.get("setup") or {})
    if "done" in new: cur["done"] = bool(new["done"])
    if "step" in new:   # the card the person was last on, so the wizard can pick up there
        st = new["step"]
        if not isinstance(st, str) or (st and not re.fullmatch(r"[a-z][a-z-]{1,15}", st)): raise ValueError("Bad setup step")
        cur["step"] = st
    if "steps" in new:
        st = new["steps"]
        if not isinstance(st, list) or len(st) > 20 or not all(isinstance(x, str) and re.fullmatch(r"[a-z][a-z-]{1,15}", x) for x in st): raise ValueError("Bad setup steps")
        cur["steps"] = sorted(set(st))
    return _update(uid, setup=cur)


def try_ask(uid, gap=3600):
    """True (and remembered) if this account has not asked the admins for something in the last `gap` seconds."""
    with LOCK:
        u = get(uid); now = int(time.time())
        if not u or now - int(u.get("asked", 0)) < gap: return False
        _update(uid, asked=now); return True


def set_photo(uid, data):
    """A small round profile picture, kept as a JPEG data URL (the phone shrinks it first). An empty string removes it."""
    data = data or ""
    if data and (len(data) > 40000 or not PHOTO_RE.fullmatch(data)): raise ValueError("That photo is not usable. Try another one.")
    return _update(uid, photo=data)


def rename(uid, name):
    name = (name or "").strip()
    if not NAME_RE.fullmatch(name): raise ValueError("User names are 2 to 30 letters, numbers, spaces, dots, dashes or underscores")
    with LOCK:
        if any(u["name"].lower() == name.lower() and u["id"] != uid for u in users()): raise ValueError("That user name is taken")
        return _update(uid, name=name)


# ----- API keys: read-only access for other apps and scripts, without the account password. Only a hash of each key is stored. -----
KEY_PREFIX = "btk_"
MAX_API_KEYS = 10


def api_keys(uid):
    """The account's keys as the Settings page lists them: never the key itself, nor its hash."""
    return [{"id": k["id"], "name": k["name"], "made": k["made"], "used": k.get("used", 0)} for k in (get(uid) or {}).get("api_keys") or []]


def new_api_key(uid, name):
    """Make a key and return it. This is the only time it can be read."""
    name = " ".join(str(name or "").split())[:40]
    if not name: raise ValueError("Give the key a name, so you know what uses it")
    key = KEY_PREFIX + secrets.token_urlsafe(32)

    def add(u):
        if u.get("demo"): raise ValueError("Not available for this account")
        have = u.get("api_keys") or []
        if len(have) >= MAX_API_KEYS: raise ValueError(f"An account can have {MAX_API_KEYS} keys. Remove one first.")
        u["api_keys"] = have + [{"id": secrets.token_hex(4), "name": name, "hash": _tok(key), "made": int(time.time())}]
    _set_user(uid, add)
    return key


def drop_api_key(uid, kid):
    _set_user(uid, lambda u: u.__setitem__("api_keys", [k for k in u.get("api_keys") or [] if k["id"] != kid]))


def drop_api_keys(uid):
    with LOCK:
        if (get(uid) or {}).get("api_keys"): _set_user(uid, lambda u: u.pop("api_keys", None))


def user_for_api_key(key):
    """The account a key belongs to, or None. Notes the day it was last used."""
    if not str(key or "").startswith(KEY_PREFIX): return None
    h = _tok(key)
    for u in users():
        for k in u.get("api_keys") or []:
            if not hmac.compare_digest(k["hash"], h): continue
            if u.get("disabled") or u.get("pending") or u.get("demo"): return None
            now = int(time.time())
            if now - k.get("used", 0) >= 86400:
                def note(x):
                    for y in x.get("api_keys") or []:
                        if y["id"] == k["id"]: y["used"] = now
                try: _set_user(u["id"], note)
                except (DataFolderError, ValueError): pass
            return u
    return None
