// Run with:  node --test deploy/js-tests/plan-walk.test.js   (also runs as part of the Python test suite when node is installed)
// Tests walkRoute in site/js/plan-walk.js with a fake fetch: it caches answers and backs off after a 501 or 429.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'site', 'js', 'plan-walk.js'), 'utf8');
function make(responses) {
  const calls = [], errs = [];
  const fetch = async url => { calls.push(url); const r = responses.shift(); return { status: r.status, ok: r.status === 200, json: async () => r.body }; };
  const f = new Function('API', 'fetch', 'logErr', src + '\nreturn {walkRoute,WALKC,state:()=>walkOff};')(true, fetch, (k, m) => errs.push(k + ':' + m));
  return { ...f, calls, errs };
}
const A = [53.65, -1.78], B = [53.66, -1.77], ok = { status: 200, body: { line: [[1, 2], [3, 4]], dist: 900 } };

test('asks the server once, then answers from the cache', async () => {
  const t = make([ok]);
  assert.equal((await t.walkRoute(A, B)).dist, 900);
  assert.equal((await t.walkRoute(A, B)).dist, 900);
  assert.equal(t.calls.length, 1);
  assert.match(t.calls[0], /^api\/walk\?flat=53\.65000&flon=-1\.78000&tlat=53\.66000&tlon=-1\.77000$/);
});

test('a 501 switches street walks off for a while', async () => {
  const t = make([{ status: 501 }]);
  assert.equal(await t.walkRoute(A, B), null);
  assert.equal(await t.walkRoute(B, A), null);   // not even asked
  assert.equal(t.calls.length, 1); assert.ok(t.state() > Date.now() + 5e5);
  assert.deepEqual(t.errs, ['walk:not available (501)']);
});

test('a 429 backs off, and a line with fewer than two points is a failure', async () => {
  let t = make([{ status: 429 }]); assert.equal(await t.walkRoute(A, B), null); assert.ok(t.state() > Date.now() + 2e5);
  t = make([{ status: 200, body: { line: [[1, 2]] } }]); assert.equal(await t.walkRoute(A, B), null); assert.ok(t.state() > Date.now());
});
