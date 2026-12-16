// Run with:  node --test deploy/js-tests/onbus.test.js
// Tests the pure part of site/js/onbus.js ("Are you on this bus?"): when you count as moving like a bus, which live buses could be yours, and the quiet/never switches.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'site', 'js', 'onbus.js'), 'utf8');
const rad = d => d * Math.PI / 180;
const distM = (a, b, c, d) => { const x = rad(c - a), y = rad(d - b), q = Math.sin(x / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(y / 2) ** 2; return 12742000 * Math.asin(Math.sqrt(q)) };
const bearingTo = (a, b, c, d) => { const y = Math.sin(rad(d - b)) * Math.cos(rad(c)), x = Math.cos(rad(a)) * Math.sin(rad(c)) - Math.sin(rad(a)) * Math.cos(rad(c)) * Math.cos(rad(d - b)); return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360 };
const store = {};
const ls = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v) }, removeItem: k => { delete store[k] } };
const u = new Function('distM', 'bearingTo', 'localStorage', src + '\nreturn {OB,obMotion,obMatch,obStreak,obPrefs,obEnabled,obQuietNow,obSetEnabled,obQuietFor};')(distM, bearingTo, ls);

const LAT = 53.645, M = 1 / 111195;   // one metre north, in degrees of latitude
const NOW = 1_000_000;
// fixes every 5 s heading due north at `mps` metres per second, ending at NOW
const run = (mps, n = 5, extra = {}) => Array.from({ length: n }, (_, i) => Object.assign({ lat: LAT + (i - n + 1) * 5 * mps * M, lon: -1.78, t: NOW - (n - 1 - i) * 5000, acc: 15 }, extra));
const bus = (id, dLat, extra = {}) => Object.assign({ id, line: '363', dest: 'Huddersfield', lat: LAT + dLat * M, lon: -1.78, brg: 0, sp: 8, age: 10000 }, extra);

test('moving at bus speed is recognised, with its heading', () => {
  const m = u.obMotion(run(8), NOW);
  assert.ok(Math.abs(m.speed - 8) < 0.2); assert.ok(m.heading < 2 || m.heading > 358);
});

test('walking, standing and too little data are not bus speed', () => {
  assert.ok(u.obMotion(run(1.4), NOW).speed < u.OB.speed);   // walking: recognised but too slow
  assert.equal(u.obMotion(run(0), NOW), null);                // standing still
  assert.equal(u.obMotion(run(8, 2), NOW), null);             // two fixes
  assert.equal(u.obMotion(run(8, 5, { acc: 300 }), NOW), null);   // poor accuracy
  assert.equal(u.obMotion(run(8), NOW + 60000), null);        // the last fix is a minute old
});

test('the device speed is used when it gives one', () => {
  const m = u.obMotion(run(8, 5, { spd: 11 }), NOW); assert.equal(Math.round(m.speed), 11);
});

test('a bus beside you, going your way, is offered; one far off or going the other way is not', () => {
  const fx = run(8);
  assert.deepEqual(u.obMatch(fx, [bus('a', 10)], NOW).map(b => b.id), ['a']);
  assert.deepEqual(u.obMatch(fx, [bus('far', 200)], NOW), []);
  assert.deepEqual(u.obMatch(fx, [bus('opposite', 10, { brg: 180 })], NOW), []);
  assert.deepEqual(u.obMatch(fx, [bus('still', 10, { sp: 0.2 })], NOW), []);
  assert.deepEqual(u.obMatch(fx, [bus('old', 10, { age: 200000 })], NOW), []);
  assert.deepEqual(u.obMatch(fx, [bus('noheading', 10, { brg: null })], NOW).map(b => b.id), ['noheading']);
});

test('walking past a bus, or driving at the same speed in another place, does not ask', () => {
  assert.deepEqual(u.obMatch(run(1.4), [bus('a', 5)], NOW), []);
  assert.deepEqual(u.obMatch(run(8), [], NOW), []);
});

test('at most the two nearest buses are offered, nearest first', () => {
  const r = u.obMatch(run(8), [bus('c', 30), bus('a', 5), bus('b', 15)], NOW);
  assert.deepEqual(r.map(b => b.id), ['a', 'b']);
});

test('a bus must match fix after fix; one that only passes starts again', () => {
  let s = new Map();
  s = u.obStreak(s, [{ id: 'a' }]); s = u.obStreak(s, [{ id: 'a' }]); assert.equal(s.get('a'), 2);
  s = u.obStreak(s, []); assert.equal(s.get('a'), undefined);
  s = u.obStreak(s, [{ id: 'a' }, { id: 'b' }]); assert.equal(s.get('a'), 1);
});

test('"No" is quiet for an hour, and "Don\'t ask again" switches it off until turned on', () => {
  assert.equal(u.obEnabled(), true); assert.equal(u.obQuietNow(NOW), false);
  u.obQuietFor(NOW); assert.equal(u.obQuietNow(NOW + 3599000), true); assert.equal(u.obQuietNow(NOW + 3601000), false);
  u.obSetEnabled(false); assert.equal(u.obEnabled(), false); u.obSetEnabled(true); assert.equal(u.obEnabled(), true);
});
