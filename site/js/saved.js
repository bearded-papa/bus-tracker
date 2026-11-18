// ---- Saved places, recent places, saved routes and saved trips (kept on this device) ----
let myPlaces=lsGet('bt-myplaces',[]),recents=lsGet('bt-recents',[]),savedJ=lsGet('bt-jsaved',[]);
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
  const pb=document.getElementById('pins');if(pb){pb.classList.toggle('off',pinsOnlyHW);pb.title=pinsOnlyHW?'Showing only Home and Work (tap to show all saved places)':'Showing all saved places (tap to show only Home and Work)'}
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
  const go=key=>()=>{map.closePopup();if(!TT){say('No timetable yet. Open Map data first.');return}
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
  lsSet('bt-jsaved',savedJ);lsSet('bt-myplaces',myPlaces);lsSet('bt-recents',recents);
  try{drawPins();if(pageOpen==='stops')drawStopsPage()}catch(e){}
  if(!API||!jReady)return;
  const mk=()=>({items:savedJ,myplaces:myPlaces,recents});
  while(JSON.stringify(mk()).length>15000&&savedJ.some(x=>x.kind==='trip'))savedJ.splice(savedJ.findIndex(x=>x.kind==='trip'),1);
  api('PUT','/journeys',mk()).catch(()=>{});
}
function adoptJ(sj,first){
  if(!sj)return;
  const has=(sj.items&&sj.items.length)||(sj.myplaces&&sj.myplaces.length)||(sj.recents&&sj.recents.length);
  if(first&&!has){jReady=true;if(savedJ.length||myPlaces.length||recents.length)saveJ();return}
  jReady=true;if(!has)return;
  if(JSON.stringify([sj.items||[],sj.myplaces||[],sj.recents||[]])===JSON.stringify([savedJ,myPlaces,recents]))return;
  savedJ=sj.items||[];myPlaces=sj.myplaces||[];recents=sj.recents||[];
  lsSet('bt-jsaved',savedJ);lsSet('bt-myplaces',myPlaces);lsSet('bt-recents',recents);
  drawPins();if(pageOpen==='saved'||pageOpen==='trips')drawSavedPage();if(pageOpen==='stops')drawStopsPage()
}
function addRecent(p){if(!p||p.lat==null||!p.label||p.label==='My location')return;recents=[{label:p.label,lat:p.lat,lon:p.lon},...recents.filter(x=>!samePt(x,p))].slice(0,6);saveJ()}
// A saved trip is one particular bus journey: it disappears once its arrival time has passed.
function pruneSaved(){const k=savedJ.length;savedJ=savedJ.filter(x=>x.kind!=='trip'||x.expires>Date.now());if(savedJ.length!==k)saveJ()}
const sameRoute=(a,b)=>a.kind==='route'&&b.kind==='route'&&samePt(a.from,b.from)&&samePt(a.to,b.to)&&(a.when||0)===(b.when||0)&&!!a.arrive===!!b.arrive;
// A saved route is planned again on the timetable in use today, and says when nothing runs.
function routeStatus(sr){
  const sv={f:jny.from,t:jny.to,fo:jny.fromOpts,to:jny.toOpts,mw:jny.maxWalk,d:jny.direct};
  try{
    if(!TT)return null;
    const fo=stopsNear(sr.from.lat,sr.from.lon),to=stopsNear(sr.to.lat,sr.to.lon);
    if(!fo.length||!to.length)return{bad:true,text:'Outside your downloaded map area'};
    jny.fromOpts={lat:sr.from.lat,lon:sr.from.lon,label:sr.from.label,list:fo};jny.toOpts={lat:sr.to.lat,lon:sr.to.lon,label:sr.to.label,list:to};
    jny.from=fo[0].i;jny.to=to[0].i;jny.maxWalk=0;jny.direct=false;
    const nowS=ukSvc(new Date()),kToday=TT.date?dayDiff(ukToday(),TT.date):0,off=86400*(kToday>=0&&kToday<=1?kToday:0);
    let T=sr.when!=null?sr.when+off:null,arr=false;
    if(sr.arrive&&T!=null){arr=true;if(T<=nowS)return{bad:false,text:'Arrival time has passed for today'}}
    else if(T==null||T<=nowS+300)T=nowS;
    const items=planOptions(T,true,arr,nowS,null),old=TT.date&&TT.date!==ukToday()?`⚠ Timetable is for ${dayWord(TT.date)}. `:'';
    if(!items.length)return{bad:true,text:old+(sr.when!=null?`No bus on this route ${sr.arrive?'in time':'around '+hhmm(sr.when)} today`:'No bus on this route in the next hour')};
    const x=items[0],wf=Math.round(x.f.d/WALKSPD);
    return{bad:false,text:old+`Next bus: leave ${hhmm(x.ts-wf)} · there ${hhmm(x.there)}${x.legs.length>1?' · 1 change':''}`};
  }catch(e){return null}finally{jny.from=sv.f;jny.to=sv.t;jny.fromOpts=sv.fo;jny.toOpts=sv.to;jny.maxWalk=sv.mw;jny.direct=sv.d}
}
// Alerts for a saved journey: the server makes a commute rule (first bus after / before your time, on the days you pick).
// With "Leave alert" it messages you walk-to-the-stop + 5 min before that bus instead of 3 min before. Direct buses only.
// Which stop a daily alert watches, and (for a leave-at journey with a change) the line to follow. If the planner's remembered "Start from"
// stop (jny.useStop, e.g. Fartown Bar) is within 1500 m of the start, use it, so the alert allows the walk you really make; else the nearest stop.
// A direct bus from the stop to the stop nearest the end means no line is needed (the Pi's own test); otherwise the first bus of the planned journey from that stop.
function alertStart(sv,secs){
  const sj={f:jny.from,t:jny.to,fo:jny.fromOpts,to:jny.toOpts,mw:jny.maxWalk,d:jny.direct,u:jny.useStop};
  try{
    const fo=stopsNear(sv.from.lat,sv.from.lon),to=stopsNear(sv.to.lat,sv.to.lon);
    if(!fo.length||!to.length)return null;
    const C=[];if(jny.useStop)TT.stops.forEach((st,i)=>{if(stopName(i)===jny.useStop){const d=distM(sv.from.lat,sv.from.lon,st[1],st[2]);if(d<=1500)C.push({i,d,o:i})}});
    C.sort((p,q)=>p.d-q.d);
    const z=to[0].i,direct=a=>TT.trips.some(tr=>{const j=tr[5].indexOf(a);if(j<0||tr[5].lastIndexOf(z)<=j)return false;return secs==null||(tr[6][j]>=secs+off-60&&tr[6][j]<=secs+off+3600)});   // for a leave-at time only a direct bus within an hour of it counts, not one late in the evening
    const nowS=ukSvc(new Date()),kToday=TT.date?dayDiff(ukToday(),TT.date):0,off=86400*(kToday>=0&&kToday<=1?kToday:0);
    const cand=[...C,fo[0]],dc=cand.find(c=>direct(c.i));
    if(dc)return{st:dc,line:''};
    for(const c of cand){
      if(sv.arrive||secs==null)continue;
      jny.fromOpts={lat:sv.from.lat,lon:sv.from.lon,label:sv.from.label,list:[c,...fo.filter(x=>x.i!==c.i)]};jny.toOpts={lat:sv.to.lat,lon:sv.to.lon,label:sv.to.label,list:to};
      jny.from=c.i;jny.to=z;jny.maxWalk=0;jny.direct=false;jny.useStop=null;
      const items=planOptions(secs+off,true,false,nowS,null).filter(x=>x.f.i===c.i&&x.legs.length>1);
      if(items.length)return{st:c,line:String(items[0].legs[0].tr[0]).replace(/[^A-Za-z0-9 ,-]/g,'').slice(0,30)};
    }
    return{st:fo[0],line:''};
  }catch(e){return null}finally{jny.from=sj.f;jny.to=sj.t;jny.fromOpts=sj.fo;jny.toOpts=sj.to;jny.maxWalk=sj.mw;jny.direct=sj.d;jny.useStop=sj.u}
}
async function saveJourneyAlerts(sv,o){
  try{
    if(!await loadTT()){toastMsg('The timetable is not loaded. Open Map data and download your area first.');return false}
    const f=sv.from,t=sv.to;
    if(!f||!t||typeof f.lat!=='number'||typeof t.lat!=='number'){toastMsg('This journey has no saved start or end place.');return false}
    const fl=stopsNear(f.lat,f.lon),tl=stopsNear(t.lat,t.lon);
    if(!fl.length||!tl.length){toastMsg('No bus stops near the start or end in your downloaded map area.');return false}
    let secs=null;if(!sv.arrive&&o.time){const [hh,mm]=o.time.split(':').map(Number);secs=hh*3600+mm*60}
    const r=alertStart(sv,secs),a=r?r.st:fl[0];let wmin=a.d>=40?walkMin(a.d):0;
    // the real street walk to that stop (the same pace the planner uses), if the walking router answers
    try{const wr=await walkRoute([f.lat,f.lon],[TT.stops[a.i][1],TT.stops[a.i][2]]);if(wr&&wr.dist)wmin=Math.max(1,Math.round(wr.dist/(WALKSPD*60)))}catch(e){}
    if(secs!=null)o.line=r?r.line:'';
    const res=await api('POST','/commutes',{name:String(sv.name).slice(0,30),stop:TT.stops[a.i][0],to:TT.stops[tl[0].i][0],mode:sv.arrive?'arrive':'depart',days:o.days,time:o.time,jid:sv.id,...(o.line?{route:o.line,follow:true}:{}),...(o.leave?{lead:wmin*60+LEAVE_BUFFER}:{})});
    srv.commutes=res.commutes;
    toastMsg(`Alerts set for ${o.days.map(d=>DAYN[d]).join(' ')}${o.line?` on the first ${o.line}`:''}: ${o.leave?`I'll message you ${wmin+LEAVE_BUFFER/60} min before the bus (${wmin} min walk + ${LEAVE_BUFFER/60})`:'about 3 min before the bus'}. They show on Alerts as the day comes.`);
    return true;
  }catch(e){toastMsg('Could not set the alerts: '+(e&&e.message||'error'));return false}
}
async function openSavedRoute(sr){
  // The timetable loads on demand, so wait for it (opening Saved straight after the page loads used to do nothing).
  // Anything that goes wrong is shown as a message, because the status line is hidden behind the Saved page.
  try{
    if(!await loadTT()){toastMsg('The timetable is not loaded. Open Map data and download your area first.');return false}
    const ns=ukSecs(new Date());let when=sr.when,arrive=!!sr.arrive;if(when!=null&&when<=ns+300){when=null;arrive=false}
    Object.assign(jny,{go:true,day:0,when,arrive});
    const bad=[];
    for(const [k,pl] of [['from',sr.from],['to',sr.to]]){
      const nm=pl&&pl.label||(k==='from'?'The start':'The end');
      if(!pl||typeof pl.lat!=='number'||typeof pl.lon!=='number'){bad.push(nm+' has no saved location');jny.go=false;continue}
      const o=setOpts(k,pl.lat,pl.lon,pl.label);
      if(!o.list.length){bad.push(nm+' has no bus stops in your downloaded map area');jny.go=false;continue}
      jny[k]=o.list[0].i;jny[k+'Label']=pl.label;jny[k+'Note']=''}
    if(bad.length)toastMsg(bad.join('. ')+'. Pick it in the planner.');
    jcol=jny.go;if(pageOpen==='journey')drawJourney();else openPage('journey');
    return true;
  }catch(e){toastMsg('Could not open that journey: '+(e&&e.message||'error'));return false}
}
// An alert made from a saved repeat opens this: plan that repeat now and show the option that uses the alerted bus, with its walk, ready to follow.
async function openRepeatJourney(id,route){
  try{
    const sv=savedJ.find(x=>x.kind==='route'&&x.id===id);
    if(!sv){toastMsg('That saved repeat is not on this device.');return}
    if(!await openSavedRoute(sv))return;
    if(!jny.go||jny.from<0||jny.to<0){toastMsg('Could not plan that repeat. Pick it in the planner.');return}
    const nowS=ukSecs(new Date()),fo=jny.fromOpts,to=jny.toOpts;
    const pool=planOptions(null,false,false,nowS,null);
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
    if(!await loadTT()){toastMsg('The timetable is not loaded. Open Map data and download your area first.');return}
    const tb=sv.date!==ukToday()?await loadTomorrow():null;
    if(sv.date!==ukToday()&&!(tb&&tb.TT.date===sv.date)){toastMsg('That day\'s timetable is not loaded, so the map is not available. The times are on the card.');return}
    runWith(tb,()=>{
      const legs=findLegs(sv);if(!legs){toastMsg('The timetable has changed since you saved this, so the map is not available. The times are on the card.');return}
      const wk=sv.walk?sv.walk.map(id=>TT.stops.findIndex(x=>x[0]===id)):null;
      showJourney(legs,wk&&wk[0]>=0&&wk[1]>=0?wk:null,sv.ends);
    });
  }catch(e){toastMsg('Could not show that trip on the map: '+(e&&e.message||'error'))}
}
// A small (i): hover for a tooltip on a mouse, tap to show or hide the note on a phone.
function mkInfo(text,anchor){const b=document.createElement('button');b.type='button';b.className='jinfo';b.textContent='i';b.title=text;b.setAttribute('aria-label','More information: '+text);
  const box=document.createElement('div');box.className='jinfobox';box.textContent=text;box.hidden=true;b.onclick=e=>{e.stopPropagation();box.hidden=!box.hidden};
  if(anchor){const a=document.createElement('a');a.href='manual.html#'+anchor;a.target='_blank';a.rel='noopener';a.className='jmore';a.textContent='Read more in the manual ›';a.onclick=e=>e.stopPropagation();box.append(document.createElement('br'),a)}
  return [b,box]}
function drawSavedPage(){
  const kind=pageOpen==='trips'?'trip':'route',d=document.getElementById(kind==='trip'?'ptrips':'psaved');d.innerHTML='';
  tabsBar(d,SAVED_TABS);
  pruneSaved();
  // Repeats saved before ids existed had none, so every id-less rule matched every id-less repeat. Give each one its own id.
  if(savedJ.some(x=>x.kind==='route'&&!x.id)){savedJ.forEach(x=>{if(x.kind==='route'&&!x.id)x.id=Date.now().toString(36)+Math.random().toString(36).slice(2,5)});saveJ()}
  const again=()=>drawSavedPage();
  if(!savedJ.some(x=>x.kind===kind)){
    if(kind==='trip')pempty(d,'🎫','No one-off trips saved','Tap Save one-off on a journey option in the planner to keep that exact trip with its real buses. It is removed once it has arrived.');
    else pempty(d,'🔁','No repeats saved','Tap Save repeat on an option in the planner. It will be planned again on today\'s timetable each time you open it.');
    pbtn(d,'🧭 Open the planner',()=>openPage('journey'),'jtool');return}
  const mkx=fn=>{const x=document.createElement('button');x.className='jx';x.textContent='✕';x.setAttribute('aria-label','Remove');x.onclick=e=>{e.stopPropagation();fn()};return x};
  const section=(kind,title)=>{
    const list=savedJ.filter(x=>x.kind===kind);if(!list.length)return;
    const h=document.createElement('div');h.className='phead2';h.textContent=title;d.append(h);
    for(const sv of list){
      const c=document.createElement('div');c.className='jcard jsv '+(sv.kind==='route'?'kr':'kt');
      const tag=document.createElement('div');tag.className='jtag';tag.textContent=sv.kind==='route'?'🔁 REPEAT · PLANNED AGAIN EACH TIME':'🎫 ONE-OFF · '+(sv.date===ukToday()?'TODAY':sv.date===ukTomorrow()?'TOMORROW':dayWord(sv.date).toUpperCase());c.append(tag);
      {const [ib,ibox]=mkInfo((sv.kind==='route'?'A repeat saves the two places and the time, not particular buses. Each time you open it, it is planned again on today\'s timetable. Alerts set from it work the same way every day.':'A one-off keeps this exact trip with its real buses. It is removed once it has arrived.'),'saved');tag.append(ib);c.append(ibox)}
      const hd=document.createElement('div');hd.className='jh';const b=document.createElement('b');
      const x=mkx(()=>{savedJ=savedJ.filter(y=>y!==sv);saveJ();again()});
      if(sv.kind==='route'){
        b.textContent='★ '+sv.name+(sv.when!=null?` · ${sv.arrive?'arrive by ':'leave at '}${hhmm(sv.when)}`:'');
        const ed=document.createElement('button');ed.className='jx';ed.textContent='✎';ed.setAttribute('aria-label','Rename');
        ed.onclick=e=>{e.stopPropagation();const i=document.createElement('input');i.className='jin';i.value=sv.name;i.maxLength=60;hd.replaceChildren(i);i.focus();i.select();
          const done=()=>{const v=i.value.trim();if(v)sv.name=v;saveJ();again()};i.onkeydown=k=>{if(k.key==='Enter')done()};i.onblur=done;i.onclick=k=>k.stopPropagation()};
        ed.textContent='✎ Rename';x.textContent='🗑 Delete';x.setAttribute('aria-label','Delete this repeat');ed.classList.add('jlbl');x.classList.add('jlbl','del');ed.setAttribute('aria-label','Rename this repeat');
        hd.append(b);c.append(hd);
        const st=routeStatus(sv);if(st){const t=document.createElement('div');t.className='jstat'+(st.bad?' bad':'');t.textContent=st.text;c.append(t)}
        const acts=document.createElement('div');acts.className='jacts';acts.onclick=e=>e.stopPropagation();
        acts.append(ed,x);c.append(acts);c.onclick=()=>openSavedRoute(sv);
        if(API){
          const ar=document.createElement('div');ar.className='jalr';ar.onclick=e=>e.stopPropagation();
          // Rules made from this repeat are linked by id. Older rules (made before repeats could set alerts) are matched by place:
          // their start stop is within a mile of the repeat's start, their end (if any) within a mile of its end, and same mode.
          const near=(id,pl)=>{const st=TT&&TT.stops.find(x=>x[0]===id);return !!(st&&pl&&typeof pl.lat==='number'&&distM(st[1],st[2],pl.lat,pl.lon)<=1600)};
          const mine=q=>(!!sv.id&&q.jid===sv.id)||(!q.jid&&(q.mode==='arrive')===!!sv.arrive&&near(q.stop,sv.from)&&(!q.to||near(q.to,sv.to)));
          const ex=(srv.commutes||[]).find(mine);
          if(ex){
            const chip=document.createElement('div');chip.className='jalchip';
            const cb=document.createElement('b');cb.textContent=`🔔 Daily alert ${ex.on===false?'paused':'on'}`;
            const cs=document.createElement('small');cs.textContent=`${ex.days.length===7?'Every day':ex.days.map(d=>DAYN[d]).join(' ')} · ${ex.lead?`🚶 Set-off alert${ex.mode==='arrive'?': tells you when to leave to reach':', sent by '+hhmm(ex.time)+' at the latest. Gives the latest time to set off to reach'} ${(()=>{const q=TT&&TT.stops.find(x=>x[0]===ex.stop);return q?q[3]:'the stop'})()} ${ex.mode==='arrive'?' in time for the bus':' for the bus'} (${Math.max(0,Math.round(ex.lead/60)-LEAVE_BUFFER/60)} min walk + ${LEAVE_BUFFER/60} min to get ready)`:'🔔 Time alert: tells you 3 min before the bus arrives'}`;
            chip.append(cb,cs);
            if(!ex.jid){const ol=document.createElement('small');ol.textContent='Older alert (made before repeats could be linked). Its notification will not open this journey. Turn it off, then set alerts here again.';chip.append(ol)}
            {const [ib,ibox]=mkInfo(ex.jid?'A daily alert checks the first bus for this repeat each day it is switched on and sends a notification. Pause or delete it from the Alerts page.':'This alert was made before alerts could be linked to a repeat, so the app matches it to this repeat by place. Turn it off and set alerts again here to link it properly.');cb.append(ib);chip.append(ibox)}
            const bx=document.createElement('div');bx.className='jalbtns';
            const off=document.createElement('button');off.textContent='Turn off';
            off.onclick=async()=>{try{const res=await api('DELETE','/commutes/'+ex.id);srv.commutes=res.commutes;toastMsg('Alerts turned off for '+sv.name)}catch(e){toastMsg('Could not turn them off: '+(e&&e.message||'error'))}again()};
            const lk=document.createElement('button');lk.textContent='See in Alerts';lk.onclick=()=>openPage('alerts');
            bx.append(off,lk);ar.append(chip,bx);
          }else{
            const others=(srv.commutes||[]).filter(q=>!q.jid&&!mine(q)).length;
            if(others){const nt0=document.createElement('small');nt0.textContent=`No alerts linked to this journey yet. You have ${others} older daily alert${others>1?'s':''} (not linked).`;ar.append(nt0);const lk0=document.createElement('button');lk0.className='jtool';lk0.textContent='See them in Alerts ›';lk0.onclick=()=>openPage('alerts');ar.append(lk0)}
            const open=document.createElement('button');open.textContent='🔔 Set alerts for this journey…';ar.append(open);
            const pn=document.createElement('div');pn.className='jalp';pn.hidden=true;ar.append(pn);
            open.onclick=()=>{
              if(!pn.hidden){pn.hidden=true;return}
              pn.hidden=false;pn.innerHTML='';
              const days=new Set([0,1,2,3,4]),dr=document.createElement('div');dr.className='jsavrow';
              DAYN.forEach((dn,i)=>{const b2=document.createElement('button');b2.textContent=dn;b2.classList.toggle('sel',days.has(i));b2.onclick=()=>{if(days.has(i))days.delete(i);else days.add(i);b2.classList.toggle('sel',days.has(i))};dr.append(b2)});
              let leave=true;const kr=document.createElement('div');kr.className='jsavrow';
              const k1=document.createElement('button'),k2=document.createElement('button');k1.textContent='🔔 3 min before the bus';k2.textContent='🚶 Leave alert (walk + 5 min)';
              const upk=()=>{k1.classList.toggle('sel',!leave);k2.classList.toggle('sel',leave)};k1.onclick=()=>{leave=false;upk()};k2.onclick=()=>{leave=true;upk()};upk();kr.append(k1,k2);
              const tm=document.createElement('input');tm.type='time';tm.value=hhmm(sv.when!=null?sv.when:7.5*3600).slice(0,5);
              const sb2=document.createElement('button');sb2.textContent='Save alerts';sb2.className='jtool';
              sb2.onclick=async()=>{
                if(!days.size){toastMsg('Pick at least one day.');return}
                sb2.disabled=true;const ok=await saveJourneyAlerts(sv,{days:[...days].sort(),leave,time:tm.value});sb2.disabled=false;if(ok)again();
              };
              const nt=document.createElement('small');nt.textContent='Works for direct buses between the stops nearest your start and end. If every way needs a change, a leave-at repeat follows the first bus of the planned journey.';
              const h1=document.createElement('b');h1.textContent='1. Which days';const h2=document.createElement('b');h2.textContent='2. What to tell you';const h3=document.createElement('b');h3.textContent='3. '+(sv.arrive?'Arrive by':'Leave at');
              const ex2=document.createElement('small');const upx=()=>{ex2.textContent=leave?'Leave alert: tells you when to set off (the walk to the first stop plus 5 minutes).':'3 min before: tells you about 3 minutes before the first bus reaches the stop.'};upx();k1.addEventListener('click',upx);k2.addEventListener('click',upx);
              const [ib,ibox]=mkInfo('The time is when you usually set off (or must arrive). The alert is made from about then and picks the first suitable bus each day.');h3.append(ib);
              pn.append(h1,dr,h2,kr,ex2,h3,ibox,tm,sb2,nt);
            };
          }
          c.append(ar);
        }
      }else{
        b.textContent='🚌 '+sv.title;hd.append(b,x);c.append(hd);
        const t=document.createElement('div');t.className='jstat';t.textContent=`${sv.date===ukToday()?'Today':sv.date===ukTomorrow()?'Tomorrow':dayWord(sv.date)} · ${hhmm(sv.leave)} → ${hhmm(sv.arrive)} · removed after it arrives`;c.append(t);
        const pre=document.createElement('div');pre.className='jlines';pre.textContent=sv.lines.join('\n');c.append(pre);
        const go=document.createElement('div');go.className='jgo';go.textContent='🗺 Show on map ›';c.append(go);c.onclick=()=>showSavedTrip(sv);
      }
      d.append(c);
    }
  };
  section(kind,kind==='trip'?'One-off trips':'Repeating journeys');
}
// Live running for the first bus of each option (Now only): which trips are being tracked and how late they are.
async function liveFor(my){
  LIVE=new Map();const o=jny.fromOpts;if(!o)return;
  try{
    const buses=await fetchBuses(L.latLngBounds([o.lat-.04,o.lon-.07],[o.lat+.04,o.lon+.07]));
    if(my!==jseq)return;const t0=performance.now();
    for(const f of o.list.slice(0,OPTCAP)){if(performance.now()-t0>600)break;for(const r of rowsFor(f.i,buses))if(r.ok)LIVE.set(r.ti,r.delay)}
  }catch(e){}
}
const optMetrics=x=>{const wf=Math.round(x.f.d/WALKSPD);return{dur:x.there-(x.ts-wf),walk:x.f.d+x.t.d+(x.c&&x.walk?x.c.dd:0)}};
// Sort, walking limit and direct-only, under every list of options.
function optTools(){
  // Sort chips stay in view; everything else is grouped under one ⚙ Options button, with a Reset.
  const top=document.createElement('div');top.className='jopt';
  const panel=document.createElement('div');panel.className='jpanel';
  const chips=(parent,label,opts,cur,fn)=>{const r=document.createElement('div');r.className='jchips';r.setAttribute('role','group');r.setAttribute('aria-label',label);
    for(const [v,t] of opts){const b=document.createElement('button');b.type='button';b.className='jchip'+(String(v)===String(cur)?' sel':'');b.textContent=t;b.onclick=()=>fn(v);r.append(b)}
    parent.append(r);return r};
  const grp=(title,info)=>{const g=document.createElement('div');g.className='jgrp';const h=document.createElement('b');h.textContent=title;g.append(h);if(info){const [ib,ibox]=mkInfo(info,'plan');h.append(ib);g.append(ibox)}panel.append(g);return g};
  {const r=chips(top,'Sort by',[['arr','Earliest'],['chg','Fewer changes'],['walk','Least walk']],jny.sort||'arr',v=>{jny.sort=v;jRun()});r.className='jseg jsort'}
  const setPace=v=>{WALKSPD=+v;try{localStorage.setItem('bt-pace',String(WALKSPD))}catch(e){}toastMsg(WALKSPD===WALKBASE?'Walking pace: recommended. Plan updated':'Walking pace: '+(WALKSPD<WALKBASE?'slower':'faster')+'. Plan updated');jRun(true)};
  const gw=grp('Walking','Longest walk hides options with a longer walk to the first stop. Pace is how fast you walk: it changes every walking time in the plan. 75 metres a minute is the recommended pace.');
  const lw=document.createElement('small');lw.textContent='Longest walk';gw.append(lw);
  chips(gw,'Longest walk',[[0,'Any'],[5,'5 min'],[10,'10 min'],[15,'15 min']],jny.maxWalk||0,v=>{jny.maxWalk=+v;jRun()});
  const lp=document.createElement('small');lp.textContent='Walking pace (60, 75 or 90 metres a minute)';gw.append(lp);
  chips(gw,'Walking pace',[[1,'Slower'],[1.25,'Normal'],[1.5,'Faster']],WALKSPD,setPace);
  const gc=grp('Changing bus','Longest wait to change is the longest you are happy to wait at a stop between two buses. The With changes / Direct only switch above the results hides any journey that needs a change.');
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
     s.onchange=()=>{jny.useStop=s.value||null;try{localStorage.setItem('jstart',s.value)}catch(e){}jRun(true)};gs.append(s);
   }}
  // What has been changed from the defaults (shown on the button, and enables Reset).
  const ch=[];if(jny.maxWalk)ch.push('walk ≤ '+jny.maxWalk+' min');if(WALKSPD!==WALKBASE)ch.push(WALKSPD<WALKBASE?'slower pace':'faster pace');if(jny.maxWait&&jny.maxWait!==60)ch.push('change wait ≤ '+jny.maxWait);
  const chAll=ch.slice();if(jny.direct)chAll.push('direct only');if(jny.useStop)chAll.push('start stop');if(jny.sort&&jny.sort!=='arr')chAll.push({chg:'fewest changes',walk:'least walking'}[jny.sort]);
  let doReset=null;
  {const rb=document.createElement('button');rb.type='button';rb.className='jreset';rb.textContent='Reset options to defaults';rb.disabled=!chAll.length;
   doReset=()=>{jny.sort='arr';jny.maxWalk=0;jny.maxWait=60;jny.direct=false;jny.useStop=null;try{localStorage.setItem('jstart','')}catch(e){}
     WALKSPD=WALKBASE;try{localStorage.setItem('bt-pace',String(WALKBASE))}catch(e){}toastMsg('Options reset to the defaults');jRun(true)};rb.onclick=doReset;panel.append(rb)}
  const w=document.createElement('div');w.className='jcardset';
  let open=!!jny.optOpen;panel.hidden=!open;
  const ob=document.createElement('button');ob.type='button';ob.className='jobtn';
  const lab=()=>{ob.textContent='';const t=document.createElement('span');t.textContent='⚙ Walking and waiting';ob.append(t);if(ch.length){const n=document.createElement('span');n.className='jbadge';n.textContent=String(ch.length);ob.append(n)}const c=document.createElement('span');c.className='jcar';c.textContent=open?'▴':'▾';ob.append(c)};
  ob.onclick=()=>{open=!open;jny.optOpen=open;panel.hidden=!open;lab()};lab();
  const body=document.createElement('div');body.className='jsetbody';body.hidden=!jny.setOpen;
  {const sw=document.createElement('div');sw.className='jseg';sw.setAttribute('role','group');sw.setAttribute('aria-label','Journey type');
   for(const [d,t] of [[false,'With changes'],[true,'Direct only']]){const b=document.createElement('button');b.type='button';b.className=!!jny.direct===d?'sel':'';b.textContent=t;b.setAttribute('aria-pressed',String(!!jny.direct===d));b.onclick=()=>{if(!!jny.direct===d)return;jny.direct=d;jRun()};sw.append(b)}
   body.append(sw)}
  body.append(top);if(startRow){body.append(startRow);if(startRow._box)body.append(startRow._box)}
  body.append(ob,panel);
  const sr=document.createElement('button');sr.type='button';sr.className='jsetrow';sr.setAttribute('aria-expanded',String(!!jny.setOpen));
  const srT=document.createElement('span');srT.className='jsetsum';srT.textContent=[jny.direct?'Direct only':'With changes',{chg:'Fewer changes',walk:'Least walk'}[jny.sort]||'Earliest',jny.useStop||'Nearest stop'].join(' · ');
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
function planOptions(T,later,arr,nowS,ov){
  const fo=ov?ov.from:jny.fromOpts,to=ov?ov.to:jny.toOpts;
  const lim=jny.maxWalk?jny.maxWalk*WALKSPD*60:1e9;
  let FL=(fo?fo.list:[{i:jny.from,d:0,o:ov?ov.f0:jny.from}]).filter(x=>x.d<=lim).slice(0,OPTCAP);const TL=(to?to.list:[{i:jny.to,d:0,o:ov?ov.t0:jny.to}]).filter(x=>x.d<=lim).slice(0,OPTCAP);
  // A start stop you chose (Board at): use just that stop, wherever it ranks by distance.
  if(jny.useStop&&fo&&fo.lat!=null){
    const L=[];TT.stops.forEach((st,i)=>{if(stopName(i)===jny.useStop){const d=distM(fo.lat,fo.lon,st[1],st[2]);if(d<=1500)L.push({i,d,o:i})}});
    if(L.length)FL=L.sort((a,b)=>a.d-b.d);
  }
  const t0=later?T:nowS,best=new Map(),cxs=new Map(),started=performance.now();
  // The same bus can be caught from several stops. Keep the way that gets you there earliest, then the one with the least walking.
  const wk=v=>v.f.d+v.t.d+(v.c&&v.walk?v.c.dd:0);
  const consider=x=>{const key=x.tis.join('>'),o=best.get(key);if(!o||x.there<o.there||(x.there===o.there&&(wk(x)<wk(o)||(wk(x)===wk(o)&&x.legs.length<o.legs.length))))best.set(key,x)};
  for(const f of FL){
    const wf=Math.round(f.d/WALKSPD),cand=[];
    for(const ti of tripsAt.get(f.i)||[]){
      const tr=TT.trips[ti],jf=tr[5].indexOf(f.i),ts=tr[6][jf];
      if(arr?(ts<T-7200||ts>T):(ts<t0+wf||ts>t0+3600))continue;
      cand.push({ti,tr,ts,jf,ok:false,delay:0,v:null});
    }
    if(!cand.length)continue;
    for(const t of TL){
      if(t.i===f.i)continue;
      const wt=Math.round(t.d/WALKSPD),rest=[];
      for(const r of cand){
        const jt=r.tr[5].lastIndexOf(t.i);
        if(jt>r.jf){
          const there=r.tr[6][jt]+wt;if(arr&&there>T)continue;
          consider({f,t,legs:[{tr:r.tr,a:r.jf,b:jt}],walk:null,tis:[r.ti],ts:r.ts,arrT:r.tr[6][jt],there,sc:arr?-(r.ts-wf):there});
        }else rest.push(r);
      }
      if(!rest.length||performance.now()-started>800)continue; // stop looking for changes if it is taking too long (nearest stops are done first)
      let cx=cxs.get(t.i);if(!cx)cxs.set(t.i,cx={});
      for(const c of oneChange(rest,f.i,t.i,cx)){
        const there=c.arr+wt;if(arr&&there>T)continue;
        const tr=c.r.tr;
        consider({f,t,c,legs:[{tr,a:tr[5].indexOf(f.i),b:c.jx1},{tr:c.o.tr,a:c.o.jx,b:c.o.jb}],walk:c.Y!==c.X?[c.X,c.Y]:null,tis:[c.r.ti,c.o.ti],ts:c.r.ts,arrT:c.arr,there,sc:arr?-(c.r.ts-wf):there});
      }
    }
  }
  // Other stops on the same bus: read straight off its route, so they never depend on the search above reaching them.
  // Stops up to about 15 minutes' extra walk from where you start, in the order the bus calls, before the stop you get off at.
  const org=x=>fo&&fo.lat!=null?[fo.lat,fo.lon]:[TT.stops[x.f.i][1],TT.stops[x.f.i][2]];
  const altsFor=x=>{
    const lg=x.legs[0],tr=lg.tr,o=org(x),out=[];
    for(let j=0;j<lg.b;j++){
      const si=tr[5][j];if(si===x.f.i)continue;
      const st=TT.stops[si],d=distM(o[0],o[1],st[1],st[2]);
      if(d>x.f.d+1000||d>lim)continue;
      const wf=Math.round(d/WALKSPD),ts=tr[6][j];
      if(!arr&&ts<t0+wf)continue;
      const y={...x,f:{i:si,d,o:si},ts,legs:[{...lg,a:j},...x.legs.slice(1)],alts:null,sc:arr?-(ts-wf):x.sc};
      if(x.c)y.c={...x.c,r:{...x.c.r,ts}};
      out.push(y);
    }
    return out.slice(0,8);
  };
  const fin=[];
  for(const [key,x0] of best){
    let x=x0;const k=(ov?'T':'')+key;
    x0.alts=altsFor(x0);
    const pk=jny.board[k];
    if(pk!=null&&pk!==x0.f.i){const a=x0.alts.find(y=>y.f.i===pk);if(a){a.alts=[x0,...x0.alts.filter(y=>y!==a)];x=a}}
    x.key=k;fin.push(x);
  }
  const all=fin.sort((a,b)=>a.sc-b.sc||a.legs.length-b.legs.length);
  // Every way is kept, even a change journey that arrives after a slow direct bus: it may leave when you actually want to.
  return jny.direct?all.filter(x=>x.legs.length===1):all;
}
function renderOptions(res,tb,T,later,arr,nowS,todayUK,tomUK){
  const W=fn=>runWith(tb,fn),ov=tb?TOMO:null;
  const fo=ov?ov.from:jny.fromOpts,to=ov?ov.to:jny.toOpts;
  let pool=planOptions(T,later,arr,nowS,ov);
  if(jny.sort==='chg')pool=pool.map((x,k)=>[x,k]).sort((a,b)=>a[0].legs.length-b[0].legs.length||a[1]-b[1]).map(a=>a[0]);
  else if(jny.sort==='walk')pool=pool.map((x,k)=>[x,k]).sort((a,b)=>optMetrics(a[0]).walk-optMetrics(b[0]).walk||a[1]-b[1]).map(a=>a[0]);
  const items=pool.slice(0,6);
  const mets=items.map(optMetrics),minDur=Math.min(...mets.map(m=>m.dur)),minWalk=Math.min(...mets.map(m=>m.walk));
  res.innerHTML='';
  const fl=jny.fromLabel||stopName(jny.from),tl=jny.toLabel||stopName(jny.to);
  jWarnings(res,todayUK,tomUK,later);
  res.append(optTools(),shiftRow());
  const cur=fo&&to&&fo.label&&to.label?{kind:'route',name:(fo.label||fl)+' → '+(to.label||tl),from:{lat:fo.lat,lon:fo.lon,label:fo.label},to:{lat:to.lat,lon:to.lon,label:to.label},when:later?jny.when:null,arrive:!!(later&&jny.arrive)}:null;
  const exR=()=>cur&&savedJ.find(x=>sameRoute(x,cur)),refresh=[];
  if(!items.length){pempty(res,'🚏',arr?'Nothing gets you there in time':later?'No bus or one-change journey in that hour':'No bus or one-change journey in the next hour',jny.maxWalk||jny.direct?'Try a longer walk, or switch off Direct only.':'Try a different time, or a different place.');tomorrowBtn(res);res.append(shiftRow());return}
  const ends={f:fo?[fo.lat,fo.lon]:null,t:to?[to.lat,to.lon]:null};
  pbtn(res,'🗺 Show all on map',()=>showOptionsMap(items,ends,W),'jtool');
  items.forEach((x,i)=>{
    const wf=Math.round(x.f.d/WALKSPD),card=document.createElement('div');card.className='jcard';
    const hd=document.createElement('div');hd.className='jh';
    const b=document.createElement('b'),nb=document.createElement('span');nb.className='onum';nb.textContent=i+1;nb.style.background=OPT_COLS[i%OPT_COLS.length];
    b.append(nb,document.createTextNode(`Leave ${hhmm(x.ts-wf)} · there ${hhmm(x.there)}`));
    const lv=Math.round((x.ts-wf-nowS)/60);
    const sm=document.createElement('small');sm.textContent=(!later&&lv<=60?(lv<=0?'leaving now · ':`leaves in ${lv} min · `):'')+`${Math.max(1,Math.round((x.there-(x.ts-wf))/60))} min · ${x.legs.length>1?'1 change':'direct'}`;
    hd.append(b,sm);card.append(hd);
    {const tg=[];if(items.length>1&&mets[i].dur===minDur)tg.push('⚡ Fastest');if(items.length>1&&mets[i].walk===minWalk&&minWalk<Math.max(...mets.map(m=>m.walk)))tg.push('🚶 Least walking');
     if(tg.length){const d=document.createElement('div');d.className='jtags';d.textContent=tg.join('  ·  ');card.append(d)}}
    const note=t=>{const d=document.createElement('div');d.className='jchg';d.textContent=t;card.append(d)};
    if(x.f.d>=40)note(`Walk about ${walkMin(x.f.d)} min to ${stopName(x.f.i)}`);
    if(x.alts&&x.alts.length){
      const row=document.createElement('div');row.className='jopt';const lb=document.createElement('small');lb.textContent='Board at';
      const sel=document.createElement('select');sel.setAttribute('aria-label','Choose where to board this bus');
      for(const y of [x,...x.alts].sort((a,b)=>a.ts-b.ts)){const o=document.createElement('option');o.value=y.f.i;o.textContent=`${stopName(y.f.i)} · ${walkMin(y.f.d)} min walk · bus ${hhmm(y.ts)}`;if(y===x)o.selected=true;sel.append(o)}
      sel.onclick=e=>e.stopPropagation();sel.onchange=()=>{jny.board[x.key]=+sel.value;jRun(true)}; // plan again, so tomorrow's timetable is set up the same way as the first time
      row.append(lb,sel);card.append(row);
    }
    if(x.legs.length===1){
      card.append(legRow(x.legs[0].tr,`${hhmm(x.ts)} ${stopName(x.f.i)} → ${hhmm(x.arrT)} ${stopName(x.t.i)}`));
    }else{
      const c=x.c;
      card.append(legRow(c.r.tr,`${hhmm(c.r.ts)} ${stopName(x.f.i)} → ${hhmm(c.a1)} ${stopName(c.X)}`));
      note(c.Y===c.X?`Change at ${stopName(c.X)} · ${Math.max(1,Math.round((c.d2-c.a1)/60))} min wait`:`Change: walk ${Math.round(c.dd/10)*10} m to ${stopName(c.Y)} · ${Math.max(1,Math.round((c.d2-c.a1-c.dd/WALKSPD)/60))} min to spare`);
      card.append(legRow(c.o.tr,`${hhmm(c.d2)} ${stopName(c.Y)} → ${hhmm(c.arr)} ${stopName(x.t.i)}`));
    }
    if(x.t.d>=40)note(`Walk about ${walkMin(x.t.d)} min to ${tl}`);
    {const sv=document.createElement('div');sv.className='jsavrow';const pn=document.createElement('div');pn.className='jpanel';pn.hidden=true;let shown=null;const grp={};
     let inf;const getInf=()=>inf||(inf=W(()=>showJourney(x.legs,x.walk,ends,null,true)));
     let ai=null;const info=()=>ai||(ai=W(()=>alertInfo(x.legs[0]))),wm=x.f.d>=40?walkMin(x.f.d):0;
     const oneOn=()=>{const t=getInf();return !!(t&&tripSaved(t))},repOn=()=>!!(cur&&exR());
     const group=k=>{const g=document.createElement('div');g.className='jsavrow';g.hidden=true;grp[k]=g;pn.append(g);return g};
     const choice=(g,get,flip,on,off)=>{const bt=document.createElement('button');const up=()=>{bt.textContent=get()?on:off;bt.classList.toggle('sel',!!get())};up();refresh.push(up);bt.onclick=async e=>{e.stopPropagation();bt.disabled=true;await flip();bt.disabled=false;refresh.forEach(f=>f())};g.append(bt)};
     const top=(k,lab)=>{const bt=document.createElement('button');const up=()=>{const [t,on]=lab();bt.textContent=t+' ▾';bt.classList.toggle('sel',on)};up();refresh.push(up);
       bt.onclick=e=>{e.stopPropagation();shown=shown===k?null:k;for(const q in grp)grp[q].hidden=shown!==q;pn.hidden=!shown};sv.append(bt)};
     {const g=group('save');
      choice(g,oneOn,()=>{const t=getInf();if(t)toggleTrip(t)},'★ One-off saved','☆ One-off (this exact trip)');
      if(cur)choice(g,repOn,()=>{const e=exR();if(e)savedJ=savedJ.filter(y=>y!==e);else savedJ.push({...cur,id:Date.now().toString(36)});saveJ()},'★ Repeat saved','☆ Repeat (plan again each time)');
      top('save',()=>{const on=oneOn()||repOn();return [on?'★ Saved':'☆ Save',on]})}
     if(API){const g=group('alert');
      const cap=document.createElement('small');cap.style.cssText='flex:1 1 100%';try{const i=info();cap.textContent=`Alert for the bus: ${i.route} · ${hhmm(i.at)} ${i.sname}. Options that start with this bus share it.`}catch(e){}g.append(cap);
      choice(g,()=>{try{return alertOn(info(),false)}catch(e){return false}},()=>planAlert(info(),false,wm),'✓ 🔔 Remind (3 min before)','🔔 Remind (3 min before)');
      choice(g,()=>{try{return alertOn(info(),true)}catch(e){return false}},()=>planAlert(info(),true,wm),`✓ 🚶 Leave alert (${wm} min walk + 5)`,`🚶 Leave alert (${wm} min walk + 5)`);
      top('alert',()=>{let on=false;try{const i=info();on=alertOn(i,false)||alertOn(i,true)}catch(e){}return [on?'🔔 Alert on':'🔔 Alert',on]})}
     const rp=reportBtn(()=>{const L=[`Journey: ${fl} to ${tl}`,`When asked: ${jny.day?'tomorrow ':''}${later?(arr?'arrive by ':'leave after ')+hhmm(jny.when):'now'}`,`Option ${i+1}: leave ${hhmm(x.ts-wf)}, arrive ${hhmm(x.there)}, ${x.legs.length>1?'1 change':'direct'}`,`Board: ${stopName(x.f.i)} (${walkMin(x.f.d)} min walk) at ${hhmm(x.ts)}`];
       if(x.legs.length===1)L.push(`Bus ${x.legs[0].tr[0]} to ${stopName(x.t.i)} at ${hhmm(x.arrT)}`);else{const c=x.c;L.push(`Bus ${c.r.tr[0]} to ${stopName(c.X)} at ${hhmm(c.a1)}`,`Change to ${c.o.tr[0]} at ${stopName(c.Y)} ${hhmm(c.d2)}, arrive ${hhmm(c.arr)}`)}
       L.push(`What I expected: (write here)`,`Settings: sort ${jny.sort}, walk ${jny.maxWalk||'any'}, change wait ${jny.maxWait}, start stop ${jny.useStop||'nearest'}`);return L},'⚑');rp.title='Report wrong time';rp.setAttribute('aria-label','Report wrong time');sv.append(rp);
     card.append(sv,pn)}
    {const go=document.createElement('div');go.className='jgo';const l=document.createElement('span');l.textContent='🗺 Route & times ›';const r=document.createElement('small');
     const dl=LIVE.get(x.tis[0]),mn=dl==null?0:Math.round(dl/60);r.textContent=later||tb?'scheduled':dl==null?'scheduled':mn>=2?`live · ${mn} min late`:'live · on time';go.append(l,r);card.append(go)}
    card.style.cursor='pointer';card.onclick=()=>W(()=>showJourney(x.legs,x.walk,ends,optNav(items,i,ends,W)));
    res.append(card);
  });
  res.append(shiftRow());
}
function showOptionsMap(items,ends,W){
  W(()=>{
    clearJRoute();const g=L.layerGroup(),all=[],SHL=[],st=i=>[TT.stops[i][1],TT.stops[i][2]];
    items.forEach((x,i)=>{
      const col=OPT_COLS[i%OPT_COLS.length];
      for(const lg of x.legs){
        const pts=lg.tr[5].slice(lg.a,lg.b+1).map(st);all.push(...pts);
        const pw=L.polyline(pts,{color:'#fff',weight:8,opacity:.9}).addTo(g),pc=L.polyline(pts,{color:col,weight:4,opacity:.9}).addTo(g);SHL.push({key:lg.tr[7],A:pts[0],B:pts[pts.length-1],pls:[pw,pc]});
      }
      if(x.walk)L.polyline([st(x.walk[0]),st(x.walk[1])],{color:'#5f6368',weight:3,dashArray:'2 7'}).addTo(g);
      const lg0=x.legs[0],p0=st(lg0.tr[5][lg0.a]);
      L.marker(p0,{zIndexOffset:800+i,icon:L.divIcon({className:'jopt-ico',iconSize:[26,26],iconAnchor:[13,13],html:`<span style="background:${col}">${i+1}</span>`})})
        .bindTooltip(`${i+1}: ${lg0.tr[0]} from ${stopName(x.f.i)}`,{direction:'top',offset:[0,-12]}).on('click',()=>W(()=>showJourney(x.legs,x.walk,ends,optNav(items,i,ends,W)))).addTo(g);
    });
    for(const [pt,col,txt] of [[ends.f,'#1e8e3e','Start'],[ends.t,'#d93025','Destination']]){
      if(!pt)continue;all.push(pt);
      L.circleMarker(pt,{radius:7,weight:3,color:'#fff',fillColor:col,fillOpacity:1}).bindTooltip(txt,{permanent:true,direction:'top',offset:[0,-8],className:'jtip'}).addTo(g);
    }
    g.addTo(map);jLayer=g;closePage();jbar.firstChild.textContent='Tap a numbered option';jbar.hidden=false;
    upgradeShapes(SHL,g);
    map.fitBounds(L.latLngBounds(all),{padding:[50,50],maxZoom:16});
  });
}
setInterval(()=>{if(pageOpen==='journey'&&jny.when==null&&jny.from>=0&&jny.to>=0)jRun(true)},C.REFRESH_SECONDS*1000);
