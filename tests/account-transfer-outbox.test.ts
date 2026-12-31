import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {enqueueAccountTransfer,listAccountTransfers,migrateLegacyTransfer,legacyTransferKey,claimAccountTransfer,finishAccountTransfer,drainAccountTransfers,retryAccountTransfer,recoverCashSupplierReviews,dismissConfirmedTransfer,verifiedTransferReceipt,classifyTransferFailure,type TransferRequest} from '../src/services/accountTransferOutbox';
import type {DebtClearingRecord} from '../src/types';
const actor=()=>crypto.randomUUID();
const input=(amount=2353)=>({requestId:crypto.randomUUID(),date:'2026-12-31',source:{type:'customer' as const,id:'customer'},target:{type:'supplier' as const,id:'supplier'},amount,balanceSide:'debit' as const,reason:'تسوية',notes:''});
const receipt=(r:ReturnType<typeof input>)=>({commandId:'account-transfer-'+r.requestId,record:{id:'clr-transfer-'+r.requestId,journalEntryId:'entry-clr-transfer-'+r.requestId,clearingNumber:'CLR-00000001',transferVersion:2,date:r.date,sourceId:r.source.id,sourceType:r.source.type,targetId:r.target.id,targetType:r.target.type,balanceSide:r.balanceSide,amount:r.amount} as DebtClearingRecord});
test('lost reply retries the exact persisted JSON; server applies each separate intent once',async()=>{
 const a=actor(),r=input(),other=input(25),committed=new Map<string,DebtClearingRecord>();let balance=2378,networkCalls=0;
 await enqueueAccountTransfer(a,r,'pdf');
 assert.equal((await enqueueAccountTransfer(a,{...r,requestId:crypto.randomUUID()},'save')).request.requestId,r.requestId);
 await enqueueAccountTransfer(a,other,'save');
 assert.equal((await listAccountTransfers(a)).length,2);
 const send=async(job:Awaited<ReturnType<typeof enqueueAccountTransfer>>)=>{
  networkCalls++;const p=job.request as ReturnType<typeof input>;
  if(!committed.has(p.requestId)){balance-=p.amount;committed.set(p.requestId,receipt(p).record);}
  if(networkCalls===1)return {state:'retry' as const,error:'LOCAL_SYNC_HTTP_TIMEOUT'};
  return {state:'confirmed' as const,record:committed.get(p.requestId)!};
 };
 await drainAccountTransfers(a,{canSend:()=>false,send});assert.equal(networkCalls,0);
 await drainAccountTransfers(a,{canSend:()=>true,send});assert.equal(balance,25);
 assert.deepEqual((await listAccountTransfers(a)).map(x=>x.state),['retry','queued']);
 await retryAccountTransfer(a,r.requestId);
 await drainAccountTransfers(a,{canSend:()=>true,send});
 const jobs=await listAccountTransfers(a);assert.equal(balance,0);assert.equal(committed.size,2);assert.equal(networkCalls,3);
 assert.equal(jobs.find(x=>x.request.requestId===r.requestId)?.action,'pdf');
 assert.ok(jobs.every(x=>x.state==='confirmed'));
 await dismissConfirmedTransfer(a,r.requestId);assert.equal((await listAccountTransfers(a)).find(x=>x.request.requestId===r.requestId)?.dismissed,true);
 await drainAccountTransfers(a,{canSend:()=>true,send});assert.equal(networkCalls,3);
});
test('legacy migration preserves the exact ID and removes old key only after successful durable write',async()=>{
 const a=actor(),r=input(),key=legacyTransferKey(a),m=new Map([[key,JSON.stringify(r)]]);
 const storage={getItem:(k:string)=>m.get(k)??null,removeItem:(k:string)=>{m.delete(k);}};
 await Promise.all([migrateLegacyTransfer(a,storage),migrateLegacyTransfer(a,storage)]);
 assert.equal(m.has(key),false);assert.deepEqual((await listAccountTransfers(a)).map(x=>x.request),[r]);
 m.set(key,'broken');await assert.rejects(migrateLegacyTransfer(a,storage),/UNREADABLE/);assert.equal(m.get(key),'broken');
 m.set(key,JSON.stringify({...r,amount:1}));await assert.rejects(migrateLegacyTransfer(a,storage),/ID_REUSED/);assert.equal(m.has(key),true);
 assert.equal((await listAccountTransfers(actor())).length,0);
});
test('exclusive claim across windows; stale completion cannot overwrite a reclaimed lease',async()=>{
 const a=actor(),r=input();await enqueueAccountTransfer(a,r,'save');
 const results=await Promise.all([claimAccountTransfer(a,100),claimAccountTransfer(a,100)]);
 const original=results.find(Boolean)!;assert.equal(results.filter(Boolean).length,1);
 const fresh=await claimAccountTransfer(a,120101);assert.ok(fresh);assert.equal(fresh.request.requestId,r.requestId);
 assert.equal(await finishAccountTransfer(original,{state:'retry',error:'old'}),false);
 assert.equal(await finishAccountTransfer(fresh,{state:'confirmed',record:receipt(r).record}),true);
 assert.equal((await listAccountTransfers(a))[0].state,'confirmed');
});
test('permission review does not block another operation and would not overwrite an earlier request',async()=>{
 const a=actor(),r=input(),other=input(25);await enqueueAccountTransfer(a,r,'save');await enqueueAccountTransfer(a,other,'save');
 await drainAccountTransfers(a,{canSend:()=>true,send:async job=>job.request.requestId===r.requestId?classifyTransferFailure(403,'ACCOUNT_TRANSFER_PERMISSION_DENIED'):{state:'confirmed',record:receipt(other).record}});
 const rows=await listAccountTransfers(a);assert.equal(rows.find(x=>x.request.requestId===r.requestId)?.state,'review');assert.equal(rows.find(x=>x.request.requestId===other.requestId)?.state,'confirmed');
 assert.equal(classifyTransferFailure(404,'NOT_FOUND').state,'retry');assert.equal(classifyTransferFailure(401,'UNAUTHORIZED').state,'retry');assert.equal(classifyTransferFailure(503,'DB_DOWN').state,'retry');
 const edit={...input(),replacesId:'original'};await enqueueAccountTransfer(a,edit,'save');
 const reverse:TransferRequest={requestId:crypto.randomUUID(),date:r.date,reversesId:'original',reason:'cancel',notes:''};
 await assert.rejects(enqueueAccountTransfer(a,reverse,'save'),/ORIGINAL_ALREADY_QUEUED/);
});
test('mismatched receipt stays pending instead of reporting a confirmed clearing',async()=>{
 const a=actor(),r=input();await enqueueAccountTransfer(a,r,'print');
 const reply=receipt(r);assert.ok(verifiedTransferReceipt(r,reply));
 assert.equal(verifiedTransferReceipt(r,{...reply,record:{...reply.record,amount:1}}),undefined);
 assert.equal(verifiedTransferReceipt(r,{...reply,record:{...reply.record,targetId:'wrong'}}),undefined);
 await drainAccountTransfers(a,{canSend:()=>true,send:async()=>({state:'confirmed',record:{...reply.record,amount:1}})});
 assert.equal((await listAccountTransfers(a))[0].state,'retry');
});


test('previous cash supplier review never blocks a fresh clearing and reopens only after server upgrade',async()=>{
 const a=actor(),r={...input(),target:{type:'supplier' as const,id:'pt-cash-supplier'}},other=input(25);
 const genuineCustomer={...input(5),source:{type:'customer' as const,id:'pt-cust-1'}};
 const unrelated=input(12);
 await enqueueAccountTransfer(a,r,'pdf');
 const send=async(job:Awaited<ReturnType<typeof enqueueAccountTransfer>>)=>job.request.requestId===other.requestId
  ?{state:'confirmed' as const,record:receipt(other).record}
  :classifyTransferFailure(422,job.request.requestId===unrelated.requestId?'ACCOUNT_TRANSFER_INVALID_BALANCE':'CASH_CUSTOMER_IMMUTABLE');
 await drainAccountTransfers(a,{canSend:()=>true,send});
 const old=(await listAccountTransfers(a))[0];assert.equal(old.state,'review');
 // New form supplies a different intent. Neither its creation nor posting
 // waits for the earlier review to complete.
 await enqueueAccountTransfer(a,other,'save');
 await enqueueAccountTransfer(a,genuineCustomer,'save');
 await enqueueAccountTransfer(a,unrelated,'save');
 await drainAccountTransfers(a,{canSend:()=>true,send});
 assert.equal((await listAccountTransfers(a)).find(x=>x.request.requestId===other.requestId)?.state,'confirmed');
 assert.equal(await recoverCashSupplierReviews(a,false),0);
 assert.equal(await recoverCashSupplierReviews(actor(),true),0);
 assert.equal(await recoverCashSupplierReviews(a,true),1);
 const reopened=(await listAccountTransfers(a)).find(x=>x.request.requestId===r.requestId)!;
 assert.deepEqual(reopened.request,r);assert.equal(reopened.action,'pdf');assert.equal(reopened.state,'queued');
 assert.equal(await recoverCashSupplierReviews(a,true),0);
 await drainAccountTransfers(a,{canSend:()=>true,send});
 assert.equal(await recoverCashSupplierReviews(a,true),0); // if still rejected, never loop
 await retryAccountTransfer(a,r.requestId);
 await drainAccountTransfers(a,{canSend:()=>true,send:async()=>({state:'confirmed',record:receipt(r).record})});
 const jobs=await listAccountTransfers(a);
 assert.equal(jobs.find(x=>x.request.requestId===r.requestId)?.state,'confirmed');
 assert.equal(jobs.find(x=>x.request.requestId===genuineCustomer.requestId)?.state,'review');
 assert.equal(jobs.find(x=>x.request.requestId===unrelated.requestId)?.state,'review');
});
