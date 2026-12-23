// Runs first, before the page paints (these were three inline scripts in index.html; they are a file so the CSP can drop 'unsafe-inline' for scripts).
try{var ts=localStorage.getItem("bt-text");if(ts==="s"||ts==="l"||ts==="x")document.documentElement.classList.add("ts-"+ts)}catch(e){}
document.documentElement.classList.add("authwait");setTimeout(function(){document.documentElement.classList.remove("authwait")},6000)
document.documentElement.classList.add("starting")
