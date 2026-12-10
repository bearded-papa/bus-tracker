// Run with:  node --test deploy/js-tests/plan-core.test.js   (also runs as part of the Python test suite when node is installed)
// Tests the journey search (site/js/plan-core.js) with a tiny made-up timetable: three stops in a line, a bus from stop 0 to 1 and another from 1 to 2.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'site', 'js', 'plan-core.js'), 'utf8');
const { pcDist, pcSearch } = new Function(src + '\nreturn {pcDist,pcSearch};')();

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
