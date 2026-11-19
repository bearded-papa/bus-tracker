// Runs the journey search in the background, off the main thread (see plan-core.js). The page sends the timetable once, then search requests.
importScripts('plan-core.js');
let ctx=null;
const cell=(la,lo)=>Math.floor(la*100)+','+Math.floor(lo*100);
const push=(m,k,v)=>(m.get(k)||m.set(k,[]).get(k)).push(v);
onmessage=e=>{
  const m=e.data;
  try{
    if(m.t==='tt'){
      const tripsAt=new Map(),stopGrid=new Map();
      m.stops.forEach((st,i)=>push(stopGrid,cell(st[1],st[2]),i));
      m.trips.forEach((tr,ti)=>{for(const si of tr[5])push(tripsAt,si,ti)});
      ctx={TT:{stops:m.stops,trips:m.trips},tripsAt,stopGrid,WALKSPD:1.25,WALKMAX:400,maxWait:60};
    }else if(m.t==='s'){
      if(!ctx){postMessage({t:'r',id:m.id,err:'no timetable'});return}
      ctx.WALKSPD=m.walkspd;ctx.WALKMAX=m.walkmax;ctx.maxWait=m.maxWait;
      postMessage({t:'r',id:m.id,r:pcSearch(ctx,m.req)});
    }
  }catch(err){postMessage({t:'r',id:m.id,err:String(err&&err.message||err)})}
};
