// Street walking routes from the server (stage 3 of splitting planner.js). Classic script loaded before planner.js; uses API, logErr and fetch only when called.
// Street routes for walking legs, from the server (OSRM, openrouteservice fallback). If both fail, the straight dotted line and the estimate stay.
const WALKC=new Map();let walkOff=0;const WALKCOL='#e0108c';
async function walkRoute(a,b){
  if(!API||Date.now()<walkOff)return null;
  const k=[a[0],a[1],b[0],b[1]].map(v=>(+v).toFixed(5)).join(',');
  if(WALKC.has(k))return WALKC.get(k);
  try{
    const r=await fetch('api/walk?flat='+(+a[0]).toFixed(5)+'&flon='+(+a[1]).toFixed(5)+'&tlat='+(+b[0]).toFixed(5)+'&tlon='+(+b[1]).toFixed(5));
    if(r.status===501){walkOff=Date.now()+6e5;logErr('walk','not available (501)');return null}
    if(r.status===429){walkOff=Date.now()+3e5;logErr('walk','limit reached (429)');return null}
    if(!r.ok){logErr('walk','routing failed ('+r.status+')');throw 0}
    const j=await r.json();if(!j.line||j.line.length<2)throw 0;
    WALKC.set(k,j);return j;
  }catch(e){walkOff=Date.now()+3e4;return null}
}
