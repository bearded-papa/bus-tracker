// Train times and matching: the pure part of trains.js (no page needed, so deploy/js-tests/train-calc.test.js can run it).
const trainMins=(t,e)=>{const a=/^(\d\d):(\d\d)$/.exec(t),b=/^(\d\d):(\d\d)$/.exec(e);if(!a||!b)return null;let d=(+b[1]*60+ +b[2])-(+a[1]*60+ +a[2]);if(d<-720)d+=1440;if(d>720)d-=1440;return d};
function trainStatus(r){   // {text, late}: what to say under the time
  if(r.cancelled||/^cancel/i.test(r.est))return {text:'Cancelled'+(r.why?' · '+r.why:''),late:true};
  const m=trainMins(r.time,r.est);
  if(m!=null&&m>=1)return {text:m+' min late ('+r.est+')'+(r.why?' · '+r.why:''),late:true};
  if(/^delayed/i.test(r.est))return {text:'Delayed'+(r.why?' · '+r.why:''),late:true};
  return {text:r.est&&!/^on time$/i.test(r.est)&&m==null?r.est:'on time',late:false};
}
const TRAIN_SPARE=180;   // seconds to walk onto the platform: a bus must arrive this long before the train leaves
const trainSecs=(s,nowS)=>{const m=/^(\d\d):(\d\d)$/.exec(s||'');if(!m)return null;let t=+m[1]*3600+ +m[2]*60;if(t<nowS-3600)t+=86400;return t};
const trainEstSecs=(r,nowS)=>{const d=trainSecs(r.time,nowS);if(d==null)return null;const m=trainMins(r.time,r.est);return m!=null&&m>0?d+m*60:d};
// Pure part (tested): which of the trains can be caught, and with how much spare. buses: [{ts, there}], trains: [{dep, arrY, ...}]
// How many minutes ahead to ask the live board to start: none for a plan within half an hour, then a little before the leave time, up to the 119 the service allows.
function trainOffset(t0,nowS){const m=Math.round((t0-nowS)/60);return m<=30?0:Math.min(119,m-10)}
const TRAIN_AHEAD=10800;   // plans reach about 3 hours ahead
// A one- or two-minute ride at the end of the bus part, when walking on from the stop before it costs at most 5 minutes more, becomes a walk (pure, tested).
// x: a bus option {legs, there}; pos(stopIdx)->[lat,lon]; X: the station {lat,lon}; wspd: walking metres per second; dist(a,b): metres.
function trainTrim(x,pos,X,wspd,dist){
  const L=x.legs;if(!L||L.length<2)return x;
  const last=L[L.length-1],prev=L[L.length-2];
  if(last.tr[6][last.b]-last.tr[6][last.a]>120)return x;
  const st=[X.lat,X.lon],w0=dist(pos(last.tr[5][last.b]),st)*1.25/wspd,w1=dist(pos(prev.tr[5][prev.b]),st)*1.25/wspd,pa=prev.tr[6][prev.b];
  if(pa+w1>x.there+w0+300)return x;
  return {...x,legs:L.slice(0,-1),there:pa+Math.max(0,w1-120),trimmed:true};
}
function trainMatch(buses,trains,spare){
  const out=[];
  for(const tr of trains){
    const ok=buses.filter(b=>b.there+spare<=tr.dep);if(!ok.length)continue;
    const b=ok.slice().sort((a,c)=>(c.ts-a.ts)||(a.there-c.there))[0];
    out.push({...tr,bus:b,spareSecs:tr.dep-b.there});
  }
  return out.sort((a,b)=>a.arrY-b.arrY);
}

// Station names as you type: "Leeds railway", "leeds train" and "Leeds station" all mean Leeds. list is [[crs, name, lat, lon], ...].
const TRAIN_FILLER=new Set(['station','stations','railway','rail','train','trains','stn','the']);
function trainSearch(q,list,limit){
  const words=(String(q||'').toLowerCase().match(/[a-z0-9]+/g)||[]).filter(w=>!TRAIN_FILLER.has(w));
  if(!words.length||words.join('').length<3)return [];
  const has=n=>{const ps=n.toLowerCase().match(/[a-z0-9]+/g)||[];return words.every(w=>ps.some(p=>p.startsWith(w)))};
  const st=n=>n.toLowerCase().startsWith(words[0])?0:1;
  return list.filter(s=>has(s[1])).sort((a,b)=>st(a[1])-st(b[1])||a[1].length-b[1].length).slice(0,limit||3).map(s=>({crs:s[0],name:s[1],lat:s[2],lon:s[3]}));
}
