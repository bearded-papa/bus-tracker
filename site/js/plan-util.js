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
// Pinned stop card: the partner of a stop, the one across the road. stops are [id,lat,lon,name,...]; bearing(i) is the direction of travel at stop i in degrees (or null); dist is metres.
// A partner has the same name (ignoring case and spaces), is within 150 m, and points the other way (at least 100 degrees round, both directions known), so two bays of a
// bus station, or two stops on the same side, are not paired. The nearest such stop wins; -1 when there is none.
function pinPartner(stops,si,bearing,dist){
  // The other side of the road: a stop that points the opposite way and is close. The two sides are often named differently
  // ("Longroyd Bridge" / "Longroyd Lane"), so the name only helps: the same name reaches further (200 m, 60 degrees apart),
  // a different name has to be within 100 m and clearly opposite (90 degrees). The nearest candidate wins, a same-named one by up to 40 m.
  const s=stops[si],nm=x=>String(x[3]||'').trim().toLowerCase().replace(/\s+/g,' '),b0=bearing(si);
  if(b0==null)return -1;
  let best=-1,bd=1e9;
  for(let i=0;i<stops.length;i++){
    if(i===si)continue;const t=stops[i],same=nm(t)===nm(s);
    const d=dist(s[1],s[2],t[1],t[2]);const sc=d-(same?40:0);if(d>(same?200:100)||sc>=bd)continue;   // the same name wins a near tie
    const b1=bearing(i);if(b1==null)continue;
    const df=Math.abs(((b0-b1)%360+540)%360-180);   // 0 to 180: how far apart the two directions are
    if(df>=(same?60:90)){best=i;bd=sc}
  }
  return best;
}
// Pinned stop card (16 Dec): choose by street walk, and find a stop for the other direction. c = candidate stops near you [{si, lat, lon, name, b (direction of travel in degrees or null), cost (metres to walk: the street route, else the straight line x 1.25)}].
// The one with the shortest walk wins (it must be within maxCost). The other direction is the cheapest walk among the stops that point the other way (90 degrees round, 60 if the name is the same) and are within maxApart metres of the winner,
// which reaches past the old 100 m so a stop up the road still counts. p is null when there is none. dist is metres between two points.
function pinPick(c,dist,maxCost,maxApart){
  maxCost=maxCost||700;maxApart=maxApart||250;
  const nm=x=>String(x.name||'').trim().toLowerCase().replace(/\s+/g,' ');
  let a=null;for(const x of c)if(x.cost<=maxCost&&(!a||x.cost<a.cost))a=x;
  if(!a)return null;
  let p=null,ps=1e9;
  if(a.b!=null)for(const x of c){
    if(x===a||x.b==null)continue;const ap=dist(a.lat,a.lon,x.lat,x.lon),same=nm(x)===nm(a);
    if(ap>maxApart)continue;
    const df=Math.abs(((a.b-x.b)%360+540)%360-180);if(df<(same?60:90))continue;
    const sc=x.cost-(same?40:0);if(sc<ps){p=x;ps=sc}
  }
  return{a,p,apart:p?dist(a.lat,a.lon,p.lat,p.lon):0};
}
// Which of two stops on opposite sides of a road is on YOUR side. The nearest stop by distance can be on the far kerb (stops sit at different points along the road),
// so use the road itself: A's direction of travel runs along it, buses keep left, so a stop is at the left kerb. If you stand to the left of A's direction, measured from the
// middle of the pair, you are on A's side. Returns 'a', 'b', or null when you are about on the middle line or A's direction is unknown.
function pinSide(a,b,me,bearingA){
  if(bearingA==null)return null;
  const cl=Math.cos(((a.lat+b.lat)/2)*Math.PI/180),mlat=(a.lat+b.lat)/2,mlon=(a.lon+b.lon)/2;
  const ux=(me.lon-mlon)*cl*111320,uy=(me.lat-mlat)*110540,r=bearingA*Math.PI/180,dx=Math.sin(r),dy=Math.cos(r);
  const left=-dy*ux+dx*uy;   // metres to the left of A's direction of travel (negative = to the right)
  return Math.abs(left)<3?null:left>0?'a':'b';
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
// Get me home (23 Dec): turn one planner option into the numbers the card shows. delay is the first bus's live lateness in seconds, or null when no live position is known (then the timetable time is used and the card says so).
function gmhTimes(ts,there,walkS,delay,nowS){
  const live=typeof delay==='number',d=live?delay:0,leave=ts+d-walkS;
  return{live,late:Math.round(d/60),leave,leaveIn:Math.max(0,Math.round((leave-nowS)/60)),bus:ts+d,home:there+d};
}
