import {supportsStandaloneVoucherAmendment,voucherAmendmentUiEnabled} from '../../sync-next/voucherAmendmentIntent';
import {isValidVoucherDate,INVALID_VOUCHER_DATE_MESSAGE} from '../../utils/voucherDate';
import {displayVoucherNumber} from '../../utils/voucherNumbering';
import {queuePostedVoucherOutput} from '../../utils/voucherOutputAfterSave';
import {normalizeSubCustomerName,subCustomerParentId} from '../../utils/subCustomerIdentity';
import React,{useEffect,useMemo,useRef,useState} from 'react';
import {QuickVoucherField as Q,QuickVoucherFrame} from '../TelegramVoucherFields';
import {DateInput} from '../common/DateInput';
import {AutocompleteCombobox} from '../common/AutocompleteCombobox';
import {useAccounting} from '../../context/AccountingContext';
import type {Party,PaymentVoucher} from '../../types';
import {X,Receipt,Check,Printer,Info,Plus,ChevronLeft,ChevronRight} from 'lucide-react';
import {posSound} from '../../utils/audio';
import {MAIN_CASH_TREASURY_CODE} from '../../utils/treasuryCodes';
import {sortPartiesByCode} from '../../utils/partyUtils';
import {verifiedReceiptCustomerBalance} from '../../utils/verifiedReceiptBalance';
import {receiptSettlementPreview} from '../../utils/receiptSettlementPreview';
import {orderedReceiptVouchers,receiptVoucherPosition,receiptVoucherShortcut} from '../../utils/receiptVoucherNavigation';

type TargetType='customer'|'supplier'|'employee';
interface ReceiptVoucherModalProps {
 isOpen:boolean;onClose:()=>void;defaultParty?:Party|null;
 defaultSubCustomerName?:string;defaultAmount?:number;
 editingVoucher?:PaymentVoucher|null;
 onSwitchVoucherType?:()=>void;
 quickTelegram?:boolean;
}
const m=(value:number)=>Number(value.toFixed(2));
const today=()=>new Date().toISOString().slice(0,10);
const moneyInput=(value:string)=>{const amount=Number(value||0);return Number.isFinite(amount)?amount:NaN;};
const box='bg-white border border-slate-300 rounded-md px-2.5 py-2 w-full text-xs text-slate-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-200';
const field='block text-[11px] text-slate-600 font-semibold mb-1';

export const ReceiptVoucherModal:React.FC<ReceiptVoucherModalProps>=({
 isOpen,onClose,defaultParty,defaultSubCustomerName='',defaultAmount=0,editingVoucher=null,onSwitchVoucherType,quickTelegram=false
})=>{
 const {parties,employees,treasuries,currencies,settings,queueSettlementVoucher,createReceiptVoucherAtomic,
  amendReceiptVoucher,amendVoucherAdministration,setSelectedVoucherForPrint,
  invoices,vouchers,journalEntries,purchases,purchaseReturns,salesReturns,
  printOrders,debtClearings,setActiveTab}=useAccounting();
 const [targetType,setTargetType]=useState<TargetType>('customer');
 const [partyId,setPartyId]=useState('');
 const [subName,setSubName]=useState('');
 const [date,setDate]=useState(today());
 const [note,setNote]=useState('تسديد كامل الحساب');
 const [amount,setAmount]=useState('');
 const [currency,setCurrency]=useState(settings.baseCurrencyCode||'ILS');
 const [rate,setRate]=useState('1');
 const [discount,setDiscount]=useState('0');
 const [paymentRoute,setPaymentRoute]=useState<'cash'|'bank'|'cheque'>('cash');
 const [chequeNumber,setChequeNumber]=useState('');
 const [chequeBank,setChequeBank]=useState('');
 const [chequeDueDate,setChequeDueDate]=useState(today());
 const [chequeClearedConfirmed,setChequeClearedConfirmed]=useState(false);
 const [bankCode,setBankCode]=useState('');
 const [paymentNote,setPaymentNote]=useState('');
 const [saving,setSaving]=useState(false);
 const quickInFlight=useRef(false);
 const [error,setError]=useState('');
 const [savedVoucher,setSavedVoucher]=useState<PaymentVoucher|null>(null);
 // The voucher shown in this dialog may differ from the one that originally
 // opened it. Navigation never mutates or persists an unsaved draft.
 const [currentVoucher,setCurrentVoucher]=useState<PaymentVoucher|null>(editingVoucher);
 const receiptRegister=useMemo(()=>orderedReceiptVouchers(vouchers),[vouchers]);
 const navigation=receiptVoucherPosition(receiptRegister,currentVoucher?.id||null);
 const saveShortcutRef=useRef<()=>void>(()=>{});
 const newShortcutRef=useRef<()=>void>(()=>{});

 const noncash=useMemo(()=>treasuries.filter(t=>t.status!=='inactive'&&
  t.accountCode!==MAIN_CASH_TREASURY_CODE&&t.type!=='cash_box'&&
  (!t.currency||t.currency===currency)).sort((a,b)=>
   String(a.accountCode||'').localeCompare(String(b.accountCode||''),'en',{numeric:true})),
  [treasuries,currency]);
 const selectedBank=noncash.find(t=>t.accountCode===bankCode);
 const partyChoices=useMemo(()=>{
  if(targetType==='employee')return employees.map(e=>({
   id:e.id,code:e.code,name:e.name
  }));
  return sortPartiesByCode<Party>(parties.filter(p=>!p.isSubCustomer&&(
   targetType==='customer'?p.type==='customer'||p.type==='both':
   p.type==='supplier'||p.type==='both'))).map(p=>({
    id:p.id,code:p.code,name:p.name
   }));
 },[parties,employees,targetType]);
 const selected=partyChoices.find(p=>p.id===partyId);
 const selectedParty=parties.find(p=>p.id===partyId);
 const subCustomers=parties.filter(p=>p.isSubCustomer&&subCustomerParentId(p)===partyId&&!p.id.startsWith('invoice-sub:'));
 const subMatches=subName.trim()?subCustomers.filter(p=>normalizeSubCustomerName(p.name)===normalizeSubCustomerName(subName)):[];
 const selectedSub=subMatches.length===1?subMatches[0]:undefined;
 const verifiedBalance=useMemo(()=>{
  if(!selectedParty||targetType!=='customer')return null;
  const pid=selectedParty.id;
  const otherDocs=purchases.some(d=>d.supplierId===pid)||
   purchaseReturns.some(d=>d.supplierId===pid)||
   salesReturns.some(d=>d.customerId===pid)||
   debtClearings.some(d=>d.customerId===pid||d.supplierId===pid)||
   printOrders.some(d=>d.customerId===pid&&d.status==='delivered'&&
    !invoices.some(inv=>inv.printJobId===d.id||inv.id===d.associatedInvoiceId))||
   parties.some(d=>d.isSubCustomer&&d.parentPartyId===pid);
  return verifiedReceiptCustomerBalance({
   party:selectedParty,invoices,vouchers,journalEntries,treasuries,
   hasOtherDocuments:otherDocs
  });
 },[selectedParty,targetType,invoices,vouchers,journalEntries,treasuries,
  purchases,purchaseReturns,salesReturns,printOrders,debtClearings,parties]);
 const storedBalance=selectedParty&&targetType!=='employee'?
  Number(selectedParty.balance):null;
 const displayBalance=targetType==='employee'?null:
  subName.trim()?selectedSub?Number(selectedSub.balance):null:
  verifiedBalance!==null?verifiedBalance:storedBalance;
 const hasCachedBalanceMismatch=storedBalance!==null&&verifiedBalance!==null&&
  Math.abs(storedBalance-verifiedBalance)>0.005;
 const symbol=currencies.find(c=>c.code===currency)?.symbol||settings.currency||'₪';
 const entered=moneyInput(amount);
 const rebate=moneyInput(discount);
 // Current party balances ALREADY contain the saved receipt. Reconstruct
 // the amount before that receipt first, then replace its impact once.
 const settlement=receiptSettlementPreview({
  currentBalance:displayBalance,
  selectedPartyId:partyId,
  existingReceipt:currentVoucher&&((currentVoucher.subCustomerId||'')===(selectedSub?.id||'')||!currentVoucher.subCustomerId&&normalizeSubCustomerName(currentVoucher.subCustomerName)===normalizeSubCustomerName(subName))?currentVoucher:null,
  amount:entered,
  exchangeRate:Number(rate),
  discount:rebate
 });
 const remaining=settlement?.after??null;

 const showVoucher=(existing:PaymentVoucher|null,blank=false)=>{
  setCurrentVoucher(existing);
  setSaving(false);setError('');setSavedVoucher(null);
  const chosen:TargetType=existing?.employeeId?'employee':
   existing?.partyType||(
    existing&&parties.find(p=>p.id===existing.partyId)?.type==='supplier'
    ?'supplier':'customer');
  setTargetType(chosen);
  setPartyId(existing?.employeeId||existing?.partyId||(!blank?defaultParty?.id:'')||'');
  setSubName(existing?.subCustomerName||(!blank?defaultSubCustomerName:''));
  setDate(existing?.date||today());
  setNote(existing?.description||(blank?'':'تسديد كامل الحساب'));
  const value=existing?.amount??(blank?0:defaultAmount);
  setAmount(value>0?String(value):'');
  const wasCash=existing?(existing.treasuryAccountCode||existing.accountCode)===MAIN_CASH_TREASURY_CODE:true;
  setPaymentRoute(wasCash?'cash':existing?.paymentMethod==='cheque'?'cheque':'bank');
  setChequeNumber(existing?.chequeNumber||'');
  setChequeBank(existing?.chequeBank||'');
  setChequeDueDate(existing?.chequeDueDate||today());
  setChequeClearedConfirmed(false);
  setCurrency(existing?.currency||settings.baseCurrencyCode||'ILS');
  setRate(String(existing?.exchangeRate||1));
  setDiscount(String(existing?.discountAmount??0));
  setBankCode(!wasCash?(existing?.treasuryAccountCode||existing?.accountCode||''):'');
  setPaymentNote(voucherAmendmentUiEnabled()?(existing?.paymentNotes??existing?.transferReference??''):(existing?.transferReference||existing?.paymentNotes||''));
 };
 useEffect(()=>{
  if(isOpen)showVoucher(editingVoucher);
 },[isOpen,editingVoucher?.id,defaultParty?.id,defaultSubCustomerName,defaultAmount,settings.baseCurrencyCode]);

 // Capture shortcuts only while this dialog is open, before page-level
 // shortcuts can save or reset an underlying invoice.
 useEffect(()=>{
  if(!isOpen)return;
  const onKeyDown=(event:KeyboardEvent)=>{
   if(event.repeat)return;
   const action=receiptVoucherShortcut(event);
   if(!action)return;
   event.preventDefault();
   event.stopPropagation();
   event.stopImmediatePropagation();
   if(action==='new')newShortcutRef.current();
   else saveShortcutRef.current();
  };
  window.addEventListener('keydown',onKeyDown,{capture:true});
  return ()=>window.removeEventListener('keydown',onKeyDown,{capture:true});
 },[isOpen]);

 useEffect(()=>{
  setBankCode(previous=>noncash.some(t=>t.accountCode===previous)?previous:
   (quickTelegram?'':noncash[0]?.accountCode||''));
 },[noncash,quickTelegram]);

 if(!isOpen)return null;
 const openFreshVoucher=()=>{
  if(saving)return;
  // Discard changes in memory only; no amend/create API call is made.
  showVoucher(null,true);
 };
 const browseReceipts=(direction:'previous'|'next')=>{
  if(saving)return;
  const next=direction==='previous'?navigation.previous:navigation.next;
  if(next)showVoucher(next);
 };
 const switchTarget=(type:TargetType)=>{
  if(type===targetType)return;
  setTargetType(type);setPartyId('');setSubName('');setError('');
 };

 const submit=async(action:'save'|'print'|'pdf'|'pdf-single'='save')=>{
  if(saving||quickInFlight.current)return;
  setError('');
  // Printing an existing receipt is a READ-ONLY action. Re-running the
  // amendment transaction just to test the print layout can alter ledgers
  // and previously never opened the preview (confirmed stayed null).
  if(action!=='save'&&currentVoucher){
   const authoritativeReceipt=vouchers.find(v=>v.id===currentVoucher.id)||currentVoucher;
   try{
    queuePostedVoucherOutput(authoritativeReceipt.id,action);
    setSelectedVoucherForPrint(authoritativeReceipt);
    onClose();
   }catch(error){
    setError(error instanceof Error?error.message:'تعذّرت معاينة المستند المعتمد.');
   }
   return;
  }
  if(currentVoucher){
   const v=currentVoucher,code=v.treasuryAccountCode||v.accountCode;
   const originalRoute=code===MAIN_CASH_TREASURY_CODE?'cash':v.paymentMethod==='cheque'?'cheque':'bank';
   const originalTarget=v.employeeId?'employee':v.partyType||(parties.find(p=>p.id===v.partyId)?.type==='supplier'?'supplier':'customer');
   if(targetType===originalTarget&&partyId===(v.employeeId||v.partyId)&&
      date===v.date&&entered===v.amount&&rebate===Number(v.discountAmount||0)&&
      currency===(v.currency||settings.baseCurrencyCode||'ILS')&&Number(rate)===Number(v.exchangeRate||1)&&
      subName.trim()===(v.subCustomerName||'').trim()&&paymentRoute===originalRoute&&
      (paymentRoute==='cash'||bankCode===code)&&paymentNote.trim()===(voucherAmendmentUiEnabled()?(v.paymentNotes??v.transferReference??''):(v.transferReference||v.paymentNotes||'')).trim()&&
      (paymentRoute!=='cheque'||chequeNumber===(v.chequeNumber||'')&&chequeBank===(v.chequeBank||'')&&chequeDueDate===(v.chequeDueDate||today()))){
    quickInFlight.current=true;setSaving(true);
    try{
     const result=await amendVoucherAdministration(v,{description:note.trim()});
     if(!result.success){setError(result.message||'تعذر حفظ الملاحظة.');return;}
     posSound.playSuccessBeep();onClose();
    }finally{quickInFlight.current=false;setSaving(false);}
    return;
   }
  }
  if(!isValidVoucherDate(date)){setError(INVALID_VOUCHER_DATE_MESSAGE);return;}
  if(!selected){setError('اختر الجهة واسم صاحب السند من السجلات المعتمدة.');return;}
  if(!(Number.isFinite(entered)&&entered>0)){
   setError('يجب إدخال مبلغ قبض صحيح أكبر من صفر.');return;
  }
  if(!Number.isFinite(rebate)||rebate<0){
   setError('قيمة الخصم غير صحيحة.');return;
  }
  if(!Number.isFinite(Number(rate))||Number(rate)<=0){
   setError('سعر الصرف يجب أن يكون أكبر من صفر.');return;
  }
  if(rebate>0&&rebate*Number(rate)<0.005){
   setError('الخصم بعد تحويل العملة أقل من أصغر مبلغ محاسبي قابل للترحيل.');return;
  }
  if(targetType==='employee'||targetType==='supplier'){
   setError(targetType==='employee'?
    'اختيار الموظف جاهز؛ يلزم حساب ذمم أو سلف الموظفين المعتمد قبل ترحيل قبض الموظف.':
    'اختيار المورد جاهز؛ يلزم مسار تسوية ذمم الموردين المعتمد قبل إثبات قبض من مورد، لتجنب عكس أرصدة الموردين خطأً.');return;
  }
  // Current atomic receipt posts directly to the bank account.  Until a
  // separate cheques-in-collection register exists, post only a cheque that
  // has ALREADY cleared and is visible on the bank statement.
  if(paymentRoute==='cheque'&&(!chequeNumber.trim()||!chequeBank.trim()||
    !chequeDueDate||!paymentNote.trim()||chequeDueDate>date||!chequeClearedConfirmed)){
   setError('لا يُرحّل الشيك قبل التحصيل الفعلي. أدخل رقم الشيك والبنك والاستحقاق ومرجع تحصيل البنك، ثم أكّد ظهور المبلغ بكشف البنك. الشيكات المؤجلة في دفتر الشيكات برسم التحصيل.');return;
  }
  if(paymentRoute!=='cash'&&!selectedBank){
   setError('اختر صندوقًا بنكيًا أو محفظة للجزء غير النقدي.');return;
  }
  const typeCode=paymentRoute==='cash'?MAIN_CASH_TREASURY_CODE:bankCode;
  const treasury=treasuries.find(t=>t.accountCode===typeCode);
  if(!treasury){setError('الصندوق غير معرّف أو غير متاح.');return;}
  const method:PaymentVoucher['paymentMethod']=paymentRoute==='cheque'?'cheque':
   typeCode===MAIN_CASH_TREASURY_CODE?'cash':treasury.type==='digital_wallet'?'e_wallet':'bank_transfer';
  const current=currentVoucher;
  let chequeCorrectionReference:string|undefined;
  if(current&&(paymentRoute==='cheque'||current.paymentMethod==='cheque')){
   if(!voucherAmendmentUiEnabled()||!supportsStandaloneVoucherAmendment(current)||current.paymentMethod!=='cheque'||paymentRoute!=='cheque'||
     chequeNumber!==current.chequeNumber||chequeBank!==current.chequeBank||chequeDueDate!==current.chequeDueDate||
     typeCode!==current.treasuryAccountCode||currency!==(current.currency||'ILS')||partyId!==current.partyId){
    setError('لا يمكن تغيير هوية الشيك أو البنك أو الصندوق أو العميل أو العملة. استخدم دورة الشيكات المعتمدة.');return;
   }
   chequeCorrectionReference=window.prompt('أدخل المرجع الجديد من كشف البنك الذي يثبت التصحيح المالي للشيك المحصّل:')?.trim();
   if(!chequeCorrectionReference||chequeCorrectionReference.length<4){setError('مرجع إثبات تصحيح البنك مطلوب.');return;}
  }
  if(current&&targetType!==(
   current.partyType||(
    parties.find(p=>p.id===current.partyId)?.type==='supplier'?'supplier':'customer'
   ))){
   setError('تغيير جهة سند معتمد يتطلب تسوية مصدّقة للمستند الأصلي.');return;
  }
  if(!current&&targetType==='customer'&&(subName.trim()||selected.code==='CUST-0001')&&!selectedSub){setError('اختر حسابًا فرعيًا مسجلًا وتابعًا للعميل المحدد.');return;}
  if(current?.subCustomerId&&(partyId!==current.partyId||selectedSub?.id!==current.subCustomerId)){setError('تغيير الحساب الفرعي لسند معتمد يتطلب تسوية محاسبية.');return;}
  const appliedRate=Number(rate);
  const newVoucher:PaymentVoucher={
   id:current?.id||('vch-'+Date.now()),
   voucherNumber:current?.voucherNumber||'AUTO-RECEIPT',
   type:'receipt',date,partyId,partyName:selected.name,
   partyType:targetType,amount:entered,baseAmount:m(entered*appliedRate),
   discountAmount:rebate,baseDiscountAmount:m(rebate*appliedRate),
   paymentMethod:method,accountCode:targetType==='supplier'?'2101':'1201',
   treasuryAccountCode:typeCode,description:note.trim()||'قبض وتسديد حساب',
   currency,currencySymbol:symbol,exchangeRate:appliedRate,
   subCustomerId:selectedSub?.id,
   subCustomerName:selectedSub?.name||subName||undefined,
   paymentNotes:paymentNote.trim()||undefined,
   transferReference:paymentRoute==='bank'?paymentNote.trim()||undefined:undefined,
   chequeNumber:paymentRoute==='cheque'?chequeNumber.trim():undefined,
   chequeBank:paymentRoute==='cheque'?chequeBank.trim():undefined,
   chequeDueDate:paymentRoute==='cheque'?chequeDueDate:undefined
  };
  quickInFlight.current=true;
  setSaving(true);
  let confirmed:PaymentVoucher|null=null;
  try {
   if(current){
    const result=await amendReceiptVoucher(current.id,current,{
     partyId,date,description:newVoucher.description,amount:entered,currency,
     exchangeRate:appliedRate,discountAmount:rebate,paymentMethod:method,
     treasuryAccountCode:typeCode,subCustomerName:subName,
     transferReference:paymentNote,chequeCorrectionReference
    });
    if(!result.success)throw Error(result.message||'تعذّر تعديل سند القبض.');
    if(result.pending)window.alert('تم حفظ طلب التعديل محليًا في طابور المزامنة. لا تتغير الأرصدة أو النسخة المعتمدة حتى يؤكد الخادم التعديل.');
   }else{
    if(action==='save')await queueSettlementVoucher(newVoucher,'receipt');
    else confirmed=await createReceiptVoucherAtomic(newVoucher);
   }
  }catch(cause){
   // This catch covers ONLY the database confirmation path. An operation
   // after confirmation must never be displayed as a failed receipt save.
   setError(cause instanceof Error?cause.message:'تعذّر حفظ السند، لم يُؤكَّد ترحيله.');
   return;
  }finally{
   quickInFlight.current=false;
   setSaving(false);
  }
  // Only an approved voucher may be printed. Local saves have no serial yet.
  try{
   if(confirmed){
    setSavedVoucher(confirmed);
    if(action!=='save'){
     queuePostedVoucherOutput(confirmed.id,action);
     setSelectedVoucherForPrint(confirmed);
    }
   }
   posSound.playSuccessBeep();
   onClose();
  }catch(postSaveUiError){
   console.error('Receipt already committed; secondary UI action failed',postSaveUiError);
   setError('تم حفظ السند واعتماد قيوده في PostgreSQL. تعذّر إجراء لاحق في الشاشة؛ لا تُعد الحفظ منعًا للتكرار.');
  }
 };
 newShortcutRef.current=openFreshVoucher;
 saveShortcutRef.current=()=>{void submit('save');};
 if(quickTelegram)return <QuickVoucherFrame kind="receipt" onClose={saving?()=>{}:onClose} onSwitch={saving?undefined:onSwitchVoucherType} footer={<>
  <button type="button" disabled={saving} onClick={onClose}>إلغاء</button>
  <button type="button" disabled={saving} onClick={()=>void submit('save')} className="qv-save">{saving?'جارٍ الحفظ…':'حفظ'}</button>
  <button type="button" disabled={saving} onClick={()=>void submit('print')} className="qv-save">حفظ وطباعة</button><button type="button" disabled={saving} onClick={()=>void submit('pdf-single')} className="qv-pdf">حفظ PDF نسخة واحدة</button>
     <button type="button" disabled={saving} onClick={()=>void submit('pdf')} className="qv-pdf">حفظ PDF نسختين</button>
 </>}>
  <Q label="التاريخ"><DateInput aria-label="تاريخ السند" value={date} onChange={e=>setDate(e.target.value)}/></Q>
  <Q label="العملة"><select aria-label="العملة" value={currency} onChange={e=>{setCurrency(e.target.value);setRate(String(currencies.find(c=>c.code===e.target.value)?.rateAgainstBase||1));setBankCode('')}}>{currencies.map(c=><option key={c.code} value={c.code}>{c.code}</option>)}</select></Q>
  <Q wide label="العميل"><AutocompleteCombobox items={partyChoices} selectedId={partyId} value={selected?.name||''} entityType="customer" placeholder="اسم العميل أو الكود" onSelect={item=>{setPartyId(item.id);setSubName('')}} className="w-full"/></Q>
  {subCustomers.length>0&&<Q wide label="الفرعي"><AutocompleteCombobox items={subCustomers.map(p=>({id:p.id,name:p.name,code:p.code}))} value={subName} onChangeText={setSubName} onSelect={item=>setSubName(item.name)} entityType="general" showCode={false} placeholder="اختياري"/></Q>}
  <Q label="المبلغ"><input aria-label="المبلغ" type="number" inputMode="decimal" min="0" step=".01" placeholder="0.00" value={amount} onChange={e=>setAmount(e.target.value)}/></Q>
  <Q label="الخصم"><input aria-label="الخصم" type="number" inputMode="decimal" min="0" step=".01" value={discount} onChange={e=>setDiscount(e.target.value)}/></Q>
  {currency!==(settings.baseCurrencyCode||'ILS')&&<Q wide label="الصرف"><input aria-label="سعر الصرف" type="number" inputMode="decimal" min=".0001" step="any" value={rate} onChange={e=>setRate(e.target.value)}/></Q>}
<Q wide label="الدفع"><div className="qv-choice"><button type="button" aria-pressed={paymentRoute==='cash'} onClick={()=>setPaymentRoute('cash')}>نقدي</button><button type="button" aria-pressed={paymentRoute==='bank'} onClick={()=>{setPaymentRoute('bank');setBankCode('')}}>بنكي / محفظة</button><button type="button" aria-pressed={paymentRoute==='cheque'} onClick={()=>{setPaymentRoute('cheque');setBankCode('');setChequeClearedConfirmed(false);}}>شيك محصّل</button></div></Q>
  {paymentRoute!=='cash'&&<><Q wide label="الصندوق"><select aria-label="الصندوق" value={bankCode} onChange={e=>setBankCode(e.target.value)}><option value="">اختر الصندوق</option>{noncash.map(t=><option key={t.id} value={t.accountCode}>{t.name}</option>)}</select></Q><Q wide label={paymentRoute==='cheque'?'مرجع التحصيل البنكي *':'المرجع'}><input aria-label="مرجع الدفع" value={paymentNote} onChange={e=>setPaymentNote(e.target.value)} placeholder="اختياري"/></Q></>}
  {paymentRoute==='cheque'&&<><Q label="رقم الشيك"><input value={chequeNumber} onChange={e=>setChequeNumber(e.target.value)} placeholder="رقم الشيك المحصّل"/></Q><Q label="البنك"><input value={chequeBank} onChange={e=>setChequeBank(e.target.value)} placeholder="بنك الساحب"/></Q><Q label="الاستحقاق"><DateInput value={chequeDueDate} onChange={e=>setChequeDueDate(e.target.value)}/></Q><Q wide label="تأكيد التحصيل"><label className="flex gap-2 items-center"><input type="checkbox" checked={chequeClearedConfirmed} onChange={e=>setChequeClearedConfirmed(e.target.checked)}/>أؤكد وصول قيمة الشيك إلى الحساب البنكي فعليًا</label></Q></>}
  <Q wide label="البيان"><input aria-label="البيان" value={note} onChange={e=>setNote(e.target.value)} placeholder="دفعة على الحساب"/></Q>
  <div className="qv-summary qv-wide">قبل: <b>{settlement?.before.toFixed(2)??'—'} ₪</b>　بعد: <b>{remaining?.toFixed(2)??'—'} ₪</b><br/>تسوية: <b>{(Number.isFinite(entered+rebate)?entered+rebate:0).toFixed(2)} {symbol}</b>{paymentRoute==='cash'&&' · الصندوق النقدي الرئيسي'}</div>
  {hasCachedBalanceMismatch&&<div role="status" className="qv-wide qv-warning">اختلاف الرصيد المسجل؛ المعتمد هو الرصيد المثبت.</div>}
  {error&&<div role="alert" className="qv-wide qv-error">{error}</div>}
 </QuickVoucherFrame>;
 return (
 <div data-receipt-voucher-modal="true" className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/55 p-3 text-xs text-slate-800" dir="rtl">
  <section className={`w-full max-w-6xl bg-white border border-slate-300 rounded-2xl shadow-2xl ${onSwitchVoucherType?'max-h-[94dvh] overflow-y-auto':'overflow-hidden'}`}>
   <header className="flex items-center justify-between gap-3 px-5 py-3 bg-[#163e6a] text-white">
    <div className="flex items-center gap-2"><Receipt size={20}/>
     <div><h2 className="font-bold text-base">{currentVoucher?'تعديل سند القبض':'إضافة سند قبض جديد'}</h2>
      <p className="text-[11px] text-blue-100">ربط الجهة والسداد بالصناديق المعتمدة</p></div>
    </div>
    <div className="flex items-center gap-2 mr-auto flex-wrap">
     <button type="button" disabled={saving} onClick={openFreshVoucher}
      title="سند جديد دون حفظ التعديلات الحالية (Ctrl+N)" aria-keyshortcuts="Control+N"
      className="flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-500 px-3 py-2 font-bold disabled:opacity-50">
      <Plus size={15}/>جديد <kbd dir="ltr" className="text-[10px] text-blue-100">Ctrl+N</kbd>
     </button>
     <div className="flex items-center gap-1 rounded-md bg-blue-950/35 px-1.5 py-1" aria-label="التنقل بين سندات القبض المحفوظة">
      <button type="button" aria-label="السند السابق" title="السابق" disabled={saving||!navigation.previous}
       onClick={()=>browseReceipts('previous')}
       className="p-1.5 rounded hover:bg-blue-700 disabled:opacity-30 disabled:cursor-not-allowed"><ChevronRight size={17}/></button>
      <span className="min-w-[65px] text-center font-bold tabular-nums" dir="ltr" aria-live="polite"
       data-testid="receipt-voucher-counter">{navigation.position} / {navigation.total}</span>
      <button type="button" aria-label="السند التالي" title="التالي" disabled={saving||!navigation.next}
       onClick={()=>browseReceipts('next')}
       className="p-1.5 rounded hover:bg-blue-700 disabled:opacity-30 disabled:cursor-not-allowed"><ChevronLeft size={17}/></button>
     </div>
     <span className="text-[11px] text-blue-100 font-semibold" dir="ltr">
      {currentVoucher?displayVoucherNumber(currentVoucher,vouchers):'سند جديد'}
     </span>
    </div>
    {onSwitchVoucherType&&<button type="button" disabled={saving} onClick={onSwitchVoucherType} className="rounded bg-rose-700 px-2 py-2 font-bold text-white shrink-0">سند صرف</button>}
    <button onClick={onClose} disabled={saving} type="button" aria-label="إغلاق" className="p-1.5 rounded-lg hover:bg-blue-900/40 disabled:opacity-50"><X size={20}/></button>
   </header>
   <div className="p-4 space-y-3 bg-slate-50/70">
    <div className="grid grid-cols-1 md:grid-cols-[230px_120px_minmax(210px,1fr)_175px_145px] items-end gap-2">
     <div><label className={field}>الجهة</label><div className="flex bg-white border border-slate-300 rounded-md p-0.5 gap-0.5">
      {([['customer','عميل'],['supplier','مورد'],['employee','موظف']] as const).map(([key,name])=>
       <button key={key} type="button" onClick={()=>switchTarget(key)}
        className={'flex-1 px-1 py-2 rounded text-xs font-bold '+(targetType===key?'bg-blue-700 text-white':'text-slate-500 hover:bg-slate-100')}>{name}</button>)}
     </div></div>
     <div><label className={field}>الكود</label><input readOnly value={selected?.code||''} placeholder="—" className={box+' text-center bg-slate-100 font-mono font-semibold'}/></div>
     <div><label className={field}>اسم {targetType==='employee'?'الموظف':targetType==='supplier'?'المورد':'العميل'}</label>
      <AutocompleteCombobox
       items={partyChoices.map(item=>({id:item.id,name:item.name,code:item.code}))}
       selectedId={partyId} value={selected?.name||''}
       entityType={targetType==='employee'?'employee':targetType==='supplier'?'supplier':'customer'}
       placeholder="ابحث بالاسم أو الكود واختر..."
       onSelect={item=>{setPartyId(item.id);setSubName('');}}
       inputClassName="py-2 text-xs font-semibold" className="w-full"
      />
     </div>
     <div><label className={field}>الاسم الفرعي</label>
      <AutocompleteCombobox
       items={subCustomers.map(p=>({id:p.id,name:p.name,code:p.code}))}
       value={subName} selectedId={selectedSub?.id}
       onChangeText={setSubName}
       onSelect={item=>setSubName(item.name)}
       onQuickAdd={name=>setSubName(name.trim())}
       quickAddButtonLabel="استخدام الاسم المكتوب"
       entityType="general" showCode={false}
       placeholder="اكتب الاسم الفرعي أو اختر..."
       inputClassName="py-2 text-xs font-semibold" className="w-full"
      />
     </div>
     <div><label className={field}>التاريخ</label>
      <DateInput value={date} onChange={e=>setDate(e.target.value)} className={box+' font-mono'}/>
     </div>
    </div>

    <div><label className={field}>ملاحظة القبض</label>
     <input className={box} value={note} onChange={e=>setNote(e.target.value)}
      placeholder="تسديد كامل الحساب، دفعة على الحساب..."/>
    </div>

    <div className="grid grid-cols-2 md:grid-cols-[1.3fr_1fr_0.85fr_0.85fr_1.35fr] gap-2 items-end">
     <div><label className={field}>المبلغ المقبوض</label>
      <input type="number" min="0" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}
       placeholder="0.00" className={box+' font-mono font-bold text-base text-blue-800'}/></div>
     <div><label className={field}>العملة</label><select className={box} value={currency}
      onChange={e=>{setCurrency(e.target.value);setRate(String(currencies.find(c=>c.code===e.target.value)?.rateAgainstBase||1));}}>
      {currencies.map(c=><option value={c.code} key={c.code}>{c.name} ({c.code})</option>)}
     </select></div>
     <div><label className={field}>سعر الصرف</label><input type="number" min="0.0001" step="any"
      className={box+' font-mono'} value={rate} onChange={e=>setRate(e.target.value)}/></div>
     <div><label className={field}>خصم</label><input type="number" min="0" step="0.01"
      className={box+' font-mono'} value={discount} onChange={e=>setDiscount(e.target.value)}/></div>
     <div className="rounded-md bg-blue-50 px-3 py-2 border border-blue-200 text-blue-800">
      <span className="block text-[11px] font-semibold">الرصيد قبل هذا السند</span>
      <span className="font-bold text-sm tabular-nums" data-testid="receipt-balance-before">
       {selected?(settlement===null?'—':settlement.before.toFixed(2)+' ₪'):'اختر الجهة لعرض الرصيد'}
      </span>
      {currentVoucher&&settlement&&
       <span className="block text-[10px] mt-0.5 text-blue-700">
        يشمل إعادة أثر القبض الأصلي ({settlement.priorReceiptBase.toFixed(2)} ₪) للحساب فقط
       </span>}
     </div>
    </div>
    {rebate>0&&
     <div role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-900">
      الخصم المقبول ({rebate.toFixed(2)} {symbol}) يخفض مديونية العميل دون زيادة المبلغ المقبوض في البنك أو الصندوق.
     </div>}
    {hasCachedBalanceMismatch&&
     <div role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
      تنبيه: رصيد بطاقة العميل المسجل ({storedBalance?.toFixed(2)} ₪) يختلف عن الرصيد المثبت بالفواتير والسندات ({verifiedBalance?.toFixed(2)} ₪). لا يُعتمد الرصيد القديم للتحصيل.
     </div>}

    <div className="bg-white border border-slate-200 rounded-lg p-3">
     <div className="grid grid-cols-1 md:grid-cols-[minmax(220px,.85fr)_minmax(200px,1.2fr)_minmax(200px,1fr)] gap-3 items-end">
      <fieldset className="flex flex-wrap items-center gap-3 min-h-[38px]" aria-label="طريقة القبض">
       <legend className={field}>طريقة القبض</legend>
       <label className="flex items-center gap-2 cursor-pointer font-bold text-emerald-800">
        <input type="radio" name="receipt-payment-route" checked={paymentRoute==='cash'}
         onChange={()=>setPaymentRoute('cash')} className="w-4 h-4 accent-emerald-700"/>
        نقدًا
       </label>
       <label className="flex items-center gap-2 cursor-pointer font-bold text-blue-800">
        <input type="radio" name="receipt-payment-route" checked={paymentRoute==='bank'}
         onChange={()=>setPaymentRoute('bank')} className="w-4 h-4 accent-blue-700"/>
        بنكي
       </label>
       <label className="flex items-center gap-2 cursor-pointer font-bold text-amber-800">
        <input type="radio" name="receipt-payment-route" checked={paymentRoute==='cheque'}
         onChange={()=>{setPaymentRoute('cheque');setChequeClearedConfirmed(false);}}
         className="w-4 h-4 accent-amber-700"/>شيك محصّل
       </label>
      </fieldset>
      <div><label className={field}>الصندوق / المحفظة</label>
       <select value={paymentRoute!=='cash'?bankCode:''}
        onChange={e=>setBankCode(e.target.value)} disabled={paymentRoute==='cash'}
        className={box+' disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed'}>
        <option value="">{paymentRoute!=='cash'?'اختر الصندوق':'غير مطلوب للنقدي'}</option>
        {noncash.map(t=><option key={t.id} value={t.accountCode}>{t.accountCode} — {t.name}</option>)}
       </select>
      </div>
      <div><label className={field}>{paymentRoute==='cheque'?'مرجع التحصيل البنكي *':'إيصال / ملاحظة الدفع'}</label>
       <input className={box+' disabled:bg-slate-100 disabled:text-slate-400'}
        value={paymentRoute!=='cash'?paymentNote:''} disabled={paymentRoute==='cash'}
        onChange={e=>setPaymentNote(e.target.value)} placeholder="رقم الإيصال أو تفاصيل التحويل"/>
      </div>
     </div>
    </div>

    {paymentRoute==='cheque'&&<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3">
     <div><label className={field}>رقم الشيك</label><input className={box} value={chequeNumber} onChange={e=>setChequeNumber(e.target.value)} placeholder="الرقم"/></div>
     <div><label className={field}>البنك الساحب</label><input className={box} value={chequeBank} onChange={e=>setChequeBank(e.target.value)} placeholder="البنك"/></div>
     <div><label className={field}>تاريخ الاستحقاق</label><DateInput className={box} value={chequeDueDate} onChange={e=>setChequeDueDate(e.target.value)}/></div>
     <label className="md:col-span-3 flex items-center gap-2 text-xs font-semibold text-amber-900">
      <input type="checkbox" checked={chequeClearedConfirmed} onChange={e=>setChequeClearedConfirmed(e.target.checked)}/>
      تأكيد أن قيمة الشيك أُودعت وحُصّلت بالفعل في الحساب البنكي (لا تستخدم للشيكات تحت التحصيل)
     </label>
    </div>}
    {paymentRoute==='cheque'&&<div role="note" className="flex flex-wrap gap-2 items-center justify-between rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900">
     <span>هذا النموذج للشيك <b>المحصّل فعلًا</b> فقط. الشيك الوارد والمؤجل يسجل في دفتر الشيكات دون زيادة البنك.</span>
     <button type="button" disabled={saving} className="rounded bg-blue-700 px-3 py-2 font-bold text-white"
      onClick={()=>{
       if(window.confirm('الانتقال إلى دفتر الشيكات سيغلق سند القبض الحالي دون حفظ بياناته. هل تريد المتابعة؟')){
        onClose();setActiveTab('cheques');
       }
      }}>تسجيل شيك وارد/مؤجل في الدفتر</button>
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-100 border border-slate-200 p-2.5 rounded-md">
     <span className="font-semibold text-slate-600">طريقة القبض:
      <strong className="text-blue-800 mr-1">{paymentRoute==='cash'?'نقدًا':paymentRoute==='cheque'?'شيك محصّل':'بنكي'}</strong>
     </span>
     <span className="font-semibold text-slate-600">المبلغ المطلوب:
      <strong className="text-slate-900 mr-1">{Number.isFinite(entered)?entered.toFixed(2):'—'} {symbol}</strong>
     </span>
     <span className="font-semibold text-slate-600">الرصيد بعد التسوية:
      <strong className="text-emerald-700 mr-1" data-testid="receipt-balance-after">
       {remaining===null?'—':remaining.toFixed(2)+' ₪'}
      </strong>
      {currentVoucher&&settlement&&
       <small className="block text-[10px] text-slate-500 font-normal">
        {settlement.deltaFromCurrent===0?'لا تغيير على الرصيد الحالي':
         'فرق التعديل عن الرصيد الحالي: '+settlement.deltaFromCurrent.toFixed(2)+' ₪'}
       </small>}
     </span>
    </div>
    {error&&<div role="alert" className="bg-rose-50 p-2.5 border border-rose-200 text-rose-700 font-medium rounded-md">{error}</div>}
    {savedVoucher&&<div className="text-emerald-700 font-semibold">تم تأكيد السند {displayVoucherNumber(savedVoucher,vouchers)}</div>}
    <div className="text-[11px] text-slate-500 flex items-center gap-1"><Info size={13}/>
     المبلغ المقبوض يدخل مرة واحدة، والخصم يُسوى مع ذمم العميل بقيد مستقل. النقدي للصندوق الرئيسي، والبنكي يتطلب اختيار الصندوق. قبض الموردين والموظفين محمي من الترحيل غير المكتمل.
    </div>
   </div>
   <footer className="px-4 py-3 flex flex-wrap items-center justify-between bg-white border-t border-slate-200 gap-3">
    <button type="button" onClick={onClose} disabled={saving} className="rounded-md border border-slate-300 bg-white px-5 py-2.5 text-slate-700 font-bold disabled:opacity-50">إلغاء</button>
    <div className="flex flex-wrap items-center gap-2">
     <button disabled={saving} onClick={()=>void submit('print')} type="button"
      title={currentVoucher?'طباعة السند المحفوظ دون إعادة تسجيل أو حفظ أي تعديل غير معتمد':'اعتماد السند الجديد ثم فتح معاينة الطباعة'}
      className="flex items-center gap-2 bg-blue-100 text-blue-800 font-bold rounded-md px-5 py-2.5 disabled:opacity-50">
      <Printer size={16}/>{currentVoucher?'طباعة السند':'حفظ وطباعة'}
     </button>
     <button disabled={saving} onClick={()=>void submit('save')} type="button"
      aria-keyshortcuts="Control+S" title="حفظ السند (Ctrl+S)"
      className="flex items-center gap-2 bg-emerald-600 text-white font-bold rounded-md px-6 py-2.5 disabled:opacity-50">
      <Check size={16}/>{saving?'جارٍ الحفظ...':currentVoucher?'حفظ التعديل':'اعتماد سند القبض'}
      <kbd dir="ltr" className="text-[10px] font-normal opacity-90">Ctrl+S</kbd>
     </button>
     <button disabled={saving} onClick={()=>void submit('pdf-single')} type="button"
      title="حفظ السند رسميًا ثم تنزيل PDF مطابق للطباعة دون حفظ عملية ثانية"
      className="flex items-center gap-2 bg-slate-900 text-white font-bold rounded-md px-5 py-2.5 disabled:opacity-50">
      حفظ PDF نسخة واحدة
     </button>
     <button disabled={saving} onClick={()=>void submit('pdf')} type="button"
      title="حفظ السند رسميًا ثم تنزيل PDF مطابق للطباعة دون حفظ عملية ثانية"
      className="flex items-center gap-2 bg-slate-900 text-white font-bold rounded-md px-5 py-2.5 disabled:opacity-50">
      حفظ PDF نسختين
     </button>
    </div>
   </footer>
  </section>
 </div>
 );
};

