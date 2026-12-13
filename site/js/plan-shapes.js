// Road lines for bus legs: fetch, cache and cut to the part a plan uses (stage 2 of splitting planner.js). Classic script loaded before planner.js.
// Uses page globals only when called (API, logErr, jLayer); sliceAlong is pure and tested in deploy/js-tests/plan-shapes.test.js.
// ---- Real road lines for bus legs (the server saves them from the timetable feed; a trip's 8th item is its shape key) ----
// Trips without a shape, or a failed fetch, keep the old straight stop-to-stop line.
const SHPC=new Map(),SHPBAD=new Set();let shpOff=0,shpFail=0,lastShp=null;   // shpFail counts failed fetches in a row: the pause grows 5 s, 15 s, then 60 s (a phone that has just woken often has no network for a moment)
async function loadShapes(keys){
  if(!API||Date.now()<shpOff)return;
  const need=[...new Set(keys.filter(k=>k&&!SHPC.has(k)&&!SHPBAD.has(k)))];
  for(let i=0;i<need.length;i+=40){
    const part=need.slice(i,i+40);
    try{
      const j=await api('GET','/shapes?ids='+encodeURIComponent(part.join(',')));
      for(const k of part){const f=j[k];if(f&&f.length>=4){const pl=[];for(let q=0;q+1<f.length;q+=2)pl.push([f[q],f[q+1]]);SHPC.set(k,pl)}else SHPBAD.add(k)}
    }catch(e){shpFail++;shpOff=Date.now()+[5e3,15e3,6e4][Math.min(shpFail-1,2)];return}
    shpFail=0;shpOff=0;
  }
}
// The part of a shape between two stops (each [lat,lon]); null if either stop is more than 80 m from the line or they are the wrong way round.
function shapeSlice(key,A,B){return sliceAlong(SHPC.get(key),A,B)}
// The part of polyline p ([[lat,lon],...]) between the points nearest A and B, or null if either is over 80 m from the line or B is not after A. Pure.
function sliceAlong(p,A,B){
  if(!p||p.length<2)return null;
  const k=Math.cos(A[0]*Math.PI/180),X=q=>q[1]*111320*k,Y=q=>q[0]*110574;
  const proj=(P,from)=>{let best=null;const px=X(P),py=Y(P);
    for(let i=from;i<p.length-1;i++){
      const ax=X(p[i]),ay=Y(p[i]),dx=X(p[i+1])-ax,dy=Y(p[i+1])-ay,l=dx*dx+dy*dy;
      let t=l?((px-ax)*dx+(py-ay)*dy)/l:0;t=Math.max(0,Math.min(1,t));
      const d=Math.hypot(px-ax-t*dx,py-ay-t*dy);
      if(!best||d<best.d)best={d,i,t,pt:[p[i][0]+(p[i+1][0]-p[i][0])*t,p[i][1]+(p[i+1][1]-p[i][1])*t]};
    }
    return best};
  const a=proj(A,0);if(!a||a.d>80)return null;
  const b=proj(B,a.i);if(!b||b.d>80||b.i+b.t<=a.i+a.t)return null;
  return [a.pt,...p.slice(a.i+1,b.i+1),b.pt];
}
// list: [{key,A,B,pls:[polyline,...]}]; once the shapes arrive each polyline is redrawn along the road, if the layer is still showing.
function upgradeShapes(list,g,again){
  lastShp={list,g};
  const keys=list.map(x=>x.key).filter(Boolean);
  if(!API){return}
  loadShapes(keys).then(()=>{
    if(jLayer!==g)return;
    let retry=false;
    for(const x of list){
      const nm=x.ln||'?';
      if(!x.key){logErr('shape',`Bus ${nm}: no road shape in the timetable (drawn straight)`);continue}
      const sl=shapeSlice(x.key,x.A,x.B);
      if(sl){for(const pl of x.pls)try{pl.setLatLngs(sl)}catch(e){}continue}
      if(SHPC.has(x.key))logErr('shape',`Bus ${nm}: the road shape does not pass near the boarding or get-off stop (drawn straight)`);
      else if(SHPBAD.has(x.key))logErr('shape',`Bus ${nm}: the server has no road shape for this trip (drawn straight)`);
      else{retry=true;logErr('shape',`Bus ${nm}: road shape could not be fetched (drawn straight)`)}
    }
    const n=again|0;if(retry&&n<3)setTimeout(()=>{if(jLayer===g)upgradeShapes(list,g,n+1)},Math.max(2000,shpOff-Date.now()+500));   // the fetch failed: try again after the pause, up to three more times
  });
}

// Coming back to the page (from another app) or getting the network back: forget the pause and draw the plan along the road at once.
function shapesWake(){if(document.hidden)return;shpOff=0;if(lastShp&&typeof jLayer!=='undefined'&&jLayer===lastShp.g)upgradeShapes(lastShp.list,lastShp.g,1);try{if(typeof routeM!=='undefined'&&routeM&&typeof drawRoute==='function')drawRoute()}catch(e){}}   // and the followed bus's own route line
if(typeof document!=='undefined'){document.addEventListener('visibilitychange',shapesWake);window.addEventListener('online',shapesWake)}
