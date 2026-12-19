// The journey search, with everything it needs passed in (no page globals), so the same code can run in the page or in a background worker
// (plan-worker.js loads this file with importScripts). ctx = {TT, tripsAt, stopGrid, WALKSPD, WALKMAX, maxWait}: TT needs .stops and .trips.
// Loaded as a classic script: it only defines functions.
const pcDist=(a,b,c,d)=>{const r=x=>x*Math.PI/180,x=r(c-a),y=r(d-b),q=Math.sin(x/2)**2+Math.cos(r(a))*Math.cos(r(c))*Math.sin(y/2)**2;return 12742000*Math.asin(Math.sqrt(q))};

// Which trips call at each stop, as one flat Int32Array plus start offsets (about 1 million entries for a regional timetable). It replaces a Map of small arrays:
// the same answers (get(stop) lists trip numbers in order, undefined when none) but far quicker to build and lighter on memory.
function pcTripsAt(trips,nStops){
  const off=new Int32Array(nStops+1);
  for(let t=0;t<trips.length;t++){const s=trips[t][5];for(let k=0;k<s.length;k++){const v=s[k];if(v>=0&&v<nStops)off[v+1]++}}
  for(let i=0;i<nStops;i++)off[i+1]+=off[i];
  const pos=off.slice(0,nStops),data=new Int32Array(off[nStops]);
  for(let t=0;t<trips.length;t++){const s=trips[t][5];for(let k=0;k<s.length;k++){const v=s[k];if(v>=0&&v<nStops)data[pos[v]++]=t}}
  return{get(si){if(!(si>=0&&si<nStops))return undefined;const a=off[si],b=off[si+1];return a===b?undefined:data.subarray(a,b)}};
}

// One-change journeys from cand (trips leaving stop F) to stop B. cx caches the per-destination lookups across calls.
function pcOneChange(ctx,cand,F,B,cx={}){
  const {TT,tripsAt,stopGrid,WALKSPD,WALKMAX}=ctx;
  // cx lets a caller reuse the per-destination lookups when it asks about many start stops.
  const near=cx.near||(cx.near=new Map());
  let toB=cx.toB;
  if(!toB){
    toB=cx.toB=new Map();
    for(const ti of tripsAt.get(B)||[]){
      const tr=TT.trips[ti],jb=tr[5].lastIndexOf(B);
      for(let jx=0;jx<jb;jx++){const si=tr[5][jx];if(si===B)continue;(toB.get(si)||toB.set(si,[]).get(si)).push({ti,tr,jx,jb})}
    }
  }
  // For a stop X: X itself and the stops within walking distance that a bus to the destination leaves from.
  const around=X=>{
    let r=near.get(X);if(r)return r;
    r=[];const x=TT.stops[X];
    for(let la=Math.floor((x[1]-.0045)*100);la<=Math.floor((x[1]+.0045)*100);la++)
      for(let lo=Math.floor((x[2]-.0075)*100);lo<=Math.floor((x[2]+.0075)*100);lo++)
        for(const Y of stopGrid.get(la+','+lo)||[]){
          if(!toB.has(Y))continue;
          const dd=Y===X?0:pcDist(x[1],x[2],TT.stops[Y][1],TT.stops[Y][2]);
          if(dd<=WALKMAX)r.push({Y,dd});
        }
    near.set(X,r);return r;
  };
  const out=[];
  for(const r of cand){
    const tr=r.tr,jf=tr[5].indexOf(F),dl=r.ok?Math.max(0,r.delay):0;let best=null;
    for(let jx=jf+1;jx<tr[5].length;jx++){
      const X=tr[5][jx],a1=tr[6][jx]+dl;
      for(const {Y,dd} of around(X)){
        const walk=Math.round(dd/WALKSPD);
        for(const o of toB.get(Y)){
          if(o.ti===r.ti||o.tr[0]===tr[0])continue;
          const d2=o.tr[6][o.jx];if(d2<a1+walk+120||d2>a1+walk+(ctx.maxWait||60)*60)continue;
          const arr=o.tr[6][o.jb];
          if(!best||arr<best.arr||(arr===best.arr&&dd<best.dd))best={r,X,Y,dd,a1,o,d2,arr,jx1:jx};
        }
      }
    }
    if(best)out.push(best);
  }
  out.sort((a,b)=>a.arr-b.arr||b.r.ts-a.r.ts); // same arrival: the later first bus is the better one
  // Up to two first buses may share the same connecting bus (the later one, and the one before), so a regular service still shows each bus.
  const seen=new Map(),res=[];for(const c of out){const n=seen.get(c.o.ti)||0;if(n>=2)continue;seen.set(c.o.ti,n+1);res.push(c)}
  return res;
}


// Two-change journeys from cand (trips leaving F) to B: the last bus (p) runs from a stop W to B, and a one-change journey gets you to W
// in time for it. The change at W can be a short walk (up to WALKMAX) to the stop the last bus leaves from. cxs caches the per-stop lookups of pcOneChange across calls. Returns up to 6, soonest first.
// The stop itself and the stops within WALKMAX of it, as {Y, dd (metres)}.
function pcNear(ctx,X){
  const {TT,stopGrid,WALKMAX}=ctx,x=TT.stops[X],r=[];
  for(let la=Math.floor((x[1]-.0045)*100);la<=Math.floor((x[1]+.0045)*100);la++)
    for(let lo=Math.floor((x[2]-.0075)*100);lo<=Math.floor((x[2]+.0075)*100);lo++)
      for(const Y of stopGrid.get(la+','+lo)||[]){const dd=Y===X?0:pcDist(x[1],x[2],TT.stops[Y][1],TT.stops[Y][2]);if(dd<=WALKMAX)r.push({Y,dd})}
  return r;
}
function pcTwo(ctx,cand,F,B,cxs,req){
  const {TT,tripsAt}=ctx,{T,arr}=req,t0=req.later?T:req.nowS,maxWait=(ctx.maxWait||60)*60;
  const via=new Map();
  for(const ti of tripsAt.get(B)||[]){
    const tr=TT.trips[ti],jb=tr[5].lastIndexOf(B);
    for(let jw=0;jw<jb;jw++){
      const P=tr[5][jw];if(P===B)continue;
      const dep=tr[6][jw];if(arr?tr[6][jb]>T||tr[6][jb]<T-14400:(dep<t0||dep>t0+10800))continue;
      // Filed under every stop you could get off the middle bus at: the stop itself, or one within walking distance.
      for(const {Y:W,dd} of pcNear(ctx,P)){if(W===B||W===F)continue;(via.get(W)||via.set(W,[]).get(W)).push({ti,tr,jw,jb,dd})}
    }
  }
  const out=[];
  for(const [W,ps] of via){
    let cx=cxs.get(W);if(!cx)cxs.set(W,cx={});
    for(const c of pcOneChange(ctx,cand,F,W,cx)){
      for(const p of ps){
        if(p.ti===c.o.ti||p.ti===c.r.ti||p.tr[0]===c.o.tr[0])continue;
        const walk=Math.round(p.dd/(ctx.WALKSPD||1.25)),d=p.tr[6][p.jw];if(d<c.arr+walk+120||d>c.arr+walk+maxWait)continue;
        out.push({c,p,W,arrT:p.tr[6][p.jb]});
      }
    }
  }
  out.sort((a,b)=>a.arrT-b.arrT||b.c.r.ts-a.c.r.ts);
  const seen=new Set(),res=[];
  for(const x of out){const k=x.c.r.ti+'>'+x.p.ti;if(seen.has(k))continue;seen.add(k);res.push(x);if(res.length>=6)break}
  return res;
}

// Every stop pair of a plan: direct buses and one-change journeys from each start stop to each end stop. Returns plain data (trip numbers, not
// trip objects) so it can cross from a worker: {items, ms, cut}. items are in the order the page considers them, as {k:0, direct} or {k:1, change}.
// req = {FL, TL, T, later, arr, nowS, safetyMs}; FL and TL are the start and end stops as {i, d} (i = stop number, d = metres to walk).
function pcSearch(ctx,req){
  const {TT,tripsAt,WALKSPD}=ctx,{FL,TL,T,later,arr,nowS}=req,safetyMs=req.safetyMs||3000;
  // Arrive by: the first bus can leave up to 2 hours before (4 with More changes, since a far journey with changes takes longer than that).
  const t0=later?T:nowS,cxs=new Map(),started=Date.now(),items=[];let cut=false;
  FL.forEach((f,fi)=>{
    const wf=Math.round(f.d/WALKSPD),cand=[];
    for(const ti of tripsAt.get(f.i)||[]){
      const tr=TT.trips[ti],jf=tr[5].indexOf(f.i),ts=tr[6][jf];
      if(arr?(ts<T-(req.more?14400:7200)||ts>T):(ts<t0+wf||ts>t0+3600))continue;
      cand.push({ti,tr,ts,jf,ok:false,delay:0,v:null});
    }
    if(!cand.length)return;
    TL.forEach((t,tix)=>{
      if(t.i===f.i)return;
      const wt=Math.round(t.d/WALKSPD),rest=[];
      for(const r of cand){
        const jt=r.tr[5].lastIndexOf(t.i);
        if(jt>r.jf){
          const there=r.tr[6][jt]+wt;if(arr&&there>T)continue;
          items.push({k:0,fi,tix,ti:r.ti,jf:r.jf,jt,ts:r.ts,arrT:r.tr[6][jt],there,sc:arr?-(r.ts-wf):there});
        }else rest.push(r);
      }
      if(!rest.length)return;
      const had=items.length;
      // Only a safety stop remains, so a slow device and a fast one search the same pairs (nearest stops are done first).
      if(Date.now()-started>safetyMs){cut=true;return}
      let cx=cxs.get(t.i);if(!cx)cxs.set(t.i,cx={});
      for(const c of pcOneChange(ctx,rest,f.i,t.i,cx)){
        const there=c.arr+wt;if(arr&&there>T)continue;
        items.push({k:1,fi,tix,rti:c.r.ti,rjf:c.r.tr[5].indexOf(f.i),jx1:c.jx1,oti:c.o.ti,ojx:c.o.jx,ojb:c.o.jb,X:c.X,Y:c.Y,dd:c.dd,a1:c.a1,d2:c.d2,arr:c.arr,rts:c.r.ts,there,sc:arr?-(c.r.ts-wf):there});
      }
      // Two changes only for a pair of stops with no direct or one-change journey, and only for the nearest stops: it is the far-afield case.
      if(req.more&&items.length===had&&fi<6&&tix<6&&Date.now()-started<=safetyMs){
        for(const x of pcTwo(ctx,rest,f.i,t.i,cxs,req)){
          const there=x.arrT+wt;if(arr&&there>T)continue;
          items.push({k:2,fi,tix,rti:x.c.r.ti,rjf:x.c.r.tr[5].indexOf(f.i),jx1:x.c.jx1,oti:x.c.o.ti,ojx:x.c.o.jx,ojb:x.c.o.jb,pti:x.p.ti,pjx:x.p.jw,pjb:x.p.jb,rts:x.c.r.ts,arrT:x.arrT,there,sc:arr?-(x.c.r.ts-wf):there});
        }
      }
    });
  });
  return{items,ms:Date.now()-started,cut};
}
// The start stop a saved repeat's daily alert really uses. The alert rule lives on the server (rule.stop is the stop id, rule.jid the saved repeat's id), so every device
// can read it, unlike the "Start from" choice kept in one browser's localStorage. Returns the stop's index in stops (stop id is stops[i][0]), or -1 when the repeat has no alert.
function pcRepeatStart(commutes,jid,stops){
  const c=(commutes||[]).find(x=>x&&x.jid!=null&&String(x.jid)===String(jid)&&x.stop);
  if(!c)return -1;
  return stops.findIndex(s=>String(s[0])===String(c.stop));
}
