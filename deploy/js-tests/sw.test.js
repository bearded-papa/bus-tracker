// Tests the service worker's "saved copy first" logic (site/sw.js) with a fake cache, fake network and fake browser.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'site', 'sw.js'), 'utf8');

function rig() {
  const store = new Map(), msgs = [], handlers = {}, net = { etag: '"a"', fail: false, calls: 0 };
  const mkRes = (body, etag) => ({ ok: true, type: 'basic', headers: { get: k => (k === 'etag' ? etag : null) }, clone() { return this }, text: async () => body, body });
  const caches = {
    open: async () => ({ match: async r => store.get(r.url) || null, put: async (r, res) => { store.set(r.url, res) }, addAll: async () => {} }),
    keys: async () => [], delete: async () => {},
  };
  const ctx = {
    caches, URL, console, location: { origin: 'https://x.test' },
    self: { registration: { scope: 'https://x.test/' }, clients: { matchAll: async () => [{ postMessage: m => msgs.push(m) }], claim() {} }, addEventListener: (t, f) => { handlers[t] = f }, skipWaiting() {} },
    fetch: async () => { net.calls++; if (net.fail) throw new Error('offline'); return mkRes('from-network', net.etag) },
  };
  ctx.self.location = ctx.location;
  vm.createContext(ctx); vm.runInContext(src, ctx);
  const run = async (url, mode) => {
    let resp; const wait = [];
    handlers.fetch({ request: { url, method: 'GET', mode: mode || 'no-cors' }, respondWith: p => { resp = p }, waitUntil: p => wait.push(p) });
    const r = await resp; await Promise.all(wait); await new Promise(r => setImmediate(r)); return r;
  };
  const handled = url => { let h = false; handlers.fetch({ request: { url, method: 'GET', mode: 'no-cors' }, respondWith: () => { h = true }, waitUntil() {} }); return h };
  return { store, msgs, net, mkRes, run, handled };
}

test('an app file is served from the saved copy, then refreshed', async () => {
  const t = rig(), u = 'https://x.test/js/map.js';
  t.store.set(u, t.mkRes('saved', '"a"'));
  const r = await t.run(u);
  assert.strictEqual(r.body, 'saved');
  assert.strictEqual(t.store.get(u).body, 'from-network', 'the saved copy was refreshed');
});

test('no saved copy: it comes from the network', async () => {
  const t = rig();
  assert.strictEqual((await t.run('https://x.test/js/map.js')).body, 'from-network');
});

test('the page is told when the refreshed copy differs', async () => {
  const t = rig(), u = 'https://x.test/js/map.js';
  t.store.set(u, t.mkRes('saved', '"a"')); t.net.etag = '"b"';
  await t.run(u);
  assert.strictEqual(JSON.stringify(t.msgs), '[{"type":"shell-updated"}]');
});

test('no message when nothing changed, even if a header differs', async () => {
  const t = rig(), u = 'https://x.test/js/map.js';
  t.store.set(u, t.mkRes('from-network', '"other-header"'));
  await t.run(u);
  assert.strictEqual(t.msgs.length, 0);
});

test('an app file still opens with no signal', async () => {
  const t = rig(), u = 'https://x.test/js/map.js';
  t.store.set(u, t.mkRes('saved', '"a"')); t.net.fail = true;
  assert.strictEqual((await t.run(u)).body, 'saved');
});

test('data files go to the network first', async () => {
  const t = rig(), u = 'https://x.test/data/timetable.json';
  t.store.set(u, t.mkRes('old-timetable', '"a"'));
  assert.strictEqual((await t.run(u)).body, 'from-network');
});

test('the API is never handled by the worker', () => {
  const t = rig();
  assert.strictEqual(t.handled('https://x.test/api/state'), false);
  assert.strictEqual(t.handled('https://x.test/js/map.js'), true);
});

test('every script in site/js and site/pages is in the saved list', () => {
  const root = path.join(__dirname, '..', '..', 'site');
  const shell = (src.match(/const SHELL=\[([^\]]*)\]/)[1].match(/'[^']+'/g) || []).map(s => s.slice(1, -1));
  for (const dir of ['js', 'pages'])
    for (const f of fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.js')))
      assert.ok(shell.includes(dir + '/' + f), dir + '/' + f + ' is missing from SHELL');
});

test('the Android app file and version under /app/ are never handled by the worker', () => {
  const t = rig();
  assert.strictEqual(t.handled('https://x.test/app/bus-tracker-android.apk'), false);
  assert.strictEqual(t.handled('https://x.test/app/version.json'), false);
});
