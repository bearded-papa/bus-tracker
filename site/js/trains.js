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
async function trainFinal(e,dPt,dOpts,nowS){
  const dist=distM(e.Y.lat,e.Y.lon,dPt[0],dPt[1]),ws=Math.round(dist/WALKSPD);
  let best=dist<=3000?{kind:'walk',arr:e.arrY+ws,secs:ws}:null;
  const yo=trainStationOpts(e.Y);
  if(yo.list.length){
    const to=dOpts&&dOpts.list&&dOpts.list.length?dOpts:{lat:dPt[0],lon:dPt[1],label:'',list:[{i:jny.to,d:0,o:jny.to}]};
    const ov={from:yo,to,f0:yo.list[0].i,t0:to.list[0].i};
    try{const pre=await pwSearch(planPrep(e.arrY,true,false,nowS,ov,false).req),items=planOptions(e.arrY,true,false,nowS,ov,pre,false),x=items.find(i=>i.legs.length===1)||items[0];
      if(x&&x.there>=e.arrY&&(!best||x.there<best.arr-300))best={kind:'bus',x,arr:x.there}}catch(err){}
  }
  return best;
}
async function trainRun(my,res,T,later,nowS){
  const tt=jny.trainTo,via=!tt,t0=later?T:nowS,say=(ic,a,b)=>{res.innerHTML='';pempty(res,ic,a,b)};
  if(jny.day||t0>nowS+TRAIN_AHEAD){say('🚆','Train times reach about 3 hours ahead','Choose a time within the next three hours. The live train boards do not look further than that.');return}
  const fo=jny.fromOpts,o=fo&&fo.lat!=null?[fo.lat,fo.lon]:[TT.stops[jny.from][1],TT.stops[jny.from][2]];
  const dOpts=jny.toOpts,dPt=tt?[tt.lat,tt.lon]:dOpts&&dOpts.lat!=null?[dOpts.lat,dOpts.lon]:[TT.stops[jny.to][1],TT.stops[jny.to][2]];
  const near=async(p,dl,dn)=>{const r=await api('GET','/trains/stations?s='+(p[0]-dl).toFixed(3)+'&w='+(p[1]-dn).toFixed(3)+'&n='+(p[0]+dl).toFixed(3)+'&e='+(p[1]+dn).toFixed(3),undefined,true);return (r.stations||[]).map(s=>({...s,d:distM(p[0],p[1],s.lat,s.lon)})).sort((a,b)=>a.d-b.d)};
  let cands,Ys;
  try{cands=await near(o,.07,.11);Ys=via?(await near(dPt,.055,.085)).slice(0,3):[{crs:tt.crs,name:tt.name,lat:tt.lat,lon:tt.lon,d:0}]}
  catch(e){if(my===jseq)say('🚆','Trains are not available right now','Try again in a minute.');return}
  if(my!==jseq||pageOpen!=='journey')return;
  cands=cands.filter(s=>!Ys.some(y=>y.crs===s.crs)).slice(0,3);
  if(!cands.length){say('🚉','No station near the start','The train search starts from stations within about 8 km of where you leave.');return}
  if(!Ys.length){say('🚉','No station near the destination','Train times need a station within about 6 km of where you are going.');return}
  const found=[],dbg=[];let failed=0;
  await Promise.all(cands.map(async X=>{
    let b;try{b=await api('GET','/trains/board?crs='+encodeURIComponent(X.crs)+'&to='+encodeURIComponent(Ys[0].crs)+(trainOffset(t0,nowS)?'&off='+trainOffset(t0,nowS):''),undefined,true)}catch(e){failed++;dbg.push(X.name+': board unavailable');return}
    const trains=[];
    for(const r of b.departures||[]){
      if(r.cancelled)continue;
      const hits=r.calls.map((c,k)=>({c,k,Y:Ys.find(y=>y.crs===c.c)})).filter(h=>h.Y);if(!hits.length)continue;
      hits.sort((a,c)=>a.Y.d-c.Y.d||a.k-c.k);const h=hits[0],dep=trainEstSecs(r,nowS),ys=trainSecs(h.c.t,nowS),m=trainMins(h.c.t,h.c.e);
      if(dep!=null&&ys!=null)trains.push({X,Y:h.Y,r,dep,arrY:ys+(m!=null&&m>0?m*60:0),yt:h.c.t,calls:r.calls.slice(0,h.k+1)});
    }
    if(!trains.length){dbg.push(X.name+': '+(b.departures||[]).length+' trains, none call at '+Ys.map(y=>y.name).join(' or '));return}
    const opts=trainStationOpts(X);if(!opts.list.length){dbg.push(X.name+': no bus stop near the station');return}
    const ov={from:jny.fromOpts,to:opts,f0:jny.from,t0:opts.list[0].i};
    let items;try{const pre=await pwSearch(planPrep(T,later,false,nowS,ov,false).req);items=planOptions(T,later,false,nowS,ov,pre,false)}catch(e){dbg.push(X.name+': bus search failed');return}
    const ms=trainMatch(items.map(x=>({x,ts:x.ts,there:x.there})),trains,TRAIN_SPARE);for(const m of ms)found.push(m);
    dbg.push(X.name+': '+trains.length+' trains to '+Ys.map(y=>y.name).join('/')+', '+items.length+' bus options to the station, '+ms.length+' connect');
  }));
  if(my!==jseq||pageOpen!=='journey')return;
  found.sort((a,b)=>a.arrY-b.arrY);
  let list=found;
  if(via){   // the stretch after the train, for the few that get there first
    list=[];for(const e of found.slice(0,5)){const f=await trainFinal(e,dPt,dOpts,nowS);if(my!==jseq||pageOpen!=='journey')return;if(f)list.push({...e,fin:f})}
    list.sort((a,b)=>a.fin.arr-b.fin.arr);
  }
  const done=e=>via?e.fin.arr:e.arrY,dest=tt?tt.name+' station':(jny.toLabel||stopName(jny.to));
  res.innerHTML='';
  const h=document.createElement('div');h.className='phead2';h.textContent=(jny.fromLabel||stopName(jny.from))+' → '+dest+' (bus + train)';res.append(h);
  if(via){const bk=document.createElement('button');bk.className='follow sm grey2';bk.textContent='◂ Buses only';bk.onclick=()=>{jny.trainVia=false;jRun()};res.append(bk)}
  if(!list.length){pempty(res,'🚆',failed===cands.length?'Train times are not available right now':'No train you can reach in time',failed===cands.length?'Try again in a minute.':'No train to '+(tt?tt.name:'a station near '+dest)+' leaves from a nearby station after a bus could get you there, in the next couple of hours.'+(dbg.length?' ['+dbg.join('; ')+']':''));return}
  const best=list[0],x=best.bus.x,wf=Math.round(x.f.d/WALKSPD),spare=Math.round(best.spareSecs/60);
  const card=document.createElement('div');card.className='jcard';
  const hd=document.createElement('div');hd.className='jh';
  const b=document.createElement('b');b.textContent=`Leave ${hhmm(x.ts-wf)} · there ${hhmm(done(best))}`;
  const sm=document.createElement('small');sm.textContent=`${Math.max(1,Math.round((done(best)-(x.ts-wf))/60))} min · ${via?'bus, train and '+(best.fin.kind==='bus'?'bus':'walk'):'bus and train'}`;hd.append(b,sm);card.append(hd);
  const note=(t,cls)=>{const d=document.createElement('div');d.className='jchg'+(cls?' '+cls:'');d.textContent=t;card.append(d)};
  if(x.f.d>=40)note(`${hhmm(x.ts-wf)} Walk about ${walkMin(x.f.d)} min to ${stopName(x.f.i)}`);
  x.legs.forEach(lg=>card.append(legRow(lg.tr,`${hhmm(lg.tr[6][lg.a])} ${stopName(lg.tr[5][lg.a])} → ${hhmm(lg.tr[6][lg.b])} ${stopName(lg.tr[5][lg.b])}`)));
  const tight=spare<5;
  note(`${hhmm(x.there)} At ${best.X.name} station · ${spare} min to spare${tight?' (tight)':''}`,tight?'late':'');
  const stt=trainStatus(best.r),tl=document.createElement('div');tl.className='jleg trainleg';
  const ic=document.createElement('span');ic.className='rt';ic.textContent='🚆';ic.style.background='#00897b';
  const tx=document.createElement('span');tx.textContent=`${best.r.time} to ${best.r.place}${best.r.plat?' · Plat '+best.r.plat:''} · ${stt.text}`;if(stt.late)tx.className='late';tl.append(ic,tx);card.append(tl);
  const cs=best.calls;if(cs.length>1){const c=document.createElement('div');c.className='tcalls';c.textContent='Calls at: '+cs.map(q=>q.n+(q.t?' '+q.t:'')).join(' · ');card.append(c)}
  note(`Arrive ${best.Y.name} ${best.yt}${best.arrY!==trainSecs(best.yt,nowS)?' (about '+hhmm(best.arrY)+' with the delay)':''}`);
  if(via){
    const sp=document.createElement('div');sp.className='jgrp';sp.textContent='Then in '+best.Y.name;card.append(sp);
    const f=best.fin;
    if(f.kind==='walk')note(`${hhmm(best.arrY)} Walk about ${Math.max(1,Math.round(f.secs/60))} min to ${dest}`);
    else{const bx=f.x;if(bx.f.d>=40)note(`${hhmm(best.arrY)} Walk about ${walkMin(bx.f.d)} min to ${stopName(bx.f.i)}`);
      bx.legs.forEach(lg=>card.append(legRow(lg.tr,`${hhmm(lg.tr[6][lg.a])} ${stopName(lg.tr[5][lg.a])} → ${hhmm(lg.tr[6][lg.b])} ${stopName(lg.tr[5][lg.b])}`)));
      if(bx.t.d>=40)note(`${hhmm(bx.arrT)} Walk about ${walkMin(bx.t.d)} min to ${dest}`)}
  }
  {const go=document.createElement('div');go.className='jgo';const l=document.createElement('span');l.innerHTML=MAPICO(14);l.append('Route & times ›');go.append(l);card.append(go)}
  card.style.cursor='pointer';card.onclick=()=>showTrainTrip(best,o,dPt,dest,via);
  card.append(Object.assign(document.createElement('div'),{className:'jnote foot',textContent:'Data provided by National Rail'}));
  res.append(card);
  const rest=list.slice(1,5);
  if(rest.length){const g=document.createElement('div');g.className='jgrp';g.textContent='Other ways';res.append(g);
    for(const q of rest){const d=document.createElement('div');d.className='jnote';const bx=q.bus.x;d.textContent=`Leave ${hhmm(bx.ts-Math.round(bx.f.d/WALKSPD))} · train ${q.r.time} from ${q.X.name} · there ${hhmm(done(q))} · ${Math.round(q.spareSecs/60)} min to spare`;res.append(d)}}
  return {t:done(best)};
}
// Under ordinary bus results for a longer trip: offer the bus + train plan (only when trains are set up on the server and the trip is soon).
function trainOffer(res,T,later,nowS){
  if(jny.trainTo||jny.trainVia||jny.from<0||jny.to<0||!TT.stops[jny.from]||!TT.stops[jny.to])return;
  const a=jny.fromOpts&&jny.fromOpts.lat!=null?[jny.fromOpts.lat,jny.fromOpts.lon]:[TT.stops[jny.from][1],TT.stops[jny.from][2]],c=jny.toOpts&&jny.toOpts.lat!=null?[jny.toOpts.lat,jny.toOpts.lon]:[TT.stops[jny.to][1],TT.stops[jny.to][2]];
  if(distM(a[0],a[1],c[0],c[1])<6000)return;
  // One grey line says what the train check is doing, so a missing card always has a reason on screen.
  const line=document.createElement('div');line.className='jnote trainchk';
  const say=t=>{line.textContent='🚆 Train check: '+t};
  const first=res.querySelector(':scope > .jgrp, :scope > .jcard');if(first)res.insertBefore(line,first);else res.append(line);
  if(!(typeof API!=='undefined'&&API&&srv.me))return say('sign in to use trains');
  if(jny.day)return say('train times are only for the next couple of hours, not tomorrow');
  if((later?T:nowS)>nowS+TRAIN_AHEAD)return say('train times reach about 3 hours ahead');
  if(trainOn===false)return say('off on this server (the Live Departure Board key is not set in Settings, Keys)');
  const w=document.createElement('div');w.className='bacts';
  pbtn(w,'🚆 Try bus + train',()=>{jny.trainVia=true;jRun()},'jtool');
  res.insertBefore(w,line.nextSibling);   // above the bus results, not below a long list
  say('checking…');
  trainAuto(res,w,T,later,nowS,say);
}
let lastBusBest=Infinity,trainAutoCache=null;
// For a longer trip, plan bus + train quietly and, when it gets you there 5 minutes or more sooner than the best bus, show it as a card above the bus results.
async function trainAuto(res,w,T,later,nowS,say){
  const my=jseq,key=[jny.from,jny.to,jny.fromLabel,jny.toLabel,T,later].join('|');
  const put=(node,t)=>{
    if(my!==jseq||pageOpen!=='journey'||!res.isConnected)return;
    if(t>lastBusBest-300){say('checked, no train gets you there 5 minutes sooner than the best bus');return}
    const box=document.createElement('div');box.className='trainfast';
    const h=document.createElement('div');h.className='jgrp';h.textContent=lastBusBest===Infinity?'🚆 By bus and train':'🚆 Faster by train · about '+Math.round((lastBusBest-t)/60)+' min sooner';box.append(h,node);res.insertBefore(box,w);say('found a faster train')};
  if(trainAutoCache&&trainAutoCache.key===key&&Date.now()-trainAutoCache.at<60000){if(trainAutoCache.node)put(trainAutoCache.node,trainAutoCache.t);else say(trainAutoCache.why);return}
  const tmp=document.createElement('div');let r;
  try{r=await trainRun(my,tmp,T,later,nowS)}catch(e){say('failed: '+String(e&&e.message||e).slice(0,80));return}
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

// The route of a bus + train plan on the map, with the same kind of card the bus plans open: buses in colour, the train in teal between its two stations, walks dashed.
function showTrainTrip(best,o,dPt,dest,via){
  try{
    clearJRoute();
    const g=L.layerGroup(),all=[],st=i=>[TT.stops[i][1],TT.stops[i][2]],x=best.bus.x,wf=Math.round(x.f.d/WALKSPD),GREY='#5f6368',TEAL='#00897b';
    const dash={color:GREY,weight:4,dashArray:'2 8',lineCap:'round'};
    const sb=document.createElement('div');sb.className='jsb';const lines=[],WJ=[];
    const row=(cls,tm,txt,col,pt,mj)=>{
      lines.push((tm?tm+'  ':'          ')+txt);const r=document.createElement('div');r.className='jtr '+cls;r.style.setProperty('--c',col||GREY);
      const a=document.createElement('span');a.className='tm';a.textContent=tm||'';
      const l=document.createElement('span');l.className='ln'+(mj?' mj':'');
      const t=document.createElement('span');t.className='tx';if(mj)t.style.fontWeight='700';t.textContent=txt;
      r.append(a,l,t);if(pt)r.onclick=()=>map.panTo(pt);sb.append(r);return r;
    };
    const busLegs=(legs,k0)=>legs.forEach((lg,k)=>{
      const col=LEGCOLS[(k0+k)%LEGCOLS.length],ss=lg.tr[5],tt=lg.tr[6],pts=ss.slice(lg.a,lg.b+1).map(st);all.push(...pts);
      L.polyline(pts,{color:'#fff',weight:9,opacity:.9}).addTo(g);L.polyline(pts,{color:col,weight:5}).addTo(g);
      for(let q=lg.a+1;q<lg.b;q++)L.circleMarker(st(ss[q]),{radius:3,weight:1.5,color:col,fillColor:'#fff',fillOpacity:1}).bindTooltip(hhmm(tt[q])+' '+stopName(ss[q])).addTo(g);
      L.circleMarker(pts[0],{radius:6,color:'#fff',weight:2,fillColor:col,fillOpacity:1}).bindTooltip(lg.tr[0]+' from '+stopName(ss[lg.a])).addTo(g);
      L.circleMarker(pts[pts.length-1],{radius:6,color:'#fff',weight:2,fillColor:col,fillOpacity:1}).addTo(g);
      const hd=document.createElement('div');hd.className='jtr hd';
      const chip=document.createElement('span');chip.className='rt';chip.textContent=lg.tr[0];chip.style.background=col;
      const to=document.createElement('span');to.textContent=lg.tr[1]?'towards '+lg.tr[1]:'';hd.append(chip,to);sb.append(hd);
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
    const walkTo=(A,B,tm,txt)=>{if(!A||!B)return;const pl=L.polyline([A,B],dash).addTo(g);all.push(A,B);const d=L.latLng(A).distanceTo(L.latLng(B));if(d>=40){const r=row('wk',tm,txt(walkMin(d)),GREY,B);WJ.push({r,A,B,pl,txt,plan:walkMin(d),idx:lines.length-1,pre:(tm?tm+'  ':'          ')})}};
    const start=hhmm(x.ts-wf);
    L.circleMarker(o,{radius:7,weight:3,color:'#fff',fillColor:'#1e8e3e',fillOpacity:1}).bindTooltip('Start',{permanent:true,direction:'top',offset:[0,-8],className:'jtip'}).addTo(g);all.push(o);
    walkTo(o,st(x.legs[0].tr[5][x.legs[0].a]),start,m=>`Walk about ${m} min to ${stopName(x.f.i)}`);
    busLegs(x.legs,0);
    const X=best.X,Y=best.Y,xp=[X.lat,X.lon],yp=[Y.lat,Y.lon];
    row('wk',hhmm(x.there),`At ${X.name} station`,GREY,xp);
    L.polyline([xp,yp],{color:'#fff',weight:9,opacity:.9}).addTo(g);L.polyline([xp,yp],{color:TEAL,weight:5}).addTo(g);
    L.circleMarker(xp,{radius:7,color:'#fff',weight:2,fillColor:TEAL,fillOpacity:1}).bindTooltip(X.name+' station').addTo(g);L.circleMarker(yp,{radius:7,color:'#fff',weight:2,fillColor:TEAL,fillOpacity:1}).bindTooltip(Y.name+' station').addTo(g);all.push(xp,yp);
    const hd=document.createElement('div');hd.className='jtr hd';const chip=document.createElement('span');chip.className='rt';chip.textContent='🚆';chip.style.background=TEAL;
    const stt=trainStatus(best.r),to=document.createElement('span');to.textContent=`${best.r.time} to ${best.r.place}${best.r.plat?' · Plat '+best.r.plat:''} · ${stt.text}`;hd.append(chip,to);sb.append(hd);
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
      if(f.kind==='walk'){walkTo(yp,dPt,hhmm(best.arrY),m=>`Walk about ${m} min to ${dest}`);arrive=best.fin.arr}
      else{const bx=f.x;walkTo(yp,st(bx.legs[0].tr[5][bx.legs[0].a]),hhmm(best.arrY),m=>`Walk about ${m} min to ${stopName(bx.f.i)}`);busLegs(bx.legs,x.legs.length);walkTo(st(bx.legs[bx.legs.length-1].tr[5][bx.legs[bx.legs.length-1].b]),dPt,hhmm(bx.arrT),m=>`Walk about ${m} min to ${dest}`);arrive=best.fin.arr}
    }
    if(dPt){L.circleMarker(dPt,{radius:7,weight:3,color:'#fff',fillColor:'#d93025',fillOpacity:1}).bindTooltip('Destination',{permanent:true,direction:'top',offset:[0,-8],className:'jtip'}).addTo(g);all.push(dPt)}
    row('end',hhmm(arrive),'Arrive',GREY,dPt,true);
    sb.append(Object.assign(document.createElement('div'),{className:'jnote foot',textContent:'Train times from National Rail. The bus and train route lines are straight between stations.'}));
    jsheet.innerHTML='';
    const top=document.createElement('div');top.className='jsh';
    const ttl=document.createElement('span');ttl.className='jst';ttl.textContent=`${start} → ${hhmm(arrive)} · ${Math.max(1,Math.round((arrive-(x.ts-wf))/60))} min · bus, train${via?' and '+(best.fin&&best.fin.kind==='bus'?'bus':'walk'):''}`;
    const back=document.createElement('button');back.type='button';back.textContent='◂ Plan';back.onclick=()=>{jsheet.hidden=true;jbar.firstChild.textContent='Showing your journey';jbar.hidden=false;openPage('journey')};
    // The same extras a bus plan has: walks drawn on real streets with Directions, a weather line, and Share/Copy.
    const wk=document.createElement('div');wk.className='wkey';wk.hidden=!WJ.length;
    const kS=document.createElement('span'),kE=document.createElement('span');kS.className='ks';kS.textContent='Walk on real streets';kS.hidden=true;kE.className='ke';kE.textContent='Walk estimated in a straight line';wk.append(kS,kE);let nS=0;
    for(const j of WJ)walkRoute(j.A,j.B).then(w=>{
      if(!w)return;
      try{
        j.pl.setLatLngs(w.line);j.pl.setStyle({color:WALKCOL});nS++;kS.hidden=false;kE.hidden=nS>=WJ.length;
        const m=Math.max(1,Math.round(w.dist/(WALKSPD*60)));let t=j.txt(m);if(m>j.plan)t+=` · plan allowed ${j.plan}`;
        const xx=j.r.querySelector('.tx');if(xx)xx.textContent=t;lines[j.idx]=j.pre+t;
        if(xx&&w.steps&&w.steps.length>1&&!j.r.querySelector('.wst')){
          const wb=document.createElement('button');wb.type='button';wb.className='wst';wb.textContent='Directions ▾';
          const wl=document.createElement('ol');wl.className='wsteps';wl.hidden=true;
          w.steps.forEach(([tx,d])=>{const li=document.createElement('li');li.textContent=d>0?`${tx} · ${d>=1000?(d/1000).toFixed(1)+' km':d+' m'}`:tx;wl.append(li)});
          wb.onclick=e=>{e.stopPropagation();wl.hidden=!wl.hidden;wb.textContent='Directions '+(wl.hidden?'▾':'▴')};
          xx.append(' ',wb,wl);
        }
      }catch(e){logErr('train walk',e&&e.message||e)}
    });
    const tl=document.createElement('div');tl.className='jtl';
    const tile=(icon,label,fn)=>{const xb=document.createElement('button');xb.onclick=fn;xb.className='tile';const i=document.createElement('span'),l=document.createElement('span');i.className='tic';i.textContent=icon;l.textContent=label;xb.append(i,l);tl.append(xb)};
    const canShare=!!navigator.share&&/Android|iPhone|iPad|Mobi/i.test(navigator.userAgent);
    tile(canShare?'📤':'📋',canShare?'Share':'Copy',async()=>{const txt=ttl.textContent+'\n'+lines.join('\n')+'\nTrain times from National Rail, check before you travel.';
      if(canShare){try{await navigator.share({title:ttl.textContent,text:txt});return}catch(e){if(e&&e.name==='AbortError')return}}
      try{await navigator.clipboard.writeText(txt);say('Journey copied')}catch(e){try{if(navigator.share)await navigator.share({text:txt})}catch(e2){say('Could not copy')}}});
    tile('◂','Plan',back.onclick);tile('✕','Close',clearJRoute);
    ttl.style.flex='1 0 100%';top.append(ttl,tl);
    const f0=x.legs[0],s0=TT.stops[f0.tr[5][f0.a]],wxl=window.WX?window.WX.line({date:TT.date||ukToday(),leave:x.ts-wf,lat:s0[1],lon:s0[2]}):null;
    jsheet.append(top,wk,...(wxl?[wxl]:[]),sb);
    g.addTo(map);jLayer=g;closePage();jbar.hidden=true;jsheet.hidden=false;sb.scrollTop=0;jsheet.scrollTop=0;
    try{map.fitBounds(L.latLngBounds(all).pad(.15),{paddingBottomRight:[0,Math.round(innerHeight*.4)]})}catch(e){}
  }catch(e){logErr('train route',e&&e.message||e)}
}
