// The Data archive page (Admin > The server > Data archive): is last night's copy fine, what is held and how fast it grows, how much disk is left,
// the checked snapshots, whether your other machine has fetched the files, and downloads. Admin only; reads /api/history. Set up once from main.js.
export function initArchive(dep){
  const {api,hero,toastMsg}=dep;
  const when=t=>t?new Date(t*1000).toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'never';
  const ago=t=>{if(!t)return 'never';const s=Math.max(0,Math.round(Date.now()/1000-t));return s<90?s+' s ago':s<5400?Math.round(s/60)+' min ago':s<172800?Math.round(s/3600)+' h ago':Math.round(s/86400)+' days ago'};
  const size=b=>b>=1073741824?(b/1073741824).toFixed(1)+' GB':b>=1048576?(b/1048576).toFixed(1)+' MB':Math.round(b/1024)+' KB';
  const num=n=>(n||0).toLocaleString('en-GB');
  const el=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e};
  const NS='http://www.w3.org/2000/svg';
  const compact=n=>n>=1e6?(n/1e6).toFixed(n>=1e7?0:1)+'M':n>=1e3?(n/1e3).toFixed(n>=1e4?0:1)+'k':String(Math.round(n));
  // One chart, bars or a line (colours follow the page). Values sit above bars when there are few; the top of the scale is printed; the labels under it are every one when
  // there are few, else the first, middle and last. opts.max fixes the top of the scale (100 for percentages).
  function chart(kind,vals,labels,title,fmt,opts){
    fmt=fmt||compact;opts=opts||{};
    const w=300,h=84,top=14,bot=16,n=vals.length,mx=Math.max(opts.max||0,...vals,1),x0=0;
    const sv=document.createElementNS(NS,'svg');sv.setAttribute('viewBox','0 0 '+w+' '+(h+top+bot));sv.setAttribute('role','img');sv.setAttribute('aria-label',title);sv.style.cssText='width:100%;height:auto;display:block;margin:2px 0 4px';
    const mk=(t,at)=>{const e=document.createElementNS(NS,t);for(const k in at)e.setAttribute(k,at[k]);sv.append(e);return e};
    const txt=(x,y,t,anchor,o)=>{const e=mk('text',{x,y,'font-size':'9','fill':'currentColor','opacity':o||'.7','text-anchor':anchor||'middle'});e.textContent=t;return e};
    const Y=v=>top+h-v/mx*h;
    mk('line',{x1:0,x2:w,y1:top+h,y2:top+h,stroke:'currentColor','stroke-opacity':'.25'});
    mk('line',{x1:0,x2:w,y1:top,y2:top,stroke:'currentColor','stroke-opacity':'.12','stroke-dasharray':'3 3'});
    txt(0,top-3,fmt(mx),'start','.55');
    const slot=w/n,cx=i=>kind==='bars'?slot*(i+.5):(n>1?i/(n-1)*(w-12)+6:w/2);
    if(kind==='bars'){
      const bw=Math.min(slot*.7,34);
      vals.forEach((v,i)=>{const bh=Math.max(v?1.5:0,v/mx*h),r=mk('rect',{x:cx(i)-bw/2,y:top+h-bh,width:bw,height:bh,rx:2,fill:'currentColor',opacity:'.5'});const t=document.createElementNS(NS,'title');t.textContent=labels[i]+': '+fmt(v);r.append(t);if(n<=8)txt(cx(i),Math.max(top+8,top+h-bh-3),fmt(v),'middle','.9')});
    }else{
      mk('path',{d:'M'+vals.map((v,i)=>cx(i).toFixed(1)+' '+Y(v).toFixed(1)).join(' L'),fill:'none',stroke:'currentColor','stroke-width':'2','stroke-linejoin':'round','stroke-linecap':'round'});
      vals.forEach((v,i)=>{if(n<=16||i===n-1){const c=mk('circle',{cx:cx(i),cy:Y(v),r:i===n-1?3.5:2.2,fill:'currentColor'});const t=document.createElementNS(NS,'title');t.textContent=labels[i]+': '+fmt(v);c.append(t)}});
      txt(Math.min(w-2,cx(n-1)),Math.max(top+8,Y(vals[n-1])-6),fmt(vals[n-1]),'end','.95');
    }
    (n<=8?vals.map((_,i)=>i):[0,Math.floor((n-1)/2),n-1]).forEach((i,k,arr)=>{if(!labels[i])return;const anc=n<=8?'middle':k===0?'start':k===arr.length-1?'end':'middle';txt(n<=8?cx(i):k===0?0:k===arr.length-1?w:w/2,h+top+12,labels[i].length===10?labels[i].slice(5):labels[i],anc)});
    return sv;
  }
  // A chart in a card of its own, or a plain "building up" note while there is too little data to say anything.
  function chartCard(d,title,caption,kind,vals,labels,fmt,opts,min){
    const c=el('div','wncard');c.append(el('b',null,title));if(caption)c.append(el('small',null,caption));
    if(vals.length<(min||2))c.append(el('small',null,'Building up: this chart appears once there are '+(min||2)+' days of data (so far '+vals.length+').'));
    else c.append(chart(kind,vals,labels,title,fmt,opts));
    d.append(c);
  }
  async function drawArchivePage(){
    const d=document.getElementById('parchive');d.innerHTML='';d.classList.add('arcpage');
    hero(d,'🗄','Data archive','Where the bus record is kept, how safe it is, and how to get a copy. Nothing here changes what the map or alerts do.','t-teal');
    let h=null,err='';
    try{
      h=await api('GET','/history');
      if(h&&h.pending){const w=el('div','wncard');w.append(el('small',null,'Working out the figures from a big file. This takes a few seconds the first time.'));d.append(w);
        for(let i=0;h&&h.pending&&i<30;i++){await new Promise(r=>setTimeout(r,3000));h=await api('GET','/history')}
        w.remove();if(h&&h.pending){h=null;err='still working it out, try again in a minute'}}
    }catch(e){err=String(e&&e.message||e)}
    const a=h&&h.archive;
    if(!a||a.error){const c=el('div','wncard');c.append(el('small',null,!h?(err.includes('404')?'The server needs updating for this page.':'The server did not answer ('+err+').'):'The archive is not available yet: '+((a&&a.error)||'the server needs updating')));d.append(c);return}
    const lr=a.last,disk=h.disk,sn=(a.snapshots||[]).slice().reverse();
    const bad=[],warn=[];
    if(lr&&!lr.ok)bad.push('Last night\'s run failed');
    if(sn.some(s=>!s.ok))bad.push('A snapshot failed its check');
    if(disk&&disk.low)bad.push('Disk space is low');
    if(a.fetch_state==='red')bad.push('No copy of the archive has been made for a while');
    if(!lr)warn.push('The first nightly run has not happened yet');
    if(a.fetch_state==='amber'||a.fetch_state==='never')warn.push(a.fetch_state==='never'?'The archive has not been copied anywhere yet':'The latest copy is a little old');
    if(a.restore_due)warn.push('A restore test is due');
    const st=bad.length?'bad':warn.length?'warn':'ok';
    const sum=el('div','stsum '+(st==='ok'?'stokc':st==='warn'?'stwarnc':'stbadc'));
    sum.append(el('b',null,st==='ok'?'All good':st==='warn'?'Needs a look':'Needs attention'));
    const all=bad.concat(warn);sum.append(el('span',null,all.length?all.join(' · '):'Copied, checked and fetched'));
    d.append(sum);

    // What is kept, and why: every kind of data, where it lives, how long, and what it is for
    {
      const k=a.kept||{records:[],proof:null,timetables:{count:0,bytes:0,last:null}},kc=el('details','wncard arckept');const ks=el('summary',null,'What is kept, and why');kc.append(ks);ks.append(el('small',null,' 4 kept for good, tap to read'));
      kc.append(el('small',null,'Four things are kept for good, so any figure can be checked years later. The snapshots are only a safety net. Nothing is thrown away to save space.'));
      const row=(title,tag,tagcls,what,why,now)=>{const r=el('div','keeprow'),t=el('div','keephead');t.append(el('b',null,title));t.append(el('span','keeptag '+tagcls,tag));r.append(t);r.append(el('small',null,what));const w=el('small',null);w.append(el('i',null,'Why: '));w.append(document.createTextNode(why));r.append(w);if(now){const n=el('small','keepnow',now);r.append(n)}kc.append(r)};
      const pf=a.files||[],pm=pf.length,rec=k.records||[],rd=rec.reduce((x,e)=>x+e.days,0),rst=rec.reduce((x,e)=>x+e.stop_times,0),tt=k.timetables||{};
      row('1. Raw bus positions','Kept for good','stok','Every position the feed gave, copied nightly into one file per month once it is over 48 hours old (positions-YYYY-MM).','They are the evidence. Anyone can re-run the matching on them if the rules change or someone doubts a figure.',pm?pm+' month'+(pm>1?'s':'')+' held, '+size(a.total_bytes):'Nothing copied yet: the first copy is made on a night after the data is 48 hours old.');
      row('2. Stop times, runs and trips','Kept for good','stok','Every stop time we saved, with each bus run and each planned trip, copied nightly for finished days (records-YYYY-MM).','Every percentage on every page is counted from these rows. Until now they only lived in the history file and its 7 snapshots.',rec.length?num(rst)+' stop times over '+rd+' finished day'+(rd===1?'':'s')+' in '+rec.length+' file'+(rec.length>1?'s':'')+', '+size(rec.reduce((x,e)=>x+e.bytes,0)):'Nothing exported yet: the first export is made tonight.');
      row('3. Proof records','Kept for good','stok','The method log, daily hashes, gaps, flush log and timetable log, rewritten nightly (proof.sqlite). A few KB.','They show the rules never changed quietly, no day was edited, and every period with no data is on record.',k.proof?'Written '+ago(k.proof.at)+', '+size(k.proof.bytes):'Not written yet: tonight.');
      row('4. Timetable files','Kept for good','stok','A compressed copy of the timetable file whenever its content changes (timetables/).','A bus is only late or early against the plan of that day. Timetables change, so without the file in use then, an old figure cannot be re-checked.',tt.count?tt.count+' cop'+(tt.count>1?'ies':'y')+' kept, '+size(tt.bytes)+(tt.last?', latest dated '+tt.last.date:''):'Not copied yet: tonight.');
      row('Safety snapshots','Safety net only','stwarn','7 rolling, integrity-checked copies of the whole history file. The oldest is deleted each night.','They protect against a damaged file or a mistake. They are not an archive: copies 1 to 4 are, and need your other machine to hold them too.',(a.snapshots||[]).filter(x=>x.name==='history').length+' held');
      const nt=el('small',null,'Not kept on purpose: positions younger than 48 hours (they are in the live file until copied) and days you flush from the tuning period. Those flushes are in the flush log, with your reason, and the flushed days are also removed from copy 2 on the next nightly run.');kc.append(nt);
      d.append(kc);
    }

    // Last night's run
    const run=el('div','wncard');run.append(el('b',null,'Last night\'s run'));
    const rw=(c,k,v,cls)=>{const r=el('div','strow');r.append(el('span',null,k));r.append(el('b',cls||null,v));c.append(r)};
    rw(run,'Result',a.running?'running now':lr?(lr.ok?'OK':'FAILED'):'not run yet',a.running?null:lr?(lr.ok?'stok':'stbad'):null);
    if(lr){rw(run,'Finished',when(lr.at));rw(run,'Positions copied',num(lr.copied));rw(run,'Took',lr.seconds+' s')}
    if(lr&&lr.error)run.append(el('small','stbad',lr.error));
    rw(run,'Archived up to',a.archived_to?when(a.archived_to):'nothing yet');
    d.append(run);

    // What we hold: big numbers
    const hold=el('div','wncard');hold.append(el('b',null,'What we hold'));
    const grid=el('div','arcgrid');
    const big=(n,t)=>{const x=el('div','arcbig');x.append(el('b',null,n));x.append(el('span',null,t));grid.append(x)};
    big(num(h.rows),'stop times in the history file');
    big(num(h.positions),'bus positions in the history file');
    big(size(a.total_bytes||0),'archive, '+(a.files||[]).length+' month file'+((a.files||[]).length===1?'':'s'));
    big(String(a.days_held||0),'days archived');
    hold.append(grid);
    if((a.sizes||[]).length>1)hold.append(el('small',null,'Archive size: growing about '+size(Math.max(0,a.growth||0))+' a day'));
    d.append(hold);

    // In the history file: every table, with dates
    const tb=h.tables||{},hf=el('div','wncard');hf.append(el('b',null,'Inside the history file'));
    hf.append(el('small',null,'The working file the recorder writes to ('+size(h.file_bytes||0)+'). Raw positions leave it for the archive once they are over 48 hours old.'));
    [['Stop times',h.rows],['Runs (one per bus trip seen)',h.runs],['Planned trips',tb.trips],['Bus positions',h.positions],['Periods with no data',tb.gaps],['Daily hashes',tb.day_hashes],['Flush log entries',tb.flush_log]].forEach(([k,v])=>{if(v!=null)rw(hf,k,num(v))});
    if((h.st_span||[])[0])rw(hf,'Stop times cover',h.st_span[0]+' to '+h.st_span[1]);
    if((h.pos_span||[]).length)rw(hf,'Positions cover',when(h.pos_span[0])+' to '+when(h.pos_span[1]));
    d.append(hf);
    // Charts, each in a card of its own
    const lon=t=>new Date(t*1000).toLocaleTimeString('en-GB',{timeZone:'Europe/London',hour:'2-digit'})+':00';
    chartCard(d,'Archive size','Total size of the archive files, one point a night.','line',(a.sizes||[]).map(x=>x[1]),(a.sizes||[]).map(x=>x[0]),size,null,3);
    chartCard(d,'Stop times per day','Saved per service day.','bars',(h.days||[]).map(x=>x.rows),(h.days||[]).map(x=>x.date),null,null,2);
    chartCard(d,'Bus positions per day','In the history file, per UTC day. Older ones are in the archive.','bars',(h.pos_days||[]).map(x=>x.rows),(h.pos_days||[]).map(x=>x.date),null,null,2);
    chartCard(d,'Recording by hour','Stop times saved in each of the last 24 hours (UK time).','bars',(h.hours||[]).map(x=>x.rows),(h.hours||[]).map(x=>lon((h.hours_since||0)+x.h*3600)),null,null,2);
    const tr=((h.proof&&h.proof.trend)||[]).filter(t=>t.matched+t.unmatched>0);
    chartCard(d,'Match rate','Share of buses matched to a timetable trip, per day (%).','line',tr.map(t=>Math.round(t.matched/(t.matched+t.unmatched)*100)),tr.map(t=>t.date),v=>Math.round(v)+'%',{max:100},3);
    const sphost=el('div','arcph');d.append(sphost);   // filled in when the flush figures arrive
    const hs=(a.snapshots||[]).filter(x=>x.name==='history');
    chartCard(d,'History snapshot size','Size of each nightly copy of the history file.','line',hs.map(x=>x.bytes),hs.map(x=>new Date(x.at*1000).toISOString().slice(0,10)),size,null,3);
    if(h.proof&&!h.proof.error){   // moved here from Bus history: it is about the record, not about how the buses run   // what makes the figures checkable: method log, chained daily hashes, match trend, timetable changes, too little data
      const p=h.proof,c=el('div','wncard');c.append(el('b',null,'Proof and checks'));
      c.append(el('small',null,'Nothing here changes the figures. It lets anyone check them: the rules are logged, each day is fingerprinted, and the raw rows can be downloaded (see Download, further down).'));
      const rw=(k,v,cls)=>{const r=el('div','strow');r.append(el('span',null,k));r.append(el('b',cls||null,v));c.append(r)};
      rw('Matching rules',p.method_ok?'match the method log':'CHANGED without a log entry',p.method_ok?'stok':'stbad');
      rw('Daily hashes',p.chain.days?(p.chain.ok?'chain intact over '+p.chain.days+' days':'BROKEN at '+p.chain.bad):'none yet (first one after 04:00)',p.chain.days?(p.chain.ok?'stok':'stbad'):null);
      if(!p.chain.ok&&p.chain.why&&p.chain.why.rows_now!=null){
        const y=p.chain.why,mm=(y.rows_now-y.rows_then);
        const t=el('small',null,mm>0?'Day '+y.date+' was sealed on '+new Date(y.sealed_at*1000).toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+' with '+y.rows_then.toLocaleString('en-GB')+' rows and now holds '+y.rows_now.toLocaleString('en-GB')+' ('+y.late.toLocaleString('en-GB')+' saved after the seal). It holds more rows, not fewer, so nothing was deleted. The likely cause is a bus saved under an earlier day, for example a planned date a day out in the feed (route 34 did this); the date correction added on 24 Dec stops new ones. The count alone cannot show whether a value also changed, so the rows stay as recorded and the day stays flagged.':mm===0?'Day '+y.date+' has the same number of rows as when it was sealed, so a value inside one changed'+(y.changed&&y.changed.length?' (the '+y.changed.join(' and ')+' differ)':'')+'. Runs still being followed when a day is sealed update their last-seen time, which does this. Download hashes.csv and stop_times.csv to check.':'Day '+y.date+' now holds fewer rows ('+y.rows_now.toLocaleString('en-GB')+') than when it was sealed ('+y.rows_then.toLocaleString('en-GB')+'). Rows were removed: that is a real alarm.');
        c.append(t);
        if(p.reseal_phrase){
          const rs=el('div','arcsug');rs.append(el('b',null,'Re-seal this day'));
          rs.append(el('small',null,'Seals '+p.chain.bad+' again with the rows it holds now, and chains the days after it on to the new hash. No row is changed. The old hash, the new hash and your reason go in the re-seal log below, kept for good and included in the proof file. Only the first broken day can be re-sealed, and only if every later day still matches.'));
          const ta=el('textarea','arcin');ta.rows=4;{const y=p.chain.why||{};ta.value=y.rows_now>y.rows_then?(y.rows_now-y.rows_then).toLocaleString('en-GB')+' rows were saved under '+p.chain.bad+' after it was sealed (most likely buses whose planned start carried the wrong date in the feed, fixed in method v4). No row was removed.':y.rows_now===y.rows_then?'The day holds the same '+y.rows_now.toLocaleString('en-GB')+' rows as when it was sealed, so a value inside an existing row changed after the seal'+(y.changed&&y.changed.length?' (in '+y.changed.join(' and ')+')':'')+'. No row was added or removed.':'The day was sealed again with the rows it holds now. Check the row counts above before using this.'};ta.setAttribute('aria-label','Reason for re-sealing');rs.append(ta);
          const inp=el('input','arcin');inp.placeholder='Type '+p.reseal_phrase+' to confirm';inp.setAttribute('aria-label','Confirmation phrase');rs.append(inp);
          const bt=el('button','jtool stbadb','Re-seal '+p.chain.bad);bt.onclick=async()=>{bt.disabled=true;try{await api('POST','/history/reseal',{date:p.chain.bad,reason:ta.value,confirm:inp.value})}catch(e){toastMsg((e&&e.detail)||'Could not start the re-seal: '+((e&&e.message)||e));bt.disabled=false;return}
            // reading every day's rows takes a while on a big file, so the server works in the background and this asks until it says done or failed
            bt.textContent='Re-sealing… this can take a few minutes';
            for(let i=0;i<100;i++){await new Promise(r=>setTimeout(r,4000));if(!document.getElementById('parchive'))return;let h2=null;try{h2=await api('GET','/history',undefined,true)}catch(_){continue}
              const j=h2&&h2.proof&&h2.proof.reseal_job;if(!j||j.state==='running')continue;
              if(j.state==='done'){toastMsg('Re-sealed '+j.date);drawArchivePage();return}
              toastMsg(j.error||'The re-seal failed');bt.textContent='Re-seal '+p.chain.bad;bt.disabled=false;rs.append(el('small','stbad',j.error||'The re-seal failed'));return}
            toastMsg('Still working. Refresh this page in a few minutes.');};rs.append(bt);c.append(rs)}}
      if((p.reseals||[]).length){c.append(el('b',null,'Re-seal log'));p.reseals.forEach(x=>{const r=el('div','strow');
        if(x.kind==='note'){r.append(el('span',null,x.date+' · note '+when(x.at)));r.append(el('b',null,'Correction'));c.append(r);c.append(el('small',null,x.reason));return}
        r.append(el('span',null,x.date+' · sealed again '+when(x.at)));r.append(el('b',null,x.old_rows.toLocaleString('en-GB')+' → '+x.new_rows.toLocaleString('en-GB')+' rows'));c.append(r);c.append(el('small',null,'Why: '+x.reason+' · old hash '+x.old_hash.slice(0,12)+'… · new hash '+x.new_hash.slice(0,12)+'…'));
        // a correction is a new line in the log; the entry above is never edited
        const nb=el('button','jtool','Add a correction note');nb.onclick=()=>{nb.remove();const nt=el('textarea','arcin');nt.rows=4;nt.setAttribute('aria-label','Correction note for '+x.date);
          nt.value=x.old_rows===x.new_rows?'Correction: the row count was '+x.old_rows.toLocaleString('en-GB')+' both before and after, so no rows were saved after the seal. A value inside an existing row had changed. Which value is not known: the separate stop-time and run checks are only stored for days sealed from 25 Dec onwards.':'';
          const sv=el('button','jtool','Save note');sv.onclick=async()=>{sv.disabled=true;try{await api('POST','/history/reseal',{action:'note',date:x.date,note:nt.value});toastMsg('Note added');drawArchivePage()}catch(e){toastMsg((e&&e.detail)||'Could not add the note');sv.disabled=false}};c.append(nt,sv)};c.append(nb)})}
      rw('Periods with no data',String(p.gap_count||0));
      if((p.gap_kinds||[]).length)c.append(el('small',null,'By reason: '+p.gap_kinds.map(g=>g.n+' × '+g.why).join('; ')+'. The Gaps card on Bus history lists the latest with times.'));
      if((p.method_log||[]).length){c.append(el('b',null,'Method log'));p.method_log.forEach(m=>{const r=el('div','strow');r.append(el('span',null,'v'+m.version+' · '+when(m.at)));r.append(el('b',m.version==='unlogged'?'stbad':null,m.what));c.append(r);c.append(el('small',null,'Why: '+m.why))})}
      if((p.timetables||[]).length){c.append(el('b',null,'Timetable files loaded'));p.timetables.forEach(t=>{const r=el('div','strow');r.append(el('span',null,when(t.at)));r.append(el('b',null,'dated '+t.date+' · '+t.trips.toLocaleString('en-GB')+' trips'));c.append(r)})}
      if((p.cannot_judge||[]).length){c.append(el('b',null,'Too little data to judge ('+p.cannot_judge_total+' routes)'));p.cannot_judge.forEach(t=>{const r=el('div','strow');r.append(el('span',null,'Route '+t.route));r.append(el('b',null,t.rows+' stop times in 7 days · '+t.trips+' planned trips'));c.append(r)})}
      if((p.hashes||[]).length){c.append(el('b',null,'Daily hashes (chained)'));p.hashes.slice(0,7).forEach(x=>{const r=el('div','strow');r.append(el('span',null,x.date+' · '+x.rows.toLocaleString('en-GB')+' rows'));const b=el('b',null,x.hash.slice(0,16)+'…');b.title=x.hash;r.append(b);c.append(r)})}
      d.append(c);
    }

    // Route coverage: how much of each route's planned trips were seen on the last closed day
    const cv=h.coverage;
    if(cv&&cv.routes){
      const cc=el('div','wncard');cc.append(el('b',null,'Route coverage'));
      cc.append(el('small',null,'Share of each route\'s planned trips that a bus was seen on, for '+cv.day+'. Green is over 85%, amber 50 to 85%, red under 50%.'));
      const grid2=el('div','arcgrid');
      [['green',cv.green,'#1e8e3e'],['amber',cv.amber,'#e37400'],['red',cv.red,'#d93025']].forEach(([n,v,col])=>{const x=el('div','arcbig');const b=el('b',null,String(v));b.style.color=col;x.append(b);x.append(el('span',null,n==='green'?'routes well covered':n==='amber'?'partly covered':'poorly covered'));grid2.append(x)});
      cc.append(grid2);
      cc.append(el('small',null,'Which routes are missing, with the live-feed hints, is on Bus history under Planned trips, so it is not repeated here.'));
      d.append(cc);
    }
    // Archive by month
    if((a.files||[]).length){
      const mo=el('div','wncard');mo.append(el('b',null,'Archive by month'));
      mo.append(el('small',null,'One file a month (UTC) of raw bus positions. Together '+size(a.total_bytes||0)+'.'));
      a.files.slice().reverse().forEach(f=>{const r=el('div','strow');r.append(el('span',null,f.month));const b=el('b',null,size(f.bytes)+' · ');const l=el('a',null,'CSV');l.href='api/history/archive/'+f.month+'.csv';l.setAttribute('download','');b.append(l);r.append(b);mo.append(r)});
      d.append(mo);
    }

    // Disk space
    if(disk){
      const dk=el('div','wncard');dk.append(el('b',null,'Disk space'));
      const used=Math.max(0,disk.total-disk.free),pct=disk.total?Math.round(used/disk.total*100):0;
      const bar=el('div','arcbar');const fill=el('i',disk.low?'stbadf':null);fill.style.width=pct+'%';bar.append(fill);dk.append(bar);
      rw(dk,'Free',size(disk.free)+' of '+size(disk.total),disk.low?'stbad':'stok');
      if(a.growth>0&&disk.free)rw(dk,'At this growth, lasts about',(disk.free/a.growth>=730?Math.round(disk.free/a.growth/365)+' years':Math.round(disk.free/a.growth)+' days'));
      d.append(dk);
    }

    // Snapshots
    const sc=el('div','wncard');sc.append(el('b',null,'Checked snapshots'));
    sc.append(el('small',null,'A copy of the whole history file is taken each night and checked. The newest 7 of each are kept.'));
    if(!sn.length)sc.append(el('small',null,'None yet.'));
    sn.forEach(s=>{const r=el('div','strow');r.append(el('span',null,s.name+' · '+when(s.at)+' · '+size(s.bytes)));r.append(el('b',s.ok?'stok':'stbad',s.ok?'check OK':s.check));sc.append(r)});
    rw(sc,'Restore test',a.restore_tested?(a.restore_due?'due · last '+when(a.restore_tested):'done '+when(a.restore_tested)):'due: never done',a.restore_due?'stbad':'stok');
    const rc=a.restore_check;
    if(rc){
      rw(sc,'Last restore check',(rc.ok?'passed · ':'FAILED · ')+when(rc.at),rc.ok?'stok':'stbad');
      sc.append(el('small',rc.ok?null:'stbad',(rc.file?rc.file+': ':'')+rc.why));
      if(rc.counts)rw(sc,'Snapshot holds',num(rc.counts.stop_times)+' stop times · '+num(rc.counts.runs)+' runs · '+num(rc.counts.trips)+' planned trips');
      if(rc.live)rw(sc,'Live file now',num(rc.live.stop_times)+' stop times · '+num(rc.live.runs)+' runs · '+num(rc.live.trips)+' planned trips');
    }
    const rb=el('div','ntbar'),rnow=el('button','jtool',a.restore_running?'Testing…':'Test a restore now');rnow.disabled=!!a.restore_running;
    rnow.onclick=async()=>{rnow.disabled=true;rnow.textContent='Testing…';try{await api('POST','/history/archive',{restore_check:true});drawArchivePage()}catch(e){toastMsg((e&&e.detail)||'Could not run the test');rnow.disabled=false;rnow.textContent='Test a restore now'}};rb.append(rnow);
    const rt=el('button','jtool','I tested one by hand');rt.onclick=async()=>{rt.disabled=true;try{await api('POST','/history/archive',{restore_tested:true});toastMsg('Noted');drawArchivePage()}catch(e){toastMsg('Could not save');rt.disabled=false}};rb.append(rt);sc.append(rb);
    if(a.restore_running){sc.append(el('small',null,'Testing the newest snapshot now. A big file takes a minute or two; this page updates itself.'));setTimeout(()=>{const pg=document.getElementById('parchive');if(pg&&!pg.hidden)drawArchivePage()},5000)}
    sc.append(el('small',null,'The test opens the newest snapshot read-only, checks it and compares it with the live file; nothing is changed. A pass counts as the restore test, which is due every 30 days.'));
    d.append(sc);

    // Copy off this server
    const cp=el('div','wncard');cp.append(el('b',null,'Copy off this server'));
    cp.append(el('small',null,'The newest good copy counts, whether it was made by the copy to a drive on this server below or fetched by another machine (which touches a marker file so this page knows).'));
    rw(cp,'Last copy',a.fetch_state==='never'?'never':ago(a.copied_at)+(a.copied_by==='drive'?' (drive on this server)':a.copied_by==='machine'?' (other machine)':''),a.fetch_state==='red'?'stbad':a.fetch_state==='amber'?'stwarn':a.fetch_state==='never'?null:'stok');
    if(a.fetch_state==='never')cp.append(el('small',null,'Set up the drive copy below, or have another machine touch '+a.marker+' after it has copied the files.'));
    if(a.fetch_state==='amber'||a.fetch_state==='red')cp.append(el('small',a.fetch_state==='red'?'stbad':'stwarn','The newest copy is '+(a.fetch_state==='red'?'well':'a little')+' old. Check the drive copy row below, or that the other machine is on and its fetch job is running.'));
    const dt=el('details','arcdet');dt.append(el('summary',null,'Optional: copy to another machine over SSH'));
    let cfg={login:'USER@SERVER',path:'/path/to/bus-tracker/api-data/history'};
    try{Object.assign(cfg,JSON.parse(localStorage.getItem('bt-arccopy')||'{}'))}catch(e){}     // only the login name and a folder path are kept, on this device; never a password or key
    const copyText=async t=>{try{await navigator.clipboard.writeText(t);return true}catch(e){try{const ta=document.createElement('textarea');ta.value=t;ta.style.cssText='position:fixed;opacity:0';document.body.append(ta);ta.select();const ok=document.execCommand('copy');ta.remove();return ok}catch(e2){return false}}};
    dt.append(el('p',null,'This copies the whole archive folder off this server: raw positions, the monthly records, the proof file and the timetable copies. Each command below has a Copy button. Type your own login and folder first and every command updates.'));
    const f1=el('label','arcfld','Login for the server (user@address)'),in1=el('input','arcin');in1.value=cfg.login;in1.setAttribute('autocapitalize','off');in1.setAttribute('spellcheck','false');f1.append(in1);
    const f2=el('label','arcfld','Folder on this server (history folder of the api-data volume)'),in2=el('input','arcin');in2.value=cfg.path;in2.setAttribute('autocapitalize','off');in2.setAttribute('spellcheck','false');f2.append(in2);
    dt.append(f1,f2);
    const body=el('div','arcsteps');dt.append(body);
    const fill=t=>t.split('LOGIN').join(in1.value.trim()||'USER@SERVER').split('DPATH').join((in2.value.trim()||cfg.path).replace(/\/$/,''));
    const STEPS=[
      ['1. Let the other machine sign in without a password','Do this once, on the other machine. If you already use an SSH key for the server, skip the first command. The last command should print ok without asking for a password.',['ssh-keygen -t ed25519','ssh-copy-id LOGIN','ssh LOGIN echo ok']],
      ['2. Try one copy by hand','It only downloads what is new, so running it again is cheap. The first copy can be big. Afterwards check you see positions-, records- and proof files and a timetables folder.',['mkdir -p ~/bus-archive\nrsync -avh --partial --progress LOGIN:DPATH/archive/ ~/bus-archive/','ls ~/bus-archive']],
      ['3. Save the nightly script','Save as ~/bus-archive-fetch.sh and make it runnable. It stops at the first error, so the marker that this page reads is only touched after a good copy. It also copies the 7 safety snapshots.',['cat > ~/bus-archive-fetch.sh <<\'EOF\'\n#!/bin/sh\nset -e\nSERVER=LOGIN\nSRC=DPATH\nmkdir -p ~/bus-archive ~/bus-backups\nrsync -a --partial --exclude .fetched $SERVER:$SRC/archive/ ~/bus-archive/\nrsync -a --partial $SERVER:$SRC/backups/ ~/bus-backups/\nssh $SERVER touch $SRC/archive/.fetched\nEOF\nchmod +x ~/bus-archive-fetch.sh','~/bus-archive-fetch.sh']],
      ['4. Run it every night','The archive finishes after 03:30 UK time, so 04:30 is safe. This one command adds the line to your schedule for you (Linux, Mac or WSL on Windows), with nothing to edit. It uses $HOME, so it works for whichever user runs it. Check the line afterwards with crontab -l.',['(crontab -l 2>/dev/null; echo "30 4 * * * $HOME/bus-archive-fetch.sh") | crontab -','crontab -l']],
      ['5. Check it worked','Last copy above should say a few minutes ago after a run. Raw positions only reach the archive once they are over 48 hours old, so for the first days the folder holds little or nothing: that is normal. Once a month file is there, the second command checks it. It only checks files that exist, because sqlite3 makes an empty file and says ok for a name that is missing.',['ls -la ~/bus-archive','for f in ~/bus-archive/*.sqlite; do [ -e "$f" ] && echo "$f: $(sqlite3 "$f" "PRAGMA integrity_check")"; done','du -sh ~/bus-archive ~/bus-backups']]
    ];
    const render=()=>{
      body.innerHTML='';
      STEPS.forEach(([t,w,cmds])=>{body.append(el('b','arcstep',t));body.append(el('p',null,w));cmds.forEach(c=>{const txt=fill(c),box=el('div','arccmd'),pre=el('pre',null,txt),cb=el('button','jtool arccopy','Copy');cb.onclick=async()=>{const ok=await copyText(txt);cb.textContent=ok?'Copied':'Press and hold to copy';setTimeout(()=>{cb.textContent='Copy'},1800)};box.append(pre,cb);body.append(box)})});
      const all=STEPS.map(x=>'# '+x[0]+'\n'+x[2].map(fill).join('\n')).join('\n\n');
      const ca=el('button','jtool','Copy all the commands');ca.onclick=async()=>{const ok=await copyText(all);ca.textContent=ok?'Copied all':'Could not copy';setTimeout(()=>{ca.textContent='Copy all the commands'},1800)};
      const nb=el('div','ntbar');nb.append(ca);body.append(nb);
      body.append(el('p',null,'If touch says permission denied, use a login that owns the folder on this server (user id 1000), or add sudo in front of touch. The red warning and the admin message appear if nothing has fetched for 4 days. On plain Windows use WSL, or tell me the machine and I will write the steps for it.'));
      const rs=el('details','arcdet');rs.append(el('summary',null,'If this server is lost: getting the data back'));
      rs.append(el('p',null,'Everything in the copy is an ordinary SQLite file. positions-YYYY-MM.sqlite is raw positions, records-YYYY-MM.sqlite is stop times, runs and trips, proof.sqlite is the method log, hashes and gaps, and timetables/ holds the compressed timetable files. Open them with the sqlite3 command or any SQLite viewer. To rebuild the live recorder, stop the API container and copy the newest history-*.sqlite from ~/bus-backups to history/history.sqlite in the api-data volume as that name, then start it again.'));
      body.append(rs);
    };
    const save=()=>{try{localStorage.setItem('bt-arccopy',JSON.stringify({login:in1.value.trim(),path:in2.value.trim()}))}catch(e){}render()};
    in1.oninput=save;in2.oninput=save;render();
    cp.append(dt);
    {   // copy to a drive on this server itself (ARCHIVE_COPY_DIR), placed above the other-machine guide
      const dv=a.drive||{set:false},db=el('div','arcdrive');db.append(el('b',null,'Copy to a drive on this server'));
      if(dv.set){
        const l=dv.last;
        rw(db,'Folder',dv.path);
        rw(db,'Last copy',l?(l.ok?ago(l.at):'FAILED '+ago(l.at)):'not run yet: tonight after 03:30',l?(l.ok?'stok':'stbad'):null);
        if(l&&l.ok)rw(db,'Last copy moved',num(l.files)+' new or changed files, '+size(l.bytes));
        if(l&&l.error)db.append(el('small','stbad',l.error));
        if(dv.free!=null)rw(db,'Free on the drive',size(dv.free));
        db.append(el('small',null,'Each night the archive, records, proof, timetables and the checked snapshots are copied to '+dv.path+'/bus-tracker. Only new or changed files are copied, and nothing is copied if the drive is not mounted.'));
      }else{
        db.append(el('small',null,'Not set up. It copies the archive, records, proof, timetables and snapshots to a drive attached to this server each night, with no other machine needed. A drive in the same machine protects against a failed disk or a damaged file, so keep an off-site copy as well (the other-machine copy below, or your Borg backup).'));
        const sn=['      - /mnt/backup-drive/backups:/backup','      ARCHIVE_COPY_DIR: /backup'];
        db.append(el('small',null,'Add these to the API container in the stack, then recreate it. Change /mnt/backup-drive/backups to the folder on your drive:'));
        const bx=el('div','arccmd'),pre=el('pre',null,'    volumes:\n'+sn[0]+'\n    environment:\n'+sn[1]),cb=el('button','jtool arccopy','Copy');cb.onclick=async()=>{const ok=await copyText(pre.textContent);cb.textContent=ok?'Copied':'Press and hold to copy';setTimeout(()=>{cb.textContent='Copy'},1800)};bx.append(pre,cb);db.append(bx);
        db.append(el('small',null,'If the folder is a normal folder rather than a mounted drive, the copy refuses to run so it cannot fill the server\'s disk. In that case create an empty file called .bus-tracker-ok in it.'));
      }
      cp.insertBefore(db,dt);
    }
    d.append(cp);

    // Tuning flush: suggestions with a written reason, a date range with presets, a per-day preview, a typed confirmation, a one-way lock, and the open log
    const fhost=el('div','arcflush');d.append(fhost);fhost.append(el('small',null,'Loading the flush figures…'));
    const buildFlush=f=>{
    if(f&&!f.error){
      const fc=el('div','wncard');fc.append(el('b',null,'Tuning flush'));
      fc.append(el('small',null,f.open?'While the recorder is still being tuned, bad data can be removed. Every flush needs a reason, a typed confirmation and a checked snapshot first, and is written to the log below for everyone to see. Raw positions are never touched. Today is never flushed. Locking the tuning period ends flushing for good.':'Locked since '+f.tuning_end+'. Nothing can be flushed any more.'));
      const lab=(t,inp)=>{const l=el('label','arclab');l.append(el('span',null,t),inp);return l};
      const ukDay=off=>new Date(Date.now()-off*864e5).toLocaleDateString('en-CA',{timeZone:'Europe/London'});
      // The shared part of every flush: Preview shows what goes, day by day, then asks for the typed phrase.
      const flushUI=(host,getScope,reasonEl)=>{
        const box=el('div','arcprev');host.append(box);
        const go=el('button','jtool','Preview what would go');host.append(go);
        go.onclick=async()=>{
          go.disabled=true;box.innerHTML='';
          try{
            if(!reasonEl.value.trim()||reasonEl.value.trim().length<12){box.append(el('small','stbad','Write the reason first (at least 12 characters): it is shown to everyone who reads the record.'));go.disabled=false;return}
            const p=await api('POST','/history/flush',{action:'preview',scope:getScope()});
            if(!p.total){box.append(el('small',null,'Nothing in that range.'));go.disabled=false;return}
            box.append(el('small',null,'This would remove '+num(p.total)+' rows ('+Object.keys(p.rows).map(k=>num(p.rows[k])+' '+k.replace('_',' ')).join(', ')+') from '+p.first+' to '+p.last+'. A checked snapshot is taken first.'));
            (p.by_day||[]).slice(-10).forEach(x=>{const r=el('div','strow');r.append(el('span',null,x.date));r.append(el('b',null,num(x.rows)+' stop times'));box.append(r)});
            if((p.by_day||[]).length>10)box.append(el('small',null,'…and '+((p.by_day||[]).length-10)+' earlier days.'));
            const inp=el('input','arcin');inp.placeholder='Type '+p.phrase;inp.setAttribute('aria-label','Type '+p.phrase+' to confirm');inp.autocapitalize='off';
            const ok=el('button','jtool stbadb','Flush now');
            ok.onclick=async()=>{ok.disabled=true;try{const r=await api('POST','/history/flush',{action:'run',scope:getScope(),reason:reasonEl.value,confirm:inp.value});toastMsg('Flushed '+num(r.removed)+' rows');drawArchivePage()}catch(e){toastMsg((e&&e.detail)||'Could not flush');ok.disabled=false}};
            const row=el('div','ntbar');row.append(inp,ok);box.append(row);
          }catch(e){toastMsg((e&&e.detail)||'Could not preview')}
          go.disabled=false;
        };
      };
      if(f.open){
        const grid=el('div','arcflgrid');fc.append(grid);
        // Suggestions: each a tile with its reason ready to edit
        (f.suggestions||[]).forEach(sg=>{
          const sc=el('div','arcsug');sc.append(el('b',null,sg.title+' · '+num(sg.rows)+' rows'));
          const sc0=sg.scope||{};sc.append(el('small',null,(sc0.from?sc0.from+(sc0.to&&sc0.to!==sc0.from?' to '+sc0.to:''):'All days so far')+(sc0.route?' · route '+sc0.route:'')+(sc0.suspect?' · only the suspect times':' · whole days')));
          const ta=el('textarea','arcin');ta.value=sg.reason;ta.rows=5;ta.setAttribute('aria-label','Reason for flushing: '+sg.title);sc.append(ta);
          flushUI(sc,()=>sg.scope,ta);grid.append(sc);
        });
        if(!(f.suggestions||[]).length){const sc=el('div','arcsug');sc.append(el('b',null,'Suggestions'));sc.append(el('small',null,'Nothing looks worth flushing right now. Days with a lot of bad matches, routes that are mostly bad and days that matched poorly show up here with a reason ready to edit.'));grid.append(sc)}
        // A range of your own
        const cu=el('div','arcsug');cu.append(el('b',null,'Choose a date range'));
        cu.append(el('small',null,'Leave a date empty for "from the start" or "up to yesterday". Whole days are removed (stop times, runs, planned trips and daily counts), or only the suspect times if you tick the box.'));
        const d1=el('input','arcin'),d2=el('input','arcin'),rt=el('input','arcin'),sus=el('input');d1.type='date';d2.type='date';rt.placeholder='all routes';sus.type='checkbox';
        const first=(h.st_span||[])[0]||'';
        const pre=el('div','ntbar');
        [['Yesterday',()=>{d1.value=d2.value=ukDay(1)}],['Last 7 days',()=>{d1.value=ukDay(7);d2.value=ukDay(1)}],first?['First day ('+first+')',()=>{d1.value=d2.value=first}]:null,['Everything so far',()=>{d1.value='';d2.value=''}]].filter(Boolean).forEach(([t,fn])=>{const b=el('button','jtool',t);b.type='button';b.onclick=fn;pre.append(b)});
        cu.append(pre);
        const row=el('div','arcpair');row.append(lab('From',d1),lab('To',d2));cu.append(row);
        cu.append(lab('Route (optional)',rt));
        const sl=el('label','arccheck');sl.append(sus,el('span',null,'Only the suspect times (more than an hour late or 15 minutes early)'));cu.append(sl);
        const ta=el('textarea','arcin');ta.rows=4;ta.placeholder='Why is this data being flushed? Shown in the public log.';ta.setAttribute('aria-label','Reason for flushing');cu.append(ta);
        flushUI(cu,()=>({from:d1.value,to:d2.value,route:rt.value,suspect:sus.checked}),ta);grid.append(cu);
        // The one-way lock
        const lk=el('div','arcsug');lk.append(el('b',null,'End the tuning period'));lk.append(el('small',null,'One way. After this date is set, flushing is impossible whatever anyone types. Do this when the record starts to count.'));
        const ld=el('input','arcin');ld.type='date';ld.value=ukDay(0);
        const lp=el('input','arcin');lp.placeholder='Type LOCK';lp.setAttribute('aria-label','Type LOCK to confirm');lp.autocapitalize='off';
        const lb=el('button','jtool stbadb','Lock for good');lb.onclick=async()=>{lb.disabled=true;try{await api('POST','/history/flush',{action:'lock',date:ld.value,confirm:lp.value});toastMsg('Locked');drawArchivePage()}catch(e){toastMsg((e&&e.detail)||'Could not lock');lb.disabled=false}};
        lk.append(lab('Tuning period ends',ld),lp,lb);grid.append(lk);
      }
      fc.append(el('b','arclogh','Flush log'));
      fc.append(el('small',f.log_ok?'stok':'stbad',f.log_ok?'The log is intact (each entry is chained to the one before).':'The log has been tampered with at entry '+f.log_bad+'.'));
      if(!(f.log||[]).length)fc.append(el('small',null,'Nothing has ever been flushed.'));
      (f.log||[]).forEach(e=>{const r=el('div','arclog');r.append(el('b',null,(e.kind==='lock'?'Locked':'Flushed '+num(e.total)+' rows')+' · '+when(e.at)+' · by '+e.who));r.append(el('small',null,e.reason));fc.append(r)});
      const lb2=el('div','ntbar'),dlk=el('a','jtool','Flush log (CSV)');dlk.href='api/history/flush_log.csv';dlk.setAttribute('download','');lb2.append(dlk);fc.append(lb2);
      fhost.append(fc);
    }
    };
    const loadFlush=async n=>{
      try{
        const f=await api('GET','/history/flush',undefined,true);
        if(f.pending){if(n<20)setTimeout(()=>{if(document.getElementById('parchive').contains(fhost))loadFlush(n+1)},3000);else{fhost.innerHTML='';fhost.append(el('small','stwarn','The flush figures are taking a long time. Refresh the page in a minute.'))}return}
        fhost.innerHTML='';buildFlush(f);
        const sb=f.suspect_by_day||[];
        chartCard(sphost,'Suspect times','Share of each day\'s stop times that are more than an hour late or 15 minutes early, probably bad matches (%).','line',sb.map(x=>x.rows?Math.round(x.suspect/x.rows*1000)/10:0),sb.map(x=>x.date),v=>v+'%',null,3);
      }catch(e){fhost.innerHTML='';fhost.append(el('small','stbad','Could not load the flush figures ('+((e&&e.detail)||(e&&e.message)||e)+').'))}
    };
    loadFlush(0);

    // Downloads and run
    const dl=el('div','wncard');dl.append(el('b',null,'Download'));
    if((a.files||[]).length){
      const sel=el('select','arcsel');sel.setAttribute('aria-label','Month to download');(a.files).slice().reverse().forEach(f=>{const o=el('option',null,f.month+' · '+size(f.bytes));o.value=f.month;sel.append(o)});
      const go=el('button','jtool','Download month (CSV)');go.onclick=()=>{const l=document.createElement('a');l.href='api/history/archive/'+encodeURIComponent(sel.value)+'.csv';l.setAttribute('download','');document.body.append(l);l.click();l.remove()};
      const row=el('div','ntbar');row.append(sel,go);dl.append(row);
      dl.append(el('small',null,'Raw positions, one row each. A big month can take a minute to start.'));
    }else dl.append(el('small',null,'Nothing archived yet: the first month file appears after the first nightly run.'));
    const rb2=el('div','ntbar');
    [[1,'Last 1 day (CSV)'],[7,'Last 7 days (CSV)']].forEach(([n,t])=>{const l=el('a','jtool',t);l.href='api/history/export.csv?days='+n;l.setAttribute('download','');rb2.append(l)});
    [['stop_times.csv','Every stop time (CSV)'],['gaps.csv','Gaps (CSV)'],['hashes.csv','Daily hashes (CSV)']].forEach(([f,t])=>{const l=el('a','jtool',t);l.href='api/history/'+f;l.setAttribute('download','');rb2.append(l)});
    dl.append(rb2);
    const rn=el('div','ntbar'),btn=el('button','jtool',a.running?'Running…':'Run the nightly copy now');btn.disabled=!!a.running;btn.onclick=async()=>{btn.disabled=true;try{await api('POST','/history/archive',{run:true});toastMsg('Started: refresh in a minute')}catch(e){toastMsg('Could not start it');btn.disabled=false}};rn.append(btn);dl.append(rn);
    d.append(dl);
  }
  return drawArchivePage;
}
