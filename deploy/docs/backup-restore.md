# Backup and restore

**In the app.** Settings, then Data and backup, has a Download backup button. The file holds your saved journeys, favourites, places and daily alerts. It never contains keys or passwords. The same page restores a backup and reports on the health of the saved data.

**Whole server.** Everything the API stores lives in the Docker volume `api-data` (mounted as `/data`; in the older repo-folder install it is the folder `deploy/api-data/`). To copy a volume to a file, run `docker run --rm -v <stack name>_api-data:/data -v "$PWD":/backup busybox tar czf /backup/api-data.tar.gz -C /data .` (the volume's full name is `<stack name>_api-data`; `docker volume ls` shows it). What is in it:

| Path | Holds |
|---|---|
| `users.json`, `sessions.json`, `accounts-config.json` | Accounts. Passwords are salted hashes and session tokens are stored as hashes. |
| `users/<id>/` | Each account's saved state and its own notification and key details (`secrets.json`, mode 0600). |
| `secrets.json` | Keys and notification details typed into the Keys and Notifications pages. |
| `areas/`, `shapes/` | Downloaded timetable areas and bus road shapes. They can be rebuilt. |
| `walk-cache.json` | Cached street routes. It can be rebuilt. |
| `notes-img/` | Photos attached to beta notes. |
| `logs/` | Alert and error logs. |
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

## Forgotten password

Another admin can set a new password from the People page. If nobody can sign in, set one from the command line, replacing `your-name` and the new password:

```sh
docker exec bus-tracker-api python3 -c "import accounts as a; u=next(x for x in a.users() if x['name']=='your-name'); a.set_password(u['id'], 'a-new-password')"
```

Sign in with it and change it straight away, as it will be in your shell history. After several wrong guesses an account or address is locked for a while, and the count is forgotten after 15 quiet minutes.

[Back to the README](../../README.md)
