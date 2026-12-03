import test from 'node:test';
import assert from 'node:assert/strict';
import {expensesForReport} from '../src/utils/operationalReportData';
import type {ExpenseItem} from '../src/types';
test('expense report matches register filters including item notes and excludes reversed records',()=>{
 const row=(id:string,date:string,category:ExpenseItem['category'],note:string)=>({id,date,category,categoryName:category,beneficiary:'Supplier',invoiceNumber:'EXP-'+id,expenseDetails:[{description:'Item',quantity:1,unitPrice:1,total:1,notes:note}],notes:''}) as ExpenseItem;
 const rows=[row('1','2026-12-03','rent','December'),row('2','2026-12-03','hospitality','December'),row('3','2026-11-30','rent','December'),{...row('4','2026-12-03','rent','December'),status:'reversed' as const}];
 assert.deepEqual(expensesForReport(rows,'2026-12-01','2026-12-31','rent','december').map(x=>x.id),['1']);
 assert.equal(expensesForReport(rows,'2026-12-01','2026-12-31','all','december').length,2);
 assert.equal(expensesForReport(rows,'','','rent','EXP-3').length,1);
});
