import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('only the canonical runtime creates an HTTP sync transport for this application',()=>{
  const runtime=read('src/data/dataRuntime.ts');
  const boot=read('src/sync-next/boot.ts');
  const context=read('src/context/AccountingContext.tsx');
  assert.equal((runtime.match(/new LocalHttpSyncTransport\(/g)||[]).length,1);
  assert.match(boot,/return \{repository,commandBus,coordinator,local,remote,stop:/);
  assert.equal((context.match(/new LocalHttpSyncTransport\(/g)||[]).length,0);
  assert.doesNotMatch(context,/getLocalSyncConfig\(\)/);
  assert.match(context,/remoteTransportRef\.current = layer\.remote/);
  assert.match(context,/remoteTransportRef\.current = null/);
});

test('attachment cleanup, voucher posting and receipt amendment share one runtime',()=>{
 const context=read('src/context/AccountingContext.tsx');
 assert.equal((context.match(/const (?:remote|transport)=remoteTransportRef\.current;/g)||[]).length,3);
 assert.match(context,/if\(!remote\)return; \/\/ No canonical runtime: keep originals locally\./);
 assert.match(context,/if\(!remote\)throw Error\('CENTRAL_SYNC_TRANSPORT_NOT_INITIALIZED'\)/);
 assert.match(context,/if\(!transport\)throw Error\('CENTRAL_SYNC_TRANSPORT_NOT_INITIALIZED'\)/);
 assert.match(context,/resolve:keys=>remote\.fetchRecordsById\(keys\)/);
 assert.match(context,/const receipt=await transport\.push\(command\)/);
 assert.match(context,/const receipt=await remote\.push\(command\)/);
 assert.match(context,/id:commandId,workspaceId:remote\.workspaceId/);
 assert.match(read('src/sync-next/httpTransport.ts'),/readonly workspaceId:string/);
});

test('financial persistence remains in the existing canonical outbox/receipt code',()=>{
 const runtime=read('src/data/dataRuntime.ts');
 const boot=read('src/sync-next/boot.ts');
 const context=read('src/context/AccountingContext.tsx');
 assert.match(runtime,/new SyncCoordinator\(local,remote,workspaceId\)/);
 assert.match(runtime,/new UnifiedRepository\(local,coordinator\)/);
 assert.match(boot,/await coordinator\.start\(\)/);
 assert.match(context,/cleanServerAcknowledgedOriginals\(/);
 assert.match(context,/fetchReceiptAmendmentContext\(/);
 assert.match(context,/buildReceiptAmendment\(/);
 assert.match(context,/postSettlementVoucherAtomic/);
});
