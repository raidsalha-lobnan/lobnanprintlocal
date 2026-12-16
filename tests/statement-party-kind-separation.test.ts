import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  initialStatementPartyKind,
  matchesStatementPartyKind,
  statementPartiesForKind
} from '../src/utils/statementPartySelection';
import type {Party} from '../src/types';

type MinimalParty=Pick<Party,'type'>&{id:string;code:string;name:string};
const all:MinimalParty[]=[
 {id:'cust-cash',code:'CUST-0001',name:'زبون نقدي',type:'customer'},
 {id:'cust-normal',code:'CUST-0002',name:'عميل آخر',type:'customer'},
 {id:'supp-cash',code:'SUPP-0001',name:'مورد نقدي',type:'supplier'},
 {id:'supp-normal',code:'SUPP-0002',name:'مورد آخر',type:'supplier'},
 {id:'dual',code:'X-0003',name:'طرف عميل ومورد',type:'both'}
];

const source=()=>readFileSync(new URL('../src/components/AccountStatementModal.tsx',import.meta.url),'utf8');

test('customer statement lists customers and dual-role parties, never supplier-only accounts',()=>{
 const result=statementPartiesForKind(all,'customer');
 assert.deepEqual(result.map(p=>p.code),['CUST-0001','CUST-0002','X-0003']);
 assert.equal(result.some(p=>p.type==='supplier'),false);
 assert.equal(all.length,5,'filtering must not alter accounting records');
});

test('supplier statement lists suppliers and dual-role parties, never customer-only accounts',()=>{
 const result=statementPartiesForKind(all,'supplier');
 assert.deepEqual(result.map(p=>p.code),['SUPP-0001','SUPP-0002','X-0003']);
 assert.equal(result.some(p=>p.type==='customer'),false);
});

test('a party must match the active tab before its statement can be rendered',()=>{
 assert.equal(matchesStatementPartyKind(all[0],'supplier'),false);
 assert.equal(matchesStatementPartyKind(all[2],'customer'),false);
 assert.equal(matchesStatementPartyKind(all[4],'customer'),true);
 assert.equal(matchesStatementPartyKind(all[4],'supplier'),true);
 assert.equal(matchesStatementPartyKind(null,'supplier'),false);
 assert.deepEqual(statementPartiesForKind([], 'customer'),[]);
});

test('a direct supplier statement opens in supplier mode while dual-role defaults to customer',()=>{
 assert.equal(initialStatementPartyKind(all[2]),'supplier');
 assert.equal(initialStatementPartyKind(all[0]),'customer');
 assert.equal(initialStatementPartyKind(all[4]),'customer');
 assert.equal(initialStatementPartyKind(null),'customer');
});

test('statement screen provides separate customer, supplier and employee selectors',()=>{
 const modal=source();
 assert.match(modal,/onClick=\{\(\) => selectPartyKind\('customer'\)\}/);
 assert.match(modal,/onClick=\{\(\) => selectPartyKind\('supplier'\)\}/);
 assert.match(modal,/<span>عميل<\/span>/);
 assert.match(modal,/<span>مورد<\/span>/);
 assert.match(modal,/<span>موظف<\/span>/);
 assert.doesNotMatch(modal,/<span>عميل \/ مورد<\/span>/);
 assert.match(modal,/parties\.filter\(p => matchesStatementPartyKind\(p, partyKind\)\)\.map/);
 assert.match(modal,/entityType=\{partyKind\}/);
 assert.match(modal,/key=\{partyKind\}/);
 assert.match(modal,/allowQuickAdd=\{false\}/);
 assert.match(modal,/selectedPartyId\s*\?\s*\(parties\.find/);
 assert.match(modal,/return selected && matchesStatementPartyKind\(selected, partyKind\) \? selected : null/);
 assert.match(modal,/setSelectedPartyId\(''\); \/\/ Require an explicit entity/);
 const preview=modal.match(/const reportPreviewKey=useMemo\(\(\)=>JSON\.stringify\((\[statementMode,partyKind,currentParty\?\.id,[^\]]+\])\),\s*(\[[^\]]+\])\);/);
 assert.ok(preview);
 assert.equal(preview[1],preview[2],'every preview setting and party selector must invalidate the cached key');
 assert.match(modal,/reportKey=\{reportPreviewKey\}/);
 assert.match(modal,/const isCustomer = Boolean\(currentParty\) && partyKind === 'customer'/);
 assert.match(modal,/const isSupplier = Boolean\(currentParty\) && partyKind === 'supplier'/);
 assert.match(modal,/partyKind === 'customer' \? 'العميل:' : 'المورد:'/);
});
