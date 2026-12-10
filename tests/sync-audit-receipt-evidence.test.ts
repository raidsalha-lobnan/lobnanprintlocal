import test from 'node:test';
import assert from 'node:assert/strict';
import {auditCommandId,effectiveAuditProof,syncAuditService,type SyncAuditItem} from '../src/services/syncAuditService';
import {classifyAuditCommandProof} from '../src/sync-next/auditReceiptProof';

const commandId='fae3089e-7471-4b61-8377-1c3e72aa5963';
const inventoryId='inv-1c01583c-8f30-43f1-9534-633bf6945920';
const auditItem:SyncAuditItem={
 id:'local-1',timestamp:'2026-12-08T12:50:00Z',date:'',time:'',
 direction:'push',directionLabel:'إرسال للخادم',entity:'inventory',entityLabel:'الأصناف والمخزون',
 op:'upsert',opLabel:'إضافة/تعديل',status:'success',documentId:inventoryId,
 details:'محفوظ محلياً فقط وبانتظار تأكيد السحابة؛ العملية '+commandId
};
const receipt={
 requestChanges:[{entity:'inventory',id:inventoryId}],
 changes:[{entity:'inventory',id:inventoryId,version:4}]
};
const queued={status:'pending' as const,changes:[{entity:'inventory',id:inventoryId}]};

test('legacy locally successful audit log exposes real command UUID without treating its badge as server evidence',()=>{
 assert.equal(auditCommandId(auditItem),commandId);
 assert.equal(auditCommandId({...auditItem,details:'محفوظ محليًا فقط؛ العملية: '+commandId}),commandId);
 assert.equal(effectiveAuditProof(auditItem,{}),'unverified');
 assert.equal(effectiveAuditProof(auditItem,{[commandId]:'confirmed'}),'confirmed');
 assert.equal(effectiveAuditProof(auditItem,{[commandId]:'rejected'}),'rejected');
});

test('new logged command ID supersedes Arabic text parsing',()=>{
 const newer='8723da3b-9217-46b3-bc11-8a88eebf3021';
 assert.equal(auditCommandId({...auditItem,commandId:newer}),newer);
 assert.equal(auditCommandId({...auditItem,commandId:'invented',details:'no command here'}),null);
});

test('matching durable request and applied version prove exact command was acknowledged',()=>{
 assert.equal(classifyAuditCommandProof({entity:'inventory',documentId:inventoryId},receipt),'confirmed');
 assert.equal(classifyAuditCommandProof({entity:'inventory',documentId:inventoryId},receipt,queued),'confirmed');
});

test('matching record ID alone, missing applied version, or unrelated invoice do NOT certify',()=>{
 assert.equal(classifyAuditCommandProof({entity:'invoices',documentId:'inv-920'},receipt),'unverified');
 assert.equal(classifyAuditCommandProof({entity:'inventory',documentId:inventoryId},{
  requestChanges:receipt.requestChanges,changes:[{entity:'inventory',id:inventoryId}]
 }),'unverified');
 assert.equal(classifyAuditCommandProof({entity:'inventory',documentId:inventoryId},{
  requestChanges:[{entity:'inventory',id:'another'}],changes:receipt.changes
 }),'unverified');
});

test('outbox pending and rejected are distinct from server confirmation',()=>{
 assert.equal(classifyAuditCommandProof({entity:'inventory',documentId:inventoryId},undefined,queued),'queued');
 assert.equal(classifyAuditCommandProof({entity:'inventory',documentId:inventoryId},undefined,{...queued,status:'rejected'}),'rejected');
 assert.equal(classifyAuditCommandProof({entity:'inventory',documentId:inventoryId},undefined,{...queued,status:'conflict'}),'rejected');
});

test('legacy global success-marking helpers never rewrite pending logs without SQL receipt',()=>{
 const item={...auditItem,status:'pending' as const};
 const storage=new Map([['lobnan_accounting_sync_audit_logs_v1',JSON.stringify([item])]]);
 const old=(globalThis as typeof globalThis &{localStorage?:unknown}).localStorage;
 (globalThis as typeof globalThis &{localStorage?:unknown}).localStorage={
   getItem:(key:string)=>storage.get(key)||null,
   setItem:(key:string,value:string)=>storage.set(key,value),
   removeItem:(key:string)=>storage.delete(key)
 };
 try{
   syncAuditService.markDocumentAsSynced(inventoryId);
   syncAuditService.resolveAllPendingLogs();
   assert.deepEqual(syncAuditService.getAuditLogs(),[item]);
 }finally{
   if(old===undefined)delete (globalThis as typeof globalThis &{localStorage?:unknown}).localStorage;
   else (globalThis as typeof globalThis &{localStorage?:unknown}).localStorage=old;
 }
});
