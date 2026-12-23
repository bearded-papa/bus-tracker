// "Are you on this bus?" (16 Dec). While the app is open with location allowed, if you are moving at bus speed and a live bus is right beside you, a small card asks
// "Are you on the 363?" and offers the one or two nearest buses. Tapping one follows it (its route and next stops) and offers a Get off alert for a stop you choose.
// Plain script, loaded after pinned.js. The first part is pure (tested in deploy/js-tests/onbus.test.js); the second part draws the card and watches your location.
// Uses: markers, startFollow, followed, showRoute, drawRoute, loadTT, TT, toggleOff, hhmm, stopName, tagCol, API, srv, manualLoc, distM, bearingTo.
var OB={speed:4,span:10,spanMax:90,fixes:3,acc:80,near:40,nearMax:70,head:45,busAge:75e3,fixAge:20e3,streak:2,quiet:3600e3};   // 19 Dec: asks about 20 s after the bus moves off (was 5 m/s, 15 s, 3 in a row)   // metres per second, seconds, metres, degrees, milliseconds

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
  if(/BTCode\/\d+/.test(navigator.userAgent)){go();return}   // the Android app's browser often reports location as "prompt" even when the app has it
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
// The bus (from the repeat's alert rule) you are probably on: its line matches, and the trip calls at the repeat's start stop around where you boarded and at its end stop ahead.
function obRepeatMatch(tr,trip,line){
  for(const c of (srv.commutes||[])){
    if(!c||c.on===false||!c.stop||!c.to)continue;
    if(c.route&&String(c.route)!==String(line))continue;
    const sA=tr[5].findIndex(si=>String(TT.stops[si][0])===String(c.stop));
    const kT=tr[5].findIndex((si,k)=>k>trip.cut&&String(TT.stops[si][0])===String(c.to));
    if(sA>=0&&sA<=trip.cut+2&&kT>0)return{c,k:kT};
  }
  return null;
}
// You said yes: the ride card. Next stops with a bell each, your repeat's stop first if this is your usual bus, and a box to plan on from here.
function obGetOff(b){
  const c=obCard(),m=b.m,trip=m._trip,hd=obE('div','obhd'),tt=obE('div','obtt');
  const x=obE('button','obx','✕');x.type='button';x.setAttribute('aria-label','Close');x.onclick=obHide;
  if(!trip||!TT){
    tt.append(obE('b','','You are on the '+b.line+(b.dest?' to '+b.dest:'')),obE('small','','I am following it on the map. Its stop times are not in the saved timetable, so I cannot offer stops or a Get off alert.'));
    hd.append(tt,x);c.append(hd);return;
  }
  const tr=TT.trips[trip.ti],nb=obE('b','');const tg=obE('span','obtag',b.line);try{tg.style.background=tagCol(b.line)}catch(e){}
  nb.append(tg,document.createTextNode(' to '+(b.dest||stopName(tr[5][tr[5].length-1]))));
  tt.append(nb,obE('small','','Following it on the map · live'));hd.append(tt,x);c.append(hd);
  const canAlert=!!API&&!(srv.cfg&&srv.cfg.getoff===false);
  const off=k=>{const si=tr[5][k],code=TT.stops[si][0];return{code,name:stopName(si),tr,at:tr[6][k],key:[code,tr[0],tr[3],tr[4],trip.date].join('|')+'|off'}};
  const paints=[],isSet=k=>srv.alerts.some(a=>akey(a)===off(k).key);
  const bell=k=>{const bt=obE('button','obbell');bt.type='button';bt.setAttribute('aria-label','Get off alert at '+stopName(tr[5][k]));
    const paint=()=>{const on=isSet(k);bt.textContent=on?'✓':'🔔';bt.classList.toggle('on',on)};paints.push(paint);paint();
    bt.onclick=async()=>{bt.disabled=true;try{await toggleOff([off(k)],trip.date,false)}catch(e){}bt.disabled=false;paints.forEach(f=>f())};return bt};
  const rep=canAlert?obRepeatMatch(tr,trip,b.line):null;
  if(rep){const r=obE('div','obsmart'),t=obE('div','');t.append(obE('b','','🔔 This is your '+String(rep.c.name||'usual')+' bus'),obE('small','','Get off alert at '+stopName(tr[5][rep.k])+' (your repeat’s stop), '+hhmm(tr[6][rep.k])));
    const bt=obE('button','obbell obset');bt.type='button';const paint=()=>{const on=isSet(rep.k);bt.textContent=on?'✓ Set':'Set it';bt.classList.toggle('on',on)};paints.push(paint);paint();
    bt.onclick=async()=>{bt.disabled=true;try{await toggleOff([off(rep.k)],trip.date,false)}catch(e){}bt.disabled=false;paints.forEach(f=>f())};r.append(t,bt);c.append(r)}
  for(let k=trip.cut+1;k<tr[5].length&&k<=trip.cut+3;k++){
    const row=obE('div','obstop');row.append(obE('i',''),obE('span','',stopName(tr[5][k])),obE('em','',hhmm(tr[6][k])));if(canAlert)row.append(bell(k));c.append(row);
  }
  if(!canAlert)c.append(obE('small','obnote',API?'Get off alerts are switched off on this server.':'Get off alerts need the server, which this page cannot reach right now.'));
  obDest(c,b,tr,trip);
  const bar=obE('div','obrow2'),all=obE('button','obgo','All stops'),stop=obE('button','obgo','Stop following');all.type=stop.type='button';
  all.onclick=()=>{try{showRoute(m)}catch(e){}obHide()};stop.onclick=()=>{try{stopFollow()}catch(e){}obHide()};bar.append(all,stop);c.append(bar);
}
// "Where are you going?": saved places (Home and Work are stored as stops) and a search of stop names and places; choosing one plans on from this bus.
function obDest(c,b,tr,trip){
  const wrap=obE('div','obdest'),inp=obE('input','obq');inp.type='search';inp.placeholder='Where are you going? Add a destination…';inp.setAttribute('aria-label','Destination');inp.autocomplete='off';
  const chips=obE('div','obchips'),res=obE('div','obres'),plan=obE('div','obplan');
  const go=d=>{res.textContent='';inp.value=d.name;chips.hidden=true;obPlan(d,b,tr,trip,plan)};
  for(const [k,ic,nm] of [['home','🏠','Home'],['work','💼','Work']]){
    const code=places[k];if(!code)continue;const si=TT.stops.findIndex(x=>String(x[0])===String(code));if(si<0)continue;
    const ch=obE('button','obchip',ic+' '+nm);ch.type='button';ch.onclick=()=>go({name:nm+' ('+stopName(si)+')',lat:TT.stops[si][1],lon:TT.stops[si][2]});chips.append(ch);
  }
  let seq=0;
  inp.oninput=()=>{clearTimeout(inp._t);const q=inp.value.trim(),my=++seq;res.textContent='';plan.textContent='';if(q.length<3)return;
    inp._t=setTimeout(async()=>{
      const out=[],seen=new Set(),ql=q.toLowerCase();
      TT.stops.forEach((st,i)=>{const n=stopName(i);if(out.length<3&&n.toLowerCase().includes(ql)&&!seen.has(n)){seen.add(n);out.push({name:n,sub:'Bus stop',lat:st[1],lon:st[2]})}});
      try{const ps=await placeSearch(q,true);if(ps)for(const p of ps.slice(0,4))out.push(p)}catch(e){}
      if(my!==seq)return;res.textContent='';
      for(const p of out.slice(0,6)){const r=obE('button','obr');r.type='button';r.append(obE('b','',p.name),obE('small','',p.sub||''));r.onclick=()=>go(p);res.append(r)}
      if(!out.length)res.append(obE('small','obnote','Nothing found. Try a stop name, a place or a postcode.'));
    },350)};
  wrap.append(inp,chips,res,plan);c.append(wrap);
}
// Plans on from this bus: leaving it at any of its next four stops (or staying on), so the first leg is this very bus. Shows the best three; Follow this plan opens the usual journey sheet.
function obPlan(d,b,tr,trip,box){
  box.textContent='';
  const say=t=>{box.textContent='';box.append(obE('small','obnote',t))};
  try{
    const nowS=ukSvc(new Date()),FL=[];
    for(let k=trip.cut+1;k<tr[5].length&&k<=trip.cut+4;k++)FL.push({i:tr[5][k],d:0,o:tr[5][k]});
    const TL=stopsNear(d.lat,d.lon);
    if(!FL.length||!TL.length){say('No bus stops near that place in your downloaded map area.');return}
    const me=obFixes[obFixes.length-1]||{lat:TT.stops[FL[0].i][1],lon:TT.stops[FL[0].i][2]};
    const ov={from:{lat:me.lat,lon:me.lon,label:'This bus',list:FL},to:{lat:d.lat,lon:d.lon,label:d.name,list:TL},f0:FL[0].i,t0:TL[0].i};
    const sv={mw:jny.maxWalk,d:jny.direct,u:jny.useStop};let items;
    try{jny.maxWalk=0;jny.direct=false;jny.useStop=null;items=planOptions(nowS,true,false,nowS,ov,null,false)}finally{jny.maxWalk=sv.mw;jny.direct=sv.d;jny.useStop=sv.u}
    items=items.slice().sort((p,q)=>p.there-q.there).slice(0,3);
    if(!items.length){say('No way found from this bus to there in the next while.');return}
    const ends={f:[me.lat,me.lon],t:[d.lat,d.lon]},W=fn=>fn();
    box.append(obE('small','obnote','From where this bus is now, to '+d.name+':'));
    items.forEach((x,i)=>{
      const lg=x.legs,f=lg[0],stay=f.tr===tr,card=obE('div','obpl');
      card.append(obE('b','',stay?'Stay on the '+f.tr[0]:'Get off at '+stopName(x.f.i)+' for the '+f.tr[0]));
      let t='to '+stopName(f.tr[5][f.b])+' '+hhmm(f.tr[6][f.b]);
      if(lg.length>1)t+=', then the '+lg[1].tr[0]+' at '+hhmm(lg[1].tr[6][lg[1].a]);
      if(x.t&&x.t.d>=40)t+=', walk '+walkMin(x.t.d)+' min';
      card.append(obE('div','',t),obE('small','','There '+hhmm(x.there)+' · '+(lg.length>1?chgWord(lg.length-1):'no change')));
      const bt=obE('button','jmain','Follow this plan');bt.type='button';bt.onclick=()=>{obHide();showJourney(x.legs,x.walk,ends,optNav(items,i,ends,W))};card.append(bt);box.append(card);
    });
  }catch(e){say('Could not plan that: '+(e&&e.message||'error'))}
}
function obBoot(){
  obStart();
  document.addEventListener('visibilitychange',()=>{if(document.hidden)obStop();else obStart()});
}
