// Rail stations: 🚆 markers on the map and a sheet of the next trains (live from National Rail through the server).
// Needs the Live Departure Board key on the server (Settings > Keys > Trains); without it no station is drawn and nothing is asked.
const trainLayer=L.layerGroup().addTo(map),trainSeen=new Set(),TRAINZ=12;
let trainOn=null,trainKey='',trainSt=null;
function trainSheet(s,t){
  const box=document.createElement('div'),h=document.createElement('b');h.className='bst';h.textContent=s.name+' station';box.append(h);
  const sub=document.createElement('div');sub.className='jnote';box.append(sub);
  if(!t||!t.data){sub.textContent=t&&t.err?t.err:'Loading the next trains…';return box}
  const d=t.data,rows=(t.arr?d.arrivals:d.departures)||[],up=new Date((t.arr&&d.arr_updated||d.updated)*1000);
  sub.textContent='Live from National Rail · updated '+String(up.getHours()).padStart(2,'0')+':'+String(up.getMinutes()).padStart(2,'0');
  if(t.err){const w=document.createElement('div');w.className='jwarn';w.textContent=t.err;box.append(w)}
  for(const n of d.notes||[]){const w=document.createElement('div');w.className='jnote';w.textContent=n.replace(/<[^>]*>/g,'');box.append(w)}
  if(!rows.length){const x=document.createElement('div');x.className='bnone';x.textContent=t.arr?'No trains arriving soon.':'No trains in the next couple of hours.';box.append(x)}
  for(const r of rows){
    const row=document.createElement('div');row.className='brow trow';
    const tm=document.createElement('b');tm.className='ttime';tm.textContent=r.time||'?';
    const mid=document.createElement('div');mid.className='bmid';
    const dn=document.createElement('b');dn.textContent=(t.arr?'from ':'to ')+(r.place||'?');
    const st=trainStatus(r),sm=document.createElement('small');sm.textContent=st.text+(r.op?' · '+r.op:'');if(st.late)sm.className='late';
    mid.append(dn,sm);row.append(tm,mid);
    if(r.plat){const p=document.createElement('span');p.className='eta';p.textContent='Plat '+r.plat;row.append(p)}
    box.append(row);
    if(r.calls&&r.calls.length){const c=document.createElement('div');c.className='tcalls';c.textContent=(t.arr?'Previous stops: ':'Calls at: ')+r.calls.map(x=>x.n+(x.t?' '+x.t:'')).join(' · ');box.append(c)}
  }
  if(d.arrivals_available||t.arr){const b=document.createElement('button');b.className='follow sm';b.textContent=t.arr?'Show departures ▸':'Show arrivals ▸';
    b.onclick=()=>{t.arr=!t.arr;t.data=null;t.m.getPopup().setContent(trainSheet(s,t));trainFetch()};box.append(b)}
  const cr=document.createElement('div');cr.className='jnote foot';cr.textContent=d.credit||'Data provided by National Rail';box.append(cr);
  return box;
}
async function trainFetch(){
  const t=trainSt;if(!t)return;
  try{t.data=await api('GET','/trains/board?crs='+encodeURIComponent(t.s.crs)+(t.arr?'&arrivals=1':''),undefined,true);t.err=''}
  catch(e){t.err=(e&&e.detail)||'Could not load the trains. Try again in a minute.'}
  if(trainSt===t&&t.m.isPopupOpen())t.m.getPopup().setContent(trainSheet(t.s,t));
}
function addTrain(s){
  const m=L.marker([s.lat,s.lon],{icon:L.divIcon({className:'trainico',iconSize:[36,36],iconAnchor:[18,18],html:'<span>🚆</span>'}),title:s.name+' station',alt:'Train station '+s.name,zIndexOffset:500}).addTo(trainLayer);
  m._isTrain=true;sheetify(m,()=>trainSheet(s,trainSt&&trainSt.m===m?trainSt:null));
  m.on('popupopen',()=>{trainSt={m,s,arr:false,data:null,err:''};trainFetch()});
  m.on('popupclose',()=>{if(trainSt&&trainSt.m===m)trainSt=null});
}
async function trainLoad(){
  if(trainOn===false||!(typeof API!=='undefined'&&API&&srv.me))return;
  if(map.getZoom()<TRAINZ){trainLayer.clearLayers();trainSeen.clear();trainKey='';if(sheetOwner&&sheetOwner._isTrain)closeSheet();return}
  const b=map.getBounds(),q=[b.getSouth(),b.getWest(),b.getNorth(),b.getEast()].map(x=>x.toFixed(3)),k=q.join(',');
  if(k===trainKey)return;trainKey=k;
  let r;try{r=await api('GET','/trains/stations?s='+q[0]+'&w='+q[1]+'&n='+q[2]+'&e='+q[3],undefined,true)}catch(e){trainKey='';return}
  trainOn=!!r.on;if(!trainOn)return;
  for(const s of r.stations||[]){if(trainSeen.has(s.crs))continue;trainSeen.add(s.crs);addTrain(s)}
}
function trainBoot(){map.on('moveend',()=>{clearTimeout(trainLoad.t);trainLoad.t=setTimeout(trainLoad,400)});setInterval(()=>{if(trainSt)trainFetch()},30000);trainLoad()}

// ---- Bus then train (the planner, when the destination is a rail station chosen from the list) ----
// For the stations nearest the start, ask which trains call at the destination station, and match each to the best bus that gets there in time.
function trainStationOpts(X){
  const list=[];TT.stops.forEach((s,i)=>{const d=distM(X.lat,X.lon,s[1],s[2]);if(d<=700)list.push({i,d,o:i})});
  list.sort((a,b)=>a.d-b.d);return {lat:X.lat,lon:X.lon,label:X.name+' station',list:list.slice(0,12)};
}
// The stretch after the train: a bus from the arrival station's stops to the final place, or a short walk. null if neither works.
// A plan for tomorrow runs on tomorrow's timetable: tbc = {tb, tomo, from, to} captured while the planner was running on it. J(fn) runs fn (synchronously) the way the planner does:
// timetable globals and jny.from/to switched to tomorrow's, TOMO set. Without tbc it just runs fn.
function trainJ(tbc,fn){
  if(!tbc)return fn();
  const sv=[jny.from,jny.to,TOMO];
  try{jny.from=tbc.from;jny.to=tbc.to;TOMO=tbc.tomo;return runWith(tbc.tb,fn)}finally{jny.from=sv[0];jny.to=sv[1];TOMO=sv[2]}
}
async function trainFinal(e,dPt,dOpts,nowS,tbc){
  const dist=distM(e.Y.lat,e.Y.lon,dPt[0],dPt[1]),ws=Math.round(dist/WALKSPD);
  let best=dist<=3000?{kind:'walk',arr:e.arrY+ws,secs:ws}:null;
  const yo=trainJ(tbc,()=>trainStationOpts(e.Y));
  if(yo.list.length){
    const to=dOpts&&dOpts.list&&dOpts.list.length?dOpts:{lat:dPt[0],lon:dPt[1],label:'',list:[{i:tbc?tbc.to:jny.to,d:0,o:tbc?tbc.to:jny.to}]};
    const ov={from:yo,to,f0:yo.list[0].i,t0:to.list[0].i};
    try{const pre=tbc?null:await pwSearch(planPrep(e.arrY,true,false,nowS,ov,false).req),items=trainJ(tbc,()=>planOptions(e.arrY,true,false,nowS,ov,pre,false)),x=items.find(i=>i.legs.length===1)||items[0];
      if(x&&x.there>=e.arrY&&(!best||x.there<best.arr-300))best={kind:'bus',x,arr:x.there}}catch(err){}
  }
  return best;
}
async function trainRun(my,res,T,later,nowS,tbc){
  // Tomorrow, or a time beyond the live board's 3 hours: trains come from the uploaded timetable file (no delays, shown as scheduled).
  const tt=jny.trainTo,via=!tt,sched=!!(jny.day||(later?T:nowS)>nowS+TRAIN_AHEAD),t0=later?T:(jny.day?21600:nowS),say=(ic,a,b)=>{res.innerHTML='';pempty(res,ic,a,b)};
  const fOpts=tbc?tbc.tomo&&tbc.tomo.from:jny.fromOpts,dOpts=tbc?tbc.tomo&&tbc.tomo.to:jny.toOpts,fIdx=tbc?tbc.from:jny.from,tIdx=tbc?tbc.to:jny.to;
  const fo=fOpts,o=fo&&fo.lat!=null?[fo.lat,fo.lon]:trainJ(tbc,()=>[TT.stops[fIdx][1],TT.stops[fIdx][2]]);
  const dPt=tt?[tt.lat,tt.lon]:dOpts&&dOpts.lat!=null?[dOpts.lat,dOpts.lon]:trainJ(tbc,()=>[TT.stops[tIdx][1],TT.stops[tIdx][2]]);
  const near=async(p,dl,dn)=>{const r=await api('GET','/trains/stations?s='+(p[0]-dl).toFixed(3)+'&w='+(p[1]-dn).toFixed(3)+'&n='+(p[0]+dl).toFixed(3)+'&e='+(p[1]+dn).toFixed(3),undefined,true);return (r.stations||[]).map(s=>({...s,d:distM(p[0],p[1],s.lat,s.lon)})).sort((a,b)=>a.d-b.d)};
  let cands,Ys;
  try{cands=await near(o,.07,.11);Ys=via?(await near(dPt,.055,.085)).slice(0,3):[{crs:tt.crs,name:tt.name,lat:tt.lat,lon:tt.lon,d:0}]}
  catch(e){if(my===jseq)say('🚆','Trains are not available right now','Try again in a minute.');return}
  if(my!==jseq||pageOpen!=='journey')return;
  cands=cands.filter(s=>!Ys.some(y=>y.crs===s.crs)).slice(0,3);
  if(!cands.length){say('🚉','No station near the start','The train search starts from stations within about 8 km of where you leave.');return}
  if(!Ys.length){say('🚉','No station near the destination','Train times need a station within about 6 km of where you are going.');return}
  const found=[],dbg=[];let failed=0,noFile='';
  await Promise.all(cands.map(async X=>{
    let b;try{b=await api('GET',sched?'/trains/scheduled?crs='+encodeURIComponent(X.crs)+'&to='+encodeURIComponent(Ys[0].crs)+'&date='+(jny.day?ukTomorrow():ukToday())+'&from='+Math.max(0,t0-600):'/trains/board?crs='+encodeURIComponent(X.crs)+'&to='+encodeURIComponent(Ys[0].crs)+(trainOffset(t0,nowS)?'&off='+trainOffset(t0,nowS):''),undefined,true)}catch(e){failed++;if(sched&&e&&e.detail)noFile=e.detail;dbg.push(X.name+': '+(sched?'timetable unavailable':'board unavailable'));return}
    const trains=[];
    for(const r of b.departures||[]){
      if(r.cancelled)continue;
      const hits=r.calls.map((c,k)=>({c,k,Y:Ys.find(y=>y.crs===c.c)})).filter(h=>h.Y);if(!hits.length)continue;
      hits.sort((a,c)=>a.Y.d-c.Y.d||a.k-c.k);const h=hits[0],dep=sched?r.ds:trainEstSecs(r,nowS),ys=sched?h.c.s:trainSecs(h.c.t,nowS),m=sched?0:trainMins(h.c.t,h.c.e);
      if(dep!=null&&ys!=null)trains.push({X,Y:h.Y,r,dep,arrY:ys+(m!=null&&m>0?m*60:0),yt:h.c.t,delay:m!=null&&m>0,calls:r.calls.slice(0,h.k+1)});
    }
    if(!trains.length){dbg.push(X.name+': '+(b.departures||[]).length+' trains, none call at '+Ys.map(y=>y.name).join(' or '));return}
    const opts=trainJ(tbc,()=>trainStationOpts(X));if(!opts.list.length){dbg.push(X.name+': no bus stop near the station');return}
    const ov={from:fOpts,to:opts,f0:fIdx,t0:opts.list[0].i};
    let items;try{const pre=tbc?null:await pwSearch(planPrep(T,later,false,nowS,ov,false).req);items=trainJ(tbc,()=>planOptions(T,later,false,nowS,ov,pre,false).map(x=>trainTrim(x,i=>[TT.stops[i][1],TT.stops[i][2]],X,WALKSPD,(a,b)=>distM(a[0],a[1],b[0],b[1]))))}catch(e){dbg.push(X.name+': bus search failed');return}
    const ms=trainMatch(items.map(x=>({x,ts:x.ts,there:x.there})),trains,TRAIN_SPARE);for(const m of ms)found.push(m);
    dbg.push(X.name+': '+trains.length+' trains to '+Ys.map(y=>y.name).join('/')+', '+items.length+' bus options to the station, '+ms.length+' connect');
  }));
  if(my!==jseq||pageOpen!=='journey')return;
  found.sort((a,b)=>a.arrY-b.arrY);
  let list=found;
  if(via){   // the stretch after the train, for the few that get there first
    list=[];for(const e of found.slice(0,5)){const f=await trainFinal(e,dPt,dOpts,nowS,tbc);if(my!==jseq||pageOpen!=='journey')return;if(f)list.push({...e,fin:f})}
    list.sort((a,b)=>a.fin.arr-b.fin.arr);
  }
  const done=e=>via?e.fin.arr:e.arrY,dest=tt?tt.name+' station':(jny.toLabel||trainJ(tbc,()=>stopName(tIdx)));
  res.innerHTML='';
  const h=document.createElement('div');h.className='phead2';h.textContent=(jny.fromLabel||trainJ(tbc,()=>stopName(fIdx)))+' → '+dest+' (bus + train)';res.append(h);
  if(via){const bk=document.createElement('button');bk.className='follow sm grey2';bk.textContent='◂ Buses only';bk.onclick=()=>{jny.trainVia=false;jRun()};res.append(bk)}
  if(!list.length){pempty(res,'🚆',failed===cands.length?(noFile?'No train timetable on the server':'Train times are not available right now'):'No train you can reach in time',failed===cands.length?(noFile||'Try again in a minute.'):'No train to '+(tt?tt.name:'a station near '+dest)+' leaves from a nearby station after a bus could get you there, in the next couple of hours.'+(dbg.length?' ['+dbg.join('; ')+']':''));return}
  const best=list[0],x=best.bus.x,spare=Math.round(best.spareSecs/60);
  // The card is the ordinary plan card (same buttons, Board at, status), with the train and what follows added after the bus legs.
  const jext=trainJExt(best,dPt,dest,via);
  const ext={num:'🚆',endsX:{f:o,t:[best.X.lat,best.X.lon]},destName:best.X.name+' station',desc:jext.desc,arrive:done(best),jext,open:()=>trainJ(tbc,()=>showTrainTrip(best,o,dPt,dest,via)),
    tail:(card,note,legRow)=>{
      const tight=spare<5;
      note(`${hhmm(x.there)} At ${best.X.name} station · ${spare} min to spare${tight?' (tight)':''}`,tight?'late':'');
      const stt=trainStatus(best.r),tl=document.createElement('div');tl.className='jleg trainleg';
      const ic=document.createElement('span');ic.className='rt';ic.textContent='🚆';ic.style.background='#00897b';
      const tx=document.createElement('span');tx.textContent=`${best.r.time} to ${best.r.place}${best.r.plat?' · Plat '+best.r.plat:''} · ${stt.text}`;if(stt.late)tx.className='late';tl.append(ic,tx);card.append(tl);
      const cs=best.calls;if(cs.length>1){const c=document.createElement('div');c.className='tcalls';c.textContent='Calls at: '+cs.map(q=>q.n+(q.t?' '+q.t:'')).join(' · ');card.append(c)}
      note(`Arrive ${best.Y.name} ${best.yt}${best.delay?' (about '+hhmm(best.arrY)+' with the delay)':''}`);
      if(via){
        const sp=document.createElement('div');sp.className='jgrp';sp.textContent='Then in '+best.Y.name;card.append(sp);
        const f=best.fin;
        if(f.kind==='walk')note(`${hhmm(best.arrY)} Walk about ${Math.max(1,Math.round(f.secs/60))} min to ${dest}`);
        else{const bx=f.x;if(bx.f.d>=40)note(`${hhmm(best.arrY)} Walk about ${walkMin(bx.f.d)} min to ${stopName(bx.f.i)}`);
          bx.legs.forEach(lg=>card.append(legRow(lg.tr,`${hhmm(lg.tr[6][lg.a])} ${stopName(lg.tr[5][lg.a])} → ${hhmm(lg.tr[6][lg.b])} ${stopName(lg.tr[5][lg.b])}`)));
          if(bx.t.d>=40)note(`${hhmm(bx.arrT)} Walk about ${walkMin(bx.t.d)} min to ${dest}`)}
      }
    }};
  const card=optCardMaker?trainJ(tbc,()=>optCardMaker(x,0,ext)):null;
  if(!card){pempty(res,'🚆','Could not show the train plan','Try again.');return}
  card.append(Object.assign(document.createElement('div'),{className:'jnote foot',textContent:'Data provided by National Rail'}));
  res.append(card);
  const rest=list.slice(1,5);
  if(rest.length){const g=document.createElement('div');g.className='jgrp';g.textContent='Other ways';res.append(g);
    for(const q of rest){const d=document.createElement('div');d.className='jnote';const bx=q.bus.x;d.textContent=`Leave ${hhmm(bx.ts-Math.round(bx.f.d/WALKSPD))} · train ${q.r.time} from ${q.X.name} · there ${hhmm(done(q))} · ${Math.round(q.spareSecs/60)} min to spare`;res.append(d)}}
  return {t:done(best)};
}
// Under ordinary bus results for a longer trip: offer the bus + train plan (only when trains are set up on the server and the trip is soon).
function trainOffer(res,T,later,nowS,tbc){
  if(jny.trainTo||jny.trainVia||jny.from<0||jny.to<0||!TT.stops[jny.from]||!TT.stops[jny.to])return;
  const a=jny.fromOpts&&jny.fromOpts.lat!=null?[jny.fromOpts.lat,jny.fromOpts.lon]:[TT.stops[jny.from][1],TT.stops[jny.from][2]],c=jny.toOpts&&jny.toOpts.lat!=null?[jny.toOpts.lat,jny.toOpts.lon]:[TT.stops[jny.to][1],TT.stops[jny.to][2]];
  if(distM(a[0],a[1],c[0],c[1])<6000)return;
  // One grey line says what the train check is doing, so a missing card always has a reason on screen.
  const line=document.createElement('div');line.className='jnote trainchk';
  const say=t=>{line.textContent='🚆 Train check: '+t};
  const first=res.querySelector(':scope > .jgrp, :scope > .jcard');if(first)res.insertBefore(line,first);else res.append(line);
  if(!(typeof API!=='undefined'&&API&&srv.me))return say('sign in to use trains');
  if(trainOn===false)return say('off on this server (the Live Departure Board key is not set in Settings, Keys)');
  const w=document.createElement('div');w.className='bacts';
  if(!tbc)pbtn(w,'🚆 Try bus + train',()=>{jny.trainVia=true;jRun()},'jtool');   // tomorrow's plan only has the automatic card
  res.insertBefore(w,line.nextSibling);   // above the bus results, not below a long list
  say('checking…');
  trainAuto(res,w,T,later,nowS,say,tbc);
}
let lastBusBest=Infinity,trainAutoCache=null;
// For a longer trip, plan bus + train quietly and, when it gets you there 5 minutes or more sooner than the best bus, show it as a card above the bus results.
async function trainAuto(res,w,T,later,nowS,say,tbc){
  const my=jseq,key=[jny.from,jny.to,jny.fromLabel,jny.toLabel,T,later,jny.day].join('|');
  const put=(node,t)=>{
    if(my!==jseq||pageOpen!=='journey'||!res.isConnected)return;
    if(t>lastBusBest-300){say('checked, no train gets you there 5 minutes sooner than the best bus');return}
    const box=document.createElement('div');box.className='trainfast';
    const h=document.createElement('div');h.className='jgrp';h.textContent=lastBusBest===Infinity?'🚆 By bus and train':'🚆 Faster by train · about '+Math.round((lastBusBest-t)/60)+' min sooner';box.append(h,node);res.insertBefore(box,w);say('found a faster train')};
  if(trainAutoCache&&trainAutoCache.key===key&&Date.now()-trainAutoCache.at<60000){if(trainAutoCache.node)put(trainAutoCache.node,trainAutoCache.t);else say(trainAutoCache.why);return}
  const tmp=document.createElement('div');let r;
  try{r=await trainRun(my,tmp,T,later,nowS,tbc)}catch(e){say('failed: '+String(e&&e.message||e).slice(0,80));return}
  if(my!==jseq)return;
  const node=r&&tmp.querySelector('.jcard'),pe=tmp.querySelector('.pempty'),why=node?'':(pe?(pe.children[1].textContent+' · '+pe.children[2].textContent).slice(0,500):'no train plan');
  trainAutoCache={key,at:Date.now(),node:node||null,t:r?r.t:0,why};
  if(node)put(node,r.t);else say(why);
}
let trainAllList=null,trainAllP=null;
// The whole station list, fetched once (about 2,600 short rows); [] when trains are not set up.
function trainAll(){
  if(trainAllList)return Promise.resolve(trainAllList);
  if(trainOn===false||!(typeof API!=='undefined'&&API&&srv.me))return Promise.resolve([]);
  return trainAllP||(trainAllP=api('GET','/trains/stations?all=1',undefined,true).then(r=>{if(r&&r.on===false)trainOn=false;trainAllList=(r&&r.stations)||[];trainAllP=null;return trainAllList}).catch(()=>{trainAllP=null;return []}));
}
// A rail station picked in the destination box: the destination becomes the nearest bus stop to it (only so the planner has a valid end), and the train search takes over.
function trainPickStation(choose,s){
  let bi=-1,bd=1e12;TT.stops.forEach((x,i)=>{const d=distM(s.lat,s.lon,x[1],x[2]);if(d<bd){bd=d;bi=i}});
  if(bi<0)return;choose('to',bi,s.name+' station','Train · bus then train');jny.trainTo=s;
}

// The route of a bus + train plan: the same sheet a bus plan opens (Save, Alert, Start, Problem, Copy, weather, street walks) for the bus part,
// with the train and anything after it added by `tail`. Save, Alert and Start work on the bus legs up to the station.
function trainJExt(best,dPt,dest,via){
    const x=best.bus.x,X=best.X,Y=best.Y,xp=[X.lat,X.lon],yp=[Y.lat,Y.lon],GREY='#5f6368',TEAL='#00897b',st=i=>[TT.stops[i][1],TT.stops[i][2]];
    const dash={color:GREY,weight:4,dashArray:'2 8',lineCap:'round'};
    const ext={foot:'Train times from National Rail. The train line is straight between stations.',destName:X.name+' station',desc:'bus, train'+(via?' and '+(best.fin&&best.fin.kind==='bus'?'bus':'walk'):' and walk'),
      tail:({row,sb,g,all,J,lines})=>{
        const busLegs=(legs,k0)=>legs.forEach((lg,k)=>{
          const col=LEGCOLS[(k0+k)%LEGCOLS.length],ss=lg.tr[5],tt=lg.tr[6],pts=ss.slice(lg.a,lg.b+1).map(st);all.push(...pts);
          L.polyline(pts,{color:'#fff',weight:9,opacity:.9}).addTo(g);L.polyline(pts,{color:col,weight:5}).addTo(g);
          for(let q=lg.a+1;q<lg.b;q++)L.circleMarker(st(ss[q]),{radius:3,weight:1.5,color:col,fillColor:'#fff',fillOpacity:1}).bindTooltip(hhmm(tt[q])+' '+stopName(ss[q])).addTo(g);
          L.circleMarker(pts[0],{radius:6,color:'#fff',weight:2,fillColor:col,fillOpacity:1}).bindTooltip(lg.tr[0]+' from '+stopName(ss[lg.a])).addTo(g);
          L.circleMarker(pts[pts.length-1],{radius:6,color:'#fff',weight:2,fillColor:col,fillOpacity:1}).addTo(g);
          const hd=document.createElement('div');hd.className='jtr hd';
          const chip=document.createElement('span');chip.className='rt';chip.textContent=lg.tr[0];chip.style.background=col;
          const to=document.createElement('span');to.textContent=lg.tr[1]?'towards '+lg.tr[1]:'';hd.append(chip,to);sb.append(hd);lines.push('          Bus '+lg.tr[0]+(lg.tr[1]?' towards '+lg.tr[1]:''));
          row('',hhmm(tt[lg.a]),stopName(ss[lg.a]),col,pts[0],true);
          const n=lg.b-lg.a-1;
          if(n>0){
            const tg=document.createElement('div');tg.className='jtr tg';tg.style.setProperty('--c',col);
            const a=document.createElement('span');a.className='tm';const l=document.createElement('span');l.className='ln';
            const t=document.createElement('span');t.className='tx';t.textContent=`▸ ${n} stop${n>1?'s':''}`;tg.append(a,l,t);sb.append(tg);
            const box=document.createElement('div');box.hidden=true;sb.append(box);
            for(let q=lg.a+1;q<lg.b;q++){const r=document.createElement('div');r.className='jtr';r.style.setProperty('--c',col);
              const a2=document.createElement('span');a2.className='tm';a2.textContent=hhmm(tt[q]);const l2=document.createElement('span');l2.className='ln';
              const t2=document.createElement('span');t2.className='tx';t2.textContent=stopName(ss[q]);r.append(a2,l2,t2);const p=st(ss[q]);r.onclick=()=>map.panTo(p);box.append(r)}
            tg.onclick=()=>{box.hidden=!box.hidden;t.textContent=(box.hidden?'▸ ':'▾ ')+n+' stop'+(n>1?'s':'')};
          }
          row('',hhmm(tt[lg.b]),stopName(ss[lg.b]),col,pts[pts.length-1],true);
          const nx=legs[k+1];if(nx)row('wk','',`Change here · ${Math.max(1,Math.round((nx.tr[6][nx.a]-tt[lg.b])/60))} min`,GREY);
        });
        let wn=0;
        const walkTo=(A,B,tm,txt)=>{if(!A||!B)return;const pl=L.polyline([A,B],dash).addTo(g);all.push(A,B);const d=L.latLng(A).distanceTo(L.latLng(B));
          if(d>=40){const r=row('wk',tm,txt(walkMin(d)),GREY,B);J['e'+(wn++)]={r,idx:lines.length-1,pre:(tm?tm+'  ':'          '),A,B,pl,plan:walkMin(d),txt}}};
        row('wk',hhmm(x.there),`At ${X.name} station`,GREY,xp);
        L.polyline([xp,yp],{color:'#fff',weight:9,opacity:.9}).addTo(g);L.polyline([xp,yp],{color:TEAL,weight:5}).addTo(g);
        L.circleMarker(xp,{radius:7,color:'#fff',weight:2,fillColor:TEAL,fillOpacity:1}).bindTooltip(X.name+' station').addTo(g);L.circleMarker(yp,{radius:7,color:'#fff',weight:2,fillColor:TEAL,fillOpacity:1}).bindTooltip(Y.name+' station').addTo(g);all.push(xp,yp);
        const hd=document.createElement('div');hd.className='jtr hd';const chip=document.createElement('span');chip.className='rt';chip.textContent='🚆';chip.style.background=TEAL;
        const stt=trainStatus(best.r),to=document.createElement('span');to.textContent=`${best.r.time} to ${best.r.place}${best.r.plat?' · Plat '+best.r.plat:''} · ${stt.text}`;hd.append(chip,to);sb.append(hd);lines.push('          Train '+to.textContent);
        row('',best.r.time,X.name,TEAL,xp,true);
        const cs=best.calls.slice(1,-1);
        if(cs.length){
          const tg=document.createElement('div');tg.className='jtr tg';tg.style.setProperty('--c',TEAL);const a=document.createElement('span');a.className='tm';const l=document.createElement('span');l.className='ln';
          const t=document.createElement('span');t.className='tx';t.textContent=`▸ ${cs.length} stop${cs.length>1?'s':''}`;tg.append(a,l,t);sb.append(tg);
          const box=document.createElement('div');box.hidden=true;sb.append(box);
          for(const c of cs){const r=document.createElement('div');r.className='jtr';r.style.setProperty('--c',TEAL);const a2=document.createElement('span');a2.className='tm';a2.textContent=c.t||'';const l2=document.createElement('span');l2.className='ln';const t2=document.createElement('span');t2.className='tx';t2.textContent=c.n;r.append(a2,l2,t2);box.append(r)}
          tg.onclick=()=>{box.hidden=!box.hidden;t.textContent=(box.hidden?'▸ ':'▾ ')+cs.length+' stop'+(cs.length>1?'s':'')};
        }
        row('',best.yt,Y.name,TEAL,yp,true);
        let arrive=best.arrY;
        if(via&&best.fin){
          const f=best.fin;
          if(f.kind==='walk'){walkTo(yp,dPt,hhmm(best.arrY),m=>`Walk about ${m} min to ${dest}`);arrive=f.arr}
          else{const bx=f.x,bl=bx.legs[bx.legs.length-1];walkTo(yp,st(bx.legs[0].tr[5][bx.legs[0].a]),hhmm(best.arrY),m=>`Walk about ${m} min to ${stopName(bx.f.i)}`);busLegs(bx.legs,x.legs.length);walkTo(st(bl.tr[5][bl.b]),dPt,hhmm(bx.arrT),m=>`Walk about ${m} min to ${dest}`);arrive=f.arr}
        }
        if(dPt){L.circleMarker(dPt,{radius:7,weight:3,color:'#fff',fillColor:'#d93025',fillOpacity:1}).bindTooltip('Destination',{permanent:true,direction:'top',offset:[0,-8],className:'jtip'}).addTo(g);all.push(dPt)}
        return {arrive,dPt};
      }};
    return ext;
}
function showTrainTrip(best,o,dPt,dest,via){
  try{showJourney(best.bus.x.legs,best.bus.x.walk||null,{f:o,t:[best.X.lat,best.X.lon]},null,false,trainJExt(best,dPt,dest,via))}
  catch(e){logErr('train route',e&&e.message||e)}
}
