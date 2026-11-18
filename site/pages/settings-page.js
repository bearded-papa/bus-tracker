// The Settings page (⚙️), reached from the More menu. The settings live on the Pi (GET and POST /api/settings), so every device sees the same ones.
// Wired like status.js: everything it needs from the rest of the page is passed in once (see initSettings in index.html).
export function initSettings(dep){
  const {api,bnEnable,bnOn,bnPoll,hero,toastMsg}=dep;
  const open={};   // which route's details are open, kept when the page is redrawn after a save
  const SRC={page:'saved on the Pi from this page',stack:'from the stack variables',none:'not set'};
  async function drawSettingsPage(){
    const API=dep.API(),d=document.getElementById('psettings');d.innerHTML='';
    hero(d,'⚙️','Settings','Most choices are kept on the Pi, so every device uses them. Anything under On this device belongs to this phone or browser only.','t-purple');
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
  return drawSettingsPage;
}
