import test from 'node:test';
import assert from 'node:assert/strict';
import {canArchiveHistoricalSyncEvent} from '../src/sync-next/historicalSyncAuditReview';
import type {LocalView,StoredRecord,SyncCommand} from '../src/sync-next/types';

const entity='inventory';
const id='inv-1c01583c-8f30-43f1-9534-633bf6945920';
const data={id,code:'RAW-00001',name:'مشتريات متنوعة',quantity:15};
const local:LocalView={id,version:4,pending:false,value:{...data}};
const remote:StoredRecord={key:'inventory\u001f'+id,entity,id,version:4,value:{name:'مشتريات متنوعة',code:'RAW-00001',quantity:15,id}};

test('lost historical command can leave active list only after target record matches PostgreSQL exactly',()=>{
 assert.equal(canArchiveHistoricalSyncEvent(entity,id,local,remote,[]),true);
});
test('does not archive when remote version or record content differs',()=>{
 assert.equal(canArchiveHistoricalSyncEvent(entity,id,local,{...remote,version:3},[]),false);
 assert.equal(canArchiveHistoricalSyncEvent(entity,id,local,{...remote,value:{...data,quantity:16}},[]),false);
 assert.equal(canArchiveHistoricalSyncEvent(entity,id,local,{...remote,id:'another'},[]),false);
 assert.equal(canArchiveHistoricalSyncEvent(entity,id,local,undefined,[]),false);
});
test('does not archive if local projection is pending, absent or tombstoned',()=>{
 assert.equal(canArchiveHistoricalSyncEvent(entity,id,{...local,pending:true},remote,[]),false);
 assert.equal(canArchiveHistoricalSyncEvent(entity,id,null,remote,[]),false);
 assert.equal(canArchiveHistoricalSyncEvent(entity,id,{...local,value:null},remote,[]),false);
});
test('never archive a row while a pending, rejected or conflicted command references it',()=>{
 for(const status of ['pending','rejected','conflict'] as const){
  const command={status,changes:[{entity,id,value:data,expectedVersion:4}]} as SyncCommand;
  assert.equal(canArchiveHistoricalSyncEvent(entity,id,local,remote,[command]),false);
 }
});
test('unrelated outbox writes cannot prevent an archived matching record',()=>{
 const unrelated={status:'pending',changes:[{entity,id:'different',expectedVersion:1,value:{}}]} as SyncCommand;
 assert.equal(canArchiveHistoricalSyncEvent(entity,id,local,remote,[unrelated]),true);
});
