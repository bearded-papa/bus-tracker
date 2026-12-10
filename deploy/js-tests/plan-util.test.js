// Run with:  node --test deploy/js-tests/plan-util.test.js   (also runs as part of the Python test suite when node is installed)
// Tests the small date helpers and constants in site/js/plan-util.js (stage 1 of splitting planner.js).
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'site', 'js', 'plan-util.js'), 'utf8');
const store = {};
const make = () => new Function('ukDay', 'localStorage', src + '\nreturn {dayDiff,ukToday,ukTomorrow,dayWord,dayKind,savedStart,POSTCODE_RE,MILE};')(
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
