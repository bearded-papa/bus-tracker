// The Alerts page (🔔): alerts that are set, the browser-notification row, Daily alerts and the disruptions panel. Moved out of js/alerts.js as the
// third ES module of the split (step 3), wired like weather.js, status.js and betanotes.js. The alert timers and polling stay in js/alerts.js;
// everything this file needs is passed in once (see initAlerts in index.html) and values that change are read when the page is drawn.
export function initAlerts(dep){
  const {alertCount,api,bnEnable,bnOn,bnPoll,drawChips,drawDisPage,hhmm,mkInfo,openPage,pbtn,pdesc,pempty,say,ukSecs,ukToday,updateWake}=dep;
  function bnRow(a){   // the browser notification switch moved to Settings: this row only says where it is
    const API=dep.API();
    if(!API||!('Notification' in window))return;
    const r=document.createElement('div');r.className='arow';const t=document.createElement('span');
    t.textContent=Notification.permission==='denied'?'Notifications are blocked for this site':bnOn()?'Browser notifications are on for this device':'Browser notifications are off for this device';
    const b=document.createElement('button');b.textContent='Settings';b.onclick=()=>openPage('settings');r.append(t,b);a.append(r);
  }
  // The Alerts panel: everything that is set, with its latest time, a cancel button and a test.
  function drawAlerts(){
    const API=dep.API(),srv=dep.srv(),status=dep.status(),watches=dep.watches();
    const a=document.getElementById('alerts');drawChips.n!==alertCount()&&(drawChips.n=alertCount(),drawChips());
    if(a.hidden)return;
    a.innerHTML='';
    if(dep.disOnly()){dep.hero(a,'🚧','Disruptions','Diversions and road works reported by the bus operators and councils.','t-amber');a.lastChild.classList.add('phero');dep.alertTabs(a);if(API){const ds=document.createElement('div');ds.className='dissec';ds.id='dissec';a.append(ds);drawDisPage(ds)}else pempty(a,'🚧','Needs the server','Disruptions come from the server.');return}
    dep.hero(a,'🔔','Alerts','Messages about your buses, and daily alerts.','t-amber');a.lastChild.classList.add('phero');dep.alertTabs(a);
    const items=API?srv.alerts.map(x=>({label:x.off?'🚏 '+x.label:x.lead?'🚶 Leave alert: '+x.label:x.label,future:x.date>ukToday(),leave:x.lead&&x.eta!=null?Math.max(0,Math.round((x.eta-x.lead)/60)):null,sched:x.leave!=null&&x.eta!=null?(()=>{const n=ukSecs(new Date()),due=n+x.eta;return{at:Math.min(due-x.lead,x.leave),late:due-(x.walk||0)-60,due}})():null,eta:x.eta,ok:x.ok,cancel:async()=>{try{const res=await api('DELETE','/alerts/'+x.id);srv.alerts=res.alerts}catch(e){status.textContent=e.message}drawAlerts()}})):[...watches].map(([k,w])=>({label:w.label,eta:w.eta,ok:w.ok,cancel:()=>{watches.delete(k);drawAlerts();updateWake()}}));
    {const r=document.createElement('div');r.className='pscope';const b=document.createElement('span');b.className='bdg srv';b.textContent='All devices';const t=document.createElement('span');t.textContent='Alerts and daily alerts are kept on the server. Browser notifications are set per device, in Settings.';r.append(b,t);a.append(r)}
    pdesc(a,'A message about 3 minutes before your bus reaches a stop (for a Leave alert, in time to walk to it plus a few minutes to set off; for a Get off alert, before the stop where you leave the bus), daily alerts made from your saved repeats, and any disruptions on your routes.');
    bnRow(a);
    const h=document.createElement('div');h.className='phead2';
    h.textContent=items.length?`${items.length} alert${items.length>1?'s':''} set${API?(srv.notify?'. Sent to your phone through Gotify, even with this page closed.':bnOn()?'. Shown as a notification on this device while the page is open.':'. Turn on browser notifications below, or set up Gotify on the server.'):''}`:'No alerts set yet. Open a stop, then tap 🔔 beside a bus.';
    if(items.length)a.append(h);else pempty(a,'🔔','No alerts yet','Open a stop on the map, then tap 🔔 beside a bus to get a message when it is nearly there.');
    for(const it of items){
      const r=document.createElement('div');r.className='arow';
      const t=document.createElement('span');
      t.textContent=it.label+' · '+(it.future?'waiting for tomorrow':it.eta==null?'checking…':it.sched?`alert at ${hhmm(it.sched.at)}, latest set-off ${hhmm(it.sched.late)}, bus due ${hhmm(it.sched.due)}`+(it.ok?' (live)':' (scheduled)'):(it.leave!=null?(it.leave<1?'time to leave now':'tell you in '+it.leave+' min')+' · bus ':'')+(it.eta<45?'due':Math.max(0,Math.round(it.eta/60))+' min')+(it.ok?' (live)':' (scheduled)'));
      const x=document.createElement('button');x.className='jdel';x.textContent='Cancel';x.onclick=it.cancel;
      r.append(t,x);a.append(r);
    }
    if(API)drawCommutes(a);
    if(API){const ds=document.createElement('div');ds.className='dissec';ds.id='dissec';a.append(ds);drawDisPage(ds)}
  }
  function setOffNote(c){
    const RDY=dep.ready(),TT=dep.TT();
    const walk=dep.ruleWalk(c),wm=Math.round(walk/60);
    let t=`Looks from ${hhmm(c.time-900)} for a bus you can reach (${wm} min walk + ${RDY/60} min to get ready). Sent by ${hhmm(c.time)} at the latest.`;
    try{
      const si=TT&&TT.stops.findIndex(x=>String(x[0])===String(c.stop));
      if(TT&&si>=0&&TT.date===ukToday()){
        const want=new Set(String(c.route||'').toLowerCase().split(/[ ,]+/).filter(Boolean));let best=null;
        for(const tr of TT.trips){
          if(want.size&&!want.has(String(tr[0]).toLowerCase()))continue;
          const j=tr[5].indexOf(si);if(j<0)continue;
          const ts=tr[6][j];if(ts>=c.time+walk-60&&(!best||ts<best.ts))best={ts,r:tr[0]};
        }
        if(best)t+=` Expected today: alert about ${hhmm(Math.min(best.ts-(walk+RDY),c.time))} for the ${hhmm(best.ts)} ${best.r}, latest set-off ${hhmm(best.ts-walk-60)}.`;
      }
    }catch(e){logErr('alert note',e&&e.message||e)}
    return t;
  }
  function drawCommutes(a){
    const srv=dep.srv(),TT=dep.TT(),RDY=dep.ready(),DAYN=dep.DAYN();
    const h=document.createElement('div');h.className='phead2';h.style.marginTop='14px';
    h.textContent='Daily alerts';{const [ib,ibox]=mkInfo('A daily alert is made from a saved repeat. Each day it is switched on, the server picks the first suitable bus and sends you a notification. Pause switches it off for a while; Delete removes it.','alerts');h.append(ib);a.append(h,ibox)}
    const hs=document.createElement('div');hs.className='pintro';hs.style.marginTop='-2px';hs.textContent=(srv.commutes||[]).length?'Set up from a saved repeat. Each one makes an alert for the first bus after (or before) the time you chose.':'No daily alerts yet. Save a journey as a Repeat (Plan, then Save), then open Saved > Repeats and tap Set alerts for this journey. The server sets the alert up for you on the days you pick.';a.append(hs);
    for(const c of srv.commutes||[]){
      const r=document.createElement('div');r.className='arow crow';
      const t=document.createElement('span'),fs=id=>TT&&TT.stops.find(x=>String(x[0])===String(id));
      const sn=fs(c.stop),tn=c.to&&fs(c.to);
      const today=(new Date(ukToday()+'T12:00:00').getDay()+6)%7;
      const st=c.on===false?'Paused':(ruleRuns(c,ukToday())?(c.mode==='arrive'?`Starts looking for a bus at ${hhmm(c.time-5400)}`:c.lead?setOffNote(c):`Looks for a bus from ${hhmm(c.time)}. Tells you 3 min before it.`):'');
      const dd=c.days.length===7?'Every day':c.days.map(d=>DAYN[d]).join(' ');
      const l1=document.createElement('b');l1.textContent=c.name;
      const sorted=c.days.slice().sort((x,y)=>x-y),run=sorted.length>=3&&sorted.every((d,k)=>k===0||d===sorted[k-1]+1);
      const ddt=c.weeks?weeksText(c):c.days.length===7?'Every day':run?DAYN[sorted[0]]+'–'+DAYN[sorted[sorted.length-1]]:dd;
      const l2=document.createElement('div');l2.className='crow2';l2.textContent=`${ddt} · ${c.mode==='arrive'?'arrive by':c.lead?'ready to leave at':'leave at'} ${hhmm(c.time)}`;
      const l2b=document.createElement('div');l2b.className='crow2';l2b.textContent=`${sn?sn[3]+(c.to&&tn?' → '+tn[3]:''):''}${c.route?(sn?' · ':'')+'route '+c.route:''}`;
      const l2c=document.createElement('div');l2c.className='crow2';
      let ibox2=null;
      if(c.lead){const wk=Math.round(dep.ruleWalk(c)/60);l2c.textContent=`🚶 Set-off alert · ${wk} min walk + ${RDY/60} min`;const [ib,bx]=mkInfo(`A set-off alert tells you when to leave to reach ${sn?sn[3]:'the stop'} in time. It allows ${wk} min to walk there plus ${RDY/60} min to get ready.`,'alerts');l2c.append(ib);ibox2=bx}
      else l2c.textContent='🔔 Time alert · 3 min before the bus arrives';
      t.append(l1,l2);if(l2b.textContent)t.append(l2b);t.append(l2c);if(ibox2)t.append(ibox2);
      if(st){const l3=document.createElement('div');l3.className='crow3';l3.textContent=st;t.append(l3)}
      const tg=document.createElement('button');tg.textContent=c.on===false?'Resume':'Pause';
      tg.onclick=async()=>{try{const res=await api('POST','/commutes/'+c.id+'/toggle');srv.commutes=res.commutes}catch(e){say(e.message)}drawAlerts()};
      const x=document.createElement('button');x.className='jdel';x.textContent='Delete';
      x.onclick=async()=>{try{const res=await api('DELETE','/commutes/'+c.id);srv.commutes=res.commutes}catch(e){say(e.message)}drawAlerts()};
      const bb=document.createElement('div');bb.className='cbtns';bb.append(tg,x);
      r.append(t,bb);a.append(r);
    }
    pbtn(a,'🔁 Set up daily alerts from a saved repeat ›',()=>openPage('saved'),'jtool');
  }
  return drawAlerts;
}
