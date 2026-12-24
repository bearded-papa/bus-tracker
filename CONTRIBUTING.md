# Contributing

Thanks for looking. This is a small project, so please open an issue to talk about a change before writing a big one.

## Rules

- The site is plain HTML and JavaScript with **no build step**. The API is Python using the standard library (plus Apprise and pywebpush for alerts).
- Work on a branch and open a pull request. Never commit an API key, token or password.
- Every change adds a unique entry at the end of `site/whatsnew.json` and bumps `CACHE` in `site/sw.js`. A new script under `site/js/` is also added to `index.html` and to `SHELL` in `sw.js`.
- Check new screens in dark and light mode, at phone width (393 px) and on a wide screen.
- Run the tests before you push:
  - `python3 -B -m unittest discover -s deploy/api/tests`
  - `node --test deploy/js-tests/*.test.js`
- In the pull request say **what you tested and on what device**. Anything not tried on a real phone or the real timetable is "unverified", and that is fine to say.

## Issues and privacy

Issues are public. Please do **not** paste personal details into them: no passwords, keys or tokens, no home address or exact location, and nothing about other people. Remove those from logs and screenshots first. Support is best effort (see the README).

## AI-assisted code


Much of this code was written with Claude. The same rules apply to everyone: tests must pass, a person reads and merges every pull request, and claims are labelled unverified until checked on real data. More in [How this was built](deploy/docs/how-this-was-built.md).

## Licence

By contributing you agree your work is released under the project's licence (AGPL-3.0, see `LICENSE`).
