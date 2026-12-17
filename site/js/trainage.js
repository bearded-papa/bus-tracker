// Pop-over about an old train timetable file. Admins see it from 14 days (with a button to the upload box); everyone else from 30 days (check trains elsewhere, tell an admin).
// "Remind me tomorrow" hides it for a day on this device; a fresh upload resets the age so it disappears by itself.
const TRAINAGE_KEY='bt-trainage';
function trainAgeShow(admin,days){
  if(document.getElementById('trainage'))return;
  const mk=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
  const ov=mk('div','tagov');ov.id='trainage';
  const card=mk('div','tagcard');card.setAttribute('role','dialog');card.setAttribute('aria-label','Train timetable file is old');
  card.append(mk('h3','',admin?'Train timetable file is '+days+' days old':'Train times may be out of date'));
  const close=()=>ov.remove(),snooze=()=>{try{localStorage.setItem(TRAINAGE_KEY,String(Date.now()+864e5))}catch(e){}close()};
  if(admin){
    card.append(mk('p','','Plans for tomorrow and later use it. Download a fresh one from Rail Data Marketplace and upload it here so those trains stay right.'));
    const up=mk('button','tagb','Upload a new file');up.type='button';
    up.onclick=()=>{close();try{if(window.drawSettingsPage&&drawSettingsPage.reset){drawSettingsPage.reset();drawSettingsPage.open('keys')}openPage('admin')}catch(e){}};
    const dl=mk('a','tagb','Get the file from Rail Data Marketplace');dl.href='https://raildata.org.uk/dashboard/subscriptionHome/mySubscriptions';dl.target='_blank';dl.rel='noopener noreferrer';
    card.append(dl,up);
  }else{
    card.append(mk('p','','The train timetable file on this server is '+days+' days old, so trains for tomorrow and later may have changed or been cancelled. Please check train times for changes and cancellations, and ask an admin to update the file.'));
    const a=mk('a','tagb','Check National Rail');a.href='https://www.nationalrail.co.uk/';a.target='_blank';a.rel='noopener noreferrer';card.append(a);
  }
  const later=mk('button','tagb tags',admin?'Remind me tomorrow':'OK');later.type='button';later.onclick=snooze;card.append(later);
  ov.append(card);ov.onclick=e=>{if(e.target===ov)snooze()};document.body.append(ov);
}
async function trainAgeMaybe(){
  try{
    if(!API||!srv.me||srv.me.pending||srv.me.disabled||srv.me.demo)return;
    if(+localStorage.getItem(TRAINAGE_KEY)>Date.now())return;
    const busy=['wiz','tour','trainage'].some(i=>{const e=document.getElementById(i);return e&&!e.hidden});if(busy)return;   // the tour and set-up boxes stay in the page when closed, so look at hidden
    const d=await api('GET','/trains/file');
    if(!d||!d.have)return;
    if(srv.me.admin?d.old:d.stale)trainAgeShow(!!srv.me.admin,d.days);
  }catch(e){}
}
