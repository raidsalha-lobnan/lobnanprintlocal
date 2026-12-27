import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {auditCanonical,auditSummary} from '../local-server/document-audit-projection.mjs';
import {collectAuditRefs,compareDocumentAudit,validateAuditReply,type AuditReply,type AuditLocalRow,type AuditEntity} from '../src/sync-next/documentAudit';

const val={id:'same',invoiceNumber:'INV-88',totalAmount:500,items:[{quantity:2,price:250}]};
const local:AuditLocalRow={entity:'invoices',id:'same',value:val,version:4,pending:false};
const makeServer=(v=val,version=4,entity:AuditEntity='invoices',id='same')=>({entity,id,version,summary:auditSummary(entity,id,v),fingerprint:createHash('sha256').update(auditCanonical(v)).digest('hex')});
const reply=(records=[makeServer()]):AuditReply=>({ok:true,readOnly:true,source:'postgresql',checkedAt:'2026-12-01T00:00:00.000Z',entities:['invoices','vouchers'],truncated:false,records});
test('comparison locates exact entity and id, full content including line items, versions, and central-only records',async()=>{
 assert.equal((await compareDocumentAudit([local],reply()))[0].status,'match');
 assert.equal((await compareDocumentAudit([local],reply([makeServer(val,5)])))[0].status,'version');
 assert.equal((await compareDocumentAudit([local],reply([makeServer({...val,items:[{quantity:1,price:500}]})])))[0].status,'different');
 const separate=await compareDocumentAudit([local],reply([makeServer(val,4,'vouchers')]));
 assert.equal(separate.length,2);assert.equal(separate[0].status,'server-only');assert.equal(separate[1].status,'local-only');
});
test('pending and rejected are never acknowledged, and offline results cannot claim a central match',async()=>{
 const snapshot=JSON.stringify(local);
 assert.equal((await compareDocumentAudit([{...local,pending:true}],reply()))[0].status,'pending');
 assert.equal((await compareDocumentAudit([{...local,queueStatus:'rejected'}],reply()))[0].status,'pending');
 assert.equal((await compareDocumentAudit([local],null))[0].status,'unverified');
 assert.equal(JSON.stringify(local),snapshot);
 assert.deepEqual(await compareDocumentAudit([local],{...reply([]),entities:['vouchers']}),[]);
});
test('bounded candidate search and strict server response validation',()=>{
 const found=collectAuditRefs({invoices:Array.from({length:60},(_,i)=>({id:'i'+i,invoiceNumber:'INV-'+i}))},['invoices'],'INV');
 assert.equal(found.keys.length,25);assert.equal(found.truncated,true);
 assert.doesNotThrow(()=>validateAuditReply(reply(),['invoices','vouchers']));
 assert.throws(()=>validateAuditReply({...reply(),readOnly:false},['invoices','vouchers']));
 assert.throws(()=>validateAuditReply(reply([makeServer(),makeServer()]),['invoices','vouchers']));
 assert.throws(()=>validateAuditReply(reply(),['vouchers']));
});
test('audit UI replaces fixed diagnostic and transport is explicit, not a reconciliation or automatic sync',()=>{
 const modal=readFileSync('src/components/SyncConflictModal.tsx','utf8');
 assert.ok(modal.includes('DocumentAuditCenter'));assert.ok(!modal.includes('INV-0063/0064'));
 const ui=readFileSync('src/components/DocumentAuditCenter.tsx','utf8');
 assert.ok(ui.includes('fetchDocumentAudit')&&ui.includes('readLocalDocumentAudit'));
 assert.ok(!/\.syncNow\(|\.commit\(|\.recoverDocument\(/.test(ui));
});

import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {recordKey,type SyncCommand} from '../src/sync-next/types';
test('actual IndexedDB audit reads one snapshot and never exposes another actor draft or changes queue/cursor',async()=>{
 (globalThis as any).sessionStorage={getItem:(k:string)=>k==='lobnan_postgres_session_actor_id'?'auditor':null};
 const workspace='audit-'+crypto.randomUUID(),namespace='test-audit',db=new LocalSyncDb(workspace,namespace);
 const cursor={sequence:3,eventId:'test',seconds:0,nanoseconds:0};
 try{
  await db.initializeAuthoritativeSnapshot([{key:recordKey('invoices','same'),entity:'invoices',id:'same',value:val,version:4}],cursor);
  const raw=await new Promise<IDBDatabase>((resolve,reject)=>{const r=indexedDB.open(namespace+'-'+workspace);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  const tx=raw.transaction('outbox','readwrite');
  const completed=new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});
  const command=(actorId:string,id:string,status:SyncCommand['status'],recordId:string,amount:number,version=0):SyncCommand=>({id,actorId,workspaceId:workspace,changes:[{entity:'invoices',id:recordId,value:{id:recordId,totalAmount:amount},expectedVersion:version}],createdAt:1,attempts:0,retryAt:0,status});
  for(const c of [command('other','other-change','pending','same',999,4),command('other','other-new','pending','private',999),command('auditor','mine','rejected','my-draft',200)])tx.objectStore('outbox').put(c);
  await completed;raw.close();
  const before=await db.pending();
  const rows=await db.readAuditRows(['same','private','my-draft'].map(id=>({entity:'invoices',id})),'auditor');
  assert.equal(rows.length,2);
  assert.equal(rows.find(r=>r.id==='same')?.value?.totalAmount,500);
  assert.equal(rows.find(r=>r.id==='my-draft')?.queueStatus,'rejected');
  assert.equal(rows.find(r=>r.id==='my-draft')?.pending,true);
  assert.deepEqual(await db.pending(),before);assert.deepEqual(await db.cursor(),cursor);
  await assert.rejects(db.readAuditRows([{entity:'invoices',id:'same'}],'other'),/AUDIT_ACTOR_CHANGED/);
 }finally{await db.close();}
});
