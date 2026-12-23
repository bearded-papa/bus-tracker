// Run with:  node --test deploy/js-tests/plan-util.test.js   (also runs as part of the Python test suite when node is installed)
// Tests the small date helpers and constants in site/js/plan-util.js (stage 1 of splitting planner.js).
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'site', 'js', 'plan-util.js'), 'utf8');
const store = {};
const make = () => new Function('ukDay', 'localStorage', src + '\nreturn {dayDiff,ukToday,ukTomorrow,dayWord,dayKind,savedStart,POSTCODE_RE,MILE,nextBusFor,gmhTimes};')(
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

test('pinPartner: the stop across the road', () => {
  const u = new Function('ukDay', 'localStorage', src + '\nreturn {pinPartner};')(() => '', {}), d = (a, b, c, e) => Math.hypot(a - c, b - e) * 111000;
  const stops = [['a', 53.6450, -1.7800, 'Leeds Road'], ['b', 53.6452, -1.7803, ' leeds  road '], ['c', 53.6451, -1.7801, 'Leeds Road'], ['d', 53.6450, -1.7500, 'Leeds Road'], ['e', 53.6453, -1.7802, 'Other Street']];
  const brg = { 0: 40, 1: 220, 2: 45, 3: 220, 4: 220 };
  assert.equal(u.pinPartner(stops, 0, i => brg[i], d), 1);          // same name (case and spaces ignored), opposite way; the same-way stop 'c' is skipped
  assert.equal(u.pinPartner(stops, 1, i => brg[i], d), 2);          // from the other side both 'a' and 'c' face the other way: the nearer one wins
  assert.equal(u.pinPartner(stops, 3, i => brg[i], d), -1);         // the only same-named stop opposite is far away
  assert.equal(u.pinPartner(stops, 0, i => (i === 1 ? null : brg[i]), d), 4);   // a partner with no known direction is not used (the other-named stop facing the other way is)
  assert.equal(u.pinPartner(stops, 0, i => (i === 0 ? null : brg[i]), d), -1);   // nor when this stop's own direction is unknown
  assert.equal(u.pinPartner(stops.slice(0, 1), 0, i => brg[i], d), -1);
  assert.equal(u.pinPartner(stops, 0, i => ({ 0: 40, 1: 110, 2: 45, 3: 220, 4: 220 })[i], d), 1);   // a bending road: 70° apart still counts
  assert.equal(u.pinPartner(stops, 0, i => ({ 0: 40, 1: 80, 2: 45, 3: 220, 4: 45 })[i], d), -1);   // 40° apart is the same way
  assert.equal(u.pinPartner(stops, 4, i => brg[i], d), 2);          // a different name can pair: the nearest stop facing the other way (c, 45 vs 220)
  const diff = [['a', 53.6450, -1.7800, 'Longroyd Bridge'], ['b', 53.6454, -1.7802, 'Longroyd Lane'], ['c', 53.6450, -1.7700, 'Longroyd Lane'], ['d', 53.6452, -1.7801, 'Other Road']];
  const bd = { 0: 40, 1: 220, 2: 220, 3: 45 };
  assert.equal(u.pinPartner(diff, 0, i => bd[i], d), 1);            // differently named sides pair (about 45 m apart, opposite way)
  assert.equal(u.pinPartner(diff, 1, i => bd[i], d), 3);            // nearest opposite-facing stop wins, a same-way stop is skipped
});

test('pinSide: the stop on your side of the road, not just the nearest', () => {
  const u = new Function('ukDay', 'localStorage', src + '\nreturn {pinSide};')(() => '', {});
  // A road running north to south. Stop A (heading north, at the left kerb) is on the west side, stop B (heading south) on the east side.
  const A = { lat: 53.6500, lon: -1.78010 }, B = { lat: 53.6504, lon: -1.77990 };   // B is further along the road
  assert.equal(u.pinSide(A, B, { lat: 53.6502, lon: -1.78030 }, 0), 'a');   // standing on the west side: A is yours
  assert.equal(u.pinSide(A, B, { lat: 53.6502, lon: -1.77970 }, 0), 'b');   // standing on the east side: B is yours
  // On the east side but nearer to A (A is about 33 m away, B is 36 m away): distance alone would pick the wrong one.
  const me = { lat: 53.65005, lon: -1.77985 };
  assert.equal(u.pinSide(A, B, me, 0), 'b');
  assert.equal(u.pinSide(A, B, { lat: 53.6502, lon: -1.78000 }, 0), null);   // on the middle line: no claim
  assert.equal(u.pinSide(A, B, me, null), null);                              // no direction known: no claim
  assert.equal(u.pinSide(B, A, me, 180), 'a');                               // same road described from B's side: first argument is now B, and east is B's left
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

test('pinPick: the shortest street walk wins, and the other direction can be up the road', () => {
  const u = new Function('ukDay', 'localStorage', src + '\nreturn {pinPick};')(() => '', {}), d = (a, b, c, e) => Math.hypot(a - c, b - e) * 111000;
  const at = (si, lat, name, b, cost) => ({ si, lat, lon: -1.78, name, b, cost });
  // 'near' is closest in a straight line (60 m) but across a railway: 520 m on foot. 'real' is 200 m away by street.
  const near = at(0, 53.6450, 'Paddock Brow', 40, 520), real = at(1, 53.6459, 'George Street', 40, 200), opp = at(2, 53.6462, 'George Street', 220, 230);
  let r = u.pinPick([near, real, opp], d);
  assert.equal(r.a.si, 1);                 // chosen by street walk, not straight line
  assert.equal(r.p.si, 2);                 // the stop for the other direction, 33 m up the road
  assert.ok(Math.abs(r.apart - 33) < 2);
  // a partner further up the road (about 190 m) still counts, which the old 100 m limit missed
  r = u.pinPick([at(0, 53.6450, 'A', 40, 100), at(1, 53.6467, 'B', 220, 300)], d);
  assert.equal(r.p.si, 1);
  // too far apart (over 250 m), or facing the same way, or no known direction: no partner, but the card still shows
  assert.equal(u.pinPick([at(0, 53.6450, 'A', 40, 100), at(1, 53.6480, 'B', 220, 300)], d).p, null);
  assert.equal(u.pinPick([at(0, 53.6450, 'A', 40, 100), at(1, 53.6452, 'B', 50, 120)], d).p, null);
  assert.equal(u.pinPick([at(0, 53.6450, 'A', null, 100), at(1, 53.6452, 'B', 220, 120)], d).p, null);
  // nothing within the walking limit: no card
  assert.equal(u.pinPick([at(0, 53.6450, 'A', 40, 900)], d), null);
  assert.equal(u.pinPick([], d), null);
  // the same name wins a near tie
  r = u.pinPick([at(0, 53.6450, 'Main St', 40, 100), at(1, 53.6452, 'Side Rd', 220, 150), at(2, 53.6453, 'Main St', 220, 170)], d);
  assert.equal(r.p.si, 2);
});

test('gmhTimes uses live lateness when known and the timetable otherwise', () => {
  const u = make();
  const a = u.gmhTimes(63720, 66000, 180, 120, 63300);   // 17:42 bus, 2 min late, 3 min walk, now 17:35
  assert.deepEqual([a.live, a.late, a.bus, a.leave, a.leaveIn, a.home], [true, 2, 63840, 63660, 6, 66120]);
  const b = u.gmhTimes(63720, 66000, 180, null, 63300);
  assert.deepEqual([b.live, b.late, b.bus, b.home], [false, 0, 63720, 66000]);
  assert.equal(u.gmhTimes(63720, 66000, 180, 0, 63700).leaveIn, 0);   // already past leaving time: never negative
});
