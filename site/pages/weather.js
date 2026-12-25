// Weather for the bus tracker: the Weather page and the one-line forecast on a journey.
//
// An ES module with no build step, loaded from index.html. It is the first piece taken out of index.html, so it must
// not reach into the page's own variables: everything it needs comes in through initWeather(cx):
//   cx.api(method, path)      the page's API helper (returns parsed JSON, throws on failure)
//   cx.places()               [{key:'home'|'work', label, lat, lon}] for the saved Home and Work (either may be missing)
//   cx.here()                 {lat, lon, name} for where the person is, or null when unknown (name may be '')
//   cx.search(q)              async: [{name, sub, lat, lon}] for a place name or postcode (the page's own place search)
//   cx.open()                 opens the Weather page (used when the journey line is tapped)
// The forecast itself comes from the server (GET /api/weather), which asks Open-Meteo and keeps it for 15 minutes.
// Returns {draw(el), line({date, leave, lat, lon})}.

const FALLBACK = { lat: 53.645, lon: -1.78, name: 'Huddersfield' };   // used only when there is no location and no Home or Work

const pad = n => String(n).padStart(2, '0');
const hhmm = secs => pad(Math.floor(secs / 3600) % 24) + ':' + pad(Math.floor(secs % 3600 / 60));
const clock = unix => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }).format(new Date(unix * 1000));
const dayName = iso => new Date(iso + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short' });
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const isWet = h => (h.mm || 0) >= 0.2 || (h.pp || 0) >= 60;   // the same rule as the server uses for the banner

export function initWeather(cx) {
  let place = 'here', seq = 0, picked = null, found = null;   // picked: a searched place {lat, lon, name}; found: the results list on show
  const cache = new Map();   // url -> [time, data]: stops a quick tap-through of the chips (or the journey arrows) calling the server again

  async function get(url) {
    const c = cache.get(url);
    if (c && Date.now() - c[0] < 60000) return c[1];
    const d = await cx.api('GET', url);
    cache.set(url, [Date.now(), d]); if (cache.size > 30) cache.delete(cache.keys().next().value);
    return d;
  }

  // Where each chip points. 'here' falls back to Home, then Work, then the centre of the downloaded area (Huddersfield if none yet).
  function spots() {
    const pl = cx.places() || [], home = pl.find(p => p.key === 'home'), work = pl.find(p => p.key === 'work'), here = cx.here(), area = cx.area && cx.area();
    const out = {};
    if (picked) out.pick = { ...picked };
    out.here = here ? { lat: here.lat, lon: here.lon, name: here.name || 'Your location', real: true }
      : home ? { lat: home.lat, lon: home.lon, name: home.label || 'Home', fallback: 'Home' }
      : work ? { lat: work.lat, lon: work.lon, name: work.label || 'Work', fallback: 'Work' }
      : area ? { lat: area.lat, lon: area.lon, name: 'Your area', fallback: 'Your area' } : { ...FALLBACK, fallback: 'Huddersfield' };
    return out;
  }

  async function draw(root) {
    const my = ++seq, sp = spots();
    if (!sp[place]) place = 'here';
    root.innerHTML = '';
    const ICON_S = '<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
    const ICON_L = '<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3.5"/><circle cx="12" cy="12" r="8"/><path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3"/></svg>';
    const bar = el('div', 'wx-bar'); root.append(bar);
    if (cx.search) {
      const f = el('form', 'wx-find' + (place === 'pick' ? ' set' : '')), inp = el('input');
      const ic = el('span', 'ic'); ic.innerHTML = ICON_S;
      inp.type = 'search'; inp.placeholder = 'Search a town or postcode'; inp.setAttribute('aria-label', 'Search a place for the weather');
      if (place === 'pick' && picked) { inp.value = picked.name; inp.onfocus = () => inp.select(); }
      f.append(ic, inp); bar.append(f);
      const loc = el('button', 'wx-loc-btn' + (place === 'here' ? ' on' : '')); loc.type = 'button'; loc.innerHTML = ICON_L;
      loc.setAttribute('aria-label', 'Use my location'); loc.title = 'Use my location';
      loc.onclick = () => { place = 'here'; found = null; draw(root); };
      bar.append(loc);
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
      const m = el('div', 'wx-msg', 'The forecast is not available right now. The server could not reach the weather service, or the Server needs updating.');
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
    const nowKey = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).format(new Date()).replace(' ', 'T').slice(0, 13);   // this hour, UK time, like 2026-11-19T14
    for (const h of hrs) {
      const isNow = h.t.slice(0, 13) === nowKey;
      const x = el('div', 'wx-hr' + (isWet(h) ? ' wet' : '') + (isNow ? ' now' : ''));
      x.append(el('b', '', isNow ? 'Now' : h.t.slice(11, 13)), el('i', '', h.ic), document.createTextNode(`${h.temp}°`), el('small', '', `${h.pp ?? 0}%`), el('small', 'wd', h.wind == null ? '' : `${Math.round(h.wind)} mph`));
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
    const foot = el('div', 'wx-foot', `Forecast · updated ${clock(d.fetched)} · refreshes every 15 min · a forecast, not a promise`);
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
