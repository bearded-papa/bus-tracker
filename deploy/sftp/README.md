# Automatic train timetable by SFTP

Rail Data Marketplace (RDM) can push the daily timetable zip to an SFTP server. This sets up a small receiver for it. The tracker then installs and indexes the file by itself: every minute it looks in the inbox, waits until a file has stopped growing, installs it as the timetable file and builds the index, the same as an upload on Admin, Keys, Trains.

This receiver has been used end to end with RDM: the Add file destination form asks for a name, host name, port, folder path, **user name and password** (there is no key), Validate logs in, and RDM then delivers the zip to the folder. Everything in angle brackets below is yours to fill in.

## 1. Folder and compose
1. On the machine that runs the tracker, make a folder for the receiver, for example `bus-tracker-sftp/`, with a subfolder `inbox/` (`mkdir -p inbox && chown 1000:1000 inbox`).
2. Put `compose.sftp.yaml` there (rename it `compose.yaml` if you like), or, if you would rather not download anything, paste the same receiver block into your tracker's stack: it is written out in [Trains](../docs/trains.md#the-extra-container-the-sftp-receiver).
3. Choose a long random password with letters and digits only (no `:`), for example `head -c 200 /dev/urandom | tr -dc 'A-Za-z0-9' | head -c 32; echo`. Keep it in an environment variable called `SFTP_PASSWORD` (a stack variable, or an untracked `.env` file next to the compose file). Never commit it.
4. Give the tracker API the same `inbox` folder. In the API service of your tracker stack add:
   ```yaml
       environment:
         TRAIN_INBOX: /inbox
       volumes:
         - /path/to/bus-tracker-sftp/inbox:/inbox
   ```
   Redeploy the API, then start the receiver (`docker compose up -d`).

## 2. Let RDM reach it
RDM connects from the internet, so the receiver's port must be reachable from outside. Choose one:
- **Router or public machine:** forward `<public port, for example 2222>` to this machine (the compose file publishes it).
- **Behind carrier-grade NAT, with a VPS and Pangolin:** remove the `ports:` lines from the receiver, put it on the network your Pangolin connector shares, and add a **TCP** resource on `<public port>` with the target `bus-tracker-sftp` port `22`. Set its health check to TCP (an HTTP check marks it Unhealthy). On the VPS, publish `<public port>` on the Gerbil container, add a Traefik entry point `tcp-<public port>` with address `:<public port>/tcp`, restart, and open the port in the VPS firewall. A TCP resource has no domain: RDM connects to the VPS address and port.

Check from another machine: `ssh -p <public port> <user>@<address>` should answer `Permission denied`, and an empty password must be refused.

A password login on an open port gets probed by bots, so keep the password long and random (see Keeping it safe below). RDM says that behind a firewall you should contact them for the list of IP addresses they send from; if you get it, allow only those addresses to the port.

### Keeping it safe
A port open to the internet is found by scanners within hours. Lines like `Failed password for root` in the receiver's log are those scanners being refused, not a break-in: the image already forbids root login, shells and port forwarding, and the only account is `rdm`, locked into its own folder. What you can do:
1. **Use the extra limits (built into the compose file).** The `configs:` part at the bottom of `compose.sftp.yaml` writes a small start-up script into the receiver that adds them to the top of its sshd config, so there is no extra file to place: only the `rdm` user may log in (every other name is refused before a password is asked), 3 tries per connection, 20 seconds to log in, and a cap on half-open connections. Passwords stay on because RDM's form has no key option, so the long random password is what protects the login. It needs Docker Compose 2.23.1 or newer (a stack manager that is older will refuse the file: delete the `configs:` parts if so). Not tried against the real image by me: after redeploying, check that Validate in RDM still logs in, and that the limits took effect: in the container run `sshd -T | grep -iE "allowusers|maxauthtries|logingracetime|maxstartups"` (it should show rdm, 3, 20 and 5:50:20; the image's own defaults are 6, 120 and 10:30:100).
2. **Ask RDM for their source IP addresses and only allow those.** This is the strongest step. RDM's own text says to contact them for the list. Then limit the rule for this port (the Pangolin resource on the VPS, or the router or firewall rule) to those addresses. That rule is yours to change; nothing in this repository can.
3. **Know what the logs can and cannot tell you.** Behind a Pangolin TCP tunnel every attempt shows the proxy's address (for example `172.18.x.x`), not the scanner's, so CrowdSec or fail2ban inside the container cannot ban the real sources. Limits on the VPS side (step 2) are where banning can work.
4. **Switch it off between deliveries.** `docker compose stop` closes the door; `docker compose start` opens it. RDM only needs it when it delivers, so if you know the delivery time you can stop it the rest of the day. The tracker's every-minute inbox check keeps working with the receiver stopped, and the file is only picked up once it arrives. If RDM tries while it is stopped, that delivery fails, so only do this once you know the schedule.
5. **Rotate the password** (change `SFTP_PASSWORD`, redeploy, and update the destination in RDM) if the log ever shows a successful login you did not expect (`Accepted password for rdm` from an address that is not RDM's).

## 3. Add the destination in RDM
1. Sign in to RDM, then Manage, My file transfers, SFTP transfers, Add file destination.
2. Name: anything, for example "Bus tracker". Host name: `<your address>`. Port: `<public port>`. Folder path: `/upload`. User name: `rdm`. Password: the one from step 1.3.
3. Press Validate. Submit is only offered once the login works. Then press Submit.
4. Open your Timetable (Full Refresh, Daily) subscription, Data files tab, File transfers, and link it to the new destination. Link it again when a new version of the product is released.

RDM sends a small test text file first. The tracker sets it aside as `.rejected`; that is normal.

## 4. Check it
Admin, Keys, Trains shows the inbox folder, any file waiting in it, and when the last file arrived. "Check inbox now" looks straight away. A fresh file resets the "file is N days old" reminder and the index is rebuilt by itself.
