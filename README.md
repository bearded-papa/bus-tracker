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
| [Development](deploy/docs/development.md) and [Technical notes](deploy/docs/technical-notes.md) | Working on the code, environment variables, API notes, tests |
| [Decisions](deploy/docs/DECISIONS.md) and [Roadmap](ROADMAP.md) | Why things are the way they are, and what is planned |

## Licence and contributing

GNU AGPL-3.0, see `LICENSE`. Security reports: `SECURITY.md`. How to contribute: `CONTRIBUTING.md`.
