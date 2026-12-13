// Pinned stop card (option A, 13 Dec): when the app opens, a small card over the map shows live departures at the stop of one of your regular trips.
// Which stop: near the start or end of a saved repeat -> that stop; outside that trip's time window (see pinPick) the nearest stop within 550 m ("Nearest stop"); with no location, the time of day picks the start (around your usual leaving time) or the way back (later that day).
// "Other stop" flips to the other end by hand. Loaded after saved.js (uses savedJ, TT, lastMe, rowsFor, fetchBuses). Plain script.
var pinEl=null,pinBuses=[],pinFetchT=0,pinFlip=null,pinSi=-1;
const pinOff=()=>{try{return sessionStorage.getItem('bt-pin-x')==='1'}catch(e){return false}};
function pinCands(){
  const out=[];
  for(const v of (typeof savedJ!=='undefined'?savedJ:[]).filter(x=>x.kind==='route'&&x.from&&x.to)){
    const k=v.name+'|'+v.from.lat+'|'+v.to.lat,when=v.when==null?null:v.when,ar=!!v.arrive&&when!=null;   // an arrive-by trip is anchored on its arrival time
    out.push({key:k,route:k,name:v.name,end:'out',arrive:ar,lat:v.from.lat,lon:v.from.lon,when},{key:k+'|b',route:k,name:v.name,end:'back',arrive:ar,lat:v.to.lat,lon:v.to.lon,when});
  }
  return out;
}
function pinChoice(){
  const cands=pinCands();if(!TT)return null;
  const me=lastMe&&(manualLoc||Date.now()-liveT<300000)?{lat:lastMe.lat,lon:lastMe.lng}:null;
  const p=pinPick(cands,me,ukSvc(new Date()),distM);if(!p)return null;
  if(!p.c){const n=stopsNear(me.lat,me.lon)[0];return n&&n.d<=550?{c:{key:'nearest',name:''},why:'nearest',base:'nearest',si:n.i}:null}   // nearest stop to you, only within 550 m
  let c=p.c,why=p.why;
  if(pinFlip&&pinFlip.base===c.key){const o=cands.find(x=>x.route===c.route&&x.end!==c.end);if(o){c=o;why='flip'}}
  const near=stopsNear(c.lat,c.lon)[0];if(!near)return null;
  return{c,why,base:p.c.key,si:near.i};
}
async function pinRefresh(si){
  if(Date.now()-pinFetchT<(C.REFRESH_SECONDS||10)*1000-500)return;pinFetchT=Date.now();
  const st=TT.stops[si];try{pinBuses=await fetchBuses(L.latLngBounds([st[1]-.04,st[2]-.07],[st[1]+.04,st[2]+.07]))}catch(e){}
}
function drawPinned(){
  try{
    if(!pinEl){pinEl=document.createElement('div');pinEl.id='pinned';pinEl.hidden=true;document.body.append(pinEl)}
    const ch=(pinOff()||csShown||csBusy())?null:pinChoice();
    if(!ch){pinEl.hidden=true;csGap();return}
    if(ch.si!==pinSi){pinSi=ch.si;pinBuses=[];pinFetchT=0}
    const st=TT.stops[ch.si],rows=rowsFor(ch.si,pinBuses).slice(0,3);
    const WHY={near:'Near you',time:'Your usual time to leave',back:'Your usual way back',usual:'On your regular trip',flip:'Other end of the trip',nearest:'Nearest stop'};
    pinEl.replaceChildren();
    const h=document.createElement('div');h.className='pnhd';
    const t=document.createElement('button');t.type='button';t.className='pntt';t.append('📌 '+st[3]+scode(st));const sm=document.createElement('small');sm.textContent=WHY[ch.why]+(ch.c.name?' · '+ch.c.name:'');t.append(sm);
    t.onclick=()=>{goStop(st[0])};
    const sw=document.createElement('button');sw.type='button';sw.className='pnsw';sw.textContent='⇄ Other stop';sw.setAttribute('aria-label','Show the stop at the other end of '+ch.c.name);
    sw.onclick=()=>{pinFlip=ch.why==='flip'?null:{base:ch.base};pinBuses=[];pinFetchT=0;drawPinned()};
    const x=document.createElement('button');x.type='button';x.className='pnx';x.textContent='✕';x.setAttribute('aria-label','Hide the pinned stop until the app is reopened');
    x.onclick=()=>{try{sessionStorage.setItem('bt-pin-x','1')}catch(e){}drawPinned()};
    if(ch.why==='nearest')sw.hidden=true;   // no other end to flip to
    h.append(t,sw,x);pinEl.append(h);
    if(!rows.length){const d=document.createElement('div');d.className='pnnone';d.textContent='No buses in the next hour.';pinEl.append(d)}
    for(const r of rows){
      const d=document.createElement('div');d.className='pndep';
      const a=document.createElement('b');a.className='rt';a.textContent=r.tr[0];a.style.background=tagCol(r.tr[0]);
      const m=document.createElement('span');m.className='pnto';m.textContent=r.tr[1]||'?';const l=document.createElement('small');l.textContent=r.ok?'live':'timetable';m.append(' ',l);
      const e=document.createElement('em');e.textContent=r.ok?(r.eta<45?'Due':Math.max(1,Math.round(r.eta/60))+' min'):hhmm(r.ts);
      d.append(a,m,e);d.onclick=()=>{goStop(st[0])};pinEl.append(d);
    }
    pinEl.hidden=false;csGap();pinRefresh(ch.si).then(()=>{if(pinEl&&!pinEl.hidden&&Date.now()-pinFetchT<2000)drawPinned()});
  }catch(e){logErr('pinned stop',e&&e.message||e)}
}
setInterval(drawPinned,10000);setTimeout(drawPinned,5000);setTimeout(drawPinned,15000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)setTimeout(drawPinned,400)});
