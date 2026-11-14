#!/bin/sh
# Downloads Leaflet 1.9.4 into site/vendor/leaflet so the page no longer depends on a CDN.
# Run it from anywhere with internet access, then commit site/vendor/ (on a claude/... or your own branch).
# The files are checked against the integrity hashes Leaflet publishes for 1.9.4.
set -eu
cd "$(dirname "$0")/.."
V=1.9.4
D=site/vendor/leaflet
BASE="https://unpkg.com/leaflet@$V/dist"
mkdir -p "$D/images"

curl -fsSL "$BASE/leaflet.js" -o "$D/leaflet.js"
curl -fsSL "$BASE/leaflet.css" -o "$D/leaflet.css"

check() {
  got=$(openssl dgst -sha256 -binary "$D/$1" | openssl base64 -A)
  if [ "$got" != "$2" ]; then
    echo "HASH MISMATCH for $1 (got $got). Deleting it; nothing was kept." >&2
    rm -f "$D/$1"
    exit 1
  fi
  echo "ok  $1"
}
check leaflet.js  "20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo="
check leaflet.css "p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY="

# Images referenced by leaflet.css (the map does not use most of them, but the CSS expects the folder).
for f in layers.png layers-2x.png marker-icon.png marker-icon-2x.png marker-shadow.png; do
  curl -fsSL "$BASE/images/$f" -o "$D/images/$f"
done
echo "Leaflet $V is in $D. Now: git add site/vendor && git commit"
