# bus-tracker

Private live bus tracker and journey planner for the Huddersfield area (HD4). Built for one person's phone first, and also works in a laptop browser.

- **Live map** of buses from the Bus Open Data Service (BODS) SIRI-VM feed (Leaflet).
- **Stop boards** with scheduled and live times, rest of today and tomorrow, built from BODS GTFS timetables.
- **Journey planner**: direct and one-change journeys, sort by earliest, fewest changes or least walking, saved places, routes and journeys.
- **Alerts** about 3 minutes before a bus (or when to leave), plus daily alerts for saved repeat journeys and a disruptions page. Browser notifications work while the page is open; Gotify also reaches the phone with the page closed.
- **Real road lines** for bus legs (from the timetable feed's shapes) and street routes for walks (OpenStreetMap's OSRM router, with openrouteservice as a fallback), with a scale bar and a choice of walking pace.
- **Manual** page inside the site (`site/manual.html`).
- **Beta notes**: wrong-time reports with photos and permanent BT numbers, kept on the Pi.

Status: beta testing in real life began 15 Nov 2026. Anything not yet checked against the real timetable should be treated as unverified.

## How it fits together

| Part | Where | What it is |
|---|---|---|
| Front end | `site/` | Plain HTML/JS, no build step. `index.html` is the whole app; `sw.js` is the service worker; `whatsnew.json` drives the What's new list. |
| nginx | `deploy/default.conf.template` | Serves `site/`, proxies `/api/` to the API, a separate 1 MB location for beta note photos, and `/bods` with the BODS key added server-side. |
| API | `deploy/api/` | Python standard library only (`server.py`, `gtfs.py`, `areas.py`, `disruptions.py`). Saved places, routes, journeys, alerts, beta notes, walking routes and bus road shapes. |
| Timetable builder | `deploy/make-timetable.py` | Builds `site/data/timetable.json` from BODS GTFS. |
| Saved data | `deploy/api-data/` | State, note photos, `walk-cache.json`, `shapes/<region>.json` and `shape-report.json` (not committed). |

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

## Technical notes

### Environment variables (bus-tracker-api)

| Variable | Needed for | Without it |
|---|---|---|
| `BODS_API_KEY` | Timetable downloads, live buses, disruptions | No data |
| `OS_API_KEY` | Street, village and landmark search (OS Names) | Search finds stops only |
| `ORS_API_KEY` | Optional. openrouteservice free key, used only if the OSRM walking router is down | No fallback: walks stay straight grey lines if OSRM is unreachable |
| `WEATHER_URL` | Optional. Forecast service address (default Open-Meteo, no key); only changed for testing | Default used; if the service cannot be reached the page and alerts work without weather |
| `PUBLIC_URL` | Alert notifications that open the planned journey (`#repeat=...`) | Alerts link to the map instead |
| `GOTIFY_URL`, `GOTIFY_TOKEN` | Alerts with the page closed | Browser notifications only (page must be open) |
| `DATA_DIR`, `TIMETABLE`, `ALERT_LEAD_SECONDS`, `POLL_SECONDS`, `GTFS_URL_TEMPLATE`, `DISRUPTIONS_URL`, `DISRUPTIONS_SECONDS`, `PORT` | Paths, timings and test overrides | Defaults in `server.py` |

### Timetable and trip format

The nightly build (after 03:30) rewrites `site/data/timetable.json` and builds `timetable-tomorrow.json` ahead; between midnight and the build the page uses the tomorrow file when it is dated today. Each trip is
`[line, headsign, operator, originStop, start, stopIndexes, times, shapeKey?]`. The optional eighth item is `region:shape_id`, present only when the feed has a shape for that trip.

### Bus road shapes

`gtfs.py` reads `shapes.txt`, simplifies each line (Douglas-Peucker, 6 m) and saves `DATA_DIR/shapes/<region>.json` and `shape-report.json` during the build. The API serves them:

- `GET /api/shapes?ids=a,b` (up to 40 keys) returns flat `[lat,lon,lat,lon,...]` arrays; the file is reloaded when it changes.
- `GET /api/shape-report` (optionally `?route=328`) shows how many trips have a shape.

The page draws a bus leg along the road when a shape is found and both stops are within 80 m of it, otherwise it keeps the straight stop-to-stop line. About 65% of Huddersfield trips have a shape. Coverage depends on the operator, so check the report after adding an area.

### Other API endpoints worth knowing

`/api/alerts`, `/api/commutes` (daily alerts for saved repeats), `/api/journeys`, `/api/notes` (beta notes), `/api/walk` (street routes, cached in `walk-cache.json`, about 1500 a day and 30 a minute, UK only, up to 3 km), `/api/weather?lat=&lon=` (forecast from Open-Meteo, UK only, kept 15 minutes, optional `&at=2026-11-18T07:02` for the weather on a walk; code in `deploy/api/weather.py`, page code in `site/weather.js`), `/api/status` (health and counts for the app's Status page: uptime, timetable build times, walk calls today, OSRM and ORS success and failure counts, yes/no flags for which keys are set; no keys or personal data), `/api/notify-test`.

### Updating and troubleshooting

- The page checks its own ETag every 5 minutes and shows "A new version is ready"; to test it, `touch site/index.html` on the Pi.
- API logs: `docker logs bus-tracker-api`. Walk problems appear as "walk: osrm returned NNN" or "walk: osrm failed" (then openrouteservice is tried if a key is set).
- If the nightly build is slow or fails, run Update now in Map data and watch the API's memory (`docker stats`; a regional build with shapes took about 12 minutes on the Pi 4 and the API stayed near 150 MB).
- To roll back a front-end change, revert on main and run the pull service again. API changes also need the redeploy.

### Testing without the real services

Leaflet and the BODS/ORS services are not reachable from the Claude Code sandbox, so map drawing there is tested with a stub and anything that needs real timetable data or routing is unverified until it has been checked on the Pi. Pure functions can be unit-tested by pulling them out of the script into a Node file, and server functions by importing `server` with `DATA_DIR` set and patching `urllib.request.urlopen`.
