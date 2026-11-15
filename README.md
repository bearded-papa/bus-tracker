# bus-tracker

Static live-bus map (Leaflet + Bus Open Data Service). `site/` is served by nginx on the Pi 4;
`deploy/default.conf.template` serves it and proxies `/bods` to BODS with the key from the
`BODS_API_KEY` environment variable. No secrets are stored in this repo.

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
