import React,{useState} from 'react';
import {useAccounting} from '../../context/AccountingContext';
import {expenseCategoryOptions,expenseCategoryRegistry,isOperatingExpenseCode,validateExpenseCategoryRegistry,type CustomExpenseCategory} from '../../utils/expenseCategoryRegistry';

export function ExpenseCategorySettings(){
 const {settings,accounts,updateSettings,hasPermission}=useAccounting();
 const canEdit=hasPermission('view_settings')&&hasPermission('edit');
 const registry=expenseCategoryRegistry(settings.expenseCategoryRegistry);
 const eligible=accounts.filter(a=>a.type==='expense'&&isOperatingExpenseCode(a.code));
 const [editing,setEditing]=useState<string|null>(null),[label,setLabel]=useState(''),[code,setCode]=useState('');
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const reset=()=>{setEditing(null);setLabel('');setCode('');};
 const save=async(next:CustomExpenseCategory[])=>{
  if(!canEdit||busy)return false;
  if(!validateExpenseCategoryRegistry(next)||next.some(t=>t.active&&!eligible.some(a=>a.code===t.code))){
   setMessage('اختر حساب مصروفات تشغيلية صحيحًا واسمًا غير مكرر.');return false;
  }
  setBusy(true);setMessage('');
  try{
   if(!await updateSettings({expenseCategoryRegistry:next})){setMessage('تعذر الحفظ المحلي.');return false;}
   setMessage('حُفظ محليًا للمزامنة التلقائية.');return true;
  }catch(e){setMessage(String(e));return false;}finally{setBusy(false);}
 };
 const submit=async(e:React.FormEvent)=>{
  e.preventDefault();
  if(editing&&!registry.some(c=>c.id===editing)){setMessage('النوع لم يعد موجودًا.');return;}
  const next=editing?registry.map(c=>c.id===editing?{...c,label:label.trim(),code}:c):[...registry,{id:('expense-type-'+crypto.randomUUID()) as CustomExpenseCategory['id'],label:label.trim(),code,active:true}];
  if(await save(next))reset();
 };
 const move=(id:string,delta:number)=>{
  const i=registry.findIndex(t=>t.id===id),j=i+delta;if(i<0||j<0||j>=registry.length)return;
  const next=[...registry];[next[i],next[j]]=[next[j],next[i]];void save(next);
 };
 return <section dir="rtl" className="bg-white border rounded-lg p-3 space-y-2">
  <h3 className="font-bold">أنواع المصروفات والحسابات</h3>
  <p className="text-xs text-slate-600">الأنواع الجديدة تظهر في الفواتير بعد الحفظ. تغيير الاسم أو الحساب يسري على العمليات الجديدة فقط؛ تبقى مستندات الماضي كما اعتمدت.</p>
  {canEdit&&<form onSubmit={submit} className="flex flex-wrap gap-2 items-end">
   <label className="flex-1 text-sm min-w-[150px]">اسم النوع<input required maxLength={100} disabled={busy} value={label} onChange={e=>setLabel(e.target.value)} className="block w-full border rounded p-2"/></label>
   <label className="flex-1 text-sm min-w-[150px]">الحساب المحاسبي<select required disabled={busy} value={code} onChange={e=>setCode(e.target.value)} className="block w-full border rounded p-2"><option value="">اختر الحساب</option>{eligible.map(a=><option key={a.id} value={a.code}>{a.code} — {a.name}</option>)}</select></label>
   <button type="submit" disabled={busy||(!editing&&registry.length>=200)} className="bg-emerald-700 text-white rounded px-3 py-2">{editing?'حفظ التعديل':'إضافة نوع'}</button>
   {editing&&<button type="button" className="border rounded px-3 py-2" disabled={busy} onClick={reset}>إلغاء</button>}
  </form>}
  {message&&<p role="status" className="text-sm">{message}</p>}
  <div className="overflow-x-auto"><table className="w-full text-xs text-right"><thead><tr className="bg-slate-100"><th className="p-2">النوع</th><th>الحساب</th><th>الحالة</th>{canEdit&&<th>الإجراءات</th>}</tr></thead>
  <tbody>{expenseCategoryOptions(settings.expenseCategoryRegistry).map(c=><tr key={c.id} className="border-b"><td className="p-2">{c.label}</td><td>{c.code}</td><td>{c.active?'نشط':'متوقف'}</td>{canEdit&&<td className="whitespace-nowrap">{c.custom?<><button type="button" disabled={busy} className="px-1 text-blue-700" onClick={()=>{setEditing(c.id);setLabel(c.label);setCode(c.code);}}>تعديل</button><button type="button" className="px-1 text-amber-700" disabled={busy} onClick={()=>void save(registry.map(t=>t.id===c.id?{...t,active:!t.active}:t))}>{c.active?'إيقاف':'تفعيل'}</button><button type="button" className="px-1" title="تحريك لأعلى" disabled={busy||registry[0]?.id===c.id} onClick={()=>move(c.id,-1)}>↑</button><button type="button" className="px-1" title="تحريك لأسفل" disabled={busy||registry.at(-1)?.id===c.id} onClick={()=>move(c.id,1)}>↓</button></>:<span className="text-slate-500">نوع أساسي</span>}</td>}</tr>)}</tbody>
  </table></div>
 </section>;
}
