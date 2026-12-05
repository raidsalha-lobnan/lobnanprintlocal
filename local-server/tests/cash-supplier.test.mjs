import test from 'node:test';
import assert from 'node:assert/strict';
import {guardSupplierHierarchy,CASH_SUPPLIER_ID,CASH_SUPPLIER_NAME} from '../cash-supplier.mjs';
const general={id:CASH_SUPPLIER_ID,name:CASH_SUPPLIER_NAME,type:'supplier',code:'SUPP-0001',balance:0,openingBalance:0};
const child={id:'s1',name:'Vendor',type:'supplier',isSubCustomer:true,parentPartyId:CASH_SUPPLIER_ID,balance:0};
const db={query:async(sql,args)=>({rows:sql.startsWith('SELECT value FROM')?(args[1]===CASH_SUPPLIER_ID?[{value:general}]:[]):[]})};
const check=(entity,id,old,val,actor='admin',trusted=false)=>guardSupplierHierarchy(db,'w',{entity,id},old,val,actor,trusted);
test('general supplier is seeded only by server and cannot be edited/deleted or duplicated',async()=>{
 await check('parties',general.id,null,general,null,true);
 await assert.rejects(check('parties',general.id,null,general,null),/CASH_SUPPLIER_SERVER_ONLY/);
 await assert.rejects(check('parties',general.id,null,general),/CASH_SUPPLIER_SERVER_ONLY/);
 await assert.rejects(check('parties',general.id,general,{...general,balance:-10}),/CASH_SUPPLIER_IMMUTABLE/);
 await assert.rejects(check('parties',general.id,general,null),/CASH_SUPPLIER_IMMUTABLE/);
 await assert.rejects(check('parties','x',null,{...general,id:'x'}),/CASH_SUPPLIER_NAME_RESERVED/);
});
test('child identity is scoped to a valid main supplier, never reassigned or duplicated',async()=>{
 await check('parties',child.id,null,child);
 await check('parties',child.id,child,{...child,balance:-50});
 await assert.rejects(check('parties',child.id,null,{...child,parentPartyId:'missing'}),/SUPPLIER_PARENT_INVALID/);
 await assert.rejects(check('parties',child.id,child,{...child,parentPartyId:'missing'}),/SUPPLIER_PARENT_IMMUTABLE/);
 await assert.rejects(guardSupplierHierarchy({query:async(sql)=>({rows:sql.startsWith('SELECT value FROM')?[{value:general}]:[{record_id:'other',name:'Vendor'}]})},'w',{entity:'parties',id:child.id},null,child,'admin'),/SUB_SUPPLIER_ALREADY_EXISTS/);
});
test('cash supplier purchase remains fully paid; a separate PAY needs explicit proven payable',async()=>{
 const pur={supplierId:general.id,counterpartyId:general.id,totalAmount:100,paidAmount:100,paymentMethod:'cash'};
 await check('purchases','p',null,pur);
 await assert.rejects(check('purchases','p',null,{...pur,paidAmount:90}),/FULL_PAYMENT/);
 await check('purchases','p',null,{...pur,supplierId:child.id,counterpartyId:child.id,paidAmount:0,paymentMethod:'credit'});
 await assert.rejects(check('vouchers','v',null,{partyId:general.id,voucherNumber:'AUTO-PAYMENT'}),/ONLY_EXISTING_PAYABLE/);
 await check('vouchers','v',null,{partyId:general.id,voucherNumber:'AUTO-PAYMENT',
   partyType:'supplier',accountCode:'2101',paymentPurpose:'settle_existing_payable'});
 await assert.rejects(check('purchaseReturns','r',null,{supplierId:general.id,settlementType:'credit_balance'}),/CASH_REFUND/);
});
