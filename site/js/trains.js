// Rail stations: 🚆 markers on the map and a sheet of the next trains (live from National Rail through the server).
// Needs the Live Departure Board key on the server (Settings > Keys > Trains); without it no station is drawn and nothing is asked.
const trainLayer=L.layerGroup().addTo(map),trainSeen=new Set(),TRAINZ=12;
let trainOn=null,trainKey='',trainSt=null;
const trainMins=(t,e)=>{const a=/^(\d\d):(\d\d)$/.exec(t),b=/^(\d\d):(\d\d)$/.exec(e);if(!a||!b)return null;let d=(+b[1]*60+ +b[2])-(+a[1]*60+ +a[2]);if(d<-720)d+=1440;if(d>720)d-=1440;return d};
function trainStatus(r){   // {text, late}: what to say under the time
  if(r.cancelled||/^cancel/i.test(r.est))return {text:'Cancelled'+(r.why?' · '+r.why:''),late:true};
  const m=trainMins(r.time,r.est);
  if(m!=null&&m>=1)return {text:m+' min late ('+r.est+')'+(r.why?' · '+r.why:''),late:true};
  if(/^delayed/i.test(r.est))return {text:'Delayed'+(r.why?' · '+r.why:''),late:true};
  return {text:r.est&&!/^on time$/i.test(r.est)&&m==null?r.est:'on time',late:false};
}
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
