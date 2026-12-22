# Bus Tracker widget (Android)

A small Android app with one home screen widget: when to leave for your next saved journey. It has no libraries and asks for nothing but internet access and on-time alarms.

- **What it shows** is decided by the server (`GET /api/widget`, `deploy/api/widget.py`), so the wording and timing can change without a new app.
- **Its key** can only read that one address. It is made in Settings, Notifications, Home screen widget, and turned off there.
- **How fresh it is:** it asks every 5 minutes from an hour before you need to leave until the bus goes, and every 15 minutes otherwise. Its alarms never wake the phone, so a check that comes due while the screen is off runs when the screen comes on. Battery saving can delay it. The time in the corner says when it last heard; tap it to ask again.
- **It does not replace the alerts.** Keep those on.

`build.sh` builds it and explains what it needs. Raise both numbers in `version` for every new build. Updates must be signed with the same keystore, which is not in this repository.
