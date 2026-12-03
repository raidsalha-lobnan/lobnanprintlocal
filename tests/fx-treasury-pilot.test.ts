import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTreasuryTransferPosting} from '../local-server/treasury-transfer-builder.compiled.mjs';
import {verifiedCurrencyIssueMinor} from '../src/utils/treasuryCurrencyBook';
const a=(code:string,balance:number)=>({id:'a'+code,value:{code,name:code,type:'asset',balance},version:1});
const t={id:'cash',name:'Cash',type:'cash_box',accountCode:'CASH-1101',status:'active',isDefault:true,currency:'ILS',balance:1350,currencyBalances:{ILS:1000,USD:100},transactions:[{id:"opening-usd",type:"deposit",currency:"USD",amount:100,baseAmount:350}]};
const bank={id:'bank',name:'Bank',type:'bank_account',accountCode:'CASH-1102',status:'active',balance:500,currencyBalances:{ILS:500},transactions:[]};
const rows={treasuries:[t,bank].map(value=>({id:value.id,value,version:1})),accounts:[a('1101',1350),a('1102',500)],journalEntries:[]};
const req={id:'trf-fx',operationType:'exchange',sourceTreasuryId:'cash',destTreasuryId:'cash',currencyCode:'USD',destinationCurrency:'ILS',amount:100,destinationAmount:360,exchangeRate:3.6,date:'2026-12-03',now:'2026-12-03T10:00:00Z'};
const pick=(changes:any[],e:string,id?:string)=>changes.find(c=>c.entity===e&&(!id||c.id===id))?.value;
test('sell USD within same cash box at 3.60, recognize gain without rewriting holdings',()=>{
 const c=buildTreasuryTransferPosting(rows,req);
 assert.deepEqual(pick(c,'treasuries','cash').currencyBalances,{ILS:1360,USD:0});
 assert.equal(pick(c,'treasuries','cash').balance,1360);
 assert.equal(pick(c,'accounts','a1101').balance,1360);
 assert.equal(pick(c,'accounts','account-fx-4198').balance,10);
 assert.equal(pick(c,'journalEntries').fxRealizedAmount,10);
 assert.equal(pick(c,'treasuries','cash').transactions.filter((t:any)=>t.referenceType==='transfer').length,2);
 assert.equal(pick(c,'journalEntries').lines.reduce((n:number,l:any)=>n+l.debit-l.credit,0),0);
 assert.equal(t.currencyBalances.USD,100);
});
test('same currency transfer carries original book value, not market price',()=>{
 const c=buildTreasuryTransferPosting(rows,{...req,operationType:'transfer',destTreasuryId:'bank',amount:40,exchangeRate:4});
 assert.equal(pick(c,'treasuries','cash').currencyBalances.USD,60);
 assert.equal(pick(c,'treasuries','cash').balance,1210);
 assert.equal(pick(c,'treasuries','bank').currencyBalances.USD,40);
 assert.equal(pick(c,'treasuries','bank').balance,640);
 assert.equal(pick(c,'journalEntries').fxRealizedAmount??0,0);
});
test('buy and sell recognize original foreign units and actual loss',()=>{
 const c=buildTreasuryTransferPosting(rows,{...req,destinationAmount:340,exchangeRate:3.4});
 assert.equal(pick(c,'accounts','account-fx-5298').balance,10);
 assert.equal(pick(c,'accounts','a1101').balance,1340);
 const buy=buildTreasuryTransferPosting(rows,{...req,currencyCode:'ILS',destinationCurrency:'JOD',amount:500,destinationAmount:100,exchangeRate:5});
 assert.deepEqual(pick(buy,'treasuries','cash').currencyBalances,{ILS:500,USD:100,JOD:100});
 assert.equal(pick(buy,'treasuries','cash').balance,1350);
 assert.equal(pick(buy,'journalEntries').fxRealizedAmount,0);
});
test('block insufficient currency and ambiguous multi-currency book balances',()=>{
 assert.throws(()=>buildTreasuryTransferPosting(rows,{...req,amount:101,destinationAmount:363.6}),/FX_INSUFFICIENT_NATIVE_BALANCE/);
 assert.throws(()=>buildTreasuryTransferPosting(rows,{...req,destinationAmount:359}),/FX_ACTUAL_RATE_MISMATCH/);
 assert.throws(()=>verifiedCurrencyIssueMinor({...t,balance:1850,currencyBalances:{ILS:1000,USD:100,JOD:100}} as any,'USD',1),/FX_BOOK_BASELINE_REVIEW/);
});

test('direct USD to JOD exchange uses two native legs and destination fair value, no ILS cash movement',()=>{
 const r={...req,destinationCurrency:'JOD',destinationAmount:71,exchangeRate:3.55,destinationExchangeRate:5};
 const c=buildTreasuryTransferPosting(rows,r);
 const cash=pick(c,'treasuries','cash');
 assert.deepEqual(cash.currencyBalances,{ILS:1000,USD:0,JOD:71});
 assert.equal(cash.balance,1355);assert.equal(pick(c,'accounts','account-fx-4198').balance,5);
 assert.equal(cash.transactions[0].exchangeRate,5);assert.equal(cash.transactions[1].exchangeRate,3.55);
 assert.equal(pick(c,'journalEntries').fxRealizedAmount,5);
 assert.throws(()=>buildTreasuryTransferPosting(rows,{...r,destinationExchangeRate:undefined}),/FX_DESTINATION_RATE_REQUIRED/);
 assert.throws(()=>buildTreasuryTransferPosting(rows,{...r,exchangeRate:3.5}),/FX_ACTUAL_RATE_MISMATCH/);
});
