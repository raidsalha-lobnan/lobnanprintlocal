import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveCustomerItemPrice,customerSpecialPriceMap,itemCustomerPriceRows,mirrorPartyPrices,mirrorItemPrices} from '../src/utils/customerItemPricing';
import type {InventoryItem,Party} from '../src/types';
const item={id:'item-1',code:'PRI-001',name:'حالة فسفوري أصفر',sellingPrice:100,customerSpecialPrices:[{customerId:'c1',price:59.97}]} as InventoryItem;
const customer={id:'c1',code:'CUST-002',name:'عميل محدد',specialPrices:{'item-1':60}} as Party;
test('explicit customer price wins over conflicting legacy item price in every tier',()=>{
 for(const tier of ['retail','wholesale','special'] as const){
  const result=resolveCustomerItemPrice(item,[customer],customer.id,tier);
  assert.equal(result.price,60);assert.equal(result.isSpecialPrice,true);
 }
 assert.equal(customerSpecialPriceMap(customer,[item])['item-1'],60);
});
test('new price is applied before the customer context finishes updating',()=>{
 const updated={...customer,specialPrices:{'item-1':65}};
 assert.equal(resolveCustomerItemPrice(item,[customer],customer.id,'retail',updated).price,65);
});
test('legacy item-card price still works when there is no explicit customer price',()=>{
 assert.equal(resolveCustomerItemPrice(item,[{...customer,specialPrices:{}}],customer.id).price,59.97);
});
test('main customer price inherited by branch unless branch has its own price; cash uses normal price',()=>{
 const sub={id:'sub',code:'SUB-01',name:'فرع',isSubCustomer:true,parentPartyId:customer.id} as Party;
 assert.equal(resolveCustomerItemPrice(item,[customer,sub],sub.id).price,60);
 assert.equal(resolveCustomerItemPrice(item,[customer,{...sub,specialPrices:{'item-1':61}}],sub.id).price,61);
 assert.equal(resolveCustomerItemPrice(item,[customer],'CUST-0001').price,100);
});
test('legacy profile code keys and explicit zero are preserved',()=>{
 const c={...customer,specialPrices:{'pri-001':60}};
 assert.equal(resolveCustomerItemPrice(item,[c],c.id).price,60);
 assert.equal(customerSpecialPriceMap(c,[item])['item-1'],60);
 assert.equal(resolveCustomerItemPrice(item,[{...c,specialPrices:{'item-1':0}}],c.id).price,0);
});

test('both editors use the same price and both directions update or delete the same pair',()=>{
 const other={id:'c2',name:'آخر',code:'CUST-003',specialPrices:{'item-1':80}} as Party;
 const rows=itemCustomerPriceRows(item,[customer,other]);
 assert.equal(rows.find(r=>r.customerId==='c1')?.price,60);
 const changed=mirrorPartyPrices(customer,[item],'2026-11-30');
 assert.equal(changed[0].customerSpecialPrices?.[0].price,60);
 const edited={...item,customerSpecialPrices:[{customerId:'c1',price:70},{customerId:'c2',price:80}]};
 assert.deepEqual(mirrorItemPrices(edited,[customer,other]).map(p=>p.specialPrices),[{'item-1':70}]);
 assert.deepEqual(mirrorItemPrices({...item,customerSpecialPrices:[]},[customer])[0].specialPrices,{});
 assert.deepEqual(mirrorPartyPrices({...customer,specialPrices:{}},[item],'2026-11-30')[0].customerSpecialPrices,[]);
});
