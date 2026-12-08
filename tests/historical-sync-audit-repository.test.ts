import test from 'node:test';
import assert from 'node:assert/strict';
import {UnifiedRepository} from '../src/sync-next/repository';
const itemId='inv-1c01583c-8f30-43f1-9534-633bf6945920';
const key='inventory\u001f'+itemId;
const value={code:'RAW-00001',name:'مشتريات متنوعة',quantity:15};
test('historical audit review fetches only requested PostgreSQL IDs and never mutates the queue',async()=>{
 const calls:string[]=[];
 const local={
   listVisibleByKeys:async()=>{calls.push('local-read');return {[key]:{id:itemId,version:4,value,pending:false}}},
   pending:async()=>{calls.push('outbox-read');return []}
 };
 const remote={
   fetchRecordsById:async(keys:unknown[])=>{
     calls.push('postgre-read');
     assert.deepEqual(keys,[{entity:'inventory',id:itemId,version:1}]);
     return [{key,entity:'inventory',id:itemId,version:4,value:{quantity:15,name:'مشتريات متنوعة',code:'RAW-00001'}}];
   }
 };
 const repository=new UnifiedRepository(local as any,{remote} as any);
 const accepted=await repository.verifyHistoricalAuditStates([
   {entity:'inventory',id:itemId},{entity:'inventory',id:itemId}
 ]);
 assert.deepEqual(accepted,[{entity:'inventory',id:itemId,version:4}]);
 assert.deepEqual(calls.sort(),['local-read','outbox-read','postgre-read'].sort());
});

test('historical audit review never hides an unmatched or outbox-dependent record',async()=>{
 let status='pending';
 const local={
   listVisibleByKeys:async()=>({[key]:{id:itemId,version:4,value,pending:false}}),
   pending:async()=>[{status,changes:[{entity:'inventory',id:itemId,value,expectedVersion:4}]}]
 };
 const remote={
   fetchRecordsById:async()=>[{key,entity:'inventory',id:itemId,version:4,value}]
 };
 const repo=new UnifiedRepository(local as any,{remote} as any);
 assert.deepEqual(await repo.verifyHistoricalAuditStates([{entity:'inventory',id:itemId}]),[]);
 status='rejected';
 assert.deepEqual(await repo.verifyHistoricalAuditStates([{entity:'inventory',id:itemId}]),[]);
});
