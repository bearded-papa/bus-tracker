// ---- Saved places, recent places, saved routes and saved trips (kept on this device) ----
let myPlaces=lsGet('bt-myplaces',[]),recents=lsGet('bt-recents',[]),savedJ=lsGet('bt-jsaved',[]),keptPlans=lsGet('bt-alertplans',[]);
// Pinned places: favourite spots that are not bus stops. They show on the map and are offered in the planner.
const pinLayer=L.layerGroup().addTo(map);
// Home and Work can be pinned anywhere (a pin with role home/work); otherwise they are the saved stops.
function homeWorkPt(k){
  const p=myPlaces.find(x=>x.role===k);if(p)return{lat:p.lat,lon:p.lon};
  const id=places[k];if(!id||!TT)return null;const x=TT.stops.find(q=>q[0]===id);return x?{lat:x[1],lon:x[2]}:null;
}
function dropRole(k,keep){
  const dn=k==='home'?'Home':'Work';
  myPlaces=myPlaces.filter(x=>{if(x===keep||x.role!==k)return true;if(x.label===dn)return false;delete x.role;return true});
}
function setRole(p,k){
  if(p.role===k){delete p.role;saveJ();return}
  dropRole(k,p);p.role=k;p.label=k==='home'?'Home':'Work';saveJ();
}
function pinRole(ll,k){
  dropRole(k,null);
  myPlaces.push({label:k==='home'?'Home':'Work',lat:+ll.lat.toFixed(6),lon:+ll.lng.toFixed(6),role:k});saveJ();
}
let pinsOnlyHW=lsGet('bt-pinshw',false);
function drawPins(){
  pinLayer.clearLayers();
  if(typeof poiMenu!=='undefined'&&poiMenu.isConnected)poiDraw();
  for(const p of myPlaces){
    if(pinsOnlyHW&&p.role!=='home'&&p.role!=='work')continue;
    const el=document.createElement('div');el.className='fm pin';el.append(p.role==='home'?'🏠':p.role==='work'?'💼':'📍');const sp=document.createElement('span');sp.textContent=' '+p.label;el.append(sp);
    const m=L.marker([p.lat,p.lon],{icon:L.divIcon({className:'',html:el.outerHTML,iconSize:null,iconAnchor:[8,8]}),zIndexOffset:400}).addTo(pinLayer);
    m.bindPopup(()=>pinPopup(p));
  }
}
function pinPopup(p){
  const d=document.createElement('div');d.className='pinpop';const b=document.createElement('b');b.textContent=p.label;d.append(b);
  const row=document.createElement('div');row.className='pinrow';d.append(row);
  const go=key=>()=>{map.closePopup();if(!TT){say('No timetable yet. Open Settings › Map data first.');return}
    const o=setOpts(key,p.lat,p.lon,p.label);if(!o.list.length){say('No bus stops near '+p.label);return}
    jny.go=false;jny[key]=o.list[0].i;jny[key+'Label']=p.label;jny[key+'Note']='';openPage('journey')};
  pbtn(row,'🧭 From here',go('from'));pbtn(row,'🧭 To here',go('to'));
  pbtn(row,p.role==='home'?'🏠 Not Home':'🏠 Make Home',()=>{setRole(p,'home');map.closePopup()});pbtn(row,p.role==='work'?'💼 Not Work':'💼 Make Work',()=>{setRole(p,'work');map.closePopup()});
  pbtn(row,'✎ Rename',()=>{const v=prompt('Name for this place',p.label);if(v===null||!v.trim())return;p.label=v.trim().slice(0,60);saveJ();map.closePopup()});
  pbtn(row,'✕ Unpin',()=>{myPlaces=myPlaces.filter(x=>x!==p);saveJ();map.closePopup()});
  return d;
}
function pinHere(ll){
  const v=prompt('Name for this place','');if(v===null)return;
  myPlaces.push({label:v.trim().slice(0,60)||'Pinned place',lat:+ll.lat.toFixed(6),lon:+ll.lng.toFixed(6)});saveJ();
}
map.on('contextmenu',e=>{
  if(pickKey)return;
  const d=document.createElement('div');d.className='pinpop';pbtn(d,'🎯 Use as my location',()=>{map.closePopup();setMyPlace(e.latlng.lat,e.latlng.lng,'Picked on the map',true)},'pinbtn');pbtn(d,'📌 Pin this place',()=>{map.closePopup();pinHere(e.latlng)},'pinbtn');
  pbtn(d,'🏠 Pin as Home',()=>{map.closePopup();pinRole(e.latlng,'home')},'pinbtn');pbtn(d,'💼 Pin as Work',()=>{map.closePopup();pinRole(e.latlng,'work')},'pinbtn');
  L.popup({closeButton:false}).setLatLng(e.latlng).setContent(d).openOn(map);
});
const samePt=(a,b)=>Math.abs(a.lat-b.lat)<.0003&&Math.abs(a.lon-b.lon)<.0005;
let jReady=false;
// Saved routes, trips and places: this device, and the server when there is one (so they follow you between devices).
function saveJ(){
  lsSet('bt-jsaved',savedJ);lsSet('bt-myplaces',myPlaces);lsSet('bt-recents',recents);lsSet('bt-alertplans',keptPlans);
  try{drawPins();if(pageOpen==='stops')drawStopsPage()}catch(e){}
  if(!API||!jReady)return;
  const mk=()=>({items:savedJ,myplaces:myPlaces,recents,kept:keptPlans});
  while(JSON.stringify(mk()).length>15000&&savedJ.some(x=>x.kind==='trip'))savedJ.splice(savedJ.findIndex(x=>x.kind==='trip'),1);
  api('PUT','/journeys',mk()).catch(e=>logErr('trips save',(e&&e.message)||e));
}
function adoptJ(sj,first){
  if(!sj)return;
  const has=(sj.items&&sj.items.length)||(sj.myplaces&&sj.myplaces.length)||(sj.recents&&sj.recents.length)||(sj.kept&&sj.kept.length);
  if(first&&!has){jReady=true;if(savedJ.length||myPlaces.length||recents.length||keptPlans.length)saveJ();return}
  jReady=true;if(!has)return;
  if(JSON.stringify([sj.items||[],sj.myplaces||[],sj.recents||[],sj.kept||[]])===JSON.stringify([savedJ,myPlaces,recents,keptPlans]))return;
  savedJ=sj.items||[];myPlaces=sj.myplaces||[];recents=sj.recents||[];keptPlans=sj.kept||[];
  lsSet('bt-alertplans',keptPlans);lsSet('bt-jsaved',savedJ);lsSet('bt-myplaces',myPlaces);lsSet('bt-recents',recents);
  drawPins();if(pageOpen==='saved'||pageOpen==='trips')drawSavedPage();if(pageOpen==='stops')drawStopsPage()
}
function addRecent(p){if(!p||p.lat==null||!p.label||p.label==='My location')return;recents=[{label:p.label,lat:p.lat,lon:p.lon},...recents.filter(x=>!samePt(x,p))].slice(0,6);saveJ()}
// A saved trip is one particular bus journey: it disappears once its arrival time has passed.
function pruneSaved(){const k=savedJ.length;savedJ=savedJ.filter(x=>x.kind!=='trip'||x.expires>Date.now());if(savedJ.length!==k)saveJ()}
const sameRoute=(a,b)=>a.kind==='route'&&b.kind==='route'&&samePt(a.from,b.from)&&samePt(a.to,b.to)&&(a.when||0)===(b.when||0)&&!!a.arrive===!!b.arrive;
// A saved route is planned again on the timetable in use today, and says when nothing runs.
function routeStatus(sr){
  const sv={f:jny.from,t:jny.to,fo:jny.fromOpts,to:jny.toOpts,mw:jny.maxWalk,d:jny.direct,u:jny.useStop};
  try{
    if(!TT)return null;
    const fo=stopsNear(sr.from.lat,sr.from.lon),to=stopsNear(sr.to.lat,sr.to.lon);
    if(!fo.length||!to.length)return{bad:true,text:'Outside your downloaded map area'};
    jny.fromOpts={lat:sr.from.lat,lon:sr.from.lon,label:sr.from.label,list:fo};jny.toOpts={lat:sr.to.lat,lon:sr.to.lon,label:sr.to.label,list:to};
    jny.from=fo[0].i;jny.to=to[0].i;jny.maxWalk=0;jny.direct=false;
    {const ri=sr.id!=null?pcRepeatStart(srv.commutes,sr.id,TT.stops):-1;if(ri>=0&&distM(sr.from.lat,sr.from.lon,TT.stops[ri][1],TT.stops[ri][2])<=1500)jny.useStop=stopName(ri)}   // the stop this repeat's alert uses, on every device
    const nowS=ukSvc(new Date()),kToday=TT.date?dayDiff(ukToday(),TT.date):0,off=86400*(kToday>=0&&kToday<=1?kToday:0);
    let T=sr.when!=null?sr.when+off:null,arr=false;
    if(sr.arrive&&T!=null){arr=true;if(T<=nowS)return{bad:false,text:'Arrival time has passed for today'}}
    else if(T==null||T<=nowS+300)T=nowS;
    const items=planOptions(T,true,arr,nowS,null),old=TT.date&&TT.date!==ukToday()?`⚠ Timetable is for ${dayWord(TT.date)}. `:'';
    if(!items.length)return{bad:true,text:old+(sr.when!=null?`No bus on this route ${sr.arrive?'in time':'around '+hhmm(sr.when)} today`:'No bus on this route in the next hour')};
    const x=items[0],wf=Math.round(x.f.d/WALKSPD);
    const lv=x.ts-wf-nowS,lvT=lv<=60?'now':lv<3600?`in ${Math.round(lv/60)} min`:`in ${Math.floor(lv/3600)} h ${String(Math.round(lv%3600/60)).padStart(2,'0')} min`;   // how long until you should set off, as of drawing the card
    return{bad:false,text:old+`Next bus: leave ${hhmm(x.ts-wf)} (${lvT}) · there ${hhmm(x.there)}${x.legs.length>1?' · '+chgWord(x.legs.length-1):''}`};
  }catch(e){return null}finally{jny.from=sv.f;jny.to=sv.t;jny.fromOpts=sv.fo;jny.toOpts=sv.to;jny.maxWalk=sv.mw;jny.direct=sv.d;jny.useStop=sv.u}
}
// Alerts for a saved journey: the server makes a commute rule (first bus after / before your time, on the days you pick).
// With "Leave alert" it messages you walk-to-the-stop + 5 min before that bus instead of 3 min before. Direct buses only.
// Which stop a daily alert watches, and (for a leave-at journey with a change) the line to follow. If the planner's remembered "Start from"
// stop (jny.useStop, e.g. Fartown Bar) is within 1500 m of the start, use it (the journey search runs from that stop only, even when another stop has a better journey), so the alert allows the walk you really make; else the nearest stop.
// If the planner's best journey from the stop needs a change, follow the first bus of it. If not, and a direct bus runs from the stop to the stop nearest the end, no line is needed (the server's own test).
function alertStart(sv,secs){
  const sj={f:jny.from,t:jny.to,fo:jny.fromOpts,to:jny.toOpts,mw:jny.maxWalk,d:jny.direct,u:jny.useStop};
  try{
    const fo=stopsNear(sv.from.lat,sv.from.lon),to=stopsNear(sv.to.lat,sv.to.lon);
    if(!fo.length||!to.length)return null;
    const C=[];if(jny.useStop)TT.stops.forEach((st,i)=>{if(stopName(i)===jny.useStop){const d=distM(sv.from.lat,sv.from.lon,st[1],st[2]);if(d<=1500)C.push({i,d,o:i})}});
    C.sort((p,q)=>p.d-q.d);
    const z=to[0].i,direct=a=>TT.trips.some(tr=>{const j=tr[5].indexOf(a);if(j<0||tr[5].lastIndexOf(z)<=j)return false;return secs==null||(tr[6][j]>=secs+off-60&&tr[6][j]<=secs+off+2700)});   // for a leave-at time only a direct bus within 45 min of it counts (the server's own window), not one later in the evening
    const nowS=ukSvc(new Date()),kToday=TT.date?dayDiff(ukToday(),TT.date):0,off=86400*(kToday>=0&&kToday<=1?kToday:0);
    const cand=[...C,fo[0]],ok=!sv.arrive&&secs!=null;
    // The planner's own options, searched the way the Saved card does it: from every stop near the start, so the first bus of the best journey may board at another stop than the nearest. If that best journey needs a change, the alert follows its first bus (a direct-only rule finds nothing on a day with no direct bus).
    let items=[];
    if(ok){
      jny.fromOpts={lat:sv.from.lat,lon:sv.from.lon,label:sv.from.label,list:[...C,...fo.filter(x=>!C.some(c=>c.i===x.i))]};jny.toOpts={lat:sv.to.lat,lon:sv.to.lon,label:sv.to.label,list:to};
      jny.from=fo[0].i;jny.to=z;jny.maxWalk=0;jny.direct=false;
      if(!C.length)jny.useStop=null;   // a start stop you chose (within 1500 m): plan from that stop only, like the planner does (planPrep), so the alert watches the stop you really walk to
      items=planOptions(Math.max(secs+off,nowS),true,false,nowS,null);
    }
    const chg=it=>{const lg=it.legs,cs=String(stopName(lg[0].tr[5][lg[0].b])||'').replace(/[^A-Za-z0-9 ,.'&()-]/g,'').slice(0,40);   // the planned change, kept as a hint for the set-off message
      const line=String(lg[0].tr[0]).replace(/[^A-Za-z0-9 ,-]/g,'').slice(0,30);
      logErr('alert',`daily alert follows the ${line} from ${stopName(it.f.i)}${cs?', then changes at '+cs:''}`);
      return{st:{i:it.f.i,d:it.f.d,o:it.f.i},line,then:cs?`then change at ${cs} for the ${String(lg[1].tr[0]).replace(/[^A-Za-z0-9 ,-]/g,'').slice(0,12)}`:''}};
    if(items[0]&&items[0].legs.length>1)return chg(items[0]);
    const dc=cand.find(c=>direct(c.i));
    if(dc){if(ok)logErr('alert',`daily alert is direct-only: the planner's best journey has ${items[0]?'no change':'no options'} (${items.length} options)`);return{st:dc,line:''}}
    const it=items.find(x=>x.legs.length>1);if(it)return chg(it);
    if(ok)logErr('alert',`daily alert: no direct bus and no change journey found (${items.length} options)`);
    return{st:C[0]||fo[0],line:''};   // no journey found: still the stop you chose, if you chose one
  }catch(e){return null}finally{jny.from=sj.f;jny.to=sj.t;jny.fromOpts=sj.fo;jny.toOpts=sj.to;jny.maxWalk=sj.mw;jny.direct=sj.d;jny.useStop=sj.u}
}
async function saveJourneyAlerts(sv,o){
  try{
    if(!await loadTT()){toastMsg('The timetable is not loaded. Open Settings › Map data and download your area first.');return false}
    const f=sv.from,t=sv.to;
    if(!f||!t||typeof f.lat!=='number'||typeof t.lat!=='number'){toastMsg('This journey has no saved start or end place.');return false}
    const fl=stopsNear(f.lat,f.lon),tl=stopsNear(t.lat,t.lon);
    if(!fl.length||!tl.length){toastMsg('No bus stops near the start or end in your downloaded map area.');return false}
    let secs=null;if(!sv.arrive&&o.time){const [hh,mm]=o.time.split(':').map(Number);secs=hh*3600+mm*60}
    const r=alertStart(sv,secs),a=r?r.st:fl[0];let wmin=a.d>=40?walkMin(a.d):0;
    // the real street walk to that stop (the same pace the planner uses), if the walking router answers
    try{const wr=await walkRoute([f.lat,f.lon],[TT.stops[a.i][1],TT.stops[a.i][2]]);if(wr&&wr.dist)wmin=Math.max(1,Math.round(wr.dist/(WALKSPD*60)))}catch(e){}
    if(secs!=null){o.line=r?r.line:'';o.then=r?r.then||'':''}
    const res=await api('POST','/commutes',{name:String(sv.name).slice(0,30),stop:TT.stops[a.i][0],to:TT.stops[tl[0].i][0],mode:sv.arrive?'arrive':'depart',days:o.days,...(o.weeks?{weeks:o.weeks,anchor:o.anchor}:{}),...(o.shifts?{shifts:true}:{}),time:o.time,jid:sv.id,...(o.line?{route:o.line,follow:true}:{}),...(o.then?{then:o.then}:{}),...(o.leave?{lead:wmin*60+readySecs(),walk:wmin*60}:{})});
    srv.commutes=res.commutes;
    toastMsg(`Alerts set for ${o.shifts?'your shift days':o.weeks?weeksText({weeks:o.weeks}):o.days.map(d=>DAYN[d]).join(' ')}${o.line?` on the first ${o.line}`:''} from ${stopName(a.i)}: ${o.leave?`I'll message you ${wmin+readySecs()/60} min before the bus (${wmin} min walk + ${readySecs()/60})`:'about 3 min before the bus'}. They show on Alerts as the day comes.`);
    return true;
  }catch(e){toastMsg('Could not set the alerts: '+(e&&e.message||'error'));return false}
}
async function openSavedRoute(sr,useMe){
  // The timetable loads on demand, so wait for it (opening Saved straight after the page loads used to do nothing).
  // Anything that goes wrong is shown as a message, because the status line is hidden behind the Saved page.
  try{
    if(!await loadTT()){toastMsg('The timetable is not loaded. Open Settings › Map data and download your area first.');return false}
    const ns=ukSecs(new Date());let when=sr.when,arrive=!!sr.arrive;if(when!=null&&when<=ns+300){when=null;arrive=false}
    Object.assign(jny,{go:true,day:0,when,arrive});
    const bad=[];let fromPl=sr.from;
    // Starting the guide part way through the trip: with a fresh GPS fix more than 1.2 km from the start, nearer the end than the start and not yet at the end, plan from where you are, not from the saved start
    if(useMe&&lastMe&&Date.now()-liveT<60000&&sr.from&&sr.to&&typeof sr.from.lat==='number'&&typeof sr.to.lat==='number'){
      const dF=lastMe.distanceTo(L.latLng(sr.from.lat,sr.from.lon)),dT=lastMe.distanceTo(L.latLng(sr.to.lat,sr.to.lon));
      if(dF>1200&&dT<dF&&dT>250){fromPl={lat:lastMe.lat,lon:lastMe.lng,label:'My location'};toastMsg('You are already on your way, so the plan starts from where you are.')}}
    for(const [k,pl] of [['from',fromPl],['to',sr.to]]){
      const nm=pl&&pl.label||(k==='from'?'The start':'The end');
      if(!pl||typeof pl.lat!=='number'||typeof pl.lon!=='number'){bad.push(nm+' has no saved location');jny.go=false;continue}
      const o=setOpts(k,pl.lat,pl.lon,pl.label);
      if(!o.list.length){bad.push(nm+' has no bus stops in your downloaded map area');jny.go=false;continue}
      jny[k]=o.list[0].i;jny[k+'Label']=pl.label;jny[k+'Note']=''}
    // Starting a saved repeat plans from the stop its alert uses (read from the server's rule, so it is the same on every device), if that stop is within 1500 m of the start; else the device's own Start from choice.
    {const ri=sr.id!=null&&jny.go?pcRepeatStart(srv.commutes,sr.id,TT.stops):-1,fo0=jny.fromOpts;
     if(ri>=0&&fo0&&fo0.lat!=null&&distM(fo0.lat,fo0.lon,TT.stops[ri][1],TT.stops[ri][2])<=1500)jny.useStop=stopName(ri)}
    if(bad.length)toastMsg(bad.join('. ')+'. Pick it in the planner.');
    jcol=jny.go;if(pageOpen==='journey')drawJourney();else openPage('journey');
    return true;
  }catch(e){toastMsg('Could not open that journey: '+(e&&e.message||'error'));return false}
}
// An alert made from a saved repeat opens this: plan that repeat now and show the option that uses the alerted bus, with its walk, ready to follow.
async function openRepeatJourney(id,route,useMe,over){
  try{
    const sv=over||savedJ.find(x=>x.kind==='route'&&x.id===id);   // over: the Commutes row with a time you changed, so Start follows what the row showed
    if(!sv){toastMsg('That saved repeat is not on this device.');return}
    if(!await openSavedRoute(sv,useMe))return;
    if(!jny.go||jny.from<0||jny.to<0){toastMsg('Could not plan that repeat. Pick it in the planner.');return}
    const nowS=ukSecs(new Date()),fo=jny.fromOpts,to=jny.toOpts;
    let pool;
    if(over&&over.when!=null&&jny.when!=null){   // plan for the row's time (saved or changed), the same way the row does; a time already past means the next bus now
      const kT=TT.date?dayDiff(ukToday(),TT.date):0,off=86400*(kT>=0&&kT<=1?kT:0);
      pool=planOptions(jny.when+off,true,!!jny.arrive,nowS,null);
    }else pool=planOptions(null,false,false,nowS,null);
    if(!pool.length){toastMsg('No bus found for that repeat right now. The planner is open.');return}
    let i=pool.findIndex(x=>String(x.legs[0].tr[0])===String(route));if(i<0)i=0;
    const items=pool.slice(0,6);if(i>=items.length){items.push(pool[i]);i=items.length-1}
    const ends={f:fo?[fo.lat,fo.lon]:null,t:to?[to.lat,to.lon]:null},W=fn=>fn();
    showJourney(items[i].legs,items[i].walk,ends,optNav(items,i,ends,W));
  }catch(e){toastMsg('Could not open that journey: '+(e&&e.message||'error'))}
}
function findLegs(sv){
  const legs=[];
  for(const l of sv.legs){
    const tr=TT.trips.find(t=>t[0]===l.r&&t[3]===l.o&&t[4]===l.s);if(!tr)return null;
    const ids=tr[5].map(si=>TT.stops[si][0]),a=ids.indexOf(l.a),b=ids.lastIndexOf(l.b);if(a<0||b<=a)return null;legs.push({tr,a,b});
  }
  return legs;
}
async function showSavedTrip(sv){
  try{
    if(!await loadTT()){toastMsg('The timetable is not loaded. Open Settings › Map data and download your area first.');return}
    const tb=sv.date!==ukToday()?await loadTomorrow():null;
    if(sv.date!==ukToday()&&!(tb&&tb.TT.date===sv.date)){toastMsg('That day\'s timetable is not loaded, so the map is not available. The times are on the card.');return}
    runWith(tb,()=>{
      const legs=findLegs(sv);if(!legs){toastMsg('The timetable has changed since you saved this, so the map is not available. The times are on the card.');return}
      const wk=sv.walk?sv.walk.map(id=>TT.stops.findIndex(x=>x[0]===id)):null;
      showJourney(legs,wk&&wk[0]>=0&&wk[1]>=0?wk:null,sv.ends);
    });
  }catch(e){toastMsg('Could not show that trip on the map: '+(e&&e.message||'error'))}
}
// Follow a saved plan: open it on the map, then follow it from the start to the end (the first bus once it is about to board, then the next after a change).
// The notification for a daily (repeat) alert: plan the repeat, show the alerted bus's option, then start the guide as well (as a kept plan's notification does)
// A small card at the top of the map: are you on this bus? Resolves true for Yes, false for No (or a new question replacing it).
function askRiding(line,toName){
  return new Promise(res=>{
    const old=document.getElementById('rideq');if(old)old.remove();
    const q=document.createElement('div');q.id='rideq';q.setAttribute('role','dialog');q.setAttribute('aria-label','Are you on this bus?');
    const h=document.createElement('div');h.className='rqh';h.textContent='Are you on the '+line+' bus?';
    const t=document.createElement('div');t.className='rqt';t.textContent='A '+line+' is right next to you, going on to '+toName+'. Say No if you have just missed it and want the next one.';
    const bar=document.createElement('div');bar.className='rqb';
    const done=v=>{q.remove();res(v)};
    const y=document.createElement('button');y.type='button';y.className='rqy';y.textContent='Yes, follow it';y.onclick=()=>done(true);
    const n=document.createElement('button');n.type='button';n.className='rqn';n.textContent='No, next bus';n.onclick=()=>done(false);
    bar.append(y,n);q.append(h,t,bar);document.body.append(q);
  });
}
// Starting the guide while you are already riding: a live bus within 80 m of a fresh fix that goes on to the repeat's end (within 600 m) is followed as the only leg, from where it is now.
async function rideLive(sv){
  try{
    if(!lastMe||Date.now()-liveT>=60000||!sv.to||typeof sv.to.lat!=='number'||!await loadTT()||TT.date!==ukToday())return false;
    let m=null,bd=80;for(const b of markers.values()){if(!b._fc||!TT.trips[b._fc.ti])continue;const d=lastMe.distanceTo(b.getLatLng());if(d<bd){bd=d;m=b}}
    if(!m)return false;
    const tr=TT.trips[m._fc.ti],bp=m.getLatLng();let a=0,ad=1e12;
    tr[5].forEach((si,j)=>{const q=TT.stops[si],d=distM(bp.lat,bp.lng,q[1],q[2]);if(d<ad){ad=d;a=j}});
    let b=-1,db=600;for(let j=a+1;j<tr[5].length;j++){const q=TT.stops[tr[5][j]],d=distM(q[1],q[2],sv.to.lat,sv.to.lon);if(d<db){db=d;b=j}}
    if(b<=a||lastMe.distanceTo(L.latLng(sv.to.lat,sv.to.lon))<250)return false;
    if(!await askRiding(m._line||'bus',stopName(tr[5][b])))return false;   // not on it (you may just have missed it): plan the next bus as usual
    const legs=[{tr,a,b}];
    showJourney(legs,null,{f:[lastMe.lat,lastMe.lng],t:[sv.to.lat,sv.to.lon]});
    if(!jLegs||!followLegs(jLegs,true))return false;
    startFollow(m);toastMsg('You are on the '+(m._line||'bus')+': following it');if(jMini)jMini(true);return true;
  }catch(e){logErr('ride live',e&&e.message||e);return false}
}
async function openRepeatAndStart(id,route){
  try{const rsv=savedJ.find(x=>x.kind==='route'&&x.id===id);if(rsv&&await rideLive(rsv))return;const before=jLegs;await openRepeatJourney(id,route,true);if(jLegs&&jLegs!==before&&followLegs(jLegs,true)&&jMini)jMini(true)}catch(e){logErr('repeat start',e&&e.message||e)}
}
// #trip=ID (from the home-screen app's Leave by): a saved one-off trip opened on the map, and followed when it is today's.
async function openTripById(id){
  try{const sv=savedJ.find(x=>x.kind==='trip'&&x.id===id);if(!sv){toastMsg('That saved trip is not on this device.');openPage('trips');return}await followSaved(sv)}catch(e){logErr('open trip',e&&e.message||e)}
}
async function followSaved(sv){
  try{
    if(sv.kind!=='trip'&&await rideLive(sv))return;
    const before=jLegs;
    if(sv.kind==='trip')await showSavedTrip(sv);else await openRepeatJourney(sv.id,undefined,true,sv);
    if(!jLegs||jLegs===before)return;
    if(sv.kind==='trip'&&sv.date!==ukToday()){toastMsg('That trip is not today, so there is nothing to follow yet. It is shown on the map.');return}
    if(followLegs(jLegs,true)){const f=jLegs[0];toastMsg('Guide started');if(jMini)jMini(true)}
  }catch(e){toastMsg('Could not follow that plan: '+(e&&e.message||'error'))}
}
// A small (i): hover for a tooltip on a mouse, tap to show or hide the note on a phone.
var optCardMaker=null;   // set by renderOptions: builds a plan card, also for the bus + train plan in trains.js
function mkInfo(text,anchor){const b=document.createElement('button');b.type='button';b.className='jinfo';b.textContent='i';b.title=text;b.setAttribute('aria-label','More information: '+text);
  const box=document.createElement('div');box.className='jinfobox';box.textContent=text;box.hidden=true;b.onclick=e=>{e.stopPropagation();box.hidden=!box.hidden};
  if(anchor){const a=document.createElement('a');a.href='manual.html#'+anchor;a.target='_blank';a.rel='noopener';a.className='jmore';a.textContent='Read more in the manual ›';a.onclick=e=>e.stopPropagation();box.append(document.createElement('br'),a)}
  return [b,box]}

// Live running for the first bus of each option (Now only): which trips are being tracked and how late they are.
let LIVEC=null;   // the last live-bus fetch around the start: another search from the same place within 20 s reuses it instead of asking again
async function liveFor(my){
  LIVE=new Map();const o=jny.fromOpts;if(!o)return;
  try{
    const key=o.lat.toFixed(3)+','+o.lon.toFixed(3);let buses;
    if(LIVEC&&LIVEC.k===key&&Date.now()-LIVEC.t<20000)buses=LIVEC.b;
    else{buses=await fetchBuses(L.latLngBounds([o.lat-.04,o.lon-.07],[o.lat+.04,o.lon+.07]));LIVEC={k:key,t:Date.now(),b:buses}}
    if(my!==jseq)return;const t0=performance.now();
    for(const f of o.list.slice(0,OPTCAP)){if(performance.now()-t0>600)break;for(const r of rowsFor(f.i,buses))if(r.ok)LIVE.set(r.ti,r.delay)}
  }catch(e){logErr('live delays',e&&e.message||e)}
}
const optMetrics=x=>{const wf=Math.round(x.f.d/WALKSPD);return{dur:x.there-(x.ts-wf),walk:x.f.d+x.t.d+(x.xw||0)}};
// Sort, walking limit and direct-only, under every list of options.
function optTools(){
  // Sort chips stay in view; everything else is grouped under one ⚙ Options button, with a Reset.
  const top=document.createElement('div');top.className='jopt';
  const panel=document.createElement('div');panel.className='jpanel';
  {const sc=document.createElement('div');sc.className='pscope';const bg=document.createElement('span');bg.className='bdg dev';bg.textContent='This device only';const tx=document.createElement('span');tx.textContent='These planner choices are remembered on this phone or browser.';sc.append(bg,tx);panel.append(sc)}
  const chips=(parent,label,opts,cur,fn)=>{const r=document.createElement('div');r.className='jchips';r.setAttribute('role','group');r.setAttribute('aria-label',label);
    for(const [v,t] of opts){const b=document.createElement('button');b.type='button';b.className='jchip'+(String(v)===String(cur)?' sel':'');b.textContent=t;b.onclick=()=>fn(v);r.append(b)}
    parent.append(r);return r};
  const grp=(title,info)=>{const g=document.createElement('div');g.className='jgrp';const h=document.createElement('b');h.textContent=title;g.append(h);if(info){const [ib,ibox]=mkInfo(info,'plan');h.append(ib);g.append(ibox)}panel.append(g);return g};
  {const r=chips(top,'Sort by',[['arr','Earliest'],['chg','Fewer changes'],['walk','Least walk']],jny.sort||'arr',v=>{jny.sort=v;jRun()});r.className='jseg jsort'}
  const setPace=v=>{WALKSPD=+v;try{localStorage.setItem('bt-pace',String(WALKSPD))}catch(e){}toastMsg(WALKSPD===WALKBASE?'Walking pace: recommended. Plan updated':'Walking pace: '+(WALKSPD<WALKBASE?'slower':'faster')+'. Plan updated');jRun(true)};
  const gw=grp('Walking','Longest walk hides options with a longer walk to the first stop. Pace is how fast you walk: it changes every walking time in the plan. 75 metres a minute is the recommended pace.');
  const lw=document.createElement('small');lw.textContent='Longest walk';gw.append(lw);
  chips(gw,'Longest walk',[[0,'Any'],[5,'5 min'],[10,'10 min'],[15,'15 min']],jny.maxWalk||0,v=>{jny.maxWalk=+v;jRun()});
  const lp=document.createElement('small');lp.textContent='Walking pace';gw.append(lp);
  chips(gw,'Walking pace',[[1,'Slower'],[1.25,'Normal'],[1.5,'Faster']],WALKSPD,setPace);{const pn=document.createElement('small');pn.textContent='Slower 60 metres a minute (2.2 mph), Normal 75 (2.8 mph), Faster 90 (3.4 mph).';gw.append(pn)}
  const gc=grp('Changing bus','Longest wait to change is the longest you are happy to wait at a stop between two buses. Direct buses are shown first; if there are none, journeys with a change are shown.');
  const lc=document.createElement('small');lc.textContent='Longest wait to change';gc.append(lc);
  chips(gc,'Longest wait to change bus',[[30,'30 min'],[45,'45 min'],[60,'60 min'],[90,'90 min']],jny.maxWait||60,v=>{jny.maxWait=+v;jRun()});
  let startRow=null;
  {const fo=TOMO&&TOMO.from||jny.fromOpts;
   if(fo&&fo.lat!=null){
     const m=new Map();TT.stops.forEach((st,i)=>{const dd=distM(fo.lat,fo.lon,st[1],st[2]);if(dd<=1500){const n=stopName(i),o=m.get(n);if(o==null||dd<o)m.set(n,dd)}});
     const list=[...m].sort((a,b)=>a[1]-b[1]).slice(0,30);
     if(jny.useStop&&m.has(jny.useStop)&&!list.some(q=>q[0]===jny.useStop))list.push([jny.useStop,m.get(jny.useStop)]);
     const gs=document.createElement('div');gs.className='jstartrow';const gl=document.createElement('b');gl.textContent='Start from';{const [ib,ibox]=mkInfo('The planner starts from the nearest stop to your starting place by default. Pick another stop within a mile if you would rather board there. Times and walking are worked out from the stop you choose.','plan');gl.append(ib);gs.append(gl);gs.dataset.box='1';startRow=gs;startRow._box=ibox;}
     const s=document.createElement('select');s.setAttribute('aria-label','Start from this stop');
     const o0=document.createElement('option');o0.value='';o0.textContent='Nearest stop';s.append(o0);
     for(const [n,dd] of list){const o=document.createElement('option');o.value=n;o.textContent=`${n} · ${walkMin(dd)} min`;if(n===jny.useStop)o.selected=true;s.append(o)}
     {const om=document.createElement('option');om.value='__map';om.textContent='🚏 Pick stop on map…';s.append(om)}
     s.onchange=()=>{if(s.value==='__map'){s.value=jny.useStop||'';startPick('start');return}jny.useStop=s.value||null;try{localStorage.setItem('jstart',s.value)}catch(e){}jRun(true)};gs.append(s);
   }}
  // What has been changed from the defaults (shown on the button, and enables Reset).
  const ch=[];if(jny.maxWalk)ch.push('walk ≤ '+jny.maxWalk+' min');if(WALKSPD!==WALKBASE)ch.push(WALKSPD<WALKBASE?'slower pace':'faster pace');if(jny.maxWait&&jny.maxWait!==60)ch.push('change wait ≤ '+jny.maxWait);
  const chAll=ch.slice();if(jny.useStop)chAll.push('start stop');if(jny.sort&&jny.sort!=='arr')chAll.push({chg:'fewest changes',walk:'least walking'}[jny.sort]);
  let doReset=null;
  {const rb=document.createElement('button');rb.type='button';rb.className='jreset';rb.textContent='Reset options to defaults';rb.disabled=!chAll.length;
   doReset=()=>{jny.sort='arr';jny.maxWalk=0;jny.maxWait=60;jny.direct=false;jny.more=false;jny.showChg=false;jny.useStop=null;try{localStorage.setItem('jstart','')}catch(e){}
     WALKSPD=WALKBASE;try{localStorage.setItem('bt-pace',String(WALKBASE))}catch(e){}toastMsg('Options reset to the defaults');jRun(true)};rb.onclick=doReset;panel.append(rb)}
  const w=document.createElement('div');w.className='jcardset';
  let open=!!jny.optOpen;panel.hidden=!open;
  const ob=document.createElement('button');ob.type='button';ob.className='jobtn';
  const lab=()=>{ob.textContent='';const t=document.createElement('span');t.textContent='⚙ Walking and waiting';ob.append(t);if(ch.length){const n=document.createElement('span');n.className='jbadge';n.textContent=String(ch.length);ob.append(n)}const c=document.createElement('span');c.className='jcar';c.textContent=open?'▴':'▾';ob.append(c)};
  ob.onclick=()=>{open=!open;jny.optOpen=open;panel.hidden=!open;lab()};lab();
  const body=document.createElement('div');body.className='jsetbody';body.hidden=!jny.setOpen;
  body.append(top);if(startRow){body.append(startRow);if(startRow._box)body.append(startRow._box)}
  body.append(ob,panel);
  const sr=document.createElement('button');sr.type='button';sr.className='jsetrow';sr.setAttribute('aria-expanded',String(!!jny.setOpen));
  const srT=document.createElement('span');srT.className='jsetsum';srT.textContent=['Direct if possible',{chg:'Fewer changes',walk:'Least walk'}[jny.sort]||'Earliest',startInUse()?jny.useStop:'Nearest stop'].join(' · ');
  const srB=document.createElement('span');srB.className='jsetbtn';
  const srL=()=>{srB.textContent='⚙ '+(jny.setOpen?'Hide':'Change')+(ch.length?' ('+ch.length+')':'')+(jny.setOpen?' ▴':' ▾')};srL();
  sr.onclick=()=>{jny.setOpen=!jny.setOpen;body.hidden=!jny.setOpen;sr.setAttribute('aria-expanded',String(!!jny.setOpen));srL()};
  sr.append(srT,srB);w.append(sr,body);
  return w;
}
// Late at night: nothing runs in the next hour, so offer the first buses tomorrow.
function tomorrowBtn(res){
  if(jny.day)return;
  pbtn(res,'🌅 Show tomorrow morning (from 06:00)',()=>{jny.day=1;jny.arrive=false;jny.when=6*3600;if(jPaint)jPaint();jRun()},'jtool');
}
// Is your remembered Start from stop really used for this plan? planOptions only uses it when the start is a place and the stop is within 1500 m of it;
// otherwise the plan boards at the nearest stops, so the settings row must not name it (it said Fartown Bar for a Home to Work plan).
function startInUse(){const fo=jny.fromOpts;if(!jny.useStop||!fo||fo.lat==null||!TT)return false;let ok=false;TT.stops.forEach((st,i)=>{if(!ok&&stopName(i)===jny.useStop&&distM(fo.lat,fo.lon,st[1],st[2])<=1500)ok=true});return ok}
// Note a slow change search on the Status page (recent problems), so we can see how heavy it is on a real phone.
function planLog(sr,nf,nt){if(sr.cut||sr.ms>800)logErr('plan',`change search took ${sr.ms} ms${sr.cut?' and stopped at the 3 s safety limit':''} (${nf} start stops, ${nt} end stops)`)}
// Which stops to search from and to (the start and end lists, cut by the walking limit and the stop you chose to board at).
function planPrep(T,later,arr,nowS,ov,more){
  const fo=ov?ov.from:jny.fromOpts,to=ov?ov.to:jny.toOpts;
  const lim=jny.maxWalk?jny.maxWalk*WALKSPD*60:1e9;
  let FL=(fo?fo.list:[{i:jny.from,d:0,o:ov?ov.f0:jny.from}]).filter(x=>x.d<=lim).slice(0,OPTCAP);const TL=(to?to.list:[{i:jny.to,d:0,o:ov?ov.t0:jny.to}]).filter(x=>x.d<=lim).slice(0,OPTCAP);
  // A start stop you chose (Board at): use just that stop, wherever it ranks by distance.
  if(jny.useStop&&fo&&fo.lat!=null){
    const L=[];TT.stops.forEach((st,i)=>{if(stopName(i)===jny.useStop){const d=distM(fo.lat,fo.lon,st[1],st[2]);if(d<=1500)L.push({i,d,o:i})}});
    if(L.length)FL=L.sort((a,b)=>a.d-b.d);
  }
  return{fo,to,lim,FL,TL,req:{FL,TL,T,later,arr,nowS,safetyMs:3000,more:!!more}};
}
// pre = a search result already made (by the worker); without it the search runs here.
function planOptions(T,later,arr,nowS,ov,pre,more){
  const {fo,lim,FL,TL,req}=planPrep(T,later,arr,nowS,ov,more);
  const t0=later?T:nowS,best=new Map();
  // The same bus can be caught from several stops. Keep the way that gets you there earliest, then the one with the least walking.
  const wk=v=>v.f.d+v.t.d+(v.xw||0);
  const consider=x=>{const key=x.tis.join('>'),o=best.get(key);if(!o||x.there<o.there||(x.there===o.there&&(wk(x)<wk(o)||(wk(x)===wk(o)&&x.legs.length<o.legs.length))))best.set(key,x)};
  // The search itself lives in plan-core.js (pure, so it can also run in a worker); this turns its plain results back into the page's objects.
  const sr=pre||pcSearch(pcCtx(),req);
  planLog(sr,FL.length,TL.length);
  for(const x of sr.items){
    const f=FL[x.fi],t=TL[x.tix];
    if(x.k===0){consider({f,t,legs:[{tr:TT.trips[x.ti],a:x.jf,b:x.jt}],walk:null,xw:0,tis:[x.ti],ts:x.ts,arrT:x.arrT,there:x.there,sc:x.sc});continue}
    if(x.k===2){
      const legs=[{tr:TT.trips[x.rti],a:x.rjf,b:x.jx1},{tr:TT.trips[x.oti],a:x.ojx,b:x.ojb},{tr:TT.trips[x.pti],a:x.pjx,b:x.pjb}],ws=legWalks(legs);
      consider({f,t,legs,walk:ws.find(Boolean)||null,xw:ws.reduce((s,w)=>s+(w?distM(TT.stops[w[0]][1],TT.stops[w[0]][2],TT.stops[w[1]][1],TT.stops[w[1]][2]):0),0),tis:[x.rti,x.oti,x.pti],ts:x.rts,arrT:x.arrT,there:x.there,sc:x.sc});continue;
    }
    const rtr=TT.trips[x.rti],otr=TT.trips[x.oti];
    const c={r:{ti:x.rti,tr:rtr,ts:x.rts,jf:x.rjf,ok:false,delay:0,v:null},X:x.X,Y:x.Y,dd:x.dd,a1:x.a1,o:{ti:x.oti,tr:otr,jx:x.ojx,jb:x.ojb},d2:x.d2,arr:x.arr,jx1:x.jx1};
    consider({f,t,c,legs:[{tr:rtr,a:x.rjf,b:x.jx1},{tr:otr,a:x.ojx,b:x.ojb}],walk:x.Y!==x.X?[x.X,x.Y]:null,xw:x.Y!==x.X?x.dd:0,tis:[x.rti,x.oti],ts:x.rts,arrT:x.arr,there:x.there,sc:x.sc});
  }
  // Other stops on the same bus: read straight off its route, so they never depend on the search above reaching them.
  // Stops up to about 15 minutes' extra walk from where you start, in the order the bus calls, before the stop you get off at.
  const org=x=>fo&&fo.lat!=null?[fo.lat,fo.lon]:[TT.stops[x.f.i][1],TT.stops[x.f.i][2]];
  const altsFor=(x,pk)=>{
    const lg=x.legs[0],tr=lg.tr,o=org(x),out=[];
    for(let j=0;j<lg.b;j++){
      const si=tr[5][j];if(si===x.f.i)continue;
      const st=TT.stops[si],d=distM(o[0],o[1],st[1],st[2]);
      if(si!==pk&&(d>x.f.d+1000||d>lim))continue;   // a stop picked on the map is kept wherever it is
      const wf=Math.round(d/WALKSPD),ts=tr[6][j];
      if(!arr&&ts<t0+wf)continue;
      const y={...x,f:{i:si,d,o:si},ts,legs:[{...lg,a:j},...x.legs.slice(1)],alts:null,sc:arr?-(ts-wf):x.sc};
      if(x.c)y.c={...x.c,r:{...x.c.r,ts}};
      out.push(y);
    }
    const r=out.slice(0,8),p=out.find(y=>y.f.i===pk);if(p&&!r.includes(p))r.push(p);return r;
  };
  const fin=[];
  for(const [key,x0] of best){
    let x=x0;const k=(ov?'T':'')+key;
    const pk=jny.board[k];x0.alts=altsFor(x0,pk);
    if(pk!=null&&pk!==x0.f.i){const a=x0.alts.find(y=>y.f.i===pk);if(a){a.alts=[x0,...x0.alts.filter(y=>y!==a)];x=a}}
    x.key=k;fin.push(x);
  }
  const all=fin.sort((a,b)=>a.sc-b.sc||a.legs.length-b.legs.length);
  // Every way is kept, even a change journey that arrives after a slow direct bus: it may leave when you actually want to.
  return jny.direct?all.filter(x=>x.legs.length===1):all;
}
function renderOptions(res,tb,T,later,arr,nowS,todayUK,tomUK,pre){
  // Automatic: direct buses if there are any; if not, journeys with one change, and two changes when that finds nothing. Buttons widen it by hand.
  {const sig=[jny.from,jny.to,jny.when,jny.day,jny.arrive,jny.useStop,jny.maxWalk,tb?1:0].join('|');
   if(jny._sig!==sig){jny._sig=sig;jny.showChg=false;jny.more=false;jny.autoMore=false}}
  jny.direct=false;
  const more=!!jny.more;
  const W=fn=>runWith(tb,fn),ov=tb?TOMO:null;
  const fo=ov?ov.from:jny.fromOpts,to=ov?ov.to:jny.toOpts;
  let pool=planOptions(T,later,arr,nowS,ov,pre,more);
  const hasDirect=pool.some(x=>x.legs.length===1),when=arr?'in time':later?'around then':'in the next hour';
  if(!pool.length&&!more&&!jny.autoMore){jny.more=true;jny.autoMore=true;setTimeout(()=>{if(pageOpen==='journey')jRun(true)},0);return}   // nothing with one change either: look for two
  const grouped=more||(hasDirect&&jny.showChg);   // a mix of direct and change journeys is shown in groups
  let autoNote='';
  if(hasDirect&&!jny.showChg&&!more)pool=pool.filter(x=>x.legs.length===1);
  else if(!hasDirect&&pool.length)autoNote=jny.autoMore?`No direct bus or one-change journey ${when}, showing journeys with up to two changes`:`No direct bus ${when}, showing journeys with one change`;
  else if(hasDirect&&!more)autoNote='';
  if(jny.sort==='chg')pool=pool.map((x,k)=>[x,k]).sort((a,b)=>a[0].legs.length-b[0].legs.length||a[1]-b[1]).map(a=>a[0]);
  else if(jny.sort==='walk')pool=pool.map((x,k)=>[x,k]).sort((a,b)=>optMetrics(a[0]).walk-optMetrics(b[0]).walk||a[1]-b[1]).map(a=>a[0]);
  // More changes: grouped by number of changes (the sort still orders each group), so far journeys are not crowded out by short ones.
  let items;
  if(grouped){items=[];for(const n of [1,2,3]){const g=pool.filter(x=>x.legs.length===n);items.push(...g.slice(0,n===1?4:3))}}
  else items=pool.slice(0,6);
  lastBusBest=items.length?Math.min(...items.map(x=>x.there)):Infinity;   // trains.js compares the train plan against this
  const mets=items.map(optMetrics),minDur=Math.min(...mets.map(m=>m.dur)),minWalk=Math.min(...mets.map(m=>m.walk));
  res.innerHTML='';
  const fl=jny.fromLabel||stopName(jny.from),tl=jny.toLabel||stopName(jny.to);
  jWarnings(res,todayUK,tomUK,later);
  res.append(optTools(),shiftRow());
  if(autoNote){const d=document.createElement('div');d.className='jauto';d.textContent=autoNote;res.append(d)}
  const cur=fo&&to&&fo.label&&to.label?{kind:'route',name:(fo.label||fl)+' → '+(to.label||tl),from:{lat:fo.lat,lon:fo.lon,label:fo.label},to:{lat:to.lat,lon:to.lon,label:to.label},when:later?jny.when:null,arrive:!!(later&&jny.arrive)}:null;
  const exR=()=>cur&&savedJ.find(x=>sameRoute(x,cur)),refresh=[];
  const ends={f:fo?[fo.lat,fo.lon]:null,t:to?[to.lat,to.lon]:null};
  // One card builder for every plan: bus plans, and (with `ext`, from trains.js) a bus + train plan, so both get the same buttons and boxes.
  // ext: {num, endsX, destName, desc, arrive, arrCls, tail(card,note,legRow), open()} for a bus + train plan.
  const mkCard=(x,i,ext)=>{
    const endsX=ext?ext.endsX:ends;
    const wf=Math.round(x.f.d/WALKSPD),card=document.createElement('div');card.className='jcard';
    const hd=document.createElement('div');hd.className='jh';
    const b=document.createElement('b'),nb=document.createElement('span');nb.className='onum';nb.textContent=i+1;nb.style.background=OPT_COLS[i%OPT_COLS.length];
    if(ext){nb.textContent=ext.num;nb.style.background='#00897b'}
    b.append(nb,document.createTextNode(`Leave ${hhmm(x.ts-wf)} · there ${hhmm(ext?ext.arrive:x.there)}`));
    const lv=Math.round((x.ts-wf-nowS)/60);
    const sm=document.createElement('small');sm.textContent=(!later&&lv<=60?(lv<=0?'leaving now · ':`leaves in ${lv} min · `):'')+`${Math.max(1,Math.round((x.there-(x.ts-wf))/60))} min · ${ext?ext.desc:chgWord(x.legs.length-1)}`;
    hd.append(b,sm);card.append(hd);
    {const tg=[];if(!ext&&items.length>1&&mets[i].dur===minDur)tg.push('⚡ Fastest');if(items.length>1&&mets[i].walk===minWalk&&minWalk<Math.max(...mets.map(m=>m.walk)))tg.push('🚶 Least walking');
     if(tg.length){const d=document.createElement('div');d.className='jtags';d.textContent=tg.join('  ·  ');card.append(d)}}
    const note=t=>{const d=document.createElement('div');d.className='jchg';d.textContent=t;card.append(d)};
    if(x.f.d>=40)note(`Walk about ${walkMin(x.f.d)} min to ${stopName(x.f.i)}`);
    if(x.alts&&x.alts.length){
      const row=document.createElement('div');row.className='jopt';const lb=document.createElement('small');lb.textContent='Board at';
      const sel=document.createElement('select');sel.setAttribute('aria-label','Choose where to board this bus');
      for(const y of [x,...x.alts].sort((a,b)=>a.ts-b.ts)){const o=document.createElement('option');o.value=y.f.i;o.textContent=`${stopName(y.f.i)} · ${walkMin(y.f.d)} min walk (${Math.max(10,Math.round(y.f.d/10)*10)} m) · bus ${hhmm(y.ts)}`;if(y===x)o.selected=true;sel.append(o)}
      {const om=document.createElement('option');om.value='__map';om.textContent='🚏 Pick stop on map…';sel.append(om)}
      sel.onclick=e=>e.stopPropagation();sel.onchange=()=>{
        if(sel.value==='__map'){sel.value=x.f.i;pickBoard={x};startPick('board');pickKey='board';   // startPick closes the page; draw this bus's stops so you can see which to tap
          const lg=x.legs[0];for(let j=0;j<lg.b;j++){const st=TT.stops[lg.tr[5][j]];L.circleMarker([st[1],st[2]],{pane:'pickpane',radius:8,weight:3,color:'#fff',fillColor:'#1a73e8',fillOpacity:1,interactive:false}).addTo(pickMarks)}
          if(pickMarks.getLayers().length)map.fitBounds(L.latLngBounds(pickMarks.getLayers().map(m=>m.getLatLng())).pad(.3),{animate:false});return}
        jny.board[x.key]=+sel.value;jRun(true)}; // plan again, so tomorrow's timetable is set up the same way as the first time
      row.append(lb,sel);card.append(row);
    }
    if(x.legs.length===1){
      card.append(legRow(x.legs[0].tr,`${hhmm(x.ts)} ${stopName(x.f.i)} → ${hhmm(x.arrT)} ${stopName(x.t.i)}`));
    }else if(x.legs.length>2){
      // Two changes: each bus and each change worked out from the buses themselves.
      x.legs.forEach((lg,k)=>{
        const s=lg.tr[5],tt=lg.tr[6];
        if(k){const pl=x.legs[k-1],a=pl.tr[5][pl.b],b=s[lg.a],wait=tt[lg.a]-pl.tr[6][pl.b];
          if(a===b)note(`Change at ${stopName(a)} · ${Math.max(1,Math.round(wait/60))} min wait`);
          else{const dd=distM(TT.stops[a][1],TT.stops[a][2],TT.stops[b][1],TT.stops[b][2]);note(`Change: walk ${Math.round(dd/10)*10} m to ${stopName(b)} · ${Math.max(1,Math.round((wait-dd/WALKSPD)/60))} min to spare`)}}
        card.append(legRow(lg.tr,`${hhmm(tt[lg.a])} ${stopName(s[lg.a])} → ${hhmm(tt[lg.b])} ${stopName(s[lg.b])}`));
      });
    }else{
      const c=x.c;
      card.append(legRow(c.r.tr,`${hhmm(c.r.ts)} ${stopName(x.f.i)} → ${hhmm(c.a1)} ${stopName(c.X)}`));
      note(c.Y===c.X?`Change at ${stopName(c.X)} · ${Math.max(1,Math.round((c.d2-c.a1)/60))} min wait`:`Change: walk ${Math.round(c.dd/10)*10} m to ${stopName(c.Y)} · ${Math.max(1,Math.round((c.d2-c.a1-c.dd/WALKSPD)/60))} min to spare`);
      card.append(legRow(c.o.tr,`${hhmm(c.d2)} ${stopName(c.Y)} → ${hhmm(c.arr)} ${stopName(x.t.i)}`));
    }
    if(x.t.d>=40)note(`Walk about ${walkMin(x.t.d)} min to ${ext?ext.destName:tl}`);
    if(ext)ext.tail(card,note,legRow);
    {const sv=document.createElement('div');sv.className='jsavrow';const pn=document.createElement('div');pn.className='jpanel';pn.hidden=true;let shown=null;const grp={};
     let inf;const getInf=()=>inf||(inf=W(()=>showJourney(x.legs,x.walk,endsX,null,true,ext&&ext.jext)));
     let ai=null;const info=()=>ai||(ai=W(()=>alertInfo(x.legs[0]))),wm=x.f.d>=40?walkMin(x.f.d):0;
     const oneOn=()=>{const t=getInf();return !!(t&&tripSaved(t))},repOn=()=>!!(cur&&exR());
     const group=k=>{const g=document.createElement('div');g.className='jsavrow';g.hidden=true;grp[k]=g;pn.append(g);return g};
     const choice=(g,get,flip,on,off)=>{const bt=document.createElement('button');const up=()=>{bt.textContent=get()?on:off;bt.classList.toggle('sel',!!get())};up();refresh.push(up);bt.onclick=async e=>{e.stopPropagation();bt.disabled=true;await flip();bt.disabled=false;refresh.forEach(f=>f())};g.append(bt)};
     const top=(k,lab)=>{const bt=document.createElement('button');const up=()=>{const [t,on]=lab();bt.textContent=t+' ▾';bt.classList.toggle('sel',on)};up();refresh.push(up);
       bt.onclick=e=>{e.stopPropagation();shown=shown===k?null:k;for(const q in grp)grp[q].hidden=shown!==q;pn.hidden=!shown};sv.append(bt)};
     {const g=group('save');
      choice(g,oneOn,()=>{const t=getInf();if(t)toggleTrip(t)},'★ One-off saved','☆ One-off (this exact trip)');
      if(cur)choice(g,repOn,()=>{const e=exR();if(e)savedJ=savedJ.filter(y=>y!==e);else if(window.btEditRepeat&&savedJ.some(y=>y.id===window.btEditRepeat)){const k=savedJ.findIndex(y=>y.id===window.btEditRepeat);savedJ[k]={...cur,id:savedJ[k].id,name:savedJ[k].name};window.btEditRepeat=null;toastMsg('Repeat updated with the new places'+((srv.commutes||[]).some(q=>q.jid===savedJ[k].id)?'. Its daily alert still uses the old stops: turn it off and set it again':''))}else savedJ.push({...cur,id:Date.now().toString(36)});saveJ()},'★ Repeat saved','☆ Repeat (plan again each time)');
      top('save',()=>{const on=oneOn()||repOn();return [on?'★ Saved':'☆ Save',on]})}
     if(API){const g=group('alert');
      const cap=document.createElement('small');cap.style.cssText='flex:1 1 100%';try{const i=info();cap.textContent=`Alert for the bus: ${i.route} · ${hhmm(i.at)} ${i.sname}. Options that start with this bus share it.`}catch(e){}g.append(cap);
      choice(g,()=>{try{return alertOn(info(),false)}catch(e){return false}},()=>planAlert(info(),false,wm),'✓ 🔔 Remind (3 min before)','🔔 Remind (3 min before)');
      choice(g,()=>{try{return alertOn(info(),true)}catch(e){return false}},()=>planAlert(info(),true,wm),`✓ 🚶 Leave alert (${wm} min walk + 5)`,`🚶 Leave alert (${wm} min walk + 5)`);
      let oi=null;const offI=()=>oi||(oi=W(()=>offList(x.legs,info().date))),gl=x.legs.length>1?'alerts':'alert';   // one Get off alert per bus of this option
       choice(g,()=>{try{return offOn(offI())}catch(e){return false}},()=>toggleOff(offI(),info().date,jny.day),`✓ 🚏 Get off ${gl}`,`🚏 Get off ${gl} (before ${x.legs.length>1?'each stop':'your stop'})`);
      top('alert',()=>{let on=false;try{const i=info();on=alertOn(i,false)||alertOn(i,true)||offOn(offI())}catch(e){}return [on?'🔔 Alert on':'🔔 Alert',on]})}
     const rp=reportBtn(()=>{const L=[`Journey: ${fl} to ${tl}`,`When asked: ${jny.day?'tomorrow ':''}${later?(arr?'arrive by ':'leave after ')+hhmm(jny.when):'now'}`,`Option ${i+1}: leave ${hhmm(x.ts-wf)}, arrive ${hhmm(x.there)}, ${chgWord(x.legs.length-1)}`,`Board: ${stopName(x.f.i)} (${walkMin(x.f.d)} min walk) at ${hhmm(x.ts)}`];
       if(x.legs.length===1)L.push(`Bus ${x.legs[0].tr[0]} to ${stopName(x.t.i)} at ${hhmm(x.arrT)}`);else if(x.legs.length>2)x.legs.forEach((lg,k)=>L.push(`Bus ${k+1}: ${lg.tr[0]} ${stopName(lg.tr[5][lg.a])} ${hhmm(lg.tr[6][lg.a])} to ${stopName(lg.tr[5][lg.b])} ${hhmm(lg.tr[6][lg.b])}`));else{const c=x.c;L.push(`Bus ${c.r.tr[0]} to ${stopName(c.X)} at ${hhmm(c.a1)}`,`Change to ${c.o.tr[0]} at ${stopName(c.Y)} ${hhmm(c.d2)}, arrive ${hhmm(c.arr)}`)}
       L.push(`What I expected: (write here)`,`Settings: sort ${jny.sort}, walk ${jny.maxWalk||'any'}, change wait ${jny.maxWait}, start stop ${jny.useStop||'nearest'}`);return L},'⚑');rp.title='Report wrong time';rp.setAttribute('aria-label','Report wrong time');sv.append(rp);
     card.append(sv,pn)}
    {const go=document.createElement('div');go.className='jgo';const l=document.createElement('span');l.innerHTML=MAPICO(14);l.append('Route & times ›');const r=document.createElement('small');
     const dl=LIVE.get(x.tis[0]),mn=dl==null?0:Math.round(dl/60);r.textContent=later||tb?'scheduled':dl==null?'scheduled':mn>=2?`live · ${mn} min late`:'live · on time';go.append(l,r);card.append(go)}
    card.style.cursor='pointer';card.onclick=ext?ext.open:()=>W(()=>showJourney(x.legs,x.walk,ends,optNav(items,i,ends,W)));
    return card;
  };
  optCardMaker=mkCard;
  if(!items.length){pempty(res,'🚏',arr?'Nothing gets you there in time':later?(more?'No journey with up to two changes in that hour':'No bus or one-change journey in that hour'):(more?'No journey with up to two changes in the next hour':'No bus or one-change journey in the next hour'),jny.maxWalk?'Try a longer walk, or a different time.':'Try a different time, or a different place.');tomorrowBtn(res);res.append(shiftRow());return}
  mapBtn(res,'Show all on map',()=>showOptionsMap(items,ends,W),'jtool');
  items.forEach((x,i)=>{
    if(grouped&&(!i||x.legs.length!==items[i-1].legs.length)){const gh=document.createElement('div');gh.className='jgrp';gh.textContent={1:'Direct',2:'1 change',3:'2 changes'}[x.legs.length];res.append(gh)}
    res.append(mkCard(x,i,null));
  });
  if(hasDirect&&!jny.showChg&&!more){const b=document.createElement('button');b.type='button';b.className='jwiden';b.textContent='Show journeys with a change';b.onclick=()=>{jny.showChg=true;jRun()};res.append(b)}
  else if(!hasDirect&&!more){const b=document.createElement('button');b.type='button';b.className='jwiden';b.textContent='Look for journeys with two changes';b.onclick=()=>{jny.more=true;jRun()};res.append(b)}
  res.append(shiftRow());
}
function showOptionsMap(items,ends,W){
  W(()=>{
    clearJRoute();const g=L.layerGroup(),all=[],SHL=[],WLK=[],st=i=>[TT.stops[i][1],TT.stops[i][2]];
    items.forEach((x,i)=>{
      const col=OPT_COLS[i%OPT_COLS.length];
      for(const lg of x.legs){
        const pts=lg.tr[5].slice(lg.a,lg.b+1).map(st);all.push(...pts);
        const pw=L.polyline(pts,{color:'#fff',weight:8,opacity:.9}).addTo(g),pc=L.polyline(pts,{color:col,weight:4,opacity:.9}).addTo(g);SHL.push({key:lg.tr[7],ln:lg.tr[0],A:pts[0],B:pts[pts.length-1],pls:[pw,pc]});
      }
      for(const w of (x.legs.length>2?legWalks(x.legs):[x.walk])){if(!w)continue;const wp=L.polyline([st(w[0]),st(w[1])],{color:'#5f6368',weight:3,dashArray:'2 7'}).addTo(g);WLK.push({A:st(w[0]),B:st(w[1]),pl:wp})}
      const lg0=x.legs[0],p0=st(lg0.tr[5][lg0.a]);
      L.marker(p0,{zIndexOffset:800+i,title:'Option '+(i+1),icon:L.divIcon({className:'jopt-ico',iconSize:[26,26],iconAnchor:[13,13],html:(()=>{const sp=document.createElement('span');sp.style.background=col;sp.textContent=i+1;return sp})()})})
        .bindTooltip(`${i+1}: ${lg0.tr[0]} from ${stopName(x.f.i)}`,{direction:'top',offset:[0,-12]}).on('click',()=>W(()=>showJourney(x.legs,x.walk,ends,optNav(items,i,ends,W)))).addTo(g);
    });
    for(const [pt,col,txt] of [[ends.f,'#1e8e3e','Start'],[ends.t,'#d93025','Destination']]){
      if(!pt)continue;all.push(pt);
      L.circleMarker(pt,{radius:7,weight:3,color:'#fff',fillColor:col,fillOpacity:1}).bindTooltip(txt,{permanent:true,direction:'top',offset:[0,-8],className:'jtip'}).addTo(g);
    }
    g.addTo(map);jLayer=g;closePage();jbar.firstChild.textContent='Tap a numbered option';jbar.hidden=false;
    upgradeShapes(SHL,g);
    // Change walks start as straight dotted lines and turn into the street route (pink, solid) as each one arrives.
    for(const j of WLK)walkRoute(j.A,j.B).then(w=>{if(w&&w.line&&jLayer===g){j.pl.setLatLngs(w.line);j.pl.setStyle({color:WALKCOL,dashArray:null,weight:4})}}).catch(()=>{});
    map.fitBounds(L.latLngBounds(all),{padding:[50,50],maxZoom:16});
  });
}
setInterval(()=>{if(pageOpen==='journey'&&jny.when==null&&jny.from>=0&&jny.to>=0)jRun(true)},C.REFRESH_SECONDS*1000);

// Commutes sheet (option C, 9 Dec): a pull-up sheet over the map that lists your saved repeats, nearest time first, with the next bus and a ▶ Start button each.
// It reuses routeStatus() (the same text as the Saved repeat cards), hides itself behind pages, the stop sheet, the plan bar and the guide, and shows the weather at home.
var csShift=null,csShiftAt=0,csOver={},csOpen=true,csShown=false,csBtn=null,csWx='',csWxT=0,csEl=null;
function csButton(){   // the Regular trips button (a clock) in the right-hand stack; it opens and closes the commutes sheet
  if(csBtn)return csBtn;const lay=document.getElementById('lay');if(!lay)return null;
  csBtn=document.createElement('button');csBtn.id='trips';csBtn.type='button';csBtn.hidden=true;csBtn.title='Regular trips';csBtn.setAttribute('aria-label','Regular trips');
  csBtn.innerHTML='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  csBtn.onclick=()=>{csShown=!csShown;drawCommute()};lay.after(csBtn);return csBtn}
function csBusy(){const q=id=>{const e=document.getElementById(id);return !!e&&!e.hidden};return !!pageOpen||q('sheet')||q('jsheet')||q('jnav')}
async function csWeather(){
  if(!API||Date.now()-csWxT<900000)return;csWxT=Date.now();
  try{const p=homeWorkPt('home');if(!p)return;const d=await api('GET',`/weather?lat=${p.lat.toFixed(4)}&lon=${p.lon.toFixed(4)}`);if(d&&d.now)csWx=`${d.now.ic||''} ${d.now.temp!=null?Math.round(d.now.temp)+'°C':''}`.trim()}catch(e){logErr('commute weather',e&&e.message||e)}
}
// Today's shift for the top of the sheet: one big Leave at time. Safe = still there on time if the latest bus doesn't turn up; Latest = the last bus that gets you in.
function csShiftLoad(){
  if(!window.drawShiftsPage||!drawShiftsPage.today||Date.now()-csShiftAt<30000)return;csShiftAt=Date.now();
  drawShiftsPage.today().then(v=>{const a=JSON.stringify(csShift&&[csShift.kind,csShift.res&&csShift.res.chk]),b=JSON.stringify(v&&[v.kind,v.res&&v.res.chk]);csShift=v;if(a!==b)drawCommute()}).catch(()=>{})
}
function csShiftCard(){
  const v=csShift;if(!v)return null;
  const mode=(()=>{try{return localStorage.getItem('bt-shmode')==='latest'?'latest':'safe'}catch(e){return'safe'}})();
  const c=document.createElement('div');c.className='csshift';
  const tg=document.createElement('div');tg.className='csstag';tg.textContent=`Today · ${v.kind==='7'?'7 am':'8 am'} shift, start ${v.start}`;c.append(tg);
  const r=v.res,ch=r&&r.chk,hm=s=>{s=Math.round(s/60);return String(Math.floor(s/60)%24).padStart(2,'0')+':'+String(s%60).padStart(2,'0')};
  const sm=(t,cls)=>{const e=document.createElement('div');e.className='csssm'+(cls?' '+cls:'');e.textContent=t;return e};
  if(!ch){c.append(sm('Not checked: no timetable for today, so no leave time. It is not a sign the buses are fine.'));return c}
  if(!ch.in.n){c.append(sm('No bus gets you in by '+v.start+'. Time to sort a lift.','bad'));return c}
  const nowS=ukSvc(new Date()),haveSafe=ch.in.safe!=null,passed=haveSafe&&ch.in.safe<nowS&&ch.in.leave>=nowS,useSafe=mode==='safe'&&haveSafe&&!passed;
  const leave=useSafe?ch.in.safe:ch.in.leave,arr=useSafe?ch.in.safeArrive:ch.in.arrive;
  const big=document.createElement('div');big.className='csslv';big.textContent='Leave at '+hm(leave);c.append(big);
  c.append(sm('Arrive '+hm(arr)+' · '+Math.max(0,Math.round((r.start-arr)/60))+' min to spare'));
  const seg=document.createElement('div');seg.className='csseg';
  for(const [k,l] of [['safe','Safe'],['latest','Latest']]){const b=document.createElement('button');b.type='button';b.className=(k===(useSafe?'safe':'latest')?'on':'');b.textContent=l;b.setAttribute('aria-pressed',String(b.className==='on'));
    b.onclick=()=>{try{localStorage.setItem('bt-shmode',k);try{prefsPush&&prefsPush()}catch(e){}}catch(e){}drawCommute()};seg.append(b)}
  c.append(seg);
  if(passed)c.append(sm('The safe time has passed. Leave by '+hm(ch.in.leave)+' to catch the last bus that gets you in.','bad'));
  else if(!haveSafe)c.append(sm('No safe option: only one bus gets you in on time. If it doesn\'t turn up you will be late.','bad'));
  else c.append(sm(useSafe?'Latest: leave '+hm(ch.in.leave)+' (arrive '+hm(ch.in.arrive)+').':'Safe: leave '+hm(ch.in.safe)+' (arrive '+hm(ch.in.safeArrive)+').'));
  c.append(sm('Scheduled times, not live ones.'));
  return c;
}
function csGap(){try{const pin=(typeof pinEl!=='undefined'&&pinEl&&!pinEl.hidden)?pinEl:null;if(pin&&csShown)pin.hidden=true;const e=csEl&&!csEl.hidden?csEl:(pin&&!pin.hidden?pin:null);document.documentElement.style.setProperty('--cs',(e?e.offsetHeight+8:0)+'px')}catch(e){}}   // lifts the map's own bottom controls (bus key, scale) above this sheet
function drawCommute(){
  try{
    if(!csEl){csEl=document.createElement('div');csEl.id='csheet';csEl.hidden=true;document.body.append(csEl)}
    const list=(typeof savedJ!=='undefined'?savedJ:[]).filter(x=>x.kind==='route'&&x.from&&x.to);
    const cb=csButton();if(cb)cb.hidden=!TT||!list.length;
    if(csBusy())csShown=false;   // opening a plan, stop or page closes the sheet
    if(cb)cb.classList.toggle('on',csShown);
    if(!TT||!list.length||!csShown||csBusy()){csEl.hidden=true;csGap();return}
    csWeather();csShiftLoad();
    const nowS=ukSvc(new Date());
    list.sort((a,b)=>(a.when==null?1e9:(a.when-nowS+86400)%86400)-(b.when==null?1e9:(b.when-nowS+86400)%86400));
    const top=list.slice(0,3).map(v=>{const o=csOver[v.name+'|'+v.from.lat+'|'+v.to.lat];return o===undefined?v:Object.assign({},v,{when:o,_k:v.name+'|'+v.from.lat+'|'+v.to.lat,_chg:1})}),rows=top.map(sv=>({sv,st:csOpen?routeStatus(sv):null}));   // the plans are only worked out while the sheet is open
    csEl.replaceChildren();
    const h=document.createElement('button');h.type='button';h.className='cshd';h.setAttribute('aria-expanded',String(csOpen));
    const g=document.createElement('span');g.className='csgrab';
    const t=document.createElement('span');t.className='cstt';t.textContent=csOpen?`Commutes · ${dayWord(ukToday())}`:`Commutes · ${rows[0].sv.name}`;
    const w=document.createElement('span');w.className='csw';w.textContent=csWx;
    h.append(g,t,w);h.onclick=()=>{csShown=false;drawCommute()};csEl.append(h);
    const shc=csOpen?csShiftCard():null;if(shc)csEl.append(shc);
    if(csOpen){
      for(const {sv,st} of rows){
        const r=document.createElement('div');r.className='csrow';
        const b=document.createElement('div');b.className='csbody';
        const n=document.createElement('b');n.append(sv.name+' · ');
        // The time is a chip holding a see-through time input: tap it, pick a new time and this row is worked out again for it (today only; the saved trip is unchanged).
        const ch=document.createElement('label');ch.className='cstime';ch.append((sv.when!=null?`${sv.arrive?'arrive by ':'leave '}${hhmm(sv.when)}`:'leave now')+' ✎');
        const ti=document.createElement('input');ti.type='time';ti.className='cstin';ti.setAttribute('aria-label','Change the time for '+sv.name);
        if(sv.when!=null)ti.value=`${String(Math.floor(sv.when/3600)%24).padStart(2,'0')}:${String(Math.floor(sv.when%3600/60)).padStart(2,'0')}`;
        ti.onclick=e=>e.stopPropagation();ch.onclick=e=>e.stopPropagation();
        ti.onchange=()=>{const m=/^(\d\d):(\d\d)$/.exec(ti.value);if(!m)return;csOver[sv._k||sv.name+'|'+sv.from.lat+'|'+sv.to.lat]=+m[1]*3600+(+m[2])*60;drawCommute()};
        ch.append(ti);if(sv._chg){const r=document.createElement('button');r.type='button';r.className='cstime cstreset';r.textContent='↺ usual';r.setAttribute('aria-label','Back to the usual time');r.onclick=e=>{e.stopPropagation();delete csOver[sv._k];drawCommute()};n.append(ch,' ',r)}else n.append(ch);
        const s=document.createElement('small');s.textContent=st?(shc&&!st.bad?st.text.replace(/Next bus:.*$/,'').trim():st.text):'Not available yet';if(st&&st.bad)s.className='bad';if(shc&&!s.textContent)s.hidden=true;
        b.append(n,s);b.onclick=()=>openSavedRoute(sv);
        const go=document.createElement('button');go.type='button';go.className='csgo';go.textContent='▶ Start';go.setAttribute('aria-label','Start the guide for '+sv.name);go.onclick=()=>followSaved(sv);
        r.append(b,go);csEl.append(r);
      }
    }
    csEl.hidden=false;csGap();
  }catch(e){logErr('commute sheet',e&&e.message||e)}
}
setInterval(drawCommute,30000);setTimeout(drawCommute,6000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)setTimeout(drawCommute,300)});
