import React,{useState} from 'react';
import {useAccounting} from '../context/AccountingContext';
import {ReceiptVoucherModal} from './pos/ReceiptVoucherModal';
import {PaymentVoucherModal} from './purchases/PaymentVoucherModal';
import {VoucherPrintModal} from './VoucherPrintModal';

type VoucherKind='receipt'|'payment';
/** Direct authenticated entry into the original accounting forms. No duplicate posting path. */
export function TelegramVoucherEntry(){
 const {hasPermission,unifiedRepository,selectedVoucherForPrint}=useAccounting();
 const receipt=hasPermission('view_accounting')&&hasPermission('create_receipt');
 const payment=hasPermission('view_accounting')&&hasPermission('create_payment');
 const [kind,setKind]=useState<VoucherKind|null>(null);
 const [closed,setClosed]=useState(false);
 const current=kind==='payment'&&payment?'payment':kind==='receipt'&&receipt?'receipt':receipt?'receipt':payment?'payment':null;
 const choose=(next:VoucherKind)=>{setKind(next);setClosed(false);};
 const switchTo=(next:VoucherKind)=>{if(window.confirm('الانتقال إلى نوع السند الآخر؟ لن تُحفظ المدخلات غير المحفوظة.'))choose(next);};
 return <div dir="rtl" className="min-h-dvh bg-slate-50 p-2">
   {(closed||!unifiedRepository||!current)&&<div className="mx-auto max-w-lg rounded-xl border bg-white p-2 space-y-2">
    <h1 className="text-base font-bold">سند قبض - صرف</h1>
    {!unifiedRepository?<p>جارٍ تجهيز بيانات الحساب...</p>:!current?<p>لا توجد صلاحية لإدخال السندات.</p>:<div className="flex gap-2">
      {receipt&&<button type="button" className="flex-1 rounded bg-emerald-700 px-3 py-2 text-white font-bold" onClick={()=>choose('receipt')}>سند قبض جديد</button>}
      {payment&&<button type="button" className="flex-1 rounded bg-rose-700 px-3 py-2 text-white font-bold" onClick={()=>choose('payment')}>سند صرف جديد</button>}
    </div>}
    <a className="block text-center text-blue-700 underline" href="?telegram=home">القائمة الرئيسية</a>
   </div>}
   {unifiedRepository&&!closed&&!selectedVoucherForPrint&&current==='receipt'&&
    <ReceiptVoucherModal quickTelegram isOpen onClose={()=>setClosed(true)} onSwitchVoucherType={payment?()=>switchTo('payment'):undefined}/>}
   {unifiedRepository&&!closed&&!selectedVoucherForPrint&&current==='payment'&&
    <PaymentVoucherModal quickTelegram isOpen onClose={()=>setClosed(true)} onSwitchVoucherType={receipt?()=>switchTo('receipt'):undefined}/>}
   <VoucherPrintModal/>
 </div>;
}
