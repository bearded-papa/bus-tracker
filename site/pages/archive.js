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
  // Size over time: a line of the archive's total size, one point a day (colour follows the page).
  function line(pts,title){
    const w=300,h=60,s=document.createElementNS(NS,'svg');s.setAttribute('viewBox','0 0 '+w+' '+(h+4));s.setAttribute('role','img');s.setAttribute('aria-label',title);s.style.cssText='width:100%;height:auto;display:block';
    const mx=Math.max(1,...pts.map(p=>p[1])),n=pts.length;if(n<2)return null;
    const xy=pts.map((p,i)=>[i/(n-1)*w,h-p[1]/mx*(h-4)]);
    const path=document.createElementNS(NS,'path');path.setAttribute('d','M'+xy.map(p=>p[0].toFixed(1)+' '+p[1].toFixed(1)).join(' L'));path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','2');path.setAttribute('stroke-linejoin','round');s.append(path);
    return s;
  }
  // Bars, one per day, with the date under the first, middle and last bar.
  function bars(vals,labels,title){
    const w=300,h=70,n=vals.length||1,bw=w/n,mx=Math.max(1,...vals);
    const sv=document.createElementNS(NS,'svg');sv.setAttribute('viewBox','0 0 '+w+' '+(h+16));sv.setAttribute('role','img');sv.setAttribute('aria-label',title);sv.style.cssText='width:100%;height:auto;display:block';
    vals.forEach((v,i)=>{const r=document.createElementNS(NS,'rect'),bh=Math.max(v?1.5:0,v/mx*h);r.setAttribute('x',i*bw+1);r.setAttribute('width',Math.max(1,bw-2));r.setAttribute('y',h-bh);r.setAttribute('height',bh);r.setAttribute('rx','1.5');r.setAttribute('fill','currentColor');r.setAttribute('opacity','.55');const t=document.createElementNS(NS,'title');t.textContent=labels[i]+': '+num(v);r.append(t);sv.append(r)});
    [0,Math.floor((n-1)/2),n-1].forEach((i,k)=>{if(!labels[i])return;const t=document.createElementNS(NS,'text');t.setAttribute('x',k===0?0:k===2?w:w/2);t.setAttribute('y',h+13);t.setAttribute('font-size','10');t.setAttribute('fill','currentColor');t.setAttribute('opacity','.7');t.setAttribute('text-anchor',k===0?'start':k===2?'end':'middle');t.textContent=labels[i].length===10?labels[i].slice(5):labels[i];sv.append(t)});
    return sv;
  }
  async function drawArchivePage(){
    const d=document.getElementById('parchive');d.innerHTML='';d.classList.add('arcpage');
    hero(d,'🗄','Data archive','Where the bus record is kept, how safe it is, and how to get a copy. Nothing here changes what the map or alerts do.','t-teal');
    let h=null,err='';
    try{h=await api('GET','/history')}catch(e){err=String(e&&e.message||e)}
    const a=h&&h.archive;
    if(!a||a.error){const c=el('div','wncard');c.append(el('small',null,!h?(err.includes('404')?'The server needs updating for this page.':'The server did not answer ('+err+').'):'The archive is not available yet: '+((a&&a.error)||'the server needs updating')));d.append(c);return}
    const lr=a.last,disk=h.disk,sn=(a.snapshots||[]).slice().reverse();
    const bad=[],warn=[];
    if(lr&&!lr.ok)bad.push('Last night\'s run failed');
    if(sn.some(s=>!s.ok))bad.push('A snapshot failed its check');
    if(disk&&disk.low)bad.push('Disk space is low');
    if(a.fetch_state==='red')bad.push('Your other machine has not fetched the files for a while');
    if(!lr)warn.push('The first nightly run has not happened yet');
    if(a.fetch_state==='amber'||a.fetch_state==='never')warn.push(a.fetch_state==='never'?'Your other machine has never fetched the files':'Your other machine is a little behind');
    if(a.restore_due)warn.push('A restore test is due');
    const st=bad.length?'bad':warn.length?'warn':'ok';
    const sum=el('div','stsum '+(st==='ok'?'stokc':st==='warn'?'stwarnc':'stbadc'));
    sum.append(el('b',null,st==='ok'?'All good':st==='warn'?'Needs a look':'Needs attention'));
    sum.append(el('span',null,(bad.concat(warn)[0])||'Copied, checked and fetched'));
    d.append(sum);
    if(bad.length+warn.length>1){const c=el('div','wncard');bad.concat(warn).slice(1).forEach(t=>c.append(el('small',null,'• '+t)));d.append(c)}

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
    const ln=line(a.sizes||[],'Archive size over time');
    if(ln){hold.append(ln);hold.append(el('small',null,'Archive size, last '+(a.sizes||[]).length+' days'+(a.growth!=null?' · growing about '+size(Math.max(0,a.growth))+' a day':'')))}
    else hold.append(el('small',null,'The size chart appears after two nightly runs.'));
    d.append(hold);

    // In the history file: every table, with dates
    const tb=h.tables||{},hf=el('div','wncard');hf.append(el('b',null,'Inside the history file'));
    hf.append(el('small',null,'The working file the recorder writes to ('+size(h.file_bytes||0)+'). Raw positions leave it for the archive once they are over 48 hours old.'));
    [['Stop times',h.rows],['Runs (one per bus trip seen)',h.runs],['Planned trips',tb.trips],['Bus positions',h.positions],['Periods with no data',tb.gaps],['Daily hashes',tb.day_hashes],['Flush log entries',tb.flush_log]].forEach(([k,v])=>{if(v!=null)rw(hf,k,num(v))});
    if((h.st_span||[])[0])rw(hf,'Stop times cover',h.st_span[0]+' to '+h.st_span[1]);
    if((h.pos_span||[]).length)rw(hf,'Positions cover',when(h.pos_span[0])+' to '+when(h.pos_span[1]));
    d.append(hf);
    // Per day charts
    if(true){
      const ch=el('div','wncard');ch.append(el('b',null,'Per day'));
      if((h.days||[]).length>1){ch.append(el('small',null,'Stop times saved per service day'));ch.append(bars(h.days.map(x=>x.rows),h.days.map(x=>x.date),'Stop times per day'))}
      if((h.pos_days||[]).length>1){ch.append(el('small',null,'Bus positions in the history file per day (UTC)'));ch.append(bars(h.pos_days.map(x=>x.rows),h.pos_days.map(x=>x.date),'Positions per day'))}
      const tr=((h.proof&&h.proof.trend)||[]).filter(t=>t.matched+t.unmatched>0);
      if(tr.length>1){ch.append(el('small',null,'Share of buses matched to a timetable trip, per day (%)'));ch.append(bars(tr.map(t=>Math.round(t.matched/(t.matched+t.unmatched)*100)),tr.map(t=>t.date),'Match rate per day'))}
      if((h.hours||[]).length>1){ch.append(el('small',null,'Stop times saved per hour, last 24 hours'));ch.append(bars(h.hours.map(x=>x.rows),h.hours.map(x=>'+'+x.h+'h'),'Stop times per hour'))}
      const hs=(a.snapshots||[]).filter(x=>x.name==='history');
      if(hs.length>1){ch.append(el('small',null,'History snapshot size over time (MB)'));ch.append(bars(hs.map(x=>Math.round(x.bytes/1048576)),hs.map(x=>new Date(x.at*1000).toISOString().slice(0,10)),'Snapshot size'))}
      if(ch.children.length>1)d.append(ch);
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
    const rb=el('div','ntbar'),rt=el('button','jtool','I tested a restore');rt.onclick=async()=>{rt.disabled=true;try{await api('POST','/history/archive',{restore_tested:true});toastMsg('Noted');drawArchivePage()}catch(e){toastMsg('Could not save');rt.disabled=false}};rb.append(rt);sc.append(rb);
    sc.append(el('small',null,'To test a restore: copy a snapshot out of the backups folder, open it with sqlite3, look at a few rows, then press the button. It is due every 30 days.'));
    d.append(sc);

    // Copy off the Dell
    const cp=el('div','wncard');cp.append(el('b',null,'Copy off the Dell'));
    cp.append(el('small',null,'Your other machine fetches the archive files, then touches a marker file so this page knows.'));
    rw(cp,'Last fetched',a.fetch_state==='never'?'never':ago(a.fetched),a.fetch_state==='red'?'stbad':a.fetch_state==='amber'?'stwarn':a.fetch_state==='never'?null:'stok');
    if(a.fetch_state==='never')cp.append(el('small',null,'It should touch '+a.marker+' when it has copied the files.'));
    if(a.fetch_state==='amber'||a.fetch_state==='red')cp.append(el('small',a.fetch_state==='red'?'stbad':'stwarn','The copy is '+(a.fetch_state==='red'?'well':'a little')+' behind. Check the other machine is on and its fetch job is running.'));
    d.append(cp);

    // Tuning flush: suggestions with a written reason, a preview, a typed confirmation, a one-way lock, and the open log
    const f=h.flush;
    if(f&&!f.error){
      const fc=el('div','wncard');fc.append(el('b',null,'Tuning flush'));
      fc.append(el('small',null,f.open?'While the recorder is still being tuned, bad data can be removed. Every flush needs a reason, a typed confirmation and a checked snapshot first, and is written to the log below for everyone to see. Raw positions are never touched. Today is never flushed. Locking the tuning period ends flushing for good.':'Locked since '+f.tuning_end+'. Nothing can be flushed any more.'));
      const flushUI=(host,getScope,reason0,reasonEl)=>{
        const box=el('div','arcflush');host.append(box);
        const go=el('button','jtool','Preview');host.append(go);
        go.onclick=async()=>{
          go.disabled=true;box.innerHTML='';
          try{
            const p=await api('POST','/history/flush',{action:'preview',scope:getScope()});
            if(!p.total){box.append(el('small',null,'Nothing in that scope.'));go.disabled=false;return}
            box.append(el('small',null,'This would remove '+num(p.total)+' rows ('+Object.keys(p.rows).map(k=>num(p.rows[k])+' '+k.replace('_',' ')).join(', ')+') from '+p.first+' to '+p.last+'. A checked snapshot is taken first.'));
            const inp=el('input','arcin');inp.placeholder='Type '+p.phrase;inp.setAttribute('aria-label','Type '+p.phrase+' to confirm');inp.autocapitalize='off';
            const ok=el('button','jtool stbadb','Flush now');
            ok.onclick=async()=>{ok.disabled=true;try{const r=await api('POST','/history/flush',{action:'run',scope:getScope(),reason:reasonEl.value,confirm:inp.value});toastMsg('Flushed '+num(r.removed)+' rows');drawArchivePage()}catch(e){toastMsg((e&&e.detail)||'Could not flush');ok.disabled=false}};
            const row=el('div','ntbar');row.append(inp,ok);box.append(row);
          }catch(e){toastMsg((e&&e.detail)||'Could not preview');}
          go.disabled=false;
        };
      };
      if(f.open){
        (f.suggestions||[]).forEach(sg=>{
          const sc=el('div','arcsug');sc.append(el('b',null,sg.title+' · '+num(sg.rows)+' rows'));
          const ta=el('textarea','arcin');ta.value=sg.reason;ta.rows=4;ta.setAttribute('aria-label','Reason for flushing: '+sg.title);sc.append(ta);
          flushUI(sc,()=>sg.scope,sg.reason,ta);fc.append(sc);
        });
        if(!(f.suggestions||[]).length)fc.append(el('small',null,'Nothing looks worth flushing right now.'));
        const cu=el('div','arcsug');cu.append(el('b',null,'Something else'));
        const dr=el('div','ntbar'),d1=el('input','arcin'),d2=el('input','arcin'),rt=el('input','arcin');d1.type='date';d2.type='date';d1.setAttribute('aria-label','From date');d2.setAttribute('aria-label','To date');rt.placeholder='Route (optional)';rt.setAttribute('aria-label','Route');dr.append(d1,d2,rt);cu.append(dr);
        const ta=el('textarea','arcin');ta.rows=3;ta.placeholder='Why is this data being flushed? (shown in the public log)';ta.setAttribute('aria-label','Reason for flushing');cu.append(ta);
        flushUI(cu,()=>({from:d1.value,to:d2.value,route:rt.value}),'',ta);fc.append(cu);
        const lk=el('div','arcsug');lk.append(el('b',null,'End the tuning period'));lk.append(el('small',null,'One way. After this date set, flushing is impossible whatever anyone types. Do this when the record starts to count.'));
        const ld=el('input','arcin');ld.type='date';ld.value=new Date().toISOString().slice(0,10);ld.setAttribute('aria-label','Tuning period ends');
        const lp=el('input','arcin');lp.placeholder='Type LOCK';lp.setAttribute('aria-label','Type LOCK to confirm');lp.autocapitalize='off';
        const lb=el('button','jtool stbadb','Lock for good');lb.onclick=async()=>{lb.disabled=true;try{await api('POST','/history/flush',{action:'lock',date:ld.value,confirm:lp.value});toastMsg('Locked');drawArchivePage()}catch(e){toastMsg((e&&e.detail)||'Could not lock');lb.disabled=false}};
        const lr=el('div','ntbar');lr.append(ld,lp,lb);lk.append(lr);fc.append(lk);
      }
      fc.append(el('b',null,'Flush log'));
      fc.append(el('small',f.log_ok?'stok':'stbad',f.log_ok?'The log is intact (each entry is chained to the one before).':'The log has been tampered with at entry '+f.log_bad+'.'));
      if(!(f.log||[]).length)fc.append(el('small',null,'Nothing has ever been flushed.'));
      (f.log||[]).forEach(e=>{const r=el('div','arclog');r.append(el('b',null,(e.kind==='lock'?'Locked':'Flushed '+num(e.total)+' rows')+' · '+when(e.at)+' · by '+e.who));r.append(el('small',null,e.reason));fc.append(r)});
      const lb2=el('div','ntbar'),dlk=el('a','jtool','Flush log (CSV)');dlk.href='api/history/flush_log.csv';dlk.setAttribute('download','');lb2.append(dlk);fc.append(lb2);
      d.append(fc);
    }

    // Downloads and run
    const dl=el('div','wncard');dl.append(el('b',null,'Download'));
    if((a.files||[]).length){
      const sel=el('select','arcsel');sel.setAttribute('aria-label','Month to download');(a.files).slice().reverse().forEach(f=>{const o=el('option',null,f.month+' · '+size(f.bytes));o.value=f.month;sel.append(o)});
      const go=el('button','jtool','Download month (CSV)');go.onclick=()=>{const l=document.createElement('a');l.href='api/history/archive/'+sel.value+'.csv';l.setAttribute('download','');document.body.append(l);l.click();l.remove()};
      const row=el('div','ntbar');row.append(sel,go);dl.append(row);
      dl.append(el('small',null,'Raw positions, one row each. A big month can take a minute to start.'));
    }else dl.append(el('small',null,'Nothing archived yet: the first month file appears after the first nightly run.'));
    const rb2=el('div','ntbar');
    [['stop_times.csv','Every stop time (CSV)'],['gaps.csv','Gaps (CSV)'],['hashes.csv','Daily hashes (CSV)']].forEach(([f,t])=>{const l=el('a','jtool',t);l.href='api/history/'+f;l.setAttribute('download','');rb2.append(l)});
    dl.append(rb2);
    const rn=el('div','ntbar'),btn=el('button','jtool',a.running?'Running…':'Run the nightly copy now');btn.disabled=!!a.running;btn.onclick=async()=>{btn.disabled=true;try{await api('POST','/history/archive',{run:true});toastMsg('Started: refresh in a minute')}catch(e){toastMsg('Could not start it');btn.disabled=false}};rn.append(btn);dl.append(rn);
    d.append(dl);
  }
  return drawArchivePage;
}
