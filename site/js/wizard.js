// ---- First-run wizard: shown once after an account's first sign-in. Admins connect the bus data, add map areas for everyone and share the app;
// everyone sets how it looks, their pace, Home and Work, location and alerts. What is skipped waits in an amber bar along the top ("Finish setting up").
// Progress is kept on the account (srv.me.setup = {done, step, steps}) so it follows the person to any phone or laptop. Looks and clock are per device,
// so a device that has never been through it gets a short two-card version. Replay it from the picture menu, Help, Set-up guide.
const WIZKEYS={
  bods:{name:'Bus data key',req:true,why:'Gives the live bus positions and the timetable. It is free.',url:'https://data.bus-data.dft.gov.uk/',go:'Open the Bus Open Data Service',
    how:['Register for a free account on the Bus Open Data Service site.','Sign in and open Account Settings.','Copy your API key and paste it below.']},
  os:{name:'Place search key',req:false,why:'Lets the planner search for streets, places and postcodes. It is free. Without it, place search uses other free services.',url:'https://osdatahub.os.uk/',go:'Open OS Data Hub',
    how:['Sign up for a free OS Data Hub account.','Open the API Dashboard, then My Projects, then Create a new project.','Choose Add an API to this project and add OS Names API.','Copy the project API key and paste it below.']},
  ors:{name:'Walking routes key',req:false,why:'A backup for walking directions when the main walking service is down. It is free.',url:'https://openrouteservice.org/dev/#/signup',go:'Open openrouteservice',
    how:['Sign up for a free openrouteservice account.','Open your dashboard and request a free token.','Copy the key and paste it below.']}
};
let wizPaused=false,wizAreasErr=false,wizBgAt=0,wizSteps=[],wizI=0,wizKeys=null,wizAreas=null,wizTimer=null,wizRegion='',wizPick=new Set(),wizSkipArm=false,wizOpen=false,wizBusy=false,wizPoll=null,wizDevice=false;
const wizEl=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
const wizLS=(k,d)=>{try{return localStorage.getItem(k)||d}catch(e){return d}};
const wizLSet=(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}};
const wizSetup=()=>(srv.me&&srv.me.setup)||{};
const wizSeen=()=>new Set(wizSetup().steps||[]);
async function wizSave(p){try{const r=await api('POST','/auth/setup-progress',p,true);if(srv.me)srv.me.setup=r.setup||{}}catch(e){}}
function wizMark(id){const s=wizSeen();s.add(id);return wizSave({steps:[...s]})}
function wizBox(){let t=document.getElementById('tour');if(!t){t=document.createElement('div');t.id='tour';t.setAttribute('role','dialog');t.setAttribute('aria-modal','true');document.body.append(t)}t.setAttribute('aria-label','Set-up');t.dataset.w='1';t.hidden=false;return t}
function wizClose(){const t=document.getElementById('tour');if(t){t.hidden=true;delete t.dataset.w}clearTimeout(wizTimer);wizLSet('bt-tour','1')}
const wizAdmin=()=>!!(srv.me&&srv.me.admin);
const wizInstalled=()=>(wizAreas&&wizAreas.areas||[]).filter(a=>a.installed);
const wizKeySet=k=>!!(wizKeys&&wizKeys[k]&&wizKeys[k].set);
const wizJob=()=>(wizAdmin()&&wizAreas&&wizAreas.job&&wizAreas.job.running)?wizAreas.job:null;

function wizPlan(){
  if(wizAdmin())return['welcome',...(wizKeySet('bods')?[]:['bods']),'areas','share','look','you','places','alerts',...(wizKeySet('os')?[]:['os']),...(wizKeySet('ors')?[]:['ors']),'tour'];
  return['welcome','look','you','places','alerts','tour'];
}
async function wizardMaybe(){
  if(!API||!srv.me||srv.me.pending||srv.me.disabled)return;
  const st=wizSetup();
  if(st.done){
    wizList();wizBg();
    if(!(st.steps||[]).includes('hide')&&!wizLS('bt-devset','')){wizDevice=true;wizSteps=['look','you'];wizI=0;wizDraw()}   // a new device: its own looks and clock
    return;
  }
  if(wizAdmin()){try{wizKeys=await api('GET','/keys',undefined,true)}catch(e){wizKeys=null}}   // quick; the area list is slower, so it loads behind the first card
  wizSteps=wizPlan();wizI=Math.max(0,wizSteps.indexOf(st.step||''));wizDraw();wizBg(true);
}
// Loads the area list (and, for admins, the keys) without making anyone wait; redraws the card or bar that needs them.
async function wizBg(force){
  if(wizBusy||(!force&&Date.now()-wizBgAt<60000))return;wizBusy=true;wizBgAt=Date.now();
  try{wizAreas=await api('GET','/areas',undefined,true);wizAreasErr=false}catch(e){wizAreasErr=!wizAreas}
  if(wizAdmin()){try{wizKeys=await api('GET','/keys',undefined,true)}catch(e){}}
  wizBusy=false;
  const t=document.getElementById('tour');
  if(t&&!t.hidden&&t.dataset.w&&!wizPaused&&['welcome','areas'].includes(wizSteps[wizI]))wizDraw();
  wizList();
  clearTimeout(wizPoll);if(wizJob())wizPoll=setTimeout(()=>wizBg(true),5000);   // while a timetable builds, keep the bar's percentage fresh
}
function wizDraw(){
  const t=wizBox();t.innerHTML='';const c=wizEl('div','tcard wiz');t.append(c);clearTimeout(wizTimer);
  const id=wizSteps[wizI],last=wizI===wizSteps.length-1;
  if(!wizDevice&&id&&wizSteps.length>2)wizSave({step:id});
  c.append(wizEl('div','tic',{welcome:'👋',bods:'🔑',areas:'🗺️',share:'🔗',os:'🔎',ors:'🥾',look:'🎨',you:'🚶',places:'📍',alerts:'🔔',tour:'🧭'}[id]||'🚌'));
  const body=wizEl('div','wbody');c.append(body);
  const prog=wizEl('div','wprog');prog.append(wizEl('i'));prog.firstChild.style.width=Math.round(100*(wizI+1)/wizSteps.length)+'%';
  c.append(wizEl('div','wstepn','Step '+(wizI+1)+' of '+wizSteps.length),prog);
  const nav=wizEl('div','tbtns');
  const back=wizEl('button','tback','Back');back.type='button';back.onclick=()=>{wizI--;wizDraw()};if(!wizI)back.style.visibility='hidden';
  const next=wizEl('button','tnext',last?'Finish':'Next');next.type='button';
  const go=async()=>{if(last){await wizFinish();return}wizI++;wizSkipArm=false;wizDraw()};
  next.onclick=go;
  const R={welcome:wizWelcome,bods:wizBods,areas:wizAreasStep,share:wizShare,os:wizOptKey,ors:wizOptKey,look:wizLook,you:wizYou,places:wizPlaces,alerts:wizAlerts,tour:wizTour}[id];
  R(body,{next,go,last,id});
  nav.append(wizEl('span'),back,next);c.append(nav);
  const sk=wizEl('button','wskipall',wizDevice?'Not now':'Skip set-up');sk.type='button';sk.onclick=wizSkipAll;c.append(sk);
}
async function wizSkipAll(){if(!wizDevice)await wizSave({done:true,step:''});wizLSet('bt-devset','1');wizDevice=false;wizClose();wizPaused=false;wizList()}
async function wizFinish(){
  if(!wizDevice)await wizSave({done:true,step:''});wizLSet('bt-devset','1');wizDevice=false;wizClose();wizPaused=false;wizList();
  if(wizAdmin()&&wizInstalled().length){const a=wizInstalled()[0];try{map.setView([a.lat,a.lon],12);persistNow()}catch(e){}}
}
function wizSeg(b,label,opts,cur,pick){
  b.append(wizEl('small','wlab',label));const row=wizEl('div','wrow');
  const btns=opts.map(([v,t])=>{const x=wizEl('button',String(v)===String(cur)?'wsec on':'wsec',t);x.type='button';x.onclick=()=>{pick(v,t);btns.forEach(y=>y.classList.remove('on'));x.classList.add('on')};row.append(x);return x});b.append(row);
}
const wizMsg=(el,t,ok)=>{el.textContent=t;el.className='wmsg '+(ok?'ok':'bad')};

function wizWelcome(b){
  b.append(wizEl('h2','','Welcome'));
  if(wizAdmin()){
    b.append(wizEl('p','','You are the admin, so you set this up for everyone who signs in. It takes a few minutes:'));
    const u=wizEl('ul');for(const x of [wizKeySet('bods')?'The bus data key is already set.':'Connect the bus data with a free key.','Add the map areas your people will use. This is the important one.','Say how people reach the app and whether they can make their own account.','Then your own settings and optional extras, ending with a short tour. Skip anything you like.'])u.append(wizEl('li','',x));b.append(u);
  }else{
    b.append(wizEl('p','','A few quick steps: how it looks, walking pace, Home and Work, alerts and a short tour. Everything has a sensible default, so skip anything you like. You can change it all later in Settings.'));
    if(wizAreas&&!wizInstalled().length&&!wizAreas.legacy){
      b.append(wizEl('div','wwarn','No map areas have been added yet, so the map will be empty until your admin adds the areas you travel in.'));
      const m=wizEl('div','wmsg'),tb=wizEl('button','wsec','Tell my admin');tb.type='button';
      tb.onclick=async()=>{tb.disabled=true;try{await api('POST','/auth/ask-areas',{});wizMsg(m,'Done. Your admins have a message.',true)}catch(e){wizMsg(m,e.detail||'Could not send that.',false);tb.disabled=false}};
      b.append(tb,m);
    }
  }
}
function wizKeySheet(b,k,done){
  const K=WIZKEYS[k];b.append(wizEl('h2','',K.name));b.append(wizEl('p','',K.why+(K.req?'':' Optional.')));
  const ol=wizEl('ol','wsteps');for(const x of K.how)ol.append(wizEl('li','',x));b.append(ol);
  const a=wizEl('a','wlink',K.go+' ↗');a.href=K.url;a.target='_blank';a.rel='noopener noreferrer';b.append(a);
  const i=wizEl('input','win');i.placeholder='Paste the key here';i.autocomplete='off';i.autocapitalize='off';i.spellcheck=false;i.setAttribute('aria-label',K.name);b.append(i);
  const msg=wizEl('div','wmsg');b.append(msg);
  const row=wizEl('div','wrow');const ts=wizEl('button','wsec','Test');ts.type='button';const sv=wizEl('button','wpri','Save key');sv.type='button';row.append(ts,sv);b.append(row);
  ts.onclick=async()=>{if(!i.value.trim()){wizMsg(msg,'Paste the key first.',false);return}ts.disabled=true;wizMsg(msg,'Testing…',true);try{const r=await api('POST','/keys/test',{k,value:i.value.trim()});wizMsg(msg,r.msg||(r.ok?'The key works.':'The key was not accepted.'),!!r.ok)}catch(e){wizMsg(msg,'Could not test: '+(e.detail||e.message),false)}ts.disabled=false};
  sv.onclick=async()=>{if(!i.value.trim()){wizMsg(msg,'Paste the key first.',false);return}sv.disabled=true;try{await api('POST','/keys',{[k]:i.value.trim()});wizKeys=await api('GET','/keys',undefined,true);await wizMark(k);i.value='';done()}catch(e){wizMsg(msg,'Could not save: '+(e.detail||e.message),false);sv.disabled=false}};
}
function wizBods(b,o){
  if(wizKeySet('bods')){b.append(wizEl('h2','','Bus data key'),wizEl('p','','The key is saved. Next, add your areas.'));return}
  wizKeySheet(b,'bods',()=>{wizSteps=wizSteps.filter(x=>x!=='bods');wizDraw()});
  o.next.textContent='Skip for now';
}
function wizOptKey(b,o){wizKeySheet(b,o.id,()=>{wizSteps=wizSteps.filter(x=>x!==o.id);wizDraw()});o.next.textContent='Skip'}

// the areas step: pick towns, download, wait for the build
function wizAreasStep(b,o){
  b.append(wizEl('h2','','Add areas for everyone'));
  b.append(wizEl('p','','People only see buses, stops and journeys for the areas you add here. Add every town or city your people will travel in. You can add more later in Settings, Map data.'));
  if(!wizAreas){b.append(wizEl('div',wizAreasErr?'wwarn':'wmsg ok',wizAreasErr?'Could not reach the server. Try again in a moment.':'Loading the list of areas…'));if(wizAreasErr){const rt=wizEl('button','wsec','Try again');rt.type='button';rt.onclick=()=>{wizAreasErr=false;wizBg(true);wizDraw()};b.append(rt)}return}
  const inst=wizInstalled(),job=wizAreas.job||{},busy=!!job.running;
  if(inst.length){const w=wizEl('div','wchips');for(const a of inst)w.append(wizEl('span','wchip',a.name));b.append(wizEl('small','','Added so far'),w)}
  if(!wizAreas.key&&!wizKeySet('bods'))b.append(wizEl('div','wwarn','Downloads need the bus data key. Go back and add it first.'));
  if(busy){
    const pc=job.total?Math.round(100*job.done/job.total):0;b.append(wizEl('div','wmsg ok','Working: '+(job.stage||job.phase||'downloading')+(job.total?' ('+pc+'%)':'…')+' This can take several minutes. You can carry on with the next steps; the bar at the top shows progress.'));
    wizTimer=setTimeout(async()=>{try{wizAreas=await api('GET','/areas',undefined,true)}catch(e){}const t=document.getElementById('tour');if(t&&!t.hidden&&wizSteps[wizI]==='areas')wizDraw()},3000);
    return;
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
  dl.onclick=async()=>{if(!wizPick.size)return;dl.disabled=true;try{wizAreas=await api('POST','/areas/install',{ids:[...wizPick]});wizPick.clear();wizDraw();wizBg(true)}catch(e){dl.disabled=false;b.append(wizEl('div','wwarn','Could not start: '+(e.detail||e.message)))}};
  b.append(dl);
  if(!inst.length){
    o.next.onclick=()=>{if(!wizSkipArm){wizSkipArm=true;o.next.textContent='Next anyway';wizNoteShow(b);return}o.go()};
    if(wizSkipArm){o.next.textContent='Next anyway';wizNoteShow(b)}else o.next.textContent='Next';
  }
}
function wizNoteShow(b){if(!b.querySelector('.wskip'))b.append(wizEl('div','wwarn wskip','No areas added yet: everyone will see an empty map. Tap Next anyway to leave it for now. It stays in the bar at the top.'))}

// sharing: public address, sign-ups and the link to give people
async function wizShare(b,o){
  b.append(wizEl('h2','','Sharing the app'),wizEl('p','','Say what address people use to open it. Alert messages carry a link back to the map, and they need this to work. Then choose whether people can make their own account.'));
  const k=wizKeys&&wizKeys.public_url,cur=(k&&k.value)||(/^(localhost|127\.|192\.168\.|10\.)/.test(location.hostname)?'':location.origin);
  b.append(wizEl('small','wlab','Public address'));
  const i=wizEl('input','win');i.value=cur;i.placeholder='https://bus.example.com';i.autocomplete='off';i.autocapitalize='off';i.spellcheck=false;i.setAttribute('aria-label','Public address');b.append(i);
  const msg=wizEl('div','wmsg');b.append(msg);
  const row=wizEl('div','wrow');const ts=wizEl('button','wsec','Test'),sv=wizEl('button','wpri','Save address');ts.type=sv.type='button';row.append(ts,sv);b.append(row);
  ts.onclick=async()=>{if(!i.value.trim()){wizMsg(msg,'Type the address first.',false);return}ts.disabled=true;wizMsg(msg,'Testing…',true);try{const r=await api('POST','/keys/test',{k:'public_url',value:i.value.trim()});wizMsg(msg,r.msg||'Done.',!!r.ok)}catch(e){wizMsg(msg,'Could not test: '+(e.detail||e.message),false)}ts.disabled=false};
  sv.onclick=async()=>{if(!i.value.trim()){wizMsg(msg,'Type the address first.',false);return}sv.disabled=true;try{await api('POST','/keys',{public_url:i.value.trim()});wizKeys=await api('GET','/keys',undefined,true);await wizMark('share');wizMsg(msg,'Saved.',true)}catch(e){wizMsg(msg,'Could not save: '+(e.detail||e.message),false)}sv.disabled=false};
  const lab=wizEl('label','wchk');const cb=document.createElement('input');cb.type='checkbox';
  const msg2=wizEl('div','wmsg'),link=wizEl('div','wlinkrow');link.hidden=true;
  cb.onchange=async()=>{try{await api('POST','/users/config',{signups:cb.checked});wizMark('share');link.hidden=!cb.checked;wizMsg(msg2,cb.checked?'Sign-ups are on. New accounts work at once and you get a message for each.':'Sign-ups are off. Only you can add people (Admin, People).',true)}catch(e){cb.checked=!cb.checked;wizMsg(msg2,'Could not change that: '+(e.detail||e.message),false)}};
  lab.append(cb,wizEl('span','','Let people make their own account'));
  const url=()=>(i.value.trim()||location.origin).replace(/\/+$/,'')+'/';
  const code=wizEl('code','',url());i.oninput=()=>{code.textContent=url()};link.append(code);
  const cp=wizEl('button','wsec','Copy link');cp.type='button';cp.onclick=async()=>{try{await navigator.clipboard.writeText(url());wizMsg(msg2,'Link copied.',true)}catch(e){wizMsg(msg2,'Could not copy. Select the link and copy it.',false)}};link.append(cp);
  b.append(lab,msg2,link);o.next.textContent='Next';
  try{const v=await api('GET','/users',undefined,true);cb.checked=!!v.signups;link.hidden=!v.signups}catch(e){}
}
function wizLook(b){
  b.append(wizEl('h2','',wizDevice?'This device':'How it looks'),wizEl('p','',(wizDevice?'This device has not been set up yet. ':'')+'Pick light or dark, how big the writing is, and 24 or 12-hour times. Auto follows your phone. These are kept on this device.'));
  wizSeg(b,'Theme',[['auto','Auto'],['dark','Dark'],['light','Light']],typeof themePref==='string'?themePref:'auto',v=>setTheme(v));
  wizSeg(b,'Text size',[['s','Small'],['n','Normal'],['l','Large']],wizLS('bt-text','n'),v=>{wizLSet('bt-text',v);document.documentElement.classList.remove('ts-s','ts-l');if(v!=='n')document.documentElement.classList.add('ts-'+v)});
  wizSeg(b,'Clock',[['24','24-hour'],['12','12-hour']],wizLS('bt-clock','24'),v=>wizLSet('bt-clock',v));
}
function wizYou(b){
  b.append(wizEl('h2','','Start page and walking pace'),wizEl('p','','Choose what the app opens on, and how fast you walk. Pace is used for every walking time in your plans.'));
  wizSeg(b,'Open the app on',[['map','Map'],['plan','Planner'],['saved','Saved']],wizLS('bt-start','map'),v=>wizLSet('bt-start',v));
  const cur=(()=>{try{return +localStorage.getItem('bt-pace')||WALKBASE}catch(e){return WALKBASE}})();
  wizSeg(b,'Walking pace',[[1,'Slower'],[1.25,'Normal'],[1.5,'Faster']],cur,v=>{WALKSPD=+v;wizLSet('bt-pace',String(v))});
  b.append(wizEl('small','','Normal is 75 metres a minute (2.8 mph). Slower is 60, Faster is 90.'));
}
// Home, Work and location
function wizPlaces(b){
  b.append(wizEl('h2','','Your places'),wizEl('p','','Set Home and Work and plans and alerts get much quicker. Type an address, postcode or place and pick the right one. You can skip this and do it later from the map.'));
  for(const k of ['home','work']){
    const box=wizEl('div','wplace'),st=wizEl('div','wmsg'),isSet=()=>!!(myPlaces||[]).find(x=>x.role===k);
    const top=wizEl('div','wprow');top.append(wizEl('b','',k==='home'?'🏠 Home':'💼 Work'),wizEl('small','',isSet()?'Set':'Not set'));box.append(top);
    const i=wizEl('input','win');i.placeholder=k==='home'?'Home address or postcode':'Work address or postcode';i.autocomplete='off';i.setAttribute('aria-label',i.placeholder);
    const res=wizEl('div','wlist');
    const doSearch=async()=>{const q=i.value.trim();if(q.length<3){wizMsg(st,'Type a few more letters.',false);return}res.innerHTML='';wizMsg(st,'Searching…',true);
      try{const r=(await placeSearch(q,true))||[];if(!r.length){wizMsg(st,'Nothing found. Try a postcode.',false);return}wizMsg(st,'Tap the right one:',true);
        for(const x of r.slice(0,5)){const bt=wizEl('button','wrw');bt.type='button';bt.append(wizEl('span','',x.name+(x.sub?' · '+x.sub:'')));bt.onclick=()=>{pinRole({lat:x.lat,lng:x.lon},k);res.innerHTML='';wizMsg(st,(k==='home'?'Home':'Work')+' saved.',true);top.lastChild.textContent='Set'};res.append(bt)}}
      catch(e){wizMsg(st,'Search did not work just now. Try again.',false)}};
    i.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();doSearch()}};
    const go=wizEl('button','wsec','Search');go.type='button';go.onclick=doSearch;
    box.append(i,go,st,res);b.append(box);
  }
  const lm=wizEl('div','wmsg');
  const lb=wizEl('button','wsec','Allow location (for Near me and Follow)');lb.type='button';
  lb.onclick=()=>{if(!navigator.geolocation){wizMsg(lm,'This browser cannot give a location.',false);return}wizMsg(lm,'Asking…',true);
    navigator.geolocation.getCurrentPosition(()=>{wizMsg(lm,'Location is on.',true);wizMark('location')},e=>wizMsg(lm,e.code===1?'Location was not allowed. You can change that in the browser settings.':'Could not get a location just now.',false),{timeout:15000})};
  b.append(lb,lm);
}
function wizAlerts(b,o){
  b.append(wizEl('h2','','Alerts'),wizEl('p','','Reminders, leave alerts and get-off alerts can show on this device, and reach your phone through Gotify or ntfy if you use one of them.'));
  const msg=wizEl('div','wmsg');
  const granted='Notification' in window&&Notification.permission==='granted';
  const on=wizEl('button','wpri',granted?'Browser alerts are on':'Turn on browser alerts');on.type='button';
  on.onclick=async()=>{if(!('Notification' in window)){wizMsg(msg,'This browser cannot show alerts.',false);return}try{const p=Notification.permission==='granted'?'granted':await Notification.requestPermission();if(p==='granted'){await wizMark('alerts');on.textContent='Browser alerts are on';wizMsg(msg,'Done.',true);o.next.textContent='Next'}else wizMsg(msg,'Alerts were not allowed. You can change that in the browser settings.',false)}catch(e){wizMsg(msg,'Could not turn them on.',false)}};
  b.append(on,msg);
  b.append(wizEl('small','wlab','Phone alerts (optional)'));
  let ch='gotify';const fields=wizEl('div'),res=wizEl('div','wmsg');
  const draw=()=>{fields.innerHTML='';const F=ch==='gotify'?[['url','Server address','https://gotify.example.com',0],['token','App token','',1]]:[['url','Server address','https://ntfy.example.com',0],['topic','Topic','',1]];
    for(const [k,l,ph,sec] of F){const i=wizEl('input','win');i.placeholder=l+(ph?' (for example '+ph+')':'');i.type=sec?'password':'text';i.autocomplete='off';i.autocapitalize='off';i.spellcheck=false;i.dataset.k=k;i.setAttribute('aria-label',l);fields.append(i)}};
  wizSeg(b,'Which one',[['gotify','Gotify'],['ntfy','ntfy']],ch,v=>{ch=v;draw()});b.append(fields);draw();
  const sv=wizEl('button','wsec','Save and send a test');sv.type='button';
  sv.onclick=async()=>{const out={};for(const i of fields.querySelectorAll('input'))if(i.value.trim())out[i.dataset.k]=i.value.trim();
    if(!out.url||!(out.token||out.topic)){wizMsg(res,'Fill in both boxes first.',false);return}sv.disabled=true;wizMsg(res,'Saving…',true);
    try{await api('POST','/settings',{conn:{[ch]:out}});const r=await api('POST','/notify/test',{channel:ch});wizMsg(res,(r.ok?'Accepted: ':'Failed: ')+r.detail+(r.ok?'. Look at your phone.':''),!!r.ok);if(r.ok){await wizMark('alerts');o.next.textContent='Next'}}
    catch(e){wizMsg(res,'Could not do that: '+(e.detail||e.message),false)}sv.disabled=false};
  b.append(sv,res);
  const st=wizEl('button','wsec','More notification settings (you can come back)');st.type='button';
  st.onclick=async()=>{await wizMark('alerts');wizPause();try{openPage('settings')}catch(e){}};b.append(st);
  o.next.textContent=wizSeen().has('alerts')?'Next':'Skip';
}
function wizTour(b,o){
  b.append(wizEl('h2','','Quick tour'),wizEl('p','','A few short cards on the map, stop boards, planning a journey, saved places and alerts. It takes about a minute, and you can replay it any time from the menu.'));
  const go=wizEl('button','wpri','Take the tour');go.type='button';go.onclick=async()=>{await wizMark('tour');await wizFinish();startTour(0)};b.append(go);
  o.next.textContent='Finish';
}

// ---- the "Finish setting up" bar along the top, over every page. Tapping it opens the list of what is left; while the wizard is paused (you went to Settings) it says Continue instead ----
function wizItems(){
  const seen=wizSeen(),k=wizKeys||{},it=[],opt=!seen.has('hide-opt');
  if(wizAdmin()){
    if(wizKeys&&!(k.bods&&k.bods.set))it.push(['bods','Add the bus data key','Needed',()=>wizOpenSheet('bods')]);
    if(wizAreas&&!wizInstalled().length&&!wizJob())it.push(['areas','Add areas for your users','Needed',()=>wizReopen('areas')]);
    if(opt&&wizKeys&&!(k.public_url&&k.public_url.set))it.push(['share','Public address and sign-ups','Optional',()=>wizReopen('share')]);
    if(opt&&wizKeys&&!(k.os&&k.os.set)&&!seen.has('os-skip'))it.push(['os','Place search key','Optional',()=>wizOpenSheet('os')]);
    if(opt&&wizKeys&&!(k.ors&&k.ors.set)&&!seen.has('ors-skip'))it.push(['ors','Walking routes key','Optional',()=>wizOpenSheet('ors')]);
  }
  if(opt&&!seen.has('alerts'))it.push(['alerts','Set up alerts','Optional',()=>wizReopen('alerts')]);
  if(opt&&!seen.has('tour'))it.push(['tour','Take the tour','Optional',async()=>{await wizMark('tour');startTour(0)}]);
  return it;
}
function wizBoxHide(){const l=document.getElementById('wizlist');if(l)l.hidden=true;wizBarClass(false)}
function wizBarClass(on){const h=document.documentElement;if(h.classList.contains('wizbar')===on)return;h.classList.toggle('wizbar',on);setTimeout(()=>{try{map.invalidateSize()}catch(e){}},60)}
function wizPause(){const t=document.getElementById('tour');if(t){t.hidden=true;delete t.dataset.w}clearTimeout(wizTimer);wizPaused=true;wizOpen=false;wizList()}
function wizResume(){wizPaused=false;try{closePage()}catch(e){}wizDraw();wizList()}
async function wizReplay(){
  if(wizAdmin()){try{wizKeys=await api('GET','/keys',undefined,true)}catch(e){}}
  wizDevice=false;wizSteps=wizPlan();wizI=0;wizDraw();wizBg(true);
}
function wizOpenSheet(k){const t=wizBox();t.innerHTML='';const c=wizEl('div','tcard wiz');t.append(c);const b=wizEl('div','wbody');c.append(b);
  wizKeySheet(b,k,()=>{wizClose();wizBgAt=0;wizBg(true)});
  const nav=wizEl('div','tbtns');const cl=wizEl('button','tskip','Close');cl.type='button';cl.onclick=()=>{wizClose();wizList()};
  if(!WIZKEYS[k].req){const sk=wizEl('button','tback','Not now');sk.type='button';sk.onclick=async()=>{await wizMark(k+'-skip');wizClose();wizList()};nav.append(cl,sk)}else nav.append(cl);c.append(nav)}
function wizReopen(id){wizSteps=[id];wizI=0;wizDevice=false;wizDraw();wizBg(true);const n=document.querySelector('#tour .tnext');if(n){n.textContent='Close';n.onclick=()=>{wizClose();wizList()}}
  const s=document.querySelector('#tour .wskipall');if(s)s.remove();const p=document.querySelector('#tour .wstepn');if(p)p.remove();const g=document.querySelector('#tour .wprog');if(g)g.remove()}
function wizList(){
  if(!srv.me)return wizBoxHide();
  const items=wizItems(),job=wizJob();let l=document.getElementById('wizlist');
  const show=wizPaused||job||(items.length&&!wizSeen().has('hide'));
  if(!show){if(l)l.hidden=true;wizBarClass(false);return}
  if(!l){l=wizEl('div');l.id='wizlist';document.body.append(l)}
  l.hidden=false;l.innerHTML='';wizBarClass(true);
  const pc=job&&job.total?Math.round(100*job.done/job.total):0,build=job?'Building the timetable'+(job.total?' '+pc+'%':'…'):'';
  const label=wizPaused?'Set-up paused':(build?build+(items.length?' · '+items.length+' left':''):'Finish setting up · '+items.length+' left');
  const pill=wizEl('button','wpill');pill.type='button';
  pill.append(wizEl('span','wtx',label));
  if(wizPaused||items.length)pill.append(wizEl('span','wgo',wizPaused?'Continue':wizOpen?'Close':'Open'));
  l.append(pill);
  if(wizPaused){pill.onclick=wizResume;return}
  if(!items.length){pill.style.cursor='default';return}
  pill.setAttribute('aria-expanded',String(wizOpen));pill.onclick=()=>{wizOpen=!wizOpen;wizList()};
  if(wizOpen){const card=wizEl('div','wcard');
    for(const [id,t,tag,fn] of items){const r=wizEl('button','wrw');r.type='button';r.append(wizEl('span','',t),wizEl('small',tag==='Needed'?'need':'',tag));r.onclick=()=>{wizOpen=false;wizList();fn()};card.append(r)}
    const need=items.some(x=>x[2]==='Needed'),hide=wizEl('button','whide',need?'Hide the optional ones':'Hide this');hide.type='button';
    hide.onclick=async()=>{await wizMark('hide-opt');wizOpen=false;wizList()};card.append(hide);l.append(card)}
}
