// Pinned stop card (option A, 13 Dec): when the app opens, a small card over the map shows live departures at the stop of one of your regular trips.
// Which stop: near the start or end of a saved repeat -> that stop; outside that trip's time window (see pinPick) the nearest stop within 550 m ("Nearest stop"); with no location, the time of day picks the start (around your usual leaving time) or the way back (later that day).
// "Other stop" flips to the other end by hand. Loaded after saved.js (uses savedJ, TT, lastMe, rowsFor, fetchBuses). Plain script.
var pinEl=null,pinBuses=[],pinFetchT=0,pinFlip=null,pinSi=-1;
var lbMode=null,lbDest=null,lbFrom='me',lbStopPt=null,lbRes=null,lbErr='',lbSug=[];   // Last bus panel state (mode null | 'choose' | 'result')
const LB_LEAD=45*60000;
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
    const hide=pinOff()||csShown||csBusy(),ch=hide?null:pinChoice();
    if(!hide&&lbMode==='result'&&lbRes){lbRender(ch);return}   // a Last bus result stays up even where no stop would be pinned
    if(!ch){pinEl.hidden=true;csGap();return}
    if(ch.si!==pinSi){pinSi=ch.si;pinBuses=[];pinFetchT=0}
    if(lbMode==='choose'){pinEl.hidden=false;csGap();return}   // do not rebuild the chooser while it is being used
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
    const lbb=document.createElement('button');lbb.type='button';lbb.className='pnsw pnlb';lbb.textContent='🌙 Last bus';lbb.onclick=()=>{lbMode='choose';lbDest=null;lbFrom=lastMe?'me':'stop';lbStopPt=null;lbErr='';lbSug=[];lbChoose(ch)};
    h.append(t,lbb,sw,x);pinEl.append(h);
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

// ---- Last bus (13 Dec): the latest journey that still gets you to a place tonight, as a one-off "Leave by" with a warning 45 minutes before ----
// The planner's arrive-by search is run to the end of the service day; the journey that leaves latest wins. The warning is shown by the app itself (banner, sound, notification if allowed),
// so it only fires while the app is open on screen.
function lbPlace(label,lat,lon){return{label,lat,lon}}
function lbDestChips(){
  const out=[];for(const k of ['home','work']){const p=homeWorkPt(k);if(p)out.push(lbPlace(k==='home'?'Home':'Work',p.lat,p.lon))}
  for(const m of myPlaces)if(!m.role&&m.label&&m.lat!=null)out.push(lbPlace(m.label,m.lat,m.lon));
  for(const r of recents.slice(0,3))if(!out.some(o=>o.label===r.label))out.push(lbPlace(r.label,r.lat,r.lon));
  return out.slice(0,8);
}
function lbStopHits(q){q=q.toLowerCase();const o=[];if(TT)for(let i=0;i<TT.stops.length&&o.length<6;i++){const st=TT.stops[i];if(String(st[3]).toLowerCase().includes(q))o.push({label:st[3]+scode(st),lat:st[1],lon:st[2],stop:1})}return o}
function lbMk(tag,cls,txt){const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e}
function lbChoose(ch){
  try{
    pinEl.replaceChildren();
    const h=lbMk('div','pnhd'),t=lbMk('div','pntt');t.append('🌙 Last bus',lbMk('small','','Where do you need to get to tonight?'));
    const x=lbMk('button','pnx','✕');x.type='button';x.setAttribute('aria-label','Close Last bus');x.onclick=()=>{lbMode=lbRes?'result':null;drawPinned()};
    h.append(t,x);pinEl.append(h);
    const inp=lbMk('input','lbin');inp.placeholder='Place, stop or postcode';inp.autocomplete='off';inp.enterKeyHint='search';inp.value=lbDest&&!lbDest._pick?'':(lbDest?lbDest.label:'');
    const sug=lbMk('div','lbsug'),chips=lbMk('div','lbchips');
    const fromBox=lbMk('div','lbfrom'),go=lbMk('button','lbgo','Find the last bus');go.type='button';
    const showSug=()=>{sug.replaceChildren();for(const p of lbSug.slice(0,6)){const b=lbMk('button','lbit',p.label);b.type='button';b.onclick=()=>{lbDest=Object.assign({_pick:1},p);lbSug=[];lbChoose(ch)};sug.append(b)}};
    let seq=0;inp.oninput=()=>{const q=inp.value.trim(),my=++seq;clearTimeout(inp._t);lbSug=[];showSug();if(q.length<2)return;
      lbSug=lbStopHits(q);showSug();
      if(q.length>=3)inp._t=setTimeout(async()=>{try{const ps=await placeSearch(q,true);if(my!==seq||!ps)return;lbSug=lbSug.concat(ps.slice(0,4).map(p=>lbPlace(p.name+(p.sub?' · '+p.sub:''),p.lat,p.lon)));showSug()}catch(e){}},450)};
    for(const p of lbDestChips()){const c=lbMk('button','lbchip'+(lbDest&&lbDest.label===p.label?' on':''),(p.label==='Home'?'🏠 ':p.label==='Work'?'💼 ':'⭐ ')+p.label);c.type='button';c.onclick=()=>{lbDest=Object.assign({_pick:1},p);lbChoose(ch)};chips.append(c)}
    if(lbDest){const sel=lbMk('div','lbsel','To: '+lbDest.label);chips.before(sel)}
    pinEl.append(inp,sug,chips);
    fromBox.append(lbMk('div','lbsm','Starting from'));
    const fr=lbMk('div','lbchips');
    const opt=(k,txt,dis)=>{const c=lbMk('button','lbchip'+(lbFrom===k?' on':''),txt);c.type='button';c.disabled=!!dis;c.onclick=()=>{lbFrom=k;lbChoose(ch)};fr.append(c)};
    opt('me','📍 My location',!lastMe);opt('stop','📌 This stop',!ch);
    {const c=lbMk('button','lbchip'+(lbFrom==='pick'?' on':''),lbFrom==='pick'&&lbStopPt?'📍 '+lbStopPt.label:'Pick a stop…');c.type='button';
     c.onclick=()=>{lbFrom='pick';fromBox.querySelector('.lbpin')?.remove();const i2=lbMk('input','lbin lbpin');i2.placeholder='Stop name';const s2=lbMk('div','lbsug');i2.oninput=()=>{s2.replaceChildren();const q2=i2.value.trim();if(q2.length<2)return;for(const p of lbStopHits(q2)){const b=lbMk('button','lbit',p.label);b.type='button';b.onclick=()=>{lbStopPt=p;lbChoose(ch)};s2.append(b)}};fromBox.append(i2,s2);i2.focus()};fr.append(c)}
    fromBox.append(fr);pinEl.append(fromBox);
    if(lbErr)pinEl.append(lbMk('div','pnnone',lbErr));
    go.onclick=()=>lbRun(ch);pinEl.append(go);
    pinEl.hidden=false;csGap();showSug();
  }catch(e){logErr('last bus chooser',e&&e.message||e)}
}
function lbFind(fromPt,toPt){
  const sv={f:jny.from,t:jny.to,fo:jny.fromOpts,to:jny.toOpts,mw:jny.maxWalk,d:jny.direct,u:jny.useStop};
  try{
    const fo=stopsNear(fromPt.lat,fromPt.lon),to=stopsNear(toPt.lat,toPt.lon);
    if(!fo.length||!to.length)return{err:'No bus stops near there in your downloaded map area.'};
    jny.fromOpts={lat:fromPt.lat,lon:fromPt.lon,label:fromPt.label,list:fo};jny.toOpts={lat:toPt.lat,lon:toPt.lon,label:toPt.label,list:to};
    jny.from=fo[0].i;jny.to=to[0].i;jny.maxWalk=0;jny.direct=false;jny.useStop=null;
    // The arrive-by search only looks a few hours back, so ask "leave after" again and again, each time from just after the latest leaving time found, until nothing more runs.
    const nowS=ukSvc(new Date()),kToday=TT.date?dayDiff(ukToday(),TT.date):0,off=86400*(kToday>=0&&kToday<=1?kToday:0),END=27*3600+off;
    let b=null,bl=-1,T=nowS;
    for(let n=0;n<14&&T<END;n++){
      const items=planOptions(T,true,false,nowS,null);let top=-1;
      for(const x of items){const l=x.ts-Math.round(x.f.d/WALKSPD);if(l>=T-60&&l>bl){b=x;bl=l}if(l>top)top=l}
      if(top<T)break;T=Math.max(top,T)+60;
    }
    if(!b)return{err:'No bus gets you there tonight.'};
    return{x:b,leave:bl,nowS,walk:Math.round(b.f.d/WALKSPD)};
  }catch(e){logErr('last bus',e&&e.message||e);return{err:'Could not work that out. Try again.'}}
  finally{jny.from=sv.f;jny.to=sv.t;jny.fromOpts=sv.fo;jny.toOpts=sv.to;jny.maxWalk=sv.mw;jny.direct=sv.d;jny.useStop=sv.u}
}
function lbRun(ch){
  if(!lbDest){lbErr='Pick where you need to get to first.';lbChoose(ch);return}
  let fp=null;
  if(lbFrom==='me'&&lastMe)fp=lbPlace('My location',lastMe.lat,lastMe.lng);
  else if(lbFrom==='pick'&&lbStopPt)fp=lbStopPt;
  else if(lbFrom==='stop'&&ch){const st=TT.stops[ch.si];fp=lbPlace(st[3]+scode(st),st[1],st[2])}
  if(!fp){lbErr='Pick where you start from.';lbChoose(ch);return}
  const r=lbFind(fp,lbDest);
  if(r.err){lbErr=r.err;lbChoose(ch);return}
  const legs=r.x.legs.map(lg=>({line:String(lg.tr[0]),dep:lg.tr[6][lg.a],from:stopName(lg.tr[5][lg.a]),arr:lg.tr[6][lg.b],to:stopName(lg.tr[5][lg.b])}));
  lbRes={dest:lbDest.label,from:fp.label,leaveMs:Date.now()+(r.leave-r.nowS)*1000,leave:r.leave,walk:r.walk,walkTo:stopName(r.x.f.i),legs,warned:false};
  lbSave();lbMode='result';lbErr='';drawPinned();
}
function lbSave(){try{localStorage.setItem('bt-lastbus',JSON.stringify(lbRes))}catch(e){}}
try{const j=JSON.parse(localStorage.getItem('bt-lastbus')||'null');if(j&&lbWarnState(j.leaveMs,Date.now(),LB_LEAD)!=='gone'){lbRes=j;lbMode='result'}else localStorage.removeItem('bt-lastbus')}catch(e){}
function lbClear(){lbRes=null;lbMode=null;try{localStorage.removeItem('bt-lastbus')}catch(e){}}
function lbRender(ch){
  const r=lbRes;if(!r||lbWarnState(r.leaveMs,Date.now(),LB_LEAD)==='gone'){lbClear();drawPinned();return}
  pinEl.replaceChildren();
  const h=lbMk('div','pnhd'),t=lbMk('div','pntt');t.append('🌙 Last bus to '+r.dest,lbMk('small','','From '+r.from+' · one-off, not saved'));
  const x=lbMk('button','pnx','✕');x.type='button';x.setAttribute('aria-label','Clear the Last bus');x.onclick=()=>{lbClear();drawPinned()};h.append(t,x);pinEl.append(h);
  const mins=Math.round((r.leaveMs-Date.now())/60000),inT=mins<=0?'now':mins<60?`in ${mins} min`:`in ${Math.floor(mins/60)} h ${String(mins%60).padStart(2,'0')} min`;
  const row=lbMk('div','lbrow'),b=lbMk('div','');b.append(lbMk('span','lbbig','Leave by '+hhmm(r.leave)),lbMk('br'),lbMk('span','lbsm',`${inT} · walk ${Math.max(1,Math.round(r.walk/60))} min to ${r.walkTo}`));row.append(b);pinEl.append(row);
  for(const lg of r.legs){const d=lbMk('div','pndep'),a=lbMk('b','rt',lg.line);a.style.background=tagCol(lg.line);const m=lbMk('span','pnto',`${hhmm(lg.dep)} ${lg.from} → ${lg.to}`);const e=lbMk('em','',hhmm(lg.arr));d.append(a,m,e);pinEl.append(d)}
  const st=lbWarnState(r.leaveMs,Date.now(),LB_LEAD);
  pinEl.append(lbMk('div','lbwarn',st==='warn'?'🔔 Time to get ready: leave '+inT+'.':'🔔 Warning at '+hhmm(r.leave-LB_LEAD/1000)+' (45 min before). Works while the app is open.'));
  const ag=lbMk('button','lbagain','Change');ag.type='button';ag.onclick=()=>{lbMode='choose';lbChoose(ch)};pinEl.lastChild.append(' ',ag);
  pinEl.hidden=false;csGap();
}
function lbTick(){
  const r=lbRes;if(!r)return;const st=lbWarnState(r.leaveMs,Date.now(),LB_LEAD);
  if(st==='gone'){lbClear();drawPinned();return}
  if(st==='warn'&&!r.warned){r.warned=true;lbSave();try{showAlert(`Last bus to ${r.dest}: leave by ${hhmm(r.leave)}`)}catch(e){}}
  if(lbMode==='result')drawPinned();
}
setInterval(lbTick,20000);setTimeout(lbTick,4000);
