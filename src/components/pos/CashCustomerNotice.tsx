import React,{useLayoutEffect,useRef} from 'react';

export function CashCustomerNotice({onDismiss}:{onDismiss:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  return <dialog ref={ref} dir="rtl" role="alertdialog" aria-modal="true"
    aria-labelledby="cash-customer-title" aria-describedby="cash-customer-help"
    onCancel={e=>{e.preventDefault();onDismiss();}}
    onKeyDown={e=>{e.stopPropagation();if(e.repeat&&e.key==='Enter')e.preventDefault();}}
    className="m-auto w-[min(92vw,28rem)] rounded-xl border border-slate-200 bg-white p-5 text-right shadow-xl backdrop:bg-slate-900/35">
    <h2 id="cash-customer-title" className="text-lg font-bold text-slate-900">بقي مبلغ على فاتورة الزبون النقدي</h2>
    <p id="cash-customer-help" className="my-3 text-sm leading-7 text-slate-700">
      لا يمكن حفظ الفاتورة بالآجل للزبون النقدي العام. سدّد كامل المبلغ نقدًا أو عبر البنك، أو أدخل اسم زبون فرعي أو اختر عميلًا مسجّلًا.
    </p>
    <button type="button" onClick={onDismiss}
      className="rounded-lg bg-sky-800 px-5 py-2 text-sm font-bold text-white focus-visible:outline-offset-2">
      العودة للفاتورة
    </button>
  </dialog>;
}
