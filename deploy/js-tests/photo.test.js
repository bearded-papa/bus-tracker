// Tests the avatar picture shrinking (photoFromFile in site/js/routes.js) with a fake picture, fake canvas and fake browser.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'site', 'js', 'routes.js'), 'utf8');
const line = src.split('\n').find(l => l.startsWith('function photoFromFile('));
assert.ok(line, 'photoFromFile not found in routes.js');

function rig(w, h, fail) {
  const calls = [], canvas = { width: 0, height: 0, getContext: () => ({ fillRect: (...a) => calls.push(['fillRect', ...a]), drawImage: (...a) => calls.push(['drawImage', ...a.slice(1)]), set fillStyle(v) { calls.push(['fill', v]) } }), toDataURL: (t, q) => { calls.push(['toDataURL', t, q]); return 'data:image/jpeg;base64,AAAA' } };
  const revoked = [];
  class Image { set src(v) { setImmediate(() => (fail ? this.onerror() : ((this.width = w), (this.height = h), this.onload()))) } }
  const ctx = { URL: { createObjectURL: () => 'blob:x', revokeObjectURL: u => revoked.push(u) }, Image, Error, Promise, Math, document: { createElement: () => canvas } };
  vm.createContext(ctx); vm.runInContext(line + '\nthis.photoFromFile=photoFromFile;', ctx);
  return { run: () => ctx.photoFromFile({}), calls, canvas, revoked };
}

test('a wide picture is cropped to the middle square and drawn at 128 x 128', async () => {
  const t = rig(200, 100), out = await t.run();
  assert.strictEqual(out, 'data:image/jpeg;base64,AAAA');
  assert.strictEqual(t.canvas.width, 128); assert.strictEqual(t.canvas.height, 128);
  assert.strictEqual(JSON.stringify(t.calls.find(c => c[0] === 'drawImage')), JSON.stringify(['drawImage', 50, 0, 100, 100, 0, 0, 128, 128]));
});

test('a tall picture is cropped to the middle square', async () => {
  const t = rig(100, 300); await t.run();
  assert.strictEqual(JSON.stringify(t.calls.find(c => c[0] === 'drawImage')), JSON.stringify(['drawImage', 0, 100, 100, 100, 0, 0, 128, 128]));
});

test('white behind it (so a see-through PNG does not go black) and saved as a JPEG', async () => {
  const t = rig(64, 64); await t.run();
  assert.ok(t.calls.some(c => c[0] === 'fill' && c[1] === '#fff'));
  assert.strictEqual(JSON.stringify(t.calls.find(c => c[0] === 'toDataURL')), JSON.stringify(['toDataURL', 'image/jpeg', 0.8]));
});

test('the temporary picture address is released', async () => {
  const t = rig(64, 64); await t.run();
  assert.strictEqual(t.revoked.length, 1);
});

test('a file that is not a picture gives a plain message', async () => {
  const t = rig(0, 0, true);
  await assert.rejects(t.run(), /not a picture/);
  assert.strictEqual(t.revoked.length, 1);
});
