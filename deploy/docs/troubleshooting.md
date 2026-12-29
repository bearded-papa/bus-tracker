# Troubleshooting

The Status page (menu, then Settings, then Status) shows the server's health, the last timetable build, recent problems and the alert log. It is the first place to look.

| Symptom | What to check |
|---|---|
| Street map tiles say "Access blocked" (403) | OpenStreetMap refuses some shared development hosts, for example a GitHub Codespace address. The Light grey, Dark grey and Satellite styles come from another provider and still work. On your own server or home network this should not happen; if it does, check the address you use is not on a block list. |
| Grey map with no tiles | The browser cannot reach the tile servers. Check the connection and any content blocker. |
| "Live buses unavailable" | The BODS key is missing or wrong (Settings, Keys, or `BODS_API_KEY`), or the BODS feed is down. Status shows which. |
| Stop boards warn the timetable is not from today | The nightly build failed or the API was down. Open Map data and press Update now, then read `docker logs bus-tracker-api`. |
| The API is killed during a build | Not enough memory. Raise `mem_limit` on `bus-tracker-api` (1536m is a safe size) and watch `docker stats`. |
| No alerts on the phone | Use Send test under Settings, Notifications. Browser notifications need the page open. For Gotify or ntfy, check the address and token, and that the phone app is subscribed to the right topic. The Status page lists each message sent and the reply. |
| Walks drawn as straight grey lines | Valhalla (if its address is set in Keys) and OSRM are both unreachable, or OSRM is unreachable or the daily limit was reached (about 1500 a day and 30 a minute). The log shows "walk: osrm returned NNN" or "walk: osrm failed". |
| The page looks out of date | Hard-refresh. The page checks for a new version every 5 minutes and shows a "new version" bar. |
| Locked out of an account | Wait 15 minutes, or reset the password as above. |

[Back to the README](../../README.md)
