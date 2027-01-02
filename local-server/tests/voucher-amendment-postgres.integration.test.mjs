import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {resolveAccess} from '../access-policy.mjs';
import {approvedReceiptTelegramText} from '../telegram-receipt-format.mjs';
import {reverseStandaloneVoucher} from '../standalone-voucher-reversal.mjs';
import {revisePostedInvoice} from '../invoice-revision-service.mjs';
import {amendPostedVoucher} from '../voucher-amendment-transaction.mjs';
const url=process.env.TEST_DATABASE_URL;
const record=(entity,id,value,expectedVersion=0)=>({entity,id,value,expectedVersion});
for(const type of ['receipt','payment']){
 test('REAL PostgreSQL: '+type+' amendment, lost-response retry, repeat revision and immutability',{skip:!url},async()=>{
  const pool=new pg.Pool({connectionString:url,max:4});
  try{
   await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
   const workspace='ci-vam-'+type+'-'+crypto.randomUUID(),svc=new SyncService(pool);
   const push=(id,changes)=>svc.push(workspace,{id,workspaceId:workspace,changes});
   const counter=type==='receipt'?'1201':'2101',partyType=type==='receipt'?'customer':'supplier';
   const party={id:'party1',code:partyType==='customer'?'CUST-0002':'SUP-0002',name:'Client One',type:partyType,balance:0};
   await push('seed',[
    record('parties',party.id,party),
    record('treasuries','treasury-cash-main',{id:'treasury-cash-main',name:'Main cash',accountCode:'CASH-1101',type:'cash_box',isDefault:true,status:'active',balance:0,currency:'ILS',currencyBalances:{ILS:0},transactions:[]}),
    record('accounts','cash-acc',{id:'cash-acc',code:'1101',name:'Cash',type:'asset',balance:0}),
    record('accounts','counter-acc',{id:'counter-acc',code:counter,name:'Counterparty',type:partyType==='customer'?'asset':'liability',balance:0}),
    record('roles','role1',{id:'role1',code:'SYS_ADMIN',permissions:{view:true,view_accounting:true,view_pos:true,add:true,edit:true,soft_delete:true,create_receipt:true,create_payment:true}})
   ]);
   if(type==='payment'){
    await pool.query("UPDATE sync_records SET value=jsonb_set(value,'{balance}','-100'::jsonb) WHERE workspace=$1 AND entity='parties' AND record_id='party1'",[workspace]);
    await pool.query("UPDATE sync_records SET value=jsonb_set(jsonb_set(value,'{balance}','100'::jsonb),'{currencyBalances,ILS}','100'::jsonb) WHERE workspace=$1 AND entity='treasuries'",[workspace]);
    await pool.query("UPDATE sync_records SET value=jsonb_set(value,'{balance}','100'::jsonb) WHERE workspace=$1 AND entity='accounts'",[workspace]);
   }
   const id='vch-'+type+'-one';
   const created=await push('create',[record('vouchers',id,{id,voucherNumber:type==='receipt'?'AUTO-RECEIPT':'AUTO-PAYMENT',type,date:'2026-12-13',partyId:'party1',partyName:'Client One',partyType,amount:40,baseAmount:40,currency:'ILS',exchangeRate:1,paymentMethod:'cash',treasuryAccountCode:'CASH-1101',accountCode:counter,description:'Test'})]);
   const voucher=created.changes.find(r=>r.entity==='vouchers'&&r.id===id);
   const access=await resolveAccess(pool,workspace,{id:'u1',status:'active',roleId:'role1',allowedBranchIds:['*']});
   const head=await svc.head(workspace);
   const before=(await svc.bootstrap(workspace)).records;
   const originalJ=before.find(r=>r.entity==='journalEntries'&&r.value.referenceId===id);
   const req={voucherId:id,expectedVersion:voucher.version,commandId:'vam-first',patch:{date:'2026-12-01',amount:35}};
   const amend=r=>amendPostedVoucher(svc,workspace,r,'u1',access);
   const first=await amend(req);
   assert.deepEqual(await amend(req),JSON.parse(JSON.stringify(first)));
   assert.equal(await svc.head(workspace),head+1);
   await assert.rejects(amend({...req,patch:{amount:34}}),/IDEMPOTENCY_KEY_REUSED/);
   const second=await amend({...req,commandId:'vam-second',expectedVersion:voucher.version+1,patch:{amount:30}});
   assert.equal(await svc.head(workspace),head+2);
   if(type==='receipt'){
    const outbox=await pool.query('SELECT changes FROM sync_telegram_outbox WHERE workspace=$1 AND command_id=$2',[workspace,'vam-second']);
    assert.equal(outbox.rows.length,1);
    const message=approvedReceiptTelegramText({changes:outbox.rows[0].changes,committed_at:new Date().toISOString()});
    assert.match(message,/30\.00/);
    assert.match(message,/01\/12\/2026/);
    assert.equal(outbox.rows[0].changes.find(c=>c.entity==='telegramReceiptSnapshot').value.journal.amendmentId,'vam-second');
   }
   assert.deepEqual(await amend(req),JSON.parse(JSON.stringify(first)));
   const rows=(await svc.bootstrap(workspace)).records;
   assert.deepEqual(rows.find(r=>r.entity==='journalEntries'&&r.id===originalJ.id),originalJ);
   assert.equal(rows.filter(r=>r.entity==='journalEntries'&&r.value.referenceId===id).length,5);
   assert.equal(second.changes.find(r=>r.entity==='vouchers').value.voucherNumber,voucher.value.voucherNumber);
   const t=rows.find(r=>r.entity==='treasuries');
   assert.equal(t.value.balance,type==='receipt'?30:70);
   assert.equal(t.value.transactions.length,5);
   assert.equal(rows.find(r=>r.entity==='parties').value.balance,type==='receipt'?-30:-70);
   await assert.rejects(push('remove-evidence',[record('treasuries',t.id,{...t.value,transactions:t.value.transactions.slice(1)},t.version)]),/VOUCHER_AMENDMENT_TREASURY_HISTORY_IMMUTABLE/);
   await assert.rejects(push('vam-forged',[record('vouchers',id,voucher.value,voucher.version+2)]),/VOUCHER_AMENDMENT_SERVER_ONLY/);
   assert.equal(await svc.head(workspace),head+2);
   // The original and every later immutable compensation journal cannot be
   // erased by a generic push after an amendment has been approved.
   const finalJ=rows.find(r=>r.entity==='journalEntries'&&r.value.amendmentId==='vam-second'&&r.id.startsWith('je-vam-post'));
   await assert.rejects(push('remove-original',[record('journalEntries',originalJ.id,null,originalJ.version)]),/FINANCIAL_RECORD_REQUIRES_REVERSAL/);
   await assert.rejects(push('remove-amendment',[record('journalEntries',finalJ.id,null,finalJ.version)]),/FINANCIAL_RECORD_REQUIRES_REVERSAL/);
   await assert.rejects(push('edit-original',[record('journalEntries',originalJ.id,{...originalJ.value,description:'tampered'},originalJ.version)]),/IMMUTABLE/);
   await assert.rejects(push('edit-amendment',[record('journalEntries',finalJ.id,{...finalJ.value,description:'tampered'},finalJ.version)]),/IMMUTABLE/);
   await assert.rejects(push('forge-extra-journal',[record('journalEntries','je-extra',{...originalJ.value,id:'je-extra',entryNumber:'JE-EXTRA'})]),/VOUCHER_AMENDMENT_JOURNAL_IMMUTABLE/);
   const {amendmentId:_,...latestMovement}=t.value.transactions.find(x=>x.id==='tx-vam-post-vam-second');
   await assert.rejects(push('forge-extra-treasury',[record('treasuries',t.id,{...t.value,transactions:[{...latestMovement,id:'tx-extra'},...t.value.transactions]},t.version)]),/VOUCHER_AMENDMENT_TREASURY_HISTORY_IMMUTABLE/);
   const reversal={voucherId:id,expectedVersion:voucher.version+2,confirmed:true,reason:'verified correction cancellation'};
   const canceled=await reverseStandaloneVoucher(svc,workspace,reversal,'u1',access);
   assert.deepEqual(await reverseStandaloneVoucher(svc,workspace,reversal,'u1',access),JSON.parse(JSON.stringify(canceled)));
   const after=(await svc.bootstrap(workspace)).records;
   assert.equal(after.find(r=>r.entity==='vouchers'&&r.id===id).value.status,'reversed');
   assert.equal(after.find(r=>r.entity==='treasuries').value.balance,type==='receipt'?0:100);
   assert.equal(after.find(r=>r.entity==='parties').value.balance,type==='receipt'?0:-100);
   assert.equal(after.find(r=>r.entity==='journalEntries'&&r.value.referenceType==='voucher_reversal').value.reversesJournalId,finalJ.id);
   assert.deepEqual(after.find(r=>r.entity==='journalEntries'&&r.id===originalJ.id),originalJ);
   assert.equal(await svc.head(workspace),head+3);
  }finally{await pool.end();}
 });
}

for(const type of ['receipt','payment']){
 test('REAL PostgreSQL: linked USD '+type+' amendment, subsequent settlement and exact reversal',{skip:!url},async()=>{
  const pool=new pg.Pool({connectionString:url,max:4});
  try{
   await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
   const workspace='ci-vam-linked-'+type+'-'+crypto.randomUUID(),svc=new SyncService(pool);
   const receipt=type==='receipt',partyType=receipt?'customer':'supplier',counter=receipt?'1201':'2101';
   const docEntity=receipt?'invoices':'purchases',docId='source-linked',id='vch-linked-one',partyId='party1';
   const date='2026-12-13';
   const push=(key,changes)=>svc.push(workspace,{id:key,workspaceId:workspace,changes});
   const seeded=[
    record('parties',partyId,{id:partyId,code:receipt?'CUST-0002':'SUP-0002',name:'Client One',type:partyType,balance:0}),
    record('treasuries','treasury-cash-main',{id:'treasury-cash-main',name:'Main cash',accountCode:'CASH-1101',type:'cash_box',isDefault:true,status:'active',balance:0,currency:'ILS',currencyBalances:{ILS:0},transactions:[]}),
    record('accounts','cash-acc',{id:'cash-acc',code:'1101',name:'Cash',type:'asset',balance:0}),
    record('accounts','counter-acc',{id:'counter-acc',code:counter,name:'Counterparty',type:receipt?'asset':'liability',balance:0}),
    record('roles','role1',{id:'role1',code:'SYS_ADMIN',permissions:{view:true,view_accounting:true,view_pos:true,add:true,edit:true,soft_delete:true,create_receipt:true,create_payment:true}})
   ];
   await push('seed',seeded);
   // Simulate a verified legacy source document already in the server. Only
   // isolated test data uses raw SQL; settlement/amendment/reversal use the real services.
   const insert=(entity,recordId,value)=>pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[workspace,entity,recordId,value]);
   const line=(accountCode,debit,credit,pid)=>({accountCode,accountName:accountCode,debit,credit,...(pid?{counterpartyId:pid,counterpartyType:partyType}:{})});
   const doc={id:docId,invoiceNumber:receipt?'INV-0001':'PUR-0001',date:'2026-12-01',
    isOfficial:true,isAccountingPosted:true,postedAt:'2026-12-01T00:00:00Z',currency:'USD',exchangeRate:3.5,
    totalAmount:200,baseTotalAmount:700,paidAmount:0,basePaidAmount:0,status:'unpaid',paymentMethod:'credit',
    ...(receipt?{customerId:partyId,customerName:'Client One',counterpartyType:'customer',counterpartyId:partyId,remainingAmount:200,baseRemainingAmount:700,receiptVoucherTotalBase:0,cashPaidAmount:0,bankPaidAmount:0}:{supplierId:partyId,supplierName:'Client One',counterpartyType:'supplier',counterpartyId:partyId,paymentVoucherTotalBase:0})};
   if(receipt){
    Object.assign(doc,{warehouse:'Main',workflowStatus:'delivered',subtotal:200,discountTotal:0,taxAmount:0,taxRate:0,additionalCharges:0,items:[{itemId:'service1',itemName:'Print service',category:'services',quantity:1,unitPrice:200,discount:0,tax:0,total:200}]});
    await insert('accounts','revenue-acc',{id:'revenue-acc',code:'4101',name:'Revenue',type:'revenue',balance:700});
   }
   await insert(docEntity,docId,doc);
   await insert('journalEntries','je-source',{id:'je-source',entryNumber:'JE-SOURCE',date:doc.date,referenceId:docId,referenceType:receipt?'pos_invoice':'purchase',
    lines:receipt?[line('1201',700,0,partyId),line('4101',0,700)]:[line('1301',700,0),line('2101',0,700,partyId)]});
   await pool.query("UPDATE sync_records SET value=jsonb_set(value,'{balance}',to_jsonb($2::numeric)) WHERE workspace=$1 AND entity='parties'",[workspace,receipt?700:-700]);
   await pool.query("UPDATE sync_records SET value=jsonb_set(value,'{balance}','700'::jsonb) WHERE workspace=$1 AND entity='accounts' AND record_id='counter-acc'",[workspace]);
   if(!receipt){
    await pool.query("UPDATE sync_records SET value=value || $2::jsonb WHERE workspace=$1 AND entity='treasuries' AND record_id='treasury-cash-main'",[workspace,JSON.stringify({balance:900,currencyBalances:{ILS:0,USD:300},transactions:[{id:'fx-opening',referenceId:'opening',type:'deposit',currency:'USD',amount:300,baseAmount:900,exchangeRate:3}]})]);
    await pool.query("UPDATE sync_records SET value=jsonb_set(value,'{balance}','900'::jsonb) WHERE workspace=$1 AND entity='accounts' AND record_id='cash-acc'",[workspace]);
   }
   const makeVoucher=(key,amount,rate)=>({id:key,voucherNumber:receipt?'AUTO-RECEIPT':'AUTO-PAYMENT',type,date,partyId,partyName:'Client One',partyType,amount,baseAmount:Math.round(amount*rate*100)/100,currency:'USD',exchangeRate:rate,paymentMethod:'cash',treasuryAccountCode:'CASH-1101',accountCode:counter,description:'Linked FX',
    ...(receipt?{referenceInvoiceId:docId,fxLinkedReceiptVersion:1}:{relatedDocId:docId,relatedDocType:'purchase_settlement',fxLinkedPaymentVersion:1})});
   const created=await push('create',[record('vouchers',id,makeVoucher(id,100,4))]);
   const version=created.changes.find(c=>c.entity==='vouchers').version;
   const access=await resolveAccess(pool,workspace,{id:'u1',status:'active',roleId:'role1',allowedBranchIds:['*']});
   const req={voucherId:id,expectedVersion:version,commandId:'vam-linked-first',patch:{amount:120,exchangeRate:3.8}};
   const amended=await amendPostedVoucher(svc,workspace,req,'u1',access);
   assert.deepEqual(await amendPostedVoucher(svc,workspace,req,'u1',access),JSON.parse(JSON.stringify(amended)));
   const updated=amended.changes.find(c=>c.entity===docEntity).value;
   assert.equal(updated.paidAmount,120);assert.equal(updated.basePaidAmount,420);
   if(receipt){
    const source=amended.changes.find(c=>c.entity===docEntity);
    const proposed={...source.value,totalAmount:250,baseTotalAmount:875,subtotal:250,remainingAmount:130,baseRemainingAmount:455,items:[{...doc.items[0],unitPrice:250,total:250}]};
    const before=await svc.bootstrap(workspace);
    const revision=await revisePostedInvoice(svc,workspace,{invoiceId:docId,commandId:'source-after-receipt',expectedVersion:source.version,proposed},'u1',access);
    const newInvoice=revision.changes.find(c=>c.entity==='invoices').value;
    assert.equal(newInvoice.paidAmount,120);assert.equal(newInvoice.basePaidAmount,420);assert.equal(newInvoice.baseRemainingAmount,455);
    assert.equal(newInvoice.receiptVoucherTotalBase,420);
    assert.equal(revision.changes.filter(c=>['vouchers','treasuries'].includes(c.entity)).length,0);
    const after=await svc.bootstrap(workspace);
    assert.deepEqual(after.records.filter(r=>['vouchers','treasuries'].includes(r.entity)),before.records.filter(r=>['vouchers','treasuries'].includes(r.entity)));
   }
   const nextId='vch-linked-second';
   await push('second-settlement',[record('vouchers',nextId,makeVoucher(nextId,20,3.7))]);
   const canceled=await reverseStandaloneVoucher(svc,workspace,{voucherId:id,expectedVersion:version+1,confirmed:true,reason:'verified cancellation after correction'},'u1',access);
   const final=canceled.changes.find(c=>c.entity===docEntity).value;
   assert.equal(final.paidAmount,20);assert.equal(final.basePaidAmount,70);
   const treasury=canceled.changes.find(c=>c.entity==='treasuries').value;
   assert.equal(treasury.currencyBalances.USD,receipt?20:280);
   assert.equal(treasury.balance,receipt?74:840);
   assert.equal(canceled.changes.find(c=>c.entity==='parties').value.balance,receipt?805:-630);
  }finally{await pool.end();}
 });
}

test('REAL PostgreSQL: direct cleared cheque correction requires new bank reference and refuses cheque register overlap',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='ci-vam-cheque-'+crypto.randomUUID(),svc=new SyncService(pool),id='vch-cleared-cheque';
  const push=(key,changes)=>svc.push(workspace,{id:key,workspaceId:workspace,changes});
  await push('seed',[
   record('parties','party1',{id:'party1',code:'CUST-0002',name:'Client One',type:'customer',balance:0}),
   record('treasuries','bank1',{id:'bank1',name:'Bank',accountCode:'CASH-1102',type:'bank_account',status:'active',balance:0,currency:'ILS',currencyBalances:{ILS:0},transactions:[]}),
   record('accounts','bank-acc',{id:'bank-acc',code:'1102',name:'Bank',type:'asset',balance:0}),
   record('accounts','counter-acc',{id:'counter-acc',code:'1201',name:'Receivables',type:'asset',balance:0}),
   record('roles','role1',{id:'role1',code:'SYS_ADMIN',permissions:{view:true,view_accounting:true,view_pos:true,add:true,edit:true,soft_delete:true,create_receipt:true,create_payment:true}})
  ]);
  const created=await push('create',[record('vouchers',id,{id,type:'receipt',voucherNumber:'AUTO-RECEIPT',date:'2026-12-13',
   partyId:'party1',partyName:'Client One',partyType:'customer',amount:100,baseAmount:100,currency:'ILS',exchangeRate:1,paymentMethod:'cheque',
   treasuryAccountCode:'CASH-1102',accountCode:'1201',description:'Cleared cheque',chequeNumber:'CHQ-42',chequeBank:'Bank',chequeDueDate:'2026-12-12',paymentNotes:'statement 41'})]);
  const version=created.changes.find(c=>c.entity==='vouchers').version;
  const access=await resolveAccess(pool,workspace,{id:'u1',status:'active',roleId:'role1',allowedBranchIds:['*']});
  const req={voucherId:id,expectedVersion:version,commandId:'vam-cleared',patch:{amount:125}};
  const amend=r=>amendPostedVoucher(svc,workspace,r,'u1',access);
  const before=await svc.head(workspace);
  await assert.rejects(amend(req),/CHEQUE_CLEARANCE_REVIEW_REQUIRED/);
  const corrected=await amend({...req,patch:{...req.patch,chequeCorrectionReference:'statement correction 42'}});
  assert.equal(corrected.changes.find(c=>c.entity==='treasuries').value.balance,125);
  assert.equal(corrected.changes.find(c=>c.entity==='vouchers').value.chequeNumber,'CHQ-42');
  assert.equal(await svc.head(workspace),before+1);
  // Simulate pre-existing legacy register overlap to check the SQL lookup,
  // without using any production document or generating another bank movement.
  await assert.rejects(push('register-duplicate',[record('chequeActions','register-duplicate',{id:'register-duplicate',chequeId:'new-registry-cheque',expectedChequeVersion:0,kind:'receive',date:'2026-12-13',dueDate:'2026-12-12',branchId:'b1',chequeNumber:'CHQ-42',bankName:'Bank',drawerName:'Client One',customerId:'party1',currency:'ILS',amount:125})]),/CHEQUE_DIRECT_VOUCHER_ALREADY_EXISTS/);
  await pool.query("INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,'cheques','overlap',1,$2)",[workspace,{id:'overlap',chequeNumber:'CHQ-42'}]);
  await assert.rejects(push('second-direct-cheque',[record('vouchers','duplicate-cleared-voucher',{id:'duplicate-cleared-voucher',type:'receipt',voucherNumber:'AUTO-RECEIPT',date:'2026-12-13',partyId:'party1',partyName:'Client One',partyType:'customer',amount:125,baseAmount:125,currency:'ILS',exchangeRate:1,paymentMethod:'cheque',treasuryAccountCode:'CASH-1102',accountCode:'1201',description:'Duplicate',chequeNumber:'CHQ-42',chequeBank:'Bank',chequeDueDate:'2026-12-12',paymentNotes:'duplicate'})]),/CHEQUE_ALREADY_ACCOUNTED/);

  await assert.rejects(amend({...req,commandId:'vam-overlap',expectedVersion:version+1,patch:{amount:130,chequeCorrectionReference:'new statement'}}),/CHEQUE_CLEARANCE_REVIEW_REQUIRED/);
  assert.equal(await svc.head(workspace),before+1);
 }finally{await pool.end();}
});
