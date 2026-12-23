// The Saved page (⭐): Places, Bus routes, Repeats and One-off tabs. Moved out of js/saved.js as the fourth ES module of the split (step 3),
// wired like weather.js, status.js, betanotes.js and alerts-page.js. The saved data and the functions that save, open and plan journeys stay in
// the page; everything this file needs is passed in once (see initSaved in index.html) and values that change are read when the page is drawn.
export function initSaved(dep){
  const {dayWord,distM,hhmm,mkInfo,openPage,openSavedRoute,pbtn,pempty,pruneSaved,routeStatus,saveJ,tabsBar,ukToday,ukTomorrow}=dep;
  // Edit sheet for a repeat: name, leave at / arrive by, time, and (when the repeat has a daily alert on its own days) the days. The alert is changed in place.
  function editRepeat(sv,again){
    const srv=dep.srv(),DAYN=dep.DAYN(),hhmm=dep.hhmm;
    const ex=(srv.commutes||[]).find(q=>!!sv.id&&q.jid===sv.id);
    const old=document.getElementById('redit');if(old)old.remove();
    const bg=document.createElement('div');bg.id='redit';bg.onclick=e=>{if(e.target===bg)bg.remove()};
    const sh=document.createElement('div');sh.className='resheet';sh.setAttribute('role','dialog');sh.setAttribute('aria-label','Edit repeat');bg.append(sh);
    const h=document.createElement('b');h.textContent='Edit repeat';sh.append(h);
    const lab=(t,el)=>{const l=document.createElement('label');const s=document.createElement('small');s.textContent=t;l.append(s,el);sh.append(l);return el};
    const nm=document.createElement('input');nm.className='jin';nm.maxLength=60;nm.value=sv.name;lab('Name',nm);
    let arrive=!!sv.arrive;const seg=document.createElement('div');seg.className='reseg';
    const mkSeg=(t,v)=>{const b=document.createElement('button');b.type='button';b.textContent=t;b.onclick=()=>{arrive=v;draw()};return b};
    const bl=mkSeg('Leave at',false),ba=mkSeg('Arrive by',true);seg.append(bl,ba);
    const draw=()=>{bl.className=arrive?'':'on';ba.className=arrive?'on':''};draw();
    const when=document.createElement('input');when.type='time';when.className='jin';
    const hm=t=>{const v=Math.max(0,Math.min(86399,t|0));return String(Math.floor(v/3600)).padStart(2,'0')+':'+String(Math.floor(v%3600/60)).padStart(2,'0')};
    when.value=sv.when!=null?hm(sv.when):'';
    sh.append(seg);lab('Time (leave empty for "now" each time)',when);
    let days=null;
    if(ex&&!ex.shifts&&!ex.weeks){
      days=new Set(ex.days);const row=document.createElement('div');row.className='redays';
      DAYN.forEach((n,i)=>{const b=document.createElement('button');b.type='button';b.textContent=n;b.className=days.has(i)?'on':'';b.onclick=()=>{if(days.has(i))days.delete(i);else days.add(i);b.className=days.has(i)?'on':''};row.append(b)});
      const l=document.createElement('small');l.textContent='Daily alert days';sh.append(l,row);
    }else if(ex){const n=document.createElement('small');n.textContent=ex.shifts?'Its daily alert follows my shifts, so the days are set there.':'Its daily alert uses a rota of weeks, so the days are set when you make it.';sh.append(n)}
    const pl=document.createElement('button');pl.type='button';pl.className='jtool';pl.textContent='📍 Change places…';
    pl.onclick=()=>{bg.remove();window.btEditRepeat=sv.id;toastMsg('Change the places in the planner, then tap Save repeat to replace this one');dep.openSavedRoute(sv)};
    sh.append(pl);
    const bx=document.createElement('div');bx.className='rebtns';
    const cn=document.createElement('button');cn.type='button';cn.textContent='Cancel';cn.onclick=()=>bg.remove();
    const sv2=document.createElement('button');sv2.type='button';sv2.className='go';sv2.textContent='Save';
    sv2.onclick=async()=>{
      const oldWhen=sv.when;let nw=when.value?(+when.value.slice(0,2))*3600+(+when.value.slice(3,5))*60:null;
      if(days&&!days.size){toastMsg('Pick at least one day');return}
      sv2.disabled=true;
      try{
        if(ex){   // the alert moves by the same amount as the repeat, so its set-off lead stays as it was
          const body={name:nm.value.trim()||sv.name,days:days?[...days]:undefined};
          if(nw!=null&&oldWhen!=null)body.time=hm(((ex.time+(nw-oldWhen))%86400+86400)%86400);
          if(ex.to||!arrive)body.mode=arrive?'arrive':'depart';
          const res=await api('POST','/commutes/'+ex.id+'/edit',body);srv.commutes=res.commutes;
        }
        sv.name=nm.value.trim()||sv.name;sv.when=nw;sv.arrive=nw!=null&&arrive;dep.saveJ();bg.remove();toastMsg('Repeat updated'+(ex?' (and its daily alert)':''));again();
      }catch(e){sv2.disabled=false;toastMsg('Could not save: '+(e&&e.message||'error'))}
    };
    bx.append(cn,sv2);sh.append(bx);document.body.append(bg);nm.focus();
  }
  function drawSavedPage(){
    const API=dep.API(),DAYN=dep.DAYN(),LEAVE_BUFFER=dep.LEAVE_BUFFER(),SAVED_TABS=dep.SAVED_TABS(),TT=dep.TT(),pageOpen=dep.pageOpen(),savedJ=dep.savedJ(),srv=dep.srv();   // read now: these change while the page is open
  const kind=pageOpen==='trips'?'trip':'route',d=document.getElementById(kind==='trip'?'ptrips':'psaved');d.innerHTML='';
  tabsBar(d,SAVED_TABS);
  pruneSaved();
  // Repeats saved before ids existed had none, so every id-less rule matched every id-less repeat. Give each one its own id.
  if(savedJ.some(x=>x.kind==='route'&&!x.id)){savedJ.forEach(x=>{if(x.kind==='route'&&!x.id)x.id=Date.now().toString(36)+Math.random().toString(36).slice(2,5)});saveJ()}
  const again=()=>drawSavedPage();
  if(!savedJ.some(x=>x.kind===kind)){
    if(kind==='trip')pempty(d,'🎫','No one-off trips saved','Tap Save one-off on a journey option in the planner to keep that exact trip with its real buses. It is removed once it has arrived.');
    else pempty(d,'🔁','No repeats saved','Tap Save repeat on an option in the planner. It will be planned again on today\'s timetable each time you open it.');
    pbtn(d,'🧭 Open the planner',()=>openPage('journey'),'jtool');return}
  const mkx=fn=>{const x=document.createElement('button');x.className='jx';x.textContent='✕';x.setAttribute('aria-label','Remove');x.onclick=e=>{e.stopPropagation();fn()};return x};
  const section=(kind,title)=>{
    const list=savedJ.filter(x=>x.kind===kind);if(!list.length)return;
    const h=document.createElement('div');h.className='phead2';h.textContent=title;d.append(h);
    for(const sv of list){
      const c=document.createElement('div');c.className='jcard jsv '+(sv.kind==='route'?'kr':'kt');
      const tag=document.createElement('div');tag.className='jtag';tag.textContent=sv.kind==='route'?'🔁 REPEAT · PLANNED AGAIN EACH TIME':'🎫 ONE-OFF · '+(sv.date===ukToday()?'TODAY':sv.date===ukTomorrow()?'TOMORROW':dayWord(sv.date).toUpperCase());c.append(tag);
      {const [ib,ibox]=mkInfo((sv.kind==='route'?'A repeat saves the two places and the time, not particular buses. Each time you open it, it is planned again on today\'s timetable. Alerts set from it work the same way every day.':'A one-off keeps this exact trip with its real buses. It is removed once it has arrived.'),'saved');tag.append(ib);c.append(ibox)}
      const hd=document.createElement('div');hd.className='jh';const b=document.createElement('b');
      const x=mkx(()=>{dep.setSavedJ(savedJ.filter(y=>y!==sv));saveJ();again()});
      if(sv.kind==='route'){
        b.textContent='★ '+sv.name+(sv.when!=null?` · ${sv.arrive?'arrive by ':'leave at '}${hhmm(sv.when)}`:'');
        const ed=document.createElement('button');ed.className='jx';ed.textContent='✎';ed.setAttribute('aria-label','Rename');
        ed.onclick=e=>{e.stopPropagation();const i=document.createElement('input');i.className='jin';i.setAttribute('aria-label','Name for this trip');i.value=sv.name;i.maxLength=60;hd.replaceChildren(i);i.focus();i.select();
          const done=()=>{const v=i.value.trim();if(v)sv.name=v;saveJ();again()};i.onkeydown=k=>{if(k.key==='Enter')done()};i.onblur=done;i.onclick=k=>k.stopPropagation()};
        ed.textContent='✎ Rename';x.textContent='🗑 Delete';x.setAttribute('aria-label','Delete this repeat');ed.classList.add('jlbl');x.classList.add('jlbl','del');ed.setAttribute('aria-label','Rename this repeat');
        hd.append(b);c.append(hd);
        const st=routeStatus(sv);if(st){const t=document.createElement('div');t.className='jstat'+(st.bad?' bad':'');t.textContent=st.text;c.append(t)}
        const acts=document.createElement('div');acts.className='jacts';acts.onclick=e=>e.stopPropagation();
        const fl=document.createElement('button');fl.className='jlbl fol';fl.textContent='▶ Start';fl.setAttribute('aria-label','Open this repeat on the map and start the guide');fl.onclick=e=>{e.stopPropagation();followSaved(sv)};
        const eb=document.createElement('button');eb.className='jlbl';eb.textContent='⚙ Edit';eb.setAttribute('aria-label','Edit this repeat: name, time, days and places');
        eb.onclick=e=>{e.stopPropagation();editRepeat(sv,again)};
        acts.append(fl,eb,ed,x);c.append(acts);c.onclick=()=>openSavedRoute(sv);
        if(API){
          const ar=document.createElement('div');ar.className='jalr';ar.onclick=e=>e.stopPropagation();
          // Rules made from this repeat are linked by id. Older rules (made before repeats could set alerts) are matched by place:
          // their start stop is within a mile of the repeat's start, their end (if any) within a mile of its end, and same mode.
          const near=(id,pl)=>{const st=TT&&TT.stops.find(x=>x[0]===id);return !!(st&&pl&&typeof pl.lat==='number'&&distM(st[1],st[2],pl.lat,pl.lon)<=1600)};
          const mine=q=>(!!sv.id&&q.jid===sv.id)||(!q.jid&&(q.mode==='arrive')===!!sv.arrive&&near(q.stop,sv.from)&&(!q.to||near(q.to,sv.to)));
          const ex=(srv.commutes||[]).find(mine);
          if(srv.shiftsSet===undefined){srv.shiftsSet=null;api('GET','/shifts').then(r=>{srv.shiftsSet=!!(r&&r.shifts);if(srv.shiftsSet)again()}).catch(()=>{srv.shiftsSet=undefined})}   // whether a rota is saved: the Follow my shifts button only shows then
          if(ex){
            const chip=document.createElement('div');chip.className='jalchip';
            const cb=document.createElement('b');cb.textContent=`🔔 Daily alert ${ex.on===false?'paused':'on'}`;
            const cs=document.createElement('small');cs.textContent=`${ex.shifts?'Follows my shifts':ex.weeks?weeksText(ex):ex.days.length===7?'Every day':ex.days.map(d=>DAYN[d]).join(' ')} · ${ex.lead?`🚶 Set-off alert${ex.mode==='arrive'?': tells you when to leave to reach':', sent by '+hhmm(ex.time)+' at the latest. Gives the latest time to set off to reach'} ${(()=>{const q=TT&&TT.stops.find(x=>x[0]===ex.stop);return q?q[3]:'the stop'})()} ${ex.mode==='arrive'?' in time for the bus':' for the bus'} (${Math.round(dep.ruleWalk(ex)/60)} min walk + ${dep.ready()/60} min to get ready)`:'🔔 Time alert: tells you 3 min before the bus arrives'}`;
            chip.append(cb,cs);
            if(!ex.jid){const ol=document.createElement('small');ol.textContent='Older alert (made before repeats could be linked). Its notification will not open this journey. Turn it off, then set alerts here again.';chip.append(ol)}
            {const [ib,ibox]=mkInfo(ex.jid?'A daily alert checks the first bus for this repeat each day it is switched on and sends a notification. Pause or delete it from the Alerts page.':'This alert was made before alerts could be linked to a repeat, so the app matches it to this repeat by place. Turn it off and set alerts again here to link it properly.');cb.append(ib);chip.append(ibox)}
            const bx=document.createElement('div');bx.className='jalbtns';
            const off=document.createElement('button');off.textContent='Turn off';demoOff(off);
            off.onclick=async()=>{try{const res=await api('DELETE','/commutes/'+ex.id);srv.commutes=res.commutes;toastMsg('Alerts turned off for '+sv.name)}catch(e){toastMsg('Could not turn them off: '+(e&&e.message||'error'))}again()};
            const lk=document.createElement('button');lk.textContent='See in Alerts';lk.onclick=()=>openPage('alerts');
            const fs=document.createElement('button');fs.textContent=ex.shifts?'Use my own days':'Follow my shifts';demoOff(fs);
            fs.onclick=async()=>{try{const res=await api('POST','/commutes/'+ex.id+'/shifts',{on:!ex.shifts});srv.commutes=res.commutes;toastMsg(ex.shifts?'This alert now uses its own days':'This alert now follows your shifts')}catch(e){toastMsg('Could not change it: '+(e&&e.message||'error'))}again()};
            bx.append(off,lk);if(ex.shifts||srv.shiftsSet===true)bx.append(fs);ar.append(chip,bx);
          }else{
            const others=(srv.commutes||[]).filter(q=>!q.jid&&!mine(q)).length;
            if(others){const nt0=document.createElement('small');nt0.textContent=`No alerts linked to this journey yet. You have ${others} older daily alert${others>1?'s':''} (not linked).`;ar.append(nt0);const lk0=document.createElement('button');lk0.className='jtool';lk0.textContent='See them in Alerts ›';lk0.onclick=()=>openPage('alerts');ar.append(lk0)}
            const open=document.createElement('button');open.textContent='🔔 Set alerts for this journey…';ar.append(open);
            const pn=document.createElement('div');pn.className='jalp';pn.hidden=true;ar.append(pn);
            open.onclick=()=>{
              if(!pn.hidden){pn.hidden=true;return}
              pn.hidden=false;pn.innerHTML='';
              // Days: one set per week of the pattern. mode 'every' = every week (the usual), 'n' = the same days every 2nd, 3rd or 4th week, 'rota' = different days each week (2 to 4 weeks). Week 1 is this week.
              const wk=[new Set([0,1,2,3,4])];let mode='every',nw=2;
              const dr=document.createElement('div');dr.style.cssText='display:flex;flex-direction:column;gap:6px';
              const sum=document.createElement('small'),hint=document.createElement('small');hint.textContent='Week 1 is this week: set it to the days you are working this week.';
              const nm=s=>s.size?[...s].sort().map(d=>DAYN[d]).join(' '):'off';
              const upSum=()=>{sum.hidden=hint.hidden=mode==='every';sum.textContent=mode==='n'?`Week 1 (this week): ${nm(wk[0])}. ${nw===2?'No alerts in week 2.':`No alerts in weeks 2 to ${nw}.`}`:wk.map((s,k)=>`Week ${k+1}${k?'':' (this week)'}: ${nm(s)}`).join(' · ')};
              const chipRow=set=>{const r=document.createElement('div');r.className='jsavrow';DAYN.forEach((dn,i)=>{const b2=document.createElement('button');b2.textContent=dn;b2.classList.toggle('sel',set.has(i));b2.onclick=()=>{if(set.has(i))set.delete(i);else set.add(i);b2.classList.toggle('sel',set.has(i));upSum()};r.append(b2)});return r};
              const drawDays=()=>{
                dr.innerHTML='';
                if(mode==='rota'){
                  wk.forEach((s,k)=>{const l=document.createElement('small');l.textContent=k?'Week '+(k+1):'Week 1 (this week)';dr.append(l,chipRow(s))});
                  const ar2=document.createElement('div');ar2.className='jsavrow';
                  if(wk.length<4){const add=document.createElement('button');add.textContent='＋ Add another week';add.onclick=()=>{wk.push(new Set());drawDays()};ar2.append(add)}
                  if(wk.length>2){const rm=document.createElement('button');rm.textContent='− Last week';rm.onclick=()=>{wk.pop();drawDays()};ar2.append(rm)}
                  dr.append(ar2);
                }else{
                  if(mode==='n'){const l=document.createElement('small');l.textContent='Week 1 (this week)';dr.append(l)}
                  dr.append(chipRow(wk[0]));
                }
                upSum();
              };
              const rrow=document.createElement('label');rrow.className='jrepsel';const rl=document.createElement('span');rl.textContent='Repeats';
              const rs=document.createElement('select');[['every','Every week'],['n2','Every 2 weeks'],['n3','Every 3 weeks'],['n4','Every 4 weeks'],['rota','Different days each week…']].forEach(([v,t])=>{const o2=document.createElement('option');o2.value=v;o2.textContent=t;rs.append(o2)});
              rs.onchange=()=>{const v=rs.value;if(v==='every')mode='every';else if(v==='rota'){mode='rota';while(wk.length<2)wk.push(new Set())}else{mode='n';nw=+v.slice(1)}drawDays()};
              rrow.append(rl,rs);drawDays();
              let leave=true;const kr=document.createElement('div');kr.className='jsavrow';
              const k1=document.createElement('button'),k2=document.createElement('button');k1.textContent='🔔 3 min before the bus';k2.textContent='🚶 Leave alert (walk + '+dep.ready()/60+' min)';
              const upk=()=>{k1.classList.toggle('sel',!leave);k2.classList.toggle('sel',leave)};k1.onclick=()=>{leave=false;upk()};k2.onclick=()=>{leave=true;upk()};upk();kr.append(k1,k2);
              const tm=document.createElement('input');tm.type='time';tm.setAttribute('aria-label','Alert time');tm.value=hhmm24(sv.when!=null?sv.when:7.5*3600).slice(0,5);
              const sb2=document.createElement('button');sb2.textContent='Save alerts';sb2.className='jtool';demoOff(sb2);
              sb2.onclick=async()=>{
                const all=mode==='rota'?wk:[wk[0]];
                if(!all.some(s=>s.size)){toastMsg('Pick at least one day.');return}
                const weeks=mode==='every'?null:mode==='n'?[[...wk[0]].sort(),...Array.from({length:nw-1},()=>[])]:wk.map(s=>[...s].sort());
                sb2.disabled=true;const ok=await saveJourneyAlerts(sv,{days:[...new Set(all.flatMap(s=>[...s]))].sort(),weeks,anchor:ukMonday(),leave,time:tm.value});sb2.disabled=false;if(ok)again();
              };
              const nt=document.createElement('small');nt.textContent='Works for direct buses between the stops nearest your start and end. If every way needs a change, a leave-at repeat follows the first bus of the planned journey.';
              const h1=document.createElement('b');h1.textContent='1. Which days';const h2=document.createElement('b');h2.textContent='2. What to tell you';const h3=document.createElement('b');h3.textContent='3. '+(sv.arrive?'Arrive by':'Leave at');
              const ex2=document.createElement('small');const upx=()=>{ex2.textContent=leave?'Leave alert: tells you when to set off (the walk to the first stop plus '+dep.ready()/60+' minutes).':'3 min before: tells you about 3 minutes before the first bus reaches the stop.'};upx();k1.addEventListener('click',upx);k2.addEventListener('click',upx);
              const [ib,ibox]=mkInfo('The time is when you usually set off (or must arrive). The alert is made from about then and picks the first suitable bus each day.');h3.append(ib);
              // "Follow my shifts": shown only when a rota has been saved in the Shifts tab. The alert then runs on the days it says are shifts, so the days below are not needed.
              let followSh=false;const fsw=document.createElement('label');fsw.className='jrepsel fsbox';fsw.hidden=true;
              const fsl=document.createElement('span');fsl.textContent='Follow my shifts';const fsb=document.createElement('small');fsb.textContent='Use the days from my Shifts tab';fsl.append(document.createElement('br'),fsb);const fsc=document.createElement('input');fsc.type='checkbox';fsw.append(fsl,fsc);
              const fsn=document.createElement('small');fsn.hidden=true;fsn.textContent='Runs only on the days your Shifts tab says are 7 am or 8 am days (swaps included). Change your days there and this follows.';
              const showDays=()=>{dr.style.display=followSh?'none':'flex';rrow.style.display=followSh?'none':'';sum.hidden=hint.hidden=followSh||mode==='every';fsn.hidden=!followSh;h1.textContent=followSh?'1. Which days (from your shifts)':'1. Which days'};
              fsc.onchange=()=>{followSh=fsc.checked;showDays()};
              api('GET','/shifts').then(r=>{srv.shiftsSet=!!(r&&r.shifts);fsw.hidden=!srv.shiftsSet}).catch(()=>{});
              sb2.onclick=async()=>{
                if(!followSh){const all=mode==='rota'?wk:[wk[0]];if(!all.some(s=>s.size)){toastMsg('Pick at least one day.');return}}
                const all=mode==='rota'?wk:[wk[0]];
                const weeks=followSh||mode==='every'?null:mode==='n'?[[...wk[0]].sort(),...Array.from({length:nw-1},()=>[])]:wk.map(s=>[...s].sort());
                sb2.disabled=true;const ok=await saveJourneyAlerts(sv,{days:followSh?[0,1,2,3,4,5,6]:[...new Set(all.flatMap(s=>[...s]))].sort(),weeks,anchor:ukMonday(),leave,time:tm.value,shifts:followSh});sb2.disabled=false;if(ok)again();
              };
              pn.append(h1,fsw,fsn,dr,rrow,sum,hint,h2,kr,ex2,h3,ibox,tm,sb2,nt);
            };
          }
          c.append(ar);
        }
      }else{
        b.textContent='🚌 '+sv.title;hd.append(b,x);c.append(hd);
        const t=document.createElement('div');t.className='jstat';t.textContent=`${sv.date===ukToday()?'Today':sv.date===ukTomorrow()?'Tomorrow':dayWord(sv.date)} · ${hhmm(sv.leave)} → ${hhmm(sv.arrive)} · removed after it arrives`;c.append(t);
        const pre=document.createElement('div');pre.className='jlines';pre.textContent=sv.lines.join('\n');c.append(pre);
        const go=document.createElement('div');go.className='jgo';go.innerHTML=MAPICO(14);go.append('Show on map ›');c.append(go);c.onclick=()=>showSavedTrip(sv);
        {const acts=document.createElement('div');acts.className='jacts';acts.onclick=e=>e.stopPropagation();const fl=document.createElement('button');fl.className='jlbl fol';fl.textContent='▶ Start';fl.setAttribute('aria-label','Open this trip on the map and start the guide');fl.onclick=()=>followSaved(sv);acts.append(fl);c.append(acts)}
      }
      d.append(c);
    }
  };
  section(kind,kind==='trip'?'One-off trips':'Repeating journeys');
  }
  return drawSavedPage;
}
