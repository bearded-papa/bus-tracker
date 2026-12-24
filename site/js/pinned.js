// Pinned stop card (13 Dec, stacked): a small card over the map with live departures at the stop nearest to you, and under it the partner stop across the road, so you can see both directions.
// Needs your location (a fix from the last 5 minutes, or a place you set yourself); no card when the nearest stop is over about 700 m of walking away. Loaded after saved.js (uses TT, lastMe, rowsFor, fetchBuses). Plain script.
var pinEl=null,pinBuses=[],pinFetchT=0,pinSi=-1;
var lbMode=null,lbDest=null,lbFrom='me',lbStopPt=null,lbRes=null,lbErr='',lbSug=[];   // Last bus panel state (mode null | 'choose' | 'result')
const LB_LEAD=45*60000;
const pinOff=()=>{try{return sessionStorage.getItem('bt-pin-x')==='1'}catch(e){return false}};
// Street walks to the nearest stops (16 Dec). The nearest stop by straight line can be across a cutting or a railway, so the stops near you are ranked by the walking route.
// Routes are asked for in the background (walkRoute caches them) from an anchor point; until one arrives, the straight line x 1.25 stands in. The anchor moves when you are over 40 m from it.
var pinAnchor=null,pinWalks=new Map(),pinWait=0;
function pinWalkOf(si,me){
  if(!pinAnchor||distM(me.lat,me.lon,pinAnchor.lat,pinAnchor.lon)>40){pinAnchor={lat:me.lat,lon:me.lon};pinWalks.clear()}
  if(!pinWalks.has(si)){
    pinWalks.set(si,null);const st=TT.stops[si],an=pinAnchor;
    walkRoute([an.lat,an.lon],[st[1],st[2]]).then(w=>{if(pinAnchor!==an)return;pinWalks.set(si,w&&w.dist?w.dist:0);clearTimeout(pinWait);pinWait=setTimeout(drawPinned,150)}).catch(()=>{if(pinAnchor===an)pinWalks.set(si,0)});
  }
  return pinWalks.get(si)||0;   // metres by street, or 0 while unknown or when there is no street route
}
function pinChoice(){
  if(!TT)return null;
  const me=lastMe&&(manualLoc||Date.now()-liveT<300000)?{lat:lastMe.lat,lon:lastMe.lng}:null;if(!me)return null;
  const c=stopsNear(me.lat,me.lon).filter(x=>x.d<=600).slice(0,6).map(x=>{
    const st=TT.stops[x.i],m=pinWalkOf(x.i,me);let b=null;try{b=stopBrg(x.i)}catch(e){}
    return{si:x.i,lat:st[1],lon:st[2],name:st[3],b,d:x.d,street:m>0,m:m>0?Math.max(m,x.d):x.d*1.25,cost:m>0?Math.max(m,x.d):x.d*1.25};
  });
  const r=pinPick(c,distM,700,250);if(!r)return null;
  const mk=x=>({si:x.si,d:x.m,mins:walkMin(x.m),street:x.street});
  const near=mk(r.a),other=r.p?Object.assign(mk(r.p),{apart:r.apart}):null;
  // For a pair across a road (within 120 m) the stop on your side of the road goes first; a stop further up the road is simply ordered by its walk.
  let side=null;if(other&&other.apart<=120){try{const a=TT.stops[near.si],ps=TT.stops[other.si];side=pinSide({lat:a[1],lon:a[2]},{lat:ps[1],lon:ps[2]},me,r.a.b)}catch(e){}}
  if(side==='b')return Object.assign({},other,{partner:Object.assign({},near,{apart:other.apart}),known:true});
  return Object.assign({},near,{partner:other,known:side==='a'});
}
async function pinRefresh(si){
  if(Date.now()-pinFetchT<(C.REFRESH_SECONDS||10)*1000-500)return;pinFetchT=Date.now();
  const st=TT.stops[si];try{pinBuses=await fetchBuses(L.latLngBounds([st[1]-.04,st[2]-.07],[st[1]+.04,st[2]+.07]))}catch(e){}   // the partner is within 200 m, so one fetch covers both
}
// Marks on the map for the stops the card shows: a blue ring with a letter (the stop's own platform letter when it has one, else 1 and 2) that matches the badge on the card.
const pinLayer2=L.layerGroup().addTo(map);let pinMarkKey='';
function pinLabel(si,i){const c=String(TT.stops[si][4]||'').trim();return /^[A-Za-z0-9]{1,2}$/.test(c)&&!/^\d{3,}$/.test(c)?c.toUpperCase():String(i+1)}
function pinMark(ch){
  const labs=ch?[[ch.si,pinLabel(ch.si,0),true]].concat(ch.partner?[[ch.partner.si,pinLabel(ch.partner.si,1),false]]:[]):[];
  if(labs.length===2&&labs[0][1]===labs[1][1]){labs[0][1]='1';labs[1][1]='2'}   // two stops with the same platform letter would be confusing
  const key=labs.map(x=>x.join(':')).join('|');if(key===pinMarkKey)return;pinMarkKey=key;pinLayer2.clearLayers();
  for(const [si,lab,near] of labs){const st=TT.stops[si];
    L.marker([st[1],st[2]],{icon:L.divIcon({className:'pinmk',html:`<span class="pnring"></span><span class="pnbadge${near?'':' o'}">${lab}</span>`,iconSize:[44,44],iconAnchor:[22,22]}),interactive:false,keyboard:false,zIndexOffset:900}).addTo(pinLayer2)}
}
function pinSection(si,d,rows,first,across,lab,known,mins,street,apart){
  const st=TT.stops[si],sec=lbMk('div','pnsec'+(first?' pnnear':'')),sh=lbMk('div','pnsh');
  const code=st[4]&&!/^\d{5,}$/.test(String(st[4]))?'Stop '+st[4]:known?(across?(apart>120?'Other direction':'Other side'):'This side'):(across?'Other stop':'Nearest stop');
  const to=rows[0]?' · towards '+rows[0].tr[1]:stopHead(si);
  const l=lbMk('b','',code+to);l.prepend(lbMk('span','pnbadge'+(first?'':' o'),lab));if(first&&!known)l.append(lbMk('span','pnnb','NEAREST'));
  sh.append(l,lbMk('span','',(mins!=null?mins+' min walk · '+(street?'':'about ')+Math.round(d)+' m':Math.round(d)+' m')));sec.append(sh);
  sec.onclick=()=>{goStop(st[0])};
  if(!rows.length){sec.append(lbMk('div','pnnone','No buses in the next hour.'))}
  for(const r of rows.slice(0,2)){
    const dp=lbMk('div','pndep'),a=lbMk('b','rt',r.tr[0]);a.style.background=tagCol(r.tr[0]);
    const m=lbMk('span','pnto',r.tr[1]||'?');m.append(' ',lbMk('small','',r.ok?'live':'timetable'));
    dp.append(a,m,lbMk('em','',r.ok?(r.eta<45?'Due':Math.max(1,Math.round(r.eta/60))+' min'):hhmm(r.ts)));sec.append(dp);
  }
  return sec;
}
// After the card is closed with its cross, a pin button in the right-hand stack brings it back (shown only when the card would otherwise show).
var pinBtn=null;
function pinButton(){
  const ctl=document.getElementById('ctl');if(!ctl)return;
  if(!pinBtn){pinBtn=document.createElement('button');pinBtn.id='pinbtn';pinBtn.type='button';pinBtn.hidden=true;pinBtn.innerHTML='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h10a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M12 13v8M9 21h6"/><path d="M9 8h6"/></svg>';   // a bus stop sign, drawn like the other buttons' icons
  pinBtn.title='Show the nearest stop again';pinBtn.setAttribute('aria-label','Show the nearest stop card again');
    pinBtn.onclick=()=>{try{sessionStorage.removeItem('bt-pin-x')}catch(e){}pinBtn.hidden=true;drawPinned()};ctl.append(pinBtn)}
  pinBtn.hidden=!(pinOff()&&!csShown&&!csBusy()&&pinChoice());
}
function drawPinned(){
  try{
    if(!pinEl){pinEl=document.createElement('div');pinEl.id='pinned';pinEl.hidden=true;document.body.append(pinEl)}
    pinButton();
    const hide=pinOff()||csShown||csBusy(),ch=hide?null:pinChoice();
    if(!hide&&lbMode==='result'&&lbRes){pinMark(null);lbRender(ch);return}   // a Last bus result stays up even where no stop would be pinned
    if(!ch){pinMark(null);pinEl.hidden=true;csGap();return}
    if(ch.si!==pinSi){pinSi=ch.si;pinBuses=[];pinFetchT=0}
    if(lbMode==='choose'){pinMark(null);pinEl.hidden=false;csGap();return}   // do not rebuild the chooser while it is being used
    const st=TT.stops[ch.si];
    pinEl.replaceChildren();
    const h=lbMk('div','pnhd'),t=lbMk('button','pntt','📌 '+st[3]);t.type='button';t.append(lbMk('small','',ch.partner?'Both directions':'Nearest stop'));t.onclick=()=>{goStop(st[0])};
    const x=lbMk('button','pnx','✕');x.type='button';x.setAttribute('aria-label','Hide the nearest stop card (the pin button brings it back)');
    x.onclick=()=>{try{sessionStorage.setItem('bt-pin-x','1')}catch(e){}drawPinned()};   // hidden until the pin button is tapped or the app is reopened
    const lbb=lbMk('button','pnsw pnlb','🌙 Last bus');lbb.type='button';lbb.onclick=()=>{lbMode='choose';lbDest=null;lbFrom=lastMe?'me':'stop';lbStopPt=null;lbErr='';lbSug=[];lbChoose(ch)};
    const hm=lbMk('button','pnsw pnlb pnhm','🏠 Home');hm.type='button';hm.setAttribute('aria-label','Get me home');hm.onclick=gmhRun;
    h.append(t,hm,lbb,x);pinEl.append(h);{const on=offNote();if(on)pinEl.append(on)}
    pinEl.append(pinSection(ch.si,ch.d,rowsFor(ch.si,pinBuses),true,false,pinLabel(ch.si,0),ch.known,ch.mins,ch.street));
    if(ch.partner)pinEl.append(pinSection(ch.partner.si,ch.partner.d,rowsFor(ch.partner.si,pinBuses),false,true,pinLabel(ch.partner.si,1),ch.known,ch.partner.mins,ch.partner.street,ch.partner.apart));
    else pinEl.append(lbMk('div','pnnone','No stop for the other direction nearby.'));
    pinMark(ch);pinEl.hidden=false;csGap();pinRefresh(ch.si).then(()=>{if(pinEl&&!pinEl.hidden&&Date.now()-pinFetchT<2000)drawPinned()});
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
  lbSave();lbMode='result';lbErr='';drawPinned();lbRemind();
}
// The warning is also kept on the server (one per account), which sends it through Gotify or ntfy like the other alerts, so it arrives with the app closed. The page's own banner stays as well.
async function lbRemind(){
  const r=lbRes;if(!r||!API||!(srv&&srv.me))return;
  try{const lg=r.legs[0],o=await api('POST','/reminders',{leave:Math.round(r.leaveMs/1000),dest:r.dest,stop:r.walkTo,walk:r.walk,line:lg?lg.line:'',bus:lg?Math.round(r.leaveMs/1000+lg.dep-r.leave):0},true);
    if(lbRes===r&&o&&o.ok){r.srv=o.notify?2:1;lbSave();if(lbMode==='result')drawPinned()}}catch(e){}
}
function lbUnremind(){if(API&&srv&&srv.me)api('DELETE','/reminders',undefined,true).catch(()=>{})}
function lbSave(){try{localStorage.setItem('bt-lastbus',JSON.stringify(lbRes))}catch(e){}}
try{const j=JSON.parse(localStorage.getItem('bt-lastbus')||'null');if(j&&lbWarnState(j.leaveMs,Date.now(),LB_LEAD)!=='gone'){lbRes=j;lbMode='result'}else localStorage.removeItem('bt-lastbus')}catch(e){}
function lbClear(){if(lbRes&&lbRes.srv)lbUnremind();lbRes=null;lbMode=null;try{localStorage.removeItem('bt-lastbus')}catch(e){}}
function lbRender(ch){
  const r=lbRes;if(!r||lbWarnState(r.leaveMs,Date.now(),LB_LEAD)==='gone'){lbClear();drawPinned();return}
  pinEl.replaceChildren();
  const h=lbMk('div','pnhd'),t=lbMk('div','pntt');t.append('🌙 Last bus to '+r.dest,lbMk('small','','From '+r.from+' · one-off, not saved'));
  const x=lbMk('button','pnx','✕');x.type='button';x.setAttribute('aria-label','Clear the Last bus');x.onclick=()=>{lbClear();drawPinned()};h.append(t,x);pinEl.append(h);
  const mins=Math.round((r.leaveMs-Date.now())/60000),inT=mins<=0?'now':mins<60?`in ${mins} min`:`in ${Math.floor(mins/60)} h ${String(mins%60).padStart(2,'0')} min`;
  const row=lbMk('div','lbrow'),b=lbMk('div','');b.append(lbMk('span','lbbig','Leave by '+hhmm(r.leave)),lbMk('br'),lbMk('span','lbsm',`${inT} · walk ${Math.max(1,Math.round(r.walk/60))} min to ${r.walkTo}`));row.append(b);pinEl.append(row);
  for(const lg of r.legs){const d=lbMk('div','pndep'),a=lbMk('b','rt',lg.line);a.style.background=tagCol(lg.line);const m=lbMk('span','pnto',`${hhmm(lg.dep)} ${lg.from} → ${lg.to}`);const e=lbMk('em','',hhmm(lg.arr));d.append(a,m,e);pinEl.append(d)}
  const st=lbWarnState(r.leaveMs,Date.now(),LB_LEAD);
  pinEl.append(lbMk('div','lbwarn',st==='warn'?'🔔 Time to get ready: leave '+inT+'.':'🔔 Warning at '+hhmm(r.leave-LB_LEAD/1000)+' (45 min before). '+(r.srv===2?'Also sent to your phone, even if the app is closed.':'Works while the app is open.')));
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

// ---- Get me home (23 Dec): one tap, your location to Home, best way now plus two others. Nothing is saved: the plan lives in memory only. ----
// Uses the same planner search as everything else (planOptions) and the same live bus match as the stop boards (fetchBuses + rowsFor). A bus with no live position is shown at its timetable time, never as cancelled.
var gmhEl=null,gmhOpen=false,gmhSeq=0,gmhTimer=null;
function gmhOptions(me,home){
  const fo=stopsNear(me.lat,me.lon),to=stopsNear(home.lat,home.lon);
  if(!fo.length||!to.length)return{err:'No bus stops near here or near Home in your downloaded map area.'};
  const sv={f:jny.from,t:jny.to,fo:jny.fromOpts,to:jny.toOpts,mw:jny.maxWalk,d:jny.direct,u:jny.useStop};
  try{
    jny.fromOpts={lat:me.lat,lon:me.lon,label:'My location',list:fo};jny.toOpts={lat:home.lat,lon:home.lon,label:'Home',list:to};
    jny.from=fo[0].i;jny.to=to[0].i;jny.maxWalk=0;jny.direct=false;jny.useStop=null;
    const nowS=ukSvc(new Date()),items=planOptions(nowS,false,false,nowS,null).filter(x=>x.ts-Math.round(x.f.d/WALKSPD)>=nowS-60);
    items.sort((a,b)=>a.there-b.there);
    const seen=new Set(),out=[];for(const x of items){const k=x.tis[0];if(seen.has(k))continue;seen.add(k);out.push(x);if(out.length===3)break}
    return{items:out,nowS}
  }catch(e){logErr('get me home',e&&e.message||e);return{err:'Could not work that out. Try again.'}}
  finally{jny.from=sv.f;jny.to=sv.t;jny.fromOpts=sv.fo;jny.toOpts=sv.to;jny.maxWalk=sv.mw;jny.direct=sv.d;jny.useStop=sv.u}
}
function gmhLocate(){return new Promise(res=>{
  if(lastMe&&Date.now()-(liveT||0)<120000)return res({lat:lastMe.lat,lng:lastMe.lng});
  if(!navigator.geolocation)return res(lastMe?{lat:lastMe.lat,lng:lastMe.lng}:null);
  navigator.geolocation.getCurrentPosition(p=>res({lat:p.coords.latitude,lng:p.coords.longitude}),()=>res(lastMe?{lat:lastMe.lat,lng:lastMe.lng}:null),{enableHighAccuracy:true,maximumAge:20000,timeout:12000})})}
async function gmhRun(){
  const my=++gmhSeq;gmhOpen=true;gmhPaint({busy:true});
  const home=homeWorkPt('home');
  if(!home){gmhPaint({msg:'Home is not set yet. Pin a place as Home from the map, then try again.'});return}
  const me=await gmhLocate();if(my!==gmhSeq)return;
  if(!me){gmhPaint({msg:'I could not get your location. Allow location for this site, then tap Update.'});return}
  if(!TT){gmhPaint({msg:'The timetable is still loading. Try again in a moment.'});return}
  const r=gmhOptions({lat:me.lat,lon:me.lng},home);
  if(r.err){gmhPaint({msg:r.err});return}
  let buses=[];try{buses=await fetchBuses(L.latLngBounds([me.lat-.04,me.lng-.07],[me.lat+.04,me.lng+.07]))}catch(e){}
  if(my!==gmhSeq)return;
  const rows=r.items.map(x=>{const walkS=Math.round(x.f.d/WALKSPD);let delay=null;try{for(const q of rowsFor(x.f.i,buses))if(q.ok&&q.ti===x.tis[0])delay=q.delay}catch(e){}
    return{x,walkS,line:String(x.legs[0].tr[0]),stop:stopName(x.f.i),changes:x.legs.length-1,t:gmhTimes(x.ts,x.there,walkS,delay,r.nowS)}});
  gmhPaint({rows,at:new Date()});
  const last=lbFind(lbPlace('My location',me.lat,me.lng),lbPlace('Home',home.lat,home.lon));
  if(my===gmhSeq)gmhPaint({rows,at:new Date(),last});
}
function gmhPaint(s){
  if(!gmhEl){gmhEl=document.createElement('div');gmhEl.id='gmh';gmhEl.hidden=true;document.body.append(gmhEl)}
  gmhEl.replaceChildren();gmhEl.hidden=!gmhOpen;document.body.classList.toggle('gmh-open',gmhOpen);gmhPaint.s=s;if(!gmhOpen)return;
  const hd=lbMk('div','gmhd'),x=lbMk('button','pnx','✕');x.type='button';x.setAttribute('aria-label','Close Get me home');x.onclick=()=>{gmhOpen=false;gmhSeq++;clearTimeout(gmhTimer);gmhPaint(s)};
  hd.append(lbMk('b','','🏠 Get me home'),x);gmhEl.append(hd);
  if(s.busy)gmhEl.append(lbMk('div','gmsub','Finding your way home…'));
  else if(s.msg)gmhEl.append(lbMk('div','gmsub',s.msg));
  else if(s.rows){
    if(!s.rows.length)gmhEl.append(lbMk('div','gmlead','No bus gets you home right now'),lbMk('div','gmsub','Nothing in the timetable from here to Home. A taxi is the fallback (I can\u2019t show a price).'));
    s.rows.forEach((o,i)=>{const t=o.t,c=lbMk('div','gmc'+(i?' alt':' top'));
      const w=Math.max(1,Math.round(o.walkS/60));
      c.append(lbMk('div',i?'gmalt':'gmlead',i?`${hhmm(t.bus)} · bus ${o.line} · home ${hhmm(t.home)}`:(t.leaveIn<=1?'Leave now':`Leave in ${t.leaveIn} min`)));
      if(!i)c.append(lbMk('div','gmsub',`Walk ${w} min to ${o.stop}`),lbMk('div','gmsub',`${hhmm(t.bus)} bus ${o.line}${t.live&&t.late>=2?`, ${t.late} min late`:''}`+(o.changes?`, ${o.changes} change${o.changes>1?'s':''}`:'')),lbMk('div','gmhome','Home about '+hhmm(t.home)));
      else c.append(lbMk('div','gmsub',`Walk ${w} min to ${o.stop}`));
      c.append(lbMk('span','gmtag'+(t.live?' live':''),t.live?(t.late>=2?`● Live · ${t.late} min late`:'● Live · on time'):'Timetable time (no live position yet)'));gmhEl.append(c)});
    const l=s.last;
    if(l&&l.x){const c=lbMk('div','gmc gmlast');c.append(lbMk('b','','Last way home tonight'),lbMk('div','gmsub',`Leave by ${hhmm(l.leave)}, bus ${l.x.legs[0].tr[0]} · timetable time`));
      const ab=lbMk('button','lbgo','🔔 Warn me before it goes');ab.type='button';ab.onclick=()=>{lbRes={dest:'Home',from:'My location',leaveMs:Date.now()+(l.leave-l.nowS)*1000,leave:l.leave,walk:l.walk,walkTo:stopName(l.x.f.i),legs:l.x.legs.map(lg=>({line:String(lg.tr[0]),dep:lg.tr[6][lg.a],from:stopName(lg.tr[5][lg.a]),arr:lg.tr[6][lg.b],to:stopName(lg.tr[5][lg.b])})),warned:false};lbSave();lbMode='result';lbRemind();ab.textContent='🔔 Warning set (45 min before)';ab.disabled=true;drawPinned()};c.append(ab);gmhEl.append(c)}
    else if(l&&l.err&&s.rows.length===0)gmhEl.append(lbMk('div','gmsub','No bus or train home tonight. A taxi is the fallback (no price shown: I have no real price source).'));
    gmhEl.append(lbMk('div','gmfoot','Updated '+hhmm(ukSvc(s.at))+' · checks again every minute while open'));
  }
  const rf=lbMk('button','lbgo','↻ Update now');rf.type='button';rf.onclick=gmhRun;gmhEl.append(rf);
  clearTimeout(gmhTimer);if(s.rows)gmhTimer=setTimeout(()=>{if(gmhOpen&&!document.hidden)gmhRun();else if(gmhOpen)gmhTimer=setTimeout(gmhRun,30000)},60000);
  csGap();
}
// The Get me home entry point is the Home pill on the pinned stop card, next to Last bus (the owner's pick, 23 Dec: the big map button was too intrusive).
