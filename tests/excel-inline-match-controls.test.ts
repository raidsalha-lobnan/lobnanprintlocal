import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeWorkName,resolveRegisteredNameInput} from '../src/services/smartExcelDraftParser';
import {refreshExistingExcelDraftMatches,type MultiItemDraftInvoice} from '../src/services/liveSheetService';
import type {Party,InventoryItem} from '../src/types';

const names=[
  {id:'shanti',code:'CUST-0112',name:'عبد العزيز الشنطي'},
  {id:'other',code:'CUST-0220',name:'محمود سلامة'}
];
const goods=[
  {id:'a4',code:'ITM-100',name:'مقوى اي فور'},
  {id:'poster',code:'ITM-101',name:'بوستر'},
  {id:'other',code:'ITM-102',name:'ملصق عادي'}
];

test('unique matching normalizes A4 and print-shop plurals immediately',()=>{
  assert.equal(normalizeWorkName('مقوى أي فور'),normalizeWorkName('مقوى اي فور'));
  assert.equal(normalizeWorkName('مقوى A4'),normalizeWorkName('مقوى أي فور'));
  assert.equal(normalizeWorkName('بوسترات'),normalizeWorkName('بوستر'));
  assert.equal(resolveRegisteredNameInput('مقوى أي فور',goods).match?.id,'a4');
  assert.equal(resolveRegisteredNameInput('بوسترات',goods).match?.id,'poster');
  assert.equal(resolveRegisteredNameInput('ITM-100',goods).match?.id,'a4');
  assert.equal(resolveRegisteredNameInput('الشنطي',names,true).match?.id,'shanti');
  assert.equal(resolveRegisteredNameInput('CUST-0112',names,true).match?.id,'shanti');
});

test('ambiguous customer family names and duplicate catalog aliases are not silently selected',()=>{
  const duplicates=[...names,{id:'shanti-2',code:'CUST-1113',name:'محمد الشنطي'}];
  assert.equal(resolveRegisteredNameInput('الشنطي',duplicates,true).match,undefined);
  const dupGoods=[...goods,{id:'another-a4',name:'مقوى أي فور',code:'ITM-555'}];
  assert.equal(resolveRegisteredNameInput('مقوى A4',dupGoods).match,undefined);
  assert.ok(resolveRegisteredNameInput('مقوى A4',dupGoods).suggestions.length>=2);
});

const oldDraft:MultiItemDraftInvoice={
  id:'draft',date:'2026-12-14',customerName:'مورد مجهول',counterpartyType:'supplier',
  paymentMethod:'credit',selected:false,isApproved:false,totalAmount:0,
  sourceDescription:'1 بوسترات',
  items:[{id:'it',itemName:'بوسترات',quantity:1,count:1,unitPrice:0,totalAmount:0,
    parsedFromDescription:true,parseWarnings:['لم تُؤكد مطابقة بطاقة الصنف؛ راجع الاقتراحات']}]
};
test('automatic inventory rematching never forces suppliers to customer accounts or changes prices',()=>{
  const renewed=refreshExistingExcelDraftMatches(oldDraft,[
    {id:'customer',name:'مورد مجهول',code:'CUST-500',type:'customer',phone:'',balance:0} as Party
  ],goods as InventoryItem[]);
  assert.equal(renewed.customerId,undefined);
  assert.equal(renewed.counterpartyType,'supplier');
  assert.equal(renewed.customerName,'مورد مجهول');
  assert.equal(renewed.items[0].matchedInventoryId,'poster');
  assert.equal(renewed.items[0].unitPrice,0);
  assert.equal(renewed.items[0].totalAmount,0);
  assert.ok(!(renewed.items[0].parseWarnings||[]).includes('لم تُؤكد مطابقة بطاقة الصنف؛ راجع الاقتراحات'));
});

test('draft customer search is editable with code badge and per-draft type selection',()=>{
  const view=readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
  assert.match(view,/resolveRegisteredNameInput\(name,matchingAccounts,true\)/);
  assert.match(view,/customerCode=\{selectedAccount\?\.code\}/);
  assert.match(view,/رقم \+'\(targetType|رقم '\+\(targetType/);
  assert.match(view,/counterpartyType:nextType/);
  assert.match(view,/employees\.map\(e=>/);
  assert.match(view,/onSelectCustomer=\{party =>/);
  assert.match(view,/onChangeCustomerName=\{name =>/);
  assert.doesNotMatch(view,/aria-label="اقتراحات مطابقة الزبون"/);
});

test('item search is inline, keyboard navigable and quantity is safe when dimensions expand',()=>{
  const view=readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
  assert.match(view,/onUpdateItem\(draftId, itemId, \{ itemName: val \}\)/);
  assert.match(view,/onKeyDown=\{e=>\{/);
  assert.match(view,/matchedInventoryId=\{item\.matchedInventoryId\}/);
  assert.match(view,/handleToggleDraftDimensions\(currentDraft\.id,item\)/);
  assert.match(view,/handleToggleDraftDimensions\(draft\.id,item\)/);
  assert.match(view,/const isDim=isAreaUnit&&merged\.hasDimensions===true/);
  assert.match(view,/if\(!d\.sourceDescription&&!it\.parsedFromDescription&&/);
  assert.doesNotMatch(view,/aria-label="مطابقة الصنف المقترحة"/);
  const pos=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
  assert.match(pos,/const accountType=draft\.counterpartyType\|\|'customer'/);
});

test('direct accounting posts the correct registered account type, never creates a phantom customer',()=>{
  const view=readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
  assert.match(view,/counterpartyType:requestedType/);
  assert.match(view,/counterpartyId:customerParty\.id/);
  assert.match(view,/if\(!registeredAccount\)\{/);
  assert.doesNotMatch(view,/party-cust-\$\{Date\.now\(\)\}/);
});
