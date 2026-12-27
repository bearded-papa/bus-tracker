# Alerts

The API keeps saved routes and alerts on the server and sends a notification about three minutes before the bus, even with the page closed. Daily alerts for saved repeat journeys look for a bus in a window you set and tell you when to leave. Notifications go to Gotify, ntfy or the browser. Browser notifications need the page open, though a background tab is fine.

nginx proxies `/api/` to the container, so alerts sit behind the same login as the page. If the API container is not running, the page falls back to storing everything on the device.

Set up Gotify or ntfy under Settings, then Notifications, and press Send test. The server sends to the address you type, so only an admin account may use an address on a private network (for example a Gotify on the same home network); other accounts must use a public address. Redirects are not followed. From the command line you can also check Gotify with:

```sh
docker exec bus-tracker-api python3 -c "import urllib.request as u;print(u.urlopen(u.Request('http://127.0.0.1:8000/api/notify-test',method='POST')).read())"
```

Lead time and polling can be changed with `ALERT_LEAD_SECONDS` (default 180) and `POLL_SECONDS` (default 10).

[Back to the README](../../README.md)
