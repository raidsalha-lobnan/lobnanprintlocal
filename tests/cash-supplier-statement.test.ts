import test from 'node:test';
import assert from 'node:assert/strict';
import {generateAccountStatement} from '../src/utils/statementGenerator';
import type {Party,PurchaseInvoice,PaymentVoucher} from '../src/types';
const parent={id:'pt-cash-supplier',type:'supplier',name:'مورد نقدي',code:'SUPP-0002',balance:0,openingBalance:0} as Party;
const child={id:'s1',type:'supplier',name:'Vendor A',code:'SUB-0001',balance:-75,openingBalance:0,isSubCustomer:true,parentPartyId:parent.id} as Party;
const other={...child,id:'s2',name:'Vendor B',code:'SUB-0002',balance:-60} as Party;
const pur=(id:string,party:Party,total:number,paid:number):PurchaseInvoice=>({id,invoiceNumber:'PUR-'+id,date:'2026-12-01',supplierId:party.id,supplierName:party.name,counterpartyId:party.id,counterpartyType:'supplier',totalAmount:total,paidAmount:paid,baseTotalAmount:total,basePaidAmount:paid,subtotal:total,exchangeRate:1,paymentMethod:paid?'cash':'credit',items:[]} as PurchaseInvoice);
const purchases=[pur('1',parent,100,100),pur('2',child,100,0),pur('3',other,60,0)];
const vouchers=[{id:'pay',voucherNumber:'PAY-0001',date:'2026-12-02',partyId:child.id,partyName:child.name,type:'payment',amount:25,baseAmount:25,paymentMethod:'cash'} as PaymentVoucher,{id:'vch-mini-linked',voucherNumber:'PAY-PUR-1',date:'2026-12-01',partyId:parent.id,partyName:parent.name,type:'payment',amount:100,baseAmount:100,paymentMethod:'cash',relatedDocType:'purchase',relatedDocId:'1'} as PaymentVoucher];
const args={invoices:[],purchases,vouchers};
test('supplier child statements match direct ID, group includes each child once, cash main remains zero',()=>{
 const direct=generateAccountStatement({...args,party:child});assert.equal(direct.closingBalance,-75);
 const main=generateAccountStatement({...args,party:parent});assert.equal(main.closingBalance,0);
 const scoped=generateAccountStatement({...args,party:parent,subCustomers:[child,other],subCustomerId:child.id,supplierHierarchy:true});
 assert.equal(scoped.closingBalance,-75);
 const all=generateAccountStatement({...args,party:parent,subCustomers:[child,other],subCustomerId:'all',supplierHierarchy:true});
 assert.equal(all.closingBalance,-135);assert.equal(all.totalCredit,260);assert.equal(all.totalDebit,125);
});
