// ---- Plan a journey: direct buses from one stop to another in the next hour ----
function dayDiff(a,b){return Math.round((Date.parse(a+'T00:00:00Z')-Date.parse(b+'T00:00:00Z'))/864e5)}
function ukToday(){return ukDay(new Date())}
function ukTomorrow(){return ukDay(new Date(Date.now()+864e5))}
function ttStale(){try{const n=TT&&TT.date?dayDiff(ukToday(),TT.date):0;return n>=2?n:0}catch(e){return 0}}
function dayWord(d){return new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'short',timeZone:'UTC'})}
function dayKind(d){const w=new Date(d+'T12:00:00Z').getUTCDay();return w===0?'Sunday':w===6?'Saturday':'weekday'}
function savedStart(){try{const v=localStorage.getItem('jstart');return v||null}catch(e){return null}}
const jny={go:false,arrive:false,day:0,when:null,from:-1,to:-1,fromLabel:null,toLabel:null,fromNote:'',toNote:'',sort:'arr',maxWalk:0,direct:false,more:false,board:{},useStop:savedStart(),maxWait:60};let jseq=0,TOMO=null,jPaint=null,jcol=false,jstep=0,LIVE=new Map();
function nearestStopTo(lat,lon){let bi=-1,bd=Infinity;TT.stops.forEach((x,i)=>{const dd=distM(lat,lon,x[1],x[2]);if(dd<bd){bd=dd;bi=i}});return{i:bi,d:bd}}
// Real places (OpenStreetMap's Nominatim) turned into the nearest bus stop. Only what you type is sent, and only after you pause.
// Place search. UK postcodes go to postcodes.io (free, built for it, fine to call as you type). Anything else goes to
// OpenStreetMap's Nominatim, whose usage policy forbids search-as-you-type, so that only runs when the person asks (go=true).
// Returns null when it is waiting for the person to ask.
const POSTCODE_RE=/^[a-z]{1,2}\d[a-z\d]?(\s*\d[a-z]{0,2})?$/i;
// Streets, villages and landmarks come from the free OS Names API through the bus-tracker-api container (the key stays on the server).
// If no OS key is set the API answers 501 and we use postcodes.io / OpenStreetMap only.
let OSOK=null;
async function osSearch(q){
  if(OSOK===false)return null;
  try{
    const c=map.getCenter();
    const r=await fetch('/api/geocode?q='+encodeURIComponent(q)+'&lat='+c.lat.toFixed(3)+'&lon='+c.lng.toFixed(3));
    if(r.status===501||r.status===404){OSOK=false;return null}
    if(!r.ok)return null;
    OSOK=true;return (await r.json()).items||[];
  }catch(e){return null}
}
async function placeSearch(q,go){
  q=String(q).trim();
  if(q.length>=4&&!POSTCODE_RE.test(q)){
    const os=await osSearch(q);
    if(os&&os.length)return os;
    if(os&&!go)return null;
  }
  if(POSTCODE_RE.test(q)){
    const r=await fetch('https://api.postcodes.io/postcodes?limit=5&q='+encodeURIComponent(q));
    if(!r.ok)throw new Error('postcode search '+r.status);
    let out=((await r.json()).result||[]).filter(x=>x.latitude!=null).map(x=>({name:x.postcode,sub:[x.admin_ward,x.admin_district].filter(Boolean).join(', '),lat:x.latitude,lon:x.longitude}));
    if(!out.length&&!/\s/.test(q)){
      const o=await fetch('https://api.postcodes.io/outcodes/'+encodeURIComponent(q));
      if(o.ok){const x=(await o.json()).result;if(x&&x.latitude!=null)out=[{name:x.outcode,sub:[].concat(x.admin_district||[]).join(', '),lat:x.latitude,lon:x.longitude}]}
    }
    return out;
  }
  if(!go)return null;
  const c=map.getCenter();
  const r=await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=gb&accept-language=en&viewbox='+[c.lng-.6,c.lat+.4,c.lng+.6,c.lat-.4].join(',')+'&q='+encodeURIComponent(q));
  if(!r.ok)throw new Error('place search '+r.status);
  return (await r.json()).map(x=>({name:x.name||String(x.display_name).split(',')[0],sub:String(x.display_name).split(',').slice(x.name?1:1,3).join(',').trim(),lat:+x.lat,lon:+x.lon}));
}
function placeHint(q,again){const b=document.createElement('button');b.className='jit';b.innerHTML='<span>🔍</span><b></b><small>Searches OpenStreetMap</small>';b.children[1].textContent='Search places for “'+q+'”';b.onclick=again;return b}
// Pick on map: close the page, show a bar, and the next tap on the map chooses the nearest stop.
let pickKey=null;const pickbar=document.createElement('div');pickbar.id='pickbar';pickbar.hidden=true;pickbar.innerHTML='<span></span><button>Cancel</button>';document.body.append(pickbar);
function startPick(key){pickKey=key;pickbar.lastChild.textContent='Cancel';closePage();closeSheet();pickbar.firstChild.textContent=key==='pin'?'Tap the map to pin a place':key==='me'?'Tap the map to set where you are':key==='from'?'Tap the map to set where you leave from':'Tap the map to set where you are going';pickbar.hidden=false;document.body.classList.add('picking')}
function endPick(){const k=pickKey;pickKey=null;pickbar.hidden=true;document.body.classList.remove('picking');if(k!=='pin')openPage(k==='me'?'where':'journey')}
pickbar.lastChild.onclick=endPick;
map.on('click',e=>{
  if(pickKey==='pin'){const ll=e.latlng;pickKey=null;pickbar.hidden=true;document.body.classList.remove('picking');setTimeout(()=>pinHere(ll),60);return}
  if(pickKey==='me'){const ll=e.latlng;pickKey=null;pickbar.hidden=true;document.body.classList.remove('picking');setMyPlace(ll.lat,ll.lng,'Picked on the map');return}
  if(!pickKey||!TT)return;
  const key=pickKey,ns=nearestStopTo(e.latlng.lat,e.latlng.lng);
  if(ns.d>3000){say('No bus stop within 3 km of there. Tap closer to a stop.');return}
  const o=setOpts(key,e.latlng.lat,e.latlng.lng,'Where you tapped');
  jny.go=false;jny[key]=o.list[0].i;jny[key+'Label']=null;jny[key+'Note']='';
  setTimeout(()=>{closeSheet();endPick()},0);
});
// Green and red tags on the map for the chosen stops.
const jMarks=L.layerGroup().addTo(map);
// Stops within a mile of a place you chose, so you can pick the one that suits (the nearest is chosen to start with).
const MILE=1609;
const walkMin=d=>Math.max(1,Math.round(d/(WALKSPD*60)));
function stopsNear(lat,lon){
  const all=[];TT.stops.forEach((x,i)=>{const d=distM(lat,lon,x[1],x[2]);if(d<=MILE)all.push({i,d})});
  all.sort((a,b)=>a.d-b.d);
  if(all.length)return all.slice(0,30);
  const far=[];TT.stops.forEach((x,i)=>{const d=distM(lat,lon,x[1],x[2]);if(d<=3000)far.push({i,d})});
  return far.sort((a,b)=>a.d-b.d).slice(0,5);
}
// Starts a plan from or to a place or stop (key 'from' or 'to'); si picks that exact stop when it is one of the stops near the point.
function planWith(key,lat,lon,label,si){
  if(!TT){say('No timetable yet. Open Settings › Map data first.');return}
  const o=setOpts(key,lat,lon,label||'');if(!o.list.length){say('No bus stops near '+(label||'there'));return}
  const it=si!=null?(o.list.find(x=>x.i===si)||o.list[0]):o.list[0];
  jny.go=false;jny[key]=it.i;jny[key+'Label']=label||null;jny[key+'Note']='';try{closeSheet()}catch(e){}openPage('journey');
}
function setOpts(key,lat,lon,label){return jny[key+'Opts']={lat,lon,label:label||'',list:stopsNear(lat,lon)}}
function setJMarks(){
  jMarks.clearLayers();
  for(const [k,col,txt] of [['from','#1e8e3e','From'],['to','#d93025','To']]){
    if(jny[k]<0)continue;const x=TT.stops[jny[k]];
    L.circleMarker([x[1],x[2]],{radius:9,weight:3,color:'#fff',fillColor:col,fillOpacity:1,interactive:false}).addTo(jMarks).bindTooltip(txt,{permanent:true,direction:'top',offset:[0,-8],className:'jtip'});
    if(typeof jLayer!=='undefined'&&jLayer)jMarks.getLayers().slice(-1)[0].unbindTooltip();   // a journey on the map has its own Start and Destination labels: these would sit on top of them
  }
}
const stopName=si=>{const x=TT.stops[si];return x[3]+scode(x)};
const originName=c=>{const x=TT.stops.find(z=>z[0]===c);return x?x[3]+scode(x):String(c)};
async function drawJourney(){
  const d=document.getElementById('pjourney');d.innerHTML='';
  hero(d,'🧭','Plan a journey','Choose where you leave from and where you are going. Shows buses in the next hour. Direct buses first; you can ask for changes.','t-blue');d.lastChild.classList.add('phero');
  skelInto(d,2);
  if(!await loadTT()){d.innerHTML='';pempty(d,MAPICO(34),'No timetable yet','Open Settings › Map data and download your area first.');return}
  if(pageOpen!=='journey')return;
  d.innerHTML='';hero(d,'🧭','Plan a journey','Choose where you leave from and where you are going. Shows buses in the next hour. Direct buses first; you can ask for changes.','t-blue');d.lastChild.classList.add('phero');
  const heroEl=d.firstChild;void heroEl;
  const sum=document.createElement('div');sum.className='jsum';sum.hidden=true;const sumT=document.createElement('button');sumT.type='button';sumT.className='jsumt';const sumX=document.createElement('button');sumX.type='button';sumX.className='jsumx';sumX.textContent='✕';sumX.setAttribute('aria-label','Clear the whole plan and start again');sumX.onclick=()=>resetPlan();sum.append(sumT,sumX);d.append(sum);
  function colUpd(){
    const on=!!jcol&&jny.go&&jny.from>=0&&jny.to>=0;d.classList.toggle('jcol',on);sum.hidden=!on;
    if(on){const m=jny.day?'Tomorrow ':'';sumT.textContent=`${jny.fromLabel||stopName(jny.from)} → ${jny.toLabel||stopName(jny.to)} · `+(jny.when==null&&!jny.day?'Now':m+(jny.arrive?'arrive by ':'')+hhmm(jny.when))+'  ✎'}
  }
  let reopen=()=>{},advance=()=>{};
  sumT.onclick=()=>{jcol=false;colUpd();reopen()};
  const fields={},notes={},optBox={};
  const svb={};const drawOpts=k=>{if(svb[k])svb[k]()};
  const choose=(key,si,label,note,keep)=>{jny.go=false;if(!keep)jny[key+'Opts']=null;jny[key]=si;jny[key+'Label']=label||null;jny[key+'Note']=note||'';fields[key].value=label||stopName(si);notes[key].textContent=note||'';drawOpts(key);advance(key);jRun()};
  const chooseNear=(key,lat,lon,label,plain)=>{const o=setOpts(key,lat,lon,label);if(!o.list.length)return;const s=o.list[0];addRecent({label,lat,lon});choose(key,s.i,label,'',true)};
  const mk=(key,label,ph,into)=>{
    const w=document.createElement('div');w.className='jf';
    const l=document.createElement('small');l.className='jl';l.textContent=label;
    const inp=document.createElement('input');inp.className='jin';inp.placeholder=ph;inp.autocomplete='off';inp.enterKeyHint='search';
    const sg=document.createElement('div');sg.className='jsg';
    const ob=document.createElement('div');ob.className='jsg jopts';ob.hidden=true;optBox[key]=ob;
    const nt=document.createElement('small');nt.className='jnote';notes[key]=nt;fields[key]=inp;
    if(jny[key]>=0){inp.value=jny[key+'Label']||stopName(jny[key]);nt.textContent=jny[key+'Note']||''}
    inp.onfocus=()=>{inp.select();if(!inp.value.trim())inp.oninput()};
    let seq=0;
    const item=(icon,name,sub,fn)=>{const b=document.createElement('button');b.className='jit';b.innerHTML='<span></span><b></b><small></small>';b.children[0].textContent=icon;b.children[1].textContent=name;b.children[2].textContent=sub||'';b.onclick=()=>{sg.innerHTML='';fn()};sg.append(b)};
    inp.oninput=()=>{
      const q=inp.value.trim().toLowerCase(),my=++seq;sg.innerHTML='';
      if(!q){for(const p of myPlaces)item(p.role==='home'?'🏠':p.role==='work'?'💼':'⭐',p.label,p.role?'pinned '+p.role:'saved place',()=>chooseNear(key,p.lat,p.lon,p.label));for(const p of recents.filter(r=>!myPlaces.some(m=>samePt(m,r))).slice(0,4))item('🕘',p.label,'recent',()=>chooseNear(key,p.lat,p.lon,p.label));return}
      if(q.length<2)return;
      for(const p of myPlaces)if(p.label&&p.label.toLowerCase().includes(q))item(p.role==='home'?'🏠':p.role==='work'?'💼':'⭐',p.label,p.role?'pinned '+p.role:'saved place',()=>chooseNear(key,p.lat,p.lon,p.label));
      const ref=lastMe||map.getCenter(),out=[];
      TT.stops.forEach((x,i)=>{if((x[3]+' '+(x[4]||'')).toLowerCase().includes(q))out.push({i,d:distM(ref.lat,ref.lng,x[1],x[2])})});
      out.sort((a,b)=>a.d-b.d);
      for(const o of out.slice(0,4))item('🚏',stopName(o.i),(o.d<1000?Math.round(o.d/10)*10+' m':(o.d/1000).toFixed(1)+' km')+stopHead(o.i),()=>choose(key,o.i,null,''));
      if(q.length<3)return;
      clearTimeout(inp._t);inp._t=setTimeout(async()=>{
        try{
          const ps=await placeSearch(inp.value.trim(),inp._go);inp._go=false;if(my!==seq)return;
          if(ps===null){sg.append(placeHint(inp.value.trim(),()=>{inp._go=true;inp.oninput()}));return}
          for(const p of ps.slice(0,4))item('📍',p.name,p.sub,()=>chooseNear(key,p.lat,p.lon,p.name));
          if(!sg.children.length){const e=document.createElement('div');e.className='bnone';e.textContent='Nothing found. Try a stop name, a place or a postcode.';sg.append(e)}
        }catch(e){if(my===seq&&!sg.children.length){const x=document.createElement('div');x.className='bnone';x.textContent='Place search is unavailable. You can still type a stop name or pick on the map.';sg.append(x)}}
      },450);
    };
    const tools=document.createElement('div');tools.className='jtools';
    pbtn(tools,'📍 Nearest to me',()=>{
      const use=()=>chooseNear(key,lastMe.lat,lastMe.lng,'My location','Nearest stop to you');
      if(lastMe)use();else{nt.textContent='Finding you…';map.once('locationfound',use);map.once('locationerror',()=>{nt.textContent='Location unavailable. Allow location for this site and try again.'});map.locate({maxZoom:15,enableHighAccuracy:true,timeout:15000})}
    },'jtool');
    mapBtn(tools,'Pick on map',()=>startPick(key),'jtool');
    {const sb=pbtn(tools,'⭐ Save place',()=>{const o=jny[key+'Opts'];if(!o)return;const k=myPlaces.findIndex(x=>samePt(x,o));if(k>=0)myPlaces.splice(k,1);else myPlaces.push({label:o.label,lat:o.lat,lon:o.lon});saveJ();svb[key]()},'jtool');
     svb[key]=()=>{const o=jny[key+'Opts'],ok=o&&o.label&&!['My location','Home','Work'].includes(o.label);sb.hidden=!ok;if(ok)sb.textContent=myPlaces.some(x=>samePt(x,o))?'⭐ Saved place':'⭐ Save place'};svb[key]()}
    w.append(...(label?[l]:[]),inp,tools,nt,ob,sg);(into||d).append(w);
  };
  // Guided steps: From, To, Day, Time.
  const S=[0,1,2,3].map(()=>{const e=document.createElement('div');e.className='jstep';return e});
  ['Where are you leaving from?','Where are you going?','Which day?','What time?'].forEach((t,i)=>{const q=document.createElement('b');q.className='jq';q.textContent=t;S[i].append(q)});
  const bar=document.createElement('div'),nav=document.createElement('div');bar.className='jsteps';nav.className='jnav';
  d.append(bar);for(const e of S)d.append(e);d.append(nav);
  mk('from','','Place, postcode or stop name',S[0]);mk('to','','Place, postcode or stop name',S[1]);drawOpts('from');drawOpts('to');
  if(homeWorkPt('home')&&homeWorkPt('work')){
    const q=document.createElement('div');q.className='jwhen';
    const go=(a,b)=>{const pa=homeWorkPt(a),pb=homeWorkPt(b);if(!pa||!pb){say('Home or Work is not in the downloaded timetable.');return}
      // Home and Work are treated as places (a pinned spot, or their saved stop), so every stop within a mile of each is considered.
      const lab={home:'Home',work:'Work'};jny.go=false;jcol=false;
      for(const [key,pt,pl] of [['from',pa,a],['to',pb,b]]){const o=setOpts(key,pt.lat,pt.lon,lab[pl]);if(!o.list.length){say(lab[pl]+' has no bus stops nearby.');jny.go=false;return}jny[key]=o.list[0].i;jny[key+'Label']=lab[pl];jny[key+'Note']='';fields[key].value=lab[pl];notes[key].textContent=''}
      jny.day=0;jny.when=null;jny.arrive=false;paint();goStep(3);find()};   // straight to the results for now, as the shortcut is meant to
    pbtn(q,'🏠 → 💼 Home to Work',()=>go('home','work'),'jtool');pbtn(q,'💼 → 🏠 Work to Home',()=>go('work','home'),'jtool');S[0].append(q);
  }
  pruneSaved();{const nr=savedJ.filter(x=>x.kind==='route').length,nt=savedJ.filter(x=>x.kind==='trip').length;if(nr||nt||myPlaces.length){const sl=document.createElement('div');sl.className='jsaved jwhen';pbtn(sl,`🧭 Saved repeats and one-offs (${nr+nt}) ›`,()=>openPage(nr?'saved':'trips'),'jtool');S[0].append(sl)}}
  // Day (today or tomorrow) and time (now, leave at, arrive by). Tomorrow and later times are timetable only.
  // Remember Leave at / Arrive by and the time of day (never the day). Used again only while that time is still ahead today, otherwise the planner starts on Now.
  const jwSave=()=>{try{if(jny.when!=null&&!jny.day)localStorage.setItem('bt-jwhen',JSON.stringify({when:jny.when,arrive:!!jny.arrive}));else localStorage.removeItem('bt-jwhen')}catch(e){}};
  if(!window._jwDone){window._jwDone=1;try{const w=JSON.parse(localStorage.getItem('bt-jwhen')||'null');if(w&&jny.when==null&&!jny.day&&Number.isFinite(w.when)&&w.when>ukSecs(new Date())){jny.when=w.when;jny.arrive=!!w.arrive}}catch(e){}}
  const mode=()=>jny.day?'tom':jny.when!=null?'later':'now';
  const defWhen=()=>jny.day?28800:Math.min(86340,Math.ceil((ukSecs(new Date())+900)/900)*900);
  const wd=document.createElement('div');wd.className='jwhen';S[2].append(wd);
  const tw=document.createElement('div');tw.className='jwhen';S[3].append(tw);
  const todayB=pbtn(wd,'📅 Today',()=>setDay(0),'jtool'),tomB=pbtn(wd,'🌅 Tomorrow',()=>setDay(1),'jtool');
  const nowB=pbtn(tw,'🕒 Now',()=>{jny.when=null;jny.arrive=false;jwSave();paint();jRun()},'jtool');
  const leaveB=pbtn(tw,'🚌 Leave at',()=>setKind(false),'jtool'),arB=pbtn(tw,'🎯 Arrive by',()=>setKind(true),'jtool');
  const ti=document.createElement('input');ti.type='time';ti.className='jtime';ti.setAttribute('aria-label','Time');tw.append(ti);
  const setDay=n=>{const was=jny.day;jny.day=n;if(n&&!was)jny.when=28800;if(!n&&was){jny.when=null;jny.arrive=false}jny.go=false;jcol=false;jwSave();paint();goStep(3);jRun()}; // changing the day waits for the time and Find buses, even if a plan is showing
  const setKind=ar=>{jny.arrive=ar;if(jny.when==null)jny.when=defWhen();jny.go=false;jcol=false;jwSave();paint();goStep(3);jRun()}; // choosing Leave at / Arrive by waits for the time and Find buses
  ti.onchange=()=>{const m=/^(\d\d):(\d\d)$/.exec(ti.value);if(m){jny.when=+m[1]*3600+ +m[2]*60;jwSave();jRun()}};
  const NAMES=['From','To','Day','Time'];
  const summ=[()=>jny.from>=0?(jny.fromLabel||stopName(jny.from)):'',()=>jny.to>=0?(jny.toLabel||stopName(jny.to)):'',()=>jny.day?'Tomorrow':'Today',()=>jny.when==null&&!jny.day?'Now':(jny.arrive?'Arrive ':'Leave ')+hhmm(jny.when)];
  let step=jstep;
  const drawBar=()=>{bar.innerHTML='';NAMES.forEach((n,i)=>{const b=document.createElement('button');b.className='jstp'+(i===step?' on':'');const v=summ[i]();b.textContent=(i+1)+' '+n+(v&&i!==step?' · '+(v.length>16?v.slice(0,15)+'…':v):'');b.onclick=()=>goStep(i);bar.append(b)})};
  const find=()=>{if(jny.from>=0&&jny.to>=0&&jny.from!==jny.to){jny.go=true;jcol=true;colUpd();drawOpts('from');drawOpts('to')}jRun()};
  const goStep=i=>{
    step=jstep=i;S.forEach((e,k)=>e.hidden=k!==i);drawBar();nav.innerHTML='';
    if(i>0)pbtn(nav,'‹ Back',()=>goStep(i-1),'jtool');
    if(i<3)pbtn(nav,'Next ›',()=>{if(i===0&&jny.from<0){say('Choose where you are leaving from first.');return}if(i===1&&jny.to<0){say('Choose where you are going first.');return}goStep(i+1)},'jtool');
    else pbtn(nav,'🔍 Find buses',find,'follow jfind');
    if(i===2)pbtn(nav,'🔍 Find buses',find,'follow jfind');   // the Day step says "Tap Find buses", so offer it here too
  };
  const paint=()=>{
    colUpd();const m=mode();todayB.classList.toggle('sel',!jny.day);tomB.classList.toggle('sel',!!jny.day);
    nowB.hidden=!!jny.day;nowB.classList.toggle('sel',m==='now');leaveB.classList.toggle('sel',m!=='now'&&!jny.arrive);arB.classList.toggle('sel',m!=='now'&&!!jny.arrive);
    ti.hidden=m==='now';ti.setAttribute('aria-label',jny.arrive?'Time to arrive by':'Time to leave');if(jny.when!=null)ti.value=hhmm24(jny.when);drawBar();
  };
  advance=key=>{goStep(key==='from'?(jny.to>=0?3:1):2)};
  reopen=()=>goStep(3);
  jPaint=paint;paint();colUpd();
  goStep(jny.from<0?0:jny.to<0?1:jny.go?3:Math.max(2,jstep));
  // Leaving from here is the usual case: when the phone has already shared its position, start From as the nearest stop and ask only where you are going.
  if(jny.from<0&&jny.to<0&&lastMe&&!window.jAutoFind)chooseNear('from',lastMe.lat,lastMe.lng,'My location','Nearest stop to you');
  if(window.jAutoFind){window.jAutoFind=false;if(jny.from>=0&&jny.to>=0&&jny.from!==jny.to){jny.day=0;jny.when=null;jny.arrive=false;paint();goStep(3);find()}}   // 'Missed it' on the guide: straight to the results for now
  const row=document.createElement('div');row.className='bacts';
  pbtn(row,'✕ Clear',()=>resetPlan(),'follow grey2');
  pbtn(row,'⇄ Swap',()=>{for(const k of ['Label','Note','Opts','']){[jny['from'+k],jny['to'+k]]=[jny['to'+k],jny['from'+k]]}
    for(const k of ['from','to']){fields[k].value=jny[k]>=0?(jny[k+'Label']||stopName(jny[k])):'';notes[k].textContent=jny[k+'Note']||'';drawOpts(k)}jRun()},'follow grey2');
  d.append(row);
  const res=document.createElement('div');res.id='jres';res.className='jres';d.append(res);
  jRun();
}
// Journeys with one change: ride a bus from the start to a stop X, change there (or walk up to 400 m to another stop Y),
// then ride on to the destination. Walking is counted at about 75 m a minute (a brisk pace that still allows a little for crossing roads), plus 2 minutes to spare.
// Planning walks are straight-line distances at 1.25 m/s (75 m a minute). Street routes, where available, are shown on the journey sheet only.
const WALKMAX=400,WALKBASE=1.25,LEAVE_BUFFER=300;   // LEAVE_BUFFER is the old fixed 5 min: only used to read rules saved before the time to get ready became a setting
const readySecs=()=>((typeof srv!=='undefined'&&srv.cfg&&srv.cfg.ready)||LEAVE_BUFFER);   // time to get ready (Settings > Alerts)
const ruleWalk=c=>c.walk!=null?c.walk:Math.max(0,(c.lead||0)-LEAVE_BUFFER);   // walk seconds of a set-off rule
// Walking pace (m/s): 1.25 (75 m a minute) is the recommended default; the Options menu can change it and the choice is remembered on this device.
let WALKSPD=(()=>{try{const v=+localStorage.getItem('bt-pace');return [1,1.25,1.5].includes(v)?v:WALKBASE}catch(e){return WALKBASE}})();
const pcCtx=()=>({TT,tripsAt,stopGrid,WALKSPD,WALKMAX,maxWait:jny.maxWait});   // what the search in plan-core.js needs, taken from the page now
function oneChange(cand,F=jny.from,B=jny.to,cx={}){return pcOneChange(pcCtx(),cand,F,B,cx)}
// The walk between two buses of a journey: [from stop, to stop], or null when you change at the same stop. One entry per change.
const legWalks=legs=>legs.slice(1).map((lg,k)=>{const a=legs[k].tr[5][legs[k].b],b=lg.tr[5][lg.a];return a!==b?[a,b]:null});
const chgWord=n=>n<1?'direct':n===1?'1 change':n+' changes';
// The search can run in a background worker (plan-worker.js): the answer then does not depend on how fast the phone is, and the screen stays smooth.
// pwSearch gives the worker's result, or null when it can't be used (no worker, an error, no reply in 10 s), and the page then searches itself.
let pwW=null,pwTT=null,pwId=0,pwOff=false;const pwWait=new Map();
function pwFail(){pwOff=true;try{pwW&&pwW.terminate()}catch(e){}pwW=null;for(const f of pwWait.values())f(null);pwWait.clear()}
function pwSearch(req){
  if(pwOff||typeof Worker==='undefined'||!TT)return Promise.resolve(null);
  try{
    if(!pwW){
      pwW=new Worker('js/plan-worker.js');pwTT=null;
      pwW.onmessage=e=>{const m=e.data,f=pwWait.get(m.id);if(!f)return;pwWait.delete(m.id);if(m.err)logErr('plan','worker: '+m.err);f(m.r||null)};
      pwW.onerror=()=>{logErr('plan','worker failed, searching on the page instead');pwFail()};
    }
    // The timetable goes over once (only what the search reads), and again if the page loads a new one.
    if(pwTT!==TT){pwW.postMessage({t:'tt',stops:TT.stops,trips:TT.trips.map(tr=>[tr[0],0,0,0,0,tr[5],tr[6]])});pwTT=TT}
    const id=++pwId;
    return new Promise(res=>{
      const to=setTimeout(()=>{if(pwWait.delete(id)){logErr('plan','worker gave no answer in 10 s, searching on the page instead');pwFail();res(null)}},10000);
      pwWait.set(id,r=>{clearTimeout(to);res(r)});
      pwW.postMessage({t:'s',id,walkspd:WALKSPD,walkmax:WALKMAX,maxWait:jny.maxWait,req});
    });
  }catch(e){pwFail();return Promise.resolve(null)}
}
function legRow(tr,txt){const d=document.createElement('div');d.className='jleg';const a=document.createElement('span');a.className='rt';a.textContent=tr[0];a.style.background=tagCol(tr[0]);const t=document.createElement('span');t.textContent=txt;d.append(a,t);return d}
// Draw a journey on the map: one coloured line per bus leg, a dashed grey line for any walk.
var jLayer=null;const jbar=document.createElement('div');jbar.id='jbar';jbar.hidden=true;jbar.innerHTML='<span>Showing your journey</span><button>Plan</button><button>Clear</button>';document.body.append(jbar);jbar.children[1].onclick=()=>openPage('journey');
// A journey with a change that is about to run (opened from an alert, the planner or Saved): the search bar shows the first bus, then the next one once you are done with the first.
// Done = your phone is within 100 m of its get-off stop; with no recent location fix, the scheduled arrival time passing instead.
let legTimer=null;
// The guide card (like a maps app): the next thing to do, when you arrive, and an End button. Shown while a forced Follow runs.
const jnav=document.createElement('div');jnav.id='jnav';jnav.hidden=true;jnav.innerHTML='<div class="jnh"></div><div class="jns"></div><button class="jnm" hidden>Plan next</button><button class="jne">End</button>';document.body.append(jnav);
jnav.querySelector('.jnh').onclick=()=>{jsheet.classList.remove('min')};   // tap the card to open the full plan
jnav.querySelector('.jne').onclick=()=>{const ln=lineBox.value,mine=jLegs&&ln&&jLegs.some(l=>String(l.tr[0])===ln);stopLegWatch();if(mine)setRoute('');clearJRoute();toastMsg('Guide ended')};   // End also drops the bus filter the guide set
function navMissed(on,fn){const b=jnav.querySelector('.jnm');b.hidden=!on;b.onclick=fn||null}
function navPaint(head,sub){jnav.hidden=false;jnav.querySelector('.jnh').textContent=head;jnav.querySelector('.jns').textContent=sub;guideGap()}
// Keep the map buttons (zoom, locate) below the guide card instead of under it
function guideGap(){try{document.documentElement.style.setProperty('--jn',(jnav.hidden?0:jnav.offsetHeight+16)+'px');document.documentElement.classList.toggle('guide',!jnav.hidden)}catch(e){}}
var jFollowTxt='';   // what a forced Follow is doing now (walk to a stop, or ride): shown in the minimised plan bar
function stopLegWatch(){window.navBox=null;clearInterval(legTimer);legTimer=null;jnav.hidden=true;navMissed(false);guideGap();if(jFollowTxt){jFollowTxt='';if(jMini)try{jMini(jsheet.classList.contains('min'))}catch(e){}}}
function followLegs(legs,force){
  stopLegWatch();if(!legs||(!force&&legs.length<2))return false;
  if(force){if(TT.date!==ukToday()||jny.day){toastMsg('Following works for a plan that runs today.');return false}}
  else if(TT.date!==ukToday()||ukSvc(new Date())<legs[0].tr[6][legs[0].a]-1800)return false;   // only for a journey that is about to run or running: a preview of a later trip leaves the search bar alone
  const fixOK=()=>!!lastMe&&Date.now()-liveT<60000,dStop=si=>{const q=TT.stops[si];return L.latLng(q[1],q[2]).distanceTo(lastMe)};
  // Follow with a GPS fix starts from where you are: the leg whose stops you are nearest (so starting on the second bus follows the second bus)
  const locate=()=>{let i=0,bd=1e12;legs.forEach((lg,n)=>{for(let j=lg.a;j<=lg.b;j++){const d=dStop(lg.tr[5][j]);if(d<bd-1){bd=d;i=n}}});return i};
  window.navBox=null;if(force){try{const b=TT.stops[legs[0].tr[5][legs[0].a]];const pad=lastMe?L.latLngBounds([b[1],b[2]],[lastMe.lat,lastMe.lng]):L.latLngBounds([b[1],b[2]],[b[1],b[2]]);window.navBox=pad.pad(.6)}catch(e){}}
  let located=!!force&&fixOK(),k=located?locate():0,shown=String(legs[k].tr[0]);setRoute(shown);const got=[];
  // Follow (forced): once a leg is about to board, follow that leg's own bus on the map, found by its matched timetable trip.
  const grab=()=>{if(!force||got[k])return;const lg=legs[k];if(ukSvc(new Date())<lg.tr[6][lg.a]-120)return;for(const m of markers.values())if(m._fc&&TT.trips[m._fc.ti]===lg.tr){got[k]=true;startFollow(m);return}};
  let missN=0;
  const tick=()=>{
    if(lineBox.value!==shown||!jLayer){stopLegWatch();return}   // you changed the search or closed the journey: leave it alone
    if(force&&!located&&fixOK()){located=true;const i=locate();if(i!==k){k=i;shown=String(legs[k].tr[0]);setRoute(shown)}}
    grab();
    const lg=legs[k],s=TT.stops[lg.tr[5][lg.b]],now=ukSvc(new Date());
    if(force){   // say what you should be doing: walk to the stop the next bus leaves from, or ride
      const bs=lg.tr[5][lg.a],on=followed&&followed._fc&&TT.trips[followed._fc.ti]===lg.tr,ln=String(lg.tr[0]);let tx,ride=null;
      if(!on&&now<lg.tr[6][lg.b]&&fixOK()&&dStop(bs)>80)tx=`Walk to ${stopName(bs)} · ${walkMin(dStop(bs))} min · ${ln} at ${hhmm(lg.tr[6][lg.a])}`;
      else if(now<lg.tr[6][lg.a]-120){
        tx=`${ln} from ${stopName(bs)} at ${hhmm(lg.tr[6][lg.a])} · in ${Math.max(0,Math.round((lg.tr[6][lg.a]-now)/60))} min`;
        // The bus itself, if it is on the map: roughly how far away it is (straight line, about 350 m a minute in town).
        for(const m of markers.values())if(m._fc&&TT.trips[m._fc.ti]===lg.tr){const q=TT.stops[bs],dm=distM(m.getLatLng().lat,m.getLatLng().lng,q[1],q[2]);tx+=dm<150?' · bus is at the stop':` · bus ~${Math.max(1,Math.round(dm/350))} min away (${dm<1000?Math.round(dm/10)*10+' m':(dm/1000).toFixed(1)+' km'})`;break}
      }
      else{ride=on?{stop:stopName(lg.tr[5][lg.b]),t:lg.tr[6][lg.b]}:null;tx=`${ln} · get off at ${stopName(lg.tr[5][lg.b])} ${hhmm(lg.tr[6][lg.b])} · in ${Math.max(0,Math.round((lg.tr[6][lg.b]-now)/60))} min`+(on&&goStops>=0?(goStops===0?' · this stop':` · ${goStops} stop${goStops===1?'':'s'}`):'')};
      // Missed it: the bus left its boarding stop over 90 s ago, you have a fresh fix and are over 150 m from that stop, it is not the bus you are following,
      // you are not near where the bus should be (a stop it served in the last 6 min or the next 90 s, so a late bus you are riding does not count) and this held on two checks in a row.
      let rid=false;if(!on&&fixOK())for(let j=lg.a;j<=lg.b&&!rid;j++){const tj=lg.tr[6][j];if(tj>=now-360&&tj<=now+90&&dStop(lg.tr[5][j])<250)rid=true}
      missN=(!on&&!rid&&fixOK()&&dStop(bs)>150&&now>lg.tr[6][lg.a]+90&&now<lg.tr[6][lg.b])?missN+1:0;const missed=missN>=2;
      navMissed(missed,missed?()=>{const z=legs[legs.length-1],ds=jny.toOpts&&jny.toOpts.lat!=null?{lat:jny.toOpts.lat,lon:jny.toOpts.lon,label:jny.toOpts.label}:{lat:TT.stops[z.tr[5][z.b]][1],lon:TT.stops[z.tr[5][z.b]][2],label:stopName(z.tr[5][z.b])};
        stopLegWatch();window.jAutoFind=true;planWith('to',ds.lat,ds.lon,ds.label);planWith('from',lastMe.lat,lastMe.lng,'My location');toastMsg('Planning the next bus from where you are')}:null);
      if(missed)tx=`Missed the ${ln}? · bus left ${hhmm(lg.tr[6][lg.a])}`;
      {const z=legs[legs.length-1],er=Math.max(0,Math.round((z.tr[6][z.b]-now)/60));
        // Riding the bus: say once what to do and when (get off, stops to go; the time and minutes underneath). Otherwise the line, stop and departure time.
        if(ride&&!missed)navPaint(`Get off at ${ride.stop}`+(goStops>=0?(goStops===0?' · this stop':` · ${goStops} stop${goStops===1?'':'s'}`):''),`${hhmm(ride.t)} · in ${Math.max(0,Math.round((ride.t-now)/60))} min`+(legs.length>1&&lg!==z?` · then ${chgWord(legs.length-1-k)} to go`:''));
        else navPaint(tx,`Arrive ${hhmm(z.tr[6][z.b])} at ${stopName(z.tr[5][z.b])} · ${er} min`)}
      if(tx!==jFollowTxt){jFollowTxt=tx;if(jMini)try{jMini(jsheet.classList.contains('min'))}catch(e){}}
    }
    if(now<lg.tr[6][lg.a]-120)return;   // not boarded yet
    const fix=lastMe&&Date.now()-liveT<60000;
    const done=fix?L.latLng(s[1],s[2]).distanceTo(lastMe)<100:now>=lg.tr[6][lg.b];
    if(!done)return;
    if(k>=legs.length-1){stopLegWatch();toastMsg('You have arrived');const sh=shown;setTimeout(()=>{if(lineBox.value===sh)setRoute('');if(jLegs===legs)clearJRoute()},120000);return}   // two minutes after arriving the bus filter clears, unless you have changed the search   // only a forced follow rides the last bus to the end
    k++;shown=String(legs[k].tr[0]);setRoute(shown);toastMsg('Now bus '+shown);grab();
    if(!force&&k>=legs.length-1)stopLegWatch();
  };
  legTimer=setInterval(tick,5000);grab();if(force)tick();return true;   // a forced Follow paints the guide card at once, not after the first 5 s tick
}
// While you follow a bus on a journey shown on the map, the stop where you get off is marked with how many stops are left (stops to go: counted from the stop nearest the bus, so it is approximate).
var jLegs=null,goLayer=null,goText='',goStops=-1;
function paintGetOff(){
  try{
    const lg=jLegs&&jLayer&&followed&&TT?jLegs.find(l=>String(l.tr[0])===String(followed._line||'')):null;
    if(!lg){if(goLayer){map.removeLayer(goLayer);goLayer=null}goText='';goStops=-1;return}
    const s=TT.stops[lg.tr[5][lg.b]],bp=followed.getLatLng();
    let bi=lg.a,bd=1e12;for(let k=lg.a;k<=lg.b;k++){const q=TT.stops[lg.tr[5][k]],d=distM(bp.lat,bp.lng,q[1],q[2]);if(d<bd){bd=d;bi=k}}
    // The count goes on the guide card at the top, not on the map, where the flag covered the Destination label.
    goStops=Math.max(0,lg.b-bi);if(goLayer){map.removeLayer(goLayer);goLayer=null}
  }catch(e){logErr('go flag',e&&e.message||e)}
}
setInterval(paintGetOff,3000);
var miniTimer=0,jMini=null;
// A one-off alert made from a plan keeps that plan on this phone (today only, newest ten), so the notification can open it again with the bus followed (FT-004).
function keepPlan(info){try{const key=JSON.stringify(info.legs);if(keptPlans[0]&&JSON.stringify(keptPlans[0].legs)===key)return;keptPlans=keptPlans.filter(x=>x&&x.date>=ukToday()&&JSON.stringify(x.legs)!==key);keptPlans.unshift({kind:'trip',id:Date.now().toString(36),title:info.title,date:info.date,leave:info.leave,arrive:info.arrive,lines:info.lines,legs:info.legs,walk:info.walk,ends:info.ends,expires:Date.now()+3*864e5});keptPlans=keptPlans.slice(0,10);saveJ()}catch(e){}}
async function reopenKeptPlan(route){try{const sv=keptPlans.find(x=>x&&x.date===ukToday()&&x.legs.some(l=>String(l.r)===String(route)));if(!sv)return false;const before=jLegs;await showSavedTrip(sv);if(jLegs&&jLegs!==before&&followLegs(jLegs,true)&&jMini)jMini(true);return true}catch(e){return false}}
function clearJRoute(){stopLegWatch();clearInterval(miniTimer);if(typeof jsheet!=='undefined')jsheet.classList.remove('min');jLegs=null;paintGetOff();if(jLayer){map.removeLayer(jLayer);jLayer=null}jbar.hidden=true;if(typeof jsheet!=='undefined')jsheet.hidden=true}
jbar.lastChild.onclick=clearJRoute;
var LEGCOLS=['#e91e8c','#e8710a','#9334e6'];   // the first bus of a plan is magenta, so it stands out from the blue full route of the bus
const jsheet=document.createElement('div');jsheet.id='jsheet';jsheet.hidden=true;document.body.append(jsheet);
function optNav(items,i,ends,W){return{i,n:items.length,go:d=>{const j=(i+d+items.length)%items.length;W(()=>showJourney(items[j].legs,items[j].walk,ends,optNav(items,j,ends,W)))},all:()=>showOptionsMap(items,ends,W)}}
const tripSaved=info=>savedJ.find(x=>x.kind==='trip'&&x.date===info.date&&JSON.stringify(x.legs)===JSON.stringify(info.legs));
function toggleTrip(info){const e=tripSaved(info);if(e)savedJ=savedJ.filter(x=>x!==e);else savedJ.push({...info,id:Date.now().toString(36)});saveJ();return !e}
// Street routes for walking legs, from the server (OSRM, openrouteservice fallback). If both fail, the straight dotted line and the estimate stay.
const WALKC=new Map();let walkOff=0;const WALKCOL='#e0108c';
// ---- Real road lines for bus legs (the server saves them from the timetable feed; a trip's 8th item is its shape key) ----
// Trips without a shape, or a failed fetch, keep the old straight stop-to-stop line.
const SHPC=new Map(),SHPBAD=new Set();let shpOff=0;
async function loadShapes(keys){
  if(!API||Date.now()<shpOff)return;
  const need=[...new Set(keys.filter(k=>k&&!SHPC.has(k)&&!SHPBAD.has(k)))];
  for(let i=0;i<need.length;i+=40){
    const part=need.slice(i,i+40);
    try{
      const j=await api('GET','/shapes?ids='+encodeURIComponent(part.join(',')));
      for(const k of part){const f=j[k];if(f&&f.length>=4){const pl=[];for(let q=0;q+1<f.length;q+=2)pl.push([f[q],f[q+1]]);SHPC.set(k,pl)}else SHPBAD.add(k)}
    }catch(e){shpOff=Date.now()+6e4;return}
  }
}
// The part of a shape between two stops (each [lat,lon]); null if either stop is more than 80 m from the line or they are the wrong way round.
function shapeSlice(key,A,B){
  const p=SHPC.get(key);if(!p||p.length<2)return null;
  const k=Math.cos(A[0]*Math.PI/180),X=q=>q[1]*111320*k,Y=q=>q[0]*110574;
  const proj=(P,from)=>{let best=null;const px=X(P),py=Y(P);
    for(let i=from;i<p.length-1;i++){
      const ax=X(p[i]),ay=Y(p[i]),dx=X(p[i+1])-ax,dy=Y(p[i+1])-ay,l=dx*dx+dy*dy;
      let t=l?((px-ax)*dx+(py-ay)*dy)/l:0;t=Math.max(0,Math.min(1,t));
      const d=Math.hypot(px-ax-t*dx,py-ay-t*dy);
      if(!best||d<best.d)best={d,i,t,pt:[p[i][0]+(p[i+1][0]-p[i][0])*t,p[i][1]+(p[i+1][1]-p[i][1])*t]};
    }
    return best};
  const a=proj(A,0);if(!a||a.d>80)return null;
  const b=proj(B,a.i);if(!b||b.d>80||b.i+b.t<=a.i+a.t)return null;
  return [a.pt,...p.slice(a.i+1,b.i+1),b.pt];
}
// list: [{key,A,B,pls:[polyline,...]}]; once the shapes arrive each polyline is redrawn along the road, if the layer is still showing.
function upgradeShapes(list,g,again){
  const keys=list.map(x=>x.key).filter(Boolean);
  if(!API){return}
  loadShapes(keys).then(()=>{
    if(jLayer!==g)return;
    let retry=false;
    for(const x of list){
      const nm=x.ln||'?';
      if(!x.key){logErr('shape',`Bus ${nm}: no road shape in the timetable (drawn straight)`);continue}
      const sl=shapeSlice(x.key,x.A,x.B);
      if(sl){for(const pl of x.pls)try{pl.setLatLngs(sl)}catch(e){}continue}
      if(SHPC.has(x.key))logErr('shape',`Bus ${nm}: the road shape does not pass near the boarding or get-off stop (drawn straight)`);
      else if(SHPBAD.has(x.key))logErr('shape',`Bus ${nm}: the server has no road shape for this trip (drawn straight)`);
      else{retry=true;logErr('shape',`Bus ${nm}: road shape could not be fetched (drawn straight)`)}
    }
    if(retry&&!again)setTimeout(()=>{if(jLayer===g)upgradeShapes(list,g,true)},65000);   // the fetch failed: try once more after the pause
  });
}
async function walkRoute(a,b){
  if(!API||Date.now()<walkOff)return null;
  const k=[a[0],a[1],b[0],b[1]].map(v=>(+v).toFixed(5)).join(',');
  if(WALKC.has(k))return WALKC.get(k);
  try{
    const r=await fetch('api/walk?flat='+(+a[0]).toFixed(5)+'&flon='+(+a[1]).toFixed(5)+'&tlat='+(+b[0]).toFixed(5)+'&tlon='+(+b[1]).toFixed(5));
    if(r.status===501){walkOff=Date.now()+6e5;logErr('walk','not available (501)');return null}
    if(r.status===429){walkOff=Date.now()+3e5;logErr('walk','limit reached (429)');return null}
    if(!r.ok){logErr('walk','routing failed ('+r.status+')');throw 0}
    const j=await r.json();if(!j.line||j.line.length<2)throw 0;
    WALKC.set(k,j);return j;
  }catch(e){walkOff=Date.now()+3e4;return null}
}
// Stops are ranked by straight-line walking distance. For the nearest few stops at each end, ask for the real street distance and plan
// again, so a stop whose street route loops round the block is not picked just because it looks close on the map. Other stops are scaled
// by the typical difference. Needs the street routing key on the server; without it nothing changes.
const REALN=8;
async function streetRefine(){
  if(!API||Date.now()<walkOff)return false;
  const jobs=[];
  for(const [o,end] of [[jny.fromOpts,'f'],[jny.toOpts,'t']])if(o&&o.lat!=null&&o.list&&o.list.length&&!o.real){o.real=true;jobs.push([o,end])}
  if(!jobs.length)return false;
  let changed=false;
  for(const [o,end] of jobs){
    const near=o.list.slice(0,REALN),ratios=[];let k=0;
    const work=async()=>{while(k<near.length){const it=near[k++],st=TT.stops[it.i],sp=[st[1],st[2]],pl=[o.lat,o.lon];
      const w=await walkRoute(end==='f'?pl:sp,end==='f'?sp:pl);
      if(w&&w.dist>0){if(it.d0==null)it.d0=it.d;it.d=Math.max(w.dist,it.d0);it.rd=true;ratios.push(it.d/Math.max(it.d0,20))}}};
    await Promise.all([work(),work(),work()]);
    if(!ratios.length)continue;
    ratios.sort((a,b)=>a-b);const r=Math.min(3,Math.max(1,ratios[ratios.length>>1]));
    for(const it of o.list)if(!it.rd){if(it.d0==null)it.d0=it.d;it.d=it.d0*r}
    o.list.sort((a,b)=>a.d-b.d);changed=true;
  }
  return changed;
}
function showJourney(legs,walk,ends,nav,quiet){
  try{
    clearJRoute();const g=L.layerGroup(),all=[],st=i=>[TT.stops[i][1],TT.stops[i][2]],J={};
    const dash={color:'#5f6368',weight:4,dashArray:'2 8',lineCap:'round'},GREY='#5f6368';
    const sb=document.createElement('div');sb.className='jsb';
    const lines=[],SHL=[];
    const row=(cls,tm,txt,col,pt,mj)=>{
      lines.push((tm?tm+'  ':'          ')+txt);
      const r=document.createElement('div');r.className='jtr '+cls;r.style.setProperty('--c',col||GREY);
      const a=document.createElement('span');a.className='tm';a.textContent=tm||'';
      const l=document.createElement('span');l.className='ln'+(mj?' mj':'');
      const t=document.createElement('span');t.className='tx';if(mj)t.style.fontWeight='700';t.textContent=txt;
      r.append(a,l,t);if(pt)r.onclick=()=>map.panTo(pt);sb.append(r);return r;
    };
    const f0=legs[0],fs=f0.tr[5][f0.a],tb0=f0.tr[6][f0.a],z=legs[legs.length-1],zs=z.tr[5][z.b],tz=z.tr[6][z.b];
    let leave=tb0,arrive=tz,rEnd=null,endIdx=-1,adjL=0,adjA=0;
    if(ends&&ends.f){
      const d=L.latLng(ends.f).distanceTo(L.latLng(st(fs)));
      if(d>=40){const w=Math.round(d/WALKSPD);leave=tb0-w;const r0=row('wk',hhmm(leave),`Walk about ${walkMin(d)} min to ${stopName(fs)}`,GREY,ends.f);J.f={r:r0,idx:lines.length-1,pre:hhmm(leave)+'  ',A:ends.f,B:st(fs),plan:walkMin(d),txt:m=>`Walk ${m} min to ${stopName(fs)} (by street)`}}
    }
    const WK=legs.length>2?legWalks(legs):[walk];   // a journey with more than one change works out each walk from its buses
    legs.forEach((lg,k)=>{
      const col=LEGCOLS[k%LEGCOLS.length],ss=lg.tr[5],tt=lg.tr[6],pts=ss.slice(lg.a,lg.b+1).map(st);all.push(...pts);
      const pw=L.polyline(pts,{color:'#fff',weight:9,opacity:.9}).addTo(g),pc=L.polyline(pts,{color:col,weight:5}).addTo(g);SHL.push({key:lg.tr[7],ln:lg.tr[0],A:pts[0],B:pts[pts.length-1],pls:[pw,pc]});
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
        for(let q=lg.a+1;q<lg.b;q++){
          const r=document.createElement('div');r.className='jtr';r.style.setProperty('--c',col);
          const a2=document.createElement('span');a2.className='tm';a2.textContent=hhmm(tt[q]);
          const l2=document.createElement('span');l2.className='ln';
          const t2=document.createElement('span');t2.className='tx';t2.textContent=stopName(ss[q]);
          r.append(a2,l2,t2);const p=st(ss[q]);r.onclick=()=>map.panTo(p);box.append(r);
        }
        tg.onclick=()=>{box.hidden=!box.hidden;t.textContent=(box.hidden?'▸ ':'▾ ')+n+' stop'+(n>1?'s':'')};
      }
      row('',hhmm(tt[lg.b]),stopName(ss[lg.b]),col,pts[pts.length-1],true);
      const nx=legs[k+1];
      if(nx){
        const wait=Math.max(1,Math.round((nx.tr[6][nx.a]-tt[lg.b])/60));
        const wk=WK[k];
        if(wk){
          const A=st(wk[0]),B=st(wk[1]),pc=L.polyline([A,B],dash).addTo(g);
          const d=L.latLng(A).distanceTo(L.latLng(B));
          const rc=row('wk','',`Change: walk ${walkMin(d)} min to ${stopName(wk[1])} · ${wait} min to spare`,GREY,B);
          J[k?'c'+k:'c']={r:rc,idx:lines.length-1,pre:'          ',A,B,pl:pc,plan:walkMin(d),txt:m=>`Change: walk ${m} min to ${stopName(wk[1])} (by street) · ${wait} min to spare${m>wait?' · you may miss it':''}`,keepWarn:true}
        }else row('wk','',`Change here · ${wait} min wait`,GREY);
      }
    });
    if(ends){
      const a0=st(fs),z0=st(zs);
      if(ends.f){const pf=L.polyline([ends.f,a0],dash).addTo(g);if(J.f)J.f.pl=pf;L.circleMarker(ends.f,{radius:7,weight:3,color:'#fff',fillColor:'#1e8e3e',fillOpacity:1}).bindTooltip('Start',{permanent:true,direction:'top',offset:[0,-8],className:'jtip'}).addTo(g);all.push(ends.f)}
      if(ends.t){
        const pt=L.polyline([z0,ends.t],dash).addTo(g);L.circleMarker(ends.t,{radius:7,weight:3,color:'#fff',fillColor:'#d93025',fillOpacity:1}).bindTooltip('Destination',{permanent:true,direction:'top',offset:[0,-8],className:'jtip'}).addTo(g);all.push(ends.t);
        const d=L.latLng(z0).distanceTo(L.latLng(ends.t));
        if(d>=40){arrive=tz+Math.round(d/WALKSPD);const rt=row('wk',hhmm(tz),`Walk about ${walkMin(d)} min to destination`,GREY,ends.t);J.t={r:rt,idx:lines.length-1,pre:hhmm(tz)+'  ',A:z0,B:ends.t,pl:pt,plan:walkMin(d),txt:m=>`Walk ${m} min to destination (by street)`}}
        rEnd=row('end',hhmm(arrive),'Arrive',GREY,ends.t,true);endIdx=lines.length-1;
      }
    }
    const dayAdd=jny.day&&TT.date===ukToday()?864e5:0;
    const info={kind:'trip',title:(jny.fromLabel||stopName(fs))+' → '+(jny.toLabel||stopName(zs)),date:jny.day&&TT.date===ukToday()?ukTomorrow():TT.date||ukToday(),leave,arrive,lines:[...lines],
      legs:legs.map(lg=>({r:lg.tr[0],o:lg.tr[3],s:lg.tr[4],a:TT.stops[lg.tr[5][lg.a]][0],b:TT.stops[lg.tr[5][lg.b]][0]})),
      walk:(w1=>w1?[TT.stops[w1[0]][0],TT.stops[w1[1]][0]]:null)(WK.find(Boolean)),ends:ends||null,expires:Date.now()+(arrive-ukSvc(new Date()))*1000+dayAdd+300000};
    if(quiet)return info;
    upgradeShapes(SHL,g);
    let ttlEl=null;
    const wj=Object.values(J).filter(j=>j.pl),wk=document.createElement('div');wk.className='wkey';wk.hidden=!wj.length;
    const kStreet=document.createElement('span'),kEst=document.createElement('span');
    kStreet.className='ks';kStreet.textContent='Walk on real streets';kStreet.hidden=true;kEst.className='ke';kEst.textContent='Walk estimated in a straight line';
    wk.append(kStreet,kEst);let nStreet=0;
    for(const j of wj){
      walkRoute(j.A,j.B).then(w=>{
        if(!w)return;
        j.line=w.line;j.dist=w.dist;
        try{
          j.pl.setLatLngs(w.line);j.pl.setStyle({color:WALKCOL});nStreet++;kStreet.hidden=false;kEst.hidden=nStreet>=wj.length;
          const m=Math.max(1,Math.round(w.dist/(WALKSPD*60)));j.mins=m;
          let t=j.txt(m);if(!j.keepWarn&&m>j.plan)t+=` · plan allowed ${j.plan}`;
          const x=j.r.querySelector('.tx');if(x)x.textContent=t;
          if(x&&w.steps&&w.steps.length>1&&!j.r.querySelector('.wst')){
            const wb=document.createElement('button');wb.type='button';wb.className='wst';wb.textContent='Directions ▾';
            const wl=document.createElement('ol');wl.className='wsteps';wl.hidden=true;
            w.steps.forEach(([tx,d])=>{const li=document.createElement('li');li.textContent=d>0?`${tx} · ${d>=1000?(d/1000).toFixed(1)+' km':d+' m'}`:tx;wl.append(li)});
            wb.onclick=e=>{e.stopPropagation();wl.hidden=!wl.hidden;wb.textContent='Directions '+(wl.hidden?'▾':'▴')};
            x.append(' ',wb,wl);
          }
          // A street walk that is longer (or shorter) than the plan moves the leave and arrive times too.
          if(j===J.t)adjA=(m-j.plan)*60;else if(j===J.f){adjL=-(m-j.plan)*60;j.pre=hhmm(leave+adjL)+'  '}
          lines[j.idx]=j.pre+t;
          if(j===J.t||j===J.f){
            const L2=leave+adjL,A2=arrive+adjA;
            if(ttlEl)ttlEl.textContent=`${hhmm(L2)} → ${hhmm(A2)} · ${Math.max(1,Math.round((A2-L2)/60))} min · ${chgWord(legs.length-1)}`;
            if(rEnd){const tm=rEnd.querySelector('.tm');if(tm)tm.textContent=hhmm(A2);lines[endIdx]=hhmm(A2)+'  Arrive'}
            if(J.f){const tm=J.f.r.querySelector('.tm');if(tm)tm.textContent=hhmm(L2)}
            info.leave=L2;info.arrive=A2;info.expires=Date.now()+(A2-ukSvc(new Date()))*1000+dayAdd+300000;lastjSave();
          }
        }catch(e){logErr('plan time',e&&e.message||e)}
      });
    }
    // Sheet: summary, option stepper, and the stop-by-stop card.
    jsheet.innerHTML='';
    const top=document.createElement('div');top.className='jsh';
    const ttl=document.createElement('span');ttl.className='jst';ttlEl=ttl;
    ttl.textContent=`${hhmm(leave)} → ${hhmm(arrive)} · ${Math.max(1,Math.round((arrive-leave)/60))} min · ${chgWord(legs.length-1)}`;const pg=document.createElement('div'),tl=document.createElement('div');pg.className='jpg';tl.className='jtl';const mn=document.createElement('button');mn.type='button';mn.className='jmn';mn.textContent='▾';mn.title='Minimise the plan';mn.setAttribute('aria-label','Minimise the plan');const mini=document.createElement('div');mini.className='jmini';const jml=document.createElement('span');jml.className='jml';const mx=document.createElement('button');mx.type='button';mx.className='jmn';mx.textContent='▴';mx.title='Show the plan';mx.setAttribute('aria-label','Show the plan');mini.append(jml,mx);
    // Minimise: the sheet shrinks to one line (the next step from the timetable) so the map shows while you follow; ▴ brings it back.
    const miniPaint=()=>{const now=ukSvc(new Date()),td=TT.date===ukToday()&&!jny.day;let b='',t='Arrived';for(const lg of legs){const ss=lg.tr[5],t0=lg.tr[6][lg.a],t1=lg.tr[6][lg.b];if(!td||now<t0){b=String(lg.tr[0]);t=`${stopName(ss[lg.a])} ${hhmm(t0)}`+(td?` · in ${Math.max(0,Math.round((t0-now)/60))} min`:'');break}if(now<t1){b=String(lg.tr[0]);t=`get off at ${stopName(ss[lg.b])} ${hhmm(t1)} · in ${Math.max(0,Math.round((t1-now)/60))} min`;break}}jml.textContent='';
      if(jFollowTxt&&legTimer&&td){   // while the guide card runs it says what to do now: this bar says what comes after
        for(let n=0;n<legs.length;n++){const lg=legs[n],ss=lg.tr[5],nx=legs[n+1];if(now>=lg.tr[6][lg.b])continue;
          const pill=document.createElement('span');pill.className='jmb';pill.textContent='Then';jml.append(pill);
          jml.append(nx?`Change at ${stopName(ss[lg.b])} · ${nx.tr[0]} at ${hhmm(nx.tr[6][nx.a])}`:J.t&&J.t.plan?`Walk ${J.t.plan} min to ${jny.toLabel||'your destination'}`:`You’re there · ${jny.toLabel||stopName(ss[lg.b])}`);return}   // last leg: the guide card already gives the arrival, so say what comes after
      }if(b){const e=document.createElement('span');e.className='jmb';e.textContent=b;jml.append(e)}jml.append(t)};
    const miniSet=on=>{jsheet.classList.toggle('min',on);if(on)miniPaint()};jMini=miniSet;mn.onclick=()=>miniSet(true);mx.onclick=()=>miniSet(false);
    clearInterval(miniTimer);miniTimer=setInterval(()=>{if(!jsheet.hidden&&jsheet.classList.contains('min'))miniPaint()},20000);jsheet.classList.remove('min');
    top.append(ttl,mn,pg,tl);   // pg: the 1 of N pager row; tl: the action tiles
    const b=(t,fn,into)=>{const x=document.createElement('button');x.textContent=t;x.onclick=fn;(into||pg).append(x);return x};
    const tileSet=(x,icon,label)=>{x.className='tile';x.textContent='';const i=document.createElement('span'),l=document.createElement('span');i.className='tic';i.textContent=icon;l.textContent=label;x.append(i,l)};
    const tile=(icon,label,fn)=>{const x=b('',fn,tl);tileSet(x,icon,label);return x};
    if(nav&&nav.n>1){b('◀',()=>nav.go(-1));const c=document.createElement('small');c.textContent=`${nav.i+1} of ${nav.n}`;pg.append(c);b('▶',()=>nav.go(1))}
    if(nav)b('All',()=>nav.all());
    const journeyCtx=()=>{
      const pf=v=>v?v.map(x=>(+x).toFixed(5)).join(','):'-',L=['Journey: '+info.title,'Shown: '+ttl.textContent,'Asked: '+(jny.day?'tomorrow ':'')+(jny.when!=null?(jny.arrive?'arrive by ':'leave after ')+hhmm(jny.when):'now'),'Plan date: '+info.date];
      if(ends)L.push('From point: '+pf(ends.f)+' · To point: '+pf(ends.t));
      L.push('Settings: sort '+jny.sort+', walk '+(jny.maxWalk||'any')+', change wait '+jny.maxWait+', start stop '+(jny.useStop||'nearest')+(nav?', option '+(nav.i+1)+' of '+nav.n:''));
      legs.forEach((lg,k)=>{const ss=lg.tr[5];L.push('Bus '+(k+1)+': '+lg.tr[0]+(lg.tr[1]?' towards '+lg.tr[1]:'')+', operator '+lg.tr[2]+', starts at '+originName(lg.tr[3])+', board '+stopName(ss[lg.a])+' ('+TT.stops[ss[lg.a]][0]+') '+hhmm(lg.tr[6][lg.a])+', get off '+stopName(ss[lg.b])+' ('+TT.stops[ss[lg.b]][0]+') '+hhmm(lg.tr[6][lg.b])+(lg.tr[7]?', road shape '+lg.tr[7]:', no road shape'))});
      [['start',J.f],['change',J.c],['end',J.t]].forEach(([k,j])=>{if(j)L.push('Walk '+k+': planned '+j.plan+' min'+(j.mins?', by street '+j.mins+' min'+(j.dist?' ('+j.dist+' m)':''):', straight-line estimate'))});
      L.push('Live buses on the map: '+markers.size,'Journey text:',...lines);return L;
    };
    const lastjSave=()=>{
      const k=info.title+'|'+Math.round(info.leave/60)+'|'+info.date,keep=LASTJ&&LASTJ.k===k?LASTJ.done:0;
      LASTJ={k,title:info.title,when:hhmm(info.leave)+' → '+hhmm(info.arrive),expires:info.expires,ctx:journeyCtx().slice(0,60),done:keep};lastjStore();
    };
    tile('⚑','Problem',()=>reportDialog(journeyCtx(),{title:'Report a problem with this journey'}));
    const svSet=on=>{tileSet(svb2,on?'★':'☆',on?'Saved':'Save');svb2.classList.toggle('key',!on)};   // Save is the one solid blue tile until the trip is saved
    const svb2=tile('☆','Save',()=>{
      const on=toggleTrip(info);svSet(on);toastMsg(on?'Saved in One-off trips. It is removed after it arrives.':'One-off trip removed');
    });
    const adate=jny.day?ukTomorrow():TT.date;
    const alertPanel=document.createElement('div');alertPanel.className='jpanel';alertPanel.hidden=true;
    let remindBtn=null,leaveBtn=null,offBtn=null;
    const offs=offList(legs,adate);   // stop codes and names are taken now: a click on tomorrow's plan no longer has tomorrow's timetable
    const alertState=()=>{
      const l0=legs[0],ti0=TT.trips.indexOf(l0.tr),si0=l0.tr[5][l0.a],lk=tripKey(si0,l0.tr,adate)+'|leave';
      return {rem:isWatched(si0,ti0,l0.tr,adate),lv:API&&srv.alerts.some(x=>akey(x)===lk),off:offOn(offs)};
    };
    svSet(tripSaved(info));
    const alb=tile('🔔','Alert',()=>{alertPanel.hidden=!alertPanel.hidden});
    const alSync=()=>{const s=alertState();if(s.rem||s.lv||s.off)keepPlan(info);tileSet(alb,'🔔',s.rem||s.lv||s.off?'Alert on':'Alert');alb.setAttribute('aria-expanded',alertPanel.hidden?'false':'true');
      if(remindBtn)remindBtn.textContent=s.rem?'🔔 Remind: on (tap to remove)':'🔔 Remind me 3 min before the bus';
      if(leaveBtn)leaveBtn.textContent=s.lv?'🚶 Leave alert: on (tap to remove)':'🚶 Leave alert: tell me when to set off';
      if(offBtn)offBtn.textContent=s.off?'🚏 Get off alert: on (tap to remove)':legs.length>1?'🚏 Get off alerts: tell me before each stop':'🚏 Get off alert: tell me before my stop'};
    alb.addEventListener('click',alSync);
    {const [ib,ibox]=mkInfo('Remind tells you about 3 minutes before the first bus reaches the stop. Leave alert tells you when to set off: the walk to the stop plus '+readySecs()/60+' minutes. Get off alert tells you about 3 minutes before your bus reaches the stop where you get off (one for each bus in the plan). All need the server and show on the Alerts page.','alerts');const hh=document.createElement('b');hh.textContent='What do these do?';hh.append(ib);alertPanel.append(hh,ibox)}
    const pb2=(t,fn)=>{const x=document.createElement('button');x.textContent=t;x.onclick=fn;alertPanel.append(x);return x};
    if(!jny.day||API){
      const l0=legs[0],ti0=TT.trips.indexOf(l0.tr),si0=l0.tr[5][l0.a];
      remindBtn=pb2('',async()=>{
        const was=isWatched(si0,ti0,l0.tr,adate);remindBtn.disabled=true;
        try{await toggleAlert(si0,ti0,l0.tr,adate)}catch(e){logErr('alert toggle',e&&e.message||e)}
        remindBtn.disabled=false;alSync();const now=isWatched(si0,ti0,l0.tr,adate),nm=(jny.day?'tomorrow ':'')+`${l0.tr[0]} at ${stopName(si0)}`;
        toastMsg(now===was?'Could not set the alert. '+(status.textContent||'Try again.'):now?`Alert set: ${nm}, about 3 min before the bus`:`Alert removed: ${nm}`);
      });
    }
    if(API){
      const l1=legs[0],si1=l1.tr[5][l1.a],lk=tripKey(si1,l1.tr,adate)+'|leave';
      const lb=leaveBtn=pb2('',async()=>{
        lb.disabled=true;
        try{
          const ex=srv.alerts.find(x=>akey(x)===lk),nm=(jny.day?'tomorrow ':'')+`${l1.tr[0]} at ${stopName(si1)}`;
          if(ex){const res=await api('DELETE','/alerts/'+ex.id);srv.alerts=res.alerts;toastMsg('Leave alert removed: '+nm)}
          else{
            const wmin=J.f?(J.f.mins||J.f.plan):0,lead=wmin*60+readySecs(),left=l1.tr[6][l1.a]+(jny.day?86400:0)-ukSecs(new Date());
            if(left<=lead)toastMsg(`Too late for a leave alert: the bus is ${Math.max(0,Math.round(left/60))} min away and you need to allow ${Math.round(lead/60)}.`);
            else{
              const res=await api('POST','/alerts',{stop:TT.stops[si1][0],route:l1.tr[0],origin:l1.tr[3],start:l1.tr[4],label:`${jny.day?'Tomorrow: ':''}${l1.tr[0]} at ${stopName(si1)}${wmin?` (walk ${wmin} min)`:''}`,date:adate,lead});
              srv.alerts=res.alerts;srv.notify=res.notify;drawAlerts();
              toastMsg(`Leave alert set: ${nm} (see Alerts). I'll tell you ${Math.round(lead/60)} min before the bus (${wmin} min walk + ${readySecs()/60} min to set off).`);
            }
          }
        }catch(e){toastMsg('Could not set the leave alert: '+(e&&e.message||'error'))}
        lb.disabled=false;alSync();
      });
    }
    if(API&&srv.cfg.getoff!==false){   // Settings > Alerts can hide the Get off alert
      offBtn=pb2('',async()=>{offBtn.disabled=true;await toggleOff(offs,adate,jny.day);offBtn.disabled=false;alSync()});
    }
    if(!remindBtn&&!leaveBtn&&!offBtn)alb.remove();
    alSync();
    const canShare=!!navigator.share&&/Android|iPhone|iPad|Mobi/i.test(navigator.userAgent);   // phones open their share sheet; laptops copy
    tile(canShare?'📤':'📋',canShare?'Share':'Copy',async()=>{const txt=ttl.textContent+'\n'+lines.join('\n')+'\nScheduled times, check before you travel.';
      if(canShare){try{await navigator.share({title:ttl.textContent,text:txt});return}catch(e){if(e&&e.name==='AbortError')return}}
      try{await navigator.clipboard.writeText(txt);say('Journey copied')}catch(e){try{if(navigator.share)await navigator.share({text:txt})}catch(e2){say('Could not copy')}}});
    tile('◂','Plan',()=>{jsheet.hidden=true;jbar.firstChild.textContent='Showing your journey';jbar.hidden=false;openPage('journey')});
    tile('▶','Start',()=>{if(jny.day||TT.date!==ukToday()){   // a plan for another day: keep it as a one-off trip so the Start button is waiting on the day
      if(!tripSaved(info))toggleTrip(info);toastMsg(`Saved for ${dayWord(info.date)}. On the day, open Saved and tap Start.`);return}
      if(followLegs(legs,true)){const f=legs[0];toastMsg('Guide started');miniSet(true)}}).classList.add('key');
    tile('✕','Close',()=>clearJRoute());
    {const f0w=legs[0],s0w=TT.stops[f0w.tr[5][f0w.a]],wxl=window.WX?window.WX.line({date:adate,leave,lat:s0w[1],lon:s0w[2]}):null;jsheet.append(mini,top,alertPanel,wk,...(wxl?[wxl]:[]),sb)}lastjSave();
    g.addTo(map);jLayer=g;jLegs=legs;try{setJMarks()}catch(e){}closePage();jbar.hidden=true;jsheet.hidden=false;sb.scrollTop=0;jsheet.scrollTop=0;followLegs(legs);
    map.fitBounds(L.latLngBounds(all),{paddingTopLeft:[40,70],paddingBottomRight:[40,Math.round(innerHeight*.45)+10],maxZoom:16});
  }catch(e){logErr('sheet',e&&e.message)}
}
// Tomorrow's own timetable (built nightly beside today's). Loaded separately and swapped in while the planner works on it.
var tomP=null,tomAt=0;
function loadTomorrow(){
  if(tomP&&Date.now()-tomAt<1800000)return tomP;
  tomAt=Date.now();
  return tomP=(async()=>{
    try{
      const r=await fetch('data/timetable-tomorrow.json',{cache:'no-cache'});if(!r.ok)return null;
      const j=await r.json();if(!j||j.v!==1)return null;
      j.trips.forEach(tr=>{if(tr[1])tr[1]=pretty(tr[1])});
      const sg=new Map(),ta=new Map(),idx=new Map();
      j.stops.forEach((st,i)=>{push(sg,cellOf(st[1],st[2]),i);idx.set(st[0],i)});
      j.trips.forEach((tr,ti)=>{for(const si of tr[5])push(ta,si,ti)});
      return{TT:j,stopGrid:sg,tripsAt:ta,idx};
    }catch(e){return null}
  })();
}
// Run fn with the timetable globals pointing at bundle b (synchronously; they are put back afterwards).
function runWith(b,fn){
  if(!b)return fn();
  const sv=[TT,tripsAt,stopGrid];TT=b.TT;tripsAt=b.tripsAt;stopGrid=b.stopGrid;
  try{return fn()}finally{TT=sv[0];tripsAt=sv[1];stopGrid=sv[2]}
}
async function jRun(quiet){
  const res=document.getElementById('jres');if(!res||!TT)return;
  const my=++jseq;setJMarks();
  if(jny.from<0||jny.to<0){res.innerHTML='';pempty(res,'🧭','Choose two stops','Buses between them will appear here.');return}
  if(jny.from===jny.to){res.innerHTML='';pempty(res,'🤔','Same stop','Pick a different stop to get to.');return}
  if(!jny.go){res.innerHTML='';pempty(res,'🔍','Ready when you are','Tap Find buses and the best ways to get there from places within a mile will appear, planned for your time and direction.');return}
  if(!quiet)skelInto(res,3);
  if(API)streetRefine().then(ch=>{if(ch&&my===jseq&&pageOpen==='journey'){toastMsg('Walks checked on real streets. Plan updated',2200);jRun(true)}}).catch(()=>{});
  if(jny.day){
    const tb=await loadTomorrow();
    if(my!==jseq||pageOpen!=='journey')return;
    if(tb&&tb.TT.date===ukTomorrow()){
      const a=tb.idx.get(TT.stops[jny.from][0]),b=tb.idx.get(TT.stops[jny.to][0]);
      if(a!=null&&b!=null){
        const sv=[jny.from,jny.to];
        // The nearby-stop lists hold today's stop numbers; give jBody the same stops under tomorrow's numbers (o keeps the original).
        const mo=k=>{const o=jny[k+'Opts'];return o?{...o,list:o.list.map(x=>({...x,o:x.i,i:tb.idx.get(TT.stops[x.i][0])})).filter(x=>x.i!=null)}:null};
        TOMO={from:mo('from'),to:mo('to'),f0:sv[0],t0:sv[1]};
        try{jny.from=a;jny.to=b;runWith(tb,()=>jBody(my,res,tb))}finally{jny.from=sv[0];jny.to=sv[1];TOMO=null}
        return;
      }
    }
  }
  return jBody(my,res,null);
}
// The planner itself. With tb set it runs on tomorrow's timetable (jny.from/to are then indexes into it); it must not await in that case.
// Start again: forget both ends, the time and the journey on the map.
function resetPlan(){
  jcol=false;Object.assign(jny,{go:false,arrive:false,day:0,when:null,from:-1,to:-1,fromLabel:null,toLabel:null,fromNote:'',toNote:'',fromOpts:null,toOpts:null,board:{},useStop:savedStart(),maxWait:60});
  clearJRoute();jMarks.clearLayers();
  if(pageOpen==='journey')drawJourney();
}
// Earlier / Later buttons under a plan: move the time 30 minutes (Arrive by moves the arrival time) and plan again.
function shiftRow(){
  const nowSec=ukSecs(new Date()),base=jny.when!=null?jny.when:Math.ceil(nowSec/900)*900;
  const d=document.createElement('div');d.className='jshift';
  const go=m=>{
    let w=base+m*60;
    if(!jny.day&&w<=nowSec+300){if(jny.arrive)w=nowSec+900;else{jny.when=null;if(jPaint)jPaint();jRun();return}}
    jny.when=Math.max(0,Math.min(86340,w));if(jPaint)jPaint();jRun();
  };
  const e=pbtn(d,'◀ Earlier ('+hhmm(Math.max(0,base-1800))+')',()=>go(-30),'jtool');
  e.disabled=jny.when==null&&!jny.day||(base-1800<0);
  pbtn(d,'Later ('+hhmm(Math.min(86340,base+1800))+') ▶',()=>go(30),'jtool').disabled=base+1800>86340;
  return d;
}
function jWarnings(res,todayUK,tomUK,later){
  // Clear warnings when the times shown are not for the day being asked about.
  const warn=t=>{const w=document.createElement('div');w.className='jwarn';w.innerHTML='<b>⚠ </b>';w.append(document.createTextNode(t));res.append(w)};
  if(jny.day&&(!TT.date||dayDiff(tomUK,TT.date)!==0)){
    const td=TT.date?dayWord(TT.date):'an earlier day';
    warn(`Tomorrow's timetable has not been downloaded yet, so these are the buses from ${td} instead. Services can differ from day to day, so check before you travel.`+(TT.date&&dayKind(tomUK)!==dayKind(TT.date)?` Tomorrow is a ${dayKind(tomUK)} but this timetable is for a ${dayKind(TT.date)}, and ${dayKind(tomUK)} services can be quite different.`:''));
  }else if(!jny.day&&TT.date&&TT.date!==todayUK){
    warn(`This timetable is for ${dayWord(TT.date)} and refreshes overnight, so times may be a day out.`);
  }
  if(ttStale())warn(`The timetable is ${ttStale()} days old. Open Settings › Map data to update it.`);
  if(later&&!jny.day){const n=document.createElement('div');n.className='jnote foot';n.textContent='Scheduled times only. Live running is not known this far ahead.';res.append(n)}
}
async function jBody(my,res,tb){
  const F=jny.from,W=fn=>runWith(tb,fn);
  const nowS=ukSvc(new Date()),todayUK=ukToday(),tomUK=ukTomorrow();
  const kToday=TT.date?dayDiff(todayUK,TT.date):0;
  // T = leave time on the timetable's own clock. Tomorrow has no timetable of its own, so the loaded day stands in for it.
  const T=jny.day?jny.when:jny.when!=null?jny.when+86400*(kToday>=0&&kToday<=1?kToday:0):null;
  const later=T!=null&&(jny.day||T>nowS+300),arr=later&&jny.arrive;
  if(!tb&&!later&&jny.fromOpts)await liveFor(my);
  if(my!==jseq||pageOpen!=='journey')return;
  if(tb?TOMO&&(TOMO.from||TOMO.to):(jny.fromOpts||jny.toOpts)){
    // Today's plan is searched in the background worker. Tomorrow's still runs on the page: it swaps the page's timetable for the duration, which can't wait.
    let pre=null;
    if(!tb){pre=await pwSearch(planPrep(T,later,arr,nowS,null,!!jny.more).req);if(my!==jseq||pageOpen!=='journey')return}
    return renderOptions(res,tb,T,later,arr,nowS,todayUK,tomUK,pre);
  }
  let cand=[];
  if(later){
    for(const ti of tripsAt.get(jny.from)||[]){const tr=TT.trips[ti],jf=tr[5].indexOf(jny.from),ts=tr[6][jf];if(arr?(ts>T||ts<T-7200):(ts<T||ts>T+3600))continue;cand.push({ti,tr,ts,eta:ts-nowS,ok:false,delay:0,v:null})}
    cand.sort((a,b)=>a.ts-b.ts);
  }else{
    const st=TT.stops[jny.from];let buses=[];
    try{buses=await fetchBuses(L.latLngBounds([st[1]-.04,st[2]-.07],[st[1]+.04,st[2]+.07]))}catch(e){}
    if(my!==jseq||pageOpen!=='journey')return;
    cand=rowsFor(jny.from,buses);
  }
  if(my!==jseq||pageOpen!=='journey')return;
  // Allow for the walk from the chosen place to the first stop: drop buses you could not reach on foot.
  const fOpts=tb?TOMO&&TOMO.from:jny.fromOpts,fe=fOpts&&fOpts.list.find(x=>x.i===jny.from),wf=fe?Math.round(fe.d/WALKSPD):0;
  if(wf>=60&&!arr)cand=cand.filter(r=>later?r.ts>=T+wf:r.eta>=wf);
  const dArr=r=>r.tr[6][r.tr[5].lastIndexOf(jny.to)]+(r.ok?Math.max(0,r.delay):0);
  let direct=cand.filter(r=>r.tr[5].lastIndexOf(jny.to)>r.tr[5].indexOf(jny.from));
  let chg;
  if(arr){
    direct=direct.filter(r=>dArr(r)<=T).sort((a,b)=>dArr(b)-dArr(a));
    const bestD=direct.length?dArr(direct[0]):-Infinity;
    chg=oneChange(cand.filter(r=>!direct.includes(r))).filter(c=>c.arr<=T&&c.arr>bestD).sort((a,b)=>b.arr-a.arr).slice(0,direct.length?2:4);
  }else{
    const bestDirect=direct.length?Math.min(...direct.map(dArr)):Infinity;
    chg=oneChange(cand.filter(r=>!direct.includes(r))).filter(c=>c.arr<bestDirect).slice(0,direct.length?2:4);
  }
  res.innerHTML='';
  const h=document.createElement('div');h.className='phead2';h.textContent=stopName(jny.from)+' → '+stopName(jny.to)+(jny.day?' · tomorrow ':later?' · ':'')+(later?(arr?'arriving by ':'from ')+hhmm(jny.when):'');res.append(h);
  jWarnings(res,todayUK,tomUK,later);
  res.append(shiftRow());
  {const lb=lastBusFrom(jny.from,jny.to);if(lb){const n=document.createElement('div');n.className='jnote foot';n.textContent=`Last direct bus ${jny.day?'tomorrow':'today'}: ${lastBusText(lb).replace(/^Last /,'')}.`;res.append(n)}}
  if(wf>=60&&!arr){const n=document.createElement('div');n.className='jnote foot';n.textContent=`Allowing ${walkMin(wf*WALKSPD)} min to walk to ${stopName(jny.from)}.`;res.append(n)}
  if(!direct.length&&!chg.length){pempty(res,'🚏',arr?'No bus or one-change journey that gets there in time':later?'No bus or one-change journey in that hour':'No bus or one-change journey in the next hour','Try a different time, or a stop nearby.');tomorrowBtn(res);res.append(shiftRow());return}
  for(const r of direct.slice(0,6)){
    const jt=r.tr[5].lastIndexOf(jny.to),dl=r.ok?Math.max(0,r.delay):0,m=Math.round(r.delay/60);
    const sub=`Leaves ${hhmm(r.ts)} · arrives ${hhmm(r.tr[6][jt]+dl)} · ${Math.max(1,Math.round((r.tr[6][jt]-r.ts)/60))} min`+(r.ok&&m>=2?' · '+m+' min late':'');
    const row=miniRow(r,sub,r.ok&&m>=2);row.style.cursor='pointer';
    row.onclick=()=>W(()=>showJourney([{tr:r.tr,a:r.tr[5].indexOf(F),b:jt}]));
    if(r.v){const go=document.createElement('button');go.className='follow sm';go.textContent=r.guess?'Follow nearest':'Follow';go.onclick=e=>{e.stopPropagation();closePage();followTrip(r)};row.append(go)}
    res.append(row);
  }
  if(chg.length){
    const h2=document.createElement('div');h2.className='phead2';h2.textContent=direct.length?'Faster with one change':'With one change';res.append(h2);
    for(const c of chg){
      const card=document.createElement('div');card.className='jcard';
      const hd=document.createElement('div');hd.className='jh';
      const b=document.createElement('b');b.textContent='Arrive '+hhmm(c.arr);const sm=document.createElement('small');sm.textContent=`${Math.max(1,Math.round((c.arr-c.r.ts)/60))} min · 1 change`;hd.append(b,sm);card.append(hd);
      const m1=Math.round(c.r.delay/60);
      card.append(legRow(c.r.tr,`${hhmm(c.r.ts)} ${stopName(jny.from)} → ${hhmm(c.a1)} ${stopName(c.X)}`+(c.r.ok&&m1>=2?' · '+m1+' min late':'')));
      const ch=document.createElement('div');ch.className='jchg';ch.textContent=c.Y===c.X?`Change at ${stopName(c.X)} · ${Math.max(1,Math.round((c.d2-c.a1)/60))} min wait`:`Change: walk ${Math.round(c.dd/10)*10} m to ${stopName(c.Y)} · ${Math.max(1,Math.round((c.d2-c.a1-c.dd/WALKSPD)/60))} min to spare`;card.append(ch);
      // A late first bus that has squeezed the change to 3 min or less: say so (live running is only known for Now plans, buses in range).
      {const dl=c.r.ok?Math.max(0,c.r.delay):0,wt=c.d2-c.a1-(c.Y===c.X?0:c.dd/WALKSPD);
        if(dl>=120&&wt<=180){const w=document.createElement('div');w.className='jrisk';w.textContent=`The ${c.r.tr[0]} is running ${Math.round(dl/60)} min late, so you'd have ${Math.max(1,Math.round(wt/60))} min to change instead of ${Math.round((wt+dl)/60)}.`;card.append(w)}}
      card.append(legRow(c.o.tr,`${hhmm(c.d2)} ${stopName(c.Y)} → ${hhmm(c.arr)} ${stopName(jny.to)}`));
      card.style.cursor='pointer';card.onclick=()=>W(()=>showJourney([{tr:c.r.tr,a:c.r.tr[5].indexOf(F),b:c.jx1},{tr:c.o.tr,a:c.o.jx,b:c.o.jb}],c.Y!==c.X?[c.X,c.Y]:null));
      res.append(card);
    }
  }
  res.append(shiftRow());
}
// ---- Journey options: from the place you start to the place you are going, over every stop within a mile of each ----
// Direct buses and one-change journeys between any pair of those stops, in the right direction, allowing for the walk at
// each end. The best few are listed and can be drawn on the map. Scheduled times.
const OPT_COLS=['#1a73e8','#e8710a','#9334e6','#188038','#d93025','#00897b'],OPTCAP=24;
