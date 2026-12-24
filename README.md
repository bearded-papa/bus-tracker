# Bus tracker

A self-hosted live bus tracker and journey planner. It shows buses moving on a map, stop boards with scheduled and live times, plans journeys with up to two changes, and sends a notification a few minutes before your bus leaves. It is built for one household and one phone first, and works in a desktop browser too. It works for any area in England that BODS covers. A fresh install has no timetable data: you choose the towns you want from inside the app after you start it.

The site is plain HTML and JavaScript with no build step. A small Python service, using only the standard library, keeps accounts, saved places, alerts and the timetable.

## Features

- **Live map.** Buses from the Bus Open Data Service (BODS) SIRI-VM feed, drawn on a Leaflet map with street, grey and satellite styles.
- **Stop boards.** Scheduled times for the rest of today and tomorrow, plus a live time when the feed identifies the trip.
- **Journey planner.** Direct journeys and journeys with changes, sorted by earliest arrival, fewest changes or least walking. The boarding stop is chosen by arrival time first and walking distance second, and you can pick a different one.
- **Follow mode.** Step-by-step guidance while you walk to the stop and ride, with the approaching bus on the map.
- **Places of interest.** Optional map pins for stations, pubs, cafes, shops, doctors, post offices, parks and more, grouped in a panel under the saved places button. The place search finds them by name too.
- **Alerts.** A notification shortly before a chosen bus, a daily alert for each saved repeat journey, and a disruptions page. Browser notifications work while the page is open. Gotify or ntfy reach the phone when it is closed.
- **Real road lines.** Bus legs follow the shapes in the timetable feed; walks use street routes from OSRM, with openrouteservice as a fallback.
- **Accounts.** Each person has their own places, alerts, settings and notification details. The first account created is the owner.
- **Trains (optional).** With Rail Data Marketplace keys the map shows next trains at stations, and the planner can combine a bus with a train. Plans for tomorrow and later use a timetable file that can arrive by itself over SFTP. See [Trains](#trains-optional).
- **Beta notes.** Wrong-time reports with photos and permanent reference numbers.
- **Manual.** A user guide in the site itself (`site/manual.html`).

## Screenshots

<table>
  <tr>
    <td align="center"><img src="deploy/docs/map.jpg" width="180" alt="The live map with buses and route numbers"><br><sub>Live map</sub></td>
    <td align="center"><img src="deploy/docs/stop-board.jpg" width="180" alt="A stop board with scheduled and live times"><br><sub>Stop board</sub></td>
    <td align="center"><img src="deploy/docs/weather.jpg" width="180" alt="The weather page with an hourly strip and five-day forecast"><br><sub>Weather</sub></td>
    <td align="center"><img src="deploy/docs/settings.jpg" width="180" alt="The settings page grouped by what applies to all devices or this phone"><br><sub>Settings</sub></td>
    <td align="center"><img src="deploy/docs/sign-in.jpg" width="180" alt="The sign-in screen"><br><sub>Sign in</sub></td>
  </tr>
</table>

## Status

Beta. Real-life testing began on 15 November 2026. Anything not yet checked against the real timetable on a real phone is unverified. One beta container image is published (see Installation below); the author's own install runs on it, with the web and API containers using the same image.

## Requirements

- A machine that can run Docker with Compose (amd64 or arm64). A small always-on computer is enough.
- A BODS API key. Register for free at [data.bus-data.dft.gov.uk](https://data.bus-data.dft.gov.uk/).
- About 1.5 GB of memory available to the API container while a regional timetable builds. A build for the Yorkshire and the Humber region peaked at about 730 MB; the rest is headroom.
- Optional: an [OS Data Hub](https://osdatahub.os.uk/) key with OS Names for street and place search, a Gotify or ntfy server for phone notifications, and a public address so alert links open the planned journey.

## Installation (recommended: the published image)

The project publishes one small image that holds both jobs: nginx with the site and proxy config, and the Python API. Each container is told which job to do (`command: ["web"]` or `command: ["api"]`, and the API runs as user 1000:1000), so web and API are always the same build. GitHub builds it for amd64 and arm64 and publishes it as `ghcr.io/bearded-papa/bus-tracker:beta`. This is a **beta** image. The `beta` tag moves on every build of the main branch. Every build also gets a number that goes up each time, such as `0.1.0-beta.12`, and a `beta-<commit>` tag. The number is the one shown in the app. To pin a build, use its number (a release can be made by pushing the git tag `v0.1.0-beta.12` for a build you have tested). To pin one, set `BUS_TRACKER_TAG` before starting, for example `export BUS_TRACKER_TAG=0.1.0-beta.12`; if you leave it unset you get `beta`. The running version shows on the sign-in screen, in the account menu and, for admins, on the Status page (a hand-built image shows "dev"). Saved data and the timetable live in two named volumes, so a fresh install has nothing to `chown` and no pull service to set up. You only need `deploy/compose.beta.yaml` from the repository:

```sh
export BODS_API_KEY=your-key-here   # optional, the first-run wizard can take it instead
docker compose -f deploy/compose.beta.yaml up -d
```

If the packages are private, run `docker login ghcr.io` first with a GitHub token that has `read:packages`. Then open `http://<this machine>:8080`. To update, run `docker compose -f deploy/compose.beta.yaml pull` and then the same `up -d`. To build the image yourself instead, use `deploy/compose.yaml` with `docker compose -f deploy/compose.yaml up -d --build`. The install steps have not yet been run end to end on a clean machine ([issue #1037](https://github.com/bearded-papa/bus-tracker/issues/1037)).

**Upgrading over an older install.** The images run as user 1000. If your `api-data` or `site-data` volume was created earlier while its folder was owned by root, sign-in fails with a message that the server can't save its data. The compose files now include a small `init-perms` container that does this on every start, so new installs and updates need nothing. If you use your own compose file, fix it once with `sudo chown -R 1000:1000 /var/lib/docker/volumes/<project>_api-data/_data /var/lib/docker/volumes/<project>_site-data/_data` (use the paths `docker inspect <api container>` shows under Mounts) and restart the API container. From this version the API also checks both folders at start and the admin Status page shows a red **Data folder** row naming the one it cannot write to.

### First run, step by step

A fresh install has no timetable and no saved data. The first account you create is the owner and an admin, and after its first sign-in a short set-up wizard walks you through the rest.

1. **Start the stack.** Run the compose command from the Installation section. You can set `BODS_API_KEY` first, or enter the key in the wizard instead.
2. **Check both containers are up.** `docker compose ps` should list `bus-tracker` and `bus-tracker-api` as running. `docker logs bus-tracker-api` should end with a line like `bus-tracker API on :8000`.
3. **Create the first account.** Open `http://your-host:8080`. The page asks you to create an account.
4. **Connect the bus data.** The wizard asks for a Bus Open Data Service key unless the stack already has one. It lists the steps and links to the site, where you register for a free account and copy the key from Account Settings. Paste it in, press Test, then Save key.
5. **Add areas for everyone.** Pick every town or city your people will travel in and press Download. People only see buses, stops and journeys for the areas you add here, so add them all now. The timetable is downloaded and built, which takes about ten minutes on a Pi 4. You can leave the wizard open or close it and check progress under Settings, then **Map data**. Add or remove areas there at any time.
6. **Sharing the app.** Say what address people use to open it (alert messages carry a link back to the map and need it), and choose whether people can make their own accounts.
7. **How it looks.** Pick light or dark, the text size and a 24 or 12-hour clock. These are per device, and a new device asks again for its own.
8. **Start page and walking pace.** Choose what the app opens on and how fast you walk. Pace is used for every walking time in your plans.
9. **Your places.** Set Home and Work so plans and alerts are quicker, or skip it and do it later from the map.
10. **Alerts.** Reminders, leave alerts and get-off alerts can show on this device. To reach a phone that is not open on the app, open Settings, then **Notifications**, enter your Gotify or ntfy details and press Send test. A message should arrive on the phone. Without this, alerts only reach you through the browser.
11. **Optional keys.** An OS Data Hub key with OS Names turns on street and place search; without it, search uses other free services. An openrouteservice key gives walking directions a backup when the main service is down. Each card shows the steps and a link, and you can skip it. A **Finish setting up** button stays on the map until you have dealt with, or hidden, anything you skipped.
12. **Quick tour.** A short tour of the map, Plan and Saved. After it, the map moves to your first area.
13. **Check the build worked.** Open Settings, then **Status**. It should show a timetable dated today with a count of trips and stops. Back on the map, zoom in to street level and tap a stop to see its board.
14. **Add your people.** Open Admin, then **People**, to turn sign-ups on or add accounts. Each new account runs a shorter wizard of its own: walking pace and an explanation of alerts. If no areas have been added yet, it tells the person to ask you.
15. **Put it on your phone.** In the phone's browser menu choose Add to home screen. The page installs like an app and keeps working with the saved timetable if the connection drops.

The Map data page lists towns in each English BODS region. Only the Yorkshire and the Humber region has been tested so far; the other regions use the same pattern but have not been tried.

Keys can also be passed as environment variables on the API container. The Keys page (Settings, then Keys, admin only) takes priority for what it holds, and the variables are the fallback. The full list is in [Technical notes](#technical-notes). Accounts that existed before the wizard was added are not asked to run it.

### Behind a reverse proxy

nginx listens on port 80 inside its container and sends security headers on every location. Put it behind any reverse proxy that terminates TLS. Add the public address to `PUBLIC_URL` (or the Keys page) so notifications link to the right place. Sign-in lockouts are counted per name and per address, using the last `X-Forwarded-For` entry, so make sure your proxy sets that header.

## Updating

```sh
docker compose -f deploy/compose.beta.yaml pull
docker compose -f deploy/compose.beta.yaml up -d
```

Recreate **both** containers (web and API) so they stay the same build. Front-end changes show up on the next page load, and the page offers a "new version" bar. The version shown in the app and on Status is the release number for a release image (for example `0.3.0-beta.42`), and the last release plus the number of commits since for a build of main (for example `0.3.0-beta.42+3`), so you can compare it with GitHub's releases. Status warns if the web and API containers are from different builds.

## Alternative install: run from the repository folders

This older layout keeps the repository's `site/` and `deploy/api/` folders mounted into stock `nginx` and `python` containers, which is handy for development. Clone the repository onto the machine that will host it and save this as `compose.yaml` in the repository folder:

```yaml
services:
  bus-tracker:
    image: nginx:stable-alpine
    container_name: bus-tracker
    restart: unless-stopped
    mem_limit: 64m
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    cap_add:
      - CHOWN
      - SETUID
      - SETGID
      - NET_BIND_SERVICE
    logging:
      driver: json-file
      options:
        max-size: 10m
        max-file: "3"
    ports:
      - "8080:80"
    volumes:
      - ./site:/usr/share/nginx/html:ro
      - ./deploy/default.conf.template:/etc/nginx/templates/default.conf.template:ro
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1/"]
      interval: 60s
      timeout: 5s
      retries: 3
      start_period: 15s
    depends_on:
      - bus-tracker-api

  bus-tracker-api:
    image: python:3.13-alpine
    container_name: bus-tracker-api
    restart: unless-stopped
    mem_limit: 1536m
    user: "1000:1000"
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    logging:
      driver: json-file
      options:
        max-size: 10m
        max-file: "3"
    working_dir: /app
    command: ["python3", "-u", "server.py"]
    environment:
      TZ: Europe/London
      DATA_DIR: /data
      TIMETABLE: /site/data/timetable.json
      BODS_API_KEY: ${BODS_API_KEY:-}
      PUBLIC_URL: ${PUBLIC_URL:-}
    volumes:
      - ./deploy/api:/app:ro
      - ./deploy/api-data:/data
      - ./site/data:/site/data
    healthcheck:
      test: ["CMD", "python3", "-c", "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/api/health')"]
      interval: 60s
      timeout: 5s
      retries: 3
      start_period: 20s
```

The API runs as user 1000, so make its two writable folders first (change `1000:1000` here and in the compose file if your user differs):

```sh
mkdir -p deploy/api-data site/data
sudo chown -R 1000:1000 deploy/api-data site/data
```

Then start it with your key:

```sh
export BODS_API_KEY=your-key-here
docker compose up -d
```

The page is at `http://localhost:8080`. Plain `http://` is fine for trying it on your own network, but browsers only allow GPS (Near me), installing it as an app and the offline service worker on an **HTTPS** page (or on localhost). For daily use put it behind a reverse proxy that serves HTTPS. The two services find each other by container name, so keep the names as they are.

The compose file above has been checked for syntax only; the installation steps have not been run end to end on a clean machine.


To update this layout, run `git pull`. If anything under `deploy/api/` changed, restart the API container (`docker compose restart bus-tracker-api`); if `deploy/default.conf.template` changed, restart the nginx container too.

## Timetable data

The stop boards and the planner need `site/data/timetable.json`, which holds one day of trips from the BODS GTFS feed. The app builds it for you.

Open the menu, then Settings, then **Map data**. Tick an area to download its timetable from BODS and untick it to delete it. The page shows how much space each area uses and lets you add your own area with a name, BODS region, centre and radius. Areas are grouped by BODS region, and a region's tick box selects all its areas. Downloaded areas are kept in `DATA_DIR/areas/` and joined into `site/data/timetable.json`. Each downloaded area refreshes itself every night after 03:30, and a "Update now" button runs the build on demand.

The API container needs `site/data` mounted read-write and enough memory to build a regional timetable. A Yorkshire build with shapes took about 10 to 12 minutes on a Pi 4 and peaked at about 730 MB. Only the `yorkshire` region file name has been used so far; the other regions follow the same pattern. `GTFS_URL_TEMPLATE` can point the download somewhere else, which is useful for tests.

**Places of interest.** After each map data update the server also downloads the OpenStreetMap county files (from Geofabrik) for your areas, reads the named places out of them and keeps them in `places.json` in the data folder. Each county is read again about weekly. The Map data page shows a progress bar, and Status shows what is saved. Places that OpenStreetMap draws as relations are not included, and the layer is empty outside your downloaded areas.

If the timetable file is missing or more than 36 hours old, the stop boards show a warning and the API sends one notification a day until it is refreshed.

You can also build the file outside the app. `deploy/make-timetable.py` uses only the standard library:

```sh
BODS_API_KEY=... python3 deploy/make-timetable.py --lat LAT --lon=LON --radius-km 12
```

If the download is refused, fetch the regional GTFS zip from the BODS website (Timetables data, then Download regional and national data sets in GTFS format) and pass it with `--zip FILE`. A nightly systemd timer (`OnCalendar=*-*-* 03:30:00`, `Persistent=true`) can run it, but you do not need one if you use the Map data page.

## Trains (optional)

Everything here is optional; without it the app is a bus-only tracker.

- **Live trains.** Admin, Keys, Trains takes three free Rail Data Marketplace (RDM) keys (live departures, arrivals, service details). Stations then show a marker with the next trains, platforms and delays.
- **Timetable file.** Plans for tomorrow, or more than a few hours ahead, use RDM's "Timetable - Full Refresh - Daily" zip (a CIF file, about 80 MB). Upload it under Admin, Keys, Trains, or have RDM send it by itself. The server builds an index of the trains that call at stations in your map areas (a minute or so).
- **Automatic delivery.** RDM can push the zip to an SFTP server. A small receiver, an inbox folder the API watches every minute and the step-by-step setup (including a tunnel option for connections behind carrier-grade NAT) are in [`deploy/sftp/`](deploy/sftp/README.md). Set `TRAIN_INBOX` on the API container to the shared folder (default: `trains/inbox` inside the data folder). The receiver's password is a stack variable (`SFTP_PASSWORD`); never put it in the repository.
- **Old-file reminders.** When the file is 14 days old admins get a card on opening the app (links to the RDM subscriptions and the upload page, or "Remind me tomorrow") and a weekly notification. At 30 days everyone gets a card suggesting they check National Rail for changes and cancellations.

Train times from the timetable file are scheduled times, not live ones; compare them with a live board.

## Alerts

The API keeps saved routes and alerts on the server and sends a notification about three minutes before the bus, even with the page closed. Daily alerts for saved repeat journeys look for a bus in a window you set and tell you when to leave. Notifications go to Gotify, ntfy or the browser. Browser notifications need the page open, though a background tab is fine.

nginx proxies `/api/` to the container, so alerts sit behind the same login as the page. If the API container is not running, the page falls back to storing everything on the device.

Set up Gotify or ntfy under Settings, then Notifications, and press Send test. From the command line you can also check Gotify with:

```sh
docker exec bus-tracker-api python3 -c "import urllib.request as u;print(u.urlopen(u.Request('http://127.0.0.1:8000/api/notify-test',method='POST')).read())"
```

Lead time and polling can be changed with `ALERT_LEAD_SECONDS` (default 180) and `POLL_SECONDS` (default 10).

## Bus record and data archive

The API quietly records how every bus ran against the timetable (once every 30 seconds, `HISTORY_SECONDS`) into `history/history.sqlite`, for before-and-after comparisons. Raw positions are kept for 48 hours; each night they are first copied into monthly files under `history/archive/`, with checked snapshots under `history/backups/`. Admin, then The server, then **Data archive** shows the state of all this, the method log (the exact saving rules), chained daily hashes and any re-seal or correction notes. **Bus history** shows the comparison pages.

Nothing here changes the map, the alerts or the timetable. To keep a second copy on an external drive, mount a folder from that drive into the API container and point the app at it:

```yaml
    environment:
      ARCHIVE_COPY_DIR: /backup
    volumes:
      - /path/to/your/drive/folder:/backup
```

The app copies only new or changed files, and refuses to copy unless `/backup` is a real mount (or holds an empty file called `.bus-tracker-ok`), so an unmounted drive cannot fill the system disk. The `init-perms` container in the compose file can also make that folder writable by user 1000 (add the same volume to it). The recorder and archive have been checked on one real install only.

## Backup and restore

**In the app.** Settings, then Data and backup, has a Download backup button. The file holds your saved journeys, favourites, places and daily alerts. It never contains keys or passwords. The same page restores a backup and reports on the health of the saved data.

**Whole server.** Everything the API stores lives in `deploy/api-data/` (mounted as `/data`):

| Path | Holds |
|---|---|
| `users.json`, `sessions.json`, `accounts-config.json` | Accounts. Passwords are salted hashes and session tokens are stored as hashes. |
| `users/<id>/` | Each account's saved state and its own notification and key details (`secrets.json`, mode 0600). |
| `secrets.json` | Keys and notification details typed into the Keys and Notifications pages. |
| `areas/`, `shapes/` | Downloaded timetable areas and bus road shapes. They can be rebuilt. |
| `walk-cache.json` | Cached street routes. It can be rebuilt. |
| `notes-img/` | Photos attached to beta notes. |
| `logs/` | Alert and error logs. |
| `history/` | The bus record: the recorder's database (`history.sqlite`), the nightly archive of raw positions (`archive/`), checked snapshots (`backups/`) and its saving rules (`config.json`). Back this up: it cannot be rebuilt. |
| `trains/` | Train timetable files and the SFTP inbox, if you use trains. |

**With the beta images** the data lives in Docker volumes, not a folder you can see. With the stack stopped, back up the API volume to a file in the current folder (the volume is named after the stack, `bus-tracker_api-data` with the compose files here):

```sh
docker run --rm -v bus-tracker_api-data:/data:ro -v "$PWD":/backup busybox tar czf /backup/bus-tracker-data.tgz -C /data .
```

To restore, stop the stack and run the next command, then start the stack again. These two commands have not been run yet.

```sh
docker run --rm -v bus-tracker_api-data:/data -v "$PWD":/backup busybox sh -c "cd /data && tar xzf /backup/bus-tracker-data.tgz && chown -R 1000:1000 /data"
```

To back up, copy the folder while the API is idle, or stop the container first. To restore, put the folder back and start the container. The timetable is not part of the backup; it is rebuilt from the Map data page. Treat the backup as private: it contains your keys.

### Forgotten password

Another admin can set a new password from the People page. If nobody can sign in, set one from the command line, replacing `your-name` and the new password:

```sh
docker exec bus-tracker-api python3 -c "import accounts as a; u=next(x for x in a.users() if x['name']=='your-name'); a.set_password(u['id'], 'a-new-password')"
```

Sign in with it and change it straight away, as it will be in your shell history. After several wrong guesses an account or address is locked for a while, and the count is forgotten after 15 quiet minutes.

## Privacy and external services

The site loads no analytics and no third-party scripts, and Leaflet is served from `site/vendor/`. Your saved data stays on your own server. These outside services are used:

| Service | Used for | Sent by | What it receives |
|---|---|---|---|
| BODS (`data.bus-data.dft.gov.uk`) | Timetables, live buses, disruptions | API container | Your BODS key and the region or area asked for. The key is added on the server and never reaches the browser. |
| Map tiles (`tile.openstreetmap.org`, `server.arcgisonline.com`) | Street, grey and satellite map styles | Browser | The visitor's address and the part of the map being viewed. |
| OSRM (`routing.openstreetmap.de`) | Walking routes | API container | Start and end coordinates of a walk. Results are cached in `walk-cache.json`. |
| openrouteservice (`api.heigit.org`) | Fallback walking routes, only if you add a key | API container | The same coordinates, with your key. |
| OS Names (`api.os.uk`) | Street, village and landmark search, only if you add a key | API container | The text typed in the search box, with your key. |
| Nominatim (`nominatim.openstreetmap.org`) | Shop, cinema and other business search (turn off with `OSM_SEARCH=0`) | API container | The text typed in the search box, and the map centre. |
| postcodes.io | Postcode search | Browser | The postcode typed in the search box. |
| GitHub (`api.github.com`) | Update check: the latest release of the repository | API container | The repository name and this image's commit only. Turn off with `UPDATE_CHECK=0`. |
| Geofabrik (`download.geofabrik.de`) | Places of interest: the OpenStreetMap county files for your downloaded areas, about weekly | API container | The download request only (no personal data). Turn off with `OSM_SEARCH=0`. |
| Open-Meteo (`api.open-meteo.com`) | Weather forecast | API container | A UK location. No key. |
| Gotify and ntfy | Notifications to your phone | API container | The notification text, to the server you configure. |

If your own Gotify or ntfy server is private, notification text never leaves your network.

## Troubleshooting

The Status page (menu, then Settings, then Status) shows the server's health, the last timetable build, recent problems and the alert log. It is the first place to look.

| Symptom | What to check |
|---|---|
| Grey map with no tiles | The browser cannot reach the tile servers. Check the connection and any content blocker. |
| "Live buses unavailable" | The BODS key is missing or wrong (Settings, Keys, or `BODS_API_KEY`), or the BODS feed is down. Status shows which. |
| Stop boards warn the timetable is not from today | The nightly build failed or the API was down. Open Map data and press Update now, then read `docker logs bus-tracker-api`. |
| The API is killed during a build | Not enough memory. Raise `mem_limit` on `bus-tracker-api` (1536m is a safe size) and watch `docker stats`. |
| No alerts on the phone | Use Send test under Settings, Notifications. Browser notifications need the page open. For Gotify or ntfy, check the address and token, and that the phone app is subscribed to the right topic. The Status page lists each message sent and the reply. |
| Walks drawn as straight grey lines | OSRM is unreachable or the daily limit was reached (about 1500 a day and 30 a minute). The log shows "walk: osrm returned NNN" or "walk: osrm failed". |
| The page looks out of date | Hard-refresh. The page checks for a new version every 5 minutes and shows a "new version" bar. |
| Locked out of an account | Wait 15 minutes, or reset the password as above. |

## How it fits together

![Architecture: browser, Pangolin, nginx, the API, the timetable file and the outside services](deploy/docs/architecture.svg)

| Part | Where | What it does |
|---|---|---|
| Front end | `site/` | The whole app. `index.html` loads `style.css`, the scripts in `js/` and the page modules in `pages/`. `sw.js` is the service worker. `whatsnew.json` drives the What's new list. |
| nginx | `deploy/default.conf.template` | Serves `site/`, proxies `/api/` to the API, has separate locations for photo uploads, and proxies `/bods` with the BODS key added on the server so it never reaches the browser. |
| API | `deploy/api/` | Python standard library only. Accounts, saved places, routes and journeys, alerts, beta notes, walking routes, bus road shapes, weather, settings and a status report. |
| Timetable builder | `deploy/api/areas.py`, `deploy/make-timetable.py` | Downloads BODS GTFS and builds `site/data/timetable.json`, one day at a time. The nightly build runs inside the API. |
| Saved data | `deploy/api-data/` | State, accounts, photos, `walk-cache.json`, `shapes/<region>.json`. Not committed. |

The author's own install runs the two containers on a home server behind a reverse proxy that adds single sign-in. The app also has its own sign-in, so that is optional.

## Development

- Only `site/` and `deploy/` are edited as part of the app. There is no build step.
- Never commit an API key.
- Work on a `claude/<topic>` branch and open a pull request. The owner merges. Never push to main or force-push.
- Every change adds a unique entry to `site/whatsnew.json`.
- Check new interface in dark mode and at phone width (under 820 px).
- Run the Python tests with `python3 -m unittest discover -s deploy/api/tests -v`, and the browser-side tests with `node --test deploy/js-tests/<file>.test.js`.
- A new script under `site/js/` must be added to `index.html` and to the `SHELL` list in `sw.js`, and the cache name in `sw.js` bumped.

Work is tracked with GitHub milestones: Beta testing (current), After beta: Docker image, and Backlog.

## Technical notes

### Environment variables (bus-tracker-api)

| Variable | Needed for | Without it |
|---|---|---|
| `BODS_API_KEY` | Timetable downloads, live buses, disruptions | No data |
| `OS_API_KEY` | Street, village and landmark search (OS Names) | Search finds stops only |
| `ORS_API_KEY` | Optional. openrouteservice free key, used only if the OSRM walking router is down | No fallback: walks stay straight grey lines if OSRM is unreachable |
| `WEATHER_URL` | Optional. Forecast service address (default Open-Meteo, no key); only changed for testing | Default used; if the service cannot be reached the page and alerts work without weather |
| `OSM_SEARCH` | Optional. Set to `0` to turn off OpenStreetMap place search and the places of interest download | On by default |
| `GITHUB_TOKEN`, `GITHUB_REPO`, `UPDATE_CHECK` | Optional. The app asks GitHub (every 6 hours) whether a newer release exists and shows an Update available link under the build number. A private repository needs a read-only `GITHUB_TOKEN` (Contents: read); `GITHUB_REPO` defaults to `bearded-papa/bus-tracker`; `UPDATE_CHECK=0` turns it off | No update notice; Status says why |
| `HISTORY_SECONDS` | Optional. How often the bus record samples the live feed (default 30) | 30 seconds |
| `ARCHIVE_COPY_DIR` | Optional. A mounted folder to copy the bus archive to every night (see Bus record and data archive) | No drive copy |
| `TELEGRAM_BOT_TOKEN`, `PUSHOVER_APP_TOKEN`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Optional. The owner's tokens for the extra alert routes; each person then connects their own account on the Notifications page. They can also be typed into Settings, Keys | Those routes are not offered |
| `RAIL_LDB_KEY`, `RAIL_ARR_KEY`, `RAIL_SVC_KEY` | Optional. Rail Data Marketplace consumer keys for next trains, arrivals and service details (or enter them in Settings, Keys) | No trains |
| `EXTRA_DAYS` | Optional. Extra timetable days built after tomorrow, for the Shifts check (default 5, 0 turns it off) | 7 days in all |
| `TRAIN_INBOX` | Optional. Folder where the SFTP receiver drops the train timetable zip (default `trains/inbox` inside `DATA_DIR`) | Only manual upload |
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

The page draws a bus leg along the road when a shape is found and both stops are within 80 m of it, otherwise it keeps the straight stop-to-stop line. In the West Yorkshire area where this was developed, about 65% of trips have a shape. Coverage depends on the operator, so check the report after adding an area.

### Other API endpoints worth knowing

`/api/alerts`, `/api/commutes` (daily alerts for saved repeats), `/api/journeys`, `/api/notes` (beta notes), `/api/walk` (street routes, cached in `walk-cache.json`, about 1500 a day and 30 a minute, UK only, up to 3 km), `/api/weather?lat=&lon=` (forecast from Open-Meteo, UK only, kept 15 minutes, optional `&at=2026-11-18T07:02` for the weather on a walk; code in `deploy/api/weather.py`, page code in `site/weather.js`), `/api/status` (health and counts for the app's Status page: uptime, timetable build times, walk calls today, OSRM and ORS success and failure counts, yes/no flags for which keys are set; no keys or personal data), `/api/notify-test`.

### Maintenance

- The page checks its own ETag every 5 minutes and shows "A new version is ready"; to test it, `touch site/index.html` on the host.
- API logs: `docker logs bus-tracker-api`. Walk problems appear as "walk: osrm returned NNN" or "walk: osrm failed" (then openrouteservice is tried if a key is set).
- If the nightly build is slow or fails, run Update now in Map data and watch the API's memory (`docker stats`; a regional build with shapes took about 12 minutes on the Pi 4 and the API stayed near 150 MB).
- To roll back a front-end change, revert on main and update the image again. API changes also need the redeploy.

### Testing without the real services

Leaflet and the BODS/ORS services are not reachable from the Claude Code sandbox, so map drawing there is tested with a stub and anything that needs real timetable data or routing is unverified until it has been checked on a real install. Pure functions can be unit-tested by pulling them out of the script into a Node file, and server functions by importing `server` with `DATA_DIR` set and patching `urllib.request.urlopen`.

## Licence and contributing

GNU AGPL-3.0, see `LICENSE`. Security reports: `SECURITY.md`. How to contribute: `CONTRIBUTING.md`. Plans and decisions: `ROADMAP.md` and `deploy/docs/DECISIONS.md`.
