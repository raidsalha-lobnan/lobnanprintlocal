import React from 'react';
import {useAccounting} from '../context/AccountingContext';
import {authHeaders,publicSyncApiUrl,secureLoginEnabled,getCurrentSessionActorId} from '../services/secureAuth';
import type {SyncCommand} from '../sync-next/types';
import {previewConfirmedQuantities,isVerifiedQuantityConfirmationReceipt}
  from '../sync-next/quantityConfirmationProof';

type Props={cmd:SyncCommand;onResolved:()=>void};

/** A deliberately small, explicit operator confirmation for failed historical
 * posted-invoice edits. The authoritative service determines every GL delta.
 * No browser-side total is ever written directly to PostgreSQL. */
export const InvoiceQuantityConfirmationPanel:React.FC<Props>=({cmd,onResolved})=>{
  const {unifiedRepository}=useAccounting();
  const [busy,setBusy]=React.useState(false);
  const [error,setError]=React.useState('');
  const [status,setStatus]=React.useState('');
  const preview=React.useMemo(()=>previewConfirmedQuantities(cmd),[cmd]);
  if(!preview)return null;
  const confirm=async()=>{
    if(busy||!unifiedRepository)return;
    setBusy(true);setError('');setStatus('');
    try{
      if(!secureLoginEnabled())
        throw Error('سجّل الدخول إلى PostgreSQL بنفس مستخدم إنشاء التعديل.');
      // Refresh the exact pending entry before the first remote financial
      // request; never act upon a stale React closure.
      const saved=(await unifiedRepository.getLocalDb().pending())
        .find(row=>row.id===cmd.id);
      if(!saved||JSON.stringify(saved)!==JSON.stringify(cmd))
        throw Error('تغيرت العملية المحلية. أغلق النافذة وأعد فتحها قبل التأكيد.');
      if(!saved.actorId||saved.actorId!==getCurrentSessionActorId())
        throw Error('تأكيد هذه الفاتورة متاح فقط للمستخدم الذي أنشأ التعديل المحلي. لم يُرسل أي تصحيح.');

      const api=publicSyncApiUrl();
      const response=await fetch(api+'/api/v1/invoices/confirm-quantities',{
        method:'POST',cache:'no-store',
        headers:{...authHeaders(api),'Content-Type':'application/json'},
        body:JSON.stringify({confirmed:true,pendingCommandId:cmd.id,
          invoiceId:preview.invoiceId,expectedVersion:preview.expectedVersion,
          proposed:cmd.changes[0].value})
      });
      const data=await response.json();
      if(!response.ok){
        const reason=String(data?.details?.reason||data?.reason||data?.code||'');
        if(response.status===404)
          throw Error('خادم الأيهم لم يتحدث بعد إلى إصدار تأكيد الكميات. لم يتغير شيء.');
        if(response.status===401||response.status===403)
          throw Error('يتطلب التصحيح تسجيل الدخول بحساب مخوّل لتعديل الفاتورة.');
        if(response.status===409)
          throw Error('لم تثبت المطابقة المحاسبية لجميع الكميات والقيود. بقي التعديل محفوظًا دون تغيير. '+reason);
        throw Error('تعذر اعتماد الكميات (HTTP '+response.status+'). لم يُحذف التعديل المحلي. '+reason);
      }
      if(!isVerifiedQuantityConfirmationReceipt(data,preview))
        throw Error('رد الخادم لا يطابق الكميات المؤكدة. بقي التعديل محفوظًا للمراجعة.');
      // Local archive and adoption of the exact approved version are one
      // durable transaction. Never delete a rejected invoice in isolation.
      await unifiedRepository.getCoordinator().withPausedQueueMaintenance(
        ()=>unifiedRepository.getLocalDb()
          .archiveConfirmedQuantityCorrection(saved,data));
      unifiedRepository.requestSync();
      setStatus(data.status==='already-corrected'
        ?'الفاتورة مصححة مسبقًا؛ تم إغلاق التعارض القديم دون قيد جديد.'
        :'تم تصحيح الفاتورة والقيود المحاسبية بنجاح، دون حركة مخزون مكررة.');
      onResolved();
    }catch(e){
      setError(String(e instanceof Error?e.message:e));
    }finally{setBusy(false);}
  };
  return <section
    data-testid="invoice-quantity-confirmation"
    className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 sm:p-4 space-y-3 text-right"
    dir="rtl">
    <h3 className="text-base font-extrabold text-emerald-950">
      تأكيد الكميات وتصحيح القيود — <span dir="ltr">{preview.invoiceNumber}</span>
    </h3>
    <p className="text-sm text-slate-800">
      هل تؤكد أن الكميات المقترحة التالية هي الكميات الصحيحة؟
      لن يُنشئ النظام فاتورة جديدة أو يكرر حركة مخزون.
    </p>
    <div className="max-h-64 overflow-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-sm text-right">
        <thead className="sticky top-0 bg-slate-100 text-slate-800">
          <tr><th className="px-3 py-2">الصنف</th>
            <th className="px-3 py-2">المسجل قبل التصحيح</th>
            <th className="px-3 py-2">الكمية الصحيحة</th></tr>
        </thead>
        <tbody>
          {preview.lines.map(line=><tr key={line.itemId} className="border-t border-slate-200">
            <td className="px-3 py-2 text-slate-900">{line.name}</td>
            <td className="px-3 py-2 text-slate-600">{line.before}</td>
            <td className="px-3 py-2 font-bold text-emerald-800">{line.confirmed}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
    <p className="text-sm font-bold text-slate-900">
      الإجمالي بناءً على الكميات: {preview.confirmedTotal.toLocaleString('ar-EG')} ₪
    </p>
    <p className="text-xs text-slate-700">
      عند التأكيد يتحقق الخادم من حركات المخزون وأسعار الأصناف والقيود.
      إن كانت الفاتورة مصححة سابقًا، يُغلق التعارض فقط.
      إذا تعذرت المطابقة، لا يكتب شيئًا ولا يحذف التعديل.
    </p>
    {error&&<p role="alert" className="rounded bg-rose-100 px-3 py-2 text-sm text-rose-800">{error}</p>}
    {status&&<p role="status" className="rounded bg-emerald-100 px-3 py-2 text-sm text-emerald-900">{status}</p>}
    <button type="button" disabled={busy||!unifiedRepository} onClick={()=>void confirm()}
      className="rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
      {busy?'التحقق والتصحيح جاريان…':'أؤكد هذه الكميات — صحح الفاتورة والقيود'}
    </button>
  </section>;
};
