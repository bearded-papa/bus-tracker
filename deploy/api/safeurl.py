"""Calls to an address that an account typed in (Gotify, ntfy), made so they cannot be turned on the server's own network.

- The name is looked up once, the answer is checked, and the connection goes to exactly that address, so the name cannot be
  swapped for another one between the check and the call.
- Unless the caller is trusted (an admin), only public internet addresses are allowed. Addresses that are never allowed, for anyone:
  link-local (including the cloud metadata address), "this host" (0.0.0.0), multicast and reserved ranges.
- Redirects are not followed (a notification server has no reason to send one), and the system proxy settings are not used.
"""
import functools, http.client, ipaddress, socket, urllib.error, urllib.parse, urllib.request


class Blocked(OSError):
    """The address is not one this account may use. The text is safe to show to the person who typed it."""


def _ip(addr):
    ip = ipaddress.ip_address(addr.split("%")[0])
    return ip.ipv4_mapped if getattr(ip, "ipv4_mapped", None) else ip


def _inner(ip):
    """The IPv4 address hidden inside an IPv6 one (6to4 or NAT64), or None."""
    if ip.version != 6: return None
    if ip.sixtofour: return ip.sixtofour
    if ip in ipaddress.ip_network("64:ff9b::/96"): return ipaddress.ip_address(int(ip) & 0xFFFFFFFF)
    return None


def classify(addr, allow_private):
    """None if the address may be used, else why not."""
    ip = _ip(addr)
    inner = _inner(ip)
    if inner is not None:
        return classify(str(inner), allow_private)   # an address wrapped in a 6to4 or NAT64 prefix is judged by what is inside
    if ip.is_link_local or ip.is_unspecified or ip.is_multicast or getattr(ip, "is_site_local", False) or (ip.is_reserved and not ip.is_loopback):
        return "that address is not usable for notifications"
    if not allow_private and not ip.is_global:
        return "only an admin can use an address on a private network"
    return None


def resolve(host, port, allow_private):
    """The addresses for host that may be used. Raises Blocked if none may, OSError if the name cannot be found."""
    try: infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except UnicodeError: raise Blocked("that is not a valid address")
    out = []
    for fam, _, _, _, sa in infos:
        why = classify(sa[0], allow_private)
        if why: raise Blocked(why[0].upper() + why[1:] + ".")
        out.append((fam, sa))
    if not out: raise OSError("the name did not resolve")
    return out


def _connect(host, port, timeout, allow_private):
    last = None
    for fam, sa in resolve(host, port, allow_private):
        s = socket.socket(fam, socket.SOCK_STREAM)
        try:
            if timeout is not None and timeout is not socket._GLOBAL_DEFAULT_TIMEOUT: s.settimeout(timeout)
            s.connect(sa); return s
        except OSError as e:
            s.close(); last = e
    raise last or OSError("could not connect")


class _Conn(http.client.HTTPConnection):
    def __init__(self, *a, allow_private=False, **kw): super().__init__(*a, **kw); self._ap = allow_private
    def connect(self): self.sock = _connect(self.host, self.port, self.timeout, self._ap)


class _SConn(http.client.HTTPSConnection):
    def __init__(self, *a, allow_private=False, **kw): super().__init__(*a, **kw); self._ap = allow_private
    def connect(self):
        raw = _connect(self.host, self.port, self.timeout, self._ap)
        self.sock = self._context.wrap_socket(raw, server_hostname=self.host.rstrip("."))   # the certificate is still checked against the name that was typed


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None


class _H(urllib.request.HTTPHandler):
    def __init__(self, ap): super().__init__(); self.ap = ap
    def http_open(self, req): return self.do_open(functools.partial(_Conn, allow_private=self.ap), req)


class _HS(urllib.request.HTTPSHandler):
    def __init__(self, ap): super().__init__(); self.ap = ap
    def https_open(self, req): return self.do_open(functools.partial(_SConn, allow_private=self.ap), req, context=self._context)


def check_url(url, allow_private):
    """For the Settings page: raises Blocked if the name or address in url is one this account may not use. A name that cannot be found is let through (the send will fail on its own)."""
    p = urllib.parse.urlsplit(url)
    if p.scheme not in ("http", "https") or not p.hostname or p.username or p.password: raise Blocked("that is not a usable web address")
    try: resolve(p.hostname, p.port or (443 if p.scheme == "https" else 80), allow_private)
    except Blocked: raise
    except OSError: pass


def open_url(req, timeout, allow_private=False):
    """Like urllib.request.urlopen(req, timeout=...) for an address typed in by an account."""
    u = req.full_url if hasattr(req, "full_url") else str(req)
    p = urllib.parse.urlsplit(u)
    if p.scheme not in ("http", "https") or not p.hostname or p.username or p.password: raise Blocked("that is not a usable web address")
    op = urllib.request.build_opener(urllib.request.ProxyHandler({}), _H(allow_private), _HS(allow_private), _NoRedirect())
    try: return op.open(req, timeout=timeout)
    except urllib.error.URLError as e:
        if isinstance(e.reason, Blocked): raise e.reason from None   # say why, not "urlopen error"
        raise
