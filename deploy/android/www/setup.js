// Setup screen of the Android wrapper: asks for the server address, checks that the server answers, then hands it to the native side, which saves it and opens the site.
(function(){
  var addr=document.getElementById('addr'),go=document.getElementById('go'),msg=document.getElementById('msg');
  var P=window.Capacitor&&window.Capacitor.registerPlugin?window.Capacitor.registerPlugin('ServerAddress'):null;
  function say(t,c){msg.textContent=t;msg.className=c||''}
  function clean(v){
    v=(v||'').trim().replace(/\/+$/,'');
    if(!v)return '';
    if(!/^[a-z][a-z0-9+.-]*:\/\//i.test(v))v='https://'+v;
    return v;
  }
  // A message from the native side (for example "the saved address did not answer") is passed in the page address.
  var q=new URLSearchParams(location.search);
  if(q.get('err'))say(q.get('err'),'bad');
  if(P)P.get().then(function(r){if(r&&r.url&&!addr.value)addr.value=r.url}).catch(function(){});
  async function check(url){
    // The request is made by the app itself (CapacitorHttp), so the website's browser rules about other addresses do not get in the way.
    var r=await fetch(url+'/api/health',{cache:'no-store'});
    // Any answer below 500 means a server is there (a sign-in page in front of it counts: signing in happens next, inside the app).
    if(r.status>=500)throw new Error('The server answered with an error ('+r.status+').');
    return true;
  }
  go.onclick=async function(){
    var url=clean(addr.value);
    if(!url){say('Type the server address first.','bad');return}
    if(!/^https:\/\//i.test(url)){say('The address must start with https://','bad');return}
    go.disabled=true;say('Checking…');
    try{
      await check(url);
      say('The server answered. Opening it…','ok');
      if(!P)throw new Error('The app could not save the address (setup plug-in missing).');
      await P.set({url:url});
    }catch(e){
      say((e&&e.message?e.message:'Could not reach the server.')+' Check the address and that your phone has a connection.','bad');
      go.disabled=false;
    }
  };
  addr.addEventListener('keydown',function(e){if(e.key==='Enter')go.onclick()});
})();
