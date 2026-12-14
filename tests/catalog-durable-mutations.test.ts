import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {recordKey,type ProposedChange,type JsonObject} from '../src/sync-next/types';

const context=()=>readFileSync(new URL('../src/context/AccountingContext.tsx',import.meta.url),'utf8');
const view=(file:string)=>readFileSync(new URL('../src/components/'+file,import.meta.url),'utf8');

test('inventory + opening movement + customer price save as one atomic offline command and survive reload',async()=>{
  const workspace='catalog-'+crypto.randomUUID(),namespace='catalog-'+crypto.randomUUID();
  const local=new LocalSyncDb(workspace,namespace);
  const id='inv-'+crypto.randomUUID(),move='sm-'+crypto.randomUUID(),party='pt-'+crypto.randomUUID();
  const changes:ProposedChange[]=[
    {entity:'inventory',id,value:{id,code:'SKU-101',name:'Poster',stockQuantity:10}},
    {entity:'stockMovements',id:move,value:{id:move,itemId:id,type:'in_opening',
      quantity:10,balanceBefore:0,balanceAfter:10}},
    {entity:'parties',id:party,value:{id:party,customerSpecialPrices:[{itemId:id,price:35}]}}
  ];
  const command=await local.enqueue(changes,'catalog-create-'+crypto.randomUUID());
  const pending=await local.pending();
  assert.equal(pending.length,1);
  assert.equal(pending[0].id,command.id);
  assert.equal(pending[0].changes.length,3);
  assert.deepEqual(new Set(pending[0].changes.map(x=>x.entity)),
    new Set(['inventory','stockMovements','parties']));
  await local.close();
  const resumed=new LocalSyncDb(workspace,namespace);
  assert.equal((await resumed.pending()).length,1);
  const visible=await resumed.listVisibleGrouped(['inventory','stockMovements','parties']);
  assert.equal(visible.inventory[0].value?.id,id);
  assert.equal(visible.stockMovements[0].value?.itemId,id);
  assert.equal(visible.parties[0].value?.id,party);
  await resumed.ack(command.id,pending[0].changes.map(c=>({...c,version:1})));
  assert.equal((await resumed.pending()).length,0);
  assert.equal((await resumed.listVisibleGrouped(['stockMovements'])).stockMovements.length,1);
  await resumed.close();
});

test('wrong inventory baseline blocks BOTH sides of stock adjustment without changing outbox',async()=>{
  const workspace='stock-'+crypto.randomUUID(),namespace='stock-'+crypto.randomUUID();
  const local=new LocalSyncDb(workspace,namespace);
  const id='inv-'+crypto.randomUUID(),source={id,code:'S-1',stockQuantity:3};
  const initial=await local.enqueue([{entity:'inventory',id,value:source}]);
  await local.ack(initial.id,[{entity:'inventory',id,value:source,version:1}]);
  const adjustId='sm-'+crypto.randomUUID();
  const changes:ProposedChange[]=[
    {entity:'inventory',id,value:{...source,stockQuantity:8}},
    {entity:'stockMovements',id:adjustId,value:{id:adjustId,itemId:id,
      type:'in_adjustment',quantity:5,balanceBefore:3,balanceAfter:8}}
  ];
  const wrong=new Map<string,JsonObject|null>([
    [recordKey('inventory',id),{...source,stockQuantity:99}],
    [recordKey('stockMovements',adjustId),null]
  ]);
  await assert.rejects(
    ()=>local.enqueue(changes,'stock-adjust-'+crypto.randomUUID(),undefined,undefined,wrong),
    /PURCHASE_CONCURRENT_MODIFICATION_REOPEN/
  );
  assert.equal((await local.pending()).length,0);
  const before=await local.listVisibleGrouped(['inventory','stockMovements']);
  assert.equal(before.inventory[0].value?.stockQuantity,3);
  assert.equal(before.stockMovements.length,0);
  const expected=new Map<string,JsonObject|null>([
    [recordKey('inventory',id),source],
    [recordKey('stockMovements',adjustId),null]
  ]);
  const saved=await local.enqueue(changes,'stock-adjust-'+crypto.randomUUID(),
    undefined,undefined,expected);
  const pending=await local.pending();
  assert.equal(pending.length,1);
  assert.equal(pending[0].id,saved.id);
  assert.equal(pending[0].changes.length,2);
  assert.equal((await local.listVisibleGrouped(['stockMovements'])).stockMovements.length,1);
  await local.close();
});

test('all catalog UI paths wait for local save before success and never post an independent stock ledger',()=>{
 const source=context();
 const take=(a:string,b:string)=>{
   const start=source.indexOf(a),end=source.indexOf(b,start);
   assert.ok(start>=0&&end>start,'missing code boundary '+a);
   return source.slice(start,end);
 };
 const add=take('const addInventoryItem =','const commitCustomerPriceMirrors=');
 assert.match(add,/await queueCatalogBundle\('inventory',changes\)/);
 assert.ok(add.indexOf('await queueCatalogBundle')<add.indexOf('setInventory(prev'));
 assert.ok(add.indexOf('await queueCatalogBundle')<add.indexOf('setStockMovements(prev'));
 assert.doesNotMatch(add,/void queueCanonicalChanges|pushToServerSync\(/);
 const prices=take('const commitCustomerPriceMirrors=','const updateInventoryItem=');
 assert.match(prices,/await queueCatalogBundle\('inventory-pricing',changes\)/);
 assert.ok(prices.indexOf('await queueCatalogBundle')<prices.indexOf('setParties(prev'));
 const update=take('const updateInventoryItem=','const deleteInventoryItem=');
 assert.match(update,/await pushDeltaToServer\('inventory','upsert',merged\)/);
 assert.ok(update.indexOf('await pushDeltaToServer')<update.indexOf('setInventory(prev'));
 const remove=take('const deleteInventoryItem=','const adjustStock=');
 assert.match(remove,/await pushDeltaToServer\('inventory','delete'/);
 assert.doesNotMatch(remove,/\bremoveLocalRecord\s*\(|\bpersistLocalRecord\s*\(|\bregisterDeletedDoc\s*\(/);
 const adjust=take('const adjustStock=','const reconcilePartyOpenings=');
 assert.match(adjust,/await queueCatalogBundle\('inventory-adjustment'/);
 assert.ok(adjust.indexOf('await queueCatalogBundle')<adjust.indexOf('setInventory(prev'));
 assert.ok(adjust.indexOf('await queueCatalogBundle')<adjust.indexOf('setStockMovements(prev'));
 assert.doesNotMatch(adjust,/addStockMovement\(|persistLocalRecord\(|void /);
 const inventory=view('InventoryView.tsx');
 const stockModal=view('StockMovementModal.tsx');
 const quick=view('pos/QuickAddItemModal.tsx');
 const price=view('pos/PriceEditModal.tsx');
 assert.match(inventory,/await updateInventoryItem\(editingItem\.id/);
 assert.match(inventory,/const createdItem = await addInventoryItem\(/);
 assert.match(stockModal,/await adjustStock\(/);
 assert.match(quick,/const createdItem=await addInventoryItem\(newItem\)/);
 assert.match(price,/await updateInventoryItem\(selectedItemId/);
 const autocomplete=view('common/AutocompleteCombobox.tsx');
 assert.match(autocomplete,/const created = await addInventoryItem\(/);
 assert.equal((autocomplete.match(/const created = await addParty\(/g)||[]).length,2,
   'Customer and supplier quick adds must both await durable local save');
 assert.match(autocomplete,/quickAddInFlight\.current=true/);
 assert.match(autocomplete,/quickAddInFlight\.current=false/);
});
