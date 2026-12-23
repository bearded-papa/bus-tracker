// The lateness recorder page (Admin > The server > Bus history): is the quiet recorder running, how much it has saved, how well buses match the timetable,
// and a few small charts. Admin only; reads /api/history and has one switch. Wired like status.js (what it needs is passed in once, see initHistory in main.js).
export function initHistory(dep){
  const {api,hero,toastMsg}=dep;
  const when=t=>t?new Date(t*1000).toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'never';
  const ago=t=>{if(!t)return 'never';const s=Math.max(0,Math.round(Date.now()/1000-t));return s<90?s+' s ago':s<5400?Math.round(s/60)+' min ago':Math.round(s/3600)+' h ago'};
  const size=b=>b>1048576?(b/1048576).toFixed(1)+' MB':Math.round(b/1024)+' KB';
  const el=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e};
  const NS='http://www.w3.org/2000/svg';
  // One bar chart: values in a row, a label under the first, middle and last bar. Colours follow the page (currentColor), so dark mode needs nothing extra.
  function bars(vals,labels,title){
    const w=300,h=70,n=vals.length||1,bw=w/n,mx=Math.max(1,...vals);
    const s=document.createElementNS(NS,'svg');s.setAttribute('viewBox','0 0 '+w+' '+(h+16));s.setAttribute('role','img');s.setAttribute('aria-label',title);s.style.cssText='width:100%;height:auto;display:block;color:#1a73e8';
    vals.forEach((v,i)=>{const r=document.createElementNS(NS,'rect'),bh=Math.max(v?1.5:0,v/mx*h);r.setAttribute('x',i*bw+1);r.setAttribute('width',Math.max(1,bw-2));r.setAttribute('y',h-bh);r.setAttribute('height',bh);r.setAttribute('fill','currentColor');r.setAttribute('rx',2);const t=document.createElementNS(NS,'title');t.textContent=labels[i]+': '+v;r.append(t);s.append(r)});
    [0,Math.floor((n-1)/2),n-1].forEach((i,k)=>{if(!labels[i])return;const t=document.createElementNS(NS,'text');t.setAttribute('x',k===0?0:k===2?w:w/2);t.setAttribute('y',h+13);t.setAttribute('font-size','10');t.setAttribute('fill','currentColor');t.setAttribute('opacity','.7');t.setAttribute('text-anchor',k===0?'start':k===2?'end':'middle');t.textContent=labels[i];s.append(t)});
    return s;
  }
  async function drawHistoryPage(){
    const d=document.getElementById('phistory');d.innerHTML='';
    hero(d,'🕰','Bus history','A quiet recorder that saves how late each bus runs. Nothing here changes what the map or alerts do.','t-teal');
    const box=el('div','wncard');d.append(box);
    const row=(k,v,cls)=>{const r=el('div','strow');r.append(el('span',null,k));const b=el('b',cls||null,v);r.append(b);box.append(r)};
    let h=null,err='';
    try{h=await api('GET','/history')}catch(e){err=String(e&&e.message||e)}
    if(!h){row('Recorder',err.includes('404')?'the server needs updating for this page':'did not answer ('+err+')','stbad');return}
    const sum=el('div','stsum '+(h.on&&h.running&&!h.error?'stokc':'stbadc'));
    sum.append(el('b',null,!h.key?'No bus data key':!h.on?'Switched off':h.error?'Trouble':h.running?'Recording':'Starting'));
    sum.append(el('span',null,h.error?h.error:'last check '+ago(h.last_poll)+', newest bus '+ago(h.last_bus)));
    d.insertBefore(sum,box);
    row('Recording',h.on?'on':'off',h.on?'stok':'stbad');
    row('Stop times saved',String((h.rows||0).toLocaleString('en-GB')));
    row('Bus runs seen',String((h.runs||0).toLocaleString('en-GB')));
    row('File size',size(h.file_bytes||0));
    row('Last check',when(h.last_poll));
    row('Newest bus record',when(h.last_bus));
    row('Request boxes',String(h.tiles||0)+' every '+h.poll_seconds+' s');
    if(h.matched_share_inside!=null&&h.outside)row('Matched, buses starting inside your map area',Math.round(h.matched_share_inside*100)+'% ('+h.outside+' buses start outside it and cannot be matched)',h.matched_share_inside<.7?'stbad':'stok');
    if(h.matched_share!=null)row('Matched to a timetable trip',Math.round(h.matched_share*100)+'% ('+h.matched+' of '+(h.matched+h.unmatched)+' since the server started)',h.matched_share<.7?'stbad':'stok');
    row('Raw positions kept (2 days)',String((h.positions||0).toLocaleString('en-GB')));
    if(h.errors)row('Failed checks since start',String(h.errors));
    if(h.disk)row('Disk space free',(h.disk.free/1073741824).toFixed(1)+' GB of '+(h.disk.total/1073741824).toFixed(0)+' GB'+(h.disk.low?' (low)':''),h.disk.low?'stbad':'stok');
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
    if((h.hours||[]).length){   // rows saved in each of the last 24 hours: a dip or a hole is a gap in recording
      const c=el('div','wncard');c.append(el('b',null,'Stop times saved, last 24 hours'));
      const by={};h.hours.forEach(x=>by[x.h]=x.rows);const ks=Object.keys(by).map(Number),lo=Math.min(...ks),hi=Math.max(...ks),vals=[],lab=[];
      for(let i=lo;i<=hi;i++){vals.push(by[i]||0);lab.push(new Date((Math.floor(Date.now()/1000)-24*3600+i*3600)*1000).toLocaleTimeString('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'}))}
      c.append(bars(vals,lab,'Stop times saved per hour'));d.append(c);
    }
    if((h.days||[]).length>1){
      const c=el('div','wncard');c.append(el('b',null,'Stop times saved per day'));
      c.append(bars(h.days.map(x=>x.rows),h.days.map(x=>x.date.slice(5)),'Stop times saved per day'));d.append(c);
    }
    const c2=el('div','wncard');
    if(h.closed_day){
      const ds=h.day_status||{},tot=(ds.seen||0)+(ds.partly||0)+(ds.none||0)||1;
      c2.append(el('b',null,'Planned trips on '+h.closed_day));
      const t=el('div','strow');t.append(el('span',null,'Seen / partly seen / no sign of'));t.append(el('b',null,(ds.seen||0)+' / '+(ds.partly||0)+' / '+(ds.none||0)+'  ('+Math.round((ds.seen||0)/tot*100)+'% seen)'));c2.append(t);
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
      c.append(el('small',null,(h.suspect_total||0).toLocaleString('en-GB')+' stop times in the last 7 days were more than an hour late or 15 minutes early, which is probably a bus matched to the wrong trip. Most affected routes first; tell Build what you see here.'));
      h.suspects.forEach(o=>{const r=el('div','strow');r.append(el('span',null,'Route '+o.route+' ('+o.operator+') · e.g. '+o.stop));r.append(el('b',null,o.avg_late+' min on average · '+o.rows+' times, '+o.buses+' bus'+(o.buses===1?'':'es')));c.append(r)});d.append(c);
    }
    if(h.proof&&!h.proof.error){   // what makes the figures checkable: method log, chained daily hashes, match trend, timetable changes, too little data
      const p=h.proof,c=el('div','wncard');c.append(el('b',null,'Proof and checks'));
      c.append(el('small',null,'Nothing here changes the figures. It lets anyone check them: the rules are logged, each day is fingerprinted, and the raw rows can be downloaded.'));
      const rw=(k,v,cls)=>{const r=el('div','strow');r.append(el('span',null,k));r.append(el('b',cls||null,v));c.append(r)};
      rw('Matching rules',p.method_ok?'match the method log':'CHANGED without a log entry',p.method_ok?'stok':'stbad');
      rw('Daily hashes',p.chain.days?(p.chain.ok?'chain intact over '+p.chain.days+' days':'BROKEN at '+p.chain.bad):'none yet (first one after 04:00)',p.chain.days?(p.chain.ok?'stok':'stbad'):null);
      rw('Periods with no data',String(p.gap_count||0));
      if((p.method_log||[]).length){c.append(el('b',null,'Method log'));p.method_log.forEach(m=>{const r=el('div','strow');r.append(el('span',null,'v'+m.version+' · '+when(m.at)));r.append(el('b',m.version==='unlogged'?'stbad':null,m.what));c.append(r);c.append(el('small',null,'Why: '+m.why))})}
      if((p.trend||[]).length){c.append(el('b',null,'Match rate by day'));p.trend.forEach(t=>{const tot=t.matched+t.unmatched,r=el('div','strow');r.append(el('span',null,t.date));r.append(el('b',null,(tot?Math.round(t.matched/tot*100):0)+'% of '+tot.toLocaleString('en-GB')+' buses ('+t.outside+' start outside your area)'));c.append(r)})}
      if((p.timetables||[]).length){c.append(el('b',null,'Timetable files loaded'));p.timetables.forEach(t=>{const r=el('div','strow');r.append(el('span',null,when(t.at)));r.append(el('b',null,'dated '+t.date+' · '+t.trips.toLocaleString('en-GB')+' trips'));c.append(r)})}
      if((p.cannot_judge||[]).length){c.append(el('b',null,'Too little data to judge ('+p.cannot_judge_total+' routes)'));p.cannot_judge.forEach(t=>{const r=el('div','strow');r.append(el('span',null,'Route '+t.route));r.append(el('b',null,t.rows+' stop times in 7 days · '+t.trips+' planned trips'));c.append(r)})}
      if((p.hashes||[]).length){c.append(el('b',null,'Daily hashes (chained)'));p.hashes.slice(0,7).forEach(x=>{const r=el('div','strow');r.append(el('span',null,x.date+' · '+x.rows.toLocaleString('en-GB')+' rows'));const b=el('b',null,x.hash.slice(0,16)+'…');b.title=x.hash;r.append(b);c.append(r)})}
      const bar=el('div','ntbar');[['stop_times.csv','Every stop time (CSV)'],['gaps.csv','Gaps (CSV)'],['hashes.csv','Daily hashes (CSV)']].forEach(([f,t])=>{const l=el('a','jtool',t);l.href='api/history/'+f;l.setAttribute('download','');bar.append(l)});c.append(bar);
      d.append(c);
    }
    if(h.archive&&!h.archive.error){   // the nightly archive of raw positions and the checked snapshots
      const a=h.archive,c=el('div','wncard'),nowS=Math.floor(Date.now()/1000),day=86400;
      c.append(el('b',null,'Data archive'));
      c.append(el('small',null,'Every night after 03:30 the raw bus positions are copied into one file a month, then checked copies (snapshots) of the history file are made. Positions are only deleted from the history file once their copy has been counted.'));
      const lr=a.last;
      const rw=(k,v,cls)=>{const r=el('div','strow');r.append(el('span',null,k));r.append(el('b',cls||null,v));c.append(r)};
      rw('Last run',a.running?'running now':lr?(lr.ok?'OK · ':'FAILED · ')+when(lr.at)+' · '+(lr.copied||0).toLocaleString('en-GB')+' positions copied · '+lr.seconds+' s':'not run yet',a.running?null:lr?(lr.ok?'stok':'stbad'):null);
      if(lr&&lr.error)c.append(el('small','stbad',lr.error));
      rw('Archived up to',a.archived_to?when(a.archived_to):'nothing yet');
      rw('Archive size',size(a.total_bytes||0)+(a.growth!=null?' · about '+size(Math.max(0,a.growth))+' a day':''));
      if(h.disk)rw('Disk space free',(h.disk.free/1073741824).toFixed(1)+' GB'+(h.disk.low?' (low)':''),h.disk.low?'stbad':'stok');
      rw('Copied by your other machine',a.fetch_state==='never'?'never (it should touch '+a.marker+')':ago(a.fetched),a.fetch_state==='red'?'stbad':a.fetch_state==='amber'?'stwarn':a.fetch_state==='never'?null:'stok');
      rw('Restore test',a.restore_tested?(a.restore_due?'due · last '+when(a.restore_tested):'done '+when(a.restore_tested)):'due: never done',a.restore_due?'stbad':'stok');
      const sn=(a.snapshots||[]).slice(-7).reverse();
      if(sn.length){c.append(el('b',null,'Latest snapshots'));sn.forEach(s=>{const r=el('div','strow');r.append(el('span',null,s.name+' · '+when(s.at)+' · '+size(s.bytes)));r.append(el('b',s.ok?'stok':'stbad',s.ok?'check OK':s.check));c.append(r)})}
      const bar=el('div','ntbar');
      const run=el('button','jtool',a.running?'Running…':'Run now');run.disabled=!!a.running;run.onclick=async()=>{run.disabled=true;try{await api('POST','/history/archive',{run:true});toastMsg('Started: refresh in a minute')}catch(e){toastMsg('Could not start it')}};bar.append(run);
      const rt=el('button','jtool','I tested a restore');rt.onclick=async()=>{rt.disabled=true;try{await api('POST','/history/archive',{restore_tested:true});toastMsg('Noted');drawHistoryPage()}catch(e){toastMsg('Could not save');rt.disabled=false}};bar.append(rt);
      (a.files||[]).forEach(f=>{const l=el('a','jtool',f.month+' (CSV, '+size(f.bytes)+' file)');l.href='api/history/archive/'+f.month+'.csv';l.setAttribute('download','');bar.append(l)});
      c.append(bar);c.append(el('small',null,'To check a restore: copy a snapshot out of the backups folder, open it with sqlite3 and look at a few rows, then press the button. It is due every 30 days.'));
      d.append(c);
    }
    const c4=el('div','wncard');c4.append(el('b',null,'Messages and download'));
    const nt=h.notes||{};
    const nsw=(txt,key)=>{const b=el('button','jtool',txt+': '+(nt[key]?'on':'off'));b.onclick=async()=>{b.disabled=true;try{await api('POST','/history',{[key]:!nt[key]});drawHistoryPage()}catch(e){toastMsg('Could not save');b.disabled=false}};return b};
    c4.append(el('small',null,'Admins get a message if no bus is saved for 30 minutes, or the disk is nearly full, and a daily summary each morning.'));
    const nb=el('div','ntbar');nb.append(nsw('Quiet or full-disk message','stale'),nsw('Daily summary','daily'));c4.append(nb);
    const dl=el('div','ntbar');[[1,'Download 1 day (CSV)'],[7,'Download 7 days (CSV)']].forEach(([n,t])=>{const a=el('a','jtool',t);a.href='api/history/export.csv?days='+n;a.setAttribute('download','');dl.append(a)});c4.append(dl);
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
