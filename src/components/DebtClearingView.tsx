import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {clearingHasDiscounts,clearingLegAmounts} from '../utils/clearingDiscounts';
import {attachClearingPreviewFit} from '../utils/clearingPreviewFit';
import {clearingPdfFilename} from '../utils/clearingActions';
import {compareClearingNumbersDescending} from '../utils/clearingNumberOrder';
import {useAccounting} from '../context/AccountingContext';
import type {DebtClearingRecord} from '../types';
import {listAccountTransfers,legacyTransferKey,retryAccountTransfer,dismissConfirmedTransfer,transferQueueEvent,transferQueueError,type TransferJob} from '../services/accountTransferOutbox';
import {getCurrentSessionActorId} from '../services/secureAuth';
import {AccountTransferModal,transferTypeLabel} from './AccountTransferModal';
import {PrintHeader} from './common/PrintHeader';
import {OfficialStamp} from './common/OfficialStamp';
import {ReportPdfButton} from './common/ReportPdfButton';
import {printReportSurface,saveReportPdf} from '../utils/reportPdfEngine';
import {CLEARING_PRINT_CSS,CLEARING_PREVIEW_CSS,renderClearingBody} from '../utils/clearingPrintDocument';
import {Plus,Search,Printer,Edit2,Trash2,Eye,RefreshCw,X} from 'lucide-react';
const money=(v:number)=>Number(v||0).toFixed(2);
const name=(r:DebtClearingRecord,credit:boolean)=>(credit?r.customerName:r.supplierName)+((credit?r.creditSubCustomerName:r.debitSubCustomerName)?' / '+(credit?r.creditSubCustomerName:r.debitSubCustomerName):'');
export const DebtClearingView:React.FC<{
 initialSourcePartyId?:string;
 initialSourceSubCustomerId?:string;
 onContextModalClose?:()=>void;
}>=({initialSourcePartyId,initialSourceSubCustomerId,onContextModalClose})=>{
 const {debtClearings,settings,currentUser,unifiedRepository,parties,employees,expenses}=useAccounting();
 const [query,setQuery]=useState('');
 const [page,setPage]=useState(1);
 const [mode,setMode]=useState<'new'|'edit'|'delete'|null>(initialSourcePartyId?'new':null);
 const [chosen,setChosen]=useState<DebtClearingRecord|undefined>();
 const [preview,setPreview]=useState<DebtClearingRecord|undefined>();
 const [register,setRegister]=useState(false);
 const [fitPreview,setFitPreview]=useState(true);
 const viewportRef=useRef<HTMLDivElement>(null);
 const previewSlotRef=useRef<HTMLDivElement>(null);
 const paperRef=useRef<HTMLDivElement>(null);
 const outputRequest=useRef<{id:string;action:'print'|'pdf'}|null>(null);
 const [outputBusy,setOutputBusy]=useState(false);
 const isPreviewOpen=!!preview||register;
 useLayoutEffect(()=>{
  if(!isPreviewOpen)return;
  const viewport=viewportRef.current,slot=previewSlotRef.current,paper=paperRef.current;
  if(!viewport||!slot||!paper)return;
  return attachClearingPreviewFit(viewport,slot,paper,fitPreview,register);
 },[isPreviewOpen,preview?.id,register,fitPreview]);
 const [notice,setNotice]=useState('');
 const [showHistory,setShowHistory]=useState(false);
 const [queue,setQueue]=useState<TransferJob[]>([]);
 const [queueWarning,setQueueWarning]=useState('');
 const actor=currentUser?.id;
 useEffect(()=>{
  setQueue([]);setQueueWarning('');
  if(!actor)return;
  let live=true;
  const refresh=async()=>{
   try{
    const jobs=await listAccountTransfers(actor);
    if(live&&getCurrentSessionActorId()===actor){
     setQueue(jobs);setQueueWarning(localStorage.getItem(legacyTransferKey(actor))?'يوجد طلب قديم محفوظ بانتظار نقله إلى طابور الاسترداد. لا تحذفه أو تعِد إنشاءه.':'');
    }
   }catch{if(live)setQueueWarning('تعذرت قراءة طابور المقاصات المحلي. لا تحذف بيانات الجهاز.');}
  };
  void refresh();
  const timer=window.setInterval(refresh,5000);
  window.addEventListener(transferQueueEvent,refresh);
  return ()=>{live=false;window.clearInterval(timer);window.removeEventListener(transferQueueEvent,refresh);};
 },[actor]);
 const visibleQueue=queue.filter(j=>j.actor===actor&&!j.dismissed);
 const pendingCount=visibleQueue.filter(j=>j.state!=='confirmed').length;
 const endpointName=(id:string)=>parties.find(p=>p.id===id)?.name||employees.find(e=>e.id===id)?.name||expenses.find(e=>e.id===id)?.beneficiary||(id==='new-expense'?'مصروف جديد':id);
 const queueAction=async(job:TransferJob)=>{
  if(!actor||actor!==getCurrentSessionActorId())return;
  try{await retryAccountTransfer(actor,job.request.requestId);}catch{setNotice('تعذر طلب إعادة المحاولة؛ الطلب محفوظ.');}
 };
 const openConfirmed=(job:TransferJob)=>{
  if(job.state!=='confirmed'||!job.record||job.actor!==getCurrentSessionActorId())return;
  const r=debtClearings.find(x=>x.id===job.record!.id)||job.record;
  if(job.action!=='save')outputRequest.current={id:r.id,action:job.action};
  setRegister(false);setPreview({...r});
 };

 useEffect(()=>{
  const job=outputRequest.current,root=paperRef.current;
  if(!job||!preview||preview.id!==job.id||!root)return;
  outputRequest.current=null; // consume exactly once, including StrictMode
  setOutputBusy(true);
  void (async()=>{
   try{
    if(job.action==='print')await printReportSurface(root);
    else await saveReportPdf(root,{filename:clearingPdfFilename(preview),paper:'a4'});
    setNotice(job.action==='pdf'?'تم اعتماد العملية وإنشاء ملف PDF':'تم اعتماد العملية وفتح الطباعة');
   }catch(error){
    setNotice('تم اعتماد المقاصة محاسبياً، لكن تعذّر إخراج المستند. أعد الطباعة أو حفظ PDF من المعاينة فقط، دون إعادة الاعتماد. '+String(error));
   }finally{setOutputBusy(false);}
  })();
 },[preview]);
 const reversed=useMemo(()=>new Set(debtClearings.filter(r=>r.reversesId).map(r=>r.reversesId)),[debtClearings]);
 const status=(r:DebtClearingRecord)=>r.reversesId?'قيد عكسي':reversed.has(r.id)?(debtClearings.some(c=>c.replacesId===r.id)?'معدّل':'ملغى'):'معتمد';
 const active=debtClearings.filter(r=>!r.reversesId&&!reversed.has(r.id));
 const rows=(showHistory?debtClearings:active).filter(r=>[r.clearingNumber,r.date,r.customerName,r.supplierName,r.creditSubCustomerName,r.debitSubCustomerName,r.reason,r.notes].join(' ').toLowerCase().includes(query.trim().toLowerCase())).slice().sort(compareClearingNumbersDescending);
 const count=Math.max(1,Math.ceil(rows.length/18)),current=Math.min(page,count),visible=rows.slice((current-1)*18,current*18);
 const totals=Object.entries(active.reduce((m,r)=>{const c=r.currency||settings.currency;m[c]=(m[c]||0)+r.amount;return m;},{} as Record<string,number>));
 const open=(m:'new'|'edit'|'delete',r?:DebtClearingRecord)=>{
  if(r&&(![2,3].includes(r.transferVersion??0)||r.reversesId||reversed.has(r.id))){setNotice(![2,3].includes(r.transferVersion??0)?'السند القديم يحتاج تحققاً من القيد الأصلي قبل إلغائه أو تعديله.':'السند ملغى أو معكوس بالفعل.');return;}
  setChosen(r);setMode(m);setNotice('');
 };
 const print=async()=>{try{const root=document.querySelector<HTMLElement>('#clearing-print-document');if(!root)throw Error('لم يتم فتح المستند');await printReportSurface(root);}catch(e){alert(String(e));}};
 const head=['رقم السند','التاريخ','الحساب الدائن','الحساب المدين','البيان','المبلغ','المنفذ','الحالة'];
 const cell=(r:DebtClearingRecord)=>[r.clearingNumber,r.date,name(r,true),name(r,false),r.reason,money(r.amount)+' '+(r.currency||settings.currency)+(clearingHasDiscounts(r)?' | خصم ١: '+money(clearingLegAmounts(r).sourceDiscount)+' / ٢: '+money(clearingLegAmounts(r).targetDiscount):''),r.createdBy,status(r)];
 return <div dir="rtl" className="flex flex-col gap-2 text-xs">
  <style>{CLEARING_PRINT_CSS+CLEARING_PREVIEW_CSS}</style>
  <section className="flex flex-wrap items-center gap-2 rounded-lg border bg-white p-2">
   <strong className="text-sm">المقاصة وتسوية الذمم</strong><span className="text-[10px] text-slate-600">تسوية محاسبية للأرصدة دون شيك أو حركة صندوق أو بنك</span>
   <button onClick={()=>open('new')} className="inline-flex items-center gap-1 rounded bg-indigo-600 text-white px-3 py-1.5"><Plus size={14}/>مقاصة جديدة</button>
   <div className="relative flex-1 min-w-[180px]"><Search size={14} className="absolute right-2 top-2 text-slate-400"/><input className="w-full rounded border pr-7 pl-2 py-1.5" placeholder="بحث بالرقم أو الاسم أو البيان..." value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}}/></div>
   <button onClick={()=>{unifiedRepository?.requestSync();setNotice('تم طلب تحديث السجل');}} className="rounded border p-1.5" title="تحديث"><RefreshCw size={14}/></button>
   <button onClick={()=>setRegister(true)} className="inline-flex items-center gap-1 rounded border px-2 py-1.5"><Printer size={14}/>طباعة / PDF السجل</button>
   <label className="flex gap-1 items-center"><input type="checkbox" checked={showHistory} onChange={e=>{setShowHistory(e.target.checked);setPage(1);}}/>إظهار الملغاة والقيود العكسية</label>
   <strong>عدد السندات: {active.length}</strong><span className="font-bold text-indigo-700">الإجمالي: {totals.map(([c,v])=>money(Number(v))+' '+c).join(' / ')||'0.00'}</span>
  </section>
  {notice&&<div className="flex justify-between rounded border border-amber-200 bg-amber-50 p-2">{notice}<button onClick={()=>setNotice('')}>✕</button></div>}
  {(visibleQueue.length>0||queueWarning)&&<section className="rounded-lg border border-indigo-200 bg-white p-2">
   <div className="flex justify-between items-center gap-2"><strong>طابور اعتماد المقاصات ({pendingCount} غير مؤكدة)</strong><span className="text-slate-500">يُعالج تلقائياً بالخلفية؛ لا تدخل الطلبات غير المعتمدة في الأرصدة.</span></div>
   {queueWarning&&<p role="alert" className="text-amber-800 bg-amber-50 p-2">{queueWarning}</p>}
   <div className="max-h-64 overflow-auto divide-y">
    {visibleQueue.map(job=>{
     const r=job.request,confirmed=job.state==='confirmed',sending=!!job.lease&&job.lease.until>Date.now();
     return <div key={r.requestId} className="flex flex-wrap items-center gap-2 py-2">
      <span className={'rounded px-2 py-1 font-bold '+(confirmed?'bg-emerald-100 text-emerald-800':job.state==='review'?'bg-rose-100 text-rose-800':'bg-amber-100 text-amber-800')}>{confirmed?'معتمدة في PostgreSQL':sending?'جارٍ التحقق':job.state==='review'?'تحتاج مراجعة':job.state==='retry'?'بانتظار إعادة المحاولة':'بانتظار الاعتماد'}</span>
      <div className="flex-1 min-w-[160px]"><b>{job.record?.clearingNumber||('source' in r?endpointName(r.source.id)+' ← '+endpointName(r.target.id):'عكس سند')}</b> — {r.reason}
       <div className="text-slate-500">{r.date}{'source' in r?' | '+money(r.amount)+' '+(r.newExpense?.currency||settings.currency):''} | المحاولات: {job.attempts}</div>
       {!confirmed&&job.error&&<p className="text-amber-800">{transferQueueError(job.error)}</p>}
      </div>
      {confirmed?<><button onClick={()=>openConfirmed(job)} className="rounded border px-2 py-1 text-indigo-700">{job.action==='pdf'?'إنشاء PDF':job.action==='print'?'طباعة':'عرض السند'}</button><button onClick={()=>{if(actor===getCurrentSessionActorId())void dismissConfirmedTransfer(job.actor,r.requestId).catch(()=>setNotice('تعذر إخفاء الإشعار.'));}} className="rounded border px-2 py-1">إخفاء الإشعار</button></>:<button disabled={sending} onClick={()=>void queueAction(job)} className="rounded border px-2 py-1 disabled:opacity-50">إعادة المحاولة بنفس الطلب</button>}
     </div>;
    })}
   </div>
  </section>}
  <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 border rounded bg-white">
   <span>نتائج البحث: {rows.length}</span><span className="text-slate-500">لا أثر على الصناديق والبنوك</span>
   <div className="flex gap-2 items-center"><button disabled={current<=1} onClick={()=>setPage(current-1)} className="border rounded px-2 disabled:opacity-40">السابق</button>{current} / {count}<button disabled={current>=count} onClick={()=>setPage(current+1)} className="border rounded px-2 disabled:opacity-40">التالي</button></div>
  </div>
  <div className="overflow-x-auto rounded border bg-white"><table className="w-full text-right text-xs"><thead className="bg-slate-100 text-slate-700"><tr>{head.map(h=><th key={h} className="border-b border-l px-2 py-1.5 whitespace-nowrap">{h}</th>)}<th className="border-b px-2 py-1.5 text-center">الإجراءات</th></tr></thead><tbody>
   {!visible.length&&<tr><td colSpan={9} className="text-center py-4 text-slate-400">لا توجد عمليات مقاصة مسجلة</td></tr>}
   {visible.map(r=><tr key={r.id} className="border-b hover:bg-slate-50">{cell(r).map((v,i)=><td key={i} title={v} className="px-2 py-1 whitespace-nowrap">{v}</td>)}<td className="px-2 py-1"><div className="flex justify-center gap-2">
    <button title="عرض / طباعة / PDF" onClick={()=>setPreview(r)} className="text-indigo-700"><Eye size={15}/></button>
    <button title="تعديل" onClick={()=>open('edit',r)} className="text-amber-700"><Edit2 size={15}/></button>
    <button title="حذف / إلغاء محاسبي" onClick={()=>open('delete',r)} className="text-rose-700"><Trash2 size={15}/></button>
    <button title="معاينة الطباعة" onClick={()=>setPreview(r)} className="text-blue-700"><Printer size={15}/></button>
   </div></td></tr>)}
  </tbody></table></div>
  {mode&&<AccountTransferModal key={currentUser?.id||'none'}
   defaultSource={mode==='new'&&initialSourcePartyId?{type:'customer',id:initialSourcePartyId,subCustomerId:initialSourceSubCustomerId}:undefined}
   edit={mode==='edit'?chosen:undefined} reverse={mode==='delete'?chosen:undefined}
   onClose={()=>{setMode(null);onContextModalClose?.();}}
   onQueued={job=>{
     setMode(null);onContextModalClose?.();setNotice(job.state==='confirmed'?'الطلب معتمد مسبقاً؛ راجع طابور المقاصات.':'تم حفظ طلب المقاصة محلياً وسيُعتمد في الخلفية. تابع حالته من طابور اعتماد المقاصات.');
   }}/>}
  {(preview||register)&&<div className="clearing-print-modal fixed inset-0 z-[100] bg-slate-900/60">
   <div className="clearing-preview-dialog" role="dialog" aria-modal="true" aria-label={register?'معاينة سجل المقاصة':'معاينة سند المقاصة'} data-no-modal-expand>
   <div className="clearing-print-toolbar print:hidden bg-slate-900 text-white p-2 flex flex-wrap items-center gap-2">
    <b className="flex-1">{register?'معاينة سجل المقاصة':'معاينة سند المقاصة'}</b>
    <button disabled={outputBusy} onClick={()=>void print()} className="bg-indigo-600 rounded px-3 py-1.5 disabled:opacity-50">طباعة</button>
    {outputBusy?<span role="status" className="text-xs">جارٍ تجهيز المستند…</span>:<ReportPdfButton filename={preview?clearingPdfFilename(preview):'سجل المقاصة'} selector="#clearing-print-document" scope=".clearing-print-modal"/>}
    <button type="button" onClick={()=>setFitPreview(v=>!v)} className="rounded border border-slate-500 px-2 py-1.5" aria-pressed={fitPreview}>{fitPreview?'الحجم الطبيعي':'ملاءمة الشاشة'}</button>
    <button disabled={outputBusy} title="إغلاق" aria-label="إغلاق المعاينة" onClick={()=>{setPreview(undefined);setRegister(false);setFitPreview(true);}}><X size={18}/></button>
   </div>
   <div ref={viewportRef} className="clearing-preview-viewport">
   <div ref={previewSlotRef} className="clearing-preview-slot">
   <div ref={paperRef} id="clearing-print-document" className="clearing-paper" data-pdf-document data-no-modal-expand>
    <PrintHeader showBorder={false}/>
    {preview?<><div dangerouslySetInnerHTML={{__html:renderClearingBody(preview,settings.currency,status(preview))}}/>
     <div className="clr-sign"><div>توقيع الطرف الأول<span className="clr-line"/></div><div>توقيع الطرف الثاني<span className="clr-line"/></div><div>الختم والتوقيع<span className="clr-line"/><div className="clr-stamp"><OfficialStamp size="4cm"/></div></div></div>
     <div className="clr-foot">تسوية محاسبية دون حركة نقدية أو بنكية.</div></>:<><h2 className="clr-section text-center">سجل المقاصة والتحويل بين الحسابات</h2><table><thead><tr>{head.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.id}>{cell(r).map((v,i)=><td key={i}>{v}</td>)}</tr>)}</tbody></table></>}
   </div>
   </div>
   </div>
   </div>
  </div>}
 </div>;
};