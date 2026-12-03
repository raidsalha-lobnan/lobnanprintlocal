import {businessExpenses} from '../utils/businessDocumentProjection';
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
  const [modalAccountCode, setModalAccountCode] = useState(expenseAccounts[0]?.code || '5205');
  const [modalCategory, setModalCategory] = useState<ExpenseItem['category']>('maintenance');
  const [modalAmount, setModalAmount] = useState<number>(0);
  const [modalMethod, setModalMethod] = useState<'cash' | 'bank_transfer'>('cash');
  const [modalTreasuryCode, setModalTreasuryCode] = useState('CASH-1101');
  const [modalCurrency,setModalCurrency]=useState('ILS');
  const [modalRate,setModalRate]=useState(1);
  const [paymentState,setPaymentState]=useState<'paid'|'partial'|'unpaid'>('paid');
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
    if(action.kind==='settle')await settleExpense(action.id,{amount:actionAmount,actualRate:actionRate,method:actionMethod,treasuryCode:actionMethod==='cash'?'CASH-1101':actionCode},actionDate);
    else if(action.kind==='reclassify')await reclassifyExpense(action.id,newExpenseAccount,actionDate,actionReason);
    else await deleteExpense(action.id,actionReason,reverseKind,actionDate,confirmed,actionRate);
    setAction(null);
   }catch(e){alert(String(e));}finally{setSaving(false);}
  };
  const [modalBeneficiary, setModalBeneficiary] = useState('');
  const [modalTaxInvoiceNumber, setModalTaxInvoiceNumber] = useState('');
  const [modalNotes, setModalNotes] = useState('');

  // Categories dictionary
  const categoriesMap: Record<string, string> = {
    maintenance: 'صيانة وقطع غيار',
    rent: 'إيجارات ومقرات',
    utilities: 'كهرباء وماء ومرافق',
    marketing: 'تسويق ودعاية',
    hospitality: 'ضيافة وبوفيه ونظافة',
    supplies: 'أدوات ومهمات مكتبية',
    other: 'مصروفات متنوعة'
  };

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
        if (!matchName && !matchBeneficiary && !matchNotes && !matchInv) return false;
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
    if (modalAmount <= 0) {
      alert('يرجى إدخال مبلغ المصروف بشكل صحيح');
      return;
    }

    const selectedAcc = expenseAccounts.find(a => a.code === modalAccountCode) || {
      code: modalAccountCode,
      name: 'مصروفات عامة'
    };

    const selectedTreasury = treasuries.find(t => t.accountCode === modalTreasuryCode) || {
      name: modalMethod === 'cash' ? 'الصندوق الرئيسي' : 'الحساب البنكي'
    };

    if(saving)return;
    setSaving(true);
    try{await addExpense({
      date: modalDate,
      expenseAccountCode: selectedAcc.code,
      expenseAccountName: selectedAcc.name,
      category: modalCategory,
      categoryName: categoriesMap[modalCategory] || 'مصروفات عامة',
      amount: modalAmount,
      currency:modalCurrency,
      currencySymbol:currencies.find(c=>c.code===modalCurrency)?.symbol||modalCurrency,
      exchangeRate:modalCurrency==='ILS'?1:modalRate,
      paidAmount:paymentState==='paid'?modalAmount:paymentState==='partial'?modalPaid:0,
      paymentMethod: paymentState==='unpaid'?'credit':modalMethod,
      treasuryAccountCode: modalTreasuryCode,
      treasuryName: selectedTreasury.name,
      beneficiary: modalBeneficiary || 'مصروف نقدي عام',
      taxInvoiceNumber: modalTaxInvoiceNumber,
      notes: modalNotes
    });

    // addExpense already posts the expense journal and treasury withdrawal.
    // A second createPaymentVoucher here posted the SAME expenditure again,
    // doubling the cash outflow and the expense in the general ledger.
    // Keep the expense's own PV-EXP voucherNumber / journalEntryId as evidence.

    setIsModalOpen(false);
    setModalAmount(0);
    setModalNotes('');
    setModalBeneficiary('');
    setModalTaxInvoiceNumber('');setModalPaid(0);setPaymentState('paid');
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
              <option value="utilities">كهرباء وماء ومرافق</option>
              <option value="marketing">تسويق ودعاية</option>
              <option value="hospitality">ضيافة وبوفيه ونظافة</option>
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
                <th className="p-3">التاريخ</th>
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
                  <td colSpan={8} className="p-8 text-center text-slate-400">
                    <DollarSign className="w-10 h-10 mx-auto mb-2 opacity-30" />
                    <p className="font-medium">لا توجد مصروفات مسجلة مطابقة لمعايير البحث</p>
                  </td>
                </tr>
              ) : (
                filteredExpenses.map(exp => (
                  <tr key={exp.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="p-3 text-slate-600 font-mono">{exp.date}</td>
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
                      {exp.notes}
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
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[88vh] overflow-y-auto p-4 space-y-3" dir="rtl" data-pdf-document>
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-black text-lg text-slate-900">{selectedInvoice.documentType==='purchase_invoice'?'فاتورة مصروف':'إشعار مصروف'} {selectedInvoice.invoiceNumber||selectedInvoice.taxInvoiceNumber||''}</h3>
                <p className="text-xs text-slate-600">{selectedInvoice.date} — {selectedInvoice.beneficiary}</p>
              </div>
              <ReportPdfButton filename={`مصروف-${selectedInvoice.invoiceNumber||selectedInvoice.taxInvoiceNumber||selectedInvoice.date}`} selector="[data-pdf-document]" scope="[data-pdf-document]" numberPages />
              <button type="button" onClick={()=>setSelectedInvoiceId(null)}
                className="rounded-lg bg-slate-100 px-3 py-1 text-sm font-bold">إغلاق</button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-sm"><div>الحساب: {selectedInvoice.expenseAccountName}</div><div>التصنيف: {selectedInvoice.categoryName}</div><div>الصندوق: {selectedInvoice.treasuryName}</div><div>طريقة الدفع: {selectedInvoice.paymentMethod==='credit'?'آجل':selectedInvoice.paymentMethod==='cash'?'نقدي':'بنكي'}</div></div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg bg-blue-50 p-3 text-xs">
              <div>الإجمالي<strong className="block">{selectedInvoice.amount.toFixed(2)} {selectedInvoice.currencySymbol||selectedInvoice.currency||settings.currency}</strong></div>
              {(selectedInvoice.documentType==='purchase_invoice'||selectedInvoice.expensePostingVersion===1)&&<><div>الخصم<strong className="block">{(selectedInvoice.overallDiscountAmount||0).toFixed(2)}</strong></div>
              <div>المدفوع<strong className="block">{(selectedInvoice.paidAmount||0).toFixed(2)}</strong></div>
              <div>المتبقي<strong className="block">{(selectedInvoice.remainingAmount||0).toFixed(2)}</strong></div></>}
            </div>
            {selectedInvoice.expensePostingVersion===1&&<div className="text-xs space-y-2">
              <div>المعادل بالشيكل: {expenseBaseAmount(selectedInvoice).toFixed(2)} | سعر الصرف: {selectedInvoice.exchangeRate}</div>
              {!!selectedInvoice.settlements?.length&&<table className="w-full border-collapse text-right"><thead><tr className="bg-slate-100"><th className="p-2">التاريخ</th><th>السند</th><th>الحساب</th><th>المدفوع</th><th>بالشيكل</th></tr></thead><tbody>{selectedInvoice.settlements.map(st=><tr key={st.id} className="border-b"><td className="p-2">{st.date}</td><td>{st.voucherNumber}</td><td>{st.treasuryName}</td><td>{st.amount.toFixed(2)} {selectedInvoice.currency}</td><td>{st.baseAmount.toFixed(2)}</td></tr>)}</tbody></table>}
              {selectedInvoice.status==='reversed'&&<div className="rounded border border-rose-200 bg-rose-50 p-2">معكوس في {selectedInvoice.reversedAt} | {selectedInvoice.reversalReason}</div>}
            </div>}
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
            {selectedInvoice.notes&&<p className="text-xs"><strong>ملاحظات الفاتورة:</strong> {selectedInvoice.notes}</p>}
            {selectedInvoice.paymentReceiptNote&&<p className="text-xs"><strong>ملاحظات السداد:</strong> {selectedInvoice.paymentReceiptNote}</p>}
            {selectedInvoice.documentType==='purchase_invoice'&&<p className="text-[11px] text-slate-500">مستند مالي معتمد. التصحيح يجب أن يكون بإجراء محاسبي، وليس بالحذف.</p>}
          </div>
        </div>
      )}

      {/* New Expense Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95">
            <div className="p-4 bg-amber-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <DollarSign className="w-5 h-5" />
                <h3 className="font-bold text-sm">تسجيل مصروف تشغيلي جديد</h3>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-white/80 hover:text-white text-lg font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateExpense} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">تاريخ المصروف</label>
                  <DateInput required value={modalDate} onChange={e => setModalDate(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg text-xs"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">المبلغ المطلوب صرفه ({settings.currency})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={modalAmount || ''}
                    onChange={e => setModalAmount(parseFloat(e.target.value) || 0)}
                    placeholder="0.00"
                    className="w-full p-2 border border-amber-300 rounded-lg font-mono font-bold text-amber-700 text-sm focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">بند المصروف (دليل الحسابات)</label>
                <select
                  value={modalAccountCode}
                  onChange={e => setModalAccountCode(e.target.value)}
                  className="w-full p-2 border border-slate-200 rounded-lg text-xs"
                >
                  {expenseAccounts.map(acc => (
                    <option key={acc.code} value={acc.code}>
                      {acc.code} - {acc.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">تصنيف المصروف</label>
                  <select
                    value={modalCategory}
                    onChange={e => setModalCategory(e.target.value as any)}
                    className="w-full p-2 border border-slate-200 rounded-lg text-xs"
                  >
                    <option value="maintenance">صيانة وقطع غيار</option>
                    <option value="rent">إيجارات ومقرات</option>
                    <option value="utilities">كهرباء وماء ومرافق</option>
                    <option value="marketing">تسويق ودعاية</option>
                    <option value="hospitality">ضيافة وبوفيه ونظافة</option>
                    <option value="supplies">أدوات ومهمات مكتبية</option>
                    <option value="other">مصروفات متنوعة</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">طريقة الصرف</label>
                  <select
                    value={modalMethod}
                    onChange={e=>{const method=e.target.value as 'cash'|'bank_transfer';setModalMethod(method);setModalTreasuryCode(availableTreasuries(method,modalCurrency)[0]?.accountCode||'');}}
                    className="w-full p-2 border border-slate-200 rounded-lg text-xs"
                  >
                    <option value="cash">نقداً (من الصندوق)</option>
                    <option value="bank_transfer">تحويل بنكي (من الحساب)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label>العملة<select value={modalCurrency} onChange={e=>{const c=e.target.value;setModalCurrency(c);setModalRate(c==='ILS'?1:currencies.find(x=>x.code===c)?.rateAgainstBase||0);setModalTreasuryCode(availableTreasuries(modalMethod,c)[0]?.accountCode||'');}} className="block w-full rounded border p-2">{currencies.filter(c=>c.isActive!==false).map(c=><option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}</select></label>
                <label>سعر الصرف<input type="number" required min=".000001" step="any" disabled={modalCurrency==='ILS'} value={modalRate} onChange={e=>setModalRate(Number(e.target.value))} className="block w-full rounded border p-2"/></label>
                <label>حالة الدفع<select value={paymentState} onChange={e=>setPaymentState(e.target.value as typeof paymentState)} className="block w-full rounded border p-2"><option value="paid">مدفوع بالكامل</option><option value="partial">مدفوع جزئياً</option><option value="unpaid">آجل / غير مدفوع</option></select></label>
                {paymentState==='partial'&&<label>المدفوع الآن<input required type="number" min=".01" max={Math.max(0,modalAmount-.01)} step=".01" value={modalPaid||''} onChange={e=>setModalPaid(Number(e.target.value))} className="block w-full rounded border p-2"/></label>}
                {paymentState!=='unpaid'&&<label className="col-span-2">الصندوق أو البنك<select required value={modalMethod==='cash'?'CASH-1101':modalTreasuryCode} onChange={e=>setModalTreasuryCode(e.target.value)} className="block w-full rounded border p-2"><option value="">اختر الحساب</option>{availableTreasuries(modalMethod,modalCurrency).map(t=><option key={t.id} value={t.accountCode}>{t.name}</option>)}</select></label>}
                <div className="col-span-2 text-xs text-slate-600">المعادل بالشيكل: {(modalAmount*modalRate).toFixed(2)} | المتبقي: {(modalAmount-(paymentState==='paid'?modalAmount:paymentState==='partial'?modalPaid:0)).toFixed(2)} {modalCurrency}</div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">المستفيد / الجهة المستلمة</label>
                  <input
                    type="text"
                    required
                    placeholder="مثال: شركة الكهرباء / فني الصيانة..."
                    value={modalBeneficiary}
                    onChange={e => setModalBeneficiary(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg text-xs"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">رقم الفاتورة الضريبية / الإيصال</label>
                  <input
                    type="text"
                    placeholder="اختياري (مثال: INV-9821)"
                    value={modalTaxInvoiceNumber}
                    onChange={e => setModalTaxInvoiceNumber(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">البيان والشرح التفصيلي</label>
                <textarea
                  rows={2}
                  required
                  placeholder="اكتب شرحاً وافياً لسبب المصروف وما تم إنجازه..."
                  value={modalNotes}
                  onChange={e => setModalNotes(e.target.value)}
                  className="w-full p-2 border border-slate-200 rounded-lg text-xs"
                />
              </div>

              <div className="bg-amber-50 p-3 rounded-lg border border-amber-200 text-amber-800 text-[11px] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <span>
                  عند حفظ المصروف سيتم تلقائياً إصدار سند صرف رسمي (Payment Voucher) وقيد محاسبي متوازن يخصم من رصيد الخزينة المحددة ويثبت في حساب المصروفات.
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-xs font-medium hover:bg-slate-50 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit" disabled={saving}
                  className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold shadow-xs cursor-pointer"
                >
                  حفظ وترحيل المصروف
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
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
