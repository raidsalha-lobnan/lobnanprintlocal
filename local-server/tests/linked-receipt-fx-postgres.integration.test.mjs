import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {linkedReceiptAllocation} from '../linked-receipt-fx.mjs';
const url=process.env.TEST_DATABASE_URL;
const invoice={id:'fx-inv',invoiceNumber:'INV-00000001',customerId:'customer',customerName:'Customer',date:'2026-12-01',currency:'USD',exchangeRate:3.5,totalAmount:100,paidAmount:0,remainingAmount:100,baseTotalAmount:350,basePaidAmount:0,baseRemainingAmount:350,isAccountingPosted:true,workflowStatus:'completed',status:'unpaid',paymentMethod:'credit'};
test('linked foreign receipt allocates historical outstanding, not actual cash rate',()=>{
 assert.equal(linkedReceiptAllocation(invoice,4000,14400).relief,14000);
 assert.equal(linkedReceiptAllocation(invoice,4000,14400).fx.credit,4);
 assert.equal(linkedReceiptAllocation(invoice,10000,34000).fx.debit,10);
 assert.throws(()=>linkedReceiptAllocation({...invoice,baseRemainingAmount:349},10000,36000),/BASELINE_REVIEW/);
});
test('PostgreSQL linked USD invoice: partial and final settlement, gain/loss, native units and retry',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),w='ci-linked-fx-'+crypto.randomUUID(),svc=new SyncService(pool);
 const seed=(e,v)=>pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,e,v.id,v]);
 const snap=async()=>(await svc.bootstrap(w)).records;
 const get=async(e,id)=>(await snap()).find(x=>x.entity===e&&x.id===id)?.value;
 const cmd=(id,amount,rate,opts={})=>({id:'receipt-'+id,workspaceId:w,changes:[{entity:'vouchers',id,expectedVersion:0,value:{id,voucherNumber:'AUTO-RECEIPT',type:'receipt',partyType:'customer',partyId:'customer',partyName:'Customer',date:'2026-12-03',accountCode:'1201',treasuryAccountCode:'CASH-1101',paymentMethod:'cash',currency:'USD',exchangeRate:rate,amount,baseAmount:Math.round(amount*rate*100)/100,referenceInvoiceId:invoice.id,fxLinkedReceiptVersion:1,...opts}}]});
 try{
 await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
 await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
 await seed('parties',{id:'customer',name:'Customer',type:'customer',code:'CUST-0002',balance:350});
 await seed('treasuries',{id:'treasury-cash-main',name:'Cash',type:'cash_box',isDefault:true,status:'active',accountCode:'CASH-1101',currency:'ILS',balance:500,currencyBalances:{ILS:500},transactions:[]});
 for(const [id,code,type,balance] of [['ar','1201','asset',350],['cash','1101','asset',500],['sales','4101','revenue',350]])await seed('accounts',{id,code,name:code,type,balance});
 await seed('invoices',invoice);
 await seed('journalEntries',{id:'original-je',entryNumber:'JE-INV-00000001',date:invoice.date,referenceType:'pos_invoice',referenceId:invoice.id,lines:[{accountCode:'1201',debit:350,credit:0,counterpartyId:'customer'},{accountCode:'4101',debit:0,credit:350}]});
 await assert.rejects(svc.push(w,cmd('old',40,3.6,{fxLinkedReceiptVersion:undefined})),/RECEIPT_LINKED_FX_ALLOCATION_REQUIRED/);
 await assert.rejects(svc.push(w,cmd('forged',40,3.6,{receivableReliefBase:1})),/RECEIPT_SERVER_FIELDS_FORBIDDEN/);
 const first=cmd('first',40,3.6),r=await svc.push(w,first);assert.deepEqual(await svc.push(w,first),r);
 assert.equal((await get('parties','customer')).balance,210);
 assert.equal((await get('invoices',invoice.id)).baseRemainingAmount,210);
 assert.equal((await get('vouchers','first')).receivableReliefBase,140);
 assert.equal((await get('accounts','account-fx-4198')).balance,4);
 await assert.rejects(svc.push(w,cmd('overpay',61,3.4)),/RECEIPT_LINKED_INVOICE_AMOUNT_OR_PARTY_MISMATCH/);
 const last=cmd('last',60,3.4),r2=await svc.push(w,last);assert.deepEqual(await svc.push(w,last),r2);
 const inv=await get('invoices',invoice.id),cash=await get('treasuries','treasury-cash-main');
 assert.equal(inv.totalAmount,100);assert.equal(inv.exchangeRate,3.5);assert.equal(inv.baseTotalAmount,350);assert.equal(inv.paidAmount,100);assert.equal(inv.basePaidAmount,350);assert.equal(inv.baseRemainingAmount,0);assert.equal(inv.receiptVoucherTotalBase,350);
 assert.equal((await get('parties','customer')).balance,0);assert.equal((await get('accounts','ar')).balance,0);
 assert.deepEqual(cash.currencyBalances,{ILS:500,USD:100});assert.equal(cash.balance,848);
 assert.equal((await get('accounts','cash')).balance,848);assert.equal((await get('accounts','account-fx-5298')).balance,6);
 const rows=await snap();assert.equal(rows.filter(x=>x.entity==='vouchers').length,2);
 assert.equal(rows.filter(x=>x.entity==='journalEntries').length,3);
 assert.ok(rows.filter(x=>x.entity==='journalEntries').every(x=>Math.round(x.value.lines.reduce((n,l)=>n+l.debit-l.credit,0)*100)===0));
 assert.equal((await get('journalEntries','original-je')).lines[0].debit,350);
 const stored=rows.find(x=>x.entity==='vouchers'&&x.id==='first');
 await assert.rejects(svc.push(w,{id:'forge-relief-edit',workspaceId:w,changes:[{entity:'vouchers',id:stored.id,expectedVersion:stored.version,value:{...stored.value,receivableReliefBase:1}}]}),/RECEIPT_FINANCIAL_AMEND_REQUIRES_SERVER_LEDGER_REVISION/);

 console.log('LINKED_FX_PG_VERIFIED: native USD 100, historical AR 350, actual cash 348, gain 4 loss 6, no duplicate');
 }finally{await pool.end()}
});
