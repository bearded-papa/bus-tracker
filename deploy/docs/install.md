# Installing and updating

First run, HTTPS behind a reverse proxy, updating, and the older install that runs from the repository folders. The short version is the [Quick start in the README](../../README.md#quick-start).

## First run, step by step

A fresh install has no timetable and no saved data. The first account you create is the owner and an admin, and after its first sign-in a short set-up wizard walks you through the rest.

1. **Start the stack.** Paste the compose file from the [Quick start](../../README.md#quick-start) into your stack manager and deploy it. You can leave `BODS_API_KEY` empty and paste the key into the wizard instead. You can set `BODS_API_KEY` first, or enter the key in the wizard instead.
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

## The image and its versions

The project publishes one small image that holds both jobs: nginx with the site and proxy config, and the Python API. Each container is told which job to do (`command: ["web"]` or `command: ["api"]`, and the API runs as user 1000:1000), so web and API are always the same build. GitHub builds it for amd64 and arm64 as `ghcr.io/bearded-papa/bus-tracker:beta`.

This is a **beta** image. The `beta` tag moves on every build of the main branch. Every build also gets a number that goes up each time, such as `0.3.0-beta.42`, and a `beta-<commit>` tag. The number is the one shown in the app (on the sign-in screen, in the account menu and, for admins, on the Status page; a hand-built image shows "dev").

To pin a build you have tested, set `BUS_TRACKER_TAG` before starting, for example `export BUS_TRACKER_TAG=0.3.0-beta.42`. Left unset you get `beta`.

Saved data and the timetable live in two named volumes, so a fresh install has nothing to `chown` and no pull service to set up. If the packages are private, run `docker login ghcr.io` first with a GitHub token that has `read:packages`.

To build the image yourself instead, use `deploy/compose.yaml` with `docker compose -f deploy/compose.yaml up -d --build`.

## Upgrading over an older install

The images run as user 1000. If your `api-data` or `site-data` volume was created earlier while its folder was owned by root, sign-in fails with a message that the server can't save its data. The compose files now include a small `init-perms` container that fixes this on every start, so new installs and updates need nothing. If you use your own compose file, fix it once with `sudo chown -R 1000:1000 /var/lib/docker/volumes/<project>_api-data/_data /var/lib/docker/volumes/<project>_site-data/_data` (use the paths `docker inspect <api container>` shows under Mounts) and restart the API container. The API also checks both folders at start, and the admin Status page shows a red **Data folder** row naming the one it cannot write to.

## Behind a reverse proxy

nginx listens on port 80 inside its container and sends security headers on every location. Put it behind any reverse proxy that terminates TLS. Add the public address to `PUBLIC_URL` (or the Keys page) so notifications link to the right place. Sign-in lockouts are counted per name and per address, using the last `X-Forwarded-For` entry, so make sure your proxy sets that header.

## Updating

(If you pasted the compose file from the Quick start into a stack manager, just pull and redeploy the stack there. The commands below are for a clone of the repository.)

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

[Back to the README](../../README.md)
