# Bus tracker

**A private, self-hosted bus tracker and journey planner.** See buses moving on a map, check stop boards, plan a journey, and get a notification a few minutes before your bus leaves. It runs on a small computer at home and works in any phone or desktop browser.

**Who it is for.** One household, or a few friends, who want live buses for their own area without ads or accounts with a big company. It is built for any area in England covered by the Bus Open Data Service (BODS), but it has only been built and tested in West Yorkshire; other regions should work and are untested. The map opens on the area you download under Map data.

**What you need.** A computer that can run Docker (a Raspberry Pi 4 or newer, a mini PC, a NAS or a cheap server all do) and a free BODS key. No programming, and nothing to build.

**Website and docs:** [bearded-papa.github.io/bus-tracker](https://bearded-papa.github.io/bus-tracker/)

**Built with an AI coder, in the open.** [How this was built](deploy/docs/how-this-was-built.md) says what is checked, how, and what is still unverified.

**Find it useful? Please star this repository** (the Star button at the top of the page). It helps other people find it.

**Using it?** Say hello in [Who is using this?](https://github.com/bearded-papa/bus-tracker/discussions/1097). The app does no tracking, so that is the only way to know. It is optional.

**Jump to:** [Features](#features) · [What you need](#requirements) · [Quick start](#quick-start) · [All documentation](#documentation)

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

## Features

- **Live map.** Buses from the Bus Open Data Service (BODS) SIRI-VM feed, drawn on a Leaflet map with street, grey and satellite styles.
- **Stop boards.** Scheduled times for the rest of today and tomorrow, plus a live time when the feed identifies the trip.
- **Journey planner.** Direct journeys and journeys with changes, sorted by earliest arrival, fewest changes or least walking. The boarding stop is chosen by arrival time first and walking distance second, and you can pick a different one.
- **Follow mode.** Step-by-step guidance while you walk to the stop and ride, with the approaching bus on the map.
- **Places of interest.** Optional map pins for stations, pubs, cafes, shops, doctors, post offices, parks and more, grouped in a panel under the saved places button. The place search finds them by name too.
- **Alerts.** A notification shortly before a chosen bus, a daily alert for each saved repeat journey, and a disruptions page. Browser notifications work while the page is open. Gotify or ntfy reach the phone when it is closed.
- **Real road lines.** Bus legs follow the shapes in the timetable feed; walks use street routes from OSRM, with openrouteservice as a fallback.
- **Accounts.** Each person has their own places, alerts, settings and notification details. The first account created is the owner.
- **Trains (optional).** With Rail Data Marketplace keys the map shows next trains at stations, and the planner can combine a bus with a train. Plans for tomorrow and later use a timetable file that can arrive by itself over SFTP. See [Trains](deploy/docs/trains.md).
- **Beta notes.** Wrong-time reports with photos and permanent reference numbers.
- **Manual.** A user guide in the site itself (`site/manual.html`).

## Requirements

- Docker with Compose, on amd64 or arm64.
- A free BODS API key (see Quick start).
- A machine with at least 2 GB of memory. The server container is allowed up to 1.5 GB while it builds a regional timetable. A Yorkshire and the Humber build peaked at about 730 MB, the rest is headroom, and afterwards it needs much less.
- Optional: an [OS Data Hub](https://osdatahub.os.uk/) key for street and place search, Gotify, ntfy, Telegram or Pushover for phone alerts, and a public address so alert links open the planned journey.

## Quick start

You only need to **paste one compose file** into whatever you use to run Docker stacks (Portainer, Arcane, Dockge, Synology, or a `compose.yaml` file with `docker compose up -d`). There is nothing to clone, build or download.

1. **Paste this as a new stack** and deploy it. It starts the website, the server and a small helper that sets up the storage.

<details>
<summary><b>Show the compose file</b></summary>

```yaml
name: bus-tracker
services:
  # 1. The website. This is the part you open in your browser (port 8080). It serves the pages and passes requests on to the server below.
  bus-tracker:
    image: ghcr.io/bearded-papa/bus-tracker:0.3.0-beta.55
    container_name: bus-tracker
    command: ["web"]
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1/"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 15s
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
      - "8080:80"     # change the first number if port 8080 is already used on your machine
    volumes:
      - site-data:/usr/share/nginx/html/data:ro
    depends_on:
      bus-tracker-api:
        condition: service_healthy

  # 2. A tiny helper that runs first and gives the storage the right owner, so the server can save its data. It then sits idle. Leave it as it is.
  init-perms:
    image: busybox:1.37
    container_name: bus-tracker-init
    user: "0:0"
    restart: unless-stopped
    init: true
    mem_limit: 8m
    command: ["sh", "-c", "chown -R 1000:1000 /data /site/data && touch /tmp/done && exec tail -f /dev/null"]
    healthcheck:
      test: ["CMD", "test", "-f", "/tmp/done"]
      interval: 2s
      timeout: 3s
      retries: 10
      start_period: 5s
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    cap_add:
      - CHOWN
      - DAC_OVERRIDE
      - FOWNER
    volumes:
      - api-data:/data
      - site-data:/site/data

  # 3. The server. It keeps the accounts, saved places, alerts and timetables, and talks to the bus data. Put your BODS key here if you want, or leave it empty and
  #    enter it in the set-up wizard. PUBLIC_URL is the address people use to reach the app (only used for links in alerts); leave it empty at first.
  bus-tracker-api:
    image: ghcr.io/bearded-papa/bus-tracker:0.3.0-beta.55
    container_name: bus-tracker-api
    command: ["api"]
    user: "1000:1000"
    init: true
    healthcheck:
      test: ["CMD", "python3", "-c", "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/api/health')"]
      interval: 5s
      timeout: 5s
      retries: 6
      start_period: 20s
    restart: unless-stopped
    depends_on:
      init-perms:
        condition: service_healthy
    mem_limit: 1536m
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    logging:
      driver: json-file
      options:
        max-size: 10m
        max-file: "3"
    environment:
      TZ: Europe/London
      BODS_API_KEY: ""
      PUBLIC_URL: ""
    volumes:
      - api-data:/data
      - site-data:/site/data

# Storage that survives updates: the server's saved data, and the timetable the website shows.
volumes:
  api-data:
  site-data:
```

</details>

   No stack manager? Save the text above as `compose.yaml` in an empty folder on the machine, then run `docker compose up -d` in that folder.

2. **Open `http://<that machine>:8080`** and create the first account. It becomes the owner. (Plain `http://` is fine on your home network, but browsers only allow your location, installing it as an app and push notifications on **HTTPS**. For daily use put it behind a reverse proxy that serves HTTPS: see [Installing and updating](deploy/docs/install.md#behind-a-reverse-proxy).)
3. **Follow the set-up wizard.** It asks for your free BODS key ([register here](https://data.bus-data.dft.gov.uk/account/signup/); the form asks for your name, an organisation (type N/A if you have none) and what you will use the data for. Then sign in, open **My account** at the top right, **My account** again in the menu, then **Account Settings**, and copy the key), lets you choose your towns, and downloads their timetables (about ten minutes the first time, with a progress bar in the wizard and along the top of the map; a whole region takes longest, so pick only the towns you need). Nothing else is needed.
4. **Put it on your phone.** In the phone's browser menu choose **Add to home screen**.

**Want train times too?** That is optional and needs a free Rail Data Marketplace account and, for automatic timetable delivery, one extra container (a fourth, with its block ready to paste): see [Trains](deploy/docs/trains.md).

**Looking after it**

- **Update:** pull the image again and redeploy the stack (in a stack manager: pull and recreate; on the command line `docker compose pull && docker compose up -d`). Recreate **both** containers.
- **Versions:** the example uses a fixed release (`0.3.0-beta.55`), so a new install is the same for everyone. For the newest build on every update, change it to `:beta`, which moves with each build. See [the image and its versions](deploy/docs/install.md#the-image-and-its-versions).
- **Back up:** your data lives in the two volumes `api-data` and `site-data`. See [Backup and restore](deploy/docs/backup-restore.md) before big changes.

Stuck? See [Installing and updating](deploy/docs/install.md) for every step in detail and [Troubleshooting](deploy/docs/troubleshooting.md). Putting it on the internet behind HTTPS is covered in [Installing and updating](deploy/docs/install.md#behind-a-reverse-proxy).

> **Note:** the install steps have not yet been tried end to end on a clean machine ([issue #1037](https://github.com/bearded-papa/bus-tracker/issues/1037)). If one fails for you, please say so.

## Status

Beta. Real-life testing began on 15 November 2026. Anything not yet checked against the real timetable on a real phone is unverified. One beta container image is published (see [Installing and updating](deploy/docs/install.md#the-image-and-its-versions)); the author's own install runs on it, with the web and API containers using the same image.

<sub>The Releases page also lists an "Android test build". It is a private test of a phone app wrapper, it is not supported, and it may not work. Please ignore it unless you are helping to test it.</sub>

## Documentation

| Page | What is in it |
|---|---|
| [Installing and updating](deploy/docs/install.md) | First run step by step, HTTPS behind a reverse proxy, updating, and the older install that runs from the repository folders |
| [Timetable data](deploy/docs/timetable-data.md) | Areas, the nightly build, and the timetable file |
| [Trains](deploy/docs/trains.md) | Optional train times and journeys with a train leg |
| [Alerts](deploy/docs/alerts.md) | Reminders, daily alerts and the notification routes |
| [Backup and restore](deploy/docs/backup-restore.md) | What to back up, restoring, and a forgotten password |
| [Privacy and external services](deploy/docs/privacy.md) | What the app sends where |
| [Troubleshooting](deploy/docs/troubleshooting.md) | Common problems and fixes |
| [Bus record and data archive](deploy/docs/bus-record.md) | Optional recorder and archive for lateness over time (off on a new server) |
| [How it fits together](deploy/docs/architecture.md) | The parts, and a diagram |
| [Credits and data sources](deploy/docs/credits.md) | The data and services the app uses, their terms, and what has not been checked |
| [How this was built](deploy/docs/how-this-was-built.md) | The project is written with an AI coder, how it is checked, and what is unverified |
| [Development](deploy/docs/development.md) and [Technical notes](deploy/docs/technical-notes.md) | Working on the code, environment variables, API notes, tests |
| [Decisions](deploy/docs/DECISIONS.md) and [Roadmap](ROADMAP.md) | Why things are the way they are, and what is planned |

## Support

This is a one-person hobby project. Support is **best effort**: issues are read, but there is no promised reply time, and a fix may take a while or not happen. Please look at [Troubleshooting](deploy/docs/troubleshooting.md) first, and say what you tried and on what device.

Questions about setting it up or using it belong in [Discussions](https://github.com/bearded-papa/bus-tracker/discussions) (Q&A). Bugs with steps to repeat them belong in [Issues](https://github.com/bearded-papa/bus-tracker/issues).

If the project is useful to you, **starring the repository on GitHub** (the star at the top of the page) helps other people find it, and it is the only way the owner can tell it is being used.

## Licence and contributing

GNU AGPL-3.0, see `LICENSE`. Security reports: `SECURITY.md`. How to contribute: `CONTRIBUTING.md`. Behaviour: `CODE_OF_CONDUCT.md`.
