// The Settings page (⚙️), reached from the More menu. The settings live on the Pi (GET and POST /api/settings), so every device sees the same ones.
// Wired like status.js: everything it needs from the rest of the page is passed in once (see initSettings in index.html).
export function initSettings(dep){
  const {api,bnEnable,bnOn,bnPoll,hero,toastMsg}=dep;
  const open={};   // which route's details are open, kept when the page is redrawn after a save
  const SRC={page:'saved on the Pi from this page',stack:'from the stack variables',none:'not set'};
  let sub='';   // which settings page is showing: '' is the hub
  const goto=(name)=>{sub=name;drawSettingsPage();const b=document.getElementById('pbody');if(b)b.scrollTop=0};
  function tile(d,ic,tone,title,text,go){
    const b=document.createElement('button');b.type='button';b.className='settile';
    const i=document.createElement('span');i.className='seti '+tone;i.textContent=ic;
    const t=document.createElement('span');t.className='sett';const bb=document.createElement('b');bb.textContent=title;const sm=document.createElement('small');sm.textContent=text;t.append(bb,sm);
    const g=document.createElement('span');g.className='setgo';g.textContent='›';
    b.append(i,t,g);b.onclick=go;d.append(b);
  }
  function drawHub(d){
    hero(d,'⚙️','Settings','Most choices are kept on the Pi, so every device uses them. Anything marked This device belongs to this phone or browser only.','t-purple');
    tile(d,'🔔','t-green','Notifications','Gotify, ntfy, how to send and browser notifications',()=>goto('notifications'));
    tile(d,'⏱','t-amber','Alerts','Pause all, timing, priorities and defaults',()=>goto('alerts'));
    const h=document.createElement('div');h.className='sth';h.textContent='Elsewhere in the app';d.append(h);
    const c=document.createElement('div');c.className='wncard';d.append(c);
    for(const [t,p] of [['Map data','data'],['Status','status'],['What\'s new','whatsnew'],['Beta notes','notes']]){
      const b=document.createElement('button');b.type='button';b.className='setlnk';const a=document.createElement('span');a.textContent=t;const g=document.createElement('i');g.textContent='›';b.append(a,g);
      b.onclick=()=>{if(dep.openPage)dep.openPage(p)};c.append(b);
    }
  }
  function back(d){const b=document.createElement('button');b.type='button';b.className='setback';b.textContent='‹ Settings';b.onclick=()=>goto('');d.append(b)}
  async function drawSettingsPage(){
    const d=document.getElementById('psettings');d.innerHTML='';
    if(sub==='notifications')return drawNotifications(d);
    if(sub==='alerts')return drawAlertsSettings(d);
    drawHub(d);
  }

  // Settings > Alerts: when alerts fire and how loudly. Every setting shows its default; Reset section and Reset all put them back.
  const LV=[['quiet','Quiet'],['normal','Normal'],['loud','Loud']],LVT={quiet:'Gotify 4 · ntfy 3',normal:'Gotify 8 · ntfy 4',loud:'Gotify 10 · ntfy 4'};
  const ALSET=[
    {sec:'timing',k:'lead',label:'Tell me before the bus',sub:'Bus coming alerts fire this long before it arrives.',opts:[[60,'1 min'],[120,'2 min'],[180,'3 min'],[300,'5 min'],[600,'10 min']],get:a=>a.lead,set:v=>({lead:v})},
    {sec:'timing',k:'early',label:'Count an early bus as early by up to',sub:'A bus parked early at the station waits for its time, so more than this is ignored.',opts:[[0,'0'],[180,'3 min'],[300,'5 min']],get:a=>a.early,set:v=>({early:v})},
    {sec:'priorities',k:'leave',label:'Set-off and leave alerts',sub:v=>LVT[v],opts:LV,get:a=>a.prio.leave,set:v=>({prio:{leave:v}})},
    {sec:'priorities',k:'coming',label:'Bus coming and Time to leave',sub:v=>LVT[v],opts:LV,get:a=>a.prio.coming,set:v=>({prio:{coming:v}})},
    {sec:'priorities',k:'off',label:'Get off alerts',sub:v=>LVT[v],opts:LV,get:a=>a.prio.off,set:v=>({prio:{off:v}})},
    {sec:'defaults',k:'getoff',label:'Offer a Get off alert on plans',sub:'Shows it in the plan result Alert menu.',bool:true,get:a=>a.getoff,set:v=>({getoff:v})}
  ];
  const SECT={timing:'Timing',quiet:'Quiet hours',priorities:'Priorities',defaults:'Defaults for new alerts'};
  async function drawAlertsSettings(d){
    back(d);hero(d,'⏱','Alerts','When alerts fire and how loudly. Kept on the Pi, so every device uses them.','t-amber');
    if(!dep.API()){const n=document.createElement('div');n.className='jnote';n.textContent='Settings are kept on the Pi, which this page cannot reach right now.';d.append(n);return}
    let s;try{s=await api('GET','/settings')}catch(e){const n=document.createElement('div');n.className='jnote';n.textContent='Could not ask the Pi: '+String(e&&e.message||e);d.append(n);return}
    if(!s.alerts){const n=document.createElement('div');n.className='jnote';n.textContent='The Pi is too old for this page: redeploy bus-tracker-api.';d.append(n);return}
    const A=s.alerts,D=s.alerts_default,fmt=(it,v)=>it.fmtq?qTxt(v):it.bool?(v?'on':'off'):(it.opts.find(o=>o[0]===v)||[0,String(v)])[1];
    const post=async(body,msg)=>{try{s=await api('POST','/settings',body);toastMsg(msg)}catch(e){toastMsg('Could not save that: '+String(e&&(e.detail||e.message)||e))}drawSettingsPage()};
    const changed=it=>JSON.stringify(it.get(A))!==JSON.stringify(it.get(D));
    const Q=s.quiet,QD=s.quiet_default,qChanged=JSON.stringify(Q)!==JSON.stringify(QD),qTxt=q=>q.on?'on, '+q.from+' to '+q.to:'off';
    // Pause all alerts
    const pc=document.createElement('div');pc.className='wncard';d.append(pc);
    const pl=document.createElement('b');pl.textContent='Pause all alerts';
    const ps=document.createElement('small');ps.className='setnote';ps.textContent='Nothing is sent until the time you choose. Your alerts are kept and send when it ends, if their bus has not gone.';
    const pseg=document.createElement('div');pseg.className='setseg';
    const on=s.pause&&s.pause.on;
    for(const [v,t] of [['off','Off'],['today','Rest of today'],['morning','Until 06:00'],['forever','Until I resume']]){
      const b=document.createElement('button');b.type='button';b.textContent=t;b.className=(v==='off'&&!on?'on':'')+(v==='off'?' def':'');
      b.onclick=()=>{b.disabled=true;post({pause:v},v==='off'?'Alerts are on':'Alerts paused')};pseg.append(b);
    }
    pc.append(pl,ps,pseg);
    if(on){const st=document.createElement('div');st.className='setres stbad';const u=s.pause.until;
      st.textContent=u===-1?'Paused until you resume.':'Paused until '+new Date(u*1000).toLocaleString('en-GB',{weekday:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'})+'.';pc.append(st)}
    const key=document.createElement('small');key.className='setnote';key.textContent='The dot marks the default. CHANGED shows what you have moved away from it.';d.append(key);
    for(const sec of ['timing','quiet','priorities','defaults']){
      const items=ALSET.filter(i=>i.sec===sec),dirty=sec==='quiet'?qChanged:items.some(changed);
      const hd=document.createElement('div');hd.className='setsec';const h=document.createElement('div');h.className='sth';h.textContent=SECT[sec];hd.append(h);
      const rs=document.createElement('button');rs.type='button';rs.className='setrs';rs.textContent='Reset section';rs.disabled=!dirty;rs.onclick=()=>post({alerts_reset:sec},SECT[sec]+' reset to the default');hd.append(rs);d.append(hd);
      const card=document.createElement('div');card.className='wncard';d.append(card);
      if(sec==='quiet'){
        const blk=document.createElement('div');blk.className='setblk';const row=document.createElement('div');row.className='setrow';row.style.border='0';row.style.padding='0';
        const tx=document.createElement('div');const b=document.createElement('b');b.textContent='No automatic notices overnight';if(qChanged){const c=document.createElement('span');c.className='setchg';c.textContent='CHANGED';b.append(c)}
        const sm=document.createElement('small');sm.textContent='Holds the daily alert "watching" messages and the old-timetable warning until quiet hours end. An alert for a bus is never held.';tx.append(b,sm);
        const sw=document.createElement('button');sw.type='button';sw.className='swt'+(Q.on?' on':'');sw.setAttribute('role','switch');sw.setAttribute('aria-label','Quiet hours');sw.setAttribute('aria-checked',String(!!Q.on));
        sw.onclick=()=>{sw.disabled=true;post({quiet:{on:!Q.on}},'Quiet hours '+(!Q.on?'on':'off'))};row.append(tx,sw);blk.append(row);
        if(Q.on){const tm=document.createElement('div');tm.className='settm';
          for(const [k,lab] of [['from','From'],['to','To']]){const l=document.createElement('label');l.className='setf';const sp=document.createElement('span');sp.textContent=lab;const inp=document.createElement('input');inp.type='time';inp.value=Q[k];
            inp.onchange=()=>{if(inp.value)post({quiet:{[k]:inp.value}},'Quiet hours '+lab.toLowerCase()+' '+inp.value)};l.append(sp,inp);tm.append(l)}
          blk.append(tm)}
        const df=document.createElement('small');df.className='setnote';df.textContent='Default: off (22:00 to 06:00 when on)';blk.append(df);card.append(blk);continue;
      }
      for(const it of items){
        const blk=document.createElement('div');blk.className='setblk';
        const row=document.createElement('div');row.className='setrow';row.style.border='0';row.style.padding='0';
        const tx=document.createElement('div');const b=document.createElement('b');b.textContent=it.label;if(changed(it)){const c=document.createElement('span');c.className='setchg';c.textContent='CHANGED';b.append(c)}
        const sm=document.createElement('small');sm.textContent=typeof it.sub==='function'?it.sub(it.get(A)):it.sub;tx.append(b,sm);row.append(tx);
        if(it.bool){
          const sw=document.createElement('button');sw.type='button';sw.className='swt'+(it.get(A)?' on':'');sw.setAttribute('role','switch');sw.setAttribute('aria-label',it.label);sw.setAttribute('aria-checked',String(!!it.get(A)));
          sw.onclick=()=>{sw.disabled=true;post({alerts:it.set(!it.get(A))},it.label+(!it.get(A)?': on':': off'))};row.append(sw);blk.append(row);
        }else{
          blk.append(row);const seg=document.createElement('div');seg.className='setseg';
          for(const [v,t] of it.opts){const bt=document.createElement('button');bt.type='button';bt.textContent=t;bt.className=(v===it.get(A)?'on':'')+(v===it.get(D)?' def':'');bt.onclick=()=>{bt.disabled=true;post({alerts:it.set(v)},it.label+': '+t)};seg.append(bt)}
          blk.append(seg);
        }
        const df=document.createElement('small');df.className='setnote';df.textContent='Default: '+fmt(it,it.get(D));blk.append(df);card.append(blk);
      }
    }
    const diffs=ALSET.filter(changed);if(qChanged)diffs.push({label:'Quiet hours',get:a=>a===A?Q:QD,opts:[],bool:false,fmtq:true});
    const all=document.createElement('button');all.type='button';all.className='setall';all.textContent='Reset all alert settings to default';all.disabled=!diffs.length;
    const cnt=document.createElement('small');cnt.className='setnote';cnt.style.textAlign='center';cnt.textContent=diffs.length?diffs.length+' setting'+(diffs.length===1?' differs':'s differ')+' from the default':'Everything is at the default';
    all.onclick=()=>{
      const dim=document.createElement('div');dim.className='setdim';const dl=document.createElement('div');dl.className='setdlg';dl.setAttribute('role','dialog');
      const t=document.createElement('b');t.textContent='Reset alert settings?';
      const p=document.createElement('p');p.textContent='These '+diffs.length+' go back to the default. Alerts already set are not changed.';
      const ul=document.createElement('ul');for(const it of diffs){const li=document.createElement('li');li.textContent=it.label+': '+fmt(it,it.get(A))+' → '+fmt(it,it.get(D));ul.append(li)}
      const bar=document.createElement('div');bar.className='setbar';const no=document.createElement('button');no.type='button';no.textContent='Cancel';no.onclick=()=>dim.remove();
      const yes=document.createElement('button');yes.type='button';yes.className='jmain';yes.textContent='Reset';yes.onclick=async()=>{dim.remove();await post({alerts_reset:'all'},'Alert settings reset to the default')};
      bar.append(no,yes);dl.append(t,p,ul,bar);dim.append(dl);dim.onclick=e=>{if(e.target===dim)dim.remove()};document.body.append(dim);
    };
    d.append(all,cnt);
  }
  async function drawNotifications(d){
    const API=dep.API();
    back(d);hero(d,'🔔','Notifications','Where alerts are sent. Gotify and ntfy are kept on the Pi; browser notifications belong to this device.','t-blue');
    if(!API){const n=document.createElement('div');n.className='jnote';n.textContent='Settings are kept on the Pi, which this page cannot reach right now.';d.append(n);return}
    const wait=document.createElement('div');wait.className='jnote';wait.textContent='Asking the Pi…';d.append(wait);
    let s;try{s=await api('GET','/settings')}catch(e){wait.textContent='Could not ask the Pi: '+String(e&&e.message||e)+(String(e&&e.message||e).includes('404')?'. It is too old for this page: redeploy bus-tracker-api.':'');return}
    wait.remove();
    const h=document.createElement('div');h.className='sth';h.textContent='Send alerts through';d.append(h);
    const card=document.createElement('div');card.className='wncard';d.append(card);
    const note=document.createElement('small');note.className='setnote';
    const upNote=()=>{note.textContent=s.send.gotify||s.send.ntfy?'Switch one off to see what the other does on its own. The test button on the Status page follows these switches.':'Both are off, so alerts only reach this device as browser notifications, while the page is open, if you turn those on below.'};
    const mk=(key,name,text,fields)=>{
      const on=!!s.set_up[key],c=s.conn[key],wrap=document.createElement('div');wrap.className='setgrp';
      const row=document.createElement('div');row.className='setrow';
      const tx=document.createElement('div');const b=document.createElement('b');b.textContent=name;const sm=document.createElement('small');sm.textContent=on?text:'Not set up yet. Open the details below to add them.';tx.append(b,sm);
      const sw=document.createElement('button');sw.type='button';sw.className='swt';sw.setAttribute('role','switch');sw.setAttribute('aria-label',name);sw.disabled=!on;
      const paint=()=>{sw.setAttribute('aria-checked',String(!!s.send[key]));sw.classList.toggle('on',!!s.send[key])};paint();
      sw.onclick=async()=>{
        const want=!s.send[key];sw.disabled=true;
        try{const r=await api('POST','/settings',{send:{[key]:want}});s.send=r.send;s.set_up=r.set_up;toastMsg(name+(s.send[key]?' is on':' is off'))}
        catch(e){toastMsg('Could not save that: '+String(e&&e.message||e))}
        sw.disabled=!on;paint();upNote();
      };
      row.append(tx,sw);wrap.append(row);
      // Connection details: a secret (token, topic) is never shown again, only whether it is set and where it comes from.
      const tg=document.createElement('button');tg.type='button';tg.className='settg';
      const box=document.createElement('div');box.className='setbox';box.hidden=!open[key];
      const label=()=>{tg.textContent=(box.hidden?'▸ ':'▾ ')+'Connection details'};label();
      tg.onclick=()=>{box.hidden=!box.hidden;open[key]=!box.hidden;label()};
      const inputs={};
      for(const f of fields){
        const lab=document.createElement('label');lab.className='setf';const sp=document.createElement('span');sp.textContent=f.label;
        const inp=document.createElement('input');inp.type=f.secret?'password':'text';inp.autocomplete='off';inp.spellcheck=false;inp.autocapitalize='off';
        const isSet=f.secret?c[f.k+'_set']:!!c[f.k],src=c[f.k+'_src'];
        if(f.secret)inp.placeholder=isSet?'Set. Type a new one to change it':'Not set';else{inp.value=c[f.k]||'';inp.placeholder=f.ph||''}
        const hint=document.createElement('small');hint.textContent=SRC[src]||'';
        inputs[f.k]={inp,f,start:inp.value};lab.append(sp,inp,hint);box.append(lab);
      }
      const res=document.createElement('div');res.className='setres';res.hidden=true;
      const bar=document.createElement('div');bar.className='setbar';
      const save=document.createElement('button');save.type='button';save.textContent='Save';save.className='jmain';
      const test=document.createElement('button');test.type='button';test.textContent='Send test';
      const clr=document.createElement('button');clr.type='button';clr.textContent='Use stack values';clr.title='Forget what was typed here and go back to the stack variables';
      const show=(t,ok)=>{res.hidden=false;res.textContent=t;res.className='setres '+(ok?'stok':'stbad')};
      save.onclick=async()=>{
        const out={};for(const k in inputs){const {inp,f,start}=inputs[k];const v=inp.value.trim();if(f.secret?v:v!==start)out[f.k]=v}
        if(!Object.keys(out).length){show('Nothing changed.',true);return}
        save.disabled=true;
        try{const r=await api('POST','/settings',{conn:{[key]:out}});s=r;open[key]=true;toastMsg(name+' details saved');drawSettingsPage()}
        catch(e){show('Not saved: '+String(e&&(e.detail||e.message)||e),false);save.disabled=false}
      };
      test.onclick=async()=>{
        test.disabled=true;test.textContent='Sending…';show('Asking the Pi to send one…',true);
        try{const r=await api('POST','/notify/test',{channel:key});show((r.ok?'Accepted: ':'Failed: ')+r.detail+(r.ok?'. Look at your phone to see it arrive.':''),r.ok)}
        catch(e){show('Could not ask the Pi: '+String(e&&(e.detail||e.message)||e),false)}
        test.disabled=false;test.textContent='Send test';res.scrollIntoView({block:'nearest'});
      };
      clr.onclick=async()=>{
        clr.disabled=true;const out={};for(const f of fields)out[f.k]='';
        try{const r=await api('POST','/settings',{conn:{[key]:out}});s=r;open[key]=true;toastMsg('Using the stack values');drawSettingsPage()}
        catch(e){show('Not changed: '+String(e&&(e.detail||e.message)||e),false);clr.disabled=false}
      };
      bar.append(save,test,clr);box.append(bar,res);wrap.append(tg,box);card.append(wrap);
    };
    mk('gotify','Gotify','Alerts go to your phone through the Gotify app.',[{k:'url',label:'Server address',ph:'https://gotify.example.com'},{k:'token',label:'App token',secret:true}]);
    mk('ntfy','ntfy','Alerts go to your phone through the ntfy app.',[{k:'url',label:'Server address',ph:'https://ntfy.example.com'},{k:'topic',label:'Topic',secret:true},{k:'token',label:'Access token (only if your server needs one)',secret:true}]);
    upNote();card.append(note);
    // How to send: only matters when both routes are on and set up. "both" is the old behaviour.
    const h3=document.createElement('div');h3.className='sth';h3.textContent='How to send';d.append(h3);
    const c3=document.createElement('div');c3.className='wncard';d.append(c3);
    const ready=!!s.mode_ready;
    const lab=document.createElement('b');lab.textContent='When both are on';
    const sub3=document.createElement('small');sub3.className='setnote';sub3.textContent='Pick one to try first. The other is used only if the first one cannot be reached.';
    const seg=document.createElement('div');seg.className='setseg';
    for(const [v,t] of [['both','Both at once'],['ntfy','ntfy first'],['gotify','Gotify first']]){
      const b=document.createElement('button');b.type='button';b.textContent=t;b.disabled=!ready;b.className=(s.mode===v?'on':'')+(v==='both'?' def':'');
      b.onclick=async()=>{b.disabled=true;try{const r=await api('POST','/settings',{mode:v});s=r;toastMsg('How to send: '+t)}catch(e){toastMsg('Could not save that: '+String(e&&(e.detail||e.message)||e))}drawSettingsPage()};
      seg.append(b);
    }
    const dn=document.createElement('small');dn.className='setnote';dn.textContent=ready?'Default: Both at once. First choice means the other route only sends if the first fails. The Pi cannot tell if your phone then hid the alert.':'Needs Gotify and ntfy both switched on and set up. Until then every alert goes through whichever is on.';
    c3.append(lab,sub3,seg,dn);
    // Browser notifications belong to this phone or browser, not to the Pi, so they get a card of their own.
    if('Notification' in window){
      const h2=document.createElement('div');h2.className='sth';h2.textContent='On this device';d.append(h2);
      const c2=document.createElement('div');c2.className='wncard';d.append(c2);
      const blocked=Notification.permission==='denied',on=bnOn();
      const row=document.createElement('div');row.className='setrow';
      const tx=document.createElement('div');const b=document.createElement('b');b.textContent='Browser notifications';const sm=document.createElement('small');
      sm.textContent=blocked?'Blocked for this site. Allow notifications for it in the browser settings, then come back.':'Alerts show as notifications on this device, but only while the page is open (a background tab is fine). Other devices have their own switch.';
      tx.append(b,sm);
      const sw=document.createElement('button');sw.type='button';sw.className='swt'+(on?' on':'');sw.setAttribute('role','switch');sw.setAttribute('aria-label','Browser notifications');sw.setAttribute('aria-checked',String(on));sw.disabled=blocked;
      sw.onclick=async()=>{sw.disabled=true;if(bnOn()){try{localStorage.removeItem('bt-bn')}catch(e){}}else await bnEnable();drawSettingsPage()};
      row.append(tx,sw);c2.append(row);
      if(on){
        const bar=document.createElement('div');bar.className='setbar';const t=document.createElement('button');t.type='button';t.textContent='Send test';
        t.onclick=async()=>{t.disabled=true;try{await api('POST','/notify-test');setTimeout(bnPoll,1500);toastMsg('Test sent: it should show here in a moment')}catch(e){toastMsg('Could not send the test: '+String(e&&(e.detail||e.message)||e))}t.disabled=false};
        bar.append(t);c2.append(bar);
      }
    }
  }
  drawSettingsPage.reset=()=>{sub=''};   // opening Settings from the menu always starts at the hub
  return drawSettingsPage;
}
