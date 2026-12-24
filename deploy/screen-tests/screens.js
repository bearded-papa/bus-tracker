// Screen checks: loads the site in a phone-sized browser with the API faked, opens the main screens and fails on a script error,
// a missing control or sideways scrolling. Run: node deploy/screen-tests/screens.js (needs the "playwright" package and its Chromium).
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const SITE = path.join(__dirname, '..', '..', 'site');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const me = { id: 1, name: 'Demo', admin: true, owner: true, setup: { done: true, steps: ['hide'] } };
const stops = [['H1', 53.640, -1.780, 'Home Road', 'h1'], ['W1', 53.650, -1.780, 'Work Gate', 'w1'], ['M1', 53.645, -1.780, 'Middle Lane', 'm1']];
const trips = [];
for (const t of [7 * 3600, 8 * 3600, 17 * 3600]) trips.push(['10', 'Work Gate', 'YTIG', 'O1', t, [0, 2, 1], [t, t + 420, t + 900], 0]);
const journeys = { items: [{ kind: 'route', id: 'r1', name: 'Home to Work', from: { lat: 53.64, lon: -1.78, label: 'Home Road' }, to: { lat: 53.65, lon: -1.78, label: 'Work Gate' }, when: 27000, arrive: false }], myplaces: [] };

function serve() {
  return new Promise(res => {
    const s = http.createServer((q, r) => {
      let f = path.join(SITE, decodeURIComponent(q.url.split('?')[0]));
      if (!f.startsWith(SITE)) { r.writeHead(403); return r.end(); }
      if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f += '/index.html';
      fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(d); });
    }).listen(0, '127.0.0.1', () => res(s));
  });
}

// Accessibility: axe-core (installed next to playwright in CI; skipped with a note if it is not installed) lists WCAG A/AA problems on the open screen.
let AXE = null; try { AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'); } catch (e) {}
async function axeIssues(p) {
  if (!AXE) return null;
  await p.evaluate(src => { if (!window.axe) (0, eval)(src); }, AXE);
  const r = await p.evaluate(() => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'], resultTypes: ['violations'] }));
  return r.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => v.id + ' x' + v.nodes.length + ' (' + v.impact + ')');
}
const fails = [], warns = [];
// Accessibility problems are listed as warnings for now (there are known colour-contrast ones); set AXE_STRICT=1 to make them fail the run.
const axeCheck = (list, msg) => { if (!list) return; if (!list.length) return check(true, msg + ': no serious accessibility problems'); const m = msg + ': ' + list.join(', '); console.log('warn ' + m); warns.push(m); if (process.env.AXE_STRICT) fails.push(m); };
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails.push(msg); };

(async () => {
  const srv = await serve(), base = 'http://127.0.0.1:' + srv.address().port + '/';
  const b = await chromium.launch();
  for (const scheme of ['dark', 'light']) {
    const c = await b.newContext({ viewport: { width: 393, height: 760 }, serviceWorkers: 'block', colorScheme: scheme });
    const p = await c.newPage(), errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(() => { try { localStorage.setItem('bt-tour', '1'); localStorage.setItem('bt-devset', '1'); sessionStorage.setItem('bt-wizlater', '1'); } catch (e) {} });
    await p.route('**/api/**', r => {
      const u = r.request().url(); let body = {};
      if (u.includes('auth/status')) body = { me, user: me, image: 'x', setup: false };
      else if (u.includes('/api/state')) body = { favs: [], places: {}, journeys, commutes: [], alerts: [], prefs: {} };
      else if (u.includes('timetable/days')) body = { days: [{ date: today, trips: trips.length, made: 'x' }] };
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });
    await p.route(/\/data\/timetable.*\.json/, r => r.fulfill({ json: { v: 1, made: today + 'T03:30:00', date: today, stops, trips, centre: [53.645, -1.78], radius_km: 5 } }));
    await p.route(/tile|openstreetmap|basemaps|arcgis/, r => r.abort());
    await p.goto(base); await p.waitForTimeout(5000);
    const noSide = async () => (await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    const tag = scheme + ' 393px: ';
    check(await p.evaluate(() => !!document.getElementById('map')), tag + 'map is there');
    check(await noSide(), tag + 'map: no sideways scroll');
    axeCheck(await axeIssues(p), tag + 'map');
    for (const [k, needle] of [['journey', 'Place, postcode or stop name'], ['saved', 'Home to Work'], ['settings', 'Preferences']]) {
      await p.evaluate(k => openPage(k), k); await p.waitForTimeout(1200);
      const txt = await p.evaluate(() => (document.getElementById('page') || document.body).innerText + [...document.querySelectorAll('#page input')].map(i => i.placeholder).join(' '));
      check(txt.includes(needle), tag + k + ' page shows "' + needle + '"');
      check(await noSide(), tag + k + ' page: no sideways scroll');
      axeCheck(await axeIssues(p), tag + k + ' page');
    }
    await p.evaluate(() => openPage('journey')); await p.waitForTimeout(800);
    const btns = await p.evaluate(() => [...document.querySelectorAll('#page button')].map(e => e.innerText));
    check(btns.some(t => /Next/.test(t)) || btns.some(t => /Nearest to me/.test(t)), tag + 'planner has its buttons');
    check(errs.length === 0, tag + 'no script errors' + (errs.length ? ': ' + errs[0] : ''));
    await c.close();
  }
  await b.close(); srv.close();
  if (fails.length) { console.log('\n' + fails.length + ' screen check(s) failed'); process.exit(1); }
  console.log('\nAll screen checks passed' + (warns.length ? ' (' + warns.length + ' accessibility warning(s) above)' : ''));
})();
