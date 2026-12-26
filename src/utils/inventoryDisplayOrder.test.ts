import test from 'node:test';
import assert from 'node:assert/strict';
import {inventoryCategoryOptions, sortInventoryForDisplay,sortInventoryForSales} from './inventoryDisplayOrder';

const stock = [
  {id:'5',code:'B-0010',name:'Ten',category:'b'},
  {id:'3',code:'A-0003',name:'Third',category:'a'},
  {id:'1',code:'A-0001',name:'First',category:'a'},
  {id:'4',code:'B-0002',name:'Two',category:'b'},
  {id:'2',code:'A-0002',name:'Second',category:'a'},
  {id:'6',code:'X-0001',name:'Legacy',category:'legacy'},
];
const groups = [{id:'b',name:'Group B'}, {id:'a',name:'Group A'}];

test('inventory follows configured category order then natural SKU',()=>{
  const ordered=sortInventoryForDisplay(stock,groups);
  assert.deepEqual(ordered.map(x=>x.id),['4','5','1','2','3','6']);
  assert.deepEqual(stock.map(x=>x.id),['5','3','1','4','2','6']);
});
test('filtering categories retains ascending SKU',()=>{
  assert.deepEqual(sortInventoryForDisplay(stock.filter(x=>x.category!=='a')).map(x=>x.id),['4','5','6']);
});
test('filter choices include configured and legacy groups with counts',()=>{
  assert.deepEqual(inventoryCategoryOptions(stock,groups,{legacy:{name:'Legacy Items'}}),[
    {id:'b',name:'Group B',count:2},
    {id:'a',name:'Group A',count:3},
    {id:'legacy',name:'Legacy Items',count:1}
  ]);
});
test('empty inventory keeps configured groups available for filtering',()=>{
  assert.equal(inventoryCategoryOptions([],groups).length,2);
});

test('un-padded and missing codes have deterministic order without changing stock records',()=>{
 const rows=[{id:'44',code:'PRI-44',name:'new'},{id:'10',code:'PRI-10',name:'ten'},
  {id:'2',code:'PRI-2',name:'two'},{id:'1',code:'PRI-1',name:'one'},{id:'legacy',code:'',name:'legacy'}];
 const before=JSON.stringify(rows);
 const ordered=sortInventoryForDisplay(Object.freeze(rows));
 assert.deepEqual(ordered.map(item=>item.id),['1','2','10','44','legacy']);
 assert.equal(JSON.stringify(rows),before);
 for(const item of ordered)assert.equal(item,rows.find(row=>row.id===item.id));
});

test('printing first, followed by other approved categories; sales ranking is a separate immutable view',()=>{
 const rows=[
  {id:'acc',category:'office_supplies',name:'Accessory',code:'ACC-1'},
  {id:'p10',category:'print_raw',name:'Print 10',code:'PRI-10'},
  {id:'book',category:'stationery',name:'Book',code:'BOK-1'},
  {id:'p2',category:'print_raw',name:'Print 2',code:'PRI-2'},
 ];
 const ordered=sortInventoryForDisplay(Object.freeze(rows));
 assert.deepEqual(ordered.map(x=>x.id),['p2','p10','book','acc']);
 const frequency=new Map([['acc',8],['p10',3],['book',3]]);
 assert.deepEqual(sortInventoryForSales(ordered,frequency).map(x=>x.id),['acc','p10','book','p2']);
 assert.deepEqual(ordered.map(x=>x.id),['p2','p10','book','acc']);
 assert.equal(rows[0].id,'acc');
});
