// Small date and constant helpers for the planner (stage 1 of splitting planner.js). Classic script: loaded before planner.js, defines globals only.
// Nothing here reads page state apart from ukDay (routes.js) and localStorage, and everything is called after load.
function dayDiff(a,b){return Math.round((Date.parse(a+'T00:00:00Z')-Date.parse(b+'T00:00:00Z'))/864e5)}
function ukToday(){return ukDay(new Date())}
function ukTomorrow(){return ukDay(new Date(Date.now()+864e5))}
function dayWord(d){return new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'short',timeZone:'UTC'})}
function dayKind(d){const w=new Date(d+'T12:00:00Z').getUTCDay();return w===0?'Sunday':w===6?'Saturday':'weekday'}
function savedStart(){try{const v=localStorage.getItem('jstart');return v||null}catch(e){return null}}
const POSTCODE_RE=/^[a-z]{1,2}\d[a-z\d]?(\s*\d[a-z]{0,2})?$/i;
const MILE=1609;
