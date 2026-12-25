window.BUS_CONFIG = {
  // Same-origin proxy (see deploy/default.conf.template). The BODS key never reaches the browser.
  API_BASE: "/bods",
  API_KEY: "",
  // Map start position and refresh rate. LAT/LON are used only until a timetable area has been downloaded (then the map opens on that area) or you have moved the map. Huddersfield town centre.
  LAT: 53.6458, LON: -1.7850, ZOOM: 13,
  REFRESH_SECONDS: 10,
  // Largest map span (degrees) that will fetch buses. Smaller = much less data and a faster map.
  MAX_SPAN: 0.3,
  // Route numbers are drawn on the buses from this zoom level.
  LABEL_ZOOM: 14,
  // Buses whose last recorded position is older than this are hidden (they are probably not running).
  MAX_AGE_MINUTES: 8,
  // Bus stops (and their live boards) appear from this zoom level. They need data/timetable.json (see README).
  STOPS_MIN_ZOOM: 16,
  // Open on your own location when the browser has already been given permission.
  START_ON_ME: true
};
