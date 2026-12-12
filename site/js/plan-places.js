// Place search for the planner and the map search box (moved out of planner.js, stage 4 of the planner split).
// Needs: map (Leaflet), POSTCODE_RE (plan-util.js). Plain script: osSearch, placeSearch and OSOK are globals like the other plan-*.js files.
// Real places (OpenStreetMap's Nominatim) turned into the nearest bus stop. Only what you type is sent, and only after you pause.
// Place search. UK postcodes go to postcodes.io (free, built for it, fine to call as you type). Anything else goes to
// OpenStreetMap's Nominatim, whose usage policy forbids search-as-you-type, so that only runs when the person asks (go=true).
// Returns null when it is waiting for the person to ask.
// Streets, villages and landmarks come from the free OS Names API through the bus-tracker-api container (the key stays on the server).
// If no OS key is set the API answers 501 and we use postcodes.io / OpenStreetMap only.
let OSOK=null;
async function osSearch(q){
  if(OSOK===false)return null;
  try{
    const c=map.getCenter();
    const r=await fetch('/api/geocode?q='+encodeURIComponent(q)+'&lat='+c.lat.toFixed(3)+'&lon='+c.lng.toFixed(3));
    if(r.status===501||r.status===404){OSOK=false;return null}
    if(!r.ok)return null;
    OSOK=true;return (await r.json()).items||[];
  }catch(e){return null}
}
async function placeSearch(q,go){
  q=String(q).trim();
  if(q.length>=4&&!POSTCODE_RE.test(q)){
    const os=await osSearch(q);
    if(os&&os.length)return os;
    if(os&&!go)return null;
  }
  if(POSTCODE_RE.test(q)){
    const r=await fetch('https://api.postcodes.io/postcodes?limit=5&q='+encodeURIComponent(q));
    if(!r.ok)throw new Error('postcode search '+r.status);
    let out=((await r.json()).result||[]).filter(x=>x.latitude!=null).map(x=>({name:x.postcode,sub:[x.admin_ward,x.admin_district].filter(Boolean).join(', '),lat:x.latitude,lon:x.longitude}));
    if(!out.length&&!/\s/.test(q)){
      const o=await fetch('https://api.postcodes.io/outcodes/'+encodeURIComponent(q));
      if(o.ok){const x=(await o.json()).result;if(x&&x.latitude!=null)out=[{name:x.outcode,sub:[].concat(x.admin_district||[]).join(', '),lat:x.latitude,lon:x.longitude}]}
    }
    return out;
  }
  if(!go)return null;
  const c=map.getCenter();
  const r=await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=gb&accept-language=en&viewbox='+[c.lng-.6,c.lat+.4,c.lng+.6,c.lat-.4].join(',')+'&q='+encodeURIComponent(q));
  if(!r.ok)throw new Error('place search '+r.status);
  return (await r.json()).map(x=>({name:x.name||String(x.display_name).split(',')[0],sub:String(x.display_name).split(',').slice(x.name?1:1,3).join(',').trim(),lat:+x.lat,lon:+x.lon}));
}
