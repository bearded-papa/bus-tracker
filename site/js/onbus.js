// "Are you on this bus?" (16 Dec). While the app is open with location allowed, if you are moving at bus speed and a live bus is right beside you, a small card asks
// "Are you on the 363?" and offers the one or two nearest buses. Tapping one follows it (its route and next stops) and offers a Get off alert for a stop you choose.
// Plain script, loaded after pinned.js. The first part is pure (tested in deploy/js-tests/onbus.test.js); the second part draws the card and watches your location.
// Uses: markers, startFollow, followed, showRoute, drawRoute, loadTT, TT, toggleOff, hhmm, stopName, tagCol, API, srv, manualLoc, distM, bearingTo.
var OB={speed:5,span:15,spanMax:90,fixes:3,acc:80,near:40,nearMax:70,head:45,busAge:75e3,fixAge:20e3,streak:3,quiet:3600e3};   // metres per second, seconds, metres, degrees, milliseconds

// ---- pure part ----
// How you are moving, from your recent fixes ({lat,lon,t,acc,spd}), newest last: speed in m/s and heading in degrees, or null when there is too little to go on.
// Speed is the device's own reading when it gives one (GPS), else the distance between the oldest and newest fix over the time between them (standing still drifts a little, so it is the net distance, not the path).
function obMotion(fx,now){
  const f=fx.filter(x=>(x.acc==null||x.acc<=OB.acc)&&now-x.t<=OB.spanMax*1000);
  if(f.length<OB.fixes)return null;
  const a=f[0],b=f[f.length-1],sec=(b.t-a.t)/1000;
  if(sec<OB.span||now-b.t>OB.fixAge)return null;
  const net=distM(a.lat,a.lon,b.lat,b.lon);
  if(net<20)return null;
  const own=f.filter(x=>typeof x.spd==='number'&&isFinite(x.spd)&&x.spd>=0);
  const spd=own.length>=OB.fixes?own.reduce((t,x)=>t+x.spd,0)/own.length:net/sec;
  return{speed:spd,heading:bearingTo(a.lat,a.lon,b.lat,b.lon)};
}
// The buses (at most two, nearest first) that could be the one you are on. buses: [{id,line,dest,lat,lon,brg,sp,age}].
function obMatch(fx,buses,now){
  const mv=obMotion(fx,now);if(!mv||mv.speed<OB.speed||!buses.length)return[];
  const me=fx[fx.length-1],r=Math.min(OB.nearMax,Math.max(OB.near,(me.acc||0)*.8)),out=[];
  for(const b of buses){
    if(b.age>OB.busAge)continue;
    const d=distM(me.lat,me.lon,b.lat,b.lon);if(d>r)continue;
    if(b.sp!=null&&b.sp<1.5)continue;   // the bus is standing still while you are moving: not the same vehicle
    if(b.brg!=null){let h=Math.abs(b.brg-mv.heading)%360;if(h>180)h=360-h;if(h>OB.head)continue}
    out.push(Object.assign({d},b));
  }
  return out.sort((x,y)=>x.d-y.d).slice(0,2);
}
// How many fixes in a row each bus has matched: a bus that drops out of the match starts again, so a bus that only passes you is never offered.
function obStreak(prev,matched){const n=new Map();for(const b of matched)n.set(b.id,(prev.get(b.id)||0)+1);return n}
function obPrefs(){try{return JSON.parse(localStorage.getItem('bt-onbus')||'{}')||{}}catch(e){return{}}}
function obSave(o){try{localStorage.setItem('bt-onbus',JSON.stringify(o))}catch(e){}}
function obEnabled(){return obPrefs().off!==true}
function obQuietNow(now){const u=obPrefs().until;return typeof u==='number'&&u>now}
function obSetEnabled(on){const p=obPrefs();if(on)delete p.off;else p.off=true;obSave(p)}
function obQuietFor(now){const p=obPrefs();p.until=now+OB.quiet;obSave(p)}

// ---- the card and the location watch ----
var obFixes=[],obStr=new Map(),obAsked=new Set(),obEl=null,obWatch=null,obLast=0,obBusy=false;
function obFix(p){
  const t=Date.now();if(t-obLast<2000)return;obLast=t;
  obFixes.push({lat:p.coords.latitude,lon:p.coords.longitude,t,acc:p.coords.accuracy,spd:p.coords.speed});
  obFixes=obFixes.filter(x=>t-x.t<=OB.spanMax*1000).slice(-12);
  if(obBusy||obEl||document.hidden||manualLoc||!obEnabled()||obQuietNow(t)||followed)return;
  const buses=[];
  for(const m of markers.values()){
    if(!m._v||!m._pos||!m._v.id||obAsked.has(m._v.id))continue;
    const ll=m.getLatLng();buses.push({m,id:m._v.id,line:m._line||m._v.line||'?',dest:m._dest||m._v.dest||'',lat:ll.lat,lon:ll.lng,brg:m._brg==null?null:m._brg,sp:m._speed==null?null:m._speed,age:t-m._pos.t});
  }
  const hit=obMatch(obFixes,buses,t);obStr=obStreak(obStr,hit);
  const ask=hit.filter(b=>obStr.get(b.id)>=OB.streak);
  if(ask.length)obShow(ask);
}
function obStart(){
  if(obWatch!==null||!navigator.geolocation||document.hidden||manualLoc||!obEnabled())return;
  const go=()=>{if(obWatch!==null||document.hidden||!obEnabled())return;obWatch=navigator.geolocation.watchPosition(obFix,()=>{},{enableHighAccuracy:true,maximumAge:3000,timeout:30000})};
  if(navigator.permissions)navigator.permissions.query({name:'geolocation'}).then(r=>{if(r.state==='granted')go()}).catch(()=>{});   // never asks for the permission by itself
}
function obStop(){if(obWatch!==null){try{navigator.geolocation.clearWatch(obWatch)}catch(e){}obWatch=null}obFixes=[];obStr=new Map()}
function obHide(){if(obEl){obEl.remove();obEl=null}document.body.classList.remove('onbus')}
function obCard(){
  if(!obEl){obEl=document.createElement('div');obEl.id='onbus';obEl.setAttribute('role','dialog');obEl.setAttribute('aria-label','Are you on a bus?');document.body.append(obEl);document.body.classList.add('onbus')}
  obEl.textContent='';return obEl;
}
const obE=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e};
function obShow(cands){
  const c=obCard(),hd=obE('div','obhd');
  const tt=obE('div','obtt');tt.append(obE('b','',cands.length>1?'Are you on one of these buses?':'Are you on the '+cands[0].line+'?'),obE('small','','You are moving like a bus and one is right beside you.'));
  const x=obE('button','obx','✕');x.type='button';x.setAttribute('aria-label','Not now');x.onclick=()=>{for(const b of cands)obAsked.add(b.id);obHide()};hd.append(tt,x);c.append(hd);
  for(const b of cands){
    const r=obE('button','obbus');r.type='button';const tg=obE('span','obtag',b.line);try{tg.style.background=tagCol(b.line)}catch(e){}
    r.append(tg,obE('span','obto',b.dest?'to '+b.dest:'Yes, this one'),obE('em','','Yes'));
    r.onclick=()=>obPick(b);c.append(r);
  }
  const bar=obE('div','obbar');
  const no=obE('button','obno','No, not on a bus');no.type='button';no.onclick=()=>{for(const b of cands)obAsked.add(b.id);obQuietFor(Date.now());obHide();toastMsg('OK, I won’t ask for an hour')};
  const never=obE('button','obnever','Don’t ask again');never.type='button';never.onclick=()=>{obSetEnabled(false);obStop();obHide();toastMsg('I won’t ask again. You can turn it back on in Settings, Preferences.')};
  bar.append(no,never);c.append(bar);
}
// You said yes: follow that bus (its route and next stops open as usual) and offer a Get off alert for a stop you choose.
async function obPick(b){
  obAsked.add(b.id);obBusy=true;
  try{
    startFollow(b.m);
    if(await loadTT()&&routeM===b.m)drawRoute();
    obGetOff(b);
  }catch(e){obHide()}finally{obBusy=false}
}
function obGetOff(b){
  const c=obCard(),m=b.m,trip=m._trip,hd=obE('div','obhd'),tt=obE('div','obtt');
  tt.append(obE('b','','You are on the '+b.line+(b.dest?' to '+b.dest:'')),obE('small','',trip?'I am following it on the map. Pick the stop where you get off.':'I am following it on the map. Its stop times are not in the saved timetable, so I cannot offer a Get off alert.'));
  const x=obE('button','obx','✕');x.type='button';x.setAttribute('aria-label','Close');x.onclick=obHide;hd.append(tt,x);c.append(hd);
  if(!trip||!API||(srv.cfg&&srv.cfg.getoff===false)){if(trip&&!API)c.append(obE('small','obnote','Get off alerts need the server, which this page cannot reach right now.'));return}
  const tr=TT.trips[trip.ti],sel=obE('select','obsel');sel.setAttribute('aria-label','Get off at');
  for(let k=trip.cut+1;k<tr[5].length&&k<=trip.cut+30;k++){const o=document.createElement('option');o.value=k;o.textContent=hhmm(tr[6][k])+'  '+stopName(tr[5][k]);sel.append(o)}
  const off=k=>{const si=tr[5][k],code=TT.stops[si][0];return{code,name:stopName(si),tr,at:tr[6][k],key:[code,tr[0],tr[3],tr[4],trip.date].join('|')+'|off'}};
  const btn=obE('button','jmain','Set Get off alert');btn.type='button';
  const paint=()=>{const o=off(+sel.value);btn.textContent=srv.alerts.some(a=>akey(a)===o.key)?'✓ Alert set. Tap to remove':'Set Get off alert'};
  sel.onchange=paint;paint();
  btn.onclick=async()=>{btn.disabled=true;await toggleOff([off(+sel.value)],trip.date,false);btn.disabled=false;paint()};
  const row=obE('div','obrow');row.append(sel,btn);c.append(row);
  c.append(obE('small','obnote','I tell you about 3 minutes before the stop. Following the bus can be stopped with the button on the map.'));
}
function obBoot(){
  obStart();
  document.addEventListener('visibilitychange',()=>{if(document.hidden)obStop();else obStart()});
}
