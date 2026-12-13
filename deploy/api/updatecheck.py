"""Is there a newer release than the image that is running?

Asks GitHub for the latest release of the repository and compares it with the commit this image was built from (BUS_COMMIT):
the image is behind when that commit is not in the release's history. A main build that is ahead of the release counts as up to date.
- GITHUB_REPO   which repository (default bearded-papa/bus-tracker)
- GITHUB_TOKEN  optional; a read-only token is needed while the repository is private (Contents: read). No token: it works for a public repository only.
- UPDATE_CHECK=0 turns it off.
Only the repository name and the commit go to GitHub. The result is kept in memory; it is looked up again every 6 hours (and when the Status page asks, at most once a minute)."""
import json, os, threading, time, urllib.error, urllib.request

REPO = (os.environ.get("GITHUB_REPO") or "bearded-papa/bus-tracker").strip()
ON = (os.environ.get("UPDATE_CHECK") or "1").strip() != "0"
EVERY = 6 * 3600
INFO = {"t": 0, "ok": False, "why": "", "update": False, "tag": "", "url": "", "date": ""}
_LOCK = threading.Lock()


def _get(path):
    h = {"Accept": "application/vnd.github+json", "User-Agent": "bus-tracker/1.0 (update check)", "X-GitHub-Api-Version": "2022-11-28"}
    tok = (os.environ.get("GITHUB_TOKEN") or "").strip()
    if tok: h["Authorization"] = "Bearer " + tok
    with urllib.request.urlopen(urllib.request.Request("https://api.github.com/repos/" + REPO + path, headers=h), timeout=12) as r:
        return json.loads(r.read().decode("utf-8"))


IMAGE_PATHS = ("site/", "deploy/")   # a release that only changed other files (workflows, docs) makes the same image: not an update


def decide(release, compare_status, files=None):
    """(update available?) from the latest release and GitHub's compare of release...running commit: behind, and the difference touches the image."""
    if not release or compare_status != "behind": return False
    if files is None: return True
    return any(str(f.get("filename") or "").startswith(IMAGE_PATHS) for f in files)


def check(commit=None, get=_get):
    """Look it up now. Returns the INFO dict."""
    commit = (commit if commit is not None else os.environ.get("BUS_COMMIT") or "").strip()
    out = {"t": int(time.time()), "ok": False, "why": "", "update": False, "tag": "", "url": "", "date": ""}
    try:
        if not ON: out["why"] = "turned off (UPDATE_CHECK=0)"
        elif not commit: out["why"] = "this is not a GitHub build (no commit label)"
        else:
            rels = [r for r in get("/releases?per_page=10") if not r.get("draft")]
            if not rels: out["why"] = "no releases yet"
            else:
                rel = rels[0]; tag = str(rel.get("tag_name") or "")[:40]
                cmp_ = get("/compare/" + tag + "..." + commit); st = str(cmp_.get("status") or "")
                files = cmp_.get("files") if isinstance(cmp_.get("files"), list) and len(cmp_.get("files")) < 300 else None   # GitHub lists up to 300 files; more than that counts as changed
                out.update(ok=True, tag=tag, url=str(rel.get("html_url") or "")[:200], date=str(rel.get("published_at") or "")[:10], update=decide(rel, st, files))
    except urllib.error.HTTPError as e:
        out["why"] = ("GitHub says not found: the repository is private, so set GITHUB_TOKEN (read access to its contents)" if e.code in (401, 403, 404) and not os.environ.get("GITHUB_TOKEN")
                      else "GitHub answered " + str(e.code))
    except Exception as e:
        out["why"] = ("could not reach GitHub: " + str(e))[:120]
    with _LOCK: INFO.update(out)
    return dict(INFO)


def refresh(force=False):
    """The cached result; looks again when older than 6 hours, or when forced and older than a minute."""
    age = time.time() - INFO["t"]
    if age > EVERY or (force and age > 60): return check()
    return dict(INFO)


def public():
    """For the sign-in screen and the menu: only when an update exists, and only the tag and the release link."""
    return {"tag": INFO["tag"], "url": INFO["url"]} if INFO["update"] else None


def loop():
    time.sleep(20)
    while True:
        try: check()
        except Exception: pass
        time.sleep(EVERY)
