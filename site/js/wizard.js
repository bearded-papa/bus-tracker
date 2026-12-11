// ---- First-run wizard: shown once after an account's first sign-in. Admins connect the bus data and add map areas for everyone;
// other people set their walking pace and see what alerts need. What is left over (optional keys, alerts, the tour) waits in a "Finish setting up" checklist on the map.
// Progress is kept on the account (srv.me.setup = {done, steps}) so it follows the person to any phone or laptop.
const WIZKEYS={
  bods:{name:'Bus data key',req:true,why:'Gives the live bus positions and the timetable. It is free.',url:'https://data.bus-data.dft.gov.uk/',go:'Open the Bus Open Data Service',
    how:['Register for a free account on the Bus Open Data Service site.','Sign in and open Account Settings.','Copy your API key and paste it below.']},
  os:{name:'Place search key',req:false,why:'Lets the planner search for streets, places and postcodes. It is free. Without it, place search uses other free services.',url:'https://osdatahub.os.uk/',go:'Open OS Data Hub',
    how:['Sign up for a free OS Data Hub account.','Open the API Dashboard, then My Projects, then Create a new project.','Choose Add an API to this project and add OS Names API.','Copy the project API key and paste it below.']},
  ors:{name:'Walking routes key',req:false,why:'A backup for walking directions when the main walking service is down. It is free.',url:'https://openrouteservice.org/dev/#/signup',go:'Open openrouteservice',
    how:['Sign up for a free openrouteservice account.','Open your dashboard and request a free token.','Copy the key and paste it below.']}
};
let wizSteps=[],wizI=0,wizKeys=null,wizAreas=null,wizTimer=null,wizRegion='',wizPick=new Set(),wizNote='',wizSkipArm=false,wizSheet='';
const wizEl=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
const wizSetup=()=>(srv.me&&srv.me.setup)||{};
const wizSeen=()=>new Set(wizSetup().steps||[]);
async function wizSave(p){try{const r=await api('POST','/auth/setup-progress',p,true);if(srv.me)srv.me.setup=r.setup||{}}catch(e){}}
function wizMark(id){const s=wizSeen();s.add(id);return wizSave({steps:[...s]})}
function wizBox(){let t=document.getElementById('tour');if(!t){t=document.createElement('div');t.id='tour';t.setAttribute('role','dialog');t.setAttribute('aria-modal','true');document.body.append(t)}t.setAttribute('aria-label','First-run set-up');t.dataset.w='1';t.hidden=false;return t}
function wizClose(){const t=document.getElementById('tour');if(t){t.hidden=true;delete t.dataset.w}clearTimeout(wizTimer);try{localStorage.setItem('bt-tour','1')}catch(e){}}
const wizAdmin=()=>!!(srv.me&&srv.me.admin);
const wizInstalled=()=>(wizAreas&&wizAreas.areas||[]).filter(a=>a.installed);

async function wizardMaybe(){
  if(!API||!srv.me||srv.me.pending||srv.me.disabled)return;
  if(wizSetup().done){wizList();return}
  await wizLoad();const ks=k=>wizKeys&&wizKeys[k]&&wizKeys[k].set;
  wizSteps=wizAdmin()?['welcome',...(ks('bods')?[]:['bods']),'areas',...(ks('os')?[]:['os']),...(ks('ors')?[]:['ors']),'alerts','tour']:['welcome','pace','alerts','tour'];
  wizI=0;wizDraw();
}
async function wizLoad(){
  try{wizAreas=await api('GET','/areas',undefined,true)}catch(e){wizAreas=null}
  if(wizAdmin()){try{wizKeys=await api('GET','/keys',undefined,true)}catch(e){wizKeys=null}}
}
function wizDraw(){
  const t=wizBox();t.innerHTML='';const c=wizEl('div','tcard wiz');t.append(c);clearTimeout(wizTimer);
  const id=wizSteps[wizI],last=wizI===wizSteps.length-1;
  const ic=wizEl('div','tic',{welcome:'👋',bods:'🔑',areas:'🗺️',os:'🔎',ors:'🥾',pace:'🚶',alerts:'🔔',tour:'🧭'}[id]||'🚌');c.append(ic);
  const body=wizEl('div','wbody');c.append(body);
  const nav=wizEl('div','tbtns');
  const back=wizEl('button','tback','Back');back.type='button';back.onclick=()=>{wizI--;wizSheet='';wizDraw()};if(!wizI)back.style.visibility='hidden';
  const next=wizEl('button','tnext',last?'Finish':'Next');next.type='button';
  const dots=wizEl('div','tdots');wizSteps.forEach((_,k)=>dots.append(wizEl('i',k===wizI?'on':'')));
  const go=async()=>{if(last){await wizFinish();return}wizI++;wizSkipArm=false;wizDraw()};
  next.onclick=go;
  const R={welcome:wizWelcome,bods:wizBods,areas:wizAreasStep,os:wizOptKey,ors:wizOptKey,pace:wizPace,alerts:wizAlerts,tour:wizTour}[id];
  R(body,{next,go,last,id});
  c.append(dots);nav.append(wizEl('span'),back,next);c.append(nav);
}
function wizWelcome(b){
  b.append(wizEl('h2','','Welcome'));
  if(wizAdmin()){
    b.append(wizEl('p','','You are the admin, so you set this up for everyone who signs in. It takes a few minutes:'));
    const u=wizEl('ul');for(const x of [wizKeys&&wizKeys.bods&&wizKeys.bods.set?'The bus data key is already set.':'Connect the bus data with a free key.','Add the map areas your people will use. This is the important one.','Then optional extras: place search, walking routes, alerts and a short tour. Skip any you want to leave for later.'])u.append(wizEl('li','',x));b.append(u);
  }else{
    b.append(wizEl('p','','A few quick steps: walking pace, alerts and a short tour. Skip any you want to leave for later. You can change everything in Settings.'));
    if(wizAreas&&!wizInstalled().length&&!(wizAreas.legacy))b.append(wizEl('div','wwarn','No map areas have been added yet, so the map will be empty. Ask your admin to add the areas you travel in.'));
  }
}
function wizKeySheet(b,k,done){
  const K=WIZKEYS[k];b.append(wizEl('h2','',K.name));b.append(wizEl('p','',K.why+(K.req?'':' Optional.')));
  const ol=wizEl('ol','wsteps');for(const x of K.how)ol.append(wizEl('li','',x));b.append(ol);
  const a=wizEl('a','wlink',K.go+' ↗');a.href=K.url;a.target='_blank';a.rel='noopener noreferrer';b.append(a);
  const i=wizEl('input','win');i.placeholder='Paste the key here';i.autocomplete='off';i.autocapitalize='off';i.spellcheck=false;i.setAttribute('aria-label',K.name);b.append(i);
  const msg=wizEl('div','wmsg');b.append(msg);
  const row=wizEl('div','wrow');const ts=wizEl('button','wsec','Test');ts.type='button';const sv=wizEl('button','wpri','Save key');sv.type='button';row.append(ts,sv);b.append(row);
  const show=(t,ok)=>{msg.textContent=t;msg.className='wmsg '+(ok?'ok':'bad')};
  ts.onclick=async()=>{if(!i.value.trim()){show('Paste the key first.',false);return}ts.disabled=true;show('Testing…',true);try{const r=await api('POST','/keys/test',{k,value:i.value.trim()});show(r.msg||(r.ok?'The key works.':'The key was not accepted.'),!!r.ok)}catch(e){show('Could not test: '+(e.detail||e.message),false)}ts.disabled=false};
  sv.onclick=async()=>{if(!i.value.trim()){show('Paste the key first.',false);return}sv.disabled=true;try{await api('POST','/keys',{[k]:i.value.trim()});wizKeys=await api('GET','/keys',undefined,true);await wizMark(k);i.value='';done()}catch(e){show('Could not save: '+(e.detail||e.message),false);sv.disabled=false}};
}
function wizBods(b,o){
  if(wizKeys&&wizKeys.bods&&wizKeys.bods.set){b.append(wizEl('h2','','Bus data key'),wizEl('p','','The key is saved. Next, add your areas.'));return}
  wizKeySheet(b,'bods',()=>{wizSteps=wizSteps.filter(x=>x!=='bods');wizDraw()});
  o.next.textContent='Skip for now';
}
// the areas step: pick towns, download, wait for the build
function wizAreasStep(b,o){
  b.append(wizEl('h2','','Add areas for everyone'));
  b.append(wizEl('p','','People only see buses, stops and journeys for the areas you add here. Add every town or city your people will travel in. You can add more later in Settings, Map data.'));
  if(!wizAreas){b.append(wizEl('div','wwarn','Could not reach the server. Try again in a moment.'));return}
  const inst=wizInstalled(),job=wizAreas.job||{},busy=!!job.running;
  if(inst.length){const w=wizEl('div','wchips');for(const a of inst)w.append(wizEl('span','wchip',a.name));b.append(wizEl('small','','Added so far'),w)}
  if(!wizAreas.key&&!(wizKeys&&wizKeys.bods&&wizKeys.bods.set))b.append(wizEl('div','wwarn','Downloads need the bus data key. Go back and add it first.'));
  if(busy){
    const pc=job.total?Math.round(100*job.done/job.total):0;b.append(wizEl('div','wmsg ok','Working: '+(job.stage||job.phase||'downloading')+(job.total?' ('+pc+'%)':'…')+' This can take several minutes. You can leave this open.'));
    wizTimer=setTimeout(async()=>{try{wizAreas=await api('GET','/areas',undefined,true)}catch(e){}if(document.getElementById('tour')&&!document.getElementById('tour').hidden&&wizSteps[wizI]==='areas')wizDraw()},3000);
    o.next.textContent='Next';return;
  }
  if(job.error)b.append(wizEl('div','wwarn','The last download failed: '+job.error));
  const regs=wizAreas.regions||[];if(!wizRegion)wizRegion=(regs[0]||{}).slug||'';
  const sel=wizEl('select','win');sel.setAttribute('aria-label','Region');for(const r of regs){const op=wizEl('option','',r.name);op.value=r.slug;if(r.slug===wizRegion)op.selected=true;sel.append(op)}sel.onchange=()=>{wizRegion=sel.value;wizDraw()};b.append(sel);
  const list=wizEl('div','wlist');
  for(const a of wizAreas.areas.filter(x=>x.region===wizRegion)){
    const l=wizEl('label','wchk');const cb=document.createElement('input');cb.type='checkbox';cb.checked=a.installed||wizPick.has(a.id);cb.disabled=a.installed;
    cb.onchange=()=>{cb.checked?wizPick.add(a.id):wizPick.delete(a.id);dl.textContent=wizPick.size?'Download '+wizPick.size+' area'+(wizPick.size>1?'s':''):'Pick a town'};
    l.append(cb,wizEl('span','',a.name+(a.installed?' (added)':'')));list.append(l)}
  b.append(list);
  const dl=wizEl('button','wpri',wizPick.size?'Download '+wizPick.size+' area'+(wizPick.size>1?'s':''):'Pick a town');dl.type='button';
  dl.onclick=async()=>{if(!wizPick.size)return;dl.disabled=true;try{wizAreas=await api('POST','/areas/install',{ids:[...wizPick]});wizPick.clear();wizDraw()}catch(e){wizNote='Could not start: '+(e.detail||e.message);dl.disabled=false;b.append(wizEl('div','wwarn',wizNote))}};
  b.append(dl);
  if(!inst.length){
    o.next.onclick=()=>{if(!wizSkipArm){wizSkipArm=true;o.next.textContent='Next anyway';wizNoteShow(b);return}o.go()};
    if(wizSkipArm){o.next.textContent='Next anyway';wizNoteShow(b)}else o.next.textContent='Next';
  }
}
function wizNoteShow(b){if(!b.querySelector('.wskip'))b.append(wizEl('div','wwarn wskip','No areas added yet: everyone will see an empty map. Tap Next anyway to leave it for now. It stays in the bar at the bottom.'))}
function wizOptKey(b,o){
  const k=o.id;wizKeySheet(b,k,()=>{wizI++;wizSkipArm=false;wizDraw()});o.next.textContent='Skip';
}
function wizPace(b){
  b.append(wizEl('h2','','Walking pace'),wizEl('p','','Used for every walking time in your plans. You can change it any time in Plan, Options.'));
  const cur=(()=>{try{return +localStorage.getItem('bt-pace')||WALKBASE}catch(e){return WALKBASE}})(),row=wizEl('div','wrow');
  for(const [v,n,d] of [[1,'Slower','60 m a minute'],[1.25,'Normal','75 m a minute'],[1.5,'Faster','90 m a minute']]){const x=wizEl('button',v===cur?'wsec on':'wsec',n);x.type='button';x.title=d;x.onclick=()=>{WALKSPD=v;try{localStorage.setItem('bt-pace',String(v))}catch(e){}wizDraw()};row.append(x)}
  b.append(row,wizEl('small','','Normal is 75 metres a minute (2.8 mph).'));
}
function wizAlerts(b,o){
  b.append(wizEl('h2','','Alerts'),wizEl('p','','Reminders, leave alerts and get-off alerts can show on this device, and reach your phone through a notification service your admin runs (Gotify or ntfy).'));
  const msg=wizEl('div','wmsg'),row=wizEl('div','wrow');
  const granted='Notification' in window&&Notification.permission==='granted';
  const on=wizEl('button','wpri',granted?'Browser alerts are on':'Turn on browser alerts');on.type='button';
  on.onclick=async()=>{if(!('Notification' in window)){msg.textContent='This browser cannot show alerts.';msg.className='wmsg bad';return}try{const p=Notification.permission==='granted'?'granted':await Notification.requestPermission();if(p==='granted'){await wizMark('alerts');on.textContent='Browser alerts are on';msg.textContent='Done. Phone alerts through Gotify or ntfy are set up in Settings, Notifications.';msg.className='wmsg ok';o.next.textContent='Next'}else{msg.textContent='Alerts were not allowed. You can change that in the browser settings.';msg.className='wmsg bad'}}catch(e){msg.textContent='Could not turn them on.';msg.className='wmsg bad'}};
  const st=wizEl('button','wsec','Open notification settings');st.type='button';
  st.onclick=async()=>{await wizMark('alerts');await wizFinish();try{openPage('settings')}catch(e){}};
  b.append(on,st,msg);
  o.next.textContent=wizSeen().has('alerts')?'Next':'Skip';
}
function wizTour(b,o){
  b.append(wizEl('h2','','Quick tour'),wizEl('p','','A few short cards on the map, stop boards, planning a journey, saved places and alerts. It takes about a minute, and you can replay it any time from the menu.'));
  const go=wizEl('button','wpri','Take the tour');go.type='button';go.onclick=async()=>{await wizMark('tour');await wizFinish();startTour(0)};b.append(go);
  o.next.textContent='Finish';
}
async function wizFinish(){
  await wizSave({done:true});wizClose();wizList();
  if(wizAdmin()&&wizInstalled().length){const a=wizInstalled()[0];try{map.setView([a.lat,a.lon],12);persistNow()}catch(e){}}
}

// ---- the "Finish setting up" checklist, a small card over the map ----
function wizItems(){
  const seen=wizSeen(),k=wizKeys||{},it=[];
  if(wizAdmin()){
    if(!(k.bods&&k.bods.set))it.push(['bods','Add the bus data key','Needed',()=>wizOpenSheet('bods')]);
    if(!wizInstalled().length)it.push(['areas','Add areas for your users','Needed',()=>wizReopen('areas')]);
    if(!(k.os&&k.os.set)&&!seen.has('os-skip'))it.push(['os','Place search key','Optional',()=>wizOpenSheet('os')]);
    if(!(k.ors&&k.ors.set)&&!seen.has('ors-skip'))it.push(['ors','Walking routes key','Optional',()=>wizOpenSheet('ors')]);
  }
  if(!seen.has('alerts'))it.push(['alerts','Set up alerts','Optional',async()=>{await wizMark('alerts');try{openPage('settings')}catch(e){}}]);
  if(!seen.has('tour'))it.push(['tour','Take the tour','Optional',async()=>{await wizMark('tour');wizBoxHide();startTour(0)}]);
  return it;
}
function wizBoxHide(){const l=document.getElementById('wizlist');if(l)l.hidden=true}
function wizOpenSheet(k){const t=wizBox();t.innerHTML='';const c=wizEl('div','tcard wiz');t.append(c);const b=wizEl('div','wbody');c.append(b);
  wizKeySheet(b,k,()=>{wizClose();wizList()});
  const nav=wizEl('div','tbtns');const cl=wizEl('button','tskip','Close');cl.type='button';cl.onclick=()=>{wizClose();wizList()};
  if(!WIZKEYS[k].req){const sk=wizEl('button','tback','Not now');sk.type='button';sk.onclick=async()=>{await wizMark(k+'-skip');wizClose();wizList()};nav.append(cl,sk)}else nav.append(cl);c.append(nav)}
async function wizReopen(id){await wizLoad();wizSteps=[id];wizI=0;wizDraw();const n=document.querySelector('#tour .tnext');if(n){n.textContent='Close';n.onclick=()=>{wizClose();wizList()}}}
let wizOpen=false;
async function wizList(){
  if(!srv.me||wizSeen().has('hide'))return wizBoxHide();
  await wizLoad();const items=wizItems();let l=document.getElementById('wizlist');
  if(!items.length){if(l)l.hidden=true;return}
  if(!l){l=wizEl('div');l.id='wizlist';document.body.append(l);setInterval(()=>{l.style.display=(pageOpen||document.getElementById('tour')&&!document.getElementById('tour').hidden)?'none':''},800)}
  l.hidden=false;l.innerHTML='';
  const pill=wizEl('button','wpill','Finish setting up · '+items.length+' left');pill.type='button';pill.setAttribute('aria-expanded',String(wizOpen));l.append(pill);
  pill.onclick=()=>{wizOpen=!wizOpen;wizList()};
  if(wizOpen){const card=wizEl('div','wcard');
    for(const [id,t,tag,fn] of items){const r=wizEl('button','wrw');r.type='button';r.append(wizEl('span','',t),wizEl('small',tag==='Needed'?'need':'',tag));r.onclick=()=>{wizOpen=false;fn()};card.append(r)}
    const hide=wizEl('button','whide','Hide this');hide.type='button';hide.onclick=async()=>{await wizMark('hide');wizOpen=false;wizBoxHide()};card.append(hide);l.append(card)}
}
