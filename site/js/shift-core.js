// Work shifts: the pure part (no page, no network), so it can be tested. Needs plan-core.js (pcSearch) loaded first.
// A rota is {anchor, pattern (14 days from the anchor Monday: '-' off, '7' or '8' a start), types:{'7':{start,finish},'8':{...}}, home, work, swaps:{date:'-'|'7'|'8'}}.
// All times are the timetable's scheduled times, not live ones.
const SH_NAMES={'-':'Off','7':'7 am start','8':'8 am start'};
// 'HH:MM' to seconds past midnight, or null.
function shSecs(t){const m=/^(\d\d):(\d\d)$/.exec(t||'');return m?(+m[1])*3600+(+m[2])*60:null}
// Date arithmetic on 'YYYY-MM-DD' (noon UTC, so clock changes never move the day).
function shAdd(date,n){const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)}
function shDays(a,b){return Math.round((Date.parse(b+'T12:00:00Z')-Date.parse(a+'T12:00:00Z'))/864e5)}
// What the shift is on a date: '-' | '7' | '8' (a single-date swap wins over the repeating fortnight), or null with no rota.
function shKind(rota,date){
  if(!rota||!rota.pattern||rota.pattern.length!==14)return null;
  if(rota.swaps&&rota.swaps[date])return rota.swaps[date];
  const k=((shDays(rota.anchor,date)%14)+14)%14;return rota.pattern[k]
}
// A rota is ready to check when both places and the times of every kind of shift it uses are filled in.
function shReady(rota){
  if(!rota||!rota.home||!rota.work)return false;
  for(const k of ['7','8']){const t=(rota.types||{})[k]||{};const used=rota.pattern.includes(k)||Object.values(rota.swaps||{}).includes(k);if(used&&(shSecs(t.start)==null||shSecs(t.finish)==null))return false}
  return true
}
// The way in and the way home for one day, on that day's timetable. FL/TL are stop lists {i,d} (stop number in this timetable, metres to walk):
// into = stops near home and near work. A bus counts once however many stops it can be caught from.
// In: buses that get you to work by the start time, latest first. Home: buses from work after the finish time, earliest first (within the hour after).
// leave = when to set off from the door; safe = the leave time that still works if the latest bus doesn't turn up (the one before it), or null.
function shCheck(ctx,homeL,workL,startS,finishS){
  const sp=ctx.WALKSPD,leaveOf=(it,FL)=>(it.k===0?it.ts:it.rts)-Math.round(FL[it.fi].d/sp);
  const run=(FL,TL,T,arr)=>{
    const r=pcSearch(ctx,{FL,TL,T,later:!arr,arr,nowS:0,safetyMs:3000}),by=new Map();
    for(const it of r.items){
      const first=it.k===0?it.ti:it.rti,lv=arr?leaveOf(it,FL):it.k===0?it.ts:it.rts,o=by.get(first);
      const lv2=arr?lv:(it.k===0?it.ts:it.rts)-Math.round(FL[it.fi].d/sp);
      if(!o||(arr?lv2>o.leave:it.there<o.arrive))by.set(first,{leave:lv2,arrive:it.there,changes:it.k})
    }
    const l=[...by.values()].sort((a,b)=>arr?b.leave-a.leave:a.arrive-b.arrive);
    return{n:l.length,best:l[0]||null,next:l[1]||null,cut:r.cut}
  };
  const a=run(homeL,workL,startS,true),b=run(workL,homeL,finishS,false);
  return{
    in:{n:a.n,leave:a.best&&a.best.leave,arrive:a.best&&a.best.arrive,spare:a.best?startS-a.best.arrive:null,safe:a.next?a.next.leave:null,safeArrive:a.next?a.next.arrive:null,changes:a.best?a.best.changes:null},
    home:{n:b.n,leave:b.best&&b.best.leave,arrive:b.best&&b.best.arrive,next:b.next?b.next.leave:null,changes:b.best?b.best.changes:null}
  }
}
// One day's verdict from a shCheck result: 'ok' (a way in and a way home), 'lift' (no bus in, or none home), with which one.
function shVerdict(c){
  if(!c)return{state:'unchecked'};
  const noIn=!c.in.n,noHome=!c.home.n;
  return{state:noIn||noHome?'lift':'ok',noIn,noHome,thinIn:c.in.n===1,thinHome:c.home.n===1}
}
