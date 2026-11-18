// The Settings page (⚙️), reached from the More menu. The settings live on the Pi (GET and POST /api/settings), so every device sees the same ones.
// Wired like status.js: everything it needs from the rest of the page is passed in once (see initSettings in index.html).
export function initSettings(dep){
  const {api,hero,toastMsg}=dep;
  async function drawSettingsPage(){
    const API=dep.API(),d=document.getElementById('psettings');d.innerHTML='';
    hero(d,'⚙️','Settings','Choices that apply to every device. They are kept on the Pi.','t-purple');
    if(!API){const n=document.createElement('div');n.className='jnote';n.textContent='Settings are kept on the Pi, which this page cannot reach right now.';d.append(n);return}
    const wait=document.createElement('div');wait.className='jnote';wait.textContent='Asking the Pi…';d.append(wait);
    let s;try{s=await api('GET','/settings')}catch(e){wait.textContent='Could not ask the Pi: '+String(e&&e.message||e)+(String(e&&e.message||e).includes('404')?'. It is too old for this page: redeploy bus-tracker-api.':'');return}
    wait.remove();
    const h=document.createElement('div');h.className='sth';h.textContent='Send alerts through';d.append(h);
    const card=document.createElement('div');card.className='wncard';d.append(card);
    const note=document.createElement('small');note.className='setnote';
    const upNote=()=>{note.textContent=s.send.gotify||s.send.ntfy?'Switch one off to see what the other does on its own. The test button on the Status page follows these switches.':'Both are off, so alerts only appear in this page when it is open.'};
    const mk=(key,name,text)=>{
      const on=!!s.set_up[key],row=document.createElement('div');row.className='setrow';
      const tx=document.createElement('div');const b=document.createElement('b');b.textContent=name;const sm=document.createElement('small');sm.textContent=on?text:'Not set up on the Pi, so there is nothing to switch.';tx.append(b,sm);
      const sw=document.createElement('button');sw.type='button';sw.className='swt';sw.setAttribute('role','switch');sw.setAttribute('aria-label',name);sw.disabled=!on;
      const paint=()=>{sw.setAttribute('aria-checked',String(!!s.send[key]));sw.classList.toggle('on',!!s.send[key])};paint();
      sw.onclick=async()=>{
        const want=!s.send[key];sw.disabled=true;
        try{const r=await api('POST','/settings',{send:{[key]:want}});s.send=r.send;s.set_up=r.set_up;toastMsg(name+(s.send[key]?' is on':' is off'))}
        catch(e){toastMsg('Could not save that: '+String(e&&e.message||e))}
        sw.disabled=false;paint();upNote();
      };
      row.append(tx,sw);card.append(row);
    };
    mk('gotify','Gotify','Alerts go to your phone through the Gotify app.');
    mk('ntfy','ntfy','Alerts go to your phone through the ntfy app.');
    upNote();card.append(note);
  }
  return drawSettingsPage;
}
