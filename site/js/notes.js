// ---- What's new: site/whatsnew.json lists updates; only those from the last `days` days are kept, shown once as a banner and always in the menu ----
function wnUnseen(){return WN.items.filter(x=>!isRead('w'+x.id))}
function wnMark(){for(const x of WN.items)markRead('w'+x.id);drawChips();drawBell()}
async function loadWn(){
  try{
    const r=await fetch('whatsnew.json',{cache:'no-cache'});if(!r.ok)return;const j=await r.json();
    const days=Math.max(1,+j.days||14),now=Date.now();
    WN.latest=(j.items||[]).map(x=>x&&x.id).filter(Boolean).sort(idCmp).pop()||WN.latest;WN.days=days;WN.items=(j.items||[]).filter(x=>x&&x.id&&x.title&&now-new Date(x.date+'T12:00:00Z')<=days*864e5).sort((a,b)=>idCmp(b.id,a.id));
    drawChips();drawBell();
  }catch(e){}
}

// Beta tools: version string, "report a wrong time" and the "update available" banner.
const appVer=()=>WN.latest||'?',idCmp=(a,b)=>a.localeCompare(b,'en',{numeric:true});
// Messages from buttons and forms: set the status line (map view) and also show a pop-up, because the status line is hidden behind pages and sheets.
function say(m){status.textContent=m;toastMsg(m)}
function toastMsg(t,ms){let e=document.getElementById('toastm');if(!e){e=document.createElement('div');e.id='toastm';document.body.append(e)}e.textContent=t;e.className='show';clearTimeout(e._t);e._t=setTimeout(()=>e.className='',ms||3500)}
// ---- Beta notes: reports and free notes, kept on the Pi (api /notes) and cached on this device until they reach it ----
let noteDraft='';
const notesSig=()=>NOTES.map(n=>n.id+(n.ok?1:0)).join(),notesTyping=()=>{const a=document.activeElement;return !!(a&&a.id==='notetext')};
// Redraw the Beta notes page only when it is open and the note box is not being used, so the keyboard stays up while typing.
function notesRedraw(){if(pageOpen==='notes'&&!notesTyping())drawNotesPage()}
function notesSync(){
  if(!API)return Promise.resolve();
  const un=NOTES.filter(n=>!n.ok),sig0=notesSig();
  return Promise.all(un.map(n=>api('POST','/notes',{id:n.id,kind:n.kind,text:n.text,t:n.t}).then(()=>{n.ok=1}).catch(()=>{}))).then(()=>api('GET','/notes')).then(r=>{
    const keep=NOTES.filter(n=>!n.ok),ids=new Set(keep.map(n=>n.id));
    NOTES=(r.items||[]).filter(n=>!ids.has(n.id)).map(n=>({...n,ok:1})).concat(keep).sort((a,b)=>a.t-b.t);notesSave();
    if(notesSig()!==sig0)notesRedraw();
  }).catch(()=>{});
}
function notesAdd(kind,text){
  const n={id:Date.now().toString(36)+Math.random().toString(36).slice(2,6),kind,text,t:Date.now(),ok:0};
  NOTES.push(n);notesSave();
  if(API)api('POST','/notes',{id:n.id,kind,text,t:n.t}).then(r=>{const sv=((r&&r.items)||[]).find(x=>x.id===n.id);if(sv){n.num=sv.num;n.pfx=sv.pfx}n.ok=1;notesSave();notesRedraw()}).catch(()=>{});
  return n;
}
const noteNo=n=>n.num?(n.pfx||'BT')+'-'+String(n.num).padStart(3,'0'):'(no number yet)';
const notesAll=()=>'BUS TRACKER BETA NOTES ('+NOTES.length+')\n'+(outcomeSummary()?outcomeSummary()+'\n':'')+'\n'+NOTES.map(n=>'--- '+noteNo(n)+' '+(n.kind==='report'?'report':'note')+' · '+new Date(n.t).toLocaleString('en-GB',{timeZone:'Europe/London',weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+' ---\n'+n.text+(n.imgs&&n.imgs.length?'\n[photos: '+n.imgs.map((_,j)=>noteNo(n)+'-'+(j+1)+'.jpg').join(', ')+']':'')).join('\n\n');
function notesShrink(file){return new Promise((res,rej)=>{const u=URL.createObjectURL(file),im=new Image();im.onload=()=>{const k=Math.min(1,1000/Math.max(im.width,im.height)),c=document.createElement('canvas');c.width=Math.round(im.width*k);c.height=Math.round(im.height*k);c.getContext('2d').drawImage(im,0,0,c.width,c.height);URL.revokeObjectURL(u);c.toBlob(b=>b?res(b):rej(new Error('encode')),'image/jpeg',0.72)};im.onerror=()=>{URL.revokeObjectURL(u);rej(new Error('read'))};im.src=u})}
async function notesPhoto(n,file){
  if(!API||!n.ok){toastMsg('Needs the Pi: this note has not synced yet');return}
  try{
    const b=await notesShrink(file),r=await fetch('api/notes/'+n.id+'/img',{method:'POST',headers:{'Content-Type':'image/jpeg'},body:b});
    if(!r.ok)throw new Error(String(r.status));
    const j=await r.json(),sv=(j.items||[]).find(x=>x.id===n.id);if(sv)n.imgs=sv.imgs;notesSave();toastMsg('Photo added');notesRedraw();
  }catch(e){toastMsg(e.message==='409'?'4 photos per note at most':'Could not upload the photo')}
}
function notesNames(){const o=[];NOTES.forEach(n=>(n.imgs||[]).forEach((nm,j)=>o.push({src:nm,name:noteNo(n)+'-'+(j+1)+'.jpg'})));return o}
// Share all: the text is copied first (the share sheet usually drops it when photos are attached), then a card says what to do next.
async function notesShare(){
  const txt=notesAll(),list=notesNames();
  if(!list.length){await shareText(txt,'Bus tracker beta notes');return}
  let copied=false;const cp=navigator.clipboard.writeText(txt).then(()=>{copied=true}).catch(()=>{});
  toastMsg('Getting the photos…');
  let files;try{files=await Promise.all(list.map(async x=>{const r=await fetch('api/notes/img/'+x.src);if(!r.ok)throw 0;return new File([await r.blob()],x.name,{type:'image/jpeg'})}))}catch(e){toastMsg('Could not load the photos');return}
  await cp;notesShareCard(files,txt,copied);
}
function notesShareCard(files,txt,copied){
  const old=document.getElementById('sharenote');if(old)old.remove();
  const ok=!!(navigator.canShare&&navigator.canShare({files})),o=document.createElement('div');o.id='sharenote';
  const c=document.createElement('div');c.className='c';const h=document.createElement('b');h.textContent='Ready to share';c.append(h);
  const p=document.createElement('div');
  p.textContent=(copied?'The text of all '+NOTES.length+' notes is copied. ':'The text could not be copied, so it will be sent with the photos if the phone allows. ')+(ok?'Tap Open share sheet and choose Claude, then paste the text into the message box (long-press, Paste). The '+files.length+' photo'+(files.length>1?'s are':' is')+' named like BT-012-1.jpg to match BT-012 in the text.':'This phone cannot share photos from here. Paste the text into your message and add the photos from each note.');
  c.append(p);const bar=document.createElement('div');bar.className='bar';
  const cl=document.createElement('button');cl.textContent=ok?'Cancel':'Close';cl.onclick=()=>o.remove();bar.append(cl);
  if(ok){const go=document.createElement('button');go.className='go';go.textContent='Open share sheet';
    go.onclick=async()=>{try{await navigator.share(copied?{title:'Bus tracker beta notes',files}:{title:'Bus tracker beta notes',text:txt,files});o.remove()}catch(e){if(e&&e.name==='AbortError')return;toastMsg('Sharing failed')}};bar.append(go)}
  c.append(bar);o.append(c);o.onclick=e=>{if(e.target===o)o.remove()};document.body.append(o);
}
async function shareText(txt,title){
  try{if(navigator.share){await navigator.share({title,text:txt});return}}catch(e){if(e&&e.name==='AbortError')return}
  try{await navigator.clipboard.writeText(txt);toastMsg('Copied.')}catch(e){toastMsg('Could not copy.')}
}
function drawNotesPage(){
  const d=document.getElementById('pnotes');d.innerHTML='';
  hero(d,'📝','Beta notes',API?'Reports and notes are kept on the Pi, so the phone and laptop share one list.':'Reports and notes are kept on this device (the Pi could not be reached).','t-purple');
  {const sm=outcomeSummary();if(sm){const p=document.createElement('div');p.className='ntsum';p.textContent=sm;d.append(p)}}
  const ta=document.createElement('textarea');ta.className='jin';ta.id='notetext';ta.value=noteDraft;ta.oninput=()=>{noteDraft=ta.value};ta.placeholder='Add a note: layout, odd behaviour, an idea…';d.append(ta);
  const bar=document.createElement('div');bar.className='ntbar';d.append(bar);
  const btn=(t,fn)=>{const b=document.createElement('button');b.className='jtool';b.textContent=t;b.onclick=fn;bar.append(b);return b};
  btn('＋ Add note',()=>{const v=ta.value.trim();if(!v){ta.focus();return}
    notesAdd('note',['NOTE',v,'Screen: '+(pageOpen||'map')+(window.innerWidth<820?' (phone)':' (wide)')+(document.documentElement.classList.contains('dark')?', dark':''),'Version: '+appVer(),'Timetable: '+((typeof TT!=='undefined'&&TT&&TT.date)||'none')].join('\n'));
    noteDraft='';toastMsg('Note saved');drawNotesPage()});
  if(NOTES.length){
    btn('Copy all',async()=>{try{await navigator.clipboard.writeText(notesAll());toastMsg('Copied '+NOTES.length+' notes')}catch(e){toastMsg('Could not copy')}});
    btn('Share all',notesShare);
    const cl=btn('Clear all',()=>{if(!cl._arm){cl._arm=1;cl.textContent='Tap again to clear';setTimeout(()=>{cl._arm=0;cl.textContent='Clear all'},4000);return}
      const done=()=>{NOTES=[];notesSave();drawNotesPage()};if(API)api('DELETE','/notes').then(done).catch(()=>toastMsg('Could not reach the Pi'));else done()});
  }
  [...bar.children].forEach(b=>{const t=b.textContent;if(t.charAt(0)==='＋')b.classList.add('jmain');else if(t==='Clear all')b.classList.add('jdel')});
  for(const n of NOTES.slice().reverse()){
    const c=document.createElement('div');c.className='wncard';
    const r=document.createElement('div');r.className='ntrow';
    const m=document.createElement('small');m.textContent=noteNo(n)+' · '+(n.kind==='report'?'⚑ Report · ':'📝 Note · ')+new Date(n.t).toLocaleString('en-GB',{timeZone:'Europe/London',weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
    if(!n.ok){const u=document.createElement('span');u.className='ntbadge';u.textContent=' · not on the Pi yet';m.append(u)}
    const x=document.createElement('button');x.className='jtool';x.textContent='✕';x.setAttribute('aria-label','Delete note');
    x.onclick=()=>{const done=()=>{NOTES=NOTES.filter(y=>y.id!==n.id);notesSave();drawNotesPage()};if(API&&n.ok)api('DELETE','/notes/'+n.id).then(done).catch(()=>toastMsg('Could not reach the Pi'));else done()};
    r.append(m,x);const t=document.createElement('div');t.className='ntx';t.textContent=n.text;c.append(r,t);
    if(n.imgs&&n.imgs.length){const g=document.createElement('div');g.className='ntimgs';for(const nm of n.imgs){const im=document.createElement('img');im.src='api/notes/img/'+nm;im.loading='lazy';im.alt='Photo on note';im.onclick=()=>window.open(im.src,'_blank');g.append(im)}c.append(g)}
    if(API&&(n.imgs||[]).length<4){const fi=document.createElement('input');fi.type='file';fi.accept='image/*';fi.hidden=true;fi.onchange=()=>{const f=fi.files[0];fi.value='';if(f)notesPhoto(n,f)};
      const pb=document.createElement('button');pb.className='jtool';pb.textContent='📷 Add photo';pb.onclick=e=>{e.stopPropagation();fi.click()};const pr=document.createElement('div');pr.className='ntbar';pr.append(pb,fi);c.append(pr)}
    d.append(c);
  }
  if(!NOTES.length)pempty(d,'📝','No notes yet','Tap ⚑ Report wrong time on a journey or stop board, or add a note above.');
}
// Reports: the details are filled in for you; you can add a note about what looked wrong before saving.
const ctxLines=()=>['Device: '+(window.innerWidth<820?'phone':'wide screen')+(document.documentElement.classList.contains('dark')?', dark':', light'),'Screen: '+(pageOpen||'map'),'Pi API: '+(API?'yes':'no'),'Walking pace: '+WALKSPD+' m/s','Online: '+(navigator.onLine?'yes':'no'),...errLines()];
function saveReport(lines,note,extra){
  const txt=['BUS TRACKER REPORT',...(note?['Note: '+note]:[]),...(extra||[]),...lines,'Version: '+appVer(),'Timetable: '+((typeof TT!=='undefined'&&TT&&TT.date)||'none'),...ctxLines(),'Sent: '+new Date().toLocaleString('en-GB',{timeZone:'Europe/London'})].join('\n');
  notesAdd('report',txt);toastMsg('Saved to Beta notes');
}
function reportDialog(lines,opts){
  opts=opts||{};const old=document.getElementById('rdlg');if(old)old.remove();
  const o=document.createElement('div');o.id='rdlg';const p=document.createElement('div');p.className='rdbox';
  const h=document.createElement('b');h.textContent=opts.title||'Report a problem';
  const sm=document.createElement('small');sm.textContent=opts.sub||'The journey, stops, walks, times and app details are added for you. Say what looked wrong if you want to.';
  const ta=document.createElement('textarea');ta.className='jin';ta.rows=3;ta.placeholder='What looked wrong? (optional)';
  const bar=document.createElement('div');bar.className='rdbar';
  const sv=document.createElement('button');sv.className='pri';sv.textContent='Save report';
  const cn=document.createElement('button');cn.textContent='Cancel';
  sv.onclick=()=>{saveReport(lines,ta.value.trim(),opts.extra);o.remove();if(opts.after)opts.after()};
  cn.onclick=()=>o.remove();o.onclick=e=>{if(e.target===o)o.remove()};
  bar.append(sv,cn);p.append(h,sm,ta,bar);o.append(p);document.body.append(o);setTimeout(()=>ta.focus(),50);
}
async function sendReport(lines,opts){reportDialog(lines,opts)}
// After a planned trip: "Did this plan work?" with one-tap answers; the tally is shown on the Beta notes page.
let OUTC=[];try{OUTC=JSON.parse(localStorage.getItem('bt-outcomes')||'[]')}catch(e){}
const OUTN={ok:'right',late:'bus late',missed:'bus missed',stop:'wrong stop',other:'other'};
function outcomeSummary(){
  if(!OUTC.length)return'';const c={};OUTC.forEach(x=>{c[x.o]=(c[x.o]||0)+1});
  return 'Trips checked: '+OUTC.length+' · '+Object.keys(OUTN).filter(k=>c[k]).map(k=>c[k]+' '+OUTN[k]).join(' · ');
}
let LASTJ=null;try{LASTJ=JSON.parse(localStorage.getItem('bt-lastj')||'null')}catch(e){}
const lastjStore=()=>{try{localStorage.setItem('bt-lastj',JSON.stringify(LASTJ))}catch(e){}};
function tripQHide(){const e=document.getElementById('tripq');if(e)e.remove()}
function tripQAnswer(o){
  const r=LASTJ;if(!r)return;r.done=1;lastjStore();tripQHide();
  if(o==='skip')return;
  OUTC.push({t:Date.now(),o,title:r.title});OUTC=OUTC.slice(-200);try{localStorage.setItem('bt-outcomes',JSON.stringify(OUTC))}catch(e){}
  if(o==='ok'){toastMsg('Thanks, logged as right');if(pageOpen==='notes')drawNotesPage();return}
  reportDialog(r.ctx||[],{title:'What happened?',sub:'Outcome: '+OUTN[o]+'. The journey details are added for you. Say what you saw if you want to.',extra:['Outcome: '+OUTN[o]+' (after the trip)']});
}
function tripQCheck(){
  const r=LASTJ,now=Date.now();
  if(!r||r.done||now<r.expires||document.getElementById('tripq'))return;
  if(now>r.expires+4*3600e3){r.done=1;lastjStore();return}
  const q=document.createElement('div');q.id='tripq';
  const h=document.createElement('b');h.textContent='Did this plan work?';
  const sm=document.createElement('small');sm.textContent=r.title+' · '+r.when;
  const bar=document.createElement('div');bar.className='tqb';
  [['✓ Yes, right','ok'],['Bus late','late'],['Bus missed','missed'],['Wrong stop','stop'],['Something else','other'],["Didn't take it",'skip']].forEach(([t,o])=>{const b=document.createElement('button');b.textContent=t;b.onclick=()=>tripQAnswer(o);bar.append(b)});
  const x=document.createElement('button');x.className='tqx';x.textContent='✕';x.setAttribute('aria-label','Close without answering');x.title='Close without answering';x.onclick=()=>tripQAnswer('skip');
  q.append(x,h,sm,bar);document.body.append(q);
}
setTimeout(tripQCheck,4000);setInterval(tripQCheck,60000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)setTimeout(tripQCheck,500)});
function reportBtn(getLines,label){const b=document.createElement('button');b.className='jtool rep';b.textContent=label||'⚑ Report wrong time';b.onclick=e=>{e.stopPropagation();let l;try{l=getLines()}catch(x){l=['(could not read details)']}sendReport(l)};return b}
function drawWnPage(){
  const d=document.getElementById('pwn');d.innerHTML='';
  hero(d,'✨',"What's new",`Changes to the bus tracker from the last ${WN.days} days.`,'t-purple');
  for(const x of WN.items){
    const c=document.createElement('div');c.className='wncard'+(isRead('w'+x.id)?'':' new');
    const t=document.createElement('b');t.textContent=x.title;const m=document.createElement('small');m.textContent=new Date(x.date+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'short',timeZone:'UTC'});
    c.append(t,m);if(x.text){const p=document.createElement('div');p.className='wntx';p.textContent=x.text;c.append(p)}d.append(c);
  }
  if(!WN.items.length)pempty(d,'✨','Nothing new','No updates in the last '+WN.days+' days.');
  wnMark();
}
// ---- The bell: a feed of fired alerts, disruptions on your saved routes and What's new, each with read/unread state ----
var INBOX=[];
const lsGet=(k,d)=>{try{return JSON.parse(localStorage.getItem(k)||'null')??d}catch(e){return d}},lsSet=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}};
function readSet(){return new Set(lsGet('bt-read',[]))}
function isRead(k){return readSet().has(k)}
function markRead(k){const r=readSet();if(r.has(k))return;r.add(k);lsSet('bt-read',[...r].slice(-500))}
const dkey=d=>'d'+(d.id||d.summary);
function inboxUnseen(){return INBOX.filter(x=>!isRead('a'+x.id))}
function disUnseen(){return disSaved().filter(d=>!isRead(dkey(d)))}
async function loadInbox(){if(!API)return;try{const j=await api('GET','/outbox?since=0');INBOX=(j.items||[]).slice().sort((a,b)=>b.id-a.id);drawBell();if(!inboxp.hidden)drawInbox()}catch(e){}}
function drawBell(){
  const b=document.getElementById('bell');if(!b)return;
  let n=0;try{n=inboxUnseen().length}catch(e){}
  b.innerHTML='🔔'+(n?`<span class="dot">${n>9?'9+':n}</span>`:'');
  b.title=n?n+' unread alert'+(n>1?'s':''):'Notifications';
  const g=document.getElementById('dsign');if(!g)return;
  let all=[],lng=0,u=0;try{all=API?disNow():[];lng=API?disSaved().length:0;u=all.filter(d=>!isRead(dkey(d))).length}catch(e){}
  // bright when something short or unplanned affects saved routes; dim (no number) when only long-running planned works do; hidden when nothing does
  g.hidden=!lng;g.classList.toggle('dim',!!lng&&!all.length);g.innerHTML='🚧'+(u?`<span class="dot">${u>9?'9+':u}</span>`:'');
  g.title=all.length?(u?u+' new d':'D')+'isruption'+(all.length>1?'s':'')+' on your routes':(lng?'Long-running disruptions on your routes':'Disruptions on your routes');g.setAttribute('aria-label',g.title);
}
// Disruptions that matter now: unplanned ones, and planned works that end within 14 days (the feed has no start date).
// Long-running planned works stay in More > Disruptions but do not light the 🚧.
function disNow(){const lim=Date.now()+14*864e5;return disSaved().filter(d=>!d.planned||(d.until&&Date.parse(d.until)<=lim))}
var inboxp=document.createElement('div');inboxp.id='inboxp';inboxp.hidden=true;document.body.append(inboxp);
var inOpen=new Set(),inWn=false;
function drawInbox(){
  const keep=inboxp.scrollTop;inboxp.innerHTML='';
  const hd=document.createElement('div');hd.className='inhd';const t=document.createElement('b');t.textContent='Notifications';hd.append(t);
  const unread=()=>inboxUnseen().length+wnUnseen().length;
  const all=document.createElement('button');all.textContent='✓ Mark all as read';all.disabled=!unread();
  all.onclick=()=>{for(const x of INBOX)markRead('a'+x.id);for(const x of disSaved())markRead(dkey(x));wnMark();drawInbox()};
  const x=document.createElement('button');x.className='x';x.textContent='✕';x.setAttribute('aria-label','Close');x.onclick=closeInbox;hd.append(all,x);inboxp.append(hd);
  // one row: dot (unread), icon, title, optional time; tap to expand details and mark as read
  const row=(key,icon,title,time,build)=>{
    const wrap=document.createElement('div');wrap.className='inrow2'+(isRead(key)?'':' unread');
    const r=document.createElement('button');r.className='inhead';
    r.innerHTML='<i></i><span class="ic"></span><span class="tx"></span><time></time><span class="ch">›</span>';
    r.querySelector('.ic').textContent=icon;r.querySelector('.tx').textContent=title;r.querySelector('time').textContent=time||'';
    const det=document.createElement('div');det.className='indet';det.hidden=!inOpen.has(key);build(det);
    r.onclick=()=>{if(inOpen.has(key))inOpen.delete(key);else inOpen.add(key);markRead(key);drawBell();drawChips();drawInbox()};
    wrap.append(r,det);inboxp.append(wrap);
  };
  const sec=t=>{const e=document.createElement('div');e.className='insec';e.textContent=t;inboxp.append(e)};
  const link=(box,label,fn)=>{const b=document.createElement('button');b.className='inbtn';b.textContent=label;b.onclick=fn;box.append(b)};
  sec('Alerts');
  if(!API){const e=document.createElement('div');e.className='inempty';e.textContent='Alerts that fire appear here when the tracker server is running.';inboxp.append(e)}
  else if(!INBOX.length){const e=document.createElement('div');e.className='inempty';e.textContent='No alerts in the last day. Set one with the 🔔 beside a bus on a stop board.';inboxp.append(e)}
  for(const it of INBOX.slice(0,15))row('a'+it.id,'🔔',it.message,new Date(it.t*1000).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'}),det=>{
    const p=document.createElement('div');p.textContent='Sent at '+new Date(it.t*1000).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'})+(it.link?'.':'. Tap the row again to close.');det.append(p);
    if(it.link)link(det,'Show on the map',()=>{closeInbox();location.href=it.link});
  });
  // What's new sits at the bottom as an inline list
  const wh=document.createElement('button');wh.className='inwn';const wu=wnUnseen().length;
  wh.innerHTML='<span>✨ What\'s new</span><span class="b"></span><span class="ch"></span>';wh.querySelector('.b').textContent=wu>99?'99+':(wu?wu:'');wh.querySelector('.b').hidden=!wu;wh.querySelector('.ch').textContent=inWn?'⌃':'⌄';
  wh.onclick=()=>{const was=inWn;inWn=!inWn;if(was)wnMark();drawInbox()};inboxp.append(wh);
  if(inWn){
    if(!WN.items.length){const e=document.createElement('div');e.className='inempty';e.textContent='Nothing new in the last '+WN.days+' days.';inboxp.append(e)}
    for(const it of WN.items)row('w'+it.id,'✨',it.title,new Date(it.date+'T12:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'}),det=>{const p=document.createElement('div');p.textContent=it.text||'';det.append(p)});
  }
  const ft=document.createElement('div');ft.className='inft';
  link(ft,'⚠ All disruptions',()=>{closeInbox();openPage('disruptions')});link(ft,'📍 '+(manualLoc?'My location: '+manualLoc.name:'My location'),()=>{closeInbox();openPage('where')});inboxp.append(ft);
  inboxp.scrollTop=keep;
}
function closeInbox(){if(!inboxp.hidden&&inWn)wnMark();inboxp.hidden=true}
function toggleInbox(){if(!inboxp.hidden){closeInbox();return}if(sheetOwner)closeSheet();drawInbox();inboxp.hidden=false;if(API)loadInbox()}
document.getElementById('bell').onclick=e=>{e.stopPropagation();toggleInbox()};
document.getElementById('dsign').onclick=e=>{e.stopPropagation();closeInbox();for(const d of disNow())markRead(dkey(d));openPage('disruptions');drawBell();drawChips()};
document.addEventListener('click',e=>{if(!inboxp.hidden&&e.target.isConnected&&!inboxp.contains(e.target)&&e.target.id!=='bell'&&!e.target.closest('#bell'))closeInbox()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!inboxp.hidden)closeInbox()});
setInterval(()=>{if(API)loadInbox()},60000);
// ---- Disruptions (BODS SIRI-SX via the API container): shown on bus cards, stop boards, journeys and their own page ----
var DIS=[],disErr=null;loadWn();
async function loadDis(){try{const j=await api('GET','/disruptions');DIS=(j.items||[]).filter(d=>{const t=Date.parse(d.until);return !(t+86400000<Date.now())});disErr=j.error||null;drawChips();if(pageOpen==='alerts')drawAlerts()}catch(e){}}
function disFor(o){
  const L=String(o.line||'').toLowerCase(),op=o.op||o.operator||'';
  return DIS.filter(d=>(L&&d.lines.some(x=>String(x).toLowerCase()===L)&&(!op||!d.ops.length||d.ops.includes(op)))||(o.stop&&d.stops.includes(o.stop)));
}
function disUnion(...lists){const seen=new Set(),out=[];for(const l of lists)for(const d of l)if(!seen.has(d.id+d.summary)){seen.add(d.id+d.summary);out.push(d)}return out}
function disChip(list){
  if(!list.length)return null;
  const b=document.createElement('button');b.className='dchip';b.textContent=`⚠ ${list.length} disruption${list.length>1?'s':''}: ${list[0].summary.slice(0,60)}${list[0].summary.length>60?'…':''}`;
  b.onclick=e=>{e.stopPropagation();if(sheetOwner)closeSheet();openPage('disruptions')};return b;
}
function disSaved(){
  const stopIds=[places.home,places.work,...favStops().map(x=>x.id)].filter(Boolean);
  return DIS.filter(d=>favs.some(f=>d.lines.some(x=>String(x).toLowerCase()===String(f).toLowerCase()))||d.stops.some(x=>stopIds.includes(x)));
}
function disHere(){
  const lines=new Set([...markers.values()].map(m=>String(m._line||'').toLowerCase()).filter(Boolean)),stopsIn=new Set();
  if(TT){const b=map.getBounds();let n=0;
    for(let la=Math.floor(b.getSouth()*100);la<=Math.floor(b.getNorth()*100)&&n<2000;la++)for(let lo=Math.floor(b.getWest()*100);lo<=Math.floor(b.getEast()*100);lo++)for(const si of stopGrid.get(la+','+lo)||[]){stopsIn.add(TT.stops[si][0]);n++}}
  return DIS.filter(d=>d.lines.some(x=>lines.has(String(x).toLowerCase()))||d.stops.some(x=>stopsIn.has(x)));
}
function drawDisPage(d){
  d.innerHTML='';
  const h0=document.createElement('div');h0.className='phead2';h0.textContent='Disruptions';d.append(h0);pdesc(d,'Diversions and closures reported by the bus operators and councils (Bus Open Data Service).');
  if(!API){pempty(d,'🔌','Needs the tracker server','Disruptions come through the bus-tracker API container.');return}
  if(disErr&&!DIS.length){pempty(d,'📡','Could not load disruptions',disErr);return}
  const saved=disSaved(),here=disUnion(disHere()).filter(x=>!saved.includes(x));
  const card=x=>{
    const c=document.createElement('div');c.className='dcard'+(x.sev==='severe'||x.sev==='verySevere'?' sev':'');
    const t=document.createElement('b');const short=x.summary.length>70?x.summary.slice(0,67).replace(/[\s,(]+\S*$/,'')+'…':x.summary;t.textContent=short;c.append(t);
    const m=document.createElement('small');m.textContent=(x.planned?'Planned':'Unplanned')+(x.until?' · until '+new Date(x.until).toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'Europe/London'}):'');c.append(m);
    if(x.lines.length){const r=document.createElement('div');r.className='dlines';for(const l of x.lines.slice(0,10)){const g=document.createElement('span');g.className='rt';g.textContent=l;g.style.background=tagCol(l);r.append(g)}c.append(r)}
    const more=x.desc||short!==x.summary;
    if(more){const dt=document.createElement('div');dt.className='ddesc';dt.hidden=true;dt.textContent=(short!==x.summary?x.summary+'. ':'')+(x.desc||'');
      const tg=document.createElement('button');tg.className='dmore';tg.textContent='Show details';tg.onclick=()=>{dt.hidden=!dt.hidden;tg.textContent=dt.hidden?'Show details':'Hide details'};c.append(tg,dt)}
    return c;
  };
  const sect=(title,list)=>{if(!list.length)return;const h=document.createElement('div');h.className='phead2';h.textContent=title;d.append(h);for(const x of list.slice(0,30))d.append(card(x))};
  sect('On your saved routes and stops',saved);sect('Around the map and live buses',here);
  if(!saved.length&&!here.length)pempty(d,'✅','No disruptions reported','Nothing active on your saved routes and stops, or around the part of the map you are looking at.');
  const f=document.createElement('div');f.className='jnote foot';f.textContent=`${DIS.length} active across the country.`;d.append(f);
}
// Shared pieces: loading placeholders and a compact departure row.
function skelInto(el,n){el.innerHTML='';for(let i=0;i<n;i++){const k=document.createElement('div');k.className='skel';el.append(k)}}
function miniRow(r,subText,late){
  const d=document.createElement('div');d.className='brow';
  const a=document.createElement('span');a.className='rt';a.textContent=r.tr[0];a.style.background=tagCol(r.tr[0]);
  const mid=document.createElement('div');mid.className='bmid';const b=document.createElement('b');b.textContent='to '+(r.tr[1]||'?');
  const sm=document.createElement('small');sm.textContent=subText;if(late)sm.className='late';mid.append(b,sm);
  const e=document.createElement('span');e.className='eta'+(r.ok?' live':'')+(r.ok&&r.eta<45?' due':'');e.textContent=r.ok?(r.eta<45?'Due':Math.max(1,Math.round(r.eta/60))+' min'):hhmm(r.ts);
  d.append(a,mid,e);return d;
}
