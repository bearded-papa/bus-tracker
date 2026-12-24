# Development

- Only `site/` and `deploy/` are edited as part of the app. There is no build step.
- Never commit an API key.
- Work on a `claude/<topic>` branch and open a pull request. The owner merges. Never push to main or force-push.
- Every change adds a unique entry to `site/whatsnew.json`.
- Check new interface in dark mode and at phone width (under 820 px).
- Run the Python tests with `python3 -m unittest discover -s deploy/api/tests -v`, and the browser-side tests with `node --test deploy/js-tests/<file>.test.js`.
- A new script under `site/js/` must be added to `index.html` and to the `SHELL` list in `sw.js`, and the cache name in `sw.js` bumped.

Work is tracked with GitHub milestones: Beta testing (current), After beta: Docker image, and Backlog.

[Back to the README](../../README.md)
