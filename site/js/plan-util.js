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
// Pinned stop card: which end of which regular trip to show. cands are {key,route,end:'out'|'back',lat,lon,when} (when = seconds after midnight the trip is usually
// made, or null); 'out' is the saved start, 'back' the saved end. me is {lat,lon} or null, dist(lat1,lon1,lat2,lon2) metres. Returns {c,why} or null.
// 1) Close to the start or end of a regular trip (700 m): that stop. 2) Located but not near one (or no regular trips): {c:null,why:'nearest'}. 3) No location: the time of day: near a usual leaving time the start, later that day the way back.
function pinPick(cands,me,nowS,dist){
  if(!cands||!cands.length)return me?{c:null,why:'nearest'}:null;   // no regular trips: with a location the nearest stop is used, without one there is nothing to show
  if(me){let best=null;for(const c of cands){const d=dist(me.lat,me.lon,c.lat,c.lon);if(d<=700&&(!best||d<best.d))best={c,d}}if(best)return{c:best.c,why:'near'};return{c:null,why:'nearest'}}   // located but not near a regular trip: the nearest stop (the page hides the card if that is over 550 m away)
  const outs=cands.filter(c=>c.end==='out'),timed=outs.filter(c=>c.when!=null);
  if(!timed.length)return{c:outs[0]||cands[0],why:'usual'};
  let best=null;
  for(const c of timed){const s=((nowS-c.when)%86400+86400)%86400,since=s>43200?s-86400:s,a=Math.abs(since);if(!best||a<best.a)best={c,a,since}}
  if(best.since>-5400&&best.since<=1800)return{c:best.c,why:'time'};   // from 90 min before to 30 min after the usual leaving time
  if(best.since>1800&&best.since<=43200){const back=cands.find(c=>c.route===best.c.route&&c.end==='back');if(back)return{c:back,why:'back'}}
  return{c:best.c,why:'time'};
}
