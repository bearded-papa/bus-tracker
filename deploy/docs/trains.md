# Trains (optional)

Everything here is optional; without it the app is a bus-only tracker. There are three levels, and you can stop at any of them.

| Level | You get | You need | Extra container? |
|---|---|---|---|
| 1. Live trains | A train marker at stations with the next trains, platforms and delays, and bus-then-train journeys for the next couple of hours | A free Rail Data Marketplace (RDM) account and three keys | No |
| 2. Timetable file, by hand | Train plans for tomorrow or later in the day | The daily timetable zip, uploaded by you | No |
| 3. Timetable file, automatic | The same, with the zip arriving by itself every day | An SFTP receiver reachable from the internet | **Yes, a fourth container** |

## Level 1: live trains

1. Register for free at [raildata.org.uk](https://raildata.org.uk/) (Rail Data Marketplace).
2. Subscribe to three products: the **Live Departure Board**, the **Live Arrival Board** and **Service Details**. Each gives its own consumer key. Use the latest version RDM offers.
3. In the app open Admin, Keys, Trains and paste each key into its own box. Press **Test** on each, then **Check trains data**. A line such as "3 next trains from ..." means it works.
4. Zoom in on the map: stations in your installed areas show a train marker. Pick a station as a destination in the planner to get bus-then-train journeys.

The keys can also be set as `RAIL_LDB_KEY`, `RAIL_ARR_KEY` and `RAIL_SVC_KEY` on the API container. They are never sent to the browser.

## Level 2: the timetable file, by hand

Plans for tomorrow, or more than a few hours ahead, use RDM's "Timetable - Full Refresh - Daily" zip (a CIF file, about 80 MB). Subscribe to that product, download the zip from RDM, and upload it under Admin, Keys, Trains. The server builds an index of the trains that call at stations in your map areas (a minute or so).

When the file is 14 days old admins get a card on opening the app (with links to the RDM subscriptions and the upload page, or "Remind me tomorrow") and a weekly notification. At 30 days everyone gets a card suggesting they check National Rail for changes and cancellations.

## Level 3: automatic delivery by SFTP

RDM can push the zip to an SFTP server each day. That needs the small receiver described below, an inbox folder the server watches every minute, and a port reachable from the internet. Set `TRAIN_INBOX` on the API container to the shared folder (default: `trains/inbox` inside the data folder). The receiver's password is a stack variable (`SFTP_PASSWORD`); never put it in the repository.

## The extra container: the SFTP receiver

The main compose file in the [README](../../README.md#quick-start) starts three containers. Automatic delivery of the timetable file needs a **fourth**: a small SFTP receiver. Everything else on this page works without it (you can upload the zip yourself under Admin, Keys, Trains).

Add these to the **same stack**:

1. **Make the shared folder** on the machine, for example `bus-tracker-sftp/inbox`, and give it to user 1000 (`mkdir -p inbox && chown 1000:1000 inbox`).
2. **Add a stack variable** called `SFTP_PASSWORD`: a long random password of letters and digits only (no `:`). Never put it in the file.
3. **Add the receiver** under `services:` in your compose file:

```yaml
  # 4. OPTIONAL, only for trains: a small SFTP receiver. Rail Data Marketplace logs in here once a day and drops the timetable zip into one folder.
  #    The server (container 3) reads the same folder, so nothing is uploaded by hand. Skip this container if you upload the file by hand instead.
  bus-tracker-sftp:
    image: atmoz/sftp:latest          # for a settled install, pin this to a version tag you have tested
    container_name: bus-tracker-sftp
    restart: unless-stopped
    ports:
      - "2222:22"                     # the port RDM connects to (forward it from your router)
    command: "rdm:${SFTP_PASSWORD:?set SFTP_PASSWORD}:1000:1000"   # user rdm; the password comes from a stack variable, never from this file
    configs:
      - source: sshd_limits           # tightens who may log in (script below)
        target: /etc/sftp.d/limits.sh
        mode: 0755
    volumes:
      - /path/to/bus-tracker-sftp/inbox:/home/rdm/upload   # the shared folder (make it first: mkdir -p inbox && chown 1000:1000 inbox)
```

4. **Add the limits script** at the bottom of the file, next to `volumes:`:

```yaml
configs:
  sshd_limits:
    content: |
      #!/bin/sh
      # Puts the extra limits at the TOP of sshd_config (below the file's "Match" block they would not apply, and two of them are not allowed there).
      # Safe to run again on a restart, and only used if sshd accepts the result.
      grep -q '^MaxStartups 5:50:20' /etc/ssh/sshd_config && exit 0
      { printf 'AllowUsers rdm\nPermitEmptyPasswords no\nMaxAuthTries 3\nLoginGraceTime 20\nMaxStartups 5:50:20\n'; cat /etc/ssh/sshd_config; } > /tmp/sshd_config.new
      if sshd -t -f /tmp/sshd_config.new; then cat /tmp/sshd_config.new > /etc/ssh/sshd_config; fi
```

5. **Give the server the same folder.** Under `bus-tracker-api` add `TRAIN_INBOX: /inbox` to `environment:` and `- /path/to/bus-tracker-sftp/inbox:/inbox` to `volumes:`, then redeploy.
6. **Let RDM reach it and add the destination in RDM.** The step-by-step (router or tunnel, keeping it safe, the RDM form) is in [`deploy/sftp/README.md`](../sftp/README.md), from "2. Let RDM reach it".

The receiver is the one container with a port open to the internet, so read "Keeping it safe" in that guide before you open the port. The stack above has not been run from a fresh paste; the receiver itself has been used end to end with RDM.

Train times from the timetable file are scheduled times, not live ones; compare them with a live board.

[Back to the README](../../README.md)
