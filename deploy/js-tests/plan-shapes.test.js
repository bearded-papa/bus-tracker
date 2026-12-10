// Run with:  node --test deploy/js-tests/plan-shapes.test.js   (also runs as part of the Python test suite when node is installed)
// Tests sliceAlong in site/js/plan-shapes.js: cutting a road line to the part between a boarding and a get-off point.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'site', 'js', 'plan-shapes.js'), 'utf8');
const { sliceAlong, shapeSlice, SHPC } = new Function(src + '\nreturn {sliceAlong,shapeSlice,SHPC};')();

const line = [[53.650, -1.780], [53.660, -1.780], [53.670, -1.780], [53.670, -1.770]];   // north for about 2.2 km, then east

test('cuts to the part between the two points', () => {
  const s = sliceAlong(line, [53.655, -1.780], [53.670, -1.775]);
  assert.deepEqual(s[0].map(x => +x.toFixed(3)), [53.655, -1.78]);
  assert.deepEqual(s[s.length - 1].map(x => +x.toFixed(3)), [53.67, -1.775]);
  assert.deepEqual(s[1], [53.660, -1.780]);   // the line's own point between them is kept
});

test('null when a point is more than 80 m from the line', () => {
  assert.equal(sliceAlong(line, [53.655, -1.790], [53.670, -1.775]), null);
  assert.equal(sliceAlong(line, [53.655, -1.780], [53.690, -1.775]), null);
});

test('null when the get-off point comes before the boarding point, or there is no line', () => {
  assert.equal(sliceAlong(line, [53.665, -1.780], [53.655, -1.780]), null);
  assert.equal(sliceAlong(null, [53.655, -1.780], [53.66, -1.78]), null);
  assert.equal(sliceAlong([[1, 1]], [1, 1], [1, 1]), null);
});

test('shapeSlice reads the cache by key', () => {
  assert.equal(shapeSlice('k', [53.655, -1.780], [53.665, -1.780]), null);
  SHPC.set('k', line);
  assert.ok(shapeSlice('k', [53.655, -1.780], [53.665, -1.780]).length >= 3);
});
