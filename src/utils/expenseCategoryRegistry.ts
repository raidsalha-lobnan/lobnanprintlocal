import {expenseCategories} from './expenseForm';
import type {ExpenseCategoryId,ExpenseItem} from '../types';
export interface CustomExpenseCategory {id:`expense-type-${string}`;label:string;code:string;active:boolean;}
export interface ExpenseCategoryOption {id:ExpenseCategoryId;label:string;code:string;active:boolean;custom:boolean;}
export const isCustomExpenseCategoryId=(id:unknown):id is CustomExpenseCategory['id']=>typeof id==='string'&&/^expense-type-[a-zA-Z0-9-]{1,64}$/.test(id);
export const isExpenseCategoryId=(id:unknown):id is ExpenseCategoryId=>typeof id==='string'&&(Object.hasOwn(expenseCategories,id)||isCustomExpenseCategoryId(id));
export const isOperatingExpenseCode=(code:unknown):code is string=>typeof code==='string'&&/^52\d{2,8}$/.test(code)&&!['5201','5298','5299'].includes(code);
const key=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
export function validateExpenseCategoryRegistry(value:unknown):value is CustomExpenseCategory[]{
 if(!Array.isArray(value)||value.length>200)return false;
 const ids=new Set(),labels=new Set(Object.values(expenseCategories).map(t=>key(t.label)));
 for(const t of value){
  if(!t||typeof t!=='object'||Array.isArray(t)||Object.keys(t).sort().join(',')!=='active,code,id,label'||
   !isCustomExpenseCategoryId(t.id)||ids.has(t.id)||typeof t.label!=='string'||!t.label.trim()||t.label.trim()!==t.label||t.label.length>100||
   labels.has(key(t.label))||!isOperatingExpenseCode(t.code)||typeof t.active!=='boolean')return false;
  ids.add(t.id);labels.add(key(t.label));
 }
 return true;
}
export function expenseCategoryRegistry(value:unknown):CustomExpenseCategory[]{
 return validateExpenseCategoryRegistry(value)?value:[];
}
export function expenseCategoryOptions(value:unknown):ExpenseCategoryOption[]{
 return [...Object.entries(expenseCategories).map(([id,c])=>({id:id as ExpenseCategoryId,...c,active:true,custom:false})),
  ...expenseCategoryRegistry(value).map(c=>({...c,custom:true}))];
}
export function expenseCategoryDefinition(value:unknown,id:unknown){
 return expenseCategoryOptions(value).find(c=>c.id===id);
}
export function expenseCategoryReportOptions(value:unknown,expenses:readonly Pick<ExpenseItem,'category'|'categoryName'|'expenseAccountCode'>[]):ExpenseCategoryOption[]{
 const all=expenseCategoryOptions(value);
 for(const e of expenses||[]){
  if(isExpenseCategoryId(e.category)&&!all.some(c=>c.id===e.category))
   all.push({id:e.category,label:e.categoryName||e.category,code:e.expenseAccountCode,active:false,custom:isCustomExpenseCategoryId(e.category)});
 }
 return all;
}
export function workspaceExpenseRegistry(rows:readonly {id:string;value:any}[]|undefined):unknown{
 const active=rows?.find(r=>r.id==='global'&&r.value)||rows?.find(r=>r.id==='workspace-settings'&&r.value);
 return active?.value?.expenseCategoryRegistry;
}
