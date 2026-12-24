// The unlisted bus-record switch page (site/bus-record.html). The server checks the person is an admin; this page only shows what it is told.
(function(){
  const out=document.getElementById('out');
  const el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
  const SRC={env:'the BUS_RECORD variable on the API container',saved:'the choice saved from this page',existing:'this server already has a bus record, so it stays on',default:'nothing set yet, and this server has no bus record, so it is off'};
  async function call(method,body){
    const r=await fetch('api/history/switch',{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store'});
    let j={};try{j=await r.json()}catch(e){}
    if(!r.ok){const m=new Error(j.error||('Error '+r.status));m.status=r.status;throw m}
    return j;
  }
  function row(k,v){const r=el('div','row');r.append(el('span','mut',k),el('b',null,v));return r}
  function draw(s){
    out.replaceChildren();
    out.append(row('Chosen',s.on?'On':'Off'),row('Running now',s.running?'On':'Off'),row('Set by',SRC[s.source]||s.source));
    if(s.restart_needed)out.append(el('p','warn','The running server does not match yet. The change takes effect when the API container is restarted or recreated.'));
    if(s.env){out.append(el('p','mut','BUS_RECORD is set on the container, so this page cannot change it. Change it in your compose file.'));return}
    const b=el('button',s.on?'':'go',s.on?'Switch the bus record off':'Switch the bus record on');
    let armed=false;
    b.onclick=async()=>{
      if(s.on&&!armed){armed=true;b.textContent='Tap again to confirm (recording stops after the next restart; nothing saved is deleted)';setTimeout(()=>{armed=false;b.textContent='Switch the bus record off'},6000);return}
      b.disabled=true;try{draw(await call('POST',{on:!s.on}))}catch(e){b.disabled=false;out.append(el('p','err',e.message))}
    };
    out.append(el('p',null,''),b);
  }
  call('GET').then(draw).catch(e=>{out.replaceChildren(el('p','err',e.status===403||e.status===401?'Sign in to the app as an admin first, then open this page again.':e.message),el('p',null,''));});
})();
