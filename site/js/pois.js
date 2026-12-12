// Places of interest on the map (stations, cinemas, shops and more), from OpenStreetMap through the server (/api/pois).
// Off until you turn it on in the panel under the saved places button; drawn from zoom 13 and closer (smaller pins until zoom 15); your choices stay on this device.
const POIG=[['t','Getting around'],['f','Food and drink'],['s','Shops'],['h','Health and services'],['l','Learning and fun']];
const POIC=[['st','🚉','Railway stations','t'],['bu','🚌','Bus stations','t'],['pu','🍺','Pubs and bars','f'],['cf','☕','Cafes','f'],['re','🍽️','Restaurants, takeaways','f'],['sh','🛍️','Shopping centres','s'],['su','🛒','Supermarkets','s'],['lo','🥖','Local shops','s'],['ho','🏥','Hospitals','h'],['ph','💊','Pharmacies','h'],['dc','🩺','Doctors, dentists','h'],['po','📮','Post offices','h'],['ba','🏦','Banks','h'],['li','📚','Libraries','l'],['sc','🏫','Schools, colleges','l'],['ci','🎬','Cinemas, theatres','l'],['le','🌳','Leisure, parks','l']];
const POIZ=13;
let poiOn=lsGet('bt-poi-on',false),poiK=new Set(lsGet('bt-poi-k',['st','bu','ci']).filter(k=>POIC.some(c=>c[0]===k)));
const poiLayer=L.layerGroup().addTo(map),poiCache=new Map(),poiBtn=document.getElementById('poi');
let poiT=null,poiSeq=0,poiShown=0,poiMsg='',poiAbort=null;
const poiSave=()=>{lsSet('bt-poi-on',poiOn);lsSet('bt-poi-k',[...poiK])};
const poiMenu=document.createElement('div');poiMenu.id='poimenu';poiMenu.hidden=true;document.body.append(poiMenu);
function poiDraw(){
  poiMenu.innerHTML='';
  const hd=document.createElement('div');hd.className='poihd';
  const tt=document.createElement('b');tt.textContent='Places of interest';
  const sw=document.createElement('label');sw.className='poisw';sw.append('Show ');const mc=document.createElement('input');mc.type='checkbox';mc.checked=poiOn;mc.onchange=()=>{poiOn=mc.checked;poiSave();poiLoad();poiDraw()};sw.append(mc);
  hd.append(tt,sw);
  const body=document.createElement('div');body.className='poibody';
  for(const [gk,gn] of POIG){
    const gh=document.createElement('div');gh.className='poigh';gh.textContent=gn;
    const g=document.createElement('div');g.className='poig p'+gk;
    for(const [k,ic,name] of POIC.filter(c=>c[3]===gk)){
      const l=document.createElement('label');l.className='poic';
      const c=document.createElement('input');c.type='checkbox';c.checked=poiK.has(k);c.disabled=!poiOn;
      c.onchange=()=>{if(c.checked)poiK.add(k);else poiK.delete(k);poiSave();poiLoad()};
      const i=document.createElement('span');i.className='poii';i.textContent=ic;
      const s=document.createElement('span');s.textContent=name;l.append(c,i,s);g.append(l);
    }
    body.append(gh,g);
  }
  const h=document.createElement('p');h.className='poihint';h.textContent=poiHint();
  poiMenu.append(hd,body,h);
}
function poiHint(){
  if(!poiOn)return 'Turn on Show to put these on the map.';
  if(!poiK.size)return 'Tick the kinds you want.';
  if(map.getZoom()<POIZ)return 'Zoom in a little to see them (shown from zoom '+POIZ+').';
  return poiMsg||(poiShown?poiShown+' in view.':'None of these in view.');
}
function poiState(){poiBtn.classList.toggle('off',!poiOn);if(!poiMenu.hidden)poiDraw()}
function poiPopup(it){
  const d=document.createElement('div');d.className='poipop';
  const b=document.createElement('b');b.textContent=it.name;const s=document.createElement('small');s.textContent=it.kind||'';
  d.append(b,document.createElement('br'),s);
  const row=document.createElement('div');row.className='poibtns';
  const act=(txt,fn)=>{const x=document.createElement('button');x.className='poibtn';x.textContent=txt;x.onclick=()=>{map.closePopup();fn()};row.append(x)};
  act('🧭 Plan to here',()=>planWith('to',it.lat,it.lon,it.name));act('🧭 Plan from here',()=>planWith('from',it.lat,it.lon,it.name));act('🎯 Use as my location',()=>setMyPlace(it.lat,it.lon,it.name));
  d.append(row);return d;
}
function poiPaint(items){
  poiLayer.clearLayers();poiShown=items.length;
  for(const it of items){
    const sm=map.getZoom()<15,z=sm?22:30;
    const html='<div class="poipin p'+it.g+(sm?' poismall':'')+'">'+(POIC.find(c=>c[0]===it.k)||['','📍'])[1]+'</div>';
    L.marker([it.lat,it.lon],{icon:L.divIcon({className:'',html,iconSize:[z,z],iconAnchor:[z/2,z/2]}),zIndexOffset:200}).addTo(poiLayer).bindPopup(()=>poiPopup(it));
  }
}
async function poiLoad(){
  const my=++poiSeq;poiMsg='';
  if(!poiOn||!poiK.size||map.getZoom()<POIZ){poiLayer.clearLayers();poiShown=0;poiState();return}
  // the visible box, at most 0.09 degrees across around the centre, rounded outwards to 0.01 so a small pan reuses the answer
  const b=map.getBounds(),c=b.getCenter(),hs=Math.min((b.getNorth()-b.getSouth())/2,.045),hw=Math.min((b.getEast()-b.getWest())/2,.045);
  const s=Math.floor((c.lat-hs)*100)/100,n=Math.ceil((c.lat+hs)*100)/100,w=Math.floor((c.lng-hw)*100)/100,e=Math.ceil((c.lng+hw)*100)/100,kinds=[...poiK].sort().join(',');
  const key=[s,w,n,e,kinds].join(',');
  try{
    let items=poiCache.get(key);
    if(!items){
      if(poiAbort)poiAbort.abort();poiAbort=new AbortController();
      const r=await fetch('/api/pois?s='+s+'&w='+w+'&n='+n+'&e='+e+'&k='+kinds,{signal:poiAbort.signal});
      if(!r.ok){let why='';try{why=(await r.json()).error||''}catch(e2){}throw new Error('places '+r.status+(why?': '+why:''))}
      const j=await r.json();items=j.items||[];
      if(j.src==='none')poiMsg='No places are saved for this area yet. They are downloaded after a map data update (see Map data).';
      else{if(poiCache.size>40)poiCache.clear();poiCache.set(key,items)}
    }
    if(my!==poiSeq)return;
    poiPaint(items);
  }catch(ex){if(my!==poiSeq||(ex&&ex.name==='AbortError'))return;poiMsg='Could not load places just now (see Status > Recent problems).';logErr('places',ex&&ex.message||ex)}
  poiState();
}
poiBtn.onclick=e=>{e.stopPropagation();poiMenu.hidden=!poiMenu.hidden;if(!poiMenu.hidden){poiDraw();if(typeof laymenu!=='undefined')laymenu.hidden=true}};
map.on('click',()=>{poiMenu.hidden=true});
map.on('moveend',()=>{clearTimeout(poiT);poiT=setTimeout(poiLoad,500)});
poiState();if(poiOn)setTimeout(poiLoad,800);
