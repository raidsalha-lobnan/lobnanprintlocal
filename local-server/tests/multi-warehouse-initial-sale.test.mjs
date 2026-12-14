import test from 'node:test';
import assert from 'node:assert/strict';
import {planInitialSaleWarehouseStock,resolveInitialSaleWarehouse} from '../multi-warehouse-initial-sale.mjs';
const warehouses=[
 {id:'wh-main',name:'Main',branchId:'b1',status:'active'},
 {id:'wh-back',name:'Back',branchId:'b1',status:'active'}
];
const invoice={id:'inv-pos-one',warehouseId:'wh-main',warehouse:'Main',branchId:'b1'};
const item={id:'sku1',stockQuantity:8,warehouseStock:{'wh-main':6,'wh-back':2},
  warehouseStocks:{Main:6,Back:2}};

test('multiple warehouse sale updates ONLY the selected holding and preserves BOTH registered maps',()=>{
 const original=structuredClone(item);
 const plan=planInitialSaleWarehouseStock(invoice,warehouses,item,2);
 assert.equal(plan.stockQuantity,6);
 assert.equal(plan.warehouseBalanceBefore,6);
 assert.equal(plan.warehouseBalanceAfter,4);
 assert.equal(plan.warehouseName,'Main');
 assert.equal(plan.warehouseId,'wh-main');
 assert.deepEqual(plan.warehouseStock,{'wh-main':4,'wh-back':2});
 assert.deepEqual(plan.warehouseStocks,{Main:4,Back:2});
 assert.deepEqual(item,original,'never mutate locked PostgreSQL baseline');
});

test('a complete single canonical map is enough to prove totals and create consistent mirrors',()=>{
 const plan=planInitialSaleWarehouseStock(invoice,warehouses,
   {stockQuantity:8,warehouseStock:{'wh-main':6,'wh-back':2}},2);
 assert.deepEqual(plan.warehouseStock,{'wh-main':4,'wh-back':2});
 assert.deepEqual(plan.warehouseStocks,{Main:4,Back:2});
});

test('registered names alone are accepted when complete and match authoritative aggregate',()=>{
 const plan=planInitialSaleWarehouseStock(invoice,warehouses,
   {stockQuantity:0,warehouseStocks:{Main:0,Back:0}},5);
 assert.equal(plan.stockQuantity,-5);
 assert.deepEqual(plan.warehouseStock,{'wh-main':-5,'wh-back':0});
});

test('unproven multi warehouse sale is blocked without guessing from first warehouse',()=>{
 for(const invalid of [
  {stockQuantity:8},
  {stockQuantity:8,warehouseStock:{'wh-main':8}},
  {stockQuantity:8,warehouseStocks:{Main:8}},
  {stockQuantity:8,warehouseStock:{'wh-main':6,'wh-back':2,ghost:0}},
  {stockQuantity:8,warehouseStock:{'wh-main':9,'wh-back':0}},
  {stockQuantity:8,warehouseStock:{'wh-main':6,'wh-back':2},warehouseStocks:{Main:8,Back:0}},
  {stockQuantity:8,warehouseStock:{'wh-main':6,'wh-back':NaN}}
 ])assert.throws(()=>planInitialSaleWarehouseStock(invoice,warehouses,invalid,2),
   /INITIAL_POSTING_WAREHOUSE_/);
});

test('wrong warehouse name, ID, branch or inactive directory is rejected before posting',()=>{
 for(const candidate of [
  {...invoice,warehouseId:'wh-missing'},
  {...invoice,warehouse:'Back'},
  {...invoice,warehouseId:'wh-back',warehouse:'Main'},
  {...invoice,branchId:'b2'},
  {...invoice,branchId:undefined},
  {...invoice,warehouseId:undefined,warehouse:'unknown'}
 ])assert.throws(()=>resolveInitialSaleWarehouse(candidate,warehouses),
   /INITIAL_POSTING_WAREHOUSE_/);
 assert.throws(()=>resolveInitialSaleWarehouse(invoice,
   [{...warehouses[0],status:'inactive'},warehouses[1]]),/INITIAL_POSTING_WAREHOUSE_INACTIVE/);
 assert.throws(()=>resolveInitialSaleWarehouse(invoice,
   [warehouses[0],{...warehouses[1],name:'Main'}]),/INITIAL_POSTING_WAREHOUSE_DIRECTORY_AMBIGUOUS/);
});
