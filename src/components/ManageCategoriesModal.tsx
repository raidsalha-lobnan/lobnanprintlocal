import {registryDisplaySerials,formatRegistrySerial} from '../utils/registrySerials';
import React,{useMemo,useState} from 'react';
import {X,LockKeyhole,Layers,Plus,Pencil} from 'lucide-react';
import {useAccounting} from '../context/AccountingContext';
import type {CategoryDefinition} from '../types';
import {approvedCatalogCategories,approvedCatalogCounts} from '../utils/approvedCatalogOptions';

interface Props{isOpen:boolean;onClose:()=>void}
const core=new Set(['print_raw','stationery','office_supplies']);
const retired=new Set(['TEX','STA','STAT','CAT','PRA','ITM','COPY','SVC']);
export default function ManageCategoriesModal({isOpen,onClose}:Props){
 const {settings,inventory,updateSettings}=useAccounting();
 const groups=useMemo(()=>approvedCatalogCategories(settings.categories || []),[settings.categories]);
 const categorySerials=registryDisplaySerials(groups);
 const counts=useMemo(()=>approvedCatalogCounts(inventory,groups),[inventory,groups]);
 const [editing,setEditing]=useState<string|null>(null);
 const [adding,setAdding]=useState(false);
 const [name,setName]=useState('');
 const [prefix,setPrefix]=useState('');
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const locked=!!editing&&(core.has(editing)||inventory.some(i=>i.category===editing));
 const open=(group?:CategoryDefinition)=>{
  setEditing(group?.id||null);setAdding(true);setName(group?.name||'');setPrefix(group?.prefix||'');setMessage('');
 };
 const close=()=>{if(busy)return;setAdding(false);setEditing(null);setMessage('');onClose()};
 const save=async(e:React.FormEvent)=>{
  e.preventDefault();if(busy)return;
  const title=name.trim(),code=prefix.trim().toUpperCase();
  if(!title||!/^[A-Z]{2,8}$/.test(code)||retired.has(code)){setMessage('أدخل اسمًا وبادئة من 2 إلى 8 أحرف إنجليزية غير محجوزة.');return}
  if(groups.some(g=>g.id!==editing&&(g.prefix===code||g.name.trim().toLowerCase()===title.toLowerCase()))){setMessage('اسم التصنيف أو بادئة الكود مستخدمة بالفعل.');return}
  const old=groups.find(g=>g.id===editing);
  if(old&&locked&&old.prefix!==code){setMessage('بادئة التصنيف المستخدم محمية.');return}
  const next:CategoryDefinition=old?{...old,name:title,prefix:code}:{id:'category-'+crypto.randomUUID(),name:title,nameEn:'',prefix:code,description:'',defaultUnit:'',color:'bg-indigo-50 text-indigo-700'};
  setBusy(true);
  try{
   const ok=await updateSettings({categories:old?groups.map(g=>g.id===editing?next:g):[...groups,next]});
   if(!ok){setMessage('تعذر الحفظ المحلي. لم يتم اعتماد التعديل.');return}
   setAdding(false);setEditing(null);setMessage('حُفظ التعديل محليًا؛ يخضع للتحقق عند المزامنة مع السيرفر.');
  }finally{setBusy(false)}
 };
 if(!isOpen)return null;
 return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 p-4" dir="rtl">
  <div className="flex w-full max-w-2xl max-h-[90vh] flex-col rounded-xl bg-white shadow-xl">
   <header className="flex items-center justify-between border-b bg-slate-50 p-4">
    <h2 className="flex items-center gap-2 text-base font-bold"><Layers className="h-5 w-5 text-indigo-700"/>تصنيفات الأصناف</h2>
    <div className="flex gap-2"><button type="button" onClick={()=>open()} className="rounded bg-indigo-700 px-3 py-1.5 text-xs font-bold text-white"><Plus className="inline h-4 w-4"/> إضافة تصنيف</button><button type="button" disabled={busy} onClick={close} aria-label="إغلاق"><X className="h-5 w-5"/></button></div>
   </header>
   <p className="mx-4 mt-3 rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900"><LockKeyhole className="inline h-4 w-4"/> لكل تصنيف كود تسلسلي مستقل يُعتمد تلقائيًا. يمكن تعديل الاسم دائمًا. بادئة أي تصنيف استُخدم سابقًا محمية من التغيير؛ يحتفظ كل صنف بكوده ومعرفه.</p>
   <div className="space-y-2 overflow-y-auto p-4">
    {groups.map((g,i)=>{const used=core.has(g.id)||!!counts[i]?.count;return <div key={g.id} className="flex items-center justify-between gap-2 rounded border p-3">
     <div><strong className="text-sm">{g.name}</strong><div className="text-xs text-slate-600">كود التصنيف: <b dir="ltr">{formatRegistrySerial("category",categorySerials.get(g.id))}</b></div><div className="text-xs text-slate-500">{counts[i]?.count||0} صنف</div></div>
     <div className="flex items-center gap-3"><span className="rounded border px-2 font-mono text-xs" dir="ltr">بادئة الصنف: {g.prefix}</span>{used&&<LockKeyhole className="h-4 w-4 text-slate-500"/>}<button type="button" onClick={()=>open(g)} title="تعديل التصنيف" className="rounded p-1 text-indigo-700"><Pencil className="h-4 w-4"/></button></div>
    </div>})}
    {adding&&<form onSubmit={save} className="space-y-3 rounded-lg border border-indigo-200 bg-slate-50 p-3">
     <strong>{editing?'تعديل التصنيف':'تصنيف جديد'}</strong>
     <label className="block text-xs font-bold">اسم التصنيف<input required value={name} onChange={e=>setName(e.target.value)} className="mt-1 w-full rounded border bg-white p-2"/></label>
     <label className="block text-xs font-bold">كود التصنيف التسلسلي<input readOnly value={editing?formatRegistrySerial("category",categorySerials.get(editing)):"CTG — تلقائي عند الاعتماد"} className="mt-1 w-full rounded border bg-slate-100 p-2"/></label>
     <label className="block text-xs font-bold">بادئة كود الصنف<input required disabled={locked} value={prefix} onChange={e=>setPrefix(e.target.value.toUpperCase())} maxLength={8} dir="ltr" className="mt-1 w-full rounded border bg-white p-2 disabled:bg-slate-100"/></label>
     <div className="text-xs text-slate-500">{locked?'البادئة ثابتة لأن التصنيف مستخدم.':'مثال على كود الصنف: '+(prefix||'NEW')+'-00001'}</div>
     <div className="flex gap-2"><button type="submit" disabled={busy} className="rounded bg-indigo-700 px-3 py-2 text-xs text-white">حفظ</button><button type="button" disabled={busy} onClick={()=>setAdding(false)} className="rounded border px-3 py-2 text-xs">إلغاء</button></div>
    </form>}
    {message&&<p role="status" className="rounded bg-blue-50 p-2 text-xs">{message}</p>}
   </div>
  </div>
 </div>
}
