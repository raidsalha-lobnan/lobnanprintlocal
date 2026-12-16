import test from 'node:test';
import assert from 'node:assert/strict';
import {dailyUsage,quotaDay,summarize,measureRead} from '../daily-usage.mjs';
test('Pacific reset observes both daylight and standard time',()=>{
  for(const [date,hour] of [['2026-07-02','07'],['2026-12-02','08']]){
    const reset=Date.parse(date+'T'+hour+':00:00Z');
    assert.equal(quotaDay(reset),date);
    assert.equal(quotaDay(reset-1),date.slice(0,-1)+'1');
  }
});
test('reads count every visible document, repeated fanout, and empty requests separately',async()=>{
  const rows=new Map();
  const meter=dailyUsage({query:async(sql,args)=>{
    if(!args)return;
    if(sql.startsWith('INSERT'))rows.set(args[2],JSON.parse(args[4]));
    else return {rows:[{buckets:[...rows.values()],created:2,updated:3,deleted:1}]};
  }},'workspace');
  const read=(path,data,status=200)=>meter.observe('/api/v1/'+path,'GET',status,data,100);
  read('bootstrap',{records:[{id:'hidden-name'},{}]});
  read('records/manifest',{records:[{},{}]});
  for(let i=0;i<2;i++)read('events',{events:[{changes:[{},{}]},{changes:[{}]}]});
  read('events',{events:[]});
  read('head',{});read('settings/current',{unchanged:true});
  read('admin/daily-usage',{});read('push',{});read('bootstrap',{records:[{}]},403);
  assert.equal(measureRead('/api/v1/pos/held','POST',{}),null);
  await Promise.all([meter.flush(),meter.flush()]);
  const [d]=(await meter.report()).days;
  assert.deepEqual([d.reads,d.estimate,d.writes,d.deleted,d.sources.bytes],[12,13,5,1,700]);
  assert.equal(JSON.stringify(d).includes('hidden-name'),false);
  assert.equal(summarize({buckets:null}).estimate,null);
});
test('failed persistence and concurrent arrivals preserve totals without duplicate flush',async()=>{
  let failed=false,total;
  const meter=dailyUsage({query:async(sql,args)=>{
    if(!args)return;
    if(!failed){failed=true;throw Error('offline');}
    if(!total)meter.observe('/api/v1/head','GET',200,{},20);
    total=JSON.parse(args[4]);
  }},'workspace');
  meter.observe('/api/v1/head','GET',200,{},20);
  await assert.rejects(meter.flush());
  await meter.flush();await meter.flush();
  assert.equal(total.head,2);
});

import {EventEmitter} from 'node:events';
import {trackResponse,pushKind,trafficRoute} from '../server-traffic.mjs';
test('server traffic counts authenticated transport completions once, regardless of records and retries',async()=>{
 let saved;
 const meter=dailyUsage({query:async(sql,args)=>{
   if(sql.startsWith('INSERT'))saved=JSON.parse(args[4]);
   if(sql.startsWith('WITH'))return {rows:[{buckets:[saved]}]};
 }},'w');
 function call(path,method,status,changes){
   const res=new EventEmitter();
   trackResponse(res,'/api/v1/'+path,method,meter.recordTraffic);
   if(changes)res.syncPushKind=pushKind(changes);
   res.statusCode=status;
   res.writableFinished=!!status;
   if(status)res.emit('finish');
   res.emit('close');
 }
 call('admin/daily-usage','GET',200);
 call('health','GET',200);
 call('push','POST',200,[{value:{}},{value:{}}]);
 call('push','POST',409,[{value:{}}]);
 call('push','POST',200,[{value:null},{value:{}}]);
 call('push','POST',200,[{value:null}]);
 call('pos/held/private-id','DELETE',200);
 call('records/resolve','POST',200);
 call('head','GET',0);
 call('push/chunks','POST',200);
 const [d]=(await meter.report()).days;
 assert.equal(d.traffic.reduce((n,b)=>n+b.success,0),6);
 assert.equal(d.traffic.reduce((n,b)=>n+b.failed,0),2);
 assert.equal(saved.traffic['write:push'].success,1);
 assert.equal(saved.traffic['mixed:push'].success,1);
 assert.equal(saved.traffic['remove:push'].success,1);
 assert.equal(saved.traffic['read:resolve'].success,1);
 assert.equal(JSON.stringify(saved).includes('private-id'),false);
 assert.deepEqual(trafficRoute('/api/v1/invoices/delete','POST'),['remove','invoices/delete']);
 assert.equal(d.estimate,null);
});
