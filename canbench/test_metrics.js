'use strict';
// Run with node --test test_metrics.js. All fixtures are local observations.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const b=require('./metrics.js');
const clean=require('./recordings/clean.json');
const loss=require('./recordings/loss.json');
const delay=require('./recordings/delay.json');
test('all real software traces have complete schedules and exportable frames',()=>{
  for(const d of [clean,loss,delay]){
    assert.equal(b.validate(d),d);
    assert.equal(b.csv(d,'frames').trim().split('\n').length,1201);
    assert.equal(b.csv(d,'summary').trim().split('\n').length,13);
  }
});
test('known controls',()=>{
  assert.deepEqual(b.compare(clean).Classic.flags,[]);
  assert.deepEqual(b.compare(clean).FD.flags,[]);
  assert.deepEqual(b.compare(delay).FD.flags,['latency']);
  const f=b.compare(loss).FD;
  assert.equal(f.B.delivered,285);
  assert.equal(f.B.delivery,95);
  assert.ok(f.flags.includes('delivery'));
  assert.ok(!b.compare(delay,{...b.defaults,floorMs:20}).FD.flags.includes('latency'));
});
test('excluding late arrivals from the throughput window',()=>{
  const result=b.stats([{samples:[[0,1],[12,null],[990,10],[992,20]]}]);
  assert.equal(result.rate,1);assert.equal(result.p50,10);
  assert.equal(result.p95,20);assert.equal(result.delivery,75);
});
test('missing, corrupt or duplicate trials cannot masquerade as a valid recording',()=>{
  const d=structuredClone(clean);d.runs[0]=d.runs[1];assert.throws(()=>b.validate(d));
  const a=structuredClone(clean);a.runs[0].samples[0]=[0,-5];assert.throws(()=>b.validate(a));
  const v=structuredClone(clean);v.source='socketcan';assert.throws(()=>b.validate(v));
  const z=structuredClone(clean);z.runs.forEach(r=>r.samples.forEach(t=>t[1]=null));assert(b.compare(z).FD.flags.includes('latency'));
});
test('recalculate quoted measurements and check nearest-rank definition',()=>{
  assert.equal(b.quantile(Array.from({length:20},(_,i)=>i+1)),19);
  const r=b.compare(delay).FD;
  assert.equal(r.A.p95,3.2961);assert.equal(r.B.p95,7.4439);
});
