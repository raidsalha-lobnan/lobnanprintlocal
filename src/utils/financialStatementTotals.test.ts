import test from 'node:test';
import assert from 'node:assert/strict';
import {financialStatementTotals} from './financialStatementTotals';
import type {Account} from '../types';
const a=(code:string,type:Account['type'],balance:number):Account=>({code,type,balance,name:code});
test('all accounts enter statements including owner, employee advance and settlement discounts',()=>{
 const accounts=[a('4101','revenue',500),a('4201','revenue',20),a('4299','revenue',15),a('4198','revenue',4),a('5101','expense',200),a('5205','expense',50),a('5299','expense',9),a('5298','expense',6),a('1104','asset',100),a('1101','asset',474),a('1501','asset',150),a('2101','liability',150),a('2190','liability',50),a('3101','equity',200),a('3102','equity',50)];
 // 539 revenue - 265 expense = 274; equity 250 + profit 274 + liabilities 200 = assets 724.
 const x=financialStatementTotals(accounts);
 assert.equal(x.totalRevenue,539);assert.equal(x.totalExpense,265);assert.equal(x.netProfit,274);
 assert.equal(x.grossProfit,300);assert.equal(x.totalAssets,724);assert.equal(x.totalLiabilities,200);assert.equal(x.totalEquity,524);assert.equal(x.balanceDifference,0);
 assert.equal(x.assetCurrent.find(a=>a.code==='1104')?.balance,100);
 assert.equal(x.otherRevenueTotal,35);assert.equal(x.settlementDiscountTotal,9);
 assert.equal(financialStatementTotals([...accounts,a('1999','asset',10)]).balanceDifference,10);
});
