import test from 'node:test';
import assert from 'node:assert/strict';
import {generateAccountStatement,generateEmployeeStatement} from '../src/utils/statementGenerator';
import {directoryStatementIndex} from '../src/utils/statementIndex';
import {employeePeriodRows} from '../src/utils/otherPartyPeriodReports';
import type {Employee,JournalEntry,Party,PaymentVoucher} from '../src/types';

const date='2026-12-28', id='acct-person';
const entry=(type:'customer'|'supplier'|'employee',code:string)=>({
 id:'je-mini-one',entryNumber:'JE-EXP-00000001',date,referenceType:'expense',referenceId:'exp-mini-one',
 description:'Expense invoice',createdAt:date+'T10:00:00Z',miniExpenseCounterpartyVersion:1,
 lines:[{accountCode:'5202',accountName:'Expense',debit:100,credit:0},
 {accountCode:'1101',accountName:'Cash',debit:0,credit:25},
 {accountCode:code,accountName:'Party',debit:0,credit:75,counterpartyType:type,counterpartyId:id}]
}) as unknown as JournalEntry;
const voucher={id:'pay-one',voucherNumber:'PAY-EXP-00000001-CASH',date,type:'payment',partyId:id,
 amount:25,baseAmount:25,relatedDocType:'expense',relatedDocId:'exp-mini-one',expensePaymentOrigin:'initial'} as PaymentVoucher;
test('new named expense affects each party by only the unpaid amount; indexed directory matches statement',()=>{
 for(const type of ['customer','supplier'] as const){
  const party={id,name:'Test party',type,code:type==='customer'?'CUST-0020':'SUPP-0020',balance:-75,openingBalance:0} as Party;
  const journalEntries=[entry(type,type==='customer'?'1201':'2101')];
  const source={invoices:[],purchases:[],purchaseReturns:[],salesReturns:[],printOrders:[],vouchers:[voucher],journalEntries};
  const result=generateAccountStatement({party,...source});
  assert.equal(result.closingBalance,-75);
  assert.equal(result.rows.length,1);
  const indexed=generateAccountStatement({party,...source,...directoryStatementIndex(source)(party)});
  assert.equal(indexed.closingBalance,-75);
  const unrelated=generateAccountStatement({party:{...party,id:'other'},...source});
  assert.equal(unrelated.closingBalance,0);
 }
});
test('employee expense residual is an entitlement in both employee statement and directory, not an advance',()=>{
 const employee={id,name:'Employee',status:'active',code:'EMP-0020'} as Employee;
 const journalEntries=[entry('employee','1104')],vouchers=[{...voucher,partyType:'employee' as const}];
 const result=generateEmployeeStatement({employee,journalEntries,vouchers});
 assert.equal(result.closingBalance,75);
 assert.equal(result.rows.length,1);
 assert.equal(result.totalAdvances,0);
 const rows=employeePeriodRows({employees:[employee],journalEntries,vouchers, invoices:[],purchases:[],purchaseReturns:[],salesReturns:[],employeeAdvances:[],employeeDeductions:[],employeeIncentives:[],payrollSheets:[],debtClearings:[]},{period:'all'} as any);
 assert.equal(rows[0].closing,75);
 const unmarked={...journalEntries[0],id:'unrelated'};
 assert.equal(generateEmployeeStatement({employee,journalEntries:[unmarked]}).closingBalance,0);
});
