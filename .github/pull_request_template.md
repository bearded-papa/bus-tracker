## What and why

## What I tested, and on what

<!-- Say which device or browser and whether it was the real timetable. Anything not tried on a real phone or real data is "unverified", and that is fine to say. -->

## Checklist

- [ ] `python3 -B -m unittest discover -s deploy/api/tests` and `node --test deploy/js-tests/*.test.js` pass
- [ ] New What's new entry in `site/whatsnew.json` and `CACHE` bumped in `site/sw.js` (for changes to `site/` or the API)
- [ ] Checked in dark and light, at phone width (393 px) and on a wide screen (for screen changes)
- [ ] No keys, tokens or passwords committed
