// ---- Browser notifications (no Gotify needed): the page asks the server's outbox every 15 s and shows anything new ----
function bnOn(){try{return localStorage.getItem('bt-bn')==='1'&&'Notification' in window&&Notification.permission==='granted'}catch(e){return false}}
async function bnShow(it){
  try{
    const opts={body:it.message,tag:'bt-'+it.id,icon:'icon-192.png',data:{url:it.link||location.href},vibrate:[300,150,300]};
    const reg=navigator.serviceWorker&&await navigator.serviceWorker.getRegistration();
    if(reg&&reg.showNotification)await reg.showNotification(it.title||'Bus tracker',opts);
    else{const n=new Notification(it.title||'Bus tracker',opts);n.onclick=()=>{window.focus();if(it.link)location.href=it.link}}
  }catch(e){}
}
async function bnPoll(){
  if(!API||!bnOn())return;
  try{
    const last=localStorage.getItem('bt-bn-last'),j=await api('GET','/outbox?since='+(last==null?-1:last));
    if(last==null||+last>j.last){localStorage.setItem('bt-bn-last',String(j.last));return}
    for(const it of j.items)await bnShow(it);
    if(j.items.length)localStorage.setItem('bt-bn-last',String(j.last));
  }catch(e){}
}
setInterval(bnPoll,15000);
async function bnEnable(){
  try{
    if(!('Notification' in window)){say('This browser cannot show notifications.');return}
    const p=Notification.permission==='granted'?'granted':await Notification.requestPermission();
    if(p!=='granted'){say('Notifications are blocked. Allow them for this site in the browser settings.');drawAlerts();return}
    try{const j=await api('GET','/outbox?since=-1');localStorage.setItem('bt-bn-last',String(j.last))}catch(e){}
    localStorage.setItem('bt-bn','1');
  }catch(e){}
  drawAlerts();
}
function bnRow(a){
  if(!API||!('Notification' in window))return;
  const r=document.createElement('div');r.className='arow';const t=document.createElement('span');
  const blocked=Notification.permission==='denied';
  t.textContent=blocked?'Notifications are blocked for this site':bnOn()?'Browser notifications are on for this device':'Get alerts as browser notifications';
  r.append(t);
  if(!blocked&&!bnOn()){const b=document.createElement('button');b.textContent='Turn on';b.onclick=bnEnable;r.append(b)}
  if(bnOn()){
    const x=document.createElement('button');x.textContent='Test';x.onclick=async()=>{try{await api('POST','/notify-test');setTimeout(bnPoll,1500)}catch(e){say(e.message)}};
    const o=document.createElement('button');o.textContent='Turn off';o.onclick=()=>{try{localStorage.removeItem('bt-bn')}catch(e){}drawAlerts()};r.append(x,o);
  }
  a.append(r);
  if(bnOn()){const n=document.createElement('div');n.className='jnote foot';n.textContent='These arrive while this page is open (a background tab is fine). With the app fully closed, only Gotify can reach your phone.';a.append(n)}
}
// The Alerts panel: everything that is set, with its latest time, a cancel button and a test.
function drawAlerts(){
  const a=document.getElementById('alerts');drawChips.n!==alertCount()&&(drawChips.n=alertCount(),drawChips());
  if(a.hidden)return;
  a.innerHTML='';
  const items=API?srv.alerts.map(x=>({label:x.lead?'🚶 Leave alert: '+x.label:x.label,future:x.date>ukToday(),leave:x.lead&&x.eta!=null?Math.max(0,Math.round((x.eta-x.lead)/60)):null,sched:x.leave!=null&&x.eta!=null?(()=>{const n=ukSecs(new Date()),due=n+x.eta;return{at:Math.min(due-x.lead,x.leave),late:due-(x.walk||0)-60,due}})():null,eta:x.eta,ok:x.ok,cancel:async()=>{try{const res=await api('DELETE','/alerts/'+x.id);srv.alerts=res.alerts}catch(e){status.textContent=e.message}drawAlerts()}})):[...watches].map(([k,w])=>({label:w.label,eta:w.eta,ok:w.ok,cancel:()=>{watches.delete(k);drawAlerts();updateWake()}}));
  pdesc(a,'A message about 3 minutes before your bus reaches a stop (or, for a Leave alert, in time to walk to it plus a few minutes to set off), daily alerts made from your saved repeats, and any disruptions on your routes.');
  bnRow(a);
  const h=document.createElement('div');h.className='phead2';
  h.textContent=items.length?`${items.length} alert${items.length>1?'s':''} set${API?(srv.notify?'. Sent to your phone through Gotify, even with this page closed.':bnOn()?'. Shown as a notification on this device while the page is open.':'. Turn on browser notifications below, or set up Gotify on the server.'):''}`:'No alerts set yet. Open a stop, then tap 🔔 beside a bus.';
  if(items.length)a.append(h);else pempty(a,'🔔','No alerts yet','Open a stop on the map, then tap 🔔 beside a bus to get a message when it is nearly there.');
  for(const it of items){
    const r=document.createElement('div');r.className='arow';
    const t=document.createElement('span');
    t.textContent=it.label+' · '+(it.future?'waiting for tomorrow':it.eta==null?'checking…':it.sched?`alert at ${hhmm(it.sched.at)}, latest set-off ${hhmm(it.sched.late)}, bus due ${hhmm(it.sched.due)}`+(it.ok?' (live)':' (scheduled)'):(it.leave!=null?(it.leave<1?'time to leave now':'tell you in '+it.leave+' min')+' · bus ':'')+(it.eta<45?'due':Math.max(0,Math.round(it.eta/60))+' min')+(it.ok?' (live)':' (scheduled)'));
    const x=document.createElement('button');x.textContent='Cancel';x.onclick=it.cancel;
    r.append(t,x);a.append(r);
  }
  if(API)drawCommutes(a);
  if(API){const ds=document.createElement('div');ds.className='dissec';ds.id='dissec';a.append(ds);drawDisPage(ds);if(scrollDis){scrollDis=false;setTimeout(()=>ds.scrollIntoView({block:'start'}),0)}}
}
// ---- Regular commutes: the server sets an alert for the first bus after a chosen time on chosen days ----
const DAYN=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
function setOffNote(c){
  const walk=Math.max(0,c.lead-LEAVE_BUFFER),wm=Math.round(walk/60);
  let t=`Looks from ${hhmm(c.time-900)} for a bus you can reach (${wm} min walk + ${LEAVE_BUFFER/60} min to get ready). Sent by ${hhmm(c.time)} at the latest.`;
  try{
    const si=TT&&TT.stops.findIndex(x=>String(x[0])===String(c.stop));
    if(TT&&si>=0&&TT.date===ukToday()){
      const want=new Set(String(c.route||'').toLowerCase().split(/[ ,]+/).filter(Boolean));let best=null;
      for(const tr of TT.trips){
        if(want.size&&!want.has(String(tr[0]).toLowerCase()))continue;
        const j=tr[5].indexOf(si);if(j<0)continue;
        const ts=tr[6][j];if(ts>=c.time+walk-60&&(!best||ts<best.ts))best={ts,r:tr[0]};
      }
      if(best)t+=` Expected today: alert about ${hhmm(Math.min(best.ts-c.lead,c.time))} for the ${hhmm(best.ts)} ${best.r}, latest set-off ${hhmm(best.ts-walk-60)}.`;
    }
  }catch(e){}
  return t;
}
function drawCommutes(a){
  const h=document.createElement('div');h.className='phead2';h.style.marginTop='14px';
  h.textContent='Daily alerts';{const [ib,ibox]=mkInfo('A daily alert is made from a saved repeat. Each day it is switched on, the Pi picks the first suitable bus and sends you a notification. Pause switches it off for a while; Delete removes it.','alerts');h.append(ib);a.append(h,ibox)}
  const hs=document.createElement('div');hs.className='pintro';hs.style.marginTop='-2px';hs.textContent=(srv.commutes||[]).length?'Set up from a saved repeat. Each one makes an alert for the first bus after (or before) the time you chose.':'No daily alerts yet. Save a journey as a Repeat (Plan, then Save), then open Saved > Repeats and tap Set alerts for this journey. The Pi sets the alert up for you on the days you pick.';a.append(hs);
  for(const c of srv.commutes||[]){
    const r=document.createElement('div');r.className='arow crow';
    const t=document.createElement('span'),fs=id=>TT&&TT.stops.find(x=>String(x[0])===String(id));
    const sn=fs(c.stop),tn=c.to&&fs(c.to);
    const today=(new Date(ukToday()+'T12:00:00').getDay()+6)%7;
    const st=c.on===false?'Paused':(c.days.includes(today)?(c.mode==='arrive'?`Starts looking for a bus at ${hhmm(c.time-5400)}`:c.lead?setOffNote(c):`Looks for a bus from ${hhmm(c.time)}. Tells you 3 min before it.`):'');
    const dd=c.days.length===7?'Every day':c.days.map(d=>DAYN[d]).join(' ');
    const l1=document.createElement('b');l1.textContent=c.name;
    const sorted=c.days.slice().sort((x,y)=>x-y),run=sorted.length>=3&&sorted.every((d,k)=>k===0||d===sorted[k-1]+1);
    const ddt=c.days.length===7?'Every day':run?DAYN[sorted[0]]+'–'+DAYN[sorted[sorted.length-1]]:dd;
    const l2=document.createElement('div');l2.className='crow2';l2.textContent=`${ddt} · ${c.mode==='arrive'?'arrive by':c.lead?'ready to leave at':'leave at'} ${hhmm(c.time)}`;
    const l2b=document.createElement('div');l2b.className='crow2';l2b.textContent=`${sn?sn[3]+(c.to&&tn?' → '+tn[3]:''):''}${c.route?(sn?' · ':'')+'route '+c.route:''}`;
    const l2c=document.createElement('div');l2c.className='crow2';
    let ibox2=null;
    if(c.lead){const wk=Math.max(0,Math.round(c.lead/60)-LEAVE_BUFFER/60);l2c.textContent=`🚶 Set-off alert · ${wk} min walk + ${LEAVE_BUFFER/60}`;const [ib,bx]=mkInfo(`A set-off alert tells you when to leave to reach ${sn?sn[3]:'the stop'} in time. It allows ${wk} min to walk there plus ${LEAVE_BUFFER/60} min to get ready.`,'alerts');l2c.append(ib);ibox2=bx}
    else l2c.textContent='🔔 Time alert · 3 min before the bus arrives';
    t.append(l1,l2);if(l2b.textContent)t.append(l2b);t.append(l2c);if(ibox2)t.append(ibox2);
    if(st){const l3=document.createElement('div');l3.className='crow3';l3.textContent=st;t.append(l3)}
    const tg=document.createElement('button');tg.textContent=c.on===false?'Resume':'Pause';
    tg.onclick=async()=>{try{const res=await api('POST','/commutes/'+c.id+'/toggle');srv.commutes=res.commutes}catch(e){say(e.message)}drawAlerts()};
    const x=document.createElement('button');x.textContent='Delete';
    x.onclick=async()=>{try{const res=await api('DELETE','/commutes/'+c.id);srv.commutes=res.commutes}catch(e){say(e.message)}drawAlerts()};
    const bb=document.createElement('div');bb.className='cbtns';bb.append(tg,x);
    r.append(t,bb);a.append(r);
  }
  pbtn(a,'🔁 Set up daily alerts from a saved repeat ›',()=>openPage('saved'),'jtool');
}
let watchBusy=false;
async function watchTick(){
  if(API||!watches.size||!TT||watchBusy)return;
  watchBusy=true;
  try{
    for(const si of new Set([...watches.values()].map(w=>w.si))){
      const st=TT.stops[si];let buses=[];
      try{buses=await fetchBuses(L.latLngBounds([st[1]-.04,st[2]-.07],[st[1]+.04,st[2]+.07]))}catch(e){}
      const rows=rowsFor(si,buses);
      for(const [k,w] of [...watches]){
        if(w.si!==si)continue;
        const r=rows.find(x=>x.ti===w.ti);
        if(!r){if(++w.miss>=3)watches.delete(k);continue}
        w.miss=0;w.eta=r.eta;w.ok=r.ok;
        if(r.eta<=180){showAlert(`${w.label}: ${r.eta<45?'due now':'about '+Math.max(1,Math.round(r.eta/60))+' min'}${r.ok?'':' (scheduled)'}`);watches.delete(k)}
      }
    }
  }finally{watchBusy=false;updateWake();drawAlerts()}
}
setInterval(watchTick,C.REFRESH_SECONDS*1000);
let openStop=null;
async function boardTick(){
  if(!openStop||!TT)return;
  const m=openStop.m,si=openStop.si,st=TT.stops[si];
  let buses=[];try{buses=await fetchBuses(L.latLngBounds([st[1]-.04,st[2]-.07],[st[1]+.04,st[2]+.07]))}catch(e){}
  if(openStop&&openStop.m===m&&m.isPopupOpen())m.getPopup().setContent(renderBoard(si,buses));
}
// Stop dots grow as you zoom in so they are easy to tap on a phone.
function stopR(){const z=map.getZoom();return z>=19?18:z>=18?14:z>=17?11:8}
// Direction of travel at a stop: bearing to the next stop on the trips that call here (previous stop at the end of the line).
const COMPASS=['N','NE','E','SE','S','SW','W','NW'];
function stopHead(si){try{const g=stopBrg(si);return g==null?'':' · heading '+COMPASS[Math.round(g/45)%8]}catch(e){return ''}}
function stopBrg(si){
  const b={},first={};let best=-1,bn=0;
  for(const ti of (tripsAt.get(si)||[]).slice(0,12)){
    const sq=TT.trips[ti][5],k=sq.indexOf(si);if(k<0)continue;
    const a=TT.stops[k+1<sq.length?si:sq[k-1]],c=TT.stops[k+1<sq.length?sq[k+1]:si];if(!a||!c)continue;
    if(distM(a[1],a[2],c[1],c[2])<5)continue;
    const g=bearingTo(a[1],a[2],c[1],c[2]),q=Math.round(g/45)%8;b[q]=(b[q]||0)+1;if(first[q]==null)first[q]=g;
    if(b[q]>bn){bn=b[q];best=q}
  }
  return best<0?null:first[best];
}
// The drawn dot is smaller (more so with a mouse); the icon box, which is the tap area, keeps its size.
const DOTSC=(window.matchMedia&&matchMedia('(pointer:fine)').matches)?.5:.62;
function stopIcon(r,brg){
  const z=Math.round(r*3.4);
  const arrow=brg==null?'':`<path d="M20 0.5 L31 16 L9 16 Z" fill="#c62828" stroke="#fff" stroke-width="2.5" stroke-linejoin="round" transform="rotate(${Math.round(brg)} 20 20)"/>`;
  return L.divIcon({className:'stopico',iconSize:[z,z],iconAnchor:[z/2,z/2],html:`<svg viewBox="0 0 40 40" width="${z}" height="${z}"><g transform="translate(20 20) scale(${DOTSC}) translate(-20 -20)">${arrow}<circle cx="20" cy="20" r="10" fill="#c62828" stroke="#fff" stroke-width="3"/></g></svg>`});
}
map.on('zoomend',()=>{const r=stopR();for(const m of stopMk.values())m.setRadius(r)});
function addStop(si){
  const st=TT.stops[si];if(stopIds.has(si))return;stopIds.add(si);
  const brg=stopBrg(si),m=L.marker([st[1],st[2]],{icon:stopIcon(stopR(),brg)}).addTo(stopLayer);m._isStop=true;m.setRadius=r=>m.setIcon(stopIcon(r,brg));stopMk.set(si,m);
  sheetify(m,()=>renderBoard(si,null));
  m.on('popupopen',()=>{openStop={m,si};boardTick()});
  m.on('popupclose',()=>{if(openStop&&openStop.m===m)openStop=null});
}
async function loadStops(){
  if(!stopsOn||map.getZoom()<STOPZ){if(sheetOwner&&sheetOwner._isStop)closeSheet();stopLayer.clearLayers();stopIds.clear();stopMk.clear();openStop=null;return}
  if(!await loadTT())return;
  const b=map.getBounds();
  if(stopIds.size>3000){stopLayer.clearLayers();stopIds.clear()}
  let n=0;
  for(let la=Math.floor(b.getSouth()*100);la<=Math.floor(b.getNorth()*100);la++)
    for(let lo=Math.floor(b.getWest()*100);lo<=Math.floor(b.getEast()*100);lo++)
      for(const si of stopGrid.get(la+','+lo)||[]){if(n++>800)return raiseBuses();addStop(si)}
  raiseBuses();
}
map.on('moveend',()=>{clearTimeout(loadStops.t);loadStops.t=setTimeout(loadStops,300)});
setInterval(boardTick,C.REFRESH_SECONDS*1000);

