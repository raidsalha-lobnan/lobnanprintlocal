import {registryDisplaySerials,formatRegistrySerial} from '../../utils/registrySerials';
import React,{useState} from 'react';
import {useAccounting} from '../../context/AccountingContext';
import type {UnitOfMeasure,UnitCalculationType} from '../../types';
import {getUnitCalculationLabel} from '../../utils/unitsOfMeasure';
import {resolveInventoryUnit} from '../../utils/catalogUnitIdentity';
import {Scale,Plus,Pencil,LockKeyhole} from 'lucide-react';
export const UnitsOfMeasureSettings:React.FC=()=>{
 const {settings,inventory,updateSettings}=useAccounting();
 const units=settings.unitsOfMeasure||[];
 const [editing,setEditing]=useState<UnitOfMeasure|null>(null);
 const [show,setShow]=useState(false);
 const [name,setName]=useState('');
 const unitSerials=registryDisplaySerials(units);
 const [symbol,setSymbol]=useState('');
 const [type,setType]=useState<UnitCalculationType>('unit');
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const count=(id:string)=>inventory.filter(i=>resolveInventoryUnit(i,units)?.id===id).length;
 const open=(u?:UnitOfMeasure)=>{setEditing(u||null);setName(u?.name||'');setSymbol(u?.symbol||'');setType(u?.calculationType||'unit');setMessage('');setShow(true)};
 const save=async(e:React.FormEvent)=>{
  e.preventDefault();if(busy)return;
  const n=name.trim(),id=editing?.id||'unit-'+crypto.randomUUID(),c=editing?.code||'u_'+id.slice(5).replace(/-/g,'').slice(0,29),sym=symbol.trim()||n;
  if(!n){setMessage('اسم الوحدة مطلوب.');return}
  if(units.some(u=>u.id!==editing?.id&&(u.code.toLowerCase()===c.toLowerCase()||[u.name,u.symbol].some(a=>[n,sym].some(b=>a?.trim().toLowerCase()===b.toLowerCase()))))){setMessage('الكود أو اسم الوحدة أو رمزها مستخدم بالفعل.');return}
  if(editing&&(c!==editing.code||(count(editing.id)>0&&type!==editing.calculationType))){setMessage('لا يمكن تغيير الكود أو آلية احتساب وحدة مستخدمة.');return}
  const next:UnitOfMeasure={...editing,id,code:c,name:n,symbol:sym,calculationType:type,isDefault:editing?.isDefault||units.length===0};
  setBusy(true);
  try{const ok=await updateSettings({unitsOfMeasure:editing?units.map(u=>u.id===editing.id?next:u):[...units,next]});
   if(!ok){setMessage('تعذر الحفظ المحلي.');return}
   setShow(false);setMessage('حُفظ التعديل محليًا؛ يُعتمد وتُحدّث أسماء الأصناف المرتبطة عند المزامنة.');
  }finally{setBusy(false)}
 };
 return <section dir="rtl" className="space-y-4 rounded-xl bg-white p-4 text-xs">
  <div className="flex items-center justify-between border-b pb-3"><h3 className="flex items-center gap-2 text-base font-bold"><Scale className="h-5 w-5 text-blue-700"/> وحدات قياس الأصناف</h3><button type="button" onClick={()=>open()} className="rounded bg-blue-800 px-3 py-2 font-bold text-white"><Plus className="inline h-4 w-4"/> إضافة وحدة</button></div>
  <p className="rounded border border-blue-200 bg-blue-50 p-3">لكل وحدة كود تسلسلي مستقل يُعتمد تلقائيًا من السيرفر، مع بقاء الهوية الداخلية ثابتة. تغيير الاسم ينعكس على الأصناف المرتبطة بعد اعتماد السيرفر، ولا يعيد احتساب الفواتير السابقة. آلية احتساب الوحدة المستخدمة محمية.</p>
  <table className="w-full border text-right"><thead className="bg-slate-100"><tr>{['اسم الوحدة','الكود الثابت','الرمز','طريقة الاحتساب','الأصناف','تعديل'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>
  {units.map(u=><tr key={u.id} className="border-t"><td className="p-2 font-bold">{u.name}</td><td className="p-2 font-mono" dir="ltr">{formatRegistrySerial("unit",unitSerials.get(u.id))}</td><td className="p-2">{u.symbol}</td><td className="p-2">{getUnitCalculationLabel(u.calculationType)} {count(u.id)>0&&<LockKeyhole className="inline h-3 w-3"/>}</td><td className="p-2">{count(u.id)}</td><td className="p-2"><button type="button" onClick={()=>open(u)} title="تعديل الوحدة"><Pencil className="h-4 w-4 text-blue-700"/></button></td></tr>)}
  </tbody></table>
  {show&&<form onSubmit={save} className="space-y-3 rounded border bg-slate-50 p-3">
   <strong>{editing?'تعديل الوحدة':'وحدة جديدة'}</strong>
   <label className="block">الاسم<input required value={name} onChange={e=>setName(e.target.value)} className="mt-1 w-full rounded border bg-white p-2"/></label>
   <label className="block">الكود التسلسلي<input readOnly value={editing?formatRegistrySerial("unit",unitSerials.get(editing.id)):"UOM — تلقائي عند الاعتماد"} className="mt-1 w-full rounded border bg-slate-100 p-2"/></label>
   <label className="block">الرمز المختصر<input value={symbol} onChange={e=>setSymbol(e.target.value)} className="mt-1 w-full rounded border bg-white p-2"/></label>
   <label className="block">آلية الاحتساب<select value={type} disabled={!!editing&&count(editing.id)>0} onChange={e=>setType(e.target.value as UnitCalculationType)} className="mt-1 w-full rounded border bg-white p-2"><option value="unit">بالعدد أو الوزن</option><option value="area">بالمساحة</option><option value="linear">بالطول</option></select></label>
   <div className="flex gap-2"><button type="submit" disabled={busy} className="rounded bg-blue-800 px-4 py-2 text-white">حفظ</button><button type="button" disabled={busy} onClick={()=>setShow(false)} className="rounded border px-4 py-2">إلغاء</button></div>
  </form>}
  {message&&<div role="status" className="rounded bg-blue-50 p-2">{message}</div>}
 </section>
};
