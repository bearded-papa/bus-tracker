// The Status page (🩺): how the app and the server are doing. Moved out of js/server.js as the first ES module of the split (step 3), wired like weather.js:
// everything it needs from the rest of the page is passed in once (see initStatus in index.html) and read when the page is drawn,
// so this file touches no shared variable directly.
export function initStatus(dep){
  const {api,appVer,hero,reportDialog,toastMsg,ttStale}=dep;
  async function drawStatusPage(){
    const API=dep.API(),ERRL=dep.ERRL(),SRCH=dep.SRCH(),WALKSPD=dep.WALKSPD(),TT=dep.TT();   // read now: these change while the page is open
  const d=document.getElementById('pstatus');d.innerHTML='';
  hero(d,'🩺','Status','How the app and the server are doing. Save it as a report to send everything at once.','t-teal');
  const L=['STATUS'],when=t=>t?new Date(t*1000).toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'never';
  const box=document.createElement('div');box.className='wncard';d.append(box);
  let cur=box;const bad=[];
  // Each section is a folded <details> with a one-line summary; rows are added to the section that is current. The report text L still carries every line.
  const sec=t=>{const dt=document.createElement('details');dt.className='stsec';const sm=document.createElement('summary');sm.className='sth';sm.textContent=t;dt.append(sm);const body=document.createElement('div');dt.append(body);box.append(dt);cur=body;L.push('',t.toUpperCase());return sm};
  const sum=(sm,t)=>{if(!sm||!t)return;let e=sm.querySelector('small');if(!e){e=document.createElement('small');sm.append(e)}e.textContent=t};
  const row=(k,v,cls)=>{const r=document.createElement('div');r.className='strow';const a=document.createElement('span');a.textContent=k;const b=document.createElement('b');b.textContent=v;if(cls)b.className=cls;if(cls==='stbad')bad.push(k);r.append(a,b);cur.append(r);L.push(k+': '+v)};
  const tt=typeof TT!=='undefined'&&TT;
  const smDev=sec('This device');
  let webImg='';try{webImg=String((await (await fetch('version.json',{cache:'no-store'})).json()).image||'')}catch(e){}   // the web container's own build label (written when the image is built)
  row('Web files build',webImg||'unknown (an older image)');
  row("Latest What's new entry",appVer());
  row('Timetable date',(tt&&tt.date)||'not loaded',ttStale()?'stbad':'');
  if(tt&&tt.trips)row('Trips and stops',tt.trips.length+' trips, '+tt.stops.length+' stops');
  row('Live buses in view',String(markers.size));
  row('Screen',(window.innerWidth<820?'phone':'wide screen')+(document.documentElement.classList.contains('dark')?', dark':', light'));
  row('Online',navigator.onLine?'yes':'no',navigator.onLine?'stok':'stbad');
  row('Notifications',typeof Notification!=='undefined'?Notification.permission:'not supported');
  row('Walking pace',WALKSPD+' m/s');
  try{let n=0;for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);n+=k.length+(localStorage.getItem(k)||'').length}row('Stored on this device',Math.round(n/1024)+' KB')}catch(e){}
  sum(smDev,'version '+appVer());
  const pi=document.createElement('div');pi.className='jnote';pi.textContent='Asking the server…';cur.append(pi);
  const bar=document.createElement('div');bar.className='ntbar';d.append(bar);
  const btn=(t,fn)=>{const b=document.createElement('button');b.className='jtool';b.textContent=t;b.onclick=fn;bar.append(b);return b};
  btn('Save as report',()=>reportDialog(L,{title:'Report with status',sub:'The status below is added for you. Say what looked wrong if you want to.'}));
  btn('Copy status',async()=>{try{await navigator.clipboard.writeText(L.join('\n'));toastMsg('Status copied')}catch(e){toastMsg('Could not copy')}});
  btn('Refresh',()=>drawStatusPage());
  const nb=btn('Send test notification',async()=>{
    nb.disabled=true;nb.textContent='Sending…';const old=d.querySelector('.tstcard2');if(old)old.remove();
    const card=document.createElement('div');card.className='wncard tstcard2';d.append(card);
    const add=(k,v,cls)=>{const r=document.createElement('div');r.className='strow';const x=document.createElement('span');x.textContent=k;const y=document.createElement('b');y.textContent=v;if(cls)y.className=cls;r.append(x,y);card.append(r);L.push('Test notification '+k+': '+v)};
    const wt=document.createElement('div');wt.className='strow';wt.textContent='Sending…';card.append(wt);card.scrollIntoView({block:'nearest'});
    try{const res=await api('POST','/notify/test',{});wt.remove();for(const x of res.results||[])add(x.channel,(x.ok?'accepted: ':'FAILED: ')+x.detail,x.ok?'stok':'stbad');add('Check your phone','A route accepting it only means the server took it. Look at the phone to see it arrive.')}
    catch(e){wt.remove();add('Test','could not ask the server: '+String(e&&e.message||e),'stbad')}
    card.scrollIntoView({block:'nearest'});nb.disabled=false;nb.textContent='Send test notification';
  });
  const tb=btn('Test daily alerts now',async()=>{
    tb.disabled=true;tb.textContent='Testing…';const old=d.querySelector('.tstcard');if(old)old.remove();
    const card=document.createElement('div');card.className='wncard tstcard';d.append(card);
    const add=(k,v,cls)=>{const r=document.createElement('div');r.className='strow';const x=document.createElement('span');x.textContent=k;const y=document.createElement('b');y.textContent=v;if(cls)y.className=cls;r.append(x,y);card.append(r);L.push('Test '+k+': '+v)};
    const wt=document.createElement('div');wt.className='strow';wt.textContent='Asking the server…';card.append(wt);card.scrollIntoView({block:'nearest'});   // these buttons sit below the long log, so show something at once and keep the result in view
    try{const res=await api('GET','/commutes/test');wt.remove();if(!(res.results||[]).length)add('Daily alerts','none set up on the server');for(const x of res.results||[])add(x.name,x.text,/error|not in the (Pi|server)|no direct|not today|PAUSED/.test(x.text)?'stbad':'stok')}
    catch(e){wt.remove();add('Test','could not ask the server: '+String(e&&e.message||e),'stbad')}
    card.scrollIntoView({block:'nearest'});tb.disabled=false;tb.textContent='Test daily alerts now';
  });
  tb.classList.add('jmain');
  // server part
  pi.remove();const smSrv=sec('The server');let srvInfo='',ttInfo='',alInfo='';
  if(!API){row('Server','not reachable from this page','stbad')}
  else{
    const t0=Date.now();let s=null,err='';
    try{s=await api('GET','/status')}catch(e){err=String(e&&e.message||e)}
    if(!s){row('Server',err.includes('404')?'too old for this page: the server needs updating':'did not answer ('+err+')','stbad')}
    else{
      row('Server','answered in '+(Date.now()-t0)+' ms','stok');srvInfo='answered in '+(Date.now()-t0)+' ms'+(s.image?' · '+s.image:'');   // the image label shows on the folded line, not only inside
      if(s.image)row('Image',s.image);
      {const u=s.update;   // is there a newer release? (the API asks GitHub every 6 hours; Check now asks again)
       const r=document.createElement('div');r.className='strow';const a=document.createElement('span');a.textContent='Update check';const b=document.createElement('b');r.append(a,b);
       const chk=()=>{const c=document.createElement('button');c.className='stchk';c.textContent='Check now';c.onclick=async()=>{c.disabled=true;try{const n=await api('GET','/status?update=1');say(n.update)}catch(e){b.textContent='could not ask the server'}};return c};
       const say=u=>{b.textContent='';b.className='';
         if(!u||!u.ok){b.textContent=(u&&u.why)||'not checked yet';b.append(' ',chk());return}
         if(u.update){b.className='stup';b.append('Update available: ');if(String(u.url).indexOf('https://github.com/')===0){const l=document.createElement('a');l.href=u.url;l.target='_blank';l.rel='noopener';l.textContent=u.tag+' (release notes)';b.append(l)}else b.append(u.tag);b.append(' · update the image and redeploy both containers')}
         else{b.className='stok';b.textContent='up to date (latest release '+u.tag+(u.date?', '+u.date:'')+')'}
         b.append(' ',chk())};
       say(u);cur.append(r);{const ir=[...cur.querySelectorAll('.strow')].find(x=>x.firstChild&&x.firstChild.textContent==='Image');if(ir){const ar=document.createElement('button');ar.type='button';ar.className='verchk';ar.textContent='↻';ar.title='Check for a newer release';ar.setAttribute('aria-label','Check for a newer release');ar.onclick=()=>{const c=r.querySelector('.stchk');if(c)c.click()};ir.lastChild.append(' ',ar)}};L.push('Update check: '+(u?(u.ok?(u.update?'update available '+u.tag:'up to date ('+u.tag+')'):u.why):'not checked yet'))}
      if(s.seen_as)row('Your address, as the server sees it',s.seen_as.ip+(s.seen_as.proxy?' (passed on by the proxy in front)':' (no proxy header: behind a proxy this would be the proxy itself, and everyone would share one sign-in lock counter)'));
      {const dc=s.data_check||[],bd=dc.filter(d=>!d.ok);   // can the app write to its folders? (a wrong owner shows up here, not only as a failed sign-in)
       for(const d of bd)row('Data folder '+d.path,'cannot be written ('+d.why+'). Run chown -R 1000:1000 on the folder behind it (docker inspect shows it under Mounts), then restart the API.','stbad');
       if(dc.length&&!bd.length)row('Data folders','writable','stok')}
      if(webImg&&s.image){   // the web container's own label against the API's: a mismatch means one container was redeployed and the other was not
        const same=webImg===s.image,bn=x=>{const m=/beta\.(\d+)(?:\+(\d+))?/.exec(x);return m?[+m[1],+(m[2]||0)]:null},a=bn(webImg),b=bn(s.image);
        const older=a&&b&&(a[0]!==b[0]||a[1]!==b[1])?((a[0]<b[0]||(a[0]===b[0]&&a[1]<b[1]))?'web':'api'):'';
        row(same?'Web and server':'Web and server differ',same?'same build: '+s.image:'web files are '+webImg+', server is '+s.image+(older==='api'?'. The server is behind: recreate the API container.':older==='web'?'. The web files are behind: recreate the web container.':'. Recreate both containers from the same image.'),same?'stok':'stbad')}
      row('Running for',s.uptime>86400?Math.floor(s.uptime/86400)+(Math.floor(s.uptime/86400)===1?' day':' days'):s.uptime>3600?Math.floor(s.uptime/3600)+(Math.floor(s.uptime/3600)===1?' hour':' hours'):Math.floor(s.uptime/60)+' min');
      row('Timetable built',when(s.timetable_built));row('Tomorrow built',when(s.tomorrow_built));
      row('Timetable date',(s.timetable_date||'unknown')+(s.today&&s.timetable_date&&s.timetable_date!==s.today?' (not today: daily alerts are skipped)':''),s.today&&s.timetable_date&&s.timetable_date!==s.today?'stbad':'');
      ttInfo=(s.timetable_date||'unknown')+(s.today&&s.timetable_date&&s.timetable_date!==s.today?' (not today)':'');sum(smSrv,srvInfo);
      row('Road shape files',String(s.shape_files));
      const w=s.walk||{};row('Walk routes today',(w.today||0)+' of '+w.cap_day,(w.today||0)>=w.cap_day*.8?'stbad':'');row('Saved walks',String(w.cached||0));{const pl=s.places;if(pl){const l=pl.last||{};row('Places of interest (saved)',pl.places?pl.places+' places from '+pl.counties+' county files, saved '+when(pl.made)+(l.failed?' · '+l.failed+' failed last time: '+(l.error||''):''):(l.error?'nothing saved yet: '+l.error:'nothing saved yet (downloaded after the next map data update)'),l.failed&&!pl.places?'stbad':'')}}
      for(const [k,v] of Object.entries(w.providers||{})){
        if(k==='openrouteservice'&&!(s.keys&&s.keys.ors))continue;if(k==='valhalla'&&!(s.keys&&s.keys.valhalla))continue;
        row(k==='valhalla'?'Walking router (own Valhalla)':k==='osrm'?'Walking router (main)':'Walking router (backup)',v.ok+' worked, '+v.fail+' failed'+(v.fail&&v.last_err?' (last: '+v.last_err+', '+when(v.last_err_t)+')':''),v.fail&&v.last_err_t>v.last_ok?'stbad':'');
      }
      {const w=s.widget;if(w)row('Widget and notification',w.calls?'last asked '+when(w.t)+': '+w.late+' late bus'+(w.late===1?'':'es')+', leave-in '+(w.leave?'yes':'no')+', rain line '+(w.rain?'yes':'no')+' ('+w.calls+' asks since start)'+(w.err?' · last problem: '+w.err+' '+when(w.err_t):''):'not asked since the server started',w.err&&w.err_t>=w.t?'stbad':'')}
      {const wx=s.weather;if(wx)row('Weather forecast',(wx.ok||wx.fail?wx.ok+' worked, '+wx.fail+' failed'+(wx.fail&&wx.last_error?' (last: '+wx.last_error+', '+when(wx.last_error_t)+')':''):'not used yet'),wx.fail&&wx.last_error_t>wx.last_ok?'stbad':'')}
      const c=s.counts||{};row('Saved on the server',(c.alerts||0)+' alerts, '+(c.commutes||0)+' daily alerts, '+(c.notes||0)+' notes');
      for(const q of (s.commutes||[]))row('Daily alert: '+q.name,(q.last?'last made '+q.last:'never made yet')+(q.note?' · '+(q.note_t?when(q.note_t)+' ':'')+q.note:' · not checked yet'));
      {const q=(s.commutes||[]).find(x=>x.last);alInfo=q?'last made '+q.last:'none made yet'}
      if(s.history&&s.history.key){const hh=s.history,bad=hh.on&&(hh.quiet||hh.error||hh.disk_low);   // the bus lateness recorder (Admin, Bus history has the detail)
        row('Bus recorder',!hh.on?'switched off':hh.quiet?'no bus saved for over 30 minutes'+(hh.error?': '+hh.error:''):hh.disk_low?'recording, but the disk is nearly full':hh.error?'trouble: '+hh.error:hh.last_bus?'recording, newest bus '+when(hh.last_bus)+(hh.matched_share!=null?', '+Math.round(hh.matched_share*100)+'% matched':''):'starting',bad?'stbad':'')}
      if(s.trains){const t=s.trains,ix=t.index||{},rp=ix.report||{},ib=t.inbox||{},ls=ib.last||{};
        row('Train timetable',t.file?'file saved'+(t.age_days!=null?', '+t.age_days+' days old':''):'none uploaded yet',t.age_days>=30?'stbad':'');
        row('Train index',ix.busy?'building: '+(ix.msg||''):ix.have?'built'+(rp.schedules?', '+rp.schedules+' schedules':'')+(rp.stations!=null?', '+rp.stations+' stations':''):(t.file?'not built yet':'none'),t.file&&!ix.have&&!ix.busy?'stbad':'');
        row('Train inbox (SFTP)',(ib.waiting||[]).length?(ib.waiting.length+' file(s) waiting'):'empty'+(ls.t?', last pick-up '+when(ls.t)+(ls.ok===false?' FAILED: '+(ls.why||''):''):''))}
      if(s.routes)row('Alert routes set up',['telegram','pushover','email'].map(n=>n+': '+(s.routes[n]?'yes':'no')).join(' · '));
      if(s.paused&&s.paused.on)row('Alerts are paused',s.paused.until>0?'until '+new Date(s.paused.until*1000).toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'until you resume (Settings, Alerts). No alert messages are sent.','stbad');
      if(s.commute_err&&s.commute_err.t)row('Daily alert error',when(s.commute_err.t)+' '+s.commute_err.m,'stbad');
      if(s.alert_err&&s.alert_err.t)row('Alert watcher problem',when(s.alert_err.t)+' '+s.alert_err.m,'stbad');
      const k=s.keys||{};row('Set up',['Bus data '+(k.bods?'yes':'NO'),'Place search '+(k.os?'yes':'no'),'Gotify '+(k.gotify?'yes':'no'),'ntfy '+(k.ntfy?'yes':'no'),...(s.routes?['telegram','pushover','email'].map(n=>n[0].toUpperCase()+n.slice(1)+' '+(s.routes[n]?'yes':'no')):[]),'Public URL '+(k.public_url?'yes':'NO'),'Backup walking router '+(k.ors?'yes':'no')].join(' · '));
      if((s.commute_log||[]).length){
        // Repeats of the same line for the same alert (same result as that alert's previous line) are shown once with a count. The report still carries every line.
        const smDal=sec('Daily alert log');sum(smDal,'latest: '+when(s.commute_log[s.commute_log.length-1][0]));
        const all=s.commute_log.slice().reverse(),gs=[];
        const last={};for(const x of all){const g=last[x[1]];if(g&&g.x[2]===x[2]){g.n++;g.old=x[0]}else{const n={x,n:1,old:x[0]};last[x[1]]=n;gs.push(n)}}   // per alert: each alert's own repeats, even when two alerts log one after the other
        const mk=(k,v)=>{const r=document.createElement('div');r.className='strow';const a=document.createElement('span');a.textContent=k;const b=document.createElement('b');b.textContent=v;r.append(a,b);return r};
        const gEls=gs.map(g=>mk(when(g.x[0])+' '+g.x[1],g.x[2]+(g.n>1?' ×'+g.n+' (since '+when(g.old)+')':''))),fEls=all.map(x=>mk(when(x[0])+' '+x[1],x[2]));
        fEls.forEach(e=>{e.style.display='none'});gEls.forEach(e=>cur.append(e));fEls.forEach(e=>cur.append(e));
        for(const x of all)L.push(when(x[0])+' '+x[1]+': '+x[2]);
        if(gs.length<all.length){const t=document.createElement('button');t.className='jtool';t.textContent='Show every line';let full=false;
          t.onclick=()=>{full=!full;gEls.forEach(e=>{e.style.display=full?'none':''});fEls.forEach(e=>{e.style.display=full?'':'none'});t.textContent=full?'Show grouped lines':'Show every line'};cur.append(t)}
      }
      if((s.alert_log||[]).length){{const sm=sec('Alert log (what the watcher did)');sum(sm,'latest: '+when(s.alert_log[s.alert_log.length-1][0]))}for(const x of s.alert_log.slice().reverse())row(when(x[0])+' '+x[1],x[2])}
      if((s.notify_log||[]).length){{const l=s.notify_log[s.notify_log.length-1];const sm=sec('Messages sent (every route)');sum(sm,'latest: '+when(l[0])+', '+(l[2]?'accepted':'FAILED'))}for(const x of s.notify_log.slice().reverse())row(when(x[0])+' '+({gotify:'Gotify',ntfy:'ntfy',telegram:'Telegram',pushover:'Pushover',email:'Email',push:'Web push'}[x[1]]||String(x[1]))+' · '+x[3],(x[2]?'accepted: ':'FAILED: ')+x[4],x[2]?'stok':(Date.now()/1000-x[0]<86400?'stbad':''))}
      if((s.map_builds||[]).length){const dur=t=>t>=60?Math.floor(t/60)+' min '+String(Math.round(t%60)).padStart(2,'0')+' s':Math.round(t)+' s';{const l=s.map_builds[s.map_builds.length-1];const sm=sec('Map data builds (how long each took)');sum(sm,'latest: '+when(l.at)+', '+(l.ok?'done':'FAILED'))}for(const x of s.map_builds.slice().reverse())row(when(x.at)+' · '+(x.ok?'done':'FAILED'),dur(x.total)+': '+(x.stages||[]).map(g=>String(g[0]).replace(/:.*/,'')+' '+dur(g[1])+(g[2]?' ('+Math.round(g[2])+' MB)':'')).join(', ')+(x.peak_mb?' · build peak memory '+x.peak_mb+' MB':'')+(x.ok?'':' · '+(x.error||'')),x.ok?'':'stbad')}
      if((s.tt_log||[]).length){{const sm=sec('Timetable loads');sum(sm,'latest: '+when(s.tt_log[s.tt_log.length-1][0]))}for(const x of s.tt_log.slice().reverse())row(when(x[0])+' · for '+(x[2]||'?'),x[3]+' stops, '+x[4]+' trips')}
      if(s.cancellations&&s.cancellations.key){const c=s.cancellations,cm=c.compare||{},bad=!!c.error||c.stale||cm.seen>0;   // stage 0 check of the BODS cancellations feed: counts only, nothing is sent
        {const sm=sec('Cancellations feed (check)');sum(sm,c.error?'fetch failing':c.made?c.records+' listed, '+(c.week_total||0)+' this week':'not fetched yet')}
        row('Last fetch',c.error?'FAILED: '+c.error+(c.made?' (last good '+when(c.made)+')':''):c.made?when(c.made)+(c.stale?' (old: not read as "no cancellations")':'')+': '+c.records+' listed, '+c.flagged+' marked cancelled':'not yet',c.error||c.stale?'stbad':'');
        row('Cancelled this week',(c.week_total||0)+' trips over '+(c.days||0)+' day'+(c.days===1?'':'s')+' (all areas of the country)');
        for(const o of (c.ops||[]))row('Operator '+o[0],o[1]+' starting in your areas, '+o[2]+' in all');
        row('Against the bus record (your areas)',['seen running '+(cm.seen||0)+(cm.seen?' (the match or the feed is wrong)':''),'no sign '+(cm.none||0),'not yet due '+(cm.pending||0),'cannot tell '+(cm['n/a']||0)].join(' · '),cm.seen>0?'stbad':'');
        {const t=document.createElement('button');t.className='jtool';t.textContent='Show a saved sample';const pre=document.createElement('pre');pre.style.cssText='white-space:pre-wrap;word-break:break-all;font-size:11px;max-height:50vh;overflow:auto;display:none';
         t.onclick=async()=>{if(pre.style.display==='block'){pre.style.display='none';return}try{const j=await api('GET','/cancellations');pre.textContent=j.error?j.error:'Field names seen: '+Object.entries(j.fields||{}).map(x=>x[0]+' ×'+x[1]).join(', ')+'\n\nFirst records as read:\n'+JSON.stringify(j.records,null,1)+'\n\nStart of the raw file:\n'+(j.xml||'')}catch(e){pre.textContent=String(e&&e.message||e)}pre.style.display='block'};const cp=document.createElement('button');cp.className='jtool';cp.textContent='Copy sample';cp.onclick=async()=>{try{await navigator.clipboard.writeText(pre.textContent);cp.textContent='Copied'}catch(e){pre.style.display='block';const r=document.createRange();r.selectNodeContents(pre);const g=getSelection();g.removeAllRanges();g.addRange(r);cp.textContent='Selected: press copy'}};cur.append(t,cp,pre)}}
    }
  }
  // Only the last 24 hours count, and the same problem is shown once with how many times (numbers in the text, such as milliseconds, are ignored when matching).
  const errNow=Date.now(),errOld=ERRL.filter(x=>errNow-x.t>864e5).length,ERRG=(()=>{const g=new Map();for(const x of ERRL){if(errNow-x.t>864e5)continue;const k=x.k+'|'+String(x.m).replace(/\d+/g,'#'),e=g.get(k);if(e){e.n+=x.n||1;if(x.t>e.t){e.t=x.t;e.m=x.m}}else g.set(k,{t:x.t,k:x.k,m:x.m,n:x.n||1})}return[...g.values()].sort((a,b)=>b.t-a.t)})();
  {  // how long the last few journey searches took on this device, split into its parts (live buses, the search, drawing), and the street-walk check that runs afterwards
    const sec2=x=>x==null?'?':(x/1000).toFixed(1)+' s';
    const sm=sec('Journey searches (this device)');
    if(!SRCH.length)sum(sm,'none yet');
    else{sm.parentElement.open=true;sum(sm,'latest: '+sec2(SRCH.filter(x=>x.k==='plan').slice(-1)[0]?.ms));
      SRCH.slice().reverse().forEach(x=>row(new Date(x.t).toLocaleTimeString('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'})+(x.k==='walks'?' street walks':x.k==='load'?' timetable start-up':' search'),x.k==='load'?'ask server '+sec2(x.fetch)+(x.body!=null?', download '+sec2(x.body)+', read '+sec2(x.parse):', read '+sec2(x.parse))+', set up '+sec2(x.index)+', '+x.stops+' stops'+(x.mb?' ('+x.mb+' MB)':''):x.k==='walks'?sec2(x.ms)+(x.redo?', then searched again':', no change'):sec2(x.ms)+' · live buses '+sec2(x.live)+', search '+sec2(x.search)+', drawing '+sec2(x.draw)+(x.stops?', '+x.stops+' stops':'')+(x.quiet?' (repeat)':'')))}
  }
  // Some lines are notes the app writes for itself (a road drawn straight, a slow search, how a daily alert was worked out, a walking-route limit). They are listed but do not make Status say "Needs a look".
  const isNote=x=>x.k==='shape'||x.k==='plan'||(x.k==='alert'&&/^daily alert (follows|is direct-only)/.test(x.m))||(x.k==='walk'&&/\((501|429)\)/.test(x.m));
  const ERRP=ERRG.filter(x=>!isNote(x)),ERRN=ERRG.filter(isNote),tm=x=>new Date(x.t).toLocaleTimeString('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'});
  const smPr=sec('Recent problems');sum(smPr,ERRP.length?ERRP.length+' in the last day'+(ERRN.length?' · '+ERRN.length+' notes':''):ERRN.length?'none in the last day · '+ERRN.length+' notes':'none in the last day');if(ERRG.length)smPr.parentElement.open=true;
  if(!ERRG.length)row('None in the last day','');
  else{ERRP.slice(0,8).forEach(x=>row(tm(x)+' '+x.k,x.m+(x.n>1?' (x'+x.n+')':'')));
    if(!ERRP.length)row('No real problems','only notes below');
    if(ERRN.length){const nh=document.createElement('small');nh.textContent='Notes the app wrote for itself (not counted as problems):';cur.append(nh);ERRN.slice(0,8).forEach(x=>row(tm(x)+' '+x.k,x.m+(x.n>1?' (x'+x.n+')':'')))}}
  if(errOld)row(errOld+' older than a day','not counted');
  {  // the summary card: green when nothing needs a look, red with the first few reasons when something does
    const prob=bad.slice(0,3).concat(ERRP.length?[ERRP.length+' problem'+(ERRP.length>1?'s':'')+' in the last day']:[]);
    const c=document.createElement('div');c.className='stsum '+(prob.length?'stbadc':'stokc');
    const t=document.createElement('b');t.textContent=prob.length?'Needs a look':'All good';const w=document.createElement('span');w.textContent=prob.length?prob.join(', '):'checked '+new Date().toLocaleTimeString('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'});c.append(t,w);
    const g=document.createElement('div');g.className='stgrid';
    const tile=(a,b)=>{const e=document.createElement('div');const x=document.createElement('b');x.textContent=a;const y=document.createElement('small');y.textContent=b;e.append(x,y);g.append(e)};
    tile('Timetable',ttInfo||(tt&&tt.date)||'not loaded');tile('Server',srvInfo||'not reachable');tile('Daily alerts',alInfo||'unknown');tile('Problems',ERRP.length?String(ERRP.length):'none in the last day');const pt=g.lastChild;pt.classList.add('sttap');pt.setAttribute('role','button');pt.tabIndex=0;const goP=()=>{smPr.parentElement.open=true;smPr.parentElement.scrollIntoView({behavior:'smooth',block:'start'})};pt.onclick=goP;pt.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();goP()}};
    d.insertBefore(c,box);d.insertBefore(g,box);d.insertBefore(bar,box);
  }
  if(ERRL.length)btn('Clear problems',()=>{dep.clearErrors();drawStatusPage()}).classList.add('jdel');
  }
  return drawStatusPage;
}
