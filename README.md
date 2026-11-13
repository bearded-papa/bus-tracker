# bus-tracker

Static live-bus map (Leaflet + Bus Open Data Service). `site/` is served by nginx on the Pi 4;
`deploy/default.conf.template` serves it and proxies `/bods` to BODS with the key from the
`BODS_API_KEY` environment variable. No secrets are stored in this repo.

Edit `site/config.js` to change the start location.
