import React,{useState} from 'react';
import {useAccounting} from '../../context/AccountingContext';
import {expenseCategoryOptions} from '../../utils/expenseCategoryRegistry';
import {ExpenseCategorySettings} from './ExpenseCategorySettings';
import {expenseItemTemplates,validateExpenseItemTemplates,MAX_EXPENSE_ITEM_TEMPLATES,type ExpenseItemTemplate} from '../../utils/expenseItemTemplates';
import type {ExpenseItem} from '../../types';

export function ExpenseItemTemplateSettings(){
 const {settings,updateSettings,hasPermission}=useAccounting();
 const canEdit=hasPermission('view_settings')&&hasPermission('edit');
 const items=expenseItemTemplates(settings.expenseItemTemplates);
 const [category,setCategory]=useState<ExpenseItem['category']>('other');
 const [name,setName]=useState('');
 const [editing,setEditing]=useState<string|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const reset=()=>{setName('');setEditing(null);};
 const save=async(next:ExpenseItemTemplate[])=>{
  if(!canEdit||busy)return false;
  if(!validateExpenseItemTemplates(next)){setMessage('تحقق من الاسم: يجب ألا يكون فارغًا أو مكررًا ضمن النوع، أو يتجاوز الحد المسموح.');return false;}
  setBusy(true);setMessage('');
  try{
   if(!await updateSettings({expenseItemTemplates:next})){setMessage('تعذر الحفظ المحلي؛ لم يتم اعتماد التغيير.');return false;}
   setMessage('حُفظ محليًا للمزامنة التلقائية.');return true;
  }catch(error){setMessage('تعذر الحفظ: '+String(error));return false;}
  finally{setBusy(false);}
 };
 const submit=async(e:React.FormEvent)=>{
  e.preventDefault();
  if(editing&&!items.some(t=>t.id===editing)){setMessage('البند لم يعد موجودًا.');return;}
  const next=editing?items.map(t=>t.id===editing?{...t,name:name.trim()}:t):[...items,{id:crypto.randomUUID(),category,name:name.trim(),active:true}];
  if(await save(next))reset();
 };
 return <div className="space-y-3"><ExpenseCategorySettings/><section dir="rtl" className="bg-white border rounded-lg p-4 space-y-3">
  <h3 className="font-bold">بنود المصروفات الدائمة</h3>
  <p className="text-xs text-slate-600">أسماء جاهزة للاختيار داخل فاتورة المصروف. تعديل أو إيقاف البند لا يغيّر أي فاتورة قديمة أو قيد محاسبي.</p>
  <label className="block text-sm">نوع المصروف<select value={category} disabled={busy} onChange={e=>{setCategory(e.target.value as ExpenseItem['category']);reset();}} className="block w-full border rounded p-2">{expenseCategoryOptions(settings.expenseCategoryRegistry).map(t=><option value={t.id} key={t.id}>{t.label}{t.active?'':' (متوقف)'}</option>)}</select></label>
  {canEdit&&<form onSubmit={submit} className="flex gap-2 items-end">
   <label className="flex-1 text-sm">{editing?'تعديل اسم البند':'اسم بند جديد'}<input required maxLength={300} disabled={busy} value={name} onChange={e=>setName(e.target.value)} className="block w-full border rounded p-2"/></label>
   <button type="submit" disabled={busy||(!editing&&items.length>=MAX_EXPENSE_ITEM_TEMPLATES)} className="bg-emerald-700 text-white rounded px-3 py-2">{editing?'حفظ التعديل':'إضافة'}</button>
   {editing&&<button type="button" disabled={busy} onClick={reset} className="border rounded px-3 py-2">إلغاء</button>}
  </form>}
  {message&&<p role="status" className="text-sm">{message}</p>}
  <table className="w-full text-sm text-right"><thead><tr className="bg-slate-100"><th className="p-2">البند</th><th>الحالة</th>{canEdit&&<th>الإجراءات</th>}</tr></thead>
   <tbody>{items.filter(t=>t.category===category).map(t=><tr className="border-b" key={t.id}><td className="p-2">{t.name}</td><td>{t.active?'نشط':'متوقف'}</td>{canEdit&&<td className="space-x-2"><button type="button" disabled={busy} className="px-2 text-blue-700" onClick={()=>{setEditing(t.id);setName(t.name);}}>تعديل</button><button type="button" disabled={busy} className="px-2 text-amber-700" onClick={()=>void save(items.map(x=>x.id===t.id?{...x,active:!x.active}:x))}>{t.active?'إيقاف':'تفعيل'}</button></td>}</tr>)}</tbody>
  </table>
 </section></div>;
}
