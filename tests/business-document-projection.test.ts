import test from 'node:test';
import assert from 'node:assert/strict';
import {businessClearings,businessExpenses,businessPayrolls,businessVouchers,projectBusinessTreasury} from '../src/utils/businessDocumentProjection';
import {projectBusinessStockMovements,businessStockRunningBalance} from '../src/utils/stockMovementProjection';
import {generateAccountStatement,generateEmployeeStatement} from '../src/utils/statementGenerator';
import type {DebtClearingRecord,ExpenseItem,PayrollSheet,PaymentVoucher,Treasury,Party,Invoice,Employee} from '../src/types';
const original={id:'c1',clearingNumber:'CLR-00000001',date:'2026-11-01',transferVersion:2,amount:100,currency:'ILS',customerId:'a',supplierId:'b',creditPartyType:'customer',debitPartyType:'supplier'} as DebtClearingRecord;
const reversed={...original,id:'rev',date:'2026-12-01',customerId:'b',supplierId:'a',creditPartyType:'supplier',debitPartyType:'customer',reversesId:'c1'} as DebtClearingRecord;
const final={...original,id:'c2',amount:75,replacesId:'c1'};
test('clearing amendment and deletion hide only exact inverse pairs and keep final approved document',()=>{
 assert.deepEqual(businessClearings([original,reversed,final]),[final]);
 assert.deepEqual(businessClearings([original,reversed]),[]);
 assert.equal(businessClearings([original,{...reversed,amount:99}]).length,2);
 const party={id:'a',type:'customer',name:'A',balance:0} as Party;
 const stmt=generateAccountStatement({party,invoices:[],vouchers:[],purchases:[],debtClearings:[original,reversed,final]});
 assert.equal(stmt.rows.length,1);assert.equal(stmt.totalCredit,75);assert.equal(stmt.closingBalance,-75);
});
test('revised sales invoice payment is final, not duplicated by internal voucher',()=>{
 const party={id:'a',type:'customer',name:'A',balance:50} as Party;
 const inv={id:'sale',invoiceNumber:'INV-1',date:'2026-11-01',customerId:'a',customerName:'A',totalAmount:750,baseTotalAmount:750,paidAmount:700,basePaidAmount:700,remainingAmount:50,items:[],isAccountingPosted:true,workflowStatus:'new',status:'partial',paymentMethod:'cash'} as Invoice;
 const revision={id:'vch-revision-x',voucherNumber:'REV-X',date:'2026-12-01',partyId:'a',type:'payment',amount:100,baseAmount:100,relatedDocType:'invoice_revision',relatedDocId:'sale'} as PaymentVoucher;
 const stmt=generateAccountStatement({party,invoices:[inv],purchases:[],vouchers:[revision]});
 assert.equal(stmt.totalDebit,750);assert.equal(stmt.totalCredit,700);assert.equal(stmt.closingBalance,50);
 assert.ok(!stmt.rows.some(r=>r.id===revision.id));
 assert.equal(generateAccountStatement({party,invoices:[],purchases:[],vouchers:[revision]}).rows.length,0);
});
test('cancelled expense and payroll do not reappear in operating reports; real refund stays visible',()=>{
 const exp={id:'e',status:'reversed',reversalKind:'entry_error'} as ExpenseItem;
 const sheet={id:'p',status:'reversed',createdAt:'2026-11-01',reversedAt:'2026-12-01',items:[{employeeId:'emp',isIncluded:true,basicSalary:200,advancesDeducted:20,netSalary:180}]} as PayrollSheet;
 const v=(id:string,kind:string,relatedDocId:string)=>({id,relatedDocType:kind,relatedDocId} as PaymentVoucher);
 const vouchers=[v('p1','payroll','p'),v('p2','payroll_reversal','p'),v('e1','expense_settlement','e'),v('e2','expense_error_reversal','e'),v('real','expense_refund','real-exp')];
 assert.equal(businessExpenses([exp]).length,0);assert.equal(businessPayrolls([sheet]).length,0);
 assert.deepEqual(businessVouchers(vouchers,[exp],[sheet]).map(x=>x.id),['real']);
 const result=generateEmployeeStatement({employee:{id:'emp',name:'Employee',code:'EMP-1'} as Employee,payrollSheets:[sheet]});
 assert.equal(result.rows.length,0);assert.equal(result.closingBalance,0);
});
test('treasury deletion and amendment net effects without modifying source ledger or suppressing real return',()=>{
 const tx=(id:string,type:string,amount:number,referenceType:string,ref:string,date:string,extra={})=>({id,treasuryId:'cash',treasuryName:'Cash',date,type,amount,currency:'USD',baseAmount:amount*3.5,exchangeRate:3.5,balanceAfter:0,referenceType,referenceId:ref,description:id,...extra});
 const rows=[tx('del','withdrawal',10,'invoice_delete','gone','2026-12-02',{originalTransactionId:'old'}),tx('old','deposit',10,'pos_sale','gone','2026-11-01'),tx('delta','withdrawal',20,'invoice','live','2026-12-01',{notes:'revision-id'}),tx('sale','deposit',100,'pos_sale','live','2026-11-02'),tx('return','withdrawal',5,'sales_return','real','2026-12-03')];
 const treasury={id:'cash',balance:262.5,transactions:rows} as unknown as Treasury;
 const snapshot=JSON.stringify(rows),actual=projectBusinessTreasury(treasury);
 assert.deepEqual(actual.map(x=>x.id),['return','sale']);assert.equal(actual[1].actualAmount,80);
 assert.equal(actual[0].balanceAfter,262.5);assert.equal(actual[1].balanceAfter,280);
 assert.equal(JSON.stringify(rows),snapshot);
});
test('stock cancellation exact pair and corrected return preserve net and current running quantities',()=>{
 const raw=[
 {id:'old',itemId:'i',type:'out_sale',quantity:1,totalValue:90,date:'2026-11-01',referenceNumber:'TEMP-deleted'},
 {id:'cancel',itemId:'i',type:'in_adjustment',quantity:1,totalValue:90,date:'2026-12-01',referenceType:'invoice_correction',sourceInvoiceId:'deleted',correctionGroupId:'c',internalCorrection:true,approvedRevision:true},
 {id:'return1',itemId:'i',type:'in_return',quantity:2,totalValue:180,date:'2026-11-02'},
 {id:'undo',itemId:'i',type:'out_adjustment',quantity:2,totalValue:180,date:'2026-12-02',referenceType:'sales_return_correction',originalMovementId:'return1',internalCorrection:true,cashierRevisionId:'r'},
 {id:'return2',itemId:'i',type:'in_return',quantity:3,totalValue:270,date:'2026-12-02'}];
 const data=projectBusinessStockMovements(raw,[]);
 assert.deepEqual(data.map(x=>x.id),['return2']);
 assert.equal(businessStockRunningBalance(data,10)[0].balanceBefore,7);
 assert.equal(raw.length,5);
});

test('amended voucher register shows only the final effective treasury movement; cancellation retains no false receipt',()=>{
 const tx=(id:string,type:string,amount:number,referenceType:string,originalTransactionId?:string)=>({
  id,treasuryId:'t',treasuryName:'Cash',date:'2026-12-02',type,amount,currency:'ILS',baseAmount:type==='deposit'?amount:-amount,exchangeRate:1,balanceAfter:0,
  referenceType,referenceId:'voucher-A',description:id,originalTransactionId});
 const original=tx('initial','deposit',100,'receipt');
 const rev1=tx('inv-1','withdrawal',100,'voucher_amendment','initial');
 const replacement1=tx('post-1','deposit',160,'receipt');
 const rev2=tx('inv-2','withdrawal',160,'voucher_amendment','post-1');
 const replacement2=tx('post-2','deposit',120,'receipt');
 const rows=[replacement2,rev2,replacement1,rev1,original];
 const t={id:'t',balance:1120,transactions:rows} as unknown as Treasury;
 const before=JSON.stringify(t);
 assert.deepEqual(projectBusinessTreasury(t).map(x=>x.id),['post-2']);
 assert.equal(projectBusinessTreasury(t)[0].balanceAfter,1120);
 assert.equal(JSON.stringify(t),before);
 const reversed={...t,balance:1000,transactions:[tx('cancel','withdrawal',120,'voucher_reversal','post-2'),...rows]} as unknown as Treasury;
 assert.deepEqual(projectBusinessTreasury(reversed),[]);
});
