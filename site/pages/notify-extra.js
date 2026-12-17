// Notifications page: the Telegram, Pushover and email rows (the server sends them through Apprise, see deploy/api/providers.py).
// Each row shows one line and a switch; tapping "Set up" opens the steps and fields for that route only.
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e};
const link=(href,text)=>{const a=el('a','',text);a.href=href;a.target='_blank';a.rel='noopener noreferrer';return a};
const steps=(items)=>{const ol=el('ol','setsteps');for(const it of items){const li=el('li');if(typeof it==='string')li.textContent=it;else li.append(...it);ol.append(li)}return ol};
const code=t=>el('code','',t);

// What the person does first (telegram / pushover / email), and what the server owner sets once.
const OWNER={
  telegram:[['In Telegram open ',link('https://t.me/BotFather','@BotFather'),' and send /newbot. Follow its questions.'],'Copy the token it gives you (numbers, a colon, then letters).',['Paste it in Settings, Keys, under Telegram bot, and press Save. (Or set the variable ',code('TELEGRAM_BOT_TOKEN'),' on the API container and redeploy.)']],
  pushover:[['Sign in at ',link('https://pushover.net/apps/build','pushover.net'),' and create an application (any name).'],'Copy its API token.',['Paste it in Settings, Keys, under Pushover app token, and press Save. (Or set ',code('PUSHOVER_APP_TOKEN'),' on the API container and redeploy.)']],
  email:[['Pick a mail account that can send mail. For Gmail make an ',link('https://myaccount.google.com/apppasswords','app password'),'.'],['Fill in the Email box in Settings, Keys: mail server, port (587, or 465 for SSL), user name, password and from address. Press Test on any of them to check the login.'],'Nothing else to do: it works straight away.']
};
const NAMES={telegram:'Telegram',pushover:'Pushover',email:'Email'};
const BLURB={telegram:'Alerts arrive in a Telegram chat with the bot.',pushover:'Alerts go to your phone through the Pushover app.',email:'Alerts are emailed to you.'};

export function extraRows(o){
  const {card,api,toastMsg,open,redraw,upNote}=o;
  const getS=()=>o.s(),setS=v=>o.set(v);   // o.s()/o.set(): the page's current settings object (replaced whenever the server answers with a new one)
  const errText=e=>String(e&&(e.detail||e.message)||e);
  for(const key of ['telegram','pushover','email']){
    const s=getS(),x=s.extra[key],name=NAMES[key];
    if(!x.available&&!x.set_up)continue;   // not set up on this server: hidden for everyone, admin included (the admin sets them up in Settings, Keys)
    const wrap=el('div','setgrp'),row=el('div','setrow'),tx=el('div');
    const say=x.set_up?(key==='telegram'?'Connected'+(x.as?' as '+x.as:'')+'.':key==='pushover'?'Your key is saved.':'Alerts go to '+x.to+'.'):x.available?'Not connected yet.':x.admin?'Needs setting up on the server first.':'Not available yet. Ask whoever runs this site.';
    tx.append(el('b','',name),el('small','',say));
    const sw=el('button','swt');sw.type='button';sw.setAttribute('role','switch');sw.setAttribute('aria-label',name);sw.disabled=!x.set_up;
    const paint=()=>{const on=!!getS().send[key]&&!!getS().set_up[key];sw.setAttribute('aria-checked',String(on));sw.classList.toggle('on',on)};paint();
    sw.onclick=async()=>{
      const want=!getS().send[key];sw.disabled=true;
      try{const r=await api('POST','/settings',{send:{[key]:want}});const c=getS();c.send=r.send;c.set_up=r.set_up;toastMsg(name+(c.send[key]?' is on':' is off'))}
      catch(e){toastMsg('Could not save that: '+errText(e))}
      sw.disabled=false;paint();upNote();
    };
    row.append(tx,sw);wrap.append(row);
    const tg=el('button','settg');tg.type='button';const box=el('div','setbox');box.hidden=!open[key];
    const label=()=>{tg.textContent=(box.hidden?'▸ ':'▾ ')+(x.set_up?'Details':'Set up')};label();
    tg.onclick=()=>{box.hidden=!box.hidden;open[key]=!box.hidden;label()};
    const res=el('div','setres');res.hidden=true;
    const show=(t,ok)=>{res.hidden=false;res.textContent=t;res.className='setres '+(ok?'stok':'stbad')};
    const bar=el('div','setbar');
    const btn=(text,fn,main)=>{const b=el('button',main?'jmain':'',text);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){show(errText(e),false)}b.disabled=false};return b};
    const testBtn=()=>btn('Send test',async()=>{show('Asking the server to send one…',true);const r=await api('POST','/notify/test',{channel:key});show((r.ok?'Accepted: ':'Failed: ')+r.detail+(r.ok?'. Look at your '+(key==='email'?'inbox':'phone')+' to see it arrive.':''),r.ok);res.scrollIntoView({block:'nearest'})});
    const forgetBtn=text=>btn(text,async()=>{setS(await api('POST','/notify/forget',{channel:key}));toastMsg(name+' removed');open[key]=true;redraw()});
    if(!x.available){
      if(x.admin){box.append(el('small','setnote','You run this server, so this one is yours to set up once. Then everyone can connect their own '+name+'.'),steps(OWNER[key]))}
      else box.append(el('small','setnote',name+' has not been set up on this server. Ask whoever runs it.'));
    }else if(key==='telegram'){
      if(x.set_up){box.append(el('small','setnote','Alerts are sent to your chat with the bot'+(x.as?', as '+x.as:'')+'.'));bar.append(testBtn(),forgetBtn('Disconnect'))}
      else{
        const wait=el('small','setnote');wait.hidden=true;
        box.append(steps(['Tap Open Telegram below. It opens the bot.','In Telegram press Start.','Come back here. This page says Connected.']));
        const go=btn('Open Telegram',async()=>{
          const r=await api('POST','/notify/telegram/link',{});
          window.open(r.link,'_blank','noopener');wait.hidden=false;wait.textContent='Waiting for you to press Start in Telegram… (the link works for '+Math.round(r.secs/60)+' minutes)';
          const end=Date.now()+r.secs*1000;
          const poll=async()=>{
            if(!document.body.contains(wait))return;
            if(Date.now()>end){wait.textContent='The link ran out. Tap Open Telegram again.';return}
            try{const c=await api('GET','/settings');if(c.set_up.telegram){setS(c);toastMsg('Telegram connected');open[key]=true;redraw();return}}catch(e){}
            setTimeout(poll,3000);
          };
          setTimeout(poll,3000);
        },true);
        bar.append(go);box.append(wait);
      }
    }else if(key==='pushover'){
      if(x.set_up)box.append(el('small','setnote','Your Pushover user key is saved on the server and is never shown again.'));
      else box.append(steps([['Install the Pushover app on your phone (',link('https://pushover.net/clients','pushover.net/clients'),').'],'Open the app (or pushover.net signed in). Your User Key is on the front page.','Paste it below and press Save.']));
      const lab=el('label','setf');lab.append(el('span','',x.set_up?'Change your user key':'Your user key'));
      const inp=el('input');inp.type='password';inp.autocomplete='off';inp.spellcheck=false;inp.autocapitalize='off';inp.placeholder=x.set_up?'Set. Type a new one to change it':'30 letters and numbers';lab.append(inp);box.append(lab);
      bar.append(btn('Save',async()=>{const v=inp.value.trim();if(!v){show('Paste your user key first.',false);return}setS(await api('POST','/notify/pushover',{user:v}));toastMsg('Pushover key saved');open[key]=true;redraw()},true));
      if(x.set_up)bar.append(testBtn(),forgetBtn('Remove'));
    }else{   // email: the address works only after the code mailed to it is typed back
      if(x.set_up){box.append(el('small','setnote','Alerts go to '+x.to+'.'));bar.append(testBtn(),forgetBtn('Remove'))}
      else{
        box.append(steps(['Type the address you want alerts sent to.','Press Send code. A 6-digit code is emailed to it.','Type the code here and press Confirm.']));
        const lab=el('label','setf');lab.append(el('span','','Email address'));const em=el('input');em.type='email';em.autocomplete='email';em.spellcheck=false;em.autocapitalize='off';em.value=x.pending||'';lab.append(em);box.append(lab);
        const lab2=el('label','setf');lab2.append(el('span','','Code from the email'));const cd=el('input');cd.inputMode='numeric';cd.autocomplete='one-time-code';cd.maxLength=6;cd.placeholder='123456';lab2.append(cd);box.append(lab2);
        bar.append(btn('Send code',async()=>{const v=em.value.trim();if(!v){show('Type your email address first.',false);return}await api('POST','/notify/email/begin',{email:v});show('Sent. Look in your inbox (and the junk folder) for the code.',true);cd.focus()}),
          btn('Confirm',async()=>{const v=cd.value.trim();if(!v){show('Type the code from the email first.',false);return}setS(await api('POST','/notify/email/verify',{code:v}));toastMsg('Email confirmed');open[key]=true;redraw()},true));
      }
    }
    box.append(bar,res);wrap.append(tg,box);card.append(wrap);
  }
}
