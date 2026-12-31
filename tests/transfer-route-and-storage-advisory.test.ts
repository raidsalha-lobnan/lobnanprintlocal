import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('browser persistence advisory only warns on close with unresolved sync work',()=>{
 const s=read('src/components/OfflineIndicator.tsx');
 assert.match(s,/storageHealth\?\.persistent!==false/);
 assert.match(s,/pendingSyncCount<=0/);
 assert.match(s,/addEventListener\('beforeunload',warn\)/);
 assert.doesNotMatch(s,/storageLow\|\|storageHealth\.persistent===false/);
});
test('transfer route missing keeps immutable recovery request and identifies server update requirement',()=>{
 const s=read('src/services/accountTransferOutbox.ts');
 assert.match(s,/code==='NOT_FOUND'&&status===404/);
 assert.match(s,/ACCOUNT_TRANSFER_ROUTE_UNAVAILABLE/);
 assert.match(s,/تحقق من تحديث السيرفر/);
 assert.match(s,/await enqueueAccountTransfer\(actor,request,'save',true\)/);
 assert.ok(s.indexOf('storage.removeItem(key)')>s.indexOf("await enqueueAccountTransfer(actor,request,'save',true)"));
 assert.match(s,/body:JSON.stringify\(job.request\)/);
 assert.match(s,/verifiedTransferReceipt\(job.request,value\)/);
});
