# bus-tracker

Private live bus tracker and journey planner for the Huddersfield area (HD4). Built for one person's phone first, and also works in a laptop browser.

- **Live map** of buses from the Bus Open Data Service (BODS) SIRI-VM feed (Leaflet).
- **Stop boards** with scheduled and live times, rest of today and tomorrow, built from BODS GTFS timetables.
- **Journey planner**: direct and one-change journeys, sort by earliest, fewest changes or least walking, saved places, routes and journeys.
- **Alerts** through Gotify about 3 minutes before a bus, plus a disruptions page.
- **Beta notes**: wrong-time reports with photos and permanent BT numbers, kept on the Pi.

Status: beta testing in real life began 15 Nov 2026. Anything not yet checked against the real timetable should be treated as unverified.

## How it fits together

| Part | Where | What it is |
|---|---|---|
| Front end | `site/` | Plain HTML/JS, no build step. `index.html` is the whole app; `sw.js` is the service worker; `whatsnew.json` drives the What's new list. |
| nginx | `deploy/default.conf.template` | Serves `site/`, proxies `/api/` to the API, a separate 1 MB location for beta note photos, and `/bods` with the BODS key added server-side. |
| API | `deploy/api/` | Python standard library only (`server.py`, `gtfs.py`, `areas.py`, `disruptions.py`). Saved places, routes, journeys, alerts and beta notes. |
| Timetable builder | `deploy/make-timetable.py` | Builds `site/data/timetable.json` from BODS GTFS. |
| Saved data | `deploy/api-data/` | State and note photos (not committed). |

Hosting: a Pi 4 runs the nginx and `bus-tracker-api` containers, deployed in Arcane, behind a Pangolin resource with SSO. No secrets are stored in this repo.

## Working on it

- Only `site/` and `deploy/` are edited as part of the app. There is no build step.
- Never commit an API key. The BODS key lives only in the stack's `BODS_API_KEY` variable.
- Work on a `claude/<topic>` branch and open a pull request. Never push to main or force-push. The owner merges.
- Every change adds a unique entry to `site/whatsnew.json`.
- Check new UI in dark mode and at phone width (under 820 px).

### Releasing a change

1. Merge the PR.
2. Frontend changes: on the Pi 4 run `sudo systemctl start bus-tracker-pull.service`, then hard-refresh the page.
3. API changes (`deploy/api`): also redeploy `bus-tracker-api` in Arcane.
4. nginx changes (`deploy/default.conf.template`): also restart the nginx container.

### Planning

Work is tracked with GitHub milestones: **Beta testing** (current), **After beta: Docker image and Keys page**, and **Backlog**.

## Configuration and data

Edit `site/config.js` to change the start location.

## Stops and live arrival times

The stop boards need `site/data/timetable.json`, made from the Bus Open Data Service GTFS timetable by
`deploy/make-timetable.py` (python3 standard library only; the file is not committed). Run it in the repo
folder on the Pi 4:

    BODS_API_KEY=... python3 deploy/make-timetable.py --lat 53.639 --lon=-1.807 --radius-km 12

If the download is refused, download the regional GTFS zip from the BODS website
(Timetables data > Download regional and national data sets in GTFS format) and use `--zip FILE`.

The file holds one day of trips, so refresh it nightly with a systemd timer, for example
`bus-tracker-timetable.timer` (OnCalendar=*-*-* 03:30:00, Persistent=true) running the command above.
The stop board shows a warning if the file is not from today.

Zoom in to street level and tap a stop. Each bus shows its scheduled time and, when the live feed identifies
the trip, a live time: the scheduled time plus how late or early the bus is running now.

## Map data page (menu > Map data)

With the API container running, the menu has a **Map data** page: tick an area to download its timetable from BODS,
untick it to delete it, see how much space each area uses, and add your own area (name, BODS region, centre, radius).
Areas are grouped by BODS region (England); a region's tick box selects all its areas, or open it to pick towns.
Downloaded areas are kept in `DATA_DIR/areas/` and joined into `site/data/timetable.json`; every downloaded area
refreshes itself nightly after 03:30, so the systemd timer is no longer needed once you use this page. The API
container needs `site/data` mounted read-write and enough memory to build a regional timetable (768 MB is plenty).
The region files are downloaded with `BODS_API_KEY` and deleted after each build. Only the `yorkshire` file name has been
used so far; the other regions follow the same pattern. `GTFS_URL_TEMPLATE` can point the download somewhere else (for tests).

## Saved routes and alerts on the server (optional)

`deploy/api/server.py` (python3 standard library only) keeps your ★ saved routes and bus alerts on the server and
sends alerts through Gotify about 3 minutes before the bus, even with the page closed. nginx proxies `/api/` to it
(container `bus-tracker-api`, port 8000), so it sits behind the same Pangolin login as the page. If the container is
not running the page falls back to storing everything on the device. Saved journeys (routes, trips, places) go through `PUT /api/journeys` and live in the same state file; saved trips are dropped once they have arrived.

Environment: `BODS_API_KEY`, optional `OS_API_KEY` (a free OS Data Hub key on the OpenData plan with OS Names API added; lets the search box find streets, villages and landmarks, held only in this container), `GOTIFY_URL`, `GOTIFY_TOKEN`, `DATA_DIR` (state.json), `TIMETABLE`
(the timetable.json from make-timetable.py), optional `ALERT_LEAD_SECONDS` (180) and `POLL_SECONDS` (10).
To check Gotify: `docker exec bus-tracker-api python3 -c "import urllib.request as u;print(u.urlopen(u.Request('http://127.0.0.1:8000/api/notify-test',method='POST')).read())"`

If `timetable.json` is missing or more than 36 hours old, the API sends one Gotify message a day until it is refreshed.
