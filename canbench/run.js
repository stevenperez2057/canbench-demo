/* Transfer real buffers through a local software responder. */
function liveTrial(side,mode,trial,scenario,index,signal){
 return new Promise((resolve,reject)=>{
   const {port1:host,port2:echo}=new MessageChannel();
   const bytes=mode==='FD'?64:8, times=[], samples=[],timers=new Set(),start=performance.now();
   let finished=false,received=0;
   const inject=side==='B'&&mode==='FD';
   function later(fn,delay){
     const t=setTimeout(()=>{timers.delete(t);if(!finished)fn()},Math.max(0,delay));
     timers.add(t)
   }
   const abort=()=>end(Error('Run cancelled. Previous results retained.'));
   const background=()=>{if(document.hidden)end(Error('Run stopped when the tab was hidden. Keep the tab visible and retry.'))};
   function end(error){
     if(finished)return;finished=true;
     for(const t of timers)clearTimeout(t);
     signal.removeEventListener('abort',abort);document.removeEventListener('visibilitychange',background);
     host.close();echo.close();
     if(error)reject(error);
     else if(times.length!==100)reject(Error('The host was interrupted. Repeat the test.'));
     else resolve({side,mode,trial,samples});
   }
   signal.addEventListener('abort',abort,{once:true});
   document.addEventListener('visibilitychange',background);
   const ns=v=>Math.round(v*1e5)/1e5;
   const progress=()=>{
     $('progress').value=index*100+times.length;
     $('liveCount').textContent=(index*100+times.length).toLocaleString('en-US')+' / 1,200 sent';
     $('liveTrial').textContent=received+' replies this trial';
   };
   echo.onmessage=e=>{
     const b=new Uint8Array(e.data);
     const seq=b[7];
     if(inject&&scenario==='loss'&&seq%20===19)return;
     const extra=inject&&scenario==='delay'&&seq%5===2?3+2*Math.sin(Math.PI*seq/50)**2:0;
     const reply=()=>echo.postMessage(b.buffer,[b.buffer]);
     later(()=>{if(extra)later(reply,extra);else reply()},1);
   };
   host.onmessage=e=>{
     const now=performance.now(),b=new Uint8Array(e.data),seq=b[7];
     if(now-start>1100||!samples[seq]||samples[seq][1]!==null||b.length!==bytes||b[0]!==67||b[1]!==66||b[2]!==48||b[3]!==49||b[4]!==index||b[5]!==trial||b[6]!==0)return;
     for(let i=8;i<bytes;i++)if(b[i]!==i-8)return;
     samples[seq][1]=ns(now-times[seq]);received++;
     if(received%5===0)progress()
   };
   function send(){
     const seq=times.length;
     if(seq===100)return;
     const due=start+seq*10,gap=performance.now()-due;
     if(gap>100){end(Error('Host timing was interrupted. Keep the tab visible and retry.'));return}
     if(gap<-.2){later(send,-gap);return}
     const b=new Uint8Array(bytes);b.set([67,66,48,49,index,trial,0,seq]);
     for(let i=8;i<bytes;i++)b[i]=i-8;
     const t=performance.now();times.push(t);host.postMessage(b.buffer,[b.buffer]);samples.push([ns(t-start),null]);
     if(times.length%5===0)progress();
     if(times.length<100){
       const wait=start+10*times.length-performance.now();
       if(wait<=0)send();else later(send,wait)
     }
   }
   send();
   function closeTrial(){
     const passed=performance.now()-start;
     if(passed<1000)later(closeTrial,1000-passed);
     else if(received<100&&passed<1100)later(closeTrial,1100-passed);
     else end()
   }
   later(closeTrial,1000)
 })
}
let controller;
async function run(){
 if(controller)return;
 const scenario=$('scenario').value,runs=[],order=[];
 for(const m of Bench.modes)for(let j=1;j<=3;j++)for(const s of 'AB')order.push([s,m,j]);
 controller=new AbortController();
 $('steps').innerHTML=order.map(([s,m,j])=>'<div>'+(m==='FD'?'FD':'CAN')+' '+s+j+'</div>').join('');
 $('progress').value=0;$('liveCount').textContent='0 / 1,200 sent';$('liveTrial').textContent='Starting…';
 $('running').showModal();
 try{
  for(let i=0;i<order.length;i++){
   const [s,m,j]=order[i];
   $('runTitle').textContent='Trial '+(i+1)+' of 12 · '+modeName(m);
   $('liveText').textContent=(s==='A'?'Baseline A':'Candidate B')+' · Repeat '+j+' of 3. '+cases[scenario]+'.';
   $('steps').children[i].className='live';
   const r=await liveTrial(s,m,j,scenario,i,controller.signal);
   runs.push(r);$('steps').children[i].className='done'
  }
  const session={schema:'canbench/1',source:'browser-loopback',scenario,created:new Date().toISOString(),rig:'Local MessageChannel',labels:['Profile A','Profile B'],host:(navigator.userAgent||'Browser').slice(0,150),setup:'Transferable buffers / 1 ms requested service delay',rate:100,limits:{...lim},runs};
  switchData(session,'Live run');toast('12 trials complete · 1,200 messages sent')
 }catch(e){toast(e.message)}finally{controller=null;$('running').close()}
}
$('run').onclick=run;
$('cancel').onclick=()=>controller?.abort();
$('running').oncancel=e=>{e.preventDefault();controller?.abort()};
function report(){
 let intro=esc(origin(data))+' · '+esc(when(data))+'<br><strong>'+esc(sourceNote())+'</strong>';
 let title='<div class="kicker">CANbench / Independent CANnectivity demo</div><h1>Performance comparison</h1><div class="intro">'+intro+'</div>';
 const meta='<p>A &nbsp; '+esc(data.labels[0])+' &nbsp; · &nbsp; B &nbsp; '+esc(data.labels[1])+' &nbsp; · &nbsp; '+esc(data.rig)+'</p><p>'+esc(data.setup)+'</p><p>'+esc(data.host)+'</p>';
 const list=[];
 for(const m of Bench.modes)for(const s of Bench.sides){const r=results[m][s];list.push([modeName(m),s,r.delivered+' / '+r.sent,fmt(r.delivery,1)+'%',fmt(r.rate,2),fmt(r.p50),fmt(r.p95)])}
 let tables='<h2>Measured results</h2>'+table(['Mode','Profile','Delivered','Delivery','Frames/s','P50 (ms)','P95 (ms)'],list);
 for(const m of Bench.modes){const r=results[m];tables+='<p><b>'+modeName(m)+' · '+(r.flags.length?'REVIEW':'PASS')+'</b> &nbsp; '+esc(reason(m,r))+'</p>'}
 tables+='<h2>Repeatability</h2>'+table(['Mode','Profile','Trial 1 p95','Trial 2 p95','Trial 3 p95','P95 spread'],Bench.modes.flatMap(m=>Bench.sides.map(s=>{
  const vals=Bench.select(data,m,s).map(r=>Bench.stats([r]).p95);
  return [modeName(m),s,...vals.map(n=>fmt(n)+' ms'),vals.includes(null)?'—':fmt(Math.max(...vals)-Math.min(...vals))+' ms']
 })));
 $('paper').innerHTML=title+meta+tables+'<h2>Measurement rules</h2><p>'+esc(limitsText())+'</p><p>100 frames/s for one second per trial, three trials per profile and mode. Classic CAN uses 8-byte payloads and CAN FD uses 64. Throughput counts replies inside the send window. Delivery includes a further 100 ms. Percentiles use nearest rank on pooled replies.</p><p class="final">CANbench 1.0 · 12 trials · 1,200 scheduled frames · Local report</p>'
}
function download(contents,name,type){
 const url=URL.createObjectURL(new Blob([contents],{type}));
 const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)
}
function save(kind){
 menu(false);
 const name='CANbench_'+data.source+'_'+data.scenario+'_'+data.created.replace(/[^0-9]/g,'').slice(0,14);
 if(kind==='print'){report();window.print();return}
 if(kind==='json')download(JSON.stringify({...data,limits:lim},null,1),name+'.json','application/json');
 else download(Bench.csv(data,kind),name+'_'+kind+'.csv','text/csv;charset=utf-8');
}
function menu(open){$('menu').hidden=!open;$('export').setAttribute('aria-expanded',open)}
window.onbeforeprint=report;
$('export').onclick=()=>menu($('menu').hidden);
document.addEventListener('click',e=>{if(!e.target.closest('.relative'))menu(false)});
document.addEventListener('keydown',e=>{if(e.key==='Escape')menu(false)});
$$('[data-save]').forEach(el=>el.onclick=()=>save(el.dataset.save));
$$('[data-page]').forEach(el=>el.onclick=()=>selectPage(el.dataset.page));
$$('[data-mode]').forEach(el=>el.onclick=()=>{mode=el.dataset.mode;renderMode()});
$$('[data-chart]').forEach(el=>el.onclick=()=>{chart=el.dataset.chart;draw()});
$$('[data-close]').forEach(el=>el.onclick=()=>$(el.dataset.close).close());
$('openLog').onclick=()=>selectPage('log');
$('restore').onclick=()=>$('library').showModal();
$$('[data-load]').forEach(b=>b.onclick=()=>{$('library').close();switchData(recordings[b.dataset.load],'Example')});
$('import').onclick=()=>{$('importError').hidden=true;$('importHelp').showModal()};
$('example').onclick=()=>download(JSON.stringify(example,null,1),'CANbench_example.json','application/json');
$('choose').onclick=()=>{$('input').value='';$('input').click()};
$('input').onchange=async e=>{
 const file=e.target.files[0];if(!file)return;
 try{
  if(file.size>1500000)throw Error('Session files must be smaller than 1.5 MB.');
  const obj=JSON.parse(await file.text());Bench.validate(obj);
  $('importHelp').close();switchData(obj,'Imported');toast('12 trials imported')
 }catch(err){$('importError').textContent=err instanceof SyntaxError?'Choose a valid CANbench session JSON file.':err.message;$('importError').hidden=false}
};
function fill(v){Bench.fields.forEach(([k])=>$('ruleForm').elements.namedItem(k).value=v[k])}
$('limits').onclick=()=>{fill(lim);$('rules').showModal()};
$('defaults').onclick=()=>fill(Bench.defaults);
$('ruleForm').onsubmit=e=>{
 e.preventDefault();lim=Object.fromEntries(Bench.fields.map(([k])=>[k,Number($('ruleForm').elements.namedItem(k).value)]));
 $('rules').close();update();toast('All six checks recalculated')
};
switchData(recordings.selected, recordings.selected.source === 'socketcan' ? 'Lab report' : 'Recorded demo');
