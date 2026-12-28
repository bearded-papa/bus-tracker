// ---- Stops near me: nearest stops to your location with their next buses ----
map.on('locationfound',e=>{lastMe=e.latlng;startAutoWatch();if(!near.hidden)nearTick()});
map.on('locationerror',()=>{if(!near.hidden&&!lastMe)near.innerHTML='<div class="bnone">Location unavailable. Allow location for this site and try again.</div>'});
function toggleNear(){
  if(!near.hidden){near.hidden=true;return}
  near.hidden=false;
  if(lastMe)nearTick();else{skelInto(near,3);locate()}
}
document.getElementById('nearclose').onclick=()=>{near.hidden=true};
async function nearTick(){
  if(near.hidden||nearBusy||!lastMe)return;
  nearBusy=true;
  try{
    if(!await loadTT()){near.innerHTML='<div class="bnone">No timetable data yet. Open Settings › Map data to download your area.</div>';return}
    const me=lastMe,cand=[];
    for(let la=Math.floor((me.lat-.007)*100);la<=Math.floor((me.lat+.007)*100);la++)
      for(let lo=Math.floor((me.lng-.012)*100);lo<=Math.floor((me.lng+.012)*100);lo++)
        for(const si of stopGrid.get(la+','+lo)||[]){const st=TT.stops[si],d=distM(me.lat,me.lng,st[1],st[2]);if(d<=600)cand.push({si,d})}
    cand.sort((a,b)=>a.d-b.d);
    const top=cand.slice(0,5);
    if(!top.length){near.innerHTML='<div class="bnone">No stops within 600 m of you.</div>';return}
    let buses=[];try{buses=await fetchBuses(L.latLngBounds([me.lat-.025,me.lng-.045],[me.lat+.025,me.lng+.045]))}catch(e){logErr('near me: live buses',e&&e.message||e)}
    near.innerHTML='';
    {const nh=document.createElement('div');nh.className='nintro';nh.textContent='Closest stops to you';const [ib,ibox]=mkInfo('Shows up to five stops within 600 m of your location, nearest first, with their next buses. "live" means the bus is being tracked; "scheduled" is the timetable time. Tap a card to open that stop on the map.','map');nh.append(ib);near.append(nh,ibox)}
    for(const {si,d} of top){
      const st=TT.stops[si],rows=rowsFor(si,buses).slice(0,3);
      const row=document.createElement('div');row.className='ncard';
      const h=document.createElement('div');h.className='nhead';const hb=document.createElement('b');hb.textContent=st[3]+scode(st)+stopHead(si);
      const hd=document.createElement('span');hd.className='ndist';hd.textContent=(Math.round(d/10)*10)+' m';h.append(hb,hd);row.append(h);
      for(const r of rows)row.append(miniRow(r,r.ok?(Math.round(r.delay/60)>=2?Math.round(r.delay/60)+' min late':'live'):'scheduled '+hhmm(r.ts),Math.round(r.delay/60)>=2&&r.ok));
      if(!rows.length){const x=document.createElement('div');x.className='bnone';x.textContent='No buses in the next hour';row.append(x)}
      row.onclick=()=>{near.hidden=true;map.setView([st[1],st[2]],17);addStop(si);const m=stopMk.get(si);if(m)m.openPopup()};
      near.append(row);
    }
  }finally{nearBusy=false}
}
setInterval(()=>{if(!near.hidden)nearTick()},C.REFRESH_SECONDS*1000);
// ---- Optional server (deploy/api): saved routes and alerts shared between devices, alerts pushed through Gotify ----
const srv={alerts:[],commutes:[],notify:false,cfg:{},me:null};
// A newer release exists than this image (the API checks GitHub): a small link to its notes under the build number. u is {tag,url} or null.
function verUpdate(box,u){try{if(!u||!u.tag||String(u.url).indexOf('https://github.com/')!==0)return;const a=document.createElement('a');a.className='verup';a.href=u.url;a.target='_blank';a.rel='noopener';a.textContent='Update available: '+u.tag+' · release notes';box.append(a)}catch(e){}}
// The small circular arrow next to a build number: ask the server to look for a newer release now, then redraw the link under it. after(u) is optional.
function verRefresh(box,after){const b=document.createElement('button');b.type='button';b.className='verchk';b.textContent='↻';b.title='Check for a newer release';b.setAttribute('aria-label','Check for a newer release');
  b.onclick=async e=>{e.stopPropagation();b.disabled=true;b.classList.add('spin');let j=null;try{j=await (await fetch('api/auth/status?update=1',{cache:'no-store'})).json()}catch(x){}
    b.disabled=false;b.classList.remove('spin');box.querySelectorAll('.verup,.verok').forEach(n=>n.remove());
    if(!j){const m=document.createElement('span');m.className='verok';m.textContent='Could not ask the server';box.append(m);setTimeout(()=>m.remove(),4000);return}
    srv.update=j.update||null;if(j.update)verUpdate(box,j.update);else{const m=document.createElement('span');m.className='verok';m.textContent=j.update_ok===false?'Could not check (see Status)':'Up to date';box.append(m);setTimeout(()=>m.remove(),4000)}
    if(after)after(j.update||null)};
  box.append(b)}
// Sign-in screen: shown when the server says nobody is signed in. The very first visit makes the first account, which keeps everything already saved.
let loginUp=false;
async function showLogin(){
  if(loginUp)return;loginUp=true;document.documentElement.classList.remove('starting');
  let st={};try{st=await (await fetch('api/auth/status',{cache:'no-store'})).json()}catch(e){logErr('sign-in status',e&&e.message||e)}
  const first=!!st.setup,canSign=!!st.signups&&!first;let tab='in';
  const mk=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e};
  const o=mk('div');o.id='login';o.setAttribute('role','dialog');o.setAttribute('aria-modal','true');
  const hd=mk('div','lghd');hd.innerHTML='<img class="lgico" src="assets/icon.svg" width="64" height="64" alt="">';
  hd.append(mk('div','lgh','Bus tracker'),mk('div','lgs','Live buses and journeys'),(()=>{const f=mk('div','lgfeat');for(const t of ['🚌 Live','🧭 Journeys','🔔 Alerts'])f.append(mk('span','',t));return f})());
  const sh=mk('form','lgsheet');o.append(hd,sh);document.body.append(o);document.documentElement.classList.remove('authwait');
  const field=(ph,type,ac)=>{const i=document.createElement('input');i.placeholder=ph;i.type=type;i.autocomplete=ac;i.setAttribute('aria-label',ph);i.className='lgin';return i};
  const withShow=i=>{const w=mk('div','lgpw');const b=mk('button','lgeye','Show');b.type='button';b.onclick=()=>{const t=i.type==='password';i.type=t?'text':'password';b.textContent=t?'Hide':'Show'};w.append(i,b);return w};
  // Three feature cards beside a vertical route; a bus drives down it (still when reduced motion is on).
  const feat=()=>{const w=mk('div','lgfx');w.append(mk('div','lgline'),mk('div','lgbus','🚍'));
    for(const [e,h,t] of [['🚌','Live map','Buses in real time, tap one for its route.'],['🧭','Planner','Plan trips, save regular ones, follow them.'],['🔔','Alerts','Told when your bus is close, late or disrupted.']]){const c=mk('div','lgcard'),d=mk('div');d.append(mk('b','',h),t);c.append(mk('span','',e),d);w.append(c)}
    return w};
  // Second step when the account has two-factor sign-in on: an authenticator code (or a backup code) for the ticket the password step gave.
  function codeStep(ticket){
    sh.replaceChildren();const err=mk('div','lgerr');
    sh.append(mk('div','lgtitle','Two-factor code'),mk('div','lgt','Open your authenticator app and type the 6-digit code for Bus tracker. If you have lost your phone, type one of your backup codes instead.'));
    const cd=field('6-digit code or backup code','text','one-time-code');cd.autocapitalize='off';cd.spellcheck=false;cd.maxLength=20;
    const go=mk('button','lgbtn','Sign in');go.type='submit';
    const again=mk('button','lglink','Start again');again.type='button';again.onclick=()=>draw();
    sh.append(cd,err,go,again);cd.focus();
    sh.onsubmit=async e=>{
      e.preventDefault();err.textContent='';go.disabled=true;
      try{
        const r=await fetch('api/auth/login2fa',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket,code:cd.value})});
        const j=await r.json().catch(()=>({}));
        if(r.ok){location.reload();return}
        if(r.status===429){err.textContent=j.error||'Too many tries. Wait a little.';setTimeout(()=>{go.disabled=false},Math.min(3600,Math.max(1,j.retry||5))*1000);return}
        if(r.status===401&&j.again===false){err.textContent='That code is not right, and the sign-in has timed out. Tap Start again.';return}
        err.textContent=r.status===401?'That code is not right. Try the next one the app shows.':(j.error||'Could not sign in ('+r.status+')');
      }catch(x){err.textContent='Could not reach the server.'}
      go.disabled=false;cd.select();
    };
  }
  function draw(){
    sh.replaceChildren();const mode=first?'setup':tab==='up'?'signup':'login',err=mk('div','lgerr');
    if(canSign){const tb=mk('div','lgtabs');for(const [k,t] of [['in','Sign in'],['up','Create account']]){const b=mk('button',k===tab?'on':'',t);b.type='button';b.onclick=()=>{tab=k;draw()};tb.append(b)}sh.append(tb)}
    else sh.append(mk('div','lgtitle',first?'Create the first account':'Sign in'));
    if(first)sh.append(mk('div','lgt','It keeps everything already saved on this server (places, alerts and settings). You can add other people later in Settings.'));
    const nm=field('User name','text','username'),pw=field(mode==='login'?'Password':'Password (12+ characters)','password',mode==='login'?'current-password':'new-password'),pw2=field('Repeat the password','password','new-password');
    sh.append(nm,withShow(pw));if(mode!=='login')sh.append(pw2);
    let keep=null;if(mode==='login'){const l=mk('label','lgkeep');keep=document.createElement('input');keep.type='checkbox';keep.checked=true;l.append(keep,' Keep me signed in on this device');sh.append(l)}
    const go=mk('button','lgbtn',mode==='login'?'Sign in':'Create account');go.type='submit';sh.append(err,go);
    sh.append(mk('div','lgfoot',mode==='login'?'Forgotten your password? Ask an admin to reset it.':mode==='signup'?'Your account works straight away. An admin is told when someone makes one.':''));
    if(mode==='login'&&st.demo){const db=mk('button','lgdemo','Try the demo');db.type='button';db.onclick=async()=>{db.disabled=true;err.textContent='';try{const r=await fetch('api/auth/demo',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});const j=await r.json().catch(()=>({}));if(r.ok){location.reload();return}err.textContent=j.error||('Could not start the demo ('+r.status+')')}catch(x){err.textContent='Could not reach the server.'}db.disabled=false};sh.append(mk('div','lgfoot','No account? See how it works. The demo is read-only and resets every day.'),db)}
    if(mode==='login')sh.append(feat());
    if(st.image){const lv=mk('div','lgver','Bus tracker '+st.image);lv.append(' ');verRefresh(lv);verUpdate(lv,st.update);sh.append(lv)}   // small and last, out of the way
    nm.focus();
    const lockCount=n=>{   // "Too many tries. Try again in 1 min 05 s." counting down; the Sign in button comes back at zero
      go.disabled=true;const end=Date.now()+n*1000,t=setInterval(()=>{
        const s=Math.ceil((end-Date.now())/1000);
        if(!err.isConnected){clearInterval(t);return}
        if(s<=0){clearInterval(t);err.textContent='';go.disabled=false;return}
        err.textContent='Too many tries. Try again in '+(s<60?s+' s':Math.floor(s/60)+' min '+String(s%60).padStart(2,'0')+' s')+'.'},1000);
      err.textContent='Too many tries. Try again in '+(n<60?n+' s':Math.floor(n/60)+' min '+String(n%60).padStart(2,'0')+' s')+'.'};
    sh.onsubmit=async e=>{
      e.preventDefault();err.textContent='';
      if(mode!=='login'&&pw.value!==pw2.value){err.textContent='The two passwords do not match.';return}
      go.disabled=true;
      try{
        const r=await fetch('api/auth/'+(mode==='login'?'login':mode),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:nm.value,password:pw.value,remember:keep?keep.checked:true})});
        const j=await r.json().catch(()=>({}));
        if(r.ok&&j.pending){sh.replaceChildren(mk('div','lgtitle','Request sent'),mk('div','lgt','Thanks. An admin needs to approve your account. Come back and sign in once they have.'));return}
        if(r.ok&&j.need2fa){codeStep(j.ticket);return}
        if(r.ok){location.reload();return}
        if(r.status===429&&j.retry>0){lockCount(j.retry);return}   // locked out: count the time down on the button and the message
        err.textContent=j.error||('Could not sign in ('+r.status+')');
      }catch(x){err.textContent='Could not reach the server.'}
      go.disabled=false;
    };
  }
  draw();
}
let pageGone=false;addEventListener('pagehide',()=>{pageGone=true});   // a request cut off by leaving or reloading the page is not a fault
async function api(method,path,body,quiet){
  let r;try{r=await fetch('api'+path,{method,cache:'no-store',headers:body!==undefined?{'Content-Type':'application/json'}:{},body:body!==undefined?JSON.stringify(body):undefined})}catch(e){if(!quiet&&!pageGone)logErr('api',method+' '+path+' unreachable ('+((e&&e.name)||'error')+(e&&e.message?': '+e.message:'')+(navigator.onLine?'':', offline')+')');throw e}
  if(r.status===401&&path.indexOf('/auth/')!==0){showLogin();const e=new Error('api 401');e.detail='Sign in first';throw e}   // not signed in: the sign-in screen, not an error
  if(!r.ok){logErr('api',method+' '+path+' '+r.status);const e=new Error('api '+r.status);try{const j=await r.json();if(j&&j.error)e.detail=String(j.error)}catch(_){}if(srv.me&&srv.me.demo&&(r.status===403||r.status===429)&&typeof toastMsg==='function')toastMsg(e.detail||'Not available in the demo');throw e}   // e.detail: the reason the server gave, for pages that can show it
  return r.json();
}
const akey=a=>a.stop+'|'+a.route+'|'+a.origin+'|'+a.start+'|'+(a.date||'')+(a.lead?'|leave':'')+(a.off?'|off':'');
// Daily rules: a rule may carry a week pattern (`weeks`: one list of weekdays per week, Mon=0, counted from the Monday in `anchor`; `days` is then all of them together).
function ruleRuns(c,ymd){
  const d=new Date(ymd+'T12:00:00Z'),wd=(d.getUTCDay()+6)%7;
  if(c.weeks&&c.weeks.length&&c.anchor){const n=c.weeks.length,i=Math.floor((Math.round((d-new Date(c.anchor+'T12:00:00Z'))/864e5)-wd)/7);return c.weeks[((i%n)+n)%n].includes(wd)}
  return c.days.includes(wd);
}
const ukMonday=()=>{const d=new Date(ukToday()+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return d.toISOString().slice(0,10)};
const weeksText=c=>{const w=c.weeks,t=x=>x.length?x.map(d=>DAYN[d]).join(' '):'off',same=w.slice(1).every(x=>!x.length);
  return same?`Every ${w.length} weeks: ${t(w[0])}`:`${w.length}-week pattern: ${w.map(t).join(' / ')}`};
const tripKey=(si,tr,d)=>TT.stops[si][0]+'|'+tr[0]+'|'+tr[3]+'|'+tr[4]+'|'+(d||TT.date);
const isWatched=(si,ti,tr,d)=>API?srv.alerts.some(a=>akey(a)===tripKey(si,tr,d)):watches.has(si+'|'+ti);
// The demo account must never read or write what this browser keeps for a real account (saved stops, places, trips): the server says it is the demo,
// so those storage keys are switched off for the page and the in-memory copies start empty. Otherwise an empty demo would "adopt" them and show them to everyone.
// The browser keeps a copy of saved stops, places and trips. It belongs to ONE account (bt-owner). A different account signing in on this browser must not adopt it
// (an empty account would upload the previous person's data), so it is cleared and the new account starts from what the server holds. Untagged data from before this
// existed belongs to the first (owner) account only. Nothing is lost: the server keeps every account's data.
const LOCALKEYS=['bt-fav','bt-places','bt-home','bt-jsaved','bt-myplaces','bt-recents','bt-alertplans','bt-outcomes','bt-lastj','bt-loc'];
function clearLocalData(){
  for(const k of LOCALKEYS){try{localStorage.removeItem(k)}catch(e){}}
  favs=[];places={};savedJ=[];myPlaces=[];recents=[];keptPlans=[];manualLoc=null;
}
function claimLocalData(s){
  let ow='';try{ow=localStorage.getItem('bt-owner')||''}catch(e){}
  if(ow&&ow!==s.uid)clearLocalData();            // another account's copy
  else if(!ow&&!s.owner)clearLocalData();        // untagged: it can only be the first account's
  try{localStorage.setItem('bt-owner',s.uid)}catch(e){}
}
// Device settings (look, clock, pace, map style, start page, text size, read messages) are kept on the account too, so a new device starts with them.
// Any change to one of these keys in this browser is sent to the server a moment later; at start the server's copy is applied (reload once if it differs).
const PREFKEYS=['bt-theme','bt-style','bt-pace','bt-clock','bt-start','bt-text','bt-pinshw','bt-awake','bt-read','bt-autoupd','jstart','bt-shmode','bt-backup-last','bt-backup-snooze'];   // jstart: the Start from stop you chose, so every device plans from it
let prefApplying=false,prefTimer=null;
const prefsLocal=()=>{const o={};for(const k of PREFKEYS){try{const v=localStorage.getItem(k);if(v!=null)o[k]=v}catch(e){}}return o};
function prefsPush(){clearTimeout(prefTimer);prefTimer=setTimeout(()=>{if(!API||!srv.me||window.DEMO)return;api('PUT','/prefs',prefsLocal(),true).catch(e=>logErr('settings save',(e&&e.message)||e))},1500)}
{const st=Storage.prototype,set=st.setItem,rem=st.removeItem;
 st.setItem=function(k,v){const r=set.call(this,k,v);if(this===window.localStorage&&!prefApplying&&PREFKEYS.includes(k))prefsPush();return r};
 st.removeItem=function(k){const r=rem.call(this,k);if(this===window.localStorage&&!prefApplying&&PREFKEYS.includes(k))prefsPush();return r}}
function applyPrefs(s){   // true when the page is reloading to show the server's settings
  const sp=s.prefs||{},loc=prefsLocal();let diff=false,missing=false;
  prefApplying=true;
  for(const k of PREFKEYS){
    let v=sp[k];const cur=loc[k];
    if(k==='bt-read'&&v!=null&&cur!=null&&v!==cur){try{v=JSON.stringify([...new Set([...JSON.parse(v),...JSON.parse(cur)])].slice(-500));if(v!==sp[k])missing=true}catch(e){}}   // read messages: both lists together
    if(v!=null&&v!==cur){try{localStorage.setItem(k,v);diff=true}catch(e){}}
    else if(v==null&&cur!=null)missing=true;
  }
  prefApplying=false;
  if(Object.keys(sp).length){try{localStorage.setItem('bt-devset','1')}catch(e){}}   // a device that gets the account's settings does not need its own look-and-clock guide
  if(missing)prefsPush();
  let again=false;try{again=sessionStorage.getItem('bt-prefreload')==='1'}catch(e){}
  if(diff&&!again){try{sessionStorage.setItem('bt-prefreload','1')}catch(e){}location.reload();return true}
  try{sessionStorage.removeItem('bt-prefreload')}catch(e){}
  return false;
}
// Log out: send the latest settings, end the session, then wipe this browser's copy (saved stops, places, trips, settings) so the next person on it sees none of it.
const CLEARKEYS=[...LOCALKEYS,...PREFKEYS,'bt-owner','bt-view','bt-jwhen'];
async function signOut(){
  try{if(!window.DEMO&&srv.me){clearTimeout(prefTimer);await api('PUT','/prefs',prefsLocal(),true)}}catch(e){logErr('settings save at sign-out',e&&e.message||e)}
  try{await api('POST','/auth/logout',{})}catch(e){logErr('sign-out',e&&e.message||e)}
  prefApplying=true;const rm=(window.__lsRaw&&window.__lsRaw.remove)||Storage.prototype.removeItem;
  for(const k of CLEARKEYS){try{rm.call(localStorage,k)}catch(e){}}
  location.reload();
}
function demoIsolate(){
  if(window.DEMO)return;window.DEMO=true;
  const keys=['bt-fav','bt-places','bt-home','bt-jsaved','bt-myplaces','bt-recents','bt-alertplans','bt-outcomes','bt-lastj','bt-loc'];
  const st=Storage.prototype,set=st.setItem,rem=st.removeItem,get=st.getItem;
  window.__lsRaw={remove:rem};
  st.setItem=function(k,v){if(this===window.localStorage&&keys.includes(k))return;return set.call(this,k,v)};
  st.removeItem=function(k){if(this===window.localStorage&&keys.includes(k))return;return rem.call(this,k)};
  st.getItem=function(k){if(this===window.localStorage&&keys.includes(k))return null;return get.call(this,k)};
  favs=[];places={};savedJ=[];myPlaces=[];recents=[];keptPlans=[];manualLoc=null;
}
function applySrv(s,first){
  if(s&&s.demo)demoIsolate();
  else if(first&&s&&s.uid){claimLocalData(s);if(applyPrefs(s))return}
  srv.alerts=s.alerts||[];srv.commutes=s.commutes||[];srv.notify=!!s.notify;srv.cfg=s.cfg||{};
  adoptJ(s.journeys,first);
  if(first){
    if((s.favs||[]).length){favs=s.favs;try{localStorage.setItem('bt-fav',JSON.stringify(favs))}catch(e){}}
    else if(favs.length)api('PUT','/favs',favs).catch(e=>logErr('saved stops save',(e&&e.message)||e));
    if(s.places&&Object.keys(s.places).length){places=s.places;try{localStorage.setItem('bt-places',JSON.stringify(places))}catch(e){}}
    else if(Object.keys(places).length)api('PUT','/places',places).catch(e=>logErr('places save',(e&&e.message)||e));
  }
  drawChips();drawAlerts();
}
const authDone=()=>document.documentElement.classList.remove('authwait');   // the page stays hidden until we know whether to show the sign-in screen
const whoP=api('GET','/auth/status',undefined,true);   // asked at the same time as the state, not after it: one less wait on every start
whoP.catch(()=>{});api('GET','/state').then(s=>{authDone();document.documentElement.classList.remove('starting');try{sessionStorage.removeItem('bt-wait')}catch(e){}API=true;whoP.then(j=>{srv.me=j.user||null;srv.image=j.image||'';srv.update=j.update||null;drawChips();if(srv.me&&typeof wizardMaybe==='function')wizardMaybe();setTimeout(()=>{if(typeof trainAgeMaybe==='function')trainAgeMaybe()},2500)}).catch(()=>{});applySrv(s,true);setTimeout(()=>openPendingId(),700);loadDis();loadInbox();notesSync()}).catch(()=>{if(loginUp)return;const h=document.documentElement;if(!h.classList.contains('starting')){authDone();return}
  // The server is not answering (a redeploy, a restart): wait on the Starting up screen and ask again, rather than showing the old signed-out layout.
  const off=navigator.onLine===false,t=off?0:setTimeout(()=>{if(!h.classList.contains('stwait'))location.reload()},4000),b=document.getElementById('stuse'),rt=document.getElementById('stretry'),mg=document.getElementById('stmsg');let t0=0;
  try{t0=+sessionStorage.getItem('bt-wait')||0;if(!t0){t0=Date.now();sessionStorage.setItem('bt-wait',String(t0))}}catch(e){t0=Date.now()}   // survives the reloads, so the button appears after 60 s in total
  const openSaved=()=>{clearTimeout(t);try{sessionStorage.removeItem('bt-wait')}catch(e){}h.classList.remove('starting');authDone()};
  if(b){b.onclick=openSaved;if(off)b.hidden=false;else setTimeout(()=>{b.hidden=false},Math.max(0,60000-(Date.now()-t0)))}   // no signal at all: let the saved timetable open
  if(off){   // the phone says it has no connection: say so at once instead of waiting on a server that cannot answer, and come back by itself when it is online
    {const d=document.querySelector('#startup .stdots');if(d)d.hidden=true}
    if(mg){mg.textContent='No connection. You can open the saved copy, or it will start by itself when you are back online.';mg.hidden=false}
    if(rt){rt.hidden=false;rt.onclick=()=>location.reload()}
    addEventListener('online',()=>location.reload(),{once:true});
  }
});
setInterval(()=>{if(API)loadDis()},300000);
setInterval(()=>{if(API&&(srv.alerts.length||!document.getElementById('alerts').hidden))api('GET','/state').then(s=>applySrv(s,false)).catch(()=>{})},20000);
// New version prompt: when the page file on the server changes, offer a reload (never reloads by itself).
let pageTag='';
const pageTagNow=async()=>{try{const r=await fetch('sw.js',{cache:'no-store'});if(!r.ok)return '';const m=/CACHE\s*=\s*'([^']*)'/.exec(await r.text());return m?m[1]:''}catch(e){return ''}};   // one small request: every change to the site bumps the version name in sw.js, so a new name means a new version is ready (this used to be 30 HEAD requests, one per file, at every start, every 5 minutes and every time the app came back on screen)
const updbar=document.createElement('div');updbar.id='updbar';updbar.hidden=true;updbar.innerHTML='<span>A new version is ready</span><button>Reload</button><button class="x" aria-label="Dismiss">✕</button>';document.body.append(updbar);
updbar.children[1].onclick=()=>location.reload();updbar.children[2].onclick=()=>{updbar.hidden=true};
// Optional (Preferences > Update automatically): reload by itself when a new version is ready and you are not in the middle of anything.
let lastTouch=Date.now();for(const ev of ['pointerdown','keydown','touchstart','wheel'])addEventListener(ev,()=>{lastTouch=Date.now()},{passive:true,capture:true});
const idleNow=()=>{try{const a=document.activeElement;return document.visibilityState==='visible'&&Date.now()-lastTouch>10000&&!pageOpen&&jnav.hidden&&!document.querySelector('.tcard.wiz,#tour:not([hidden])')&&!(a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))}catch(e){return false}};
let autoT=null;
function showUpd(){
  updbar.hidden=false;
  let on=false;try{on=localStorage.getItem('bt-autoupd')==='1'}catch(e){}
  if(!on||autoT)return;
  autoT=setInterval(()=>{if(updbar.hidden){clearInterval(autoT);autoT=null;return}if(idleNow()){clearInterval(autoT);location.reload()}},4000);
}
try{navigator.serviceWorker&&navigator.serviceWorker.addEventListener('message',e=>{if(e.data&&e.data.type==='shell-updated')showUpd()})}catch(e){}   // the service worker opens from its saved copy, refreshes in the background and says when a file changed
pageTagNow().then(t=>{pageTag=t});
async function checkUpdate(){if(!pageTag||!updbar.hidden)return;const t=await pageTagNow();if(t&&t!==pageTag)showUpd()}
setInterval(checkUpdate,300000);document.addEventListener('visibilitychange',()=>{if(!document.hidden){checkUpdate();if(API)api('GET','/state').then(s=>adoptJ(s.journeys,false)).catch(()=>{})}});
// Remember the view on this device and keep the address bar a shareable link.
let persistTimer=null;
function persist(){clearTimeout(persistTimer);persistTimer=setTimeout(persistNow,600)}
function persistNow(){
  const c=map.getCenter(),z=map.getZoom();let r=lineBox.value.trim();if(!r.split(/[\s,]+/).every(t=>/^[A-Za-z0-9]{1,5}$/.test(t)))r='';
  if(!freshStart){try{localStorage.setItem('bt-view',JSON.stringify({z,lat:+c.lat.toFixed(5),lon:+c.lng.toFixed(5)}))}catch(e){}}   // a first visit that has not moved the map saves nothing, so the downloaded area can still set the start
  // The address bar no longer holds the map position (a link shared by accident would give your area away); only a route filter stays. "Copy link to this view" builds a full link on purpose.
  try{history.replaceState(null,'',location.pathname+location.search+(r?'#route='+encodeURIComponent(r):''))}catch(e){}
}
map.on('moveend',persist);lineBox.addEventListener('input',persist);
// First visit, map not touched yet: start in the middle of the downloaded timetable area instead of the built-in default (Huddersfield).
let areaMoving=false;
map.on('dragstart zoomstart',()=>{if(!areaMoving)freshStart=false});
function areaStart(j){
  if(!freshStart||!j||!Array.isArray(j.centre))return;
  const la=+j.centre[0],lo=+j.centre[1];if(!okView({z:C.ZOOM,lat:la,lon:lo}))return;
  freshStart=false;areaMoving=true;map.setView([la,lo],C.ZOOM,{animate:false});areaMoving=false;persistNow();
}
// The copy-link button now lives in the map style menu (one fewer button on the side bar).
async function copyViewLink(){
  persistNow();
  const c=map.getCenter(),r=lineBox.value.trim(),ok=r.split(/[\s,]+/).every(t=>/^[A-Za-z0-9]{1,5}$/.test(t));
  const link=location.origin+location.pathname+location.search+'#map='+map.getZoom()+'/'+c.lat.toFixed(5)+'/'+c.lng.toFixed(5)+(r&&ok?'&route='+encodeURIComponent(r):'');
  try{await navigator.clipboard.writeText(link);say('Link to this view copied (it includes the map position)')}
  catch(e){say('Could not copy the link')}
}
{const old=document.getElementById('share');if(old)old.remove()}
// "My location": one-shot (no continuous tracking, saves battery). Needs HTTPS, which Pangolin provides.
let meDot=null,meAcc=null,meLL=null,meA=0,liveT=0,meCls='';
const meMode=()=>manualLoc?'set':(Date.now()-liveT<90000?'live':'fix');
// A place you set yourself (for laptops, where the browser's guess can be miles out). Used instead of the device location until you switch back.
var manualLoc=null;try{manualLoc=JSON.parse(localStorage.getItem('bt-loc')||'null')}catch(e){}
// A spot picked on the map goes back to the device location after 4 hours (a picked spot saved by an older version has no time and is dropped). A place you searched for stays until you reset it.
const PICK_NAME='Picked on the map',PICK_MS=4*3600*1000;
const pickExpired=()=>!!(manualLoc&&manualLoc.name===PICK_NAME&&!(manualLoc.t&&Date.now()-manualLoc.t<PICK_MS));
if(pickExpired()){manualLoc=null;try{localStorage.removeItem('bt-loc')}catch(e){}}
const spotbar=document.createElement('div');spotbar.id='spotbar';spotbar.hidden=true;spotbar.innerHTML='<span>Using a spot you picked</span><button class="go">Use my location</button>';document.body.append(spotbar);
const drawSpotbar=()=>{spotbar.hidden=!(manualLoc&&manualLoc.name===PICK_NAME)};drawSpotbar();
const locbar=document.createElement('div');locbar.id='locbar';locbar.hidden=true;locbar.innerHTML='<span></span><button class="go">Set it yourself</button><button class="x" aria-label="Dismiss">✕</button>';document.body.append(locbar);
locbar.querySelector('.go').onclick=()=>{locbar.hidden=true;openPage('where')};locbar.querySelector('.x').onclick=()=>{locbar.hidden=true};
function showMe(ll,acc){
  meLL=ll;meA=acc;meCls=meMode();
  if(meDot)map.removeLayer(meDot);if(meAcc)map.removeLayer(meAcc);meAcc=null;
  if(acc){const poor=acc>200;meAcc=L.circle(ll,{radius:Math.min(acc,1500),weight:1,color:'#00a5c0',dashArray:poor?'4 6':null,fillColor:'#00c8e6',fillOpacity:poor?.04:.12,opacity:poor?.5:1,interactive:false}).addTo(map)}
  // A marker (not a circle) so it sits above route lines, with a white ring, dark edge and a slow pulse so a blue route cannot hide it.
  meDot=L.marker(ll,{icon:L.divIcon({className:'medot '+meCls,html:'<i></i>',iconSize:[26,26],iconAnchor:[13,13]}),interactive:false,keyboard:false,zIndexOffset:1000}).addTo(map);
}
function setMyPlace(lat,lon,name,stay,quiet){   // quiet: put back on load, not a new choice (keeps the time it was picked, and says nothing)
  const t=quiet&&manualLoc&&manualLoc.t?manualLoc.t:Date.now();
  manualLoc={lat,lon,name:String(name||'My chosen place').slice(0,60),t};try{localStorage.setItem('bt-loc',JSON.stringify(manualLoc))}catch(e){}
  lastMe=L.latLng(lat,lon);showMe(lastMe,0);locbar.hidden=true;drawSpotbar();if(!quiet)closePage();
  if(!stay)map.setView([lat,lon],16,{animate:false});if(!quiet)say('Location set to '+manualLoc.name);if(!near.hidden)nearTick();
}
// Keeps the blue dot and "Here" (weather, nearby stops) up to date by itself once location is allowed. Only runs while the app is on screen, to save battery.
let autoWatch=null,autoLast=0;
function startAutoWatch(){
  if(autoWatch!==null||manualLoc||document.hidden||!navigator.geolocation)return;
  autoWatch=navigator.geolocation.watchPosition(p=>{if(manualLoc)return;const t=Date.now();liveT=t;if(t-autoLast<4000)return;autoLast=t;lastMe=L.latLng(p.coords.latitude,p.coords.longitude);showMe(lastMe,p.coords.accuracy);if(!near.hidden)nearTick()},()=>{},{enableHighAccuracy:false,maximumAge:15000,timeout:30000});
}
setInterval(()=>{if(meLL&&meMode()!==meCls)showMe(meLL,meA)},15000);
function stopAutoWatch(){if(autoWatch!==null){try{navigator.geolocation.clearWatch(autoWatch)}catch(e){}autoWatch=null}}
function maybeAutoWatch(){if(manualLoc||!navigator.geolocation)return;if(/BTCode\/\d+/.test(navigator.userAgent)){startAutoWatch();return}   // the Android app's browser often reports location as "prompt" even when the app has it: the setup guide already asked, so just watch
  if(navigator.permissions)navigator.permissions.query({name:'geolocation'}).then(r=>{if(r.state==='granted')startAutoWatch()}).catch(()=>{});}
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopAutoWatch();else maybeAutoWatch()});
maybeAutoWatch();
if(typeof trainBoot==='function')trainBoot();   // rail stations (trains.js)
if(typeof obBoot==='function')obBoot();   // "Are you on this bus?" (onbus.js)
function useDevicePlace(){manualLoc=null;try{localStorage.removeItem('bt-loc')}catch(e){}lastMe=null;drawSpotbar();closePage();locate();maybeAutoWatch()}
spotbar.querySelector('.go').onclick=()=>{useDevicePlace();say('Using your device location again')};
setInterval(()=>{drawSpotbar();if(pickExpired()){useDevicePlace();say('Your picked spot ended after 4 hours: using your device location')}},60000);

function drawWherePage(){
  const d=document.getElementById('pwhere');d.innerHTML='';
  hero(d,'📍','My location','If your browser puts you in the wrong place (common on laptops), set where you are yourself.','t-green');
  const cur=document.createElement('div');cur.className='jnote';cur.textContent=manualLoc?'Set by you: '+manualLoc.name:'Using your device location.';d.append(cur);
  const inp=document.createElement('input');inp.className='jin';inp.placeholder='Place, street or postcode';inp.setAttribute('aria-label','Place, street or postcode');inp.autocomplete='off';inp.enterKeyHint='search';d.append(inp);
  const sg=document.createElement('div');sg.className='jsg';d.append(sg);
  let seq=0;inp.oninput=()=>{
    const q=inp.value.trim(),my=++seq;sg.innerHTML='';clearTimeout(inp._t);if(q.length<3)return;
    inp._t=setTimeout(async()=>{
      try{
        const ps=await placeSearch(q,inp._go);inp._go=false;if(my!==seq)return;
        if(ps===null){sg.append(placeHint(q,()=>{inp._go=true;inp.oninput()}));return}
        for(const p of ps.slice(0,5)){const b=document.createElement('button');b.className='jit';b.innerHTML='<span>📍</span><b></b><small></small>';b.children[1].textContent=p.name;b.children[2].textContent=p.sub||'';b.onclick=()=>setMyPlace(p.lat,p.lon,p.name);sg.append(b)}
        if(!ps.length){const e=document.createElement('div');e.className='bnone';e.textContent='Nothing found. Try a postcode or a street.';sg.append(e)}
      }catch(e){if(my===seq){const x=document.createElement('div');x.className='bnone';x.textContent='Place search is unavailable. You can still pick on the map.';sg.append(x)}}
    },450);
  };
  const row=document.createElement('div');row.className='jtools';
  mapBtn(row,'Pick on map',()=>startPick('me'),'jtool');
  if(manualLoc)pbtn(row,'📡 Use my device location again',useDevicePlace,'jtool');
  d.append(row);
}
const locate=()=>{if(manualLoc){setMyPlace(manualLoc.lat,manualLoc.lon,manualLoc.name,false,true);return}status.textContent='Finding you…';map.locate({setView:true,maxZoom:wide()?18:16,enableHighAccuracy:true,timeout:15000})};
// The GPS button is also how you leave a place you set by hand: it goes back to the real device location.
document.getElementById('loc').onclick=()=>{if(manualLoc){manualLoc=null;try{localStorage.removeItem('bt-loc')}catch(e){}lastMe=null;liveT=0;say('Using your device location again');drawSpotbar();maybeAutoWatch()}locate()};
// The Home-and-Work-only choice for saved pins now lives in the Layers panel (pois.js, poiDraw).
// Once you have allowed location, open on you (unless the page was opened from a shared link).
if(!fromLink&&C.START_ON_ME!==false&&/BTCode\/\d+/.test(navigator.userAgent))locate();   // the Android app's browser reports location as "prompt" even when the app has it, so go straight to finding you
else if(!fromLink&&C.START_ON_ME!==false&&navigator.permissions)navigator.permissions.query({name:'geolocation'}).then(r=>{if(r.state==='granted')locate()}).catch(()=>{});
map.on('locationfound',e=>{
  showMe(e.latlng,e.accuracy);
  if(e.accuracy>1500){locbar.firstChild.textContent=`Location looks rough (±${(e.accuracy/1000).toFixed(e.accuracy>9500?0:1)} km)`;locbar.hidden=false}else locbar.hidden=true;
});
map.on('locationerror',e=>{say('Location unavailable: '+e.message);locbar.firstChild.textContent="Couldn't find you.";locbar.hidden=false});
if(manualLoc&&!fromLink)setTimeout(()=>locate(),0);
{const rp=new URLSearchParams(location.hash.slice(1));if(rp.get('repeat')||rp.get('trip')){try{sessionStorage.setItem('bt-openid',JSON.stringify({repeat:rp.get('repeat'),trip:rp.get('trip'),route:rp.get('route')}))}catch(e){}setTimeout(()=>openPendingId(),6000)}else if(rp.get('route')&&(rp.get('follow')||rp.get('plan')))setTimeout(()=>reopenKeptPlan(rp.get('route')),900);if(rp.get('open'))setTimeout(openFromHash,600)}
// A Leave by link (#trip=ID or #repeat=ID) is kept in sessionStorage because the address is cleaned and the page can reload at start. It runs once the saved trips and repeats have come from the server (a trip made on another device is not in this one's copy before that), or after 6 s on the local copy.
function openPendingId(){
  let o=null;try{o=JSON.parse(sessionStorage.getItem('bt-openid')||'null')}catch(e){}
  if(!o)return;
  try{sessionStorage.removeItem('bt-openid')}catch(e){}
  if(o.trip)openTripById(o.trip);else if(o.repeat)openRepeatAndStart(o.repeat,o.route);
}
// Home-screen shortcuts (long-press the app icon) open a page through #open=plan|near|saved|alerts. The word is removed from the address afterwards so a reload does not open it again.
function openFromHash(){
  const p=new URLSearchParams(location.hash.slice(1)),k=p.get('open');if(!k)return;
  p.delete('open');try{history.replaceState(null,'',location.pathname+location.search+(p.toString()?'#'+p.toString():''))}catch(e){}
  if(k==='share'){window.jShare=p.get('text')||'';p.delete('text');try{history.replaceState(null,'',location.pathname+location.search+(p.toString()?'#'+p.toString():''))}catch(e){}openPage('journey');return}
  if(k==='plan')openPage('journey');else if(k==='near')toggleNear();else if(k==='saved')openPage(savedTab);else if(k==='alerts')openPage('alerts');
}
// ---- First-run tour: short cards, shown once per device and replayable from the menu ----
const TOUR=[
  ['🚌','Welcome','Live buses, stop boards and a journey planner for wherever you have downloaded map data. A few quick cards will show you around. You can skip now and take the tour again any time from the menu.'],
  [MAPICO(34),'The map',['Tap a <b>bus</b> to see its route and how late it is.','Tap a <b>stop</b> (zoom in first) for its board of live and scheduled times.','Type a route number such as 328 in the search box to see only that route.','<b>Follow</b> a bus to keep the map centred on it.']],
  ['📍','Near me and stop boards',['Tap <b>Near me</b> for the closest stops and their next buses.','On a stop board, <b>live</b> means the bus is being tracked; <b>scheduled</b> is the timetable time.','<b>Rest of today</b> and <b>Tomorrow</b> show later buses.']],
  ['🧭','Plan a journey',['Choose where from and where to, then leave now, later or arrive by a time.','You get the best ways to get there, with walking and changes.','<b>⚙ Options</b> changes the walk limit, pace and change wait. <b>✕ Clear plan</b> starts again.']],
  ['⭐','Saved places',['Press and hold the map to pin a place, or tap ⭐ Save on a stop.','<b>Saved</b> has four tabs: Places, Bus routes, Repeats (journeys you do often) and One-off trips.','The pin button on the map switches between all your saved places and only Home and Work.']],
  ['🔔','Save and alerts',['Save a journey as a <b>Repeat</b>, then set daily alerts from it.','<b>Remind</b> tells you 3 minutes before the bus. <b>Leave alert</b> tells you when to set off. <b>Get off alert</b> tells you before your stop.','Alerts reach you with the page closed only if Gotify is set up. Otherwise keep the page open, even in the background.']],
  ['📝','Beta notes',['Something looks wrong? Tap <b>⚑ Report wrong time</b> on a plan option or stop board.','Notes and photos are kept on the server with a BT number, so your phone and laptop share one list.','Open them from <b>📝 Beta notes</b> on the bottom line of the menu.']],
  ['🧩','Map data and help',['Open <b>More › Settings › Map data</b> to download your area. It updates itself each night.','If a bar says a new version is ready, tap Reload.','Tap a small <b>i</b> for a quick explanation, and see the <b>📖 Manual</b> for everything.']]
];
let tourI=0;
function startTour(i){
  tourI=i||0;let t=document.getElementById('tour');
  if(!t){t=document.createElement('div');t.id='tour';t.setAttribute('role','dialog');t.setAttribute('aria-modal','true');t.setAttribute('aria-label','Tour of the bus tracker');document.body.append(t)}
  t.hidden=false;drawTour();
}
function endTour(){const t=document.getElementById('tour');if(t)t.hidden=true;try{localStorage.setItem('bt-tour','1')}catch(e){}}
function drawTour(){
  const t=document.getElementById('tour');t.innerHTML='';
  const [ic,ti,body]=TOUR[tourI],c=document.createElement('div');c.className='tcard';
  const a=document.createElement('div');a.className='tic';if(String(ic).startsWith('<svg'))a.innerHTML=ic;else a.textContent=ic;const h=document.createElement('h2');h.textContent=ti;c.append(a,h);
  if(Array.isArray(body)){const ul=document.createElement('ul');for(const x of body){const li=document.createElement('li');li.innerHTML=x;ul.append(li)}c.append(ul)}
  else{const p=document.createElement('p');p.textContent=body;c.append(p)}
  const dots=document.createElement('div');dots.className='tdots';TOUR.forEach((_,k)=>{const d=document.createElement('i');if(k===tourI)d.className='on';dots.append(d)});c.append(dots);
  const bt=document.createElement('div');bt.className='tbtns';
  const sk=document.createElement('button');sk.className='tskip';sk.textContent=tourI===TOUR.length-1?'':'Skip';sk.onclick=endTour;if(tourI===TOUR.length-1)sk.style.visibility='hidden';
  const bk=document.createElement('button');bk.className='tback';bk.textContent='Back';bk.onclick=()=>{tourI--;drawTour()};if(!tourI)bk.style.visibility='hidden';
  const nx=document.createElement('button');nx.className='tnext';nx.textContent=tourI===TOUR.length-1?'Done':'Next';nx.onclick=()=>{if(tourI===TOUR.length-1)endTour();else{tourI++;drawTour()}};
  bt.append(sk,bk,nx);c.append(bt);t.append(c);
}
{let seen=false;try{seen=localStorage.getItem('bt-tour')==='1'}catch(e){seen=true}
 if(!seen&&!fromLink)setTimeout(()=>{if(srv.me&&srv.me.setup&&!srv.me.setup.done)return;if(!document.getElementById('tour')||document.getElementById('tour').hidden)startTour()},1500)}
persistNow();load(true);loadStops();setInterval(load,C.REFRESH_SECONDS*1000);
