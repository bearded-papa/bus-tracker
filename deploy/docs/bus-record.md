# Bus record and data archive (optional)

The bus record quietly saves how every bus ran against the timetable, so that lateness can be compared before and after a change, and so that the way it was measured can be checked. It is an **optional extra**: it is off on a new server, and nothing in the map, the alerts or the planner needs it.

## Switching it on or off

The switch covers the recorder, the nightly archive, the proof and flush tools, and the **Bus history** and **Data archive** pages under Admin, The server.

Order of control:

1. `BUS_RECORD` on the API container: `1` for on, `0` for off. This wins over everything else.
2. The choice saved from the admin-only page `bus-record.html` (open it by address; it has no link in the app).
3. On, if the server already has a bus record (`history/history.sqlite` in the data folder), so a redeploy can never silently stop an existing recorder.
4. Otherwise off.

A change takes effect when the API container restarts. Nothing already saved is ever deleted. While it is off there is no recorder, no archive job, the two Admin rows are hidden, and the history calls answer "not found".

## What it saves

- **Recorder:** once every 30 seconds (`HISTORY_SECONDS`) it follows live buses along their trips and saves the time each passed each stop into `history/history.sqlite`. Raw positions are kept for 48 hours.
- **Archive:** each night the raw positions are first copied into monthly files under `history/archive/`, and checked snapshots of the database go under `history/backups/`. A failure shows red on the Data archive page and is told to admins once a day.
- **Proof:** the saving rules are written in a method log, each day is sealed with a chained hash, and corrections are logged and never edited.
- **Open data:** every stop time, the gaps and the daily hashes can be downloaded as CSV from the Data archive page.

## A copy on an external drive

Mount a folder from the drive into the API container and point the app at it:

```yaml
    environment:
      ARCHIVE_COPY_DIR: /backup
    volumes:
      - /path/to/your/drive/folder:/backup
```

Only new or changed files are copied. The app refuses to copy unless `/backup` is a real mount (or holds an empty file called `.bus-tracker-ok`), so an unmounted drive cannot fill the system disk. The `init-perms` container can also make that folder writable by user 1000 if you give it the same volume.

## Backing it up

The `history/` folder in the data volume holds everything and cannot be rebuilt from the timetable, so include it in your backups (see [Backup and restore](backup-restore.md)).

## What is and is not checked

This has been run on one real install only. Everything here is unverified on a clean install.

[Back to the README](../../README.md)
