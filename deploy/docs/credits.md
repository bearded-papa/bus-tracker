# Credits and data sources

This app uses data and services from other people. This page says what each one is used for, what its published terms say, and what has **not** been checked. It was written on 24 December 2026 from the providers' own pages. Terms change, so check the source before relying on a line here. This is not legal advice.

If you run your own copy, you are the one making requests to these services from your server and your users' browsers, so their terms apply to you. [Privacy and external services](privacy.md) lists what is sent where.

## Read and checked on 24 December 2026

| What | Used for | What its terms say | Attribution |
|---|---|---|---|
| **OpenStreetMap map tiles** ([tile policy](https://operations.osmfoundation.org/policies/tiles/)) | The "Street map" background | Free, best effort, no guarantee. The policy asks for a clear credit, an accurate Referer from websites, and that tiles are cached as the server says. It forbids bulk downloading, pre-fetching and offline use. Heavy use can be blocked without notice, and the policy recommends self-hosting or a tile provider for busy sites. | "© OpenStreetMap" is shown on the map. |
| **Nominatim place search** ([policy](https://operations.osmfoundation.org/policies/nominatim/)) | Looking up a town or street when you tap to search places | At most 1 request per second, an identifying Referer or User-Agent, and no search-as-you-type. The app calls it only when you tap to search for a place, never while you type. | OpenStreetMap data is ODbL: "© OpenStreetMap contributors". |
| **postcodes.io** ([licences](https://api.postcodes.io/docs/licences)) | Turning a postcode into a place | Great Britain postcodes use the OS OpenData licence. Northern Ireland postcodes are non-commercial only. | "Contains Ordnance Survey data © Crown copyright and database right", plus Royal Mail and National Statistics lines where those data are used. |
| **Open-Meteo** ([terms](https://open-meteo.com/en/terms)) | Weather | The free service is for **non-commercial use only**, with daily, hourly and per-minute call limits, and the data is CC BY 4.0. | Credit Open-Meteo (the licence page gives the wording). |
| **OSRM routing demo** ([about](https://routing.openstreetmap.de/about.html)) | Street walking routes and times | Maximum 1 request per second, no scraping or heavy use, a valid User-Agent. The page does not say whether apps may use it; the full policy is on the FOSSGIS site. | Show the required attribution and a "fix the map" link. |

## Included in the project

| What | Licence |
|---|---|
| **Leaflet** (the map library, in `site/vendor/leaflet`) | BSD-2-Clause. The licence text is in `site/vendor/leaflet/LICENSE`. |
| **marked** (the document viewer on the project website) | MIT |

## Not checked yet

These are used by the app, but I did not read their current terms, so nothing is claimed here:

- **Bus Open Data Service** (live buses, timetables, disruptions). The GOV.UK guidance says the data is free for commercial and non-commercial use, but I could not find a named licence or attribution wording on the page I read. You need your own free key, and the key's terms apply to you.
- **Esri map tiles** (the satellite and grey backgrounds). Their usage terms, attribution and any limits were not read.
- **Valhalla** (open-source routing engine, MIT licence) and the OpenStreetMap data it uses (ODbL), only if you run your own server and set its address in Settings, Keys.
- **Ordnance Survey Data Hub, openrouteservice and Geofabrik extracts**, which only matter if you set them up. Terms not read.
- **National Rail data** (optional train times).
- **Telegram, Pushover and the phone push services**, used only if you turn those alerts on.

## Where the app does not fully follow the advice above

- The OpenStreetMap tile server is a shared volunteer service. A small private install is within what it allows, but a public, busy install should use a tile provider or its own tiles.
- Anything not listed under "Read and checked" should be treated as unverified until someone has read its terms.

To correct this page, open an issue or a pull request.
