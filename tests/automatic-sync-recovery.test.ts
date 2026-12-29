import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {explainSyncFailure} from '../src/sync-next/syncFailureGuide';
import {classifyQueueSafety} from '../src/sync-next/queueSafety';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {SyncCoordinator} from '../src/sync-next/coordinator';

const context=readFileSync(new URL('../src/context/AccountingContext.tsx',import.meta.url),'utf8');

test('new customer and stock item have exactly one durable enqueue path each',()=>{
 const inventory=context.slice(context.indexOf('  const addInventoryItem = '),context.indexOf('  const commitCustomerPriceMirrors='));
 const party=context.slice(context.indexOf('  const addParty = '),context.indexOf('  const updateParty = '));
 const movement=context.slice(context.indexOf('  const addStockMovement = '),context.indexOf('  const addInventoryItem = '));
 assert.match(inventory,/crypto\.randomUUID\(\)/);
 assert.match(party,/crypto\.randomUUID\(\)/);
 assert.match(inventory,/await queueCatalogBundle\('inventory',changes\)/);
 assert.equal(inventory.split("await queueCatalogBundle('inventory',changes)").length-1,1);
 assert.match(party,/await repository\.put\('parties',newParty\.id,newParty/);
 assert.doesNotMatch(party,/pushToServerSync\('parties', newParty\)/);
 assert.doesNotMatch(inventory,/setDoc\(doc\(db/);
 assert.doesNotMatch(party,/setDoc\(doc\(db/);
 assert.doesNotMatch(movement,/setDoc\(doc\(db/);
});
test('React projections only update after durable catalog and party saves',()=>{
 const movement=context.slice(context.indexOf('  const addStockMovement = '),context.indexOf('  const addInventoryItem = '));
 const inventory=context.slice(context.indexOf('  const addInventoryItem = '),context.indexOf('  const commitCustomerPriceMirrors='));
 const party=context.slice(context.indexOf('  const addParty = '),context.indexOf('  const updateParty = '));
 const ordered=[
  [movement,"await pushDeltaToServer('stockMovements','upsert',next)","setStockMovements(prev=>"],
  [inventory,"await queueCatalogBundle('inventory',changes)","setInventory(prev=>"],
  [party,"await repository.put('parties',newParty.id,newParty","setParties(prev =>"]
 ] as const;
 for(const [section,awaited,visible] of ordered){
  const commitAt=section.indexOf(awaited),renderAt=section.indexOf(visible);
  assert.ok(commitAt>=0&&renderAt>commitAt,
    'durable local save must precede React projection: '+awaited);
  assert.equal(section.split(awaited).length-1,1);
 }
});
test('editing a customer or item does not queue identical changes twice',()=>{
 const item=context.slice(context.indexOf('  const updateInventoryItem='),context.indexOf('  const deleteInventoryItem='));
 const party=context.slice(context.indexOf('  const updateParty = '),context.indexOf('  // A party tombstone is ONE atomic'));
 assert.match(item,/await pushDeltaToServer\('inventory','upsert',merged\)/);
 assert.match(item,/await commitCustomerPriceMirrors\(\[merged\],mirrorItemPrices\(merged,parties\)\)/);
 assert.doesNotMatch(item,/pushToServerSync\('inventory'/);
 assert.match(party,/await savePartyProfile\(existing\.id,updated\)/);
 assert.match(party,/PARTY_BALANCE_REQUIRES_DOCUMENTED_FINANCIAL_POSTING/);
 assert.doesNotMatch(party,/pushToServerSync\(|setParties\(/);
 assert.doesNotMatch(item,/setDoc\(doc\(db/);
 assert.doesNotMatch(party,/setDoc\(doc\(db/);
});
test('temporary transport errors retry but accounting problems never auto post',()=>{
 const transient=explainSyncFailure('LOCAL_SYNC_HTTP_503','inventory');
 assert.equal(transient.kind,'automatic-retry');
 assert.equal(transient.safeToRetry,true);
 for(const reason of [
  'INVOICE_REVISION_BASELINE_NEEDS_RECONCILIATION',
  'DUPLICATE_INVOICE_JOURNAL_REJECTED',
  'BULK_PARTY_SNAPSHOT_REJECTED_USE_LEDGER_RECONCILIATION'
 ]){
  const diagnosis=explainSyncFailure(reason,'invoices');
  assert.equal(diagnosis.kind,'review-ledger',reason);
  assert.equal(diagnosis.safeToRetry,false);
 }
 const stale=explainSyncFailure('VERSION_CONFLICT','parties');
 assert.equal(stale.kind,'reopen-authoritative');
 assert.equal(stale.safeToRetry,false);
 const blocked=explainSyncFailure('PARTY_HAS_FINANCIAL_REFERENCES','parties');
 assert.equal(blocked.kind,'fix-input');
});
test('unknown financial rejections never silently retry or disappear',()=>{
 const unknown=explainSyncFailure('SOME_UNFAMILIAR_CODE','journalEntries');
 assert.equal(unknown.kind,'review-ledger');
 assert.equal(unknown.safeToRetry,false);
});

test('new stock item with opening quantity is queued atomically and auto-generated prefills are marked',()=>{
 const section=context.slice(context.indexOf('  const addInventoryItem = '),
   context.indexOf('  const commitCustomerPriceMirrors='));
 assert.match(section,/automaticallySuggested/);
 assert.match(section,/proposedAutoCode/);
 assert.match(section,/_serverAutoCode = true/);
 assert.match(section,/const changes:ProposedChange\[\]=\[/);
 assert.match(section,/entity:'inventory',id,value:newItem/);
 assert.match(section,/entity:'stockMovements' as const,id:openingMovement\.id/);
 assert.match(section,/entity:'parties' as const,id:value\.id/);
 assert.match(section,/await queueCatalogBundle\('inventory',changes\)/);
 assert.doesNotMatch(section,/addStockMovement\(|pushToServerSync\('inventory'/);
 assert.ok(section.indexOf("await queueCatalogBundle('inventory',changes)")<section.indexOf('setInventory(prev'));
 assert.ok(section.indexOf("await queueCatalogBundle('inventory',changes)")<section.indexOf('setStockMovements(prev'));
});
test('secondary-device rejected stock item cannot be deleted as an unprotected queue entry',()=>{
 const cmd={id:'rejected-stock',workspaceId:'w',createdAt:0,
  retryAt:0,attempts:1,status:'rejected',error:'ENTITY_SERIAL_ALREADY_USED',
  changes:[{entity:'inventory',id:'inv-1',expectedVersion:0,
   value:{id:'inv-1',code:'PRI-00002'}}]};
 const classification=classifyQueueSafety(cmd as any);
 assert.equal(classification.allowDiscard,false);
 assert.equal(classification.allowRenumber,false);
 assert.equal(classification.allowRetry,false);
});
test('reconnection resets only transient network retry delays, not rejected accounting actions',async()=>{
 const db=new LocalSyncDb('w-'+crypto.randomUUID());
 const cmd=await db.enqueue([{entity:'inventory',id:'inv-a',
  value:{id:'inv-a',code:'PRI-00002'}}]);
 await db.markError(cmd.id,'pending','LOCAL_SYNC_HTTP_503',Date.now()+600000);
 const blocked=await db.enqueue([{entity:'invoices',id:'inv-b',
  value:{id:'inv-b',invoiceNumber:'TEMP-x'}}]);
 await db.markError(blocked.id,'rejected','ENTITY_PERMISSION_DENIED');
 const coordinator=new SyncCoordinator(db as any,{} as any,'w');
 await (coordinator as any).releaseTransportBackoffAfterReconnect();
 const current=await db.pending();
 const network=current.find(x=>x.id===cmd.id)!;
 const denied=current.find(x=>x.id===blocked.id)!;
 assert.equal(network.status,'pending');
 assert.equal(network.retryAt,0);
 assert.equal(denied.status,'rejected');
 assert.equal(denied.error,'ENTITY_PERMISSION_DENIED');
 await db.close();
});
test('local revision enqueue does not trigger the hazardous unbootstrapped migration gate',()=>{
 const boot=readFileSync(new URL('../src/sync-next/boot.ts',import.meta.url),'utf8');
 assert.match(context,/await operations\.queuePostedInvoiceRevision\(/);
 const center=readFileSync(new URL('../src/business/centralBusinessOperations.ts',import.meta.url),'utf8');
 assert.match(center,/const command=await local\.enqueue\(\[/);
 assert.match(center,/this\.repository\.requestSync\(\)/);
 assert.doesNotMatch(context,/setItem\('lobnan_postgres_reconciliation_required'/);
 assert.match(boot,/confirmedCursor/);
 assert.match(boot,/localStorage\.removeItem\('lobnan_postgres_reconciliation_required'\)/);
});

test('after initial bootstrap, opening an already-initialized device uses event cursor, not a full database download',()=>{
 const boot=readFileSync(new URL('../src/sync-next/boot.ts',import.meta.url),'utf8');
 assert.match(boot,/if\(status==='empty'\|\|accountRefresh\)/);
 assert.equal(boot.split('await remote.fetchAuthoritativeBootstrap()').length-1,1,
  'Only a new partition or a changed authorization scope may request the full PostgreSQL snapshot');
 assert.doesNotMatch(boot,/await local\.refreshAuthoritativeSnapshot\(/);
 assert.match(boot,/await coordinator\.start\(\)/);
 const coordinator=readFileSync(new URL('../src/sync-next/coordinator.ts',import.meta.url),'utf8');
 assert.match(coordinator,/let cursor = await this\.local\.cursor\(\)/);
 assert.match(coordinator,/await this\.local\.applyEvents\(group,!supportsBatch\)/);
});
test('a desktop cashier active draft survives reload and preserves its invoice rows',()=>{
 const pos=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
 assert.match(pos,/activeDraftStorage\.getItem\(POS_FULL_DRAFT_KEY\)/);
 const checkpoint=readFileSync(new URL('../src/services/localActiveDrafts.ts',import.meta.url),'utf8');
 const startup=readFileSync(new URL('../src/main.tsx',import.meta.url),'utf8');
 assert.match(checkpoint,/durableWriteTransaction\(db,STORE\)/);
 assert.ok(startup.indexOf('await initializeActiveDrafts()')<startup.indexOf('createRoot(document'));
 assert.match(pos,/getInitialPosDraft\(currentUser\?\.id\)/);
 assert.match(pos,/if\(savedPosDraft\.tableLines\?\.length\)return savedPosDraft\.tableLines/);
 assert.doesNotMatch(pos,/Automatically hold or reset uncommitted cart when unmounting/);
 assert.doesNotMatch(pos,/\/\/ عند فتح شاشة الكاشير دائماً تكون كأنها فاتورة جديدة/);
 assert.ok(pos.includes('draft.editingInvoiceId && (!draft.editingSignature'));
 assert.ok(pos.includes('setEditingPosInvoiceId(restoringEdit.current)'));
});
test('pending PostgreSQL outbox survives device shutdown and restarts with same immutable operation id',async()=>{
 const workspace='persist-'+crypto.randomUUID();
 const dbName='test-durable-'+crypto.randomUUID();
 const first=new LocalSyncDb(workspace,dbName);
 const original=await first.enqueue([{
   entity:'inventory',id:'PRI-PERSIST',
   value:{id:'PRI-PERSIST',name:'Local offline stock item',stockQuantity:1}
 }]);
 await first.close();
 const reopened=new LocalSyncDb(workspace,dbName);
 const found=(await reopened.pending()).find(cmd=>cmd.id===original.id);
 assert.equal(found?.id,original.id);
 assert.equal(found?.status,'pending');
 assert.equal((found?.changes[0] as any)?.value?.name,'Local offline stock item');
 await reopened.close();
});

test('manual sync retries an unexpired transport backoff using the exact original command, not a new invoice',async()=>{
  const workspace='retry-now-'+crypto.randomUUID();
  const db=new LocalSyncDb(workspace,'manual-backoff-'+crypto.randomUUID());
  const original=await db.enqueue([{entity:'invoices',id:'inv-pos-manual-retry',
    value:{id:'inv-pos-manual-retry',invoiceNumber:'TEMP-inv-pos-manual-retry',totalAmount:1495}}]);
  await db.markError(original.id,'pending','LOCAL_SYNC_HTTP_503',Date.now()+300000);
  const before=(await db.pending())[0];
  const received:string[]=[];
  const coordinator=new SyncCoordinator(db,{
    push:async(cmd:any)=>{
      received.push(cmd.id);
      return {commandId:cmd.id,changes:cmd.changes.map((c:any)=>({
        ...c,version:1,
        value:c.entity==='invoices'?{...c.value,invoiceNumber:'INV-0502'}:c.value
      }))};
    },
    pull:async()=>[],
    watchLatest:()=>()=>{}
  } as any,workspace);
  try{
    await coordinator.start();
    await coordinator.waitUntilIdle();
    assert.equal(received.length,0,'Automatic poll must respect the transport backoff');
    assert.equal((await db.pending())[0].id,original.id);
    const success=await coordinator.syncNow(10_000);
    assert.equal(success.pending,0);
    assert.equal(success.conflict,0);
    assert.deepEqual(received,[original.id],'Retry must reuse the original server idempotency key');
    const visible=await db.listVisible('invoices');
    assert.equal((visible[0].value as any)?.invoiceNumber,'INV-0502');
    assert.equal((await db.pending()).length,0);
    assert.equal(before.attempts,1);
  }finally{
    coordinator.stop();
    await db.close();
  }
});
test('manual sync never turns a rejected accounting command into a pending write',async()=>{
  const workspace='rejected-'+crypto.randomUUID();
  const db=new LocalSyncDb(workspace,'manual-rejected-'+crypto.randomUUID());
  const original=await db.enqueue([{entity:'journalEntries',id:'journal-1',
    value:{id:'journal-1',lines:[{accountCode:'4101',debit:100,credit:0},
      {accountCode:'1201',debit:0,credit:100}]}}]);
  await db.markError(original.id,'rejected','UNBALANCED_JOURNAL',Date.now()+300000);
  let pushCount=0;
  const coordinator=new SyncCoordinator(db,{
    push:async()=>{pushCount++;throw Error('No retry permitted')},
    pull:async()=>[],
    watchLatest:()=>()=>{}
  } as any,workspace);
  try{
    await coordinator.start();
    await assert.rejects(()=>coordinator.syncNow(10_000),/SYNC_INCOMPLETE/);
    const cmd=(await db.pending())[0];
    assert.equal(cmd.id,original.id);
    assert.equal(cmd.status,'rejected');
    assert.equal(pushCount,0);
  }finally{
    coordinator.stop();
    await db.close();
  }
});
