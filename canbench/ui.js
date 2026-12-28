'use strict';
const $=id=>document.getElementById(id),$$=q=>[...document.querySelectorAll(q)];
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths={
 dashboard:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',list:'M4 5h1m4 0h11M4 12h1m4 0h11M4 19h1m4 0h11',
 book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6v14',upload:'M4 15v5h16v-5M12 15V3m-5 5 5-5 5 5',
 download:'M4 15v5h16v-5M12 3v12m-5-5 5 5 5-5',down:'m6 9 6 6 6-6',flask:'M9 3h6m-5 0v7L4 20q0 1 1 1h14q1 0 1-1l-6-10V3M7 15q3-2 5 0t5 0',
 play:'M6 4l13 8-13 8z',tune:'M3 6h5m4 0h9M3 17h10m4 0h4M8 3v6m4-6v6M8 3h4m-4 6h4m1 5h4v6h-4z',
 check:'m5 12 4 4 10-10',alert:'M12 3l10 18H2L12 3zM12 10v4m0 3v.1',close:'m6 6 12 12M6 18 18 6',
 grid:'M3 4h18v16H3zM3 10h18M3 15h18M10 4v16',print:'M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM17 11h1',file:'M5 3h9l5 5v13H5zM14 3v5h5M9 12h6m-6 4h6',
 chip:'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
 latency:'M12 4a8.5 8.5 0 1 1-.01 0M10 1h4m-2 3V1m6 5 2-2m-8 8 3-4',rate:'M2 13h4l4-10 4 18 4-12 2 4h2',
 delivery:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0m5 0 3 3 5-6'
};
function glyph(k){return '<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" fill="'+(k==='play'?'currentColor':'none')+'" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[k]+'"/></svg>'}
const ico=k=>'<i>'+glyph(k)+'</i>';
$$('[data-i]').forEach(e=>e.innerHTML=glyph(e.dataset.i));
const fmt=(n,d=2)=>Number.isFinite(n)?n.toFixed(d):'—', modeName=m=>m==='FD'?'CAN FD':'Classic CAN';
const units={latency:'ms',rate:'fps',delivery:'%'},names={latency:'P95 latency',rate:'Throughput',delivery:'Delivery'};
const cases={delay:'Extra delay on 1 in 5 candidate FD frames',loss:'5% of candidate FD replies withheld',clean:'Both profiles receive identical treatment',none:'No synthetic delay or loss requested'};
const recordings=JSON.parse($('reference').textContent);
const example=Bench.validate(recordings.delay);
const origin=d=>({'python-loopback':'Python loopback','browser-loopback':'Browser loopback',socketcan:'SocketCAN capture'})[d.source];
const when=d=>new Date(d.created).toISOString().slice(0,19).replace('T',' ')+' UTC';
let data=example,lim={...data.limits},mode='FD',page='overview',chart='latency',results,tag='Example',timer,marker=null;
function toast(s){clearTimeout(timer);$('toast').textContent=s;$('toast').hidden=false;timer=setTimeout(()=>$('toast').hidden=true,4200)}
function selectPage(p){
  page=p;for(const k of ['overview','log','method'])$(k).hidden=k!==page;
  $('title').textContent={overview:'Release comparison',log:'Trial log',method:'Test method'}[p];
  $$('[data-page]').forEach(x=>{if(x.dataset.page===p)x.setAttribute('aria-current','page');else x.removeAttribute('aria-current')});
  if(p==='overview')draw();
  if(p==='log')renderLog();
  window.scrollTo(0,0)
}
function chip(fail){return '<span class="chip '+(fail?'flag':'ok')+'">'+ico(fail?'alert':'check')+(fail?'Review':'Pass')+'</span>'}
function badge(s){return '<b class="key '+s.toLowerCase()+'">'+s+'</b>'}
function table(head,rows){return '<table><thead><tr>'+head.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table>'}
function delta(a,b,d=2){if(!Number.isFinite(a)||!Number.isFinite(b))return '—';const v=+(b-a).toFixed(d);return (v>0?'+':v<0?'−':'')+Math.abs(v).toFixed(d)}
function metric(k,stat){const v=k==='latency'?'p95':k, a=stat.A[v],b=stat.B[v],d=k==='latency'?2:1,f=stat.flags.includes(k);
 return '<section class="panel metric"><div class="metrichead">'+ico(k)+names[k]+chip(f)+'</div><div class="metricval">'+fmt(b,d)+'<small>'+units[k]+'</small></div><div class="base">'+badge('A')+' '+fmt(a,d)+' '+units[k]+'<em '+(f?'class="bad"':'')+'>'+delta(a,b,d)+' '+(k==='delivery'?'pp':units[k])+'</em></div></section>'}
function reason(m,r){
 const bad=r.flags;let reasons=[];
 if(bad.includes('latency'))reasons.push(r.B.p95===null||r.A.p95===null?'Insufficient deliveries to compare latency.':'P95 is '+fmt(r.B.p95-r.p95_limit_ms)+' ms above the '+fmt(r.p95_limit_ms)+' ms limit.');
 if(bad.includes('delivery'))reasons.push((r.A.delivery<lim.deliveryPct?'Baseline':'Candidate')+' delivery is below '+lim.deliveryPct+'%.');
 if(bad.includes('rate'))reasons.push(r.A.rate?'Rate fell by more than '+lim.ratePct+'%.':'Baseline has no in-window frames.');
 return reasons.join(' ')||'Both profiles met the delivery target. Latency and throughput are within tolerance.';
}
function renderChecks(){
 const bad=Bench.modes.filter(m=>results[m].flags.length);
 const first=bad.includes(mode)?mode:bad[0]||mode, r=results[first];
 $('checkTable').innerHTML='<div class="checkrow"><span>Metric</span><span>Classic</span><span>CAN FD</span></div>'+Object.keys(names).map(k=>'<div class="checkrow"><span>'+names[k]+'</span>'+Bench.modes.map(m=>chip(results[m].flags.includes(k))).join('')+'</div>').join('');
 const num=results.FD.flags.length+results.Classic.flags.length;
 $('finding').className=num?'tflag':'tgood';
 $('finding').innerHTML='<strong>'+(num?modeName(first)+' · '+num+' of 6 checks flagged':'All 6 checks passed')+'</strong>'+reason(first,r);
}
function renderMode(){
 const stat=results[mode];$$('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.mode===mode));
 $('modeInfo').textContent=(mode==='FD'?64:8)+' bytes  ·  3 trials per profile  ·  100 frames/s';
 $('cards').innerHTML=Object.keys(names).map(k=>metric(k,stat)).join('');
 const a=Bench.select(data,mode,'A'), b=Bench.select(data,mode,'B');
 $('trials').innerHTML=table(['Trial','Delivered A / B','P50 A / B (ms)','P95 A / B (ms)','P95 change','Rate A / B (fps)'],a.map((r,i)=>{
  const x=Bench.stats([r]),y=Bench.stats([b[i]]);return ['Trial '+(i+1),x.delivered+' / '+y.delivered,fmt(x.p50)+' / '+fmt(y.p50),fmt(x.p95)+' / '+fmt(y.p95),delta(x.p95,y.p95)+' ms',x.rate+' / '+y.rate]}));
 renderChecks();draw()
}
function sourceNote(){
 return data.source==='socketcan'?'Imported lab data. Board and firmware identities were supplied by the operator.':'Software only. '+cases[data.scenario]+'. No CAN hardware or firmware was measured.'
}
function profile(i){return data.source==='socketcan'?data.labels[i]:i?'Candidate':'Baseline'}
function limitsText(){return 'B’s pooled p95 may exceed A’s by the greater of '+lim.latencyPct+'% or '+lim.floorMs+' ms. Both profiles must deliver at least '+lim.deliveryPct+'%. B’s throughput may fall by up to '+lim.ratePct+'% versus A. Missing latency data or a zero baseline rate requires review.'}
function update(){
 results=Bench.compare(data,lim);
 const real=data.source==='socketcan';
 $('source').dataset.real=real?'yes':'no';
 $('source').innerHTML=ico('chip')+esc(tag+' · '+origin(data));
 $('explain').textContent=real?data.rig+' · Operator-labeled builds · '+data.labels.join(' vs '):cases[data.scenario]+' · No hardware';
 $('restore').hidden=real;
 $('legendA').textContent=profile(0);$('legendB').textContent=profile(1);
 $('legendA').title=profile(0);$('legendB').title=profile(1);
 $('stamp').textContent=when(data)+' · 1,200 frames';
 const info=[['Source',origin(data)+' · '+when(data)],['Rig',data.rig],['Profile A',data.labels[0]],['Profile B',data.labels[1]],['Host',data.host],['Setup',data.setup]];
 if(real && Array.isArray(data.builds) && data.builds.length===2) {
   for (let j=0;j<2;j++) {
     const f=data.builds[j];
     if(f && typeof f.commit==='string' && typeof f.zephyr==='string'){
       info.push(['CANnectivity '+(j?'B':'A'), f.commit], ['Zephyr '+(j?'B':'A'), f.zephyr]);
     }
   }
 }
 $('buttons').hidden = real;
 if(real&&Array.isArray(data.captured)&&data.captured.length===2)info.push(['A captured',data.captured[0]],['B captured',data.captured[1]]);
 $('metadata').innerHTML=info.map(([key,val])=>'<div><b>'+key+'</b>'+esc(val)+'</div>').join('');
 $('provenance').textContent=sourceNote()+(data.source==='python-loopback'?' The Python runner timed messages through a local socket pair with a worker thread.':'');
 $('ruleText').textContent=limitsText();
 renderMode();if(page==='log')renderLog();
}
function switchData(obj,from){
 Bench.validate(obj);data=obj;tag=from;lim={...obj.limits};
 mode='FD';chart=obj.scenario==='loss'?'delivery':'latency';if(obj.scenario!=='none')$('scenario').value=obj.scenario;
 update();selectPage('overview')
}
function renderLog(){
 const sorted=data.runs.slice().sort((a,b)=>a.mode.localeCompare(b.mode)||a.trial-b.trial||a.side.localeCompare(b.side));
 $('allTrials').innerHTML=table(['Mode','Profile','Trial','Received','Delivery','Rate (fps)','P50 (ms)','P95 (ms)','Inspect'],sorted.map((r,i)=>{
  let s=Bench.stats([r]);return [modeName(r.mode),'<span class="pair">'+badge(r.side)+esc(profile(+(r.side==='B')))+'</span>',r.trial,s.delivered+' / 100',fmt(s.delivery,1)+'%',s.rate,fmt(s.p50),fmt(s.p95),'<button class="textbutton" data-view="'+i+'">Frames</button>']}));
 $('rowPicker').innerHTML=sorted.map((r,i)=>'<option value="'+i+'">'+modeName(r.mode)+' · '+r.side+' · Trial '+r.trial+'</option>').join('');
 function rows(i){let r=sorted[i];
  $('records').innerHTML=table(['Sequence','Sent (ms)','Received (ms)','Latency (ms)','Result'],r.samples.map(([t,l],j)=>[j,fmt(t,3),l===null?'—':fmt(t+l,3),fmt(l,3),l===null?'Missing':t+l<1000?'On time':'Late']));
  $('records').scrollTop=0;$$('#allTrials tbody tr').forEach((e,n)=>e.classList.toggle('selectedrow',n===i));
 }
 $('rowPicker').onchange=()=>rows(+$('rowPicker').value);
 $$('[data-view]').forEach(b=>b.onclick=()=>{$('rowPicker').value=b.dataset.view;rows(+b.dataset.view);$('rowPicker').scrollIntoView({block:'start'})});
 const j=sorted.findIndex(r=>r.side==='B'&&r.mode===mode);$('rowPicker').value=j;rows(j);
}
