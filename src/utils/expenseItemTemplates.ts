import type {ExpenseItem} from '../types';
import {expenseCategories} from './expenseForm';

export interface ExpenseItemTemplate {
 id:string; category:ExpenseItem['category']; name:string; active:boolean;
}
export const MAX_EXPENSE_ITEM_TEMPLATES=500;
const normalized=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
export function validateExpenseItemTemplates(value:unknown):value is ExpenseItemTemplate[]{
 if(!Array.isArray(value)||value.length>MAX_EXPENSE_ITEM_TEMPLATES)return false;
 const ids=new Set<string>(),names=new Set<string>();
 for(const t of value){
  if(!t||typeof t!=='object'||Array.isArray(t)||Object.keys(t).sort().join(',')!=='active,category,id,name'||
   typeof t.id!=='string'||!/^[-a-zA-Z0-9]{1,80}$/.test(t.id)||ids.has(t.id)||
   typeof t.category!=='string'||!Object.hasOwn(expenseCategories,t.category)||
   typeof t.name!=='string'||!t.name.trim()||t.name.length>300||t.name!==t.name.trim()||
   typeof t.active!=='boolean')return false;
  const key=t.category+'|'+normalized(t.name);
  if(names.has(key))return false;
  ids.add(t.id);names.add(key);
 }
 return true;
}
export function expenseItemTemplates(value:unknown):ExpenseItemTemplate[]{
 return validateExpenseItemTemplates(value)?value:[];
}
export function expenseItemNames(value:unknown,category:ExpenseItem['category']):string[]{
 return expenseItemTemplates(value).filter(t=>t.active&&t.category===category).map(t=>t.name);
}
