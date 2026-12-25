// ---- First-run wizard: shown once after an account's first sign-in. Admins connect the bus data, add map areas for everyone and share the app;
// everyone sets how it looks, their pace, Home and Work, location and alerts. What is skipped waits in an amber bar along the top ("Finish setting up").
// Progress is kept on the account (srv.me.setup = {done, step, steps}) so it follows the person to any phone or laptop. Looks and clock are per device,
// so a device that has never been through it gets a short two-card version. Replay it from the picture menu, Help, Set-up guide.
const WIZKEYS={
  bods:{name:'Bus data key',req:true,why:'Gives the live bus positions and the timetable. It is free.',url:'https://data.bus-data.dft.gov.uk/account/signup/',go:'Open the Bus Open Data Service sign-up',
    how:['Register for a free account on the Bus Open Data Service site. Type N/A if you have no organisation.','Sign in, then open My account (top right), My account again in the menu, then Account Settings.','Copy your API key and paste it below.']},
  os:{name:'Place search key',req:false,why:'Lets the planner search for streets, places and postcodes. It is free. Without it, place search uses other free services.',url:'https://osdatahub.os.uk/',go:'Open OS Data Hub',
    how:['Sign up for a free OS Data Hub account.','Open the API Dashboard, then My Projects, then Create a new project.','Choose Add an API to this project and add OS Names API.','Copy the project API key and paste it below.']},
  ors:{name:'Walking routes key',req:false,why:'A backup for walking directions when the main walking service is down. It is free.',url:'https://openrouteservice.org/dev/#/signup',go:'Open openrouteservice',
    how:['Sign up for a free openrouteservice account.','Open your dashboard and request a free token.','Copy the key and paste it below.']},
  telegram:{name:'Telegram bot token',req:false,why:'Lets each person send their alerts to Telegram. They connect from their own Notifications page by pressing Start, with no chat number to type.',url:'https://t.me/BotFather',go:'Open BotFather in Telegram',
    how:['In Telegram, open @BotFather and send /newbot.','Choose a name and a user name ending in bot.','Copy the token it gives you (numbers, a colon, then letters) and paste it below.']},
  rail_ldb:{name:'Live trains key',req:false,why:'Shows next trains at stations and finds a faster train with your bus. It is free from Rail Data Marketplace.',url:'https://raildata.org.uk/',go:'Open Rail Data Marketplace',
    how:['Register and sign in at Rail Data Marketplace.','Subscribe to "Live Departure Board" (and, for arrivals, "Live Arrival Board" and "Service Details").','Open the subscription and copy its Consumer key, then paste it below.']},
  pushover:{name:'Pushover app token',req:false,why:'Lets each person send their alerts to the Pushover app. Each person pastes only their own user key. Pushover charges a one-off fee per phone after a free trial.',url:'https://pushover.net/apps/build',go:'Open Pushover',
    how:['Sign in at pushover.net.','Choose Create an Application, give it any name and accept the terms.','Copy the API Token and paste it below.']}
};
const wizNOpen=new Set();   // which Alert routes sections are open
let wizAreasErr=false,wizBgAt=0,wizSteps=[],wizI=0,wizKeys=null,wizAreas=null,wizTimer=null,wizRegion='',wizPick=new Set(),wizSkipArm=false,wizBusy=false,wizPoll=null,wizDevice=false;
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

function wizPlan(all){
  if(srv.me&&srv.me.demo)return['look','you','tour'];   // the demo: only what stays on this device   // all: a re-run, so every key card shows even when its key is already saved
  if(wizAdmin()&&!all)return['welcome',...(!wizKeySet('bods')?['bods']:[]),'areas','look','you','places','onbus','extras','tour'];   // first run: the essentials; phone alerts, extra keys and sharing are listed on the Extras card and live in Settings
  if(wizAdmin())return['welcome',...(all||!wizKeySet('bods')?['bods']:[]),'areas','share','look','you','places','alerts',...(all||!(wizKeySet('telegram')||wizKeySet('pushover')||wizKeySet('smtp_pass'))?['notify']:[]),...(all||!wizKeySet('os')?['os']:[]),...(all||!wizKeySet('ors')?['ors']:[]),...(all||!wizKeySet('rail_ldb')?['trains']:[]),'onbus','extras','tour'];
  return all?['welcome','look','you','places','alerts','onbus','extras','tour']:['welcome','look','you','places','onbus','extras','tour'];   // first run: phone alerts are in Settings, Notifications (the Extras card says where)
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
  if(wizBusy||(!force&&Date.now()-wizBgAt<60000))return;wizBusy=true;wizBgAt=Date.now();const wasJob=!!wizJob();
  try{wizAreas=await api('GET','/areas',undefined,true);wizAreasErr=false}catch(e){wizAreasErr=!wizAreas}
  if(wasJob&&!wizJob()&&!(wizAreas&&wizAreas.job&&wizAreas.job.error))wizDlFinished();
  if(wizAdmin()){try{wizKeys=await api('GET','/keys',undefined,true)}catch(e){}}
  wizBusy=false;
  const t=document.getElementById('tour');
  if(t&&!t.hidden&&t.dataset.w&&['welcome','areas'].includes(wizSteps[wizI]))wizDraw();
  wizList();wizDlBar();
  clearTimeout(wizPoll);if(wizJob())wizPoll=setTimeout(()=>wizBg(true),5000);   // while a timetable builds, keep the bar's percentage fresh
}
// Progress for the download bars. The bus data file often has no size, and the build stages have no bytes, so use the time the last similar update took (the same estimate Settings, Map data uses); with none, a moving bar.
function wizProg(job){
  const now=(wizAreas&&wizAreas.now)||Date.now()/1000,sec=job.started?Math.max(0,now-job.started):0;
  if(job.expect_total)return{pc:Math.min(95,Math.round(100*sec/job.expect_total)),t:'About '};
  if(job.phase==='downloading'&&job.total)return{pc:Math.round(100*job.done/job.total),t:''};
  return{pc:0,t:'',ind:1};
}
// A bar along the top of the map while an area downloads, so it is obvious something is happening whatever page the admin is on.
let wizDlDone=0;
function wizDlBar(){
  let c=document.getElementById('dlbar');const job=wizJob();
  if(!job){if(!wizDlDone&&c)c.hidden=true;return}   // a finished download leaves "Map data ready" up for a few seconds
  wizDlDone=0;
  if(!c){c=wizEl('div');c.id='dlbar';c.setAttribute('role','status');document.body.append(c)}
  c.hidden=false;c.innerHTML='';
  if(job){const g=wizProg(job);c.dataset.s='run';
    const bar=wizEl('div','wdlbar'),f=wizEl('i');if(g.ind)f.className='dind';else f.style.width=g.pc+'%';bar.append(f);
    c.append(wizEl('b','','Downloading map data'+(g.ind?'':' · '+g.t.toLowerCase()+g.pc+'%')),wizEl('small','',(job.stage||job.phase||'Working')+'. A few minutes the first time.'),bar)}
}
function wizDlFinished(){wizDlDone=1;const c=document.getElementById('dlbar');if(c){c.dataset.s='done';c.innerHTML='';c.append(wizEl('b','','Map data ready'))}setTimeout(()=>{wizDlDone=0;wizDlBar()},6000)}
function wizDraw(){
  const t=wizBox();t.innerHTML='';const c=wizEl('div','tcard wiz');t.append(c);clearTimeout(wizTimer);
  const id=wizSteps[wizI],last=wizI===wizSteps.length-1;
  if(!wizDevice&&id&&wizSteps.length>2)wizSave({step:id});
  c.append(wizEl('div','tic',{welcome:'👋',bods:'🔑',areas:'🗺️',share:'🔗',os:'🔎',ors:'🥾',notify:'📣',look:'🎨',you:'🚶',places:'📍',onbus:'🚌',alerts:'🔔',trains:'🚆',extras:'✨',tour:'🧭'}[id]||'🚌'));
  const body=wizEl('div','wbody');c.append(body);
  const prog=wizEl('div','wprog');prog.append(wizEl('i'));prog.firstChild.style.width=Math.round(100*(wizI+1)/wizSteps.length)+'%';
  c.append(wizEl('div','wstepn','Step '+(wizI+1)+' of '+wizSteps.length),prog);
  const nav=wizEl('div','tbtns');
  const back=wizEl('button','tback','Back');back.type='button';back.onclick=()=>{wizI--;wizDraw()};if(!wizI)back.style.visibility='hidden';
  const next=wizEl('button','tnext',last?'Finish':'Next');next.type='button';
  const go=async()=>{if(last){await wizFinish();return}wizI++;wizSkipArm=false;wizDraw()};
  next.onclick=go;
  const R={welcome:wizWelcome,bods:wizBods,areas:wizAreasStep,share:wizShare,os:wizOptKey,ors:wizOptKey,trains:wizTrains,onbus:wizOnBus,extras:wizExtras,notify:wizNotifyAdmin,look:wizLook,you:wizYou,places:wizPlaces,alerts:wizAlerts,tour:wizTour}[id];
  R(body,{next,go,last,id});
  nav.append(wizEl('span'),back,next);c.append(nav);
  const sk=wizEl('button','wskipall',wizDevice?'Not now':'Skip set-up');sk.type='button';sk.onclick=wizSkipAll;c.append(sk);
}
async function wizSkipAll(){if(!wizDevice)await wizSave({done:true,step:''});wizLSet('bt-devset','1');wizDevice=false;wizClose();wizList()}
async function wizFinish(){
  if(!wizDevice)await wizSave({done:true,step:''});wizLSet('bt-devset','1');wizDevice=false;wizClose();wizList();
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
    const u=wizEl('ul');for(const x of [wizKeySet('bods')?'The bus data key is already set.':'Connect the bus data with a free key.','Add the map areas your people will use. This is the important one.','Say how people reach the app and whether they can make their own account.','Then your own settings and optional extras (alert routes, place search, walking), ending with a short tour. Skip anything you like.'])u.append(wizEl('li','',x));b.append(u);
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
function wizKeySheet(b,k,done,compact){   // compact: the same card without its heading, for a collapsed section
  const K=WIZKEYS[k];if(!compact)b.append(wizEl('h2','',K.name));b.append(wizEl('p','',K.why+(K.req?'':compact?'':' Optional.')));
  if(wizKeySet(k))b.append(wizEl('div','wmsg ok wsaved','✓ Key saved. Leave it as it is, or paste a new one to replace it.'));
  const ol=wizEl('ol','wsteps');for(const x of K.how)ol.append(wizEl('li','',x));b.append(ol);
  const a=wizEl('a','wlink',K.go+' ↗');a.href=K.url;a.target='_blank';a.rel='noopener noreferrer';b.append(a);
  const i=wizEl('input','win');i.placeholder=wizKeySet(k)?'Saved. Paste a new key to replace it':'Paste the key here';i.autocomplete='off';i.autocapitalize='off';i.spellcheck=false;i.setAttribute('aria-label',K.name);b.append(i);
  const msg=wizEl('div','wmsg');b.append(msg);
  const row=wizEl('div','wrow');const ts=wizEl('button','wsec','Test');ts.type='button';const sv=wizEl('button','wpri','Save key');sv.type='button';row.append(ts,sv);b.append(row);
  ts.onclick=async()=>{if(!i.value.trim()){wizMsg(msg,'Paste the key first.',false);return}ts.disabled=true;wizMsg(msg,'Testing…',true);try{const r=await api('POST','/keys/test',{k,value:i.value.trim()});wizMsg(msg,r.msg||(r.ok?'The key works.':'The key was not accepted.'),!!r.ok)}catch(e){wizMsg(msg,'Could not test: '+(e.detail||e.message),false)}ts.disabled=false};
  sv.onclick=async()=>{if(!i.value.trim()){wizMsg(msg,'Paste the key first.',false);return}sv.disabled=true;try{await api('POST','/keys',{[k]:i.value.trim()});wizKeys=await api('GET','/keys',undefined,true);await wizMark(k);i.value='';done()}catch(e){wizMsg(msg,'Could not save: '+(e.detail||e.message),false);sv.disabled=false}};
}
// Alert routes (admin): the server side of Telegram, Pushover and email, in three collapsed sections. People then connect their own from Notifications.
function wizNotifyAdmin(b,o){
  b.append(wizEl('h2','','Alert routes'),wizEl('p','','Optional. These let each person send their alerts to Telegram, Pushover or email. You set up the server side here once; everyone then connects their own account from Notifications. Open one to set it up.'));
  const mailOn=()=>wizKeySet('smtp_host')&&wizKeySet('smtp_user')&&wizKeySet('smtp_pass')&&wizKeySet('smtp_from');
  const sec=(title,state,build)=>{
    const w=wizEl('div','wsecn'),h=wizEl('button','wsech'),bd=wizEl('div','wsecb');h.type='button';bd.hidden=!wizNOpen.has(title);
    const paint=()=>{h.textContent='';h.append(wizEl('span','',(bd.hidden?'▸ ':'▾ ')+title),wizEl('small','',state()?'Set':'Not set'));h.setAttribute('aria-expanded',String(!bd.hidden))};paint();
    h.onclick=()=>{bd.hidden=!bd.hidden;if(bd.hidden)wizNOpen.delete(title);else wizNOpen.add(title);paint()};
    build(bd);w.append(h,bd);b.append(w);
  };
  const again=()=>{wizSteps=wizSteps.slice();wizDraw()};
  sec('Telegram',()=>wizKeySet('telegram'),bd=>wizKeySheet(bd,'telegram',again,true));
  sec('Pushover',()=>wizKeySet('pushover'),bd=>wizKeySheet(bd,'pushover',again,true));
  sec('Email',mailOn,bd=>{
    bd.append(wizEl('p','','Email needs an outgoing mail account. Gmail works if you make an app password. Fill in all five boxes and press Save; Test logs in to the mail server (nothing is sent).'));
    const a=wizEl('a','wlink','Make a Gmail app password ↗');a.href='https://myaccount.google.com/apppasswords';a.target='_blank';a.rel='noopener noreferrer';bd.append(a);
    const F=[['smtp_host','Mail server, e.g. smtp.gmail.com','',0],['smtp_port','Port: 587 (or 465)','',0],['smtp_user','User name','',0],['smtp_pass','Password','',1],['smtp_from','From address','',0]],ins={};
    for(const [k,l,ph,sec2] of F){const i=wizEl('input','win');i.type=sec2?'password':'text';i.placeholder=sec2?(wizKeySet(k)?'Saved. Type a new one to replace it':l):l+(ph?' (for example '+ph+')':'');i.autocomplete='off';i.autocapitalize='off';i.spellcheck=false;i.setAttribute('aria-label',l);if(!sec2&&wizKeys&&wizKeys[k]&&wizKeys[k].value)i.value=wizKeys[k].value;ins[k]=i;bd.append(i)}
    const msg=wizEl('div','wmsg');bd.append(msg);
    const row=wizEl('div','wrow'),ts=wizEl('button','wsec','Test'),sv=wizEl('button','wpri','Save');ts.type=sv.type='button';row.append(ts,sv);bd.append(row);
    ts.onclick=async()=>{ts.disabled=true;wizMsg(msg,'Testing the login…',true);try{const r=await api('POST','/keys/test',{k:'smtp_host'});wizMsg(msg,r.msg||'Done.',!!r.ok)}catch(e){wizMsg(msg,'Could not test: '+(e.detail||e.message),false)}ts.disabled=false};
    sv.onclick=async()=>{const out={};for(const k in ins){const v=ins[k].value.trim();if(v)out[k]=v}if(!Object.keys(out).length){wizMsg(msg,'Fill in the boxes first.',false);return}sv.disabled=true;
      try{await api('POST','/keys',out);wizKeys=await api('GET','/keys',undefined,true);await wizMark('notify');again()}catch(e){wizMsg(msg,'Could not save: '+(e.detail||e.message),false);sv.disabled=false}};
  });
  o.next.textContent=(wizKeySet('telegram')||wizKeySet('pushover')||mailOn())?'Next':'Skip';
}
function wizBods(b,o){
  wizKeySheet(b,'bods',()=>{wizSteps=wizSteps.filter(x=>x!=='bods');wizDraw()});
  o.next.textContent=wizKeySet('bods')?'Next':'Skip for now';
}
// Trains (admin, optional): the live trains key here; the other two keys and the timetable file are on Admin, Keys, Trains.
function wizTrains(b,o){
  wizKeySheet(b,'rail_ldb',()=>{wizSteps=wizSteps.filter(x=>x!=='trains');wizDraw()});
  b.append(wizEl('p','','Afterwards, under Admin, Keys, Trains: add the Arrival and Service keys, and give the server the timetable file (plans for tomorrow and later use it). The app reminds admins when it is 14 days old and warns everyone at 30.'));
  const dt=wizEl('details','wmore');dt.append(wizEl('summary','','Two ways to give it the file'),wizEl('p','','1. Download "Timetable - Full Refresh - Daily" from your Marketplace subscription (Data files tab) and upload the zip on that page.'),wizEl('p','','2. Or have Marketplace send it by itself. Run the small SFTP receiver from the repository (deploy/sftp/README.md), keep its password in your stack variables (SFTP_PASSWORD), then in Marketplace add an SFTP destination (your host, port, folder /upload, user name rdm and that password) and link it to the subscription. The server checks its inbox every minute and builds the index; the Trains box shows when the last file came and has a Check inbox now button.'));b.append(dt);
  o.next.textContent=wizKeySet('rail_ldb')?'Next':'Skip';
}
function wizOptKey(b,o){wizKeySheet(b,o.id,()=>{wizSteps=wizSteps.filter(x=>x!==o.id);wizDraw()});o.next.textContent=wizKeySet(o.id)?'Next':'Skip'}

// the areas step: pick towns, download, wait for the build
function wizAreasStep(b,o){
  b.append(wizEl('h2','','Add areas for everyone'));
  b.append(wizEl('p','','People only see buses, stops and journeys for the areas you add here. Add every town or city your people will travel in. You can add more later in Settings, Map data.'));
  if(!wizAreas){b.append(wizEl('div',wizAreasErr?'wwarn':'wmsg ok',wizAreasErr?'Could not reach the server. Try again in a moment.':'Loading the list of areas…'));if(wizAreasErr){const rt=wizEl('button','wsec','Try again');rt.type='button';rt.onclick=()=>{wizAreasErr=false;wizBg(true);wizDraw()};b.append(rt)}return}
  const inst=wizInstalled(),job=wizAreas.job||{},busy=!!job.running;
  if(inst.length){const w=wizEl('div','wchips');for(const a of inst)w.append(wizEl('span','wchip',a.name));b.append(wizEl('small','','Added so far'),w)}
  if(!wizAreas.key&&!wizKeySet('bods'))b.append(wizEl('div','wwarn','Downloads need the bus data key. Go back and add it first.'));
  if(busy){
    const g=wizProg(job);
    b.append(wizEl('h2','','Downloading map data'),wizEl('p','','This takes a few minutes the first time. You can carry on to the next step; the bar at the top of the map keeps showing progress.'));
    const bar=wizEl('div','wdlbar');bar.setAttribute('role','progressbar');bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax','100');if(!g.ind)bar.setAttribute('aria-valuenow',String(g.pc));const fill=wizEl('i');if(g.ind)fill.className='dind';else fill.style.width=g.pc+'%';bar.append(fill);
    b.append(bar,wizEl('p','wdlnow',(job.stage||job.phase||'Working')+(g.ind?'…':' · '+g.t.toLowerCase()+g.pc+'%')));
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
  b.append(wizEl('h2','',wizDevice?'This device':'How it looks'),wizEl('p','',(wizDevice?'This device has not been set up yet. ':'')+'Pick light or dark, how big the writing is, and 24 or 12-hour times. Auto follows your phone. These are saved to your account.'));
  wizSeg(b,'Theme',[['auto','Auto'],['dark','Dark'],['light','Light']],typeof themePref==='string'?themePref:'auto',v=>setTheme(v));
  wizSeg(b,'Text size',[['s','Small'],['n','Normal'],['l','Large'],['x','Larger']],wizLS('bt-text','n'),v=>{wizLSet('bt-text',v);document.documentElement.classList.remove('ts-s','ts-l','ts-x');if(v!=='n')document.documentElement.classList.add('ts-'+v)});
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
  const lb=wizEl('button','wpri','Allow location (for Near me and Follow)');lb.type='button';
  lb.onclick=()=>{if(!navigator.geolocation){wizMsg(lm,'This browser cannot give a location.',false);return}wizMsg(lm,'Asking…',true);
    const ok=()=>{wizMsg(lm,'Location is on.',true);wizMark('location')};
    const bad=async e=>{
      if(e.code===1){wizMsg(lm,'Location was not allowed. You can change that in the browser settings.',false);return}
      let g='';try{g=(await navigator.permissions.query({name:'geolocation'})).state}catch(x){}
      if(g==='granted'){wizMsg(lm,'Location is allowed. This device could not work out where it is just now, which is common on a computer with no GPS. It will be used when it can.',true);wizMark('location')}   // the permission is what matters here
      else wizMsg(lm,'Could not get a location just now. Try again, or carry on: it can be turned on later in the map.',false)};
    // A computer often has no quick fix, so try the quick way first, then the accurate way, before giving up.
    navigator.geolocation.getCurrentPosition(ok,e=>{if(e.code===1){bad(e);return}navigator.geolocation.getCurrentPosition(ok,bad,{enableHighAccuracy:true,timeout:20000,maximumAge:60000})},{timeout:8000,maximumAge:60000})};
  b.append(lb,lm);
}
function wizAlerts(b,o){
  b.append(wizEl('h2','','Alerts'),wizEl('p','','Reminders, leave alerts and get-off alerts can show on this device, and reach your phone through Gotify, ntfy, Telegram, Pushover or email, whichever your admin has set up.'));
  const msg=wizEl('div','wmsg');
  const granted='Notification' in window&&Notification.permission==='granted';
  const on=wizEl('button','wpri',granted?'Browser alerts are on':'Turn on browser alerts');on.type='button';
  on.onclick=async()=>{if(!('Notification' in window)){wizMsg(msg,'This browser cannot show alerts.',false);return}try{const p=Notification.permission==='granted'?'granted':await Notification.requestPermission();if(p==='granted'){await wizMark('alerts');on.textContent='Browser alerts are on';wizMsg(msg,'Done.',true);o.next.textContent='Next'}else wizMsg(msg,'Alerts were not allowed. You can change that in the browser settings.',false)}catch(e){wizMsg(msg,'Could not turn them on.',false)}};
  b.append(on,msg);
  b.append(wizEl('small','wlab','Phone alerts (optional)'));
  let ch='gotify',ex=null;const fields=wizEl('div'),res=wizEl('div','wmsg'),pick=wizEl('div');
  const F2={gotify:[['url','Server address','https://gotify.example.com',0],['token','App token','',1]],ntfy:[['url','Server address','https://ntfy.example.com',0],['topic','Topic','',1]]};
  const done=async()=>{await wizMark('alerts');o.next.textContent='Next'};
  const test=async(chan)=>{try{const r=await api('POST','/notify/test',{channel:chan});wizMsg(res,(r.ok?'Accepted: ':'Failed: ')+r.detail+(r.ok?'. Look at your '+(chan==='email'?'inbox':'phone')+'.':''),!!r.ok);if(r.ok)await done()}catch(e){wizMsg(res,'Could not do that: '+(e.detail||e.message),false)}};
  const steps=a=>{const ol=wizEl('ol','wsteps');for(const x of a)ol.append(wizEl('li','',x));return ol};
  const inp=(ph,type)=>{const i=wizEl('input','win');i.placeholder=ph;i.type=type||'text';i.autocomplete='off';i.autocapitalize='off';i.spellcheck=false;i.setAttribute('aria-label',ph);return i};
  const btn=(t,cls,fn)=>{const x=wizEl('button',cls,t);x.type='button';x.onclick=async()=>{x.disabled=true;try{await fn()}catch(e){wizMsg(res,e.detail||e.message||'Could not do that.',false)}x.disabled=false};return x};
  // Telegram, Pushover and email appear only when the server owner has set them up (Admin, Keys); each person connects their own.
  const extra=()=>{
    const x=ex&&ex[ch];if(!x)return;
    if(x.set_up){fields.append(wizEl('div','wmsg ok wsaved','✓ '+(ch==='telegram'?'Connected'+(x.as?' as '+x.as:''):ch==='email'?'Alerts go to '+x.to:'Your key is saved')+'.'),btn('Send a test','wsec',()=>test(ch)));return}
    if(ch==='telegram'){
      fields.append(steps(['Tap Open Telegram. It opens the bot.','Press Start in Telegram.','Come back here. It says Connected.']));
      fields.append(btn('Open Telegram','wpri',async()=>{
        const r=await api('POST','/notify/telegram/link',{});window.open(r.link,'_blank','noopener');wizMsg(res,'Waiting for you to press Start in Telegram…',true);
        const end=Date.now()+r.secs*1000,poll=async()=>{if(!document.body.contains(fields)||ch!=='telegram')return;if(Date.now()>end){wizMsg(res,'The link ran out. Tap Open Telegram again.',false);return}
          try{const c=await api('GET','/settings');if(c.set_up.telegram){ex=c.extra;wizMsg(res,'Connected.',true);await done();draw();return}}catch(e){}setTimeout(poll,3000)};setTimeout(poll,3000)}));
    }else if(ch==='pushover'){
      fields.append(steps(['Install the Pushover app on your phone.','Your User Key is on its front page.','Paste it below and press Save.']));
      const i=inp('Your Pushover user key','password');fields.append(i,btn('Save and send a test','wsec',async()=>{if(!i.value.trim()){wizMsg(res,'Paste your user key first.',false);return}ex=(await api('POST','/notify/pushover',{user:i.value.trim()})).extra;wizMsg(res,'Saved.',true);await test('pushover')}));
    }else{
      fields.append(steps(['Type the address you want alerts sent to.','Press Send code. A 6-digit code is emailed to it.','Type the code and press Confirm.']));
      const e=inp('Email address'),c=inp('Code from the email');e.type='email';c.inputMode='numeric';c.maxLength=6;
      fields.append(e,btn('Send code','wsec',async()=>{if(!e.value.trim()){wizMsg(res,'Type your email address first.',false);return}await api('POST','/notify/email/begin',{email:e.value.trim()});wizMsg(res,'Sent. Look in your inbox (and junk) for the code.',true);c.focus()}),c,
        btn('Confirm','wpri',async()=>{if(!c.value.trim()){wizMsg(res,'Type the code first.',false);return}ex=(await api('POST','/notify/email/verify',{code:c.value.trim()})).extra;wizMsg(res,'Confirmed.',true);await done();draw()}));
    }
  };
  const draw=()=>{fields.innerHTML='';sv.hidden=!F2[ch];
    if(F2[ch]){for(const [k,l,ph,sec] of F2[ch]){const i=wizEl('input','win');i.placeholder=l+(ph?' (for example '+ph+')':'');i.type=sec?'password':'text';i.autocomplete='off';i.autocapitalize='off';i.spellcheck=false;i.dataset.k=k;i.setAttribute('aria-label',l);fields.append(i)}}
    else extra()};
  const choose=()=>{pick.innerHTML='';const opts=[['gotify','Gotify'],['ntfy','ntfy'],...['telegram','pushover','email'].filter(n=>ex&&ex[n]&&ex[n].available).map(n=>[n,ex[n].title])];wizSeg(pick,'Which one',opts,ch,v=>{ch=v;wizMsg(res,'',true);res.textContent='';res.className='wmsg';draw()})};
  const sv=wizEl('button','wsec','Save and send a test');sv.type='button';
  b.append(pick,fields);choose();
  sv.onclick=async()=>{const out={};for(const i of fields.querySelectorAll('input'))if(i.value.trim())out[i.dataset.k]=i.value.trim();
    if(!out.url||!(out.token||out.topic)){wizMsg(res,'Fill in both boxes first.',false);return}sv.disabled=true;wizMsg(res,'Saving…',true);
    try{await api('POST','/settings',{conn:{[ch]:out}});await test(ch)}
    catch(e){wizMsg(res,'Could not do that: '+(e.detail||e.message),false)}sv.disabled=false};
  b.append(sv,res);draw();
  api('GET','/settings',undefined,true).then(s=>{ex=s.extra||null;if(document.body.contains(pick)){choose();draw()}}).catch(()=>{});
  o.next.textContent=wizSeen().has('alerts')?'Next':'Skip';
}
// Newer features that are worth knowing about: all optional, all changeable later in Settings.
function wizOnBus(b,o){
  b.append(wizEl('h2','','Are you on this bus?'));
  if(typeof window.obEnabled==='function'){
    const on=window.obEnabled();
    wizSeg(b,'Ask me if I am on a bus',[['on','On'],['off','Off']],on?'on':'off',v=>{window.obSetEnabled(v==='on');if(v==='on'){try{const q=window.obPrefs();delete q.until;window.obSave(q);window.obStart&&window.obStart()}catch(e){}}else{try{window.obStop&&window.obStop()}catch(e){}}});
    b.append(wizEl('small','','While the app is open and you are moving with a bus, it can ask which bus you are on, then follow it and offer a get-off alert. It uses this device only.'));
  }
  if(typeof window.obEnabled!=='function')b.append(wizEl('p','','Nothing to set here on this device.'));
}
function wizExtras(b,o){
  b.append(wizEl('h2','','All done. Extras are in Settings'),wizEl('p','','Nothing here is needed to use the app. Each one can be changed later in Settings.'));
  const where=[['Phone alerts','Settings, Notifications: Gotify, ntfy, Telegram, Pushover or email']];
  if(wizAdmin())where.push(['Place search key','Settings, Keys'],['Walking routes backup key','Settings, Keys'],['Live trains key','Settings, Keys, Trains'],['Public address and sign-ups','Settings, Admin']);
  where.push(['Two-factor sign-in','Settings, Account']);
  const ls=wizEl('div','wwhere');for(const [t,w] of where){const d=wizEl('div');d.append(wizEl('b','',t),wizEl('small','',w));ls.append(d)}
  b.append(ls);
  const tf=wizEl('button','wsec','Set up two-factor sign-in');tf.type='button';
  tf.onclick=async()=>{await wizMark('extras');await wizFinish();try{if(window.drawSettingsPage&&drawSettingsPage.reset)drawSettingsPage.reset();if(window.drawSettingsPage&&drawSettingsPage.open)drawSettingsPage.open('account');openPage('settings')}catch(e){}};
  b.append(tf);
  o.next.textContent='Next';
}
function wizTour(b,o){
  b.append(wizEl('h2','','Quick tour'),wizEl('p','','A few short cards on the map, stop boards, planning a journey, saved places and alerts. It takes about a minute, and you can replay it any time from the menu.'));
  const go=wizEl('button','wpri','Take the tour');go.type='button';go.onclick=async()=>{await wizMark('tour');await wizFinish();startTour(0)};b.append(go);
  o.next.textContent='Finish';
}

// ---- the "Finish setting up the site" card: shown to an admin on every sign-in until the bus data key and at least one map area exist (the two things the site cannot work without).
// "Later" hides it until the next visit. Everyone can run the whole guide again from My settings (or Admin) under Set-up guide. ----
function wizItems(){
  const it=[],k=wizKeys||{};
  if(!wizAdmin())return it;
  if(wizKeys&&!(k.bods&&k.bods.set))it.push(['bods','Add the bus data key','The site cannot show buses without it',()=>wizOpenSheet('bods')]);
  if(wizAreas&&!wizInstalled().length&&!wizJob())it.push(['areas','Add areas for your users','Until you do, everyone sees an empty map',()=>wizReopen('areas')]);
  return it;
}
function wizNoteShowing(){const t=document.getElementById('tour');return t&&!t.hidden}
function wizList(){
  let c=document.getElementById('wizneed');const items=wizItems();
  let later=false;try{later=sessionStorage.getItem('bt-wizlater')==='1'}catch(e){}
  if(!srv.me||!items.length||later||wizNoteShowing()||!wizSetup().done){if(c)c.hidden=true;return}
  if(!c){c=wizEl('div');c.id='wizneed';c.setAttribute('role','region');c.setAttribute('aria-label','Finish setting up');document.body.append(c)}
  c.hidden=false;c.innerHTML='';
  c.append(wizEl('b','','Finish setting up the site'),wizEl('p','','You are the admin, and these still need doing before your users can use it:'));
  for(const [id,t,why,fn] of items){const r=wizEl('button','wrw');r.type='button';const sp=wizEl('span');sp.append(wizEl('b','',t),wizEl('small','',why));r.append(sp,wizEl('span','wgo','Fix'));r.onclick=()=>{c.hidden=true;fn()};c.append(r)}
  const lt=wizEl('button','whide','Later');lt.type='button';lt.onclick=()=>{try{sessionStorage.setItem('bt-wizlater','1')}catch(e){}c.hidden=true};c.append(lt);
}
async function wizReplay(){
  if(wizAdmin()&&!(srv.me&&srv.me.demo)){try{wizKeys=await api('GET','/keys',undefined,true)}catch(e){}}
  wizDevice=false;wizSteps=wizPlan(true);wizI=0;wizDraw();wizBg(true);
}
function wizOpenSheet(k){const t=wizBox();t.innerHTML='';const c=wizEl('div','tcard wiz');t.append(c);const b=wizEl('div','wbody');c.append(b);
  wizKeySheet(b,k,()=>{wizClose();wizBgAt=0;wizBg(true)});
  const nav=wizEl('div','tbtns');const cl=wizEl('button','tskip','Close');cl.type='button';cl.onclick=()=>{wizClose();wizList()};nav.append(cl);c.append(nav)}
function wizReopen(id){wizSteps=[id];wizI=0;wizDevice=false;wizDraw();wizBg(true);const n=document.querySelector('#tour .tnext');if(n){n.textContent='Close';n.onclick=()=>{wizClose();wizList()}}
  for(const q of ['.wskipall','.wstepn','.wprog']){const e=document.querySelector('#tour '+q);if(e)e.remove()}}
