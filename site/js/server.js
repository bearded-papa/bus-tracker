// ---- Stops near me: nearest stops to your location with their next buses ----
map.on('locationfound',e=>{lastMe=e.latlng;startAutoWatch();if(!near.hidden)nearTick()});
map.on('locationerror',()=>{if(!near.hidden&&!lastMe)near.innerHTML='<div class="bnone">Location unavailable. Allow location for this site and try again.</div>'});
function toggleNear(){
  if(!near.hidden){near.hidden=true;return}
  near.hidden=false;
  if(lastMe)nearTick();else{skelInto(near,3);locate()}
}
document.getElementById('nearclose').onclick=()=>{near.hidden=true};
async function nearTick(){
  if(near.hidden||nearBusy||!lastMe)return;
  nearBusy=true;
  try{
    if(!await loadTT()){near.innerHTML='<div class="bnone">No timetable data yet. Open Map data to download your area.</div>';return}
    const me=lastMe,cand=[];
    for(let la=Math.floor((me.lat-.007)*100);la<=Math.floor((me.lat+.007)*100);la++)
      for(let lo=Math.floor((me.lng-.012)*100);lo<=Math.floor((me.lng+.012)*100);lo++)
        for(const si of stopGrid.get(la+','+lo)||[]){const st=TT.stops[si],d=distM(me.lat,me.lng,st[1],st[2]);if(d<=600)cand.push({si,d})}
    cand.sort((a,b)=>a.d-b.d);
    const top=cand.slice(0,5);
    if(!top.length){near.innerHTML='<div class="bnone">No stops within 600 m of you.</div>';return}
    let buses=[];try{buses=await fetchBuses(L.latLngBounds([me.lat-.025,me.lng-.045],[me.lat+.025,me.lng+.045]))}catch(e){}
    near.innerHTML='';
    {const nh=document.createElement('div');nh.className='nintro';nh.textContent='Closest stops to you';const [ib,ibox]=mkInfo('Shows up to five stops within 600 m of your location, nearest first, with their next buses. "live" means the bus is being tracked; "scheduled" is the timetable time. Tap a card to open that stop on the map.','map');nh.append(ib);near.append(nh,ibox)}
    for(const {si,d} of top){
      const st=TT.stops[si],rows=rowsFor(si,buses).slice(0,3);
      const row=document.createElement('div');row.className='ncard';
      const h=document.createElement('div');h.className='nhead';const hb=document.createElement('b');hb.textContent=st[3]+scode(st)+stopHead(si);
      const hd=document.createElement('span');hd.className='ndist';hd.textContent=(Math.round(d/10)*10)+' m';h.append(hb,hd);row.append(h);
      for(const r of rows)row.append(miniRow(r,r.ok?(Math.round(r.delay/60)>=2?Math.round(r.delay/60)+' min late':'live'):'scheduled '+hhmm(r.ts),Math.round(r.delay/60)>=2&&r.ok));
      if(!rows.length){const x=document.createElement('div');x.className='bnone';x.textContent='No buses in the next hour';row.append(x)}
      row.onclick=()=>{near.hidden=true;map.setView([st[1],st[2]],17);addStop(si);const m=stopMk.get(si);if(m)m.openPopup()};
      near.append(row);
    }
  }finally{nearBusy=false}
}
setInterval(()=>{if(!near.hidden)nearTick()},C.REFRESH_SECONDS*1000);
// ---- Optional server (deploy/api): saved routes and alerts shared between devices, alerts pushed through Gotify ----
const srv={alerts:[],commutes:[],notify:false};
async function api(method,path,body){
  let r;try{r=await fetch('api'+path,{method,cache:'no-store',headers:body!==undefined?{'Content-Type':'application/json'}:{},body:body!==undefined?JSON.stringify(body):undefined})}catch(e){logErr('api',method+' '+path+' unreachable');throw e}
  if(!r.ok){logErr('api',method+' '+path+' '+r.status);throw new Error('api '+r.status)}
  return r.json();
}
const akey=a=>a.stop+'|'+a.route+'|'+a.origin+'|'+a.start+'|'+(a.date||'')+(a.lead?'|leave':'');
const tripKey=(si,tr,d)=>TT.stops[si][0]+'|'+tr[0]+'|'+tr[3]+'|'+tr[4]+'|'+(d||TT.date);
const isWatched=(si,ti,tr,d)=>API?srv.alerts.some(a=>akey(a)===tripKey(si,tr,d)):watches.has(si+'|'+ti);
function applySrv(s,first){
  srv.alerts=s.alerts||[];srv.commutes=s.commutes||[];srv.notify=!!s.notify;
  adoptJ(s.journeys,first);
  if(first){
    if((s.favs||[]).length){favs=s.favs;try{localStorage.setItem('bt-fav',JSON.stringify(favs))}catch(e){}}
    else if(favs.length)api('PUT','/favs',favs).catch(()=>{});
    if(s.places&&Object.keys(s.places).length){places=s.places;try{localStorage.setItem('bt-places',JSON.stringify(places))}catch(e){}}
    else if(Object.keys(places).length)api('PUT','/places',places).catch(()=>{});
  }
  drawChips();drawAlerts();
}
api('GET','/state').then(s=>{API=true;applySrv(s,true);loadDis();loadInbox();notesSync()}).catch(()=>{});
setInterval(()=>{if(API)loadDis()},300000);
setInterval(()=>{if(API&&(srv.alerts.length||!document.getElementById('alerts').hidden))api('GET','/state').then(s=>applySrv(s,false)).catch(()=>{})},20000);
// New version prompt: when the page file on the server changes, offer a reload (never reloads by itself).
let pageTag='';
const pageTagNow=async()=>{try{const t=[];for(const f of ['index.html', 'style.css', 'js/map.js', 'js/routes.js', 'js/alerts.js', 'js/notes.js', 'js/planner.js', 'js/saved.js', 'js/server.js','js/start.js']){const r=await fetch(f,{method:'HEAD',cache:'no-store'});if(!r.ok)return '';t.push(r.headers.get('etag')||r.headers.get('last-modified')||'')}return t.join('|')}catch(e){return ''}};   // the page and its split files: a change to any of them offers the update bar
const updbar=document.createElement('div');updbar.id='updbar';updbar.hidden=true;updbar.innerHTML='<span>A new version is ready</span><button>Reload</button><button class="x" aria-label="Dismiss">✕</button>';document.body.append(updbar);
updbar.children[1].onclick=()=>location.reload();updbar.children[2].onclick=()=>{updbar.hidden=true};
pageTagNow().then(t=>{pageTag=t});
async function checkUpdate(){if(!pageTag||!updbar.hidden)return;const t=await pageTagNow();if(t&&t!==pageTag)updbar.hidden=false}
setInterval(checkUpdate,300000);document.addEventListener('visibilitychange',()=>{if(!document.hidden){checkUpdate();if(API)api('GET','/state').then(s=>adoptJ(s.journeys,false)).catch(()=>{})}});
// Remember the view on this device and keep the address bar a shareable link.
let persistTimer=null;
function persist(){clearTimeout(persistTimer);persistTimer=setTimeout(persistNow,600)}
function persistNow(){
  const c=map.getCenter(),z=map.getZoom(),r=lineBox.value.trim();
  try{localStorage.setItem('bt-view',JSON.stringify({z,lat:+c.lat.toFixed(5),lon:+c.lng.toFixed(5)}))}catch(e){}
  try{history.replaceState(null,'','#map='+z+'/'+c.lat.toFixed(5)+'/'+c.lng.toFixed(5)+(r?'&route='+encodeURIComponent(r):''))}catch(e){}
}
map.on('moveend',persist);lineBox.addEventListener('input',persist);
// The copy-link button now lives in the map style menu (one fewer button on the side bar).
async function copyViewLink(){
  persistNow();
  try{await navigator.clipboard.writeText(location.href);say('Link to this view copied')}
  catch(e){say('Could not copy: the address bar holds the link')}
}
{const old=document.getElementById('share');if(old)old.remove()}
// "My location": one-shot (no continuous tracking, saves battery). Needs HTTPS, which Pangolin provides.
let meDot=null,meAcc=null,meLL=null,meA=0,liveT=0,meCls='';
const meMode=()=>manualLoc?'set':(Date.now()-liveT<90000?'live':'fix');
// A place you set yourself (for laptops, where the browser's guess can be miles out). Used instead of the device location until you switch back.
var manualLoc=null;try{manualLoc=JSON.parse(localStorage.getItem('bt-loc')||'null')}catch(e){}
const locbar=document.createElement('div');locbar.id='locbar';locbar.hidden=true;locbar.innerHTML='<span></span><button class="go">Set it yourself</button><button class="x" aria-label="Dismiss">✕</button>';document.body.append(locbar);
locbar.querySelector('.go').onclick=()=>{locbar.hidden=true;openPage('where')};locbar.querySelector('.x').onclick=()=>{locbar.hidden=true};
function showMe(ll,acc){
  meLL=ll;meA=acc;meCls=meMode();
  if(meDot)map.removeLayer(meDot);if(meAcc)map.removeLayer(meAcc);meAcc=null;
  if(acc){const poor=acc>200;meAcc=L.circle(ll,{radius:Math.min(acc,1500),weight:1,color:'#00a5c0',dashArray:poor?'4 6':null,fillColor:'#00c8e6',fillOpacity:poor?.04:.12,opacity:poor?.5:1,interactive:false}).addTo(map)}
  // A marker (not a circle) so it sits above route lines, with a white ring, dark edge and a slow pulse so a blue route cannot hide it.
  meDot=L.marker(ll,{icon:L.divIcon({className:'medot '+meCls,html:'<i></i>',iconSize:[26,26],iconAnchor:[13,13]}),interactive:false,keyboard:false,zIndexOffset:1000}).addTo(map);
}
function setMyPlace(lat,lon,name,stay){
  manualLoc={lat,lon,name:String(name||'My chosen place').slice(0,60)};try{localStorage.setItem('bt-loc',JSON.stringify(manualLoc))}catch(e){}
  lastMe=L.latLng(lat,lon);showMe(lastMe,0);locbar.hidden=true;closePage();
  if(!stay)map.setView([lat,lon],16,{animate:false});say('Location set to '+manualLoc.name);if(!near.hidden)nearTick();
}
// Keeps the blue dot and "Here" (weather, nearby stops) up to date by itself once location is allowed. Only runs while the app is on screen, to save battery.
let autoWatch=null,autoLast=0;
function startAutoWatch(){
  if(autoWatch!==null||manualLoc||document.hidden||!navigator.geolocation)return;
  autoWatch=navigator.geolocation.watchPosition(p=>{if(manualLoc)return;const t=Date.now();liveT=t;if(t-autoLast<4000)return;autoLast=t;lastMe=L.latLng(p.coords.latitude,p.coords.longitude);showMe(lastMe,p.coords.accuracy);if(!near.hidden)nearTick()},()=>{},{enableHighAccuracy:false,maximumAge:15000,timeout:30000});
}
setInterval(()=>{if(meLL&&meMode()!==meCls)showMe(meLL,meA)},15000);
function stopAutoWatch(){if(autoWatch!==null){try{navigator.geolocation.clearWatch(autoWatch)}catch(e){}autoWatch=null}}
function maybeAutoWatch(){if(manualLoc||!navigator.geolocation)return;if(navigator.permissions)navigator.permissions.query({name:'geolocation'}).then(r=>{if(r.state==='granted')startAutoWatch()}).catch(()=>{});}
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopAutoWatch();else maybeAutoWatch()});
maybeAutoWatch();
function useDevicePlace(){manualLoc=null;try{localStorage.removeItem('bt-loc')}catch(e){}lastMe=null;closePage();locate();maybeAutoWatch()}
async function drawStatusPage(){
  const d=document.getElementById('pstatus');d.innerHTML='';
  hero(d,'🩺','Status','How the app and the Pi are doing. Save it as a report to send everything at once.','t-teal');
  const L=['STATUS'],when=t=>t?new Date(t*1000).toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'never';
  const box=document.createElement('div');box.className='wncard';d.append(box);
  const sec=t=>{const h=document.createElement('div');h.className='sth';h.textContent=t;box.append(h);L.push('',t.toUpperCase())};
  const row=(k,v,cls)=>{const r=document.createElement('div');r.className='strow';const a=document.createElement('span');a.textContent=k;const b=document.createElement('b');b.textContent=v;if(cls)b.className=cls;r.append(a,b);box.append(r);L.push(k+': '+v)};
  const tt=typeof TT!=='undefined'&&TT;
  sec('This device');
  row('App version',appVer());
  row('Timetable date',(tt&&tt.date)||'not loaded',ttStale()?'stbad':'');
  if(tt&&tt.trips)row('Trips and stops',tt.trips.length+' trips, '+tt.stops.length+' stops');
  row('Live buses in view',String(markers.size));
  row('Screen',(window.innerWidth<820?'phone':'wide screen')+(document.documentElement.classList.contains('dark')?', dark':', light'));
  row('Online',navigator.onLine?'yes':'no',navigator.onLine?'stok':'stbad');
  row('Notifications',typeof Notification!=='undefined'?Notification.permission:'not supported');
  row('Walking pace',WALKSPD+' m/s');
  try{let n=0;for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);n+=k.length+(localStorage.getItem(k)||'').length}row('Stored on this device',Math.round(n/1024)+' KB')}catch(e){}
  const pi=document.createElement('div');pi.className='jnote';pi.textContent='Asking the Pi…';box.append(pi);
  const bar=document.createElement('div');bar.className='ntbar';d.append(bar);
  const btn=(t,fn)=>{const b=document.createElement('button');b.className='jtool';b.textContent=t;b.onclick=fn;bar.append(b);return b};
  btn('Save as report',()=>reportDialog(L,{title:'Report with status',sub:'The status below is added for you. Say what looked wrong if you want to.'}));
  btn('Copy status',async()=>{try{await navigator.clipboard.writeText(L.join('\n'));toastMsg('Status copied')}catch(e){toastMsg('Could not copy')}});
  btn('Refresh',()=>drawStatusPage());
  const nb=btn('Send test notification',async()=>{
    nb.disabled=true;nb.textContent='Sending…';const old=d.querySelector('.tstcard2');if(old)old.remove();
    const card=document.createElement('div');card.className='wncard tstcard2';d.append(card);
    const add=(k,v,cls)=>{const r=document.createElement('div');r.className='strow';const x=document.createElement('span');x.textContent=k;const y=document.createElement('b');y.textContent=v;if(cls)y.className=cls;r.append(x,y);card.append(r);L.push('Test notification '+k+': '+v)};
    try{const res=await api('POST','/notify/test',{});for(const x of res.results||[])add(x.channel,(x.ok?'accepted: ':'FAILED: ')+x.detail,x.ok?'stok':'stbad');add('Check your phone','Gotify and ntfy accepting it only means the server took it. Look at the phone to see it arrive.')}
    catch(e){add('Test','could not ask the Pi: '+String(e&&e.message||e),'stbad')}
    nb.disabled=false;nb.textContent='Send test notification';
  });
  const tb=btn('Test daily alerts now',async()=>{
    tb.disabled=true;tb.textContent='Testing…';const old=d.querySelector('.tstcard');if(old)old.remove();
    const card=document.createElement('div');card.className='wncard tstcard';d.append(card);
    const add=(k,v,cls)=>{const r=document.createElement('div');r.className='strow';const x=document.createElement('span');x.textContent=k;const y=document.createElement('b');y.textContent=v;if(cls)y.className=cls;r.append(x,y);card.append(r);L.push('Test '+k+': '+v)};
    try{const res=await api('GET','/commutes/test');if(!(res.results||[]).length)add('Daily alerts','none set up on the Pi');for(const x of res.results||[])add(x.name,x.text,/error|not in the Pi|no direct|not today|PAUSED/.test(x.text)?'stbad':'stok')}
    catch(e){add('Test','could not ask the Pi: '+String(e&&e.message||e),'stbad')}
    tb.disabled=false;tb.textContent='Test daily alerts now';
  });
  tb.classList.add('jmain');
  // Pi part
  pi.remove();sec('The Pi (API)');
  if(!API){row('Pi API','not reachable from this page','stbad')}
  else{
    const t0=Date.now();let s=null,err='';
    try{s=await api('GET','/status')}catch(e){err=String(e&&e.message||e)}
    if(!s){row('Pi API',err.includes('404')?'too old for this page: redeploy bus-tracker-api':'did not answer ('+err+')','stbad')}
    else{
      row('Pi API','answered in '+(Date.now()-t0)+' ms','stok');
      row('Running for',s.uptime>86400?Math.floor(s.uptime/86400)+' days':s.uptime>3600?Math.floor(s.uptime/3600)+' hours':Math.floor(s.uptime/60)+' min');
      row('Timetable built',when(s.timetable_built));row('Tomorrow built',when(s.tomorrow_built));
      row('Pi timetable date',(s.timetable_date||'unknown')+(s.today&&s.timetable_date&&s.timetable_date!==s.today?' (not today: daily alerts are skipped)':''),s.today&&s.timetable_date&&s.timetable_date!==s.today?'stbad':'');
      row('Road shape files',String(s.shape_files));
      const w=s.walk||{};row('Walk routes today',(w.today||0)+' of '+w.cap_day,(w.today||0)>=w.cap_day*.8?'stbad':'');row('Saved walks',String(w.cached||0));
      for(const [k,v] of Object.entries(w.providers||{})){
        if(k==='openrouteservice'&&!(s.keys&&s.keys.ors))continue;
        row(k==='osrm'?'OSRM router':'ORS router',v.ok+' worked, '+v.fail+' failed'+(v.fail&&v.last_err?' (last: '+v.last_err+', '+when(v.last_err_t)+')':''),v.fail&&v.last_err_t>v.last_ok?'stbad':'');
      }
      {const wx=s.weather;if(wx)row('Weather forecast',(wx.ok||wx.fail?wx.ok+' worked, '+wx.fail+' failed'+(wx.fail&&wx.last_error?' (last: '+wx.last_error+', '+when(wx.last_error_t)+')':''):'not used yet'),wx.fail&&wx.last_error_t>wx.last_ok?'stbad':'')}
      const c=s.counts||{};row('Saved on the Pi',(c.alerts||0)+' alerts, '+(c.commutes||0)+' daily alerts, '+(c.notes||0)+' notes');
      for(const q of (s.commutes||[]))row('Daily alert: '+q.name,(q.last?'last made '+q.last:'never made yet')+(q.note?' · '+(q.note_t?when(q.note_t)+' ':'')+q.note:' · not checked yet'));
      if(s.commute_err&&s.commute_err.t)row('Daily alert error',when(s.commute_err.t)+' '+s.commute_err.m,'stbad');
      const k=s.keys||{};row('Set up',['BODS '+(k.bods?'yes':'NO'),'OS places '+(k.os?'yes':'no'),'Gotify '+(k.gotify?'yes':'no'),'ntfy '+(k.ntfy?'yes':'no'),'Public URL '+(k.public_url?'yes':'NO'),'ORS fallback '+(k.ors?'yes':'no')].join(' · '));
      if((s.commute_log||[]).length){sec('Daily alert log');for(const x of s.commute_log.slice().reverse())row(when(x[0])+' '+x[1],x[2])}
      if((s.alert_log||[]).length){sec('Alert log (what the watcher did)');for(const x of s.alert_log.slice().reverse())row(when(x[0])+' '+x[1],x[2])}
      if((s.notify_log||[]).length){sec('Messages sent (Gotify and ntfy)');for(const x of s.notify_log.slice().reverse())row(when(x[0])+' '+(x[1]==='ntfy'?'ntfy':'Gotify')+' · '+x[3],(x[2]?'accepted: ':'FAILED: ')+x[4],x[2]?'stok':'stbad')}
      if((s.tt_log||[]).length){sec('Timetable loads');for(const x of s.tt_log.slice().reverse())row(when(x[0])+' · for '+(x[2]||'?'),x[3]+' stops, '+x[4]+' trips')}
    }
  }
  sec('Recent problems');
  if(!ERRL.length)row('None noticed','');
  else ERRL.slice(-8).reverse().forEach(x=>row(new Date(x.t).toLocaleTimeString('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'})+' '+x.k,x.m+(x.n>1?' (x'+x.n+')':'')));
  if(ERRL.length)btn('Clear problems',()=>{ERRL=[];try{localStorage.removeItem('bt-errs')}catch(e){}drawStatusPage()}).classList.add('jdel');
}
function drawWherePage(){
  const d=document.getElementById('pwhere');d.innerHTML='';
  hero(d,'📍','My location','If your browser puts you in the wrong place (common on laptops), set where you are yourself.','t-green');
  const cur=document.createElement('div');cur.className='jnote';cur.textContent=manualLoc?'Set by you: '+manualLoc.name:'Using your device location.';d.append(cur);
  const inp=document.createElement('input');inp.className='jin';inp.placeholder='Place, street or postcode';inp.autocomplete='off';inp.enterKeyHint='search';d.append(inp);
  const sg=document.createElement('div');sg.className='jsg';d.append(sg);
  let seq=0;inp.oninput=()=>{
    const q=inp.value.trim(),my=++seq;sg.innerHTML='';clearTimeout(inp._t);if(q.length<3)return;
    inp._t=setTimeout(async()=>{
      try{
        const ps=await placeSearch(q,inp._go);inp._go=false;if(my!==seq)return;
        if(ps===null){sg.append(placeHint(q,()=>{inp._go=true;inp.oninput()}));return}
        for(const p of ps.slice(0,5)){const b=document.createElement('button');b.className='jit';b.innerHTML='<span>📍</span><b></b><small></small>';b.children[1].textContent=p.name;b.children[2].textContent=p.sub||'';b.onclick=()=>setMyPlace(p.lat,p.lon,p.name);sg.append(b)}
        if(!ps.length){const e=document.createElement('div');e.className='bnone';e.textContent='Nothing found. Try a postcode or a street.';sg.append(e)}
      }catch(e){if(my===seq){const x=document.createElement('div');x.className='bnone';x.textContent='Place search is unavailable. You can still pick on the map.';sg.append(x)}}
    },450);
  };
  const row=document.createElement('div');row.className='jtools';
  pbtn(row,'🗺 Pick on map',()=>startPick('me'),'jtool');
  if(manualLoc)pbtn(row,'📡 Use my device location again',useDevicePlace,'jtool');
  d.append(row);
}
const locate=()=>{if(manualLoc){setMyPlace(manualLoc.lat,manualLoc.lon,manualLoc.name);return}status.textContent='Finding you…';map.locate({setView:true,maxZoom:wide()?18:16,enableHighAccuracy:true,timeout:15000})};
document.getElementById('loc').onclick=locate;
document.getElementById('pins').onclick=()=>{pinsOnlyHW=!pinsOnlyHW;try{localStorage.setItem('bt-pinshw',JSON.stringify(pinsOnlyHW))}catch(e){}drawPins();toastMsg(pinsOnlyHW?'Showing only Home and Work':'Showing all saved places')};
// Once you have allowed location, open on you (unless the page was opened from a shared link).
if(!fromLink&&C.START_ON_ME!==false&&navigator.permissions)navigator.permissions.query({name:'geolocation'}).then(r=>{if(r.state==='granted')locate()}).catch(()=>{});
map.on('locationfound',e=>{
  showMe(e.latlng,e.accuracy);
  if(e.accuracy>1500){locbar.firstChild.textContent=`Location looks rough (±${(e.accuracy/1000).toFixed(e.accuracy>9500?0:1)} km)`;locbar.hidden=false}else locbar.hidden=true;
});
map.on('locationerror',e=>{say('Location unavailable: '+e.message);locbar.firstChild.textContent="Couldn't find you.";locbar.hidden=false});
if(manualLoc&&!fromLink)setTimeout(()=>locate(),0);
{const rp=new URLSearchParams(location.hash.slice(1));if(rp.get('repeat'))setTimeout(()=>openRepeatJourney(rp.get('repeat'),rp.get('route')),600)}
// ---- First-run tour: short cards, shown once per device and replayable from the menu ----
const TOUR=[
  ['🚌','Welcome','Live buses, stop boards and a journey planner for wherever you have downloaded map data. A few quick cards will show you around. You can skip now and take the tour again any time from the menu.'],
  ['🗺️','The map',['Tap a <b>bus</b> to see its route and how late it is.','Tap a <b>stop</b> (zoom in first) for its board of live and scheduled times.','Type a route number such as 328 in the search box to see only that route.','<b>Follow</b> a bus to keep the map centred on it.']],
  ['📍','Near me and stop boards',['Tap <b>Near me</b> for the closest stops and their next buses.','On a stop board, <b>live</b> means the bus is being tracked; <b>scheduled</b> is the timetable time.','<b>Rest of today</b> and <b>Tomorrow</b> show later buses.']],
  ['🧭','Plan a journey',['Choose where from and where to, then leave now, later or arrive by a time.','You get the best ways to get there, with walking and changes.','<b>⚙ Options</b> changes the walk limit, pace and change wait. <b>✕ Clear plan</b> starts again.']],
  ['⭐','Saved places',['Press and hold the map to pin a place, or tap ⭐ Save on a stop.','<b>Saved</b> has four tabs: Places, Bus routes, Repeats (journeys you do often) and One-off trips.','The pin button on the map switches between all your saved places and only Home and Work.']],
  ['🔔','Save and alerts',['Save a journey as a <b>Repeat</b>, then set daily alerts from it.','<b>Remind</b> tells you 3 minutes before the bus. <b>Leave alert</b> tells you when to set off.','Alerts reach you with the page closed only if Gotify is set up. Otherwise keep the page open, even in the background.']],
  ['📝','Beta notes',['Something looks wrong? Tap <b>⚑ Report wrong time</b> on a plan option or stop board.','Notes and photos are kept on the Pi with a BT number, so your phone and laptop share one list.','Open them from <b>📝 Beta notes</b> on the bottom line of the menu.']],
  ['🧩','Map data and help',['Open <b>More › Map data</b> to download your area. It updates itself each night.','If a bar says a new version is ready, tap Reload.','Tap a small <b>i</b> for a quick explanation, and see the <b>📖 Manual</b> for everything.']]
];
let tourI=0;
function startTour(i){
  tourI=i||0;let t=document.getElementById('tour');
  if(!t){t=document.createElement('div');t.id='tour';t.setAttribute('role','dialog');t.setAttribute('aria-modal','true');t.setAttribute('aria-label','Tour of the bus tracker');document.body.append(t)}
  t.hidden=false;drawTour();
}
function endTour(){const t=document.getElementById('tour');if(t)t.hidden=true;try{localStorage.setItem('bt-tour','1')}catch(e){}}
function drawTour(){
  const t=document.getElementById('tour');t.innerHTML='';
  const [ic,ti,body]=TOUR[tourI],c=document.createElement('div');c.className='tcard';
  const a=document.createElement('div');a.className='tic';a.textContent=ic;const h=document.createElement('h2');h.textContent=ti;c.append(a,h);
  if(Array.isArray(body)){const ul=document.createElement('ul');for(const x of body){const li=document.createElement('li');li.innerHTML=x;ul.append(li)}c.append(ul)}
  else{const p=document.createElement('p');p.textContent=body;c.append(p)}
  const dots=document.createElement('div');dots.className='tdots';TOUR.forEach((_,k)=>{const d=document.createElement('i');if(k===tourI)d.className='on';dots.append(d)});c.append(dots);
  const bt=document.createElement('div');bt.className='tbtns';
  const sk=document.createElement('button');sk.className='tskip';sk.textContent=tourI===TOUR.length-1?'':'Skip';sk.onclick=endTour;if(tourI===TOUR.length-1)sk.style.visibility='hidden';
  const bk=document.createElement('button');bk.className='tback';bk.textContent='Back';bk.onclick=()=>{tourI--;drawTour()};if(!tourI)bk.style.visibility='hidden';
  const nx=document.createElement('button');nx.className='tnext';nx.textContent=tourI===TOUR.length-1?'Done':'Next';nx.onclick=()=>{if(tourI===TOUR.length-1)endTour();else{tourI++;drawTour()}};
  bt.append(sk,bk,nx);c.append(bt);t.append(c);
}
{let seen=false;try{seen=localStorage.getItem('bt-tour')==='1'}catch(e){seen=true}
 if(!seen&&!fromLink)setTimeout(()=>{if(!document.getElementById('tour')||document.getElementById('tour').hidden)startTour()},1500)}
persistNow();load(true);loadStops();setInterval(load,C.REFRESH_SECONDS*1000);
