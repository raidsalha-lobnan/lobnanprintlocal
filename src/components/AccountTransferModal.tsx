import {ExpensesView} from './ExpensesView';
import type {ExpenseItem} from '../types';
import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import './AccountTransferModal.css';
import {clearingLegAmounts} from '../utils/clearingDiscounts';
import {clearingShortcut,type ClearingSaveAction} from '../utils/clearingActions';
import {useAccounting} from '../context/AccountingContext';
import type {AccountTransferPartyType,AccountTransferBalanceSide,DebtClearingRecord} from '../types';
import {authHeaders,getCurrentSessionToken,publicSyncApiUrl} from '../services/secureAuth';
import {fetchWithSyncDeadline} from '../sync-next/requestDeadline';
import {AutocompleteCombobox} from './common/AutocompleteCombobox';
import {subCustomerParentId,isInvoiceOnlySubCustomer} from '../utils/subCustomerIdentity';
import {calculateEmployeeTrueBalance,calculatePartyTrueBalance} from '../utils/statementGenerator';

export const transferTypeLabel=(type?:AccountTransferPartyType)=>type==='expense'?'مصروف':type==='employee'?'موظف':type==='supplier'?'مورد':'عميل';
type Endpoint={type:AccountTransferPartyType;id:string;subCustomerId?:string};
type Request={requestId:string;date:string;discountContract?:1;sourceDiscount?:number;targetDiscount?:number;source:Endpoint;target:Endpoint;amount:number;balanceSide:AccountTransferBalanceSide;reason:string;notes:string;replacesId?:string;newExpense?:Omit<ExpenseItem,'id'|'createdAt'>}|{requestId:string;date:string;discountContract?:1;reversesId:string;reason:string;notes:string};
const dateToday=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
const types:AccountTransferPartyType[]=['customer','supplier','employee'];
const fmt=(n:number)=>n.toFixed(2);
function readPending(key:string):Request|null{
 try{const value=JSON.parse(localStorage.getItem(key)||'null');return value?.requestId?value:null;}catch{return null;}
}
export function AccountTransferModal({onClose,onSaved,reverse,edit,defaultSource}:{key?:string;onClose:()=>void;onSaved:(r:DebtClearingRecord,action:ClearingSaveAction)=>void;reverse?:DebtClearingRecord;edit?:DebtClearingRecord;defaultSource?:Endpoint}){
 const {parties,employees,settings,currentUser,unifiedRepository,vouchers,employeeAdvances,
  employeeDeductions,employeeIncentives,invoices,purchases,purchaseReturns,salesReturns,payrollSheets,
  journalEntries,debtClearings,printOrders,expenses}=useAccounting();
 const pendingKey='lobnan_account_transfer_pending_v2:'+String(currentUser?.id||'none');
 const [pending,setPending]=useState<Request|null>(()=>readPending(pendingKey));
 const [source,setSource]=useState<Endpoint>(()=>pending&&'source' in pending?pending.source:edit?{type:edit.sourceType||'customer',id:edit.sourceId||edit.customerId,subCustomerId:edit.sourceSubCustomerId}:defaultSource||{type:'customer',id:''});
 const [target,setTarget]=useState<Endpoint>(()=>pending&&'target' in pending?pending.target:edit?{type:edit.targetType||'supplier',id:edit.targetId||edit.supplierId,subCustomerId:edit.targetSubCustomerId}:{type:'supplier',id:''});
 const [balanceSide,setBalanceSide]=useState<AccountTransferBalanceSide>(()=>pending&&'balanceSide' in pending?pending.balanceSide:edit?.balanceSide||'debit');
 const [amount,setAmount]=useState(()=>pending&&'amount' in pending?String(pending.amount):String(reverse?.expenseNativeAmount||edit?.expenseNativeAmount||reverse?.amount||edit?.amount||''));
 const [sourceDiscount,setSourceDiscount]=useState(()=>pending&&'source' in pending?String(pending.sourceDiscount??''):String(edit?.sourceDiscount??''));
 const [targetDiscount,setTargetDiscount]=useState(()=>pending&&'target' in pending?String(pending.targetDiscount??''):String(edit?.targetDiscount??''));
 const [date,setDate]=useState(pending?.date||edit?.date||dateToday());
 const [reason,setReason]=useState(pending?.reason||(reverse?'عكس سند '+reverse.clearingNumber:edit?.reason||''));
 const [notes,setNotes]=useState(pending?.notes||edit?.notes||'');
 const [busy,setBusy]=useState(false);
 const [newDraft,setNewDraft]=useState<{request:Extract<Request,{source:Endpoint}>;action:ClearingSaveAction}|null>(null);
 const submitting=useRef(false);
 const formRef=useRef<HTMLFormElement>(null);
 const [error,setError]=useState('');
 const [sourceSearch,setSourceSearch]=useState(()=>parties.find(x=>x.id===source.id)?.name||employees.find(x=>x.id===source.id)?.name||'');
 const [targetSearch,setTargetSearch]=useState(()=>parties.find(x=>x.id===target.id)?.name||employees.find(x=>x.id===target.id)?.name||expenses.find(x=>x.id===target.id)?.beneficiary||'');
 const [sourceSubSearch,setSourceSubSearch]=useState(()=>parties.find(x=>x.id===source.subCustomerId)?.name||'');
 const [targetSubSearch,setTargetSubSearch]=useState(()=>parties.find(x=>x.id===target.subCustomerId)?.name||'');
 const options=(type:AccountTransferPartyType)=>{
  if(type==='expense')return [...(!edit?[{id:'new-expense',name:'+ إنشاء مصروف جديد',code:'جديد'}]:[]),...expenses.filter(e=>e.expensePostingVersion===1&&e.status!=='reversed'&&((e.remainingAmount||0)>0||e.id===edit?.targetId)).map(e=>({id:e.id,name:(e.invoiceNumber||e.id)+' — '+e.categoryName+' — '+e.beneficiary,code:e.invoiceNumber||e.id}))];
  if(type==='employee')return employees.map(e=>({id:e.id,name:e.name,code:e.code}));
  return parties.filter(p=>(p.type===type||p.type==='both')&&!p.isSubCustomer&&p.code!=='CUST-0001')
    .map(p=>({id:p.id,name:p.name,code:p.code}));
 };
 const getBalance=(p:Endpoint)=>{
  if(!p.id)return null;
  if(p.type==='expense'&&p.id==='new-expense')return null;
  if(p.type==='expense')return -(expenses.find(e=>e.id===p.id)?.baseRemainingAmount||0);
  if(p.type==='employee'){
   const emp=employees.find(e=>e.id===p.id);
   return emp?-calculateEmployeeTrueBalance(emp,vouchers,employeeAdvances,employeeDeductions,employeeIncentives,
    invoices,purchases,purchaseReturns,salesReturns,payrollSheets,journalEntries,debtClearings):null;
  }
  const main=parties.find(x=>x.id===p.id);
  if(main&&p.subCustomerId){
   const subs=parties.filter(x=>x.isSubCustomer&&subCustomerParentId(x)===main.id);
   return calculatePartyTrueBalance(main,invoices,vouchers,purchases,purchaseReturns,salesReturns,printOrders,journalEntries,debtClearings,p.subCustomerId,subs);
  }
  return main?.balance??null;
 };
 const numeric=Number(amount);
 const newExpenseTarget=target.type==='expense'&&target.id==='new-expense';
 const expense=target.type==='expense'?expenses.find(e=>e.id===target.id):undefined;
 const expenseDue=(expense?.remainingAmount||0)+(edit?.targetId===expense?.id?(edit?.expenseNativeAmount||0):0);
 const expenseBaseDue=(expense?.baseRemainingAmount||0)+(edit?.targetId===expense?.id?(edit?.amount||0):0);
 const baseNumeric=expense?(numeric===expenseDue?expenseBaseDue:Math.round(numeric*(expense.exchangeRate||1)*100)/100):numeric;
 const validAmount=Number.isFinite(numeric)&&numeric>0&&numeric<1e12&&Math.abs(numeric*100-Math.round(numeric*100))<0.00001;
 const discountNumber=(v:string)=>v.trim()===''?0:Number(v);
 const sourceDiscountNumber=discountNumber(sourceDiscount),targetDiscountNumber=discountNumber(targetDiscount);
 const validDiscount=(n:number)=>Number.isFinite(n)&&n>=0&&n<1e12&&Math.abs(n*100-Math.round(n*100))<0.00001&&(numeric+n<1e12);
 const discountSupported=(p:Endpoint)=>target.type!=='expense'&&(p.type==='customer'||p.type==='supplier');
 const same=(source.type==='employee')===(target.type==='employee')&&source.id===target.id&&!(source.type==='customer'&&target.type==='customer'&&String(source.subCustomerId||'')!==String(target.subCustomerId||''));
 const locked=!!pending||busy;
 const balanceText=(n:number|null)=>n===null?'—':fmt(Math.abs(n))+' '+settings.currency+' '+(n>0?'مدين':n<0?'دائن':'');
 const endpointControl=(p:Endpoint,set:(v:Endpoint)=>void,search:string,setSearch:(v:string)=>void,side:'source'|'target')=>{
  const discount=side==='source'?sourceDiscount:targetDiscount,setDiscount=side==='source'?setSourceDiscount:setTargetDiscount;
  const n=side==='source'?sourceDiscountNumber:targetDiscountNumber;
  const balance=getBalance(p),sign=(balanceSide==='debit'?-1:1)*(side==='source'?1:-1);
  const other=side==='source'?target:source;
  const includesOther=p.id&&p.id===other.id&&(p.type==='employee')===(other.type==='employee')&&(p.type==='expense')===(other.type==='expense')&&(!p.subCustomerId||p.subCustomerId===other.subCustomerId);
  const delta=sign*(baseNumeric+n)-(includesOther?sign*(baseNumeric+(side==='source'?targetDiscountNumber:sourceDiscountNumber)):0);
  // Current balances already include the edited clearing. Undo its OLD signed
  // effect for this exact account/allocation before previewing the replacement.
  const oldEffect=()=>{
   if(!edit||pending)return 0;
   const legs=clearingLegAmounts(edit),direction=edit.balanceSide==='credit'?1:-1;
   const matches=(type:AccountTransferPartyType|undefined,id:string|undefined,sub?:string)=>
    id===p.id&&(type==='employee')===(p.type==='employee')&&(type==='expense')===(p.type==='expense')&&(!p.subCustomerId||p.subCustomerId===sub);
   return (matches(edit.sourceType,edit.sourceId,edit.sourceSubCustomerId)?direction*legs.sourceTotal:0)
     -(matches(edit.targetType,edit.targetId,edit.targetSubCustomerId)?direction*legs.targetTotal:0);
  };
  const list=options(p.type);
  const subSearch=side==='source'?sourceSubSearch:targetSubSearch;
  const setSubSearch=side==='source'?setSourceSubSearch:setTargetSubSearch;
  const subs=p.type==='customer'&&p.id?parties.filter(x=>x.isSubCustomer&&subCustomerParentId(x)===p.id&&!isInvoiceOnlySubCustomer(x)).map(x=>({id:x.id,name:x.name,code:x.code})):[];
  return <div className="transfer-party rounded-lg border bg-slate-50">
   <strong>{side==='source'?'الطرف الأول — من حساب':'الطرف الثاني — إلى حساب'}</strong>
   <div className="transfer-party-types flex gap-1">{(side==='target'&&source.type==='customer'?[...types,'expense' as const]:types).map(t=><button type="button" key={t} disabled={locked} onClick={()=>{set({type:t,id:t==='expense'&&!edit?'new-expense':''});setSearch(t==='expense'&&!edit?'+ إنشاء مصروف جديد':'');setSubSearch('');if(t==='expense'){setBalanceSide('debit');setSourceDiscount('');setTargetDiscount('');}else if(t==='employee')setDiscount('');if(side==='source'&&t!=='customer'&&target.type==='expense'){setTarget({type:'supplier',id:''});setTargetSearch('');}}}
    className={'flex-1 rounded border px-1 py-1 font-bold '+(t===p.type?'bg-indigo-600 text-white':'bg-white')}>{transferTypeLabel(t)}</button>)}</div>
   <AutocompleteCombobox items={list} selectedId={p.id} value={locked||p.type==='expense'&&p.id?(list.find(x=>x.id===p.id)?.name||search):search}
    entityType={p.type==='expense'?'general':p.type} showCode={false} allowQuickAdd={false} disabled={locked}
    placeholder={'اكتب اسم '+transferTypeLabel(p.type)+' أو الكود...'}
    onChangeText={text=>{setSearch(text);if(text!==list.find(x=>x.id===p.id)?.name){set({type:p.type,id:''});setSubSearch('');}}}
    onSelect={opt=>{set({type:p.type,id:opt.id});setSearch(opt.name);setSubSearch('');}}/>
   {p.type==='customer'&&<AutocompleteCombobox items={subs} selectedId={p.subCustomerId||''}
    value={locked?(subs.find(x=>x.id===p.subCustomerId)?.name||subSearch):subSearch}
    entityType="customer" showCode={false} allowQuickAdd={false} disabled={locked||!p.id}
    placeholder="العميل الفرعي (اختياري)"
    onChangeText={text=>{setSubSearch(text);if(text!==subs.find(x=>x.id===p.subCustomerId)?.name)set({...p,subCustomerId:undefined});}}
    onSelect={opt=>{set({...p,subCustomerId:opt.id||undefined});setSubSearch(opt.name);}}/>}
   <label className="transfer-field">خصم {side==='source'?'الطرف الأول':'الطرف الثاني'} ({settings.currency})
    <input type="number" min="0" step="0.01" inputMode="decimal" disabled={locked||!discountSupported(p)}
      value={discount} onChange={e=>setDiscount(e.target.value)} placeholder="0.00" className="block w-full rounded border bg-white p-2"/>
   </label>
   {validAmount&&validDiscount(n)&&n>0&&<div className="text-indigo-800">إجمالي تسوية هذا الطرف: <b>{fmt(baseNumeric+n)} {settings.currency}</b></div>}
   <div className="transfer-balances"><div>الرصيد الحالي: <b>{balanceText(balance)}</b></div>
   <div>الرصيد المتوقع: <b>{balanceText(balance===null||!validAmount||!validDiscount(n)?null:balance-oldEffect()+delta)}</b></div></div>
  </div>;
 };
 const reversal=!!reverse||!!(pending&&'reversesId' in pending);
 const submit=async(e:React.FormEvent)=>{
  e.preventDefault();
  if(submitting.current||busy)return;
  const native=e.nativeEvent as SubmitEvent;
  const selected=(native.submitter as HTMLElement|null)?.dataset.clearingAction;
  const action:ClearingSaveAction=reversal?'save':selected==='print'||selected==='pdf'||selected==='save'?selected:'save';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)){setError('يرجى تحديد تاريخ صحيح.');return;}
  if(!currentUser?.id){setError('يرجى تسجيل الدخول أولاً');return;}
  if(!pending&&!reverse){
   if(!source.id){setError('يرجى اختيار حساب الطرف الأول.');return;}
   if(!target.id){setError('يرجى اختيار حساب الطرف الثاني.');return;}
   if(sourceSubSearch.trim()&&!source.subCustomerId){setError('يرجى اختيار العميل الفرعي للطرف الأول من القائمة أو إفراغ خانته.');return;}
   if(targetSubSearch.trim()&&!target.subCustomerId){setError('يرجى اختيار العميل الفرعي للطرف الثاني من القائمة أو إفراغ خانته.');return;}
   if(same){setError('يجب اختيار حسابين مختلفين لإجراء المقاصة.');return;}
   if(target.type==='expense'&&(source.type!=='customer'||balanceSide!=='debit'||(!newExpenseTarget&&(!expense||numeric>expenseDue)))){setError('اختر مصروفاً مستحقاً وأدخل مبلغاً لا يتجاوز المتبقي.');return;}
   if(!validAmount){setError('يرجى إدخال مبلغ صحيح أكبر من صفر، وبحد أقصى منزلتين عشريتين.');return;}
   if(!validDiscount(sourceDiscountNumber)||!validDiscount(targetDiscountNumber)){setError('يرجى إدخال خصم صحيح غير سالب لكل طرف وبحد أقصى منزلتين عشريتين.');return;}
   if(sourceDiscountNumber&&!discountSupported(source)||targetDiscountNumber&&!discountSupported(target)){setError('خصومات المقاصة متاحة لحسابات العملاء والموردين فقط، لا للمصروفات أو الموظفين.');return;}
   if(!reason.trim()){setError('البيان مطلوب: يرجى كتابة بيان التحويل قبل اعتماد المقاصة.');document.getElementById('account-transfer-reason')?.focus();return;}
  }
  if(!pending&&!newExpenseTarget&&!window.confirm(edit?'سيتم عكس السند القديم واعتماد البديل معاً. هل تؤكد التعديل؟':reverse?'سيُنشأ قيد عكسي مستقل دون حذف القيد الأصلي. هل تريد المتابعة؟':'هل تؤكد اتجاه التحويل والمبلغ؟ سيُرحّل قيد متوازن دون حركة نقدية.'))return;
  const discountContract: {discountContract?:1}=(sourceDiscountNumber>0||targetDiscountNumber>0||edit?.transferVersion===3||reverse?.transferVersion===3)?{discountContract:1}:{};
  const request:Request=pending||(reverse?
   {requestId:crypto.randomUUID(),date,...discountContract,reversesId:reverse.id,reason,notes}:
   {requestId:crypto.randomUUID(),date,source,target,amount:numeric,balanceSide,reason,notes,...discountContract,...(sourceDiscountNumber||targetDiscountNumber?{sourceDiscount:sourceDiscountNumber,targetDiscount:targetDiscountNumber}:{}),...(edit?{replacesId:edit.id}:{})});
  if(!pending&&newExpenseTarget&&'source' in request){setNewDraft({request,action});return;}
  await sendRequest(request,action);
 };
 const sendRequest=async(request:Request,action:ClearingSaveAction)=>{
  if(submitting.current)return;
  try{
   // The immutable request is stored BEFORE transmission; a lost response
   // is retried using the same key rather than creating a second journal.
   localStorage.setItem(pendingKey,JSON.stringify(request));
   if(localStorage.getItem(pendingKey)!==JSON.stringify(request))throw Error('LOCAL_REQUEST_NOT_PERSISTED');
  }catch{setError('تعذر حفظ طلب الاسترداد محلياً؛ لم يتم الإرسال.');return;}
  submitting.current=true;setPending(request);setBusy(true);setError('');
  try{
   const base=publicSyncApiUrl(),token=getCurrentSessionToken();
   if(!token)throw Error('SESSION_LOGIN_REQUIRED');
   const response=await fetchWithSyncDeadline(base+'/api/v1/account-transfers'+(request.discountContract===1?'/discounts-v1':''),{
    method:'POST',headers:{...authHeaders(base,token),'Content-Type':'application/json'},
    body:JSON.stringify(request),cache:'no-store'
   },25000);
   const result=await response.json().catch(()=>({code:'INVALID_SERVER_REPLY'}));
   if(!response.ok){
    if(!pending&&response.status===422&&'source' in request&&request.newExpense&&['EXPENSE_CLEARING_DRAFT_INVALID','EXPENSE_CLEARING_DRAFT_REQUIRED','EXPENSE_CLEARING_EXCEEDS_DUE','ACCOUNT_TRANSFER_INVALID_TEXT'].includes(result.code)){try{localStorage.removeItem(pendingKey);}catch{}setPending(null);setError('لم تُعتمد العملية؛ راجع بيانات المصروف والمقاصة. '+result.code);return;}
    if(response.status===422&&['ACCOUNT_TRANSFER_DISCOUNT_INVALID','ACCOUNT_TRANSFER_DISCOUNT_PARTY_UNSUPPORTED','ACCOUNT_TRANSFER_DISCOUNT_CONTRACT_INVALID'].includes(result.code)){try{localStorage.removeItem(pendingKey);}catch{}setPending(null);setError('تم رفض الخصم قبل الترحيل، راجع القيم. '+result.code);return;}
    if(response.status===404&&result.code==='NOT_FOUND')throw Error('ACCOUNT_TRANSFER_ROUTE_UNAVAILABLE');
    throw Error(String(result.code||response.status));
   }
   const record=result.record as DebtClearingRecord;
   if(result.commandId!=='account-transfer-'+request.requestId||record?.id!=='clr-transfer-'+request.requestId||
      ![2,3].includes(record.transferVersion??0)||!record.journalEntryId||
      ('source' in request&&((record.sourceDiscount??0)!==(request.sourceDiscount??0)||(record.targetDiscount??0)!==(request.targetDiscount??0))))throw Error('ACCOUNT_TRANSFER_RECEIPT_MISMATCH');
   // A confirmed PostgreSQL response is the only success path.
   try{localStorage.removeItem(pendingKey);}catch{}
   setPending(null);unifiedRepository?.requestSync();onSaved(record,action);
  }catch(err){
   setError(String(err).includes('ACCOUNT_TRANSFER_ROUTE_UNAVAILABLE')
    ?'خادم المزامنة لا يدعم مسار اعتماد المقاصة الحالي. يلزم تحديث خدمة الخادم، وليس تعديل المبلغ أو البيان. الطلب محفوظ محلياً؛ بعد تحديث الخادم اضغط إعادة محاولة الاعتماد بنفس الطلب.'
    :'لم يتأكد اعتماد العملية. بقي الطلب محفوظاً على هذا الجهاز؛ أعد المحاولة بنفس الطلب بعد الاتصال. '+String(err));
  }finally{submitting.current=false;setBusy(false);}
 };
 useEffect(()=>{
  const handler=(event:KeyboardEvent)=>{
   const action=clearingShortcut(event);
   if(!action||event.isComposing||newDraft)return;
   event.preventDefault();event.stopImmediatePropagation();
   if(event.repeat||submitting.current||busy||(reversal&&action!=='save'))return;
   const button=formRef.current?.querySelector<HTMLButtonElement>('[data-clearing-action="'+action+'"]');
   button?.click();
  };
  window.addEventListener('keydown',handler,true);
  return ()=>window.removeEventListener('keydown',handler,true);
 },[busy,reversal,newDraft]);
 if(newDraft)return createPortal(<ExpensesView clearingDraft={{date:newDraft.request.date,amount:newDraft.request.amount,customerName:parties.find(p=>p.id===newDraft.request.source.id)?.name||sourceSearch,reason:newDraft.request.reason,notes:newDraft.request.notes,onCancel:()=>setNewDraft(null),onSubmit:async data=>{const draft=newDraft;setNewDraft(null);await sendRequest({...draft.request,newExpense:data},draft.action);}}}/>,document.body);
 return createPortal(<div dir="rtl" className="account-transfer-overlay fixed inset-0 z-[100] bg-slate-900/60">
  <form ref={formRef} onSubmit={submit} role="dialog" aria-modal="true" aria-label="المقاصة والتحويل بين الحسابات" data-no-modal-expand className="account-transfer-form rounded-xl bg-white text-xs shadow-xl">
   <div className="transfer-header flex justify-between items-center"><h3 className="font-bold text-base">{edit?'تعديل سند '+edit.clearingNumber:reverse?'إلغاء سند مقاصة':'سند مقاصة وتحويل حسابات'}</h3><button type="button" onClick={onClose} disabled={busy}>إغلاق ✕</button></div>
   <div className="transfer-body">
   {pending&&defaultSource&&'source' in pending&&
     (pending.source.id!==defaultSource.id||pending.source.subCustomerId!==defaultSource.subCustomerId)&&
     <p role="alert" className="transfer-notice rounded border border-rose-300 bg-rose-50">هناك مقاصة غير مكتملة لطرف مختلف محفوظة باسم هذا المستخدم. حفاظًا على القيد السابق ستُعرض المقاصة المعلقة أولاً، وليس العميل الذي طلبته. أكملها أو راجعها قبل فتح مقاصة جديدة.</p>}
   {edit&&!pending&&<p className="transfer-notice rounded border border-amber-300 bg-amber-50">سيعكس النظام السند السابق ويرحّل البديل في معاملة واحدة. الرصيد المتوقع يأخذ عكس السند السابق بالحسبان.</p>}
   {pending&&<p className="transfer-notice rounded border border-amber-300 bg-amber-50">يوجد طلب محفوظ لم يتأكد اعتماده بعد. إعادة المحاولة تستخدم المعرف نفسه؛ لن تنشئ قيداً ثانياً.</p>}
   {!reverse&&!(pending&&'reversesId' in pending)&&<>
    <div className="transfer-parties">{endpointControl(source,setSource,sourceSearch,setSourceSearch,'source')}{endpointControl(target,setTarget,targetSearch,setTargetSearch,'target')}</div>
    <p className="transfer-balance-hint text-slate-500">الخصم مستقل لكل طرف ويضاف إلى مبلغ تسويته؛ لا حركة نقدية. الأرصدة حسب بيانات الجهاز.</p>
    <div className="transfer-amount-row">
    <button type="button" disabled={locked||target.type==='expense'} onClick={()=>{setSource(target);setTarget(source);setSourceSearch(targetSearch);setTargetSearch(sourceSearch);setSourceSubSearch(targetSubSearch);setTargetSubSearch(sourceSubSearch);setSourceDiscount(targetDiscount);setTargetDiscount(sourceDiscount);}} className="rounded border px-2 py-1">عكس الطرفين ⇄</button>
    <div className="transfer-direction flex flex-wrap gap-2 items-center"><label>نوع الرصيد المنقول:</label>
     <label><input type="radio" disabled={locked} checked={balanceSide==='debit'} onChange={()=>setBalanceSide('debit')}/> مدين</label>
     <label><input type="radio" disabled={locked||target.type==='expense'} checked={balanceSide==='credit'} onChange={()=>setBalanceSide('credit')}/> دائن</label>
    </div>
    <label className="transfer-field">المبلغ ({newExpenseTarget?'عملة المصروف':expense?.currency||settings.currency})<input type="number" min="0.01" step="0.01" disabled={locked} value={amount} onChange={e=>setAmount(e.target.value)} className="block w-full rounded border p-2"/></label>
   <label className="transfer-field">التاريخ<input type="date" required disabled={locked} value={date} onChange={e=>setDate(e.target.value)} className="block w-full rounded border p-2"/></label>
    </div>
    {newExpenseTarget&&<div className="text-xs text-indigo-700">سيتم فتح فاتورة مصروف جديدة بعد الضغط على اعتماد وحفظ لتحديد النوع والمستفيد والعملة والبنود.</div>}
    {expense&&<div className="text-xs">متبقي المصروف: {fmt(expenseDue)} {expense.currency||'ILS'} | المعادل المحاسبي: {fmt(baseNumeric||0)} ₪</div>}
    {!newExpenseTarget&&source.id&&target.id&&validAmount&&!same&&<div className="transfer-notice rounded bg-blue-50">
     <b>معاينة القيد:</b> مدين {transferTypeLabel((balanceSide==='debit'?target:source).type)} — {fmt(baseNumeric)} | دائن {transferTypeLabel((balanceSide==='debit'?source:target).type)} — {fmt(baseNumeric)}
    </div>}
   </>}
   {(reverse||(pending&&'reversesId' in pending))&&<p className="rounded bg-amber-50 p-2">سيتم عكس السند {reverse?.clearingNumber||('reversesId' in (pending||{})?(pending as {reversesId:string}).reversesId:'')} بقيد مستقل.</p>}

   {reversal&&<label className="transfer-field">التاريخ<input type="date" required disabled={locked} value={date} onChange={e=>setDate(e.target.value)} className="block w-full rounded border p-2"/></label>}
   <div className="transfer-description-row">
   <label className="transfer-field"><span>البيان {!reverse&&<span className="text-red-600 font-bold">(مطلوب) *</span>}</span><input id="account-transfer-reason" aria-required={!reverse} aria-invalid={!reverse&&!reason.trim()&&error.startsWith('البيان مطلوب')} disabled={locked} value={reason} placeholder="اكتب بيان التحويل" onChange={e=>{setReason(e.target.value);if(error.startsWith('البيان مطلوب'))setError('');}} className={'block w-full rounded border p-2 '+(!reverse&&!reason.trim()&&error.startsWith('البيان مطلوب')?'border-red-500 bg-rose-50':'')}/></label>
   <label className="transfer-field">ملاحظات<textarea rows={2} disabled={locked} value={notes} onChange={e=>setNotes(e.target.value)} className="block w-full rounded border p-2"/></label>
   </div>
   {reverse?.transferVersion===3&&<p className="transfer-notice text-slate-700">سيعكس الإلغاء مبلغ المقاصة وخصم الطرف الأول ({fmt(reverse.sourceDiscount??0)}) وخصم الطرف الثاني ({fmt(reverse.targetDiscount??0)}) دون حذف القيد الأصلي.</p>}
   {error&&<div role="alert" className="transfer-notice rounded bg-rose-50 text-rose-800">{error}</div>}
   </div>
   <div className="transfer-footer flex flex-wrap gap-2 justify-start items-center">
    <button type="submit" data-clearing-action="save" title="Ctrl + S" disabled={busy} className="rounded bg-indigo-700 text-white px-3 py-2 font-bold disabled:opacity-50">{busy?'جاري التحقق من الاعتماد...':reversal?'تأكيد الإلغاء':pending?'إعادة محاولة الاعتماد والحفظ':'اعتماد وحفظ'} <kbd dir="ltr" className="text-[10px] opacity-80">Ctrl+S</kbd></button>
    {!reversal&&<>
     <button type="submit" data-clearing-action="print" title="Alt + S" disabled={busy} className="rounded bg-blue-700 text-white px-3 py-2 font-bold disabled:opacity-50">حفظ وطباعة <kbd dir="ltr" className="text-[10px] opacity-80">Alt+S</kbd></button>
     <button type="submit" data-clearing-action="pdf" title="Ctrl + Alt + S" disabled={busy} className="rounded bg-emerald-700 text-white px-3 py-2 font-bold disabled:opacity-50">حفظ وإنشاء PDF <kbd dir="ltr" className="text-[10px] opacity-80">Ctrl+Alt+S</kbd></button>
    </>}
    <button type="button" disabled={busy} onClick={onClose} className="rounded border px-3 py-2">إغلاق</button>
   </div>
  </form>
 </div>,document.body);
}
