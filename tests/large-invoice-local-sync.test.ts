import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {LocalHttpSyncTransport} from '../src/sync-next/httpTransport';
import type {ProposedChange,SyncCommand} from '../src/sync-next/types';
const cursor={seconds:0,nanoseconds:0,eventId:'bootstrap',sequence:1};
const workspace='lobnan_main';
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
const photos='data:image/jpeg;base64,'+'a'.repeat(2_590_000);
const sale:ProposedChange[]=[
 {entity:'invoices',id:'invoice-large',value:{id:'invoice-large',invoiceNumber:'TEMP-1',totalAmount:7500,items:[{itemId:'item-1',imageThumbnail:photos}]}},
 {entity:'inventory',id:'item-1',value:{id:'item-1',stockQuantity:4}},
 {entity:'journalEntries',id:'journal-1',value:{id:'journal-1',lines:[{accountCode:'1201',debit:7500,credit:0},{accountCode:'4101',debit:0,credit:7500}]}},
];
test('large sale is durably stored before any network request, including all photos and effects',async()=>{
 const ns='large-'+crypto.randomUUID();
 let db=new LocalSyncDb(workspace,ns);
 try{
  await db.initializeAuthoritativeSnapshot([],cursor);
  const cmd=await db.enqueue(sale,crypto.randomUUID(),'invoice-large');
  await db.close();db=new LocalSyncDb(workspace,ns);
  const queue=await db.pending();
  assert.equal(queue.length,1);assert.equal(queue[0].id,cmd.id);
  assert.deepEqual(queue[0].changes.map(({expectedVersion,...change})=>change),sale);
  assert.deepEqual((await db.listVisible('invoices'))[0].value,sale[0].value);
 }finally{await db.close();}
});
test('large invoice revisions also survive reload without changing authoritative balances before receipt',async()=>{
 const ns='revision-'+crypto.randomUUID();
 let db=new LocalSyncDb(workspace,ns);
 try{
  const old={id:'invoice-large',invoiceNumber:'INV-00000001',totalAmount:7500,items:[]};
  await db.initializeAuthoritativeSnapshot([{entity:'invoices',id:old.id,key:'invoices\u001f'+old.id,value:old,version:3}],cursor);
  const proposed={...old,items:[{itemId:'item-1',imageThumbnail:photos}]};
  const cmd=await db.enqueue([{entity:'invoices',id:old.id,value:proposed}],crypto.randomUUID(),undefined,3);
  await db.close();db=new LocalSyncDb(workspace,ns);
  assert.equal((await db.pending())[0].id,cmd.id);
  assert.deepEqual((await db.pending())[0].changes[0].value,proposed);
  assert.deepEqual((await db.confirmedInvoice(old.id))?.value,old);
 }finally{await db.close();}
});
test('V2 fragments resume after a disconnect despite changed local retry metadata; no base records or second posting',async()=>{
 const prior=globalThis.fetch;
 const cmd:SyncCommand={id:crypto.randomUUID(),workspaceId:workspace,atomicInvoiceId:'invoice-large',
  changes:sale.map(c=>({...c,expectedVersion:0})),baseRecords:[{key:'invoices\u001finvoice-large',entity:'invoices',id:'invoice-large',version:1,value:{id:'invoice-large',imageThumbnail:photos}},null,null],
  attempts:0,createdAt:1,retryAt:0,status:'pending'};
 const chunks=new Map<number,Buffer>();
 let first=true,uploads=0,commits=0,stageId='',raw:any;
 globalThis.fetch=(async(input,init)=>{
  const path=new URL(String(input)).pathname;
  const body=init?.body?JSON.parse(String(init.body)):null;
  if(path.endsWith('/health'))return json({ok:true,features:{pushChunksV2:true,pushChunksV1:true}});
  if(path.endsWith('/status')){
   if(stageId)assert.equal(body.commandId,stageId);
   stageId=body.commandId;
   return json({received:[...chunks.keys()]});
  }
  if(path.endsWith('/push/chunks')){
   assert.equal(body.commandId,stageId);
   assert.ok(!chunks.has(body.index),'Already received parts must not be uploaded again');
   if(first&&body.index===2){first=false;throw Error('disconnected');}
   uploads++;chunks.set(body.index,Buffer.from(body.dataBase64,'base64'));
   return json({ok:true});
  }
  if(path.endsWith('/v2/commit')){
   raw=JSON.parse(Buffer.concat([...chunks.entries()].sort((a,b)=>a[0]-b[0]).map(([,v])=>v)).toString());
   assert.equal(chunks.size,body.totalParts);
   commits++;
   return json({commandId:cmd.id,changes:[]});
  }
  throw Error('Unexpected '+path);
 }) as typeof fetch;
 try{
  const transport=new LocalHttpSyncTransport('https://example.test','',workspace);
  await assert.rejects(()=>transport.push(cmd),/disconnected/);
  assert.equal(chunks.size,2);assert.equal(commits,0);
  const receipt=await transport.push({...cmd,attempts:1,retryAt:100,error:'disconnected'});
  assert.equal(receipt.commandId,cmd.id);assert.equal(commits,1);
  assert.equal(uploads,chunks.size);
  assert.equal(raw.kind,'push');
  assert.deepEqual(raw.request,{id:cmd.id,workspaceId:workspace,atomicInvoiceId:cmd.atomicInvoiceId,changes:cmd.changes});
  assert.equal(raw.request.baseRecords,undefined);
 }finally{globalThis.fetch=prior;}
});
test('large sales and cashier revisions route to the V2 revision engine, not generic financial writes',async()=>{
 const prior=globalThis.fetch;
 let parts:Buffer[]=[],kinds:string[]=[];
 globalThis.fetch=(async(input,init)=>{
  const path=new URL(String(input)).pathname;
  const body=init?.body?JSON.parse(String(init.body)):null;
  if(path.endsWith('/health'))return json({ok:true,features:{pushChunksV2:true}});
  if(path.endsWith('/status')){parts=[];return json({received:[]});}
  if(path.endsWith('/push/chunks')){parts[body.index]=Buffer.from(body.dataBase64,'base64');return json({ok:true});}
  if(path.endsWith('/v2/commit')){
   const envelope=JSON.parse(Buffer.concat(parts).toString());
   kinds.push(envelope.kind);
   assert.equal(envelope.request.expectedVersion,5);
   assert.equal(envelope.request.proposed.imageThumbnail,photos+'x'.repeat(500_000));
   return json({commandId:envelope.request.commandId,changes:[]});
  }
  throw Error('Unexpected '+path);
 }) as typeof fetch;
 try{
  const transport=new LocalHttpSyncTransport('https://example.test','',workspace);
  const common={commandId:crypto.randomUUID(),expectedVersion:5,proposed:{imageThumbnail:photos+'x'.repeat(500_000)}};
  assert.equal((await transport.reviseInvoice({...common,invoiceId:'invoice-large'})).commandId,common.commandId);
  assert.equal((await transport.reviseCashierDocument({...common,entity:'purchases',documentId:'purchase-1',confirmed:true})).commandId,common.commandId);
  assert.deepEqual(kinds,['invoices/revise','cashier/revise']);
 }finally{globalThis.fetch=prior;}
});
