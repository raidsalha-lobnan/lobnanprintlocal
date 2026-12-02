import React,{useState} from 'react';
import {localPdfKey,pairLocalPdf,unpairLocalPdf} from '../../utils/localPdfBridge';
export function LocalPdfSettings(){
 const [paired,setPaired]=useState(!!localPdfKey());
 const [code,setCode]=useState('');
 const [busy,setBusy]=useState(false);
 const [status,setStatus]=useState('');
 const native=(globalThis as unknown as {electronAPI?:{isElectron?:boolean}}).electronAPI?.isElectron;
 if(native)return null;
 const connect=async()=>{
  setBusy(true);setStatus('');
  try{await pairLocalPdf(code);setPaired(true);setCode('');setStatus('تم ربط محرك Chromium المحلي.');}
  catch{setStatus('تعذر الربط. تأكد من الرمز وتشغيل الخدمة والسماح بالاتصال المحلي.');}
  finally{setBusy(false);}
 };
 return <section className="rounded border border-slate-200 bg-white p-3 text-xs space-y-2" dir="rtl">
  <h3 className="font-bold">PDF محلي (Chromium)</h3>
  <p>حفظ التقارير مباشرة على هذا الجهاز بدون إرسالها إلى الخادم. يتطلب تشغيل الخدمة والربط مرة واحدة.</p>
  {paired?<div className="flex gap-2 items-center"><strong className="text-emerald-700">الحفظ المحلي مفعل</strong><button type="button" className="border rounded px-3 py-1" onClick={()=>{unpairLocalPdf();setPaired(false);setStatus('');}}>العودة إلى الخادم</button></div>:<div className="flex gap-2 items-center"><input type="password" dir="ltr" autoComplete="off" value={code} onChange={e=>setCode(e.target.value)} className="border rounded px-2 py-1 flex-1" placeholder="رمز الربط المحلي"/><button type="button" disabled={busy||!code.trim()} onClick={()=>void connect()} className="bg-emerald-700 text-white rounded px-3 py-1 disabled:opacity-50">ربط</button></div>}
  {status&&<p role="status">{status}</p>}
 </section>;
}
