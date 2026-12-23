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
  async function drawArchivePage(){
    const d=document.getElementById('parchive');d.innerHTML='';
    hero(d,'🗄','Data archive','Where the bus record is kept, how safe it is, and how to get a copy. Nothing here changes what the map or alerts do.','t-teal');
    let h=null,err='';
    try{h=await api('GET','/history')}catch(e){err=String(e&&e.message||e)}
    const a=h&&h.archive;
    if(!a||a.error){const c=el('div','wncard');c.append(el('small',null,!h?(err.includes('404')?'The server needs updating for this page.':'The server did not answer ('+err+').'):'The archive is not available yet: '+((a&&a.error)||'the server needs updating')));d.append(c);return}
    const lr=a.last,disk=h.disk,sn=(a.snapshots||[]).slice(-7).reverse();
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
    sc.append(el('small',null,'A copy of the whole history file is taken each night and checked. The last 7 are kept.'));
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
