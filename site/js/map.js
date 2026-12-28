const C=window.BUS_CONFIG,MAXSPAN=C.MAX_SPAN||0.3,LABELZ=C.LABEL_ZOOM||14,MAXAGE=(C.MAX_AGE_MINUTES||8)*60,BODS='https://data.bus-data.dft.gov.uk/api/v1/datafeed/';
// preferCanvas: buses are drawn on one canvas instead of one DOM element each, which keeps zooming smooth.
// Start view: a shared link (#map=zoom/lat/lon&route=25) wins, then the last view on this device, then config.js.
const hp=new URLSearchParams(location.hash.slice(1)),hv=(hp.get('map')||'').split('/').map(Number);
const okView=v=>v&&Number.isFinite(v.z)&&Number.isFinite(v.lat)&&Number.isFinite(v.lon)&&v.z>=1&&v.z<=19&&Math.abs(v.lat)<=85&&Math.abs(v.lon)<=180;
let start=hv.length===3?{z:hv[0],lat:hv[1],lon:hv[2]}:null;
const fromLink=okView(start);
if(!fromLink){start=null;try{const sv=JSON.parse(localStorage.getItem('bt-view')||'null');if(okView(sv))start=sv}catch(e){}}
let freshStart=!start;   // nothing saved on this device and no link: the map may move to the area the owner downloaded once the timetable arrives (areaStart)
if(!start)start={z:C.ZOOM,lat:C.LAT,lon:C.LON};
const map=L.map('map',{renderer:L.canvas({tolerance:8}),zoomControl:false}).setView([start.lat,start.lon],start.z),markers=new Map(),hidden=new Set();
// Buses get their own canvas above the stop markers (the marker pane is 600), so a bus at a stop is not hidden by the stop's red dot.
// That canvas does not take clicks (so stops under and around buses stay tappable); the map click below finds the bus instead.
map.createPane('busPane').style.zIndex=650;map.getPane('busPane').style.pointerEvents='none';
const busR=L.canvas({pane:'busPane',tolerance:8});
function busAt(ll){   // the bus drawn at this point, if any (nearest wins)
  let best=null,bd=1e9;const lp=map.latLngToLayerPoint(ll);
  for(const m of markers.values()){
    if(!m._point||m._empty()||!m._renderer||!m._w)continue;
    const dx=Math.abs(lp.x-m._point.x),dy=Math.abs(lp.y-m._point.y),r=Math.max(m._w,m._h)/2+8;
    if(dx<=r&&dy<=r&&dx+dy<bd){bd=dx+dy;best=m}
  }
  return best;
}
map.on('click',e=>{if(Date.now()-lastMarkerTap<150)return;const b=busAt(e.latlng);if(b)b.fire('click',{latlng:e.latlng,originalEvent:e.originalEvent})});   // skip if a marker already took this tap
L.control.scale({position:'bottomright',maxWidth:90,metric:true,imperial:true}).addTo(map);
const status=document.getElementById('status'),lineBox=document.getElementById('line'),legend=document.getElementById('legend');
{const mq=matchMedia('(max-width:420px)'),ph=()=>{lineBox.placeholder=mq.matches?'Search':'Route or place, e.g. 25'};ph();if(mq.addEventListener)mq.addEventListener('change',ph)}
if(hp.get('route')&&!hp.get('repeat'))lineBox.value=hp.get('route'); // a repeat-journey link opens the whole journey, so it must not filter the map to its first bus
// A link from an alert can carry follow=<vehicle>: start following that bus as soon as it appears.
let wantFollow=hp.get('follow')||null,followTries=0,wantSheet=false;
function tryFollow(){
  if(!wantFollow)return;
  for(const [k,m] of markers)if(k.split('|')[0]===wantFollow){wantFollow=null;startFollow(m);if(wantSheet){wantSheet=false;openSheet(m)}return}
  if(++followTries>8)wantFollow=null;
}
// Map styles, chosen from the layers button like on bustimes.org.
// Esri's light and dark grey canvases: plain bases that make the buses stand out (tiles stop at zoom 16, then scale up).
const esriGrey=n=>L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${n}/MapServer/tile/{z}/{y}/{x}`,{maxZoom:19,maxNativeZoom:16,updateWhenZooming:false,attribution:'Tiles © Esri'});
const STYLES={
  street:{name:'Street map',layer:L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,updateWhenZooming:false,attribution:'© OpenStreetMap'})},
  light:{name:'Light grey',layer:esriGrey('World_Light_Gray_Base')},
  dark:{name:'Dark grey',layer:esriGrey('World_Dark_Gray_Base')},
  sat:{name:'Satellite',layer:L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxZoom:19,updateWhenZooming:false,attribution:'Tiles © Esri'})}
};
let styleKey='sat';try{const k=localStorage.getItem('bt-style');if(STYLES[k])styleKey=k;else if(localStorage.getItem('bt-sat')==='1')styleKey='sat'}catch(e){}
STYLES[styleKey].layer.addTo(map);
function reTile(){try{STYLES[styleKey].layer.redraw()}catch(e){}}   // asks again for every tile on screen (tiles that failed with no signal stay blank otherwise)
const laymenu=document.createElement('div');laymenu.id='laymenu';laymenu.hidden=true;document.body.append(laymenu);
let layTab='over';   // which tab of the Layers panel is showing: 'over' (saved places, places of interest) or 'style'
function drawLayMenu(){
  laymenu.innerHTML='';
  const tabs=document.createElement('div');tabs.className='laytabs';
  for(const [k,nm] of [['over','Overlays'],['style','Map style']]){
    const t=document.createElement('button');t.className='laytab'+(layTab===k?' on':'');t.textContent=nm;t.setAttribute('role','tab');t.setAttribute('aria-selected',layTab===k?'true':'false');
    t.onclick=e=>{e.stopPropagation();layTab=k;drawLayMenu()};tabs.append(t);
  }
  laymenu.append(tabs);
  if(layTab==='over'){if(typeof poiDraw==='function'){poiDraw();laymenu.append(poiMenu)}return}
  for(const [k,v] of Object.entries(STYLES)){
    const l=document.createElement('button');l.className='layrow';l.setAttribute('role','menuitemradio');l.setAttribute('aria-checked',k===styleKey?'true':'false');
    const nm=document.createElement('span');nm.textContent=v.name;const tk=document.createElement('i');tk.textContent=k===styleKey?'✓':'';l.append(nm,tk);
    l.onclick=e=>{e.stopPropagation();styleChosen=true;map.removeLayer(STYLES[styleKey].layer);styleKey=k;STYLES[k].layer.addTo(map);try{localStorage.setItem('bt-style',k)}catch(e2){}laymenu.hidden=true};
    laymenu.append(l);
  }
  const cl=document.createElement('button');cl.className='laycopy';cl.style.cssText='display:block;width:100%;margin-top:6px;padding:8px 6px;border:0;border-top:1px solid #8885;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer;';cl.textContent='🔗 Copy link to this view';
  cl.onclick=e=>{e.stopPropagation();laymenu.hidden=true;copyViewLink()};laymenu.append(cl);
}
// Settings > This device changes the map style and theme through these two
function setMapStyle(k){if(!STYLES[k]||k===styleKey)return;styleChosen=true;map.removeLayer(STYLES[styleKey].layer);styleKey=k;STYLES[k].layer.addTo(map);try{localStorage.setItem('bt-style',k)}catch(e){}}
function setTheme(v){themePref=v;try{localStorage.setItem('bt-theme',v)}catch(e){}applyTheme()}
document.getElementById('lay').onclick=e=>{e.stopPropagation();drawLayMenu();laymenu.hidden=!laymenu.hidden};
map.on('click',()=>{laymenu.hidden=true;if(menuOpen){menuOpen=false;drawChips()}if(legOpen){legOpen=false;drawLegend(legOps)}
  if(pageOpen&&!pickKey){pageFromMenu=false;pageFromAvatar=false;closePage();drawChips()}});   // a tap on the map also folds the operator key and closes an open page (on a wide screen the page is a side panel and the map stays tappable); not while picking a point on the map
// Theme: follows the phone (auto) or is forced light/dark. The map is satellite until a style is picked from the layer menu or Settings (street tiles can be refused on shared hosts).
let themePref='auto',styleChosen=false;try{themePref=localStorage.getItem('bt-theme')||'auto';styleChosen=!!localStorage.getItem('bt-style')}catch(e){}
const darkMQ=window.matchMedia?matchMedia('(prefers-color-scheme: dark)'):{matches:false};
function applyTheme(){
  const dk=themePref==='dark'||(themePref==='auto'&&darkMQ.matches);
  if(document.documentElement&&document.documentElement.classList)document.documentElement.classList.toggle('dark',dk);
  const m=document.querySelector&&document.querySelector('meta[name=theme-color]');if(m)m.content=dk?'#1b1f29':'#3a404f';
  if(!styleChosen){const want='sat';if(want!==styleKey){map.removeLayer(STYLES[styleKey].layer);styleKey=want;STYLES[want].layer.addTo(map)}}
}
function cycleTheme(){themePref=themePref==='auto'?'dark':themePref==='dark'?'light':'auto';try{localStorage.setItem('bt-theme',themePref)}catch(e){}applyTheme();menuOpen=true}
if(darkMQ.addEventListener)darkMQ.addEventListener('change',applyTheme);
applyTheme();
document.getElementById('zin').onclick=()=>map.zoomIn();document.getElementById('zout').onclick=()=>map.zoomOut();
// ---- Bottom panel (instead of popups): bus and stop details slide up from the bottom, like bustimes.org ----
const sheet=document.getElementById('sheet'),sbody=document.getElementById('sbody');
let sheetOwner=null,lastMarkerTap=0;
// Centre the map on a point in the part of the screen not covered by the bottom panel.
const wide=()=>window.matchMedia('(min-width:820px)').matches;   // desktop layout: the panel sits on the left, not along the bottom
function centreBus(ll,z){
  z=z||map.getZoom();const has=typeof sheet!=='undefined'&&!sheet.hidden;
  if(!has){map.setView(ll,z,{animate:false});return}
  const off=wide()?[-(sheet.offsetWidth+12)/2,0]:[0,sheet.offsetHeight/2];
  map.setView(map.unproject(map.project(ll,z).add(off),z),z,{animate:false});
}
function sheetSize(){document.body.style.setProperty('--sh',(sheet.hidden||wide()?0:sheet.offsetHeight)+'px');document.body.classList.toggle('sheet-open',!sheet.hidden);document.body.classList.toggle('sheet-min',sheet.classList.contains('min'))}
let lastSet=0;
sbody.addEventListener('scroll',()=>{if(sheetOwner&&Date.now()-lastSet>150)sheetOwner._sc=sbody.scrollTop});
function setSheetContent(n){
  const m=sheetOwner,top=(m&&m._sc)||0;lastSet=Date.now();sbody.replaceChildren(n);
  const nx=m&&m._needScroll&&m._showPast&&sbody.querySelector('.next');
  if(nx){sbody.scrollTop+=nx.getBoundingClientRect().top-sbody.getBoundingClientRect().top-60;m._sc=sbody.scrollTop;m._needScroll=false}else sbody.scrollTop=top;lastSet=Date.now();
  sheetSize();
}
function toggleSheet(){sheet.classList.toggle('min');sheetSize();if(followed&&!freeLook)centreBus(followed.getLatLng())}
const scolB=document.getElementById('scol'),sgrabB=document.getElementById('sgrab');
scolB.onclick=toggleSheet;sgrabB.onclick=toggleSheet;
{let y0=null;sgrabB.addEventListener('touchstart',e=>{y0=e.touches[0].clientY},{passive:true});sgrabB.addEventListener('touchend',e=>{if(y0==null)return;const d=e.changedTouches[0].clientY-y0;y0=null;if(Math.abs(d)>25){e.preventDefault();sheet.classList.toggle('min',d>0);sheetSize()}});}
function openSheet(m){
  const prev=sheetOwner;
  if(prev&&prev!==m){sheetOwner=null;prev.fire('popupclose');sheet.classList.remove('min')}
  sheetOwner=m;m._needScroll=true;m._sc=0;sheet.hidden=false;sheet.setAttribute('aria-label',(m.options&&(m.options.title||m.options.alt))||'Details');
  setSheetContent(m._sheetFn());
  m.fire('popupopen');
  // Keep the tapped bus or stop above the panel.
  if(followed===m&&!freeLook){centreBus(m.getLatLng());return}
  try{
    const pt=map.latLngToContainerPoint(m.getLatLng());
    if(wide()){const sw=sheet.offsetWidth+24;if(pt.x<sw)map.panBy([pt.x-(map.getSize().x+sw)/2,0])}
    else{const free=map.getSize().y-sheet.offsetHeight;if(pt.y>free-30||pt.y<20)map.panBy([0,pt.y-free/2])}
  }catch(e){logErr('pan',e&&e.message||e)}
}
function closeSheet(){const m=sheetOwner;if(!m)return;sheetOwner=null;sheet.hidden=true;sheetSize();m.fire('popupclose')}
// Gives a marker the bits of the popup API the rest of the page uses, but shows its content in the bottom panel.
function sheetify(m,fn){
  m._sheetFn=fn;
  m.on('click',e=>{
    // While you are picking a stop on the map, a tap on a stop is a pick of that stop (it used to open the stop's board and the pick never ran)
    if(m._isStop&&typeof pickKey!=='undefined'&&pickKey){map.fire('click',{latlng:m.getLatLng(),originalEvent:e&&e.originalEvent});return}
    // a bus is drawn above the stop under it, so a tap on both opens the bus
    if(m._isStop&&e&&e.latlng){const b=busAt(e.latlng);if(b){b.fire('click',{latlng:e.latlng,originalEvent:e.originalEvent});return}}
    lastMarkerTap=Date.now();openSheet(m)});
  m.isPopupOpen=()=>sheetOwner===m;
  m.openPopup=()=>{openSheet(m);return m};
  m.closePopup=()=>{if(sheetOwner===m)closeSheet();return m};
  m.getPopup=()=>({setContent(n){if(sheetOwner===m)setSheetContent(n)},update(){if(sheetOwner===m)setSheetContent(m._sheetFn())}});
  return m;
}
document.getElementById('sclose').onclick=closeSheet;
map.on('click',()=>{if(Date.now()-lastMarkerTap>300)closeSheet()});
function colour(op){let h=0;for(const c of op||'?')h=(h*31+c.charCodeAt(0))>>>0;return `hsl(${(h*137)%360} 70% 38%)`}
let legOpen=false,legOps=new Set();   // the operator key is a small chip until you tap it
function drawLegend(ops){
  legOps=ops;legend.hidden=!ops.size;legend.innerHTML='';legend.className=legOpen?'':'closed';
  const hid=[...ops].filter(o=>hidden.has(o)).length;
  const h=document.createElement('button');h.className='lgh';h.setAttribute('aria-expanded',legOpen?'true':'false');
  h.textContent='🚌 '+ops.size+(ops.size===1?' operator':' operators')+(hid?' · '+hid+' hidden':'')+' '+(legOpen?'⌄':'⌃');
  h.onclick=e=>{e.stopPropagation();legOpen=!legOpen;drawLegend(legOps)};legend.appendChild(h);
  if(legOpen)[...ops].sort().forEach(o=>{const d=document.createElement('div');if(hidden.has(o))d.className='off';{const sw=document.createElement('i');sw.style.background=colour(o);d.append(sw,document.createTextNode(o))}d.onclick=()=>{hidden.has(o)?hidden.delete(o):hidden.add(o);load(true)};legend.appendChild(d)});
}
// A bus drawn straight onto the map canvas: rounded body, windscreen, wheels, and the route number when zoomed in.
// Drawn a bit smaller with a mouse; the tap area (_w, _h) is not scaled, so phones are unchanged.
const STALEDASH=90;   // seconds without a real report before a bus gets a dashed outline
const BUSSC=(window.matchMedia&&matchMedia('(pointer:fine)').matches)?.8:.88;
const mctx=document.createElement('canvas').getContext('2d');
L.Canvas.include({_updateBus(l){
  if(!this._drawing||l._empty())return;
  const ctx=this._ctx,p=l._point,w=l._w,h=l._h,known=l._brg!=null;
  ctx.save();ctx.translate(p.x,p.y);ctx.scale(BUSSC,BUSSC);
  // Reports that are getting old fade out; the followed bus gets a soft pulse.
  const age=l._pos?(Date.now()-l._pos.t)/1000:0;
  if(age>120)ctx.globalAlpha=age>300?.5:age>180?.7:.85;
  const quiet=age>STALEDASH;   // no real report for a while: dashed outline
  if(l===followed){const ph=(performance.now()%1600)/1600,rr=Math.max(w,h)/2+6;
    ctx.beginPath();ctx.arc(0,0,rr,0,6.2832);ctx.fillStyle='rgba(26,115,232,.18)';ctx.fill();
    ctx.beginPath();ctx.arc(0,0,rr+ph*14,0,6.2832);ctx.strokeStyle=`rgba(26,115,232,${(.7*(1-ph)).toFixed(2)})`;ctx.lineWidth=3;ctx.stroke()}
  // The whole tag turns to the bus's heading (like bustimes.org). If it would end up upside down it is flipped,
  // so the number always reads left to right, and the arrow stays on the end the bus is heading towards.
  let flip=false;
  if(known){let a=(((l._brg-90)%360)+360)%360;if(a>90&&a<=270){a-=180;flip=true}ctx.rotate(a*Math.PI/180)}
  ctx.beginPath();(ctx.roundRect||ctx.rect).call(ctx,-w/2,-h/2,w,h,3);
  ctx.fillStyle=l.options.fillColor;ctx.fill();
  ctx.lineWidth=1.5;ctx.strokeStyle='#fff';if(quiet)ctx.setLineDash([3,3]);ctx.stroke();ctx.setLineDash([]);
  if(known){
    const d=flip?-1:1,x=d*(w/2+1.5);
    ctx.beginPath();ctx.moveTo(x,-4.5);ctx.lineTo(x+d*6,0);ctx.lineTo(x,4.5);ctx.closePath();
    ctx.fillStyle='#fff';ctx.fill();ctx.lineWidth=1;ctx.strokeStyle='#222';ctx.stroke();
  }
  if(l._lab){
    ctx.font='700 13px system-ui,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillStyle='#fff';ctx.fillText(l._lab,0,.5);
  }
  ctx.restore();
}});
const BusMarker=L.CircleMarker.extend({
  _updatePath(){this._renderer._updateBus(this)},
  _containsPoint(p){const r=Math.max(this._w,this._h)/2+3;return Math.abs(p.x-this._point.x)<=r&&Math.abs(p.y-this._point.y)<=r}
});
function sizeBus(m,label){
  m._lab=label;
  if(label){mctx.font='700 13px system-ui,sans-serif';m._w=Math.max(28,Math.ceil(mctx.measureText(label).width)+10);m._h=19}
  else{m._w=18;m._h=11}
  m.setRadius(Math.max(m._w,m._h)/2+8);
}
const rad=x=>x*Math.PI/180;
function distM(a,b,c,d){const x=rad(c-a),y=rad(d-b),q=Math.sin(x/2)**2+Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(y/2)**2;return 12742000*Math.asin(Math.sqrt(q))}
function bearingTo(a,b,c,d){const y=Math.sin(rad(d-b))*Math.cos(rad(c)),x=Math.cos(rad(a))*Math.sin(rad(c))-Math.sin(rad(a))*Math.cos(rad(c))*Math.cos(rad(d-b));return (Math.atan2(y,x)*180/Math.PI+360)%360}
// Smooth movement: each bus glides from where it is drawn to its new position over one refresh.
let animating=false;
// Catching up along the road: a forecast bus that is corrected to its real report moves along its trip's road line (about 3 stops either side),
// not in a straight line, so it no longer cuts across buildings on bends. Falls back to the straight glide when the bus is not near that line.
function roadPath(m){
  const c=m._fc;if(!c||!TT)return null;const tr=TT.trips[c.ti];if(!tr)return null;
  const n=tr[5].length,pts=[],cum=[];
  for(let k=Math.max(0,c.k-3);k<=Math.min(n-2,c.k+3);k++){
    const l=segLine(c.ti,k);
    for(const p of l.pts){const q=pts[pts.length-1];if(q&&q[0]===p[0]&&q[1]===p[1])continue;cum.push(q?cum[cum.length-1]+distM(q[0],q[1],p[0],p[1]):0);pts.push(p)}
  }
  return pts.length>1?{pts,cum}:null;
}
function projOn(P,lat,lon){   // nearest point on the line: distance away (m) and distance along it (m)
  const K=111320,c=Math.cos(rad(lat)),px=lon*c*K,py=lat*K;let best=null;
  for(let i=1;i<P.pts.length;i++){
    const A=P.pts[i-1],B=P.pts[i],ax=A[1]*c*K,ay=A[0]*K,dx=B[1]*c*K-ax,dy=B[0]*K-ay,q=dx*dx+dy*dy,t=q?Math.max(0,Math.min(1,((px-ax)*dx+(py-ay)*dy)/q)):0;
    const d=Math.hypot(ax+dx*t-px,ay+dy*t-py);
    if(!best||d<best.d)best={d,s:P.cum[i-1]+t*(P.cum[i]-P.cum[i-1])};
  }
  return best;
}
function atS(P,s){
  const e=P.cum.length-1;if(s<=0)return P.pts[0];if(s>=P.cum[e])return P.pts[e];
  let i=1;while(P.cum[i]<s)i++;
  const sl=P.cum[i]-P.cum[i-1],t=sl?(s-P.cum[i-1])/sl:0;
  return [P.pts[i-1][0]+(P.pts[i][0]-P.pts[i-1][0])*t,P.pts[i-1][1]+(P.pts[i][1]-P.pts[i-1][1])*t];
}
function glide(m,lat,lon){
  const a=m.getLatLng();
  if(distM(a.lat,a.lng,lat,lon)>(m._fc?250:600)||document.hidden){m.setLatLng([lat,lon]);m._tw=null;return}   // a forecast bus more than 250 m out is placed, not raced there
  m._tw={a,lat,lon,t0:performance.now(),dur:m._fc?Math.min(15000,Math.max(1000,Math.round(distM(a.lat,a.lng,lat,lon)*60))):(C.REFRESH_SECONDS||10)*1000};   // forecast buses: 1 s for small corrections, 60 ms per metre beyond 17 m (about 17 m/s at most, up to 250 m, then it jumps) 8 s
  if(m._fc){try{const P=roadPath(m);if(P){const pa=projOn(P,a.lat,a.lng),pt=projOn(P,lat,lon);if(pa&&pt&&pa.d<40&&pt.d<40&&Math.abs(pt.s-pa.s)<=distM(a.lat,a.lng,lat,lon)*1.6+120){m._tw.P=P;m._tw.s0=pa.s;m._tw.lim=distM(a.lat,a.lng,lat,lon)*1.6+160}}}catch(e){}}
  if(!animating){animating=true;requestAnimationFrame(tick)}
}
function tick(now){
  let any=false;
  for(const m of markers.values()){
    const w=m._tw;if(!w)continue;
    const k=Math.min(1,(now-w.t0)/w.dur),fp=m._fc?fcPos(m,Date.now()):null,tl=fp?fp[0]:w.lat,tn=fp?fp[1]:w.lon;   // with a forecast the target keeps moving, so the bus catches up smoothly
    let tp=null;if(w.P){try{tp=projOn(w.P,tl,tn)}catch(e){}}
    if(tp&&tp.d<60&&Math.abs(tp.s-w.s0)<=w.lim)m.setLatLng(atS(w.P,w.s0+(tp.s-w.s0)*k));   // along the road
    else m.setLatLng([w.a.lat+(tl-w.a.lat)*k,w.a.lng+(tn-w.a.lng)*k]);
    if(k>=1)m._tw=null;else any=true;
  }
  if(followed&&!freeLook)centreBus(followed.getLatLng());
  if(any)requestAnimationFrame(tick);else animating=false;
}
// ---- Forecast between live reports ----
// A live bus is placed on its timetable trip from its last report, then kept moving at timetable speed until the next report
// (up to FCAP seconds), never past the next stop. A new report corrects it: it glides to the real spot. Needs the timetable loaded.
// Everything here is a forecast from the schedule, not live data; buses with no matching trip move as before.
const FCAP=45,FCSPD=1.5,FCSLACK=25,FCOFF=80,SEGC=new Map();
const SHPQ=new Set();setInterval(()=>{if(!SHPQ.size||document.hidden)return;const k=[...SHPQ];SHPQ.clear();loadShapes(k).catch(()=>{})},2000);
function segLine(ti,k){
  const tr=TT.trips[ti],key=ti+'|'+k,hit=SEGC.get(key);
  if(hit&&(hit.sh||!(tr[7]&&SHPC.has(tr[7]))))return hit;
  const A=TT.stops[tr[5][k]],B=TT.stops[tr[5][k+1]];
  let pts=tr[7]?shapeSlice(tr[7],[A[1],A[2]],[B[1],B[2]]):null;const sh=!!pts;   // along the road once its shape has loaded
  if(!pts)pts=[[A[1],A[2]],[B[1],B[2]]];
  const cum=[0];for(let i=1;i<pts.length;i++)cum.push(cum[i-1]+distM(pts[i-1][0],pts[i-1][1],pts[i][0],pts[i][1]));
  const l={pts,cum,sh};SEGC.set(key,l);return l;
}
function pointAlong(l,f){
  const tot=l.cum[l.cum.length-1],d=f*tot;if(!tot)return l.pts[0];
  for(let i=1;i<l.pts.length;i++)if(l.cum[i]>=d){const sl=l.cum[i]-l.cum[i-1],t=sl?(d-l.cum[i-1])/sl:0;return [l.pts[i-1][0]+(l.pts[i][0]-l.pts[i-1][0])*t,l.pts[i-1][1]+(l.pts[i][1]-l.pts[i-1][1])*t]}
  return l.pts[l.pts.length-1];
}
function fcTrack(m,v,tms,prev){
  const oldSp=m._fc?m._fc.sp:null;m._fc=null;if(!TT)return;
  try{
    const ti=[...matchLive([v]).keys()][0];if(ti==null)return;
    const tr=TT.trips[ti],idx=tr[5],tm=tr[6];let bk=-1,bf=0,bd=1e12;
    for(let k=0;k<idx.length-1;k++){const a=TT.stops[idx[k]],b=TT.stops[idx[k+1]],f=segFrac(v,a,b),d=distM(v.lat,v.lon,a[1]+(b[1]-a[1])*f,a[2]+(b[2]-a[2])*f);if(d<bd){bd=d;bk=k;bf=f}}
    if(bk<0||bd>150)return;   // not on this trip's route: no forecast
    const sched=tm[bk]+(tm[bk+1]-tm[bk])*bf;
    if(Math.abs(ukSvc(new Date(tms))-sched)>10800)return;
    // The bus's own recent speed (from its last two reports) limits how far the forecast may run ahead of the real spot.
    // A report too close to the last one keeps the speed already known. With no speed yet (first report, or the last one
    // was too old) the bus is held at its reported spot (speed 0, so only the 25 m slack) until its next report gives one.
    let sp=0;
    if(prev&&tms>prev.t){const gs=(tms-prev.t)/1000;if(gs>=3&&gs<=150)sp=distM(prev.lat,prev.lon,v.lat,v.lon)/gs;else if(gs<3&&oldSp!=null)sp=oldSp}
    if(tr[7]&&!SHPC.has(tr[7])&&!SHPBAD.has(tr[7]))SHPQ.add(tr[7]);   // fetch the road shape (a few KB) so the forecast follows the road, not the straight stop-to-stop line
    // Off the road line: the match above only checks the straight stop-to-stop line, but the forecast moves along the road shape. If the real report is
    // over 80 m from that shape (a diversion, a bus station exit...) the forecast would drag the bus along a road it is not on, so do not forecast it.
    let offL=1e9,anyL=false;
    for(let k=Math.max(0,bk-1);k<=Math.min(idx.length-2,bk+1);k++){const l=segLine(ti,k);if(l.sh){anyL=true;const q=projOn(l,v.lat,v.lon);if(q&&q.d<offL)offL=q.d}}
    if(anyL&&offL>FCOFF)return;
    m._fc={ti,k:bk,f:bf,s0:sched,t:tms,lat:v.lat,lon:v.lon,sp};
  }catch(e){m._fc=null}
}
function fcPos(m,now){
  const c=m._fc;if(!c||!TT)return null;
  const tr=TT.trips[c.ti];if(!tr)return null;
  const tm=tr[6],n=tr[5].length;
  // The bus keeps the delay it had at its last report, so it is where the schedule puts it a few seconds later, from the real spot.
  const el=Math.min(Math.max(0,(now-c.t)/1000),FCAP);
  let ns=c.s0+el;
  ns=Math.min(ns,tm[Math.min(n-1,c.f>=.999?c.k+2:c.k+1)]);   // never past the next stop
  let kk=c.k;while(kk<n-2&&tm[kk+1]<ns)kk++;
  const f=tm[kk+1]>tm[kk]?Math.max(0,Math.min(1,(ns-tm[kk])/(tm[kk+1]-tm[kk]))):1;
  const p=pointAlong(segLine(c.ti,kk),f);
  // Speed limit: the forecast may not be further from the real spot than about 1.5 times the bus's recent speed allows, plus 25 m.
  // A bus that was standing stays near where it was reported; a moving one is kept to a believable pace.
  if(c.sp!=null&&c.lat!=null){
    const lim=c.sp*el*FCSPD+FCSLACK,d=distM(c.lat,c.lon,p[0],p[1]);
    if(d>lim)return [c.lat+(p[0]-c.lat)*lim/d,c.lon+(p[1]-c.lon)*lim/d];
  }
  return p;
}
setInterval(()=>{
  if(document.hidden||!TT)return;
  const bn=map.getBounds(),now=Date.now();
  for(const m of markers.values()){
    if(!m._fc||m._tw)continue;
    const a=m.getLatLng();if(!bn.contains(a))continue;   // off screen: skip the forecast work too
    const p=fcPos(m,now);if(!p)continue;
    if(Math.abs(a.lat-p[0])<1e-6&&Math.abs(a.lng-p[1])<1e-6)continue;
    m.setLatLng(p);   // only buses in view are moved; the rest catch up on their next report
  }
},250);
setInterval(()=>{if(document.hidden)return;for(const m of markers.values()){const q=!!m._pos&&Date.now()-m._pos.t>STALEDASH*1000;if(q!==!!m._q){m._q=q;m.redraw()}}},1000);
setInterval(()=>{if(document.hidden)return;if(followed)followed.redraw()},100);
setInterval(()=>{for(const m of markers.values())if(m._pos&&Date.now()-m._pos.t>110000)m.redraw()},30000);
const esc=x=>String(x).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const t=(n,tag)=>{const e=n.getElementsByTagName(tag)[0];return e?e.textContent:null};
// The same live-bus box asked for twice within a few seconds (start-up, a map move, the planner) is fetched once and shared. A caller that stops waiting (its signal aborts) does not cancel the shared request.
const BUSF=new Map();
function busText(url,signal){
  const now=Date.now();let e=BUSF.get(url);
  if(!e||e.fail||now-e.t>4000){
    e={t:now,fail:false,p:fetch(url,{cache:'no-store'}).then(r=>{if(!r.ok)throw new Error('Feed error '+r.status);return r.text()})};
    e.p.catch(()=>{e.fail=true});BUSF.set(url,e);for(const [k,v] of BUSF)if(now-v.t>30000)BUSF.delete(k);
  }
  if(!signal)return e.p;
  return new Promise((res,rej)=>{const ab=()=>rej(new DOMException('Aborted','AbortError'));if(signal.aborted)return ab();signal.addEventListener('abort',ab,{once:true});e.p.then(res,rej)});
}
async function fetchBuses(b,signal,lineRef){
  let q;
  if(lineRef)q='lineRef='+encodeURIComponent(lineRef);
  else{
    if(b.getEast()-b.getWest()>MAXSPAN||b.getNorth()-b.getSouth()>MAXSPAN)throw new Error('Zoom in further');
    q='boundingBox='+[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()].map(x=>x.toFixed(5)).join(',');
  }
  let url;
  if(C.API_BASE)url=`${C.API_BASE}?${q}`;
  else if(C.API_KEY)url=`${BODS}?${q}&api_key=${encodeURIComponent(C.API_KEY)}`;
  else throw new Error('Set API_KEY or API_BASE in config.js');
  const doc=new DOMParser().parseFromString(await busText(url,signal),'application/xml');
  return [...doc.getElementsByTagName('VehicleActivity')].map(va=>({
    id:t(va,'VehicleRef'),line:t(va,'PublishedLineName')||t(va,'LineRef'),dest:pretty(t(va,'DestinationName')),
    bearing:parseFloat(t(va,'Bearing')),operator:t(va,'OperatorRef'),lat:parseFloat(t(va,'Latitude')),lon:parseFloat(t(va,'Longitude')),time:t(va,'RecordedAtTime'),origin:t(va,'OriginRef'),aimed:t(va,'OriginAimedDepartureTime')
  })).filter(v=>!isNaN(v.lat)&&!isNaN(v.lon));
}
// Route numbers are drawn on the buses from LABEL_ZOOM (default 14) and closer.
function relabel(){
  const on=map.getZoom()>=LABELZ;
  for(const m of markers.values()){
    const want=on?(m._line||'?'):null;
    if(m._lab!==want)sizeBus(m,want);
  }
}
var WN={days:14,items:[]};
// Recent problems (script errors, failed API and walk calls) are kept on this device and added to reports.
let ERRL=[];try{ERRL=JSON.parse(localStorage.getItem('bt-errs')||'[]')}catch(e){}
// Journey search timings on this device (last 8), shown on the Status page so a slow search can be traced to the live buses, the search itself, drawing, or the street-walk check.
let SRCH=[];try{SRCH=JSON.parse(localStorage.getItem('bt-srch')||'[]')}catch(e){}
function logSrch(o){try{SRCH.push({t:Date.now(),...o});SRCH=SRCH.slice(-12);localStorage.setItem('bt-srch',JSON.stringify(SRCH))}catch(e){}}
function logErr(kind,msg){try{const m=String(msg||'').slice(0,160),l=ERRL[ERRL.length-1];if(l&&l.k===kind&&l.m===m){l.n=(l.n||1)+1;l.t=Date.now()}else ERRL.push({t:Date.now(),k:kind,m});ERRL=ERRL.slice(-15);localStorage.setItem('bt-errs',JSON.stringify(ERRL))}catch(e){}}
const errLines=()=>ERRL.length?['Recent problems on this device:',...ERRL.slice(-8).map(x=>'  '+new Date(x.t).toLocaleTimeString('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'})+' '+x.k+': '+x.m+(x.n>1?' (x'+x.n+')':''))]:[];
window.addEventListener('error',e=>logErr('js',(e.message||'error')+(e.lineno?' (line '+e.lineno+')':'')));
window.addEventListener('unhandledrejection',e=>logErr('promise',(e.reason&&e.reason.message)||e.reason));
let ctl=null,timer=null,lastBox=null,routeNote='',routeInfo='',routeLate='',lastAll=[];
function wc(){try{return watches.size}catch(e){return 0}}
function alertCount(){try{return API?srv.alerts.length:wc()}catch(e){return 0}}
const parseF=x=>x.toLowerCase().split(/[\s,]+/).filter(Boolean);
// user=true (pan, filter): cancel any request in flight. Timer ticks never pile up requests.
// Status line with a live "Ns ago" counter for the newest bus data; any other status message replaces it.
var stP='',stS='',stAt=0,stLast='',stOff='';   // stOff: set while the device is offline or the bus feed is down (the pill turns red)
// Offline look (the owner's pick D, 24 Dec): a small header pill while there is no signal, and a one-line note on the stop board and pinned card.
function offKind(){return !navigator.onLine||/^Offline/.test(stOff)?'off':stOff?'feed':''}
function offNote(){const k=offKind();if(!k)return null;const n=document.createElement('div');n.className='offnote';n.textContent=k==='off'?'Offline: times are from the saved timetable, not live':'Live buses unavailable: times are from the saved timetable';return n}
function paintOff(){const p=document.getElementById('offpill');if(p)p.hidden=offKind()!=='off'}
function paintSt(){
  paintOff();
  status.classList.toggle('off',!!stOff);
  if(stOff){status.textContent=stOff;stLast=stOff;return}
  const ago=stAt?Math.max(0,Math.round((Date.now()-stAt)/1000)):null;
  const txt=stP+(ago!=null?` · updated ${ago<120?ago+' s':Math.round(ago/60)+' min'} ago`:(stP.startsWith('No buses')?'':' · no live data'))+stS;
  stLast=txt+(routeLate?' · '+routeLate:'');
  status.textContent=txt;
  // the open bus sheet already says how late it is, so the pill only repeats it when the sheet is shut or small
  if(routeLate&&(sheet.hidden||sheet.classList.contains('min'))){status.append(' · ');const b=document.createElement('span');b.className='late '+(/late/.test(routeLate)?'l-late':'l-ok');b.style.margin='0';b.textContent=routeLate;status.append(b)}
}
setInterval(()=>{if(stLast&&status.textContent===stLast)paintSt()},1000);
async function load(user){
  if(ctl&&!user)return;
  if(ctl)ctl.abort();
  const mine=ctl=new AbortController();
  if(user===true)status.textContent='Loading…';
  try{
    let box=map.getBounds();
    if(followed&&followed._pos){
      // Keep the followed bus inside the area fetched, even when you have dragged the map away from it.
      const bp=L.latLng(followed._pos.lat,followed._pos.lon);
      if(!box.contains(bp)){
        const ext=L.latLngBounds(box.getSouthWest(),box.getNorthEast()).extend(bp);
        box=(ext.getEast()-ext.getWest()<=MAXSPAN&&ext.getNorth()-ext.getSouth()<=MAXSPAN)?ext:L.latLngBounds([bp.lat-.04,bp.lng-.07],[bp.lat+.04,bp.lng+.07]);
      }
    }
    // While following a plan, also fetch the area around where you board, so the bus on its way to you is on the map even if you are looking elsewhere.
    if(window.navBox){try{const ext=L.latLngBounds(box.getSouthWest(),box.getNorthEast()).extend(window.navBox);if(ext.getEast()-ext.getWest()<=MAXSPAN&&ext.getNorth()-ext.getSouth()<=MAXSPAN)box=ext}catch(e){}}
    const d=await fetchBuses(box,mine.signal);
    lastBox=box;
    // First draw: wait for the timetable (up to 6 s) so the forecast is ready and buses do not slide to catch up right after they appear.
    if(!TT&&!markers.size&&d.length){try{await Promise.race([loadTT(),new Promise(r=>setTimeout(r,6000))])}catch(e){}if(mine.signal.aborted)return}
    const f=new Set(routeText()),seen=new Set(),ops=new Set(),all=[];let newest=0;
    for(const v of d){
      // A position recorded long ago means the bus is probably not running now: don't show it.
      if(v.time&&(Date.now()-new Date(v.time))/1000>MAXAGE)continue;
      ops.add(v.operator||'?');all.push(v);
      if(f.size&&!f.has((v.line||'').toLowerCase()))continue;
      if(hidden.has(v.operator||'?'))continue;
      const k=v.id+'|'+v.line;seen.add(k);
      const col=colour(v.operator);
      const tip=document.createElement('div');
      const when=v.time?new Date(v.time):null,age=when?Math.max(0,Math.round((Date.now()-when)/1000)):null;
      if(when&&when>newest)newest=when;
      const head=document.createElement('div');head.className='bh';
      const tg=document.createElement('span');tg.className='tag';tg.style.background=col;tg.textContent=v.line||'?';
      const to=document.createElement('span');to.className='bto';to.textContent='to '+(v.dest||'unknown');head.append(tg,to);
      const sub=document.createElement('div');sub.className='bsub';
      sub.textContent=`${v.operator||''} · ${v.id||''} · `+(when?`updated ${age<90?age+' s':Math.round(age/60)+' min'} ago`:'no position time');
      tip.append(head,sub);
      if(age!=null&&age>STALEDASH)tip.append(quietKey('bsub',col));   // key only when this bus is dashed
      const dch=disChip(disFor({line:v.line,op:v.operator}));if(dch)tip.append(dch);
      const fb=document.createElement('button');
      fb.className='follow';fb.textContent=followed===markers.get(k)&&followed?'Stop following':'Follow this bus';
      fb.onclick=()=>{const bm=markers.get(k);if(!bm)return;if(followed===bm){stopFollow()}else{startFollow(bm)};fb.textContent=followed===bm?'Stop following':'Follow this bus'};
      tip.append(fb);
      let m=markers.get(k);
      const tms=when?+when:Date.now();
      if(m){
        // Heading and speed from the feed, or worked out from how far the bus moved between two fixes.
        const prev=m._pos;
        if(prev&&tms>prev.t){
          const dm=distM(prev.lat,prev.lon,v.lat,v.lon),dt=(tms-prev.t)/1000;
          if(dt>=3&&dt<=180){const sp=dm/dt;m._speed=m._speed==null?sp:(m._speed+sp)/2}
          if(isNaN(v.bearing)&&dm>8)m._brg=bearingTo(prev.lat,prev.lon,v.lat,v.lon);
        }
        if(!isNaN(v.bearing))m._brg=v.bearing;
        if(!prev||tms>prev.t){
          m._pos={lat:v.lat,lon:v.lon,t:tms};m._fresh=true;fcTrack(m,v,tms,prev);glide(m,v.lat,v.lon);
        }
        m._tip=tip;m._dest=v.dest;
        m._v=v;
        m._miss=0;
        if(m._col!==col){m._col=col;m.setStyle({fillColor:col})}
        if(m.isPopupOpen())m.getPopup().update();
      }else{
        m=sheetify(new BusMarker([v.lat,v.lon],{fillColor:col,fillOpacity:1,renderer:busR}),()=>m._tip).addTo(map);
        m._v=v;m.on('popupopen',()=>showRoute(m));m.on('popupclose',()=>{setTimeout(()=>{if(routeM===m&&followed!==m&&!routeDotOpen&&!m.isPopupOpen())clearRoute()},0)});
        m._w=18;m._h=11;m._col=col;m._tip=tip;m._line=v.line;m._dest=v.dest;m._pos={lat:v.lat,lon:v.lon,t:tms};
        m._brg=isNaN(v.bearing)?null:v.bearing;markers.set(k,m);fcTrack(m,v,tms);
      }
    }
    drawLegend(ops);
    if(!TT&&!ttP&&markers.size)setTimeout(()=>{if(!TT&&!ttP)loadTT()},4000);   // the forecast needs the timetable
    if(routeNote==='waiting for followed bus…')routeNote='';
    for(const [k,m] of markers)if(!seen.has(k)){if(m===followed&&m._v&&m._v.id){
        // Same vehicle now reporting under another route label (end of trip, next journey): keep following it.
        const alt=[...markers].find(([k2,m2])=>m2!==m&&seen.has(k2)&&k2.split('|')[0]===m._v.id);
        if(alt){followed=alt[1];followed._miss=0;if(routeM===m)routeM=followed;unfollowBtn.textContent=`Stop following ${followed._line||'bus'} ✕`}
      }
      if(m===followed&&Date.now()-((m._pos&&m._pos.t)||0)<=MAXAGE*1000){routeNote='waiting for followed bus…';continue}if(m===followed){followed=null;stopFollowWatch();unfollowBtn.hidden=true;routeNote='followed bus no longer reporting'}if(sheetOwner===m)closeSheet();map.removeLayer(m);markers.delete(k)}
    // Snap back only when the followed bus has reported a new position, not on every refresh.
    if(followed){
      const bp=followed.getLatLng();
      if(!freeLook){centreBus(bp);followed._fresh=false}
      // While you look elsewhere the map stays put. It returns to the bus only if the bus has moved, is out of view, and 30 s have passed since you last dragged.
      else if(followed._fresh&&Date.now()>freeUntil&&!map.getBounds().contains(bp)){freeLook=false;followed._fresh=false;centreBus(bp)}
    }
    relabel();raiseBuses();tryFollow();if(routeM)drawRoute();
    const fol=!seen.size&&followed&&followed._pos;   // a followed bus still on the map but not in this refresh (it is kept for a while)
    if(f.size&&!seen.size&&!fol)status.textContent=`No ${[...f].join(', ')} buses in this view. Press Enter to search everywhere, or tap ✕ to clear.`;
    else{stP=seen.size?`${seen.size} ${seen.size===1?'bus':'buses'}`:fol?'Following 1 bus':'No buses in view';stS=`${routeNote?' · '+routeNote:''}`;stAt=newest?+newest:fol?followed._pos.t:0;if(stOff)reTile();stOff='';paintSt()}
  }catch(e){if(e.name==='AbortError')return;if(e instanceof TypeError||/^Feed error/.test(e.message)){stOff=navigator.onLine?'Live buses unavailable · saved timetable':'Offline · saved timetable';paintSt()}else{stOff='';status.classList.remove('off');status.textContent=e.message}}
  finally{if(ctl===mine)ctl=null}
}
const raiseBuses=()=>{for(const m of markers.values())m.bringToFront()};
let followed=null,freeLook=false,freeUntil=0;
// Live location while following a bus: the blue dot used to come from one GPS fix that was never updated (BT-003).
let followWatch=null;
function startFollowWatch(){
  if(followWatch!==null||!navigator.geolocation)return;
  if(manualLoc){showMe(L.latLng(manualLoc.lat,manualLoc.lon),0);return}
  const go=()=>{if(followWatch!==null||!followed)return;followWatch=navigator.geolocation.watchPosition(p=>{liveT=Date.now();showMe(L.latLng(p.coords.latitude,p.coords.longitude),p.coords.accuracy)},()=>{},{enableHighAccuracy:true,maximumAge:5000,timeout:20000})};
  if(/BTCode\/\d+/.test(navigator.userAgent)||!navigator.permissions)go();else navigator.permissions.query({name:'geolocation'}).then(r=>{if(r.state==='granted')go()}).catch(()=>{});
}
function stopFollowWatch(){if(followWatch!==null){try{navigator.geolocation.clearWatch(followWatch)}catch(e){}followWatch=null}}
const routeLayer=L.layerGroup().addTo(map);let routeM=null,routeDotOpen=false;
function startFollow(m){
  followed=m;freeLook=false;startFollowWatch();
  if(map.getZoom()<15)map.setZoom(15);
  centreBus(m.getLatLng());
  unfollowBtn.textContent=`Stop following ${m._line||'bus'} ✕`;unfollowBtn.hidden=false;
  status.textContent=`Following ${m._line||'bus'} · the card can be closed`;
  showRoute(m);
}
// An alert link opened in a tab that is already open only changes the #hash and does not reload the page: apply it here.
window.addEventListener('hashchange',()=>{
  const p=new URLSearchParams(location.hash.slice(1)),v=(p.get('map')||'').split('/').map(Number);
  if(v.length===3&&okView({z:v[0],lat:v[1],lon:v[2]}))map.setView([v[1],v[2]],v[0],{animate:false});
  if(p.has('route')&&!p.get('repeat')){lineBox.value=p.get('route')||'';try{drawChips()}catch(e){}}
  stopFollow();wantFollow=p.get('follow')||null;followTries=0;load(true);
  if(p.get('repeat'))openRepeatAndStart(p.get('repeat'),p.get('route'));else if(p.get('trip'))openTripById(p.get('trip'));else if(p.get('route')&&(p.get('follow')||p.get('plan')))reopenKeptPlan(p.get('route'));
  if(p.get('open'))openFromHash();
});
function stopFollow(){freeLook=false;stopFollowWatch();if(followed){if(routeM===followed&&!followed.isPopupOpen())clearRoute();followed=null;unfollowBtn.hidden=true;status.textContent=`${markers.size} buses`}}
const unfollowBtn=document.getElementById('unfollow'),tobus=document.getElementById('tobus');
// "Back to bus" shows while you are looking elsewhere during a follow.
function syncToBus(){tobus.hidden=!(followed&&freeLook)}
tobus.onclick=()=>{if(!followed)return;freeLook=false;freeUntil=0;centreBus(followed.getLatLng());syncToBus()};
setInterval(syncToBus,500);
unfollowBtn.onclick=stopFollow;
// Dragging the map while following lets you look around. If the bus is still in view you just watch it move; if it has left the view the map returns to it, at least 30 s after your last drag.
map.on('dragstart',()=>{if(followed){freeLook=true;freeUntil=Date.now()+30000}});
map.on('dragend',()=>{if(followed&&freeLook)freeUntil=Date.now()+30000});
// Debounce reloads after a pan. While following a bus the map moves constantly, so fire on a steady beat instead.
const soon=()=>{if(followed&&timer)return;clearTimeout(timer);timer=setTimeout(()=>{timer=null;load(followed?undefined:true)},400)};
// Moves that stay inside the area already loaded (a popup nudging the map, zooming in) need no new fetch.
map.on('moveend',()=>{if(lastBox&&lastBox.contains(map.getBounds()))return;soon()});
lineBox.addEventListener('input',soon);map.on('zoomend',relabel);

