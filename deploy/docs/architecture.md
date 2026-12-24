# How it fits together

![Architecture: browser, Pangolin, nginx, the API, the timetable file and the outside services](architecture.svg)

| Part | Where | What it does |
|---|---|---|
| Front end | `site/` | The whole app. `index.html` loads `style.css`, the scripts in `js/` and the page modules in `pages/`. `sw.js` is the service worker. `whatsnew.json` drives the What's new list. |
| nginx | `deploy/default.conf.template` | Serves `site/`, proxies `/api/` to the API, has separate locations for photo uploads, and proxies `/bods` with the BODS key added on the server so it never reaches the browser. |
| API | `deploy/api/` | Python standard library only. Accounts, saved places, routes and journeys, alerts, beta notes, walking routes, bus road shapes, weather, settings and a status report. |
| Timetable builder | `deploy/api/areas.py`, `deploy/make-timetable.py` | Downloads BODS GTFS and builds `site/data/timetable.json`, one day at a time. The nightly build runs inside the API. |
| Saved data | `deploy/api-data/` | State, accounts, photos, `walk-cache.json`, `shapes/<region>.json`. Not committed. |

The author's own install runs the two containers on a home server behind a reverse proxy that adds single sign-in. The app also has its own sign-in, so that is optional.

[Back to the README](../../README.md)
