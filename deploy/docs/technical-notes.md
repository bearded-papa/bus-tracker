# Technical notes

## Environment variables (bus-tracker-api)

| Variable | Needed for | Without it |
|---|---|---|
| `BODS_API_KEY` | Timetable downloads, live buses, disruptions | No data |
| `OS_API_KEY` | Street, village and landmark search (OS Names) | Search finds stops only |
| `ORS_API_KEY` | Optional. openrouteservice free key, used only if the OSRM walking router is down | No fallback: walks stay straight grey lines if OSRM is unreachable |
| `VALHALLA_URL` | Optional, and normally typed in Settings > Keys instead (a value typed there wins). Address of your own Valhalla routing server (e.g. `http://valhalla:8002`). When set, walks try it first (pedestrian, 4.5 km/h), then OSRM, then openrouteservice. Walks are cached under a new key, so routes saved before you set it are not reused | Unset: walks work exactly as before (OSRM, then openrouteservice) |
| `WEATHER_URL` | Optional. Forecast service address (default Open-Meteo, no key); only changed for testing | Default used; if the service cannot be reached the page and alerts work without weather |
| `OSM_SEARCH` | Optional. Set to `0` to turn off OpenStreetMap place search and the places of interest download | On by default |
| `GITHUB_TOKEN`, `GITHUB_REPO`, `UPDATE_CHECK` | Optional. The app asks GitHub (every 6 hours) whether a newer release exists and shows an Update available link under the build number. A private repository needs a read-only `GITHUB_TOKEN` (Contents: read); `GITHUB_REPO` defaults to `bearded-papa/bus-tracker`; `UPDATE_CHECK=0` turns it off | No update notice; Status says why |
| `TELEGRAM_BOT_TOKEN`, `PUSHOVER_APP_TOKEN`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Optional. The owner's tokens for the extra alert routes; each person then connects their own account on the Notifications page. They can also be typed into Settings, Keys | Those routes are not offered |
| `RAIL_LDB_KEY`, `RAIL_ARR_KEY`, `RAIL_SVC_KEY` | Optional. Rail Data Marketplace consumer keys for next trains, arrivals and service details (or enter them in Settings, Keys) | No trains |
| `EXTRA_DAYS` | Optional. Extra timetable days built after tomorrow, for the Shifts check (default 5, 0 turns it off) | 7 days in all |
| `BUS_RECORD`, `ARCHIVE_COPY_DIR`, `HISTORY_SECONDS` | Optional. The bus record switch, the drive copy folder and the sampling interval. See [Bus record and data archive](bus-record.md) | Off on a new server; on where a record already exists |
| `TRAIN_INBOX` | Optional. Folder where the SFTP receiver drops the train timetable zip (default `trains/inbox` inside `DATA_DIR`) | Only manual upload |
| `PUBLIC_URL` | Alert notifications that open the planned journey (`#repeat=...`) | Alerts link to the map instead |
| `GOTIFY_URL`, `GOTIFY_TOKEN` | Alerts with the page closed | Browser notifications only (page must be open) |
| `DATA_DIR`, `TIMETABLE`, `ALERT_LEAD_SECONDS`, `POLL_SECONDS`, `GTFS_URL_TEMPLATE`, `DISRUPTIONS_URL`, `DISRUPTIONS_SECONDS`, `PORT` | Paths, timings and test overrides | Defaults in `server.py` |

## Timetable and trip format

The nightly build (after 03:30) rewrites `site/data/timetable.json` and builds `timetable-tomorrow.json` ahead; between midnight and the build the page uses the tomorrow file when it is dated today. Each trip is
`[line, headsign, operator, originStop, start, stopIndexes, times, shapeKey?]`. The optional eighth item is `region:shape_id`, present only when the feed has a shape for that trip.

## Bus road shapes

`gtfs.py` reads `shapes.txt`, simplifies each line (Douglas-Peucker, 6 m) and saves `DATA_DIR/shapes/<region>.json` and `shape-report.json` during the build. The API serves them:

- `GET /api/shapes?ids=a,b` (up to 40 keys) returns flat `[lat,lon,lat,lon,...]` arrays; the file is reloaded when it changes.
- `GET /api/shape-report` (optionally `?route=328`) shows how many trips have a shape.

The page draws a bus leg along the road when a shape is found and both stops are within 80 m of it, otherwise it keeps the straight stop-to-stop line. In the West Yorkshire area where this was developed, about 65% of trips have a shape. Coverage depends on the operator, so check the report after adding an area.

## Other API endpoints worth knowing

`/api/alerts`, `/api/commutes` (daily alerts for saved repeats), `/api/journeys`, `/api/notes` (beta notes), `/api/walk` (street routes, cached in `walk-cache.json`, about 1500 a day and 30 a minute, UK only, up to 3 km), `/api/weather?lat=&lon=` (forecast from Open-Meteo, UK only, kept 15 minutes, optional `&at=2026-11-18T07:02` for the weather on a walk; code in `deploy/api/weather.py`, page code in `site/weather.js`), `/api/status` (health and counts for the app's Status page: uptime, timetable build times, walk calls today, OSRM and ORS success and failure counts, yes/no flags for which keys are set; no keys or personal data), `/api/notify-test`.

## API keys for your own apps

`/api/next/leave` marks a bus due within the hour with `live` and `late` (minutes) and moves its bus and leave times by that much once it is two minutes or more out. `&day=tomorrow` lists tomorrow's repeats and saved trips instead, from the timetable only (no live data, no one-off Last bus reminders, `mins` counted from midnight); without it nothing changes.
It also lists each saved one-off trip dated today, with its own leave time, alongside the repeats (`"kind": "planned"`).

`/api/next/near` takes `&live=0` to answer from the timetable alone, without waiting for the live feed or the weather.

My settings, API keys makes a key (`btk_...`) for one account. Send it as `Authorization: Bearer <key>`. A key only works with `GET` on `/api/next`, `/api/next/near`, `/api/next/leave`, `/api/next/all`, `/api/state`, `/api/shifts` and `/api/stops` (`?q=` part of a stop name, `&lat=&lon=` to put the nearest first; `/api/stops/saved` gives your Home, Work and saved stops with their positions), so it can change nothing. It stops working when it is removed, when the account is switched off or its password is reset by an admin, or when everyone is signed out. If a sign-in page sits in front of the site (for example Pangolin single sign-on), it has to let these paths through, or the request never reaches the site.

## Maintenance

- The page checks its own ETag every 5 minutes and shows "A new version is ready"; to test it, `touch site/index.html` on the host.
- API logs: `docker logs bus-tracker-api`. Walk problems appear as "walk: osrm returned NNN" or "walk: osrm failed" (then openrouteservice is tried if a key is set). With `VALHALLA_URL` set, "walk: valhalla failed" means your Valhalla server was tried first and OSRM took over.
- If the nightly build is slow or fails, run Update now in Map data and watch the API's memory (`docker stats`; a regional build with shapes took about 12 minutes on the Pi 4 and the API stayed near 150 MB).
- To roll back a front-end change, revert on main and update the image again. API changes also need the redeploy.

## Testing without the real services

Leaflet and the BODS/ORS services are not reachable from the Claude Code sandbox, so map drawing there is tested with a stub and anything that needs real timetable data or routing is unverified until it has been checked on a real install. Pure functions can be unit-tested by pulling them out of the script into a Node file, and server functions by importing `server` with `DATA_DIR` set and patching `urllib.request.urlopen`.

[Back to the README](../../README.md)
