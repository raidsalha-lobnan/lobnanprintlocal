import test from 'node:test';
import assert from 'node:assert/strict';
import {directoryStatementIndex} from '../src/utils/statementIndex';
import {generateAccountStatement} from '../src/utils/statementGenerator';

test('directory index preserves complete statements, including paired workshop orders, child vouchers and journals',()=>{
 const date='2026-12-01';
 const parties=[
  {id:'parent',type:'customer',name:'العميل'},
  {id:'child',type:'customer',name:'فرع',parentPartyId:'parent',isSubCustomer:true},
  {id:'supplier',type:'supplier',name:'المورد'},{id:'both',type:'both',name:'مشترك'}
 ];
 const source:any={
   invoices:[{id:'sale',customerId:'parent',subCustomerName:'فرع',invoiceNumber:'INV-1',date,items:[],totalAmount:30,paidAmount:0,printJobId:'job'},
    {id:'other',counterpartyId:'supplier',counterpartyType:'supplier',invoiceNumber:'INV-2',date,totalAmount:7,items:[]},
    {id:'both',customerId:'both',invoiceNumber:'INV-3',date,totalAmount:55,items:[]}],
   vouchers:['parent','child','supplier','both'].map((partyId,i)=>({id:'v'+i,type:'receipt',date,partyId,subCustomerId:i===0?'child':undefined,voucherNumber:'RCT-'+(i+1),amount:5})),
   purchases:[{id:'pur',supplierId:'supplier',date,invoiceNumber:'PUR-1',totalAmount:50,items:[]}],
   printOrders:[{customerId:'parent',id:'job',status:'delivered',date,totalAmount:30}],
   purchaseReturns:[],salesReturns:[],debtClearings:[],
   journalEntries:['invoice','cheque','manual'].map((referenceType,i)=>({id:'j'+i,entryNumber:'JE-'+i,date,referenceType,description:'العميل',lines:[{accountCode:'1201',counterpartyId:'parent',debit:2,credit:0}]}))
 };
 const indexed=directoryStatementIndex(source);
 for(const party of parties){
  const args={...source,party,subCustomers:[parties[1]],subCustomerId:party.isSubCustomer?party.id:undefined};
  const before=generateAccountStatement(args);
  const after=generateAccountStatement({...args,...indexed(args.party)});
  assert.deepEqual({...after,statementDate:''},{...before,statementDate:''});
 }
});
