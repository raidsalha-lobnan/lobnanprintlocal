import React from 'react';
import {AlertTriangle, ClipboardCopy, ShieldAlert, X} from 'lucide-react';
import type {SyncCommand, StoredRecord} from '../sync-next/types';
import {InvoiceRevisionAuditQuickCheck} from './InvoiceRevisionAuditQuickCheck';
import {InvoiceQuantityConfirmationPanel} from './InvoiceQuantityConfirmationPanel';

type Props={
  cmd:SyncCommand;
  server?:StoredRecord;
  isQuote:boolean;
  onClose:()=>void;
  onResolveRevision:(cmd:SyncCommand,version:number,useLocal:boolean)=>void;
  onRetryQuotation:(cmd:SyncCommand)=>Promise<void>;
  onQuantityResolved:()=>void;
};

/**
 * Full-screen-safe review of a locally durable invoice operation.
 * Never retries, deletes, clears an outbox command, or changes accounting
 * just by opening or closing the dialog.
 */
export const InvoiceRevisionReviewModal:React.FC<Props>=({
  cmd,server,isQuote,onClose,onResolveRevision,onRetryQuotation,onQuantityResolved
})=>{
  const dialogRef=React.useRef<HTMLDivElement|null>(null);
  const [copyStatus,setCopyStatus]=React.useState('');
  const change=cmd.changes.find(entry=>entry.entity==='invoices');
  const number=String(change?.value?.invoiceNumber||change?.id||'');
  const label=cmd.invoiceRevision?(isQuote?'تعديل عرض سعر':'تعديل فاتورة'):
    isQuote?'عرض سعر جديد':'فاتورة جديدة';
  const status=cmd.status==='pending'?'بانتظار المزامنة':
    cmd.status==='rejected'?'مرفوض من PostgreSQL':'يحتاج مراجعة';

  React.useEffect(()=>{
    dialogRef.current?.focus();
    const onKeyDown=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){event.preventDefault();onClose();}
      // The dialog should retain keyboard focus until the operator closes it.
      if(event.key!=='Tab')return;
      const focusable=dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"]), input:not([disabled]), select:not([disabled])'
      );
      if(!focusable?.length)return;
      const first=focusable[0],last=focusable[focusable.length-1];
      if(event.shiftKey&&document.activeElement===first){
        event.preventDefault();last.focus();
      }else if(!event.shiftKey&&document.activeElement===last){
        event.preventDefault();first.focus();
      }
    };
    document.addEventListener('keydown',onKeyDown);
    return ()=>document.removeEventListener('keydown',onKeyDown);
  },[onClose]);

  if(!change)return null;

  const error=String(cmd.error||'');
  const hasReconciliation=cmd.invoiceRevision&&cmd.status==='rejected'&&
    /INVOICE_REVISION_BASELINE_NEEDS_RECONCILIATION|مطابقة محاسبية قبل السماح بتعديل مالي/.test(error);
  const isRejectedQuoteRevision=isQuote&&hasReconciliation&&
    change.value?.workflowStatus==='quotation';

  const copyDetails=async()=>{
    try{
      await navigator.clipboard.writeText([
        label+' '+number,status,'',
        'رسالة الخادم:',error||'لا توجد رسالة خطأ مسجلة','',
        'التعديل المحفوظ على الجهاز:',
        JSON.stringify(change.value,null,2),
        ...(server?.value?['','النسخة المعتمدة للمقارنة:',JSON.stringify(server.value,null,2)]:[])
      ].join('\n'));
      setCopyStatus('نُسخت التفاصيل بنجاح');
    }catch{setCopyStatus('تعذر النسخ التلقائي؛ يمكنك تحديد النص من النافذة ونسخه يدوياً.');}
  };

  return <div
    data-testid="invoice-revision-review-backdrop"
    className="fixed inset-0 z-[250] flex items-center justify-center bg-slate-950/65 p-2 sm:p-5 print:hidden"
    onMouseDown={event=>{if(event.target===event.currentTarget)onClose();}}
  >
    <div ref={dialogRef} tabIndex={-1}
      role="dialog" aria-modal="true" aria-labelledby="invoice-revision-review-title"
      aria-describedby="invoice-revision-review-description"
      data-testid="invoice-revision-review-dialog"
      className="flex h-auto max-h-[94dvh] min-h-0 w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-amber-200 bg-white shadow-2xl outline-none"
      dir="rtl">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <ShieldAlert className="h-6 w-6 shrink-0 text-amber-700"/>
          <div className="min-w-0 space-y-1">
            <h2 id="invoice-revision-review-title" className="break-words text-lg font-extrabold text-slate-900 sm:text-xl">
              {label} — <span dir="ltr" className="inline-block font-mono">{number}</span>
            </h2>
            <p id="invoice-revision-review-description" className="text-sm text-amber-900">
              {status} — التفاصيل الكاملة والتشخيص المحاسبي، دون إعادة إرسال أو حذف.
            </p>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="إغلاق تفاصيل تعديل الفاتورة"
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-100">
          <X className="h-4 w-4"/> إغلاق
        </button>
      </header>

      <div data-testid="invoice-revision-review-scroll-content"
        className="min-h-0 flex-1 space-y-5 overflow-y-auto overflow-x-hidden p-4 sm:p-6">
        <section className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
          <h3 className="mb-3 flex items-center gap-2 text-base font-bold text-amber-950">
            <AlertTriangle className="h-5 w-5 shrink-0"/> سبب الرفض أو حالة العملية
          </h3>
          <p className="whitespace-pre-wrap break-words text-base leading-8 text-slate-900 [overflow-wrap:anywhere]">
            {error||'لا توجد رسالة خطأ مسجلة لهذه العملية. يمكن متابعة حالتها من طابور المزامنة.'}
          </p>
        </section>

        {hasReconciliation&&!isQuote&&
          <InvoiceQuantityConfirmationPanel cmd={cmd} onResolved={onQuantityResolved}/>}

        {hasReconciliation&&
          <section className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 sm:p-4">
            <h3 className="mb-1 text-base font-bold text-slate-900">التشخيص المحاسبي المباشر — قراءة فقط</h3>
            <InvoiceRevisionAuditQuickCheck invoiceId={change.id}/>
          </section>}

        {isRejectedQuoteRevision&&
          <button type="button" className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-bold text-white hover:bg-teal-800"
            onClick={()=>void onRetryQuotation(cmd)}>
            إعادة إرسال تعديل عرض السعر المحفوظ
          </button>}

        <section>
          <h3 className="mb-2 text-base font-bold text-slate-900">التعديل المحفوظ على هذا الجهاز</h3>
          <p className="mb-2 text-sm text-slate-600">
            هذه بيانات محفوظة محلياً وليست إثباتاً لاعتماد PostgreSQL.
          </p>
          <pre dir="ltr"
            data-testid="invoice-revision-local-json"
            className="max-h-[35dvh] w-full overflow-auto whitespace-pre-wrap break-all rounded-lg border border-slate-200 bg-slate-50 p-4 text-left font-mono text-xs leading-6 text-slate-900"
          >{JSON.stringify(change.value,null,2)}</pre>
        </section>

        {server?.value&&server.version>change.expectedVersion&&
          <section className="rounded-xl border border-slate-200 p-4">
            <h3 className="mb-2 text-base font-bold text-slate-900">النسخة المعتمدة على PostgreSQL للمقارنة</h3>
            <pre dir="ltr" className="max-h-[35dvh] w-full overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-50 p-4 text-left font-mono text-xs leading-6">
              {JSON.stringify(server.value,null,2)}
            </pre>
            <div className="mt-3 flex flex-wrap gap-3">
              <button type="button" className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold"
                onClick={()=>onResolveRevision(cmd,server.version,false)}>الاحتفاظ بالنسخة المعتمدة</button>
              <button type="button" className="rounded-lg border border-amber-400 px-4 py-2 text-sm font-semibold text-amber-900"
                onClick={()=>onResolveRevision(cmd,server.version,true)}>إرسال التعديل المحلي بعد المراجعة</button>
            </div>
          </section>}
      </div>

      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:px-6">
        <p className="text-xs font-semibold text-amber-950">
          فتح هذه النافذة أو إغلاقها لا يغيّر الفاتورة أو قيودها أو طابور المزامنة.
        </p>
        <div className="flex items-center gap-2">
          {copyStatus&&<span role="status" className="text-xs text-slate-700">{copyStatus}</span>}
          <button type="button" onClick={()=>void copyDetails()}
            className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm font-semibold text-indigo-800 hover:bg-indigo-50">
            <ClipboardCopy className="h-4 w-4"/> نسخ التفاصيل
          </button>
          <button type="button" onClick={onClose}
            className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-bold text-white hover:bg-slate-900">إغلاق</button>
        </div>
      </footer>
    </div>
  </div>;
};
