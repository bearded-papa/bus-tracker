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
