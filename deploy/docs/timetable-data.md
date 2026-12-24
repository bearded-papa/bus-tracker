# Timetable data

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

[Back to the README](../../README.md)
