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
async function trainRun(my,res,T,later,nowS){
  const tt=jny.trainTo,t0=later?T:nowS,say=(ic,a,b)=>{res.innerHTML='';pempty(res,ic,a,b)};
  if(jny.day||t0>nowS+6600){say('🚆','Train times reach about 2 hours ahead','Choose a time within the next two hours. The live train boards do not look further than that.');return}
  skelInto(res,2);
  const fo=jny.fromOpts,o=fo&&fo.lat!=null?[fo.lat,fo.lon]:[TT.stops[jny.from][1],TT.stops[jny.from][2]];
  let st;
  try{st=await api('GET','/trains/stations?s='+(o[0]-.07).toFixed(3)+'&w='+(o[1]-.11).toFixed(3)+'&n='+(o[0]+.07).toFixed(3)+'&e='+(o[1]+.11).toFixed(3),undefined,true)}
  catch(e){if(my===jseq)say('🚆','Trains are not available right now','Try again in a minute.');return}
  if(my!==jseq||pageOpen!=='journey')return;
  const cands=(st.stations||[]).filter(s=>s.crs!==tt.crs).map(s=>({...s,d:distM(o[0],o[1],s.lat,s.lon)})).sort((a,b)=>a.d-b.d).slice(0,3);
  if(!cands.length){say('🚉','No station near the start','The train search starts from stations within about 8 km of where you leave.');return}
  const found=[];let failed=0;
  await Promise.all(cands.map(async X=>{
    let b;try{b=await api('GET','/trains/board?crs='+encodeURIComponent(X.crs),undefined,true)}catch(e){failed++;return}
    const trains=(b.departures||[]).filter(r=>!r.cancelled&&r.calls.some(c=>c.c===tt.crs)).map(r=>{
      const dep=trainEstSecs(r,nowS),y=r.calls.find(c=>c.c===tt.crs),ys=trainSecs(y.t,nowS),m=trainMins(y.t,y.e);
      return {X,r,dep,arrY:ys==null?null:ys+(m!=null&&m>0?m*60:0),yt:y.t};
    }).filter(x=>x.dep!=null&&x.arrY!=null);
    if(!trains.length)return;
    const opts=trainStationOpts(X);if(!opts.list.length)return;
    const ov={from:jny.fromOpts,to:opts,f0:jny.from,t0:opts.list[0].i};
    let items;try{const pre=await pwSearch(planPrep(T,later,false,nowS,ov,false).req);items=planOptions(T,later,false,nowS,ov,pre,false)}catch(e){return}
    for(const m of trainMatch(items.map(x=>({x,ts:x.ts,there:x.there})),trains,TRAIN_SPARE))found.push(m);
  }));
  if(my!==jseq||pageOpen!=='journey')return;
  found.sort((a,b)=>a.arrY-b.arrY);
  res.innerHTML='';
  const h=document.createElement('div');h.className='phead2';h.textContent=(jny.fromLabel||stopName(jny.from))+' → '+tt.name+' station (bus + train)';res.append(h);
  if(!found.length){pempty(res,'🚆',failed===cands.length?'Train times are not available right now':'No train you can reach in time',failed===cands.length?'Try again in a minute.':'No train to '+tt.name+' leaves from a nearby station after a bus could get you there, in the next couple of hours.');return}
  const best=found[0],x=best.bus.x,wf=Math.round(x.f.d/WALKSPD),spare=Math.round(best.spareSecs/60);
  const card=document.createElement('div');card.className='jcard';
  const hd=document.createElement('div');hd.className='jh';
  const b=document.createElement('b');b.textContent=`Leave ${hhmm(x.ts-wf)} · there ${hhmm(best.arrY)}`;
  const sm=document.createElement('small');sm.textContent=`${Math.max(1,Math.round((best.arrY-(x.ts-wf))/60))} min · bus and train`;hd.append(b,sm);card.append(hd);
  const note=(t,cls)=>{const d=document.createElement('div');d.className='jchg'+(cls?' '+cls:'');d.textContent=t;card.append(d)};
  if(x.f.d>=40)note(`${hhmm(x.ts-wf)} Walk about ${walkMin(x.f.d)} min to ${stopName(x.f.i)}`);
  x.legs.forEach(lg=>card.append(legRow(lg.tr,`${hhmm(lg.tr[6][lg.a])} ${stopName(lg.tr[5][lg.a])} → ${hhmm(lg.tr[6][lg.b])} ${stopName(lg.tr[5][lg.b])}`)));
  const tight=spare<5;
  note(`${hhmm(x.there)} At ${best.X.name} station · ${spare} min to spare${tight?' (tight)':''}`,tight?'late':'');
  const stt=trainStatus(best.r),tl=document.createElement('div');tl.className='jleg trainleg';
  const ic=document.createElement('span');ic.className='rt';ic.textContent='🚆';ic.style.background='#00897b';
  const tx=document.createElement('span');tx.textContent=`${best.r.time} to ${best.r.place}${best.r.plat?' · Plat '+best.r.plat:''} · ${stt.text}`;if(stt.late)tx.className='late';tl.append(ic,tx);card.append(tl);
  const cs=best.r.calls;const k=cs.findIndex(c=>c.c===tt.crs);
  if(k>0){const c=document.createElement('div');c.className='tcalls';c.textContent='Calls at: '+cs.slice(0,k+1).map(q=>q.n+(q.t?' '+q.t:'')).join(' · ');card.append(c)}
  card.append(Object.assign(document.createElement('div'),{className:'jnote foot',textContent:`Arrive ${tt.name} ${best.yt}${best.arrY!==trainSecs(best.yt,nowS)?' (about '+hhmm(best.arrY)+' with the delay)':''} · Data provided by National Rail`}));
  res.append(card);
  const rest=found.slice(1,5);
  if(rest.length){const g=document.createElement('div');g.className='jgrp';g.textContent='Other ways';res.append(g);
    for(const q of rest){const d=document.createElement('div');d.className='jnote';const bx=q.bus.x;d.textContent=`Leave ${hhmm(bx.ts-Math.round(bx.f.d/WALKSPD))} · train ${q.r.time} from ${q.X.name} · there ${hhmm(q.arrY)} · ${Math.round(q.spareSecs/60)} min to spare`;res.append(d)}}
}
async function trainFind(q){
  if(trainOn===false||!(typeof API!=='undefined'&&API&&srv.me))return [];
  try{const r=await api('GET','/trains/stations?q='+encodeURIComponent(q),undefined,true);if(r&&r.on===false)trainOn=false;return (r&&r.stations)||[]}catch(e){return []}
}
