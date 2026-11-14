window.BUS_CONFIG = {
  // Same-origin proxy (see deploy/default.conf.template). The BODS key never reaches the browser.
  API_BASE: "/bods",
  API_KEY: "",
  // Map start position and refresh rate. Edit LAT/LON for your area.
  LAT: 51.5074, LON: -0.1278, ZOOM: 13,
  REFRESH_SECONDS: 10,
  // Largest map span (degrees) that will fetch buses. Smaller = much less data and a faster map.
  MAX_SPAN: 0.3,
  // Bus stops and route lines come from OpenStreetMap through the /osm proxy (see deploy/). Set OSM_BASE to "" to turn them off.
  OSM_BASE: "/osm",
  STOPS_MIN_ZOOM: 16,
  // Route numbers are drawn on the buses from this zoom level.
  LABEL_ZOOM: 14,
  // Buses whose last recorded position is older than this are hidden (they are probably not running).
  MAX_AGE_MINUTES: 8,
  // Stops board: show buses within this many metres of a tapped stop.
  STOP_RADIUS_M: 700,
  // Open on your own location when the browser has already been given permission.
  START_ON_ME: true
};
