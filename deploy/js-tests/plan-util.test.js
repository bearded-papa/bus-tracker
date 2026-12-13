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

test('pinPick: near a regular trip end, else by time of day', () => {
  const u = new Function('ukDay', 'localStorage', src + '\nreturn {pinPick};')(() => '', {}), d = (a, b, c, e) => Math.hypot(a - c, b - e) * 111000;
  const H = 3600, cands = [
    { key: 'a', route: 'a', end: 'out', lat: 53.64, lon: -1.78, when: 8 * H }, { key: 'a|b', route: 'a', end: 'back', lat: 53.70, lon: -1.70, when: null }];
  assert.equal(u.pinPick([], null, 0, d), null);
  assert.equal(u.pinPick(cands, { lat: 53.7001, lon: -1.7001 }, 8 * H, d).c.end, 'back');   // near the far end beats the clock
  assert.equal(u.pinPick(cands, { lat: 53.0, lon: -1.0 }, 7.5 * H, d).why, 'nearest');      // located but far from both: nearest stop
  assert.equal(u.pinPick([], { lat: 53.0, lon: -1.0 }, 0, d).why, 'nearest');               // no regular trips but located
  assert.equal(u.pinPick(cands, null, 7.5 * H, d).why, 'time');
  assert.equal(u.pinPick(cands, null, 17 * H, d).c.end, 'back');                            // hours after the usual leave time: the way back
  assert.equal(u.pinPick(cands, null, 3 * H, d).c.end, 'out');                              // small hours: next outward trip
});
