import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isLegacyInvoiceDelete,planExactReceiptReplay} from '../src/sync-next/safeQueueRecovery';
import type {SyncCommand,StoredRecord} from '../src/sync-next/types';
const deletion:SyncCommand={id:'old-delete',workspaceId:'w',actorId:'admin',status:'rejected',createdAt:1,attempts:1,retryAt:0,error:'ENTITY_PERMISSION_DENIED',changes:[{entity:'invoices',id:'inv',expectedVersion:2,value:null}]};
test('only original authenticated actor and exact rejected single invoice tombstone can recover',()=>{
 assert.ok(isLegacyInvoiceDelete(deletion,'admin'));
 assert.ok(!isLegacyInvoiceDelete(deletion,'another'));
 assert.ok(!isLegacyInvoiceDelete({...deletion,actorId:undefined},'admin'));
 assert.ok(!isLegacyInvoiceDelete({...deletion,changes:[...deletion.changes,{entity:'inventory',id:'i',expectedVersion:1,value:{id:'i'}}]},'admin'));
 assert.ok(!isLegacyInvoiceDelete({...deletion,error:'LEGACY_DELETE_RECOVERY_REVIEW: VERSION_CONFLICT'},'admin'));
});
const cmd:SyncCommand={...deletion,status:'pending',error:'FAILED TO FETCH',changes:[{entity:'vouchers',id:'v',expectedVersion:3,value:{id:'v',amount:120,notes:'a'}}]};
const row:StoredRecord={entity:'vouchers',id:'v',key:'vouchers\u001fv',version:3,value:{notes:'a',amount:120,id:'v'}};
test('no-op voucher cleanup requires exact content and version, original actor and no dependency',()=>{
 assert.deepEqual(planExactReceiptReplay(cmd,[row],'admin',false),[row]);
 assert.equal(planExactReceiptReplay(cmd,[{...row,version:4}],'admin',false),null);
 assert.equal(planExactReceiptReplay(cmd,[{...row,value:{...row.value,amount:121}}],'admin',false),null);
 assert.equal(planExactReceiptReplay(cmd,[row],'another',false),null);
 assert.equal(planExactReceiptReplay(cmd,[row],'admin',true),null);
 assert.equal(planExactReceiptReplay(cmd,[],'admin',false),null);
});
