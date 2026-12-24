# Trains (optional)

Everything here is optional; without it the app is a bus-only tracker.

- **Live trains.** Admin, Keys, Trains takes three free Rail Data Marketplace (RDM) keys (live departures, arrivals, service details). Stations then show a marker with the next trains, platforms and delays.
- **Timetable file.** Plans for tomorrow, or more than a few hours ahead, use RDM's "Timetable - Full Refresh - Daily" zip (a CIF file, about 80 MB). Upload it under Admin, Keys, Trains, or have RDM send it by itself. The server builds an index of the trains that call at stations in your map areas (a minute or so).
- **Automatic delivery.** RDM can push the zip to an SFTP server. A small receiver, an inbox folder the API watches every minute and the step-by-step setup (including a tunnel option for connections behind carrier-grade NAT) are in [`deploy/sftp/`](../sftp/README.md). Set `TRAIN_INBOX` on the API container to the shared folder (default: `trains/inbox` inside the data folder). The receiver's password is a stack variable (`SFTP_PASSWORD`); never put it in the repository.
- **Old-file reminders.** When the file is 14 days old admins get a card on opening the app (links to the RDM subscriptions and the upload page, or "Remind me tomorrow") and a weekly notification. At 30 days everyone gets a card suggesting they check National Rail for changes and cancellations.

Train times from the timetable file are scheduled times, not live ones; compare them with a live board.

[Back to the README](../../README.md)
