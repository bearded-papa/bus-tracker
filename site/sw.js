// Keeps the app and the last timetable on the phone so it opens instantly and still opens with no signal.
// Pages and the timetable are fetched fresh first and the saved copy is only used when the network fails.
// Live buses and the API are never cached here. Map tiles you have looked at are kept (up to about 15 MB) so the map still draws offline.
const CACHE='bt-v272';
const SHELL=['./','style.css','manual.css','js/boot.js','js/main.js','js/map.js','js/routes.js','js/alerts.js','js/notes.js','js/plan-core.js','js/shift-core.js','js/appupdate.js','js/specialday.js','js/plan-worker.js','js/plan-util.js','js/plan-shapes.js','js/plan-walk.js','js/plan-places.js','js/planner.js','js/plan-follow.js','js/saved.js','js/pinned.js','js/trainage.js','js/onbus.js','js/train-calc.js','js/trains.js','js/pois.js','js/server.js','js/wizard.js','js/start.js','pages/weather.js','pages/status.js','pages/history.js','pages/archive.js','pages/shifts-page.js','pages/settings-page.js','pages/notify-extra.js','pages/betanotes.js','pages/alerts-page.js','pages/saved-page.js','pages/qr.js','config.js','vendor/leaflet/leaflet.js','vendor/leaflet/leaflet.css','vendor/leaflet/images/layers.png','vendor/leaflet/images/layers-2x.png','vendor/leaflet/images/marker-icon.png','vendor/leaflet/images/marker-icon-2x.png','vendor/leaflet/images/marker-shadow.png','manifest.webmanifest','assets/icon.svg','assets/icon-192.png','assets/icon-512.png','assets/icon-maskable-192.png','assets/icon-maskable-512.png','js/startwhere.js','js/backup.js'];
const TILES=/^https:\/\/(tile\.openstreetmap\.org|server\.arcgisonline\.com)\//,TCACHE='bt-tiles-v1',TMAX=600;   // about 25 kB a tile, so about 15 MB
let tPuts=0;
const LIB=/^https:\/\/unpkg\.com\/leaflet@/;
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).catch(()=>{}).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE&&k!==TCACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
async function networkFirst(req){
  const c=await caches.open(CACHE);
  try{
    const res=await fetch(req);
    if(res&&res.ok&&res.type==='basic')c.put(req,res.clone());
    return res;
  }catch(err){
    const hit=await c.match(req,{ignoreSearch:true})||(req.mode==='navigate'?await c.match('./'):null);
    if(hit)return hit;
    throw err;
  }
}
// The app's own files (the SHELL list) open from the saved copy at once and are refreshed in the background, so a start does not wait on the network
// for a dozen files. When the refreshed copy differs, the page is told so it can show the "new version" bar.
const SHELL_PATHS=new Set(SHELL.map(f=>new URL(f,self.registration.scope).pathname));
async function shellFirst(req,e){
  const c=await caches.open(CACHE),hit=await c.match(req,{ignoreSearch:true});   // only the page's own saved copy counts here; the map page stands in for another page only when the network fails (below)
  const net=fetch(req).then(async res=>{
    if(res&&res.ok&&res.type==='basic'){
      let changed=false;try{changed=!!hit&&(await hit.clone().text())!==(await res.clone().text())}catch(err){}   // compare the files themselves, not their headers, so a header that differs by itself never raises the bar
      await c.put(req,res.clone());
      if(changed)self.clients.matchAll({type:'window'}).then(cs=>cs.forEach(x=>x.postMessage({type:'shell-updated'})));
    }
    return res;
  });
  if(hit){e.waitUntil(net.catch(()=>{}));return hit}
  return net.catch(async err=>{const home=req.mode==='navigate'?await c.match('./'):null;if(home)return home;throw err});   // offline and never opened before: the map page, not an error
}
// A tile seen before comes from the saved copy; a new one is fetched, shown and saved. The oldest go when there are more than TMAX. With no network a tile that was never saved simply stays empty, as before.
async function tileFetch(req,e){
  const c=await caches.open(TCACHE),hit=await c.match(req.url);
  if(hit)return hit;
  try{
    const res=await fetch(req.url,{mode:'cors',credentials:'omit'});   // a real (not opaque) answer, so its size counts honestly
    if(res&&res.ok)e.waitUntil(c.put(req.url,res.clone()).then(async()=>{
      if(++tPuts%25)return;
      const ks=await c.keys();if(ks.length>TMAX)await Promise.all(ks.slice(0,ks.length-TMAX+50).map(k=>c.delete(k)));
    }).catch(()=>{}));
    return res;
  }catch(err){
    try{return await fetch(req)}catch(e2){return Response.error()}   // the tile server refuses cross-site reads, or no network
  }
}
async function staleWhileRevalidate(req){
  const c=await caches.open(CACHE),hit=await c.match(req);
  const net=fetch(req).then(res=>{if(res&&res.ok)c.put(req,res.clone());return res}).catch(()=>hit);
  return hit||net;
}
self.addEventListener('fetch',e=>{
  const req=e.request;if(req.method!=='GET')return;
  const u=new URL(req.url);
  if(LIB.test(req.url)){e.respondWith(staleWhileRevalidate(req));return}
  if(TILES.test(req.url)){e.respondWith(tileFetch(req,e));return}
  if(u.origin!==location.origin)return;
  if(/\/api\//.test(u.pathname)||/\/app\/[^/]+$/.test(u.pathname)||u.pathname.endsWith('/state.json'))return;   // /app/ holds the Android app's file and version: left to the browser, so the download is not turned into the page
  if(SHELL_PATHS.has(u.pathname)||req.mode==='navigate'){e.respondWith(shellFirst(req,e));return}
  e.respondWith(networkFirst(req));
});

// Tapping a notification opens (or reuses) the tracker at the link in it.
self.addEventListener('notificationclick',e=>{
  e.notification.close();const url=(e.notification.data&&e.notification.data.url)||'./';
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(cs=>{
    for(const c of cs){if('focus' in c){if(c.navigate)c.navigate(url).catch(()=>{});return c.focus()}}
    return self.clients.openWindow(url);
  }));
});

// Web push: the server sends each alert here, so it shows even when the app and browser are closed. Every push must show a notification.
self.addEventListener('push',e=>{
  let d={};try{d=e.data?e.data.json():{}}catch(err){d={body:e.data?e.data.text():''}}
  e.waitUntil(self.registration.showNotification(d.title||'Bus tracker',{body:d.body||'',tag:d.tag||'bt',icon:'assets/icon-192.png',badge:'assets/icon-192.png',data:{url:d.url||'./'},vibrate:[300,150,300]}));
});
