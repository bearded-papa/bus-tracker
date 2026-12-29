// The Settings page (⚙️), reached from the More menu. The settings live on the server (GET and POST /api/settings), so every device sees the same ones.
// Wired like status.js: everything it needs from the rest of the page is passed in once (see initSettings in index.html).
import {extraRows} from './notify-extra.js';
export function initSettings(dep){
  const {api,bnEnable,bnOn,bnPoll,hero,toastMsg}=dep;
  const open={};   // which route's details are open, kept when the page is redrawn after a save
  const kOpen=new Set();   // which sections of the Keys page are open, kept across a redraw
  const SRC={page:'saved on the server from this page',stack:'from the server settings',none:'not set'};
  const isAdmin=()=>{const m=dep.me&&dep.me();return !m||!!m.admin};   // Status and the logs are for admins; the server enforces it
  let sub='';   // which settings page is showing: '' is the hub (Settings, or the Admin page when drawSettingsPage.mode is 'admin')
  const adminMode=()=>drawSettingsPage.mode==='admin';
  const goto=(name)=>{sub=name;drawSettingsPage();const b=document.getElementById('pbody');if(b)b.scrollTop=0;if(window.paintPageBack)window.paintPageBack()};
  function bdg(k){const e=document.createElement('span');e.className='bdg '+(k==='dev'?'dev':'srv');e.textContent=k==='dev'?'This device only':'All devices';return e}
  function scope(d,k,txt){const r=document.createElement('div');r.className='setscope';r.append(bdg(k));const [ib,ibox]=window.mkInfo(txt);r.append(ib);d.append(r,ibox)}
  function tile(d,ic,tone,title,text,go,kind){
    const b=document.createElement('button');b.type='button';b.className='settile';
    const i=document.createElement('span');i.className='seti '+tone;i.textContent=ic;
    const t=document.createElement('span');t.className='sett';const bb=document.createElement('b');bb.textContent=title;const sm=document.createElement('small');sm.textContent=text;t.append(bb);if(kind)t.append(bdg(kind));t.append(sm);
    const g=document.createElement('span');g.className='setgo';g.textContent='›';
    b.append(i,t,g);b.onclick=go;d.append(b);
  }
  // A grouped list: a heading, then rows (icon, title, optional one-line hint, optional tag, chevron) in one rounded block.
  function group(d,head){
    if(head){const h=document.createElement('div');h.className='sghd';h.textContent=head;d.append(h)}
    const g=document.createElement('div');g.className='sgrp';d.append(g);
    return (ic,tone,title,text,go,tag)=>{
      const b=document.createElement('button');b.type='button';b.className='srow';
      const i=document.createElement('span');i.className='seti '+tone;i.textContent=ic;
      const t=document.createElement('span');t.className='sett';const bb=document.createElement('b');bb.textContent=title;t.append(bb);
      if(tag){const x=document.createElement('span');x.className='sgtag';x.textContent=tag;bb.append(x)}
      if(text){const sm=document.createElement('small');sm.textContent=text;t.append(sm)}
      const c=document.createElement('span');c.className='setgo';c.textContent='›';
      b.append(i,t,c);b.onclick=go;g.append(b);
      if(dep.me&&dep.me()&&dep.me().demo&&!['Preferences',"What's new",'Set-up guide'].includes(title)){b.disabled=true;b.classList.add('demooff');b.title='Not available in the demo';const nd=document.createElement('small');nd.textContent='Not available in the demo';t.replaceChildren(bb,nd)}
    };
  }
  function drawHub(d){
    const signedIn=!!(dep.me&&dep.me());
    if(/BusTrackerApp/.test(navigator.userAgent)){   // only inside the Android app: its own screen (server address, permissions, sign out)
      const app=group(d,'This phone');
      app('📱','t-purple','This app','Server address, permissions and sign out',()=>{location.href='https://localhost/app.html'});
      const bm=/BTCode\/(\d+)/.exec(navigator.userAgent),mine=bm?+bm[1]:0;
      app('⬇️','t-green','Check for app update',bm?'This is build '+mine+'. Tap to see if a newer one is ready':'This app is an older build: install the newest from the android-latest release once',async()=>{
        if(!mine){toastMsg('This app is too old to check. Install the newest APK once, then this works.',4500);return}
        try{
          const r=await fetch('/app/version.json',{cache:'no-store'});if(!r.ok)throw 0;const j=await r.json();
          if(+j.code>mine){toastMsg('Newer build '+j.code+' found. Downloading…',3000);setTimeout(()=>{if(window.btAppDownload)window.btAppDownload();else location.href='/app/bus-tracker-android.apk'},600)}
          else toastMsg('You have the newest app (build '+mine+').',3000)
        }catch(e){toastMsg('Could not check: the server has no app file yet.',3500)}
      });
    }
    const all=group(d,'On all your devices');   // kept on the server for your account
    if(!signedIn)all('👤','t-blue','My account','Password and sign out',()=>goto('account'));   // signed in: My account opens from the round picture menu instead
    all('🔔','t-green','Notifications','Gotify, ntfy, Telegram, Pushover, email and how to send',()=>goto('notifications'));
    all('⏱','t-amber','Alert settings','Timing, quiet hours, priorities and defaults',()=>goto('alerts'));
    all('📱','t-purple','Preferences','Theme, walking pace, clock and text size',()=>goto('device'));
    if(signedIn)all('🔑','t-teal','API keys','Let your own apps read your bus times',()=>goto('apikeys'));
    all('💾','t-rose','Data and backup','Back up, restore and data health',()=>goto('data'));
    const more=group(d,'Elsewhere in the app');
    more('🧭','t-green','Set-up guide','Run the first-time set-up again',()=>{if(typeof closePage==='function')closePage();if(typeof wizReplay==='function')wizReplay()});
    more('🆕','t-blue',"What's new",'',()=>{if(dep.openPage)dep.openPage('whatsnew')});
  }
  async function drawSettingsPage(){
    const d=document.getElementById(adminMode()?'padmin':'psettings');d.innerHTML='';
    {const T=document.getElementById('ptitle');if(T)T.textContent=adminMode()?'Admin':(dep.me&&dep.me()?'My settings':'Settings')}   // a sub-page's own heading line then puts its name here
    if(adminMode()){if(!isAdmin()){note(d,'Only admins can see this page.');return}
      if(sub==='people')return drawPeople(d);if(sub==='keys')return drawKeys(d);if(sub==='logs')return drawLogsSettings(d);return drawAdminHub(d)}
    if(sub==='account')return drawAccount(d);
    if(sub==='apikeys')return drawApiKeys(d);
    if(sub==='notifications')return drawNotifications(d);
    if(sub==='alerts')return drawAlertsSettings(d);
    if(sub==='device')return drawDeviceSettings(d);
    if(sub==='data')return drawDataSettings(d);
    drawHub(d);
  }


  // Settings > Account: who is signed in, change the password, sign out and (admins) manage people. Each account has its own places, alerts, settings and notification details.
  // The Admin page (menu > Admin, admins only): everything that affects the whole server and everyone who uses it.
  async function drawAdminHub(d){
    let pend=0;try{const v=await api('GET','/users');pend=(v.users||[]).filter(u=>u.pending).length}catch(e){}
    const who=group(d,'People and access');
    who('👥','t-rose','People',pend?pend+(pend>1?' people are':' person is')+' waiting for approval':'Add, approve, switch off, limits, remove',()=>goto('people'));
    who('🔑','t-amber','Keys','Bus data, place search and walking keys, and the public address',()=>goto('keys'));
    const srvr=group(d,'The server');
    srvr('🧩','t-teal','Map data','Which timetable areas are downloaded',()=>{if(dep.openPage)dep.openPage('data')});
    srvr('🩺','t-blue','Status','Health, timetable age, recent problems',()=>{if(dep.openPage)dep.openPage('status')});
    if(!(dep.me&&dep.me()&&dep.me().record===false)){   // the bus record can be switched off on a server (BUS_RECORD=0)
      srvr('🕰','t-teal','Bus history','The recorder that saves how late buses run',()=>{if(dep.openPage)dep.openPage('history')});
      srvr('🗄','t-teal','Data archive','Saved copies, backups and downloads of the bus record',()=>{if(dep.openPage)dep.openPage('archive')});
    }
    srvr('🗒','t-blue','Logs','Clear the logs and choose how many to keep',()=>goto('logs'));
    const pj=group(d,'For the project');
    pj('📝','t-amber','Beta notes','Notes and reports to send to Claude',()=>{if(dep.openPage)dep.openPage('notes')});
    const su=group(d,'Set-up');
    su('🧭','t-green','Set-up guide','Run the first-time set-up again: keys, areas and sharing',()=>{if(typeof closePage==='function')closePage();if(typeof wizReplay==='function')wizReplay()});
  }

  // Admin > People: sign-ups, approvals, accounts, limits and the activity list.
  async function drawPeople(d){
    hero(d,'👥','People','Everyone who has an account on this server.','t-rose');
    if(!dep.API()){note(d,'The server cannot be reached right now.');return}
    const me=(dep.me&&dep.me())||{};
    const mk=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e};
    const res=mk('div','setres');res.hidden=true;const show=(t,ok)=>{res.hidden=false;res.textContent=t;res.className='setres '+(ok?'stok':'stbad')};
    const pin=(ph,ac)=>{const i=mk('input','jin');i.type='password';i.placeholder=ph;i.autocomplete=ac;i.setAttribute('aria-label',ph);i.style.marginTop='8px';return i};
    d.append(res);
    const ac=mk('div','wncard');d.append(ac);ac.append(mk('b','','People'));
    const sg=mk('label','setnote');sg.style.cssText='display:block;margin:8px 0';const sgc=document.createElement('input');sgc.type='checkbox';sg.append(sgc,' Let people make their own account on the sign-in screen (it works at once and you get a message each time)');ac.append(sg);
    sgc.onchange=async()=>{try{draw(await api('POST','/users/config',{signups:sgc.checked}));show(sgc.checked?'Sign-ups are on. New accounts work at once and you get a message for each one.':'Sign-ups are off. Only admins can add people.',true)}catch(e){sgc.checked=!sgc.checked;show(String(e&&(e.detail||e.message)||e),false)}};
    const dm=mk('label','setnote');dm.style.cssText='display:block;margin:8px 0';const dmc=document.createElement('input');dmc.type='checkbox';dm.append(dmc,' Demo account: a "Try the demo" button on the sign-in screen for people without an account. It is read-only (no settings, alerts, notes or map data), shared by everyone who uses it, and wiped every 24 hours');ac.append(dm);
    dmc.onchange=async()=>{try{draw(await api('POST','/users/config',{demo:dmc.checked}));show(dmc.checked?'The demo is on. It resets every 24 hours.':'The demo is off and anyone in it has been signed out.',true)}catch(e){dmc.checked=!dmc.checked;show(String(e&&(e.detail||e.message)||e),false)}};
    const list=mk('div');ac.append(list);
    const ago=t=>{if(!t)return 'never';const m=Math.round((Date.now()/1000-t)/60);return m<2?'just now':m<90?m+' min ago':m<2880?Math.round(m/60)+' h ago':Math.round(m/1440)+' days ago'};
    const act=mk('div','wncard');
    const draw=v=>{
      sgc.checked=!!v.signups;dmc.checked=!!v.demo;list.replaceChildren();
      for(const u of v.users){
        if(u.demo)continue;   // the Demo account tick-box above is its only control
        const r=mk('div','ppl');r.style.cssText='display:block;padding:8px 0;border-top:1px solid rgba(128,128,128,.25)';
        const tags=[u.demo?'demo account':u.owner?'owner':u.admin?'admin':'',u.pending?'waiting for approval':'',u.disabled?'switched off':'',u.tfa?'two-factor on':''].filter(Boolean).join(' · ');
        r.append(mk('b','',u.name),mk('small','setnote',(tags?tags+' · ':'')+'last sign-in '+ago(u.last)));r.lastChild.style.display='block';
        const bar=mk('div','setbar');
        const btn=(txt,fn,cls)=>{const b=mk('button',cls||'',txt);b.type='button';b.onclick=async()=>{try{draw(await fn())}catch(e){show(String(e&&(e.detail||e.message)||e),false)}};bar.append(b);return b};
        if(u.pending)btn('Approve',()=>api('POST','/users/'+u.id+'/approve',{}),'jmain');
        if(!u.owner&&u.id!==me.id){if(!u.demo)btn(u.admin?'Remove admin':'Make admin',()=>api('POST','/users/'+u.id+'/admin',{admin:!u.admin}));btn(u.disabled?'Switch on':'Switch off',()=>api('POST','/users/'+u.id+'/disabled',{disabled:!u.disabled}))}
        const rp=mk('button','','Reset password');rp.type='button';if(!u.demo)bar.append(rp);
        rp.onclick=()=>{const i=pin('New password for '+u.name,'new-password');const ok=mk('button','jmain','Save');ok.type='button';r.append(i,ok);rp.disabled=true;
          ok.onclick=async()=>{try{await api('POST','/users/'+u.id+'/password',{password:i.value});show('Password reset for '+u.name+'. They are signed out everywhere.',true);i.remove();ok.remove();rp.disabled=false}catch(e){show(String(e&&(e.detail||e.message)||e),false)}}};
        if(u.tfa&&u.id!==me.id)btn('Switch off two-factor',()=>api('POST','/users/'+u.id+'/tfa-reset',{}));
        const rn=mk('button','','Rename');rn.type='button';bar.append(rn);
        rn.onclick=()=>{const i=mk('input','jin');i.value=u.name;i.setAttribute('aria-label','New name for '+u.name);const ok=mk('button','jmain','Save');ok.type='button';r.append(i,ok);rn.disabled=true;
          ok.onclick=async()=>{try{draw(await api('POST','/users/'+u.id+'/rename',{name:i.value}));show('Renamed to '+i.value+'.',true)}catch(e){show(String(e&&(e.detail||e.message)||e),false)}}};
        const lm=mk('button','','Limits');lm.type='button';bar.append(lm);
        lm.onclick=()=>{lm.disabled=true;const box=mk('div');box.style.cssText='display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;align-items:center';const ins={};
          for(const [k,t] of [['alerts','Alerts'],['commutes','Commutes'],['notes','Notes']]){const l=mk('label','setnote',t+' ');const i=document.createElement('input');i.type='number';i.min=0;i.value=u.limits[k];i.style.width='72px';i.setAttribute('aria-label',t+' limit');ins[k]=i;l.append(i);box.append(l)}
          const ok=mk('button','jmain','Save limits');ok.type='button';box.append(ok);r.append(box);
          ok.onclick=async()=>{try{draw(await api('POST','/users/'+u.id+'/limits',Object.fromEntries(Object.entries(ins).map(([k,i])=>[k,Number(i.value)]))));show('Limits saved for '+u.name+'.',true)}catch(e){show(String(e&&(e.detail||e.message)||e),false)}}};
        if(!u.owner){
          for(const [txt,q,warn] of [['Remove','',"Tap Remove again to confirm. Their saved data stays on the server."],['Remove and delete data','?data=1','Tap again to remove them and delete their saved places, alerts and notes for good.']]){
            let arm=false;const rm=btn(txt,async()=>{if(!arm){arm=true;rm.textContent='Tap again to confirm';throw new Error(warn)}return api('DELETE','/users/'+u.id+q)},'del')}
        }
        r.append(bar);list.append(r);
      }
      act.replaceChildren(mk('b','','Recent activity'));
      if(!v.audit.length)act.append(mk('small','setnote','Nothing yet.'));
      for(const a of v.audit.slice().reverse().slice(0,15)){const l=mk('small','setnote',new Date(a[0]*1000).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+' · '+a[1]+' '+a[2]);l.style.display='block';act.append(l)}
    };
    try{draw(await api('GET','/users'))}catch(e){list.append(mk('small','setnote','Could not load the people list.'))}
    ac.append(mk('b','','Add a person'));ac.lastChild.style.cssText='display:block;margin-top:12px';
    const nn=mk('input','jin');nn.placeholder='User name';nn.autocomplete='off';nn.setAttribute('aria-label','New user name');nn.style.marginTop='8px';
    const np=pin('Their first password (12 or more characters)','new-password'),adm=mk('label','setnote');const cb=document.createElement('input');cb.type='checkbox';adm.append(cb,' Admin (can manage people, map data, status and logs)');adm.style.cssText='display:block;margin-top:8px';
    const add=mk('button','jmain','Add person');add.type='button';
    add.onclick=async()=>{add.disabled=true;try{draw(await api('POST','/users',{name:nn.value,password:np.value,admin:cb.checked}));show(nn.value+' added. Give them the password; they can change it under Account.',true);nn.value=np.value=''}catch(e){show(String(e&&(e.detail||e.message)||e),false)}add.disabled=false};
    const ab=mk('div','setbar');ab.append(add);ac.append(nn,np,adm,ab);
    const sc=mk('div','wncard');d.append(sc);sc.append(mk('b','','Lost a phone?'),mk('small','setnote','Signs every account out on every device except this one. Everyone signs in again.'));sc.lastChild.style.display='block';
    const so=mk('button','del','Sign everyone out');so.type='button';let armed=false;so.onclick=async()=>{if(!armed){armed=true;so.textContent='Tap again to sign everyone out';return}armed=false;so.textContent='Sign everyone out';try{draw(await api('POST','/users/signout-all',{}));show('Everyone else has been signed out.',true)}catch(e){show(String(e&&(e.detail||e.message)||e),false)}};
    const sb2=mk('div','setbar');sb2.append(so);sc.append(sb2);d.append(act);
  }

  // Settings > Keys (admins): one set for the whole server. Keys are write-only: the page never gets a key back, only whether one is set and where from.
  async function drawKeys(d,msg){
    hero(d,'🔑','Keys','The keys the server uses for live buses, timetables, place search and walking routes.','t-amber');scope(d,'srv','One set for the whole server. A key typed here wins over the same setting in the stack. Test checks the key you typed, or the saved one if the box is empty.');
    if(!dep.API()){note(d,'The server cannot be reached right now.');return}
    const mk=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e};
    const res=mk('div','setres');res.hidden=true;const show=(t,ok)=>{res.hidden=false;res.textContent=t;res.className='setres '+(ok?'stok':'stbad')};
    let v;try{v=await api('GET','/keys')}catch(e){note(d,'Could not load the keys.');return}
    const rows=[['bods','Bus data (BODS)','Needed for live buses, timetables and road disruptions. Free from data.bus-data.dft.gov.uk.',true],['os','Place search (OS Data Hub)','Optional. Lets the search box find streets and places.',true],['valhalla','Your own walking router (Valhalla)','Optional. The address of your own Valhalla server, for example http://valhalla:8002. When set, walks try it first (pedestrian, 4.5 km/h), then the OpenStreetMap router, then openrouteservice. Test asks it for one short walk.',false],['ors','Walking fallback (openrouteservice)','Optional. Only used if the OpenStreetMap walking router is down.',true],['rail_ldb','Live Departure Board (trains)','Optional, for trains in the planner later. At raildata.org.uk subscribe to the Live Departure Board product, then copy its Consumer key from the Specification tab (not the secret). Test asks for the next trains at Huddersfield; nothing is shown in the app yet.',true],['rail_arr','Live Arrival Board (trains)','Optional. Subscribe to the Live Arrival Board product on raildata.org.uk and paste its own Consumer key. Test asks for the trains arriving at Huddersfield.',true],['rail_svc','Service Details (trains)','Optional. Subscribe to the Service Details product and paste its own Consumer key. Test looks up one real train (it needs the Live Departure Board key saved too).',true],['telegram','Telegram bot (BotFather)','Optional. Lets people connect Telegram alerts on the Notifications page. In Telegram, message @BotFather, send /newbot and paste the token it gives you here.',true],['pushover','Pushover app token','Optional. Lets people connect Pushover alerts. At pushover.net choose Create an Application, then paste its API token here.',true],['public_url','Public address','Optional. Alerts then carry a link that opens the app, for example https://bus.example.com',false]];
    // Collapsed sections, so the page stays short: one header per group with how many of its keys are set; tap to open.
    const on=k=>!!(v[k]&&v[k].set),cnt=a=>a.filter(Boolean).length,mailOn=()=>on('smtp_host')&&on('smtp_user')&&on('smtp_pass')&&on('smtp_from');
    const groups=[['Live buses and timetables',()=>on('bods')?'Set':'Not set',['bods']],
      ['Place search and walking',()=>cnt([on('os'),on('valhalla'),on('ors')])+' of 3 set',['os','valhalla','ors']],
      ['Alert routes: Telegram, Pushover, email',()=>cnt([on('telegram'),on('pushover'),mailOn()])+' of 3 set',['telegram','pushover','smtp_host','smtp_port','smtp_user','smtp_pass','smtp_from']],
      ['Trains (Rail Data Marketplace)',()=>cnt([on('rail_ldb'),on('rail_arr'),on('rail_svc')])+' of 3 set',['rail_ldb','rail_arr','rail_svc']],
      ['Public address',()=>on('public_url')?'Set':'Not set',['public_url']]];
    const where={};
    groups.forEach(([title,sum,ks],gi)=>{
      const bd=mk('div','ksecb'),hd=mk('button','ksech');hd.type='button';bd.hidden=!kOpen.has(gi);
      const paint=()=>{hd.textContent='';hd.append(mk('span','',(bd.hidden?'▸ ':'▾ ')+title),mk('small','',sum()));hd.setAttribute('aria-expanded',String(!bd.hidden))};paint();
      hd.onclick=()=>{bd.hidden=!bd.hidden;if(bd.hidden)kOpen.delete(gi);else kOpen.add(gi);paint()};
      d.append(hd,bd);for(const k of ks)where[k]=bd;
    });
    for(const [k,name,help,secret,ph] of rows){
      const c=mk('div','wncard');where[k].append(c);c.append(mk('b','',name));
      const st=v[k]||{};const src=st.from==='app'?'set here':st.from==='stack'?'set in the stack':'not set';
      const sm=mk('small','setnote',help+' Now: '+src+'.');sm.style.display='block';c.append(sm);
      const i=mk('input','jin');i.type=secret?'password':ph===undefined?'url':'text';i.autocomplete='off';i.placeholder=secret?(st.set?'Type a new key to replace it':'Paste the key'):ph===undefined?'https://':ph;i.setAttribute('aria-label',name);if(!secret&&st.value)i.value=st.value;i.style.marginTop='8px';const wrap=mk('div');wrap.style.position='relative';wrap.append(i);c.append(wrap);if(secret)i.style.paddingRight='52px';
      const bar=mk('div','setbar');const sv=mk('button','jmain','Save');sv.type='button';bar.append(sv);
      sv.onclick=async()=>{if(!i.value.trim()){show('Type something first, or use Clear.',false);return}sv.disabled=true;try{await api('POST','/keys',{[k]:i.value});i.value='';drawKeys(Object.assign(d,{innerHTML:''}),name+' saved. It is used straight away.')}catch(e){show(String(e&&(e.detail||e.message)||e),false)}sv.disabled=false};
      if(st.from==='app'){const cl=mk('button','del','Clear');cl.type='button';bar.append(cl);let arm=false;cl.onclick=async()=>{if(!arm){arm=true;cl.textContent='Tap again to clear';return}try{await api('POST','/keys',{[k]:''});drawKeys(Object.assign(d,{innerHTML:''}),name+' cleared'+(k==='public_url'?'.':'. The stack setting, if any, applies again.'))}catch(e){show(String(e&&(e.detail||e.message)||e),false)}}}
      const rs=mk('div','setres');rs.hidden=true;const shw=(t,ok)=>{rs.hidden=false;rs.textContent=t;rs.className='setres '+(ok?'stok':'stbad')};
      if(secret){const ey=mk('button','','👁');ey.type='button';ey.setAttribute('aria-label','Show or hide the key');ey.style.cssText='position:absolute;right:6px;top:calc(50% + 4px);transform:translateY(-50%);background:none;border:0;font-size:22px;padding:6px 8px;cursor:pointer;color:inherit';let on=false;ey.onclick=async()=>{if(on){on=false;i.type='password';ey.textContent='👁';return}if(!i.value&&st.set){try{const r=await api('POST','/keys/reveal',{k});i.value=r.value||''}catch(e){shw(String(e&&(e.detail||e.message)||e),false);return}}on=true;i.type='text';ey.textContent='🙈'};wrap.append(ey)}
      const ts=mk('button','jmain','Test');ts.type='button';ts.onclick=async()=>{ts.disabled=true;shw('Testing…',true);try{const r=await api('POST','/keys/test',{k,value:i.value});shw(r.msg,r.ok)}catch(e){shw(String(e&&(e.detail||e.message)||e),false)}ts.disabled=false};bar.append(ts);
      c.append(bar,rs);
      if(k==='rail_ldb'&&st.set){   // the trains measuring spike: stations per installed area, and a few timed live boards
        const ck=mk('button','jmain','Check trains data');ck.type='button';const out=mk('pre','setres');out.hidden=true;out.style.cssText='white-space:pre-wrap;font:12px/1.4 inherit;text-align:left;margin-top:8px';
        ck.onclick=async()=>{ck.disabled=true;out.hidden=false;out.className='setres';out.textContent='Asking the Marketplace about a few stations (about 5 seconds)…';try{const r=await api('POST','/keys/trains-check',{});out.textContent=r.lines.join('\n')}catch(e){out.textContent=String(e&&(e.detail||e.message)||e)}ck.disabled=false};
        bar.append(ck);c.append(out);
      }
    }
    // Train timetable file (stage 1): upload the Marketplace timetable zip, the server reports what is inside.
    {
      const c=mk('div','wncard');where.rail_ldb.append(c);c.append(mk('b','','Train timetable file'));
      const sm=mk('small','setnote','Download "Timetable - Full Refresh - Daily" from the Rail Data Marketplace (Data files tab), then upload the zip here, or have Marketplace send it by SFTP into the inbox folder shown below (set-up steps: deploy/sftp/README.md, or Help, Set-up guide). It is stored and read into an index of trains for your map areas.');sm.style.display='block';c.append(sm);
      const out=mk('pre','setres');out.style.cssText='white-space:pre-wrap;font:12px/1.4 inherit;text-align:left;margin-top:8px';out.hidden=true;
      const fi=mk('input');fi.type='file';fi.accept='.zip,application/zip';fi.hidden=true;
      const bar=mk('div','setbar'),up=mk('button','jmain','Choose zip file…'),rb=mk('button','jmain','Rebuild index'),ck=mk('button','jmain','Check inbox now'),rm=mk('button','del','Delete file');up.type=rb.type=rm.type=ck.type='button';rm.hidden=rb.hidden=true;bar.append(up,ck,rb,rm);
      const fmt=n=>n>=1e6?(n/1e6).toFixed(1)+' MB':Math.round(n/1e3)+' kB';
      const inboxLines=d=>{const b=d.inbox;if(!b)return [];const l=b.last,L=['','Automatic delivery (SFTP): inbox folder '+b.dir];
        if(b.waiting&&b.waiting.length)L.push('Waiting in it: '+b.waiting.join(', ')+' (picked up once it has stopped growing)');
        L.push(l?(l.ok?'Last file received '+new Date(l.t*1000).toLocaleString()+': '+l.name+', '+fmt(l.size):'Last file received '+new Date(l.t*1000).toLocaleString()+' was not used: '+l.why):'Nothing received yet.');return L};
      const paint=d=>{
        out.hidden=false;rm.hidden=rb.hidden=!d.have;ck.hidden=!d.inbox;
        if(!d.have){out.textContent=['No file uploaded yet.',...inboxLines(d)].join('\n');return}
        const r=d.report,L=['File: '+fmt(d.size)+', uploaded '+new Date(d.uploaded*1000).toLocaleString()];
        if(d.busy||!r){L.push('Reading it…')}
        else if(r.error){L.push('Could not read it: '+r.error)}
        else{
          L.push('Type: '+r.kind+(r.header?' ('+r.header+')':''),'Files inside: '+r.member_count+' ('+r.members.slice(0,6).map(m=>m.name+' '+fmt(m.bytes)).join(', ')+')');
          if(r.records)L.push('Records: '+Object.keys(r.records).sort().map(k=>k+' '+r.records[k]).join(', '));
          if(r.schedule_dates_yymmdd&&r.schedule_dates_yymmdd[0])L.push('Schedules run (YYMMDD): '+r.schedule_dates_yymmdd.join(' to '),'Overlay types (P/O/N/C): '+JSON.stringify(r.stp_indicators),'Operators: '+r.operators);
          if(r.journeys!=null)L.push('Journeys: '+r.journeys);
          if(r.first_bytes)L.push('Starts: '+r.first_bytes.slice(0,160));
          Object.keys(r).filter(k=>k.startsWith('first_bytes_')).forEach(k=>L.push(k.slice(12)+': '+r[k]));
          if(r.note)L.push(r.note);L.push('Read in '+r.seconds+' s');
        }
        const ix=d.index;
        if(ix){
          if(ix.busy)L.push('','Building the train index… '+(ix.msg||''));
          else if(ix.report&&ix.report.error)L.push('','Index failed: '+ix.report.error);
          else if(ix.report&&ix.report.ok){const q=ix.report;
            L.push('','Index: '+q.schedules+' trains kept, '+q.calls+' stops, '+fmt(q.bytes)+', '+q.stations+' stations known'+(q.kept_stations?' ('+q.kept_stations+' in your areas)':'')+', built in '+q.seconds+' s','Kinds (P perm, O overlay, N new, C cancelled): '+JSON.stringify(q.stp));
            if(q.records&&q.records.unknown_tiploc)L.push('Stops at places with no station code (skipped): '+q.records.unknown_tiploc);
            if(q.sample&&q.sample.length)L.push('From the file, next Huddersfield to Leeds trains (compare with a live board):',...q.sample.map(x=>'  '+x));
            else L.push('No Huddersfield to Leeds trains found in the next 3 hours.')}
        }
        L.push(...inboxLines(d));out.textContent=L.join('\n');
      };
      ck.onclick=async()=>{ck.disabled=true;ck.textContent='Looking…';try{const d=await api('POST','/trainfile/inbox',{});paint(d);if(d.busy||(d.index&&d.index.busy))setTimeout(poll,1500)}catch(e){out.hidden=false;out.textContent=String(e&&(e.detail||e.message)||e)}ck.disabled=false;ck.textContent='Check inbox now'};
      const poll=async()=>{try{const d=await api('GET','/trainfile');paint(d);if(d.busy||(d.index&&d.index.busy))setTimeout(poll,1500)}catch(e){out.hidden=false;out.textContent=String(e&&(e.detail||e.message)||e)}};
      rb.onclick=async()=>{rb.disabled=true;rb.textContent='Starting…';out.hidden=false;out.textContent='Asking the server to build the index…';try{const d=await api('POST','/trainfile/index',{});if(!d.index){out.textContent='The server answered, but it is an older version without the index. Update the API container too (pull :beta and redeploy it).';rb.disabled=false;rb.textContent='Rebuild index';return}paint(d);setTimeout(poll,1500)}catch(e){out.textContent='Could not start the index: '+String(e&&(e.detail||e.message)||e)+(/not found/i.test(String(e&&(e.detail||e.message)))?'. The API container is probably still on an older version: pull :beta and redeploy it.':'')}rb.disabled=false;rb.textContent='Rebuild index'};
      up.onclick=()=>fi.click();
      fi.onchange=()=>{const f=fi.files[0];if(!f)return;fi.value='';up.disabled=true;out.hidden=false;out.textContent='Uploading 0%';
        const x=new XMLHttpRequest();x.open('POST','/api/trainfile');x.setRequestHeader('Content-Type','application/octet-stream');
        x.upload.onprogress=e=>{if(e.lengthComputable)out.textContent='Uploading '+Math.round(e.loaded*100/e.total)+'% of '+fmt(f.size)};
        x.onload=()=>{up.disabled=false;if(x.status===200){out.textContent='Uploaded. Reading it…';poll()}else{let m='';try{m=JSON.parse(x.responseText).error}catch(e){}out.textContent='Upload failed ('+x.status+'). '+(x.status===413?'The file is over 300 MB.':m)}};
        x.onerror=()=>{up.disabled=false;out.textContent='Upload failed: the connection dropped.'};x.send(f)};
      let arm=false;rm.onclick=async()=>{if(!arm){arm=true;rm.textContent='Tap again to delete';return}arm=false;rm.textContent='Delete file';try{paint(await api('DELETE','/trainfile'))}catch(e){out.textContent=String(e&&(e.detail||e.message)||e)}};
      c.append(fi,bar,out);poll();
    }
    // Email: the five settings of the outgoing mail account in one box, with one Save, Clear and Test.
    {
      const c=mk('div','wncard');where.smtp_host.append(c);c.append(mk('b','','Email (outgoing mail account)'));
      const MK=['smtp_host','smtp_port','smtp_user','smtp_pass','smtp_from'],fromApp=MK.some(k=>(v[k]||{}).from==='app'),isSet=MK.every(k=>(v[k]||{}).set);
      const sm=mk('small','setnote','Optional. Email alerts need an outgoing mail account. For Gmail use smtp.gmail.com, port 587 and an app password (myaccount.google.com/apppasswords). Fill in all five and press Save. Test logs in to the mail server; nothing is sent. Now: '+(isSet?(fromApp?'set here':'set in the stack'):'not set')+'.');sm.style.display='block';c.append(sm);
      const F=[['smtp_host','Mail server','smtp.gmail.com',false],['smtp_port','Port','587',false],['smtp_user','User name','',false],['smtp_pass','Password','',true],['smtp_from','From address','bus@example.com',false]],ins={};
      for(const [k,l,ph,sec] of F){
        const lab=mk('label','setf'),sp=mk('span','',l),i=mk('input','jin');i.type=sec?'password':'text';i.autocomplete='off';i.spellcheck=false;i.autocapitalize='off';i.setAttribute('aria-label',l);
        i.placeholder=sec?((v[k]||{}).set?'Set. Type a new one to replace it':'Password'):ph;if(!sec&&(v[k]||{}).value)i.value=v[k].value;
        lab.append(sp,i);c.append(lab);ins[k]=i;
      }
      const bar=mk('div','setbar'),sv=mk('button','jmain','Save'),ts=mk('button','jmain','Test');sv.type=ts.type='button';bar.append(sv);
      const rs=mk('div','setres');rs.hidden=true;const shw=(t,ok)=>{rs.hidden=false;rs.textContent=t;rs.className='setres '+(ok?'stok':'stbad')};
      sv.onclick=async()=>{const out={};for(const k of MK){const x=ins[k].value.trim();if(x)out[k]=x}if(!Object.keys(out).length){shw('Fill in the boxes first.',false);return}sv.disabled=true;
        try{await api('POST','/keys',out);kOpen.add(2);drawKeys(Object.assign(d,{innerHTML:''}),'Email settings saved. They are used straight away.')}catch(e){shw(String(e&&(e.detail||e.message)||e),false);sv.disabled=false}};
      if(fromApp){const cl=mk('button','del','Clear');cl.type='button';bar.append(cl);let arm=false;cl.onclick=async()=>{if(!arm){arm=true;cl.textContent='Tap again to clear';return}try{await api('POST','/keys',Object.fromEntries(MK.map(k=>[k,''])));kOpen.add(2);drawKeys(Object.assign(d,{innerHTML:''}),'Email settings cleared')}catch(e){shw(String(e&&(e.detail||e.message)||e),false)}}}
      ts.onclick=async()=>{ts.disabled=true;shw('Testing the login…',true);try{const r=await api('POST','/keys/test',{k:'smtp_host'});shw(r.msg,r.ok)}catch(e){shw(String(e&&(e.detail||e.message)||e),false)}ts.disabled=false};bar.append(ts);
      c.append(bar,rs);
    }
    d.append(res);if(msg)show(msg,true);
  }

  async function drawAccount(d){
    hero(d,'👤','Account','Your sign-in. Each account has its own places, alerts, settings and notification details.','t-blue');scope(d,'srv','Kept on the server for your account, so every device you sign in on uses it.');
    if(!dep.API()){note(d,'The server cannot be reached right now.');return}
    let me=dep.me&&dep.me();
    if(!me){try{me=(await api('GET','/auth/status')).user}catch(e){}}
    if(!me){note(d,'Sign in to see your account.');return}
    const mk=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e};
    const res=mk('div','setres');res.hidden=true;const show=(t,ok)=>{res.hidden=false;res.textContent=t;res.className='setres '+(ok?'stok':'stbad')};
    const pin=(ph,ac)=>{const i=mk('input','jin');i.type='password';i.placeholder=ph;i.autocomplete=ac;i.setAttribute('aria-label',ph);i.style.marginTop='8px';return i};
    const pc0=mk('div','wncard');d.append(pc0);pc0.append(mk('b','','Photo'));
    const row0=mk('div','setbar');row0.style.alignItems='center';const pv=mk('span','amav');pv.style.cssText='width:56px;height:56px;border-radius:50%;background:#7F77DD;color:#fff;font:600 22px system-ui;overflow:hidden;display:flex;align-items:center;justify-content:center;flex:none';
    if(window.paintAvatar)window.paintAvatar(pv,me,56);
    const ab=mk('button','jmain',me.photo?'Change photo':'Add a photo');ab.type='button';ab.onclick=()=>window.changePhoto&&window.changePhoto(()=>drawSettingsPage());row0.append(pv,ab);
    if(me.photo){const rb=mk('button','jmain','Remove');rb.type='button';rb.onclick=()=>window.removePhoto&&window.removePhoto(()=>drawSettingsPage());row0.append(rb)}
    pc0.append(row0);
    const card=mk('div','wncard');d.append(card);
    card.append(mk('b','',`Signed in as ${me.name}`),mk('small','setnote',me.owner?'Owner (first account, can manage everyone).':me.admin?'Admin (can add and remove people and change map data).':'Standard account.'));
    card.lastChild.style.display='block';
    const out=mk('button','jmain','Sign out');out.type='button';
    out.onclick=()=>{if(typeof signOut==='function')signOut();else api('POST','/auth/logout',{}).catch(()=>{}).then(()=>location.reload())};
    const bar=mk('div','setbar');bar.append(out);card.append(bar);
    const pc=mk('div','wncard');d.append(pc);pc.append(mk('b','','Change password'));
    const o=pin('Current password','current-password'),n=pin('New password (12 or more characters)','new-password'),ch=mk('button','jmain','Change password');ch.type='button';
    ch.onclick=async()=>{ch.disabled=true;try{await api('POST','/auth/password',{old:o.value,new:n.value});o.value=n.value='';show('Password changed. Other devices have been signed out.',true)}catch(e){show(String(e&&(e.detail||e.message)||e),false)}ch.disabled=false};
    const pb=mk('div','setbar');pb.append(ch);pc.append(o,n,pb);
    // Two-factor sign-in: authenticator app codes, plus backup codes for a lost phone. Off until you turn it on.
    const tc=mk('div','wncard tfa');d.append(tc);
    const tmsg=(box,t)=>{let e=box.querySelector('.tfaerr');if(!e){e=mk('div','tfaerr stbad');e.style.cssText='margin-top:8px;font-size:14px';box.append(e)}e.textContent=t||''};
    const cin=(ph,type)=>{const i=mk('input','jin');i.type=type||'text';i.placeholder=ph;i.setAttribute('aria-label',ph);i.autocomplete=type==='password'?'current-password':'one-time-code';i.style.marginTop='8px';if(type!=='password'){i.autocapitalize='off';i.spellcheck=false}return i};
    const apiErr=e=>String(e&&(e.detail||e.message)||e);
    const showCodes=(codes,then)=>{
      tc.replaceChildren(mk('b','','Your backup codes'));
      tc.append(mk('div','tfawarn','Save these now. They are shown only once. Each one works once if you lose your phone.'));
      const g=mk('div','tfacodes');codes.forEach(c=>g.append(mk('span','',c)));tc.append(g);
      const bar=mk('div','setbar'),cp=mk('button','jmain','Copy all');cp.type='button';cp.onclick=async()=>{try{await navigator.clipboard.writeText(codes.join('\n'));cp.textContent='Copied'}catch(e){cp.textContent='Select and copy them by hand'}};
      const dn=mk('button','jmain','I have saved them');dn.type='button';dn.onclick=then;bar.append(cp,dn);tc.append(bar);
    };
    const drawTfa=()=>{
      tc.replaceChildren(mk('b','','Two-factor sign-in'));
      if(me.tfa){
        tc.append(mk('small','setnote','On. Signing in asks for a code from your authenticator app after your password. Backup codes left: '+(me.backup_left||0)+'.'));tc.lastChild.style.display='block';
        const bar=mk('div','setbar'),nb=mk('button','jmain','New backup codes'),off=mk('button','','Turn off');nb.type=off.type='button';bar.append(nb,off);tc.append(bar);
        const confirm=(title,go)=>{
          tc.replaceChildren(mk('b','',title),mk('small','setnote','Type your password and a code from your authenticator app (or one backup code).'));tc.lastChild.style.display='block';
          const pw=cin('Password','password'),cd=cin('Code');const b2=mk('div','setbar'),ok=mk('button','jmain','Continue'),no=mk('button','','Cancel');ok.type=no.type='button';b2.append(ok,no);tc.append(pw,cd,b2);
          no.onclick=drawTfa;ok.onclick=async()=>{ok.disabled=true;try{await go(pw.value,cd.value)}catch(e){tmsg(tc,apiErr(e));ok.disabled=false}};
        };
        nb.onclick=()=>confirm('New backup codes',async(pw,code)=>{const r=await api('POST','/auth/2fa/codes',{password:pw,code});me.backup_left=r.user.backup_left;showCodes(r.codes,drawTfa)});
        off.onclick=()=>confirm('Turn off two-factor sign-in',async(pw,code)=>{const r=await api('POST','/auth/2fa/disable',{password:pw,code});me.tfa=false;me.backup_left=0;show('Two-factor sign-in is off.',true);drawTfa()});
        return;
      }
      tc.append(mk('small','setnote','Adds a second step when you sign in: a 6-digit code from an authenticator app such as Google Authenticator or Aegis. Off until you turn it on, and you get backup codes in case you lose your phone.'));tc.lastChild.style.display='block';
      const bar=mk('div','setbar'),on=mk('button','jmain','Set up…');on.type='button';bar.append(on);tc.append(bar);
      on.onclick=()=>{
        tc.replaceChildren(mk('b','','Set up two-factor sign-in'),mk('small','setnote','Type your password to start.'));tc.lastChild.style.display='block';
        const pw0=cin('Password','password'),b0=mk('div','setbar'),go0=mk('button','jmain','Continue'),no0=mk('button','','Cancel');go0.type=no0.type='button';b0.append(go0,no0);tc.append(pw0,b0);no0.onclick=drawTfa;
        go0.onclick=async()=>{go0.disabled=true;
        try{
          const [info,qr]=await Promise.all([api('POST','/auth/2fa/begin',{password:pw0.value}),import('./qr.js')]);
          tc.replaceChildren(mk('b','','Set up two-factor sign-in'));
          tc.append(mk('small','setnote','1. In your authenticator app choose to add an account and scan this code.'));tc.lastChild.style.display='block';
          const qb=mk('div','tfaqr');qb.innerHTML=qr.qrSvg(info.uri,220);tc.append(qb);
          tc.append(mk('small','setnote','Cannot scan it? Add an account by typing this key (time based, 6 digits):'));tc.lastChild.style.display='block';
          tc.append(mk('div','tfakey',info.secret.replace(/(.{4})/g,'$1 ').trim()));
          tc.append(mk('small','setnote','2. Type the 6-digit code the app shows now, to check it works.'));tc.lastChild.style.display='block';
          const cd=cin('6-digit code');cd.inputMode='numeric';cd.maxLength=7;const b2=mk('div','setbar'),ok=mk('button','jmain','Turn on'),no=mk('button','','Cancel');ok.type=no.type='button';b2.append(ok,no);tc.append(cd,b2);
          no.onclick=drawTfa;ok.onclick=async()=>{ok.disabled=true;try{const r=await api('POST','/auth/2fa/enable',{code:cd.value});me.tfa=true;me.backup_left=r.user.backup_left;showCodes(r.codes,()=>{show('Two-factor sign-in is on.',true);drawTfa()})}catch(e){tmsg(tc,apiErr(e));ok.disabled=false}};
        }catch(e){tmsg(tc,apiErr(e));go0.disabled=false}};
      };
    };
    drawTfa();
    d.append(res);
  }

  // Settings > API keys: lets another app or a script read your bus times and saved places without your password. Read-only.
  async function drawApiKeys(d){
    hero(d,'🔑','API keys','Let your other apps and scripts read your bus times, without your password.','t-teal');scope(d,'srv','Kept on the server for your account.');
    if(!dep.API()){note(d,'The server cannot be reached right now.');return}
    let me=dep.me&&dep.me();
    if(!me){try{me=(await api('GET','/auth/status')).user}catch(e){}}
    if(!me){note(d,'Sign in to make a key.');return}
    if(me.demo){note(d,'Not available in the demo.');return}
    const mk=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e};
    const res=mk('div','setres');res.hidden=true;const show=(t,ok)=>{res.hidden=false;res.textContent=t;res.className='setres '+(ok?'stok':'stbad')};
    const kc=mk('div','wncard tfa');d.append(kc,res);
    const small=t=>{const e=mk('small','setnote',t);e.style.display='block';return e};
    const drawKeys=(keys,fresh)=>{
      kc.replaceChildren(mk('b','','Your keys'),small('A key lets another app or a script read your next buses, leave times, saved places and shifts without your password. It cannot change anything. Give each thing its own key, so you can remove one and keep the others.'));
      if(fresh){
        kc.append(mk('div','tfawarn','Copy your new key now. It is shown only once.'),mk('div','tfakey',fresh));
        const bar=mk('div','setbar'),cp=mk('button','jmain','Copy key');cp.type='button';cp.onclick=async()=>{try{await navigator.clipboard.writeText(fresh);cp.textContent='Copied'}catch(e){cp.textContent='Select and copy it by hand'}};bar.append(cp);kc.append(bar);
        kc.append(small('Send it as the header “Authorization: Bearer” followed by the key.'));
      }
      const day=t=>new Date(t*1000).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
      keys.forEach(k=>{const r=mk('div','setbar');r.style.alignItems='center';const t=mk('span','',k.name);t.style.flex='1';t.append(small('Made '+day(k.made)+(k.used?' · last used '+day(k.used):' · not used yet')));
        const rm=mk('button','','Remove');rm.type='button';rm.setAttribute('aria-label','Remove the key '+k.name);
        rm.onclick=async()=>{if(rm.textContent==='Remove'){rm.textContent='Tap again to remove';return}rm.disabled=true;try{drawKeys((await api('DELETE','/auth/api-keys/'+k.id)).keys)}catch(e){show(String(e&&(e.detail||e.message)||e),false);rm.disabled=false}};
        r.append(t,rm);kc.append(r)});
      const nm=mk('input','jin');nm.placeholder='What will use it, e.g. Home screen';nm.setAttribute('aria-label','Name for the new key');nm.maxLength=40;nm.style.marginTop='8px';
      const add=mk('button','jmain','Make a key');add.type='button';const bar=mk('div','setbar');bar.append(add);kc.append(nm,bar);
      add.onclick=async()=>{add.disabled=true;try{const r=await api('POST','/auth/api-keys',{name:nm.value});drawKeys(r.keys,r.key)}catch(e){show(String(e&&(e.detail||e.message)||e),false);add.disabled=false}};
    };
    drawKeys([]);api('GET','/auth/api-keys').then(r=>drawKeys(r.keys)).catch(e=>show(String(e&&(e.detail||e.message)||e),false));
  }

  // Settings > Alerts: when alerts fire and how loudly. Every setting shows its default; Reset section and Reset all put them back.
  const LV=[['quiet','Quiet'],['normal','Normal'],['loud','Loud']],LVT={quiet:'Gotify 4 · ntfy 3',normal:'Gotify 8 · ntfy 4',loud:'Gotify 10 · ntfy 4'};
  const ALSET=[
    {sec:'timing',k:'lead',label:'Tell me before the bus',sub:'Bus coming alerts fire this long before it arrives.',opts:[[60,'1 min'],[120,'2 min'],[180,'3 min'],[300,'5 min'],[600,'10 min']],get:a=>a.lead,set:v=>({lead:v})},
    {sec:'timing',k:'ready',label:'Time to get ready',sub:'Set-off alerts allow this long on top of your walk to the stop. Daily alerts use it from their next check. A one-off Leave alert, or an alert already set for today, keeps the time it was made with: remove it and set it again to use a new time.',opts:[[120,'2 min'],[300,'5 min'],[600,'10 min'],[900,'15 min']],get:a=>a.ready,set:v=>({ready:v})},
    {sec:'timing',k:'early',label:'Count an early bus as early by up to',sub:'A bus parked early at the station waits for its time, so more than this is ignored.',opts:[[0,'0'],[180,'3 min'],[300,'5 min']],get:a=>a.early,set:v=>({early:v})},
    {sec:'priorities',k:'leave',label:'Set-off and leave alerts',sub:v=>LVT[v],opts:LV,get:a=>a.prio.leave,set:v=>({prio:{leave:v}})},
    {sec:'priorities',k:'coming',label:'Bus coming and Time to leave',sub:v=>LVT[v],opts:LV,get:a=>a.prio.coming,set:v=>({prio:{coming:v}})},
    {sec:'priorities',k:'off',label:'Get off alerts',sub:v=>LVT[v],opts:LV,get:a=>a.prio.off,set:v=>({prio:{off:v}})},
    {sec:'defaults',k:'getoff',label:'Offer a Get off alert on plans',sub:'Shows it in the plan result Alert menu.',bool:true,get:a=>a.getoff,set:v=>({getoff:v})}
  ];
  const SECT={timing:'Timing',quiet:'Quiet hours',priorities:'Priorities',defaults:'Defaults for new alerts'};
  async function drawAlertsSettings(d){
    hero(d,'⏱','Alert settings','When alerts fire and how loudly.','t-amber');scope(d,'srv','Kept on the server, so every device uses these.');
    if(!dep.API()){const n=document.createElement('div');n.className='jnote';n.textContent='Settings are kept on the server, which this page cannot reach right now.';d.append(n);return}
    let s;try{s=await api('GET','/settings')}catch(e){const n=document.createElement('div');n.className='jnote';n.textContent='Could not reach the server: '+String(e&&e.message||e);d.append(n);return}
    if(!s.alerts){const n=document.createElement('div');n.className='jnote';n.textContent='The server is too old for this page: update and restart the server.';d.append(n);return}
    try{if(typeof srv!=='undefined'&&srv.cfg)srv.cfg.ready=s.alerts.ready}catch(e){}
    const A=s.alerts,D=s.alerts_default,fmt=(it,v)=>it.fmtq?qTxt(v):it.bool?(v?'on':'off'):(it.opts.find(o=>o[0]===v)||[0,String(v)])[1];
    const post=async(body,msg)=>{try{s=await api('POST','/settings',body);toastMsg(msg)}catch(e){toastMsg('Could not save that: '+String(e&&(e.detail||e.message)||e))}try{if(typeof srv!=='undefined'&&srv.cfg&&s.alerts)srv.cfg.ready=s.alerts.ready}catch(e){}drawSettingsPage()};
    const changed=it=>JSON.stringify(it.get(A))!==JSON.stringify(it.get(D));
    const Q=s.quiet,QD=s.quiet_default,qChanged=JSON.stringify(Q)!==JSON.stringify(QD),qTxt=q=>q.on?'on, '+q.from+' to '+q.to:'off';
    // Pause all alerts
    const pc=document.createElement('div');pc.className='wncard';d.append(pc);
    const pl=document.createElement('b');pl.textContent='Pause all alerts';
    const ps=document.createElement('small');ps.className='setnote';ps.textContent='Nothing is sent until the time you choose. Your alerts are kept and send when it ends, if their bus has not gone.';
    const pseg=document.createElement('div');pseg.className='setseg';
    const on=s.pause&&s.pause.on,pz=on?pauseKind(s.pause.until,Date.now()):null,pk=!on?'off':pz.kind==='forever'?'forever':pz.kind;   // the button to highlight
    // "Until a time" opens a time box (06:00 to start with); a time that has already passed today means tomorrow, which the server works out.
    const ptime=document.createElement('div');ptime.className='setrow';ptime.hidden=true;
    const pti=document.createElement('input');pti.type='time';pti.value='06:00';pti.className='cstin';pti.setAttribute('aria-label','Pause alerts until this time');pti.style.cssText='font-size:16px;min-height:44px;padding:0 10px;border-radius:10px;border:1px solid rgba(128,128,128,.5);background:transparent;color:inherit';
    const ptg=document.createElement('button');ptg.type='button';ptg.textContent='Pause until then';ptg.className='setrs';ptg.style.minHeight='44px';
    ptg.onclick=()=>{if(!/^\d\d:\d\d$/.test(pti.value)){toastMsg('Pick a time first');return}ptg.disabled=true;post({pause:'at:'+pti.value},'Alerts paused')};
    ptime.style.cssText='display:flex;gap:10px;align-items:center;margin-top:8px';ptime.append(pti,ptg);
    if(pz&&pz.kind==='at'){pti.value=pz.time;ptime.hidden=false}   // a pause to a chosen time shows that time in the box
    for(const [v,t] of [['off','Off'],['today','Rest of today'],['at','Until a time…'],['forever','Until I resume']]){
      const b=document.createElement('button');b.type='button';b.textContent=t;b.className=(v===pk?'on':'')+(v==='off'?' def':'');
      b.onclick=()=>{if(v==='at'){ptime.hidden=!ptime.hidden;return}b.disabled=true;post({pause:v},v==='off'?'Alerts are on':'Alerts paused')};pseg.append(b);
    }
    pc.append(pl,ps,pseg,ptime);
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
        {const [ib,ibox]=window.mkInfo('Holds the daily alert "watching" messages and the old-timetable warning until quiet hours end. An alert for a bus is never held.');b.append(ib);tx.append(b,ibox)}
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
        {const stxt=typeof it.sub==='function'?it.sub(it.get(A)):it.sub;if(stxt){const [ib,ibox]=window.mkInfo(stxt);b.append(ib);tx.append(b,ibox)}else tx.append(b)}row.append(tx);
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

  // Shared pieces for the pages below: a row of choice buttons, a switch, and the Default / CHANGED markers.
  function note(d,t){const n=document.createElement('div');n.className='jnote';n.textContent=t;d.append(n)}
  function segRow(card,label,sub,opts,cur,dflt,pick){
    const blk=document.createElement('div');blk.className='setblk';const b=document.createElement('b');b.textContent=label;
    if(String(cur)!==String(dflt)){const c=document.createElement('span');c.className='setchg';c.textContent='CHANGED';b.append(c)}
    blk.append(b);if(sub){const [ib,ibox]=window.mkInfo(sub);b.append(ib);blk.append(ibox)}
    const seg=document.createElement('div');seg.className='setseg';
    for(const [v,t] of opts){const bt=document.createElement('button');bt.type='button';bt.textContent=t;bt.className=(String(v)===String(cur)?'on':'')+(String(v)===String(dflt)?' def':'');bt.onclick=()=>{bt.disabled=true;pick(v,t)};seg.append(bt)}
    const df=document.createElement('small');df.className='setnote';df.textContent='Default: '+(opts.find(o=>String(o[0])===String(dflt))||[0,dflt])[1];
    blk.append(seg,df);card.append(blk);
  }
  function linkBtn(d,text,fn,cls){const b=document.createElement('button');b.type='button';b.className=cls||'setrs';b.textContent=text;b.onclick=fn;return b}
  function confirmBox(title,text,items,yesText,onYes){
    const dim=document.createElement('div');dim.className='setdim';const dl=document.createElement('div');dl.className='setdlg';dl.setAttribute('role','dialog');
    const t=document.createElement('b');t.textContent=title;const p=document.createElement('p');p.textContent=text;dl.append(t,p);
    if(items&&items.length){const ul=document.createElement('ul');for(const x of items){const li=document.createElement('li');li.textContent=x;ul.append(li)}dl.append(ul)}
    const bar=document.createElement('div');bar.className='setbar';const no=document.createElement('button');no.type='button';no.textContent='Cancel';no.onclick=()=>dim.remove();
    const yes=document.createElement('button');yes.type='button';yes.className='jmain';yes.textContent=yesText;yes.onclick=async()=>{dim.remove();await onYes()};
    bar.append(no,yes);dl.append(bar);dim.append(dl);dim.onclick=e=>{if(e.target===dim)dim.remove()};document.body.append(dim);
  }
  const lsGetS=(k,dflt)=>{try{return localStorage.getItem(k)||dflt}catch(e){return dflt}};
  const lsSetS=(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}};

  // Settings > Preferences: saved to the account (see applyPrefs in js/server.js); only a map location picked by hand stays on the device.
  function drawDeviceSettings(d){
    hero(d,'📱','Preferences','Saved to your account, so every phone or browser you sign in on uses them.','t-purple');scope(d,'srv','Saved to your account and the same on every device. Only a location you pick by hand stays on the device you picked it on.');
    const V=dep.dev,redraw=()=>drawSettingsPage();
    const card=document.createElement('div');card.className='wncard';d.append(card);
    segRow(card,'Open the site on','Where the app starts. A link from an alert still opens its own view.',[['map','Map'],['plan','Planner'],['saved','Saved']],lsGetS('bt-start','map'),'map',(v,t)=>{lsSetS('bt-start',v);toastMsg('Opens on '+t);redraw()});
    segRow(card,'Walking pace','Slower 60 metres a minute (2.2 mph), Normal 75 (2.8 mph), Faster 90 (3.4 mph). Used for every walk time in plans.',[[1,'Slower'],[1.25,'Normal'],[1.5,'Faster']],V.pace(),V.paceBase,(v,t)=>{V.setPace(v);toastMsg('Walking pace: '+t.toLowerCase());redraw()});
    segRow(card,'Theme','Auto follows the phone.',[['auto','Auto'],['dark','Dark'],['light','Light']],V.theme(),'auto',(v,t)=>{V.setTheme(v);toastMsg('Theme: '+t);redraw()});
    segRow(card,'Text size','Makes the writing in pages, sheets and the stop card smaller or larger. The map stays the same.',[['s','Small'],['n','Normal'],['l','Large'],['x','Larger']],lsGetS('bt-text','n'),'n',(v,t)=>{lsSetS('bt-text',v);document.documentElement.classList.remove('ts-s','ts-l','ts-x');if(v!=='n')document.documentElement.classList.add('ts-'+v);toastMsg('Text size: '+t);redraw()});
    segRow(card,'Clock','Shows times as 24-hour (18:30) or 12-hour (6:30pm). The time boxes follow the phone.',[['24','24-hour'],['12','12-hour']],lsGetS('bt-clock','24'),'24',(v,t)=>{lsSetS('bt-clock',v);toastMsg('Clock: '+t);redraw()});
    const styleChosen=!!lsGetS('bt-style','');
    segRow(card,'Map style','Follows the theme (street map in light, dark grey in dark) until you pick one.',V.styleList(),V.style(),styleChosen?'street':V.style(),(v,t)=>{V.setStyle(v);toastMsg('Map style: '+t);redraw()});
    const keep=lsGetS('bt-awake','1')!=='0';
    const blk=document.createElement('div');blk.className='setblk';const row=document.createElement('div');row.className='setrow';row.style.border='0';row.style.padding='0';
    const tx=document.createElement('div');const b=document.createElement('b');b.textContent='Keep the screen on while following a bus';if(!keep){const c=document.createElement('span');c.className='setchg';c.textContent='CHANGED';b.append(c)}
    const sm=document.createElement('small');sm.textContent='Stops the screen locking while you follow a bus or watch a stop. Uses more battery.';tx.append(b,sm);
    const sw=document.createElement('button');sw.type='button';sw.className='swt'+(keep?' on':'');sw.setAttribute('role','switch');sw.setAttribute('aria-label','Keep the screen on');sw.setAttribute('aria-checked',String(keep));
    sw.onclick=()=>{lsSetS('bt-awake',keep?'0':'1');toastMsg('Keep screen on: '+(keep?'off':'on'));redraw()};row.append(tx,sw);blk.append(row);
    const df=document.createElement('small');df.className='setnote';df.textContent='Default: on';blk.append(df);card.append(blk);
    if(/BTCode\/\d+/.test(navigator.userAgent))segRow(card,'Follow in your pocket','While you follow a bus, keep using your location with the screen off, so the guide and its alerts keep working in your pocket. Android shows a "Following your trip" notification with a Stop button while it runs. Uses more battery on trips only.',[['0','Off'],['1','On']],lsGetS('bt-track','0'),'0',(v,t)=>{lsSetS('bt-track',v);toastMsg('Follow in your pocket: '+t);redraw()});
    const au=lsGetS('bt-autoupd','0')==='1';
    const ab=document.createElement('div');ab.className='setblk';const ar=document.createElement('div');ar.className='setrow';ar.style.border='0';ar.style.padding='0';
    const at=document.createElement('div');const ah=document.createElement('b');ah.textContent='Update automatically';if(au){const c=document.createElement('span');c.className='setchg';c.textContent='CHANGED';ah.append(c)}
    const as=document.createElement('small');as.textContent='When a new version is ready, reload by itself once you have not touched the screen for a few seconds. Otherwise you get a Reload button.';at.append(ah,as);
    const aw=document.createElement('button');aw.type='button';aw.className='swt'+(au?' on':'');aw.setAttribute('role','switch');aw.setAttribute('aria-label','Update automatically');aw.setAttribute('aria-checked',String(au));
    aw.onclick=()=>{lsSetS('bt-autoupd',au?'0':'1');toastMsg('Update automatically: '+(au?'off':'on'));redraw()};ar.append(at,aw);ab.append(ar);
    const ad=document.createElement('small');ad.className='setnote';ad.textContent='Default: off';ab.append(ad);card.append(ab);
    if(typeof window.obEnabled==='function'){   // "Are you on this bus?" (onbus.js): a choice for this device only, kept in its own storage
      const on=window.obEnabled(),ob=document.createElement('div');ob.className='setblk';const orow=document.createElement('div');orow.className='setrow';orow.style.border='0';orow.style.padding='0';
      const ot=document.createElement('div');const oh=document.createElement('b');oh.textContent='Ask if I am on a bus';
      const os=document.createElement('small');os.textContent='While the app is open with location allowed, if you are moving like a bus and a live bus is right beside you, it asks which bus, then offers a Get off alert. This device only. It uses the GPS while the app is open, which uses more battery.';ot.append(oh,os);
      const ow=document.createElement('button');ow.type='button';ow.className='swt'+(on?' on':'');ow.setAttribute('role','switch');ow.setAttribute('aria-label','Ask if I am on a bus');ow.setAttribute('aria-checked',String(on));
      ow.onclick=()=>{window.obSetEnabled(!on);if(on)window.obStop();else{const q=window.obPrefs();delete q.until;window.obSave(q);window.obStart()}toastMsg('Ask if I am on a bus: '+(on?'off':'on'));redraw()};
      orow.append(ot,ow);ob.append(orow);const od=document.createElement('small');od.className='setnote';od.textContent='Default: on';ob.append(od);card.append(ob);
    }
    const lb=document.createElement('div');lb.className='setblk';const lt=document.createElement('b');lt.textContent='My location';lb.append(lt);
    const m=V.loc();const ls=document.createElement('small');ls.style.display='block';ls.textContent=m?(m.name==='Picked on the map'?'Using a spot you picked on the map.':'Using a place you chose: '+m.name):'Using this device\'s location.';lb.append(ls);
    const bar=document.createElement('div');bar.className='setbar';
    if(m){const ub=document.createElement('button');ub.type='button';ub.textContent='Use this device';ub.onclick=()=>V.useDevice();bar.append(ub)}
    const ch=document.createElement('button');ch.type='button';ch.textContent=m?'Choose another place':'Choose a place';ch.onclick=()=>dep.openPage('where');bar.append(ch);lb.append(bar);card.append(lb);
    const dirty=lsGetS('bt-start','map')!=='map'||V.pace()!==V.paceBase||V.theme()!=='auto'||styleChosen||!keep||lsGetS('bt-text','n')!=='n'||lsGetS('bt-clock','24')!=='24';
    const wrap=document.createElement('div');wrap.style.textAlign='center';
    const rs=linkBtn(d,'Reset this page',()=>{lsSetS('bt-start','map');V.setPace(V.paceBase);V.setTheme('auto');V.resetStyle();lsSetS('bt-awake','1');lsSetS('bt-track','0');lsSetS('bt-autoupd','0');lsSetS('bt-text','n');lsSetS('bt-clock','24');document.documentElement.classList.remove('ts-s','ts-l','ts-x');toastMsg('This page reset to the defaults');redraw()});rs.disabled=!dirty;wrap.append(rs);d.append(wrap);
  }

  // Settings > Data and backup: a file with the saved things, never any keys or passwords.
  const BK='bus-tracker-backup';
  async function drawDataSettings(d){
    hero(d,'💾','Data and backup','Keep your saved things safe.','t-rose');scope(d,'srv','Your saved things live on the server, so a backup covers every device.');
    if(!dep.API()){note(d,'The server cannot be reached right now.');return}
    const card=document.createElement('div');card.className='wncard';d.append(card);
    const b=document.createElement('b');b.textContent='Backup file';const sm=document.createElement('small');sm.className='setnote';sm.style.display='block';
    sm.textContent='Saved journeys, favourites, your places, daily alerts and the settings that live on the server. Notification details, tokens and topics are never included.';
    const bar=document.createElement('div');bar.className='setbar';const dl=document.createElement('button');dl.type='button';dl.className='jmain';dl.textContent='Download backup';
    const rsb=document.createElement('button');rsb.type='button';rsb.textContent='Restore from file…';
    const fi=document.createElement('input');fi.type='file';fi.accept='application/json,.json';fi.hidden=true;
    const res=document.createElement('div');res.className='setres';res.hidden=true;const show=(t,ok)=>{res.hidden=false;res.textContent=t;res.className='setres '+(ok?'stok':'stbad')};
    dl.onclick=async()=>{
      dl.disabled=true;
      try{
        const out=await window.btBackupDownload();
        show('Backup made: '+out.commutes.length+' daily alert'+(out.commutes.length===1?'':'s')+', '+((out.journeys.items||[]).length)+' saved journey'+((out.journeys.items||[]).length===1?'':'s')+', '+out.favs.length+' favourite'+(out.favs.length===1?'':'s')+', '+((out.journeys.myplaces||[]).length)+' place'+((out.journeys.myplaces||[]).length===1?'':'s')+', '+((out.places&&out.places.stops||[]).length)+' saved stop'+((out.places&&out.places.stops||[]).length===1?'':'s')+' and your settings.',true);
      }catch(e){show('Could not make the backup: '+String(e&&(e.detail||e.message)||e),false)}
      dl.disabled=false;
    };
    rsb.onclick=()=>fi.click();
    fi.onchange=async()=>{
      const f=fi.files[0];fi.value='';if(!f)return;
      let j;try{j=JSON.parse(await f.text())}catch(e){show('That file is not a backup: it could not be read.',false);return}
      if(!j||j.app!==BK||j.v!==1||!Array.isArray(j.commutes)||!Array.isArray(j.favs)){show('That file is not a Bus tracker backup (or is from a newer version).',false);return}
      const nj=((j.journeys||{}).items||[]).length;
      confirmBox('Restore this backup?','Made '+String(j.at||'').slice(0,16).replace('T',' ')+'. It replaces what is on the server now: '+j.commutes.length+' daily alert'+(j.commutes.length===1?'':'s')+', '+nj+' saved journey'+(nj===1?'':'s')+', '+j.favs.length+' favourite'+(j.favs.length===1?'':'s')+', your places and the alert settings. Alerts already set for today are kept. Gotify and ntfy details are not touched.',[],'Restore',async()=>{
        show('Restoring…',true);
        try{
          await api('PUT','/favs',j.favs);await api('PUT','/places',j.places||{});await api('PUT','/journeys',j.journeys||{});
          const cur=await api('GET','/state');for(const c of (cur.commutes||[]))await api('DELETE','/commutes/'+encodeURIComponent(c.id));
          let made=0;const hm=t=>String(Math.floor(t/3600)).padStart(2,'0')+':'+String(Math.floor(t%3600/60)).padStart(2,'0');
          for(const c of j.commutes){
            const body={name:c.name,stop:c.stop,to:c.to||'',mode:c.mode||'depart',route:c.route||'',days:c.days,time:hm(c.time)};
            if(c.weeks){body.weeks=c.weeks;body.anchor=c.anchor}if(c.jid)body.jid=c.jid;if(c.lead)body.lead=c.lead;if(c.walk!=null)body.walk=c.walk;if(c.follow)body.follow=true;
            const r=await api('POST','/commutes',body);made++;
            if(c.on===false){const all=r.commutes||[];const nw=all[all.length-1];if(nw)await api('POST','/commutes/'+encodeURIComponent(nw.id)+'/toggle',{})}
          }
          const S=j.settings||{};const post={};
          if(S.send)post.send=S.send;if(S.mode)post.mode=S.mode;if(S.alerts)post.alerts=S.alerts;if(S.quiet)post.quiet=S.quiet;if(S.logs)post.logs={keep:S.logs};
          if(Object.keys(post).length)await api('POST','/settings',post);
          show('Restored: '+made+' daily alert'+(made===1?'':'s')+', '+nj+' saved journey'+(nj===1?'':'s')+' and the settings. Reload the page to see everything.',true);toastMsg('Backup restored');
        }catch(e){show('Restore stopped part-way: '+String(e&&(e.detail||e.message)||e)+'. Nothing has been deleted from your backup file, so you can try again.',false)}
      });
    };
    bar.append(dl,rsb);card.append(b,sm,bar,fi,res);
    if(!isAdmin())return;
    const h=document.createElement('div');h.className='sth';h.textContent='Data health';d.append(h);
    const c2=document.createElement('div');c2.className='wncard';d.append(c2);
    const s2=document.createElement('small');s2.className='setnote';s2.style.display='block';s2.textContent='How old the timetable is, whether the server and the walking router answer, and when each daily alert last ran are on the Status page.';
    const sb=document.createElement('div');sb.className='setbar';const st=document.createElement('button');st.type='button';st.textContent='Open Status';st.onclick=()=>dep.openPage('status');sb.append(st);c2.append(s2,sb);
  }

  // Settings > Logs: what the server remembers, how much, and clearing it.
  async function drawLogsSettings(d){
    hero(d,'🗒','Logs','What the server did. Clear one, or choose how many entries to keep.','t-blue');scope(d,'srv','Kept on the server, so every device uses these.');
    if(!dep.API()){note(d,'Settings are kept on the server, which this page cannot reach right now.');return}
    let s;try{s=await api('GET','/settings')}catch(e){note(d,'Could not reach the server: '+String(e&&e.message||e));return}
    if(!s.logs){note(d,'The server is too old for this page: update and restart the server.');return}
    const post=async(body,msg)=>{try{s=await api('POST','/settings',{logs:body});toastMsg(msg)}catch(e){toastMsg('Could not save that: '+String(e&&(e.detail||e.message)||e))}drawSettingsPage()};
    const card=document.createElement('div');card.className='wncard';d.append(card);
    for(const l of s.logs){
      const blk=document.createElement('div');blk.className='setblk';const row=document.createElement('div');row.className='setrow';row.style.border='0';row.style.padding='0';
      const tx=document.createElement('div');const b=document.createElement('b');b.textContent=l.label;if(l.keep!==l.default){const c=document.createElement('span');c.className='setchg';c.textContent='CHANGED';b.append(c)}
      const sm=document.createElement('small');sm.textContent=l.count+' entr'+(l.count===1?'y':'ies')+' now';tx.append(b,sm);
      const cl=document.createElement('button');cl.type='button';cl.className='setclr';cl.textContent='Clear';cl.disabled=!l.count;cl.onclick=()=>confirmBox('Clear '+l.label+'?','This removes its '+l.count+' entr'+(l.count===1?'y':'ies')+' from the server. It cannot be undone.',[],'Clear',()=>post({clear:l.name},l.label+' cleared'));
      row.append(tx,cl);blk.append(row);
      const kl=document.createElement('small');kl.style.display='block';kl.style.marginTop='8px';kl.textContent='Keep the latest';blk.append(kl);
      const seg=document.createElement('div');seg.className='setseg';
      for(const n of l.opts){const bt=document.createElement('button');bt.type='button';bt.textContent=String(n);bt.className=(n===l.keep?'on':'')+(n===l.default?' def':'');bt.onclick=()=>{bt.disabled=true;post({keep:{[l.name]:n}},l.label+': keep '+n)};seg.append(bt)}
      const df=document.createElement('small');df.className='setnote';df.textContent='Default: '+l.default;blk.append(seg,df);card.append(blk);
    }
    const dirty=s.logs.some(l=>l.keep!==l.default);
    const wrap=document.createElement('div');wrap.style.textAlign='center';const rs=linkBtn(d,'Reset this page',()=>post({reset:true},'Logs reset to the defaults'));rs.disabled=!dirty;wrap.append(rs);d.append(wrap);
    const n=document.createElement('small');n.className='setnote';n.textContent='Recent problems on the Status page is separate: it has its own Clear problems button.';d.append(n);
  }
  async function drawNotifications(d){
    const API=dep.API();
    hero(d,'🔔','Notifications','Where alerts are sent.','t-blue');scope(d,'srv','Gotify, ntfy, Telegram, Pushover, email and how to send are kept on the server. Browser notifications are marked below.');
    if(!API){const n=document.createElement('div');n.className='jnote';n.textContent='Settings are kept on the server, which this page cannot reach right now.';d.append(n);return}
    const wait=document.createElement('div');wait.className='jnote';wait.textContent='Asking the server…';d.append(wait);
    let s;try{s=await api('GET','/settings')}catch(e){wait.textContent='Could not reach the server: '+String(e&&e.message||e)+(String(e&&e.message||e).includes('404')?'. It is too old for this page: update and restart the server.':'');return}
    wait.remove();
    const h=document.createElement('div');h.className='sth';h.textContent='Send alerts through';d.append(h);
    const card=document.createElement('div');card.className='wncard';d.append(card);
    const note=document.createElement('small');note.className='setnote';
    const upNote=()=>{note.textContent=['gotify','ntfy','telegram','pushover','email','push'].some(k=>s.send[k]&&s.set_up[k])?'Every route that is on sends each alert. Switch one off to see what the others do on their own. The test button on the Status page follows these switches.':'None is on, so alerts only reach this device as browser notifications, while the page is open, if you turn those on below.'};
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
      const clr=document.createElement('button');clr.type='button';clr.textContent='Use server defaults';clr.title='Forget what was typed here and go back to the server defaults';
      const show=(t,ok)=>{res.hidden=false;res.textContent=t;res.className='setres '+(ok?'stok':'stbad')};
      save.onclick=async()=>{
        const out={};for(const k in inputs){const {inp,f,start}=inputs[k];const v=inp.value.trim();if(f.secret?v:v!==start)out[f.k]=v}
        if(!Object.keys(out).length){show('Nothing changed.',true);return}
        save.disabled=true;
        try{const r=await api('POST','/settings',{conn:{[key]:out}});s=r;open[key]=true;toastMsg(name+' details saved');drawSettingsPage()}
        catch(e){show('Not saved: '+String(e&&(e.detail||e.message)||e),false);save.disabled=false}
      };
      test.onclick=async()=>{
        test.disabled=true;test.textContent='Sending…';show('Asking the server to send one…',true);
        try{const r=await api('POST','/notify/test',{channel:key});show((r.ok?'Accepted: ':'Failed: ')+r.detail+(r.ok?'. Look at your phone to see it arrive.':''),r.ok)}
        catch(e){show('Could not reach the server: '+String(e&&(e.detail||e.message)||e),false)}
        test.disabled=false;test.textContent='Send test';res.scrollIntoView({block:'nearest'});
      };
      clr.onclick=async()=>{
        clr.disabled=true;const out={};for(const f of fields)out[f.k]='';
        try{const r=await api('POST','/settings',{conn:{[key]:out}});s=r;open[key]=true;toastMsg('Using the server defaults');drawSettingsPage()}
        catch(e){show('Not changed: '+String(e&&(e.detail||e.message)||e),false);clr.disabled=false}
      };
      bar.append(save,test,clr);box.append(bar,res);wrap.append(tg,box);card.append(wrap);
    };
    mk('gotify','Gotify','Alerts go to your phone through the Gotify app.',[{k:'url',label:'Server address',ph:'https://gotify.example.com'},{k:'token',label:'App token',secret:true}]);
    mk('ntfy','ntfy','Alerts go to your phone through the ntfy app.',[{k:'url',label:'Server address',ph:'https://ntfy.example.com'},{k:'topic',label:'Topic',secret:true},{k:'token',label:'Access token (only if your server needs one)',secret:true}]);
    extraRows({card,api,toastMsg,open,redraw:()=>drawSettingsPage(),upNote,s:()=>s,set:v=>{s=v}});
    upNote();card.append(note);
    // How to send: only matters when both routes are on and set up. "both" is the old behaviour.
    const h3=document.createElement('div');h3.className='sth';h3.textContent='How to send';d.append(h3);
    const c3=document.createElement('div');c3.className='wncard';d.append(c3);
    const ready=!!s.mode_ready;
    const lab=document.createElement('b');lab.textContent='When more than one is on';
    const sub3=document.createElement('small');sub3.className='setnote';sub3.textContent='Pick one to try first. The others are used, one after another, only if the one before it cannot be reached.';
    const seg=document.createElement('div');seg.className='setseg';
    const RN={gotify:'Gotify',ntfy:'ntfy',telegram:'Telegram',pushover:'Pushover',email:'Email',push:'Web push'};
    for(const [v,t] of [['all','All at once'],...(s.routes_ready||['gotify','ntfy']).map(r=>[r,RN[r]+' first'])]){
      const b=document.createElement('button');b.type='button';b.textContent=t;b.disabled=!ready;b.className=((s.mode==='both'?'all':s.mode)===v?'on':'')+(v==='all'?' def':'');
      b.onclick=async()=>{b.disabled=true;try{const r=await api('POST','/settings',{mode:v==='all'?'both':v});s=r;toastMsg('How to send: '+t)}catch(e){toastMsg('Could not save that: '+String(e&&(e.detail||e.message)||e))}drawSettingsPage()};
      seg.append(b);
    }
    const dn=document.createElement('small');dn.className='setnote';dn.textContent=ready?'Default: All at once. With a first choice, the others only send if the one before them fails. The server cannot tell if your phone then hid the alert.':'Needs two or more routes switched on and set up. Until then every alert goes through whichever is on.';
    c3.append(lab,sub3,seg,dn);
    // Browser notifications belong to this phone or browser, not to the server, so they get a card of their own.
    if('Notification' in window){
      const h2=document.createElement('div');h2.className='sth';h2.textContent='Browser notifications';d.append(h2);scope(d,'dev','Not shared: each device has its own.');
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
  drawSettingsPage.open=n=>{sub=n};   // open a settings page directly (the avatar menu uses it for My account)
  drawSettingsPage.sub=()=>sub;   // the header Back pill asks: is a sub-page showing?
  drawSettingsPage.up=()=>{if(!sub)return false;goto('');return true};   // Back from a sub-page goes up to the hub
  drawSettingsPage.reset=()=>{sub=''};   // opening Settings from the menu always starts at the hub
  return drawSettingsPage;
}
