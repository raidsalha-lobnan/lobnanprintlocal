import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import type {Party,Employee,ExpenseItem} from '../src/types';
import {paymentVoucherRecipientOptions,recipientTargetTitle} from '../src/utils/paymentVoucherRecipients';

const party=(id:string,code:string,name:string,type:Party['type'],extra:Partial<Party>={}):Party=>
 ({id,code,name,type,balance:0,phone:'',...extra});
const cashSupplier=party('pt-cash-supplier','SUPP-0001','مورد نقدي','supplier');
const supplier=party('vendor-2','SUPP-0002','سكاي برنت','supplier',{balance:8010});
const child=party('vendor-child','SUPP-0003','مورد فرعي','supplier',{isSubCustomer:true,parentPartyId:supplier.id});
const both=party('both','SUPP-0004','طرف مزدوج','both');
const cashCustomer=party('pt-old-cash','CUST-0001','زبون نقدي','customer');
const customer=party('customer-2','CUST-0002','عميل عادي','customer');
const deleted={...party('deleted','SUPP-0010','مورد محذوف','supplier'),_deleted:true} as Party;
const employees=[
 {id:'emp-1',code:'EMP-001',name:'موظف نشط',jobTitle:'مشرف',status:'active'},
 {id:'emp-2',code:'EMP-002',name:'موظف منتهية خدمته',jobTitle:'مدير',status:'terminated'}
] as Employee[];
const expenses=[
 {id:'exp-1',beneficiary:'شركة الكهرباء',categoryName:'مرافق',taxInvoiceNumber:'EXP-00000001',
   currency:'ILS',expensePostingVersion:1,remainingAmount:140,status:'unpaid'},
 {id:'exp-2',beneficiary:'مصروف مسدد',expensePostingVersion:1,remainingAmount:0},
 {id:'exp-3',beneficiary:'مصروف معكوس',expensePostingVersion:1,remainingAmount:12,status:'reversed'}
] as unknown as ExpenseItem[];
const people=[supplier,cashCustomer,customer,cashSupplier,both,child,deleted];

test('supplier picker displays every stored eligible supplier including protected cash supplier',()=>{
 const options=paymentVoucherRecipientOptions('supplier',people,employees,expenses);
 assert.deepEqual(options.map(o=>o.id),['pt-cash-supplier','vendor-2','vendor-child','both']);
 assert.deepEqual(options.map(o=>o.code),['SUPP-0001','SUPP-0002','SUPP-0003','SUPP-0004']);
 assert.equal(options[0].disabled,true);
 assert.match(options[0].subText||'',/لا يُصدر/);
 assert.equal(options[1].disabled,false);
 assert.equal(options[2].disabled,false);
 assert.equal(options[1].badge,'رصيد: 8010.00');
});
test('changing beneficiary type offers matching real directory only',()=>{
 const client=paymentVoucherRecipientOptions('customer',people,employees,expenses);
 assert.deepEqual(client.map(o=>o.id),['pt-old-cash','customer-2','both']);
 assert.equal(client[0].disabled,true);
 const staff=paymentVoucherRecipientOptions('employee',people,employees,expenses);
 assert.deepEqual(staff.map(o=>o.id),['emp-1','emp-2']);
 assert.equal(staff[0].disabled,false);
 assert.equal(staff[1].disabled,true);
 assert.deepEqual(paymentVoucherRecipientOptions('expense',people,employees,expenses).map(o=>o.id),['exp-1']);
 for(const target of ['supplier','customer','employee','expense'] as const)
  assert.ok(recipientTargetTitle(target).length>3);
});
test('voucher uses one same modal for supplier, client, staff advance and expense settlement',()=>{
 const src=readFileSync(new URL('../src/components/purchases/PaymentVoucherModal.tsx',import.meta.url),'utf8');
 const combobox=readFileSync(new URL('../src/components/common/AutocompleteCombobox.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(src,/OtherPaymentVoucherForm/);
 assert.match(src,/const recipientOptions=<AutocompleteCombobox/);
 assert.match(src,/key=\{paymentTarget\}/);
 assert.match(src,/allowQuickAdd=\{false\} showAllOnOpen/);
 assert.match(src,/setPaymentTarget\(next\);\s*setRecipientId\(''\)/);
 assert.match(src,/onChangeText=\{text=>\{/);
 assert.match(src,/if\(paymentTarget==='supplier'&&effectiveSupplier\)/);
 assert.match(src,/createCounterpartyPaymentAtomic\(\{/);
 assert.match(src,/addEmployeeAdvance\(selectedEmployee.id/);
 assert.match(src,/settleExpense\(selectedExpense.id/);
 assert.match(src,/if\(postedVoucher&&action!=='save'\)/);
 assert.match(combobox,/if\(item.disabled\)return/);
 assert.match(combobox,/aria-disabled=\{item.disabled/);
});
