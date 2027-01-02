import {supportsStandaloneVoucherAmendment,voucherAmendmentUiEnabled} from '../../sync-next/voucherAmendmentIntent';
import {canEditVoucherAdministration} from '../../utils/voucherAdministration';
import {isValidVoucherDate,INVALID_VOUCHER_DATE_MESSAGE} from '../../utils/voucherDate';
import {displayVoucherNumber} from '../../utils/voucherNumbering';
import {isCashSupplier} from '../../utils/cashSupplier';
import {isCashCustomerParty} from '../../utils/partyUtils';
import {subCustomerParentId} from '../../utils/subCustomerIdentity';
import {queuePostedVoucherOutput,type VoucherOutputAction} from '../../utils/voucherOutputAfterSave';
import {paymentVoucherRecipientOptions,paymentVoucherSubPartyOptions,recipientTargetTitle,type PaymentTarget} from '../../utils/paymentVoucherRecipients';
import {flexibleRecovery} from '../../utils/employeeAdvanceRecovery';
import {QuickVoucherField as Q,QuickVoucherFrame} from '../TelegramVoucherFields';
import {MAIN_CASH_TREASURY_CODE} from '../../utils/treasuryCodes';
import React, {useState,useEffect,useRef} from 'react';
import {DateInput} from '../../components/common/DateInput';
import {useAccounting} from '../../context/AccountingContext';
import type {Party,PaymentVoucher} from '../../types';
import {AutocompleteCombobox} from '../common/AutocompleteCombobox';
import {Receipt,X} from 'lucide-react';
const field='block text-[11px] text-slate-600 font-semibold mb-1';
const box='bg-white border border-slate-300 rounded-md px-2.5 py-2 w-full text-xs text-slate-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-200';

interface PaymentVoucherModalProps {
  isOpen: boolean;
  onClose: () => void;
  voucherToEdit?: PaymentVoucher | null;
  defaultSupplier?: Party | null;
  /** Customer-directory launch; the existing supplier shortcut still uses defaultSupplier. */
  defaultRecipient?: Party | null;
  defaultTargetType?: 'customer'|'supplier';
  /** Display a warning when a POS sub-customer cannot be preselected safely. */
  initialNotice?:string;
  defaultAmount?: number;
  onSwitchVoucherType?: () => void;
  quickTelegram?: boolean;
}

export const PaymentVoucherModal:React.FC<PaymentVoucherModalProps>=({
 isOpen,onClose,voucherToEdit,defaultSupplier,defaultRecipient,defaultTargetType,initialNotice,defaultAmount,onSwitchVoucherType,quickTelegram=false
})=>{
  const {
    parties,purchases,employees,expenses,treasuries,currencies,settings,vouchers,
    queueSettlementVoucher,createSupplierPaymentAtomic,createCounterpartyPaymentAtomic,
    settleExpense,addEmployeeAdvance,setSelectedVoucherForPrint,setActiveTab,reviseVoucherTreasury,amendVoucherAdministration,queueVoucherAmendment
  }=useAccounting();

  // A single recipient-aware form: switching type never switches to another modal
  // or accidentally carries a stale supplier/customer/employee identifier.
  const [paymentTarget,setPaymentTarget]=useState<PaymentTarget>('supplier');
  const [recipientId,setRecipientId]=useState('');
  const [subPartyId,setSubPartyId]=useState('');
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
  const [paymentNote,setPaymentNote]=useState('');
  const [receiptNumber,setReceiptNumber]=useState('');
  const [chequeNumber,setChequeNumber]=useState('');
  const [chequeBank,setChequeBank]=useState('بنك فلسطين');
  const [chequeDueDate,setChequeDueDate]=useState(new Date().toISOString().slice(0,10));
  const [chequeClearedConfirmed,setChequeClearedConfirmed]=useState(false);
  const [transferReference,setTransferReference]=useState('');
  const [quickError,setQuickError]=useState('');
  const [previewVoucherNumber,setPreviewVoucherNumber]=useState('تلقائي عند الحفظ');
  const quickBusy=useRef(false);

  useEffect(()=>{
    if(!isOpen)return;
    setQuickError(initialNotice||'');
    setPurchaseId(voucherToEdit?.relatedDocType==='purchase_settlement'?(voucherToEdit.relatedDocId||''):'');
    setSubPartyId('');
    if(voucherToEdit){
      setPaymentTarget(voucherToEdit.partyType==='customer'?'customer':'supplier');
      const current=parties.find(p=>p.id===voucherToEdit.partyId);
      const parent=current?.isSubCustomer?parties.find(p=>p.id===subCustomerParentId(current)):undefined;
      setRecipientId(parent?.id||voucherToEdit.partyId);
      setSubPartyId(parent?.id?current?.id||'':'');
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
      setPaymentNote(voucherToEdit.paymentNotes||'');
      setReceiptNumber(voucherToEdit.receiptNumber||voucherToEdit.transferReference||'');
      setChequeNumber(voucherToEdit.chequeNumber||'');
      setChequeBank(voucherToEdit.chequeBank||'بنك فلسطين');
      setChequeDueDate(voucherToEdit.chequeDueDate||new Date().toISOString().slice(0,10));
      setChequeClearedConfirmed(false);
      setTransferReference(voucherToEdit.transferReference||'');
      setPreviewVoucherNumber(displayVoucherNumber(voucherToEdit,vouchers));
    }else{
      const desiredTarget=defaultTargetType||(defaultRecipient?'customer':'supplier');
      setPaymentTarget(desiredTarget);
      // Only preselect the exact requested recipient from the official directory.
      const proposed=defaultRecipient||defaultSupplier;
      const initial=proposed&&(
        desiredTarget==='customer'?['customer','both'].includes(proposed.type):
        ['supplier','both'].includes(proposed.type))?proposed:null;
      const initialParent=initial?.isSubCustomer?parties.find(p=>p.id===subCustomerParentId(initial)):undefined;
      setRecipientId(initialParent?.id||initial?.id||'');
      setSubPartyId(desiredTarget==='supplier'&&initialParent?.id?initial?.id||'':'');
      setVoucherDate(new Date().toISOString().slice(0,10));
      setAmount(defaultAmount!==undefined?defaultAmount:
        desiredTarget==='supplier'&&initial&&initial.balance<0?Math.abs(initial.balance):0);
      setDiscount(0);
      setCurrencyCode(desiredTarget==='customer'?'ILS':settings.baseCurrencyCode||'ILS');
      setExchangeRate(1);
      setPaymentMethod(quickTelegram?'cash':'bank_transfer');
      setTreasuryCode(quickTelegram?MAIN_CASH_TREASURY_CODE:'');
      setDescription(initial?(desiredTarget==='customer'?'صرف للعميل ':'سداد دفعة للمورد ')+initial.name:'');
      setPaymentNote('');
      setReceiptNumber('');
      setChequeNumber('');
      setChequeBank('بنك فلسطين');
      setChequeDueDate(new Date().toISOString().slice(0,10));
      setChequeClearedConfirmed(false);
      setTransferReference('');
      setPreviewVoucherNumber('تلقائي عند الحفظ');
    }
  // Initialize only on opening or on a different document, not on every sync event.
  },[isOpen,voucherToEdit?.id,defaultSupplier?.id,defaultRecipient?.id,defaultTargetType,initialNotice,defaultAmount,quickTelegram]);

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
  const subPartyOptions=paymentVoucherSubPartyOptions(paymentTarget,selectedParty,parties);
  const selectedSubParty=parties.find(p=>p.id===subPartyId&&
    subPartyOptions.some(o=>o.id===p.id&&!o.disabled));
  // Supplier subsidiaries already have their own payable ledger and immutable
  // party IDs. The customer disbursement service does not yet accept a subparty.
  const effectiveParty=paymentTarget==='supplier'&&selectedSubParty?
    selectedSubParty:selectedParty;
  const effectiveSupplier=paymentTarget==='supplier'&&effectiveParty?effectiveParty:undefined;
  const selectSubParty=(id:string)=>{
    if(saving||voucherToEdit)return;
    setSubPartyId(id);
    setPurchaseId('');
    setQuickError('');
    if(paymentTarget==='supplier'){
      const sub=parties.find(p=>p.id===id);
      setAmount(sub&&sub.balance<0?Math.abs(sub.balance):0);
      setDiscount(0);
    }
  };
  const linkedOptions=paymentTarget==='supplier' ? purchases.filter(p=>
    (p.counterpartyType||'supplier')==='supplier'&&(p.counterpartyId||p.supplierId)===(effectiveSupplier?.id||recipientId)&&
    p.currency&&p.currency!=='ILS'&&p.totalAmount-p.paidAmount>.005) : [];
  const linkedPurchase=purchases.find(p=>p.id===purchaseId);
  const linkedEdit=!!voucherToEdit&&voucherToEdit.relatedDocType==='purchase_settlement'&&!!voucherToEdit.relatedDocId;
  const chequeEdit=voucherToEdit?.paymentMethod==='cheque';
  const canFinancialAmend=voucherAmendmentUiEnabled()&&!!voucherToEdit&&voucherToEdit.type==='payment'&&supportsStandaloneVoucherAmendment(voucherToEdit)&&
    !!parties.find(p=>p.id===voucherToEdit.partyId&&!subCustomerParentId(p)&&!isCashCustomerParty(p)&&!isCashSupplier(p));
  const oldPaymentEffect=canFinancialAmend&&voucherToEdit&&effectiveParty?.id===voucherToEdit.partyId?
    (voucherToEdit.payableReliefBase??voucherToEdit.baseAmount)+(voucherToEdit.baseDiscountAmount??0):0;
  const balanceAfter=paymentTarget==='expense'&&selectedExpense?
    Math.max(0,Number(selectedExpense.remainingAmount)-amount):
    paymentTarget==='supplier'&&effectiveSupplier&&!linkedPurchase&&!linkedEdit&&
    Number.isFinite(effectiveSupplier.balance)?
      Math.round((effectiveSupplier.balance-oldPaymentEffect+(amount+discount)*exchangeRate)*100)/100:
    paymentTarget==='customer'&&selectedCustomer&&!subPartyId&&Number.isFinite(selectedCustomer.balance)?
      Math.round((selectedCustomer.balance-oldPaymentEffect+amount)*100)/100:null;
  const recipientLabel=recipientTargetTitle(paymentTarget);
  const recipientEntityType=paymentTarget==='expense'?'party':paymentTarget;
  const hasOfficialPaymentVoucher=paymentTarget==='supplier'||paymentTarget==='customer';
  const supportsCheque=paymentTarget==='supplier';
  const canCorrectTreasury=!!voucherToEdit&&voucherToEdit.status!=='reversed'&&
    voucherToEdit.type==='payment'&&voucherToEdit.paymentMethod!=='cheque'&&
    (!voucherToEdit.relatedDocId&&!voucherToEdit.relatedDocType||voucherToEdit.relatedDocType==='purchase_settlement'&&!!voucherToEdit.relatedDocId)&&!voucherToEdit.referenceInvoiceId&&
    !voucherToEdit.employeeId&&!voucherToEdit.expensePaymentOrigin&&!voucherToEdit.paymentPurpose&&
    !!voucherToEdit.treasuryAccountCode;
  const canEditNotes=!!voucherToEdit&&canEditVoucherAdministration(voucherToEdit);
  const notesChanged=!!voucherToEdit&&(description.trim()!==(voucherToEdit.description||'').trim()||
    paymentNote.trim()!==(voucherToEdit.paymentNotes||'').trim());
  const routeChanged=!!voucherToEdit&&!!treasuryCode&&treasuryCode!==voucherToEdit.treasuryAccountCode;
  const financialChanged=!!voucherToEdit&&(routeChanged||currencyCode!==(voucherToEdit.currency||'ILS')||exchangeRate!==Number(voucherToEdit.exchangeRate??1)||amount!==voucherToEdit.amount||
    discount!==(voucherToEdit.discountAmount??0)||voucherDate!==voucherToEdit.date||effectiveParty?.id!==voucherToEdit.partyId);
  const routeLocked=saving||chequeEdit||!!voucherToEdit&&!canCorrectTreasury&&!canFinancialAmend;
  const eligibleTreasuries=treasuries.filter(t=>t.status==='active'&&
    (paymentMethod==='cash'
      ?t.accountCode===MAIN_CASH_TREASURY_CODE&&t.type==='cash_box'
      :t.type!=='cash_box'&&t.accountCode!==MAIN_CASH_TREASURY_CODE&&(!t.currency||t.currency===currencyCode)));

  const changePaymentTarget=(next:PaymentTarget)=>{
    if(saving||voucherToEdit)return;
    setPaymentTarget(next);
    setRecipientId('');
    setSubPartyId('');
    setPurchaseId('');
    setAmount(0);
    setDiscount(0);
    setCurrencyCode('ILS');
    setExchangeRate(1);
    setPaymentMethod(next==='supplier'&&!quickTelegram?'bank_transfer':'cash');
    setTreasuryCode(next==='supplier'&&!quickTelegram?'':MAIN_CASH_TREASURY_CODE);
    setDescription('');
    setPaymentNote('');
    setReceiptNumber('');
    setChequeNumber('');
    setChequeClearedConfirmed(false);
    setTransferReference('');
    setQuickError('');
  };
  const handleRecipientChange=(id:string)=>{
    if(saving||linkedEdit||chequeEdit||voucherToEdit&&!canFinancialAmend)return;
    const option=options.find(o=>o.id===id);
    if(option?.disabled){setQuickError(option.subText||'الحساب محمي؛ لا يمكن صرف سند عليه.');return;}
    setRecipientId(id);
    setSubPartyId('');
    setPurchaseId('');
    setQuickError('');
    if(voucherToEdit)return;
    setAmount(0);
    setDiscount(0);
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
    if(paymentTarget!=='supplier'||linkedPurchase||linkedEdit||chequeEdit)return;
    setCurrencyCode(code);
    setExchangeRate(currencies.find(c=>c.code===code)?.rateAgainstBase||1);
    if(paymentMethod!=='cash')setTreasuryCode('');
  };
  const changeMethod=(method:'cash'|'bank_transfer'|'cheque')=>{
    if(routeLocked||method==='cheque'&&(!supportsCheque||!!voucherToEdit))return;
    setPaymentMethod(method);
    setChequeClearedConfirmed(false);
    setTreasuryCode(method==='cash'?MAIN_CASH_TREASURY_CODE:'');
  };

  const quickSubmit=async(action:'save'|'print'|'pdf'|'pdf-single')=>{
    if(quickBusy.current)return;
    setQuickError('');
    // Existing official vouchers can be printed/exported without a new posting.
    if(voucherToEdit){
      if(action==='save'){
        if(canFinancialAmend&&financialChanged){
          if(!isValidVoucherDate(voucherDate)||!effectiveParty||!selectedOption||selectedOption.disabled||
             subPartyId||subCustomerParentId(effectiveParty)||isCashCustomerParty(effectiveParty)||isCashSupplier(effectiveParty)||
             !eligibleTreasuries.some(t=>t.accountCode===treasuryCode)||!Number.isFinite(amount)||amount<.01||
             !Number.isFinite(discount)||discount<0||(paymentTarget!=='supplier'&&discount!==0)){
            setQuickError('تحقق من التاريخ والمبلغ والخصم والمستفيد والصندوق المعتمد.');return;
          }
          let chequeCorrectionReference:string|undefined;
          if(chequeEdit){
            if(!chequeClearedConfirmed||chequeNumber!==voucherToEdit.chequeNumber||chequeBank!==voucherToEdit.chequeBank||chequeDueDate!==voucherToEdit.chequeDueDate){
              setQuickError('ثبّت هوية الشيك وأكد الخصم البنكي قبل التصحيح.');return;}
            chequeCorrectionReference=window.prompt('أدخل مرجع كشف البنك الذي يثبت التصحيح المالي:')?.trim();
            if(!chequeCorrectionReference||chequeCorrectionReference.length<4){setQuickError('مرجع تصحيح البنك مطلوب.');return;}
          }
          if(!window.confirm('سيُحفظ طلب تعديل السند دون تغيير الأرصدة حتى اعتماد الخادم لجميع القيود المرتبطة. هل تريد المتابعة؟'))return;
          quickBusy.current=true;setSaving(true);
          try{
            const result=await queueVoucherAmendment(voucherToEdit,{amount,discountAmount:discount,date:voucherDate,
              partyId:effectiveParty.id,treasuryAccountCode:treasuryCode,description,paymentNotes:paymentNote,
              currency:currencyCode,exchangeRate,...(chequeCorrectionReference?{chequeCorrectionReference}:{})});
            if(!result.success){setQuickError(result.message||'لم يتم حفظ طلب التعديل.');return;}
            window.alert('تم حفظ طلب التعديل في طابور المزامنة، وبقي السند المعتمد وأرصدته دون تغيير حتى اعتماد الخادم.');
            onClose();
          }finally{quickBusy.current=false;setSaving(false);}
          return;
        }
        if(notesChanged){
          if(!canEditNotes||routeChanged){setQuickError('احفظ الملاحظات الإدارية وتصحيح الصندوق كلًا على حدة.');return;}
          quickBusy.current=true;setSaving(true);
          try{
            const result=await amendVoucherAdministration(voucherToEdit,{description,paymentNotes:paymentNote});
            if(!result.success){setQuickError(result.message||'تعذر حفظ الملاحظات.');return;}
            onClose();
          }finally{quickBusy.current=false;setSaving(false);}
          return;
        }
        if(!canCorrectTreasury||!treasuryCode||treasuryCode===voucherToEdit.treasuryAccountCode){
          setQuickError('اختر صندوقًا مختلفًا لتصحيح سند الصرف المعتمد.');return;
        }
        if(!window.confirm('سيتم تصحيح تصنيف الصندوق مع الاحتفاظ بالقيد الأصلي. هل تريد المتابعة؟'))return;
        quickBusy.current=true;setSaving(true);
        try{
          const result=await reviseVoucherTreasury(voucherToEdit,treasuryCode);
          if(!result.success){setQuickError(result.message||'لم يتم تأكيد التصحيح.');return;}
          onClose();
        }finally{quickBusy.current=false;setSaving(false);}
        return;
      }
      try{
        queuePostedVoucherOutput(voucherToEdit.id,action);
        setSelectedVoucherForPrint(voucherToEdit);
        onClose();
      }catch(error){
        setQuickError(error instanceof Error?error.message:'تعذّرت فتح معاينة المستند المعتمد.');
      }
      return;
    }
    if(action!=='save'&&!hasOfficialPaymentVoucher){
      setQuickError('هذا المسار يحفظ سلفة الموظف أو تسوية المصروف، وليس سند PAY رسميًا؛ لم يُعتمد له ملف صرف PDF مطابق بعد.');return;
    }
    if(!isValidVoucherDate(voucherDate)){setQuickError(INVALID_VOUCHER_DATE_MESSAGE);return;}
    if(!recipientId||!selectedOption||selectedOption.disabled||
       !Number.isFinite(amount)||amount<=0||
       !Number.isFinite(exchangeRate)||exchangeRate<=0){
      setQuickError('اختر مستفيدًا مسجلاً وأدخل التاريخ والمبلغ وسعر الصرف الصحيح.');return;
    }
    if(paymentTarget==='supplier'&&(!effectiveSupplier||
       !['supplier','both'].includes(effectiveSupplier.type)||
       !Number.isFinite(discount)||discount<0)){
      setQuickError('اختر موردًا مسجلاً أو فرعًا تابعًا له، وأدخل خصمًا صحيحًا.');return;
    }
    if(paymentTarget==='supplier'&&isCashSupplier(effectiveSupplier)&&
       (!Number.isFinite(effectiveSupplier.balance)||effectiveSupplier.balance>=-0.005||
        discount!==0||Math.round(amount*exchangeRate*100)>Math.round(-effectiveSupplier.balance*100))){
      setQuickError('المورد النقدي متاح للاختيار، لكن سداد ذمته لا يتم إلا لرصيد مستحق قائم وبمبلغ لا يتجاوزه. للمشتريات النقدية استخدم فاتورة مشتريات مدفوعة، أو اختر المورد الفرعي.');return;
    }
    if(paymentTarget==='customer'&&!selectedCustomer){
      setQuickError('اختر عميلًا مسجلاً.');return;
    }
    if(paymentTarget==='customer'&&isCashCustomerParty(selectedCustomer)&&
       (!Number.isFinite(selectedCustomer.balance)||selectedCustomer.balance>=-0.005||
        amount> -selectedCustomer.balance+0.005)){
      setQuickError('العميل النقدي متاح للاختيار، لكن رد المبلغ يتطلب رصيدًا دائنًا له فعلًا. لرد مبلغ فاتورة نقدية استخدم مسار مرتجع البيع، أو اختر عميلًا فرعيًا له ذمة.');return;
    }
    if(paymentTarget==='customer'&&subPartyId){
      setQuickError('صرف العميل الفرعي غير معتمد في مسار الخادم الحالي، ولا يجوز ترحيله باسم الحساب الرئيسي.');return;
    }
    if(paymentTarget==='employee'&&(!selectedEmployee||selectedEmployee.status==='terminated')){
      setQuickError('اختر موظفًا قائمًا لصرف السلفة.');return;
    }
    if(paymentTarget==='expense'&&(!selectedExpense||amount>Number(selectedExpense.remainingAmount)+.005)){
      setQuickError('اختر مصروفًا مستحقًا ولا تتجاوز المبلغ المتبقي.');return;
    }
    if(paymentMethod==='cheque'&&
      (!supportsCheque||!chequeNumber.trim()||!chequeDueDate||!chequeBank.trim()||
       !receiptNumber.trim()||chequeDueDate>voucherDate||!chequeClearedConfirmed)){
      setQuickError('لا يُحمّل البنك بقيمة شيك مستقبلي أو غير مصروف. أدخل بيانات الشيك وأكّد الخصم الفعلي من الحساب البنكي. الشيكات المؤجلة تتطلب دفتر شيكات برسم الدفع.');return;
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
    // Existing employee-advance/expense posting APIs expose one accounting
    // reason field, not the standalone payment-voucher metadata columns.
    // Preserve each entered value explicitly in that authenticated record.
    const extraNote=[
      description.trim(),
      paymentNote.trim()?('ملاحظة الصرف: '+paymentNote.trim()):'',
      receiptNumber.trim()?('رقم الإيصال الخارجي: '+receiptNumber.trim()):''
    ].filter(Boolean).join(' | ');
    quickBusy.current=true;setSaving(true);
    let postedVoucher:PaymentVoucher|null=null;
    // Confirmation from PostgreSQL is the accounting boundary. All output
    // actions below happen AFTER it, and must never lead to reposting.
    try{
      if(paymentTarget==='supplier'&&effectiveSupplier){
        const draft:Omit<PaymentVoucher,'id'|'voucherNumber'>={
          date:voucherDate,type:'payment',partyType:'supplier',
          ...(isCashSupplier(effectiveSupplier)?{paymentPurpose:'settle_existing_payable' as const}:{}),
          partyId:effectiveSupplier.id,partyName:effectiveSupplier.name,
          ...(linkedPurchase?{relatedDocId:linkedPurchase.id,relatedDocType:'purchase_settlement'}:{}),
          fxLinkedPaymentVersion:1,
          amount,baseAmount:Number((amount*exchangeRate).toFixed(2)),
          discountAmount:discount,baseDiscountAmount:Number((discount*exchangeRate).toFixed(2)),
          currency:currencyCode,currencySymbol:currencies.find(c=>c.code===currencyCode)?.symbol||settings.currency,
          exchangeRate,paymentMethod,treasuryAccountCode:code,accountCode:'2101',
          description:description.trim()||'سداد دفعة للمورد '+effectiveSupplier.name,
          paymentNotes:paymentNote.trim()||undefined,receiptNumber:receiptNumber.trim()||undefined,
          chequeNumber:paymentMethod==='cheque'?chequeNumber:undefined,
          chequeBank:paymentMethod==='cheque'?chequeBank:undefined,
          chequeDueDate:paymentMethod==='cheque'?chequeDueDate:undefined,
          transferReference:paymentMethod==='bank_transfer'?(receiptNumber.trim()||transferReference||undefined):undefined
        };
        if(action==='save'&&!draft.relatedDocId&&!draft.paymentPurpose)
          await queueSettlementVoucher(draft,'payment');
        else postedVoucher=await createSupplierPaymentAtomic(draft);
      }else if(paymentTarget==='customer'&&selectedCustomer){
        const draft:Omit<PaymentVoucher,'id'|'voucherNumber'>={
          date:voucherDate,type:'payment',partyType:'customer',
          ...(isCashCustomerParty(selectedCustomer)?{paymentPurpose:'refund_existing_credit' as const}:{}),
          partyId:selectedCustomer.id,partyName:selectedCustomer.name,
          amount,baseAmount:amount,discountAmount:0,baseDiscountAmount:0,
          currency:'ILS',currencySymbol:settings.currency,exchangeRate:1,
          paymentMethod,treasuryAccountCode:code,accountCode:'1201',
          description:description.trim()||'صرف للعميل '+selectedCustomer.name,
          paymentNotes:paymentNote.trim()||undefined,receiptNumber:receiptNumber.trim()||undefined,
          transferReference:paymentMethod==='bank_transfer'?(receiptNumber.trim()||transferReference||undefined):undefined
        };
        if(action==='save'&&!draft.relatedDocId&&!draft.paymentPurpose)
          await queueSettlementVoucher(draft,'payment');
        else postedVoucher=await createCounterpartyPaymentAtomic(draft);
      }else if(paymentTarget==='employee'&&selectedEmployee){
        await addEmployeeAdvance(selectedEmployee.id,amount,voucherDate,code,
          extraNote||'سلفة موظف',true,flexibleRecovery(voucherDate));
      }else if(paymentTarget==='expense'&&selectedExpense){
        await settleExpense(selectedExpense.id,{
          amount,method:paymentMethod==='cash'?'cash':'bank_transfer',
          treasuryCode:code,actualRate:exchangeRate,notes:extraNote
        },voucherDate);
      }else throw Error('الطرف المختار غير متاح للحفظ.');
    }catch(error){
      setQuickError(error instanceof Error?error.message:
        'تعذّر تأكيد تسجيل السند؛ راجع المزامنة قبل إعادة المحاولة.');
      return;
    }finally{
      quickBusy.current=false;
      setSaving(false);
    }
    try{
      if(postedVoucher&&action!=='save'){
        queuePostedVoucherOutput(postedVoucher.id,action);
        setSelectedVoucherForPrint(postedVoucher);
      }
      onClose();
    }catch(error){
      console.error('Payment already posted; secondary UI output failed',error);
      setQuickError('تم اعتماد الصرف محاسبيًا، لكن فتح الطباعة أو PDF لم يكتمل. لا تُعد الحفظ؛ افتح السند من السجل للطباعة.');
    }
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
        setSubPartyId('');
        setPurchaseId('');
        if(!voucherToEdit){setAmount(0);setDiscount(0);}
      }
    }}
    onSelect={item=>handleRecipientChange(item.id)}
    allowQuickAdd={false} showAllOnOpen
    disabled={!!voucherToEdit&&(!canFinancialAmend||linkedEdit||chequeEdit)||saving}
    required placeholder={'ابحث عن '+recipientLabel+' بالاسم أو الرقم'}
    className="flex-1" inputClassName="p-2 font-bold" />;
  const handleSubmit=(e:React.FormEvent)=>{
    e.preventDefault();
    void quickSubmit('save');
  };
  // The parent may keep this component mounted even when the voucher is closed.
  // Without this guard its full-screen backdrop blocks every other control.
  if(!isOpen)return null;
  if(quickTelegram&&!voucherToEdit)return <QuickVoucherFrame kind="payment" onClose={onClose} onSwitch={onSwitchVoucherType} footer={<>
   <button type="button" disabled={saving} onClick={onClose}>إلغاء</button>
   <button type="button" className="qv-save" disabled={saving} onClick={()=>void quickSubmit('save')}>حفظ</button>
   {hasOfficialPaymentVoucher&&<button type="button" className="qv-save" disabled={saving} onClick={()=>void quickSubmit('print')}>حفظ وطباعة</button>}
   {hasOfficialPaymentVoucher&&<button type="button" className="qv-pdf" disabled={saving} onClick={()=>void quickSubmit('pdf-single')}>حفظ PDF نسخة واحدة</button>}
   {hasOfficialPaymentVoucher&&<button type="button" className="qv-pdf" disabled={saving} onClick={()=>void quickSubmit('pdf')}>حفظ PDF نسختين</button>}
  </>}>
   {!voucherToEdit&&<Q wide label="نوع المستفيد">{targetPicker}</Q>}
   <Q label="التاريخ"><DateInput aria-label="تاريخ السند" value={voucherDate} onChange={e=>setVoucherDate(e.target.value)}/></Q>
   <Q label="العملة"><select aria-label="العملة" value={currencyCode} disabled={paymentTarget!=='supplier'||!!linkedPurchase} onChange={e=>handleCurrencyChange(e.target.value)}>{currencies.map(c=><option key={c.code} value={c.code}>{c.code}</option>)}</select></Q>
   <Q wide label={recipientLabel}>{recipientOptions}</Q>
   {subPartyOptions.length>0&&
     <Q wide label="الحساب الفرعي">
       <AutocompleteCombobox
         key={paymentTarget+'-quick-child'} items={subPartyOptions}
         selectedId={subPartyId} value={selectedSubParty?.name||''}
         onSelect={item=>selectSubParty(item.id)} entityType="general"
         showAllOnOpen allowQuickAdd={false}
         placeholder="اختر الحساب الفرعي إن وجد"
       />
     </Q>}
   {!!linkedOptions.length&&<Q wide label="فاتورة الشراء">{purchasePicker}</Q>}
   <Q label="المبلغ"><input aria-label="المبلغ" type="number" inputMode="decimal" min=".01" step=".01" value={amount||''} placeholder="0.00" onChange={e=>setAmount(Number(e.target.value)||0)}/></Q>
   {paymentTarget==='supplier'&&<Q label="خصم التسوية"><input aria-label="خصم التسوية" type="number" min="0" step=".01" value={discount} disabled={!!linkedPurchase} onChange={e=>setDiscount(Number(e.target.value))}/></Q>}
   {currencyCode!==(settings.baseCurrencyCode||'ILS')&&<Q label="الصرف"><input aria-label="سعر الصرف" type="number" inputMode="decimal" min=".0001" step="any" value={exchangeRate} onChange={e=>setExchangeRate(Number(e.target.value))}/></Q>}
   <Q wide label="طريقة الصرف"><div className="qv-choice">{(supportsCheque?(['cash','bank_transfer','cheque'] as const):(['cash','bank_transfer'] as const)).map((v,i)=><button key={v} type="button" aria-pressed={paymentMethod===v} onClick={()=>changeMethod(v)}>{['نقدي','بنكي','شيك'][i]}</button>)}</div></Q>
   {paymentMethod!=='cash'&&<Q wide label="الصندوق"><select aria-label="الصندوق" value={treasuryCode} onChange={e=>setTreasuryCode(e.target.value)}><option value="">اختر الصندوق</option>{eligibleTreasuries.map(t=><option key={t.id} value={t.accountCode}>{t.name}</option>)}</select></Q>}
   {paymentMethod==='bank_transfer'&&<Q wide label="المرجع"><input aria-label="رقم الحوالة" value={transferReference} onChange={e=>setTransferReference(e.target.value)} placeholder="اختياري"/></Q>}
   {supportsCheque&&paymentMethod==='cheque'&&<>
    <Q label="الشيك"><input aria-label="رقم الشيك" value={chequeNumber} disabled={!!voucherToEdit||saving} onChange={e=>setChequeNumber(e.target.value)}/></Q>
    <Q label="استحقاق"><DateInput aria-label="تاريخ الاستحقاق" value={chequeDueDate} disabled={!!voucherToEdit||saving} onChange={e=>setChequeDueDate(e.target.value)}/></Q>
    <Q wide label="البنك"><input aria-label="البنك" value={chequeBank} disabled={!!voucherToEdit||saving} onChange={e=>setChequeBank(e.target.value)}/></Q>
    <Q wide label="إشعار خصم البنك"><input value={receiptNumber} onChange={e=>setReceiptNumber(e.target.value)} placeholder="رقم مرجع الخصم المؤكد"/></Q>
    <Q wide label="تأكيد الخصم"><label className="flex items-center gap-2">
      <input type="checkbox" checked={chequeClearedConfirmed} onChange={e=>setChequeClearedConfirmed(e.target.checked)}/>
      تم خصم الشيك من كشف البنك بالفعل
    </label></Q>
   </>}
   <Q wide label="البيان"><input aria-label="البيان" value={description} onChange={e=>setDescription(e.target.value)} placeholder={paymentTarget==='supplier'?'سداد دفعة للمورد':paymentTarget==='customer'?'صرف للعميل':paymentTarget==='employee'?'بيان السلفة':'سداد المصروف'}/></Q>
   <div className="qv-wide qv-summary">المستفيد: <b>{effectiveParty?.name||selectedOption?.name||'لم يتم الاختيار'}</b> · المبلغ: <b>{amount.toFixed(2)} {currencyCode}</b>{paymentTarget==='supplier'&&<> · خصم: <b>{discount.toFixed(2)}</b> · تسوية: <b>{(amount+discount).toFixed(2)}</b></>}{selectedParty&&<> · رصيد الطرف: <b>{selectedParty.balance.toFixed(2)} ₪</b></>}{paymentMethod==='cash'&&' · الصندوق الرئيسي'}</div>
   {quickError&&<div role="alert" className="qv-wide qv-error">{quickError}</div>}
  </QuickVoucherFrame>;
  return (
  <div data-payment-voucher-modal="true" className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/55 p-3 text-xs text-slate-800" dir="rtl"
    onKeyDownCapture={e=>{if(e.key==='Escape'&&!saving){e.stopPropagation();onClose();}}}>
   <section className="w-full max-w-6xl max-h-[94dvh] overflow-y-auto bg-white border border-slate-300 rounded-2xl shadow-2xl">
    <header className="flex items-center justify-between gap-3 px-5 py-3 bg-[#163e6a] text-white">
     <div className="flex items-center gap-2"><Receipt size={20}/>
      <div><h2 className="font-bold text-base">{voucherToEdit?(canFinancialAmend?'تعديل سند الصرف المعتمد':canCorrectTreasury?'تصحيح صندوق سند الصرف المعتمد':'عرض سند الصرف المعتمد'):'إضافة سند صرف جديد'}</h2>
       <p className="text-[11px] text-blue-100">المستفيد والمبلغ والحساب البنكي ضمن سند صرف واحد</p></div>
     </div>
     <div className="flex items-center gap-2 mr-auto flex-wrap">
      <span className="rounded bg-blue-950/35 px-3 py-1.5 font-mono text-xs" dir="ltr">{previewVoucherNumber}</span>
      {onSwitchVoucherType&&<button type="button" disabled={saving} onClick={onSwitchVoucherType}
        className="rounded bg-emerald-700 px-3 py-2 font-bold text-white">سند قبض</button>}
      <button type="button" onClick={onClose} aria-label="إغلاق" disabled={saving}
       className="p-1.5 rounded-lg hover:bg-blue-900/40 disabled:opacity-50"><X size={20}/></button>
     </div>
    </header>
    <div className="p-4 space-y-3 bg-slate-50/70">
     <div className="grid grid-cols-1 md:grid-cols-[120px_152px_220px_minmax(230px,1fr)_185px] gap-2 items-end">
      <div><label className={field}>ترقيم السند</label>
       <input aria-label="ترقيم السند" className={box+' bg-slate-100 font-mono'} dir="ltr" readOnly
        value={previewVoucherNumber} title="الرقم الرسمي يصدر من الخادم عند الاعتماد"/></div>
      <div><label className={field}>التاريخ</label>
       <DateInput required value={voucherDate} disabled={saving||!!voucherToEdit&&!canFinancialAmend} onChange={e=>setVoucherDate(e.target.value)}
        className={box+' font-mono'}/></div>
      <div><label className={field}>اختيار الجهة</label>
       <div className="flex bg-white border border-slate-300 rounded-md p-0.5 gap-0.5">
        {([['customer','عميل'],['employee','موظف'],['supplier','مورد']] as const).map(([target,label])=>
         <button key={target} type="button" disabled={!!voucherToEdit||saving}
          onClick={()=>changePaymentTarget(target)}
          aria-pressed={paymentTarget===target}
          className={'flex-1 px-2 py-2 rounded text-xs font-bold disabled:opacity-60 '+(paymentTarget===target?'bg-blue-700 text-white':'text-slate-500 hover:bg-slate-100')}>{label}</button>)}
       </div>
      </div>
      <div><label className={field}>البحث والمطابقة للاسم</label>{recipientOptions}</div>
      <div><label className={field}>الاسم الفرعي إن وجد</label>
       <AutocompleteCombobox
        key={paymentTarget+'-sub'}
        items={subPartyOptions} selectedId={subPartyId}
        value={subPartyOptions.find(i=>i.id===subPartyId)?.name||''}
        onSelect={item=>selectSubParty(item.id)}
        entityType="general" showAllOnOpen allowQuickAdd={false}
        disabled={!subPartyOptions.length||!!voucherToEdit||saving}
        placeholder={subPartyOptions.length?'اختر الحساب الفرعي':'لا يوجد فرعي'}
        className="w-full" inputClassName="py-2"/>
      </div>
     </div>
     {paymentTarget==='supplier'&&
      <div className="text-[11px] text-slate-500">الموردون الرئيسيون: {options.length}. اختر المورد الرئيسي ثم فرعه، بما في ذلك فروع المورد النقدي العام. سداد الحساب العام يتطلب رصيدًا مستحقًا مؤكدًا.</div>}
     {paymentTarget==='customer'&&selectedCustomer&&isCashCustomerParty(selectedCustomer)&&
      <div className="text-[11px] text-amber-800 border border-amber-200 rounded bg-amber-50 p-2">العميل النقدي العام متاح للاختيار. لا يُصدر عليه رد مبلغ دون رصيد دائن مثبت، ولا يُنشأ عليه دين جديد بسبب سند صرف.</div>}
     {paymentTarget==='supplier'&&effectiveSupplier&&isCashSupplier(effectiveSupplier)&&
      <div className="text-[11px] text-amber-800 border border-amber-200 rounded bg-amber-50 p-2">المورد النقدي العام متاح للاختيار وفروعه مستقلة. إن لم يوجد رصيد مستحق عليه، فالصرف المباشر يُسجّل من فاتورة شراء نقدية أو مصروف، وليس سداد ذمة وهمية.</div>}
     {subPartyId&&paymentTarget==='customer'&&
      <div role="status" className="text-amber-800 border border-amber-200 rounded bg-amber-50 p-2">العميل الفرعي ظاهر للمراجعة، لكن سند صرف العميل الفرعي غير معتمد في مسار الترحيل الحالي؛ لن تُنقل ذمته إلى الأصل دون تسوية موثقة.</div>}
     {paymentTarget==='employee'&&
      <div className="text-[11px] text-blue-700">صرف الموظف من هذه الشاشة سلفة قابلة للاسترداد. صرف الراتب يكون من مسير الرواتب المعتمد.</div>}
     <div><label className={field}>ملاحظة سند الصرف</label>
      <input className={box} value={description} disabled={saving||!!voucherToEdit&&!canEditNotes} onChange={e=>setDescription(e.target.value)}
       placeholder="سبب الصرف أو تسوية الحساب..."/></div>
     {!!linkedOptions.length&&paymentTarget==='supplier'&&
      <div><label className={field}>ربط السداد بفاتورة شراء أجنبية</label>{purchasePicker}</div>}
     <div className="grid grid-cols-2 md:grid-cols-[1fr_1fr_1fr_1fr_1.4fr] gap-2 items-end">
      <div><label className={field}>العملة</label>
       <select className={box} value={currencyCode}
        disabled={paymentTarget!=='supplier'||!!linkedPurchase||linkedEdit||chequeEdit||saving||!!voucherToEdit&&!canFinancialAmend}
        onChange={e=>handleCurrencyChange(e.target.value)}>
        {currencies.map(c=><option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
       </select></div>
      <div><label className={field}>سعر الصرف</label>
       <input className={box+' font-mono'} type="number" min="0.0001" step="any"
        disabled={paymentTarget!=='supplier'||saving||!!voucherToEdit&&!canFinancialAmend} value={exchangeRate}
        onChange={e=>setExchangeRate(Number(e.target.value)||1)}/></div>
      <div><label className={field}>المبلغ</label>
       <input aria-label="مبلغ الصرف" className={box+' font-mono text-blue-800 font-bold text-base'}
        type="number" min="0.01" step="0.01" inputMode="decimal" disabled={!!voucherToEdit&&!canFinancialAmend||saving}
        value={amount||''} placeholder="0.00" onChange={e=>setAmount(Number(e.target.value)||0)}/></div>
      <div><label className={field}>خصم</label>
       <input aria-label="خصم تسوية" className={box+' font-mono'}
        type="number" min="0" step="0.01"
        disabled={paymentTarget!=='supplier'||!!linkedPurchase||linkedEdit||chequeEdit||saving||!!voucherToEdit&&!canFinancialAmend}
        value={paymentTarget==='supplier'?discount:0} onChange={e=>setDiscount(Number(e.target.value)||0)}/></div>
      <div className="rounded-md bg-blue-50 border border-blue-200 px-3 py-2">
       <span className="block text-[11px] text-blue-800 font-semibold">باقي الرصيد المتوقع بعد الصرف</span>
       <span data-testid="payment-balance-after" className="font-bold text-sm tabular-nums text-blue-950">
        {balanceAfter===null?'—':balanceAfter.toFixed(2)+' '+(paymentTarget==='expense'?currencyCode:'₪')}
       </span>
      </div>
     </div>
     <div className="border border-slate-200 bg-white rounded-lg p-3">
      <div className="grid grid-cols-1 md:grid-cols-[minmax(200px,1fr)_minmax(210px,1.2fr)_minmax(210px,1fr)_minmax(160px,.9fr)] gap-3 items-end">
       <fieldset className="flex gap-4 items-center min-h-[38px]" aria-label="طريقة الصرف">
        <legend className={field}>طريقة الصرف</legend>
        <label className="flex items-center gap-2 font-bold text-emerald-800 cursor-pointer">
         <input type="radio" name="voucher-disbursement-route" checked={paymentMethod==='cash'}
          disabled={routeLocked} onChange={()=>changeMethod('cash')}/>نقدًا
        </label>
        <label className="flex items-center gap-2 font-bold text-blue-800 cursor-pointer">
         <input type="radio" name="voucher-disbursement-route" checked={paymentMethod==='bank_transfer'}
          disabled={routeLocked} onChange={()=>changeMethod('bank_transfer')}/>بنكي
        </label>
        {supportsCheque&&<label className="flex items-center gap-2 font-bold text-amber-800 cursor-pointer">
         <input type="radio" name="voucher-disbursement-route" checked={paymentMethod==='cheque'}
          disabled={saving||!!voucherToEdit} onChange={()=>changeMethod('cheque')}/>شيك
        </label>}
       </fieldset>
       <div><label className={field}>تحديد الصندوق / الحساب البنكي</label>
        <select aria-label="تحديد الصندوق" value={paymentMethod==='cash'?MAIN_CASH_TREASURY_CODE:treasuryCode}
         disabled={paymentMethod==='cash'||routeLocked}
         onChange={e=>setTreasuryCode(e.target.value)} className={box+' disabled:bg-slate-100'}>
         {paymentMethod!=='cash'&&<option value="">اختر الحساب البنكي</option>}
         {eligibleTreasuries.map(t=><option key={t.id} value={t.accountCode}>
          {t.accountCode} — {t.name}
         </option>)}
        </select>
       </div>
       <div><label className={field}>ملاحظة الصرف</label>
        <input className={box} value={paymentNote} disabled={saving||!!voucherToEdit&&!canEditNotes}
         onChange={e=>setPaymentNote(e.target.value)}
         placeholder="تفاصيل الدفع أو بيانات المستلم"/></div>
       <div><label className={field}>{paymentMethod==='cheque'?'مرجع خصم البنك *':'رقم الإيصال'}</label>
        <input aria-label="رقم الإيصال" className={box+' font-mono'} value={receiptNumber}
         disabled={saving||!!voucherToEdit}
         onChange={e=>setReceiptNumber(e.target.value)}
         placeholder={paymentMethod==='cheque'?'مرجع كشف البنك بعد خصم الشيك':'المرجع الخارجي (اختياري)'}/></div>
      </div>
      {supportsCheque&&paymentMethod==='cheque'&&
       <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-3 rounded-md border border-amber-200 bg-amber-50 p-3">
        <div><label className={field}>رقم الشيك *</label>
         <input className={box} value={chequeNumber} disabled={!!voucherToEdit||saving} required
          onChange={e=>setChequeNumber(e.target.value)} placeholder="رقم الشيك الصادر"/></div>
        <div><label className={field}>البنك المسحوب عليه *</label>
         <input className={box} value={chequeBank} disabled={!!voucherToEdit||saving} required
          onChange={e=>setChequeBank(e.target.value)}/></div>
        <div><label className={field}>تاريخ الاستحقاق *</label>
         <DateInput className={box} value={chequeDueDate} disabled={!!voucherToEdit||saving} required onChange={e=>setChequeDueDate(e.target.value)}/></div>
        <label className="md:col-span-3 flex gap-2 items-center text-[11px] text-amber-900 font-semibold">
         <input type="checkbox" checked={chequeClearedConfirmed} onChange={e=>setChequeClearedConfirmed(e.target.checked)}/>
         أؤكد أن البنك خصم قيمة الشيك فعلًا، وليس شيكًا صادرًا مؤجلًا
        </label>
        <p className="md:col-span-3 text-[11px] text-amber-900">الشيكات المؤجلة تحتاج دورة إصدار واستحقاق وصرف مستقلة. لا يُخصم البنك بمجرد تحرير الشيك.</p>
        <button type="button" disabled={saving} className="md:col-span-3 w-fit rounded bg-amber-700 text-white px-4 py-2 text-xs font-bold"
         onClick={()=>{
           if(window.confirm('الانتقال إلى دفتر الشيكات سيغلق سند الصرف الحالي دون حفظ بياناته. هل تريد المتابعة؟')){
             onClose();setActiveTab('cheques');
           }
         }}>تسجيل شيك صادر / مؤجل في دفتر الشيكات</button>
       </div>}
     </div>
     <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-100 border border-slate-200 p-2.5 rounded-md text-xs">
      <span>المستفيد: <b>{effectiveParty?.name||selectedEmployee?.name||selectedExpense?.beneficiary||'لم يتم الاختيار'}</b></span>
      <span>المبلغ المنصرف: <b>{Number(amount||0).toFixed(2)} {currencyCode}</b></span>
      <span>الخصم: <b>{paymentTarget==='supplier'?discount.toFixed(2):'0.00'} {currencyCode}</b></span>
      <span>المتبقي: <b>{balanceAfter===null?'—':balanceAfter.toFixed(2)}</b></span>
     </div>
     {quickError&&<div role="alert" className="bg-rose-50 border border-rose-200 text-rose-700 rounded p-2.5 font-semibold">{quickError}</div>}
     <div className="text-[11px] text-slate-500">{hasOfficialPaymentVoucher?'رقم PAY يُخصّص عند الاعتماد؛ الطباعة وPDF لا ينشئان قيدًا ثانيًا.':'الموظف يُصرف كسلفة، ولا يصدر سند PAY مستقل. بيانات الإيصال وملاحظة الصرف تُحفظ ضمن بيان السلفة.'}</div>
    </div>
    <footer className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-white border-t border-slate-200">
     <button type="button" onClick={onClose} disabled={saving}
      className="px-5 py-2.5 rounded-md border border-slate-300 font-bold bg-white hover:bg-slate-100 disabled:opacity-50">إلغاء</button>
     <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={saving||!!voucherToEdit&&!(canFinancialAmend&&financialChanged||canEditNotes&&notesChanged||canCorrectTreasury&&routeChanged)}
       onClick={()=>void quickSubmit('save')}
       className="px-5 py-2.5 rounded-md bg-emerald-700 text-white font-bold disabled:opacity-50">
       {saving?'جارٍ الحفظ…':'حفظ'}</button>
      <button type="button" disabled={saving||(!hasOfficialPaymentVoucher&&!voucherToEdit)}
       title={!hasOfficialPaymentVoucher?'يُتاح للسند الرسمي PAY بعد الترحيل؛ الموظف يُسجل سلفة دون رقم PAY':''}
       onClick={()=>void quickSubmit('print')}
       className="px-5 py-2.5 rounded-md bg-blue-100 text-blue-800 font-bold disabled:opacity-50">
       حفظ وطباعة</button>
      <button type="button" disabled={saving||(!hasOfficialPaymentVoucher&&!voucherToEdit)}
       title={!hasOfficialPaymentVoucher?'حفظ PDF الرسمي غير متاح لمسار السلفة أو المصروفات':''}
       onClick={()=>void quickSubmit('pdf-single')}
       className="px-5 py-2.5 rounded-md bg-slate-900 text-white font-bold disabled:opacity-50">
       حفظ PDF نسخة واحدة</button>
     <button type="button" disabled={saving||(!hasOfficialPaymentVoucher&&!voucherToEdit)}
       title={!hasOfficialPaymentVoucher?'حفظ PDF الرسمي غير متاح لمسار السلفة أو المصروفات':''}
       onClick={()=>void quickSubmit('pdf')}
       className="px-5 py-2.5 rounded-md bg-slate-900 text-white font-bold disabled:opacity-50">
       حفظ PDF نسختين</button>
     </div>
    </footer>
   </section>
  </div>
  );
};

