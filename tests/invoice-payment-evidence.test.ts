import test from 'node:test';
import assert from 'node:assert/strict';
import {independentVouchers,businessVouchers,projectBusinessTreasury} from '../src/utils/businessDocumentProjection';
import {generateAccountStatement} from '../src/utils/statementGenerator';
import {isInvoicePaymentEvidence} from '../src/utils/invoicePaymentEvidence';
import type {Party,Invoice,PurchaseInvoice,PaymentVoucher,Treasury} from '../src/types';
const date='2026-12-03';
const party={id:'c1',code:'CUST-0002',type:'customer',name:'Customer',balance:500} as Party;
const voucher=(id:string,type:'receipt'|'payment',amount:number,extra:Partial<PaymentVoucher>={}):PaymentVoucher=>({id,type,amount,baseAmount:amount,date,partyId:party.id,partyName:party.name,paymentMethod:'cash',accountCode:type==='receipt'?'1201':'2101',treasuryAccountCode:'CASH-1101',voucherNumber:type==='receipt'?'RCT-2026-0001':'PAY-2026-0001',description:'',...extra});
test('registers exclude only invoice-origin evidence, preserve independent invoice-linked settlements',()=>{
 const rows=[voucher('vch-inv-1','receipt',300,{voucherNumber:'RCT-INV-0001',relatedDocType:'pos_sale',relatedDocId:'i1'}),voucher('vch-mini-2-cash','receipt',50,{relatedDocType:'sale',relatedDocId:'i2'}),voucher('vch-pur-1-bank','payment',3219,{voucherNumber:'PAY-PUR-0001-B',relatedDocType:'purchase',relatedDocId:'p1'}),voucher('vch-revision-1','receipt',100,{relatedDocType:'invoice_revision',relatedDocId:'i1'}),voucher('later-r','receipt',200,{referenceInvoiceId:'i1'}),voucher('later-p','payment',50,{relatedDocType:'purchase_settlement',relatedDocId:'p1'}),voucher('normal','receipt',5,{description:'دفعة فاتورة مبيعات INV-0001'})];
 const before=JSON.stringify(rows);
 assert.deepEqual(independentVouchers(rows).map(v=>v.id),['later-r','later-p','normal']);
 assert.equal(businessVouchers(rows).length,6);
 assert.equal(JSON.stringify(rows),before);
 assert.equal(isInvoicePaymentEvidence(rows[4]),false);
});
test('customer statement uses original invoice reference and final internal receipt, later linked receipt is independent',()=>{
 const inv={id:'i1',invoiceNumber:'INV-0001',date,customerId:party.id,customerName:party.name,type:'pos',items:[],subtotal:1000,discountTotal:0,taxRate:0,taxAmount:0,totalAmount:1000,baseTotalAmount:1000,paidAmount:500,basePaidAmount:500,receiptVoucherTotalBase:200,remainingAmount:500,paymentMethod:'cash',isAccountingPosted:true} as Invoice;
 const rows=[voucher('vch-inv-i1','receipt',300,{relatedDocType:'pos_sale',relatedDocId:'i1'}),voucher('later-r','receipt',200,{referenceInvoiceId:'i1',date:'2026-12-04'})];
 const s=generateAccountStatement({party,invoices:[inv],purchases:[],vouchers:rows});
 assert.deepEqual(s.rows.map(x=>x.referenceNumber),['INV-0001','INV-0001','RCT-2026-0001']);
 assert.deepEqual(s.rows.map(x=>x.runningBalance),[1000,700,500]);
 assert.equal(s.totalCredit,500);
});
test('purchase statement counts initial and later payment once, preserves signed balance',()=>{
 const supplier={...party,type:'supplier',id:'s1'} as Party;
 const purchase={id:'p1',invoiceNumber:'PUR-0001',date,supplierId:supplier.id,supplierName:'Supplier',counterpartyType:'supplier',counterpartyId:supplier.id,items:[],totalAmount:1000,baseTotalAmount:1000,subtotal:1000,paidAmount:500,basePaidAmount:500,paymentVoucherTotalBase:200,paymentMethod:'bank_transfer'} as PurchaseInvoice;
 const rows=[voucher('vch-pur-1-bank','payment',300,{partyId:supplier.id,relatedDocType:'purchase',relatedDocId:'p1'}),voucher('later-p','payment',200,{partyId:supplier.id,relatedDocType:'purchase_settlement',relatedDocId:'p1',date:'2026-12-04'})];
 const s=generateAccountStatement({party:supplier,invoices:[],purchases:[purchase],vouchers:rows});
 assert.deepEqual(s.rows.map(x=>x.referenceNumber),['PUR-0001','PUR-0001','PAY-2026-0001']);
 assert.deepEqual(s.rows.map(x=>x.runningBalance),[-1000,-700,-500]);
 assert.equal(s.totalDebit,500);
 const treasury={id:'bank',balance:500,transactions:[{id:'t1',referenceType:'purchase',referenceId:'p1',type:'withdrawal',amount:300,baseAmount:-300,date},{id:'t2',referenceType:'payment',referenceId:'later-p',type:'withdrawal',amount:200,baseAmount:-200,date:'2026-12-04'}]} as Treasury;
 assert.equal(projectBusinessTreasury(treasury,rows).length,2);
});
