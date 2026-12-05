import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import {entitySelectOptions, emitEntitySelectChange} from '../src/components/common/EntitySelect';

const option=(id:string,label:string,disabled=false)=>React.createElement('option',{value:id,disabled},label);

test('entity option extractor preserves IDs, labels, disabled flags, array/fragment groups',()=>{
 const rows=entitySelectOptions([
   option('', 'اختر العميل'),
   React.createElement(React.Fragment,{key:'list'},[
     option('cust-1','CUST-0001 — الزبون النقدي'),
     option('supp-1','SUPP-0001 — المورد النقدي',true)
   ]),
   React.createElement('optgroup',{key:'group',label:'الموظفون'},
      React.createElement('option',{value:'emp-2'},
        'EMP-002',' — ','اسم الموظف'))
 ]);
 assert.deepEqual(rows.map(x=>[x.id,x.name,!!x.disabled]),[
   ['','اختر العميل',false],['cust-1','CUST-0001 — الزبون النقدي',false],
   ['supp-1','SUPP-0001 — المورد النقدي',true],
   ['emp-2','EMP-002 — اسم الموظف',false]
 ]);
});

test('selecting a matched option sends its original stable entity ID once',()=>{
 const calls:string[]=[];
 const handler=(e:React.ChangeEvent<HTMLSelectElement>)=>calls.push(e.target.value);
 emitEntitySelectChange(handler,'cust-12','');
 emitEntitySelectChange(handler,'cust-12','cust-12');
 emitEntitySelectChange(handler,'item-55','cust-12');
 emitEntitySelectChange(handler,'','item-55');
 emitEntitySelectChange(undefined,'supp-18','');
 assert.deepEqual(calls,['cust-12','item-55','']);
});

test('native accounting-record lists use the searchable picker; enums remain native',()=>{
 const root=new URL('../src/components/',import.meta.url);
 const files=[
  ['BarcodeBankModal.tsx',1],['ChequesView.tsx',2],
  ['EmployeeAdjustmentsModal.tsx',1],['InventoryView.tsx',1],
  ['PartiesView.tsx',2],['ProductionRecipeDraftEditor.tsx',1],
  ['SalesReturnsView.tsx',1],['StockMovementModal.tsx',2],
  ['WarehouseOperationsView.tsx',1],['pos/RequisitionModal.tsx',2],
  ['pos/PosButtonCustomizerModal.tsx',1],['purchases/SupplierModal.tsx',1]
 ] as const;
 let n=0;
 for(const [file,expected] of files){
   const source=fs.readFileSync(new URL(file,root),'utf8');
   assert.match(source,/import \{EntitySelect\} from /,file);
   const count=(source.match(/<EntitySelect\b/g)||[]).length;
   assert.equal(count,expected,file+' has incorrect number of migrated entity selectors');
   n+=count;
 }
 assert.equal(n,16);
 const input=fs.readFileSync(new URL('../src/components/common/EntitySelect.tsx',import.meta.url),'utf8');
 assert.match(input,/allowQuickAdd=\{false\}/);
 assert.match(input,/onSelect=\{option=>\{if\(option\.id\)/);
 assert.match(input,/showAllOnOpen/);
});
