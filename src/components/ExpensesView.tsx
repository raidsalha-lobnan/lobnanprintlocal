import {expensesForReport} from '../utils/operationalReportData';
import {expenseCategoryOptions,expenseCategoryReportOptions,expenseCategoryDefinition} from '../utils/expenseCategoryRegistry';
import {normalizeExpenseDetails,expenseDetailsTotal,type ExpenseDetail} from '../utils/expenseForm';
import {expenseItemNames} from '../utils/expenseItemTemplates';
import {expenseTreasuryOptions} from '../utils/expenseTreasuryOptions';
import {ExpenseItemTemplateSettings} from './settings/ExpenseItemTemplateSettings';
import {businessExpenses} from '../utils/businessDocumentProjection';
import {printReportSurface,saveReportPdf} from '../utils/reportPdfEngine';
import {OperationalReportDocument} from './reports/OperationalReportDocument';
import {ReportPdfButton} from './common/ReportPdfButton';
import React, { useState, useMemo } from 'react';
import { DateInput } from '../components/common/DateInput';
import { useAccounting } from '../context/AccountingContext';
import {
  DollarSign,
  Plus,
  Search,
  Calendar,
  Filter,
  Printer,
  Trash2,
  TrendingDown,
  Tag,
  FileText,
  Wallet,
  Landmark,
  Layers,
  PieChart,
  CheckCircle,
  Building,
  AlertCircle
} from 'lucide-react';

import type {ExpenseItem} from '../types';
import {expenseBaseAmount} from '../utils/expenseReportAmounts';
export type ClearingExpenseDraft={date:string;amount:number;customerName:string;reason:string;notes:string;onCancel:()=>void;onSubmit:(data:Omit<ExpenseItem,'id'|'createdAt'>)=>Promise<void>};
export const ExpensesView: React.FC<{clearingDraft?:ClearingExpenseDraft}> = ({clearingDraft}) => {
  const {
    accounts,
    treasuries,
    settings,hasPermission,
    expenses,vouchers,debtClearings,
    addExpense,
    settleExpense,
    reclassifyExpense,reviseExpense,
    currencies,
    deleteExpense
  } = useAccounting();

  // Filter accounts with type 'expense' (starts with 5)
  const expenseAccounts = useMemo(() => {
    return accounts.filter(a => a.type === 'expense' && a.code.startsWith('52') && !['5201','5298','5299'].includes(a.code));
  }, [accounts]);

  // Filters
  const [selectedInvoiceId,setSelectedInvoiceId]=useState<string|null>(null);
  const selectedInvoice=expenses.find(exp=>exp.id===selectedInvoiceId);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(!!clearingDraft);
  const [editId,setEditId]=useState<string|null>(null);
  const [reportOpen,setReportOpen]=useState(false);
  const editingExpense=expenses.find(e=>e.id===editId);
  const [modalDate, setModalDate] = useState(clearingDraft?.date||new Date().toISOString().split('T')[0]);
  const newLine=()=>({description:'',notes:'',quantity:1,unitPrice:0,discount:0});
  const [detailRows,setDetailRows]=useState<Omit<ExpenseDetail,'total'>[]>(clearingDraft?[{...newLine(),description:clearingDraft.reason,unitPrice:clearingDraft.amount}]:[newLine()]);
  const [invoiceDiscount,setInvoiceDiscount]=useState(0);
  const [paymentNote,setPaymentNote]=useState('');
  const [outputMode,setOutputMode]=useState<'print'|'pdf'|null>(null);
  const [modalCategory, setModalCategory] = useState<ExpenseItem['category']>('other');

  const [modalMethod, setModalMethod] = useState<'cash' | 'bank_transfer'>('cash');
  const [modalTreasuryCode, setModalTreasuryCode] = useState('');
  const [showItemTemplates,setShowItemTemplates]=useState(false);
  const itemTemplateListId=React.useId();
  const itemTemplateNames=expenseItemNames(settings.expenseItemTemplates,modalCategory);
  const canManageTemplates=hasPermission('view_settings')&&hasPermission('edit');
  const [modalCurrency,setModalCurrency]=useState('ILS');
  const [modalRate,setModalRate]=useState(1);

  const [modalPaid,setModalPaid]=useState(clearingDraft?.amount||0);
  const [saving,setSaving]=useState(false);
  const [action,setAction]=useState<{id:string;kind:'settle'|'reverse'|'reclassify'}|null>(null);
  const [actionDate,setActionDate]=useState(new Date().toISOString().slice(0,10));
  const [actionAmount,setActionAmount]=useState(0);
  const [actionRate,setActionRate]=useState(1);
  const [actionMethod,setActionMethod]=useState<'cash'|'bank_transfer'>('cash');
  const [actionCode,setActionCode]=useState('');
  const [actionReason,setActionReason]=useState('');
  const [reverseKind,setReverseKind]=useState<'refund'|'entry_error'>('refund');
  const [confirmed,setConfirmed]=useState(false);
  const [newExpenseAccount,setNewExpenseAccount]=useState('');
  const activeExpense=expenses.find(e=>e.id===action?.id);
  const availableTreasuries=(method:'cash'|'bank_transfer',currency:string)=>expenseTreasuryOptions(treasuries,method,currency);
  const openAction=(e:ExpenseItem,kind:'settle'|'reverse'|'reclassify')=>{
   setAction({id:e.id,kind});setActionDate(new Date().toISOString().slice(0,10));setActionAmount(e.remainingAmount||0);setActionRate(e.currency==='ILS'||!e.currency?1:currencies.find(c=>c.code===e.currency)?.rateAgainstBase||e.exchangeRate||0);
   setActionMethod('cash');setActionCode('');setActionReason('');setReverseKind('refund');setConfirmed(false);setNewExpenseAccount(e.expenseAccountCode);
  };
  const submitAction=async(e:React.FormEvent)=>{
   e.preventDefault();if(!action||!activeExpense||saving)return;
   setSaving(true);
   try{
    if(action.kind==='settle'){
     if(!availableTreasuries(actionMethod,activeExpense.currency||'ILS').some(t=>t.accountCode===actionCode))throw Error('اختر الصندوق المصروف منه قبل الحفظ.');
     await settleExpense(action.id,{amount:actionAmount,actualRate:actionRate,method:actionMethod,treasuryCode:actionCode,notes:actionReason},actionDate);
    }
    else if(action.kind==='reclassify')await reclassifyExpense(action.id,newExpenseAccount,actionDate,actionReason);
    else await deleteExpense(action.id,actionReason,reverseKind,actionDate,confirmed,actionRate);
    setAction(null);
   }catch(e){alert(String(e));}finally{setSaving(false);}
  };
  const [modalBeneficiary, setModalBeneficiary] = useState('');
  const [modalTaxInvoiceNumber, setModalTaxInvoiceNumber] = useState('');
  const [modalNotes, setModalNotes] = useState(clearingDraft?.notes||'');

  // Categories dictionary
  const categoryOptions=expenseCategoryOptions(settings.expenseCategoryRegistry);
  const reportCategories=expenseCategoryReportOptions(settings.expenseCategoryRegistry,expenses);
  const categoriesMap=Object.fromEntries(reportCategories.map(c=>[c.id,c.label]));
  const lineGross=(r:Omit<ExpenseDetail,'total'>)=>Math.round((r.quantity||0)*(r.unitPrice||0)*100)/100;
  const grossTotal=detailRows.reduce((n,r)=>n+Math.round(lineGross(r)*100),0)/100;
  const detailTotal=detailRows.reduce((n,r)=>n+Math.round((lineGross(r)-(r.discount||0))*100),0)/100;
  const expenseAmount=Math.round((detailTotal-invoiceDiscount)*100)/100;
  const paymentState=modalPaid===0?'unpaid':modalPaid===expenseAmount?'paid':'partial';
  const updateLine=(i:number,patch:Partial<Omit<ExpenseDetail,'total'>>)=>setDetailRows(rows=>rows.map((r,j)=>i===j?{...r,...patch}:r));
  React.useEffect(()=>{if(!outputMode||!selectedInvoice?.invoiceNumber)return;const root=document.getElementById('expense-document-print');if(!root)return;const mode=outputMode;setOutputMode(null);const run=mode==='print'?printReportSurface(root):saveReportPdf(root,{filename:'مصروف-'+selectedInvoice.invoiceNumber+'-'+selectedInvoice.beneficiary,numberPages:true});void run.catch(e=>alert('تم حفظ المصروف؛ تعذر إخراج المستند: '+String(e)));},[selectedInvoice,outputMode]);


  // Filtered Expenses
  const filteredExpenses=useMemo(()=>expensesForReport(expenses,fromDate,toDate,categoryFilter,searchQuery),[expenses,fromDate,toDate,categoryFilter,searchQuery]);

  // Statistics
  const todayIso = new Date().toISOString().split('T')[0];
  const thisMonthPrefix = todayIso.substring(0, 7);

  const totalExpensesSum = businessExpenses(expenses).reduce((s,e)=>s+expenseBaseAmount(e),0);
  const thisMonthExpensesSum = businessExpenses(expenses).filter(e=>e.date>=thisMonthPrefix+'-01'&&e.date<=todayIso).reduce((s,e)=>s+expenseBaseAmount(e),0);
  const todayExpensesSum = businessExpenses(expenses).filter(e=>e.date===todayIso).reduce((s,e)=>s+expenseBaseAmount(e),0);


  const openNew=()=>{setEditId(null);setModalDate(todayIso);setModalCategory('other');setModalBeneficiary('');setModalTaxInvoiceNumber('');setModalNotes('');setDetailRows([newLine()]);setInvoiceDiscount(0);setPaymentNote('');setModalPaid(0);setModalCurrency('ILS');setModalRate(1);setModalMethod('cash');setModalTreasuryCode('');setIsModalOpen(true);};
  const openEdit=(e:ExpenseItem)=>{setEditId(e.id);setModalDate(e.date);setModalCategory(e.category);setModalBeneficiary(e.beneficiary);setModalTaxInvoiceNumber(e.taxInvoiceNumber||'');setModalNotes(e.notes||'');setDetailRows(e.expenseDetails?.length?e.expenseDetails.map(x=>({...x,discount:x.discount||0})):[{description:e.categoryName||e.expenseAccountName,quantity:1,unitPrice:e.amount,discount:0,notes:''}]);setInvoiceDiscount(e.expenseDetails?.length?e.overallDiscountAmount||0:0);setPaymentNote(e.paymentReceiptNote||'');setModalPaid(e.paidAmount||0);setModalCurrency(e.currency||'ILS');setModalRate(e.exchangeRate||1);setModalMethod(e.paymentMethod==='cash'?'cash':'bank_transfer');setModalTreasuryCode(e.treasuryAccountCode||'');setIsModalOpen(true);};
  const handleCreateExpense = async(e: React.FormEvent) => {
    e.preventDefault();
    const mode=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('data-output')||'save';
    if(!modalBeneficiary.trim()||!Number.isFinite(invoiceDiscount)||invoiceDiscount<0||invoiceDiscount>detailTotal||!Number.isFinite(modalPaid)||modalPaid<0||modalPaid>expenseAmount){alert('تحقق من المستفيد والخصم والمبلغ المدفوع.');return;}
    if (expenseAmount <= 0) {
      alert('يرجى إدخال مبلغ المصروف بشكل صحيح');
      return;
    }

    let details:ExpenseDetail[]=[];
    try{details=normalizeExpenseDetails(detailRows);}catch{alert('تحقق من اسم كل بند والكمية وسعر الوحدة.');return;}
    const selectedCategory=expenseCategoryDefinition(settings.expenseCategoryRegistry,modalCategory);
    const same=editingExpense?.category===modalCategory;
    if(!same&&!selectedCategory?.active){alert('اختر نوع مصروف نشطًا.');return;}
    const selectedAcc=expenseAccounts.find(a=>a.code===(same?editingExpense?.expenseAccountCode:selectedCategory?.code));
    if(!selectedAcc){alert('حساب نوع المصروف غير موجود في دليل الحسابات.');return;}
    const selectedTreasury=availableTreasuries(modalMethod,modalCurrency).find(t=>t.accountCode===modalTreasuryCode);
    if(!clearingDraft&&!editId&&paymentState!=='unpaid'&&!selectedTreasury){alert('اختر الصندوق المصروف منه والمناسب للعملة.');return;}

    if(saving)return;
    setSaving(true);
    try{let id:string;if(editId){await reviseExpense(editId,{category:modalCategory,beneficiary:modalBeneficiary,notes:modalNotes,taxInvoiceNumber:modalTaxInvoiceNumber,expenseDetails:details,overallDiscountAmount:invoiceDiscount});id=editId;}else{const draft:Omit<ExpenseItem,'id'|'createdAt'>={
      date: modalDate,
      expenseAccountCode: selectedAcc.code,
      expenseAccountName: selectedAcc.name,
      category: modalCategory,
      categoryName: selectedCategory?.label||categoriesMap[modalCategory]||'مصروفات عامة',
      amount: expenseAmount,
      expenseFormVersion:2,expenseDetails:details,subtotal:grossTotal,overallDiscountAmount:invoiceDiscount,paymentReceiptNote:paymentNote,
      currency:modalCurrency,
      currencySymbol:currencies.find(c=>c.code===modalCurrency)?.symbol||modalCurrency,
      exchangeRate:modalCurrency==='ILS'?1:modalRate,
      paidAmount:modalPaid,
      paymentMethod: paymentState==='unpaid'?'credit':modalMethod,
      treasuryAccountCode: paymentState==='unpaid'?'':selectedTreasury?.accountCode||'',
      treasuryName: paymentState==='unpaid'?'':selectedTreasury?.name||'',
      beneficiary: modalBeneficiary.trim(),
      taxInvoiceNumber: modalTaxInvoiceNumber,
      notes: modalNotes
    };if(clearingDraft){await clearingDraft.onSubmit({...draft,paymentMethod:'credit',paidAmount:0,treasuryAccountCode:'',treasuryName:''});return;}id=await addExpense({...draft});}

    // addExpense already posts the expense journal and treasury withdrawal.
    // A second createPaymentVoucher here posted the SAME expenditure again,
    // doubling the cash outflow and the expense in the general ledger.
    // Keep the expense's own PV-EXP voucherNumber / journalEntryId as evidence.

    setIsModalOpen(false);setEditId(null);
    setDetailRows([newLine()]);setInvoiceDiscount(0);setPaymentNote('');
    if(mode==='print'||mode==='pdf'){setSelectedInvoiceId(id);setOutputMode(mode);}
    setModalNotes('');
    setModalBeneficiary('');
    setModalTaxInvoiceNumber('');setModalPaid(0);
    }catch(e){alert(String(e));}finally{setSaving(false);}
  };


  return (
    <div className="space-y-2" dir="rtl">
      {!clearingDraft&&<><section className="bg-white rounded border border-slate-200 text-xs">
        <div className="flex flex-wrap gap-x-3 gap-y-1 items-center px-2 py-1.5 border-b">
          <h1 className="font-bold text-sm flex items-center gap-1"><DollarSign className="w-4 h-4 text-amber-600"/>المصروفات</h1>
          <div className="flex flex-wrap gap-x-3 gap-y-1 items-center text-slate-600">
            <span>الكل <b className="text-slate-900">{totalExpensesSum.toFixed(2)} ₪</b></span><span>الشهر <b>{thisMonthExpensesSum.toFixed(2)} ₪</b></span><span>اليوم <b>{todayExpensesSum.toFixed(2)} ₪</b></span>
          </div>
          <div className="ms-auto flex gap-1.5">
            <button type="button" onClick={()=>setReportOpen(true)} className="h-8 px-2 rounded border flex items-center gap-1"><Printer className="w-4 h-4"/>كشف المصروفات / PDF</button>
            <button type="button" onClick={openNew} className="h-8 px-2 rounded bg-amber-600 text-white flex items-center gap-1"><Plus className="w-4 h-4"/>مصروف جديد</button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 px-2 py-1.5">
          <input aria-label="بحث" placeholder="بحث بالرقم أو المستفيد أو البند" value={searchQuery} onChange={e=>setSearchQuery(e.target.value)} className="h-8 border rounded px-2 flex-1 min-w-[160px]"/>
          <select aria-label="نوع المصروف" value={categoryFilter} onChange={e=>setCategoryFilter(e.target.value)} className="h-8 border rounded px-1.5 max-w-[200px]"><option value="all">كل الأنواع</option>{reportCategories.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select>
          <label className="flex gap-1 items-center">من<DateInput value={fromDate} onChange={e=>setFromDate(e.target.value)} className="h-8 w-[120px] border rounded px-1"/></label>
          <label className="flex gap-1 items-center">إلى<DateInput value={toDate} onChange={e=>setToDate(e.target.value)} className="h-8 w-[120px] border rounded px-1"/></label>
          <button type="button" onClick={()=>{setSearchQuery('');setCategoryFilter('all');setFromDate('');setToDate('');}} className="h-8 px-2 text-amber-700">إلغاء الفلاتر</button>
          <span className="font-bold">العدد: {filteredExpenses.length} | الإجمالي: {filteredExpenses.reduce((n,e)=>n+expenseBaseAmount(e),0).toFixed(2)} ₪</span>
        </div>
      </section>
      <div className="bg-white border border-slate-200 rounded overflow-x-auto">
        <table className="w-full text-right text-xs min-w-[850px]">
          <thead className="bg-slate-100 border-b text-slate-700"><tr>{['رقم المصروف / التاريخ','النوع / المستفيد','البنود','الصندوق','الصافي','المدفوع','المتبقي','الإجراءات'].map(h=><th className="px-2 py-1.5 whitespace-nowrap" key={h}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">{filteredExpenses.length===0?<tr><td colSpan={8} className="py-4 text-center text-slate-500">لا توجد مصروفات</td></tr>:filteredExpenses.map(exp=>{
            const curr=exp.currencySymbol||exp.currency||settings.currency;
            const editable=exp.expensePostingVersion===1&&exp.status!=='reversed'&&exp.documentType!=='purchase_invoice';
            return <tr key={exp.id} className="hover:bg-slate-50">
              <td className="px-2 py-1.5 whitespace-nowrap"><button type="button" className="font-mono font-bold text-amber-700" onClick={()=>setSelectedInvoiceId(exp.id)}>{exp.invoiceNumber||'—'}</button><div className="text-[10px] text-slate-500">{exp.date}</div></td>
              <td className="px-2 py-1.5"><strong>{exp.categoryName}</strong><div>{exp.beneficiary}{exp.taxInvoiceNumber?' | '+exp.taxInvoiceNumber:''}</div></td>
              <td className="px-2 py-1.5 max-w-[250px] truncate" title={exp.expenseDetails?.map(l=>l.description).join('، ')||exp.notes}>{exp.expenseDetails?.map(l=>l.description).join('، ')||exp.items?.map(l=>l.itemName).join('، ')||exp.notes||'—'}</td>
              <td className="px-2 py-1.5">{exp.expenseClearings?.some(c=>!c.reversesId&&!exp.expenseClearings?.some(x=>x.reversesId===c.id))?(exp.settlements?.length?'مقاصة / '+(exp.treasuryName||''):'مقاصة'):exp.paymentMethod==='credit'?'آجل':exp.treasuryName||'—'}</td>
              <td className="px-2 py-1.5 font-mono font-bold whitespace-nowrap">{exp.amount.toFixed(2)} {curr}{exp.currency&&exp.currency!=='ILS'&&<div className="text-[10px] font-normal">{expenseBaseAmount(exp).toFixed(2)} ₪</div>}</td>
              <td className="px-2 py-1.5 font-mono whitespace-nowrap">{exp.paidAmount===undefined?'—':exp.paidAmount.toFixed(2)+' '+curr}</td>
              <td className="px-2 py-1.5 font-mono whitespace-nowrap text-rose-700">{exp.remainingAmount===undefined?'—':exp.remainingAmount.toFixed(2)+' '+curr}</td>
              <td className="px-2 py-1.5"><div className="flex gap-1 items-center whitespace-nowrap">
               <button type="button" className="text-blue-700 px-1" title="عرض وطباعة المصروف" onClick={()=>setSelectedInvoiceId(exp.id)}><Printer className="w-4 h-4"/></button>
               {editable&&<button type="button" disabled={saving} className="px-1 text-blue-700" onClick={()=>openEdit(exp)}>تعديل</button>}
               {exp.expensePostingVersion===1&&exp.status!=='reversed'&&<>{(exp.remainingAmount||0)>0&&<button type="button" className="px-1 text-emerald-700" disabled={saving} onClick={()=>openAction(exp,'settle')} title="سداد المتبقي لهذه الفاتورة دون تسجيل المصروف مرة أخرى">سداد</button>}<button type="button" className="px-1 text-rose-700" disabled={saving} onClick={()=>openAction(exp,'reverse')}>عكس</button></>}
              </div></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      {reportOpen&&<div className="fixed inset-0 z-[120] bg-slate-900/60 flex items-center justify-center p-2"><div className="bg-slate-100 rounded w-full max-w-[1150px] max-h-[95vh] overflow-y-auto"><div className="sticky top-0 bg-white border-b flex items-center gap-2 px-3 py-2"><b>كشف المصروفات</b><div className="ms-auto flex gap-2"><button type="button" className="bg-slate-800 text-white rounded px-3 py-1" onClick={()=>{const el=document.getElementById('expense-list-print');if(el)void printReportSurface(el).catch(e=>alert(String(e)));}}>طباعة الكشف</button><ReportPdfButton filename={'كشف مصروفات'+(fromDate?' - '+fromDate:'')+(toDate?' - '+toDate:'')} selector="#expense-list-print" numberPages/><button type="button" className="border rounded px-2" onClick={()=>setReportOpen(false)}>إغلاق</button></div></div><div id="expense-list-print" data-pdf-document><OperationalReportDocument kind="expenses_report" fromDate={fromDate} toDate={toDate} filteredExpenseRows={filteredExpenses} filterLabel={[categoryFilter==='all'?'':categoriesMap[categoryFilter],searchQuery?'بحث: '+searchQuery:''].filter(Boolean).join(' | ')}/></div></div></div>}
      {/* Official itemized expense-purchase invoice, as posted from Telegram. */}
      {selectedInvoice&&(
        <div className="fixed inset-0 z-[110] bg-slate-900/60 flex items-center justify-center p-3"
             role="dialog" aria-modal="true" aria-label="تفاصيل فاتورة المصروف">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[88vh] overflow-y-auto p-4 space-y-3" dir="rtl" id="expense-document-print" data-pdf-document>
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-black text-lg text-slate-900">{selectedInvoice.documentType==='purchase_invoice'?'فاتورة مصروف':'إشعار مصروف'} {selectedInvoice.invoiceNumber||(selectedInvoice.expenseFormVersion===2?'بانتظار الرقم الرسمي':selectedInvoice.taxInvoiceNumber||'')}</h3>
                <p className="text-xs text-slate-600">{selectedInvoice.date} — {selectedInvoice.beneficiary}</p>{selectedInvoice.taxInvoiceNumber&&<p className="text-xs">رقم فاتورة المستفيد: {selectedInvoice.taxInvoiceNumber}</p>}{selectedInvoice.expenseFormVersion===2&&!selectedInvoice.invoiceNumber&&<p className="text-xs text-amber-700">حُفظ محليًا؛ الطباعة الرسمية بعد اعتماد الرقم من الخادم.</p>}
              </div>
              <button type="button" className="rounded border px-2 py-1" disabled={!selectedInvoice.invoiceNumber} onClick={()=>{const el=document.getElementById('expense-document-print');if(el)void printReportSurface(el).catch(e=>alert(String(e)));}}>طباعة</button>{(selectedInvoice.expenseFormVersion!==2||selectedInvoice.invoiceNumber)&&<ReportPdfButton filename={`مصروف-${selectedInvoice.invoiceNumber||selectedInvoice.taxInvoiceNumber||selectedInvoice.date}`} selector="[data-pdf-document]" scope="[data-pdf-document]" numberPages />}
              <button type="button" onClick={()=>{setSelectedInvoiceId(null);setOutputMode(null);}}
                className="rounded-lg bg-slate-100 px-3 py-1 text-sm font-bold">إغلاق</button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-sm"><div>الحساب: {selectedInvoice.expenseAccountName}</div><div>التصنيف: {selectedInvoice.categoryName}</div><div>الصندوق: {selectedInvoice.treasuryName}</div><div>طريقة الدفع: {selectedInvoice.paymentMethod==='credit'?'آجل':selectedInvoice.paymentMethod==='cash'?'نقدي':'بنكي'}</div></div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg bg-blue-50 p-3 text-xs">
              <div>الإجمالي<strong className="block">{(selectedInvoice.subtotal??selectedInvoice.amount).toFixed(2)} {selectedInvoice.currencySymbol||selectedInvoice.currency||settings.currency}</strong></div>
              {(selectedInvoice.documentType==='purchase_invoice'||selectedInvoice.expensePostingVersion===1)&&<><div>الخصم<strong className="block">{((selectedInvoice.overallDiscountAmount||0)+(selectedInvoice.expenseDetails||[]).reduce((n,l)=>n+(l.discount||0),0)).toFixed(2)}</strong></div>
              <div>الصافي<strong className="block">{selectedInvoice.amount.toFixed(2)}</strong></div><div>المدفوع<strong className="block">{(selectedInvoice.paidAmount||0).toFixed(2)}</strong></div>
              <div>المتبقي<strong className="block">{(selectedInvoice.remainingAmount||0).toFixed(2)}</strong></div></>}
            </div>
            {selectedInvoice.expensePostingVersion===1&&<div className="text-xs space-y-2">
              <div>المعادل بالشيكل: {expenseBaseAmount(selectedInvoice).toFixed(2)} | سعر الصرف: {selectedInvoice.exchangeRate}</div>
              {!!selectedInvoice.settlements?.length&&<table className="w-full border-collapse text-right"><thead><tr className="bg-slate-100"><th className="p-2">التاريخ</th><th>السند</th><th>الحساب</th><th>المدفوع</th><th>بالشيكل</th></tr></thead><tbody>{selectedInvoice.settlements.map(st=><tr key={st.id} className="border-b"><td className="p-2">{st.date}</td><td>{vouchers.some(v=>v.id===st.id&&v.expensePaymentOrigin==='initial')?'دفعة ضمن المصروف':st.voucherNumber}</td><td>{st.treasuryName}</td><td>{st.amount.toFixed(2)} {selectedInvoice.currency}</td><td>{st.baseAmount.toFixed(2)}</td></tr>)}</tbody></table>}
              {!!selectedInvoice.expenseClearings?.length&&<table className="w-full text-xs border-collapse"><thead><tr className="bg-slate-100"><th>تاريخ المقاصة</th><th>رقم المقاصة</th><th>المبلغ</th><th>بالشيكل</th></tr></thead><tbody>{selectedInvoice.expenseClearings.filter(c=>!c.reversesId&&!selectedInvoice.expenseClearings?.some(x=>x.reversesId===c.id)).map(c=><tr key={c.id}><td>{c.date}</td><td>{debtClearings.find(x=>x.id===c.id)?.clearingNumber||c.id}</td><td>{c.amount.toFixed(2)} {c.currency}</td><td>{c.baseAmount.toFixed(2)}</td></tr>)}</tbody></table>}
              {selectedInvoice.status==='reversed'&&<div className="rounded border border-rose-200 bg-rose-50 p-2">معكوس في {selectedInvoice.reversedAt} | {selectedInvoice.reversalReason}</div>}
            </div>}
            {!!selectedInvoice.expenseDetails?.length&&<table className="w-full text-xs border-collapse"><thead><tr className="bg-slate-100"><th className="p-2">التفصيل</th><th>ملاحظات البند</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي قبل الخصم</th><th>الخصم</th><th>الصافي</th></tr></thead><tbody>{selectedInvoice.expenseDetails.map((l,i)=><tr key={i} className="border-b"><td className="p-2">{l.description}</td><td className="whitespace-pre-wrap break-words">{l.notes||"—"}</td><td>{l.quantity}</td><td>{l.unitPrice.toFixed(2)}</td><td>{(l.gross??l.total).toFixed(2)}</td><td>{(l.discount||0).toFixed(2)}</td><td>{l.total.toFixed(2)}</td></tr>)}</tbody></table>}
            {!!selectedInvoice.items?.length&&<div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-xs text-right border-collapse">
                <thead className="bg-slate-100"><tr>
                  <th className="p-2">الصنف</th><th className="p-2">ملاحظة البند</th>
                  <th className="p-2">الكمية</th><th className="p-2">السعر</th><th className="p-2">الإجمالي</th>
                </tr></thead>
                <tbody>{(selectedInvoice.items||[]).map((line,index)=>(
                  <tr key={index} className="border-b border-slate-200">
                    <td className="p-2">{line.itemName}</td><td className="p-2">{line.notes||'—'}</td>
                    <td className="p-2">{line.quantity}</td><td className="p-2">{line.unitPrice}</td>
                    <td className="p-2 font-bold">{(line.totalAfterTax??line.total).toFixed(2)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>}
            {selectedInvoice.notes&&<p className="text-xs"><strong>ملاحظات المصروف:</strong> {selectedInvoice.notes}</p>}
            {selectedInvoice.paymentReceiptNote&&<p className="text-xs"><strong>ملاحظات السداد:</strong> {selectedInvoice.paymentReceiptNote}</p>}
            {selectedInvoice.documentType==='purchase_invoice'&&<p className="text-[11px] text-slate-500">مستند مالي معتمد. التصحيح يجب أن يكون بإجراء محاسبي، وليس بالحذف.</p>}
          </div>
        </div>
      )}

      </>}
      {/* New Expense Modal */}
      {isModalOpen&&<div className="fixed inset-0 z-[100] bg-slate-900/60 flex items-center justify-center p-3" dir="rtl">
       <div className="bg-white rounded-lg w-full max-w-[1050px] max-h-[94vh] overflow-y-auto shadow-xl border border-slate-300">
        <header className="px-3 py-2 bg-amber-600 text-white flex justify-between items-center"><h3 className="font-bold text-sm">{clearingDraft?'مصروف جديد مرتبط بالمقاصة':editingExpense?'تعديل فاتورة مصروف':'فاتورة مصروف جديدة'}</h3><button type="button" disabled={saving} onClick={()=>clearingDraft?clearingDraft.onCancel():setIsModalOpen(false)}>✕</button></header>
        <form onSubmit={handleCreateExpense} className="p-3 space-y-2 text-xs">
         {clearingDraft&&<div className="bg-indigo-50 border border-indigo-200 rounded px-2 py-1.5"><b>المقاصة مع: {clearingDraft.customerName}</b> | البيان: {clearingDraft.reason} | المسدد بالمقاصة: {clearingDraft.amount.toFixed(2)} {modalCurrency} — {Math.round(clearingDraft.amount*modalRate*100)/100} ₪<div>يُعتمد المصروف والمقاصة معاً دون سند صرف أو حركة خزينة.</div></div>}
         <div className="flex flex-wrap gap-2 items-end">
          <label className="w-[143px] font-bold">رقم المصروف<input disabled value={editingExpense?.invoiceNumber||"تلقائي بعد الحفظ"} className="block w-full h-8 px-2 border rounded bg-slate-100 text-slate-600"/></label>
          <label className="w-[125px] font-bold">التاريخ<DateInput disabled={!!editId||!!clearingDraft} required value={modalDate} onChange={e=>setModalDate(e.target.value)} className="block w-full h-8 border rounded px-1"/></label>
          <label className="w-[200px] font-bold">نوع المصروف<select required value={modalCategory} onChange={e=>setModalCategory(e.target.value as ExpenseItem['category'])} className="block w-full h-8 border rounded px-1">{categoryOptions.filter(c=>c.active||c.id===editingExpense?.category).map(c=><option key={c.id} value={c.id}>{c.label}{c.active?'':' (متوقف)'}</option>)}{editingExpense&&!categoryOptions.some(c=>c.id===editingExpense.category)&&<option value={editingExpense.category}>{editingExpense.categoryName} (قديم)</option>}</select></label>
          <label className="w-[205px] font-bold">المستفيد<input required value={modalBeneficiary} onChange={e=>setModalBeneficiary(e.target.value)} placeholder="مثال: سوبر ماركت" className="block w-full h-8 border rounded px-2"/></label>
          <label className="w-[145px] font-bold">رقم فاتورة المستفيد<input value={modalTaxInvoiceNumber} onChange={e=>setModalTaxInvoiceNumber(e.target.value)} placeholder="مثال: 100" className="block w-full h-8 border rounded px-2"/></label>
         </div>
         <div className="flex gap-2 flex-wrap items-end"><label className="w-[150px]">العملة<select disabled={!!editId} value={modalCurrency} onChange={e=>{const c=e.target.value;setModalCurrency(c);setModalRate(c==='ILS'?1:currencies.find(x=>x.code===c)?.rateAgainstBase||0);setModalTreasuryCode('');}} className="block w-full h-8 border rounded px-1">{currencies.filter(c=>c.isActive!==false).map(c=><option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}</select></label>
         <label className="w-[100px]">سعر الصرف<input type="number" required min=".000001" step="any" disabled={!!editId||modalCurrency==='ILS'} value={modalRate} onChange={e=>setModalRate(Number(e.target.value))} className="block w-full h-8 border rounded px-2"/></label></div>
         <label className="block font-bold">ملاحظات المصروف<textarea rows={2} value={modalNotes} onChange={e=>setModalNotes(e.target.value)} className="block w-full border rounded p-1.5 font-normal" placeholder="ملاحظات عامة على الفاتورة"/></label>
         <section className="border border-slate-300 rounded overflow-hidden">
          <div className="flex items-center justify-between bg-slate-100 px-2 py-1.5 font-bold">بنود المصروفات<div className="flex gap-2">{canManageTemplates&&<button type="button" className="text-blue-700 px-2" onClick={()=>setShowItemTemplates(true)}>إدارة البنود الدائمة</button>}<button type="button" className="text-emerald-700 px-2" onClick={()=>setDetailRows(r=>[...r,newLine()])}>+ إضافة بند</button></div></div>
          <datalist id={itemTemplateListId}>{itemTemplateNames.map(name=><option key={name} value={name}/>)}</datalist>
          <div className="overflow-x-auto"><table className="w-full min-w-[760px] table-fixed border-collapse text-xs"><colgroup><col style={{width:'24%'}}/><col/><col style={{width:65}}/><col style={{width:85}}/><col style={{width:86}}/><col style={{width:80}}/><col style={{width:87}}/><col style={{width:31}}/></colgroup><thead className="bg-slate-200"><tr><th className="text-right p-1">الاسم</th><th className="text-right p-1">ملاحظات</th><th>العدد</th><th>السعر</th><th>الإجمالي</th><th>الخصم</th><th>الصافي</th><th/></tr></thead><tbody>{detailRows.map((r,i)=><tr key={i} className="border-b"><td className="p-0.5"><input required list={itemTemplateListId} value={r.description} onChange={e=>updateLine(i,{description:e.target.value})} className="w-full h-8 border rounded px-1" placeholder="اسم البند"/></td><td className="p-0.5"><input value={r.notes||''} onChange={e=>updateLine(i,{notes:e.target.value})} className="w-full h-8 border rounded px-1" placeholder="اختياري"/></td><td className="p-0.5"><input required type="number" min=".001" step="any" value={r.quantity} onChange={e=>updateLine(i,{quantity:Number(e.target.value)})} className="w-full h-8 border rounded px-1"/></td><td className="p-0.5"><input required type="number" min="0" step=".01" value={r.unitPrice||''} onChange={e=>updateLine(i,{unitPrice:Number(e.target.value)})} className="w-full h-8 border rounded px-1"/></td><td className="text-center font-mono">{lineGross(r).toFixed(2)}</td><td className="p-0.5"><input type="number" min="0" max={lineGross(r)} step=".01" value={r.discount||''} onChange={e=>updateLine(i,{discount:Number(e.target.value)})} className="w-full h-8 border rounded px-1"/></td><td className="text-center font-bold">{(lineGross(r)-(r.discount||0)).toFixed(2)}</td><td><button type="button" aria-label="حذف البند" className="text-rose-600 p-1" onClick={()=>setDetailRows(rows=>rows.length===1?[newLine()]:rows.filter((_,j)=>j!==i))}><Trash2 className="w-4 h-4"/></button></td></tr>)}</tbody></table></div>
         </section>
         <div className="flex flex-wrap gap-2 items-end bg-slate-50 border rounded p-2"><label className="w-[105px]">إجمالي الفاتورة<strong className="block h-8 leading-8 font-mono">{grossTotal.toFixed(2)}</strong></label><label className="w-[100px]">خصم البنود<strong className="block h-8 leading-8">{(grossTotal-detailTotal).toFixed(2)}</strong></label><label className="w-[100px]">خصم الفاتورة<input type="number" min="0" max={detailTotal} step=".01" value={invoiceDiscount||''} onChange={e=>setInvoiceDiscount(Number(e.target.value))} className="block w-full h-8 border rounded px-1"/></label><label className="w-[110px]">الصافي<strong className="block h-8 leading-8">{expenseAmount.toFixed(2)}</strong></label><label className="w-[110px]">{clearingDraft?'المسدد بالمقاصة':'المدفوع'}<input disabled={!!editId||!!clearingDraft} type="number" min="0" max={Math.max(0,expenseAmount)} step=".01" value={modalPaid||''} onChange={e=>setModalPaid(Number(e.target.value))} className="block w-full h-8 border rounded px-1"/></label><button type="button" className="h-8 border rounded px-2" disabled={!!editId||!!clearingDraft} onClick={()=>setModalPaid(Math.max(0,expenseAmount))}>دفع كامل</button><label className="w-[110px]">الباقي<strong className="block h-8 leading-8 text-rose-700">{(expenseAmount-modalPaid).toFixed(2)} {modalCurrency}</strong></label></div>
         {!clearingDraft&&!editId&&modalPaid>0&&<div className="flex flex-wrap gap-2 items-end"><label className="w-[120px]">طريقة الصرف<select value={modalMethod} onChange={e=>{const method=e.target.value as 'cash'|'bank_transfer';setModalMethod(method);setModalTreasuryCode('')}} className="block w-full h-8 border rounded px-1"><option value="cash">نقداً</option><option value="bank_transfer">بنكي</option></select></label><label className="w-[245px] font-bold">الصندوق المصروف منه *<select required value={modalTreasuryCode} onChange={e=>setModalTreasuryCode(e.target.value)} className="block w-full h-8 border rounded px-1"><option value="">اختر الصندوق</option>{availableTreasuries(modalMethod,modalCurrency).map(t=><option key={t.id} value={t.accountCode}>{t.name} ({t.accountCode})</option>)}</select></label><label className="flex-1 min-w-[200px]">ملاحظة الصرف<input value={paymentNote} onChange={e=>setPaymentNote(e.target.value)} className="block w-full h-8 border rounded px-2"/></label></div>}
         {editingExpense&&<div className="bg-slate-50 border rounded p-2 text-xs"><b>الصندوق المصروف منه (الدفعات المعتمدة)</b>{editingExpense.settlements?.length?<ul>{editingExpense.settlements.map(st=><li key={st.id}>{st.date} — {st.treasuryName||st.treasuryAccountCode} — {st.amount.toFixed(2)} {editingExpense.currency||'ILS'}</li>)}</ul>:<p>{editingExpense.treasuryName||editingExpense.treasuryAccountCode||'لا توجد دفعة صندوق مسجلة'}</p>}<p className="text-slate-600">الدفعات السابقة محفوظة؛ تغيير صندوق دفعة معتمدة يتطلب تصحيحًا محاسبيًا.</p></div>}<footer className="sticky bottom-0 bg-white border-t pt-2 flex flex-wrap justify-between items-center gap-2"><span className="font-bold">الصافي: {expenseAmount.toFixed(2)} {modalCurrency}{modalCurrency!=='ILS'&&' | المعادل: '+(expenseAmount*modalRate).toFixed(2)+' ₪'}</span><div className="flex gap-1.5"><button type="button" disabled={saving} onClick={()=>clearingDraft?clearingDraft.onCancel():setIsModalOpen(false)} className="h-8 px-3 border rounded">إلغاء</button><button type="submit" disabled={saving} className="h-8 px-3 rounded bg-emerald-700 text-white">{clearingDraft?"اعتماد المصروف والمقاصة":"حفظ"}</button>{!clearingDraft&&<><button type="submit" data-output="print" disabled={saving} className="h-8 px-3 rounded bg-blue-700 text-white">حفظ وطباعة</button><button type="submit" data-output="pdf" disabled={saving} className="h-8 px-3 rounded bg-slate-700 text-white">حفظ PDF</button></>}</div></footer>
        </form>
       </div>
      </div>}
      {showItemTemplates&&canManageTemplates&&<div role="dialog" aria-modal="true" aria-label="إدارة البنود الدائمة" className="fixed inset-0 z-[130] bg-slate-900/60 flex items-center justify-center p-3"><div className="bg-white rounded-lg shadow-xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-3"><div className="flex justify-end pb-2"><button type="button" className="border rounded px-3 py-1" onClick={()=>setShowItemTemplates(false)}>إغلاق</button></div><ExpenseItemTemplateSettings/></div></div>}
      {action&&activeExpense&&<div className="fixed inset-0 z-[120] bg-slate-900/60 flex items-center justify-center p-3" dir="rtl"><form onSubmit={submitAction} className="max-w-lg w-full rounded-xl bg-white p-5 space-y-3 text-sm">
        <h3 className="font-bold text-lg">{action.kind==='settle'?'سداد مصروف':action.kind==='reclassify'?'تصحيح حساب المصروف':'عكس مصروف معتمد'}</h3>
        <p>{activeExpense.beneficiary} | {activeExpense.amount} {activeExpense.currency||'ILS'}</p>
        <label className="block">التاريخ<input type="date" required value={actionDate} onChange={e=>setActionDate(e.target.value)} className="block w-full border rounded p-2"/></label>
        {action.kind==='settle'?<>
          <label className="block">مبلغ الدفعة ({activeExpense.currency||'ILS'})<input type="number" min=".01" max={activeExpense.remainingAmount} step=".01" required value={actionAmount||''} onChange={e=>setActionAmount(Number(e.target.value))} className="block w-full border rounded p-2"/></label>
          {activeExpense.currency&&activeExpense.currency!=='ILS'&&<label className="block">سعر الصرف الفعلي<input type="number" required min=".000001" step="any" value={actionRate} onChange={e=>setActionRate(Number(e.target.value))} className="block w-full border rounded p-2"/></label>}
          <p className="text-xs text-slate-600">يبقى المصروف بسعر الصرف الأصلي {activeExpense.exchangeRate||1}. يسجل فرق الصرف بقيد منفصل.</p>
          <label className="block">طريقة الدفع<select value={actionMethod} onChange={e=>{const v=e.target.value as typeof actionMethod;setActionMethod(v);setActionCode('');}} className="block w-full border rounded p-2"><option value="cash">نقدي</option><option value="bank_transfer">بنكي</option></select></label>
          <label className="block">الصندوق المصروف منه *<select required value={actionCode} onChange={e=>setActionCode(e.target.value)} className="block w-full border rounded p-2"><option value="">اختر</option>{availableTreasuries(actionMethod,activeExpense.currency||'ILS').map(t=><option key={t.id} value={t.accountCode}>{t.name} ({t.accountCode})</option>)}</select></label>
        </>:<>
          {action.kind==='reclassify'?<label className="block">الحساب الصحيح<select required value={newExpenseAccount} onChange={e=>setNewExpenseAccount(e.target.value)} className="block w-full border rounded p-2">{expenseAccounts.map(a=><option key={a.code} value={a.code}>{a.code} - {a.name}</option>)}</select></label>:<>
            <label className="block">سبب العكس<select value={reverseKind} onChange={e=>{setReverseKind(e.target.value as typeof reverseKind);setConfirmed(false);}} className="block w-full border rounded p-2"><option value="refund">استرداد كامل المبالغ المدفوعة وإلغاء الالتزام</option><option value="entry_error">إدخال خاطئ لم يحدث فعليًا</option></select></label>
            {reverseKind==='refund'&&activeExpense.currency&&activeExpense.currency!=='ILS'&&<label className="block">سعر الصرف الفعلي يوم الاسترداد<input type="number" required min=".000001" step="any" value={actionRate} onChange={e=>setActionRate(Number(e.target.value))} className="block w-full border rounded p-2"/></label>}
            <label className="flex items-start gap-2"><input type="checkbox" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{reverseKind==='refund'?'أؤكد رد كامل المدفوع إلى الحسابات الأصلية وبنفس العملة وبسعر الصرف الفعلي وإلغاء باقي الالتزام.':'أؤكد أن العملية المالية الأصلية لم تحدث فعليًا، وأن العكس تصحيح للسجل.'}</label>
          </>}
          <label className="block">بيان التصحيح<textarea required value={actionReason} onChange={e=>setActionReason(e.target.value)} className="block w-full border rounded p-2"/></label>
        </>}
        <div className="flex justify-end gap-2"><button type="button" disabled={saving} onClick={()=>setAction(null)} className="rounded border px-3 py-2">إلغاء</button><button type="submit" disabled={saving} className="rounded bg-slate-900 px-4 py-2 text-white">حفظ</button></div>
      </form></div>}
    </div>
  );
};
