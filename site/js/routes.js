// ---- Route search helpers: clear button, search everywhere, saved routes, routes near here ----
const clr=document.getElementById('clr'),fav=document.getElementById('fav'),chips=document.getElementById('chips'),near=document.getElementById('near');
let favs=[];try{favs=JSON.parse(localStorage.getItem('bt-fav')||'[]').filter(x=>typeof x==='string')}catch(e){}
const saveFavs=()=>{try{localStorage.setItem('bt-fav',JSON.stringify(favs))}catch(e){}if(API)api('PUT','/favs',favs).catch(()=>{})};
// Saved places (home and work stops), kept on this device and synced to the server when it is there.
let places={};try{places=JSON.parse(localStorage.getItem('bt-places')||'null')||{};const old=localStorage.getItem('bt-home');if(old&&!places.home)places.home=old}catch(e){places={}}
function savePlaces(){try{localStorage.setItem('bt-places',JSON.stringify(places))}catch(e){}if(API)api('PUT','/places',places).catch(()=>{})}
// Morning: you leave home, so show the home stop. Afternoon: you are at work, so show the work stop.
const commuteKind=()=>new Date().getHours()<13?'home':'work';
// Text in the search box is a route filter (25, x63, 328 25) unless it looks like a place, which then offers a place search instead.
const isRouteTok=r=>{if(/^[a-z]{0,2}\d{1,3}[a-z]?$/i.test(r))return true;try{return byRoute.has(r)}catch(e){return false}};
function isPlaceText(q){const t=parseF(q);if(/^[a-z]{1,2}\d[a-z\d]?\s+\d[a-z]{0,2}$/i.test(String(q).trim()))return true;return String(q).trim().length>=3&&t.length>0&&!t.every(isRouteTok)}
const routeText=()=>isPlaceText(lineBox.value)?[]:parseF(lineBox.value);
const norm=()=>routeText().join(' ');
// Your account: a round avatar at the right end of the top bar. Tap it for My settings, Change photo and Log out.
const avatarBtn=document.getElementById('avatar');let avatarMenu=null,avatarFile=null;
function paintAvatar(el,me,px){el.textContent='';if(me&&me.photo){const i=document.createElement('img');i.src=me.photo;i.alt='';i.width=i.height=px;el.append(i)}else el.textContent=((me&&me.name)||'?').trim().charAt(0).toUpperCase()}
function closeAvatarMenu(){if(avatarMenu){avatarMenu.remove();avatarMenu=null}}
function photoFromFile(f){return new Promise((ok,bad)=>{const u=URL.createObjectURL(f),im=new Image();im.onload=()=>{try{const c=document.createElement('canvas');c.width=c.height=128;const m=Math.min(im.width,im.height),x=(im.width-m)/2,y=(im.height-m)/2,g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,128,128);g.drawImage(im,x,y,m,m,0,0,128,128);URL.revokeObjectURL(u);ok(c.toDataURL('image/jpeg',0.8))}catch(e){bad(e)}};im.onerror=()=>{URL.revokeObjectURL(u);bad(new Error('That file is not a picture'))};im.src=u})}
async function savePhoto(data){try{const r=await api('POST','/auth/photo',{photo:data});if(srv.me)srv.me.photo=r.photo||'';drawAvatar();toastMsg(data?'Photo changed':'Photo removed')}catch(e){toastMsg('Could not save the photo: '+String((e&&(e.detail||e.message))||e))}}
function changePhoto(done){   // opens the phone's picker; the chosen picture is shrunk, saved on the account and the avatar redrawn
  if(!avatarFile){avatarFile=document.createElement('input');avatarFile.type='file';avatarFile.accept='image/*';avatarFile.hidden=true;document.body.append(avatarFile)}
  avatarFile.onchange=async()=>{const f=avatarFile.files&&avatarFile.files[0];avatarFile.value='';if(!f)return;try{await savePhoto(await photoFromFile(f))}catch(e){toastMsg(String(e&&e.message||e))}if(done)done()};
  avatarFile.click()}
function removePhoto(done){savePhoto('').then(()=>{if(done)done()})}
function drawAvatar(){
  if(!avatarBtn)return;const me=API&&srv.me;avatarBtn.hidden=!me;document.documentElement.classList.toggle('acct',!!me);document.documentElement.classList.toggle('out',!!API&&!me);if(!me){closeAvatarMenu();return}
  paintAvatar(avatarBtn,me,38);avatarBtn.classList.toggle('pend',!!(me.admin&&adminPend));
}
if(avatarBtn)avatarBtn.onclick=e=>{
  e.stopPropagation();if(menuOpen){menuOpen=false;drawChips()}   // the More menu closes when you open the picture menu
  if(pageOpen==='settings'||pageOpen==='admin'){pageFromMenu=false;pageFromAvatar=false;near.hidden=true;closePage();drawChips()}   // tapping the picture closes My account, My settings or Admin
  if(avatarMenu){closeAvatarMenu();return}const me=srv.me;if(!me)return;
  const m=document.createElement('div');m.id='amenu';
  const hd=document.createElement('div');hd.className='amhd';const pic=document.createElement('span');pic.className='amav';paintAvatar(pic,me,40);const nm=document.createElement('span');const b=document.createElement('b');b.textContent=me.name;const sm=document.createElement('small');sm.textContent=me.owner?'Owner':me.admin?'Admin':'Standard account';nm.append(b,document.createElement('br'),sm);hd.append(pic,nm);
  // Theme and log out live beside the name: a pill that cycles Auto, Light, Dark plus a log out icon on phones; the three-way switch and a Log out button on wide screens.
  {const MODES=[['auto','🌓','Auto'],['light','☀️','Light'],['dark','🌙','Dark']],cur=()=>MODES.find(x=>x[0]===(typeof themePref==='string'?themePref:'auto'))||MODES[0];
   const OUT='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>';
   const mkOut=(txt)=>{const x=document.createElement('button');x.type='button';x.className=txt?'amoutb':'amouti';x.setAttribute('aria-label','Log out');x.innerHTML=OUT+(txt?'<span>Log out</span>':'');x.onclick=e=>{e.stopPropagation();closeAvatarMenu();signOut()};return x};
   const narrow=document.createElement('span');narrow.className='amnarrow';const pill=document.createElement('button');pill.type='button';pill.className='ampill';
   const wide=document.createElement('span');wide.className='amwide';const seg=document.createElement('span');seg.className='amseg';
   const paint=()=>{const c=cur();pill.textContent=c[1]+' '+c[2];pill.setAttribute('aria-label','Theme: '+c[2]+'. Tap to change');for(const b of seg.children)b.classList.toggle('on',b.dataset.m===c[0])};
   const pick=v=>{setTheme(v);paint()};
   pill.onclick=e=>{e.stopPropagation();const i=MODES.findIndex(x=>x===cur());pick(MODES[(i+1)%3][0])};
   for(const x of MODES){const b=document.createElement('button');b.type='button';b.dataset.m=x[0];b.textContent=x[1];b.setAttribute('aria-label','Theme: '+x[2]);b.title=x[2];b.onclick=e=>{e.stopPropagation();pick(x[0])};seg.append(b)}
   narrow.append(pill,mkOut(false));wide.append(seg,mkOut(true));hd.append(narrow,wide);paint()}
  if(!me.demo){hd.style.cursor='pointer';hd.onclick=()=>{closeAvatarMenu();viaAvatar(()=>toAccount())}}m.append(hd);
  // Everything lives here: travel, alerts, account and help, in groups. Each row is [icon, title, tone, badge, action].
  const sec=t=>{const d=document.createElement('div');d.className='amsec';d.textContent=t;m.append(d)};
  const row=(ic,t,tone,badge,fn,cls)=>{const x=document.createElement('button');x.type='button';x.className='amrow'+(cls?' '+cls:'');
    const i=document.createElement('span');i.className='amic '+(tone||'');i.textContent=ic;const l=document.createElement('span');l.className='amtx';l.textContent=t;x.append(i,l);
    if(badge){const g=document.createElement('span');g.className='ambd';g.textContent=badge;x.append(g)}
    x.onclick=()=>{closeAvatarMenu();viaAvatar(fn)};m.append(x)};
  const off=(ic,t,tone)=>{const x=document.createElement('button');x.type='button';x.className='amrow amoff';x.disabled=true;const i=document.createElement('span');i.className='amic '+(tone||'');i.textContent=ic;const l=document.createElement('span');l.className='amtx';l.textContent=t;const g=document.createElement('small');g.textContent='Not available in the demo';l.append(g);x.append(i,l);m.append(x)};   // the demo user sees every option, greyed out
  const toSettings=()=>{if(window.drawSettingsPage&&drawSettingsPage.reset)drawSettingsPage.reset();openPage('settings')};
  const page=k=>()=>{near.hidden=true;openPage(k)};
  // One list in groups (Get around, My stuff, Settings and tools, Help) with a search box on top that hides the rows that do not match.
  // rw(keywords, ...row arguments): the same as row(), plus extra words the search also looks at.
  const rw=(kw,...a)=>{row(...a);m.lastChild.dataset.kw=kw};
  const toAccount=()=>{if(window.drawSettingsPage&&drawSettingsPage.reset)drawSettingsPage.reset();if(window.drawSettingsPage&&drawSettingsPage.open)drawSettingsPage.open('account');openPage('settings')};   // photo, password and sign out of every device live on this page
  const sbox=document.createElement('div');sbox.className='amsearch';const sin=document.createElement('input');sin.type='search';sin.placeholder='Find a page or setting…';sin.setAttribute('aria-label','Find a page or setting');sin.autocomplete='off';sin.enterKeyHint='go';sbox.append(sin);m.append(sbox);
  const cur=pageOpen&&SAVED_TABS.some(t=>t[0]===pageOpen)?'saved':pageOpen;
  sec('GET AROUND');
  rw('home screen back',  '🗺','Map','t-green','',()=>{pageFromMenu=false;pageFromAvatar=false;near.hidden=true;closePage();drawChips()});
  rw('closest nearest stops location','📍','Near me','t-red','',()=>{if(pageOpen)closePage();toggleNear();drawChips()});
  rw('planner journey route directions leave arrive','🧭','Plan a journey','t-blue','',page('journey'));
  rw('favourites places stops repeats trips','⭐','Saved','t-amber','',()=>{near.hidden=true;openPage(savedTab)});
  if(places.home&&places.work)rw('commute usual home work','🚌',commuteKind()==='home'?'To work':'To home','t-green','',()=>goStop(places[commuteKind()]));
  sec('MY STUFF');
  rw('messages disruptions road works my alerts bell notifications','🔔','Alerts','t-amber',(()=>{try{const n=inboxUnseen().length+disNow().filter(d=>!isRead(dkey(d))).length;return n>9?'9+':n||''}catch(e){return ''}})(),()=>{near.hidden=true;let un=0;try{un=inboxUnseen().length}catch(e){}openPage(un?'messages':'alerts');if(API)loadInbox()});
  if(API)rw('forecast rain temperature','🌦','Weather','t-blue','',page('weather'));
  sec('SETTINGS AND TOOLS');
  if(!me.demo)rw('photo password devices sign out profile','👤','My account','t-blue','',toAccount);
  rw('notifications theme dark clock walking pace backup alerts quiet hours gotify ntfy','⚙️','Settings','t-purple','',toSettings);
  // Map data, Status, Beta notes and Set-up guide are admin tools: they live only on the Admin page (the keywords here let search find them and open Admin).
  if(me.admin&&!me.demo)rw('map data timetable areas download regions status health server logs beta notes reports feedback set-up guide wizard people users keys sign-ups','🔑','Admin','t-purple',adminPend||'',()=>{if(window.drawSettingsPage&&drawSettingsPage.reset)drawSettingsPage.reset();openPage('admin')});
  if(me.demo){const n=document.createElement('div');n.className='amdemo';n.textContent='You are in the demo. What you save is shared and wiped every 24 hours. Only the look, clock and walking pace settings are open.';m.append(n)}
  sec('HELP');
  rw('how it works guide','📖','Manual','t-amber','',()=>{location.href='manual.html'});
  rw('tutorial walkthrough','🎓','Take the tour','t-green','',()=>startTour());
  rw('changes updates release notes','🆕','What’s new','t-blue','',page('whatsnew'));
  if(srv.image){const v=document.createElement('div');v.className='amver';v.textContent='Bus tracker '+srv.image+' ';verRefresh(v);verUpdate(v,srv.update);m.append(v)}   // which image build this is
  const none=document.createElement('div');none.className='amnone';none.textContent='Nothing matches. Try a shorter word.';none.hidden=true;m.insertBefore(none,m.querySelector('.amver')||m.querySelector('.amout'));
  const filt=()=>{const q=sin.value.trim().toLowerCase();let first=null,shown=0,sect=null,sectN=0;
    const endSect=()=>{if(sect)sect.hidden=!!q&&!sectN};
    for(const el of m.querySelectorAll('.amsec,.amrow:not(.amout)')){
      if(el.classList.contains('amsec')){endSect();sect=el;sectN=0;continue}
      const hit=!q||((el.querySelector('.amtx')||el).textContent+' '+(el.dataset.kw||'')).toLowerCase().includes(q);
      el.hidden=!hit;if(hit){sectN++;shown++;if(!first)first=el}}
    endSect();none.hidden=!q||shown>0;m.classList.toggle('amfind',!!q);return first};
  sin.oninput=filt;sin.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();const f=filt();if(f)f.click()}};
  document.body.append(m);avatarMenu=m;if(window.matchMedia('(min-width:820px)').matches)sin.focus();m.classList.toggle('scr',m.scrollHeight>m.clientHeight+1);   // the shadow above Log out only shows when the list scrolls
};
// Any tap or press anywhere else closes the menu. Pointer events in the capture phase, because the map swallows ordinary clicks.
for(const ev of ['pointerdown','touchstart','mousedown'])document.addEventListener(ev,e=>{if(avatarMenu&&!avatarMenu.contains(e.target)&&e.target!==avatarBtn&&!avatarBtn.contains(e.target))closeAvatarMenu()},true);
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeAvatarMenu()});
function setRoute(v){lineBox.value=v;lineBox.dispatchEvent(new Event('input'))}
const menuBtn=document.getElementById('menu');let menuOpen=false;
menuBtn.onclick=()=>{if(!menuOpen&&pageOpen){near.hidden=true;closePage()}menuOpen=!menuOpen;drawChips()};   // an open page sits above the menu on wide screens, so close it first (as More does on the phone)
// Saved stops (home, work, favourites) are marked on the map at every zoom.
const favLayer=L.layerGroup().addTo(map);
function drawFavMarks(){
  try{
    const items=[];
    if(places.home)items.push(['🏠',places.home,'Home']);
    if(places.work)items.push(['💼',places.work,'Work']);
    for(const f of places.stops||[])items.push(['⭐',f.id,f.name]);
    // Only redraw when something changed, so an open stop popup is not closed by an unrelated refresh.
    const sig=JSON.stringify(items)+(TT?1:0);if(sig===drawFavMarks.sig)return;
    if(!items.length){favLayer.clearLayers();drawFavMarks.sig=sig;return}
    if(!TT){loadTT().then(j=>{if(j)drawFavMarks()});return}
    drawFavMarks.sig=sig;favLayer.clearLayers();
    for(const [icon,id,name] of items){
      const si=TT.stops.findIndex(x=>x[0]===id);if(si<0)continue;
      const st=TT.stops[si];
      const html=document.createElement('div');html.className='fm';html.append(icon);const sp=document.createElement('span');sp.textContent=' '+name;html.append(sp);
      const m=L.marker([st[1],st[2]],{icon:L.divIcon({className:'',html:'<div class="fmw">'+html.outerHTML+'</div>',iconSize:null,iconAnchor:[20,20]}),title:'Saved stop '+st[3],alt:'Saved stop '+st[3]}).addTo(favLayer);
      sheetify(m,()=>renderBoard(si,null));
      m.on('popupopen',()=>{openStop={m,si};boardTick()});
      m.on('popupclose',()=>{if(openStop&&openStop.m===m)openStop=null});
    }
  }catch(e){logErr('stop popup',e&&e.message||e)}
}
map.on('zoomend',()=>map.getContainer().classList.toggle('fm-labels',map.getZoom()>=16));
const favStops=()=>places.stops||(places.stops=[]);
// Menu pages: the menu is a plain list; Favourite stops, Saved routes and Alerts each open a full page with a button back to the map.
let API=false,pageOpen=null;
let NOTES=[];try{NOTES=JSON.parse(localStorage.getItem('bnotes')||'[]')}catch(e){}
const notesN=()=>NOTES.length,notesSave=()=>{try{localStorage.setItem('bnotes',JSON.stringify(NOTES))}catch(e){}};
const PAGES={stops:['Saved','pstops'],routes:['Saved','proutes'],alerts:['Alerts','alerts'],messages:['Alerts','pmsg'],data:['Map data','pdata'],journey:['Plan a journey','pjourney'],saved:['Saved','psaved'],trips:['Saved','ptrips'],shifts:['Saved','pshifts'],disruptions:['Alerts','pdis'],whatsnew:["What's new",'pwn'],notes:['Beta notes','pnotes'],where:['My location','pwhere'],status:['Status','pstatus'],history:['Bus history','phistory'],archive:['Data archive','parchive'],settings:['Settings','psettings'],weather:['Weather','pweather'],admin:['Admin','padmin']};
const ICONLAB={'✕':'Remove','✎':'Rename'};
const pbtn=(parent,text,fn,cls)=>{const b=document.createElement('button');b.textContent=text;if(ICONLAB[text]){b.setAttribute('aria-label',ICONLAB[text]);b.title=ICONLAB[text]}if(cls)b.className=cls;b.onclick=fn;parent.append(b);return b};
// The colour map icon from the bottom bar, for buttons, banners and the tour (replaces the 🗺 emoji).
const MAPICO=(n=16)=>`<svg class="mapico" viewBox="0 0 24 24" width="${n}" height="${n}" stroke="#0f766e" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M3 6.5l6-2.5v13.5l-6 2.5z" fill="#7dd49a"/><path d="M9 4l6 2.5V20l-6-2.5z" fill="#35b8a8"/><path d="M15 6.5l6-2.5v13.5l-6 2.5z" fill="#a6e4d6"/><circle cx="15.5" cy="10.5" r="2.6" fill="#e53935" stroke="#fff" stroke-width="1"/></svg>`;
const mapBtn=(parent,text,fn,cls)=>{const b=pbtn(parent,'',fn,cls);b.innerHTML=MAPICO(16);b.append(text);return b};
let menuSrc=false,pageFromMenu=false,pageBackTo=null,pageFromAvatar=false,avSrc=false;   // pageFromAvatar: the page was opened from the picture menu, so Back reopens that menu
const viaAvatar=fn=>{avSrc=true;try{fn()}finally{avSrc=false}};   // pageBackTo: 'settings' or 'admin' when Map data or Status was opened from there, so Back returns there
let adminPend=0,adminPendT=0;   // people waiting for approval, shown on the Admin tile (admins only)
function refreshPend(){if(!API||!srv.me||!srv.me.admin||Date.now()-adminPendT<60000)return;adminPendT=Date.now();api('GET','/users').then(v=>{const n=(v.users||[]).filter(u=>u.pending).length;if(n!==adminPend){adminPend=n;drawChips()}}).catch(()=>{})}
const PAGEHELP={
  stops:['Saved places: stops you starred and places you pinned. Tap one to open it on the map. Unstar a stop to remove it.','map'],
  routes:['Saved bus routes: routes you starred with ☆. Tap one to see only that route on the map and any disruptions.','saved'],
  saved:['Repeats are journeys you do often. A repeat saves the two places and the time, not particular buses, and is planned again on today\'s timetable each time. You can set daily alerts from it.','saved'],
  trips:['One-off trips keep one exact journey with its real buses. They are removed automatically once you have arrived.','saved'],
  alerts:['Alerts are messages about a bus, plus any disruptions on your routes. Daily alerts come from saved repeats. Alerts reach you with the page closed only if a notification route (Gotify, ntfy, Telegram, Pushover or email) is set up.','alerts'],
  data:['Map data is the timetable the planner and stop boards use. Download your area, then it refreshes itself every night.','data'],
  journey:['Plan a journey: pick two places, a day and time, then Find buses. Times are scheduled times, including the walk at each end, and stops within a mile of each place are checked. Results can be sorted and filtered, and you can save one as a repeat or a one-off.','plan'],
  whatsnew:['What\'s new lists recent changes to the tracker, newest first.','tips'],
  notes:['Beta notes are reports and notes about things that look wrong. Each gets a BT number and is kept on the server, so your phone and laptop share one list.','notes'],
  settings:['Each setting is marked: All devices means it is kept on the server and the same on every phone and browser, This device only means it belongs to this one. Notifications sets up Gotify, ntfy, Telegram, Pushover and email and which one goes first. Alerts pauses alerts and sets their timing and loudness, with a default and a reset for each.','tips'],
  status:['Status shows how the app and the server are doing: versions, timetable age, whether the walking router answered, and recent problems. Save it as a report to send me everything at once.','tips'],
  weather:['Weather comes from the server, which asks a free forecast service and keeps the answer for 15 minutes. Search a town or postcode, or tap the round button for where you are. It is a forecast, so it can be wrong.','tips'],
  where:['My location lets you set where you are yourself when the device guesses wrongly, which is common on laptops.','map']
};
function setPageHelp(k){
  const hd=document.getElementById('phead'),t=document.getElementById('ptitle');
  let b=document.getElementById('pinfo'),bx=document.getElementById('pinfobox');
  if(!b){b=document.createElement('button');b.id='pinfo';b.type='button';b.textContent='i';b.setAttribute('aria-label','About this page');t.after(b)}
  if(!bx){bx=document.createElement('div');bx.id='pinfobox';bx.hidden=true;hd.after(bx)}
  const h=PAGEHELP[k];b.hidden=!h;bx.hidden=true;bx.textContent='';
  if(h){bx.append(h[0]);if(h[1]){const a=document.createElement('a');a.href='manual.html#'+h[1];a.target='_blank';a.rel='noopener';a.textContent='Read more in the manual ›';bx.append(document.createElement('br'),a)}}
  b.onclick=()=>{bx.hidden=!bx.hidden};
}
function openPage(k){const prevPage=pageOpen,toDis=k==='disruptions';pageBackTo=((pageOpen==='settings'||pageOpen==='admin')&&(k==='data'||k==='status'||k==='notes'||k==='history'||k==='archive'))?pageOpen:(pageOpen==='history'&&k==='archive')?'history':null;disOnly=toDis;if(toDis)k='alerts';menuOpen=false;if(!pageOpen){pageFromMenu=menuSrc;pageFromAvatar=avSrc}pageOpen=k;if(SAVED_TABS.some(t=>t[0]===k))savedTab=k;document.getElementById('ptitle').textContent=(k==='settings'&&srv.me)?'My settings':PAGES[k][0];setPageHelp(k);renderPage();drawChips();if(toDis)document.getElementById('ptitle').textContent='Disruptions';if(k==='notes')notesSync();if(prevPage!==pageOpen&&!toDis)for(const e of document.querySelectorAll('#page,#pbody,#page>div'))e.scrollTop=0}   // a page starts at its top, so the banner and tabs sit in the same place each time
document.querySelectorAll('#nav button').forEach(b=>b.onclick=()=>{const k=b.dataset.k,wasOpen=menuOpen;menuOpen=false;if(k==='map'){pageFromMenu=false;near.hidden=true;closePage();drawChips();return}if(k==='near'){if(pageOpen)closePage();toggleNear();drawChips();return}if(k==='more'){near.hidden=true;if(pageOpen)closePage();menuOpen=!wasOpen;drawChips();return}near.hidden=true;if(k==='saved')openPage(savedTab);else openPage(k)});
function navMark(){document.querySelectorAll('#nav button').forEach(b=>{const k=b.dataset.k,cur=pageOpen&&SAVED_TABS.some(t=>t[0]===pageOpen)?'saved':pageOpen;b.classList.toggle('on',k==='map'?!pageOpen&&!menuOpen&&near.hidden:k==='more'?!pageOpen&&menuOpen:k==='near'?!pageOpen&&!near.hidden:k===cur)});}
function closePage(){pageOpen=null;dataTimer&&clearTimeout(dataTimer);renderPage()}
function paintBack(){const pb=document.getElementById('pback');if(!pb)return;const up=(pageOpen==='settings'||pageOpen==='admin')&&window.drawSettingsPage&&drawSettingsPage.sub&&drawSettingsPage.sub();   // on a Settings or Admin sub-page Back goes up to the hub
  const lab=up?(pageOpen==='admin'?'Admin':'Settings'):pageBackTo&&(pageOpen==='data'||pageOpen==='status'||pageOpen==='notes'||pageOpen==='history'||pageOpen==='archive')?(pageBackTo==='admin'?'Admin':pageBackTo==='history'?'Bus history':'Settings'):(pageFromMenu||pageFromAvatar)&&pageOpen?'Menu':'Map';
    pb.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>';pb.append(lab);pb.setAttribute('aria-label','Back to '+(lab==='Map'?'the map':lab==='Menu'?'the menu':lab))}
window.paintPageBack=paintBack;
function renderPage(){
  try{syncJMarks()}catch(e){}   // From and To labels on the map only while the Plan page is open or a journey is showing
  document.body.classList.toggle('page-open',!!pageOpen);document.body.classList.toggle('page-wide',pageOpen==='archive'||pageOpen==='history');
  navMark();
  paintBack();
  document.getElementById('page').hidden=!pageOpen;
  document.getElementById('title').setAttribute('aria-level',pageOpen?'2':'1');   // one top heading at a time: the page's own title takes level 1 while a page is open
  for(const k in PAGES)document.getElementById(PAGES[k][1]).hidden=k!==pageOpen;
  if(pageOpen==='stops')drawStopsPage();else if(pageOpen==='routes')drawRoutesPage();else if(pageOpen==='alerts')drawAlerts();else if(pageOpen==='messages')drawMsgPage();else if(pageOpen==='data')drawDataPage();else if(pageOpen==='journey')drawJourney();else if(pageOpen==='saved'||pageOpen==='trips')drawSavedPage();else if(pageOpen==='shifts')drawShiftsPage();else if(pageOpen==='whatsnew')drawWnPage();else if(pageOpen==='notes')drawNotesPage();else if(pageOpen==='where')drawWherePage();else if(pageOpen==='weather'&&window.WX){const wel=document.getElementById('pweather');window.WX.draw(wel);if(!TT)loadTT().then(()=>{if(pageOpen==='weather')window.WX.draw(wel)}).catch(()=>{})}else if(pageOpen==='status')drawStatusPage();else if(pageOpen==='history')drawHistoryPage();else if(pageOpen==='archive')drawArchivePage();else if((pageOpen==='settings'||pageOpen==='admin')&&window.drawSettingsPage){drawSettingsPage.mode=pageOpen;drawSettingsPage()}
}
// Back and close return to the menu when the page was opened from it, otherwise to the map.
function backPage(){if(pageBackTo&&(pageOpen==='data'||pageOpen==='status'||pageOpen==='notes'||pageOpen==='history'||pageOpen==='archive')){const t=pageBackTo;openPage(t);return}const m=pageFromMenu,av=pageFromAvatar;closePage();pageFromMenu=false;pageFromAvatar=false;if(av&&avatarBtn){avatarBtn.click();return}if(m){menuOpen=true;drawChips()}}
document.getElementById('pclose').onclick=backPage;
document.getElementById('pback').onclick=()=>{if((pageOpen==='settings'||pageOpen==='admin')&&window.drawSettingsPage&&drawSettingsPage.up&&drawSettingsPage.up())return;backPage()};   // Back goes up one level inside Settings or Admin first
document.addEventListener('keydown',e=>{
  if(e.key!=='Escape'&&!e.ctrlKey&&!e.metaKey&&!e.altKey){
    const t=e.target;if(!(t&&(/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.isContentEditable))){
      const go={p:()=>openPage('journey'),s:()=>openPage(savedTab),a:()=>openPage('alerts'),n:()=>toggleNear(),m:()=>{if(avatarBtn&&!avatarBtn.hidden){avatarBtn.click();return}if(!menuOpen&&pageOpen){near.hidden=true;closePage()}menuOpen=!menuOpen;drawChips()},'/':()=>lineBox.focus()}[e.key.toLowerCase()];
      if(go){e.preventDefault();go();return}
    }
  }
});
document.addEventListener('keydown',e=>{if(e.key!=='Escape')return;if(pageOpen)backPage();else if(menuOpen){menuOpen=false;drawChips()}else if(sheetOwner)closeSheet()});
// Last departure of the day (from the loaded timetable). from only: any bus that carries on; with to: direct buses to it.
function lastBusFrom(si,to){
  let best=null;
  for(const ti of tripsAt.get(si)||[]){
    const tr=TT.trips[ti],j=tr[5].indexOf(si);
    if(to!=null){if(tr[5].lastIndexOf(to)<=j)continue}else if(j>=tr[5].length-1)continue;
    const ts=tr[6][j];if(!best||ts>best.ts)best={ts,tr};
  }
  return best;
}
function lastBusText(b){return b?`Last ${b.tr[0]} ${b.ts>=86400?'after midnight at ':'at '}${hhmm(b.ts)}`:''}
function pretty(x){return String(x==null?'':x).replace(/_+/g,' ').replace(/\s+/g,' ').trim()}
// Stop codes are only shown when they are a real platform letter or number (A, B2, adj), not a long catalogue number.
function scode(x){const c=x&&x[4];return c&&!/^\d{5,}$/.test(String(c))?' ('+c+')':''}
function tagCol(t){let h=0;for(const ch of String(t))h=(h*31+ch.charCodeAt(0))%360;return `hsl(${h},55%,40%)`}
// A page's opening line. The coloured banner is gone: the header names the page (a Settings or Admin sub-page puts its own name there).
const hero=(d,icon,title,text,tone)=>{if(pageOpen==='settings'||pageOpen==='admin'){const t=document.getElementById('ptitle');if(t)t.textContent=title}if(!text)return;const u=document.createElement('div');u.className='pintro';u.textContent=text;d.append(u)};
const pscope=(d,kind,txt)=>{const r=document.createElement('div');r.className='pscope';const b=document.createElement('span');b.className='bdg '+(kind==='dev'?'dev':'srv');b.textContent=kind==='dev'?'This device only':'All devices';const [ib,ibox]=mkInfo(txt);r.append(b,ib);d.append(r,ibox)};
const pintro=(d,t)=>{const e=document.createElement('div');e.className='pintro';e.textContent=t;d.append(e)};
const pempty=(d,icon,title,t)=>{const e=document.createElement('div');e.className='pempty';const a=document.createElement('div');a.className='pei';if(String(icon).startsWith('<svg'))a.innerHTML=icon;else a.textContent=icon;const b=document.createElement('b');b.textContent=title;const c=document.createElement('div');c.textContent=t;e.append(a,b,c);d.append(e)};
function drawStopsPage(){
  const d=document.getElementById('pstops');d.innerHTML='';tabsBar(d,SAVED_TABS);pbtn(d,'📌 Pin a place on the map',()=>startPick('pin'),'jtool');
  const nameOf=id=>{const x=TT&&TT.stops.find(q=>q[0]===id);return x?x[3]+scode(x):id};
  const row=(icon,label,sub,id,remove,rename)=>{
    const r=document.createElement('div');r.className='prow';
    const b=document.createElement('button');b.className='pmain';b.onclick=()=>{closePage();goStop(id)};
    const t=document.createElement('span');t.className='ptile';t.textContent=icon;
    const x=document.createElement('span');x.className='ptx';const n=document.createElement('b');n.textContent=label;const u=document.createElement('small');u.textContent=sub;x.append(n,u);
    const c=document.createElement('span');c.className='pch';c.textContent='›';b.append(t,x,c);r.append(b);
    if(rename)pbtn(r,'✎',rename,'pi');if(remove)pbtn(r,'✕',remove,'pi x');d.append(r);
  };
  const sec=(t,n)=>{const h=document.createElement('h4');h.className='psec';h.textContent=t;if(n!=null){const m=document.createElement('small');m.textContent=n;h.append(m)}d.append(h)};
  const nSt=favStops().length+(places.home?1:0)+(places.work?1:0);
  if(myPlaces.length){sec('Places');
  for(const pl of myPlaces){
    const r=document.createElement('div');r.className='prow';
    const b=document.createElement('button');b.className='pmain';b.onclick=()=>{closePage();map.setView([pl.lat,pl.lon],Math.max(map.getZoom(),16));pinLayer.eachLayer(m=>{const ll=m.getLatLng();if(Math.abs(ll.lat-pl.lat)<1e-6&&Math.abs(ll.lng-pl.lon)<1e-6)m.openPopup()})};
    const t=document.createElement('span');t.className='ptile';t.textContent=pl.role==='home'?'🏠':pl.role==='work'?'💼':'📍';
    const x=document.createElement('span');x.className='ptx';const n=document.createElement('b');n.textContent=pl.label;const u=document.createElement('small');u.textContent=pl.role==='home'?'Pinned as Home':pl.role==='work'?'Pinned as Work':'Pinned place';x.append(n,u);
    const c=document.createElement('span');c.className='pch';c.textContent='›';b.append(t,x,c);r.append(b);
    pbtn(r,'✎',()=>{const v=prompt('Name for this place',pl.label);if(v===null||!v.trim())return;pl.label=v.trim().slice(0,60);saveJ()},'pi');
    pbtn(r,'✕',()=>{myPlaces=myPlaces.filter(y=>y!==pl);saveJ()},'pi x');d.append(r);
  }
  }
  if(nSt){sec('Bus stops',nSt+(favStops().length?' of 20 saved':''));
  for(const [kind,icon] of [['home','🏠'],['work','💼']])if(places[kind])row(icon,nameOf(places[kind]),kind==='home'?'Home stop':'Work stop',places[kind],()=>{delete places[kind];savePlaces();drawChips()});
  for(const f of favStops())row('⭐',f.name,'Saved stop',f.id,()=>{places.stops=favStops().filter(x=>x.id!==f.id);savePlaces();drawChips()},()=>{
    // Give a saved stop your own name, e.g. "Work - front gate". Empty puts the stop's own name back.
    const v=prompt('Name for this stop',f.name);if(v===null)return;
    const x=TT&&TT.stops.find(q=>q[0]===f.id);f.name=v.trim().slice(0,60)||(x?x[3]+scode(x):f.id);savePlaces();drawChips();
  });
  }
  if(!nSt&&!myPlaces.length)pempty(d,'⭐','No saved places or stops yet','Zoom in, tap a stop on the map, then tap ⭐ Save. To pin a place that is not a stop, press and hold the map.');
}
// Map data page: which timetable areas are downloaded (tick to download, untick to delete), sizes, progress.
function durT(t){return t>=60?Math.floor(t/60)+' min '+String(Math.round(t%60)).padStart(2,'0')+' s':Math.round(t)+' s'}   // a function, not a const: the Map data page can draw before this line has run
let dataChecks=0,dataTimer=null,dataState=null,dataOpen=new Set(),dataWasRunning=false,dataNote='',dataErr='';
const fmtT=iso=>{if(!iso)return '';const d=new Date(iso);if(isNaN(d))return '';const t=d.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}),n=new Date(),day=new Date(n);
  if(d.toDateString()===n.toDateString())return 'today '+t;day.setDate(n.getDate()+1);if(d.toDateString()===day.toDateString())return 'tomorrow '+t;day.setDate(n.getDate()-1);if(d.toDateString()===day.toDateString())return 'yesterday '+t;
  return d.toLocaleDateString([],{day:'numeric',month:'short'})+' '+t};
const fmtB=n=>!n?'0 KB':n>=1e6?(n/1e6).toFixed(1)+' MB':Math.max(1,Math.round(n/1e3))+' KB';
async function dataCall(method,path,body){
  dataErr='';try{dataState=await api(method,path,body)}catch(e){dataErr=/409/.test(e.message)?'A download is already running, wait for it to finish.':'Could not do that: '+e.message;try{dataState=await api('GET','/areas')}catch(_){}}
  drawDataPage();
}
async function loadData(){
  try{dataState=await api('GET','/areas')}catch(e){dataErr='Could not reach the server: '+e.message}
  drawDataPage();
}
// Bus routes whose trips end at a stop that does not match where the bus says it is going: the downloaded areas cut them short, so journeys
// that continue past the edge may be missing from plans. Returns [{line,to,n,end}], most trips first.
function clippedRoutes(){
  if(typeof TT==='undefined'||!TT)return[];
  const skip=new Set(['bus','station','stn','road','street','lane','avenue','close','drive','way','the','and','interchange','stand','stop','opp','opposite','near']);
  const words=s=>String(s||'').toLowerCase().replace(/\(.*?\)/g,' ').split(/[^a-z]+/).filter(w=>w.length>=4&&!skip.has(w));
  const by=new Map();
  for(const tr of TT.trips){
    const s=tr[5];if(!s||s.length<2)continue;
    const hw=words(tr[1]);if(!hw.length)continue;
    const last=TT.stops[s[s.length-1]];if(!last)continue;
    const lw=words(last[3]),ok=hw.some(w=>lw.some(l=>l.includes(w)||w.includes(l)));
    const k=tr[0]+'|'+tr[1];let e=by.get(k);if(!e){e={line:tr[0],to:tr[1],n:0,bad:0,end:''};by.set(k,e)}
    e.n++;if(!ok){e.bad++;e.end=last[3]}
  }
  return[...by.values()].filter(e=>e.bad*2>=e.n).sort((a,b)=>b.n-a.n);
}
// Overview map of what is downloaded. It only draws and cannot be tapped: downloads are picked in the list underneath.
// Solid blue = downloaded, amber = downloading now, dashed = ticked but not downloaded yet (press Download). Counties are on their real borders.
// The Leaflet map is kept between redraws (the page redraws while a build runs) and only moved into the new card.
let dmapEl=null,dmap=null,dmapLayer=null,dmapCov=null,dmapCovFor=null,dmapFitKey=null,dmapPts=[],dmapUser=false,dmapAuto=false,dmapRO=null,dmapTile=null,dmapDark=null,dmapCty=null,dmapCtyTry=false;
const dmapPend=new Set();   // ids ticked in the list but not downloaded yet: counties, or a whole region (r_<region>)
// County borders (ONS, simplified more than the server's copy): {id:[ring,...]} with each ring a list of [lat,lon]. The server keeps the stops inside the real, finer border.
function dmapLoadCty(){if(dmapCtyTry)return;dmapCtyTry=true;fetch('assets/counties.json').then(r=>r.ok?r.json():null).then(j=>{if(j&&typeof j==='object'){dmapCty=j;dmapFitKey=null;if(pageOpen==='data')drawDataPage()}}).catch(()=>{})}
const ringArea=r=>Math.abs(r.reduce((t,p,i)=>{const q=r[(i+1)%r.length];return t+p[0]*q[1]-q[0]*p[1]},0))/2;
// One entry per region: its counties, the whole-region area, how many counties are downloaded, and whether the whole region is ticked.
function regInfo(st){
  const as=st.areas||[],out=[];
  for(const g of st.regions||[]){
    const cs=as.filter(a=>a.region===g.slug&&!a.whole&&!a.legacy&&!a.custom),whole=as.find(a=>a.region===g.slug&&a.whole),extra=as.filter(a=>a.region===g.slug&&(a.legacy||a.custom));
    if(!cs.length)continue;
    const wi=!!(whole&&whole.installed),got=wi?cs.length:cs.filter(a=>a.installed).length,pw=!!(whole&&dmapPend.has(whole.id));
    out.push({slug:g.slug,name:g.name,cs,whole,extra,wi,pw,got,n:cs.length,anyOn:wi||got>0||extra.some(a=>a.installed)});
  }
  return out;
}
// Forget ticks that have been downloaded, or that a ticked whole region now covers.
function dmapPrune(st){
  const ids=new Set((st.areas||[]).map(a=>a.id));
  for(const id of [...dmapPend])if(!ids.has(id))dmapPend.delete(id);
  for(const r of regInfo(st)){
    if(r.whole&&r.wi)dmapPend.delete(r.whole.id);
    for(const c of r.cs)if(c.installed||r.wi||r.pw)dmapPend.delete(c.id)}
}
// Fit the map to dmapPts (or England). Waits for a real size: the card is 0 or narrow while the page opens, and a fit then leaves the map zoomed out too far.
function dmapFit(){
  if(!dmap)return;dmap.invalidateSize();const z=dmap.getSize();if(z.x<120||z.y<120)return;
  dmapAuto=true;try{
    if(dmapPts.length){const bb=L.latLngBounds([]);for(const p of dmapPts)bb.extend(p);dmap.fitBounds(bb.pad(.1),{maxZoom:9,animate:false})}
    else dmap.fitBounds([[49.9,-6.1],[55.9,1.8]],{animate:false})}finally{dmapAuto=false}}
function areaMapBox(parent,st,busy){
  const w=document.createElement('details');w.className='dcard dmapbox';w.open=window.dmapOpen!==false;   // open unless he closed it
  w.addEventListener('toggle',()=>{window.dmapOpen=w.open;if(w.open&&dmap)setTimeout(()=>dmap.invalidateSize(),50)});
  const sm=document.createElement('summary');sm.textContent='Map of counties';w.append(sm);parent.append(w);
  if(typeof L==='undefined')return;
  if(!dmapEl){dmapEl=document.createElement('div');dmapEl.className='dmap';dmapEl.setAttribute('role','img');dmapEl.setAttribute('aria-label','Map of England showing which counties are downloaded')}
  w.append(dmapEl);
  if(!dmap){dmap=L.map(dmapEl,{attributionControl:false}).setView([52.9,-1.6],6);
    const at=L.control.attribution({prefix:false}).addTo(dmap);at.addAttribution('Tiles © Esri');at.addAttribution('Borders: ONS, OS © Crown copyright 2024');dmapCov=L.layerGroup().addTo(dmap);dmapLayer=L.layerGroup().addTo(dmap);dmap.on('zoomend',()=>dmapEl.classList.toggle('dmz',dmap.getZoom()>=8));dmap.on('movestart',()=>{if(!dmapAuto)dmapUser=true});   // dmapUser: he moved or zoomed it himself, so stop re-fitting
  }
  {const dk=document.documentElement.classList.contains('dark');   // grey base map, dark in dark mode so the county borders stand out; swapped if the theme changes
    if(dmapDark!==dk){if(dmapTile)dmap.removeLayer(dmapTile);dmapTile=L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/'+(dk?'World_Dark_Gray_Base':'World_Light_Gray_Base')+'/MapServer/tile/{z}/{y}/{x}',{maxZoom:15});dmapTile.addTo(dmap).bringToBack();dmapDark=dk}}
  if(!dmapRO&&window.ResizeObserver){dmapRO=new ResizeObserver(()=>{if(!dmapUser)dmapFit()});dmapRO.observe(dmapEl)}   // the card is narrow while the page slides in, so fit again once its size settles
  // Real coverage: a faint teal blob around every stop in the loaded timetable, so holes show as holes. Built once per timetable.
  const hasTT=typeof TT!=='undefined'&&TT&&TT.stops&&TT.stops.length>0;
  if(hasTT&&dmapCovFor!==TT){dmapCovFor=TT;dmapCov.clearLayers();const rend=L.canvas({padding:.5});
    for(const s of TT.stops){if(typeof s[1]==='number'&&typeof s[2]==='number')L.circle([s[1],s[2]],{renderer:rend,radius:700,stroke:false,fillColor:'#00897b',fillOpacity:1,interactive:false}).addTo(dmapCov)}
    if(rend._container)rend._container.style.opacity='.35'}   // solid fills inside, then the whole layer faded, so overlaps do not darken
  dmapLoadCty();
  const job=st.job||{},rs=regInfo(st),building=new Set(busy?(job.ids||[]):[]);
  dmapLayer.clearLayers();
  const lab=(ll,txt)=>{const t=document.createElement('span');t.textContent=txt;L.marker(ll,{icon:L.divIcon({className:'dmlab dmcl',html:t}),interactive:false,keyboard:false}).addTo(dmapLayer)};
  const shown=[];let nDone=0,nBuild=0,nPend=0;
  if(dmapCty)for(const r of rs)for(const c of r.cs){const g=dmapCty[c.id];if(!g)continue;
    const bu=building.has(c.id)||(r.whole&&building.has(r.whole.id)),on=c.installed||r.wi,pe=dmapPend.has(c.id)||r.pw;
    const kind=bu?'build':on?'done':pe?'pend':'';if(!kind)continue;
    if(kind==='build')nBuild++;else if(kind==='done')nDone++;else nPend++;
    L.polygon(g.map(x=>[x]),{interactive:false,color:kind==='build'?'#b36b00':'#0b3d91',weight:kind==='pend'?2.5:3,dashArray:kind==='pend'?'6 5':null,fillColor:kind==='build'?'#f29900':'#1a73e8',fillOpacity:kind==='pend'?.08:.25}).addTo(dmapLayer);
    const big=g.reduce((m,x)=>ringArea(x)>ringArea(m)?x:m,g[0]);lab([big.reduce((t,q)=>t+q[0],0)/big.length,big.reduce((t,q)=>t+q[1],0)/big.length],c.name);
    for(const ring of g)for(const p of ring)shown.push(p)}
  dmapEl.classList.toggle('dmz',dmap.getZoom()>=8);
  // Move the map to what is drawn (or all of England when nothing is) when that changes, not on every redraw, so panning is left alone.
  const key=shown.length+':'+nDone+':'+nBuild+':'+nPend+':'+[...dmapPend].join(',');
  if(dmapFitKey!==key){dmapFitKey=key;dmapUser=false;dmapPts=shown}
  setTimeout(()=>{if(dmap&&!dmapUser)dmapFit()},0);
  const leg=document.createElement('div');leg.className='dmleg';w.append(leg);
  const any=nDone+nBuild+nPend>0||!!(dmapCty===null&&rs.some(r=>r.anyOn));
  leg.textContent=any?'Solid blue: downloaded.'+(nBuild?' Amber: downloading now.':'')+(nPend?' Dashed: ticked, not downloaded yet.':'')+(hasTT?' Shaded teal: stops in your timetable, gaps are real.':'')+' Borders are simplified.'
    :'Nothing downloaded yet. Tick a region or county in the list below.';
}
function drawDataPage(){
  const d=document.getElementById('pdata');if(!d||pageOpen!=='data')return;
  if(!dataState){d.textContent='';const ln=document.createElement('p');ln.className='pdesc';ln.textContent='Loading map data…';d.append(ln);loadData();return}
  const st=dataState,job=st.job||{},busy=!!job.running,managed=st.areas.some(a=>a.installed);
  if(dataWasRunning&&!busy&&job.phase==='done'){dataNote='Map data ready. Reloading…';setTimeout(()=>location.reload(),1200)}
  dataWasRunning=busy;dmapPrune(st);
  d.innerHTML='';
  const el=(tag,cls,txt,parent)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;(parent||d).append(e);return e};
  hero(d,MAPICO(30),'Map data','Timetables for the stop boards and live arrival times. Download the places you use.','t-teal');{const sc=document.createElement('div');sc.className='setscope';sc.style.cssText='display:flex;gap:10px;align-items:center;margin:8px 0 10px;font-size:13px';const bg=document.createElement('span');bg.className='bdg srv';bg.style.margin='0';bg.textContent='All devices';const tx=document.createElement('span');tx.textContent='Kept on the server, so every device uses the same timetable.';sc.append(bg,tx);d.append(sc)}
  // Status card: update info first.
  const ukToday=new Date().toLocaleDateString('en-CA',{timeZone:'Europe/London'});
  let tone='grey',head='Nothing downloaded yet';
  if(busy){tone='blue';head='Updating…'}
  else if(managed){tone=st.due_now?'amber':st.date===ukToday?'green':'amber';head=st.due_now?'Update due':st.date===ukToday?'Up to date':'Waiting for the nightly update'}
  else if(st.legacy){tone='grey';head='Timetable not managed here'}
  const card=el('div','dcard'),top=el('div','dtop',null,card);
  el('i','ddot '+tone,null,top);{const hb=el('b',null,head,top);const [ib,ibox]=mkInfo('The timetable is rebuilt each night after about 03:30 and tomorrow\'s is built ahead. Update now fetches fresh data straight away and can take around 10 minutes. Space used is what the downloaded areas take up on the server.','data');hb.append(ib);card.append(ibox)}
  const grid=el('div','dgrid',null,card);
  const stat=(k,v)=>{const x=el('div','dstat',null,grid);el('small',null,k,x);el('span',null,v,x)};
  stat('Last updated',fmtT(managed?st.last:st.made)||'—');
  stat('Next update',managed?(st.due_now?'due now':fmtT(st.next)):'—');
  stat('Space used',fmtB(st.managed_size||st.merged_size));
  el('div','dsub',st.merged_size?`The map loads one ${fmtB(st.merged_size)} timetable${st.date?', dated '+st.date:''}.`:'The map has no timetable yet.',card);
  if(managed){const b=pbtn(card,'↻ Update now',()=>{if(!confirm('Update the map data now?'+(st.est_update?' This downloads the bus data file and takes about '+durT(st.est_update)+'.':'')))return;dataNote='';dataCall('POST','/areas/update')},'dbtn');b.disabled=busy;
    if(!busy&&st.est_update&&st.rate)el('div','dsub',`Takes about ${durT(st.est_update)} (about ${st.rate.dl+st.rate.build>=10?Math.round(st.rate.dl+st.rate.build):(st.rate.dl+st.rate.build).toFixed(1)} s per MB of bus data file)`,card)}
  else if(st.legacy)el('div','dsub','Made by your own script. Download an area below and it will update itself every night.',card);
  if(!st.key)el('div','dmsg err','The server has no bus data key set up, so nothing can be downloaded.');
  if(busy){
    // Step n of m, what it is doing, and how long it has been running. Only the download has a real percentage; the builds get a moving bar.
    const dur=t=>t>=60?Math.floor(t/60)+' min '+String(Math.round(t%60)).padStart(2,'0')+' s':Math.round(t)+' s';
    const now=st.now||Date.now()/1000,sec=job.started?Math.max(0,Math.round(now-job.started)):0,ela=dur(sec);   // the server's clock, so a wrong phone clock does not matter
    const stp=job.steps?`Step ${Math.max(1,job.step)} of ${job.steps}: `:'';
    const m=el('div','dmsg',stp+(job.phase==='downloading'?`${job.stage||'Downloading'}…`+(job.total?` ${fmtB(job.done)} of ${fmtB(job.total)}`:` ${fmtB(job.done)}`):job.phase==='building'||job.phase==='merging'?`${job.stage||'Building'}… (a few minutes)`:(job.stage||'Working')+'…')+` · ${ela}`);
    const bar=el('div','dbar',null,m);const i=el('i',null,null,bar);
    // The bar is a time estimate: how long the last similar updates took. With none to compare with it just moves.
    if(job.expect_total){const f=sec/job.expect_total;i.style.width=Math.min(95,f*100)+'%';
      el('div','dsub',f<1?`About ${Math.min(95,Math.round(f*100))}% done · updates usually take about ${dur(job.expect_total)}`+(job.expect?` · this step usually ${dur(job.expect)}`:''):`Taking longer than usual (about ${dur(job.expect_total)})`,m)}
    else{i.style.width='100%';i.className='dind';el('div','dsub','No earlier update to compare with yet, so no estimate. This one is being timed.',m)}
    clearTimeout(dataTimer);dataTimer=setTimeout(loadData,1500);
  }else if(job.phase==='failed'&&job.error)el('div','dmsg err','Last download failed: '+job.error);
  {const pl=st.places;   // the weekly download of places of interest (stations, cinemas...): runs after the timetable, so it has its own bar
    if(pl&&pl.running&&!busy){
      const frac=pl.total?Math.min(1,pl.done/pl.total):0,detail=pl.unit==='bytes'?(pl.total?` · ${fmtB(pl.done)} of ${fmtB(pl.total)}`:` · ${fmtB(pl.done)}`):pl.unit==='percent'?` · ${Math.round(pl.done)}%`:'';
      const m=el('div','dmsg','Places of interest: '+(pl.stage||'getting ready')+'…'+detail+(pl.of?` (county ${pl.n} of ${pl.of}`+(pl.failed?`, ${pl.failed} failed`:'')+')':''));
      const bar=el('div','dbar',null,m);const i=el('i',null,null,bar);
      if(pl.total){const whole=pl.of?((Math.max(1,pl.n)-1)+frac)/pl.of:frac;i.style.width=Math.max(2,Math.round(100*whole))+'%'}else{i.style.width='100%';i.className='dind'}
      el('div','dsub','Saved on the server so the map can show stations, cinemas and shops. It repeats about once a week. You can leave this page; it carries on.',m);
      clearTimeout(dataTimer);dataTimer=setTimeout(loadData,3000)}
    else if(pl&&pl.enabled&&!busy&&(pl.saved||pl.error))el('div','dsub',pl.saved?`Places of interest saved: ${pl.saved}`+(pl.made?' (updated '+fmtT(new Date(pl.made*1000).toISOString())+')':'')+(pl.error?' · problem: '+pl.error:''):'Places of interest: not saved yet. '+pl.error)}
  if(dataErr)el('div','dmsg err',dataErr);
  if(dataNote&&!busy)el('div','dmsg',dataNote);
  const dt=el('details','dhelp');dt.open=!!window.helpOpen;dt.addEventListener('toggle',()=>{window.helpOpen=dt.open});el('summary',null,'How this works',dt);   // stays open when the page redraws during a build
  
  const ul=el('ul',null,null,dt);
  for(const t of ['Timetables come from the Bus Open Data Service, one file per region of England.','A whole region keeps every stop in it; a county keeps only the stops inside its border, so it is smaller and quicker.','Ticking several counties in one region downloads that region file once.','Downloaded areas refresh themselves every night after 03:30.','Live bus positions need no download.'])el('li',null,t,ul);
  {const cl=st.areas.some(a=>a.installed&&!a.whole)?clippedRoutes():[];   // routes that run on past the edge of what is downloaded; only county and custom areas are cut at a border, a whole region keeps every stop, so the name-match guess would only show noise
    if(cl.length){const w=el('details','dcard');w.open=!!window.edgeOpen;w.addEventListener('toggle',()=>{window.edgeOpen=w.open});   // one line until tapped; the page redraws while a build runs, so it remembers if it was open
      el('summary',null,`${cl.length} bus route${cl.length>1?'s':''} leave${cl.length>1?'':'s'} your area · tap to see which`,w);
      el('div','dhint',`${cl.length} bus route${cl.length>1?'s':''} leave your downloaded area, so plans using the part outside may be missing. Tick the next town to fix it.`,w);
      for(const e of cl.slice(0,6))el('div','dhint',`${e.line} to ${e.to} stops at ${e.end}`,w);
      if(cl.length>6)el('div','dhint',`…and ${cl.length-6} more`,w)}}
  areaMapBox(d,st,busy);   // overview of what is downloaded (draws only; the list below is where things are picked)
  el('h4','','Areas');
  el('div','dhint','Tick a region to take all of it, or open it and pick counties, then press Download at the bottom. Unticking something already downloaded deletes it (it asks first).');
  const dl={};for(const g of st.regions||[])dl[g.slug]=g;
  if(!busy&&(st.regions||[]).some(g=>!g.download&&!g.checked)&&dataChecks++<6){clearTimeout(dataTimer);dataTimer=setTimeout(loadData,2500)}
  // One collapsible group per BODS region. Its tick box is the whole region (every stop); open it to pick single counties instead.
  for(const r of regInfo(st)){
    const g=dl[r.slug]||{name:r.name},list=r.cs.concat(r.extra),open=dataOpen.has(r.slug);
    const have=list.filter(a=>a.installed);
    const gr=el('div','dgrp');
    const h=el('div','drow dhead',null,gr);
    const cb=document.createElement('input');cb.type='checkbox';cb.setAttribute('aria-label','Download all of '+((dl[r.slug]||{name:r.name}).name));const jids=busy?(job.ids||[]):[],rb=!!(r.whole&&jids.includes(r.whole.id));cb.checked=r.wi||r.pw||rb;cb.indeterminate=!cb.checked&&(r.anyOn||r.cs.some(c=>dmapPend.has(c.id)));cb.disabled=!r.whole||rb||(busy&&r.wi);h.append(cb);
    const tg=el('button','dtg',null,h);tg.type='button';
    el('span','dar',open?'▾':'▸',tg);
    const n=el('span','dn',null,tg);n.append(g.name);
    const fs=g.download?fmtB(g.download):g.checked?'size not reported':'checking size…';
    const ex=g.est?` · update takes about ${durT(g.est)}`:'';
    const used=(r.wi?r.whole.size:0)+have.reduce((t,a)=>t+a.size,0);
    el('small',null,r.wi?`Whole region · ${fmtB(used)} used · Bus data file ${fs}${ex}`:have.length?`${r.got} of ${r.n} counties downloaded · ${fmtB(used)} used · Bus data file ${fs}${ex}`:`${r.n} counties · Bus data file ${fs}${ex}`,n);
    tg.onclick=()=>{open?dataOpen.delete(r.slug):dataOpen.add(r.slug);drawDataPage()};
    cb.onchange=()=>{
      if(cb.checked&&r.whole&&!r.wi){dataNote='';dmapPend.add(r.whole.id);drawDataPage()}   // only ticks it; Download starts the build
      else if(!cb.checked&&r.pw){dmapPend.delete(r.whole.id);drawDataPage()}
      else if(!cb.checked&&r.wi&&confirm(`Delete the whole ${g.name} download?`))dataCall('POST','/areas/delete',{ids:[r.whole.id]});
      else drawDataPage();
    };
    if(!open)continue;
    for(const a of list){
      const bu=jids.includes(a.id)||rb,inWhole=(r.wi||r.pw||rb)&&!a.custom&&!a.legacy,pe=dmapPend.has(a.id);
      const row=el('label','drow dkid',null,gr);const c2=document.createElement('input');c2.type='checkbox';c2.checked=a.installed||inWhole||pe||bu;c2.disabled=inWhole||bu||(busy&&a.installed);row.append(c2);
      const m=el('div','dn',null,row);m.append(a.name+(a.custom?' (yours)':a.legacy?' (town)':''));
      el('small',null,bu?'Downloading now':inWhole?(r.wi?'Included in the whole region':'Included in the whole region you ticked'):a.installed?`${fmtB(a.size)} · updated ${fmtT(a.made)||'unknown'}`:pe?'Ticked, not downloaded yet':'Not downloaded',m);
      c2.onchange=()=>{
        if(c2.checked&&!a.installed){dmapPend.add(a.id);drawDataPage()}   // only ticks it; Download starts the build
        else if(!c2.checked&&pe){dmapPend.delete(a.id);drawDataPage()}
        else if(confirm('Delete the '+a.name+' timetable data?'))dataCall('DELETE','/areas/'+a.id);
        else c2.checked=true;
      };
    }
  }
  if(dmapPend.size){   // what is ticked, with Download and Clear. Sticks to the bottom of the screen while the list scrolls.
    const ids=[...dmapPend],nm=ids.map(id=>(st.areas.find(a=>a.id===id)||{name:id}).name),
      regs=[...new Set(ids.map(id=>(st.areas.find(a=>a.id===id)||{}).region))],sz=regs.every(g=>dl[g]&&dl[g].download)?regs.reduce((t,g)=>t+dl[g].download,0):0;
    const pb=el('div','dpbar');
    el('b',null,ids.length+' selected',pb);el('span',null,nm.slice(0,3).join(', ')+(nm.length>3?' and '+(nm.length-3)+' more':'')+(sz?' · bus data to fetch: '+fmtB(sz):''),pb);
    const row=el('div','dprow',null,pb);
    const go=pbtn(row,busy?'Wait for the download to finish':'Download',async()=>{dataNote='';dataErr='';await dataCall('POST','/areas/install',{ids});if(!dataErr){dmapPend.clear();drawDataPage()}},'dbtn');go.disabled=busy;
    pbtn(row,'Clear',()=>{dmapPend.clear();drawDataPage()},'dbtn dclr')}
  if(st.legacy){
    el('h4','','Old timetable');
    const r=el('div','drow');const n=el('div','dn',null,r);n.append('Made by your own script');el('small',null,fmtB(st.merged_size)+'. Replaced when you download your first area.',n);
    pbtn(r,'Delete',()=>{if(confirm('Delete the old timetable data?'))dataCall('DELETE','/areas/legacy')},'x').disabled=busy;
  }
}
function drawRoutesPage(){
  const d=document.getElementById('proutes');d.innerHTML='';tabsBar(d,SAVED_TABS);const cur=norm();
  for(const f of favs){
    const on=f===cur,r=document.createElement('div');r.className='prow';
    const b=document.createElement('button');b.className='pmain'+(on?' pon':'');b.onclick=()=>{closePage();setRoute(on?'':f)};
    const tg=document.createElement('span');tg.className='rtag';tg.textContent=f;tg.style.background=tagCol(f);
    const x=document.createElement('span');x.className='ptx';const n=document.createElement('b');n.textContent=on?'Showing only this route':'Show only this route';const u=document.createElement('small');u.textContent=on?'Tap to show all buses again':'Hides all other buses';x.append(n,u);
    const c=document.createElement('span');c.className='pch';c.textContent=on?'✓':'›';b.append(tg,x,c);r.append(b);
    pbtn(r,'✕',()=>{favs.splice(favs.indexOf(f),1);saveFavs();drawChips();drawRoutesPage()},'pi x');d.append(r);
  }
  if(!favs.length)pempty(d,'★','No saved routes yet','Type a route number at the top, then tap ☆ beside it to save it here.');
}
// Pages that belong together share a row of tabs: Saved (Places, Routes, Repeats, One-off) and Alerts (Alerts, Disruptions).
const SAVED_TABS=[['stops','Places'],['routes','Routes'],['saved','Repeats'],['trips','One-offs'],['shifts','Shifts']];
let savedTab='stops',scrollDis=false,disOnly=false;
const TAB_DESC={stops:'Stops and places you use. Press and hold the map to pin a place. ✎ renames, ✕ removes.',routes:'Tap a route to show only its buses on the map. Tap it again to show everything.',saved:'Repeats: journeys you do again and again. Each one is planned again on today\'s timetable whenever you open it (it says when no bus runs). It stays saved until you remove it. Tap a card to plan it now.',trips:'One-off trips: one exact trip with its real buses and times, for one day. It is removed automatically once it has arrived.'};
function pdesc(d,text){const p=document.createElement('p');p.className='pdesc';p.textContent=text;d.append(p)}
// Messages | My alerts | Disruptions: the three tabs of the Alerts page.
function alertTabs(d){
  const cur=pageOpen==='messages'?'messages':disOnly?'disruptions':'alerts',c={};
  try{c.messages=inboxUnseen().length;c.disruptions=disNow().length}catch(e){}
  const bar=document.createElement('div');bar.className='ptabs';bar.setAttribute('role','tablist');
  for(const [k,l] of [['messages','Messages'],['alerts','My alerts'],['disruptions','Disruptions']]){
    const b=pbtn(bar,l,()=>openPage(k),'ptab'+(k===cur?' on':''));b.setAttribute('role','tab');b.setAttribute('aria-selected',k===cur?'true':'false');
    if(c[k]){const n=document.createElement('span');n.className='tn';n.textContent=c[k];b.append(n)}
  }
  d.append(bar);
}
function tabsBar(d,tabs){
  const nJ=k=>{try{return savedJ.filter(x=>x.kind===k).length}catch(e){return 0}},c={};
  try{c.stops=favStops().length+(places.home?1:0)+(places.work?1:0)+myPlaces.length;c.routes=favs.length;c.saved=nJ('route');c.trips=nJ('trip')}catch(e){}
  const bar=document.createElement('div');bar.className='ptabs seg';bar.setAttribute('role','tablist');
  for(const [k,l] of tabs){
    const b=pbtn(bar,l,()=>openPage(k),'ptab t-'+k+(k===pageOpen?' on':''));b.setAttribute('role','tab');b.setAttribute('aria-selected',k===pageOpen?'true':'false');
    if(c[k]){const n=document.createElement('span');n.className='tn';n.textContent=c[k];b.append(n)}
  }
  d.append(bar);if(TAB_DESC[pageOpen])pdesc(d,TAB_DESC[pageOpen]);if(TAB_DESC[pageOpen])pscope(d,'srv','Kept on the server, so every phone and browser shows the same list.');
}
function drawChips(){
  try{drawAvatar()}catch(e){}
  navMark();
  const cur=norm();
  clr.hidden=!lineBox.value;fav.hidden=!cur;fav.textContent=favs.includes(cur)?'★':'☆';
  chips.innerHTML='';chips.className='menu';
  let grid=null;
  const mkgrid=cls=>{grid=document.createElement('div');grid.className='mgrid '+(cls||'');chips.append(grid)};
  const item=(icon,title,sub,fn,badge,tone,cls)=>{
    const b=document.createElement('button');b.className='mi tile '+(cls||'');b.title=sub||title;b.onclick=()=>{menuOpen=false;menuSrc=true;try{fn()}finally{menuSrc=false}drawChips()};
    const ic=document.createElement('span');ic.className='mic '+(tone||'');if(String(icon).startsWith('<svg'))ic.innerHTML=icon;else ic.textContent=icon;
    const tx=document.createElement('span');tx.className='mtx';const t=document.createElement('b');t.textContent=title;tx.append(t);
    if(sub){const u=document.createElement('small');u.textContent=sub;tx.append(u)}
    b.append(ic,tx);
    if(badge){const g=document.createElement('span');g.className='mbd';g.textContent=badge;b.append(g)}
    grid.append(b);
  };
  const ttDate=()=>{try{return TT&&TT.date||''}catch(e){return ''}};
  const nPins=(()=>{try{return myPlaces.length}catch(e){return 0}})(),nJ=k=>{try{return savedJ.filter(x=>x.kind===k).length}catch(e){return 0}};
  const nStops=favStops().length+(places.home?1:0)+(places.work?1:0);
  const nDis=API?disSaved().length:0;
  const phone=window.matchMedia('(max-width:819px)').matches;   // on a phone Plan, Near me and Saved are tabs along the bottom, so More does not repeat them
  if(!phone){mkgrid('one');
  item('🧭','Plan a journey','Leave now, later or arrive by a time',()=>openPage('journey'),'','t-blue','plan')}
  mkgrid();
  if(!phone)item('📍','Near me','Closest stops',()=>toggleNear(),'','t-red');
  if(places.home&&places.work)item('🚌',commuteKind()==='home'?'To work':'To home','Your usual journey',()=>goStop(places[commuteKind()]),'','t-green');
  if(!phone)item('⭐','Saved','Places and repeats',()=>openPage(savedTab),(nStops+nPins+favs.length+nJ('route')+nJ('trip'))||'','t-amber');
  item('🔔','Alerts','Alerts and repeats',()=>openPage('alerts'),alertCount()||'','t-blue');
  if(API)item('🚧','Disruptions',nDis?nDis+' on your routes':'Road works',()=>openPage('disruptions'),(API?disNow().length:0)||'','t-amber');
  if(API)item('🌦','Weather','Now and 5 days',()=>openPage('weather'),'','t-blue');
  item('📖','Manual','How it works',()=>{location.href='manual.html'},'','t-amber');
  mkgrid('one');
  if(API&&!srv.me)item('👤','Settings','Alerts, theme, notifications, backup',()=>{if(window.drawSettingsPage&&drawSettingsPage.reset)drawSettingsPage.reset();openPage('settings')},'','t-purple');
  if(API&&srv.me&&srv.me.admin)refreshPend();   // Admin itself opens from the avatar menu; the waiting count is still kept up to date
  const cap=document.createElement('div');cap.className='mcap';
  cap.textContent=(markers.size?markers.size+' bus'+(markers.size>1?'es':'')+' live on the map':'No live buses in view')+(ttDate()?' · timetable '+ttDate():'')+(ttStale()?' · ⚠ '+ttStale()+' days old':'')+(WN.latest?' · version '+String(WN.latest).replace(/-/g,'\u2011'):'');cap.append(document.createElement('br'));{const link=(t,fn)=>{const l=document.createElement('a');l.href='#';l.className='mnote';l.textContent=t;l.onclick=e=>{e.preventDefault();menuOpen=false;menuSrc=true;try{fn()}finally{menuSrc=false}drawChips()};return l};
    cap.append(link('🎓 Take the tour',()=>startTour()),' · ',link('🆕 What’s new',()=>openPage('whatsnew')))}chips.append(cap);
  const ky=document.createElement('div');ky.className='mkeys';ky.textContent='Keys: / search · P plan · N near me · S saved · A alerts · M menu';chips.append(ky);
  chips.hidden=!menuOpen||document.documentElement.classList.contains('out');
  if(pageOpen==='stops'||pageOpen==='routes')renderPage();
  drawFavMarks();
  const n=alertCount();menuBtn.innerHTML='☰'+(n?`<span class="dot">${n}</span>`:'');{const mb=document.querySelector('#nav [data-k=more]');if(mb){mb.querySelectorAll('.dot').forEach(x=>x.remove());if(n){const d=document.createElement('span');d.className='dot';d.textContent=n;mb.append(d)}}}
  try{drawBell()}catch(e){}
}
clr.onclick=()=>setRoute('');
fav.onclick=()=>{const cur=norm();if(!cur)return;const i=favs.indexOf(cur);if(i<0)favs.push(cur);else favs.splice(i,1);saveFavs();drawChips()};
lineBox.addEventListener('input',drawChips);
const placesBox=document.getElementById('places');let plSeq=0,plT=null;
// What kind of place a result is, from the type text under its name: an icon and a colour group (t = transport, blue; s = shops and fun, amber; g = roads, areas and the rest, grey).
const PLK=[[/\bbus\b|\bcoach\b/,'🚌','t'],[/\brail|\btrain\b|\bstation\b|\btram\b|\bmetro\b|\bsubway\b|\bunderground\b/,'🚉','t'],[/cinema|theatre|theater|museum|gallery|arena|stadium|leisure|\bpark\b/,'🎬','s'],[/\bmall\b|shopping|supermarket|\bshop\b|\bstore\b|retail|market|bakery|butcher/,'🛍️','s'],[/restaurant|cafe|\bpub\b|\bbar\b|fast food|takeaway/,'🍽️','s'],[/hospital|clinic|doctor|surgery|pharmacy|health/,'🏥','g'],[/school|college|universit|education/,'🏫','g'],[/\broad\b|\bstreet\b|\blane\b|\bavenue\b|\bway\b|\bpath\b|footway|motorway/,'🛣️','g'],[/\btown\b|\bcity\b|village|suburb|hamlet|\barea\b|locality/,'🏙️','g']];
const placeKind=p=>{const k=String(p.sub||'').split(',')[0].toLowerCase();for(const [re,ic,g] of PLK)if(re.test(k))return[ic,g];return['📍','g']};
function placeQuery(go){
  clearTimeout(plT);const my=++plSeq,q=lineBox.value.trim();
  if(!isPlaceText(q)){placesBox.hidden=true;placesBox.innerHTML='';return}
  plT=setTimeout(async()=>{
    try{
      // Your own saved places come first (Home, Work, pins whose name matches), so typing "home" finds your Home before any shop called that.
      const ql=q.toLowerCase(),sv=[];
      for(const k of ['home','work']){const w=k.includes(ql)||((myPlaces||[]).find(x=>x.role===k)||{label:''}).label.toLowerCase().includes(ql);let pt=null;try{pt=homeWorkPt(k)}catch(e){}
        if(w&&pt){const lb=((myPlaces||[]).find(x=>x.role===k)||{}).label||(k==='home'?'Home':'Work');sv.push({name:lb,sub:k==='home'?'Home':'Work',lat:pt.lat,lon:pt.lon,saved:k})}}
      for(const x of (myPlaces||[]))if(!x.role&&x.lat!=null&&String(x.label||'').toLowerCase().includes(ql))sv.push({name:x.label,sub:'Saved place',lat:x.lat,lon:x.lon,saved:'pin'});
      const paint=(ps,wait)=>{
      placesBox.innerHTML='';const hd=document.createElement('div');hd.className='plhd';hd.textContent=wait?'Places · searching…':ps.length?'Places':'No places found. Try a postcode, or a bus route number.';placesBox.append(hd);
      // The first 5 show; the rest (up to 12) are behind "Show more results".
      const extra=document.createElement('div');extra.hidden=true;let shown=0;
      for(const p of ps.slice(0,12)){
        const r=document.createElement('div');r.className='plrow';
        const g=document.createElement('button');g.className='plgo';g.innerHTML='<span class="plic"></span><span class="pltx"><b></b><small></small></span>';
        const [ic,grp]=p.saved?[p.saved==='home'?'🏠':p.saved==='work'?'💼':'⭐','t']:placeKind(p);g.children[0].textContent=ic;g.children[0].classList.add('pl'+grp);g.querySelector('b').textContent=p.name;g.querySelector('small').textContent=p.sub||'';
        g.onclick=()=>{setRoute('');map.setView([p.lat,p.lon],16)};
        const m=document.createElement('button');m.className='plme';m.textContent='⋯';m.setAttribute('aria-label','More for '+p.name);m.setAttribute('aria-expanded','false');
        const mn=document.createElement('div');mn.className='plmenu';mn.hidden=true;
        const act=(txt,fn)=>{const b=document.createElement('button');b.className='plme';b.textContent=txt;b.onclick=()=>{setRoute('');placesBox.hidden=true;fn()};mn.append(b)};
        act('🧭 Plan to here',()=>planWith('to',p.lat,p.lon,p.name));act('🧭 Plan from here',()=>planWith('from',p.lat,p.lon,p.name));act('🎯 Use as my location',()=>setMyPlace(p.lat,p.lon,p.name));
        m.onclick=()=>{mn.hidden=!mn.hidden;m.setAttribute('aria-expanded',String(!mn.hidden))};
        r.append(g,m);(shown++<5?placesBox:extra).append(r,mn);
      }
      if(extra.children.length){
        const more=document.createElement('button');more.className='plmore';const n=ps.slice(0,12).length-5;more.textContent='Show '+n+' more result'+(n>1?'s':'');
        more.onclick=()=>{extra.hidden=!extra.hidden;more.textContent=extra.hidden?'Show '+n+' more result'+(n>1?'s':''):'Show fewer results'};
        placesBox.append(more,extra);
      }
        placesBox.hidden=false;
      };
      paint(sv,true);      // "searching…" and your own matching places show at once while the search runs
      const ps0=await placeSearch(q,go);if(my!==plSeq)return;
      const ps=ps0===null&&!sv.length?null:sv.concat(ps0||[]);
      if(ps===null){placesBox.innerHTML='';const h=document.createElement('div');h.className='plhd';h.textContent='Type a postcode to jump straight to it, or search by name.';placesBox.append(h,placeHint(q,()=>placeQuery(true)));placesBox.hidden=false;return}
      paint(ps,false);
    }catch(e){placesBox.hidden=true}
  },500);
}
lineBox.addEventListener('input',()=>placeQuery(false));
// Enter: if nothing matching is in view, look the route up nationally and jump to the nearest bus.
lineBox.addEventListener('keydown',async e=>{
  if(e.key!=='Enter')return;
  if(!isPlaceText(lineBox.value))lineBox.blur();
  if(isPlaceText(lineBox.value)){e.preventDefault();placeQuery(true);return}
  const refs=routeText().slice(0,3);
  if(!refs.length||markers.size)return;
  status.textContent=`Searching for ${refs.join(', ')}…`;
  try{
    const c=map.getCenter();let best=null,bd=Infinity;
    for(const r of refs){
      for(const v of await fetchBuses(null,undefined,r)){
        if(v.time&&(Date.now()-new Date(v.time))/1000>MAXAGE)continue;
        if((v.line||'').toLowerCase()!==r)continue;
        const d=distM(c.lat,c.lng,v.lat,v.lon);if(d<bd){bd=d;best=v}
      }
    }
    if(!best){status.textContent=`No ${refs.join(', ')} buses are running right now.`;return}
    status.textContent=`Nearest ${best.line} is ${bd<1500?Math.round(bd)+' m':(bd/1000).toFixed(1)+' km'} away`;
    map.setView([best.lat,best.lon],Math.max(map.getZoom(),14));
  }catch(err){status.textContent=err.message}
});
// ---- Service worker (lets the browser's own 'Install app' / 'Add to Home screen' menu option work) ----
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
window.addEventListener('offline',()=>{stOff='Offline · saved timetable';paintSt();try{drawPinned()}catch(e){}});window.addEventListener('online',()=>{paintOff();try{drawPinned()}catch(e){}load(true)});
// Some web views never send the online and offline events: also look again when the connection type changes and when the app comes back on screen.
try{if(navigator.connection)navigator.connection.addEventListener('change',()=>setTimeout(()=>load(true),600))}catch(e){}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)load(true)});
// "Follow in your pocket" (Android app only, off until switched on in Settings): while a bus is followed the app runs a "Following your trip" service,
// which is what lets Android keep giving the page its position with the screen off. Android only starts it while the app is on screen.
let trkOn=false,trkStopped=false;
async function btTrack(follow){
  if(!/BTCode\/\d+/.test(navigator.userAgent))return;
  let sw=false;try{sw=localStorage.getItem('bt-track')==='1'}catch(e){}
  const want=follow&&sw;
  if(want===trkOn&&!(trkStopped&&!want))return;
  try{
    const P=window.Capacitor&&window.Capacitor.registerPlugin&&window.Capacitor.registerPlugin('TripTracking');if(!P)return;
    if(want){const r=await P.set({on:true});trkOn=!!(r&&r.ok);if(r&&r.why&&/^stopped/.test(r.why))trkStopped=true;else if(!trkOn&&r&&r.why)logErr('follow in pocket',r.why)}
    else{await P.reset();trkOn=false;trkStopped=false}
  }catch(e){logErr('follow in pocket',e&&e.message||'failed')}
}
// Keep the screen awake while following a bus.
let wl=null;
async function updateWake(){
  btTrack(!!followed);
  let keep=true;try{keep=localStorage.getItem('bt-awake')!=='0'}catch(e){}   // Settings > This device can turn this off
  const need=(!!followed||wc()>0)&&keep;
  try{
    if(need&&!wl&&navigator.wakeLock&&!document.hidden){wl=await navigator.wakeLock.request('screen');wl.addEventListener('release',()=>{wl=null})}
    else if(!need&&wl){const w=wl;wl=null;await w.release()}
  }catch(e){wl=null}
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden){updateWake()}});
setInterval(updateWake,10000);

// ---- Bus stops and live arrival times ----
// data/timetable.json is made nightly by deploy/make-timetable.py: stops near you plus today's scheduled trips.
// A live time is the scheduled time plus how late or early the bus is running now, worked out from its position.
const STOPZ=C.STOPS_MIN_ZOOM||16;
const ukFmt=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'numeric',minute:'numeric',second:'numeric',hourCycle:'h23'});
const ukSecs=d=>{const p={};for(const x of ukFmt.formatToParts(d))p[x.type]=+x.value;return p.hour*3600+p.minute*60+p.second};
// Seconds on the timetable's own clock (its date is 0). Until the nightly refresh a clock reading of 00:17 is 24:17 on
// yesterday's timetable; yesterday's late trips in today's timetable have negative times, so yesterday evening is -1 day.
const ukDay=d=>d.toLocaleDateString('en-CA',{timeZone:'Europe/London'});
const ukSvc=d=>{let k=0;if(TT&&TT.date){k=Math.round((Date.parse(ukDay(d)+'T00:00:00Z')-Date.parse(TT.date+'T00:00:00Z'))/864e5);if(k<-1||k>1||isNaN(k))k=0}return ukSecs(d)+86400*k};
const ukDate=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London'}).format(new Date());
const hhmm24=t=>{t=((Math.round(t/60)*60)%86400+86400)%86400;return String(Math.floor(t/3600)%24).padStart(2,'0')+':'+String(Math.floor(t%3600/60)).padStart(2,'0')};
const T12=()=>{try{return localStorage.getItem('bt-clock')==='12'}catch(e){return false}};
const hhmm=t=>{const s=hhmm24(t);if(!T12())return s;const h=+s.slice(0,2);return (h%12||12)+':'+s.slice(3)+(h<12?'am':'pm')};   // shown times follow the Settings > Clock choice; hhmm24 is for time inputs and anything parsed
const clkT=d=>d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/London',hour12:T12()});
const cellOf=(la,lo)=>Math.floor(la*100)+','+Math.floor(lo*100);
let TT=null,ttP=null,stopGrid=new Map(),tripsAt=new Map();const byKey=new Map(),byRoute=new Map();
const stopLayer=L.layerGroup().addTo(map),stopIds=new Set();
let stopsOn=true; // the stops button was removed; stops are always on (smaller dots instead)
const push=(m,k,v)=>(m.get(k)||m.set(k,[]).get(k)).push(v);
let ttTag='';
// A nightly refresh replaces the timetable file: when it changes and nothing is being used, reload to pick it up.
setInterval(async()=>{
  if(!ttTag)return;
  try{
    const r=await fetch('data/timetable.json',{method:'HEAD',cache:'no-store'});if(!r.ok)return;
    const t=r.headers.get('etag')||r.headers.get('last-modified')||'';
    if(t&&t!==ttTag&&!followed&&sheet.hidden&&!pageOpen&&jnav.hidden)location.reload();
  }catch(e){}
},300000);
const loadTT=()=>ttP||(ttP=(async()=>{
  try{
    const m0=performance.now(),r=await fetch('data/timetable.json',{cache:'no-cache'});if(!r.ok)return null;const m1=performance.now();ttTag=r.headers.get('etag')||r.headers.get('last-modified')||'';
    const txt=await r.text();const m1b=performance.now();let j=JSON.parse(txt);if(!j||j.v!==1)return null;const m2=performance.now();
    // Between midnight and the 03:30 refresh the main file is still yesterday's: use the ready-made one for today instead.
    if(j.date&&j.date<ukToday()){try{const r2=await fetch('data/timetable-tomorrow.json',{cache:'no-cache'});if(r2.ok){const j2=await r2.json();if(j2&&j2.v===1&&j2.date===ukToday())j=j2}}catch(e){}}
    j.stops.forEach((st,i)=>push(stopGrid,cellOf(st[1],st[2]),i));
    tripsAt=pcTripsAt(j.trips,j.stops.length);
    j.trips.forEach((tr,ti)=>{const r0=String(tr[0]).toLowerCase();push(byKey,r0+'|'+tr[3],ti);push(byRoute,r0,ti)});
    j.trips.forEach(tr=>{if(tr[1])tr[1]=pretty(tr[1])});
    TT=j;try{areaStart(j)}catch(e){}SEGC.clear();logSrch({k:'load',fetch:Math.round(m1-m0),body:Math.round(m1b-m1),parse:Math.round(m2-m1b),index:Math.round(performance.now()-m2),stops:j.stops.length,mb:Math.round(txt.length/1e5)/10});return j;
  }catch(e){return null}
})());
const segFrac=(v,a,b)=>{const c=Math.cos(rad(a[1])),ax=a[2]*c,bx=b[2]*c,dx=bx-ax,dy=b[1]-a[1],q=dx*dx+dy*dy;if(!q)return 0;return Math.max(0,Math.min(1,((v.lon*c-ax)*dx+(v.lat-a[1])*dy)/q))};
// Where is this bus on the trip? Returns {delay} (seconds late, negative = early), 'passed' if it is beyond stop j, or null if it is not on the route near here.
function estimate(tr,v,j){
  const idx=tr[5],tm=tr[6];let best=null;
  for(let k=0;k<idx.length;k++){
    const a=TT.stops[idx[k]];
    if(k+1<idx.length){
      const b=TT.stops[idx[k+1]],f=segFrac(v,a,b),dd=distM(v.lat,v.lon,a[1]+(b[1]-a[1])*f,a[2]+(b[2]-a[2])*f);
      if(!best||dd<best.dd)best={dd,p:k+f,sched:tm[k]+(tm[k+1]-tm[k])*f};
    }else{const dd=distM(v.lat,v.lon,a[1],a[2]);if(!best||dd<best.dd)best={dd,p:k,sched:tm[k]}}
  }
  if(!best||best.dd>300)return null;
  if(best.p>j+0.02)return 'passed';
  const rec=v.time&&!isNaN(+new Date(v.time))?ukSvc(new Date(v.time)):ukSvc(new Date());
  const delay=rec-best.sched;
  return Math.abs(delay)>10800?null:{delay};
}
function matchLive(buses){
  const live=new Map();
  for(const v of buses||[]){
    if(!v.aimed||isNaN(+new Date(v.aimed)))continue;
    const a=ukSvc(new Date(v.aimed)),line=(v.line||'').toLowerCase();
    const cands=(v.origin?byKey.get(line+'|'+v.origin):byRoute.get(line))||[];
    let best=-1,bd=v.origin?121:91;
    for(const ti of cands){const d=Math.abs(TT.trips[ti][4]-a);if(d<bd){bd=d;best=ti}}
    if(best>=0&&!live.has(best))live.set(best,v);
  }
  return live;
}
// A live bus that matchLive cannot place (no start time in the feed, or no trip starting near it) is placed by where it is: among the trips of its line it passes within 300 m of,
// the one whose timetable time is closest to now (within 15 min), and only when the next best is at least 5 min further off, so two buses of one line a few minutes apart are not mixed up.
function matchPos(v){
  const cands=byRoute.get((v.line||'').toLowerCase())||[];let b1=null,b2=1e9;
  for(const ti of cands){const e=estimate(TT.trips[ti],v,1e9);if(!e||e==='passed')continue;const d=Math.abs(e.delay);if(!b1||d<b1.d){if(b1)b2=b1.d;b1={ti,d}}else if(d<b2)b2=d}
  return b1&&b1.d<=900&&b2-b1.d>=300?b1.ti:null;
}
// Why a live bus has no timetable trip, in words (shown on its card so a missing stop list is explained).
function whyNoMatch(v){
  const line=(v.line||'').toLowerCase(),cands=byRoute.get(line)||[];
  if(!cands.length)return 'there is no '+(v.line||'?')+' trip in the saved timetable (the operator or area may not be downloaded)';
  if(!cands.some(ti=>estimate(TT.trips[ti],v,1e9)))return 'the bus is not near any saved '+(v.line||'?')+' route (it may be on a diversion)';
  if(!v.aimed||isNaN(+new Date(v.aimed)))return 'the live feed gave no scheduled start time';
  const a=ukSvc(new Date(v.aimed));let bd=1e9;for(const ti of cands)bd=Math.min(bd,Math.abs(TT.trips[ti][4]-a));
  return 'the nearest '+(v.line||'?')+' trip in the timetable starts '+Math.round(bd/60)+' min from the live start time';
}
// ---- Whole route of a selected bus: drawn from the timetable trip the bus is matched to ----
function clearRoute(){routeLayer.clearLayers();routeM=null;routeInfo='';if(routeLate){routeLate='';try{paintSt()}catch(e){}}}
async function showRoute(m){routeM=m;if(!await loadTT()){if(routeM===m)clearRoute();return}if(routeM===m)drawRoute()}
function drawRoute(){
  const m=routeM;
  if(routeDotOpen&&m)return;   // do not redraw under an open stop popup
  routeLayer.clearLayers();routeInfo='';routeLate='';
  if(m&&m._v&&markers.get((m._v.id||'')+'|'+m._v.line)!==m)routeM=null;
  if(!m||!m._v||!TT||routeM!==m)return;
  const v=m._v;let ti=[...matchLive([v]).keys()][0],guess=false;
  if(m._tip){const o=m._tip.querySelector&&m._tip.querySelector('.nomatch');if(o)o.remove()}
  if(ti==null){ti=matchPos(v);guess=ti!=null}
  if(m._tip&&(ti==null||guess)){const q=document.createElement('div');q.className='nomatch';q.textContent=ti==null?'No stop times: '+whyNoMatch(v)+'.':'Stop times matched by where the bus is, not by its live start time ('+whyNoMatch(v)+').';m._tip.append(q);if(m.isPopupOpen())m.getPopup().update()}
  if(ti==null)return;
  const tr=TT.trips[ti],pts=tr[5].map(i=>TT.stops[i]);
  // How far along the trip is the bus (index + fraction), by nearest point on the stop polyline.
  // A route that doubles back (a loop, or the same road twice) has several points within reach of the bus: take the one the timetable
  // says is nearest the time of the report, so a bus at the start of a loop is not taken for one at the end (it showed "22 min early").
  let p=0,bd=1e12;const near=[],tmS=tr[6],rec0=v.time&&!isNaN(+new Date(v.time))?ukSvc(new Date(v.time)):ukSvc(new Date());
  for(let k=0;k<pts.length-1;k++){const f=segFrac(v,pts[k],pts[k+1]),d=distM(v.lat,v.lon,pts[k][1]+(pts[k+1][1]-pts[k][1])*f,pts[k][2]+(pts[k+1][2]-pts[k][2])*f);if(d<bd){bd=d;p=k+f}if(d<=300)near.push({d,p:k+f,s:tmS[k]+(tmS[k+1]-tmS[k])*f})}
  if(near.length>1){const c=near.reduce((a,b)=>Math.abs(b.s-rec0)<Math.abs(a.s-rec0)?b:a);p=c.p;bd=c.d}
  const cut=Math.min(pts.length-1,Math.floor(p)),ll=a=>[a[1],a[2]];
  m._trip={ti,cut,date:TT.date};   // read by the "Are you on this bus?" card (onbus.js) to offer the next stops
  let done=pts.slice(0,cut+1).map(ll),ahead=pts.slice(cut).map(ll);
  {const key=tr[7];   // along the road when the trip has a saved shape; otherwise the stop-to-stop line above
   if(key&&API){
     const sp=SHPC.get(key);
     if(sp){const ln=shapeSlice(key,[pts[0][1],pts[0][2]],[pts[pts.length-1][1],pts[pts.length-1][2]]);
       if(ln&&ln.length>2){let bi=0,bd2=1e12;ln.forEach((q,i)=>{const d=distM(v.lat,v.lon,q[0],q[1]);if(d<bd2){bd2=d;bi=i}});done=ln.slice(0,bi+1);ahead=ln.slice(bi)}}
     else if(!SHPBAD.has(key))loadShapes([key]).then(()=>{if(routeM===m&&SHPC.has(key))drawRoute()});
   }}
  if(done.length>1)L.polyline(done,{color:'#888',weight:4,opacity:.7,dashArray:'6 6',interactive:false}).addTo(routeLayer);
  L.polyline(ahead,{color:'#1a73e8',weight:5,opacity:.8,interactive:false}).addTo(routeLayer);
  // Delay: where the timetable says the bus should be right now versus where it is.
  const tm=tr[6],k0=Math.min(cut,tm.length-2),sched=k0>=0?tm[k0]+(tm[k0+1]-tm[k0])*(p-k0):tm[0];
  const rec=v.time&&!isNaN(+new Date(v.time))?ukSvc(new Date(v.time)):ukSvc(new Date());
  const delay=bd<300?rec-sched:null,dmin=delay==null?null:Math.round(delay/60);
  m._late=dmin==null?null:Math.abs(delay)<90?'on time':dmin>0?dmin+' min late':-dmin+' min early';
  if(m._tip&&m._late){const old=m._tip.querySelector&&m._tip.querySelector('.late');if(old)old.remove();const q=document.createElement('div');q.className='late '+(/late/.test(m._late)?'l-late':'l-ok');q.style.cssText='font-weight:600;margin-top:3px';q.textContent='Running '+m._late;m._tip.append(q);if(m.isPopupOpen())m.getPopup().update()}
  const nxk=Math.min(cut+1,pts.length-1);
  pts.forEach((a,k)=>L.circleMarker(ll(a),{radius:k<=cut?4:6,weight:1.5,color:'#fff',fillColor:k<=cut?'#999':'#1a73e8',fillOpacity:1,interactive:false}).addTo(routeLayer));
  try{if(typeof jLayer!=='undefined'&&jLayer)jLayer.eachLayer(l=>{if(l.bringToFront)l.bringToFront()})}catch(e){}   // the plan's own part of the route stays on top of the bus's full route
  // The stop list in the bottom panel: times are the timetable plus how late the bus is running.
  if(m._tip){
    const oldl=m._tip.querySelector('.stops');if(oldl)oldl.remove();
    const list=document.createElement('div');list.className='stops';
    // Stops already passed are collapsed behind a toggle (remembered per bus across refreshes).
    const npast=cut+1;
    if(npast>=1){
      const tg=document.createElement('button');tg.className='pasttg';
      const lab=()=>(m._showPast?'▾ Hide ':'▸ Show ')+npast+' earlier stop'+(npast>1?'s':'');
      tg.textContent=lab();
      tg.onclick=()=>{m._showPast=!m._showPast;tg.textContent=lab();list.classList.toggle('showpast',!!m._showPast)};
      list.append(tg);
    }
    list.classList.toggle('showpast',!!m._showPast);
    pts.forEach((a,k)=>{
      const r=document.createElement('div');r.className='sr'+(k<=cut?' passed':k===nxk?' next':'');
      const t=document.createElement('span');t.className='t';t.textContent=hhmm(tm[k]);
      // Bus running late or early: its expected time in brackets next to the timetable time.
      if(k>cut&&delay!=null&&Math.abs(delay)>=90){const e=document.createElement('span');e.className='exp'+(delay<0?' early':'');e.textContent=' ('+hhmm(tm[k]+Math.max(delay,-(srv.cfg.early!=null?srv.cfg.early:180)))+')';t.append(e)}
      const nm=document.createElement('span');nm.className='n';nm.textContent=a[3]+scode(a);
      r.append(t,nm);
      if(k>cut){
        const si=tr[5][k],bell=document.createElement('button');bell.textContent='🔔';bell.title='Alert me when this bus is about 3 minutes from here';bell.setAttribute('aria-label',bell.title);demoOff(bell);
        bell.className=isWatched(si,ti,tr)?'bell on':'bell';
        bell.onclick=async()=>{await toggleAlert(si,ti,tr);bell.className=isWatched(si,ti,tr)?'bell on':'bell'};
        r.append(bell);
      }
      list.append(r);
    });
    m._tip.append(list);
    if(m.isPopupOpen())m.getPopup().update();
  }
  const nx=pts[nxk];
  routeInfo=`${m._line||'bus'} next stop: ${nx[3]}`;routeLate=m._late||'';
  raiseBuses();
}
// How many stops before stop number j on this trip is the bus, if it is on the route near here, has not passed j,
// and is travelling in the trip's direction? Otherwise null.
function approach(tr,v,j){
  const idx=tr[5];let best=null;
  for(let k=0;k+1<idx.length;k++){
    const a=TT.stops[idx[k]],b=TT.stops[idx[k+1]],f=segFrac(v,a,b),dd=distM(v.lat,v.lon,a[1]+(b[1]-a[1])*f,a[2]+(b[2]-a[2])*f);
    if(!best||dd<best.dd)best={dd,p:k+f,k};
  }
  if(!best||best.dd>300||best.p>j+0.02||j-best.p>30)return null;
  if(!isNaN(v.bearing)){
    const a=TT.stops[idx[best.k]],b=TT.stops[idx[best.k+1]],sb=bearingTo(a[1],a[2],b[1],b[2]);
    let d=Math.abs(v.bearing-sb)%360;if(d>180)d=360-d;
    if(d>100)return null;
  }
  return j-best.p;
}
function rowsFor(si,buses){
  const now=ukSvc(new Date()),rows=[];
  // Ignore stale reports: only buses recorded within the max age count as live.
  buses=(buses||[]).filter(b=>!b.time||isNaN(+new Date(b.time))||Date.now()-new Date(b.time)<=MAXAGE*1000);
  const live=matchLive(buses);
  for(const ti of tripsAt.get(si)||[]){
    const tr=TT.trips[ti],j=tr[5].indexOf(si),ts=tr[6][j],v=live.get(ti);
    let eta=ts-now,ok=false,delay=0,near=false;
    if(v){const e=estimate(tr,v,j);if(e==='passed')continue;if(e){delay=e.delay;eta=ts+Math.max(0,delay)-now;ok=true}else near=true}
    // eta already includes how late the bus is running when that is known (ts+delay-now), otherwise it is the scheduled time.
    // Once that time has passed (1 minute of grace so a bus at the stop still shows "Due") the trip is not shown.
    // A bus that is live on this trip is listed however far away; scheduled-only trips get a 1 hour window.
    if(eta<-60||(!v&&ts>now+3600))continue;
    rows.push({ti,tr,ts,eta,ok,delay,near,v});
  }
  rows.sort((a,b)=>a.eta-b.eta);
  // Trips with no bus matched by schedule: give each the nearest live bus on the same route that is still
  // heading towards this stop (not yet past it, and pointing the same way as the route), earliest trip first.
  const used=new Set(rows.filter(r=>r.v).map(r=>r.v.id));
  for(const r of rows){
    if(r.v)continue;
    const line=String(r.tr[0]).toLowerCase(),j=r.tr[5].indexOf(si);let best=null;
    for(const b of buses||[]){
      if(!b.id||used.has(b.id)||String(b.line||'').toLowerCase()!==line)continue;
      const g=approach(r.tr,b,j);if(g!=null&&(best==null||g<best.g))best={b,g};
    }
    if(best){r.v=best.b;r.guess=true;used.add(best.b.id)}
  }
  return rows.filter(r=>r.v||r.ts>=now-60);
}
// Alerts from a plan card: Remind (about 3 min before the first bus) or Leave alert (walk to the first stop + 5 min to set off).
// alertInfo must run inside W() so tomorrow's timetable is the one in use; planAlert then needs no timetable.
function alertInfo(l0){const si=l0.tr[5][l0.a],st=TT.stops[si];return{sid:st[0],sname:stopName(si),route:l0.tr[0],head:l0.tr[1]||'?',origin:l0.tr[3],start:l0.tr[4],date:jny.day?ukTomorrow():TT.date,at:l0.tr[6][l0.a]}}
const alertKey=(i,leave)=>[i.sid,i.route,i.origin,i.start,i.date].join('|')+(leave?'|leave':'');
const alertOn=(i,leave)=>srv.alerts.some(a=>akey(a)===alertKey(i,leave));
async function planAlert(i,leave,wmin){
  const ex=srv.alerts.find(a=>akey(a)===alertKey(i,leave)),nm=(jny.day?'tomorrow ':'')+`${i.route} at ${i.sname}`;
  try{
    if(ex){const res=await api('DELETE','/alerts/'+ex.id);srv.alerts=res.alerts;toastMsg((leave?'Leave alert':'Alert')+' removed: '+nm);return}
    let lead=0;
    if(leave){
      lead=wmin*60+readySecs();const left=i.at+(jny.day?86400:0)-ukSecs(new Date());
      if(left<=lead){toastMsg(`Too late for a leave alert: the bus is ${Math.max(0,Math.round(left/60))} min away and you need to allow ${Math.round(lead/60)}.`);return}
    }
    const res=await api('POST','/alerts',{stop:i.sid,route:i.route,origin:i.origin,start:i.start,date:i.date,...(leave?{lead,label:`${jny.day?'Tomorrow: ':''}${i.route} at ${i.sname}${wmin?` (walk ${wmin} min)`:''}`}:{label:`${jny.day?'Tomorrow: ':''}${i.route} to ${i.head} at ${i.sname}`})});
    srv.alerts=res.alerts;srv.notify=res.notify;drawAlerts();
    toastMsg(leave?`Leave alert set: ${nm} (see Alerts). I'll tell you ${Math.round(lead/60)} min before the bus (${wmin} min walk + ${readySecs()/60} min to set off).`:`Alert set: ${nm}, about 3 min before the bus (see Alerts)`);
  }catch(e){toastMsg('Could not set the alert: '+(e&&e.message||'error'))}
}
// Get off alerts for a plan: one per bus, at the stop where you leave it. offList must run inside W() (like alertInfo) so stop codes and names come from the right day's timetable.
const offList=(legs,date)=>legs.map(lg=>{const si=lg.tr[5][lg.b],code=TT.stops[si][0];return{code,name:stopName(si),tr:lg.tr,at:lg.tr[6][lg.b],key:[code,lg.tr[0],lg.tr[3],lg.tr[4],date].join('|')+'|off'}});
const offOn=offs=>!!API&&offs.some(o=>srv.alerts.some(x=>akey(x)===o.key));
async function toggleOff(offs,date,day){
  try{
    const have=offs.filter(o=>srv.alerts.some(x=>akey(x)===o.key));
    if(have.length){
      for(const o of have){const ex=srv.alerts.find(x=>akey(x)===o.key);if(ex){const res=await api('DELETE','/alerts/'+ex.id);srv.alerts=res.alerts}}
      drawAlerts();toastMsg(have.length>1?'Get off alerts removed':'Get off alert removed: '+have[0].name);return;
    }
    const now=ukSecs(new Date()),made=[],late=[];
    for(const o of offs){
      if(o.at+(day?86400:0)-now<60){late.push(o);continue}
      const res=await api('POST','/alerts',{stop:o.code,route:o.tr[0],origin:o.tr[3],start:o.tr[4],label:`${day?'Tomorrow: ':''}Get off at ${o.name} (${o.tr[0]})`,date,off:true});
      srv.alerts=res.alerts;srv.notify=res.notify;made.push(o);
    }
    drawAlerts();
    toastMsg(made.length?`Get off alert${made.length>1?'s':''} set: ${made.map(o=>o.name).join(', ')}. I'll tell you about 3 min before ${made.length>1?'each stop':'it'} (see Alerts).${late.length?' Too late for '+late.map(o=>o.name).join(', ')+'.':''}`:'Too late: that bus has already reached your stop.');
  }catch(e){toastMsg('Could not set the get off alert: '+(e&&e.message||'error'))}
}
// Set or remove the alert for one trip at one stop (same as the 🔔 on a stop board).
async function toggleAlert(si,ti,tr,date){
  const dt=date||TT.date,st=TT.stops[si],label=(dt>ukToday()?'Tomorrow: ':'')+`${tr[0]} to ${tr[1]||'?'} at ${st[3]}`;
  if(API){
    try{
      const k=tripKey(si,tr,dt),ex=srv.alerts.find(x=>akey(x)===k);
      const res=ex?await api('DELETE','/alerts/'+ex.id):await api('POST','/alerts',{stop:st[0],route:tr[0],origin:tr[3],start:tr[4],label,date:dt});
      srv.alerts=res.alerts;srv.notify=res.notify;
    }catch(e){say('Could not reach the alert server: '+e.message)}
    drawAlerts();return;
  }
  unlockAudio();const key=si+'|'+ti;
  if(watches.has(key))watches.delete(key);
  else{watches.set(key,{si,ti,label,miss:0});try{if('Notification' in window&&Notification.permission==='default')Notification.requestPermission()}catch(e){}}
  updateWake();drawAlerts();
}
// From a stop board: show and follow the bus that is due at the stop on that row.
function followTrip(r){
  const v=r.v;if(!v)return;
  const m=markers.get((v.id||'')+'|'+v.line);
  if(m){startFollow(m);openSheet(m);return}
  // Not on the map right now (outside the view, or hidden by the route filter): go to it and follow it when it loads.
  const f=routeText();if(f.length&&!f.includes(String(v.line).toLowerCase()))setRoute('');
  wantFollow=v.id;wantSheet=true;followTries=0;
  map.setView([v.lat,v.lon],Math.max(map.getZoom(),15),{animate:false});load(true);
}
// Scheduled buses from a stop for the rest of today, or all of tomorrow, beyond the live next-hour list. Remembered while the board refreshes.
let bm={si:-1,kind:null,line:''};
const byLine=(a,b)=>String(a).localeCompare(String(b),undefined,{numeric:true});
function schedRows(si,T,ta,minTs){
  const out=[];
  for(const ti of ta.get(si)||[]){const tr=T.trips[ti],j=tr[5].indexOf(si);if(j<0||j>=tr[5].length-1)continue;const ts=tr[6][j];if(ts>=minTs)out.push({tr:[tr[0],tr[1]],ts,ok:false})}
  return out.sort((a,b)=>a.ts-b.ts||byLine(a.tr[0],b.tr[0]));
}
function moreBoard(box,si){
  if(bm.si!==si)bm={si,kind:null,line:''};
  const bar=document.createElement('div');bar.className='jsavrow';const out=document.createElement('div');out.className='bmore';
  const bt={};
  const sync=()=>{for(const k in bt)bt[k].classList.toggle('sel',bm.kind===k)};
  const fill=async()=>{
    out.innerHTML='';if(!bm.kind)return;
    const kind=bm.kind;let rows,title;
    if(kind==='today'){rows=schedRows(si,TT,tripsAt,ukSvc(new Date())-60);title='Rest of today'}
    else{
      out.textContent='Loading tomorrow…';const tb=await loadTomorrow();if(bm.kind!==kind||bm.si!==si)return;out.innerHTML='';
      if(!tb||tb.TT.date!==ukTomorrow()){out.textContent="Tomorrow's timetable is not downloaded yet. Open Settings › Map data and update it.";return}
      const ti=tb.idx.get(TT.stops[si][0]);if(ti==null){out.textContent="This stop is not in tomorrow's timetable.";return}
      rows=schedRows(ti,tb.TT,tb.tripsAt,0);title='Tomorrow';
    }
    const lines=[...new Set(rows.map(r=>r.tr[0]))].sort(byLine);
    if(bm.line&&!lines.includes(bm.line))bm.line='';
    const list=rows.filter(r=>!bm.line||r.tr[0]===bm.line);
    const h=document.createElement('div');h.className='phead2';h.textContent=`${title}: ${list.length} bus${list.length===1?'':'es'} from here`;out.append(h);
    if(lines.length>1){const w=document.createElement('div');w.className='jopt';const sel=document.createElement('select');sel.setAttribute('aria-label','Show one route');
      const o0=document.createElement('option');o0.value='';o0.textContent='All routes';sel.append(o0);
      for(const l of lines){const o=document.createElement('option');o.value=l;o.textContent='Route '+l;if(l===bm.line)o.selected=true;sel.append(o)}
      sel.onchange=()=>{bm.line=sel.value;fill()};w.append(sel);out.append(w)}
    if(!list.length){const d=document.createElement('div');d.className='bnone';d.textContent=kind==='today'?'No more scheduled buses today.':'No scheduled buses.';out.append(d)}
    for(const r of list.slice(0,80))out.append(miniRow(r,''));
    if(list.length>80){const d=document.createElement('div');d.className='jnote foot';d.textContent=`Showing the first 80. Pick a route above to see the rest.`;out.append(d)}
  };
  for(const [k,l] of [['today','🕒 Rest of today'],['tom','🌅 Tomorrow']]){bt[k]=pbtn(bar,l,()=>{bm.kind=bm.kind===k?null:k;if(!bm.kind)bm.line='';sync();fill()})}
  box.append(bar,out);sync();fill();
}
// Key: a bus in its own colour with a dashed outline = no recent report. Only shown on cards where a bus is dashed.
function quietKey(cls,col){
  const d=document.createElement('div');d.className=cls;d.style.cssText='display:flex;align-items:center;gap:6px';
  d.innerHTML='<svg width="26" height="16" viewBox="0 0 26 16" aria-hidden="true"><rect x="1.5" y="2.5" width="17" height="11" rx="2.500" stroke="#9aa0a6" stroke-width="1.5" stroke-dasharray="2.500 2.500"/><path d="M20.500 5 25 8l-4.500 3z" fill="#9aa0a6"/></svg><span>= no recent report</span>';
  // A lighter fill (the bus colour mixed with white) and a darker outline, so the dashes can be seen
  const mix=(c,t)=>{const m=/^#?([0-9a-f]{6})$/i.exec(c||'');if(!m)return '#bcd3f8';const n=parseInt(m[1],16),f=v=>Math.round(v+(255-v)*t);return 'rgb('+f(n>>16)+','+f((n>>8)&255)+','+f(n&255)+')'};
  const r=d.querySelector('rect');r.setAttribute('fill',mix(col||'#1a73e8',.6));r.setAttribute('stroke','#3c4043');
  return d;
}
function renderBoard(si,buses){
  const st=TT.stops[si],box=document.createElement('div');
  const h=document.createElement('b');h.className='bst';h.textContent=st[3]+scode(st);box.append(h);
  if(ttStale()){const w=document.createElement('div');w.className='jwarn';w.textContent=`The timetable is ${ttStale()} days old, so scheduled times may be wrong. Open Settings › Map data to update it.`;box.append(w)}
  {const on=offNote();if(on)box.append(on)}
  {const lb=TT.date&&TT.date===ukToday()?lastBusFrom(si):null;if(lb){const n=document.createElement('div');n.className='jnote foot';n.textContent='Last bus today: '+lastBusText(lb).replace(/^Last /,'')+'.';box.append(n)}}
  const rows=rowsFor(si,buses);
  {const q=rows.find(r=>r.v&&r.v.time&&Date.now()-new Date(r.v.time)>STALEDASH*1000);if(q)box.append(quietKey('jnote foot',colour(q.v.operator)))}   // key only when a live bus here is dashed
  {const here=disFor({stop:st[0]}),hs=new Set(here.map(d=>d.id+d.summary)),ln=[],seen=new Set();   // which disruptions are at this stop, and which only affect a line that calls here (works elsewhere on its route)
   for(const r of rows.slice(0,8))for(const d of disFor({line:r.tr[0],op:r.tr[2]})){const k=d.id+d.summary;if(!hs.has(k)&&!seen.has(k)){seen.add(k);ln.push(r.tr[0])}}
   const dch=disChip(disUnion(here,...rows.slice(0,8).map(r=>disFor({line:r.tr[0],op:r.tr[2]}))));
   if(dch){box.append(dch);if(ln.length){const ls=[...new Set(ln)].slice(0,3),n=document.createElement('div');n.className='jnote foot';n.textContent=(here.length?'Some are':'It is')+' shown because '+(ls.length>1?'routes ':'route ')+ls.join(', ')+' has works somewhere on its route, not at this stop.';box.append(n)}}}
  if(!rows.length){const d=document.createElement('div');d.className='bnone';d.textContent='No buses in the next hour.';box.append(d)}
  // First 8 rows, plus any row with a live bus so a tracked bus is never cut off the end of a busy stop.
  for(const r of rows.filter((r,i)=>i<8||r.v)){
    const d=document.createElement('div');d.className='brow';
    const mins=Math.max(0,Math.round(r.eta/60)),when=r.eta<45?'Due':mins+' min';
    const a=document.createElement('span');a.className='rt';a.textContent=r.tr[0];a.style.background=tagCol(r.tr[0]);
    const mid=document.createElement('div');mid.className='bmid';
    const dn=document.createElement('b');dn.textContent='to '+(r.tr[1]||'?');
    const sub=document.createElement('small');
    if(r.ok){const m=Math.round(r.delay/60);sub.textContent=`scheduled ${hhmm(r.ts)}${m>=2?' · '+m+' min late':m<=-2?' · running early':' · on time'}`;if(m>=2)sub.className='late'}
    else sub.textContent=r.guess?'nearest bus heading here':r.near?'bus is on its way':'scheduled';
    mid.append(dn,sub);
    const eta=document.createElement('span');eta.className='eta'+(r.ok?' live':'')+(r.ok&&r.eta<45?' due':'');eta.textContent=r.ok?when:hhmm(r.ts);
    d.append(a,mid,eta);
    // A bus that is live and matched to this trip can be shown and followed from here.
    if(r.v){
      a.style.cursor='pointer';a.title='Show and follow this bus';
      const go=document.createElement('button');go.className='follow sm';go.textContent=r.guess?'Follow nearest':'Follow';go.title=r.guess?'Show and follow the nearest bus heading to this stop':'Show and follow this bus';
      a.onclick=go.onclick=()=>followTrip(r);d.append(go);
    }else{
      // No live bus matched to this trip yet: tapping shows the buses on this route so you can see what is coming.
      a.style.cursor='pointer';a.title='Show the buses on this route';
      const go=document.createElement('button');go.className='follow sm grey';go.textContent='Show buses';go.title='Show the buses on this route';
      a.onclick=go.onclick=()=>{setRoute(r.tr[0]);if(map.getZoom()>15)map.setZoom(15);say(`Showing route ${r.tr[0]} buses. This one is not live yet, so it may not be on the map.`)};d.append(go);
    }
    const key=si+'|'+r.ti,bell=document.createElement('button');bell.textContent='🔔';bell.title='Tell me when it is about 3 minutes away';bell.setAttribute('aria-label',bell.title);demoOff(bell);bell.className=isWatched(si,r.ti,r.tr)?'bell on':'bell';
    bell.onclick=async()=>{
      if(API){
        try{
          const k=tripKey(si,r.tr),ex=srv.alerts.find(x=>akey(x)===k);
          const res=ex?await api('DELETE','/alerts/'+ex.id):await api('POST','/alerts',{stop:st[0],route:r.tr[0],origin:r.tr[3],start:r.tr[4],label:`${r.tr[0]} to ${r.tr[1]||'?'} at ${st[3]}`,date:TT.date});
          srv.alerts=res.alerts;srv.notify=res.notify;
        }catch(e){say('Could not reach the alert server: '+e.message)}
        bell.className=isWatched(si,r.ti,r.tr)?'bell on':'bell';drawAlerts();return;
      }
      unlockAudio();
      if(watches.has(key))watches.delete(key);
      else{watches.set(key,{si,ti:r.ti,label:`${r.tr[0]} to ${r.tr[1]||'?'} at ${st[3]}`,miss:0});try{if('Notification' in window&&Notification.permission==='default')Notification.requestPermission()}catch(e){}}
      bell.className=watches.has(key)?'bell on':'bell';updateWake();drawAlerts();
    };
    d.append(bell);
    box.append(d);
  }
  moreBoard(box,si);
  box.append(reportBtn(()=>[`Stop board: ${st[3]}${scode(st)}`,'Shown rows: '+rows.slice(0,8).map(r=>`${r.tr[0]} ${hhmm(r.ts)}`).join(', '),'What I expected: (write here)'],'⚑ Report wrong times'));
  const n=document.createElement('div');n.style.cssText='font-size:11px;color:#777;margin-top:4px';
  n.textContent=(TT.date!==ukDate()?`Timetable is from ${TT.date}: run the nightly job. `:'')+'Live = timetable plus how late the bus is running. Can be a minute or two out.';
  box.append(n);
  const plr=document.createElement('div');plr.className='bacts';
  for(const [key,txt] of [['from','🧭 Plan from here'],['to','🧭 Plan to here']]){const b=document.createElement('button');b.className='follow grey2';b.textContent=txt;b.onclick=()=>planWith(key,st[1],st[2],st[3]+scode(st),si);plr.append(b)}
  box.append(plr);
  const pr=document.createElement('div');pr.className='tiles';   // Save, Home, Work: three small tiles
  const tile=(icon,txt,full)=>{const b=document.createElement('button');b.className='follow grey2 tile';b.innerHTML='<i></i><span></span>';b.querySelector('i').textContent=icon;b.querySelector('span').textContent=txt;b.title=b.ariaLabel=full;return b};
  {
    const fb=document.createElement('button');fb.className='follow grey2 tile';fb.innerHTML='<i></i><span></span>';
    const has=()=>favStops().some(x=>x.id===st[0]),lab=()=>{fb.querySelector('i').textContent=has()?'⭐':'☆';fb.querySelector('span').textContent=has()?'Saved':'Save';fb.title=fb.ariaLabel=has()?'Saved. Tap to remove this stop':'Save this stop'};lab();
    fb.onclick=()=>{if(has())places.stops=favStops().filter(x=>x.id!==st[0]);else{if(favStops().length>=20){say('You can save up to 20 stops.');return}favStops().push({id:st[0],name:st[3]+scode(st)})}savePlaces();lab();drawChips()};
    pr.append(fb);
  }
  for(const [kind,icon,name] of [['home','🏠','Home'],['work','💼','Work']]){
    const hb=tile(icon,name,'');
    const set=()=>places[kind]===st[0],lab=()=>{hb.querySelector('span').textContent=set()?name+' ✓':name;hb.title=hb.ariaLabel=set()?`This is your ${name.toLowerCase()} stop. Tap to clear`:`Set as your ${name.toLowerCase()} stop`};lab();
    hb.onclick=()=>{if(set())delete places[kind];else places[kind]=st[0];savePlaces();lab();drawChips()};
    pr.append(hb);
  }
  box.append(pr);
  return box;
}

async function goStop(id){
  if(!await loadTT())return;
  const si=TT.stops.findIndex(x=>x[0]===id);if(si<0)return;
  const st=TT.stops[si];map.setView([st[1],st[2]],17);addStop(si);const m=stopMk.get(si);if(m)m.openPopup();
}
const watches=new Map(),stopMk=new Map();let lastMe=null,nearBusy=false;
const alertb=document.getElementById('alertb');
alertb.onclick=()=>{alertb.hidden=true};
let audio=null;
function unlockAudio(){try{if(!audio)audio=new (window.AudioContext||window.webkitAudioContext)();if(audio.state==='suspended')audio.resume()}catch(e){}}
function beep(){
  try{
    if(!audio)return;
    for(let i=0;i<3;i++){const o=audio.createOscillator(),g=audio.createGain();o.frequency.value=880;g.gain.value=.2;o.connect(g);g.connect(audio.destination);o.start(audio.currentTime+i*.45);o.stop(audio.currentTime+i*.45+.25)}
  }catch(e){}
}
function showAlert(txt){
  alertb.textContent='🔔 '+txt;alertb.hidden=false;
  try{navigator.vibrate&&navigator.vibrate([400,200,400,200,400])}catch(e){}
  beep();
  try{if('Notification' in window&&Notification.permission==='granted')new Notification('Bus coming',{body:txt})}catch(e){}
  clearTimeout(showAlert.t);showAlert.t=setTimeout(()=>{alertb.hidden=true},30000);
}
