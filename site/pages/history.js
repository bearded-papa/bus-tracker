// The lateness recorder page (Admin > The server > Bus history): is the quiet recorder running, how much it has saved, how well buses match the timetable,
// and a few small charts. Admin only; reads /api/history and has one switch. Wired like status.js (what it needs is passed in once, see initHistory in main.js).
export function initHistory(dep){
  const {api,hero,toastMsg}=dep;
  const when=t=>t?new Date(t*1000).toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'never';
  const ago=t=>{if(!t)return 'never';const s=Math.max(0,Math.round(Date.now()/1000-t));return s<90?s+' s ago':s<5400?Math.round(s/60)+' min ago':Math.round(s/3600)+' h ago'};
  const size=b=>b>1048576?(b/1048576).toFixed(1)+' MB':Math.round(b/1024)+' KB';
  const el=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e};
  async function drawHistoryPage(){
    const d=document.getElementById('phistory');d.innerHTML='';
    hero(d,'🕰','Bus history','A quiet recorder that saves how late each bus runs. Nothing here changes what the map or alerts do.','t-teal');
    const box=el('div','wncard');d.append(box);
    const row=(k,v,cls)=>{const r=el('div','strow');r.append(el('span',null,k));const b=el('b',cls||null,v);r.append(b);box.append(r)};
    let h=null,err='';
    try{
      h=await api('GET','/history');
      if(h&&h.pending){const w=el('div','wncard');w.append(el('small',null,'Working out the figures from a big file. This takes a few seconds the first time.'));d.append(w);
        for(let i=0;h&&h.pending&&i<30;i++){await new Promise(r=>setTimeout(r,3000));h=await api('GET','/history')}
        w.remove();if(h&&h.pending){h=null;err='still working it out, try again in a minute'}}
    }catch(e){err=String(e&&e.message||e)}
    if(!h){row('Recorder',err.includes('404')?'the server needs updating for this page':'did not answer ('+err+')','stbad');return}
    const sum=el('div','stsum '+(h.on&&h.running&&!h.error?'stokc':'stbadc'));
    sum.append(el('b',null,!h.key?'No bus data key':!h.on?'Switched off':h.error?'Trouble':h.running?'Recording':'Starting'));
    sum.append(el('span',null,h.error?h.error:'last check '+ago(h.last_poll)+', newest bus '+ago(h.last_bus)));
    d.insertBefore(sum,box);
    const ml=(h.proof&&h.proof.method_log||[]).filter(m=>m.version!=='1');
    if(ml.length){   // each change to the recorder's rules, newest first: figures before and after one are not like for like
      const wc=el('div','wncard');wc.append(el('b',null,'What changed in the recorder'));
      wc.append(el('small',null,'Figures saved before a change were worked out with the older rules.'));
      ml.slice().reverse().slice(0,5).forEach(m=>{const dt=el('details');const sm=el('summary',null,when(m.at)+' · '+(/^\d+$/.test(m.version)?'version '+m.version:m.version));sm.style.cssText='cursor:pointer;font-weight:600;padding:4px 0';dt.append(sm);dt.append(el('small',null,m.what));dt.append(el('small',null,'Why: '+m.why));wc.append(dt)});
      d.insertBefore(wc,box);
    }
    row('Recording',h.on?'on':'off',h.on?'stok':'stbad');
    row('Last check',when(h.last_poll));
    row('Newest bus record',when(h.last_bus));
    row('Request boxes',String(h.tiles||0)+' every '+h.poll_seconds+' s');
    if(h.feedcounts&&(h.feedcounts.jumps||h.feedcounts.day_fixed))row('Since the server started: leaps ignored · dates corrected',(h.feedcounts.jumps||0)+' · '+(h.feedcounts.day_fixed||0));
    if(h.matched_share_inside!=null&&h.outside)row('Matched, buses starting inside your map area',Math.round(h.matched_share_inside*100)+'% ('+h.outside+' buses start outside it and cannot be matched)',h.matched_share_inside<.7?'stbad':'stok');
    if(h.matched_share!=null)row('Matched to a timetable trip',Math.round(h.matched_share*100)+'% ('+h.matched+' of '+(h.matched+h.unmatched)+' since the server started)',h.matched_share<.7?'stbad':'stok');
    if(h.errors)row('Failed checks since start',String(h.errors));
    if(h.plan){   // the data-gathering plan: a countdown and what to do at each check-in (admins also get a message when each one is due)
      const pl=h.plan,c=el('div','wncard');c.append(el('b',null,'Data-gathering plan'));
      const day=86400,nowS=Math.floor(Date.now()/1000);
      c.append(el('small',null,pl.since?'Started '+when(pl.since)+'. Day '+Math.min(99,Math.floor((nowS-pl.since)/day)+1)+' of 14.':'Starts when the first bus is saved.'));
      pl.stages.forEach(g=>{const due=g.due&&nowS>=g.due,left=g.due-nowS,r=el('div','strow');r.append(el('span',null,(due?'✓ ':'○ ')+g.title));
        r.append(el('b',due?'stok':null,!g.due?'day '+g.days:due?'due now':'in '+(left>=day?Math.ceil(left/day)+' days':Math.max(1,Math.round(left/3600))+' h')));c.append(r);
        if(!g.due||nowS<g.due+3*day)c.append(el('small',null,g.todo))});
      d.append(c);
    }
    const bar=el('div','ntbar');d.append(bar);
    const sw=el('button','jtool',h.on?'Switch recording off':'Switch recording on');sw.onclick=async()=>{sw.disabled=true;try{await api('POST','/history',{on:!h.on});toastMsg(h.on?'Recording switched off':'Recording switched on')}catch(e){toastMsg('Could not change it')}drawHistoryPage()};bar.append(sw);
    const rf=el('button','jtool','Refresh');rf.onclick=()=>drawHistoryPage();bar.append(rf);
    const c2=el('div','wncard');
    if(h.closed_day){
      const ds=h.day_status||{},tot=(ds.seen||0)+(ds.partly||0)+(ds.none||0)||1;
      c2.append(el('b',null,'Planned trips on '+h.closed_day));
      const t=el('div','strow');t.append(el('span',null,'Seen / partly seen / no sign of'));t.append(el('b',null,(ds.seen||0)+' / '+(ds.partly||0)+' / '+(ds.none||0)+'  ('+Math.round((ds.seen||0)/tot*100)+'% seen)'));c2.append(t);
      if(h.notfeed&&h.notfeed.seen_share!=null&&h.notfeed.trips){const u=el('div','strow');u.append(el('span',null,'Seen, leaving out routes the feed never names'));u.append(el('b',null,Math.round(h.notfeed.seen_share*100)+'%'));c2.append(u)}
      c2.append(el('small',null,'"No sign of" is not "did not run": a bus whose tracker was off, or that left the downloaded areas, counts here too. Routes with the most missing first.'));
      (h.routes||[]).slice(0,12).forEach(r=>{
        const line=el('div','strow');line.append(el('span',null,'Route '+r.route));
        const w=el('b',null,r.seen+' seen · '+r.partly+' part · '+r.none+' none');line.append(w);c2.append(line);
        if(r.live_name===false||r.op_lines){const x=el('small',null,r.live_name?'The live feed does use this name, but no trip matched.':'The live feed has no bus called "'+r.route+'" yet'+(r.op?' ('+r.op+' lines it does show: '+((r.op_lines||[]).join(', ')||'none')+')':'')+'.');c2.append(x)}
        const bar=el('div');bar.style.cssText='display:flex;height:6px;border-radius:3px;overflow:hidden;margin:0 0 4px;background:#8884';
        [[r.seen,'#188038'],[r.partly,'#f9ab00'],[r.none,'#d93025']].forEach(([n,col])=>{const s=el('i');s.style.cssText='display:block;width:'+(n/Math.max(1,r.trips)*100)+'%;background:'+col;bar.append(s)});c2.append(bar);
      });
    }else{c2.append(el('b',null,'Planned trips'));c2.append(el('small',null,'The first count appears after 04:00 tomorrow, when the day is over.'))}
    d.append(c2);
    if(h.notfeed&&h.notfeed.routes&&h.notfeed.routes.length){   // routes the live feed never names: no bus can be seen for them
      const nf=h.notfeed,c=el('div','wncard');c.append(el('b',null,'Not in the live feed'));
      c.append(el('small',null,(nf.n||nf.routes.length)+' routes ('+nf.trips+' of '+nf.of+' planned trips on '+h.closed_day+') use a name that the live feed has not shown since the server started, so no bus can be seen for them. They are counted here, not as missing buses, and left out of the adjusted percentage above.'));
      nf.routes.forEach(r=>{const w=el('div','strow');w.append(el('span',null,'Route '+r.route+(r.op?' ('+r.op+')':'')));w.append(el('b',null,r.trips+' trip'+(r.trips===1?'':'s')));c.append(w)});d.append(c);
    }
    if(h.punctuality&&(h.punctuality.worst||[]).length){   // routes with at least 100 usable stop times in 7 days, suspect times left out
      const c=el('div','wncard');c.append(el('b',null,'Routes by punctuality, last 7 days'));
      c.append(el('small',null,h.punctuality.routes+' routes have enough times to judge. Early days include times saved before the recorder fixes, so treat this as provisional.'));
      const part=(t,l)=>{if(!l.length)return;c.append(el('small',null,t));l.forEach(o=>{const r=el('div','strow');r.append(el('span',null,'Route '+o.route+' ('+o.operator+')'));r.append(el('b',o.on_time<.6?'stbad':null,Math.round(o.on_time*100)+'% on time · '+(o.avg_late>0?o.avg_late+' min late':Math.abs(o.avg_late)+' min early')+' · '+o.rows+' times'));c.append(r)})};
      part('Least punctual',h.punctuality.worst);part('Most punctual',h.punctuality.best);d.append(c);
    }
    if((h.operators||[]).length){   // last 7 days by bus company: on time = from a minute early to five minutes late
      const c=el('div','wncard');c.append(el('b',null,'By bus company, last 7 days'));
      h.operators.forEach(o=>{const r=el('div','strow');r.append(el('span',null,o.op+' ('+o.rows.toLocaleString('en-GB')+' stop times)'));r.append(el('b',o.on_time<.7?'stbad':null,Math.round(o.on_time*100)+'% on time · '+(o.avg_late>0?o.avg_late+' min late':Math.abs(o.avg_late)+' min early')+' on average'));c.append(r)});
      c.append(el('small',null,'On time means from 1 minute early to 5 minutes late. Only companies with at least 20 saved stop times are shown.'));d.append(c);
    }
    if((h.stops||[]).length){
      const c=el('div','wncard');c.append(el('b',null,'Stops where buses run latest, last 7 days'));
      h.stops.forEach(o=>{const r=el('div','strow');r.append(el('span',null,o.stop));r.append(el('b',null,o.avg_late+' min on average ('+o.rows+')'));c.append(r)});d.append(c);
    }
    if((h.suspects||[]).length){   // far too early or late to be real: probably matched to the wrong trip, and left out of the averages above
      const c=el('div','wncard');c.append(el('b',null,'Suspect times (not in the averages)'));
      Object.keys(h.shifts||{}).forEach(op=>c.append(el('small',null,'Planned times for '+op+' are corrected by +'+Math.round(h.shifts[op]/60)+' min: the feed gives them an hour early, and about every bus of that company only fits the timetable with the hour added. Runs saved before this was switched on are not changed.')));
      c.append(el('small',null,(h.suspect_total||0).toLocaleString('en-GB')+' stop times in the last 7 days were more than an hour late or 15 minutes early, which is probably a bus matched to the wrong trip. Most affected routes first; tell Build what you see here.'));
      const hm=t=>new Date(t*1000).toLocaleTimeString('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'});
      const showExample=async(route,bt,box,label)=>{
        bt.disabled=true;bt.textContent='Loading…';
        try{
          const x=await api('GET','/history/example?route='+encodeURIComponent(route));box.innerHTML='';box.hidden=false;
          if(!x.rows||!x.rows.length)box.append(el('small',null,'No example found in the last 7 days.'));
          else{
            box.append(el('small',null,'Route '+x.route+' · bus '+x.vehicle+' · planned start '+hm(x.aimed)+' from '+x.origin+' · '+x.suspect_rows+' suspect stop times on this run'+(x.seen&&x.seen.length?' · seen '+hm(x.seen[0])+' to '+hm(x.seen[1])+' ('+x.seen[2]+' checks)':'')));
            x.rows.forEach(q=>{const w=el('div','strow');w.append(el('span',null,q.idx+'. '+q.stop+' · planned '+hm(q.planned)+', recorded '+hm(q.actual)));w.append(el('b',q.suspect?'stbad':null,(q.late>0?'+':'')+q.late+' min'));box.append(w)});
            if(x.sent&&Object.keys(x.sent).length)box.append(el('small',null,'What the feed said about this run: '+Object.keys(x.sent).map(k=>k+' '+x.sent[k]).join(' · ')));
            if(x.trip_starts&&x.trip_starts.length)box.append(el('small',null,'Timetable trips of this route from the same first stop near then: '+x.trip_starts.map(hm).join(', ')));
            box.append(el('small',null,'Planned is the timetable time at that stop. If every stop is out by the same amount the bus was matched to a trip that runs at another time or pattern; if only some are, the position along the route was misjudged.'));
          }
          bt.textContent='Hide the example';
        }catch(e){box.innerHTML='';box.hidden=false;box.append(el('small','stbad','Could not load the example.'));bt.textContent=label}
        bt.disabled=false;
      };
      h.suspects.forEach(o=>{
        const r=el('div','strow');r.append(el('span',null,'Route '+o.route+' ('+o.operator+') · e.g. '+o.stop));r.append(el('b',null,o.avg_late+' min on average · '+o.rows+' times, '+o.buses+' bus'+(o.buses===1?'':'es')));c.append(r);
        if(o.share!=null)c.append(el('small',o.share>=.2?'stbad':null,Math.round(o.share*100)+'% of this route\'s times in the last 7 days are suspect'+(o.share>=.2?': do not trust its averages yet.':'.')));
        const bt=el('button','jtool','Show an example run');bt.style.cssText='margin:2px 0 6px;font-size:12px';const box=el('div','hexbox');box.hidden=true;c.append(bt);c.append(box);
        bt.onclick=()=>{if(box.firstChild){box.innerHTML='';box.hidden=true;bt.textContent='Show an example run';return}showExample(o.route,bt,box,'Show an example run')};
      });
      const pr=el('div','strow');pr.append(el('span',null,'Any other route'));const inp=el('input');inp.placeholder='e.g. 9C';inp.style.cssText='width:80px;margin:0 6px;font-size:12px';pr.append(inp);
      const pb=el('button','jtool','Show an example run');pb.style.cssText='font-size:12px';pr.append(pb);const pbox=el('div','hexbox');pbox.hidden=true;c.append(pr);c.append(pbox);
      pb.onclick=()=>{const r=inp.value.trim();if(!r)return;showExample(r,pb,pbox,'Show an example run')};
      d.append(c);
    }
    if(h.suspect_days&&h.suspect_days.length){   // the suspect share for each day: after a recorder change the newer days should fall
      const c=el('div','wncard');c.append(el('b',null,'Suspect times by day'));
      c.append(el('small',null,'The share of each day\'s saved stop times that are more than an hour late or 15 minutes early. After a recorder change, the newer days should fall. Today is still filling up.'));
      const day=t=>{const [y,m,dd]=t.split('-');return new Date(Date.UTC(+y,+m-1,+dd)).toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'short'})};
      const top=Math.max(.1,...h.suspect_days.map(x=>x.share||0));
      h.suspect_days.forEach(x=>{
        const r=el('div','sdrow');r.append(el('span',null,day(x.date)));
        const bar=el('span','sdbar'),fill=el('i',null);fill.style.width=Math.round(((x.share||0)/top)*100)+'%';bar.append(fill);r.append(bar);
        r.append(el('b',null,x.share==null?'n/a':(x.share*100).toFixed(1)+'%'));c.append(r);
        if(x.worst&&x.worst.length)c.append(el('small','sdworst','Worst: '+x.worst.map(w=>'route '+w.route+' '+Math.round(w.share*100)+'%').join(', ')+' · '+x.rows.toLocaleString('en-GB')+' times'));
      });d.append(c);
    }
    {   // a plain-text report for checking the recorder, and a prompt for anyone who wants their own Claude to read it
      const c=el('div','wncard');c.append(el('b',null,'Check report'));
      c.append(el('small',null,'One plain-text page with what is needed to check the recorder: versions, match rates, suspect times per day and route, gaps and copy state. It holds no bus positions and no personal data.'));
      const msg=el('small',null,'');msg.setAttribute('role','status');
      const fetchText=async()=>{const r=await fetch('api/history/check.txt',{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw new Error('HTTP '+r.status);return r.text()};
      const copy=async(txt,label)=>{try{await navigator.clipboard.writeText(txt);msg.textContent=label+' copied.'}catch(e){msg.textContent='Could not copy. Use Download instead.'}};
      const bar=el('div','ntbar'),cp=el('button','jtool','Copy report'),dl=el('button','jtool','Download .txt');
      cp.onclick=async()=>{cp.disabled=true;try{await copy(await fetchText(),'Report')}catch(e){msg.textContent='Could not load the report.'}cp.disabled=false};
      dl.onclick=async()=>{dl.disabled=true;try{const b=new Blob([await fetchText()],{type:'text/plain'});const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='bus-history-check.txt';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),2000);msg.textContent='Report downloaded.'}catch(e){msg.textContent='Could not load the report.'}dl.disabled=false};
      bar.append(cp,dl);c.append(bar,msg);
      const dt=el('details','arcdet');dt.append(el('summary',null,'Ask your own Claude to check it'));
      dt.append(el('small',null,'Copy the report, paste it into a chat with any AI assistant, and paste the prompt below above it. The assistant can then say what looks wrong and what to look at next. It only sees what is in the report. It cannot reach your server, and it cannot tell whether a fix works on your real timetable, so treat its answer as a lead to check, not a verdict.'));
      const PROMPT=['You are helping check a bus lateness recorder. The recorder follows live buses and saves, for every stop, the time the bus passed against the timetable. Below is its check report.','','Please:','1. Say whether recording looks healthy (last check, gaps, errors).','2. Say whether the match rates look normal. About 95% inside the map area and about 70% to a timetable trip is typical.','3. Look at the suspect share per day. A suspect time is more than an hour late or 15 minutes early and is probably a bus matched to the wrong trip. Did the share fall on days after a recorder version changed? Name the routes that stay high and what their average suggests: about 60 or 70 minutes means a wrong hour, about a whole day means a wrong date, negative values mean a leap along the trip.','4. List anything odd in the gaps, and whether a gap at midnight repeats on later days.','5. Finish with at most three things to check next, most useful first. Say clearly what you cannot tell from the report.','','Report:'].join('\n');
      const pre=el('pre','sdprompt',PROMPT);dt.append(pre);
      const cpp=el('button','jtool','Copy the prompt');cpp.onclick=()=>copy(PROMPT,'Prompt');dt.append(cpp);c.append(dt);d.append(c);
    }
    if(h.archive&&!h.archive.error){   // the full archive view has its own page
      const a=h.archive,c=el('div','wncard');c.append(el('b',null,'Data archive'));c.append(el('small',null,'What is saved and how big it is, the disk, proof and checks, backups, downloads and the tuning flush are all on the Data archive page.'));
      const lr=a.last,r=el('div','strow');r.append(el('span',null,'Last nightly run'));r.append(el('b',lr?(lr.ok?'stok':'stbad'):null,lr?(lr.ok?'OK · ':'FAILED · ')+when(lr.at):'not run yet'));c.append(r);
      const bar=el('div','ntbar'),go=el('button','jtool','Open the Data archive page');go.onclick=()=>dep.open('archive');bar.append(go);c.append(bar);d.append(c);
    }
    const c4=el('div','wncard');c4.append(el('b',null,'Messages'));
    const nt=h.notes||{};
    const nsw=(txt,key)=>{const b=el('button','jtool',txt+': '+(nt[key]?'on':'off'));b.onclick=async()=>{b.disabled=true;try{await api('POST','/history',{[key]:!nt[key]});drawHistoryPage()}catch(e){toastMsg('Could not save');b.disabled=false}};return b};
    c4.append(el('small',null,'Admins get a message if no bus is saved for 30 minutes, or the disk is nearly full, and a daily summary each morning.'));
    const nb=el('div','ntbar');nb.append(nsw('Quiet or full-disk message','stale'),nsw('Daily summary','daily'));c4.append(nb);
    d.append(c4);
    if((h.unmatched_routes||[]).length){
      const c=el('div','wncard');c.append(el('b',null,'Buses not matched to a timetable trip'));
      c.append(el('small',null,'Since the server started, by bus line. The reason is the most common one for that line. If a line you know is in your timetable shows here, tell Build: that is the first thing to fix.'));
      h.unmatched_routes.forEach(o=>{const r=el('div','strow');const WHY={area:'starts outside your map area',line:'route not in the timetable',start:'no trip from that first stop',time:'start time more than 2 min off',operator:'different company'};r.append(el('span',null,'Route '+o.route+(o.operator?' ('+o.operator+')':'')+(o.why?' · '+(WHY[o.why]||o.why):'')));r.append(el('b',null,o.buses+' bus'+(o.buses===1?'':'es')));c.append(r)});d.append(c);
    }
    const c3=el('div','wncard');c3.append(el('b',null,'Times recording stopped'));
    if(!(h.gaps||[]).length)c3.append(el('small',null,'None yet. Times in a gap should be left out of any figures.'));
    (h.gaps||[]).forEach(g=>{const r=el('div','strow');r.append(el('span',null,when(g.from)+' to '+when(g.to)));r.append(el('b',null,g.why));c3.append(r)});
    d.append(c3);
  }
  return drawHistoryPage;
}
