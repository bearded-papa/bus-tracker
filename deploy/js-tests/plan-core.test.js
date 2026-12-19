// Run with:  node --test deploy/js-tests/plan-core.test.js   (also runs as part of the Python test suite when node is installed)
// Tests the journey search (site/js/plan-core.js) with a tiny made-up timetable: three stops in a line, a bus from stop 0 to 1 and another from 1 to 2.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'site', 'js', 'plan-core.js'), 'utf8');
const { pcDist, pcSearch, pcTripsAt, pcRepeatStart } = new Function(src + '\nreturn {pcDist,pcSearch,pcTripsAt,pcRepeatStart};')();

function world() {
  // stops are [name, lat, lon]; a trip is [line, ..., ..., ..., ..., stopNumbers, secondsPastMidnight]
  const stops = [['A', 53.650, -1.780], ['B', 53.660, -1.780], ['C', 53.670, -1.780]];
  const trips = [
    ['1', 0, 0, 0, 0, [0, 1], [3600, 4200]],
    ['2', 0, 0, 0, 0, [1, 2], [4500, 5000]],
  ];
  const tripsAt = new Map([[0, [0]], [1, [0, 1]], [2, [1]]]);
  const stopGrid = new Map();
  stops.forEach((s, i) => { const k = Math.floor(s[1] * 100) + ',' + Math.floor(s[2] * 100); (stopGrid.get(k) || stopGrid.set(k, []).get(k)).push(i); });
  return { TT: { stops, trips }, tripsAt, stopGrid, WALKSPD: 1.25, WALKMAX: 400, maxWait: 3600 };
}
const req = (to) => ({ FL: [{ i: 0, d: 0 }], TL: [{ i: to, d: 0 }], T: 3000, later: false, arr: false, nowS: 3000 });

test('distance is about 1.1 km per 0.01 degree of latitude', () => {
  const d = pcDist(53.65, -1.78, 53.66, -1.78);
  assert.ok(d > 1100 && d < 1120, 'got ' + d);
});

test('finds the direct bus', () => {
  const r = pcSearch(world(), req(1));
  assert.ok(r.items.some(x => x.k === 0 && x.ti === 0), JSON.stringify(r.items));
});

test('finds a one-change journey when there is no direct bus', () => {
  const r = pcSearch(world(), req(2));
  assert.ok(r.items.some(x => x.k === 1 && x.rti === 0 && x.oti === 1), JSON.stringify(r.items));
  assert.ok(!r.items.some(x => x.k === 0));
});

test('nothing is found for a bus that has already left', () => {
  const r = pcSearch(world(), { ...req(1), T: 9000, nowS: 9000 });
  assert.strictEqual(r.items.length, 0);
});

test('arriving earlier sorts first', () => {
  const r = pcSearch(world(), req(1));
  const sorted = r.items.slice().sort((a, b) => a.sc - b.sc);
  assert.strictEqual(sorted[0].sc, r.items[0].sc);
});

test('pcTripsAt gives the same lists as a Map of arrays', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const nStops = 200, trips = [];
  for (let t = 0; t < 500; t++) { const n = Math.floor(rnd() * 12); const idx = []; for (let k = 0; k < n; k++) idx.push(Math.floor(rnd() * nStops)); if (t % 50 === 0) idx.push(idx[0] ?? 3, idx[0] ?? 3); trips.push(['1', 0, 0, 0, 0, idx, idx.map(() => 0)]); }
  const m = new Map(); trips.forEach((tr, ti) => { for (const si of tr[5]) { if (!m.has(si)) m.set(si, []); m.get(si).push(ti); } });
  const ta = pcTripsAt(trips, nStops);
  for (let si = 0; si < nStops; si++) assert.deepStrictEqual(Array.from(ta.get(si) || []), m.get(si) || [], 'stop ' + si);
  assert.strictEqual(ta.get(-1), undefined); assert.strictEqual(ta.get(nStops), undefined); assert.strictEqual(ta.get(undefined), undefined);
  assert.deepStrictEqual(Array.from(pcTripsAt([], 3).get(1) || []), []);
});

test('a saved repeat starts from the stop its alert uses, on any device', () => {
  const stops = [['S1', 53.6, -1.8, 'Ashbrow Road'], ['S2', 53.6, -1.8, 'Fartown Bar']];
  const rules = [{ id: 'a', jid: 'other', stop: 'S1' }, { id: 'b', jid: 'rep1', stop: 'S2' }];
  assert.strictEqual(pcRepeatStart(rules, 'rep1', stops), 1);
  assert.strictEqual(pcRepeatStart(rules, 'nope', stops), -1);
  assert.strictEqual(pcRepeatStart([], 'rep1', stops), -1);
  assert.strictEqual(pcRepeatStart(null, 'rep1', stops), -1);
  assert.strictEqual(pcRepeatStart([{ jid: 'rep1', stop: 'GONE' }], 'rep1', stops), -1);   // the stop is not in this timetable
});
