import {displayVoucherNumber} from '../../utils/voucherNumbering';
import {isCashSupplier} from '../../utils/cashSupplier';
import {isCashCustomerParty} from '../../utils/partyUtils';
import {paymentVoucherRecipientOptions,recipientTargetTitle,type PaymentTarget} from '../../utils/paymentVoucherRecipients';
import {flexibleRecovery} from '../../utils/employeeAdvanceRecovery';
import {QuickVoucherField as Q,QuickVoucherFrame} from '../TelegramVoucherFields';
import {MAIN_CASH_TREASURY_CODE} from '../../utils/treasuryCodes';
import React, {useState,useEffect,useRef} from 'react';
import {DateInput} from '../../components/common/DateInput';
import {useAccounting} from '../../context/AccountingContext';
import type {Party,PaymentVoucher} from '../../types';
import {AutocompleteCombobox} from '../common/AutocompleteCombobox';
import {Receipt,X,Lock,DollarSign,Building2,CreditCard,Landmark,Check,Printer} from 'lucide-react';

interface PaymentVoucherModalProps {
  isOpen: boolean;
  onClose: () => void;
  voucherToEdit?: PaymentVoucher | null;
  defaultSupplier?: Party | null;
  defaultAmount?: number;
  onSwitchVoucherType?: () => void;
  quickTelegram?: boolean;
}

export const PaymentVoucherModal:React.FC<PaymentVoucherModalProps>=({
 isOpen,onClose,voucherToEdit,defaultSupplier,defaultAmount,onSwitchVoucherType,quickTelegram=false
})=>{
  const {
    parties,purchases,employees,expenses,treasuries,currencies,settings,vouchers,
    createSupplierPaymentAtomic,createCounterpartyPaymentAtomic,
    settleExpense,addEmployeeAdvance,setSelectedVoucherForPrint
  }=useAccounting();

  // A single recipient-aware form: switching type never switches to another modal
  // or accidentally carries a stale supplier/customer/employee identifier.
  const [paymentTarget,setPaymentTarget]=useState<PaymentTarget>('supplier');
  const [recipientId,setRecipientId]=useState('');
  const [purchaseId,setPurchaseId]=useState('');
  const [voucherDate,setVoucherDate]=useState(new Date().toISOString().slice(0,10));
  const [amount,setAmount]=useState(0);
  const [discount,setDiscount]=useState(0);
  const [saving,setSaving]=useState(false);
  const [currencyCode,setCurrencyCode]=useState(settings.baseCurrencyCode||'ILS');
  const [exchangeRate,setExchangeRate]=useState(1);
  const [paymentMethod,setPaymentMethod]=useState<'cash'|'bank_transfer'|'cheque'>('bank_transfer');
  const [treasuryCode,setTreasuryCode]=useState('');
  const [description,setDescription]=useState('');
  const [chequeNumber,setChequeNumber]=useState('');
  const [chequeBank,setChequeBank]=useState('بنك فلسطين');
  const [chequeDueDate,setChequeDueDate]=useState(new Date().toISOString().slice(0,10));
  const [transferReference,setTransferReference]=useState('');
  const [autoPrint,setAutoPrint]=useState(true);
  const [quickError,setQuickError]=useState('');
  const [previewVoucherNumber,setPreviewVoucherNumber]=useState('تلقائي عند الحفظ');
  const quickBusy=useRef(false);

  useEffect(()=>{
    if(!isOpen)return;
    setQuickError('');
    setPurchaseId('');
    if(voucherToEdit){
      setPaymentTarget(voucherToEdit.partyType==='customer'?'customer':'supplier');
      setRecipientId(voucherToEdit.partyId);
      setVoucherDate(voucherToEdit.date);
      setAmount(voucherToEdit.amount);
      setDiscount(voucherToEdit.discountAmount||0);
      setCurrencyCode(voucherToEdit.currency||settings.baseCurrencyCode||'ILS');
      setExchangeRate(voucherToEdit.exchangeRate||1);
      setPaymentMethod(voucherToEdit.paymentMethod==='cheque'?'cheque':
        voucherToEdit.paymentMethod==='cash'?'cash':'bank_transfer');
      setTreasuryCode(voucherToEdit.treasuryAccountCode||
        (voucherToEdit.paymentMethod==='cash'?MAIN_CASH_TREASURY_CODE:''));
      setDescription(voucherToEdit.description||'');
      setChequeNumber(voucherToEdit.chequeNumber||'');
      setChequeBank(voucherToEdit.chequeBank||'بنك فلسطين');
      setChequeDueDate(voucherToEdit.chequeDueDate||new Date().toISOString().slice(0,10));
      setTransferReference(voucherToEdit.transferReference||'');
      setPreviewVoucherNumber(displayVoucherNumber(voucherToEdit,vouchers));
    }else{
      setPaymentTarget('supplier');
      // Do not silently select the first vendor in the user's directory.
      const initial=defaultSupplier&&!isCashSupplier(defaultSupplier)?defaultSupplier:null;
      setRecipientId(initial?.id||'');
      setVoucherDate(new Date().toISOString().slice(0,10));
      setAmount(defaultAmount!==undefined?defaultAmount:
        initial&&initial.balance<0?Math.abs(initial.balance):0);
      setDiscount(0);
      setCurrencyCode(settings.baseCurrencyCode||'ILS');
      setExchangeRate(1);
      setPaymentMethod(quickTelegram?'cash':'bank_transfer');
      setTreasuryCode(quickTelegram?MAIN_CASH_TREASURY_CODE:'');
      setDescription(initial?'سداد دفعة للمورد '+initial.name:'');
      setChequeNumber('');
      setChequeBank('بنك فلسطين');
      setChequeDueDate(new Date().toISOString().slice(0,10));
      setTransferReference('');
      setPreviewVoucherNumber('تلقائي عند الحفظ');
    }
  // Initialize only on opening or on a different document, not on every sync event.
  },[isOpen,voucherToEdit?.id,defaultSupplier?.id,defaultAmount,quickTelegram]);

  const options=paymentVoucherRecipientOptions(paymentTarget,parties,employees,expenses);
  const selectedOption=options.find(item=>item.id===recipientId);
  const selectedSupplier=paymentTarget==='supplier'
    ?parties.find(s=>s.id===recipientId&&(s.type==='supplier'||s.type==='both')):undefined;
  const selectedCustomer=paymentTarget==='customer'
    ?parties.find(s=>s.id===recipientId&&(s.type==='customer'||s.type==='both')):undefined;
  const selectedEmployee=paymentTarget==='employee'
    ?employees.find(e=>e.id===recipientId):undefined;
  const selectedExpense=paymentTarget==='expense'
    ?expenses.find(e=>e.id===recipientId&&e.expensePostingVersion===1&&e.status!=='reversed'&&Number(e.remainingAmount)>0):undefined;
  const selectedParty=selectedSupplier||selectedCustomer;
  const linkedOptions=paymentTarget==='supplier' ? purchases.filter(p=>
    (p.counterpartyType||'supplier')==='supplier'&&(p.counterpartyId||p.supplierId)===recipientId&&
    p.currency&&p.currency!=='ILS'&&p.totalAmount-p.paidAmount>.005) : [];
  const linkedPurchase=linkedOptions.find(p=>p.id===purchaseId);
  const recipientLabel=recipientTargetTitle(paymentTarget);
  const recipientEntityType=paymentTarget==='expense'?'party':paymentTarget;
  const hasOfficialPaymentVoucher=paymentTarget==='supplier'||paymentTarget==='customer';
  const supportsCheque=paymentTarget==='supplier';
  const eligibleTreasuries=treasuries.filter(t=>t.status==='active'&&
    (paymentMethod==='cash'
      ?t.accountCode===MAIN_CASH_TREASURY_CODE&&t.type==='cash_box'
      :t.type!=='cash_box'&&t.accountCode!==MAIN_CASH_TREASURY_CODE&&(!t.currency||t.currency===currencyCode)));

  const changePaymentTarget=(next:PaymentTarget)=>{
    if(saving||voucherToEdit)return;
    setPaymentTarget(next);
    setRecipientId('');
    setPurchaseId('');
    setAmount(0);
    setDiscount(0);
    setCurrencyCode('ILS');
    setExchangeRate(1);
    setPaymentMethod(next==='supplier'&&!quickTelegram?'bank_transfer':'cash');
    setTreasuryCode(next==='supplier'&&!quickTelegram?'':MAIN_CASH_TREASURY_CODE);
    setDescription('');
    setChequeNumber('');
    setTransferReference('');
    setQuickError('');
  };
  const handleRecipientChange=(id:string)=>{
    const option=options.find(o=>o.id===id);
    if(option?.disabled){setQuickError(option.subText||'الحساب محمي؛ لا يمكن صرف سند عليه.');return;}
    setRecipientId(id);
    setPurchaseId('');
    setAmount(0);
    setDiscount(0);
    setQuickError('');
    if(paymentTarget==='supplier'){
      const supplier=parties.find(s=>s.id===id);
      setCurrencyCode(settings.baseCurrencyCode||'ILS');
      setExchangeRate(1);
      if(supplier){
        if(!quickTelegram&&supplier.balance<0)setAmount(Math.abs(supplier.balance));
        setDescription('سداد دفعة للمورد '+supplier.name);
      }else setDescription('');
    }else if(paymentTarget==='customer'){
      const customer=parties.find(s=>s.id===id);
      setCurrencyCode('ILS');
      setExchangeRate(1);
      setDescription(customer?'صرف للعميل '+customer.name:'');
    }else if(paymentTarget==='employee'){
      const employee=employees.find(e=>e.id===id);
      setCurrencyCode('ILS');
      setExchangeRate(1);
      setDescription(employee?'سلفة موظف '+employee.name:'');
    }else{
      const expense=expenses.find(e=>e.id===id&&e.expensePostingVersion===1);
      const currency=expense?.currency||'ILS';
      setCurrencyCode(currency);
      setExchangeRate(currency==='ILS'?1:
        currencies.find(c=>c.code===currency)?.rateAgainstBase||expense?.exchangeRate||0);
      setAmount(expense?.remainingAmount||0);
      setDescription('');
    }
    if(paymentMethod!=='cash')setTreasuryCode('');
  };
  const choosePurchase=(id:string)=>{
    setPurchaseId(id);
    const purchase=linkedOptions.find(p=>p.id===id);
    if(purchase){
      setCurrencyCode(purchase.currency||'ILS');
      setExchangeRate(currencies.find(c=>c.code===purchase.currency)?.rateAgainstBase||purchase.exchangeRate||0);
      setAmount(Number((purchase.totalAmount-purchase.paidAmount).toFixed(2)));
      setDiscount(0);
      if(paymentMethod!=='cash')setTreasuryCode('');
    }
  };
  const purchasePicker=<select value={purchaseId} disabled={!!voucherToEdit||saving}
    onChange={e=>choosePurchase(e.target.value)} className="w-full border rounded p-2">
    <option value="">دفعة عامة على الحساب</option>
    {linkedOptions.map(p=><option key={p.id} value={p.id}>{p.invoiceNumber} - {(p.totalAmount-p.paidAmount).toFixed(2)} {p.currency}</option>)}
  </select>;
  const handleCurrencyChange=(code:string)=>{
    if(paymentTarget!=='supplier'||linkedPurchase)return;
    setCurrencyCode(code);
    setExchangeRate(currencies.find(c=>c.code===code)?.rateAgainstBase||1);
    if(paymentMethod!=='cash')setTreasuryCode('');
  };
  const changeMethod=(method:'cash'|'bank_transfer'|'cheque')=>{
    if(method==='cheque'&&!supportsCheque)return;
    setPaymentMethod(method);
    setTreasuryCode(method==='cash'?MAIN_CASH_TREASURY_CODE:'');
  };

  const quickSubmit=async(print:boolean)=>{
    if(quickBusy.current)return;
    setQuickError('');
    if(voucherToEdit){setQuickError('تعديل سند الصرف المعتمد يتطلب تسوية محاسبية موثقة.');return;}
    if(!recipientId||!selectedOption||selectedOption.disabled||
       !voucherDate||!Number.isFinite(amount)||amount<=0||
       !Number.isFinite(exchangeRate)||exchangeRate<=0){
      setQuickError('اختر مستفيدًا مسجلاً وأدخل التاريخ والمبلغ وسعر الصرف الصحيح.');return;
    }
    if(paymentTarget==='supplier'&&(!selectedSupplier||isCashSupplier(selectedSupplier)||
       !Number.isFinite(discount)||discount<0)){
      setQuickError('المورد النقدي مخصص للشراء النقدي. اختر موردًا مسجلاً أو فرعيًا لسداد الذمة.');return;
    }
    if(paymentTarget==='customer'&&(!selectedCustomer||isCashCustomerParty(selectedCustomer))){
      setQuickError('اختر عميلًا مسجلاً غير الزبون النقدي.');return;
    }
    if(paymentTarget==='employee'&&(!selectedEmployee||selectedEmployee.status==='terminated')){
      setQuickError('اختر موظفًا قائمًا لصرف السلفة.');return;
    }
    if(paymentTarget==='expense'&&(!selectedExpense||amount>Number(selectedExpense.remainingAmount)+.005)){
      setQuickError('اختر مصروفًا مستحقًا ولا تتجاوز المبلغ المتبقي.');return;
    }
    if(paymentMethod==='cheque'&&
      (!supportsCheque||!chequeNumber.trim()||!chequeDueDate||!chequeBank.trim())){
      setQuickError('أكمل بيانات الشيك.');return;
    }
    if(paymentTarget==='supplier'&&purchaseId&&
      (!linkedPurchase||currencyCode!==linkedPurchase.currency||
       amount>linkedPurchase.totalAmount-linkedPurchase.paidAmount+.005||discount!==0)){
      setQuickError('PAYMENT_LINKED_PURCHASE_INVALID');return;
    }
    if((paymentTarget==='customer'||paymentTarget==='employee')&&
       (currencyCode!=='ILS'||exchangeRate!==1||discount!==0)){
      setQuickError('هذا المسار يقبل الشيكل فقط دون خصم تسوية.');return;
    }
    const code=paymentMethod==='cash'?MAIN_CASH_TREASURY_CODE:treasuryCode;
    const treasury=eligibleTreasuries.find(t=>t.accountCode===code);
    if(!treasury){setQuickError('اختر صندوقًا صالحًا ومطابقًا للعملة وطريقة الدفع.');return;}
    quickBusy.current=true;setSaving(true);
    try{
      if(paymentTarget==='supplier'&&selectedSupplier){
        const voucher=await createSupplierPaymentAtomic({
          date:voucherDate,type:'payment',partyType:'supplier',
          partyId:selectedSupplier.id,partyName:selectedSupplier.name,
          ...(linkedPurchase?{relatedDocId:linkedPurchase.id,relatedDocType:'purchase_settlement'}:{}),
          fxLinkedPaymentVersion:1,
          amount,baseAmount:Number((amount*exchangeRate).toFixed(2)),
          discountAmount:discount,baseDiscountAmount:Number((discount*exchangeRate).toFixed(2)),
          currency:currencyCode,currencySymbol:currencies.find(c=>c.code===currencyCode)?.symbol||settings.currency,
          exchangeRate,paymentMethod,treasuryAccountCode:code,accountCode:'2101',
          description:description.trim()||'سداد دفعة للمورد '+selectedSupplier.name,
          chequeNumber:paymentMethod==='cheque'?chequeNumber:undefined,
          chequeBank:paymentMethod==='cheque'?chequeBank:undefined,
          chequeDueDate:paymentMethod==='cheque'?chequeDueDate:undefined,
          transferReference:paymentMethod==='bank_transfer'?transferReference:undefined
        });
        if(print)setSelectedVoucherForPrint(voucher);
      }else if(paymentTarget==='customer'&&selectedCustomer){
        const voucher=await createCounterpartyPaymentAtomic({
          date:voucherDate,type:'payment',partyType:'customer',
          partyId:selectedCustomer.id,partyName:selectedCustomer.name,
          amount,baseAmount:amount,discountAmount:0,baseDiscountAmount:0,
          currency:'ILS',currencySymbol:settings.currency,exchangeRate:1,
          paymentMethod,treasuryAccountCode:code,accountCode:'1201',
          description:description.trim()||'صرف للعميل '+selectedCustomer.name,
          chequeNumber:paymentMethod==='cheque'?chequeNumber:undefined,
          chequeBank:paymentMethod==='cheque'?chequeBank:undefined,
          chequeDueDate:paymentMethod==='cheque'?chequeDueDate:undefined,
          transferReference:paymentMethod==='bank_transfer'?transferReference:undefined
        });
        if(print)setSelectedVoucherForPrint(voucher);
      }else if(paymentTarget==='employee'&&selectedEmployee){
        await addEmployeeAdvance(selectedEmployee.id,amount,voucherDate,code,
          description.trim()||'سلفة موظف',true,flexibleRecovery(voucherDate));
      }else if(paymentTarget==='expense'&&selectedExpense){
        await settleExpense(selectedExpense.id,{
          amount,method:paymentMethod==='cash'?'cash':'bank_transfer',
          treasuryCode:code,actualRate:exchangeRate,notes:description.trim()
        },voucherDate);
      }else throw Error('الطرف المختار غير متاح للحفظ.');
      onClose();
    }catch(error){
      setQuickError(error instanceof Error?error.message:'تعذر تسجيل السند؛ تحقق من سجل المزامنة قبل إعادة المحاولة.');
    }finally{quickBusy.current=false;setSaving(false);}
  };
  const targetPicker=<select aria-label="نوع المستفيد" value={paymentTarget}
    disabled={saving||!!voucherToEdit}
    onChange={e=>changePaymentTarget(e.target.value as PaymentTarget)}
    className="border rounded px-2 h-8 text-xs">
    <option value="supplier">مورد</option>
    <option value="customer">عميل</option>
    <option value="employee">موظف</option>
    <option value="expense">مصروفات</option>
  </select>;
  const recipientOptions=<AutocompleteCombobox
    key={paymentTarget} items={options}
    selectedId={recipientId} entityType={recipientEntityType}
    onChangeText={text=>{
      if(recipientId&&text.trim()!==selectedOption?.name){
        setRecipientId('');
        setPurchaseId('');
      }
    }}
    onSelect={item=>handleRecipientChange(item.id)}
    allowQuickAdd={false} showAllOnOpen
    disabled={!!voucherToEdit||saving}
    required placeholder={'ابحث عن '+recipientLabel+' بالاسم أو الرقم'}
    className="flex-1" inputClassName="p-2 font-bold" />;
  const handleSubmit=(e:React.FormEvent)=>{
    e.preventDefault();
    void quickSubmit(hasOfficialPaymentVoucher&&autoPrint);
  };
  // The parent may keep this component mounted even when the voucher is closed.
  // Without this guard its full-screen backdrop blocks every other control.
  if(!isOpen)return null;
  if(quickTelegram)return <QuickVoucherFrame kind="payment" onClose={onClose} onSwitch={onSwitchVoucherType} footer={<><button type="button" className="qv-save" disabled={saving} onClick={()=>quickSubmit(false)}>حفظ</button>{hasOfficialPaymentVoucher&&<button type="button" className="qv-pdf" disabled={saving} onClick={()=>quickSubmit(true)}>حفظ ومعاينة PDF</button>}</>}>
   {!voucherToEdit&&<Q wide label="نوع المستفيد">{targetPicker}</Q>}
   <Q label="التاريخ"><DateInput aria-label="تاريخ السند" value={voucherDate} onChange={e=>setVoucherDate(e.target.value)}/></Q>
   <Q label="العملة"><select aria-label="العملة" value={currencyCode} disabled={paymentTarget!=='supplier'||!!linkedPurchase} onChange={e=>handleCurrencyChange(e.target.value)}>{currencies.map(c=><option key={c.code} value={c.code}>{c.code}</option>)}</select></Q>
   <Q wide label={recipientLabel}>{recipientOptions}</Q>
   {!!linkedOptions.length&&<Q wide label="فاتورة الشراء">{purchasePicker}</Q>}
   <Q label="المبلغ"><input aria-label="المبلغ" type="number" inputMode="decimal" min=".01" step=".01" value={amount||''} placeholder="0.00" onChange={e=>setAmount(Number(e.target.value)||0)}/></Q>
   {paymentTarget==='supplier'&&<Q label="خصم التسوية"><input aria-label="خصم التسوية" type="number" min="0" step=".01" value={discount} disabled={!!linkedPurchase} onChange={e=>setDiscount(Number(e.target.value))}/></Q>}
   {currencyCode!==(settings.baseCurrencyCode||'ILS')&&<Q label="الصرف"><input aria-label="سعر الصرف" type="number" inputMode="decimal" min=".0001" step="any" value={exchangeRate} onChange={e=>setExchangeRate(Number(e.target.value))}/></Q>}
   <Q wide label="طريقة الصرف"><div className="qv-choice">{(supportsCheque?(['cash','bank_transfer','cheque'] as const):(['cash','bank_transfer'] as const)).map((v,i)=><button key={v} type="button" aria-pressed={paymentMethod===v} onClick={()=>changeMethod(v)}>{['نقدي','بنكي','شيك'][i]}</button>)}</div></Q>
   {paymentMethod!=='cash'&&<Q wide label="الصندوق"><select aria-label="الصندوق" value={treasuryCode} onChange={e=>setTreasuryCode(e.target.value)}><option value="">اختر الصندوق</option>{eligibleTreasuries.map(t=><option key={t.id} value={t.accountCode}>{t.name}</option>)}</select></Q>}
   {paymentMethod==='bank_transfer'&&<Q wide label="المرجع"><input aria-label="رقم الحوالة" value={transferReference} onChange={e=>setTransferReference(e.target.value)} placeholder="اختياري"/></Q>}
   {supportsCheque&&paymentMethod==='cheque'&&<><Q label="الشيك"><input aria-label="رقم الشيك" value={chequeNumber} onChange={e=>setChequeNumber(e.target.value)}/></Q><Q label="استحقاق"><DateInput aria-label="تاريخ الاستحقاق" value={chequeDueDate} onChange={e=>setChequeDueDate(e.target.value)}/></Q><Q wide label="البنك"><input aria-label="البنك" value={chequeBank} onChange={e=>setChequeBank(e.target.value)}/></Q></>}
   <Q wide label="البيان"><input aria-label="البيان" value={description} onChange={e=>setDescription(e.target.value)} placeholder={paymentTarget==='supplier'?'سداد دفعة للمورد':paymentTarget==='customer'?'صرف للعميل':paymentTarget==='employee'?'بيان السلفة':'سداد المصروف'}/></Q>
   <div className="qv-wide qv-summary">المستفيد: <b>{selectedOption?.name||'لم يتم الاختيار'}</b> · المبلغ: <b>{amount.toFixed(2)} {currencyCode}</b>{paymentTarget==='supplier'&&<> · خصم: <b>{discount.toFixed(2)}</b> · تسوية: <b>{(amount+discount).toFixed(2)}</b></>}{selectedParty&&<> · رصيد الطرف: <b>{selectedParty.balance.toFixed(2)} ₪</b></>}{paymentMethod==='cash'&&' · الصندوق الرئيسي'}</div>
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
                {voucherToEdit ? 'عرض سند الصرف المعتمد' : paymentTarget==='supplier'?'تحرير سند صرف جديد للمورد':paymentTarget==='customer'?'تحرير سند صرف جديد للعميل':paymentTarget==='employee'?'صرف سلفة موظف':'سداد مصروف مستحق'}
              </h3>
              <p className="text-[10px] text-slate-400 font-light">
                {hasOfficialPaymentVoucher?'سند صرف رسمي برقم PAY مع خيارات الصندوق والطباعة':'نفس الشاشة، مع الترحيل المحاسبي من مسار السلف أو المصروفات المعتمد'}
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
          {!voucherToEdit&&<label className="flex items-center gap-2 text-xs font-bold">نوع المستفيد {targetPicker}</label>}
          {/* Voucher Sequential Serial Box */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-slate-400" />
              <div>
                <span className="text-xs font-bold text-slate-800 block">{hasOfficialPaymentVoucher?'رقم سند الصرف التسلسلي (غير قابل للتكرار):':'المرجع المحاسبي الآلي:'}</span>
                <span className="text-[9px] text-slate-400 font-light">{hasOfficialPaymentVoucher?'ترميز PAY يصدر بعد تأكيد الحفظ على الخادم':'حفظ المسار المعتمد دون اختلاق سند PAY أو قيد مكرر'}</span>
              </div>
            </div>

            <div className="font-mono text-sm font-black bg-white border border-rose-200 text-rose-800 px-3 py-1 rounded-md shadow-2xs">
              {hasOfficialPaymentVoucher?previewVoucherNumber:paymentTarget==='employee'?'سلفة موظف':'سداد مستحق'}
            </div>
          </div>

          {/* Supplier Selection & Balance Indicator */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="flex flex-col">
              <label className="block text-slate-700 font-bold mb-1">
                {recipientLabel} <span className="text-rose-500">*</span>
              </label>
              {recipientOptions}
              <span className="text-[10px] text-slate-500 mt-1">
                {paymentTarget==='supplier'
                  ? 'الموردون المسجلون: '+options.length+' (المورد النقدي ظاهر للاطلاع فقط؛ لا سند ذمة عليه)'
                  : paymentTarget==='customer'
                  ? 'العملاء المسجلون: '+options.length
                  : paymentTarget==='employee'
                  ? 'الموظفون المسجلون: '+options.length
                  : 'المصروفات المستحقة: '+options.length}
              </span>
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">تاريخ الصرف:</label>
              <div className="relative">
                <DateInput required value={voucherDate} onChange={e => setVoucherDate(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-mono focus:bg-white focus:ring-2 focus:ring-rose-500"
                />
              </div>
            </div>
          </div>

          {!!linkedOptions.length&&<label className="block text-xs font-bold">ربط السداد بفاتورة شراء أجنبية{purchasePicker}</label>}
          {/* Live Balance Notice for Selected Supplier */}
          {selectedParty && (
            <div className={`p-2.5 rounded-lg border text-xs flex items-center justify-between ${
              selectedParty.balance < 0
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : selectedParty.balance > 0
                ? 'bg-blue-50 border-blue-200 text-blue-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}>
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-slate-600" />
                <span>
                  كود الطرف: <strong className="font-mono">{selectedParty.code}</strong> | هاتف: <span className="font-mono">{selectedParty.phone || '-'}</span>
                </span>
              </div>

              <div className="font-bold">
                {selectedParty.balance < 0 ? (
                  <span>مستحق للطرف حالياً: <span className="font-mono text-sm text-rose-700">{Math.abs(selectedParty.balance).toLocaleString('ar-SA', { minimumFractionDigits: 2 })} {settings.currency}</span></span>
                ) : selectedParty.balance > 0 ? (
                  <span>رصيد دائن لنا: <span className="font-mono text-sm text-blue-700">{selectedParty.balance.toLocaleString('ar-SA', { minimumFractionDigits: 2 })} {settings.currency}</span></span>
                ) : (
                  <span className="text-emerald-700">الحساب متسوي خالص (0.00 {settings.currency})</span>
                )}
              </div>
            </div>
          )}

          {paymentTarget==='employee'&&<div className="rounded border border-blue-200 bg-blue-50 p-2 text-xs text-blue-900">هذا الصرف سلفة موظف قابلة للاسترداد، وليس راتبًا. الرواتب تُصرف من كشوف الرواتب المعتمدة.</div>}
          {paymentTarget==='expense'&&selectedExpense&&<div className="rounded border border-blue-200 bg-blue-50 p-2 text-xs text-blue-900">المتبقي من المصروف: {Number(selectedExpense.remainingAmount||0).toFixed(2)} {selectedExpense.currency||'ILS'} — سعر الترحيل التاريخي: {selectedExpense.exchangeRate||1}</div>}
          {/* Amount & Multi-Currency */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5 text-xs">
            <div className="flex items-center gap-1.5 text-slate-900 font-bold">
              <DollarSign className="w-4 h-4 text-rose-600" />
              <span>{hasOfficialPaymentVoucher?'مبلغ سند الصرف والعملة:':'مبلغ الصرف والعملة:'}</span>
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
                  disabled={paymentTarget!=='supplier'||!!linkedPurchase}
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
                  disabled={paymentTarget==='customer'||paymentTarget==='employee'}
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

{paymentTarget==='supplier'&&<div className="grid grid-cols-2 gap-2 text-xs"><label>خصم تسوية المورد (غير مرتبط بصنف)<input type="number" min="0" step=".01" value={discount} disabled={!!linkedPurchase} onChange={e=>setDiscount(Number(e.target.value))} className="w-full rounded border p-2"/></label><div>إجمالي تخفيض الذمة: <b>{(linkedPurchase?amount*(linkedPurchase.exchangeRate||1):(amount+discount)*exchangeRate).toFixed(2)} ₪</b></div></div>}
          {quickError&&<div role="alert" className="text-red-700 text-xs">{quickError}</div>}
          {/* Payment Method Selection */}
          <div className="space-y-2 text-xs">
            <label className="block text-slate-700 font-bold mb-1">طريقة صرف المبلغ:</label>
            <div className={supportsCheque?'grid grid-cols-3 gap-2':'grid grid-cols-2 gap-2'}>
              <button
                type="button"
                onClick={() => changeMethod('cash')}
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
                onClick={() => changeMethod('bank_transfer')}
                className={`p-2.5 rounded-lg border text-center font-bold flex flex-col items-center gap-1 cursor-pointer transition-all ${
                  paymentMethod === 'bank_transfer'
                    ? 'border-blue-600 bg-blue-50 text-blue-900 ring-2 ring-blue-500/20'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Landmark className="w-4 h-4 text-blue-600" />
                <span>تحويل بنكي / إيداع</span>
              </button>

              {supportsCheque&&<button
                type="button"
                onClick={() => changeMethod('cheque')}
                className={`p-2.5 rounded-lg border text-center font-bold flex flex-col items-center gap-1 cursor-pointer transition-all ${
                  paymentMethod === 'cheque'
                    ? 'border-amber-600 bg-amber-50 text-amber-900 ring-2 ring-amber-500/20'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <CreditCard className="w-4 h-4 text-amber-600" />
                <span>شيك بنكي مؤجل/حالي</span>
              </button>}
            </div>
          </div>

          {/* Treasury Account Selection */}
          <div className="text-xs">
            <label className="block text-slate-700 font-medium mb-1">الخزينة أو الحساب البنكي المسحوب منه:</label>
            <select
              value={paymentMethod==='cash'?MAIN_CASH_TREASURY_CODE:treasuryCode}
              disabled={paymentMethod==='cash'||saving}
              onChange={e => setTreasuryCode(e.target.value)}
              className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-semibold focus:bg-white focus:ring-2 focus:ring-rose-500"
            >
              {paymentMethod!=='cash'&&<option value="">اختر الحساب البنكي أو المحفظة</option>}
              {eligibleTreasuries.map(t => (
                <option key={t.id} value={t.accountCode}>
                  {t.name} ({t.type === 'cash' || t.type === 'cash_box' ? 'صندوق نقدي' : 'حساب بنكي / تطبيق'}) - رصيد: {t.balance.toLocaleString('ar-SA', { minimumFractionDigits: 2 })} {settings.currency}
                </option>
              ))}
            </select>
          </div>

          {/* Specific Cheque Fields */}
          {paymentMethod === 'cheque' && (
            <div className="bg-amber-50/80 border border-amber-200 rounded-lg p-3 text-xs space-y-2.5">
              <span className="font-bold text-amber-900 block">بيانات الشيك الصادر:</span>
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
            <label className="block text-slate-700 font-medium mb-1">البيان والشرح المحاسبي:</label>
            <textarea
              rows={2}
              required={hasOfficialPaymentVoucher}
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder={paymentTarget==='employee'?'بيان السلفة':paymentTarget==='expense'?'ملاحظات سداد المصروف':'سبب صرف المبلغ أو سداد الحساب...'}
              className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs focus:bg-white focus:ring-2 focus:ring-rose-500"
            />
          </div>

          {/* Auto-print option */}
          {!voucherToEdit&&hasOfficialPaymentVoucher && (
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
              type="submit" disabled={saving}
              className="px-5 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-xs flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>{voucherToEdit?'التعديل يتطلب تسوية موثقة':paymentTarget==='employee'?'حفظ وصرف السلفة':paymentTarget==='expense'?'سداد المصروف':'حفظ وإصدار سند الصرف'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
