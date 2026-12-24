import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {resolveAccess} from '../access-policy.mjs';
import {reviseVoucherTreasury} from '../voucher-treasury-revision.mjs';
const url=process.env.TEST_DATABASE_URL;
test('isolated PostgreSQL: supplier discount posts voucher, treasury, AP, earned discount and journal atomically',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),w='ci-supplier-settlement-'+crypto.randomUUID(),svc=new SyncService(pool);
 const seed=(entity,value)=>pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,entity,value.id,value]);
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
  await seed('parties',{id:'supplier',type:'supplier',name:'Supplier',code:'SUP-0001',balance:-1000});
  await seed('treasuries',{id:'bank',name:'Bank',type:'bank_account',accountCode:'CASH-1102',status:'active',balance:2000,currencyBalances:{ILS:2000},transactions:[]});
  await seed('accounts',{id:'liquid',code:'1102',name:'Bank',type:'asset',balance:2000});
  await seed('accounts',{id:'ap',code:'2101',name:'Payable',type:'liability',balance:1000});
  const v={id:'payment',voucherNumber:'AUTO-PAYMENT',type:'payment',partyType:'supplier',date:'2026-12-02',partyId:'supplier',partyName:'Supplier',accountCode:'2101',treasuryAccountCode:'CASH-1102',paymentMethod:'bank_transfer',currency:'ILS',currencySymbol:'₪',exchangeRate:1,amount:950,baseAmount:950,discountAmount:50,baseDiscountAmount:50};
  const cmd={id:'payment-command',workspaceId:w,changes:[{entity:'vouchers',id:v.id,expectedVersion:0,value:v}]};
  const receipt=await svc.push(w,cmd);
  assert.equal(receipt.changes.find(x=>x.entity==='vouchers').value.voucherNumber,'PAY-00000001');
  assert.equal(receipt.changes.find(x=>x.entity==='parties').value.balance,0);
  assert.equal(receipt.changes.find(x=>x.entity==='treasuries').value.balance,1050);
  assert.equal(receipt.changes.find(x=>x.value?.code==='4299').value.balance,50);
  assert.deepEqual(await svc.push(w,cmd),receipt);
  const stale={...cmd,id:'extra-command',changes:[{entity:'vouchers',id:'extra',expectedVersion:0,value:{...v,id:'extra'}}]};
  await assert.rejects(svc.push(w,stale),/PAYMENT_DISCOUNT_EXCEEDS_PAYABLE/);
  const records=(await svc.bootstrap(w)).records;
  assert.equal(records.filter(x=>x.entity==='vouchers').length,1);
  assert.equal(records.filter(x=>x.entity==='journalEntries').length,1);
 }finally{await pool.end()}
});

test('linked foreign supplier invoice uses historic AP and cash carrying cost without converting units',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),w='ci-supplier-fx-'+crypto.randomUUID(),svc=new SyncService(pool);
 const seed=(e,v)=>pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,e,v.id,v]);
 const snapshot=async()=>(await svc.bootstrap(w)).records;
 const get=async(e,id)=>(await snapshot()).find(r=>r.entity===e&&r.id===id)?.value;
 const cmd=(id,amount,rate,extra={})=>({id:'cmd-'+id,workspaceId:w,changes:[{entity:'vouchers',id,expectedVersion:0,value:{id,voucherNumber:'AUTO-PAYMENT',type:'payment',partyType:'supplier',date:'2026-12-03',partyId:'supplier',partyName:'Supplier',accountCode:'2101',treasuryAccountCode:'CASH-1101',paymentMethod:'cash',currency:'USD',exchangeRate:rate,amount,baseAmount:Math.round(amount*rate*100)/100,relatedDocType:'purchase_settlement',relatedDocId:'pur-fx',fxLinkedPaymentVersion:1,...extra}}]});
 try{
 await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
 await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
 await seed('parties',{id:'supplier',type:'supplier',name:'Supplier',code:'SUP-0001',balance:-350});
 await seed('treasuries',{id:'treasury-cash-main',name:'Cash',type:'cash_box',accountCode:'CASH-1101',status:'active',isDefault:true,currency:'ILS',balance:880,currencyBalances:{ILS:500,USD:100},transactions:[{id:'usd-receipt',type:'deposit',currency:'USD',amount:100,baseAmount:380,exchangeRate:3.8,date:'2026-12-01'}]});
 for(const [id,code,type,balance] of [['cash','1101','asset',880],['ap','2101','liability',350],['stock','1301','asset',350]])await seed('accounts',{id,code,name:code,type,balance});
 await seed('purchases',{id:'pur-fx',invoiceNumber:'PUR-00000001',supplierId:'supplier',supplierName:'Supplier',counterpartyType:'supplier',counterpartyId:'supplier',date:'2026-12-01',currency:'USD',exchangeRate:3.5,totalAmount:100,paidAmount:0,baseTotalAmount:350,basePaidAmount:0,status:'unpaid',paymentMethod:'credit',inventoryLedgerAccountCode:'1301',items:[]});
 await seed('journalEntries',{id:'je-pur-fx',entryNumber:'JE-PUR-00000001',date:'2026-12-01',referenceType:'purchase',referenceId:'pur-fx',lines:[{accountCode:'1301',debit:350,credit:0},{accountCode:'2101',debit:0,credit:350}]});
 await assert.rejects(svc.push(w,cmd('forged',40,3.6,{payableReliefBase:1})),/PAYMENT_SERVER_FIELDS_FORBIDDEN/);
 await assert.rejects(svc.push(w,cmd('over',101,3.6)),/PAYMENT_LINKED_PURCHASE_BASELINE_REVIEW/);
 const c=cmd('first',40,3.6),r=await svc.push(w,c);assert.deepEqual(await svc.push(w,c),r);
 assert.equal((await get('purchases','pur-fx')).basePaidAmount,140);
 assert.equal((await get('vouchers','first')).cashBookAmount,152);
 assert.equal((await get('vouchers','first')).baseAmount,144);
 assert.equal((await get('vouchers','first')).payableReliefBase,140);
 assert.equal((await get('accounts','account-fx-5298')).balance,12);
 const c2=cmd('second',60,3.4),r2=await svc.push(w,c2);assert.deepEqual(await svc.push(w,c2),r2);
 const p=await get('purchases','pur-fx'),t=await get('treasuries','treasury-cash-main');
 assert.equal(p.paidAmount,100);assert.equal(p.basePaidAmount,350);assert.equal(p.paymentVoucherTotalBase,350);assert.equal(p.status,'paid');
 assert.equal(p.baseTotalAmount,350);assert.equal(p.exchangeRate,3.5);
 assert.deepEqual(t.currencyBalances,{ILS:500,USD:0});assert.equal(t.balance,500);
 assert.equal((await get('accounts','cash')).balance,500);assert.equal((await get('accounts','ap')).balance,0);assert.equal((await get('parties','supplier')).balance,0);
 assert.equal((await get('accounts','account-fx-5298')).balance,30);
 const rows=await snapshot();assert.equal(rows.filter(x=>x.entity==='vouchers').length,2);
 assert.equal(rows.filter(x=>x.entity==='journalEntries').length,3);
 assert.ok(rows.filter(x=>x.entity==='journalEntries').every(x=>Math.round(x.value.lines.reduce((n,l)=>n+l.debit-l.credit,0)*100)===0));
 console.log('LINKED_SUPPLIER_FX_VERIFIED: AP 350, native USD 100 paid, cash carrying cost 380, loss 30, no duplicate');
 // Reclassification of the first independent settlement: purchased inventory,
 // original exchange-rate relief, AP and realized FX are strictly unchanged.
 await seed('roles',{id:'role1',code:'SYS_ADMIN',permissions:{view:true,view_accounting:true,edit:true,create_payment:true,view_purchases:true}});
 for(const [id,code,book] of [['bank1','CASH-1106',380],['bank2','CASH-1107',400]]){
   await seed('treasuries',{id,name:id,type:'bank_account',accountCode:code,status:'active',currency:'USD',balance:book,currencyBalances:{USD:100},transactions:[{id:'opening-'+id,type:'deposit',currency:'USD',amount:100,baseAmount:book,exchangeRate:book/100,date:'2026-12-01'}]});
 }
 await seed('accounts',{id:'bank-gl',code:'1102',name:'Bank',type:'asset',balance:780});
 const access=await resolveAccess(pool,w,{id:'u1',status:'active',roleId:'role1',allowedBranchIds:['*']});
 const first=(await snapshot()).find(x=>x.entity==='vouchers'&&x.id==='first');
 const request={voucherId:'first',expectedVersion:first.version,commandId:'vtr-linked-purchase',treasuryAccountCode:'CASH-1106',confirmed:true};
 const before=await snapshot();
 await assert.rejects(reviseVoucherTreasury(svc,w,{...request,commandId:'vtr-fx-mismatch',treasuryAccountCode:'CASH-1107'},'u1',access),/FX_CARRYING_COST_POSTING_REQUIRED/);
 assert.deepEqual(await snapshot(),before);
 const revised=await reviseVoucherTreasury(svc,w,request,'u1',access);
 assert.deepEqual(await reviseVoucherTreasury(svc,w,request,'u1',access),JSON.parse(JSON.stringify(revised)));
 assert.deepEqual(await get('purchases','pur-fx'),p);
 assert.equal((await get('accounts','account-fx-5298')).balance,30);
 assert.equal((await get('parties','supplier')).balance,0);
 assert.equal((await get('vouchers','first')).cashBookAmount,152);
 assert.equal((await get('vouchers','first')).treasuryAccountCode,'CASH-1106');
 assert.equal((await get('treasuries','treasury-cash-main')).balance,652);
 assert.equal((await get('treasuries','bank1')).balance,228);
 assert.equal((await get('accounts','cash')).balance,652);
 assert.equal((await get('accounts','bank-gl')).balance,628);

 }finally{await pool.end()}
});
