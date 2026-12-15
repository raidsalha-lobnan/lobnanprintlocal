import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {getPartyBalanceReconciliation} from '../src/utils/statementGenerator';
import type {Party, Invoice, PaymentVoucher} from '../src/types';

const party={id:'customer-1',name:'عميل تجريبي',code:'CUST-01',
  type:'customer',openingBalance:-342,balance:4718} as Party;
const invoice={id:'invoice-1',invoiceNumber:'INV-00009991',date:'2026-12-15',
  customerId:party.id,items:[],totalAmount:11134,baseTotalAmount:11134,
  paymentMethod:'credit',paidAmount:0,workflowStatus:'new',status:'unpaid',
  isOfficial:true,isAccountingPosted:true} as Invoice;
const receipt={id:'receipt-1',voucherNumber:'RCT-001',date:'2026-12-15',
  partyId:party.id,partyType:'customer',type:'receipt',amount:5534,
  baseAmount:5534,currency:'ILS',exchangeRate:1,paymentMethod:'cash'
} as PaymentVoucher;
test('negative founding opening 342 explains the displayed 5258, separate from the 540 stored card difference',()=>{
 const before=JSON.stringify({party,invoice,receipt});
 const r=getPartyBalanceReconciliation(party,[invoice],[receipt]);
 assert.equal(r.breakdown.invoicesDebit,11134);
 assert.equal(r.breakdown.vouchersReceiptCredit,5534);
 assert.equal(r.breakdown.openingCredit,342);
 assert.equal(r.breakdown.openingDebit,0);
 assert.equal(r.breakdown.journalNet,0);
 assert.equal(r.breakdown.unclassifiedNet,0);
 assert.equal(r.calculatedBalance,5258);
 assert.equal(r.storedBalance,4718);
 assert.equal(r.discrepancy,-540);
 assert.equal(r.hasMismatch,true);
 assert.doesNotMatch(r.mismatchReason,/ر\.س/);
 assert.equal(JSON.stringify({party,invoice,receipt}),before);
});

test('opening amount appears once in read-only detail, including credit openings',()=>{
 const debit={...party,openingBalance:100,balance:100};
 const credit={...party,openingBalance:100,openingBalanceType:'credit' as const,balance:-100};
 const a=getPartyBalanceReconciliation(debit,[],[]);
 const b=getPartyBalanceReconciliation(credit,[],[]);
 assert.equal(a.breakdown.openingDebit,100);
 assert.equal(a.breakdown.openingCredit,0);
 assert.equal(a.calculatedBalance,100);
 assert.equal(b.breakdown.openingDebit,0);
 assert.equal(b.breakdown.openingCredit,100);
 assert.equal(b.calculatedBalance,-100);
 assert.equal(a.breakdown.unclassifiedNet,0);
 assert.equal(b.breakdown.unclassifiedNet,0);
 const signed={...party,openingBalance:-100,openingBalanceType:'debit' as const,balance:-100};
 const x=getPartyBalanceReconciliation(signed,[],[]);
 assert.equal(x.breakdown.openingDebit,0);
 assert.equal(x.breakdown.openingCredit,100);
 assert.equal(x.calculatedBalance,-100);
 assert.equal(x.breakdown.unclassifiedNet,0);
});

test('drawer shows signed journal and unclassified residual, and never writes any account balances',()=>{
 const drawer=readFileSync(new URL('../src/components/BalanceReconciliationModal.tsx',import.meta.url),'utf8');
 assert.match(drawer,/صافي قيود اليومية والشيكات/);
 assert.match(drawer,/selectedResultForDetail\.breakdown\.journalNet/);
 assert.match(drawer,/selectedResultForDetail\.breakdown\.unclassifiedNet/);
 assert.doesNotMatch(drawer,/setPartyBalance\(|savePartyBalance\(/);
});
