import test from 'node:test';
import assert from 'node:assert/strict';
import type {Invoice} from '../src/types';
import type {StoredRecord} from '../src/sync-next/types';
import {cleanServerAcknowledgedOriginals,planOriginalCleanup,isOriginalReferenceAcknowledged}
 from '../src/services/attachmentLocalAckCleanup';

const fileId='gd3_fileABCDEFGHIJKLM123456';
function invoice(driveFileId=fileId):Invoice{
 return {id:'inv-123',items:[{attachments:[{
  id:'att-original-123',name:'artwork.psd',size:126,
  type:'application/octet-stream',storageType:'drive',driveFileId
 }]}]} as unknown as Invoice;
}
function remoteRecord(cloudId=fileId):StoredRecord{
 return {
  key:'invoices\u001finv-123',entity:'invoices',id:'inv-123',version:2,
  value:invoice(cloudId) as unknown as StoredRecord['value']
 };
}
test('only direct Drive originals are eligible for ack cleanup',()=>{
 const inv=invoice();
 assert.deepEqual(planOriginalCleanup([inv]),[{entity:'invoices',docId:inv.id,
  attachmentId:'att-original-123',driveFileId:fileId}]);
 assert.equal(planOriginalCleanup([invoice('att_legacy-encrypted')]).length,0);
});
test('remote PostgreSQL exact acknowledgement permits removing only the ephemeral original',async()=>{
 const files=new Set(['att-original-123']);
 const deleted:string[]=[];
 const count=await cleanServerAcknowledgedOriginals({
  invoices:[invoice()],
  resolve:async ids=>{
   assert.equal(ids[0].id,'inv-123');
   return [remoteRecord()];
  },
  localExists:async id=>files.has(id),
  removeLocal:async id=>{files.delete(id);deleted.push(id);return true;}
 });
 assert.equal(count,1);
 assert.deepEqual(deleted,['att-original-123']);
});
test('no deletion when remote unavailable, unsynced, or mismatching',async()=>{
 let calls=0;
 const params={
  invoices:[invoice()],
  localExists:async()=>true,
  removeLocal:async()=>{calls++;return true;}
 };
 await assert.rejects(cleanServerAcknowledgedOriginals({...params,
  resolve:async()=>{throw Error('offline');}}));
 assert.equal(await cleanServerAcknowledgedOriginals({...params,
  resolve:async()=>[remoteRecord('gd3_other123456789012')] }),0);
 assert.equal(await cleanServerAcknowledgedOriginals({...params,
  resolve:async()=>[] }),0);
 assert.equal(calls,0);
});
test('local premature reference is not proof; old or incomplete metadata is rejected',()=>{
 const candidate=planOriginalCleanup([invoice()])[0];
 assert.equal(isOriginalReferenceAcknowledged(
  {...remoteRecord(),version:0},candidate),false);
 const old=remoteRecord();
 ((old.value as unknown as Invoice).items[0].attachments![0] as any).localBlobId='other';
 assert.equal(isOriginalReferenceAcknowledged(old,candidate),false);
});
