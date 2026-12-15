import test from 'node:test';
import assert from 'node:assert/strict';
import type {Invoice,Party,PaymentVoucher} from '../src/types';
import {getPartyBalanceReconciliation,generateAccountStatement} from '../src/utils/statementGenerator';
import {indexedSubCustomers} from '../src/utils/subCustomerIdentity';
import {readFileSync} from 'node:fs';

const parent={id:'cash',code:'CUST-0001',name:'زبون نقدي',type:'customer',
  openingBalance:0,balance:0} as Party;
const child={id:'child',code:'SUB-00001',name:'فرعي أول',type:'customer',
  isSubCustomer:true,parentPartyId:'cash',openingBalance:0,balance:0} as Party;
const other={id:'other',code:'CUST-0002',name:'زبون آخر',type:'customer',
  openingBalance:0,balance:0} as Party;
const foreign={id:'foreign',name:'فرعي أول',type:'customer',
  isSubCustomer:true,parentPartyId:'other',openingBalance:0,balance:0} as Party;

const invoice=(id:string,customerId:string,amount:number,subCustomerId?:string)=>({
 id,invoiceNumber:id,date:'2026-12-15',customerId,counterpartyId:customerId,
 counterpartyType:'customer',subCustomerId,
 type:'pos',workflowStatus:'new',status:'unpaid',isOfficial:true,
 paymentMethod:'credit',items:[],totalAmount:amount,baseTotalAmount:amount,
 paidAmount:0,basePaidAmount:0,remainingAmount:amount
} as Invoice);
const voucher=(id:string,partyId:string,amount:number,subCustomerId?:string)=>({
 id,voucherNumber:id,date:'2026-12-15',type:'receipt',partyId,
 partyType:'customer',subCustomerId,amount,baseAmount:amount,
 paymentMethod:'cash',currency:'ILS',exchangeRate:1
} as PaymentVoucher);

test('cash parent read-only reconciliation includes direct child receipt once, never repeats child invoices',()=>{
 const invoices=[invoice('INV-0000101','cash',100,'child'),invoice('INV-0000102','other',40,'foreign')];
 const vouchers=[
  voucher('v1','cash',20,'child'),
  voucher('v2','child',30),
  voucher('v3','foreign',40)
 ];
 const parties=[parent,child,other,foreign];
 const before=JSON.stringify({invoices,vouchers,parties});
 const index=indexedSubCustomers(parties,invoices);
 const ordinary=getPartyBalanceReconciliation(parent,invoices,vouchers);
 const consolidated=getPartyBalanceReconciliation(parent,invoices,vouchers,
   [],[],[],[],[],[], 'all',index);
 assert.equal(ordinary.calculatedBalance,80,'ordinary parent used to omit child-owned receipts');
 assert.equal(consolidated.calculatedBalance,50,'sale 100 - parent receipt 20 - child receipt 30');
 assert.equal(consolidated.storedBalance,0,'cash protected stored card is never edited');
 assert.equal(consolidated.discrepancy,-50,'audit should still flag unverified cash net');
 assert.equal(generateAccountStatement({
   party:parent,subCustomerId:'all',subCustomers:index,invoices,vouchers
 }).rows.filter(x=>x.type==='invoice').length,1);
 assert.equal(generateAccountStatement({
   party:parent,subCustomerId:'all',subCustomers:index,invoices,vouchers
 }).rows.filter(x=>x.type==='receipt').length,2);
 assert.equal(JSON.stringify({invoices,vouchers,parties}),before,'read-only only');
});

test('no child voucher leaks into other parent or plain reconciliation',()=>{
 const invoices=[invoice('INV-0000103','cash',50,'child')];
 const vouchers=[voucher('child-receipt','child',10)];
 const index=indexedSubCustomers([parent,child,other,foreign],invoices);
 const cash=getPartyBalanceReconciliation(parent,invoices,vouchers,[],[],[],[],[],[],'all',index);
 const otherParty=getPartyBalanceReconciliation(other,invoices,vouchers,[],[],[],[],[],[],'all',index);
 assert.equal(cash.calculatedBalance,40);
 assert.equal(otherParty.calculatedBalance,0);
 assert.equal(getPartyBalanceReconciliation(parent,invoices,vouchers).calculatedBalance,50);
});

test('cash hierarchy is only an advisory comparison and never silently posts balances',()=>{
 const ui=readFileSync(new URL('../src/components/BalanceReconciliationModal.tsx',import.meta.url),'utf8');
 assert.match(ui,/indexedSubCustomers\(parties,invoices\.filter\(isConfirmedSalesInvoice\)\)/);
 assert.match(ui,/isCashCustomerParty\(p\) \? 'all' : undefined/);
 assert.match(ui,/رصيده المحمي لا يُصحح آليًا/);
 assert.doesNotMatch(ui,/updatePartyBalance\(|savePartyBalance\(|applyBalanceCorrection\(/);
});
