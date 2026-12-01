import test from 'node:test';
import assert from 'node:assert/strict';
import {validateCategoryRegistry,validateUnitRegistry,projectRenamedUnits,resolveItemUnit,allocateRegistrySerials} from '../catalog-unit-registry.mjs';
const categories=[{id:'print_raw',name:'Printing',prefix:'PRI'},{id:'stationery',name:'Stationery',prefix:'BOK'},{id:'office_supplies',name:'Accessories',prefix:'ACC'},{id:'category-unused',name:'Other',prefix:'OTH'}];
const items=[{id:'p1',category:'print_raw',code:'PRI-00001',unit:'EA',stockQuantity:42,purchasePrice:5,sellingPrice:10}];
const units=[{id:'unit-ea',code:'u_ea',name:'Piece',symbol:'EA',calculationType:'unit'},{id:'unit-area',code:'u_area',name:'Square meter',symbol:'M2',calculationType:'area'}];
test('used category name may change and an unused category prefix may change; item identity stays fixed',()=>{
 const next=categories.map(c=>c.id==='print_raw'?{...c,name:'Print shop'}:c.id==='category-unused'?{...c,prefix:'NEW'}:c);
 next.push({id:'category-books',name:'Books',prefix:'BKS'});
 assert.deepEqual(validateCategoryRegistry(categories,next,items),next);
 assert.equal(items[0].code,'PRI-00001');
});
test('reject category deletion, reused prefixes, active and historically used prefix changes',()=>{
 assert.throws(()=>validateCategoryRegistry(categories,categories.slice(0,3),items),/REMOVAL_BLOCKED/);
 assert.throws(()=>validateCategoryRegistry(categories,categories.map(c=>c.id==='print_raw'?{...c,prefix:'ABC'}:c),items),/PREFIX_IMMUTABLE/);
 assert.throws(()=>validateCategoryRegistry(categories,categories.map(c=>c.id==='category-unused'?{...c,prefix:'NEW'}:c),items,['oth-00001']),/PREFIX_IMMUTABLE/);
 assert.throws(()=>validateCategoryRegistry(categories,[...categories,{id:'category-dup',name:'Duplicate',prefix:'PRI'}],items),/DUPLICATE/);
 assert.throws(()=>validateCategoryRegistry(categories,[...categories,{id:'category-old',name:'Historical',prefix:'OLD'}],items,['old-00001']),/ALREADY_RESERVED/);
});
test('unit rename uses identity or exact legacy match, preserves all financial fields and old documents',()=>{
 const after=units.map(u=>u.id==='unit-ea'?{...u,name:'Single piece',symbol:'PC'}:u);
 validateUnitRegistry(units,after,items);
 const invoice={items:[{itemId:'p1',unit:'EA',quantity:2,total:20}]};
 const rows=[{record_id:'p1',version:7,value:items[0]},{record_id:'unknown',version:4,value:{unit:'unmatched'}},{record_id:'deleted',version:1,value:null}];
 const changed=projectRenamedUnits(rows,units,after);
 assert.equal(changed.length,1);
 assert.deepEqual(changed[0],{id:'p1',version:8,value:{...items[0],unitId:'unit-ea',unitCode:'u_ea',unit:'Single piece',unitCalculationType:'unit'}});
 assert.equal(invoice.items[0].unit,'EA');
 assert.equal(resolveItemUnit(changed[0].value,after).id,'unit-ea');
});
test('reject duplicate unit identity and calculation changes for units assigned to items',()=>{
 assert.throws(()=>validateUnitRegistry(units,units.map(u=>u.id==='unit-ea'?{...u,code:'new'}:u),items),/UNIT_CODE_IMMUTABLE/);
 assert.throws(()=>validateUnitRegistry(units,units.map(u=>u.id==='unit-ea'?{...u,calculationType:'area'}:u),items),/CALCULATION_IMMUTABLE/);
 assert.throws(()=>validateUnitRegistry(units,[...units,{...units[0],id:'other'}],items),/UNIT_CODE_DUPLICATE/);
 assert.throws(()=>validateUnitRegistry(units,units.slice(1),items),/REMOVAL_BLOCKED/);
});

test('registry serials are independent, permanent and ignore client guesses',()=>{
 const legacy=allocateRegistrySerials([],categories);
 assert.deepEqual(legacy.map(c=>c.serialNumber),[1,2,3,4]);
 const next=allocateRegistrySerials(legacy,[...legacy.slice().reverse().map(c=>({...c,serialNumber:99})),{id:'new-cat',serialNumber:1}]);
 assert.deepEqual(next.map(c=>c.serialNumber),[4,3,2,1,5]);
 assert.deepEqual(allocateRegistrySerials(units,units).map(u=>u.serialNumber),[1,2]);
 assert.equal(legacy[0].prefix,'PRI');assert.equal(units[0].code,'u_ea');
});
