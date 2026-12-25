// Run with:  node --test deploy/js-tests/plan-places.test.js   (also runs as part of the Python test suite when node is installed)
// Tests osSearch and placeSearch in site/js/plan-places.js with a fake fetch and map.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'site', 'js', 'plan-places.js'), 'utf8');
function make(handler) {
  const calls = [];
  const fetch = async url => { calls.push(url); const r = handler(url); return { status: r.status, ok: r.status === 200, json: async () => r.body }; };
  const map = { getCenter: () => ({ lat: 53.645, lng: -1.78 }) };
  const POSTCODE_RE = /^[a-z]{1,2}\d[a-z\d]?(\s*\d[a-z]{0,2})?$/i;
  const f = new Function('fetch', 'map', 'POSTCODE_RE', src + '\nreturn {osSearch,placeSearch,state:()=>OSOK};')(fetch, map, POSTCODE_RE);
  return { ...f, calls };
}
const item = { name: 'Odeon', sub: 'cinema', lat: 53.6455, lon: -1.783 };

test('a name goes to the server with the map centre and its answer is used', async () => {
  const t = make(() => ({ status: 200, body: { items: [item] } }));
  assert.deepEqual(await t.placeSearch('odeon cinema', false), [item]);
  assert.match(t.calls[0], /^\/api\/geocode\?q=odeon%20cinema&lat=53\.645&lon=-1\.780$/);
});

test('a 501 switches the server search off for good and nothing else is asked', async () => {
  const t = make(() => ({ status: 501 }));
  assert.equal(await t.placeSearch('odeon cinema', false), null);
  assert.equal(await t.placeSearch('odeon cinema', false), null);
  assert.equal(t.calls.length, 1); assert.equal(t.state(), false);
});

test('a postcode goes to postcodes.io', async () => {
  const t = make(u => new URL(u).hostname === 'api.postcodes.io' ? { status: 200, body: { result: [{ postcode: 'HD4 5BH', admin_ward: 'Lindley', admin_district: 'Kirklees', latitude: 53.64, longitude: -1.82 }] } } : { status: 500 });
  const r = await t.placeSearch('HD4 5BH', false);
  assert.equal(r[0].name, 'HD4 5BH'); assert.equal(r[0].sub, 'Lindley, Kirklees'); assert.match(t.calls[0], /postcodes\.io\/postcodes\?limit=5&q=HD4%205BH/);
});

test('without the person asking, a name the server cannot answer waits (null); asked, it tries OpenStreetMap', async () => {
  const none = make(() => ({ status: 200, body: { items: [] } }));
  assert.equal(await none.placeSearch('some place', false), null);
  const t = make(u => u.includes('nominatim') ? { status: 200, body: [{ name: 'Some Place', display_name: 'Some Place, Leeds, England', lat: '53.8', lon: '-1.55' }] } : { status: 200, body: { items: [] } });
  const r = await t.placeSearch('some place', true);
  assert.equal(r[0].name, 'Some Place'); assert.equal(r[0].lat, 53.8);
});
