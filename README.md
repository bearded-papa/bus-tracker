# Bus tracker

**A private, self-hosted bus tracker and journey planner.** See buses moving on a map, check stop boards, plan a journey, and get a notification a few minutes before your bus leaves. It runs on a small computer at home and works in any phone or desktop browser.

**Who it is for.** One household, or a few friends, who want live buses for their own area without ads or accounts with a big company. It works for any area in England covered by the Bus Open Data Service (BODS).

**What you need.** A computer that can run Docker (a Raspberry Pi 4 or newer, a mini PC, a NAS or a cheap server all do) and a free BODS key. No programming, and nothing to build.

## Quick start (about ten minutes)

1. **Get a free BODS key.** Register at [data.bus-data.dft.gov.uk](https://data.bus-data.dft.gov.uk/) and copy the key from Account Settings. (You can also paste it into the app later.)
2. **Download one file** onto the machine that will run it, and start it:

   ```sh
   curl -O https://raw.githubusercontent.com/bearded-papa/bus-tracker/main/deploy/compose.beta.yaml
   export BODS_API_KEY=your-key-here
   docker compose -f compose.beta.yaml up -d
   ```

3. **Open `http://<that machine>:8080`**, create the first account (it becomes the owner) and follow the set-up wizard. It asks for your towns, downloads their timetables (about ten minutes the first time) and offers optional extras.
4. **Put it on your phone.** In the phone's browser menu choose **Add to home screen**.

To update later: `docker compose -f compose.beta.yaml pull` then the same `up -d`.

Stuck? See [Installing and updating](deploy/docs/install.md) for every step in detail and [Troubleshooting](deploy/docs/troubleshooting.md). Putting it on the internet behind HTTPS is covered in [Installing and updating](deploy/docs/install.md#behind-a-reverse-proxy).

> **Note:** the install steps have not yet been tried end to end on a clean machine ([issue #1037](https://github.com/bearded-papa/bus-tracker/issues/1037)). If one fails for you, please say so.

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

Beta. Real-life testing began on 15 November 2026. Anything not yet checked against the real timetable on a real phone is unverified. One beta container image is published (see [Installing and updating](deploy/docs/install.md#the-image-and-its-versions)); the author's own install runs on it, with the web and API containers using the same image.

## Requirements

- Docker with Compose, on amd64 or arm64.
- A free BODS API key (see Quick start).
- About 1.5 GB of memory free for the API container while a regional timetable builds (a Yorkshire and the Humber build peaked at about 730 MB; the rest is headroom). Afterwards it needs much less.
- Optional: an [OS Data Hub](https://osdatahub.os.uk/) key for street and place search, Gotify, ntfy, Telegram or Pushover for phone alerts, and a public address so alert links open the planned journey.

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
