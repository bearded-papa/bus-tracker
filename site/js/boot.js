// Runs first, before the page paints (these were three inline scripts in index.html; they are a file so the CSP can drop 'unsafe-inline' for scripts).
try{var ts=localStorage.getItem("bt-text");if(ts==="s"||ts==="l"||ts==="x")document.documentElement.classList.add("ts-"+ts)}catch(e){}
document.documentElement.classList.add("authwait");setTimeout(function(){document.documentElement.classList.remove("authwait")},6000)
document.documentElement.classList.add("starting")

// Safety net for the Starting up screen: whatever the reason it is still there after 8 seconds in total (the count survives the page's own reloads), offer the saved timetable and a retry, even if the rest of the page never ran.
document.addEventListener("DOMContentLoaded",function(){
  var h=document.documentElement,t0=0;
  try{t0=+sessionStorage.getItem("bt-wait")||0;if(!t0){t0=Date.now();sessionStorage.setItem("bt-wait",String(t0))}}catch(e){t0=Date.now()}
  var b=document.getElementById("stuse"),r=document.getElementById("stretry");if(!b||!r)return;
  setTimeout(function(){
    if(!h.classList.contains("starting"))return;
    b.hidden=false;r.hidden=false;h.classList.add("stwait");addEventListener("online",function(){location.reload()},{once:true});   // from here the page stops reloading itself: the buttons stay put until you tap one or the phone is back online
    b.addEventListener("click",function(){try{sessionStorage.removeItem("bt-wait")}catch(e){}h.classList.remove("starting");h.classList.remove("authwait")});
    r.addEventListener("click",function(){location.reload()});
  },Math.max(0,8000-(Date.now()-t0)))
});
