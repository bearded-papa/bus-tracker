# The Bus tracker image: ONE image that does both jobs. Each container is told which job to do with its command:
#   command: ["web"]   nginx: the site files and the proxy to the API (needs to start as root; nginx then runs its workers as "nginx")
#   command: ["api"]   the Python API (deploy/api; standard library plus Apprise for Telegram, Pushover and email); run it as user 1000:1000 (user: "1000:1000" in the compose file)
# Build from the repository root:   docker build -f deploy/Dockerfile -t bus-tracker .
# The timetable files live in a shared volume: /site/data for the API, /usr/share/nginx/html/data for nginx.
FROM python:3.15-alpine
ENV PYTHONUNBUFFERED=1 DATA_DIR=/data TIMETABLE=/site/data/timetable.json PORT=8000 TZ=Europe/London
# /data (saved places, accounts, keys) and the two timetable folders are volumes; owning them here lets a new named volume start writable.
# nginx starts as root but the web container drops all capabilities except CHOWN, SETUID, SETGID and NET_BIND_SERVICE (no DAC_OVERRIDE), so root can only write
# where it owns the folder. Alpine's nginx package gives its log and temp folders to the nginx user, which made nginx fail with "Permission denied" there,
# so they are given to root first (nginx hands its worker temp folders to the nginx user itself), and only then are the log files pointed at the console.
RUN apk upgrade --no-cache \
 && apk add --no-cache tzdata nginx \
 && rm -f /etc/nginx/http.d/default.conf \
 && mkdir -p /data /site/data /usr/share/nginx/html/data /run/nginx \
 && chown 1000:1000 /data /site/data /usr/share/nginx/html/data \
 && chown -R root:root /var/lib/nginx /var/log/nginx /run/nginx \
 && find /var/lib/nginx /var/log/nginx /run/nginx -type d -exec chmod 755 {} + \
 && ln -sf /dev/stdout /var/log/nginx/access.log && ln -sf /dev/stderr /var/log/nginx/error.log
WORKDIR /app
# Apprise sends the Telegram, Pushover and email alerts (deploy/api/providers.py) and pywebpush sends web push (deploy/api/webpush.py); they are the API's only outside packages, and each is imported only when used.
COPY deploy/api/requirements.txt /tmp/requirements.txt
# Install the API's packages, then remove pip, setuptools and wheel: nothing at run time uses them. This also removes the copy of
# pkg_resources that pip carries inside itself (it is setuptools 70.3.0, which the image scan reports for CVE-2025-47273).
RUN pip install --no-cache-dir -r /tmp/requirements.txt && rm /tmp/requirements.txt \
 && pip uninstall -y pip setuptools wheel
COPY deploy/api/ /app/
COPY site/ /usr/share/nginx/html/
COPY deploy/default.conf.template /etc/nginx/http.d/default.conf
# Check the web server's settings while the image builds, so a bad one fails the build (and the pull request check) instead of crash-looping the container.
RUN nginx -t
COPY deploy/entrypoint.sh /entrypoint.sh
RUN chmod 755 /entrypoint.sh
# Which build this is; the GitHub workflow passes the version tag and commit, a hand build shows "dev". Shown on the Status page and the sign-in screen.
# The same label goes into version.json for the web side, so Status can tell when the two containers are from different builds.
ARG BUS_VERSION=dev
ARG BUS_COMMIT=
ENV BUS_VERSION=$BUS_VERSION BUS_COMMIT=$BUS_COMMIT
RUN v="$(printf %s "${BUS_VERSION:-dev}" | cut -c1-40)"; c="$(printf %s "$BUS_COMMIT" | cut -c1-7)"; \
    if [ -n "$c" ]; then v="$v · $c"; fi; \
    printf '{"image":"%s"}\n' "$v" > /usr/share/nginx/html/version.json
EXPOSE 80 8000
# No health check here: each service in the compose file has its own (the web one asks nginx, the API one asks /api/health).
ENTRYPOINT ["/entrypoint.sh"]
