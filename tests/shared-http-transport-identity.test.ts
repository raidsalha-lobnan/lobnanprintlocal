import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('only one HTTP sync transport and one accounting operations center exist',()=>{
  const runtime=read('src/data/dataRuntime.ts');
  const boot=read('src/sync-next/boot.ts');
  const context=read('src/context/AccountingContext.tsx');
  assert.equal((runtime.match(/new LocalHttpSyncTransport\(/g)||[]).length,1);
  assert.equal((runtime.match(/new CentralBusinessOperations\(/g)||[]).length,1);
  assert.match(boot,/return \{repository,commandBus,operations,coordinator,local,remote,stop:/);
  assert.equal((context.match(/new LocalHttpSyncTransport\(/g)||[]).length,0);
  assert.doesNotMatch(context,/getLocalSyncConfig\(\)/);
  assert.match(context,/operationsRef\.current = layer\.operations/);
  assert.match(context,/operationsRef\.current = null/);
  // Current production also retains a reference to THE SAME runtime transport,
  // never another instance, so older nonfinancial clients remain compatible.
  assert.match(context,/remoteTransportRef\.current = layer\.remote/);
  assert.match(context,/remoteTransportRef\.current = null/);
});

test('original cleanup, voucher posting and receipt amendment all use shared operations',()=>{
  const context=read('src/context/AccountingContext.tsx');
  const cleanup=context.slice(context.indexOf('const originalCleanupRunningRef'),
    context.indexOf('const removeInvoiceItemAttachment'));
  const post=context.slice(context.indexOf('const postSettlementVoucherAtomic'),
    context.indexOf('const createReceiptVoucherAtomic'));
  const amend=context.slice(context.indexOf('const amendReceiptVoucher'),
    context.indexOf('const deletePaymentVoucher'));
  assert.ok(cleanup.length>100&&post.length>100&&amend.length>100,
    'all three workflows must be present and addressable');
  assert.match(cleanup,/const operations=operationsRef\.current/);
  assert.match(cleanup,/resolve:keys=>operations\.fetchAuthoritativeAttachmentReferences\(keys\)/);
  assert.match(post,/const operations=operationsRef\.current/);
  assert.match(post,/receipt=await operations\.postVoucherAtomic\(\{/);
  assert.match(post,/workspaceId:operations\.workspaceId/);
  assert.match(amend,/const operations=operationsRef\.current/);
  assert.match(amend,/receipt=await operations\.amendReceiptAtomic\(/);
  assert.doesNotMatch(context,/new LocalHttpSyncTransport\(/);
  assert.doesNotMatch(context,/receipt=await remote\.push\(\{/);
  assert.doesNotMatch(context,/const receipt=await transport\.push\(command\)/);
});

test('shared coordinator and validated financial receipts remain authoritative',()=>{
  const runtime=read('src/data/dataRuntime.ts');
  const boot=read('src/sync-next/boot.ts');
  const context=read('src/context/AccountingContext.tsx');
  const operations=read('src/business/centralBusinessOperations.ts');
  assert.match(runtime,/new SyncCoordinator\(local,remote,workspaceId\)/);
  assert.match(runtime,/new UnifiedRepository\(local,coordinator\)/);
  assert.match(boot,/await coordinator\.start\(\)/);
  assert.match(context,/cleanServerAcknowledgedOriginals\(/);
  assert.match(context,/postSettlementVoucherAtomic/);
  assert.match(operations,/fetchReceiptAmendmentContext\(/);
  assert.match(operations,/buildReceiptAmendment\(/);
  assert.match(operations,/return this\.remote\.push\(command\)/);
  assert.match(operations,/return this\.repository\.commit\(changes,commandId,atomicInvoiceId,expectedValues\)/);
  assert.doesNotMatch(context,/buildReceiptAmendment\(/);
});
