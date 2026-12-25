/* Where the map opens when it cannot open on you. On a phone that has allowed location the map already opens on you (server.js). When that
   cannot happen (location not allowed yet, switched off, no signal, a laptop) a small card asks once where to look: your location, Home,
   Work, another saved place, or a spot you tap on the map. The choice is remembered on this device (bt-startat) and used at the next start.
   Not used when the page was opened from a link, when "Open the site on" is not Map, or in the Android app (it asks for location itself).
   With a saved Home and no remembered choice, the map opens on Home and nothing is asked. Otherwise nothing is chosen for you: with no answer
   the map stays where it was. */
(function(){
  if(typeof fromLink==='undefined'||fromLink||C.START_ON_ME===false||/BTCode\/\d+/.test(navigator.userAgent))return;
  const ls=(k,v)=>{try{if(v===undefined)return localStorage.getItem(k)||'';v===null?localStorage.removeItem(k):localStorage.setItem(k,v)}catch(e){return''}};
  if((ls('bt-start')||'map')!=='map')return;
  let card=null,done=false;
  const where=c=>{
    if(c==='home'||c==='work'){try{return homeWorkPt(c)}catch(e){return null}}
    const m=/^pin:(-?[\d.]+),(-?[\d.]+)$/.exec(c);return m?{lat:+m[1],lon:+m[2]}:null;
  };
  const open=(c,remember)=>{
    const p=where(c);if(!p)return false;
    if(remember)ls('bt-startat',c);
    map.setView([p.lat,p.lon],16,{animate:false});return true;
  };
  const close=()=>{if(card){card.remove();card=null}};
  function ask(){
    let no='';try{no=sessionStorage.getItem('bt-startat-no')||''}catch(e){}
    if(done||card||ls('bt-startat')||no)return;
    done=true;
    card=document.createElement('div');card.id='startwhere';card.setAttribute('role','dialog');card.setAttribute('aria-label','Where should the map open?');
    const h=document.createElement('b');h.textContent='Where should the map open?';
    const sm=document.createElement('small');sm.textContent='Your location is not available. Pick a place: it is remembered on this device.';
    const row=document.createElement('div');row.className='swrow';
    const add=(txt,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=txt;b.onclick=fn;row.append(b);return b};
    add('📍 My location',()=>{ls('bt-startat','me');close();locate()});
    for(const k of ['home','work'])if(where(k))add((k==='home'?'🏠 Home':'💼 Work'),()=>{open(k,true);close()});
    try{for(const p of (myPlaces||[]).filter(x=>!x.role).slice(0,3))add('📌 '+String(p.label||'Saved place').slice(0,18),()=>{open('pin:'+p.lat+','+p.lon,true);close()})}catch(e){}
    add('🗺 Pick on map',()=>{
      close();const bar=document.createElement('div');bar.id='startwhere';bar.textContent='Tap the map where it should open ';card=bar;document.body.append(bar);
      const pick=e=>{document.removeEventListener('keydown',esc);ls('bt-startat','pin:'+e.latlng.lat.toFixed(5)+','+e.latlng.lng.toFixed(5));close();if(typeof toastMsg==='function')toastMsg('The map will open here next time')};
      const stop=()=>{map.off('click',pick);document.removeEventListener('keydown',esc);try{sessionStorage.setItem('bt-startat-no','1')}catch(e){}close()};   // cancel: nothing chosen, and no more asking this visit
      const esc=e=>{if(e.key==='Escape')stop()};
      const cx=document.createElement('button');cx.type='button';cx.className='swno';cx.textContent='Cancel';cx.onclick=stop;bar.append(cx);
      document.addEventListener('keydown',esc);map.once('click',pick);
    });
    const nn=add('Not now',()=>{try{sessionStorage.setItem('bt-startat-no','1')}catch(e){}close()});nn.className='swno';
    card.append(h,sm,row);document.body.append(card);
    const q=card,w=setInterval(()=>{if(card!==q){clearInterval(w);return}if(where('home')){clearInterval(w);close();open('home',false)}},1500);   // Home saved while the card is up (the set-up wizard): open there, do not ask
  }
  function start(failed){
    let c=ls('bt-startat');
    if(c==='me'){if(!failed){locate();return}ls('bt-startat',null);c=''}   // chose "my location": ask for it; if that failed, ask again where to look
    if(c&&open(c,false))return;                         // a remembered place: open there (a location fix, if it comes, still moves the map to you)
    if(!c&&where('home')&&open('home',false))return;     // no choice remembered but Home is saved: open on Home (not remembered, so changing Home moves it)
    if(!c)ask();
  }
  const perm=navigator.permissions&&navigator.permissions.query?navigator.permissions.query({name:'geolocation'}):null;
  if(perm)perm.then(r=>{if(r.state!=='granted')start()}).catch(()=>start());else start();
  map.once('locationerror',()=>{if(!card)start(true)});      // allowed, but no fix (no signal, switched off)
})();
