import test from 'node:test';
import assert from 'node:assert/strict';
import {expenseCategoryDefinition,expenseCategoryOptions,expenseCategoryReportOptions,validateExpenseCategoryRegistry,type CustomExpenseCategory} from '../src/utils/expenseCategoryRegistry';
import {normalizeExpenseDetails} from '../src/utils/expenseForm';
import {buildExpensePosting,type ExpenseOperation} from '../src/sync-next/expensePosting';
import {buildExpensePosting as serverBuild} from '../local-server/expense-posting-builder.compiled.mjs';
import {createWorkspaceSettingsPatch} from '../src/sync-next/settingsPatch';
import {applySettingsFieldPatch,preserveExpenseItemTemplatesOnLegacySettings} from '../local-server/settings-field-patch.mjs';
import {settingsVisibleToUser} from '../local-server/workspace-settings-public.mjs';
import {expenseItemNames} from '../src/utils/expenseItemTemplates';
const category:CustomExpenseCategory={id:'expense-type-delivery',label:'مواصلات ونقل',code:'5206',active:true};
const now='2026-12-04T12:00:00.000Z';
const acct=(code:string,type:string)=>({id:'a'+code,value:{id:'a'+code,code,name:'Account '+code,type,balance:0}});
const seed=(registry:CustomExpenseCategory[]=[category])=>({settings:[{id:'global',value:{id:'global',expenseCategoryRegistry:registry}}],accounts:[acct('5206','expense'),acct('5205','expense')],expenses:[],vouchers:[],treasuries:[],journalEntries:[]});
const details=normalizeExpenseDetails([{description:'أجرة سيارة',quantity:2,unitPrice:10}]);
const operation:ExpenseOperation={kind:'create',id:'expense-custom-1',data:{date:'2026-12-03',expenseFormVersion:2,expenseDetails:details,subtotal:20,overallDiscountAmount:0,expenseAccountCode:category.code,expenseAccountName:'Account 5206',category:category.id,categoryName:category.label,amount:20,beneficiary:'مستفيد',notes:'',treasuryAccountCode:'',treasuryName:'',paymentMethod:'credit',currency:'ILS',exchangeRate:1}};
const apply=(rows:any,changes:any[])=>{
 const newRows=structuredClone(rows);
 for(const c of changes){newRows[c.entity]??=[];newRows[c.entity]=newRows[c.entity].filter((r:any)=>r.id!==c.id);newRows[c.entity].push({id:c.id,value:c.value});}
 return newRows;
};
test('custom categories are stable, ordered, and cannot collide with built-in names or unauthorized operating codes',()=>{
 assert.equal(expenseCategoryOptions([category]).length,8);
 assert.equal(expenseCategoryDefinition([category],category.id)?.label,category.label);
 for(const bad of [[{...category,code:'1101'}],[{...category,code:'5201'}],[{...category,label:'إيجارات ومقرات'}],[category,category],[{...category,id:'prototype'}],[{...category,active:1}]])assert.equal(validateExpenseCategoryRegistry(bad),false);
 assert.equal(validateExpenseCategoryRegistry([category]),true);
 assert.equal(expenseCategoryReportOptions([], [{category:category.id,categoryName:category.label,expenseAccountCode:category.code}]).at(-1)?.label,category.label);
});
test('versioned settings patch persists a custom type and its permanent item without changing unrelated settings',async()=>{
 const template={id:'name-1',category:category.id,name:'أجرة سيارة',active:true};
 const base={id:'global',phone:'123'};
 const patch=await createWorkspaceSettingsPatch(base,{expenseCategoryRegistry:[category],expenseItemTemplates:[template]},'global');
 assert.ok(patch);
 const next=applySettingsFieldPatch({...base,phone:'999'},patch,2,1);
 assert.equal(next.phone,'999');
 assert.deepEqual(next.expenseCategoryRegistry,[category]);
 assert.deepEqual(expenseItemNames(next.expenseItemTemplates,category.id),['أجرة سيارة']);
 assert.deepEqual(settingsVisibleToUser(next,{can:()=>false}).expenseCategoryRegistry,[category]);
 assert.deepEqual(preserveExpenseItemTemplatesOnLegacySettings(next,{id:'global'}).expenseCategoryRegistry,[category]);
 const remove=await createWorkspaceSettingsPatch(next,{expenseCategoryRegistry:[]},'global');
 assert.throws(()=>applySettingsFieldPatch(next,remove,2,2),/EXPENSE_CATEGORY_REMOVAL_FORBIDDEN/);
 const orphan=await createWorkspaceSettingsPatch(base,{expenseItemTemplates:[template]},'global');
 assert.throws(()=>applySettingsFieldPatch(base,orphan,1,1),/EXPENSE_ITEM_CATEGORY_NOT_FOUND/);
});
test('client and compiled server post new custom type to the configured account, reject forged labels/accounts and inactive types',()=>{
 const rows=seed(),changes=buildExpensePosting(rows,operation,now);
 assert.deepEqual(serverBuild(rows,operation,now),changes);
 const expense=changes.find(c=>c.entity==='expenses')?.value;
 assert.equal(expense?.category,category.id);assert.equal(expense?.categoryName,category.label);
 const journal=changes.find(c=>c.entity==='journalEntries')?.value;
 assert.equal(journal?.lines[0].accountCode,'5206');
 assert.equal(journal?.lines[0].debit,20);
 assert.equal(changes.filter(c=>c.entity==='treasuries').length,0);
 for(const field of [{categoryName:'forged'},{expenseAccountCode:'5205'}]){
  assert.throws(()=>buildExpensePosting(rows,{...operation,data:{...operation.data,...field}},now),/EXPENSE_CATEGORY_OR_DETAILS_MISMATCH/);
 }
 assert.throws(()=>buildExpensePosting(seed([{...category,active:false}]),operation,now),/EXPENSE_FIELDS_INVALID/);
 assert.throws(()=>buildExpensePosting(seed([]),operation,now),/EXPENSE_FIELDS_INVALID/);
});
test('rename, disable or change account mapping never rewrites the existing expense snapshot or historical GL when editing the same type',()=>{
 const rows=apply(seed(),buildExpensePosting(seed(),operation,now));
 rows.settings[0].value.expenseCategoryRegistry=[{...category,label:'New label',code:'5205',active:false}];
 const amended:ExpenseOperation={kind:'revise',id:operation.id,requestId:'rev-1',date:'2026-12-04',data:{category:category.id,beneficiary:'تعديل الاسم',notes:'',expenseDetails:details,overallDiscountAmount:0}};
 const updated=buildExpensePosting(rows,amended,now);
 assert.equal(updated.find(c=>c.entity==='expenses')?.value?.categoryName,category.label);
 assert.equal(updated.find(c=>c.entity==='expenses')?.value?.expenseAccountCode,category.code);
 assert.equal(updated.filter(c=>c.entity==='journalEntries').length,0);
 assert.deepEqual(serverBuild(rows,amended,now),updated);
});
