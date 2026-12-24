// ---- Browser notifications (no Gotify needed): the page asks the server's outbox every 15 s and shows anything new ----
function bnOn(){try{return localStorage.getItem('bt-bn')==='1'&&'Notification' in window&&Notification.permission==='granted'}catch(e){return false}}
async function bnShow(it){
  try{
    const opts={body:it.message,tag:'bt-'+it.id,icon:'assets/icon-192.png',data:{url:it.link||location.href},vibrate:[300,150,300]};
    const reg=navigator.serviceWorker&&await navigator.serviceWorker.getRegistration();
    if(reg&&reg.showNotification)await reg.showNotification(it.title||'Bus tracker',opts);
    else{const n=new Notification(it.title||'Bus tracker',opts);n.onclick=()=>{window.focus();if(it.link)location.href=it.link}}
  }catch(e){logErr('notify',e&&e.message||e)}
}
async function bnPoll(){
  if(!API||!bnOn())return;
  try{
    const last=localStorage.getItem('bt-bn-last'),j=await api('GET','/outbox?since='+(last==null?-1:last));
    if(last==null||+last>j.last){localStorage.setItem('bt-bn-last',String(j.last));return}
    for(const it of j.items)await bnShow(it);
    if(j.items.length)localStorage.setItem('bt-bn-last',String(j.last));
  }catch(e){logErr('browser notification check',e&&e.message||e)}
}
setInterval(bnPoll,15000);
async function bnEnable(){
  try{
    if(!('Notification' in window)){say('This browser cannot show notifications.');return}
    const p=Notification.permission==='granted'?'granted':await Notification.requestPermission();
    if(p!=='granted'){say('Notifications are blocked. Allow them for this site in the browser settings.');drawAlerts();return}
    try{const j=await api('GET','/outbox?since=-1');localStorage.setItem('bt-bn-last',String(j.last))}catch(e){}
    localStorage.setItem('bt-bn','1');
  }catch(e){logErr('turn on browser notifications',e&&e.message||e)}
  drawAlerts();
}
// ---- Regular commutes: the server sets an alert for the first bus after a chosen time on chosen days ----
const DAYN=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
let watchBusy=false;
async function watchTick(){
  if(API||!watches.size||!TT||watchBusy)return;
  watchBusy=true;
  try{
    for(const si of new Set([...watches.values()].map(w=>w.si))){
      const st=TT.stops[si];let buses=[];
      try{buses=await fetchBuses(L.latLngBounds([st[1]-.04,st[2]-.07],[st[1]+.04,st[2]+.07]))}catch(e){logErr('alert watch: live buses',e&&e.message||e)}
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
  let buses=[];try{buses=await fetchBuses(L.latLngBounds([st[1]-.04,st[2]-.07],[st[1]+.04,st[2]+.07]))}catch(e){logErr('alert: live buses',e&&e.message||e)}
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
  const z=Math.round(r*3.4),box=Math.max(z,40);   // the drawing keeps its size; the tappable box is never under 40 px (phones; more would make crowded stops overlap)
  const arrow=brg==null?'':`<path d="M20 0.5 L31 16 L9 16 Z" fill="#c62828" stroke="#fff" stroke-width="2.5" stroke-linejoin="round" transform="rotate(${Math.round(brg)} 20 20)"/>`;
  const wrap=document.createElement('div');wrap.className='stopico-in';wrap.style.cssText=`width:${box}px;height:${box}px`;
  wrap.innerHTML=`<svg viewBox="0 0 40 40" width="${z}" height="${z}"><g transform="translate(20 20) scale(${DOTSC}) translate(-20 -20)">${arrow}<circle cx="20" cy="20" r="10" fill="#c62828" stroke="#fff" stroke-width="3"/></g></svg>`;
  return L.divIcon({className:'stopico',iconSize:[box,box],iconAnchor:[box/2,box/2],html:wrap});
}
map.on('zoomend',()=>{const r=stopR();for(const m of stopMk.values())m.setRadius(r)});
function addStop(si){
  const st=TT.stops[si];if(stopIds.has(si))return;stopIds.add(si);
  const brg=stopBrg(si),m=L.marker([st[1],st[2]],{icon:stopIcon(stopR(),brg),title:st[3],alt:'Bus stop '+st[3]}).addTo(stopLayer);m._isStop=true;m.setRadius=r=>m.setIcon(stopIcon(r,brg));stopMk.set(si,m);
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

