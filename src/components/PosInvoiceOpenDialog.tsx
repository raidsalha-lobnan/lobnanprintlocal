import React, {useLayoutEffect, useRef} from 'react';
import type {Invoice} from '../types';

export interface InvoiceOpenRequest {
  invoice: Invoice;
  phase: 'confirm' | 'checking' | 'failed';
  error?: string;
}

export function PosInvoiceOpenDialog({request,onCancel,onProceed}:{
  request: InvoiceOpenRequest;
  onCancel: ()=>void;
  onProceed: ()=>void;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const cancel=useRef<HTMLButtonElement>(null);
  useLayoutEffect(()=>{
    const node=dialog.current!;
    node.showModal();
    return ()=>node.close();
  },[]);
  useLayoutEffect(()=>{cancel.current?.focus({preventScroll:true});},[request.phase]);
  const {invoice,phase}=request;
  return <dialog ref={dialog} aria-modal="true" aria-labelledby="pos-preview-title" dir="rtl"
    className="m-auto w-[min(32rem,94vw)] rounded-xl border border-slate-300 bg-white p-4 text-sm text-slate-900 shadow-xl backdrop:bg-slate-900/20"
    onCancel={e=>{e.preventDefault();onCancel();}}
    onKeyDown={e=>e.stopPropagation()}>
    <h2 id="pos-preview-title" className="font-bold text-blue-900">معاينة محلية · <bdi>{invoice.invoiceNumber}</bdi></h2>
    <div className="my-2 flex flex-wrap justify-between gap-2"><strong>{invoice.customerName}</strong><bdi>{invoice.date}</bdi></div>
    <div className="max-h-[36vh] overflow-auto">
      <table className="w-full text-right text-xs">
        <thead><tr><th>الصنف</th><th>الكمية</th><th>الإجمالي</th></tr></thead>
        <tbody>{(invoice.items||[]).map((line,i)=><tr className="border-t" key={i}>
          <td className="py-1">{line.itemName}</td><td>{line.quantity}</td><td>{line.total}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="border-t py-2 font-bold">إجمالي الفاتورة: <bdi>{invoice.totalAmount} {invoice.currency}</bdi></div>
    <p role="status" className="rounded bg-slate-50 p-2">
      {phase==='confirm'?'لديك بيانات غير محفوظة. هل تريد استبدالها بعد التحقق من الفاتورة المطلوبة؟':
        phase==='checking'?'جارٍ التحقق قبل التعديل. يمكنك إلغاء الفتح والعودة للكتابة.':request.error}
    </p>
    <div className="mt-3 flex gap-2">
      <button ref={cancel} type="button" className="rounded border px-3 py-2" onClick={onCancel}>العودة للكتابة (Esc)</button>
      {phase!=='checking'&&<button type="button" className="rounded bg-blue-800 px-3 py-2 text-white" onClick={onProceed}>
        {phase==='confirm'?'استبدال وفتح':'إعادة التحقق'}
      </button>}
    </div>
  </dialog>;
}
