/* A slim strip under the title bar when the timetable for today is a special one (bank holiday, or many services changed),
   so a bus that is missing does not look like a bug. The build writes "special" ({name, note}) into each day's timetable, and
   /api/timetable/days lists it, so the 20 MB timetable does not have to be loaded. Hidden per day with the x. */
(function(){
  let shown='';
  function today(){try{return typeof ukToday==='function'?ukToday():new Date().toLocaleDateString('en-CA',{timeZone:'Europe/London'})}catch(e){return''}}
  let sp=null,got=0;
  async function load(){
    try{
      const r=await api('GET','/timetable/days',undefined,true),day=today();
      const d=(r.days||[]).find(x=>x.date===day);
      sp=d&&d.special?{date:day,name:d.special.name,note:d.special.note}:null;got=Date.now();
    }catch(e){}
  }
  function tick(){
    try{
      const day=today(),old=document.getElementById('spday');
      if(!sp||sp.date!==day){if(old)old.remove();shown='';return}
      const key=sp.date+'|'+sp.name;
      if(old&&shown===key)return;
      if(old)old.remove();
      let gone='';try{gone=localStorage.getItem('bt-special-off')||''}catch(e){}
      if(gone===key)return;
      shown=key;
      const bar=document.createElement('div');bar.id='spday';bar.setAttribute('role','status');
      const b=document.createElement('b');b.textContent=sp.name+': ';
      const t=document.createElement('span');t.textContent=sp.note||'special timetable';
      const x=document.createElement('button');x.type='button';x.textContent='✕';x.setAttribute('aria-label','Hide this notice for today');
      x.onclick=()=>{try{localStorage.setItem('bt-special-off',key)}catch(e){}bar.remove()};
      const span=document.createElement('span');span.style.flex='1';span.append(b,t);
      bar.append('📅 ',span,x);document.body.append(bar);
    }catch(e){}
  }
  async function cycle(){if(!document.hidden&&(!got||Date.now()-got>1800000))await load();tick()}
  setInterval(cycle,60000);setTimeout(cycle,3000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)cycle()});
})();
