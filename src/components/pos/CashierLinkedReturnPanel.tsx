import React,{useEffect,useMemo,useRef,useState} from 'react';
import {useAccounting} from '../../context/AccountingContext';
import {quoteLinkedSalesReturn} from '../../sync-next/linkedSalesReturnQuote';
import {calculateLinkedPurchaseReturn} from '../../sync-next/linkedPurchaseReturn';
import {CashierOperationButton} from './CashierOperationButton';
import {CASHIER_OPERATION_META} from '../../utils/cashierOperationMode';
import {DateInput} from '../common/DateInput';
import type {SalesReturn} from '../../types';
type Mode='saleReturn'|'purchaseReturn';
type Draft={requestId:string;sourceId:string;date:string;quantities:Record<string,string>;settlement:SalesReturn['settlementType'];treasury:string;notes:string};
const today=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
const empty=():Draft=>({requestId:crypto.randomUUID(),sourceId:'',date:today(),quantities:{},settlement:'credit_balance',treasury:'',notes:''});
export const CashierLinkedReturnPanel:React.FC<{mode:Mode;ownerId:string;onCycle:()=>void;onClose:()=>void}>=({mode,ownerId,onCycle,onClose})=>{
 const a=useAccounting(),sale=mode==='saleReturn',meta=CASHIER_OPERATION_META[mode];
 const key='pos_linked_return_draft_v1:'+ownerId+':'+mode;
 const [draft,setDraft]=useState<Draft>(()=>{try{const d=JSON.parse(localStorage.getItem(key)||'null');return d&&typeof d.sourceId==='string'&&typeof d.quantities==='object'?{...d,requestId:d.requestId||crypto.randomUUID()}:empty();}catch{return empty();}});
 const [query,setQuery]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const [savedId,setSavedId]=useState('');
 useEffect(()=>{const id=(sale?'srn-':'prn-')+draft.requestId;const found=(sale?a.salesReturns:a.purchaseReturns).find(r=>r.id===id);if(found){setSavedId(id);setDraft(empty());}},[draft.requestId,sale,a.salesReturns,a.purchaseReturns]);
 const lock=useRef(false);
 const set=(patch:Partial<Draft>)=>setDraft(d=>({...d,...patch}));
 const authorized=a.hasPermission('add')&&a.hasPermission('edit')&&a.hasPermission('view_accounting')&&a.hasPermission('view_inventory')&&(!sale||a.hasPermission('view_invoices'));
 const allowed=new Set(a.getAllowedBranchesForUser().filter(b=>b.status==='active').map(b=>b.id));
 const sales=a.invoices.filter(i=>i.isAccountingPosted===true&&i.workflowStatus!=='quotation'&&!i.deletedAt&&!i.invoiceNumber.startsWith('TEMP-')&&!!i.branchId&&allowed.has(i.branchId));
 const purchases=a.purchases.filter(i=>!i.invoiceNumber.startsWith('TEMP-')&&!!i.branchId&&allowed.has(i.branchId));
 const originalSale=sales.find(i=>i.id===draft.sourceId),originalPurchase=purchases.find(i=>i.id===draft.sourceId);
 const source=sale?originalSale:originalPurchase;
 const documents=(sale?sales:purchases).filter(i=>i.id===draft.sourceId||[i.invoiceNumber,'customerName' in i?i.customerName:i.supplierName].some(v=>String(v).toLowerCase().includes(query.toLowerCase()))).slice(0,150);
 const picked=Object.entries(draft.quantities).map(([itemId,q])=>({itemId,quantity:Number(q)})).filter(l=>l.quantity!==0);
 const result=useMemo(()=>{
  try{
   const quote=sale&&originalSale?quoteLinkedSalesReturn(originalSale,a.salesReturns,a.stockMovements,[]):!sale&&originalPurchase?calculateLinkedPurchaseReturn(originalPurchase,a.purchaseReturns,[]):null;
   if(!quote)return {quote:null,calc:null,error:''};
   const calc=sale?quoteLinkedSalesReturn(originalSale!,a.salesReturns,a.stockMovements,picked):calculateLinkedPurchaseReturn(originalPurchase!,a.purchaseReturns,picked);
   return {quote,calc,error:''};
  }catch(e){
   try{
    const quote=sale&&originalSale?quoteLinkedSalesReturn(originalSale,a.salesReturns,a.stockMovements,[]):!sale&&originalPurchase?calculateLinkedPurchaseReturn(originalPurchase,a.purchaseReturns,[]):null;
    return {quote,calc:null,error:String(e instanceof Error?e.message:e)};
   }catch{return {quote:null,calc:null,error:String(e instanceof Error?e.message:e)};}
  }
 },[mode,originalSale,originalPurchase,a.salesReturns,a.purchaseReturns,a.stockMovements,draft.quantities]);
 const calc=result.calc;
 const [storageFailed,setStorageFailed]=useState(false);
 const persist=()=>{try{const raw=JSON.stringify(draft);localStorage.setItem(key,raw);if(localStorage.getItem(key)!==raw)throw Error('DRAFT_NOT_CONFIRMED');setStorageFailed(false);return true;}catch{setStorageFailed(true);return false;}};
 useEffect(()=>{persist();},[draft,key]);
 const saved=sale?a.salesReturns.find(x=>x.id===savedId):a.purchaseReturns.find(x=>x.id===savedId);
 const print=()=>{
  if(!saved||saved.returnNumber.startsWith('TEMP-')){alert('تم الحفظ محليًا؛ انتظر الرقم الرسمي قبل طباعة المستند المعتمد.');return;}
  if(sale)a.setSelectedSalesReturnForPrint(saved as SalesReturn);else a.setSelectedReturnForPrint(saved as import('../../types').PurchaseReturn);
 };
 const switchSafe=(next:()=>void)=>{
  if(lock.current)return;
  if(!persist()){alert('تعذر حفظ المسودة على الجهاز.');return;}
  next();
 };
 const submit=async(wantPrint=false)=>{
  if(lock.current||!authorized||!source||!calc||!calc.items.length||calc.totalAmount<=0||!draft.date)return;
  const code=draft.settlement==='cash_refund'?'CASH-1101':draft.settlement==='bank_refund'?draft.treasury:undefined;
  if(draft.settlement!=='credit_balance'&&!code){alert('اختر صندوق الاسترداد.');return;}
  if(!persist()){alert('تعذر حفظ مسودة المرتجع.');return;}
  lock.current=true;setBusy(true);setNotice('');
  try{
   const request={requestId:draft.requestId,date:draft.date,settlementType:draft.settlement,treasuryAccountCode:code,notes:draft.notes};
   const saved=sale?await a.createLinkedSalesReturnAtomic({...request,invoiceId:source.id,items:picked}):await a.createPurchaseReturn({...request,purchaseInvoiceId:source.id,supplierId:originalPurchase!.supplierId,supplierName:originalPurchase!.supplierName,items:calc.items,subtotal:calc.subtotal,taxRate:source.taxRate,taxAmount:calc.taxAmount,totalAmount:calc.totalAmount});
   setSavedId(saved.id);
   setNotice(wantPrint?'حُفظ المرتجع محليًا. زر PDF والطباعة يصبح متاحًا بعد تخصيص الرقم الرسمي.':'حُفظ المرتجع على الجهاز، بانتظار الترحيل المركزي.');
   setDraft(empty());
   try{localStorage.removeItem(key);}catch{}
  }catch(e){setNotice('تعذر الحفظ: '+String(e instanceof Error?e.message:e));}
  finally{lock.current=false;setBusy(false);}
 };
 useEffect(()=>{
  const handler=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&['s','d'].includes(e.key.toLowerCase())){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)void submit(e.key.toLowerCase()==='d');}};
  window.addEventListener('keydown',handler,true);return()=>window.removeEventListener('keydown',handler,true);
 });
 const symbol=source?.currencySymbol||a.settings.currency||'₪';
 return <div dir="rtl" className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#dbe4ef] text-xs text-slate-800">
  <div className="flex shrink-0 items-center gap-2 border-b border-slate-300 bg-[#eef4fb] p-2">
   <CashierOperationButton mode={mode} onCycle={()=>switchSafe(onCycle)} disabled={busy}/>
   <button type="button" className="rounded bg-blue-700 px-3 py-1.5 font-bold text-white" disabled={busy||!authorized||!calc?.items.length} onClick={()=>void submit()}>حفظ (Ctrl+S)</button>
   <button type="button" className="rounded bg-blue-800 px-3 py-1.5 font-bold text-white" disabled={busy||!authorized||!calc?.items.length} onClick={()=>void submit(true)}>حفظ وطباعة (Ctrl+D)</button>
   <button type="button" className="rounded border bg-white px-2 py-1" disabled={busy} onClick={()=>{if(persist())setNotice('حُفظت المسودة على هذا الجهاز دون قيود.');}}>مسودة</button>
   <button type="button" className="rounded border bg-white px-2 py-1" disabled={busy} onClick={()=>{if(window.confirm('فتح مرتجع جديد وإلغاء المسودة الحالية؟'))setDraft(empty());}}>جديد</button>
   <button type="button" className="mr-auto rounded border bg-white px-2 py-1" disabled={busy} onClick={()=>switchSafe(onClose)}>إغلاق</button>
  </div>
  <div className="min-h-0 flex-1 overflow-auto p-1.5">
   <div className="flex flex-wrap items-center gap-2 rounded border border-slate-300 bg-white p-2">
    <label className="flex flex-1 items-center gap-1"><span className="shrink-0 font-bold">الفاتورة الأصلية</span><input className="min-w-0 flex-1 rounded border p-1.5" value={query} onChange={e=>setQuery(e.target.value)} placeholder="ابحث بالرقم أو الاسم"/></label>
    <select aria-label="الفاتورة الأصلية" className="min-w-[180px] flex-1 rounded border p-1.5" value={draft.sourceId} onChange={e=>set({sourceId:e.target.value,quantities:{},settlement:'credit_balance',treasury:''})}><option value="">اختر الفاتورة</option>{documents.map(i=><option key={i.id} value={i.id}>{i.invoiceNumber} — {'customerName' in i?i.customerName:i.supplierName}</option>)}</select>
    <DateInput value={draft.date} onChange={e=>set({date:e.target.value})} className="rounded border p-1.5"/>
   </div>
   <div className="my-1 rounded border border-slate-300 bg-white p-2 font-bold">{source?('customerName' in source?source.customerName:source.supplierName):'اختر الفاتورة الأصلية لإظهار الأصناف والأسعار'}</div>
   <div className="overflow-auto rounded border border-slate-300 bg-white">
    <table className="w-full text-right"><thead className="bg-slate-100"><tr><th className="p-2">الصنف</th><th className="p-2">المتاح للإرجاع</th><th className="p-2">كمية المرتجع</th><th className="p-2">السعر الأصلي الصافي</th><th className="p-2">الإجمالي</th></tr></thead>
     <tbody>{result.quote?.available.map(row=><tr key={row.itemId} className="border-t"><td className="p-2">{row.itemName}</td><td className="p-2">{row.remaining}</td><td className="p-1"><input aria-label={'كمية '+row.itemName} type="number" min="0" max={row.remaining} step="any" disabled={busy||row.remaining<=0} className="w-24 rounded border p-1.5" value={draft.quantities[row.itemId]||''} onChange={e=>set({quantities:{...draft.quantities,[row.itemId]:e.target.value}})}/></td><td className="p-2">{row.unitPrice.toFixed(3)}</td><td className="p-2">{(calc?.items.find(i=>i.itemId===row.itemId)?.total||0).toFixed(2)}</td></tr>)}</tbody>
    </table>
   </div>
   {result.error&&<div role="alert" className="p-2 text-red-700">تعذر احتساب المرتجع: {result.error}</div>}
  </div>
  <div className="shrink-0 space-y-1 border-t border-slate-300 bg-white p-2">
   <div className="flex flex-wrap items-center gap-2">
    <span className="font-bold" style={{color:meta.color}}>المجموع: {(calc?.subtotal||0).toFixed(2)} | الضريبة: {(calc?.taxAmount||0).toFixed(2)} | الإجمالي: {(calc?.totalAmount||0).toFixed(2)} {symbol}</span>
    <label>التسوية <select className="rounded border p-1" value={draft.settlement} onChange={e=>set({settlement:e.target.value as Draft['settlement'],treasury:''})}><option value="credit_balance">آجل / تسوية الحساب</option><option value="cash_refund">{sale?'صرف نقدي':'قبض نقدي'}</option><option value="bank_refund">{sale?'صرف بنكي':'قبض بنكي'}</option></select></label>
    {draft.settlement==='bank_refund'&&<select aria-label="الحساب البنكي" className="rounded border p-1" value={draft.treasury} onChange={e=>set({treasury:e.target.value})}><option value="">اختر الحساب البنكي</option>{a.treasuries.filter(t=>t.status==='active'&&t.type!=='cash_box').map(t=><option key={t.id} value={t.accountCode}>{t.name}</option>)}</select>}
   </div>
   <input className="w-full rounded border p-1.5" value={draft.notes} placeholder="ملاحظات المرتجع" onChange={e=>set({notes:e.target.value})}/>
   {storageFailed&&<div role="alert" className="text-red-700">تعذر حفظ المسودة محليًا.</div>}
   {notice&&<div role="status">{notice}</div>}
   {saved&&<button className="rounded bg-blue-700 px-3 py-1.5 font-bold text-white disabled:opacity-50" disabled={saved.returnNumber.startsWith('TEMP-')} type="button" onClick={print}>{saved.returnNumber.startsWith('TEMP-')?'بانتظار الرقم الرسمي':'PDF / طباعة — '+saved.returnNumber}</button>}
  </div>
 </div>;
}
