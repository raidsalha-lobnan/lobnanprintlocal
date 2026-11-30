import React,{useMemo,useState} from 'react';
import {FileText,Printer,X} from 'lucide-react';
import {useAccounting} from '../../context/AccountingContext';
import type {Invoice} from '../../types';
import {formatInvoiceCustomerDisplay} from '../../utils/partyUtils';
import {formatDateDisplay} from '../../utils/dateUtils';

interface Props{onClose:()=>void;onOpen:(invoice:Invoice)=>void;onPrint:(invoice:Invoice)=>void;}
export const PosQuotationsSidebar:React.FC<Props>=({onClose,onOpen,onPrint})=>{
 const {invoices,parties}=useAccounting();
 const [query,setQuery]=useState('');
 const [from,setFrom]=useState('');
 const [to,setTo]=useState('');
 const [page,setPage]=useState(1);
 const quotes=useMemo(()=>invoices.filter(inv=>inv.workflowStatus==='quotation')
  .filter(inv=>(!from||inv.date>=from)&&(!to||inv.date<=to))
  .filter(inv=>{const q=query.trim().toLowerCase();return !q||[inv.invoiceNumber,formatInvoiceCustomerDisplay(inv,parties),inv.notes].some(v=>String(v||'').toLowerCase().includes(q));})
  .sort((a,b)=>(b.date||'').localeCompare(a.date||'')||(b.invoiceNumber||'').localeCompare(a.invoiceNumber||'',undefined,{numeric:true})),[invoices,parties,query,from,to]);
 const pages=Math.max(1,Math.ceil(quotes.length/75)),current=Math.min(page,pages);
 return <section className="flex flex-col h-full min-h-0 bg-white text-slate-800" dir="rtl">
  <header className="flex items-center gap-2 bg-teal-800 text-white p-2 font-bold text-sm"><FileText size={16}/> عروض الأسعار <span className="text-xs">({quotes.length})</span><button type="button" className="mr-auto p-1" onClick={onClose} title="إغلاق"><X size={16}/></button></header>
  <div className="p-2 space-y-1 border-b border-slate-200">
   <input value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}} placeholder="بحث برقم العرض أو العميل" className="w-full border rounded p-1 text-xs"/>
   <div className="flex gap-1 text-xs"><label className="flex-1 min-w-0">من<input type="date" value={from} onChange={e=>{setFrom(e.target.value);setPage(1);}} className="w-full border rounded"/></label><label className="flex-1 min-w-0">إلى<input type="date" value={to} onChange={e=>{setTo(e.target.value);setPage(1);}} className="w-full border rounded"/></label></div>
   <p className="text-xs text-teal-800">عروض غير محاسبية — لا تُحتسب ضمن المبيعات أو الذمم.</p>
  </div>
  <div className="flex-1 min-h-0 overflow-auto"><table className="text-xs w-full"><thead><tr><th>رقم العرض</th><th>العميل / التاريخ</th><th>قيمة العرض</th><th>إجراءات</th></tr></thead><tbody>
   {quotes.slice((current-1)*75,current*75).map(inv=><tr key={inv.id} className="hover:bg-teal-50">
    <td><button type="button" onClick={()=>onOpen(inv)} className="font-bold text-teal-800 p-1">{inv.invoiceNumber||'محلي'}</button></td>
    <td><div className="p-1">{formatInvoiceCustomerDisplay(inv,parties)}</div><div className="text-slate-500 px-1">{formatDateDisplay(inv.date)}</div></td>
    <td className="text-center font-bold">{Number(inv.totalAmount||0).toFixed(2)} {inv.currencySymbol||''}</td>
    <td><div className="flex justify-center gap-1 p-1"><button type="button" onClick={()=>onOpen(inv)} className="border rounded px-1">فتح</button><button type="button" onClick={()=>onPrint(inv)} title="طباعة عرض السعر" className="border rounded p-1"><Printer size={14}/></button></div></td>
   </tr>)}
  </tbody></table>{!quotes.length&&<p className="p-4 text-center text-slate-500 text-xs">لا توجد عروض أسعار مطابقة.</p>}</div>
  <footer className="p-2 border-t flex items-center justify-between text-xs"><button type="button" disabled={current<=1} onClick={()=>setPage(current-1)}>السابق</button><span>{current} / {pages}</span><button type="button" disabled={current>=pages} onClick={()=>setPage(current+1)}>التالي</button></footer>
 </section>;
};
