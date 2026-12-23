// The Android app's update notice. Only inside the app (its browser name carries "BTCode/<build number>"): asks this server for /app/version.json, which the server
// image gets from the newest Android test build, and if that build is newer than this one shows a bar with an Update button. The button goes to the APK on this
// same server; the app downloads it (with the sign-in it already holds) and offers to install it. "Later" hides the bar for that build.
(function(){
  // Starts the download of the app file in a hidden frame, so the page you are on is never replaced (the app catches the download and offers to install it). Used by the bar below and by Settings.
  window.btAppDownload=()=>{const f=document.createElement('iframe');f.style.display='none';f.src='/app/bus-tracker-android.apk';document.body.append(f);setTimeout(()=>f.remove(),120000)};
  const m=/BTCode\/(\d+)/.exec(navigator.userAgent);if(!m)return;
  const mine=+m[1];
  async function check(){
    try{
      const r=await fetch('/app/version.json',{cache:'no-store'});if(!r.ok)return;
      const j=await r.json();const code=+j.code;if(!(code>mine))return;
      let skip='';try{skip=localStorage.getItem('bt-app-skip')||''}catch(e){}
      if(skip===String(code)||document.getElementById('appupd'))return;
      const bar=document.createElement('div');bar.id='appupd';bar.setAttribute('role','status');
      bar.style.cssText='position:fixed;left:8px;right:8px;bottom:max(12px,env(safe-area-inset-bottom));z-index:4000;background:#1a73e8;color:#fff;border-radius:14px;padding:10px 12px;display:flex;gap:10px;align-items:center;box-shadow:0 6px 24px rgba(0,0,0,.35);font:14px/1.3 system-ui,sans-serif';
      const t=document.createElement('span');t.style.flex='1';t.textContent='A new version of the app is available'+(j.name?' ('+j.name+')':'')+'.';
      const up=document.createElement('button'),later=document.createElement('button');
      for(const b of [up,later])b.style.cssText='font:inherit;font-weight:700;border-radius:10px;padding:8px 12px;border:0;cursor:pointer';
      up.textContent='Update';up.style.cssText+=';background:#fff;color:#1a73e8';later.textContent='Later';later.style.cssText+=';background:transparent;color:#fff;border:1px solid rgba(255,255,255,.6)';
      up.onclick=()=>{bar.remove();window.btAppDownload()};
      later.onclick=()=>{try{localStorage.setItem('bt-app-skip',String(code))}catch(e){}bar.remove()};
      bar.append(t,up,later);document.body.append(bar);
    }catch(e){}
  }
  setTimeout(check,2500);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)check()});
})();
