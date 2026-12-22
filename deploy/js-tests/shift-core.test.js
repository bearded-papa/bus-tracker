// Run with:  node --test deploy/js-tests/shift-core.test.js
// Tests the work-shift rota logic (site/js/shift-core.js) on a tiny made-up timetable.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const rd = f => fs.readFileSync(path.join(__dirname, '..', '..', 'site', 'js', f), 'utf8');
const { shSecs, shAdd, shKind, shReady, shCheck, shVerdict } = new Function(rd('plan-core.js') + '\n' + rd('shift-core.js') + '\nreturn {shSecs,shAdd,shKind,shReady,shCheck,shVerdict};')();

const rota = (o) => Object.assign({ anchor: '2026-12-14', pattern: ['7', '7', '-', '8', '8', '-', '-', '-', '-', '7', '7', '8', '-', '-'], types: { '7': { start: '07:00', finish: '15:00' }, '8': { start: '08:00', finish: '16:00' } },
  home: { name: 'h', lat: 1, lon: 1 }, work: { name: 'w', lat: 2, lon: 2 }, swaps: {} }, o || {});

test('times and dates', () => {
  assert.equal(shSecs('07:30'), 27000); assert.equal(shSecs(''), null); assert.equal(shSecs('7:30'), null);
  assert.equal(shAdd('2026-12-31', 1), '2027-01-01'); assert.equal(shAdd('2026-03-28', 1), '2026-03-29');
});

test('the fortnight repeats from the anchor Monday, and a swap wins for its date only', () => {
  const r = rota();
  assert.equal(shKind(r, '2026-12-14'), '7'); assert.equal(shKind(r, '2026-12-16'), '-'); assert.equal(shKind(r, '2026-12-17'), '8');
  assert.equal(shKind(r, '2026-12-23'), '7');        // week 2, Wednesday... index 9
  assert.equal(shKind(r, '2026-12-28'), '7');        // back to week 1
  assert.equal(shKind(r, '2026-12-07'), '-');        // before the anchor still works (index 7)
  assert.equal(shKind(rota({ swaps: { '2026-12-14': '-' } }), '2026-12-14'), '-');
  assert.equal(shKind(null, '2026-12-14'), null);
});

test('ready only with both places and the times of the shifts used', () => {
  assert.ok(shReady(rota()));
  assert.ok(!shReady(rota({ home: null })));
  assert.ok(!shReady(rota({ types: { '7': { start: '', finish: '' }, '8': { start: '08:00', finish: '16:00' } } })));
  assert.ok(shReady(rota({ pattern: new Array(14).fill('8'), types: { '7': { start: '', finish: '' }, '8': { start: '08:00', finish: '16:00' } } })));   // no 7 am shifts: its times may stay empty
});

function world(trips) {
  const stops = [['H', 1, 1], ['W', 2, 2]];
  const tripsAt = new Map([[0, []], [1, []]]);
  trips.forEach((t, i) => t[5].forEach(s => tripsAt.get(s).push(i)));
  return { TT: { stops, trips }, tripsAt, WALKSPD: 1.25, WALKMAX: 400 };
}
const bus = (a, b) => ['1', 0, 0, 0, 0, [0, 1], [a, b]];
const H = [{ i: 0, d: 125 }], W = [{ i: 1, d: 0 }];     // 100 s walk at home

test('finds the latest bus in, the safe one before it, and the first bus home', () => {
  const ctx = world([bus(5 * 3600 + 1800, 6 * 3600), bus(6 * 3600, 6 * 3600 + 1800), bus(6 * 3600 + 1800, 6 * 3600 + 3000), bus(7 * 3600 + 600, 7 * 3600 + 1200), bus(15 * 3600 + 1200, 15 * 3600 + 2400), bus(15 * 3600 + 3000, 16 * 3600)]);
  const w = ctx.TT.trips;
  // work has no home-bound trips: make the way back with a reverse trip
  w.push(['1', 0, 0, 0, 0, [1, 0], [15 * 3600 + 600, 15 * 3600 + 1500]]); ctx.tripsAt.get(1).push(w.length - 1); ctx.tripsAt.get(0).push(w.length - 1);
  const c = shCheck(ctx, H, W, 7 * 3600, 15 * 3600);
  assert.equal(c.in.n, 3);                                    // the 07:10 bus arrives too late
  assert.equal(c.in.leave, 6 * 3600 + 1800 - 100); assert.equal(c.in.arrive, 6 * 3600 + 3000);
  assert.equal(c.in.safe, 6 * 3600 - 100); assert.equal(c.in.safeArrive, 6 * 3600 + 1800);                    // if the 06:30 doesn't turn up, the 06:00 still gets in
  assert.equal(c.in.spare, 7 * 3600 - (6 * 3600 + 3000));
  assert.equal(c.home.n, 1); assert.equal(c.home.arrive, 15 * 3600 + 1500 + 100);
  assert.equal(shVerdict(c).state, 'ok'); assert.ok(shVerdict(c).thinHome);
});

test('no bus in time, or none home, is a lift; no data is unchecked, never fine', () => {
  const ctx = world([bus(8 * 3600, 8 * 3600 + 600)]);
  const c = shCheck(ctx, H, W, 7 * 3600, 15 * 3600);
  assert.equal(c.in.n, 0); assert.equal(c.home.n, 0);
  assert.deepEqual([shVerdict(c).state, shVerdict(c).noIn, shVerdict(c).noHome], ['lift', true, true]);
  assert.equal(shVerdict(null).state, 'unchecked');
});
