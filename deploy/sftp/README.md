# Automatic train timetable by SFTP

Rail Data Marketplace (RDM) can push the daily timetable zip to an SFTP server. This sets up a small receiver for it; the tracker then installs and indexes the file by itself (every minute it looks in the inbox, waits until a file has stopped growing, installs it as the timetable file and builds the index, the same as an upload on Admin, Keys, Trains).

**Unverified:** RDM's SFTP form asks only for a host name and a port, and the guide does not say how RDM logs in. Step 3 is where that shows up. If RDM turns out to use a password, change `command` in `compose.sftp.yaml` to `rdm:<password>:1000:1000` and give RDM that password.

## 1. Folder and compose
1. On the machine that runs the tracker, make a folder for the receiver, for example `bus-tracker-sftp/`, with a subfolder `inbox/` (`mkdir -p inbox && chown 1000:1000 inbox`).
2. Put `compose.sftp.yaml` there (rename it `compose.yaml` if you like).
3. Give the tracker API the same `inbox` folder. In the API service of your tracker stack add:
   ```yaml
       environment:
         TRAIN_INBOX: /inbox
       volumes:
         - /path/to/bus-tracker-sftp/inbox:/inbox
   ```
   Redeploy the API.

## 2. Let RDM reach it
RDM connects from the internet, so port 2222 (or the one you pick) must be reachable from outside: a router port forward to this machine, or a TCP route on your VPS. If the server sits behind a firewall, RDM support will send the list of IP addresses to allow (the guide says to contact them). Allow only those addresses if you can. Keep it key-only.

## 3. Add the destination in RDM
1. Sign in to RDM, then Manage, My file transfers, SFTP transfers, Add file destination.
2. Name it (for example "Bus tracker"), enter your public host name or address and the port, then press Validate.
3. If RDM shows or gives you a public key, save it as `rdm_key.pub` next to the compose file and start the receiver (`docker compose up -d`). If it asks for something else, tell the tracker's maintainer what it asks for.
4. Press Submit.
5. Open your Timetable (Full Refresh, Daily) subscription, Data files tab, File transfers, and link it to the new destination. Remember to link it again when a new version of the product is released.

## 4. Check it
Admin, Keys, Trains shows the inbox folder, any file waiting in it, and when the last file arrived. "Check inbox now" looks straight away. A fresh file resets the "file is N days old" reminder.
