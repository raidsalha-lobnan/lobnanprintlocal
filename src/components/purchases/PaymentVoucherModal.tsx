import {QuickVoucherField as Q,QuickVoucherFrame} from '../TelegramVoucherFields';
import {MAIN_CASH_TREASURY_CODE} from '../../utils/treasuryCodes';
import React, { useState, useEffect, useRef } from 'react';
import { DateInput } from '../../components/common/DateInput';
import { useAccounting } from '../../context/AccountingContext';
import { Party, PaymentVoucher } from '../../types';
import { AutocompleteCombobox } from '../common/AutocompleteCombobox';
import {
  Receipt,
  X,
  Lock,
  DollarSign,
  Calendar,
  Building2,
  CreditCard,
  Landmark,
  FileText,
  Check,
  Printer,
  Coins
} from 'lucide-react';

interface PaymentVoucherModalProps {
  isOpen: boolean;
  onClose: () => void;
  voucherToEdit?: PaymentVoucher | null;
  defaultSupplier?: Party | null;
  defaultAmount?: number;
  onSwitchVoucherType?:()=>void;
  quickTelegram?:boolean;
}

export const PaymentVoucherModal: React.FC<PaymentVoucherModalProps> = ({
  isOpen,
  onClose,
  voucherToEdit,
  defaultSupplier,
  defaultAmount,
  onSwitchVoucherType,
  quickTelegram=false
}) => {
  const {
    parties,
    treasuries,
    currencies,
    settings,
    vouchers,
    createPaymentVoucher,
    updatePaymentVoucher,
    setSelectedVoucherForPrint
  } = useAccounting();

  const suppliers = parties.filter(p => p.type === 'supplier' || p.type === 'both');

  const [supplierId, setSupplierId] = useState<string>('');
  const [voucherDate, setVoucherDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [amount, setAmount] = useState<number>(0);
  const [currencyCode, setCurrencyCode] = useState<string>(settings.baseCurrencyCode || 'ILS');
  const [exchangeRate, setExchangeRate] = useState<number>(1.0);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'bank_transfer' | 'cheque'>('bank_transfer');
  const [treasuryCode, setTreasuryCode] = useState<string>('1101');
  const [description, setDescription] = useState<string>('');
  
  // Cheque & Transfer specific details
  const [chequeNumber, setChequeNumber] = useState<string>('');
  const [chequeBank, setChequeBank] = useState<string>('بنك فلسطين');
  const [chequeDueDate, setChequeDueDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [transferReference, setTransferReference] = useState<string>('');

  const [autoPrint, setAutoPrint] = useState<boolean>(true);
  const quickBusy=useRef(false);
  const [quickError,setQuickError]=useState('');

  // Next non-repeating voucher sequence preview
  const [previewVoucherNumber, setPreviewVoucherNumber] = useState<string>('');

  useEffect(() => {
    if (isOpen) {
      if (voucherToEdit) {
        setSupplierId(voucherToEdit.partyId);
        setVoucherDate(voucherToEdit.date);
        setAmount(voucherToEdit.amount);
        setCurrencyCode(voucherToEdit.currency || settings.baseCurrencyCode || 'ILS');
        setExchangeRate(voucherToEdit.exchangeRate || 1.0);
        setPaymentMethod(voucherToEdit.paymentMethod || 'bank_transfer');
        setTreasuryCode(voucherToEdit.treasuryAccountCode || (voucherToEdit.paymentMethod === 'cash' ? 'CASH-1101' : ''));
        setDescription(voucherToEdit.description || '');
        setChequeNumber(voucherToEdit.chequeNumber || '');
        setChequeBank(voucherToEdit.chequeBank || 'بنك فلسطين');
        setChequeDueDate(voucherToEdit.chequeDueDate || new Date().toISOString().split('T')[0]);
        setTransferReference(voucherToEdit.transferReference || '');
        setPreviewVoucherNumber(voucherToEdit.voucherNumber);
      } else {
        const initSupp = defaultSupplier || (quickTelegram?undefined:suppliers[0]);
        setSupplierId(initSupp?.id || '');
        setVoucherDate(new Date().toISOString().split('T')[0]);
        
        // If defaultAmount given, use it; else if supplier owes, pre-fill that absolute balance
        if (defaultAmount !== undefined) {
          setAmount(defaultAmount);
        } else if (initSupp && initSupp.balance < 0) {
          setAmount(Math.abs(initSupp.balance));
        } else {
          setAmount(0);
        }

        setCurrencyCode(settings.baseCurrencyCode || 'ILS');
        setExchangeRate(1.0);
        setPaymentMethod(quickTelegram?'cash':'bank_transfer');
        setTreasuryCode(quickTelegram?MAIN_CASH_TREASURY_CODE:'1102'); // Default to Bank for suppliers
        setDescription(initSupp ? `سداد دفعة للمورد ${initSupp.name} مقابل فواتير خامات ومستلزمات` : '');
        setChequeNumber('');
        setChequeBank('بنك فلسطين');
        setChequeDueDate(new Date().toISOString().split('T')[0]);
        setTransferReference('');

        // Generate next sequence preview
        setPreviewVoucherNumber('تلقائي عند الحفظ');
      }
    }
  }, [isOpen, voucherToEdit, defaultSupplier, defaultAmount, quickTelegram, quickTelegram?null:parties, quickTelegram?null:vouchers, quickTelegram?null:settings]);

  if (!isOpen) return null;

  const selectedSupplier = suppliers.find(s => s.id === supplierId);

  const handleSupplierChange = (id: string) => {
    setSupplierId(id);
    const supp = suppliers.find(s => s.id === id);
    if (supp) {
      if (!quickTelegram && amount <= 0 && supp.balance < 0) {
        setAmount(Math.abs(supp.balance));
      }
      if (!description || description.startsWith('سداد دفعة للمورد')) {
        setDescription(`سداد دفعة للمورد ${supp.name} مقابل فواتير خامات ومستلزمات`);
      }
    }
  };

  const handleCurrencyChange = (currCode: string) => {
    setCurrencyCode(currCode);
    const curr = currencies.find(c => c.code === currCode);
    if (curr) {
      setExchangeRate(curr.rateAgainstBase || 1.0);
    } else {
      setExchangeRate(1.0);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierId || amount <= 0) return;

    const supp = suppliers.find(s => s.id === supplierId);
    if (!supp) return;

    const finalAmountBase = Number((amount * exchangeRate).toFixed(2));
    const currSymbol = currencies.find(c => c.code === currencyCode)?.symbol || settings.currency || '₪';

    if (voucherToEdit) {
      updatePaymentVoucher(voucherToEdit.id, {
        date: voucherDate,
        amount: finalAmountBase,
        currency: currencyCode,
        currencySymbol: currSymbol,
        exchangeRate,
        paymentMethod,
        treasuryAccountCode: treasuryCode,
        accountCode: '2101',
        description: description.trim() || `سداد دفعة للمورد ${supp.name}`,
        chequeNumber: paymentMethod === 'cheque' ? chequeNumber : undefined,
        chequeBank: paymentMethod === 'cheque' ? chequeBank : undefined,
        chequeDueDate: paymentMethod === 'cheque' ? chequeDueDate : undefined,
        transferReference: paymentMethod === 'bank_transfer' ? transferReference : undefined
      });
      onClose();
    } else {
      const newVoucherData = {
        date: voucherDate,
        type: 'payment' as const,
        partyId: supp.id,
        partyName: supp.name,
        amount: finalAmountBase,
        currency: currencyCode,
        currencySymbol: currSymbol,
        exchangeRate,
        paymentMethod,
        treasuryAccountCode: treasuryCode,
        accountCode: '2101',
        description: description.trim() || `سداد دفعة للمورد ${supp.name} مقابل توريدات خامات`,
        chequeNumber: paymentMethod === 'cheque' ? chequeNumber : undefined,
        chequeBank: paymentMethod === 'cheque' ? chequeBank : undefined,
        chequeDueDate: paymentMethod === 'cheque' ? chequeDueDate : undefined,
        transferReference: paymentMethod === 'bank_transfer' ? transferReference : undefined
      };

      createPaymentVoucher(newVoucherData);

      if (autoPrint) {
        // Construct printable voucher object for instant preview
        setSelectedVoucherForPrint({
          id: 'vch-temp',
          voucherNumber: previewVoucherNumber,
          ...newVoucherData
        });
      }

      onClose();
    }
  };

  const quickSubmit=(print:boolean)=>{
   if(quickBusy.current)return;
   setQuickError('');
   if(!selectedSupplier||!voucherDate||!Number.isFinite(amount)||amount<=0||!Number.isFinite(exchangeRate)||exchangeRate<=0){setQuickError('اختر المورد وأدخل التاريخ والمبلغ وسعر الصرف الصحيح.');return;}
   if(paymentMethod==='cheque'&&(!chequeNumber.trim()||!chequeDueDate||!chequeBank.trim())){setQuickError('أكمل بيانات الشيك.');return;}
   const code=paymentMethod==='cash'?MAIN_CASH_TREASURY_CODE:treasuryCode;
   const treasury=treasuries.find(t=>t.accountCode===code&&t.status!=='inactive'&&(!t.currency||t.currency===currencyCode));
   if(!treasury||(paymentMethod!=='cash'&&(treasury.type==='cash_box'||treasury.accountCode===MAIN_CASH_TREASURY_CODE))){setQuickError('اختر صندوقًا صالحًا ومطابقًا للعملة.');return;}
   quickBusy.current=true;
   try{
    const voucher=createPaymentVoucher({date:voucherDate,type:'payment',partyId:selectedSupplier.id,partyName:selectedSupplier.name,amount,baseAmount:Number((amount*exchangeRate).toFixed(2)),currency:currencyCode,currencySymbol:currencies.find(c=>c.code===currencyCode)?.symbol||settings.currency,exchangeRate,paymentMethod,treasuryAccountCode:code,accountCode:'2101',description:description.trim()||'سداد دفعة للمورد '+selectedSupplier.name,chequeNumber:paymentMethod==='cheque'?chequeNumber:undefined,chequeBank:paymentMethod==='cheque'?chequeBank:undefined,chequeDueDate:paymentMethod==='cheque'?chequeDueDate:undefined,transferReference:paymentMethod==='bank_transfer'?transferReference:undefined});
    if(print)setSelectedVoucherForPrint(voucher);
    onClose();
   }catch(error){setQuickError(error instanceof Error?error.message:'تعذر تسجيل السند. تحقق من السجل قبل إعادة المحاولة.');}
   finally{quickBusy.current=false;}
  };
  if(quickTelegram)return <QuickVoucherFrame kind="payment" onClose={onClose} onSwitch={onSwitchVoucherType} footer={<><button type="button" className="qv-save" onClick={()=>quickSubmit(false)}>حفظ</button><button type="button" className="qv-pdf" onClick={()=>quickSubmit(true)}>حفظ ومعاينة PDF</button></>}>
   <Q label="التاريخ"><DateInput aria-label="تاريخ السند" value={voucherDate} onChange={e=>setVoucherDate(e.target.value)}/></Q>
   <Q label="العملة"><select aria-label="العملة" value={currencyCode} onChange={e=>{handleCurrencyChange(e.target.value);if(paymentMethod!=='cash')setTreasuryCode('')}}>{currencies.map(c=><option key={c.code} value={c.code}>{c.code}</option>)}</select></Q>
   <Q wide label="المورد"><AutocompleteCombobox items={suppliers.map(s=>({id:s.id,name:s.name,code:s.code}))} value={selectedSupplier?.name||''} selectedId={supplierId} onSelect={s=>handleSupplierChange(s.id)} entityType="supplier" placeholder="اسم المورد أو الكود"/></Q>
   <Q label="المبلغ"><input aria-label="المبلغ" type="number" inputMode="decimal" min=".01" step=".01" value={amount||''} placeholder="0.00" onChange={e=>setAmount(Number(e.target.value)||0)}/></Q>
   {currencyCode!==(settings.baseCurrencyCode||'ILS')&&<Q label="الصرف"><input aria-label="سعر الصرف" type="number" inputMode="decimal" min=".0001" step="any" value={exchangeRate} onChange={e=>setExchangeRate(Number(e.target.value))}/></Q>}
   <Q wide label="الدفع"><div className="qv-choice">{(['cash','bank_transfer','cheque'] as const).map((v,i)=><button key={v} type="button" aria-pressed={paymentMethod===v} onClick={()=>{setPaymentMethod(v);setTreasuryCode(v==='cash'?MAIN_CASH_TREASURY_CODE:'')}}>{['نقدي','بنكي','شيك'][i]}</button>)}</div></Q>
   {paymentMethod!=='cash'&&<Q wide label="الصندوق"><select aria-label="الصندوق" value={treasuryCode} onChange={e=>setTreasuryCode(e.target.value)}><option value="">اختر الصندوق</option>{treasuries.filter(t=>t.status!=='inactive'&&t.type!=='cash_box'&&t.accountCode!==MAIN_CASH_TREASURY_CODE&&(!t.currency||t.currency===currencyCode)).map(t=><option key={t.id} value={t.accountCode}>{t.name}</option>)}</select></Q>}
   {paymentMethod==='bank_transfer'&&<Q wide label="المرجع"><input aria-label="رقم الحوالة" value={transferReference} onChange={e=>setTransferReference(e.target.value)} placeholder="اختياري"/></Q>}
   {paymentMethod==='cheque'&&<><Q label="الشيك"><input aria-label="رقم الشيك" value={chequeNumber} onChange={e=>setChequeNumber(e.target.value)}/></Q><Q label="استحقاق"><DateInput aria-label="تاريخ الاستحقاق" value={chequeDueDate} onChange={e=>setChequeDueDate(e.target.value)}/></Q><Q wide label="البنك"><input aria-label="البنك" value={chequeBank} onChange={e=>setChequeBank(e.target.value)}/></Q></>}
   <Q wide label="البيان"><input aria-label="البيان" value={description} onChange={e=>setDescription(e.target.value)} placeholder="سداد دفعة للمورد"/></Q>
   <div className="qv-wide qv-summary">المبلغ: <b>{amount.toFixed(2)} {currencyCode}</b> · رصيد المورد: <b>{selectedSupplier?.balance.toFixed(2)??'—'} ₪</b>{paymentMethod==='cash'&&' · الصندوق الرئيسي'}</div>
   {quickError&&<div role="alert" className="qv-wide qv-error">{quickError}</div>}
  </QuickVoucherFrame>;
  return (
    <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 overflow-y-auto">
      <div className="bg-white rounded-xl max-w-2xl w-full p-5 shadow-2xl border border-slate-200 max-h-[92vh] overflow-y-auto my-auto text-right font-sans">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-4">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
              <Receipt className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-slate-900">
                {voucherToEdit ? 'تعديل سند صرف للمورد' : 'تحرير سند صرف جديد للمورد'}
              </h3>
              <p className="text-[10px] text-slate-400 font-light">
                سند صرف نقدية أو بنكي رسمي للمورد مع خيارات السداد المتعددة والطباعة
              </p>
            </div>
          </div>

          {onSwitchVoucherType&&<button type="button" onClick={onSwitchVoucherType} className="rounded bg-emerald-700 px-3 py-2 text-xs font-bold text-white shrink-0">سند قبض</button>}
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Voucher Sequential Serial Box */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-slate-400" />
              <div>
                <span className="text-xs font-bold text-slate-800 block">رقم سند الصرف التسلسلي (غير قابل للتكرار):</span>
                <span className="text-[9px] text-slate-400 font-light">ترميز نظامي خاص بسندات الصرف PAY مع ترقيم تلقائي متسلسل</span>
              </div>
            </div>

            <div className="font-mono text-sm font-black bg-white border border-rose-200 text-rose-800 px-3 py-1 rounded-md shadow-2xs">
              {previewVoucherNumber}
            </div>
          </div>

          {/* Supplier Selection & Balance Indicator */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="flex flex-col">
              <label className="block text-slate-700 font-bold mb-1">
                المورد المستلم <span className="text-rose-500">*</span>
              </label>
              <AutocompleteCombobox
                items={suppliers.map(s => ({
                  id: s.id,
                  name: s.name,
                  code: s.code,
                  badge: s.balance ? `رصيد: ${Math.abs(s.balance).toFixed(2)}` : undefined
                }))}
                selectedId={supplierId}
                value={selectedSupplier?.name || ''}
                entityType="supplier"
                placeholder="ابحث عن المورد..."
                onSelect={(opt) => handleSupplierChange(opt.id)}
                disabled={Boolean(voucherToEdit)}
                required={true}
                className="flex-1"
                inputClassName="p-2 font-bold"
              />
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">تاريخ تحرير السند:</label>
              <div className="relative">
                <DateInput required value={voucherDate} onChange={e => setVoucherDate(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-mono focus:bg-white focus:ring-2 focus:ring-rose-500"
                />
              </div>
            </div>
          </div>

          {/* Live Balance Notice for Selected Supplier */}
          {selectedSupplier && (
            <div className={`p-2.5 rounded-lg border text-xs flex items-center justify-between ${
              selectedSupplier.balance < 0
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : selectedSupplier.balance > 0
                ? 'bg-blue-50 border-blue-200 text-blue-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}>
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-slate-600" />
                <span>
                  كود المورد: <strong className="font-mono">{selectedSupplier.code}</strong> | هاتف: <span className="font-mono">{selectedSupplier.phone || '-'}</span>
                </span>
              </div>

              <div className="font-bold">
                {selectedSupplier.balance < 0 ? (
                  <span>مستحق للمورد حالياً: <span className="font-mono text-sm text-rose-700">{Math.abs(selectedSupplier.balance).toLocaleString('ar-SA', { minimumFractionDigits: 2 })} {settings.currency}</span></span>
                ) : selectedSupplier.balance > 0 ? (
                  <span>رصيد دائن لنا: <span className="font-mono text-sm text-blue-700">{selectedSupplier.balance.toLocaleString('ar-SA', { minimumFractionDigits: 2 })} {settings.currency}</span></span>
                ) : (
                  <span className="text-emerald-700">الحساب متسوي خالص (0.00 {settings.currency})</span>
                )}
              </div>
            </div>
          )}

          {/* Amount & Multi-Currency */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5 text-xs">
            <div className="flex items-center gap-1.5 text-slate-900 font-bold">
              <DollarSign className="w-4 h-4 text-rose-600" />
              <span>مبلغ سند الصرف والعملة:</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-slate-700 font-semibold mb-1 text-[11px]">
                  المبلغ المنصرف <span className="text-rose-500">*</span>:
                </label>
                <div className="relative">
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    value={amount || ''}
                    onChange={e => setAmount(parseFloat(e.target.value) || 0)}
                    placeholder="0.00"
                    className="w-full bg-white border border-slate-300 rounded-md p-2 text-sm font-mono font-black focus:ring-2 focus:ring-rose-500 pr-2 pl-8"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1 text-[11px]">العملة:</label>
                <select
                  value={currencyCode}
                  onChange={e => handleCurrencyChange(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-md p-2 text-xs font-bold focus:ring-2 focus:ring-rose-500"
                >
                  {currencies.map(c => (
                    <option key={c.code} value={c.code}>
                      {c.name} ({c.symbol})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1 text-[11px]">سعر الصرف مقابل الشيكل:</label>
                <input
                  type="number"
                  step="0.0001"
                  min="0.0001"
                  value={exchangeRate}
                  onChange={e => setExchangeRate(parseFloat(e.target.value) || 1.0)}
                  className="w-full bg-white border border-slate-300 rounded-md p-2 text-xs font-mono font-bold focus:ring-2 focus:ring-rose-500"
                />
              </div>
            </div>

            {currencyCode !== (settings.baseCurrencyCode || 'ILS') && (
              <div className="text-[11px] text-blue-700 bg-blue-50/70 p-1.5 rounded border border-blue-100 font-medium">
                المبلغ المعادل بالشيكل الأساسي: <strong className="font-mono">{(amount * exchangeRate).toFixed(2)} {settings.currency}</strong>
              </div>
            )}
          </div>

          {/* Payment Method Selection */}
          <div className="space-y-2 text-xs">
            <label className="block text-slate-700 font-bold mb-1">طريقة الصرف والدفع للمورد:</label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  setPaymentMethod('cash');
                  const cashTr = treasuries.find(t => t.type === 'cash_box') || treasuries[0];
                  setTreasuryCode(cashTr ? (cashTr.accountCode || cashTr.id) : '1101');
                }}
                className={`p-2.5 rounded-lg border text-center font-bold flex flex-col items-center gap-1 cursor-pointer transition-all ${
                  paymentMethod === 'cash'
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-900 ring-2 ring-emerald-500/20'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <DollarSign className="w-4 h-4 text-emerald-600" />
                <span>نقداً من الصندوق</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPaymentMethod('bank_transfer');
                  const bankTr = treasuries.find(t => t.type === 'bank_account' || t.type === 'bank_app' || t.accountCode === '1107' || t.accountCode === '1103') || treasuries.find(t => t.type !== 'cash_box') || treasuries[0];
                  setTreasuryCode(bankTr ? (bankTr.accountCode || bankTr.id) : '1102');
                }}
                className={`p-2.5 rounded-lg border text-center font-bold flex flex-col items-center gap-1 cursor-pointer transition-all ${
                  paymentMethod === 'bank_transfer'
                    ? 'border-blue-600 bg-blue-50 text-blue-900 ring-2 ring-blue-500/20'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Landmark className="w-4 h-4 text-blue-600" />
                <span>تحويل بنكي / إيداع</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPaymentMethod('cheque');
                  const bankTr = treasuries.find(t => t.type === 'bank_account' || t.type === 'bank_app' || t.accountCode === '1107' || t.accountCode === '1103') || treasuries.find(t => t.type !== 'cash_box') || treasuries[0];
                  setTreasuryCode(bankTr ? (bankTr.accountCode || bankTr.id) : '1102');
                }}
                className={`p-2.5 rounded-lg border text-center font-bold flex flex-col items-center gap-1 cursor-pointer transition-all ${
                  paymentMethod === 'cheque'
                    ? 'border-amber-600 bg-amber-50 text-amber-900 ring-2 ring-amber-500/20'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <CreditCard className="w-4 h-4 text-amber-600" />
                <span>شيك بنكي مؤجل/حالي</span>
              </button>
            </div>
          </div>

          {/* Treasury Account Selection */}
          <div className="text-xs">
            <label className="block text-slate-700 font-medium mb-1">الخزينة أو الحساب البنكي المسحوب منه:</label>
            <select
              value={treasuryCode}
              onChange={e => setTreasuryCode(e.target.value)}
              className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-semibold focus:bg-white focus:ring-2 focus:ring-rose-500"
            >
              {treasuries.map(t => (
                <option key={t.id} value={t.accountCode || t.id}>
                  {t.name} ({t.type === 'cash' || t.type === 'cash_box' ? 'صندوق نقدي' : 'حساب بنكي / تطبيق'}) - رصيد: {t.balance.toLocaleString('ar-SA', { minimumFractionDigits: 2 })} {settings.currency}
                </option>
              ))}
            </select>
          </div>

          {/* Specific Cheque Fields */}
          {paymentMethod === 'cheque' && (
            <div className="bg-amber-50/80 border border-amber-200 rounded-lg p-3 text-xs space-y-2.5">
              <span className="font-bold text-amber-900 block">بيانات الشيك الصادر للمورد:</span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1 text-[11px]">رقم الشيك:</label>
                  <input
                    type="text"
                    required
                    value={chequeNumber}
                    onChange={e => setChequeNumber(e.target.value)}
                    placeholder="مثال: 001248"
                    className="w-full bg-white border border-slate-300 rounded-md p-1.5 text-xs font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1 text-[11px]">البنك المسحوب عليه:</label>
                  <input
                    type="text"
                    value={chequeBank}
                    onChange={e => setChequeBank(e.target.value)}
                    placeholder="بنك فلسطين / البنك العربي"
                    className="w-full bg-white border border-slate-300 rounded-md p-1.5 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1 text-[11px]">تاريخ استحقاق الشيك:</label>
                  <DateInput required value={chequeDueDate} onChange={e => setChequeDueDate(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-md p-1.5 text-xs font-mono"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Specific Bank Transfer Field */}
          {paymentMethod === 'bank_transfer' && (
            <div className="text-xs">
              <label className="block text-slate-700 font-medium mb-1">رقم الحوالة / المرجع البنكي (اختياري للتوثيق):</label>
              <input
                type="text"
                value={transferReference}
                onChange={e => setTransferReference(e.target.value)}
                placeholder="رقم العملية البنكية أو رقم التحويل"
                className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-mono"
              />
            </div>
          )}

          {/* Description / Notes */}
          <div className="text-xs">
            <label className="block text-slate-700 font-medium mb-1">البيان والشرح المحاسبي للسند:</label>
            <textarea
              rows={2}
              required
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="وذلك عن سداد فواتير خامات أوراق / حبر، دفعة تحت الحساب..."
              className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs focus:bg-white focus:ring-2 focus:ring-rose-500"
            />
          </div>

          {/* Auto-print option */}
          {!voucherToEdit && (
            <div className="flex items-center gap-2 pt-1 text-xs">
              <input
                type="checkbox"
                id="autoPrint"
                checked={autoPrint}
                onChange={e => setAutoPrint(e.target.checked)}
                className="w-4 h-4 text-rose-600 rounded border-slate-300 focus:ring-rose-500 cursor-pointer"
              />
              <label htmlFor="autoPrint" className="text-slate-700 font-medium cursor-pointer flex items-center gap-1.5">
                <Printer className="w-3.5 h-3.5 text-slate-500" />
                <span>فتح شاشة المعاينة والطباعة مباشرة بمجرد حفظ السند</span>
              </label>
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-xs flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>{voucherToEdit ? 'حفظ تعديلات السند' : 'حفظ وإصدار سند الصرف'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
