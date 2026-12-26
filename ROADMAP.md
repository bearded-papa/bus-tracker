# Roadmap

Status as of 26 December 2026. This is a plan, not a promise. Open issues carry the detail.

## Built, in beta (real-phone testing still going)
- Live map, stop boards, journey planner with changes, saved places and repeats, daily alerts, weather, accounts with optional two-factor sign-in.
- Alerts through Gotify, ntfy, Telegram, Pushover, email and web push.
- Works offline from the saved timetable (an Offline pill shows when there is no signal).
- Trains: next trains on a station and bus-to-train journeys, from live boards.
- Android app (a wrapper around the web app) with widget and offline cache.
- Bus record: a recorder that saves how buses ran against the timetable, with a published method, daily hashes and a data archive page.

## Next
- Journey-reference matching for the recorder (more accurate matching of live buses to timetable trips).
- Public-readiness: licence, security policy, clean-install test, README for newcomers, CI security scans.
- Real-phone checks of offline behaviour, tap areas and start-up speed.

## Later
- Live train delays inside planned journeys; trains outside the installed areas.
- Journey references for the recorder: the recorder already keeps the feed's journey and block references for each run, but the timetable does not carry trip ids yet, so they cannot be used for matching. Once it does, match on them first (a few routes still match the wrong trip).
- Tuning period end for the bus record and a public before/after record site (waits until the data is reliable).

## Parked or declined
- Live train positions and fares (an idea): no public feed gives real train positions, only estimates, and the fares file holds walk-up prices only with an unchecked licence.
- Planning bus schedules weeks or months ahead (an idea): the downloaded timetable data only reaches about a day ahead, so this waits until longer timetables are available.
- Geofence and alarm-style alerts (parked), moving the server host (declined), server-side map tile caching (declined, family-sized use).
