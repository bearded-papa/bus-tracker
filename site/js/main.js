// The page's set-up code (it was an inline module in index.html; it is a file so the CSP can drop 'unsafe-inline' for scripts).
// Weather lives in its own file (the first piece of the later split). If it fails to load, the rest of the page works without it.
import {initWeather} from '../pages/weather.js';
import {initSaved} from '../pages/saved-page.js';
// The Saved page lives in saved-page.js (step 3 of the split); saved data and the journey functions stay in js/saved.js.
window.drawSavedPage=initSaved({dayWord:(...a)=>dayWord(...a),distM:(...a)=>distM(...a),hhmm:(...a)=>hhmm(...a),mkInfo:(...a)=>mkInfo(...a),openPage:(...a)=>openPage(...a),openSavedRoute:(...a)=>openSavedRoute(...a),pbtn:(...a)=>pbtn(...a),pempty:(...a)=>pempty(...a),pruneSaved:(...a)=>pruneSaved(...a),routeStatus:(...a)=>routeStatus(...a),saveJ:(...a)=>saveJ(...a),tabsBar:(...a)=>tabsBar(...a),ukToday:(...a)=>ukToday(...a),ukTomorrow:(...a)=>ukTomorrow(...a),API:()=>API,DAYN:()=>DAYN,LEAVE_BUFFER:()=>LEAVE_BUFFER,ready:()=>readySecs(),ruleWalk:c=>ruleWalk(c),SAVED_TABS:()=>SAVED_TABS,TT:()=>TT,pageOpen:()=>pageOpen,savedJ:()=>savedJ,srv:()=>srv,setSavedJ:v=>{savedJ=v}});
import {initAlerts} from '../pages/alerts-page.js';
// The Alerts page lives in alerts-page.js (step 3 of the split); alert timers and polling stay in js/alerts.js.
window.drawAlerts=initAlerts({alertTabs:(...a)=>alertTabs(...a),disOnly:()=>disOnly,hero:(...a)=>hero(...a),alertCount:(...a)=>alertCount(...a),api:(...a)=>api(...a),bnEnable:(...a)=>bnEnable(...a),bnOn:(...a)=>bnOn(...a),bnPoll:(...a)=>bnPoll(...a),drawChips:drawChips,drawDisPage:(...a)=>drawDisPage(...a),hhmm:(...a)=>hhmm(...a),mkInfo:(...a)=>mkInfo(...a),openPage:(...a)=>openPage(...a),pbtn:(...a)=>pbtn(...a),pdesc:(...a)=>pdesc(...a),pempty:(...a)=>pempty(...a),say:(...a)=>say(...a),ukSecs:(...a)=>ukSecs(...a),ukToday:(...a)=>ukToday(...a),updateWake:(...a)=>updateWake(...a),API:()=>API,srv:()=>srv,TT:()=>TT,status:()=>status,watches:()=>watches,DAYN:()=>DAYN,LEAVE_BUFFER:()=>LEAVE_BUFFER,ready:()=>readySecs(),ruleWalk:c=>ruleWalk(c),scrollDis:()=>scrollDis,setScrollDis:v=>{scrollDis=v}});
import {initBetaNotes} from '../pages/betanotes.js';
// The Beta notes page lives in betanotes.js (step 3 of the split); the note data and its functions stay in js/notes.js.
window.drawNotesPage=initBetaNotes({api:(...a)=>api(...a),appVer:()=>appVer(),hero:(...a)=>hero(...a),noteNo:(...a)=>noteNo(...a),notesAdd:(...a)=>notesAdd(...a),notesAll:(...a)=>notesAll(...a),notesPhoto:(...a)=>notesPhoto(...a),notesSave:(...a)=>notesSave(...a),notesShare:(...a)=>notesShare(...a),outcomeSummary:()=>outcomeSummary(),pempty:(...a)=>pempty(...a),toastMsg:(...a)=>toastMsg(...a),API:()=>API,NOTES:()=>NOTES,TT:()=>TT,pageOpen:()=>pageOpen,draft:()=>noteDraft,setDraft:v=>{noteDraft=v},setNotes:v=>{NOTES=v}});
import {initSettings} from '../pages/settings-page.js';
// The Settings page lives in settings-page.js: choices kept on the server, shown from the More menu.
window.drawSettingsPage=initSettings({api:(...a)=>api(...a),bnEnable:(...a)=>bnEnable(...a),bnOn:()=>bnOn(),bnPoll:(...a)=>bnPoll(...a),hero:(...a)=>hero(...a),toastMsg:(...a)=>toastMsg(...a),openPage:(...a)=>openPage(...a),API:()=>API,me:()=>srv.me,dev:{pace:()=>WALKSPD,paceBase:WALKBASE,setPace:v=>{WALKSPD=+v;try{localStorage.setItem('bt-pace',String(WALKSPD))}catch(e){}},theme:()=>themePref,setTheme:v=>setTheme(v),style:()=>styleKey,styleList:()=>Object.entries(STYLES).map(([k,v])=>[k,v.name]),setStyle:k=>setMapStyle(k),resetStyle:()=>{try{localStorage.removeItem('bt-style')}catch(e){}styleChosen=false;setMapStyle('street');try{localStorage.removeItem('bt-style')}catch(e){}},loc:()=>manualLoc,useDevice:()=>useDevicePlace()}});
// Settings > This device: open on Planner or Saved instead of the map (only when no link was followed)
try{const sp=localStorage.getItem('bt-start');if((sp==='plan'||sp==='saved')&&!location.hash)setTimeout(()=>openPage(sp==='plan'?'journey':'saved'),1200)}catch(e){}
import {initStatus} from '../pages/status.js';
import {initHistory} from '../pages/history.js';
import {initArchive} from '../pages/archive.js';
import {initShifts} from '../pages/shifts-page.js';
// The Status page lives in status.js (step 3 of the split). It is set up here, after the classic scripts, and reached by the name drawStatusPage.
window.drawShiftsPage=initShifts({pins:()=>{const f=k=>{try{const mp=(myPlaces||[]).find(x=>x.role===k&&x.lat!=null);if(mp)return{name:mp.label,lat:mp.lat,lon:mp.lon};   // the Home / Work pin on the map; else the Home / Work bus stop
const i=TT.stops.findIndex(x=>x[0]===places[k]);if(!places[k]||i<0)return null;const x=TT.stops[i];return{name:stopName(i),lat:x[1],lon:x[2]}}catch(e){return null}};return{home:f('home'),work:f('work')}},api:(...a)=>api(...a),tabsBar:(...a)=>tabsBar(...a),placeSearch:(...a)=>placeSearch(...a),loadDay:(...a)=>loadDay(...a),ukToday:()=>ukToday(),toastMsg:(...a)=>toastMsg(...a),distM:(...a)=>distM(...a),SAVED_TABS:()=>SAVED_TABS});
window.drawHistoryPage=initHistory({api:(...a)=>api(...a),hero:(...a)=>hero(...a),toastMsg:(...a)=>toastMsg(...a),open:k=>openPage(k)});
window.drawArchivePage=initArchive({api:(...a)=>api(...a),hero:(...a)=>hero(...a),toastMsg:(...a)=>toastMsg(...a),open:k=>openPage(k)});
window.drawStatusPage=initStatus({api:(...a)=>api(...a),appVer:()=>appVer(),hero:(...a)=>hero(...a),reportDialog:(...a)=>reportDialog(...a),toastMsg:(...a)=>toastMsg(...a),ttStale:()=>ttStale(),API:()=>API,ERRL:()=>ERRL,SRCH:()=>SRCH,WALKSPD:()=>WALKSPD,TT:()=>TT,clearErrors:()=>{ERRL=[];try{localStorage.removeItem('bt-errs')}catch(e){}}});
window.WX=initWeather({
  api:(m,p)=>api(m,p),
  area:()=>TT&&Array.isArray(TT.centre)?{lat:+TT.centre[0],lon:+TT.centre[1]}:null,   // the middle of the downloaded timetable area
  places:()=>['home','work'].map(k=>{const p=homeWorkPt(k);return p?{key:k,label:(myPlaces.find(x=>x.role===k)||{}).label||(k==='home'?'Home':'Work'),lat:p.lat,lon:p.lon}:null}).filter(Boolean),
  here:()=>{const g=manualLoc?{lat:manualLoc.lat,lon:manualLoc.lon,name:manualLoc.name}:lastMe?{lat:lastMe.lat,lon:lastMe.lng,name:''}:null;
    if(g&&!g.name){try{if(TT){const n=nearestStopTo(g.lat,g.lon);if(n.i>=0)g.name='Near '+stopName(n.i).replace(/\s*\([a-z0-9]{6,10}\)\s*$/i,'')}}catch(e){}}return g},
  search:q=>placeSearch(q,true),
  open:()=>openPage('weather')
});
