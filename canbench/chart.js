function plotData(m,s,what){
  let output=[];
  for(const r of Bench.select(data,m,s)){
    for(let i=0;i<100;i+=10){
      const lats=r.samples.slice(i,i+10).map(a=>a[1]).filter(Number.isFinite);
      output.push(what==='latency'?Bench.quantile(lats):10*lats.length);
    }
  }
  return output;
}
function draw(){
 if(page!=='overview'||!results)return;
 const el=$('graph'),w=el.clientWidth,h=el.clientHeight;if(w<100)return;
 $('tooltip').hidden=true;
 $$('[data-chart]').forEach(x=>x.setAttribute('aria-pressed',x.dataset.chart===chart));
 const latency=chart==='latency';
 $('plotTitle').textContent=latency?'Latency trace':'Frame delivery';
 $('plotSub').textContent=latency?'P95 per 10 frames · ms':'Delivered per 10 frames · %';
 const a=plotData(mode,'A',chart),b=plotData(mode,'B',chart),gate=latency?results[mode].p95_limit_ms:lim.deliveryPct;
 const maxv=Math.max(...a,...b,.1),peak=latency?Math.max(gate===null||gate>maxv*2?0:gate,maxv)*1.08:100;
 let step=[.05,.1,.2,.25,.5,1,1.5,2,2.5,3,4,5,8,10,20,25,50,100,150,200,250,400,500,1000].find(t=>t>=peak/5)||1000;
 let top=latency?Math.ceil(peak/step)*step:100,low=latency?0:Math.min(80,Math.floor(Math.min(...a,...b,gate)/10)*10);
 if(!latency)step=(top-low)/4;
 const left=38,right=w-13,span=right-left,start=25,bottom=h-28,hei=bottom-start;
 const x=n=>left+span*n/30,y=v=>start+(top-v)/(top-low)*hei;
 const colors=['#5267cb','#00897e'];
 const note=(a,b,t,anchor='middle',cl='')=>'<text x="'+a+'" y="'+b+'" text-anchor="'+anchor+'" class="'+cl+'">'+t+'</text>';
 const path=(d,s)=>'<path d="'+d+'" '+s+'/>';
 let html='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'" aria-hidden="true"><defs>'+colors.map((c,i)=>'<linearGradient id="wash'+i+'" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="'+c+'" stop-opacity="0.13"/><stop offset="100%" stop-color="'+c+'" stop-opacity="0.005"/></linearGradient>').join('')+'</defs>';
 for(let i=0;i<=Math.round((top-low)/step);i++){
   let v=low+step*i,p=y(v);html+=path('M'+left+' '+p+'H'+right,'class="grid"')+note(left-10,p+4,Number(v.toFixed(2)),'end');
 }
 for(let i=0;i<3;i++){
   html+=note(x(5+10*i),12,'Trial '+(i+1));
   if(i) html+=path('M'+x(i*10)+' '+start+'V'+bottom,'stroke="#c4cfdb" stroke-dasharray="3 4"');
 }
 for(let i=0;i<=30;i+=(w<460?10:5))html+=note(x(i),h-6,i===0?'0':i*10);
 if(gate!==null&&gate<top&&gate>=low)html+=path('M'+left+' '+y(gate)+'H'+right,'stroke="#c98136" stroke-dasharray="5 5" stroke-width="1.4"');
 for(const [idx,v] of [a,b].entries()){
   let list=[];
   for(let i=0;i<30;i++){
     if(v[i]===null)continue;
     if(!i||v[i-1]===null)list.push([]);
     list[list.length-1].push([x(i+.5),y(v[i])]);
   }
   for(const pts of list){
     const d='M'+pts.map(pair=>pair.join(' ')).join(' L');
     html+=path(d+' L '+pts.at(-1)[0]+' '+bottom+' L '+pts[0][0]+' '+bottom+'Z','fill="url(#wash'+idx+')"');
     html+=path(d,'fill="none" stroke="'+colors[idx]+'" stroke-width="'+(idx?2.45:2.25)+'" stroke-linejoin="round" stroke-linecap="round" '+(!latency&&idx?'stroke-dasharray="6 6"':''));
     for(const [cx,cy] of pts)html+='<circle cx="'+cx+'" cy="'+cy+'" r="'+(!latency&&idx?1.85:2.75)+'" fill="'+colors[idx]+'" stroke="white" stroke-width="1.05"/>';
   }
 }
 if(latency&&gate!==null&&gate<top&&gate>=low){
   const label='Limit '+fmt(gate,2),ly=Math.max(start+9,Math.min(y(gate),bottom-8));
   html+='<rect x="'+(right-79)+'" y="'+(ly-10)+'" width="79" height="19" rx="4" fill="#fff4e3"/>'+note(right-6,ly+4,label,'end','gate');
 }
 html+='<g id="marker" class="marker" visibility="hidden"></g></svg>';el.innerHTML=html;
 el.setAttribute('aria-label',modeName(mode)+' '+(latency?'latency in milliseconds':'delivery in percent')+' for baseline and candidate. Use arrow keys to inspect groups of ten.');
 let active=0;
 function hide(){if($('marker'))$('marker').setAttribute('visibility','hidden');$('tooltip').hidden=true}
 function inspect(j){
  active=Math.min(29,Math.max(0,j));const xx=x(active+.5),vs=[a[active],b[active]],unit=latency?' ms':'%';
  $('marker').setAttribute('visibility','visible');
  $('marker').innerHTML=path('M'+xx+' '+start+'V'+bottom,'stroke="#798fa5" stroke-dasharray="3 3"')+vs.map((v,i)=>v===null?'':'<circle cx="'+xx+'" cy="'+y(v)+'" r="4.6" stroke="white" stroke-width="2" fill="'+colors[i]+'"/>').join('');
  const tip=$('tooltip');let t=active%10*10;
  tip.innerHTML='<strong>Trial '+(1+Math.floor(active/10))+' · '+t+'–'+(t+9)+'</strong>'+vs.map((v,i)=>'<div><span><span class="dotline '+(i?'b':'')+'"></span> '+(i?'B':'A')+'</span><b>'+fmt(v,latency?2:0)+(v===null?'':unit)+'</b></div>').join('');
  tip.hidden=false;tip.style.left=Math.max(el.offsetLeft,Math.min(el.offsetLeft+w-tip.offsetWidth,el.offsetLeft+xx+(xx>left+span/2?-tip.offsetWidth-14:14)))+'px';tip.style.top=el.offsetTop+34+'px';
 }
 el.onpointermove=ev=>inspect(Math.floor((ev.clientX-el.getBoundingClientRect().left-left)*30/span));
 el.onpointerdown=el.onpointermove;el.onpointerleave=hide;el.onblur=hide;
 el.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();inspect(active+(e.key==='ArrowRight'?1:-1))}if(e.key==='Escape')hide()};
}
new ResizeObserver(draw).observe($('graph'));
