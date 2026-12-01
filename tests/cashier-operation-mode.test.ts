import test from 'node:test';
import assert from 'node:assert/strict';
import {CASHIER_OPERATION_ORDER as order,CASHIER_OPERATION_META as meta,nextCashierOperation,cashierSwitchGuard,cashierSettlement} from '../src/utils/cashierOperationMode';
test('one button cycles all four modes, respecting actual permissions',()=>{
 const all=new Set(order);let mode=order[0] as typeof order[number];
 for(const next of [...order.slice(1),order[0]]){mode=nextCashierOperation(mode,all);assert.equal(mode,next);}
 assert.equal(nextCashierOperation('sale',new Set(['sale','purchase'])),'purchase');
 assert.equal(nextCashierOperation('purchase',new Set(['sale','purchase'])),'sale');
 assert.equal(nextCashierOperation('sale',new Set(['sale'])),'sale');
});
test('each operation has its own posting direction and price source',()=>{
 assert.deepEqual(order.map(k=>[meta[k].stock,meta[k].settlement,meta[k].price]),[['out','receipt','sale'],['in','payment','originalSale'],['in','payment','purchase'],['out','receipt','originalPurchase']]);
 assert.equal(new Set(order.map(k=>meta[k].prefix)).size,4);
});
test('switch cannot convert an unsaved or already posted sale',()=>{
 const initial={saving:false,editingPosted:false,hasUnsavedInput:false,heldConfirmed:false};
 assert.equal(cashierSwitchGuard(initial),'allowed');
 assert.equal(cashierSwitchGuard({...initial,hasUnsavedInput:true}),'hold-required');
 assert.equal(cashierSwitchGuard({...initial,hasUnsavedInput:true,heldConfirmed:true}),'allowed');
 assert.equal(cashierSwitchGuard({...initial,saving:true}),'blocked');
 assert.equal(cashierSwitchGuard({...initial,editingPosted:true}),'blocked');
});
test('default is credit, independently from counterparty and actual payment direction',()=>{
 assert.deepEqual(cashierSettlement(0,0,100),{paymentMethod:'credit',paidAmount:0,remainingAmount:100});
 assert.equal(cashierSettlement(30,0,100).remainingAmount,70);
 assert.equal(cashierSettlement(20,80,100).remainingAmount,0);
 assert.throws(()=>cashierSettlement(110,0,100));
});
