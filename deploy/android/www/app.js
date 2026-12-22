// The "This app" screen: the server address, the three Android settings (with their current state), security, the setup guide again and sign out.
(function(){
  var list=document.getElementById('list'),msg=document.getElementById('msg');
  var server='',st={location:'none',notifications:false,battery:false},lk={available:false,on:false},og={on:false};
  function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
  function say(t,c){msg.textContent=t||'';msg.className=c||''}
  function row(title,sub,right,fn,off){
    var b=el('button','row'+(off?' off':''));b.type='button';
    var t=el('span');t.append(el('b',null,title));if(sub)t.append(el('small',null,sub));
    b.append(t,right);if(fn&&!off)b.onclick=fn;else b.disabled=!!off;list.append(b);
  }
  function pill(on,yes,no){return el('span','pill'+(on?' on':''),on?yes:no)}
  function draw(){
    list.replaceChildren();
    row('Server address',server||'Not set',el('span',null,'›'),function(){location.href='index.html'});
    row('Location, all the time',st.location==='always'?'On':st.location==='foreground'?'Only while the app is open':'Off',pill(st.location==='always','On','Set up'),function(){location.href='index.html?step=location'});
    row('Notifications',st.notifications?'On':'Off',pill(st.notifications,'On','Set up'),function(){location.href='index.html?step=notifications'});
    row('Battery: Unrestricted',st.battery?'On':'Off',pill(st.battery,'On','Set up'),function(){location.href='index.html?step=battery'});
    if(!lk.available)row('Fingerprint unlock','Needs Android 9 or later and a fingerprint or screen lock set up on this phone',el('span','mut','Not available'),null,true);
    else row('Fingerprint unlock',lk.on?'On: asked when you open the app after 30 seconds away':'Off',pill(lk.on,'On','Off'),function(){
      say(lk.on?'Turning the lock off…':'Confirm with your fingerprint or screen lock to turn it on…');
      BT.lockSet(!lk.on).then(function(){say('');return refreshLock()}).catch(function(e){say(e.message||'Could not change the lock.','bad')});
    });
    row('Next bus notification',og.on?'On: the next bus at your Home or Work stop stays in your notifications':'Off. Shows the next bus at your Home stop (before midday) or Work stop',pill(og.on,'On','Off'),function(){
      say(og.on?'Turning it off…':'Turning it on…');
      BT.ongoingSet(!og.on).then(function(){say('');return refreshOngoing()}).catch(function(e){say(e.message||'Could not change it.','bad')});
    });
    row('Run the setup guide again','',el('span',null,'›'),function(){location.href='index.html?step=location'});
    row('Sign out','Forgets your sign-in on this phone',el('span',null,'›'),function(){
      say('Signing out…');
      BT.signOut().catch(function(e){say(e.message||'Could not sign out.','bad')});
    });
  }
  document.getElementById('back').onclick=function(){BT.openServer().catch(function(e){say(e.message||'Could not open the server.','bad')})};
  BT.addr.get().then(function(r){server=(r&&r.url)||'';draw()}).catch(function(){draw()});
  function refreshLock(){return BT.lockStatus().then(function(r){lk=r;draw()}).catch(function(){})}
  function refreshOngoing(){return BT.ongoingStatus().then(function(r){og=r;draw()}).catch(function(){})}
  refreshLock();refreshOngoing();
  BT.onShow(function(){BT.status().then(function(s){st=s;draw()}).catch(function(){})});
  draw();
})();
