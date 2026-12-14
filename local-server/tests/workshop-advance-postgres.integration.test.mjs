import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';

const url=process.env.TEST_DATABASE_URL;
const rec=(entity,id,value,expectedVersion=0)=>({entity,id,value,expectedVersion});
const find=(rows,entity,id)=>rows.find(x=>x.entity===entity&&x.id===id);

test('REAL PostgreSQL: tagged cash advance proves the standalone workshop identity and posts one standard receipt only',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='ci-workshop-advance-'+crypto.randomUUID();
  const service=new SyncService(pool);
  const push=(id,changes)=>service.push(workspace,{id,workspaceId:workspace,changes});
  const jobId='job-standalone-ci-'+crypto.randomUUID();
  const order={id:jobId,orderNumber:'JOB-2026-9001',createdAt:'2026-12-13',
   customerId:'party-ci',customerName:'Customer',status:'design',
   items:[{itemId:'paper-ci',itemName:'Poster'}],
   unitCost:0,totalPrice:0,depositPaid:0,remainingBalance:0};
  await push('seed-workshop-accounts',[
   rec('parties','party-ci',{id:'party-ci',name:'Customer',
     type:'customer',code:'CUST-0099',balance:0,openingBalance:0}),
   rec('treasuries','treasury-cash-main',{id:'treasury-cash-main',accountCode:'CASH-1101',
     name:'Main cash',type:'cash_box',isDefault:true,status:'active',
     currency:'ILS',balance:0,currencyBalances:{ILS:0},transactions:[]}),
   rec('accounts','a1101',{id:'a1101',code:'1101',type:'asset',name:'Cash',balance:0}),
   rec('accounts','a1201',{id:'a1201',code:'1201',type:'asset',name:'Customer AR',balance:0}),
   rec('printOrders',jobId,order)
  ]);
  const storedOrder=find((await service.bootstrap(workspace)).records,'printOrders',jobId);
  assert.ok(storedOrder);
  const voucherId='vch-workshop-ci-'+crypto.randomUUID();
  const tagged={id:voucherId,voucherNumber:'AUTO-RECEIPT',
   type:'receipt',date:'2026-12-13',partyType:'customer',
   partyId:'party-ci',partyName:'Customer',accountCode:'1201',
   paymentMethod:'cash',treasuryAccountCode:'CASH-1101',
   currency:'ILS',exchangeRate:1,amount:30,baseAmount:30,
   workshopOrderId:jobId,workshopAdvanceVersion:1,
   description:'Verified customer advance for workshop job'};
  const submission=[rec('vouchers',voucherId,tagged)];
  const saved=await push('save-workshop-advance',submission);
  assert.deepEqual(await push('save-workshop-advance',submission),
   JSON.parse(JSON.stringify(saved)),'same immutable command does not charge twice');
  const rows=(await service.bootstrap(workspace)).records;
  const voucher=find(rows,'vouchers',voucherId);
  assert.match(voucher.value.voucherNumber,/^RCT-/);
  assert.equal(rows.filter(x=>x.entity==='vouchers').length,1);
  assert.equal(rows.filter(x=>x.entity==='journalEntries'&&x.value.referenceType==='receipt').length,1);
  const journal=find(rows,'journalEntries','je-receipt-'+voucherId).value;
  assert.deepEqual(journal.lines.map(l=>[l.accountCode,l.debit,l.credit]),
   [['1101',30,0],['1201',0,30]]);
  assert.equal(find(rows,'parties','party-ci').value.balance,-30);
  assert.equal(find(rows,'accounts','a1101').value.balance,30);
  assert.equal(find(rows,'accounts','a1201').value.balance,-30);
  assert.equal(find(rows,'treasuries','treasury-cash-main').value.balance,30);
  assert.equal(find(rows,'treasuries','treasury-cash-main').value.transactions.length,1);
  assert.equal(find(rows,'printOrders',jobId).value.depositPaid,0);
  assert.equal(rows.filter(x=>x.entity==='invoices').length,0,
   'advance must NOT create or post a sales invoice');
  const before=await service.head(workspace);
  await assert.rejects(push('same-job-different-voucher',[
   rec('vouchers','vch-workshop-other',{...tagged,id:'vch-workshop-other'})
  ]),/WORKSHOP_ADVANCE_ALREADY_RECORDED_REVIEW_REQUIRED/);
  await assert.rejects(push('forged-workshop-payment',[
   rec('vouchers','vch-forged-payment',{...tagged,id:'vch-forged-payment',
     type:'payment',voucherNumber:'AUTO-PAYMENT'})
  ]),/WORKSHOP_ADVANCE_RECEIPT_ORIGIN_INVALID/);
  await assert.rejects(push('forged-workshop-customer',[
   rec('vouchers','vch-workshop-forged',{...tagged,id:'vch-workshop-forged',
     partyId:'wrong-party'})
  ]),/WORKSHOP_ADVANCE_AUTHORITY_REVIEW_REQUIRED/);
  await assert.rejects(push('generic-voucher-strip-evidence',[
   rec('vouchers',voucherId,{...voucher.value,workshopOrderId:undefined,
     workshopAdvanceVersion:undefined},voucher.version)
  ]),/WORKSHOP_ADVANCE_VOUCHER_IMMUTABLE/);
  await assert.rejects(push('delete-workshop-with-advance',[
   rec('printOrders',jobId,null,storedOrder.version)
  ]),/WORKSHOP_ORDER_HAS_ADVANCE_REQUIRES_RECONCILIATION/);
  await assert.rejects(push('cancel-workshop-with-advance',[
   rec('printOrders',jobId,{...storedOrder.value,status:'cancelled'},storedOrder.version)
  ]),/WORKSHOP_ORDER_HAS_ADVANCE_REQUIRES_RECONCILIATION/);
  assert.equal(await service.head(workspace),before,
   'rejected updates have no PostgreSQL event, journal, or treasury effect');
 }finally{await pool.end();}
});
