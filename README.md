# Bus tracker

A self-hosted live bus tracker and journey planner. It shows buses moving on a map, stop boards with scheduled and live times, plans journeys with up to two changes, and sends a notification a few minutes before your bus leaves. It is built for one household and one phone first, and works in a desktop browser too. The default area is Huddersfield (HD4); other areas in England can be added from inside the app.

The site is plain HTML and JavaScript with no build step. A small Python service, using only the standard library, keeps accounts, saved places, alerts and the timetable.

## Features

- **Live map.** Buses from the Bus Open Data Service (BODS) SIRI-VM feed, drawn on a Leaflet map with street, grey and satellite styles.
- **Stop boards.** Scheduled times for the rest of today and tomorrow, plus a live time when the feed identifies the trip.
- **Journey planner.** Direct journeys and journeys with changes, sorted by earliest arrival, fewest changes or least walking. The boarding stop is chosen by arrival time first and walking distance second, and you can pick a different one.
- **Follow mode.** Step-by-step guidance while you walk to the stop and ride, with the approaching bus on the map.
- **Alerts.** A notification shortly before a chosen bus, a daily alert for each saved repeat journey, and a disruptions page. Browser notifications work while the page is open. Gotify or ntfy reach the phone when it is closed.
- **Real road lines.** Bus legs follow the shapes in the timetable feed; walks use street routes from OSRM, with openrouteservice as a fallback.
- **Accounts.** Each person has their own places, alerts, settings and notification details. The first account created is the owner.
- **Beta notes.** Wrong-time reports with photos and permanent reference numbers.
- **Manual.** A user guide in the site itself (`site/manual.html`).

## Status

Beta. Real-life testing began on 15 November 2026. Anything not yet checked against the real timetable on a real phone is unverified. A dedicated container image is planned for after the beta; until then the stack runs on stock images with this repository mounted, as described below.

## How it fits together

![Architecture: browser, Pangolin, nginx, the API, the timetable file and the outside services](deploy/docs/architecture.svg)

| Part | Where | What it does |
|---|---|---|
| Front end | `site/` | The whole app. `index.html` loads `style.css`, the scripts in `js/` and the page modules in `pages/`. `sw.js` is the service worker. `whatsnew.json` drives the What's new list. |
| nginx | `deploy/default.conf.template` | Serves `site/`, proxies `/api/` to the API, has separate locations for photo uploads, and proxies `/bods` with the BODS key added on the server so it never reaches the browser. |
| API | `deploy/api/` | Python standard library only. Accounts, saved places, routes and journeys, alerts, beta notes, walking routes, bus road shapes, weather, settings and a status report. |
| Timetable builder | `deploy/api/areas.py`, `deploy/make-timetable.py` | Downloads BODS GTFS and builds `site/data/timetable.json`, one day at a time. The nightly build runs inside the API. |
| Saved data | `deploy/api-data/` | State, accounts, photos, `walk-cache.json`, `shapes/<region>.json`. Not committed. |

The reference setup is a Raspberry Pi 4 (8 GB) running two containers, deployed with Arcane behind a Pangolin resource that adds single sign-in. The app also has its own sign-in, so Pangolin is optional.

## Requirements

- A machine that can run Docker with Compose. A Raspberry Pi 4 is enough.
- A BODS API key. Register for free at [data.bus-data.dft.gov.uk](https://data.bus-data.dft.gov.uk/).
- About 1.5 GB of memory available to the API container while a regional timetable builds. A Yorkshire build peaked at about 730 MB; the rest is headroom.
- Optional: an [OS Data Hub](https://osdatahub.os.uk/) key with OS Names for street and place search, a Gotify or ntfy server for phone notifications, and a public address so alert links open the planned journey.

## Installation

Clone the repository onto the machine that will host it and save this as `compose.yaml` in the repository folder:

```yaml
services:
  bus-tracker:
    image: nginx:alpine
    container_name: bus-tracker
    restart: unless-stopped
    ports:
      - "8080:80"
    volumes:
      - ./site:/usr/share/nginx/html:ro
      - ./deploy/default.conf.template:/etc/nginx/templates/default.conf.template:ro
    depends_on:
      - bus-tracker-api
    mem_limit: 64m

  bus-tracker-api:
    image: python:3-slim
    container_name: bus-tracker-api
    restart: unless-stopped
    working_dir: /app
    command: python3 server.py
    environment:
      TZ: Europe/London
      DATA_DIR: /data
      TIMETABLE: /site/data/timetable.json
      BODS_API_KEY: ${BODS_API_KEY}
      PUBLIC_URL: ${PUBLIC_URL:-}
    volumes:
      - ./deploy/api:/app:ro
      - ./deploy/api-data:/data
      - ./site/data:/site/data
    mem_limit: 1536m
```

Then start it with your key:

```sh
export BODS_API_KEY=your-key-here
docker compose up -d
```

The page is at `http://localhost:8080`. The two services find each other by container name, so keep the names as they are.

The compose file above has been checked for syntax only; the installation steps have not been run end to end on a clean machine.

### First run

1. Open the page. It asks you to create the first account. That account is the owner and is always an admin.
2. Open the menu, then **Map data**, and tick the areas you want. The API downloads the timetable from BODS and builds it. This takes about ten minutes on a Pi 4. Each ticked area then refreshes itself every night after 03:30.
3. Open **Settings**, then **Keys**, to add the optional keys and your public address. Open **Notifications** to add Gotify or ntfy details and press Send test.
4. Set the map's start position in `site/config.js` if you are not in Huddersfield.

Keys can also be passed as environment variables on the API container. The Keys page takes priority for what it holds, and the variables are the fallback. The full list is in [Technical notes](#technical-notes).

### Behind a reverse proxy

nginx listens on port 80 inside its container and sends security headers on every location. Put it behind any reverse proxy that terminates TLS. Add the public address to `PUBLIC_URL` (or the Keys page) so notifications link to the right place. Sign-in lockouts are counted per name and per address, using the last `X-Forwarded-For` entry, so make sure your proxy sets that header.

## Updating

```sh
git pull
```

Front-end changes show up on the next page load, and the page offers a "new version" bar. If anything under `deploy/api/` changed, restart the API container (`docker compose restart bus-tracker-api`). If `deploy/default.conf.template` changed, restart the nginx container too. The reference setup uses a systemd unit, `bus-tracker-pull.service`, that runs the pull.

## Development

- Only `site/` and `deploy/` are edited as part of the app. There is no build step.
- Never commit an API key.
- Work on a `claude/<topic>` branch and open a pull request. The owner merges. Never push to main or force-push.
- Every change adds a unique entry to `site/whatsnew.json`.
- Check new interface in dark mode and at phone width (under 820 px).
- Run the Python tests with `python3 -m unittest discover -s deploy/api/tests -v`, and the browser-side tests with `node --test deploy/js-tests/<file>.test.js`.
- A new script under `site/js/` must be added to `index.html`, to the `SHELL` list in `sw.js` and to `pageTagNow` in `js/server.js`, and the cache name in `sw.js` bumped.

Work is tracked with GitHub milestones: Beta testing (current), After beta: Docker image and Keys page, and Backlog.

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
