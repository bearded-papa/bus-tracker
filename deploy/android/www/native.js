// The app's own bridge, shared by the setup guide and the "This app" screen. The pages are plain HTML, so the Capacitor library is not loaded; Android injects
// window.Capacitor, which offers nativePromise(plugin, method, options).
(function(){
  var C=window.Capacitor;
  function call(plugin,method,o){
    if(C&&C.nativePromise)return C.nativePromise(plugin,method,o||{});
    var P=C&&C.Plugins&&C.Plugins[plugin];
    if(P&&P[method])return P[method](o||{});
    return Promise.reject(new Error('The app bridge is missing ('+(C?'no nativePromise':'no Capacitor')+').'));
  }
  window.BT={
    addr:{get:function(){return call('ServerAddress','get')},set:function(url,open){return call('ServerAddress','set',{url:url,open:open!==false})}},
    status:function(){return call('AppSetup','status')},
    ask:function(kind){return call('AppSetup','request',{kind:kind})},
    openAppSettings:function(){return call('AppSetup','openAppSettings')},
    signOut:function(){return call('AppSetup','signOut')},
    lockStatus:function(){return call('AppSetup','lockStatus')},
    lockSet:function(on){return call('AppSetup','lockSet',{on:!!on})},
    ongoingStatus:function(){return call('AppSetup','ongoingStatus')},
    ongoingSet:function(on){return call('AppSetup','ongoingSet',{on:!!on})},
    openServer:function(){return call('AppSetup','openServer')},
    clean:function(v){v=(v||'').trim().replace(/\/+$/,'');if(!v)return '';if(!/^[a-z][a-z0-9+.-]*:\/\//i.test(v))v='https://'+v;return v},
    // The request is made by the app itself (CapacitorHttp), so the website's browser rules about other addresses do not get in the way.
    check:async function(url){
      var r=await fetch(url+'/api/health',{cache:'no-store'});
      // Any answer below 500 means a server is there (a sign-in page in front of it counts: signing in happens inside the app).
      if(r.status>=500)throw new Error('The server answered with an error ('+r.status+').');
      return true;
    },
    // Calls fn now and again each time the app comes back to the front (after an Android prompt or settings screen).
    onShow:function(fn){fn();document.addEventListener('visibilitychange',function(){if(!document.hidden)fn()});window.addEventListener('focus',fn);window.addEventListener('btresume',fn);window.addEventListener('pageshow',fn)}
  };
})();
