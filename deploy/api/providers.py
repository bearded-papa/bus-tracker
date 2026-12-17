"""Extra alert routes besides Gotify and ntfy: Telegram, Pushover and email, sent through Apprise.

What the server owner sets once (stack variables):
  TELEGRAM_BOT_TOKEN   from @BotFather (/newbot); or paste it in Settings, Keys (a token typed there wins)
  PUSHOVER_APP_TOKEN   from pushover.net (Create an Application)
  SMTP_HOST, SMTP_PORT (587, or 465 for SSL), SMTP_USER, SMTP_PASS, SMTP_FROM   an outgoing mail account

What each person sets (kept in their own data/users/<id>/secrets.json, handled by server.py):
  Telegram  tap a one-time link and press Start: the server finds the chat itself (no chat id typed)
  Pushover  their own user key
  Email     their address, confirmed with a code sent to it

Nobody can give the server an Apprise address: build_url() makes it from fixed schemes and checked values, so a user cannot make the server
call any host they like. Apprise is imported only when something is sent."""
import hashlib, json, logging, os, re, secrets, threading, time, urllib.error, urllib.parse, urllib.request

NAMES = ("telegram", "pushover", "email")
TITLES = {"telegram": "Telegram", "pushover": "Pushover", "email": "Email"}
TG_CODE_SECS, EMAIL_CODE_SECS = 600, 600
SEND_LIMIT = {"telegram": 120, "pushover": 120, "email": 30, "push": 120}   # messages per person per hour: a typed address must not become a spam relay
EMAIL_CODES_PER_HOUR = 3

_LOCK = threading.Lock()
_TG = {}           # one-time start code -> (account id, expiry)
_EMAIL = {}        # account id -> {"to", "hash", "exp", "tries", "made": [times]}
_SENT = {}         # (account id, route) -> [send times in the last hour]
_BOT = {"name": "", "at": 0}
_log = lambda *a: print("[providers]", *a, flush=True)
TOKENS = {}   # set by server.py from Settings > Keys (a value typed there wins over the stack variable)
KEYS = ("telegram", "pushover", "smtp_host", "smtp_port", "smtp_user", "smtp_pass", "smtp_from")
KEY_RULES = {   # what Settings > Keys accepts for each: (pattern, what to say when it does not fit)
    "telegram": (r"\d{5,14}:[A-Za-z0-9_-]{30,60}", "That does not look like a bot token. It is numbers, a colon, then letters and numbers, from @BotFather."),
    "pushover": (r"[A-Za-z0-9]{30}", "A Pushover app token is 30 letters and numbers."),
    "smtp_host": (r"[A-Za-z0-9.-]{1,200}", "The mail server is a name like smtp.gmail.com."),
    "smtp_port": (r"\d{1,5}", "The port is a number, usually 587 or 465."),
    "smtp_user": (r"[\x21-\x7e]{1,200}", "The user name has no spaces."),
    "smtp_pass": (r"[\x20-\x7e]{1,200}", "The password is letters, numbers and symbols (no accents)."),
    "smtp_from": (r".{1,254}", "The from address should look like bus@example.com."),
}


def set_token(name, value):
    """The Telegram bot token typed on the Keys page (or "" to go back to the stack variable). A new token means a new bot, so the cached bot name is dropped."""
    value = str(value or "").strip()
    if TOKENS.get(name) != value: TOKENS[name] = value; _BOT.update(name="", at=0)


# ---------- what the owner has set up ----------
def owner():
    e = os.environ.get
    t = lambda k, env, d="": TOKENS.get(k) or e(env, d)
    try: port = int(t("smtp_port", "SMTP_PORT") or 587)
    except ValueError: port = 0
    return {"telegram": t("telegram", "TELEGRAM_BOT_TOKEN").strip(), "pushover": t("pushover", "PUSHOVER_APP_TOKEN").strip(),
            "host": t("smtp_host", "SMTP_HOST").strip(), "port": port, "user": t("smtp_user", "SMTP_USER").strip(), "pass": t("smtp_pass", "SMTP_PASS"), "from": t("smtp_from", "SMTP_FROM").strip()}


def available(name):
    """Has the server owner set this route up (so a person can use it)?"""
    o = owner()
    if name == "telegram": return bool(re.fullmatch(r"\d{5,14}:[A-Za-z0-9_-]{30,60}", o["telegram"]))
    if name == "pushover": return bool(re.fullmatch(r"[A-Za-z0-9]{30}", o["pushover"]))
    if name == "email": return bool(re.fullmatch(r"[A-Za-z0-9.-]{1,200}", o["host"]) and 0 < o["port"] < 65536 and clean_email(o["from"]) and o["user"] and o["pass"])
    return False


# ---------- checking what a person typed ----------
def clean_email(v):
    v = str(v or "").strip()
    if len(v) > 254 or ".." in v or not re.fullmatch(r"[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}", v): return ""
    return v


def clean_pushover_user(v):
    v = str(v or "").strip()
    return v if re.fullmatch(r"[A-Za-z0-9]{30}", v) else ""


def clean_chat(v):
    v = str(v or "").strip()
    return v if re.fullmatch(r"-?\d{1,20}", v) else ""


# ---------- the Apprise address, built here and nowhere else ----------
def _q(v, safe=""): return urllib.parse.quote(str(v), safe=safe)


def build_url(name, fields):
    """fields: {"chat"} | {"user"} | {"to"}. Returns an Apprise address, or "" when something is missing or odd."""
    o = owner(); t = "cto=8&rto=12"
    if name == "telegram":
        chat = clean_chat(fields.get("chat"))
        return f"tgram://{_q(o['telegram'], ':')}/{chat}?format=text&{t}" if chat and available(name) else ""
    if name == "pushover":
        user = clean_pushover_user(fields.get("user"))
        return f"pover://{user}@{o['pushover']}?format=text&{t}" if user and available(name) else ""
    if name == "email":
        to = clean_email(fields.get("to"))
        if not (to and available(name)): return ""
        mode = "ssl" if o["port"] == 465 else "starttls"
        return f"mailtos://{_q(o['user'])}:{_q(o['pass'])}@{o['host']}:{o['port']}?from={_q(o['from'])}&to={_q(to)}&mode={mode}&format=text&{t}"
    return ""


class _Catch(logging.Handler):
    """Apprise reports why a send failed through the logging module; keep the last of it, with any secret taken out."""
    def __init__(self): super().__init__(logging.WARNING); self.lines = []
    def emit(self, r): self.lines.append(r.getMessage())


def _scrub(text, secrets_):
    for s in secrets_:
        if s and len(s) > 3: text = text.replace(s, "…").replace(_q(s), "…")
    return text


def send(name, title, message, link=None, fields=None):
    """One message by one route. Returns (ok, short detail that is safe to show). Never raises."""
    url = build_url(name, fields or {})
    if not url: return False, "not set up"
    try: import apprise
    except ImportError: return False, "Apprise is not installed in this server image"
    o = owner(); catch = _Catch(); lg = logging.getLogger("apprise"); lg.addHandler(catch)
    try:
        ap = apprise.Apprise()
        if not ap.add(url): return False, "the address could not be built"
        body = (message + ("\n\n" + link if link else ""))[:1500]
        ok = bool(ap.notify(title=str(title)[:200], body=body))
        if ok: return True, "sent"
        why = _scrub(" ".join(catch.lines)[:200], [o["telegram"], o["pushover"], o["pass"]])
        return False, why or "the provider did not accept it"
    except Exception as e:
        return False, _scrub(repr(e)[:150], [o["telegram"], o["pushover"], o["pass"]])
    finally: lg.removeHandler(catch)


def allow(uid, name, now=None):
    """Hourly cap on one person's messages by one route. Counts the message when it says yes."""
    now = now or time.time()
    with _LOCK:
        l = [t for t in _SENT.get((uid, name), []) if t > now - 3600]
        if len(l) >= SEND_LIMIT[name]: _SENT[(uid, name)] = l; return False
        l.append(now); _SENT[(uid, name)] = l; return True


def smtp_check():
    """Settings > Keys, Test on a mail row: log in to the mail server with the saved settings (nothing is sent). Returns (ok, message); never shows the password."""
    import smtplib
    o = owner()
    if not (o["host"] and o["user"] and o["pass"]): return False, "Nothing to test yet: the mail server, user name and password are needed."
    try:
        s = smtplib.SMTP_SSL(o["host"], o["port"], timeout=12) if o["port"] == 465 else smtplib.SMTP(o["host"], o["port"], timeout=12)
        try:
            if o["port"] != 465: s.starttls()
            s.login(o["user"], o["pass"])
        finally:
            try: s.quit()
            except Exception: pass
        return True, "Works. The mail server accepted the login."
    except smtplib.SMTPAuthenticationError: return False, "Rejected. The mail server says the user name or password is wrong."
    except Exception as e: return False, "Could not use the mail server (%s)." % _scrub(type(e).__name__ + ": " + str(e)[:80], [o["pass"]])


# ---------- Telegram: find the chat from a one-time start link ----------
def _tg_call(method, params=None, timeout=15):
    token = owner()["telegram"]
    req = urllib.request.Request(f"https://api.telegram.org/bot{token}/{method}", data=json.dumps(params or {}).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r: return json.load(r)


def bot_name():
    """The bot's @username (asked once an hour). '' when the token is not set or wrong."""
    if not available("telegram"): return ""
    if _BOT["name"] and _BOT["at"] > time.time() - 3600: return _BOT["name"]
    try:
        n = ((_tg_call("getMe").get("result")) or {}).get("username") or ""
        if re.fullmatch(r"[A-Za-z0-9_]{3,64}", n): _BOT.update(name=n, at=time.time())
        return _BOT["name"]
    except Exception as e: _log("Telegram getMe failed:", _scrub(repr(e), [owner()["telegram"]])); return ""


def tg_link(uid, now=None):
    """A one-time link that opens the bot with this person's code. (link, seconds it lasts) or ("", 0) when the bot is not set up."""
    now = now or time.time(); name = bot_name()
    if not name: return "", 0
    with _LOCK:
        for c in [c for c, (u, exp) in _TG.items() if u == uid or exp < now]: del _TG[c]   # one live code per person
        code = secrets.token_urlsafe(9); _TG[code] = (uid, now + TG_CODE_SECS)
    return f"https://t.me/{name}?start={code}", TG_CODE_SECS


def tg_waiting(now=None):
    now = now or time.time()
    with _LOCK: return any(exp >= now for _, exp in _TG.values())


def tg_claim(code, now=None):
    """The account a /start code belongs to (used up), or None."""
    now = now or time.time()
    with _LOCK:
        hit = _TG.pop(code, None)
    return hit[0] if hit and hit[1] >= now else None


def tg_poll_once(offset, on_start):
    """One long poll. on_start(uid, chat id, first name) saves the chat. Returns the next offset."""
    r = _tg_call("getUpdates", {"offset": offset, "timeout": 20, "allowed_updates": ["message"]}, timeout=35)
    for u in r.get("result") or []:
        offset = max(offset or 0, u.get("update_id", 0) + 1)
        m = u.get("message") or {}; chat = m.get("chat") or {}; txt = str(m.get("text") or "")
        if chat.get("type") != "private" or not txt.startswith("/start "): continue
        uid = tg_claim(txt[7:].strip())
        if not uid or not clean_chat(chat.get("id")): continue
        try:
            on_start(uid, str(chat["id"]), str((m.get("from") or {}).get("first_name") or "")[:40])
            _tg_call("sendMessage", {"chat_id": chat["id"], "text": "Connected. Bus tracker alerts will arrive here."})
        except Exception as e: _log("Telegram connect failed:", _scrub(repr(e), [owner()["telegram"]]))
    return offset


def tg_loop(on_start):
    """Background thread: polls Telegram only while someone has a start link waiting (outgoing calls only, no public address needed)."""
    offset = None
    while True:
        if not (available("telegram") and tg_waiting()): time.sleep(2); continue
        try: offset = tg_poll_once(offset, on_start)
        except Exception as e:
            _log("Telegram poll failed:", _scrub(repr(e), [owner()["telegram"]])); time.sleep(8)


# ---------- email: the address is only used once its owner has typed back a code sent to it ----------
def _h(uid, code): return hashlib.sha256(f"{uid}:{code}".encode()).hexdigest()


def email_begin(uid, to, now=None):
    """Make a 6-digit code for this address. Returns (code, "") or ("", why not)."""
    now = now or time.time(); to = clean_email(to)
    if not to: return "", "That does not look like an email address."
    if not available("email"): return "", "Email is not set up on this server."
    with _LOCK:
        e = _EMAIL.get(uid) or {"made": []}; e["made"] = [t for t in e["made"] if t > now - 3600]
        if len(e["made"]) >= EMAIL_CODES_PER_HOUR: _EMAIL[uid] = e; return "", "Too many codes asked for. Try again in an hour."
        code = f"{secrets.randbelow(10**6):06d}"; e["made"].append(now)
        e.update(to=to, hash=_h(uid, code), exp=now + EMAIL_CODE_SECS, tries=0); _EMAIL[uid] = e
    return code, ""


def email_verify(uid, code, now=None):
    """The address when the code is right (used up), else ("", why)."""
    now = now or time.time(); code = re.sub(r"\D", "", str(code or ""))
    with _LOCK:
        e = _EMAIL.get(uid)
        if not e or not e.get("hash") or e["exp"] < now: return "", "That code has run out. Ask for a new one."
        e["tries"] += 1
        if e["tries"] > 5: e["hash"] = ""; return "", "Too many wrong codes. Ask for a new one."
        if not secrets.compare_digest(e["hash"], _h(uid, code)): return "", "That is not the code."
        e["hash"] = ""; return e["to"], ""


def email_pending(uid, now=None):
    now = now or time.time(); e = _EMAIL.get(uid)
    return e["to"] if e and e.get("hash") and e["exp"] >= now else ""
