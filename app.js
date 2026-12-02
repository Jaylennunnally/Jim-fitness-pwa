(function(){
const $=id=>document.getElementById(id),LS=localStorage;
let D=null,sel=null,mode='dash',splitData=null,splitErr='',splitMsg='',splitLoading=false,splitReq=0,mutRev=0,splitSavedAt=0,dashNote='',holdUpdating=false,refreshTicket=0;
let dashFlight=null,splitFlight=null,dashAbort=null,splitAbort=null,saveAbort=null;
const desired=new Map(),confirmed=new Map(),acked=new Map(),queues=new Map();
const SPLIT_KEY='jim_split',SPLIT_FRESH_MS=15000,API_MS=15000,CACHE_V=1;
const DEMO=/[?&]demo=1\b/.test(location.search);
const WEEK=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const FULL={Mon:'Monday',Tue:'Tuesday',Wed:'Wednesday',Thu:'Thursday',Fri:'Friday',Sat:'Saturday',Sun:'Sunday'};
let plan=LS.getItem('jim_split_plan')==='break'?'break':'semester';
let splitDay=WEEK[(new Date().getDay()+6)%7];
(function persistBackendFlag(){if(DEMO)return;try{const q=new URLSearchParams(location.search).get('backend');if(q==='supabase'||q==='sheet')LS.setItem('jim_data_backend',q)}catch(e){}})();
function jimBackend(){if(DEMO)return 'sheet';try{const stored=LS.getItem('jim_data_backend');if(stored==='supabase'||stored==='sheet')return stored}catch(e){}
if(window.JIM_DATA_BACKEND==='supabase'||window.JIM_DATA_BACKEND==='sheet')return window.JIM_DATA_BACKEND;return 'sheet'}
let supaEpoch=0;
function projectRef(){try{return new URL(LS.getItem('jim_supabase_url')||'').hostname.split('.')[0]||'project'}catch(e){return 'project'}}
function supaCacheKey(){return 'jim_data:supabase:'+projectRef()+':'+(window.JIM_SUPABASE_USER||'')}
function saveData(d){if(jimBackend()==='supabase'){if(!window.JIM_SUPABASE_USER)return;LS.setItem(supaCacheKey(),JSON.stringify(d));return}LS.setItem('jim_data',JSON.stringify(d))}
function clearSupaCache(){supaEpoch++;window.JIM_SUPABASE_USER='';D=null;splitData=null;splitSavedAt=0;try{LS.removeItem(SPLIT_KEY)}catch(e){}try{for(let i=LS.length-1;i>=0;i--){const k=LS.key(i);if(k&&k.indexOf('jim_data:supabase:')===0)LS.removeItem(k)}}catch(e){}}
const cfg=()=>jimBackend()==='supabase'?{url:'supabase',key:'session'}:{url:LS.getItem('jim_url'),key:LS.getItem('jim_key')};
function paintConnect(){const supa=jimBackend()==='supabase',sheet=$('sheetConnect'),box=$('supaConnect');if(sheet)sheet.hidden=supa;if(box)box.hidden=!supa}
async function supabaseApi(extra,c,signal){const epoch=supaEpoch,user=window.JIM_SUPABASE_USER||'';const ready=window.JIM_DATA_READY;if(ready&&typeof ready.then==='function'){await Promise.race([ready,new Promise((_,rej)=>setTimeout(()=>rej(new Error('Supabase took too long to load')),8000))])}
if(!window.jimSupabaseApi)throw new Error((window.JIM_DATA_ERROR&&window.JIM_DATA_ERROR.message)||'Supabase is not ready');
const data=await window.jimSupabaseApi(extra,c,signal);
if(epoch!==supaEpoch||(window.JIM_SUPABASE_USER||'')!==user)throw new Error('account-changed');
return data}
let view=cfg();
const sameConn=(a,b)=>!!a&&!!b&&a.url===b.url&&a.key===b.key;
const iso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const parse=k=>{const[a,b,c]=k.split('-').map(Number);return new Date(a,b-1,c)};
const shift=(k,n)=>{const d=parse(k);d.setDate(d.getDate()+n);return iso(d)};
const r0=n=>Math.round(n||0),esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fmt=t=>new Date(t).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
function weekKey(d){const date=new Date(d.getFullYear(),d.getMonth(),d.getDate());date.setDate(date.getDate()-((date.getDay()+6)%7));return iso(date)}
let todaySeen=todayKey(),seenWeek=weekKey(new Date());
function ring(svg,size,stroke,frac,color,inner){const r=(size-stroke)/2,C=2*Math.PI*r,f=Math.max(0,Math.min(frac,1));
svg.setAttribute('viewBox',`0 0 ${size} ${size}`);svg.innerHTML=`<circle cx="${size/2}" cy="${size/2}" r="${r}" fill="none" stroke="#ffffff14" stroke-width="${stroke}"/>
<circle cx="${size/2}" cy="${size/2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C*(1-f)}" transform="rotate(-90 ${size/2} ${size/2})" style="transition:stroke-dashoffset .6s"/>${inner||''}`}
function totals(k){return D.food.filter(x=>x.date===k).reduce((a,x)=>(a.cal+=x.cal,a.p+=x.p,a.c+=x.c,a.f+=x.f,a),{cal:0,p:0,c:0,f:0})}
function render(){if(!D)return;sel=sel||D.today;const g=D.goals,t=totals(sel);
const dd=parse(sel);if(mode!=='split'){$('dlabel').firstChild.nodeValue=sel===D.today?'Today':sel===shift(D.today,-1)?'Yesterday':dd.toLocaleDateString('en-US',{weekday:'long'});
$('dsub').textContent=dd.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}$('next').disabled=sel>=D.today;
const left=g.calories-t.cal;$('left').textContent=r0(left).toLocaleString();$('left').style.color=left<0?'#ff8a8a':'';
$('goal').textContent=g.calories.toLocaleString();$('eaten').textContent=r0(t.cal).toLocaleString();$('pct').textContent=r0(t.cal/g.calories*100)+'%';
ring($('calRing'),132,14,t.cal/g.calories,'url(#gr)','<defs><linearGradient id="gr"><stop offset="0" stop-color="#8ecbff"/><stop offset="1" stop-color="#4fa8ff"/></linearGradient></defs>');
$('macros').innerHTML=[['Protein','p','protein','var(--p)'],['Carbs','c','carbs','var(--c)'],['Fat','f','fat','var(--f)']].map(([n,k,gk,col],i)=>`<div><svg id="m${i}" width="84" height="84"></svg><b>${r0(t[k])}<span> / ${g[gk]}g</span></b><span>${n} · ${Math.max(0,r0(g[gk]-t[k]))}g left</span></div>`).join('');
[['p','protein','#ff5f8f'],['c','carbs','#ffd166'],['f','fat','#7ae7c7']].forEach(([k,gk,col],i)=>ring($('m'+i),84,10,t[k]/g[gk],col,`<text x="42" y="46" text-anchor="middle" style="font-size:13px;fill:#f2f6ff;font-weight:700">${r0(t[k]/g[gk]*100)}%</text>`));
const order=['Breakfast','Lunch','Dinner','Snack','Snacks','Drinks','Other'],items=D.food.filter(x=>x.date===sel),groups={};
items.forEach(x=>(groups[x.meal]=groups[x.meal]||[]).push(x));
const names=Object.keys(groups).sort((a,b)=>(order.indexOf(a)+99)%106-(order.indexOf(b)+99)%106);
$('meals').innerHTML=names.length?names.map(m=>`<div class="meal"><div class="mh">${esc(m)}<span>${r0(groups[m].reduce((a,x)=>a+x.cal,0))} cal</span></div>${groups[m].map(x=>`<div class="it"><div>${esc(x.item)}<small>${esc([x.brand,x.servings!=1?x.servings+' serv':'',r0(x.p)+'P · '+r0(x.c)+'C · '+r0(x.f)+'F'].filter(Boolean).join(' · '))}</small></div><div>${r0(x.cal)}</div></div>`).join('')}</div>`).join(''):`<div class="empty"><b>${sel===D.today?'No meals yet today':'Nothing logged this day'}</b>Text JIM what you ate and it shows up here.</div>`;
const days=[...Array(7)].map((_,i)=>shift(sel,i-6)),tt=days.map(totals),mx=Math.max(g.calories*1.2,...tt.map(x=>x.cal));
$('week').innerHTML=days.map((k,i)=>`<div><div class="col ${k===sel?'sel':''} ${tt[i].cal>g.calories?'over':''}" data-k="${k}"><div style="height:${tt[i].cal/mx*100}%"></div></div>${'SMTWTFS'[parse(k).getDay()]}</div>`).join('');
const logged=tt.filter(x=>x.cal>0),avg=k=>logged.length?r0(logged.reduce((a,x)=>a+x[k],0)/logged.length):0;
$('wstats').innerHTML=`<div><b>${avg('cal').toLocaleString()}</b>avg cal</div><div><b>${avg('p')}g</b>avg protein</div><div><b>${logged.length}/7</b>days logged</div>`;
const w=D.daily.filter(x=>x.weight).sort((a,b)=>a.date<b.date?-1:1).slice(-30);
if(w.length<2)$('wt').innerHTML=w.length?`<div class="big">${w[0].weight}<span class="sub"> lb</span></div><div class="sub">One more weigh-in starts the trend line.</div>`:'<div class="empty"><b>No weigh-ins yet</b>Log your weight below to start a trend.</div>';else{
const W=320,H=120,ws=w.map(x=>x.weight),lo=Math.min(...ws)-1,hi=Math.max(...ws)+1,X=i=>10+i*(W-20)/(w.length-1),Y=v=>10+(hi-v)/(hi-lo)*(H-30);
const pts=w.map((x,i)=>X(i)+','+Y(x.weight)).join(' '),d=ws[ws.length-1]-ws[0];
$('wt').innerHTML=`<div style="display:flex;justify-content:space-between;align-items:baseline"><div class="big">${ws[ws.length-1]}<span class="sub"> lb</span></div><div class="sub" style="color:${d<=0?'var(--ok)':'#ff8a8a'}">${d>0?'+':''}${d.toFixed(1)} lb since ${parse(w[0].date).toLocaleDateString('en-US',{month:'short',day:'numeric'})}</div></div>
<svg viewBox="0 0 ${W} ${H}" width="100%"><defs><linearGradient id="wg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8ecbff" stop-opacity=".35"/><stop offset="1" stop-color="#8ecbff" stop-opacity="0"/></linearGradient></defs>
<polygon points="${X(0)},${H-20} ${pts} ${X(w.length-1)},${H-20}" fill="url(#wg)"/><polyline points="${pts}" fill="none" stroke="#8ecbff" stroke-width="2.5" stroke-linejoin="round"/>
${w.map((x,i)=>`<circle cx="${X(i)}" cy="${Y(x.weight)}" r="3" fill="#8ecbff"/>`).join('')}<text x="10" y="${H-4}">${w[0].date.slice(5)}</text><text x="${W-10}" y="${H-4}" text-anchor="end">${w[w.length-1].date.slice(5)}</text></svg>`}paintChrome()}
function status(s){if(holdUpdating&&!String(s).startsWith('Updating'))return;$('status').textContent=s}
function showSpin(on){const el=$('refreshing');if(el)el.hidden=!on;const btn=$('ref');if(btn)btn.setAttribute('aria-busy',on?'true':'false')}
function callNative(fn){try{fn()}catch(e){}}
function hapticLight(){try{const cap=window.Capacitor;if(!cap||typeof cap.isNativePlatform!=='function'||!cap.isNativePlatform())return;const h=cap.Plugins&&cap.Plugins.Haptics;if(!h||typeof h.impact!=='function')return;const p=h.impact({style:'LIGHT'});if(p&&typeof p.catch==='function')p.catch(()=>{})}catch(e){}}
function updatedLabel(at){if(!at)return '';return Date.now()-at<60000?'Updated just now':'Updated '+fmt(at)}
function pendingCount(){let n=0;desired.forEach((want,id)=>{if(confirmed.get(id)!==want)n++});return n}
function paintStatus(){if(holdUpdating)return;if(DEMO){status(dashNote||'Sample data · demo mode');return}const n=pendingCount();if(n>0){status('Syncing… '+n+' pending');return}if(mode==='split'){status(splitSavedAt?updatedLabel(splitSavedAt):'');return}if(dashNote)status(dashNote)}
function errorStatus(){if(mode==='split'&&splitSavedAt&&splitErr&&splitErr!=='deploy'&&splitErr.indexOf('Token')!==0)return 'Offline, showing saved workout (last synced '+fmt(splitSavedAt)+')';if(mode==='split'&&splitErr)return friendly(splitErr);return dashNote||'Couldn’t refresh'}
function rowId(mark){return (mark.sheet||'')+'|'+mark.row+'|'+(mark.col||'')}
function stripDoneFlags(data){Object.keys(data.plans||{}).forEach(k=>((data.plans[k].rows)||[]).forEach(r=>{r.done=false}));((data.extras&&data.extras.blocks)||[]).forEach(b=>((b.items)||[]).forEach(item=>((item.checks)||[]).forEach(c=>{c.done=false})))}
function eachMark(data,fn){Object.keys(data.plans||{}).forEach(k=>((data.plans[k].rows)||[]).forEach(fn));((data.extras&&data.extras.blocks)||[]).forEach(b=>((b.items)||[]).forEach(item=>((item.checks)||[]).forEach(c=>{c.sheet=c.sheet||item.sheet||b.sheet;c.row=c.row||item.row;fn(c)})))}
// Confirmed split only. Pending checks stay in memory and are written back to the last confirmed value. The token is not stored.
function cacheConn(){const url=cfg().url;if(jimBackend()!=='supabase')return url;return url+':'+projectRef()+':'+(window.JIM_SUPABASE_USER||'')}
function saveSplitCache(){if(DEMO||!splitData)return;const url=cacheConn();if(!url)return;try{const data=JSON.parse(JSON.stringify(splitData));eachMark(data,mark=>{const id=rowId(mark);if(desired.has(id)&&confirmed.has(id)&&desired.get(id)!==confirmed.get(id))mark.done=!!confirmed.get(id)});LS.setItem(SPLIT_KEY,JSON.stringify({v:CACHE_V,url:url,at:splitSavedAt||Date.now(),week:weekKey(new Date()),data:data}))}catch(e){}}
function readSplitCache(){if(DEMO)return null;const url=cacheConn();if(!url)return null;let o;try{o=JSON.parse(LS.getItem(SPLIT_KEY)||'null')}catch(e){try{LS.removeItem(SPLIT_KEY)}catch(err){}return null}if(!o||typeof o!=='object'){try{LS.removeItem(SPLIT_KEY)}catch(e){}return null}if(o.v!==CACHE_V){try{LS.removeItem(SPLIT_KEY)}catch(e){}return null}if(o.url!==url||!o.data||!o.data.plans)return null;return o}
function hydrateSplit(){if(splitData||DEMO)return;const o=readSplitCache();if(!o)return;try{if(o.week!==weekKey(new Date()))stripDoneFlags(o.data);splitData=coerceSplit(o.data);splitSavedAt=Number(o.at)||0;seenWeek=weekKey(new Date());if(o.week!==seenWeek)saveSplitCache()}catch(e){splitData=null;splitSavedAt=0}}
function validDash(d){return !!d&&typeof d==='object'&&d.goals&&typeof d.goals.calories==='number'&&Array.isArray(d.food)&&Array.isArray(d.daily)&&typeof d.today==='string'}
function readDash(){const raw=LS.getItem('jim_data');if(!raw)return null;try{const d=JSON.parse(raw);if(!validDash(d)){LS.removeItem('jim_data');return null}return d}catch(e){try{LS.removeItem('jim_data')}catch(err){}return null}}
function skeletonHtml(){const row='<div class="sk-row"><span class="sk sk-box"></span><span class="sk-copy"><span class="sk sk-line"></span><span class="sk sk-line short"></span></span></div>';return '<div class="card skel" role="status" aria-busy="true" aria-label="Loading the split">'+row+row+row+row+'</div>'}
function bumpMut(){mutRev++;splitReq++;if(splitAbort){try{splitAbort.abort()}catch(e){}splitAbort=null}splitFlight=null}
function resetFlights(){mutRev++;splitReq++;if(splitAbort){try{splitAbort.abort()}catch(e){}}if(dashAbort){try{dashAbort.abort()}catch(e){}}if(saveAbort){try{saveAbort.abort()}catch(e){}}splitAbort=null;dashAbort=null;saveAbort=new AbortController();splitFlight=null;dashFlight=null;desired.clear();confirmed.clear();acked.clear();queues.clear();splitData=null;splitSavedAt=0;splitErr='';splitMsg='';splitLoading=false;try{LS.removeItem(SPLIT_KEY)}catch(e){}try{LS.removeItem('jim_data')}catch(e){}}
function waitSaves(){return Promise.all([...queues.values()].map(p=>Promise.resolve(p).catch(()=>{})))}
async function beginRefresh(){const ticket=++refreshTicket;holdUpdating=true;showSpin(true);status('Updating…');let outcome='error';try{await waitSaves();if(ticket!==refreshTicket)return;const jobs=[load()];if(mode==='split')jobs.push(loadSplit());const results=await Promise.all(jobs);if(ticket!==refreshTicket)return;outcome=results.every(r=>r==='ok')?'ok':'error'}catch(e){if(ticket!==refreshTicket)return;outcome='error'}finally{if(ticket!==refreshTicket)return;holdUpdating=false;showSpin(false);if(outcome==='ok'){hapticLight();paintStatus()}else status(errorStatus())}}
function todayKey(){return WEEK[(new Date().getDay()+6)%7]}
function normDay(s){const t=String(s||'').trim();if(!t)return '';const k=t.toLowerCase();
const map={sun:'Sun',sunday:'Sun',mon:'Mon',monday:'Mon',tue:'Tue',tues:'Tue',tuesday:'Tue',wed:'Wed',wednesday:'Wed',thu:'Thu',thur:'Thu',thurs:'Thu',thursday:'Thu',fri:'Fri',friday:'Fri',sat:'Sat',saturday:'Sat'};
return map[k]||t}
function asDone(v){if(v===true||v===1)return true;const s=String(v==null?'':v).trim().toLowerCase();return s==='true'||s==='yes'||s==='y'||s==='x'||s==='1'}
function dashy(s){return /^[-—–]$/.test(String(s||'').trim())}
function friendly(msg){if(!msg)return '';if(msg==='deploy')return 'Redeploy the Apps Script web app as a new version on the same deployment, then try again. The link stays the same.';
if(/unknown action|invalid action/i.test(msg))return 'This web app doesn’t have My Split yet. Redeploy Apps Script as a new version on the same deployment, then try again.';return msg}
function coerceSplit(data){const plans=data.plans||{};Object.keys(plans).forEach(k=>{(plans[k].rows||[]).forEach(r=>{r.done=asDone(r.done);r.col=r.col||'Done';r.name=String(r.name||'').trim();r.sheet=r.sheet||(k==='break'?'Break Split':'Semester Split')})});
((data.extras&&data.extras.blocks)||[]).forEach(b=>{b.sheet=b.sheet||'Abs & Extras';(b.items||[]).forEach(item=>{item.sheet=item.sheet||b.sheet;item.name=String(item.name||'').trim();(item.checks||[]).forEach(c=>{c.done=asDone(c.done);c.col=normDay(c.col)||c.col})})});return data}
function groupSplit(rows){const map={};let day='',focus='';(rows||[]).forEach(r=>{const dayCell=normDay(r.day),focusCell=String(r.focus||'').trim();
if(dayCell){day=dayCell;focus=focusCell}else if(focusCell)focus=focusCell;if(!day)return;
if(!map[day])map[day]={day:day,focus:focus,exercises:[]};else if(dayCell)map[day].focus=focus;
if(!String(r.name||'').trim())return;map[day].exercises.push(r)});return map}
function isRestName(s){return /^rest(\s|day|$)/i.test(String(s||'').trim())}
function isRestDay(g){if(!g||!g.exercises.length)return false;if(/^rest\b/i.test(g.focus||''))return true;return g.exercises.every(e=>isRestName(e.name))}
function restCopy(g){const notes=(g&&g.exercises||[]).map(e=>e.notes).filter(Boolean);return notes.join(' ')||'No session today. Recover and come back fresh.'}
function shortTitle(s){const cut=String(s||'Extras').split('—')[0].split(' - ')[0].trim();return cut.length>42?cut.slice(0,40)+'…':cut}
function paintChrome(){const split=mode==='split';
$('tabDash').classList.toggle('on',!split);$('tabSplit').classList.toggle('on',split);
$('tabDash').setAttribute('aria-pressed',String(!split));$('tabSplit').setAttribute('aria-pressed',String(split));
$('dash').style.display=split?'none':'block';$('splitView').style.display=split?'block':'none';
$('prev').style.visibility=split?'hidden':'visible';$('next').style.visibility=split?'hidden':'visible';
if(split){$('dlabel').firstChild.nodeValue='My Split';$('dsub').textContent=plan==='break'?'Break split':'Semester split'}}
function exBtn(t,title,primary,secondary){const row=Number(t.row);if(!Number.isFinite(row))return '';const on=!!t.done;
return `<button type="button" class="ex${on?' on':''}" data-act="done" data-sheet="${esc(t.sheet||'')}" data-row="${row}" data-col="${esc(t.col||'')}" aria-pressed="${on?'true':'false'}"><span class="box">${on?'✓':''}</span><span class="copy"><span class="nm">${esc(title)}</span>${primary?`<span class="rx">${esc(primary)}</span>`:''}${secondary?`<span class="meta">${esc(secondary)}</span>`:''}</span></button>`}
function extrasHtml(blocks){if(!blocks||!blocks.length)return '';
const parts=blocks.map(b=>{if(b.kind==='checks'){const cols=b.columns||[];if(cols.indexOf(splitDay)<0)return `<p class="sub">${esc(shortTitle(b.title))} is on ${esc(cols.join(', '))}.</p>`;
const items=b.items||[],rows=items.map(item=>{const check=(item.checks||[]).find(c=>c.col===splitDay);if(!check)return '';
check.sheet=item.sheet||b.sheet;check.row=item.row;check.name=item.name;return exBtn(check,item.name,'',[item.meta,item.note].filter(Boolean).join(' · '))}).join('');
const n=items.filter(item=>{const c=(item.checks||[]).find(x=>x.col===splitDay);return c&&c.done}).length;
return `<div class="block"><div class="mh">${esc(shortTitle(b.title))}<span>${n}/${items.length}</span></div>${rows}</div>`}
const rows=(b.items||[]).map(item=>`<div class="it"><div>${esc(item.name)}${item.meta||item.note?`<small>${esc([item.meta,item.note].filter(Boolean).join(' · '))}</small>`:''}</div></div>`).join('');
return `<div class="block"><div class="mh">${esc(shortTitle(b.title))}</div>${rows}</div>`}).join('');
return `<div class="card"><h2>Extras</h2>${parts}</div>`}
function findMark(sheet,row,col){row=+row;const plans=(splitData&&splitData.plans)||{};
for(const k of Object.keys(plans)){for(const r of (plans[k].rows||[])){if(r.sheet===sheet&&+r.row===row&&(r.col||'Done')===col)return r}}
for(const b of ((splitData&&splitData.extras&&splitData.extras.blocks)||[])){for(const item of (b.items||[])){if((item.sheet||b.sheet)!==sheet||+item.row!==row)continue;for(const c of (item.checks||[])){if(c.col===col){c.sheet=item.sheet||b.sheet;c.row=item.row;c.name=item.name;return c}}}}
return null}
function renderSplit(){if(mode!=='split')return;paintChrome();
const today=todayKey();
document.querySelectorAll('#planSeg button').forEach(b=>b.classList.toggle('on',b.dataset.plan===plan));
$('splitDays').innerHTML=WEEK.map(d=>`<button type="button" data-act="day" data-day="${d}" class="${d===splitDay?'on':''}${d===today?' today':''}"><b>${d}</b>${d===today?'<small>Today</small>':''}</button>`).join('');
const sc=$('splitDays'),onBtn=sc.querySelector('.on');
if(onBtn&&sc.clientWidth)sc.scrollLeft=Math.max(0,onBtn.offsetLeft-(sc.clientWidth-onBtn.offsetWidth)/2);
const planData=splitData&&splitData.plans&&splitData.plans[plan];
$('splitBanner').textContent=planData&&planData.banner||'';
$('splitWhen').textContent=FULL[splitDay]+(splitDay===today?' · today':'');
if(!splitData||!planData){if(splitLoading&&!splitData){$('splitFocus').textContent=FULL[splitDay];$('splitMeta').textContent='';$('splitBody').innerHTML=skeletonHtml();return}
const deploy=splitErr==='deploy';$('splitFocus').textContent=deploy?'Needs a new version':'Couldn’t load';$('splitMeta').textContent='';
$('splitBody').innerHTML=`<div class="card"><div class="empty"><b>${deploy?'My Split needs a new web app version':'Couldn’t load the split'}</b>${esc(friendly(splitErr)||'Try again in a moment.')}</div><button type="button" class="btn wide" data-act="retry">Try again</button></div>`;return}
const g=groupSplit(planData.rows)[splitDay];
let focus=g&&g.focus||FULL[splitDay],meta='',body='';
if(!g){focus=FULL[splitDay];body=`<div class="card"><div class="empty"><b>Nothing on ${esc(FULL[splitDay])}</b>This day is empty in the sheet.</div></div>`}
else if(isRestDay(g)){focus=g.focus||'Rest';body=`<div class="card"><div class="empty"><b>Rest day</b>${esc(restCopy(g))}</div></div>`}
else{const ex=g.exercises.filter(e=>!isRestName(e.name));const doneN=ex.filter(e=>e.done).length;meta=ex.length?doneN+' of '+ex.length+' done':'';
body=ex.length?`<div class="card"><h2>Exercises</h2>${ex.map(e=>{const rest=e.rest&&!dashy(e.rest)?'Rest '+e.rest:'';return exBtn(e,(e.n?e.n+'  ':'')+e.name,e.sets&&!dashy(e.sets)?e.sets:'',[rest,e.notes].filter(Boolean).join(' · '))}).join('')}</div>`:`<div class="card"><div class="empty"><b>Nothing on ${esc(FULL[splitDay])}</b>This day is empty in the sheet.</div></div>`}
body+=extrasHtml(splitData.extras&&splitData.extras.blocks);
if(splitMsg)body=`<div class="card"><div class="empty bad"><b>${esc(splitMsg)}</b></div></div>`+body;
if(splitErr)body=`<div class="card"><div class="empty"><b>Couldn’t refresh</b>${esc(friendly(splitErr))}</div><button type="button" class="btn wide" data-act="retry">Try again</button></div>`+body;
$('splitFocus').textContent=focus;$('splitMeta').textContent=meta;$('splitBody').innerHTML=body}
function toggleMark(mark){if(!mark)return;const next=!mark.done;mark.done=next;if(next&&window.jimNative)callNative(()=>window.jimNative.onExerciseChecked());splitMsg='';renderSplit();
if(DEMO)return;
if(!view||!sameConn(view,cfg())){mark.done=!next;splitMsg='Connection changed. Reloading…';renderSplit();location.reload();return}
const id=rowId(mark);if(!acked.has(id))acked.set(id,!next);if(!confirmed.has(id))confirmed.set(id,!next);desired.set(id,next);
bumpMut();paintStatus();flushSave(mark,id,{url:view.url,key:view.key})}
function flushSave(mark,id,mine){if(queues.has(id))return;if(!saveAbort)saveAbort=new AbortController();
const job=(async()=>{try{while(acked.get(id)!==desired.get(id)){if(!sameConn(mine,cfg()))return;const want=desired.get(id);
const q='&action=splitDone&sheet='+encodeURIComponent(mark.sheet||'')+'&row='+encodeURIComponent(String(mark.row))+'&col='+encodeURIComponent(mark.col||'')+'&done='+(want?'1':'0')+'&expect='+encodeURIComponent(mark.name||'');
try{await api(q,mine,saveAbort.signal);if(!sameConn(mine,cfg()))return;acked.set(id,want);if(desired.get(id)!==want)continue;confirmed.set(id,want);splitMsg='';saveSplitCache();if(mode==='split')renderSplit()}
catch(e){if(!sameConn(mine,cfg())||e.name==='AbortError'||(e&&e.message==='account-changed'))return;if(desired.get(id)!==want)continue;mark.done=!!acked.get(id);desired.set(id,mark.done);splitMsg=jimBackend()==='supabase'?(e.message||'Could not save that check.'):(e.message==='unauthorized'?'Token rejected. Tap Change connection.':'Couldn’t save. That check was put back.');if(mode==='split')renderSplit();break}}}
finally{queues.delete(id);if(!holdUpdating)paintStatus();if(sameConn(mine,cfg())&&pendingCount()===0)loadSplit()}})();
queues.set(id,job)}
function loadSplit(){
if(DEMO){splitLoading=false;splitData=window.JIM_DEMO&&window.JIM_DEMO.split?coerceSplit(window.JIM_DEMO.split):null;splitErr=splitData?'':'Sample split is missing.';if(splitData)splitSavedAt=Date.now();if(mode==='split')renderSplit();return Promise.resolve('ok')}
if(!cfg().url){splitErr='Connect a sheet first.';splitLoading=false;if(mode==='split')renderSplit();return Promise.resolve('error')}
if(pendingCount()>0)return Promise.resolve('stale');
if(splitFlight)return splitFlight;
const ctrl=new AbortController();splitAbort=ctrl;
const job=fetchSplit(ctrl.signal).finally(()=>{if(splitFlight===job){splitFlight=null;if(splitAbort===ctrl)splitAbort=null}});
splitFlight=job;return job}
async function fetchSplit(signal){const n=++splitReq,rev=mutRev,mine=cfg(),had=!!splitData;
if(!had){splitLoading=true;splitErr='';if(mode==='split')renderSplit()}
try{const data=await api('&action=split',mine,signal);if(n!==splitReq||rev!==mutRev||!sameConn(mine,cfg()))return 'stale';
if(!data||!data.plans){splitErr='deploy';splitLoading=false;if(mode==='split')renderSplit();return 'error'}
if(pendingCount()>0){splitLoading=false;return 'stale'}
splitData=coerceSplit(data);splitLoading=false;splitErr='';splitSavedAt=Date.now();saveSplitCache();
if(mode==='split'){renderSplit();if(!holdUpdating)paintStatus()}return 'ok'}
catch(e){if(n!==splitReq||rev!==mutRev||!sameConn(mine,cfg())||e.name==='AbortError'||(e&&e.message==='account-changed'))return 'stale';splitLoading=false;splitErr=jimBackend()==='supabase'?(e.message||'Could not load'):(e.message==='unauthorized'?'Token rejected. Tap Change connection and check your token.':e.message==='timeout'?'timeout':e.message);if(mode==='split')renderSplit();return 'error'}}
function setMode(next){mode=next;if(!D)return;if(mode==='split'){hydrateSplit();if(DEMO)loadSplit()}
render();if(mode!=='split'){paintStatus();return}
if(!splitData&&!splitErr)splitLoading=true;renderSplit();paintStatus();
if(DEMO)return;
if(splitFlight||holdUpdating||pendingCount()>0||!splitData||!splitSavedAt||Date.now()-splitSavedAt>=SPLIT_FRESH_MS)loadSplit()}
async function api(extra,c,signal){if(DEMO)throw new Error('Demo mode does not contact a sheet');
if(jimBackend()==='supabase')return supabaseApi(extra,c,signal);
c=c||cfg();const u=c.url+'?api=1&key='+encodeURIComponent(c.key)+(extra||'');
const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),API_MS),onExt=()=>ctl.abort();
if(signal){if(signal.aborted)ctl.abort();else signal.addEventListener('abort',onExt)}
try{const r=await fetch(u,{redirect:'follow',signal:ctl.signal});const j=await r.json();if(!j.ok)throw new Error(j.error||'error');return j.data}
catch(e){if(e.name==='AbortError'){if(signal&&signal.aborted)throw e;throw new Error('timeout')}throw e}
finally{clearTimeout(timer);if(signal)signal.removeEventListener('abort',onExt)}}
function load(){if(DEMO||!cfg().url)return Promise.resolve('ok');if(dashFlight)return dashFlight;const ctrl=new AbortController();dashAbort=ctrl;
const job=fetchDash(ctrl.signal).finally(()=>{if(dashFlight===job){dashFlight=null;if(dashAbort===ctrl)dashAbort=null}});dashFlight=job;return job}
async function fetchDash(signal){const mine=cfg();if(!holdUpdating&&mode!=='split')status('Updating…');let d;try{d=await api('',mine,signal);if(!sameConn(mine,cfg()))return 'stale'}
catch(e){if(e&&e.message==='account-changed')return 'stale';if(!sameConn(mine,cfg())||e.name==='AbortError')return 'stale';dashNote=jimBackend()==='supabase'?(e.message||'Could not load'):(e.message==='unauthorized'?'Token rejected – tap Change connection':'Offline – showing saved data');if(!holdUpdating&&mode!=='split')status(dashNote);return 'error'}
const prevFood=D&&D.food;D=d;if(window.jimNative)callNative(()=>window.jimNative.onFoodData(prevFood,d.food,d.today));view=mine;
try{saveData(d)}catch(e){}
dashNote=updatedLabel(Date.now());if(!holdUpdating&&mode!=='split')status(dashNote);render();return 'ok'}
function hide(){const s=$('splash');if(!s)return;s.style.opacity=0;setTimeout(()=>s.remove(),380)}
function show(){$('setup').style.display='none';$('demoFail').style.display='none';$('app').style.display='block'}
const mask=u=>{const m=/\/s\/([^/]+)\/exec/.exec(u||'');return m?'…/s/'+m[1].slice(0,4)+'…'+m[1].slice(-4)+'/exec':''};
function setup(changing){paintConnect();const supa=jimBackend()==='supabase';const cur=supa?'':cfg().url;$('sUrl').value='';$('sKey').value='';$('sErr').textContent='';
if($('sSupaUrl')){$('sSupaUrl').value=LS.getItem('jim_supabase_url')||'';$('sSupaKey').value=LS.getItem('jim_supabase_anon_key')||'';$('sEmail').value=LS.getItem('jim_supabase_email')||'';$('sPass').value=''}
$('sCur').textContent=supa?(changing?'This signs out of Supabase on this phone. The Google Sheet is unchanged.':''):(changing&&cur?'This phone is connected to '+mask(cur)+'. Connecting a different link replaces it here.':'');
$('sCancel').style.display=changing&&cur?'block':'none';$('app').style.display='none';$('setup').style.display='block';scrollTo(0,0)}
let connTry=0,connCtl=null;
async function connectSupabase(){const url=$('sSupaUrl').value.trim(),key=$('sSupaKey').value.trim(),email=$('sEmail').value.trim(),password=$('sPass').value;
if(!url||!key||!email||!password){$('sErr').textContent='Fill in the project URL, the publishable key, your email, and your password.';return}
if(window.JIM_DATA_READY){try{await window.JIM_DATA_READY}catch(e){}}
if(!window.jimSupabase||!window.jimSupabase.signIn){$('sErr').textContent=(window.JIM_DATA_ERROR&&window.JIM_DATA_ERROR.message)||'Supabase did not load. Stay on the Google Sheet for now.';return}
$('sErr').textContent='Signing in…';$('sGo').disabled=true;
try{supaEpoch++;const session=await window.jimSupabase.signIn({url:url,anonKey:key,email:email,password:password});$('sPass').value='';
window.JIM_SUPABASE_USER=session&&session.user&&session.user.id||'';
const d=await supabaseApi('');if(!d)throw new Error('No data came back');D=d;sel=null;view=cfg();saveData(d);show();render();status('Connected');$('sErr').textContent=''}
catch(e){$('sErr').textContent=e.message||'Could not sign in'}
finally{$('sGo').disabled=false}}
$('sGo').onclick=async()=>{if(DEMO)return;if(jimBackend()==='supabase'){await connectSupabase();return}const c={url:$('sUrl').value.trim(),key:$('sKey').value.trim()};
if(!/^https:\/\/script\.google\.com\/.+\/exec$/.test(c.url)){$('sErr').textContent='That doesn’t look like an Apps Script web app link. It should start with https://script.google.com/ and end in /exec.';return}
if(!c.key){$('sErr').textContent='Paste the token from your own setupToken step.';return}
if(connCtl)connCtl.abort();connCtl=new AbortController();const ctl=connCtl,tryId=++connTry;
$('sErr').textContent='Connecting…';$('sGo').disabled=true;
try{const d=await api('',c,ctl.signal);if(tryId!==connTry)return;const changed=!sameConn(cfg(),c);
if(changed)resetFlights();
LS.setItem('jim_url',c.url);LS.setItem('jim_key',c.key);
D=d;sel=null;view={url:c.url,key:c.key};try{LS.setItem('jim_data',JSON.stringify(D))}catch(err){}dashNote='Connected';show();render();status('Connected');$('sErr').textContent='';if(mode==='split'){splitLoading=!splitData;renderSplit()}loadSplit()}
catch(e){if(tryId!==connTry||e.name==='AbortError')return;$('sErr').textContent=(e.message==='unauthorized'?'Token rejected. ':'Could not connect ('+e.message+'). ')+'Check that the link and token are both from your own sheet, and that the deployment’s access is set to Anyone.'}
finally{if(tryId===connTry)$('sGo').disabled=false}};
$('sCancel').onclick=()=>{connTry++;if(connCtl){connCtl.abort();connCtl=null}$('sGo').disabled=false;show();if(mode==='split')hydrateSplit();render();if(mode==='split'){renderSplit();paintStatus()}};
$('reset').onclick=()=>{if(DEMO){location.href=location.pathname;return}
if(jimBackend()==='supabase'){const done=window.jimSupabase&&window.jimSupabase.signOut?window.jimSupabase.signOut():Promise.resolve();Promise.resolve(done).finally(()=>{clearSupaCache();splitErr='';splitMsg='';setup(true)});return}
splitData=null;splitErr='';splitMsg='';setup(true)};
$('prev').onclick=()=>{sel=shift(sel,-1);render()};$('next').onclick=()=>{if(sel<D.today){sel=shift(sel,1);render()}};
$('ref').onclick=beginRefresh;
$('tabDash').onclick=()=>setMode('dash');$('tabSplit').onclick=()=>setMode('split');
$('splitView').onclick=e=>{const t=e.target.closest('[data-act]');if(!t)return;const act=t.dataset.act;
if(act==='plan'){plan=t.dataset.plan==='break'?'break':'semester';LS.setItem('jim_split_plan',plan);splitMsg='';renderSplit();return}
if(act==='day'){splitDay=t.dataset.day;splitMsg='';renderSplit();return}
if(act==='retry'){splitErr='';loadSplit();return}
if(act==='done')toggleMark(findMark(t.dataset.sheet,t.dataset.row,t.dataset.col))};
$('week').onclick=e=>{const c=e.target.closest('.col');if(c){sel=c.dataset.k;render()}};
document.querySelectorAll('.qa button').forEach(b=>b.onclick=async()=>{const f=b.dataset.f,inp=f==='weight'?$('qW'):$('qH'),v=parseFloat(inp.value);if(!v)return;
if(DEMO){$('msg').textContent='Demo mode – nothing is saved';inp.value='';return}
if(!sameConn(view,cfg())){$('msg').textContent='Connection changed. Reloading…';location.reload();return}
const mine={url:view.url,key:view.key};
$('msg').textContent='Saving…';try{const d=await api('&action=add&date='+sel+'&field='+f+'&value='+v,mine);if(!sameConn(mine,cfg())){location.reload();return}D=d;saveData(d);inp.value='';$('msg').textContent=f==='weight'?'Weight logged ✓':'Water added ✓';render()}catch(e){if(e&&e.message==='account-changed')return;$('msg').textContent='Could not save: '+e.message}});
function rollClock(){const day=todayKey(),wk=weekKey(new Date());let moved=false;if(day!==todaySeen){if(splitDay===todaySeen)splitDay=day;todaySeen=day;moved=true}if(wk!==seenWeek){seenWeek=wk;if(splitData){stripDoneFlags(splitData);desired.clear();confirmed.clear();acked.clear();moved=true;saveSplitCache()}}if(moved&&mode==='split')renderSplit()}
document.addEventListener('visibilitychange',()=>{if(document.hidden||DEMO)return;rollClock();load();if(mode==='split')loadSplit()});setInterval(()=>{if(!document.hidden&&!DEMO){load();if(mode==='split')loadSplit()}},60000);
addEventListener('storage',e=>{if(DEMO)return;if(e.key==='jim_url'||e.key==='jim_key')location.reload()});
if('serviceWorker' in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('sw.js');
// boot: sample mode for previews (?demo=1), cached data instantly, then refresh
if(DEMO){const go=()=>{if(!window.JIM_DEMO){$('setup').style.display='none';$('app').style.display='none';$('demoFail').style.display='block';setTimeout(hide,200);return}D=window.JIM_DEMO;show();render();dashNote='Sample data · demo mode';status(dashNote);$('reset').textContent='Exit demo';setTimeout(hide,200)};
$('demoRetry').onclick=()=>location.reload();$('demoExit').onclick=()=>{location.href=location.pathname};
if(window.JIM_DEMO)go();else{const sc=document.createElement('script');sc.src='demo.js';sc.onload=sc.onerror=go;document.head.appendChild(sc)}return}
function bootSheet(){const cached=readDash();
if(!cfg().url){setup(false);setTimeout(hide,500);return}
show();hydrateSplit();const food=load();loadSplit();
if(cached){view=cfg();D=cached;const t=iso(new Date());if(D.today!==t)D.today=t;render();setTimeout(hide,250)}else food.finally(()=>setTimeout(hide,150))}
async function bootSupabase(){try{if(window.JIM_DATA_READY)await window.JIM_DATA_READY;const uid=window.jimSupabase&&window.jimSupabase.userId?await window.jimSupabase.userId():'';
window.JIM_SUPABASE_USER=uid||'';if(!uid){setup(false);setTimeout(hide,500);return}show();hydrateSplit();
const cached=LS.getItem(supaCacheKey());if(cached){try{const parsed=JSON.parse(cached);if(validDash(parsed)){D=parsed;view=cfg();render()}}catch(e){}}
const epoch=supaEpoch;const d=await supabaseApi('');if(epoch!==supaEpoch)return;D=d;view=cfg();saveData(d);dashNote=updatedLabel(Date.now());render();status(dashNote);setTimeout(hide,250);if(mode==='split')loadSplit()}
catch(e){if(e&&e.message==='account-changed')return;setup(false);$('sErr').textContent=e.message||'Could not reach Supabase';setTimeout(hide,500)}}
function start(){if(jimBackend()==='supabase'){bootSupabase();return}bootSheet()}
const ready=window.JIM_DATA_READY;
if(ready&&typeof ready.then==='function')Promise.race([ready,new Promise(r=>setTimeout(r,2000))]).then(start);else start();
})();
