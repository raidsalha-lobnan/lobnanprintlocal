import React from 'react';
import type {ChequeRecord,ChequeStatus} from '../types';
import {PrintHeader} from './common/PrintHeader';
import {ReportSignatures} from './common/ReportSignatures';
import {ReportPdfButton} from './common/ReportPdfButton';

const statuses:Record<ChequeStatus,string>={held:'بالخزينة',deposited:'برسم التحصيل',endorsed:'مظهّر',collected:'محصّل بنكيًا',endorsed_collected:'محصّل لدى المستفيد',draft:'مسودة غير مسلّمة',delivered:'صادر غير مصروف',paid:'مصروف',returned:'مرتجع',cancelled:'ملغى'};
const events:Record<string,string>={receive:'استلام',receive_transfer:'استلام وتحويل',issue:'تحرير مسودة',deposit:'إيداع للتحصيل',endorse:'تظهير',clear_incoming:'تحصيل وارد',clear_outgoing:'صرف صادر',clear_endorsed:'تحصيل مظهّر',return_incoming:'إرجاع وارد',return_outgoing:'إرجاع صادر',reaccept:'إعادة استلام',deliver:'تسليم',cancel_draft:'إلغاء المسودة'};
const money=(n:number|undefined)=>n===undefined?'—':n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:3});
export function ChequePrintDocument({cheque,onClose}:{cheque:ChequeRecord;onClose?:()=>void}){
 const fields=[['رقم الشيك',cheque.chequeNumber],['البنك',cheque.bankName],['الساحب',cheque.drawerName],['الاستحقاق',cheque.dueDate],['المصدر',cheque.sourceName||cheque.sourceCustomerName||cheque.sourceSupplierName],['الحائز / المستفيد',cheque.holderName||cheque.supplierName],['المبلغ الأصلي',money(cheque.amount)+' '+cheque.currency],['سعر الصرف عند التسجيل',cheque.exchangeRate],['القيمة الدفترية',money(cheque.baseAmount)+' ₪'],['مرجع البنك',cheque.bankReference],['مكان الشيك',cheque.location],['غير قابل للتظهير',cheque.nonTransferable?'نعم':'لا']];
 return <div data-pdf-document className="print-modal-container fixed inset-0 z-[100] overflow-y-auto bg-slate-900/60 print:static print:overflow-visible print:bg-white" dir="rtl">
 <div className="mx-auto my-4 max-w-4xl bg-white rounded-lg print:max-w-none print:m-0 print:rounded-none">
 {onClose&&<div className="flex gap-2 p-3 print:hidden"><ReportPdfButton filename={'بيان شيك - '+cheque.serial} selector="[data-pdf-document]" scope="[data-pdf-document]" numberPages/><button type="button" onClick={()=>window.print()}>طباعة</button><button type="button" onClick={onClose}>إغلاق</button></div>}
 <div className="p-5 print:p-2 text-sm space-y-4">
 <PrintHeader title={'بيان حركة شيك '+(cheque.direction==='incoming'?'وارد':'صادر')} subtitle="Cheque lifecycle statement" docNumber={cheque.serial} docDate={cheque.date} badge={statuses[cheque.status]||cheque.status}/>
 <p className="text-xs font-bold text-center">وثيقة متابعة محاسبية — ليست شيكًا بنكيًا قابلاً للصرف</p>
 <div className="grid grid-cols-2 border border-slate-300 text-xs">{fields.map(([label,value])=><div key={label} className="border-b border-slate-200 p-2"><span className="text-slate-600">{label}: </span><strong>{value??'—'}</strong></div>)}</div>
 <h3 className="font-bold">سجل الحركات</h3>
 <table className="w-full border-collapse text-xs"><thead><tr className="bg-slate-100">{['التاريخ','الحركة','مرجع / بيان','سعر الصرف','المعادل ₪','فرق الصرف ₪'].map(x=><th key={x} className="border border-slate-300 p-2">{x}</th>)}</tr></thead><tbody>{(cheque.history||[]).map((h,i)=><tr key={h.id||i} className="print:break-inside-avoid">{[h.date,events[h.kind]||h.kind,[h.bankReference,h.notes].filter(Boolean).join(' — ')||'—',h.exchangeRate??'—',money(h.baseAmount),money(h.fxRealizedAmount)].map((x,j)=><td key={j} className="border border-slate-300 p-2">{x}</td>)}</tr>)}</tbody></table>
 <ReportSignatures rightLabel="المحاسب" centerLabel="مسؤول الشيكات" leftLabel="الإدارة والختم"/>
 </div></div></div>;
}
