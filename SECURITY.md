# Security policy

Bus tracker is a hobby project, written with a lot of help from an AI coding assistant (Claude) and reviewed by its owner. Every change goes through tests and a pull request, but it has **not had an independent security audit**. Please read it with that in mind.

## Reporting a problem

Please report security problems **privately**, not as a public issue: use GitHub's "Report a vulnerability" button on the repository's Security tab (private vulnerability reporting). Include what you found, how to reproduce it, and what you think the impact is.

You will get a first reply within about a week. This is a spare-time project, so fixes may take longer, but real problems are treated as urgent.

## In scope

- Sign-in, sessions, two-factor sign-in, account separation (one user seeing another's data).
- The API (`deploy/api/`) and the web server settings (`deploy/default.conf.template`).
- Anything that exposes a key or token (BODS key, notification tokens, rail keys).
- The container images and the example compose files.

## Not in scope

- Problems that need an attacker who already controls your server or your admin account.
- Missing rate limits on pages that need no sign-in and return only public timetable data.
- The accuracy of bus times (that is a bug, not a vulnerability; please open an issue).

## What already protects it

Hashed passwords (PBKDF2, 200,000 rounds), optional authenticator-app sign-in, HttpOnly SameSite session cookies, a strict Content-Security-Policy with no inline scripts or styles, nginx sign-in rate limits, an API container that runs as a normal user with all capabilities dropped, and keys kept in the app's data folder and never in the repository.

Automated checks run on the repository: CodeQL code scanning, a Python dependency audit, and a weekly scan of the published image for known vulnerabilities with fixes available (Trivy). Findings appear under the repository's Security tab. These catch known problems only; they are not a guarantee that none exist.

## Known gaps

Tracked openly as GitHub issues labelled `known-gap`. Examples: Dependabot and pip-audit check dependencies automatically, but GitHub Actions are not yet pinned by hash; many features are tested only in a headless browser and not yet on real phones.
