import test from 'node:test';
import assert from 'node:assert/strict';
import {expenseNetForPeriod,expenseBaseAmount} from '../src/utils/expenseReportAmounts';
import {expensesForReport} from '../src/utils/operationalReportData';
import type {ExpenseItem} from '../src/types';
test('expense report converts currency and preserves recognition and reversal dates',()=>{
 const expense={id:'e',date:'2026-11-01',amount:100,currency:'USD',exchangeRate:3.5,baseAmount:350,status:'reversed',reversedAt:'2026-12-01'} as ExpenseItem;
 assert.equal(expenseBaseAmount(expense),350);
 assert.equal(expenseNetForPeriod(expense,'2026-11-01','2026-11-30'),350);
 assert.equal(expenseNetForPeriod(expense,'2026-12-01','2026-12-31'),-350);
 assert.equal(expenseNetForPeriod(expense),0);
 assert.equal(expensesForReport([expense],'2026-12-01','2026-12-31').length,0);
});
