# Privacy and external services

The site loads no analytics and no third-party scripts, and Leaflet is served from `site/vendor/`. Your saved data stays on your own server. These outside services are used:

| Service | Used for | Sent by | What it receives |
|---|---|---|---|
| BODS (`data.bus-data.dft.gov.uk`) | Timetables, live buses, disruptions | API container | Your BODS key and the region or area asked for. The key is added on the server and never reaches the browser. |
| Map tiles (`tile.openstreetmap.org`, `server.arcgisonline.com`) | Street, grey and satellite map styles | Browser | The visitor's address and the part of the map being viewed. Tiles that have been viewed are also kept on the visitor's own device (up to about 15 MB, oldest dropped first) so the map still draws with no signal; nothing is kept on the server. |
| OSRM (`routing.openstreetmap.de`) | Walking routes | API container | Start and end coordinates of a walk. Results are cached in `walk-cache.json`. |
| Valhalla (your own server, only if you set its address in Settings, Keys) | Walking routes, tried first | API container | The same coordinates. They go to your server, not to a third party. |
| openrouteservice (`api.heigit.org`) | Fallback walking routes, only if you add a key | API container | The same coordinates, with your key. |
| OS Names (`api.os.uk`) | Street, village and landmark search, only if you add a key | API container | The text typed in the search box, with your key. |
| Nominatim (`nominatim.openstreetmap.org`) | Shop, cinema and other business search (turn off with `OSM_SEARCH=0`) | API container | The text typed in the search box, and the map centre. |
| postcodes.io | Postcode search | Browser | The postcode typed in the search box. |
| GitHub (`api.github.com`) | Update check: the latest release of the repository | API container | The repository name and this image's commit only. Turn off with `UPDATE_CHECK=0`. |
| Geofabrik (`download.geofabrik.de`) | Places of interest: the OpenStreetMap county files for your downloaded areas, about weekly | API container | The download request only (no personal data). Turn off with `OSM_SEARCH=0`. |
| Open-Meteo (`api.open-meteo.com`) | Weather forecast | API container | A UK location. No key. |
| Gotify and ntfy | Notifications to your phone | API container | The notification text, to the server you configure. |

If your own Gotify or ntfy server is private, notification text never leaves your network.

[Back to the README](../../README.md)
