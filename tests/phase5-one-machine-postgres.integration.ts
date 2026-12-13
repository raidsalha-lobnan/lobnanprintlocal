import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {UnifiedRepository} from '../src/sync-next/repository';
import {BusinessCommandBus} from '../src/business/businessCommandBus';
import {CentralBusinessOperations} from '../src/business/centralBusinessOperations';
import {SyncService} from '../local-server/sync-service.mjs';
import type {SyncCoordinator} from '../src/sync-next/coordinator';

const requireServer=createRequire(new URL('../local-server/package.json',import.meta.url));
const pg=requireServer('pg');
const database=process.env.TEST_DATABASE_URL;
const newTicket=(id:string)=>({
 id,orderNumber:'TEMP-JOB-'+id,createdAt:'2026-12-13',
 customerId:'buyer-1',customerName:'CI buyer',
 items:[{itemId:'sku-1',itemName:'Paper poster'}],
 totalPrice:0,depositPaid:0,remainingBalance:0,unitCost:0,
 status:'design'
});
function operator(workspace:string,local:LocalSyncDb){
 let notifications=0;
 const repository=new UnifiedRepository(local,{
   requestSync:()=>{notifications++;}
 } as unknown as SyncCoordinator);
 const bus=new BusinessCommandBus(repository,()=>true);
 const remote={
   push:async()=>{throw Error('AUTOMATIC_HTTP_DISABLED_FOR_EXPLICIT_TEST')},
   fetchRecordsById:async()=>{throw Error('UNEXPECTED_REMOTE_READ')},
   fetchReceiptAmendmentContext:async()=>{throw Error('UNEXPECTED_REMOTE_READ')}
 };
 const facade=new CentralBusinessOperations(workspace,remote as any,bus,repository);
 return {facade,get notifications(){return notifications}};
}

test('ONE computer, TWO isolated IndexedDB profiles, REAL PostgreSQL: offline jobs, restart, lost ACK, deterministic serials, conflict preservation and delta bytes',
 {skip:!database,timeout:75000},async()=>{
 const pool=new pg.Pool({connectionString:database,max:5});
 const workspace='ci-one-machine-two-clients-'+crypto.randomUUID();
 const namespaceA='ci-device-A-'+crypto.randomUUID();
 const namespaceB='ci-device-B-'+crypto.randomUUID();
 let a:LocalSyncDb|undefined,b:LocalSyncDb|undefined;
 try{
  await pool.query(await fs.readFile(new URL('../local-server/schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[workspace]);
  // Historical catalog is an isolated SQL fixture, not a copy of customer data.
  // The snapshot is intentionally large enough to detect accidental full uploads.
  await pool.query(
    `INSERT INTO sync_records(workspace,entity,record_id,version,value)
      SELECT $1,'inventory','sku-'||g,1,jsonb_build_object(
        'id','sku-'||g,'code','PRI-'||lpad(g::text,5,'0'),
        'name','Test inventory '||g,'category','print_raw',
        'stockQuantity',12,'notes',repeat('safe-synthetic-catalog-',80))
      FROM generate_series(1,125) AS g`,[workspace]
  );
  const service=new SyncService(pool);
  const snapshot=await service.bootstrap(workspace);
  assert.equal(snapshot.records.length,125);
  const baselineBytes=Buffer.byteLength(JSON.stringify(snapshot.records),'utf8');
  a=new LocalSyncDb(workspace,namespaceA);
  b=new LocalSyncDb(workspace,namespaceB);
  assert.equal(await a.initializeAuthoritativeSnapshot(snapshot.records,snapshot.cursor),true);
  assert.equal(await b.initializeAuthoritativeSnapshot(snapshot.records,snapshot.cursor),true);
  const first=operator(workspace,a),second=operator(workspace,b);
  const aId='job-'+crypto.randomUUID(),bId='job-'+crypto.randomUUID();
  await first.facade.queueStandalonePrintOrder(newTicket(aId) as any);
  await second.facade.queueStandalonePrintOrder(newTicket(bId) as any);
  const [aCmd]=await a.pending(),[bCmd]=await b.pending();
  assert.ok(aCmd&&bCmd);
  assert.equal(first.notifications,1);
  assert.equal(second.notifications,1);
  assert.equal(aCmd.changes[0].value?.orderNumber,'TEMP-JOB-'+aId);
  assert.equal(bCmd.changes[0].value?.orderNumber,'TEMP-JOB-'+bId);
  const commandBytes=Buffer.byteLength(JSON.stringify([aCmd,bCmd]),'utf8');
  assert.ok(commandBytes*20<baselineBytes,
    'two independent offline work orders must not upload the original catalog');
  await b.close();
  b=new LocalSyncDb(workspace,namespaceB);
  assert.deepEqual((await b.pending()).map(c=>c.id),[bCmd.id],
    'unacknowledged device B outbox survives a complete local restart');
  // Both devices reconnect and post concurrently to the ONE trusted server.
  const [receiptA,receiptB]=await Promise.all([
    service.push(workspace,aCmd),service.push(workspace,bCmd)
  ]);
  assert.deepEqual(await service.push(workspace,bCmd),receiptB,
    'simulated lost HTTP ACK must reuse the original server receipt');
  assert.equal(await service.head(workspace),2,'retry never increments the event cursor');
  const events=await service.pull(workspace,0,20);
  assert.equal(events.length,2);
  assert.deepEqual(events.map(e=>e.changes.map(c=>c.entity)),
    [['printOrders'],['printOrders']]);
  for(const event of events){await a.applyEvent(event);await b.applyEvent(event);}
  await a.applyEvent(events[0]);
  await b.applyEvent(events[1]);
  assert.equal((await a.pending()).length,0);
  assert.equal((await b.pending()).length,0);
  const aRows=(await a.listVisible('printOrders')).sort((x,y)=>x.id.localeCompare(y.id));
  const bRows=(await b.listVisible('printOrders')).sort((x,y)=>x.id.localeCompare(y.id));
  assert.equal(aRows.length,2);
  assert.deepEqual(aRows,bRows,'two isolated profiles converge to identical official records');
  const serials=aRows.map(r=>r.value?.orderNumber).sort();
  assert.deepEqual(serials,['JOB-2026-0001','JOB-2026-0002']);
  const official=await service.bootstrap(workspace);
  assert.equal(official.records.filter(r=>r.entity==='printOrders').length,2);
  assert.equal(official.records.filter(r=>
    ['invoices','journalEntries','vouchers','stockMovements','treasuries'].includes(r.entity)
  ).length,0);
  const eventBytes=Buffer.byteLength(JSON.stringify(events),'utf8');
  assert.ok(eventBytes*20<baselineBytes,
    'server should send only the two changed records, not the complete catalog');
  console.info('SINGLE_PC_TWO_PROFILES_SQL_BYTES',JSON.stringify({
    snapshotBytes:baselineBytes,offlineCommandsBytes:commandBytes,
    twoEventBytes:eventBytes,events:events.length,officialSerials:serials.length
  }));
  // Concurrent edits based on exactly the same confirmed record must
  // resolve through the PostgreSQL VERSION_CONFLICT guard, never last-writer-wins.
  const editA=operator(workspace,a),editB=operator(workspace,b);
  await editA.facade.queuePrintOrderMetadata(aId,{status:'printing'} as any);
  await editB.facade.queuePrintOrderMetadata(aId,{status:'ready'} as any);
  const [pendingA]=await a.pending(),[pendingB]=await b.pending();
  assert.equal(pendingA.changes[0].expectedVersion,1);
  assert.equal(pendingB.changes[0].expectedVersion,1);
  const revised=await service.push(workspace,pendingA);
  assert.equal(revised.changes[0].version,2);
  await assert.rejects(service.push(workspace,pendingB),/VERSION_CONFLICT/);
  await b.markError(pendingB.id,'conflict','VERSION_CONFLICT');
  const delta=await service.pull(workspace,2,10);
  assert.equal(delta.length,1);
  await a.applyEvent(delta[0]);
  await b.applyEvent(delta[0]);
  assert.equal((await a.pending()).length,0);
  assert.equal((await b.pending()).length,1,
    'rejected local edit must NEVER be silently discarded or falsely acknowledged');
  assert.equal((await b.pending())[0].status,'conflict');
  assert.equal((await b.pending())[0].changes[0].value?.status,'ready',
    'operator can still review the intended edit');
  assert.equal((await b.listVisible('printOrders')).find(x=>x.id===aId)?.value?.status,
    'printing','confirmed server value wins over conflicting speculative edit');
  await assert.rejects(b.retryCommand(pendingB.id),/cannot be retried automatically/);
  assert.equal((await service.bootstrap(workspace)).records.filter(r=>
    ['journalEntries','vouchers','invoices'].includes(r.entity)).length,0);
 }finally{
  if(a)await a.close().catch(()=>{});
  if(b)await b.close().catch(()=>{});
  await pool.end();
 }
});

test('same ORIGINAL invoice ID on two isolated browser profiles: one metadata edit wins, the stale edit stays pending for review, no new invoice or financial journal',
 {skip:!database,timeout:60000},async()=>{
 const pool=new pg.Pool({connectionString:database,max:4});
 const workspace='ci-one-pc-invoice-edit-'+crypto.randomUUID();
 let a:LocalSyncDb|undefined,b:LocalSyncDb|undefined;
 try{
  await pool.query(await fs.readFile(new URL('../local-server/schema.sql',import.meta.url),'utf8'));
  const service=new SyncService(pool);
  const invoiceId='inv-pos-'+crypto.randomUUID();
  const input={
   id:invoiceId,invoiceNumber:'TEMP-'+invoiceId,
   createdAt:'2026-12-13T00:00:00Z',date:'2026-12-13',
   workflowStatus:'design',status:'unpaid',
   isAccountingPosted:false,totalAmount:0,paidAmount:0,remainingAmount:0,
   items:[],notes:'initial'
  };
  const original=await service.push(workspace,{
   id:'create-invoice-'+crypto.randomUUID(),workspaceId:workspace,
   changes:[{entity:'invoices',id:invoiceId,expectedVersion:0,value:input}]
  });
  const invoiceRow=original.changes.find(c=>c.entity==='invoices'&&c.id===invoiceId);
  assert.ok(invoiceRow?.value);
  assert.equal(invoiceRow?.version,1);
  assert.match(String(invoiceRow.value.invoiceNumber),/^INV-[0-9]{8}$/);
  const snap=await service.bootstrap(workspace);
  a=new LocalSyncDb(workspace,'test-invoice-A-'+crypto.randomUUID());
  b=new LocalSyncDb(workspace,'test-invoice-B-'+crypto.randomUUID());
  await a.initializeAuthoritativeSnapshot(snap.records,snap.cursor);
  await b.initializeAuthoritativeSnapshot(snap.records,snap.cursor);
  const originalNumber=invoiceRow.value.invoiceNumber;
  const serverBefore=await pool.query(
    'SELECT count(*)::int AS n FROM invoice_claims WHERE workspace=$1',[workspace]);
  assert.equal(serverBefore.rows[0].n,1);
  const opA=operator(workspace,a),opB=operator(workspace,b);
  await opA.facade.queueRecordSave('invoices',invoiceId,{
   ...invoiceRow.value,notes:'Metadata edit on A'
  });
  await opB.facade.queueRecordSave('invoices',invoiceId,{
   ...invoiceRow.value,notes:'Different metadata edit on B'
  });
  const [cmdA]=await a.pending(),[cmdB]=await b.pending();
  assert.equal(cmdA.changes.length,1);
  assert.equal(cmdB.changes.length,1);
  assert.equal(cmdA.changes[0].entity,'invoices');
  assert.equal(cmdB.changes[0].entity,'invoices');
  assert.equal(cmdA.changes[0].id,invoiceId);
  assert.equal(cmdB.changes[0].id,invoiceId);
  assert.equal(cmdA.changes[0].expectedVersion,1);
  assert.equal(cmdB.changes[0].expectedVersion,1);
  assert.equal(cmdA.atomicInvoiceId,undefined);
  assert.equal(cmdB.atomicInvoiceId,undefined);
  const accepted=await service.push(workspace,cmdA);
  assert.equal(accepted.changes.find(c=>c.entity==='invoices')?.version,2);
  assert.deepEqual(await service.push(workspace,cmdA),accepted,
    'retrying the same edit never posts a second invoice');
  await assert.rejects(service.push(workspace,cmdB),/VERSION_CONFLICT/);
  await b.markError(cmdB.id,'conflict','VERSION_CONFLICT');
  const events=await service.pull(workspace,snap.cursor.sequence,10);
  assert.equal(events.length,1);
  await a.applyEvent(events[0]);await b.applyEvent(events[0]);
  assert.equal((await a.pending()).length,0);
  assert.equal((await b.pending()).length,1,
    'losing client B edit must remain locally durable for explicit review');
  assert.equal((await b.pending())[0].status,'conflict');
  assert.equal((await b.pending())[0].changes[0].value?.notes,'Different metadata edit on B');
  for(const local of [a,b]){
   const rows=await local.listVisible('invoices');
   assert.equal(rows.length,1);
   assert.equal(rows[0].id,invoiceId);
   assert.equal(rows[0].version,2);
   assert.equal(rows[0].value?.invoiceNumber,originalNumber);
   assert.equal(rows[0].value?.notes,'Metadata edit on A');
   assert.equal(rows[0].value?.isAccountingPosted,false);
   assert.equal(rows[0].value?.totalAmount,0);
  }
  const after=await service.bootstrap(workspace);
  const invoices=after.records.filter(r=>r.entity==='invoices');
  assert.equal(invoices.length,1);
  assert.equal(invoices[0].id,invoiceId);
  assert.equal(invoices[0].value?.invoiceNumber,originalNumber);
  assert.equal(invoices[0].version,2);
  assert.equal((await pool.query(
    'SELECT count(*)::int AS n FROM invoice_claims WHERE workspace=$1',
    [workspace])).rows[0].n,1,
    'an edit must NEVER allocate a second official invoice serial');
  assert.equal(after.records.filter(r=>[
   'journalEntries','vouchers','stockMovements','treasuries'
  ].includes(r.entity)).length,0,
    'a metadata edit cannot create a fictitious sale or receipt');
 }finally{
  if(a)await a.close().catch(()=>{});
  if(b)await b.close().catch(()=>{});
  await pool.end();
 }
});
