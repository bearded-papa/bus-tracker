// The Shifts tab (Saved > Shifts): your repeating two-week rota, a calendar of the next two weeks, and a check of every shift in it: is there a bus that gets
// you in on time and one that gets you home? Times are the timetable's scheduled times, not live ones. The maths is in js/shift-core.js (pure, tested);
// this file draws the page, keeps the rota on the server (/api/shifts) and loads one day's timetable at a time. Wired in main.js like history.js.
export function initShifts(dep){
  const {api,tabsBar,placeSearch,loadDay,ukToday,toastMsg,distM}=dep;
  // Home and Work follow the Home and Work pins unless a place was chosen here (then rota.home / rota.work hold it; null means follow the pin).
  const pin=k=>{try{return dep.pins()[k]||null}catch(e){return null}};
  const E=()=>Object.assign({},rota,{home:rota.home||pin('home'),work:rota.work||pin('work')});
  const el=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e};
  const hm=s=>{s=Math.round(s/60);const h=Math.floor(s/60)%24,m=s%60;return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')};
  const dm=s=>Math.max(1,Math.round(s/60))+' min';
  const WD=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
  const dname=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'});
  const monday=d=>shAdd(d,-((new Date(d+'T12:00:00Z').getUTCDay()+6)%7));
  const KL={'-':'Off','7':'7 am','8':'8 am'};
  let rota=null,loaded=false,loadedAt=0,editing=false,sel=null,run=0,results={},days=[],err='';
  const CK='bt-shcheck';
  // What a saved answer depends on: the places and the times. Change any and the old answers are not used.
  const sig=r=>JSON.stringify([r.home,r.work,r.types,r.pattern]);
  const cache=()=>{const g=sig(E());try{const c=JSON.parse(localStorage.getItem(CK)||'null');return c&&c.sig===g?c:{sig:g,d:{}}}catch(e){return{sig:g,d:{}}}};
  const putCache=c=>{try{localStorage.setItem(CK,JSON.stringify(c))}catch(e){}};
  // The nearest stops to a place on one day's timetable: {i, d} (stop number, metres), within 800 m, at most 10; else the nearest 3 within 3 km.
  function near(b,pl){
    const all=[];b.TT.stops.forEach((x,i)=>{const d=distM(pl.lat,pl.lon,x[1],x[2]);if(d<=3000)all.push({i,d})});
    all.sort((a,c)=>a.d-c.d);const close=all.filter(x=>x.d<=800).slice(0,10);return close.length?close:all.slice(0,3);
  }
  async function load(){
    try{const r=await api('GET','/shifts');rota=r&&r.shifts||null;err=''}catch(e){err=String(e&&e.message||e)}
    loaded=true;loadedAt=Date.now();
  }
  // One day's answer from that day's timetable bundle (used by the Shifts tab and by today's card on the Commutes sheet).
  function compute(b,kind){
    const t=rota.types[kind];
    try{
      const ctx={TT:b.TT,tripsAt:b.tripsAt,stopGrid:b.stopGrid,WALKMAX:400,maxWait:60,WALKSPD:+(localStorage.getItem('bt-pace')||1.25)||1.25},hl=near(b,E().home),wl=near(b,E().work);   // stopGrid, WALKMAX and maxWait are what a journey with a change needs (the planner passes the same)
      if(!hl.length||!wl.length)return{state:'unchecked',why:'no bus stops near '+(!hl.length?'home':'work')};
      const chk=shCheck(ctx,hl,wl,shSecs(t.start),shSecs(t.finish));return Object.assign({chk,start:shSecs(t.start),finish:shSecs(t.finish)},shVerdict(chk));
    }catch(e){try{console.error('shift check',e)}catch(_){}return{state:'unchecked',why:'check failed ('+String(e&&e.message||e).slice(0,80)+')'}}
  }
  // Today's shift and its answer for the Commutes sheet: {kind, start, finish, res} or null (no rota, a day off, not ready, or no timetable for today).
  let tdAt=0,tdVal=null;
  async function today(){
    if(Date.now()-tdAt<60000)return tdVal;
    tdAt=Date.now();tdVal=null;
    try{
      if(!loaded||Date.now()-loadedAt>300000)await load();
      if(!rota||!shReady(E()))return tdVal;
      const d=ukToday(),kind=shKind(rota,d);if(kind==='-'||kind==null)return tdVal;
      const b=await loadDay(d);if(!b)return tdVal;
      const t=rota.types[kind];tdVal={kind,start:t.start,finish:t.finish,res:compute(b,kind)};
    }catch(e){tdVal=null}
    return tdVal;
  }
  // Check every day with a shift in the next 14 days, one timetable at a time. Days the server has no timetable for stay "not checked".
  async function check(my,redraw){
    results={};days=[];
    if(!rota||!shReady(E()))return;
    let avail=[];try{avail=(await api('GET','/timetable/days',undefined,true)).days||[]}catch(e){}
    if(my!==run)return;
    const have=new Map(avail.map(x=>[x.date,x]));days=avail.map(x=>x.date);
    const c=cache(),today=ukToday();
    for(let k=0;k<28;k++){
      const date=shAdd(today,k),kind=shKind(rota,date);
      if(kind==='-'||kind==null)continue;
      const a=have.get(date);
      if(!a){results[date]={state:'unchecked'};continue}
      const old=c.d[date];
      if(old&&old.made===a.made&&old.kind===kind){results[date]=old.res;continue}
      redraw(date);
      const b=await loadDay(date);if(my!==run)return;
      if(!b){results[date]={state:'unchecked',why:'timetable would not load'};continue}
      const res=compute(b,kind);
      results[date]=res;c.d[date]={made:a.made,kind,res};putCache(c);
      await new Promise(r=>setTimeout(r,30));   // let the page breathe between days
    }
    redraw(null);
  }
  async function save(r){
    try{const o=await api('PUT','/shifts',r);rota=o.shifts;err='';tdAt=0;return true}catch(e){toastMsg('Could not save the rota ('+(e.detail||e.message)+')');return false}
  }
  // ---- the setup form: places, times, the fortnight ----
  function placePick(label,cur,set,pk){
    const box=el('div','shbox');box.append(el('b',null,label));
    const pn=pin(pk),txt=c=>c?c.name||'chosen':pn?'From your '+label+' pin: '+(pn.name||'pinned stop'):'Not chosen yet (no '+label+' pin either)';
    const show=el('div','shcur'+(pn&&!cur?' shok':''),pn&&!cur?'✓ '+txt(cur):txt(cur));box.append(show);   // a green tick when the place is already taken from the pin
    const inp=el('input','shin');inp.type='search';inp.placeholder='Search for a place or postcode';inp.setAttribute('aria-label',label+' search');
    const out=el('div','shres');let t=null;
    inp.oninput=()=>{clearTimeout(t);const q=inp.value.trim();out.replaceChildren();if(q.length<3)return;
      t=setTimeout(async()=>{try{const ps=(await placeSearch(q,true))||[];out.replaceChildren();if(!ps.length)out.append(el('div','shnone','Nothing found'));
        for(const p of ps.slice(0,5)){const b=el('button','shopt',p.name+(p.sub?' · '+p.sub:''));b.type='button';b.onclick=()=>{set({name:p.name,lat:p.lat,lon:p.lon});show.className='shcur';show.textContent=p.name;if(rb)rb.hidden=false;out.replaceChildren();inp.value=''};out.append(b)}}catch(e){}},400)};
    // With a pin and no other place chosen, the search stays folded away behind "Choose a different place".
    const fold=!!pn&&!cur;inp.hidden=fold;
    let chg=null;if(fold){chg=el('button','shlink','Choose a different place');chg.type='button';chg.onclick=()=>{inp.hidden=false;chg.hidden=true;inp.focus()};}
    box.append(inp,out);if(chg)box.append(chg);
    var rb=null;if(pn){rb=el('button','shlink','↺ Use my '+label+' pin');rb.type='button';rb.hidden=!cur;rb.onclick=()=>{set(null);show.className='shcur shok';show.textContent='✓ '+txt(null);rb.hidden=true;inp.hidden=true;out.replaceChildren();if(chg)chg.hidden=false;else{chg=el('button','shlink','Choose a different place');chg.type='button';chg.onclick=()=>{inp.hidden=false;chg.hidden=true;inp.focus()};box.append(chg)}};box.append(rb)}
    return box;
  }
  function form(d){
    const w=JSON.parse(JSON.stringify(rota||{anchor:monday(ukToday()),pattern:new Array(14).fill('-'),types:{'7':{start:'',finish:''},'8':{start:'',finish:''}},home:null,work:null,swaps:{}}));
    const card=el('div','wncard shform');d.append(card);
    card.append(el('b',null,rota?'Edit my pattern':'Set up my shifts'),el('small',null,'Home and Work follow your Home and Work pins unless you choose another place. The times and fortnight are yours to enter: nothing is guessed.'));
    card.append(placePick('Home',w.home,p=>w.home=p,'home'),placePick('Work',w.work,p=>w.work=p,'work'));
    const tm=el('div','shbox');tm.append(el('b',null,'Start and finish times'));
    for(const k of ['7','8']){
      const r=el('div','shrow');r.append(el('span',null,KL[k]+' shift'));
      const a=el('input','shtime');a.type='time';a.value=w.types[k].start;a.setAttribute('aria-label',KL[k]+' start');a.onchange=()=>w.types[k].start=a.value;
      const b=el('input','shtime');b.type='time';b.value=w.types[k].finish;b.setAttribute('aria-label',KL[k]+' finish');b.onchange=()=>w.types[k].finish=b.value;
      r.append(a,el('span',null,'to'),b);tm.append(r);
    }
    card.append(tm);
    const pb=el('div','shbox');pb.append(el('b',null,'My fortnight'),el('small',null,'Tap a day to change it: Off, 7 am, 8 am.'));
    const wk=el('div','shrow');wk.append(el('span',null,'This week is'));
    const sel1=el('select','shin');for(const [v,l] of [['0','week 1'],['1','week 2']]){const o=el('option',null,l);o.value=v;sel1.append(o)}
    // The anchor is the Monday of week 1: this Monday when this is week 1, the one before when this is week 2.
    const thisMon=monday(ukToday());sel1.value=rota&&shDays(w.anchor,thisMon)%14>=7?'1':'0';wk.append(sel1);pb.append(wk);
    const grid=el('div','shgrid pat');pb.append(grid);
    const paint=()=>{grid.replaceChildren();for(let i=0;i<14;i++){
      if(i%7===0)grid.append(el('div','shwk','Week '+(i/7+1)));
      const b=el('button','shcell k'+w.pattern[i]);b.type='button';b.append(el('i',null,WD[i%7]),el('b',null,KL[w.pattern[i]].replace(' ','')));
      b.onclick=()=>{w.pattern[i]=w.pattern[i]==='-'?'7':w.pattern[i]==='7'?'8':'-';paint()};grid.append(b)}};
    paint();card.append(pb);
    const bar=el('div','shbar');
    const ok=el('button','jfind','Save and check');ok.type='button';
    ok.onclick=async()=>{
      w.anchor=sel1.value==='1'?shAdd(thisMon,-7):thisMon;
      if((!w.home&&!pin('home'))||(!w.work&&!pin('work'))){toastMsg('Choose both home and work first, or set Home and Work pins');return}
      for(const k of ['7','8'])if(w.pattern.includes(k)&&(!w.types[k].start||!w.types[k].finish)){toastMsg('Fill in the '+KL[k]+' start and finish');return}
      if(await save(w)){editing=false;draw()}
    };
    bar.append(ok);
    if(rota){const c=el('button',null,'Cancel');c.type='button';c.onclick=()=>{editing=false;draw()};bar.append(c)}
    card.append(bar);
    if(rota&&Object.keys(rota.swaps||{}).length){const cl=el('button','shlink','Clear my '+Object.keys(rota.swaps).length+' single-day change'+(Object.keys(rota.swaps).length===1?'':'s'));cl.type='button';cl.onclick=async()=>{if(!confirm('Put every single-day change back to your pattern?'))return;const w2=JSON.parse(JSON.stringify(rota));w2.swaps={};if(await save(w2)){editing=false;draw()}};card.append(cl)}
  }
  // Change this one date only (Off, 7 am, 8 am). The repeating fortnight is not touched; choosing what the pattern already says removes the change.
  async function swapTo(date,v){
    if(v!=='-'){const t=rota.types[v]||{};if(shSecs(t.start)==null||shSecs(t.finish)==null){toastMsg('Fill in the '+KL[v]+' start and finish first');editing=true;draw();return}}
    const w=JSON.parse(JSON.stringify(rota));w.swaps=w.swaps||{};
    const base=shKind(Object.assign({},w,{swaps:{}}),date);
    if(v===base)delete w.swaps[date];else w.swaps[date]=v;
    delete results[date];
    if(await save(w)){run++;draw()}
  }
  function swapBar(box,date,kind){
    if(date<ukToday())return;
    const base=shKind(Object.assign({},rota,{swaps:{}}),date),changed=(rota.swaps||{})[date]!=null;
    const seg=el('div','shseg');
    for(const v of ['-','7','8']){const b=el('button','shpick'+(v===kind?' on':''),v==='-'?'Off':KL[v]);b.type='button';b.setAttribute('aria-pressed',v===kind?'true':'false');b.onclick=()=>{if(v!==kind)swapTo(date,v)};seg.append(b)}
    box.append(seg);
    if(changed){box.append(el('small',null,'Normally '+(base==='-'?'off':KL[base]+' start')+' (your pattern). Changed for this date only.'));
      const r=el('button','shlink','↺ Back to my pattern');r.type='button';r.onclick=()=>swapTo(date,base);box.append(r)}
    else box.append(el('small',null,'Changes this date only.'));
  }
  // ---- the answer for one day, in words ----
  function detail(date,r){
    const box=el('div','wncard shdet');const kind=shKind(rota,date);
    box.append(el('b',null,dname(date)+' · '+(kind==='-'?'Off':KL[kind]+' start')));
    swapBar(box,date,kind);
    if(kind==='-'){box.append(el('small',null,'A day off. Nothing to check.'));return box}
    const t=rota.types[kind];
    if(!r||r.state==='unchecked'){box.append(el('div','shnc','Not checked'),el('small',null,(r&&r.why)||'No timetable for this day yet, so it is not checked. It is not a sign the buses are fine.'));return box}
    const c=r.chk;
    const line=(h,txt,bad)=>{const x=el('div','shline'+(bad?' bad':''));x.append(el('b',null,h),el('span',null,txt));box.append(x)};
    if(!c.in.n)line('Way in','No bus gets you there by '+t.start+'. Time to sort a lift.',true);
    else line('Way in','Leave '+hm(c.in.leave)+', arrive '+hm(c.in.arrive)+' ('+dm(r.start-c.in.arrive)+' to spare)'+(c.in.changes?' · '+c.in.changes+' change':' · direct')+(c.in.safe!=null?'. If that bus doesn\'t turn up, leave '+hm(c.in.safe)+' instead.':'. Only one bus gets you there on time.'),false);
    if(!c.home.n)line('Way home','No bus within an hour of finishing at '+t.finish+'. Time to sort a lift.',true);
    else line('Way home','Leave '+hm(c.home.leave)+', home '+hm(c.home.arrive)+(c.home.changes?' · '+c.home.changes+' change':' · direct')+(c.home.next!=null?'. The next one leaves '+hm(c.home.next)+'.':'. Only one bus within the hour.'),false);
    box.append(el('small',null,'Scheduled times from the timetable, not live ones.'));
    return box;
  }
  // ---- the page ----
  function draw(){
    const d=document.getElementById('pshifts');if(!d)return;d.innerHTML='';
    tabsBar(d,dep.SAVED_TABS());
    if(!loaded){d.append(el('div','shnone','Loading…'));return}
    if(err&&!rota){d.append(el('div','shnone','The server did not answer ('+err+'). It may need updating for this page.'));return}
    if(editing||!rota){form(d);return}
    const my=++run;
    if(!shReady(E())){d.append(el('div','shnone',E().home&&E().work?'Your rota is missing some times.':'Set a Home and a Work pin (or choose places here) so the buses can be checked.'));const b=el('button','jfind','Edit my pattern');b.type='button';b.onclick=()=>{editing=true;draw()};d.append(b);return}
    paint(d,my);
  }
  function paint(d,my){
    const top=el('div','shtop');d.append(top);
    const cal=el('div','shgrid');const det=el('div');
    const view={off:0,weeks:4};
    const today=ukToday(),mon0=monday(today);
    const drawCal=()=>{
      const start=shAdd(mon0,view.off),n=view.weeks*7;
      // problems first
      top.replaceChildren();
      const bad=Object.keys(results).sort().filter(k=>results[k].state==='lift'),nc=Object.keys(results).filter(k=>results[k].state==='unchecked').length,pend=[...new Array(28).keys()].some(k=>{const dt=shAdd(today,k);return shKind(rota,dt)!=='-'&&!results[dt]});
      const h=el('div','shsum'+(bad.length?' bad':''));
      h.append(el('b',null,pend?'Checking your shifts…':bad.length?bad.length+(bad.length===1?' shift needs':' shifts need')+' a lift':'Every checked shift has a bus in and a bus home'));
      top.append(h);
      for(const k of bad){const r=results[k],b=el('button','shprob');b.type='button';b.append(el('b',null,dname(k)),el('span',null,(r.noIn&&r.noHome?'no bus in or home':r.noIn?'no bus gets you in on time':'no bus home')));b.onclick=()=>{sel=k;drawCal()};top.append(b)}
      const last=days.length?days[days.length-1]:null;
      top.append(el('small',null,last?'Checked up to '+dname(last)+(nc?'. '+nc+(nc===1?' later shift is':' later shifts are')+' not checked: no timetable yet.':'.'):'No timetable days found yet, so nothing is checked.'));
      top.append(el('small',null,'Scheduled times from the timetable, not live ones. Re-checked whenever the timetable changes.'));
      cal.replaceChildren();
      for(const x of WD)cal.append(el('div','shhd',x));
      for(let k=0;k<n;k++){
        const date=shAdd(start,k),kind=shKind(rota,date),r=results[date],past=date<today;
        const b=el('button','shcell k'+kind+(past?' past':'')+(date===today?' today':'')+(sel===date?' sel':'')+(r?' s-'+r.state:''));b.type='button';
        b.append(el('i',null,String(+date.slice(8))+((rota.swaps||{})[date]!=null?' ↺':'')),el('b',null,(KL[kind]||'?').replace(' ','')));
        if(kind!=='-'&&!past)b.append(el('em',null,r?(r.state==='ok'?'✓':r.state==='lift'?'⚠':'?'):'…'));
        b.setAttribute('aria-label',dname(date)+', '+(KL[kind]||'')+(r?', '+(r.state==='ok'?'buses fine':r.state==='lift'?'needs a lift':'not checked'):''));
        b.onclick=()=>{sel=sel===date?null:date;drawCal()};cal.append(b);
      }
      det.replaceChildren();if(sel&&sel>=start)det.append(detail(sel,results[sel]));
    };
    d.append(cal,det);
    const bar=el('div','shbar');const ed=el('button',null,'✎ Edit my pattern');ed.type='button';ed.onclick=()=>{editing=true;draw()};bar.append(ed);d.append(bar,el('small','shnote','Edit my pattern changes every fortnight. To change one day, tap it above.'));
    drawCal();
    check(my,()=>{if(my===run)drawCal()}).then(()=>{if(my===run)drawCal()});
  }
  const page=async function drawShiftsPage(){
    const d=document.getElementById('pshifts');if(d){d.innerHTML='';d.append(el('div','shnone','Loading…'))}
    editing=false;sel=null;await load();draw();
  };
  page.today=today;
  return page;
}