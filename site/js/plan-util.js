// Small date and constant helpers for the planner (stage 1 of splitting planner.js). Classic script: loaded before planner.js, defines globals only.
// Nothing here reads page state apart from ukDay (routes.js) and localStorage, and everything is called after load.
function dayDiff(a,b){return Math.round((Date.parse(a+'T00:00:00Z')-Date.parse(b+'T00:00:00Z'))/864e5)}
function ukToday(){return ukDay(new Date())}
function ukTomorrow(){return ukDay(new Date(Date.now()+864e5))}
function dayWord(d){return new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'short',timeZone:'UTC'})}
function dayKind(d){const w=new Date(d+'T12:00:00Z').getUTCDay();return w===0?'Sunday':w===6?'Saturday':'weekday'}
function savedStart(){try{const v=localStorage.getItem('jstart');return v||null}catch(e){return null}}
const POSTCODE_RE=/^[a-z]{1,2}\d[a-z\d]?(\s*\d[a-z]{0,2})?$/i;
const MILE=1609;
// The next bus a daily alert would use today, as the server picks it (same rules as _commute_find in server.py): boards at any stop of the start's
// place (same name within 400 m), and unless the alert follows a first bus (journey with a change) must reach a stop of the destination's place.
// c = {stop, to, route, follow, time}; walk in seconds; now in seconds past midnight. Returns {ts, r, arr} or null.
function nextBusFor(TT,c,walk,now){
  const idx=code=>TT.stops.findIndex(x=>String(x[0])===String(code));
  const dm=(a,b,p,q)=>{const r=x=>x*Math.PI/180,x=r(p-a),y=r(q-b),h=Math.sin(x/2)**2+Math.cos(r(a))*Math.cos(r(p))*Math.sin(y/2)**2;return 12742000*Math.asin(Math.sqrt(h))};
  const place=i=>{const s=TT.stops[i],o=new Set([i]);TT.stops.forEach((x,k)=>{if(x[3]===s[3]&&dm(s[1],s[2],x[1],x[2])<400)o.add(k)});return o};
  const si=idx(c.stop);if(si<0)return null;
  const ti=c.to&&!c.follow?idx(c.to):-1;if(c.to&&!c.follow&&ti<0)return null;
  const sset=place(si),tset=ti>=0?place(ti):null;
  const want=new Set(String(c.route||'').toLowerCase().split(/[ ,]+/).filter(Boolean));
  let best=null;
  for(const tr of TT.trips){
    if(want.size&&!want.has(String(tr[0]).toLowerCase()))continue;
    const j=tr[5].findIndex(x=>sset.has(x));if(j<0)continue;
    let arr=null;
    if(tset){const k=tr[5].findIndex((x,q)=>q>j&&tset.has(x));if(k<0)continue;arr=tr[6][k]}
    const ts=tr[6][j];
    if(Math.max(c.time,now)+walk-60<=ts&&ts<=c.time+walk+45*60&&(!best||ts<best.ts))best={ts,r:tr[0],arr};
  }
  return best;
}
// Pinned stop card: which stop to show. cands are {key,route,end:'out'|'back',lat,lon,when} (when = seconds after midnight the trip is usually made, or null);
// 'out' is the saved start, 'back' the saved end. me is {lat,lon} or null, dist(lat1,lon1,lat2,lon2) metres. Returns {c,why} or null.
// A regular trip's stops only count inside its window: the start from PIN_BEFORE before to PIN_AFTER after the usual leaving time, the end from then until PIN_BACK later (the way home).
// Trips with no usual time always count. Located and near a counted stop (700 m): that stop. Located but not: {c:null,why:'nearest'} (the page shows the nearest stop, or nothing over 550 m).
// No location: the counted trip's stop by time of day, or null.
const PIN_BEFORE=5400,PIN_AFTER=1800,PIN_BACK=14400,PIN_ARRIVE=7200;   // an arrive-by trip (when = the arrival time) shows its start up to 2 h before arriving
function pinPick(cands,me,nowS,dist){
  if(!cands||!cands.length)return me?{c:null,why:'nearest'}:null;
  const ok=cands.filter(c=>{if(c.when==null)return true;const s=((nowS-c.when)%86400+86400)%86400,since=s>43200?s-86400:s;return c.end==='out'?(since>=-(c.arrive?PIN_ARRIVE:PIN_BEFORE)&&since<=(c.arrive?0:PIN_AFTER)):(since>PIN_AFTER&&since<=PIN_BACK)});
  if(me){let best=null;for(const c of ok){const d=dist(me.lat,me.lon,c.lat,c.lon);if(d<=700&&(!best||d<best.d))best={c,d}}return best?{c:best.c,why:'near'}:{c:null,why:'nearest'}}
  if(!ok.length)return null;
  const c=ok.find(x=>x.when!=null&&x.end==='out')||ok.find(x=>x.when!=null)||ok[0];
  return{c,why:c.when==null?'usual':c.end==='back'?'back':'time'};
}
// Last bus: where a one-off "leave by" stands. 'wait' until the warning time (leave minus lead), 'warn' from then until 10 minutes after the leave time, then 'gone'.
function lbWarnState(leaveMs,nowMs,leadMs){return nowMs>leaveMs+600000?'gone':nowMs>=leaveMs-leadMs?'warn':'wait'}
// Pause all alerts: which button a running pause belongs to, worked out from the end time the server keeps (seconds, or -1 until you resume).
// Midnight within a day is Rest of today; any other time is Until a time, with that UK clock time.
function pauseKind(until,nowMs){
  if(until===-1)return{kind:'forever'};
  const t=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Europe/London'}).format(new Date(until*1000));
  return t==='00:00'&&until*1000-nowMs<=90000000?{kind:'today'}:{kind:'at',time:t};
}
