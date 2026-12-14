import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {UnifiedRepository} from '../src/sync-next/repository';
import {CentralBusinessOperations} from '../src/business/centralBusinessOperations';
import {BusinessCommandBus} from '../src/business/businessCommandBus';
import {recordKey,type StoredRecord,type ServerEvent} from '../src/sync-next/types';
import type {SyncCoordinator} from '../src/sync-next/coordinator';

const cursor={seconds:0,nanoseconds:0,eventId:'snapshot',sequence:1};

test('phase 5: offline ticket survives restart, both devices converge by one versioned event, and transfer is delta-sized',async()=>{
 const workspace='phase5-traffic-'+crypto.randomUUID(),
   nameA='phase5-device-A-'+crypto.randomUUID(),
   nameB='phase5-device-B-'+crypto.randomUUID();
 const baseline:StoredRecord[]=[];
 for(let i=0;i<150;i++){
   const id='sku-'+String(i).padStart(4,'0');
   baseline.push({
     key:recordKey('inventory',id),entity:'inventory',id,version:3,
     value:{id,code:'SKU'+i,name:'Old item '+i,
       stockQuantity:10,notes:'x'.repeat(1200)}
   });
 }
 const invoiceId='inv-pos-existing',originalInvoice={
   id:invoiceId,invoiceNumber:'INV-00000091',
   date:'2026-12-13',customerId:'c1',customerName:'Buyer',
   totalAmount:450,paidAmount:0,remainingAmount:450,
   isAccountingPosted:true,postedAt:'2026-12-13T00:00:00Z',
   workflowStatus:'print_internal',status:'unpaid',
   items:[{itemId:'sku-0000',quantity:1,unitPrice:450,total:450}]
 };
 baseline.push({key:recordKey('invoices',invoiceId),entity:'invoices',
   id:invoiceId,version:9,value:originalInvoice});
 const fullBytes=Buffer.byteLength(JSON.stringify(baseline),'utf8');
 let deviceA=new LocalSyncDb(workspace,nameA),deviceB=new LocalSyncDb(workspace,nameB);
 try{
   await deviceA.initializeAuthoritativeSnapshot(baseline,cursor);
   await deviceB.initializeAuthoritativeSnapshot(baseline,cursor);
   let requested=0;
   const repo=new UnifiedRepository(deviceA,{
     requestSync:()=>{requested++;}
   } as unknown as SyncCoordinator);
   const facade=new CentralBusinessOperations(workspace,{
     push:async()=>{throw Error('OFFLINE_NO_NETWORK')},
     fetchRecordsById:async()=>{throw Error('NO_READ_NEEDED')},
     fetchReceiptAmendmentContext:async()=>{throw Error('NO_READ_NEEDED')}
   } as any,new BusinessCommandBus(repo,()=>true),repo);
   const order={id:'job-00000000-0000-4000-8000-000000000001',
     orderNumber:'TEMP-JOB-job-00000000-0000-4000-8000-000000000001',
     customerId:'c1',customerName:'Buyer',
     items:[{itemId:'sku-0000',itemName:'Paper order'}],
     createdAt:'2026-12-13',totalPrice:0,depositPaid:0,
     remainingBalance:0,unitCost:0,status:'design'
   } as any;
   await facade.queueStandalonePrintOrder(order);
   assert.equal(requested,1,'one notification to the existing sync coordinator');
   let commands=await deviceA.pending();
   assert.equal(commands.length,1);
   const originalId=commands[0].id;
   const deltaBytes=Buffer.byteLength(JSON.stringify(commands[0]),'utf8');
   assert.ok(deltaBytes*20<fullBytes,
     'an individual workshop job must never upload a full 150-item database');
   console.info('PHASE5_SYNTHETIC_NETWORK_PAYLOAD_BYTES',JSON.stringify({
     entireSnapshot:fullBytes,oneWorkshopCommand:deltaBytes,
     deltaToSnapshotRatio:Math.round(deltaBytes/fullBytes*10000)/10000
   }));
   assert.equal(commands[0].changes[0].value?.orderNumber,
     order.orderNumber,'offline record keeps the original temporary number');
   assert.deepEqual(commands[0].changes.map(x=>x.entity),['printOrders']);
   await deviceA.close();
   deviceA=new LocalSyncDb(workspace,nameA);
   commands=await deviceA.pending();
   assert.equal(commands.length,1);
   assert.equal(commands[0].id,originalId,'power loss preserves identical immutable command ID');
   const event:ServerEvent={
     commandId:originalId,
     cursor:{seconds:0,nanoseconds:0,eventId:originalId,sequence:2},
     changes:[{entity:'printOrders',id:order.id,value:{
       ...order,orderNumber:'JOB-2026-0452',
       tempOrderNumber:order.orderNumber,isOfficial:true
     },version:1}]
   };
   await deviceA.applyEvent(event);
   await deviceB.applyEvent(event);
   await deviceB.applyEvent(event);
   assert.equal((await deviceA.pending()).length,0,'server-proven ACK retires only the original command');
   assert.equal((await deviceB.listVisible('printOrders')).length,1);
   assert.equal((await deviceA.listVisible('printOrders')).length,1);
   assert.equal((await deviceA.listVisible('printOrders'))[0].value?.orderNumber,
     'JOB-2026-0452','server ACK replaces only temporary job number');
   assert.equal((await deviceB.listVisible('printOrders'))[0].value?.orderNumber,
     'JOB-2026-0452');
   assert.deepEqual(
     (await deviceB.listVisibleGrouped(['invoices','printOrders'])).printOrders,
     (await deviceA.listVisibleGrouped(['invoices','printOrders'])).printOrders
   );
   for(const local of [deviceA,deviceB]){
     const invoice=(await local.listVisible('invoices'))[0];
     assert.equal(invoice.id,invoiceId);
     assert.equal(invoice.version,9);
     assert.equal(invoice.value?.invoiceNumber,'INV-00000091');
     assert.equal(invoice.value?.totalAmount,450);
     assert.equal((await local.listVisible('vouchers')).length,0);
     assert.equal((await local.listVisible('journalEntries')).length,0);
     assert.equal((await local.listVisible('stockMovements')).length,0);
   }
 }finally{
   await deviceA.close().catch(()=>{});
   await deviceB.close().catch(()=>{});
 }
});
