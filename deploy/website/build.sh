#!/bin/sh
# Assembles the project website into a folder (default _site) so it can be previewed or published.
# The pages read the repository's own markdown, so this only copies files; there is nothing to compile.
# Preview:  sh deploy/website/build.sh /tmp/site && cd /tmp/site && python3 -m http.server 8000
set -e
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd)
out=${1:-_site}
rm -rf "$out"; mkdir -p "$out/docs"
cp -r "$here"/index.html "$here"/docs.html "$here"/site.css "$here"/docs.js "$here"/vendor "$out"/
cp -r "$root"/deploy/docs/. "$out/docs/"
rm -f "$out/docs/bus-record.md" "$out/docs/whatsnew-archive.json"   # the optional bus record is not part of the public docs
for f in README.md ROADMAP.md SECURITY.md CONTRIBUTING.md CODE_OF_CONDUCT.md LICENSE; do [ -f "$root/$f" ] && cp "$root/$f" "$out/docs/$f"; done
cp "$root"/site/assets/icon.svg "$root"/site/assets/icon-192.png "$out"/   # the same icon as the app
touch "$out/.nojekyll"
echo "website assembled in $out"
