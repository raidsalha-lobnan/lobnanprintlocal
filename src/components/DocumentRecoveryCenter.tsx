import React,{useEffect,useState} from 'react';
import {AlertTriangle,FileText,RefreshCw,Search} from 'lucide-react';
import type {UnifiedRepository} from '../sync-next/repository';
import {canEditNewInvoice,recoveryKind,type RecoveryTarget,type RecoveryEdit,type RecoveryInspection} from '../sync-next/documentRecovery';
import type {JsonObject} from '../sync-next/types';
import type {Invoice} from '../types';
import {explainSyncFailure} from '../sync-next/syncFailureGuide';
import {useAccounting} from '../context/AccountingContext';

const statusLabel={pending:'معلقة',rejected:'مرفوضة',conflict:'متعارضة'};
const field='w-full rounded-md border border-slate-600 bg-slate-950 px-2 py-1.5 text-sm text-slate-100';
const btn='rounded-lg px-3 py-2 font-bold text-xs disabled:opacity-40 disabled:cursor-not-allowed';
const number=(v:unknown)=>String(v??'—');
const label=(t:RecoveryTarget)=>String(t.document.value?.invoiceNumber||t.document.value?.voucherNumber||t.document.id);
const targetKey=(t:RecoveryTarget)=>[t.archiveId||'active',t.command.id,t.document.id].join('|');
function makeDraft(t:RecoveryTarget,source?:JsonObject):RecoveryEdit{
 const v=source||t.document.value!,inv=v as unknown as Invoice;
 const kind=recoveryKind(t);
 return {date:String(v.date||''),notes:String((t.document.entity==='vouchers'?v.description:v.notes)||''),
  ...(kind==='voucher'?{amount:Number(v.amount??0),discount:Number(v.discountAmount??0),exchangeRate:Number(v.exchangeRate??1),partyId:String(v.partyId||'')}:{}),
  ...(canEditNewInvoice(t)?{partyId:inv.customerId,lines:inv.items.map(l=>({itemId:l.itemId,quantity:l.quantity,unitPrice:l.unitPrice,discount:l.discount||0}))}:{}),
  ...(kind==='revision'?{useLocalFinancials:false}:{}),
  ...(kind==='administration'?{paymentNotes:String(v.paymentNotes||'')}:{}),
 };
}
function DocumentSummary({v,entity}:{v:JsonObject|null|undefined;entity:string}){
 if(!v)return <p className="text-slate-400 text-sm">لا يوجد سجل معتمد بهذا المعرّف.</p>;
 const voucher=entity==='vouchers',lines=Array.isArray(v.items)?v.items as unknown as Invoice['items']:[];
 const fields:[string,unknown][]=[
  ['الرقم',v.invoiceNumber||v.voucherNumber],['التاريخ',v.date],['الطرف',v.partyName||v.customerName],
  ['المبلغ',voucher?v.amount:v.totalAmount],['العملة',v.currency],['المبلغ الأساسي',voucher?v.baseAmount:v.baseTotalAmount],
  ['الخصم',voucher?v.discountAmount:v.discountTotal],['المدفوع',!voucher?v.paidAmount:undefined],
  ['الصندوق',v.treasuryAccountCode||v.bankTreasuryCode],['طريقة الدفع',v.paymentMethod],['البيان',voucher?v.description:v.notes]
 ];
 return <div className="space-y-2">
  <dl className="grid grid-cols-2 gap-1 text-xs">
    {fields.filter(([_,value])=>value!==undefined).map(([k,value])=><React.Fragment key={k}><dt className="text-slate-400">{k}</dt><dd className="text-white break-words">{number(value)}</dd></React.Fragment>)}
  </dl>
  {!!lines.length&&<div className="overflow-auto max-h-52"><table className="w-full text-xs"><thead className="text-slate-400"><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>
   {lines.map((l,i)=><tr key={i} className="border-t border-slate-700"><td>{l.itemName}</td><td>{l.quantity}</td><td>{l.unitPrice}</td><td>{l.total}</td></tr>)}
  </tbody></table></div>}
  <details className="text-xs text-slate-400"><summary className="cursor-pointer">بيانات المستند الكاملة</summary>
   <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all text-slate-300" dir="ltr">{JSON.stringify(v,null,2)}</pre>
  </details>
 </div>;
}

export function DocumentRecoveryCenter({repository}:{repository:UnifiedRepository}){
 const {parties,treasuries}=useAccounting();
 const [targets,setTargets]=useState<RecoveryTarget[]>([]),[selected,setSelected]=useState<RecoveryTarget|null>(null);
 const [filter,setFilter]=useState('all'),[search,setSearch]=useState('');
 const [inspection,setInspection]=useState<RecoveryInspection|null>(null),[draft,setDraft]=useState<RecoveryEdit|null>(null);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 async function refresh(){
  setBusy(true);setError('');setSelected(null);setInspection(null);setDraft(null);
  try{setTargets(await repository.getLocalDb().listDocumentRecoveryTargets());}
  catch(e){setError(String(e));}finally{setBusy(false);}
 }
 useEffect(()=>{void refresh();},[repository]);
 const kind=selected?recoveryKind(selected):'review';
 const list=targets.filter(t=>(filter==='all'||(filter==='archive'?!!t.archiveId:!t.archiveId&&t.command.status===filter))&&
  [label(t),t.document.id,t.command.id,t.document.value?.partyName,t.document.value?.customerName,t.document.value?.description,t.document.value?.notes].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
 function open(t:RecoveryTarget){setSelected(t);setInspection(null);setDraft(makeDraft(t));setMessage('');setError('');}
 async function compare(){
  if(!selected)return;
  setBusy(true);setError('');setInspection(null);
  try{
   const result=await repository.inspectDocumentRecovery(selected);
   setInspection(result);
   if(recoveryKind(selected)==='administration'&&result.record?.value)
    setDraft({...makeDraft(selected),date:String(result.record.value.date||'')});
   if(recoveryKind(selected)==='revision'&&result.record?.value)
    setDraft({...makeDraft(selected,result.record.value),useLocalFinancials:false});
  }catch(e){setError('تعذر المقارنة مع السيرفر. تحقق من الاتصال وأن خدمة PostgreSQL محدثة. '+String(e));}
  finally{setBusy(false);}
 }
 async function submit(keep:boolean){
  if(!selected||!inspection||!draft)return;
  if(!window.confirm(keep?'سيتم الاحتفاظ بالنسخة المعتمدة وأرشفة الطلب المحلي الأصلي دون إرسال أي قيد جديد. هل تعتمد ذلك؟':
    'سيُحفظ طلب التصحيح بنفس المعرّف الداخلي. لن يعتبر مرحّلًا حتى يؤكد السيرفر حفظه. هل تعتمد البيانات المدخلة؟'))return;
  setBusy(true);setMessage('');setError('');
  try{
   await repository.submitDocumentRecovery(selected,inspection,keep?null:draft);
   setMessage(keep?'تم الاحتفاظ بالنسخة المعتمدة وأرشفة الطلب الأصلي للتدقيق.':'تم حفظ التصحيح محليًا. ستتم مراجعته وترحيله بواسطة المزامنة بالخلفية بنفس المعرّف.');
   setSelected(null);setInspection(null);setDraft(null);
   setTargets(await repository.getLocalDb().listDocumentRecoveryTargets());
  }catch(e){setError(String(e));}
  finally{setBusy(false);}
 }
 const canRestore=!!selected?.restorable&&!!inspection&&!inspection.committed&&kind!=='review'&&
  (['revision','administration'].includes(kind)?!!inspection.record?.value:!inspection.record);
 const canKeep=!!selected?.restorable&&!!inspection?.record?.value&&kind!=='review';
 const patch=(p:Partial<RecoveryEdit>)=>setDraft(d=>d?{...d,...p}:d);
 const items=selected?.document.value?.items as unknown as Invoice['items']|undefined;
 const changeLine=(i:number,k:'quantity'|'unitPrice'|'discount',value:string)=>setDraft(d=>d?.lines?
  {...d,lines:d.lines.map((l,j)=>j===i?{...l,[k]:value===''?NaN:Number(value)}:l)}:d);
 return <div dir="rtl" className="space-y-4 text-slate-200">
  <div className="flex flex-wrap items-center justify-between gap-3">
   <div><h3 className="font-bold text-white text-base">مركز معالجة الفواتير والسندات</h3>
   <p className="text-xs text-slate-400 mt-1">افتح المستند من الطابور أو الأرشيف حتى لو لم يظهر في كشف الحساب، ثم قارن قبل التصحيح.</p></div>
   <button disabled={busy} onClick={()=>void refresh()} className={btn+' bg-slate-700 flex gap-2 items-center'}><RefreshCw className="w-4 h-4"/> تحديث القائمة</button>
  </div>
  <div className="flex flex-wrap gap-2">
   <label className="flex flex-1 min-w-48 items-center gap-2 bg-slate-950 rounded-md border border-slate-700 px-2"><Search className="w-4 h-4 text-slate-400"/><input className="w-full bg-transparent py-2 text-sm outline-none" placeholder="بحث بالرقم أو اسم الطرف أو المعرف" value={search} onChange={e=>setSearch(e.target.value)}/></label>
   <select aria-label="حالة المستند" className={field+' !w-auto'} value={filter} onChange={e=>setFilter(e.target.value)}>
    <option value="all">جميع الحالات</option><option value="pending">معلقة</option><option value="rejected">مرفوضة</option><option value="conflict">متعارضة</option><option value="archive">مؤرشفة</option>
   </select>
  </div>
  {message&&<p role="status" className="bg-emerald-900/40 border border-emerald-700 p-3 rounded-lg text-sm text-emerald-200">{message}</p>}
  {error&&<p role="alert" className="bg-rose-950/60 border border-rose-800 p-3 rounded-lg text-sm text-rose-200 break-words">{error}</p>}
  <div className="flex flex-col lg:flex-row gap-4">
   <div className="lg:w-[32%] shrink-0 max-h-[70vh] overflow-auto space-y-2">
    {!list.length&&<p className="text-sm p-4 text-slate-400">{busy?'جارٍ القراءة…':'لا توجد مستندات لهذا المستخدم حسب البحث.'}</p>}
    {list.map(t=><button key={targetKey(t)} disabled={busy} onClick={()=>open(t)} className={'block w-full text-right p-3 rounded-lg border '+(selected&&targetKey(selected)===targetKey(t)?'border-blue-500 bg-blue-950/60':'border-slate-700 bg-slate-800/60 hover:bg-slate-800')}>
      <div className="flex items-center justify-between gap-2"><span className="text-white font-bold text-sm flex items-center gap-1"><FileText className="w-4 h-4"/>{t.document.entity==='invoices'?'فاتورة':'سند'}</span><span className="text-xs text-amber-300">{t.archiveId?'مؤرشفة':statusLabel[t.command.status]}</span></div>
      <div className="text-xs truncate mt-1" dir="ltr">{label(t)}</div>
      <p className="text-sm truncate">{String(t.document.value?.partyName||t.document.value?.customerName||'')}</p>
      <p className="text-xs text-slate-400">{String(t.document.value?.date||'بدون تاريخ')} · {number(t.document.value?.amount??t.document.value?.totalAmount)} {String(t.document.value?.currency||'')}</p>
      {!t.restorable&&<p className="text-xs text-emerald-300">نسخة تاريخية — للعرض فقط</p>}
    </button>)}
   </div>
   {selected&&draft?<div className="flex-1 min-w-0 border border-slate-700 rounded-xl p-4 bg-slate-800/50 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-bold text-white">معالجة {selected.document.entity==='invoices'?'الفاتورة':'السند'}</h4>
      <button disabled={busy} onClick={()=>void compare()} className={btn+' bg-blue-700'}>مقارنة مع النسخة المعتمدة</button></div>
    <div className="text-xs text-slate-400 break-all" dir="ltr">{selected.command.id}</div>
    {selected.command.error&&<div className="flex gap-2 bg-amber-950/40 border border-amber-800 rounded-lg p-2 text-xs text-amber-200"><AlertTriangle className="w-4 h-4 shrink-0"/><div><p className="font-bold">{explainSyncFailure(selected.command.error).title}</p><p>{explainSyncFailure(selected.command.error).nextStep}</p><details><summary>التفاصيل التقنية</summary><span className="break-all" dir="ltr">{selected.command.error}</span></details></div></div>}
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
     <div className="rounded-lg border border-slate-700 bg-slate-950/60 p-3 space-y-2"><h5 className="text-sm font-bold text-white">النسخة المحلية الأصلية</h5><DocumentSummary v={selected.document.value} entity={selected.document.entity}/></div>
     <div className="rounded-lg border border-slate-700 bg-slate-950/60 p-3 space-y-2"><h5 className="text-sm font-bold text-white">PostgreSQL — النسخة المعتمدة</h5>
      {inspection?<><p className="text-xs text-emerald-300">{inspection.committed?'تم العثور على عملية معتمدة بنفس المعرّف.':inspection.record?'تم العثور على المستند':'لم يوجد المستند بهذا المعرّف (سيعاد فحص القيود عند الترحيل).'}</p>
       {inspection.record&&<p className="text-xs">الإصدار {inspection.record.version}{inspection.record.value===null?' — سجل محذوف':''}</p>}
       <DocumentSummary v={inspection.record?.value} entity={selected.document.entity}/></>:<p className="text-slate-400 text-sm">اضغط مقارنة لقراءة السجل المعتمد دون تعديل.</p>}
     </div>
    </div>
    {kind==='review'&&<p className="text-sm text-amber-200">هذه عملية مركبة أو مرتبطة بقيود أخرى أو من نوع غير مدعوم للتصحيح المباشر. يمكنك معاينتها ومقارنتها؛ يلزم استخدام مسار تعديل المستند المعتمد، ولن يعيد المركز ترحيلها بصورة غير آمنة.</p>}
    {canRestore&&<div className="space-y-3 border-t border-slate-700 pt-3">
     <h5 className="text-sm font-bold text-white">تصحيح الطلب</h5>
     {kind==='revision'&&<label className="block text-xs">النسخة المالية التي تريد اعتمادها
      <select className={field} value={draft.useLocalFinancials?'local':'server'} onChange={e=>{
       const local=e.target.value==='local';setDraft({...makeDraft(selected,local?selected.document.value!:inspection!.record!.value!),useLocalFinancials:local});
      }}><option value="server">المعتمدة على السيرفر — مع تعديل التاريخ والبيان</option><option value="local">الاقتراح المحلي بكامل المبالغ والأصناف والدفعات — بعد المقارنة</option></select>
     </label>}
     {kind==='invoice'&&!canEditNewInvoice(selected)?<p className="text-amber-200 text-xs">الفاتورة مرتبطة بتفاصيل خاصة؛ يُسمح بإعادة إرسال الحزمة الأصلية فقط مع التحقق من عدم ترحيلها.</p>:<>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
       <label className="text-xs">التاريخ<input type="date" disabled={kind==='administration'} className={field} value={draft.date} onChange={e=>patch({date:e.target.value})}/></label>
       <label className="text-xs">البيان<input className={field} value={draft.notes} onChange={e=>patch({notes:e.target.value})}/></label>
       {kind==='administration'&&<><p className="text-xs text-emerald-200">تعديل إداري فقط؛ المبالغ والصندوق والقيود من النسخة المعتمدة.</p><label className="text-xs">ملاحظة الدفع<input className={field} value={draft.paymentNotes||''} onChange={e=>patch({paymentNotes:e.target.value})}/></label></>}
       {(kind==='voucher'||kind==='invoice'&&canEditNewInvoice(selected))&&draft.partyId&&
         <label className="text-xs">الطرف
          <select className={field} value={draft.partyId} disabled={kind==='voucher'&&!!(selected.document.value?.referenceInvoiceId||selected.document.value?.relatedDocId||selected.document.value?.subCustomerId||selected.document.value?.subCustomerName)} onChange={e=>patch({partyId:e.target.value})}>
           <option value={draft.partyId}>{parties.find(p=>p.id===draft.partyId)?.name||String(selected.document.value?.partyName||selected.document.value?.customerName||draft.partyId)}</option>
           {parties.filter(p=>p.id!==draft.partyId&&!p.isSubCustomer&&[kind==='voucher'?selected.document.value?.partyType:'customer','both'].includes(p.type)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
         </label>}
       {kind==='voucher'&&selected.document.value?.paymentMethod!=='cheque'&&<label className="text-xs">تصحيح الصندوق
        <select className={field} value={draft.treasuryId||''} onChange={e=>patch({treasuryId:e.target.value||undefined})}>
         <option value="">الإبقاء على الصندوق الأصلي — {String(selected.document.value?.treasuryAccountCode||'')}</option>
         {treasuries.filter(t=>t.status==='active'&&(t.type==='cash_box'||!t.currency||t.currency===(selected.document.value?.currency||'ILS'))).map(t=><option key={t.id} value={t.id}>{t.accountCode} — {t.name}</option>)}
        </select></label>}
       {(kind==='revision'||kind==='invoice'&&canEditNewInvoice(selected))&&<label className="text-xs">الصندوق البنكي للدفعة الأصلية (إن وجدت)
        <select className={field} value={draft.bankTreasuryId||''} onChange={e=>patch({bankTreasuryId:e.target.value||undefined})}>
         <option value="">الإبقاء على الصندوق الأصلي</option>
         {treasuries.filter(t=>t.status==='active'&&t.type!=='cash_box').map(t=><option key={t.id} value={t.id}>{t.accountCode} — {t.name}</option>)}
        </select></label>}
       {kind==='voucher'&&<>{(['amount','discount','exchangeRate'] as const).map((key,i)=><label className="text-xs" key={key}>{['المبلغ','الخصم','سعر الصرف'][i]}<input type="number" min={key==='discount'?0:0.000001} step="any" className={field} value={Number.isFinite(draft[key])?draft[key]:''} onChange={e=>patch({[key]:e.target.value===''?NaN:Number(e.target.value)})}/></label>)}
        <p className="text-xs">المبلغ الأساسي بعد التحويل: <b>{Number.isFinite(draft.amount!*draft.exchangeRate!)?(draft.amount!*draft.exchangeRate!).toFixed(2):'—'}</b></p></>}
      </div>
      {draft.lines&&<div className="overflow-auto"><table className="w-full text-xs"><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الخصم</th></tr></thead><tbody>
       {draft.lines.map((l,i)=><tr key={i}><td>{items?.[i]?.itemName||l.itemId}</td>{(['quantity','unitPrice','discount'] as const).map(k=><td key={k}><input aria-label={k+' '+(i+1)} className={field+' min-w-20'} type="number" step="any" min="0" disabled={k==='quantity'&&!!items?.[i]?.hasDimensions} value={Number.isFinite(l[k])?l[k]:''} onChange={e=>changeLine(i,k,e.target.value)}/></td>)}</tr>)}
      </tbody></table></div>}
     </>}
     <button disabled={busy} onClick={()=>void submit(false)} className={btn+' bg-emerald-700'}>حفظ التصحيح وإرساله بالمزامنة</button>
    </div>}
    {canKeep&&<button disabled={busy} onClick={()=>void submit(true)} className={btn+' bg-slate-700 border border-slate-500'}>اعتماد نسخة السيرفر وأرشفة الطلب المحلي</button>}
    {!selected.restorable&&<p className="text-xs text-slate-400">يمكن المقارنة فقط؛ توجد نسخة أحدث من الطلب أو سبق معالجته.</p>}
   </div>:<div className="flex-1 rounded-xl border border-dashed border-slate-700 grid place-items-center min-h-48 p-5 text-sm text-slate-400">اختر مستندًا من القائمة لفتحه ومعالجته.</div>}
  </div>
 </div>;
}
