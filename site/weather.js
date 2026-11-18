// Weather for the bus tracker: the Weather page and the one-line forecast on a journey.
//
// An ES module with no build step, loaded from index.html. It is the first piece taken out of index.html, so it must
// not reach into the page's own variables: everything it needs comes in through initWeather(cx):
//   cx.api(method, path)      the page's API helper (returns parsed JSON, throws on failure)
//   cx.places()               [{key:'home'|'work', label, lat, lon}] for the saved Home and Work (either may be missing)
//   cx.here()                 {lat, lon, name} for where the person is, or null when unknown (name may be '')
//   cx.search(q)              async: [{name, sub, lat, lon}] for a place name or postcode (the page's own place search)
//   cx.open()                 opens the Weather page (used when the journey line is tapped)
// The forecast itself comes from the Pi (GET /api/weather), which asks Open-Meteo and keeps it for 15 minutes.
// Returns {draw(el), line({date, leave, lat, lon})}.

const FALLBACK = { lat: 53.645, lon: -1.78, name: 'Huddersfield' };   // used only when there is no location and no Home or Work

const CSS = `
.wx-chips{display:flex;gap:6px;flex-wrap:wrap}.wx-find{display:flex;gap:6px;margin:10px 0 0}.wx-find input{flex:1;min-width:0;font:inherit;font-size:15px;padding:8px 12px;border:1px solid #c8ccd2;border-radius:16px;background:#fff;color:#222}#pbody .wx-find button{border:1px solid #1a73e8;background:#1a73e8;color:#fff;border-radius:16px;padding:6px 14px;font:inherit;font-size:14px;cursor:pointer}.wx-res{display:flex;flex-direction:column;gap:6px;margin-top:8px}#pbody .wx-res button{text-align:left;border:1px solid #c8ccd2;background:#fff;color:#222;border-radius:10px;padding:8px 12px;font:inherit;font-size:14px;cursor:pointer}#pbody .wx-res button small{display:block;opacity:.7;font-size:12px}html.dark .wx-find input{background:#252a36;border-color:#3a4150;color:#e6e8ee}html.dark #pbody .wx-res button{background:#252a36;border-color:#3a4150;color:#e6e8ee}
#pbody .wx-chips button{border:1px solid #1a73e8;background:#fff;color:#1a73e8;border-radius:16px;padding:6px 12px;font:inherit;font-size:14px;cursor:pointer}
#pbody .wx-chips button.on{background:#1a73e8;color:#fff}
.wx-loc{font-size:13px;opacity:.8;margin:6px 2px 0}
.wx-hero{display:flex;align-items:center;gap:12px;color:#fff;border-radius:14px;padding:14px 16px;margin-top:8px;background:linear-gradient(135deg,#1a73e8,#1558b0)}
.wx-hero .hi{font-size:30px;width:50px;height:50px;border-radius:12px;background:rgba(255,255,255,.2);display:flex;align-items:center;justify-content:center;flex:none}
.wx-hero b{display:block;font-size:34px;font-weight:600;line-height:1.1}.wx-hero small{display:block;font-size:13px;opacity:.92}
.wx-banner{margin-top:8px;border-radius:12px;padding:10px 12px;font-size:14px;font-weight:600;background:#e6f4ea;color:#0d5c2a}
.wx-banner.rain{background:#fde7ae;color:#5a4300}
.wx-card{margin-top:8px;background:#f8f9fa;border-radius:12px;padding:10px 12px}
.wx-card h3{margin:0 0 6px;font-size:15px;font-weight:600}
.wx-strip{display:flex;gap:4px;overflow-x:auto;-webkit-overflow-scrolling:touch;padding-bottom:2px}
.wx-hr{flex:1 0 44px;text-align:center;font-size:12px;padding:6px 0;border-radius:8px}
.wx-hr i{display:block;font-style:normal;font-size:18px;margin:3px 0}.wx-hr b{display:block;font-size:13px}
.wx-hr small{display:block;color:#1a73e8;font-weight:600}.wx-hr.wet{background:#dbe8fd}
.wx-day{display:flex;align-items:center;gap:10px;padding:7px 0;border-top:1px solid #eee;font-size:14px}.wx-day:first-of-type{border:0}
.wx-day .d{width:44px;font-weight:600}.wx-day .i{width:26px;font-size:18px}.wx-day .r{flex:1;color:#1a73e8;font-size:12px}
.wx-day .t{font-variant-numeric:tabular-nums}.wx-day .t span{opacity:.6}
.wx-foot{margin:8px 0 4px;font-size:11px;opacity:.7;text-align:center;line-height:1.4}
#pbody .wx-foot button{border:0;background:none;box-shadow:none;color:#1a73e8;font:inherit;font-size:11px;text-decoration:underline;cursor:pointer;padding:0 0 0 4px;margin:0;display:inline;min-height:0}
.wx-msg{margin-top:10px;padding:14px;border-radius:12px;background:#f8f9fa;font-size:14px;line-height:1.4;text-align:center}
#pbody .wx-msg button{margin-top:8px;border:1px solid #1a73e8;background:#fff;color:#1a73e8;border-radius:16px;padding:6px 14px;font:inherit;cursor:pointer}
.wxl{margin:6px 14px 0;padding:8px 10px;border-radius:10px;font-size:13px;font-weight:600;background:#e8f0fe;color:#174ea6;cursor:pointer}
html.dark #pbody .wx-chips button{background:transparent;border-color:#6ea8fe;color:#6ea8fe}html.dark #pbody .wx-chips button.on{background:#1a73e8;border-color:#1a73e8;color:#fff}
html.dark .wx-banner{background:#23402f;color:#bfe8cd}html.dark .wx-banner.rain{background:#4a3d1e;color:#f6dca0}
html.dark .wx-card,html.dark .wx-msg{background:#252a36}html.dark .wx-hr.wet{background:#243553}html.dark .wx-hr small,html.dark .wx-day .r{color:#8ab4f8}
html.dark .wx-day{border-color:#ffffff14}html.dark .wx-foot button,html.dark #pbody .wx-msg button{color:#8ab4f8;border-color:#6ea8fe;background:transparent}
html.dark .wxl{background:#243553;color:#aecbfa}
`;

const pad = n => String(n).padStart(2, '0');
const hhmm = secs => pad(Math.floor(secs / 3600) % 24) + ':' + pad(Math.floor(secs % 3600 / 60));
const clock = unix => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }).format(new Date(unix * 1000));
const dayName = iso => new Date(iso + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short' });
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const isWet = h => (h.mm || 0) >= 0.2 || (h.pp || 0) >= 60;   // the same rule as the Pi uses for the banner

export function initWeather(cx) {
  const st = document.createElement('style'); st.textContent = CSS; document.head.append(st);
  let place = 'here', seq = 0, picked = null, found = null;   // picked: a searched place {lat, lon, name}; found: the results list on show
  const cache = new Map();   // url -> [time, data]: stops a quick tap-through of the chips (or the journey arrows) calling the Pi again

  async function get(url) {
    const c = cache.get(url);
    if (c && Date.now() - c[0] < 60000) return c[1];
    const d = await cx.api('GET', url);
    cache.set(url, [Date.now(), d]); if (cache.size > 30) cache.delete(cache.keys().next().value);
    return d;
  }

  // Where each chip points. 'here' falls back to Home, then Work, then the centre of Huddersfield.
  function spots() {
    const pl = cx.places() || [], home = pl.find(p => p.key === 'home'), work = pl.find(p => p.key === 'work'), here = cx.here();
    const out = {};
    if (picked) out.pick = { ...picked };
    out.here = here ? { lat: here.lat, lon: here.lon, name: here.name || 'Your location', real: true }
      : home ? { lat: home.lat, lon: home.lon, name: home.label || 'Home', fallback: 'Home' }
      : work ? { lat: work.lat, lon: work.lon, name: work.label || 'Work', fallback: 'Work' } : { ...FALLBACK, fallback: 'Huddersfield' };
    return out;
  }

  async function draw(root) {
    const my = ++seq, sp = spots();
    if (!sp[place]) place = 'here';
    root.innerHTML = '';
    const chips = el('div', 'wx-chips');
    for (const [k, label] of [['here', '📍 Here'], ['pick', picked ? picked.name : '']]) {
      if (!sp[k]) continue;
      const b = el('button', place === k ? 'on' : '', label); b.type = 'button';
      b.onclick = () => { place = k; found = null; draw(root); }; chips.append(b);
    }
    root.append(chips);
    if (cx.search) {
      const f = el('form', 'wx-find'), inp = el('input'); inp.type = 'search'; inp.placeholder = 'Search a town or postcode'; inp.setAttribute('aria-label', 'Search a place for the weather');
      const go = el('button', '', 'Search'); go.type = 'submit'; f.append(inp, go); root.append(f);
      const res = el('div', 'wx-res'); root.append(res);
      const showRes = () => {
        res.innerHTML = '';
        if (!found) return;
        if (!found.length) { res.append(el('div', 'wx-msg', 'No places found. Try a town name or a postcode.')); return; }
        for (const r of found) {
          const b = el('button', '', r.name); b.type = 'button'; if (r.sub) b.append(el('small', '', r.sub));
          b.onclick = () => { picked = { lat: r.lat, lon: r.lon, name: r.name }; place = 'pick'; found = null; draw(root); };
          res.append(b);
        }
      };
      showRes();
      f.onsubmit = async e => {
        e.preventDefault();
        const q = inp.value.trim(); if (q.length < 2) return;
        res.innerHTML = ''; res.append(el('div', 'wx-msg', 'Searching…'));
        try { found = await cx.search(q) || []; } catch (err) { res.innerHTML = ''; res.append(el('div', 'wx-msg', 'The place search is not available right now.')); return; }
        showRes();
      };
    }
    const body = el('div'); root.append(body);
    body.append(el('div', 'wx-msg', 'Loading the forecast…'));
    const s = sp[place];
    let d;
    try { d = await get(`/weather?lat=${s.lat.toFixed(4)}&lon=${s.lon.toFixed(4)}`); }
    catch (e) {
      if (my !== seq) return;
      body.innerHTML = '';
      const m = el('div', 'wx-msg', 'The forecast is not available right now. The Pi could not reach the weather service, or the Pi API needs updating.');
      const r = el('button', '', 'Try again'); r.type = 'button'; r.onclick = () => { cache.clear(); draw(root); }; m.append(el('br'), r);
      body.append(m); return;
    }
    if (my !== seq) return;   // another chip was tapped while this one was loading
    body.innerHTML = '';
    const where = place === 'here' && s.fallback ? `${s.fallback} (no location yet)` : s.name;
    body.append(el('div', 'wx-loc', `📍 ${where} · updated ${clock(d.fetched)}`));
    const hero = el('div', 'wx-hero'), hi = el('span', 'hi', d.now.ic), tx = el('div');
    tx.append(el('b', '', `${d.now.temp}°C`), el('small', '', `${d.now.tx} · feels ${d.now.feels}° · wind ${d.now.wind} mph`));
    if (d.today) tx.append(el('small', '', `Today ${d.today.hi}° / ${d.today.lo}°`));
    hero.append(hi, tx); body.append(hero);
    body.append(el('div', 'wx-banner' + (/rain/i.test(d.banner) ? ' rain' : ''), (/rain/i.test(d.banner) ? '☔ ' : '☀️ ') + d.banner));

    const day0 = d.hours[0].t.slice(0, 10), left = d.hours.filter(h => h.t.slice(0, 10) === day0);
    const hrs = left.length >= 4 ? left.slice(0, 12) : d.hours.slice(0, 12);   // late in the evening, show the next 12 hours instead
    const c1 = el('div', 'wx-card'); c1.append(el('h3', '', left.length >= 4 ? 'Today by the hour' : 'Next 12 hours'));
    const strip = el('div', 'wx-strip');
    for (const h of hrs) {
      const x = el('div', 'wx-hr' + (isWet(h) ? ' wet' : ''));
      x.append(el('b', '', h.t.slice(11, 13)), el('i', '', h.ic), document.createTextNode(`${h.temp}°`), el('small', '', `${h.pp ?? 0}%`));
      strip.append(x);
    }
    c1.append(strip); body.append(c1);

    const c2 = el('div', 'wx-card'); c2.append(el('h3', '', `Next ${d.days.length} days`));
    for (const dy of d.days) {
      const r = el('div', 'wx-day');
      const t = el('span', 't', `${dy.hi}° `); t.append(el('span', '', `/ ${dy.lo}°`));
      r.append(el('span', 'd', dayName(dy.date)), el('span', 'i', dy.ic), el('span', 'r', `${dy.pp ?? 0}% rain`), t);
      c2.append(r);
    }
    body.append(c2);
    const foot = el('div', 'wx-foot', `Forecast for ${where} · updated ${clock(d.fetched)} · refreshes every 15 min · a forecast, not a promise`);
    const rf = el('button', '', 'Refresh'); rf.type = 'button'; rf.onclick = () => { cache.clear(); draw(root); }; foot.append(rf);
    body.append(foot);
  }

  // One line for the journey sheet: the weather for the walk at `leave` (seconds since midnight) on `date` (YYYY-MM-DD).
  // Returns an element straight away (hidden) and fills it in when the forecast arrives; stays hidden if anything fails.
  function line({ date, leave, lat, lon }) {
    const box = el('div', 'wxl'); box.hidden = true;
    if (!date || !(leave >= 0) || leave >= 86400 || lat == null || lon == null) return box;
    box.onclick = () => cx.open && cx.open();
    get(`/weather?lat=${(+lat).toFixed(4)}&lon=${(+lon).toFixed(4)}&at=${date}T${hhmm(leave)}`).then(d => {
      if (d.walk) box.textContent = d.walk;
      else if (d.at) box.textContent = `${d.at.ic} Dry on your walk · ${d.at.temp}°C`;
      else return;
      box.hidden = false;
    }).catch(() => {});
    return box;
  }

  return { draw, line };
}
