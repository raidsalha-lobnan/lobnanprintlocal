import test from 'node:test';
import assert from 'node:assert/strict';
import {inventoryCategoryOptions, sortInventoryForDisplay} from './inventoryDisplayOrder';

const stock = [
  {id:'5',code:'B-0010',name:'Ten',category:'b'},
  {id:'3',code:'A-0003',name:'Third',category:'a'},
  {id:'1',code:'A-0001',name:'First',category:'a'},
  {id:'4',code:'B-0002',name:'Two',category:'b'},
  {id:'2',code:'A-0002',name:'Second',category:'a'},
  {id:'6',code:'X-0001',name:'Legacy',category:'legacy'},
];
const groups = [{id:'b',name:'Group B'}, {id:'a',name:'Group A'}];

test('inventory is globally ordered by natural SKU irrespective of insertion and category order',()=>{
  const ordered=sortInventoryForDisplay(stock);
  assert.deepEqual(ordered.map(x=>x.id),['1','2','3','4','5','6']);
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
