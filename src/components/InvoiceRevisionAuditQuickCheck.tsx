import React,{useState} from 'react';
import {authHeaders,publicSyncApiUrl,secureLoginEnabled} from '../services/secureAuth';

type CaseReport={
  invoiceId:string;invoiceNumber:string;version:number;
  status:'historical_baseline_needs_review'|'baseline_only_verified';
  reason:string|null;readOnly:true;proposedEditVerified:false;
  evidence:{
    salesJournalCount:number;cogsJournalCount:number;
    correctionJournalCount:number;totalLinkedJournalCount:number;
    stockMovementCandidateCount:number;suspiciousStockMovementCount:number;
  };
  linkedJournalIds:string[];linkedMovementIds:string[];
  financialEvidence?:{
    readOnly:true;correctionAuthorized:false;
    sourceInvoiceTotal:number|null;sourceInvoiceOutstanding:number|null;
    linkedAccountEvidence:{
      receivable1201NetDebit:number|null;sales4101NetCredit:number|null;
      cost5101NetDebit:number|null;inventory1301NetCredit:number|null;
      tax2103NetCredit:number|null;delivery2104NetCredit:number|null;
    };
    exactOwnedStock:{
      movementCount:number;totalCostOfPhysicalIssues:number|null;
      invalidMovementCost:boolean;perItemQuantities:Array<{itemId:string;quantity:number}>;
    };
    differenceBetweenPostedCOGSAndPhysicalIssues:number|null;
    party:{id:string;version:number|null;cachedBalance:number|null;evidenceForOtherPartyDocuments:string};
    invalidJournalLine:boolean;
  };
  stockQuantityEvidence?:{
    mode:string;accountingRepairAuthorized:false;truncated:boolean;
    items:Array<{
      itemId:string;expectedInvoiceQuantity:number;explicitQuantity:number;
      legacyCandidateQuantity:number;rawCandidateQuantity:number;
      matchesRawCandidates:boolean;candidateCount:number;
      unverifiedMovementCount:number;invalidQuantityCount:number;
      possibleDuplicateCount:number
    }>;
    candidateMovements:Array<{
      movementId:string;itemId:string;movementType:string;date:string;
      referenceNumber:string;quantity:number|null;ownership:string;
      candidate:boolean;candidateSignedQuantity:number|null;
    }>
  };
};
const reasonAr=(raw:string)=>{
 if(raw.includes('REVISION_STOCK_BASELINE_MISMATCH'))
  return 'كمية المخزون المسجلة لا تطابق الكميات الموجودة في الفاتورة المعتمدة.';
 if(raw.includes('REVISION_COST_BASELINE_MISMATCH'))
  return 'قيمة تكلفة المخزون المسجلة لا تطابق قيد تكلفة المبيعات.';
 if(raw.includes('REVISION_FINANCIAL')||raw.includes('REVISION_ACCOUNT'))
  return 'أرصدة الحسابات الناتجة عن القيود لا تطابق القيم المحاسبية للفـاتورة.';
 if(raw.includes('REVISION_DUPLICATE_HISTORY'))
  return 'هناك قيود تاريخية متكررة تحتاج تسوية موثقة.';
 if(raw.includes('REVISION_REQUIRES_RECONCILED_JOURNAL_HISTORY'))
  return 'سجل القيود المحاسبية المرتبطة بالفاتورة ناقص أو غير متسق.';
 if(raw.includes('REVISION_STOCK_COST_CHANGED_WITHOUT_REVALUATION'))
  return 'حركات الصنف تحمل تكلفة مختلفة دون مستند إعادة تقييم.';
 if(raw.includes('REVISION_EXTRA_STOCK_MOVEMENT'))
  return 'هناك حركة مخزون إضافية غير مثبتة ضمن أصناف الفاتورة.';
 return 'توجد تفاصيل محاسبية تاريخية تتطلب مطابقة مستندية؛ رمز السبب الفني أدناه.';
};
/**
 * An admin-initiated one-invoice read only diagnostic. Never calls POST,
 * accepts no proposed financial edits and cannot retry a rejected command.
 */
export const InvoiceRevisionAuditQuickCheck:React.FC<{invoiceId:string}>=({invoiceId})=>{
 const [busy,setBusy]=useState(false);
 const [result,setResult]=useState<CaseReport|null>(null);
 const [error,setError]=useState('');
 const check=async()=>{
  if(busy||!invoiceId)return;
  setBusy(true);setError('');setResult(null);
  try{
   if(!secureLoginEnabled())throw Error('يتطلب فحص الفواتير تسجيل الدخول عبر خادم PostgreSQL.');
   const api=publicSyncApiUrl();
   const response=await fetch(
    api+'/api/v1/admin/invoices/reconciliation?invoiceId='+encodeURIComponent(invoiceId),
    {method:'GET',headers:authHeaders(api),cache:'no-store'}
   );
   if(response.status===403)throw Error('الفحص متاح لمدير النظام فقط.');
   if(response.status===404)throw Error('لم يجد الخادم الفاتورة أو لم تُحدّث خدمة التدقيق بعد. لا تُعد إنشاء الفاتورة.');
   if(!response.ok)throw Error('لم يكتمل التدقيق (HTTP '+response.status+').');
   const report:CaseReport=await response.json();
   if(report.invoiceId!==invoiceId||report.readOnly!==true||
      report.proposedEditVerified!==false||!report.evidence)
    throw Error('لم يطابق رد الخادم هوية الفاتورة أو ضمان القراءة فقط.');
   setResult(report);
  }catch(err){setError(String(err instanceof Error?err.message:err));}
  finally{setBusy(false);}
 };
 return <div className="mt-2 rounded border border-blue-200 bg-blue-50 p-2 text-right text-xs" dir="rtl">
   <button type="button" disabled={busy} onClick={()=>void check()}
     className="rounded bg-indigo-700 px-3 py-1.5 font-bold text-white disabled:opacity-50">
     {busy?'جارٍ فحص الفاتورة من PostgreSQL…':'تشخيص سبب رفض تعديل هذه الفاتورة — قراءة فقط'}
   </button>
   <span className="mr-2 text-slate-600">لا يعيد الحفظ ولا يحذف الأمر المرفوض.</span>
   {error&&<p role="alert" className="mt-2 font-bold text-rose-800">{error}</p>}
   {result&&<div className="mt-2 space-y-1 rounded border border-slate-200 bg-white p-2">
      <p className="font-extrabold text-slate-900">
       {result.invoiceNumber} — نسخة PostgreSQL #{result.version}
      </p>
      <p className="text-amber-900">
       {result.status==='historical_baseline_needs_review'?
         reasonAr(result.reason||''):
         'تطابقت النسخة التاريخية الحالية عند فحصها دون تعديل؛ لكن هذا لا يُجيز اعتماد التعديل المرفوض. يلزم مراجعة التغييرات المطلوبة وسجلها.'}
      </p>
      <p>قيد مبيعات: {result.evidence.salesJournalCount} | قيد تكلفة: {result.evidence.cogsJournalCount}
        | قيود تصحيح: {result.evidence.correctionJournalCount} | مرشحات حركة مخزون: {result.evidence.stockMovementCandidateCount}
      </p>
      {!!result.evidence.suspiciousStockMovementCount&&<p className="text-rose-800 font-bold">
       حركات مخزون ذات مرجع أو تاريخ غير مثبت: {result.evidence.suspiciousStockMovementCount}
      </p>}
      {result.reason&&<p dir="ltr" className="break-all rounded bg-slate-100 p-1 font-mono text-slate-700">
       {result.reason}
      </p>}
      {result.financialEvidence&&
        <div className="space-y-2 border-t border-slate-200 pt-2">
          <p className="font-extrabold text-slate-900">مطابقة القيد المالي وتكلفة المخزون — قراءة فقط</p>
          <p className="text-amber-900">وجود حركة مخزون بكمية 15 لا يثبت أن قيد تكلفة المبيعات صحيح؛ قد يكون قيد التكلفة محسوباً على 7000.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
            {([
              ['إجمالي الفاتورة الأصلية',result.financialEvidence.sourceInvoiceTotal],
              ['المتبقي الأصلي على العميل',result.financialEvidence.sourceInvoiceOutstanding],
              ['صافي الذمة المدين 1201',result.financialEvidence.linkedAccountEvidence.receivable1201NetDebit],
              ['صافي إيراد المبيعات 4101',result.financialEvidence.linkedAccountEvidence.sales4101NetCredit],
              ['صافي تكلفة المبيعات 5101',result.financialEvidence.linkedAccountEvidence.cost5101NetDebit],
              ['صافي تخفيض مخزون الدفاتر 1301',result.financialEvidence.linkedAccountEvidence.inventory1301NetCredit],
              ['تكلفة حركات المخزون الفعلية المرتبطة بالمعرّف',result.financialEvidence.exactOwnedStock.totalCostOfPhysicalIssues],
              ['فرق قيد التكلفة عن الحركات الفعلية',result.financialEvidence.differenceBetweenPostedCOGSAndPhysicalIssues],
              ['الرصيد المخزن لحساب العميل (ليس إثباتاً للمطابقة)',result.financialEvidence.party.cachedBalance]
            ] as Array<[string,number|null]>).map(([label,value])=>
              <div key={label} className="flex flex-wrap justify-between gap-2 rounded bg-slate-100 p-1">
                <span>{label}</span><strong dir="ltr">{value===null?'غير موثق':value.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₪'}</strong>
              </div>)}
          </div>
          {(result.financialEvidence.invalidJournalLine||result.financialEvidence.exactOwnedStock.invalidMovementCost)&&
           <p className="font-bold text-rose-800">بعض مبالغ القيود أو حركات المخزون غير صالحة؛ أوقف أي تسوية حتى فحص المستندات.</p>}
          <p className="font-bold text-rose-800">
            هذا ملخص للقيود المرتبطة بالفاتورة فقط. لا يثبت صحة رصيد العميل الشامل أو عدم وجود سندات أخرى. ممنوع اعتماد تسوية أو إعادة ترحيل تلقائية من التقرير.
          </p>
        </div>}
      {(result.stockQuantityEvidence?.items?.length??0)>0&&
        <div className="space-y-1 border-t border-slate-200 pt-2">
          <p className="font-extrabold text-slate-900">مطابقة كميات الأصناف — قراءة فقط</p>
          <p className="text-amber-900">مجاميع الحركات أولية وقد تتضمن سجلات قديمة مكررة؛ لا يجوز تصحيح الرصيد بناءً عليها وحدها.</p>
          <div className="max-w-full overflow-x-auto">
            <table className="w-full min-w-[460px] border-collapse text-[11px] text-right">
              <thead><tr className="bg-slate-100">
                <th className="border p-1">معرّف الصنف</th>
                <th className="border p-1">كمية الفاتورة</th>
                <th className="border p-1">حركات بمعرّف صريح</th>
                <th className="border p-1">حركات مرشحة برقم وتاريخ</th>
                <th className="border p-1">المجموع الأولي</th>
              </tr></thead>
              <tbody>{result.stockQuantityEvidence.items.map(item=>
                <tr key={item.itemId} className={item.matchesRawCandidates?'bg-white':'bg-amber-50'}>
                  <td className="border p-1 font-mono" dir="ltr">{item.itemId}</td>
                  <td className="border p-1 text-center" dir="ltr">{item.expectedInvoiceQuantity}</td>
                  <td className="border p-1 text-center" dir="ltr">{item.explicitQuantity}</td>
                  <td className="border p-1 text-center" dir="ltr">{item.legacyCandidateQuantity}</td>
                  <td className="border p-1 text-center" dir="ltr">{item.rawCandidateQuantity}</td>
                </tr>)}</tbody>
            </table>
          </div>
          {result.stockQuantityEvidence.items.some(item=>item.possibleDuplicateCount>0)&&
            <p className="font-bold text-amber-900">تحذير: توجد حركات تاريخية مرشحة للتكرار. لا تجمع الكميات دون إثبات ملكية كل حركة.</p>}
          {result.stockQuantityEvidence.truncated&&
            <p className="font-bold text-rose-900">تم اختصار بعض الأدلة. لا تعتمد الأرقام كجرد كامل.</p>}
          <details><summary className="cursor-pointer font-semibold text-indigo-800">تفاصيل كميات حركات المخزون لكل صنف</summary>
            <div className="max-h-60 overflow-x-auto overflow-y-auto">
              <table className="min-w-[640px] w-full border-collapse text-[10px]">
                <thead><tr className="bg-slate-100">
                  <th className="border p-1">الحركة</th><th className="border p-1">الصنف</th>
                  <th className="border p-1">النوع</th><th className="border p-1">الكمية</th>
                  <th className="border p-1">التاريخ</th><th className="border p-1">نوع الربط</th>
                </tr></thead>
                <tbody>{result.stockQuantityEvidence.candidateMovements.map(row=>
                  <tr key={row.movementId}>
                    <td dir="ltr" className="border p-1 font-mono">{row.movementId}</td>
                    <td dir="ltr" className="border p-1 font-mono">{row.itemId}</td>
                    <td className="border p-1">{row.movementType}</td>
                    <td dir="ltr" className="border p-1 text-center">{row.quantity??'—'}</td>
                    <td className="border p-1">{row.date}</td>
                    <td className="border p-1">{row.ownership}</td>
                  </tr>)}</tbody>
              </table>
            </div>
          </details>
        </div>}
      <details><summary className="cursor-pointer font-semibold text-indigo-800">معرّفات القيود وحركات المخزون المرتبطة للمراجعة</summary>
        <p className="break-all">القيود: {result.linkedJournalIds.join('، ')||'لا يوجد'}</p>
        <p className="break-all">الحركات: {result.linkedMovementIds.join('، ')||'لا يوجد'}</p>
      </details>
      <p className="font-bold text-rose-800">تقرير تشخيص فقط. لا تُعد إرسال التعديل ولا تعتمد تسوية آلية دون دليل محاسبي ومراجعة.</p>
   </div>}
 </div>;
};
