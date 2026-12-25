# Decisions

Short records of choices that shape the project. Newest last. Each says what was chosen and why.

- **No build step.** The site is plain HTML and JS so anyone can read and change it, and there is nothing to break in a toolchain. Cost: larger files and some repeated code.
- **One image, two containers.** The web (nginx) and API (Python) containers use the same image with a different command, so they are always the same build. A Status page warns when they differ.
- **Standard-library Python for the API.** Few dependencies means fewer things to patch. The exceptions are Apprise (alert providers) and pywebpush, each imported only when used.
- **Accounts and keys live in the app, not in environment variables.** Keys are typed into the app and kept in the data volume, never in the repository or a compose file.
- **Sessions are HttpOnly cookies, passwords PBKDF2 (200,000 rounds), optional authenticator-app sign-in.** Chosen over third-party sign-in to keep the app self-contained.
- **Strict CSP with no inline scripts** (since beta.31) **and no inline styles** (since 24 Dec 2026), tested with real nginx and a browser.
- **The bus record is optional.** One setting, `BUS_RECORD`, turns the recorder, archive and their admin pages on or off; a new server starts with it off.
- **Merge by default, one release a night.** Every merge builds the `:beta` image; a release only adds a version label and notes.
- **Every PR is read and merged by the owner, with tests and image build required.** Work is labelled unverified until checked on real data.
- **The bus record is built to be checkable.** Saving rules are written in a method log, days are sealed with chained hashes, corrections are logged and never edited, and the tuning period has a one-way lock.
- **Declined:** moving the server host (the owner prefers to keep it where it is) and server-side map tile caching (not worth it at family-sized use).
- **Licence: AGPL-3.0** (24 Dec 2026). It is a hosted web service, and AGPL keeps modified hosted copies open too. Anyone may self-host it freely.
- **No tracking of who uses the app** (25 Dec 2026). The app and website send nothing back to the owner, so use is only seen in what GitHub already shows (page views, image pulls, stars). Chosen because a ping from a self-hosted server carries an IP address, because self-hosters expect none, and because it would need another internet-facing service to run.
