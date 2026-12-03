import {expenseCategories,normalizeExpenseDetails,expenseDetailsTotal,type ExpenseDetail} from '../utils/expenseForm';
import {businessExpenses} from '../utils/businessDocumentProjection';
import {printReportSurface,saveReportPdf} from '../utils/reportPdfEngine';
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
export const ExpensesView: React.FC = () => {
  const {
    accounts,
    treasuries,
    settings,
    expenses,
    addExpense,
    settleExpense,
    reclassifyExpense,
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
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalDate, setModalDate] = useState(new Date().toISOString().split('T')[0]);
  const newLine=()=>({description:'',notes:'',quantity:1,unitPrice:0,discount:0});
  const [detailRows,setDetailRows]=useState<Omit<ExpenseDetail,'total'>[]>([newLine()]);
  const [invoiceDiscount,setInvoiceDiscount]=useState(0);
  const [paymentNote,setPaymentNote]=useState('');
  const [outputMode,setOutputMode]=useState<'print'|'pdf'|null>(null);
  const [modalCategory, setModalCategory] = useState<ExpenseItem['category']>('other');

  const [modalMethod, setModalMethod] = useState<'cash' | 'bank_transfer'>('cash');
  const [modalTreasuryCode, setModalTreasuryCode] = useState('CASH-1101');
  const [modalCurrency,setModalCurrency]=useState('ILS');
  const [modalRate,setModalRate]=useState(1);

  const [modalPaid,setModalPaid]=useState(0);
  const [saving,setSaving]=useState(false);
  const [action,setAction]=useState<{id:string;kind:'settle'|'reverse'|'reclassify'}|null>(null);
  const [actionDate,setActionDate]=useState(new Date().toISOString().slice(0,10));
  const [actionAmount,setActionAmount]=useState(0);
  const [actionRate,setActionRate]=useState(1);
  const [actionMethod,setActionMethod]=useState<'cash'|'bank_transfer'>('cash');
  const [actionCode,setActionCode]=useState('CASH-1101');
  const [actionReason,setActionReason]=useState('');
  const [reverseKind,setReverseKind]=useState<'refund'|'entry_error'>('refund');
  const [confirmed,setConfirmed]=useState(false);
  const [newExpenseAccount,setNewExpenseAccount]=useState('');
  const activeExpense=expenses.find(e=>e.id===action?.id);
  const availableTreasuries=(method:'cash'|'bank_transfer',currency:string)=>treasuries.filter(t=>t.status==='active'&&(t.type==='cash_box'||!t.currency||t.currency===currency)&&(method==='cash'?t.type==='cash_box'&&t.accountCode==='CASH-1101':t.type!=='cash_box'));
  const openAction=(e:ExpenseItem,kind:'settle'|'reverse'|'reclassify')=>{
   setAction({id:e.id,kind});setActionDate(new Date().toISOString().slice(0,10));setActionAmount(e.remainingAmount||0);setActionRate(e.currency==='ILS'||!e.currency?1:currencies.find(c=>c.code===e.currency)?.rateAgainstBase||e.exchangeRate||0);
   setActionMethod('cash');setActionCode('CASH-1101');setActionReason('');setReverseKind('refund');setConfirmed(false);setNewExpenseAccount(e.expenseAccountCode);
  };
  const submitAction=async(e:React.FormEvent)=>{
   e.preventDefault();if(!action||!activeExpense||saving)return;
   setSaving(true);
   try{
    if(action.kind==='settle')await settleExpense(action.id,{amount:actionAmount,actualRate:actionRate,method:actionMethod,treasuryCode:actionMethod==='cash'?'CASH-1101':actionCode,notes:actionReason},actionDate);
    else if(action.kind==='reclassify')await reclassifyExpense(action.id,newExpenseAccount,actionDate,actionReason);
    else await deleteExpense(action.id,actionReason,reverseKind,actionDate,confirmed,actionRate);
    setAction(null);
   }catch(e){alert(String(e));}finally{setSaving(false);}
  };
  const [modalBeneficiary, setModalBeneficiary] = useState('');
  const [modalTaxInvoiceNumber, setModalTaxInvoiceNumber] = useState('');
  const [modalNotes, setModalNotes] = useState('');

  // Categories dictionary
  const categoriesMap=Object.fromEntries(Object.entries(expenseCategories).map(([k,v])=>[k,v.label]));
  const lineGross=(r:Omit<ExpenseDetail,'total'>)=>Math.round((r.quantity||0)*(r.unitPrice||0)*100)/100;
  const grossTotal=detailRows.reduce((n,r)=>n+Math.round(lineGross(r)*100),0)/100;
  const detailTotal=detailRows.reduce((n,r)=>n+Math.round((lineGross(r)-(r.discount||0))*100),0)/100;
  const expenseAmount=Math.round((detailTotal-invoiceDiscount)*100)/100;
  const paymentState=modalPaid===0?'unpaid':modalPaid===expenseAmount?'paid':'partial';
  const updateLine=(i:number,patch:Partial<Omit<ExpenseDetail,'total'>>)=>setDetailRows(rows=>rows.map((r,j)=>i===j?{...r,...patch}:r));
  React.useEffect(()=>{if(!outputMode||!selectedInvoice?.invoiceNumber)return;const root=document.getElementById('expense-document-print');if(!root)return;const mode=outputMode;setOutputMode(null);const run=mode==='print'?printReportSurface(root):saveReportPdf(root,{filename:'مصروف-'+selectedInvoice.invoiceNumber+'-'+selectedInvoice.beneficiary,numberPages:true});void run.catch(e=>alert('تم حفظ المصروف؛ تعذر إخراج المستند: '+String(e)));},[selectedInvoice,outputMode]);
  const allExpenseTreasuries=(currency:string)=>treasuries.filter(t=>t.status==='active'&&(t.type==='cash_box'?t.accountCode==='CASH-1101':!t.currency||t.currency===currency));
  const chooseTreasury=(code:string)=>{setModalTreasuryCode(code);setModalMethod(treasuries.find(t=>t.accountCode===code)?.type==='cash_box'?'cash':'bank_transfer');};

  // Filtered Expenses
  const filteredExpenses = useMemo(() => {
    return businessExpenses(expenses).filter(item => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (fromDate && item.date < fromDate) return false;
      if (toDate && item.date > toDate) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = item.expenseAccountName.toLowerCase().includes(q);
        const matchBeneficiary = item.beneficiary.toLowerCase().includes(q);
        const matchNotes = item.notes.toLowerCase().includes(q);
        const matchInv = item.taxInvoiceNumber && item.taxInvoiceNumber.toLowerCase().includes(q);
        if (!matchName && !matchBeneficiary && !matchNotes && !matchInv && !String(item.invoiceNumber||'').toLowerCase().includes(q) && !item.expenseDetails?.some(l=>l.description.toLowerCase().includes(q)||l.notes?.toLowerCase().includes(q))) return false;
      }
      return true;
    }).sort((a, b) => b.date.localeCompare(a.date));
  }, [expenses, categoryFilter, fromDate, toDate, searchQuery]);

  // Statistics
  const todayIso = new Date().toISOString().split('T')[0];
  const thisMonthPrefix = todayIso.substring(0, 7);

  const totalExpensesSum = businessExpenses(expenses).reduce((s,e)=>s+expenseBaseAmount(e),0);
  const thisMonthExpensesSum = businessExpenses(expenses).filter(e=>e.date>=thisMonthPrefix+'-01'&&e.date<=todayIso).reduce((s,e)=>s+expenseBaseAmount(e),0);
  const todayExpensesSum = businessExpenses(expenses).filter(e=>e.date===todayIso).reduce((s,e)=>s+expenseBaseAmount(e),0);
  const maintenanceExpensesSum = businessExpenses(expenses).filter(e=>e.category==='maintenance').reduce((s,e)=>s+expenseBaseAmount(e),0);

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
    const selectedAcc=expenseAccounts.find(a=>a.code===expenseCategories[modalCategory].code);
    if(!selectedAcc){alert('حساب نوع المصروف غير موجود في دليل الحسابات.');return;}
    if(paymentState!=='unpaid'&&!allExpenseTreasuries(modalCurrency).some(t=>t.accountCode===modalTreasuryCode)){alert('اختر صندوق الصرف المناسب للعملة.');return;}
    const selectedTreasury = treasuries.find(t => t.accountCode === modalTreasuryCode) || {
      name: modalMethod === 'cash' ? 'الصندوق الرئيسي' : 'الحساب البنكي'
    };

    if(saving)return;
    setSaving(true);
    try{const id=await addExpense({
      date: modalDate,
      expenseAccountCode: selectedAcc.code,
      expenseAccountName: selectedAcc.name,
      category: modalCategory,
      categoryName: categoriesMap[modalCategory] || 'مصروفات عامة',
      amount: expenseAmount,
      expenseFormVersion:2,expenseDetails:details,subtotal:grossTotal,overallDiscountAmount:invoiceDiscount,paymentReceiptNote:paymentNote,
      currency:modalCurrency,
      currencySymbol:currencies.find(c=>c.code===modalCurrency)?.symbol||modalCurrency,
      exchangeRate:modalCurrency==='ILS'?1:modalRate,
      paidAmount:modalPaid,
      paymentMethod: paymentState==='unpaid'?'credit':modalMethod,
      treasuryAccountCode: modalTreasuryCode,
      treasuryName: selectedTreasury.name,
      beneficiary: modalBeneficiary.trim(),
      taxInvoiceNumber: modalTaxInvoiceNumber,
      notes: modalNotes
    });

    // addExpense already posts the expense journal and treasury withdrawal.
    // A second createPaymentVoucher here posted the SAME expenditure again,
    // doubling the cash outflow and the expense in the general ledger.
    // Keep the expense's own PV-EXP voucherNumber / journalEntryId as evidence.

    setIsModalOpen(false);
    setDetailRows([newLine()]);setInvoiceDiscount(0);setPaymentNote('');
    if(mode==='print'||mode==='pdf'){setSelectedInvoiceId(id);setOutputMode(mode);}
    setModalNotes('');
    setModalBeneficiary('');
    setModalTaxInvoiceNumber('');setModalPaid(0);
    }catch(e){alert(String(e));}finally{setSaving(false);}
  };


  return (
    <div className="space-y-5" dir="rtl">
      {/* Top Header */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 bg-amber-50 text-amber-600 rounded-lg">
              <DollarSign className="w-5 h-5" />
            </span>
            <h1 className="text-xl font-bold text-slate-800">المصروفات والمصاريف التشغيلية</h1>
          </div>
          <p className="text-[10px] text-slate-400 font-light mt-1">
            تسجيل ومتابعة المصروفات العمومية والتشغيلية، فواتير الخدمات، الصيانة الدورية، والضيافة مع الترحيل المحاسبي اللحظي
          </p>
        </div>

        <button
          onClick={() => setIsModalOpen(true)}
          className="bg-amber-600 hover:bg-amber-700 text-white font-medium text-xs px-4 py-2.5 rounded-lg flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>تسجيل مصروف جديد</span>
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <span className="text-[10px] text-slate-400 font-light font-medium block">إجمالي المصروفات المسجلة</span>
          <div className="flex items-baseline gap-2 mt-1">
            <strong className="text-xl font-mono font-bold text-amber-600">
              {totalExpensesSum.toLocaleString('ar-SA')}
            </strong>
            <span className="text-xs text-slate-400">{settings.currency}</span>
          </div>
          <span className="text-[10px] text-slate-400 mt-1 block">{businessExpenses(expenses).length} عملية صرف مسجلة</span>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <span className="text-[10px] text-slate-400 font-light font-medium block">مصروفات هذا الشهر</span>
          <div className="flex items-baseline gap-2 mt-1">
            <strong className="text-xl font-mono font-bold text-slate-800">
              {thisMonthExpensesSum.toLocaleString('ar-SA')}
            </strong>
            <span className="text-xs text-slate-400">{settings.currency}</span>
          </div>
          <span className="text-[10px] text-amber-600 mt-1 block">للفترة المالية الحالية</span>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <span className="text-[10px] text-slate-400 font-light font-medium block">مصروفات اليوم</span>
          <div className="flex items-baseline gap-2 mt-1">
            <strong className="text-xl font-mono font-bold text-slate-800">
              {todayExpensesSum.toLocaleString('ar-SA')}
            </strong>
            <span className="text-xs text-slate-400">{settings.currency}</span>
          </div>
          <span className="text-[10px] text-slate-400 mt-1 block">مصاريف نثرية وتشغيلية</span>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <span className="text-[10px] text-slate-400 font-light font-medium block">صيانة الماكينات وقطع الغيار</span>
          <div className="flex items-baseline gap-2 mt-1">
            <strong className="text-xl font-mono font-bold text-indigo-600">
              {maintenanceExpensesSum.toLocaleString('ar-SA')}
            </strong>
            <span className="text-xs text-slate-400">{settings.currency}</span>
          </div>
          <span className="text-[10px] text-slate-400 mt-1 block">جاهزية الآلات والورشة</span>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-1 min-w-[260px]">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="بحث بالبند، اسم المستفيد، الشرح، رقم الفاتورة..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full pl-3 pr-9 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-amber-500"
            />
          </div>

          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-slate-400" />
            <select
              value={categoryFilter}
              onChange={e => setCategoryFilter(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-700 focus:outline-none"
            >
              <option value="all">كل تصنيفات المصروفات</option>
              <option value="maintenance">صيانة وقطع غيار</option>
              <option value="rent">إيجارات ومقرات</option>
              <option value="utilities">كهرباء ومياه وإنترنت ووقود</option>
              <option value="marketing">تسويق ودعاية</option>
              <option value="hospitality">ضيافة وبوفيه</option>
              <option value="supplies">أدوات ومهمات مكتبية</option>
              <option value="other">مصروفات متنوعة</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-600">
          <span className="text-[11px] text-slate-400">من:</span>
          <DateInput value={fromDate} onChange={e => setFromDate(e.target.value)}
            className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none"
          />
          <span className="text-[11px] text-slate-400">إلى:</span>
          <DateInput value={toDate} onChange={e => setToDate(e.target.value)}
            className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none"
          />
          {(searchQuery || categoryFilter !== 'all' || fromDate || toDate) && (
            <button
              onClick={() => {
                setSearchQuery('');
                setCategoryFilter('all');
                setFromDate('');
                setToDate('');
              }}
              className="text-amber-600 hover:text-amber-700 text-[11px] font-medium px-2 py-1 cursor-pointer"
            >
              إلغاء الفلاتر
            </button>
          )}
        </div>
      </div>

      {/* Expenses Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="p-3">رقم المصروف</th><th className="p-3">التاريخ</th>
                <th className="p-3">بند المصروف</th>
                <th className="p-3">التصنيف</th>
                <th className="p-3">المستفيد / الجهة</th>
                <th className="p-3">البيان والشرح</th>
                <th className="p-3">طريقة الدفع والصندوق</th>
                <th className="p-3">المبلغ</th>
                <th className="p-3 text-center">الإجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {filteredExpenses.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-slate-400">
                    <DollarSign className="w-10 h-10 mx-auto mb-2 opacity-30" />
                    <p className="font-medium">لا توجد مصروفات مسجلة مطابقة لمعايير البحث</p>
                  </td>
                </tr>
              ) : (
                filteredExpenses.map(exp => (
                  <tr key={exp.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="p-3 font-mono font-bold text-amber-700">{exp.invoiceNumber||"—"}</td><td className="p-3 text-slate-600 font-mono">{exp.date}</td>
                    <td className="p-3 font-semibold text-slate-900">
                      <div>{exp.expenseAccountName}</div>
                      <span className="text-[10px] text-slate-400 font-mono">كود: {exp.expenseAccountCode}</span>
                    </td>
                    <td className="p-3">
                      <span className="inline-block bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded text-[11px] font-medium">
                        {exp.categoryName}
                      </span>
                    </td>
                    <td className="p-3 text-slate-700">
                      <span className="font-medium">{exp.beneficiary}</span>
                      {exp.taxInvoiceNumber && (
                        <div className="text-[10px] text-slate-400 font-mono">فاتورة: {exp.taxInvoiceNumber}</div>
                      )}
                    </td>
                    <td className="p-3 text-slate-600 max-w-[240px] truncate" title={exp.notes}>
                      {exp.expenseDetails?.map(l=>l.description).join("، ")||exp.notes}
                    </td>
                    <td className="p-3 text-slate-600 text-[11px]">
                      <div className="font-medium">{exp.treasuryName}</div>
                      <span className="text-slate-400">
                        {exp.paymentMethod === 'credit' ? 'آجل' :
                          (exp.cashPaidAmount||0)>0&&(exp.bankPaidAmount||0)>0 ? 'نقدي + بنكي' :
                          exp.paymentMethod === 'cash' ? 'نقدي' : 'بنكي'}
                      </span>
                    </td>
                    <td className="p-3 font-mono font-bold text-amber-700 text-sm">
                      {exp.amount.toLocaleString('ar-SA')} {exp.currencySymbol||exp.currency||settings.currency}
                      {exp.currency&&exp.currency!=='ILS'&&<div className="text-[10px] text-slate-500">{expenseBaseAmount(exp).toFixed(2)} ₪</div>}
                      {exp.expensePostingVersion===1&&<div className="text-[10px] text-slate-500">{exp.status==='reversed'?'معكوس':('متبقي: '+(exp.remainingAmount||0).toFixed(2))}</div>}
                    </td>
                    <td className="p-3 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        {exp.documentType==='purchase_invoice'&&!!exp.items?.length&&(
                          <button type="button"
                            onClick={()=>setSelectedInvoiceId(exp.id)}
                            className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded-md cursor-pointer"
                            title="عرض فاتورة المصروف وبنودها">
                            <FileText className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          onClick={() => setSelectedInvoiceId(exp.id)}
                          className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                          title="طباعة إشعار المصروف"
                        >
                          <Printer className="w-4 h-4" />
                        </button>
                        {exp.expensePostingVersion===1&&exp.status!=='reversed'&&<>
                          {(exp.remainingAmount||0)>0&&<button disabled={saving} type="button" onClick={()=>openAction(exp,'settle')} className="rounded border px-2 py-1 text-emerald-700">سداد</button>}
                          <button disabled={saving} type="button" onClick={()=>openAction(exp,'reclassify')} className="rounded border px-2 py-1 text-blue-700">تصحيح الحساب</button>
                          <button disabled={saving} type="button" onClick={()=>openAction(exp,'reverse')} className="rounded border px-2 py-1 text-rose-700">عكس</button>
                        </>}

                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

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
              {!!selectedInvoice.settlements?.length&&<table className="w-full border-collapse text-right"><thead><tr className="bg-slate-100"><th className="p-2">التاريخ</th><th>السند</th><th>الحساب</th><th>المدفوع</th><th>بالشيكل</th></tr></thead><tbody>{selectedInvoice.settlements.map(st=><tr key={st.id} className="border-b"><td className="p-2">{st.date}</td><td>{selectedInvoice.expenseFormVersion===2&&st.id==='pay-'+selectedInvoice.id?'دفعة ضمن المصروف':st.voucherNumber}</td><td>{st.treasuryName}</td><td>{st.amount.toFixed(2)} {selectedInvoice.currency}</td><td>{st.baseAmount.toFixed(2)}</td></tr>)}</tbody></table>}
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

      {/* New Expense Modal */}
      {isModalOpen&&<div className="fixed inset-0 z-[100] bg-slate-900/60 flex items-center justify-center p-3" dir="rtl">
       <div className="bg-white rounded-lg w-full max-w-[1050px] max-h-[94vh] overflow-y-auto shadow-xl border border-slate-300">
        <header className="px-3 py-2 bg-amber-600 text-white flex justify-between items-center"><h3 className="font-bold text-sm">فاتورة مصروف جديدة</h3><button type="button" disabled={saving} onClick={()=>setIsModalOpen(false)}>✕</button></header>
        <form onSubmit={handleCreateExpense} className="p-3 space-y-2 text-xs">
         <div className="flex flex-wrap gap-2 items-end">
          <label className="w-[143px] font-bold">رقم المصروف<input disabled value="تلقائي بعد الحفظ" className="block w-full h-8 px-2 border rounded bg-slate-100 text-slate-600"/></label>
          <label className="w-[125px] font-bold">التاريخ<DateInput required value={modalDate} onChange={e=>setModalDate(e.target.value)} className="block w-full h-8 border rounded px-1"/></label>
          <label className="w-[200px] font-bold">نوع المصروف<select required value={modalCategory} onChange={e=>setModalCategory(e.target.value as ExpenseItem['category'])} className="block w-full h-8 border rounded px-1">{Object.entries(expenseCategories).map(([k,v])=><option key={k} value={k}>{v.label}</option>)}</select></label>
          <label className="w-[205px] font-bold">المستفيد<input required value={modalBeneficiary} onChange={e=>setModalBeneficiary(e.target.value)} placeholder="مثال: سوبر ماركت" className="block w-full h-8 border rounded px-2"/></label>
          <label className="w-[145px] font-bold">رقم فاتورة المستفيد<input value={modalTaxInvoiceNumber} onChange={e=>setModalTaxInvoiceNumber(e.target.value)} placeholder="مثال: 100" className="block w-full h-8 border rounded px-2"/></label>
         </div>
         <div className="flex gap-2 flex-wrap items-end"><label className="w-[150px]">العملة<select value={modalCurrency} onChange={e=>{const c=e.target.value;setModalCurrency(c);setModalRate(c==='ILS'?1:currencies.find(x=>x.code===c)?.rateAgainstBase||0);setModalTreasuryCode(modalMethod==='cash'?'CASH-1101':'');}} className="block w-full h-8 border rounded px-1">{currencies.filter(c=>c.isActive!==false).map(c=><option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}</select></label>
         <label className="w-[100px]">سعر الصرف<input type="number" required min=".000001" step="any" disabled={modalCurrency==='ILS'} value={modalRate} onChange={e=>setModalRate(Number(e.target.value))} className="block w-full h-8 border rounded px-2"/></label></div>
         <label className="block font-bold">ملاحظات المصروف<textarea rows={2} value={modalNotes} onChange={e=>setModalNotes(e.target.value)} className="block w-full border rounded p-1.5 font-normal" placeholder="ملاحظات عامة على الفاتورة"/></label>
         <section className="border border-slate-300 rounded overflow-hidden">
          <div className="flex items-center justify-between bg-slate-100 px-2 py-1.5 font-bold">بنود المصروفات<button type="button" className="text-emerald-700 px-2" onClick={()=>setDetailRows(r=>[...r,newLine()])}>+ إضافة بند</button></div>
          <div className="overflow-x-auto"><table className="w-full min-w-[760px] table-fixed border-collapse text-xs"><colgroup><col style={{width:'24%'}}/><col/><col style={{width:65}}/><col style={{width:85}}/><col style={{width:86}}/><col style={{width:80}}/><col style={{width:87}}/><col style={{width:31}}/></colgroup><thead className="bg-slate-200"><tr><th className="text-right p-1">الاسم</th><th className="text-right p-1">ملاحظات</th><th>العدد</th><th>السعر</th><th>الإجمالي</th><th>الخصم</th><th>الصافي</th><th/></tr></thead><tbody>{detailRows.map((r,i)=><tr key={i} className="border-b"><td className="p-0.5"><input required value={r.description} onChange={e=>updateLine(i,{description:e.target.value})} className="w-full h-8 border rounded px-1" placeholder="اسم البند"/></td><td className="p-0.5"><input value={r.notes||''} onChange={e=>updateLine(i,{notes:e.target.value})} className="w-full h-8 border rounded px-1" placeholder="اختياري"/></td><td className="p-0.5"><input required type="number" min=".001" step="any" value={r.quantity} onChange={e=>updateLine(i,{quantity:Number(e.target.value)})} className="w-full h-8 border rounded px-1"/></td><td className="p-0.5"><input required type="number" min="0" step=".01" value={r.unitPrice||''} onChange={e=>updateLine(i,{unitPrice:Number(e.target.value)})} className="w-full h-8 border rounded px-1"/></td><td className="text-center font-mono">{lineGross(r).toFixed(2)}</td><td className="p-0.5"><input type="number" min="0" max={lineGross(r)} step=".01" value={r.discount||''} onChange={e=>updateLine(i,{discount:Number(e.target.value)})} className="w-full h-8 border rounded px-1"/></td><td className="text-center font-bold">{(lineGross(r)-(r.discount||0)).toFixed(2)}</td><td><button type="button" aria-label="حذف البند" className="text-rose-600 p-1" onClick={()=>setDetailRows(rows=>rows.length===1?[newLine()]:rows.filter((_,j)=>j!==i))}><Trash2 className="w-4 h-4"/></button></td></tr>)}</tbody></table></div>
         </section>
         <div className="flex flex-wrap gap-2 items-end bg-slate-50 border rounded p-2"><label className="w-[105px]">إجمالي الفاتورة<strong className="block h-8 leading-8 font-mono">{grossTotal.toFixed(2)}</strong></label><label className="w-[100px]">خصم البنود<strong className="block h-8 leading-8">{(grossTotal-detailTotal).toFixed(2)}</strong></label><label className="w-[100px]">خصم الفاتورة<input type="number" min="0" max={detailTotal} step=".01" value={invoiceDiscount||''} onChange={e=>setInvoiceDiscount(Number(e.target.value))} className="block w-full h-8 border rounded px-1"/></label><label className="w-[110px]">الصافي<strong className="block h-8 leading-8">{expenseAmount.toFixed(2)}</strong></label><label className="w-[110px]">المدفوع<input type="number" min="0" max={Math.max(0,expenseAmount)} step=".01" value={modalPaid||''} onChange={e=>setModalPaid(Number(e.target.value))} className="block w-full h-8 border rounded px-1"/></label><button type="button" className="h-8 border rounded px-2" onClick={()=>setModalPaid(Math.max(0,expenseAmount))}>دفع كامل</button><label className="w-[110px]">الباقي<strong className="block h-8 leading-8 text-rose-700">{(expenseAmount-modalPaid).toFixed(2)} {modalCurrency}</strong></label></div>
         {modalPaid>0&&<div className="flex flex-wrap gap-2 items-end"><label className="w-[120px]">طريقة الصرف<select value={modalMethod} onChange={e=>{const method=e.target.value as 'cash'|'bank_transfer';setModalMethod(method);setModalTreasuryCode(method==='cash'?'CASH-1101':'')}} className="block w-full h-8 border rounded px-1"><option value="cash">نقداً</option><option value="bank_transfer">بنكي</option></select></label>{modalMethod==='bank_transfer'&&<label className="w-[245px]">الحساب البنكي / المحفظة<select required value={modalTreasuryCode} onChange={e=>setModalTreasuryCode(e.target.value)} className="block w-full h-8 border rounded px-1"><option value="">اختر الحساب</option>{allExpenseTreasuries(modalCurrency).filter(t=>t.type!=='cash_box').map(t=><option key={t.id} value={t.accountCode}>{t.name}</option>)}</select></label>}<label className="flex-1 min-w-[200px]">ملاحظة الصرف<input value={paymentNote} onChange={e=>setPaymentNote(e.target.value)} className="block w-full h-8 border rounded px-2"/></label></div>}
         <footer className="sticky bottom-0 bg-white border-t pt-2 flex flex-wrap justify-between items-center gap-2"><span className="font-bold">الصافي: {expenseAmount.toFixed(2)} {modalCurrency}{modalCurrency!=='ILS'&&' | المعادل: '+(expenseAmount*modalRate).toFixed(2)+' ₪'}</span><div className="flex gap-1.5"><button type="button" disabled={saving} onClick={()=>setIsModalOpen(false)} className="h-8 px-3 border rounded">إلغاء</button><button type="submit" disabled={saving} className="h-8 px-3 rounded bg-emerald-700 text-white">حفظ</button><button type="submit" data-output="print" disabled={saving} className="h-8 px-3 rounded bg-blue-700 text-white">حفظ وطباعة</button><button type="submit" data-output="pdf" disabled={saving} className="h-8 px-3 rounded bg-slate-700 text-white">حفظ PDF</button></div></footer>
        </form>
       </div>
      </div>}
      {action&&activeExpense&&<div className="fixed inset-0 z-[120] bg-slate-900/60 flex items-center justify-center p-3" dir="rtl"><form onSubmit={submitAction} className="max-w-lg w-full rounded-xl bg-white p-5 space-y-3 text-sm">
        <h3 className="font-bold text-lg">{action.kind==='settle'?'سداد مصروف':action.kind==='reclassify'?'تصحيح حساب المصروف':'عكس مصروف معتمد'}</h3>
        <p>{activeExpense.beneficiary} | {activeExpense.amount} {activeExpense.currency||'ILS'}</p>
        <label className="block">التاريخ<input type="date" required value={actionDate} onChange={e=>setActionDate(e.target.value)} className="block w-full border rounded p-2"/></label>
        {action.kind==='settle'?<>
          <label className="block">مبلغ الدفعة ({activeExpense.currency||'ILS'})<input type="number" min=".01" max={activeExpense.remainingAmount} step=".01" required value={actionAmount||''} onChange={e=>setActionAmount(Number(e.target.value))} className="block w-full border rounded p-2"/></label>
          {activeExpense.currency&&activeExpense.currency!=='ILS'&&<label className="block">سعر الصرف الفعلي<input type="number" required min=".000001" step="any" value={actionRate} onChange={e=>setActionRate(Number(e.target.value))} className="block w-full border rounded p-2"/></label>}
          <p className="text-xs text-slate-600">يبقى المصروف بسعر الصرف الأصلي {activeExpense.exchangeRate||1}. يسجل فرق الصرف بقيد منفصل.</p>
          <label className="block">طريقة الدفع<select value={actionMethod} onChange={e=>{const v=e.target.value as typeof actionMethod;setActionMethod(v);setActionCode(availableTreasuries(v,activeExpense.currency||'ILS')[0]?.accountCode||'');}} className="block w-full border rounded p-2"><option value="cash">نقدي</option><option value="bank_transfer">بنكي</option></select></label>
          <label className="block">الحساب<select required value={actionMethod==='cash'?'CASH-1101':actionCode} onChange={e=>setActionCode(e.target.value)} className="block w-full border rounded p-2"><option value="">اختر</option>{availableTreasuries(actionMethod,activeExpense.currency||'ILS').map(t=><option key={t.id} value={t.accountCode}>{t.name}</option>)}</select></label>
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
