import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {expenseItemNames,validateExpenseItemTemplates,type ExpenseItemTemplate} from '../src/utils/expenseItemTemplates';
import {expenseTreasuryOptions} from '../src/utils/expenseTreasuryOptions';
import {createWorkspaceSettingsPatch} from '../src/sync-next/settingsPatch';
import {requiredTreasury} from '../src/utils/treasuryCodes';
import {sharedWorkspaceSettings,applyWorkspaceSettings,mergeWorkspaceSettingsDraft} from '../src/utils/workspaceSettingsSync';
import {applySettingsFieldPatch,preserveExpenseItemTemplatesOnLegacySettings,stableJson,validateExpenseItemTemplates as serverValidate} from '../local-server/settings-field-patch.mjs';
import {settingsVisibleToUser} from '../local-server/workspace-settings-public.mjs';
import type {Treasury,BusinessSettings} from '../src/types';

const a:ExpenseItemTemplate={id:'it-1',category:'hospitality',name:'قهوة',active:true};
const b:ExpenseItemTemplate={id:'it-2',category:'hospitality',name:'شاي',active:false};
const c:ExpenseItemTemplate={id:'it-3',category:'utilities',name:'إنترنت',active:true};
const items=[a,b,c];
test('only active named items in the selected category are suggested; existing invoice descriptions are not changed',()=>{
 assert.deepEqual(expenseItemNames(items,'hospitality'),['قهوة']);
 assert.deepEqual(expenseItemNames(items,'utilities'),['إنترنت']);
 assert.deepEqual(expenseItemNames(items,'rent'),[]);
 const historical={description:a.name,quantity:1,unitPrice:2,total:2};
 const renamed=items.map(t=>t.id===a.id?{...t,name:'قهوة عربية'}:t);
 assert.deepEqual(expenseItemNames(renamed,'hospitality'),['قهوة عربية']);
 assert.equal(historical.description,'قهوة');
});
test('client and server reject invalid template registries consistently',()=>{
 for(const value of [null,{},[{...a,name:' '}],[{...a,category:'unknown'}],[{...a,id:'bad/id'}],[a,a],[a,{...a,id:'it-4',name:'قهوة'}],[{...a,active:1}],[{...a,amount:100}],Array.from({length:501},(_,i)=>({...a,id:'id-'+i,name:'name '+i}))]){
  assert.equal(validateExpenseItemTemplates(value),false);
  assert.equal(serverValidate(value),false);
 }
 assert.equal(validateExpenseItemTemplates(items),true);
 assert.equal(serverValidate(items),true);
});
const hash=(v:unknown)=>crypto.createHash('sha256').update(stableJson(v)).digest('hex');
const patch=(old:unknown,next:unknown)=>({id:'global',_settingsPatchV1:true,before:{expenseItemTemplates:hash(old)},changes:{expenseItemTemplates:next}});
test('field patch is durable, merges unrelated settings, and rejects lost updates and deletion',()=>{
 const base={id:'global',phone:'123',expenseItemTemplates:items};
 const renamed=items.map(t=>t.id===a.id?{...t,name:'قهوة عربية'}:t);
 const next=applySettingsFieldPatch(base,patch(items,renamed),2,1);
 assert.equal(next.phone,'123');assert.deepEqual(next.expenseItemTemplates,renamed);
 assert.throws(()=>applySettingsFieldPatch(next,patch(items,[...items,{id:'it-4',category:'rent',name:'إيجار',active:true}]),3,2),/SETTINGS_FIELD_CONFLICT/);
 assert.throws(()=>applySettingsFieldPatch(base,patch(items,[b,c]),2,2),/EXPENSE_ITEM_TEMPLATE_REMOVAL_FORBIDDEN/);
 assert.throws(()=>applySettingsFieldPatch(base,patch(items,[{...a,category:'rent'},b,c]),2,2),/EXPENSE_ITEM_TEMPLATE_REMOVAL_FORBIDDEN/);
 assert.throws(()=>applySettingsFieldPatch(base,patch(items,[{...a,name:''}]),2,2),/EXPENSE_ITEM_TEMPLATES_INVALID/);
 assert.deepEqual(applySettingsFieldPatch({id:'global'},patch(undefined,items),1,1).expenseItemTemplates,items);
});
test('the actual client patch is accepted by the server and unrelated fields are preserved',async()=>{
 const baseline={id:'global',phone:'123'};
 const actual=await createWorkspaceSettingsPatch(baseline,{expenseItemTemplates:items},'global');
 assert.ok(actual);
 assert.deepEqual(Object.keys(actual.changes),['expenseItemTemplates']);
 const next=applySettingsFieldPatch({...baseline,phone:'999'},actual,2,1);
 assert.deepEqual(next.expenseItemTemplates,items);assert.equal(next.phone,'999');
});
test('staff receive templates, workspace switches clear stale templates, old snapshots cannot erase templates',()=>{
 const base={id:'global',expenseItemTemplates:items,phone:'123'};
 assert.deepEqual(sharedWorkspaceSettings(base).expenseItemTemplates,items);
 assert.deepEqual(settingsVisibleToUser(base,{can:()=>false}).expenseItemTemplates,items);
 assert.deepEqual(mergeWorkspaceSettingsDraft(base,{phone:'456'}).expenseItemTemplates,items);
 assert.equal(applyWorkspaceSettings(base as BusinessSettings,{id:'global'}).expenseItemTemplates,undefined);
 assert.deepEqual(preserveExpenseItemTemplatesOnLegacySettings(base,{id:'global',phone:'456'}),{id:'global',phone:'456',expenseItemTemplates:items});
 assert.deepEqual(preserveExpenseItemTemplatesOnLegacySettings(base,{id:'global',expenseItemTemplates:[]}).expenseItemTemplates,items);
 assert.equal(preserveExpenseItemTemplatesOnLegacySettings(undefined,base).expenseItemTemplates,undefined);
});
const treasury=(id:string,accountCode:string,type:Treasury['type'],currency?:string,status:Treasury['status']='active'):Treasury=>({id,name:id,accountCode,type,currency,status,balance:100,createdAt:'2026-12-01'});
test('expense treasury choices mirror the current cash routing and bank currency policy',()=>{
 const cash=treasury('cash','CASH-1101','cash_box','ILS');
 const bank=treasury('bank','CASH-1200','bank_app','USD');
 const local=treasury('local','CASH-1300','bank_app','ILS');
 const otherCash=treasury('other','CASH-1500','cash_box','ILS');
 const inactive=treasury('inactive','CASH-1400','bank_app','ILS','inactive');
 const legacy=treasury('legacy','1301','bank_app','ILS');
 const all=[cash,bank,local,otherCash,inactive,legacy];
 assert.deepEqual(expenseTreasuryOptions(all,'cash','USD'),[cash]);
 assert.deepEqual(expenseTreasuryOptions(all,'bank_transfer','USD'),[bank]);
 assert.deepEqual(expenseTreasuryOptions(all,'bank_transfer','ILS'),[local]);
 assert.deepEqual(expenseTreasuryOptions([...all,{...local,id:'duplicate'}],'bank_transfer','ILS'),[]);
 for(const t of expenseTreasuryOptions(all,'bank_transfer','ILS'))assert.equal(requiredTreasury(all,'noncash',t.accountCode),t);
});
