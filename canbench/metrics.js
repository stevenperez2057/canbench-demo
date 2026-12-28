/* CANbench schema v1. Same formulas as bench.py. No libraries required. */
const Bench = (() => {
  const defaults={latencyPct:20,floorMs:1,deliveryPct:99,ratePct:5};
  const modes=['Classic','FD'], sides=['A','B'];
  const fields=[['latencyPct',0,500],['floorMs',0,50],['deliveryPct',0,100],['ratePct',0,100]];
  function ensure(c,msg){if(!c)throw Error(msg)}
  function validate(obj){
    ensure(obj && obj.schema==='canbench/1' && obj.rate===100,'Expected a CANbench v1 session at 100 frames/s.');
    const {source,scenario,rig,setup,labels,created,host,limits,runs}=obj;
    ensure(['browser-loopback','python-loopback','socketcan'].includes(source),'Unknown source type.');
    ensure((source==='socketcan'?['none']:['delay','clean','loss']).includes(scenario),'Scenario does not match the data source.');
    ensure(Array.isArray(labels)&&labels.length===2&&labels[0]!==labels[1],'Two distinct profiles are required.');
    for(const [s,max] of [[rig,80],[host,150],[setup,300],[labels[0],45],[labels[1],45],[created,50]]){
      ensure(typeof s==='string' && s.trim() && s.length<=max && !/[\u0000-\u001f\u007f]/.test(s),'Invalid session metadata.');
    }
    ensure(Number.isFinite(Date.parse(created)),'Missing recording time.');
    for(const [k,min,max] of fields) ensure(limits && Number.isFinite(limits[k])&&limits[k]>=min&&limits[k]<=max,'Invalid comparison limits.');
    ensure(Array.isArray(runs)&&runs.length===12,'Import the combined session.json with all 12 trials.');
    const keys=new Set();
    for(const row of runs){
      const {side,mode,trial,samples}=row||{};
      ensure(sides.includes(side)&&modes.includes(mode)&&[1,2,3].includes(trial),'Invalid trial.');
      const k=side+'-'+mode+'-'+trial;
      ensure(!keys.has(k),'Duplicate trial.');keys.add(k);
      ensure(Array.isArray(samples)&&samples.length===100,'Each trial requires exactly 100 samples.');
      let prev=-1;
      for(const x of samples){
        ensure(Array.isArray(x)&&x.length===2,'Invalid frame record.');
        const [t,lat]=x;
        ensure(Number.isFinite(t)&&t>=0&&t>=prev&&t<=1100&&(lat===null||(Number.isFinite(lat)&&lat>=0&&t+lat<=1100.001)),'Frame times must be ordered within the capture window.');
        prev=t;
      }
    }
    return obj;
  }
  function quantile(arr,p=.95){
    let xs=arr.filter(Number.isFinite).sort((a,b)=>a-b);
    return xs.length?xs[Math.ceil(xs.length*p)-1]:null;
  }
  function stats(rows){
    let samples=rows.flatMap(r=>r.samples);
    const valid=samples.filter(s=>s[1]!==null), lats=valid.map(s=>s[1]);
    return {sent:samples.length,delivered:valid.length,delivery:100*valid.length/samples.length,
      p95:quantile(lats),p50:quantile(lats,.5),
      rate:valid.filter(s=>s[0]+s[1]<1000).length/rows.length};
  }
  function select(data,m,s){return data.runs.filter(r=>r.mode===m&&r.side===s).sort((a,b)=>a.trial-b.trial)}
  function compare(data,lim=data.limits){
    const out={};
    for(const mode of modes){
      const [A,B]=sides.map(s=>stats(select(data,mode,s)));
      const limit=A.p95===null?null:A.p95+Math.max(lim.floorMs,A.p95*lim.latencyPct/100);
      const flags=[];
      if(A.p95===null||B.p95===null||B.p95>limit)flags.push('latency');
      if(A.rate<=0||B.rate<A.rate*(1-lim.ratePct/100)-1e-9)flags.push('rate');
      if(B.delivery<lim.deliveryPct||A.delivery<lim.deliveryPct)flags.push('delivery');
      out[mode]={A,B,p95_limit_ms:limit,flags};
    }
    return out;
  }
  function csv(data,kind){
    const details=kind==='frames';
    const out=[details?'side,mode,trial,sequence,sent_ms,latency_ms,in_window':'side,mode,trial,sent,delivered,delivery_pct,frames_per_second,p50_ms,p95_ms'];
    for(const row of data.runs){
      const tag=[row.side,row.mode,row.trial],r=stats([row]);
      if(details) row.samples.forEach(([t,v],i)=>out.push([...tag,i,t,v,+(v!==null&&t+v<1000)].join(',')));
      else out.push([...tag,r.sent,r.delivered,r.delivery,r.rate,r.p50,r.p95].join(','));
    }
    return out.join('\r\n')+'\r\n';
  }
  return {defaults,modes,sides,fields,validate,stats,quantile,select,compare,csv};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Bench;
