// Run with:  node --test deploy/js-tests/plan-util.test.js   (also runs as part of the Python test suite when node is installed)
// Tests the small date helpers and constants in site/js/plan-util.js (stage 1 of splitting planner.js).
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'site', 'js', 'plan-util.js'), 'utf8');
const store = {};
const make = () => new Function('ukDay', 'localStorage', src + '\nreturn {dayDiff,ukToday,ukTomorrow,dayWord,dayKind,savedStart,POSTCODE_RE,MILE,nextBusFor};')(
  d => d.toISOString().slice(0, 10), { getItem: k => (k in store ? store[k] : null) });

test('dayDiff counts whole days', () => {
  const u = make();
  assert.equal(u.dayDiff('2026-12-10', '2026-12-08'), 2);
  assert.equal(u.dayDiff('2026-03-29', '2026-03-28'), 1);   // the clocks change that night: still one day
  assert.equal(u.dayDiff('2026-12-08', '2026-12-10'), -2);
});

test('dayKind and dayWord', () => {
  const u = make();
  assert.equal(u.dayKind('2026-12-13'), 'Sunday');
  assert.equal(u.dayKind('2026-12-12'), 'Saturday');
  assert.equal(u.dayKind('2026-12-10'), 'weekday');
  assert.match(u.dayWord('2026-12-10'), /^Thursday/);
});

test('tomorrow is a day after today', () => {
  const u = make();
  assert.equal(u.dayDiff(u.ukTomorrow(), u.ukToday()), 1);
});

test('savedStart reads the saved choice or null', () => {
  const u = make();
  assert.equal(u.savedStart(), null);
  store.jstart = 'stop';
  assert.equal(u.savedStart(), 'stop');
});

test('postcode pattern and mile', () => {
  const u = make();
  assert.ok(u.POSTCODE_RE.test('HD4 5AA')); assert.ok(u.POSTCODE_RE.test('hd4')); assert.ok(!u.POSTCODE_RE.test('Huddersfield'));
  assert.equal(u.MILE, 1609);
});

// stops: [code, lat, lon, name]. A (0) and B (1) are 1 km apart; C (2) is another stop of the place A, across the road; D (3) is far away.
const TT = {
  stops: [['a', 53.650, -1.780, 'Church'], ['b', 53.659, -1.780, 'Town'], ['c', 53.6501, -1.7801, 'Church'], ['d', 53.700, -1.700, 'Far']],
  trips: [
    ['10', 0, 0, 0, 0, [0, 3], [30000, 31000]],     // 08:20 from Church, goes to Far only
    ['20', 0, 0, 0, 0, [0, 1], [30600, 31200]],     // 08:30 from Church to Town
    ['20', 0, 0, 0, 0, [2, 1], [32400, 33000]],     // 09:00 from the other Church stop to Town
  ],
};
test('nextBusFor skips a bus that does not reach the destination', () => {
  const u = make();
  const r = u.nextBusFor(TT, { stop: 'a', to: 'b', route: '', time: 30000, follow: false }, 300, 0);
  assert.equal(r.r, '20'); assert.equal(r.ts, 30600); assert.equal(r.arr, 31200);
});
test('nextBusFor: a journey with a change follows the first bus of its line and ignores where it ends', () => {
  const u = make();
  const r = u.nextBusFor(TT, { stop: 'a', to: 'b', route: '10', time: 30000, follow: true }, 0, 0);
  assert.equal(r.r, '10'); assert.equal(r.ts, 30000);   // no walk, so the 08:20 is in time (it goes nowhere near Town)
});
test('nextBusFor boards at another stop of the same place, and waits out the walk', () => {
  const u = make();
  const r = u.nextBusFor(TT, { stop: 'a', to: 'b', route: '20', time: 31000, follow: false }, 300, 0);
  assert.equal(r.ts, 32400);   // the 08:30 has gone by the time you could walk there
});
test('nextBusFor gives null when no bus fits or a stop is unknown', () => {
  const u = make();
  assert.equal(u.nextBusFor(TT, { stop: 'd', to: 'a', route: '', time: 30000 }, 0, 0), null);
  assert.equal(u.nextBusFor(TT, { stop: 'zz', to: 'a', route: '', time: 30000 }, 0, 0), null);
  assert.equal(u.nextBusFor(TT, { stop: 'a', to: 'b', route: '', time: 60000 }, 0, 0), null);
});

test('pinPick: only inside a trip\'s time window, else the nearest stop', () => {
  const u = new Function('ukDay', 'localStorage', src + '\nreturn {pinPick};')(() => '', {}), d = (a, b, c, e) => Math.hypot(a - c, b - e) * 111000;
  const H = 3600, out = { key: 'a', route: 'a', end: 'out', lat: 53.64, lon: -1.78, when: 8 * H }, back = { key: 'a|b', route: 'a', end: 'back', lat: 53.70, lon: -1.70, when: 8 * H }, cands = [out, back];
  const atOut = { lat: 53.6401, lon: -1.7801 }, atBack = { lat: 53.7001, lon: -1.7001 };
  assert.equal(u.pinPick([], null, 0, d), null);
  assert.equal(u.pinPick([], atOut, 0, d).why, 'nearest');                    // no regular trips but located
  assert.equal(u.pinPick(cands, atOut, 7.5 * H, d).c.end, 'out');             // near the start, 30 min before the usual time
  assert.equal(u.pinPick(cands, atOut, 12 * H, d).why, 'nearest');            // near the start but hours later: not the right time
  assert.equal(u.pinPick(cands, atBack, 12 * H, d).c.end, 'back');            // near the far end 4 h after: the way home
  assert.equal(u.pinPick(cands, atBack, 8 * H, d).why, 'nearest');            // far end at leaving time: not yet
  assert.equal(u.pinPick(cands, { lat: 53.0, lon: -1.0 }, 7.5 * H, d).why, 'nearest');
  assert.equal(u.pinPick(cands, null, 7.5 * H, d).why, 'time');               // no location: by time of day
  assert.equal(u.pinPick(cands, null, 10 * H, d).c.end, 'back');
  assert.equal(u.pinPick(cands, null, 20 * H, d), null);                      // no location and outside the window: nothing
  assert.equal(u.pinPick([{ ...out, when: null }], atOut, 20 * H, d).why, 'near');   // a trip with no usual time always counts
});

test('pinPick: an arrive-by trip is anchored on its arrival time', () => {
  const u = new Function('ukDay', 'localStorage', src + '\nreturn {pinPick};')(() => '', {}), d = (a, b, c, e) => Math.hypot(a - c, b - e) * 111000, H = 3600;
  const out = { key: 'a', route: 'a', end: 'out', arrive: true, lat: 53.64, lon: -1.78, when: 7.5 * H }, back = { ...out, key: 'a|b', end: 'back', lat: 53.70, lon: -1.70 };
  const atOut = { lat: 53.6401, lon: -1.7801 };
  assert.equal(u.pinPick([out, back], atOut, 21.5 * H, d).why, 'nearest');   // 21:30 at home: not the time, so the nearest stop
  assert.equal(u.pinPick([out, back], atOut, 6.75 * H, d).c.end, 'out');     // 06:45, before the 07:30 arrival
  assert.equal(u.pinPick([out, back], atOut, 8 * H, d).why, 'nearest');      // after arriving
  assert.equal(u.pinPick([out, back], null, 21.5 * H, d), null);             // no location at night: no card
});

test('lbWarnState: wait, warn 45 minutes before, then gone', () => {
  const u = new Function('ukDay', 'localStorage', src + '\nreturn {lbWarnState};')(() => '', {}), M = 60000, L = 45 * M, leave = 1e12;
  assert.equal(u.lbWarnState(leave, leave - 60 * M, L), 'wait');
  assert.equal(u.lbWarnState(leave, leave - 45 * M, L), 'warn');
  assert.equal(u.lbWarnState(leave, leave + 5 * M, L), 'warn');
  assert.equal(u.lbWarnState(leave, leave + 11 * M, L), 'gone');
});

test('pauseKind: which Pause all alerts button a running pause belongs to', () => {
  const u = new Function('ukDay', 'localStorage', src + '\nreturn {pauseKind};')(() => '', {});
  const now = Date.parse('2026-12-13T21:50:00Z');                                   // 21:50 UK (GMT in December)
  assert.deepEqual(u.pauseKind(-1, now), { kind: 'forever' });
  assert.equal(u.pauseKind(Date.parse('2026-12-14T00:00:00Z') / 1000, now).kind, 'today');   // the next midnight
  assert.deepEqual(u.pauseKind(Date.parse('2026-12-14T06:30:00Z') / 1000, now), { kind: 'at', time: '06:30' });
  assert.deepEqual(u.pauseKind(Date.parse('2026-12-14T00:00:00Z') / 1000 + 86400, now), { kind: 'at', time: '00:00' });   // a midnight over a day away is a chosen time
  assert.equal(u.pauseKind(Date.parse('2026-07-14T23:00:00Z') / 1000, Date.parse('2026-07-14T10:00:00Z')).kind, 'today');   // British Summer Time midnight is 23:00 UTC
});
