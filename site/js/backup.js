/* Backup file and the monthly reminder. btBackupDownload() makes and downloads the file (the same one Settings > Data and backup offers) and
   remembers the day. Once a month, if the last backup (or the first time this app was used) is 30 or more days ago, a small notice offers
   "Back up now" or "Later" (Later waits until the 1st of next month). The day of the last backup is a synced setting, so backing up on one device
   quiets the others. The file never holds notification details, tokens or topics. */
(function(){
  const LAST='bt-backup-last',SNZ='bt-backup-snooze',FIRST='bt-backup-first';
  const get=k=>{try{return localStorage.getItem(k)||''}catch(e){return''}};
  const put=k=>v=>{try{localStorage.setItem(k,v)}catch(e){}};
  const today=()=>{try{return ukToday()}catch(e){return new Date().toLocaleDateString('en-CA',{timeZone:'Europe/London'})}};
  const days=(a,b)=>Math.round((Date.parse(b+'T12:00:00Z')-Date.parse(a+'T12:00:00Z'))/864e5);
  const push=()=>{try{if(typeof prefsPush==='function')prefsPush()}catch(e){}};
  window.btBackupDownload=async function(){
    const [st,se]=await Promise.all([api('GET','/state'),api('GET','/settings')]);
    const out={app:'bus-tracker-backup',v:1,at:new Date().toISOString(),favs:st.favs||[],places:st.places||{},journeys:st.journeys||{},commutes:st.commutes||[],
      settings:{send:se.send,mode:se.mode,alerts:se.alerts,quiet:se.quiet,logs:Object.fromEntries((se.logs||[]).map(l=>[l.name,l.keep]))}};
    const url=URL.createObjectURL(new Blob([JSON.stringify(out,null,1)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='bus-tracker-backup-'+new Date().toISOString().slice(0,10)+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),4000);
    put(LAST)(today());put(SNZ)('');push();
    const bar=document.getElementById('bkrem');if(bar)bar.remove();
    return out;
  };
  // Pure: is a reminder due? last, first, snooze and now are YYYY-MM-DD ('' when not set).
  window.btBackupDue=function(last,first,snooze,now){
    const base=last||first;if(!base)return false;
    if(snooze&&now<snooze)return false;
    return days(base,now)>=30;
  };
  const nextMonth=d=>{const y=+d.slice(0,4),m=+d.slice(5,7);return m===12?(y+1)+'-01-01':y+'-'+String(m+1).padStart(2,'0')+'-01'};
  function show(){
    if(document.getElementById('bkrem'))return;
    const bar=document.createElement('div');bar.id='bkrem';bar.setAttribute('role','status');
    const t=document.createElement('span');t.textContent='It is a while since your last backup. Save one now?';t.style.flex='1';
    const go=document.createElement('button'),later=document.createElement('button');go.type=later.type='button';
    go.textContent='Back up now';later.textContent='Later';go.className='bkgo';
    go.onclick=async()=>{go.disabled=true;try{await window.btBackupDownload();if(typeof toastMsg==='function')toastMsg('Backup saved to your downloads')}catch(e){go.disabled=false;try{logErr('backup reminder',e&&e.message||e)}catch(_){}}};
    later.onclick=()=>{put(SNZ)(nextMonth(today()));push();bar.remove()};
    bar.append(t,go,later);document.body.append(bar);
  }
  function tick(){
    try{
      if(document.hidden||window.DEMO||typeof API==='undefined'||!API||typeof srv==='undefined'||!srv.me)return;
      let first=get(FIRST);if(!first){first=today();put(FIRST)(first)}
      if(window.btBackupDue(get(LAST),first,get(SNZ),today()))show();
    }catch(e){}
  }
  setTimeout(tick,20000);setInterval(tick,3600000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)setTimeout(tick,3000)});
})();
