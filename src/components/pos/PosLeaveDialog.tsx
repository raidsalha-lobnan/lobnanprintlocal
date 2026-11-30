import React from 'react';

type LeaveAction = 'save' | 'hold' | 'discard';
interface Props {
  busy: boolean;
  mode?: 'leave'|'new';
  onAction: (action:LeaveAction)=>void;
  onCancel: ()=>void;
}

/** Navigation is blocked until the operator explicitly resolves the unsent form. */
export const PosLeaveDialog:React.FC<Props> = ({busy,onAction,onCancel,mode='leave'}) => {
  const [confirmDiscard,setConfirmDiscard]=React.useState(false);
  const dialogRef=React.useRef<HTMLDivElement|null>(null);
  const cancelRef=React.useRef<HTMLButtonElement|null>(null);
  React.useLayoutEffect(()=>{
    if(!busy)cancelRef.current?.focus({preventScroll:true});
  },[busy,confirmDiscard]);
  React.useEffect(()=>{
    const dialog=dialogRef.current;
    if(!dialog)return;
    const handleKey=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){
        event.preventDefault();event.stopPropagation();
        if(!busy){if(confirmDiscard)setConfirmDiscard(false);else onCancel();}
      }else if(event.key==='Tab'){
        const buttons=Array.from(dialog.querySelectorAll('button:not([disabled])')).filter((el):el is HTMLButtonElement=>el instanceof HTMLButtonElement);
        if(!buttons.length){event.preventDefault();return;}
        const index=buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next=index<0?(event.shiftKey?buttons.length-1:0):(index+(event.shiftKey?-1:1)+buttons.length)%buttons.length;
        event.preventDefault();buttons[next].focus();
      }
    };
    dialog.addEventListener('keydown',handleKey);
    return()=>dialog.removeEventListener('keydown',handleKey);
  },[busy,confirmDiscard,onCancel]);
  return (
  <div className="fixed inset-0 z-[650] flex items-center justify-center bg-slate-950/60 p-3 print:hidden"
    dir="rtl" data-testid="pos-leave-dialog">
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="pos-leave-title"
      className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 text-slate-800 shadow-2xl">
      <h2 id="pos-leave-title" className="mb-2 text-lg font-extrabold">{mode==='new'?'فتح فاتورة جديدة':'مغادرة شاشة الكاشير'}</h2>
      <p className="mb-4 text-sm">{mode==='new'?'هناك فاتورة مفتوحة. اختر ما تريد فعله بها قبل فتح فاتورة جديدة.':'هناك فاتورة مفتوحة. اختر ما تريد فعله بها قبل الانتقال إلى الشاشة المطلوبة.'}</p>
      {confirmDiscard?<div className="space-y-2"><p className="text-sm text-rose-800">هل تريد تجاهل المدخلات الحالية؟ لن تتأثر الفواتير المحفوظة أو المعلّقة.</p><button type="button" disabled={busy} onClick={()=>onAction('discard')} className="w-full rounded-lg bg-rose-700 py-2 text-white font-bold">تأكيد التجاهل</button></div>:<div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <button type="button" disabled={busy} onClick={()=>onAction('save')}
          className="rounded-lg bg-emerald-700 px-3 py-3 text-sm font-bold text-white disabled:opacity-50">
          حفظ الفاتورة
        </button>
        <button type="button" disabled={busy} onClick={()=>onAction('hold')}
          className="rounded-lg bg-amber-600 px-3 py-3 text-sm font-bold text-white disabled:opacity-50">
          تعليق الفاتورة
        </button>
        <button type="button" disabled={busy} onClick={()=>setConfirmDiscard(true)}
          className="rounded-lg bg-rose-700 px-3 py-3 text-sm font-bold text-white disabled:opacity-50">
          تجاهل الفاتورة
        </button>
      </div>}
      <p className="mt-3 text-xs text-slate-500">
        {mode==='new'?'بعد الحفظ أو التعليق أو التجاهل ستُفتح فاتورة جديدة فارغة. الإلغاء يبقي بياناتك كما هي.':'بعد الحفظ أو التعليق أو التجاهل ستُفتح فاتورة جديدة فارغة عند العودة. إلغاء المغادرة يبقي بياناتك كما هي.'}
      </p>
      <button ref={cancelRef} type="button" disabled={busy} onClick={()=>confirmDiscard?setConfirmDiscard(false):onCancel()}
        className="mt-3 w-full rounded-lg border border-slate-300 bg-slate-100 py-2 text-sm font-bold disabled:opacity-50">
        {confirmDiscard?'رجوع':'إلغاء — البقاء في الكاشير'}
      </button>
      {busy&&<p role="status" className="mt-2 text-center text-xs text-blue-800">جاري تأكيد حفظ العملية على الجهاز…</p>}
    </div>
  </div>
  );
};
