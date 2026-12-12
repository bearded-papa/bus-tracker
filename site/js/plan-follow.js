// The follow guide (stage 5 of the planner split, moved out of planner.js): the guide card, following a journey's legs on the map, the get-off stop marker.
// Plain script like the other plan-*.js files; loaded right after planner.js and uses its globals (jLayer, jsheet, jMini, lineBox, followed, markers, TT, lastMe ...).
// A journey with a change that is about to run (opened from an alert, the planner or Saved): the search bar shows the first bus, then the next one once you are done with the first.
// Done = your phone is within 100 m of its get-off stop; with no recent location fix, the scheduled arrival time passing instead.
let legTimer=null;
// The guide card (like a maps app): the next thing to do, when you arrive, and an End button. Shown while a forced Follow runs.
const jnav=document.createElement('div');jnav.id='jnav';jnav.hidden=true;jnav.innerHTML='<div class="jnh"></div><div class="jns"></div><button class="jnm" hidden>Plan next</button><button class="jne">End</button>';document.body.append(jnav);
jnav.querySelector('.jnh').onclick=()=>{jsheet.classList.remove('min')};   // tap the card to open the full plan
jnav.querySelector('.jne').onclick=()=>{const ln=lineBox.value,mine=jLegs&&ln&&jLegs.some(l=>String(l.tr[0])===ln);stopLegWatch();if(mine)setRoute('');clearJRoute();toastMsg('Guide ended')};   // End also drops the bus filter the guide set
function navMissed(on,fn){const b=jnav.querySelector('.jnm');b.hidden=!on;b.onclick=fn||null}
function navPaint(head,sub){jnav.hidden=false;jnav.querySelector('.jnh').textContent=head;jnav.querySelector('.jns').textContent=sub;guideGap()}
// Keep the map buttons (zoom, locate) below the guide card instead of under it
function guideGap(){try{document.documentElement.style.setProperty('--jn',(jnav.hidden?0:jnav.offsetHeight+16)+'px');document.documentElement.classList.toggle('guide',!jnav.hidden)}catch(e){}}
var jFollowTxt='';   // what a forced Follow is doing now (walk to a stop, or ride): shown in the minimised plan bar
function stopLegWatch(){try{localStorage.removeItem('bt-guide')}catch(e){}window.navBox=null;clearInterval(legTimer);legTimer=null;jnav.hidden=true;navMissed(false);guideGap();if(jFollowTxt){jFollowTxt='';if(jMini)try{jMini(jsheet.classList.contains('min'))}catch(e){}}}
// The leg's own bus, if it is on the map: roughly how far away it is (straight line, about 350 m a minute in town). Empty when it is not showing.
function busAway(lg,bs){for(const m of markers.values())if(m._fc&&TT.trips[m._fc.ti]===lg.tr){const q=TT.stops[bs],dm=distM(m.getLatLng().lat,m.getLatLng().lng,q[1],q[2]);return dm<150?' · bus is at the stop':` · bus ~${Math.max(1,Math.round(dm/350))} min away (${dm<1000?Math.round(dm/10)*10+' m':(dm/1000).toFixed(1)+' km'})`}return ''}
// Live buses are only fetched for what the map shows plus this box, so it covers you, the boarding stop and the stops the bus passes just before it (otherwise a bus still on its way in is never fetched).
function navBoxFor(lg){try{const b=TT.stops[lg.tr[5][lg.a]],bx=lastMe?L.latLngBounds([b[1],b[2]],[lastMe.lat,lastMe.lng]):L.latLngBounds([b[1],b[2]],[b[1],b[2]]);for(let j=Math.max(0,lg.a-15);j<lg.a;j++){const q=TT.stops[lg.tr[5][j]];bx.extend([q[1],q[2]])}return bx.pad(.6)}catch(e){return null}}
function followLegs(legs,force){
  stopLegWatch();if(!legs||(!force&&legs.length<2))return false;
  if(force){if(TT.date!==ukToday()||jny.day){toastMsg('Following works for a plan that runs today.');return false}}
  else if(TT.date!==ukToday()||ukSvc(new Date())<legs[0].tr[6][legs[0].a]-1800)return false;   // only for a journey that is about to run or running: a preview of a later trip leaves the search bar alone
  const fixOK=()=>!!lastMe&&Date.now()-liveT<60000,dStop=si=>{const q=TT.stops[si];return L.latLng(q[1],q[2]).distanceTo(lastMe)};
  // Follow with a GPS fix starts from where you are: the leg whose stops you are nearest (so starting on the second bus follows the second bus)
  const locate=()=>{let i=0,bd=1e12;legs.forEach((lg,n)=>{for(let j=lg.a;j<=lg.b;j++){const d=dStop(lg.tr[5][j]);if(d<bd-1){bd=d;i=n}}});return i};
  window.navBox=null;if(force)window.navBox=navBoxFor(legs[0]);
  let located=!!force&&fixOK(),k=located?locate():0,shown=String(legs[k].tr[0]);setRoute(shown);const got=[];
  // Follow (forced): once a leg is about to board, follow that leg's own bus on the map, found by its matched timetable trip.
  const grab=()=>{if(!force||got[k])return;const lg=legs[k];if(ukSvc(new Date())<lg.tr[6][lg.a]-120)return;for(const m of markers.values())if(m._fc&&TT.trips[m._fc.ti]===lg.tr){got[k]=true;startFollow(m);return}};
  if(force)try{const z=legs[legs.length-1],ix=legs.map(l=>TT.trips.indexOf(l.tr));if(ix.every(i=>i>=0))localStorage.setItem('bt-guide',JSON.stringify({d:TT.date,end:z.tr[6][z.b],legs:legs.map((l,n)=>[ix[n],l.a,l.b])}))}catch(e){}   // remembered so a phone that reloads the page while you are in another app can carry on
  let missN=0;
  const tick=()=>{
    if(lineBox.value!==shown||!jLayer){stopLegWatch();return}   // you changed the search or closed the journey: leave it alone
    if(force&&!located&&fixOK()){located=true;const i=locate();if(i!==k){k=i;shown=String(legs[k].tr[0]);setRoute(shown);window.navBox=navBoxFor(legs[k])}}
    grab();
    const lg=legs[k],s=TT.stops[lg.tr[5][lg.b]],now=ukSvc(new Date());
    if(force){   // say what you should be doing: walk to the stop the next bus leaves from, or ride
      const bs=lg.tr[5][lg.a],on=followed&&followed._fc&&TT.trips[followed._fc.ti]===lg.tr,ln=String(lg.tr[0]);let tx,ride=null;
      if(!on&&now<lg.tr[6][lg.b]&&fixOK()&&dStop(bs)>80){tx=`Walk to ${stopName(bs)} · ${walkMin(dStop(bs))} min · ${ln} at ${hhmm(lg.tr[6][lg.a])} · in ${Math.max(0,Math.round((lg.tr[6][lg.a]-now)/60))} min`;if(now<lg.tr[6][lg.a]+60)tx+=busAway(lg,bs)}
      else if(now<lg.tr[6][lg.a]-120){
        tx=`${ln} from ${stopName(bs)} at ${hhmm(lg.tr[6][lg.a])} · in ${Math.max(0,Math.round((lg.tr[6][lg.a]-now)/60))} min`;
        tx+=busAway(lg,bs);
      }
      else{ride=on?{stop:stopName(lg.tr[5][lg.b]),t:lg.tr[6][lg.b]}:null;tx=`${ln} · get off at ${stopName(lg.tr[5][lg.b])} ${hhmm(lg.tr[6][lg.b])} · in ${Math.max(0,Math.round((lg.tr[6][lg.b]-now)/60))} min`+(on&&goStops>=0?(goStops===0?' · this stop':` · ${goStops} stop${goStops===1?'':'s'}`):'')};
      // Missed it: the bus left its boarding stop over 90 s ago, you have a fresh fix and are over 150 m from that stop, it is not the bus you are following,
      // you are not near where the bus should be (a stop it served in the last 6 min or the next 90 s, so a late bus you are riding does not count) and this held on two checks in a row.
      let rid=false;if(!on&&fixOK())for(let j=lg.a;j<=lg.b&&!rid;j++){const tj=lg.tr[6][j];if(tj>=now-360&&tj<=now+90&&dStop(lg.tr[5][j])<250)rid=true}
      missN=(!on&&!rid&&fixOK()&&dStop(bs)>150&&now>lg.tr[6][lg.a]+90&&now<lg.tr[6][lg.b])?missN+1:0;const missed=missN>=2;
      navMissed(missed,missed?()=>{const z=legs[legs.length-1],ds=jny.toOpts&&jny.toOpts.lat!=null?{lat:jny.toOpts.lat,lon:jny.toOpts.lon,label:jny.toOpts.label}:{lat:TT.stops[z.tr[5][z.b]][1],lon:TT.stops[z.tr[5][z.b]][2],label:stopName(z.tr[5][z.b])};
        stopLegWatch();window.jAutoFind=true;planWith('to',ds.lat,ds.lon,ds.label);planWith('from',lastMe.lat,lastMe.lng,'My location');toastMsg('Planning the next bus from where you are')}:null);
      if(missed)tx=`Missed the ${ln}? · bus left ${hhmm(lg.tr[6][lg.a])}`;
      {const z=legs[legs.length-1],er=Math.max(0,Math.round((z.tr[6][z.b]-now)/60));
        // Riding the bus: say once what to do and when (get off, stops to go; the time and minutes underneath). Otherwise the line, stop and departure time.
        if(ride&&!missed)navPaint(`Get off at ${ride.stop}`+(goStops>=0?(goStops===0?' · this stop':` · ${goStops} stop${goStops===1?'':'s'}`):''),`${hhmm(ride.t)} · in ${Math.max(0,Math.round((ride.t-now)/60))} min`+(legs.length>1&&lg!==z?` · then ${chgWord(legs.length-1-k)} to go`:''));
        else navPaint(tx,`Arrive ${hhmm(z.tr[6][z.b])} at ${stopName(z.tr[5][z.b])} · ${er} min`)}
      if(tx!==jFollowTxt){jFollowTxt=tx;if(jMini)try{jMini(jsheet.classList.contains('min'))}catch(e){}}
    }
    if(now<lg.tr[6][lg.a]-120)return;   // not boarded yet
    const fix=lastMe&&Date.now()-liveT<60000;
    const done=fix?L.latLng(s[1],s[2]).distanceTo(lastMe)<100:now>=lg.tr[6][lg.b];
    if(!done)return;
    if(k>=legs.length-1){stopLegWatch();toastMsg('You have arrived');const sh=shown;setTimeout(()=>{if(lineBox.value===sh)setRoute('');if(jLegs===legs)clearJRoute()},120000);return}   // two minutes after arriving the bus filter clears, unless you have changed the search   // only a forced follow rides the last bus to the end
    k++;shown=String(legs[k].tr[0]);setRoute(shown);if(force)window.navBox=navBoxFor(legs[k]);toastMsg('Now bus '+shown);grab();
    if(!force&&k>=legs.length-1)stopLegWatch();
  };
  legTimer=setInterval(tick,5000);grab();if(force)tick();return true;   // a forced Follow paints the guide card at once, not after the first 5 s tick
}
// While you follow a bus on a journey shown on the map, the stop where you get off is marked with how many stops are left (stops to go: counted from the stop nearest the bus, so it is approximate).
var jLegs=null,goLayer=null,goText='',goStops=-1;
function paintGetOff(){
  try{
    const lg=jLegs&&jLayer&&followed&&TT?jLegs.find(l=>String(l.tr[0])===String(followed._line||'')):null;
    if(!lg){if(goLayer){map.removeLayer(goLayer);goLayer=null}goText='';goStops=-1;return}
    const s=TT.stops[lg.tr[5][lg.b]],bp=followed.getLatLng();
    let bi=lg.a,bd=1e12;for(let k=lg.a;k<=lg.b;k++){const q=TT.stops[lg.tr[5][k]],d=distM(bp.lat,bp.lng,q[1],q[2]);if(d<bd){bd=d;bi=k}}
    // The count goes on the guide card at the top, not on the map, where the flag covered the Destination label.
    goStops=Math.max(0,lg.b-bi);if(goLayer){map.removeLayer(goLayer);goLayer=null}
  }catch(e){logErr('go flag',e&&e.message||e)}
}
setInterval(paintGetOff,3000);

// The phone can drop this page while you are in another app and reload it: pick the guide up again from where it was (same day, before the last bus arrives).
(function(){
  let sv=null;try{sv=JSON.parse(localStorage.getItem('bt-guide')||'null')}catch(e){}
  if(!sv||!sv.legs||!sv.legs.length||sv.d!==ukToday()||ukSvc(new Date())>sv.end+600){try{localStorage.removeItem('bt-guide')}catch(e){}return}
  loadTT().then(()=>{try{
    if(!TT||TT.date!==sv.d||jLegs)return;
    const legs=sv.legs.map(x=>({tr:TT.trips[x[0]],a:x[1],b:x[2]}));if(legs.some(l=>!l.tr))return;
    const a=TT.stops[legs[0].tr[5][legs[0].a]],z=TT.stops[legs[legs.length-1].tr[5][legs[legs.length-1].b]];
    showJourney(legs,null,{f:[a[1],a[2]],t:[z[1],z[2]]});
    if(jLegs&&followLegs(jLegs,true)){if(jMini)jMini(true);toastMsg('Guide carried on')}
  }catch(e){logErr('guide resume',e&&e.message||e)}});
})();
