import test from 'node:test';
import assert from 'node:assert/strict';
import {customerDisplaySnapshot,totalDigitsSize,formatCustomerAmount,cashierLedTextSize} from '../src/utils/customerDisplayData';

test('customer display shows only sold items, amounts, and currency',()=>{
 const data=customerDisplaySnapshot([
  {id:'1',itemName:'طباعة ورق A4',quantity:2310,unitPrice:.25,total:577.50,customerName:'SHOULD_NOT_APPEAR'},
  {id:'2',itemName:'شفافات',quantity:51,unitPrice:2,total:102},
  {id:'3',itemName:'',quantity:1,unitPrice:0,total:0}
 ] as any,679.50,'₪',true);
 assert.deepEqual(data,{
  type:'lobnan-customer-display-snapshot',
  active:true,
  items:[
   {name:'طباعة ورق A4',quantity:2310,price:.25,total:577.5},
   {name:'شفافات',quantity:51,price:2,total:102}
  ],amount:679.5,currency:'₪'
 });
 assert.equal(JSON.stringify(data).includes('SHOULD_NOT_APPEAR'),false);
});

test('no purchases or previous invoice content leak when POS is not a sale',()=>{
 const data=customerDisplaySnapshot([{id:'purchase',itemName:'مشتريات خاصة',quantity:10,unitPrice:2,total:20}],20,'₪',false);
 assert.deepEqual(data.items,[]);
 assert.equal(data.amount,0);
});

test('large totals scale down within a fixed box while short totals are larger',()=>{
 assert.equal(formatCustomerAmount(679.5),'679.50');
 assert.equal(formatCustomerAmount(12345678.9),'12,345,678.90');
 assert.equal(totalDigitsSize(100),72);
 assert.ok(totalDigitsSize(679.5)>=totalDigitsSize(12345678.9));
 assert.ok(totalDigitsSize(123456789123.12)<totalDigitsSize(100));
 assert.equal(cashierLedTextSize(679.5),45);
 assert.ok(cashierLedTextSize(123456789123.12)<cashierLedTextSize(679.5));
});

test('non-finite and malformed monetary values never render NaN or sensitive data',()=>{
 const data=customerDisplaySnapshot([{id:'1',itemName:'ورق',quantity:1,unitPrice:NaN,total:Infinity}],Infinity,'ILS-VERY-LONG-CURRENCY',true);
 assert.equal(data.items[0].price,0);
 assert.equal(data.items[0].total,0);
 assert.equal(data.amount,0);
 assert.equal(data.currency.length,12);
});

test('customer-facing snapshot limits long rows and name length',()=>{
 const data=customerDisplaySnapshot(Array.from({length:100},(_,i)=>({id:String(i),itemName:'x'.repeat(200),quantity:1,unitPrice:1,total:1})),100,'₪',true);
 assert.equal(data.items.length,60);
 assert.equal(data.items[0].name.length,140);
});
