// The Beta notes page (📝): free notes and reports, kept on the server and cached on this device. Moved out of js/notes.js as the second ES module of the
// split (step 3), wired like weather.js and status.js: the note data and its functions stay in the page; everything this file needs is passed in
// once (see initBetaNotes in index.html) and read when the page is drawn.
export function initBetaNotes(dep){
  const {api,appVer,hero,noteNo,notesAdd,notesAll,notesPhoto,notesSave,notesShare,outcomeSummary,pempty,toastMsg}=dep;
  function drawNotesPage(){
    const API=dep.API(),NOTES=dep.NOTES(),TT=dep.TT(),pageOpen=dep.pageOpen(),noteDraft=dep.draft();   // read now: these change while the page is open
  const d=document.getElementById('pnotes');d.innerHTML='';
  hero(d,'📝','Beta notes',API?'Reports and notes are kept on the server, so the phone and laptop share one list.':'Reports and notes are kept on this device (the server could not be reached).','t-purple');
  {const sm=outcomeSummary();if(sm){const p=document.createElement('div');p.className='ntsum';p.textContent=sm;d.append(p)}}
  const ta=document.createElement('textarea');ta.className='jin';ta.id='notetext';ta.setAttribute('aria-label','Add a note');ta.value=noteDraft;ta.oninput=()=>{dep.setDraft(ta.value)};ta.placeholder='Add a note: layout, odd behaviour, an idea…';d.append(ta);
  const bar=document.createElement('div');bar.className='ntbar';d.append(bar);
  const btn=(t,fn)=>{const b=document.createElement('button');b.className='jtool';b.textContent=t;b.onclick=fn;bar.append(b);return b};
  btn('＋ Add note',()=>{const v=ta.value.trim();if(!v){ta.focus();return}
    notesAdd('note',['NOTE',v,'Screen: '+(pageOpen||'map')+(window.innerWidth<820?' (phone)':' (wide)')+(document.documentElement.classList.contains('dark')?', dark':''),'Version: '+appVer(),'Timetable: '+((typeof TT!=='undefined'&&TT&&TT.date)||'none')].join('\n'));
    dep.setDraft('');toastMsg('Note saved');drawNotesPage()});
  if(NOTES.length){
    btn('Copy all',async()=>{try{await navigator.clipboard.writeText(notesAll());toastMsg('Copied '+NOTES.length+' notes')}catch(e){toastMsg('Could not copy')}});
    btn('Share all',notesShare);
    const cl=btn('Clear all',()=>{if(!cl._arm){cl._arm=1;cl.textContent='Tap again to clear';setTimeout(()=>{cl._arm=0;cl.textContent='Clear all'},4000);return}
      const done=()=>{dep.setNotes([]);notesSave();drawNotesPage()};if(API)api('DELETE','/notes').then(done).catch(()=>toastMsg('Could not reach the server'));else done()});
  }
  [...bar.children].forEach(b=>{const t=b.textContent;if(t.charAt(0)==='＋')b.classList.add('jmain');else if(t==='Clear all')b.classList.add('jdel')});
  for(const n of NOTES.slice().reverse()){
    const c=document.createElement('div');c.className='wncard';
    const r=document.createElement('div');r.className='ntrow';
    const m=document.createElement('small');m.textContent=noteNo(n)+' · '+(n.kind==='report'?'⚑ Report · ':'📝 Note · ')+new Date(n.t).toLocaleString('en-GB',{timeZone:'Europe/London',weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
    if(!n.ok){const u=document.createElement('span');u.className='ntbadge';u.textContent=' · not on the server yet';m.append(u)}
    const x=document.createElement('button');x.className='jtool';x.textContent='✕';x.setAttribute('aria-label','Delete note');
    x.onclick=()=>{const done=()=>{dep.setNotes(dep.NOTES().filter(y=>y.id!==n.id));notesSave();drawNotesPage()};if(API&&n.ok)api('DELETE','/notes/'+n.id).then(done).catch(()=>toastMsg('Could not reach the server'));else done()};
    r.append(m,x);const t=document.createElement('div');t.className='ntx';t.textContent=n.text;c.append(r,t);
    if(n.imgs&&n.imgs.length){const g=document.createElement('div');g.className='ntimgs';for(const nm of n.imgs){
      const w=document.createElement('div');w.className='ntimgw';
      const im=document.createElement('img');im.src='api/notes/img/'+nm;im.loading='lazy';im.alt='Photo on note';im.onclick=()=>window.open(im.src,'_blank');w.append(im);
      if(API&&n.ok){   // Remove: first tap asks, second tap deletes just this photo
        const rm=document.createElement('button');rm.className='jtool jdel ntrm';rm.textContent='Remove';
        rm.onclick=e=>{e.stopPropagation();
          if(!rm._arm){rm._arm=1;rm.textContent='Tap again to remove';setTimeout(()=>{rm._arm=0;rm.textContent='Remove'},4000);return}
          rm.disabled=true;
          api('DELETE','/notes/'+n.id+'/img/'+nm).then(j=>{const sv=((j&&j.items)||[]).find(x=>x.id===n.id);n.imgs=sv?(sv.imgs||[]):n.imgs.filter(x=>x!==nm);notesSave();toastMsg('Photo removed');drawNotesPage()}).catch(()=>{rm.disabled=false;toastMsg('Could not remove the photo')})};
        w.append(rm)}
      g.append(w)}c.append(g)}
    if(API&&(n.imgs||[]).length<4){const fi=document.createElement('input');fi.type='file';fi.accept='image/*';fi.hidden=true;fi.onchange=()=>{const f=fi.files[0];fi.value='';if(f)notesPhoto(n,f)};
      const pb=document.createElement('button');pb.className='jtool';pb.textContent='📷 Add photo';pb.onclick=e=>{e.stopPropagation();fi.click()};const pr=document.createElement('div');pr.className='ntbar';pr.append(pb,fi);c.append(pr)}
    d.append(c);
  }
  if(!NOTES.length)pempty(d,'📝','No notes yet','Tap ⚑ Report wrong time on a journey or stop board, or add a note above.');
  }
  return drawNotesPage;
}
