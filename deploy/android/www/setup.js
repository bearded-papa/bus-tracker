// The app's setup guide: the server address, then (each skippable, each with a plain explanation) location all the time, notifications and the battery
// setting. It runs on first start and when the "Change server" shortcut or the "This app" screen asks for it. Plain HTML; the native side is in window.BT (native.js).
(function(){
  var box=document.getElementById('step'),dots=document.getElementById('dots');
  var q=new URLSearchParams(location.search);
  var wasDone=false;try{wasDone=localStorage.getItem('bt-app-wiz')==='1'}catch(e){}
  var NAMES=['address','location','notifications','battery'];
  var cur=NAMES.indexOf(q.get('step'));if(cur<0)cur=0;
  var st={location:'none',notifications:false,battery:false};
  function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
  function btn(text,cls,fn){var b=el('button','b'+(cls?' '+cls:''),text);b.type='button';b.onclick=fn;return b}
  function drawDots(){dots.replaceChildren();NAMES.forEach(function(n,i){var d=el('i',i===cur?'on':'');dots.append(d)})}
  function finish(){try{localStorage.setItem('bt-app-wiz','1')}catch(e){}BT.openServer().catch(function(e){box.prepend(el('p','bad',e.message))})}
  function next(){if(cur>=NAMES.length-1){finish();return}cur++;draw()}
  function pill(on,yes,no){return el('span','pill'+(on?' on':''),on?yes:no)}

  function drawAddress(){
    box.replaceChildren();
    box.append(el('h1',null,'Where is your Bus Tracker?'),el('p',null,'Type the web address you use in your browser. It is remembered on this phone.'));
    var card=el('div','card'),lab=el('label',null,'Server address');lab.htmlFor='addr';
    var addr=el('input');addr.id='addr';addr.type='url';addr.inputMode='url';addr.autocapitalize='none';addr.autocomplete='off';addr.spellcheck=false;addr.placeholder='https://your-server-address';
    var go=btn(wasDone?'Check and open':'Check and continue','',null),msg=el('div');msg.id='msg';msg.setAttribute('role','status');
    go.id='go';card.append(lab,addr,go,msg);box.append(card);
    if(!wasDone)box.append(el('p','mut','Next: location, notifications and battery, one at a time, each with a plain explanation. You can skip any of them.'));
    function say(t,c){msg.textContent=t;msg.className=c||''}
    if(q.get('err'))say(q.get('err'),'bad');
    BT.addr.get().then(function(r){if(r&&r.url&&!addr.value)addr.value=r.url}).catch(function(){});
    go.onclick=async function(){
      var url=BT.clean(addr.value);
      if(!url){say('Type the server address first.','bad');return}
      if(!/^https:\/\//i.test(url)){say('The address must start with https://','bad');return}
      go.disabled=true;say('Checking…');
      try{
        await BT.check(url);
        say('The server answered.','ok');
        await BT.addr.set(url,wasDone);      // when the guide was done before, this opens the site; otherwise it only saves and the guide goes on
        if(wasDone){setTimeout(function(){go.disabled=false},6000)}else{next()}
      }catch(e){
        say((e&&e.message?e.message:'Could not reach the server.')+' Check the address and that your phone has a connection.','bad');
        go.disabled=false;
      }
    };
    addr.addEventListener('keydown',function(e){if(e.key==='Enter')go.onclick()});
  }

  var INFO={
    location:{h:'Location, all the time',p:'So the app can tell you when your bus is close and keep set-off times right for where you are, even with the screen off.',
      how:'Android asks twice: first "While using the app", then on its settings page choose "Allow all the time". Your position only goes to your own server.'},
    notifications:{h:'Notifications',p:'Lets the app show your bus alerts, and later a live "next bus" card, even when the app is closed.',
      how:'Android will ask once. Choose Allow.'},
    battery:{h:'Battery: Unrestricted',p:'Android often puts apps to sleep to save battery, which can make alerts late or miss them. Unrestricted stops that for this app.',
      how:'Android will ask to let the app run in the background. Choose Allow (or Unrestricted).'}
  };
  function isOn(k){return k==='location'?st.location==='always':!!st[k]}
  function drawPerm(k){
    box.replaceChildren();
    var i=INFO[k];
    box.append(el('h1',null,i.h),el('p',null,i.p));
    var card=el('div','card');
    card.append(el('b',null,'What to expect'),el('p','mut',i.how));
    var line=el('p');line.append(pill(isOn(k),'On','Not on yet'));
    if(k==='location'&&st.location==='foreground'){line.append(' ',el('span','mut','Only while the app is open. Choose "Allow all the time".'))}
    card.append(line);box.append(card);
    if(!isOn(k)){
      var label=k==='location'&&st.location==='foreground'?'Open settings to allow all the time':'Turn on';
      box.append(btn(label,'',function(){BT.ask(k).catch(function(e){line.append(' ',el('span','bad',e.message))})}));
      box.append(btn('Not now','g',next));
    }else{
      box.append(btn(cur>=NAMES.length-1?'Open Bus Tracker':'Next','',next));
    }
  }
  function draw(){
    drawDots();
    var n=NAMES[cur];
    if(n==='address'){drawAddress();return}
    drawPerm(n);
  }
  // Re-read the Android settings whenever the app comes back to the front (after a prompt or the settings screen) and redraw the permission step.
  // When the setting being asked for turns on, show "On" for a moment and go on to the next step by itself. Android gives no signal when its prompt closes,
  // so the status is also read every 1.5 s while a permission step is showing.
  var advancing=false;
  function refresh(){
    var k=NAMES[cur];if(k==='address')return;
    BT.status().then(function(s){
      var before=isOn(k);st=s;draw();
      if(!before&&isOn(k)&&!advancing){
        advancing=true;var at=cur;
        setTimeout(function(){advancing=false;if(cur===at)next()},800);
      }
    }).catch(function(){});
  }
  BT.onShow(refresh);
  setInterval(function(){if(!document.hidden)refresh()},1500);
  draw();
})();
