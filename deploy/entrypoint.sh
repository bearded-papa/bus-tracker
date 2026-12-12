#!/bin/sh
# One image, two jobs: say which one as the command ("web" or "api"). See deploy/Dockerfile.
case "$1" in
  web)
    exec nginx -g 'daemon off;'
    ;;
  api)
    if [ "$(id -u)" = "0" ]; then
      echo 'bus-tracker: the api must not run as root. Add  user: "1000:1000"  to this service in the compose file.' >&2
      exit 1
    fi
    cd /app && exec python3 -u server.py
    ;;
  *)
    echo 'bus-tracker: say what this container should do: command: ["web"] or command: ["api"]' >&2
    exit 2
    ;;
esac
