import {ChequePrintDocument} from './ChequePrintDocument';
import {EntitySelect} from './common/EntitySelect';
import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {BookOpenCheck,CheckCircle2,Clock3,FileWarning,Landmark,Plus,Search,ArrowLeftRight} from 'lucide-react';
import {useAccounting} from '../context/AccountingContext';
import type {ChequeRecord,ChequeStatus,Party} from '../types';
import {eligibleChequeBanks} from '../utils/chequeBankEligibility';
import {defaultCurrencies} from '../utils/currencies';
import type {JsonObject,LocalView} from '../sync-next/types';

type Mode='receive'|'issue';
type ActionKind='deposit'|'endorse'|'clear_incoming'|'clear_endorsed'|'return_incoming'|'reaccept'|
  'deliver'|'clear_outgoing'|'return_outgoing'|'cancel_draft'|'reverse_clearance';
const actionByState:Record<ChequeStatus,ActionKind[]>={
 held:['deposit','endorse','return_incoming'],
 deposited:['clear_incoming','return_incoming'],
 endorsed:['clear_endorsed','return_incoming'],
 collected:['reverse_clearance'],endorsed_collected:['reverse_clearance'],
 draft:['deliver','cancel_draft'],
 delivered:['clear_outgoing','return_outgoing'],
 paid:['reverse_clearance'],returned:['reaccept'],cancelled:[]
};
const actionTitle:Record<ActionKind,string>={
 reverse_clearance:'عكس التحصيل البنكي المثبت',
 reaccept:'إعادة استلام الشيك المرتجع إلى الخزنة',
 deposit:'إيداع الشيك في البنك برسم التحصيل',
 endorse:'تظهير وتسليم الشيك إلى مورد',
 clear_incoming:'اعتماد تحصيل الشيك من البنك',
 clear_endorsed:'تأكيد تحصيل الشيك المظهّر لدى المورد',
 return_incoming:'إرجاع الشيك وإعادة فتح الذمم',
 deliver:'تسليم الشيك الصادر للمورد',
 clear_outgoing:'تأكيد خصم الشيك من بنكنا',
 return_outgoing:'إرجاع الشيك الصادر وإعادة فتح ذمة المورد',
 cancel_draft:'إلغاء مسودة الشيك غير المسلّم'
};
const statusText:Record<ChequeStatus,string>={
 held:'شيك بالخزنة',deposited:'مودع برسم التحصيل',
 endorsed:'مظهّر لمورد',collected:'محصّل بنكيًا',
 endorsed_collected:'تحصّل لدى المورد',
 draft:'مسودة شيك صادر',delivered:'صادر غير مصروف',
 paid:'مصروف من البنك',returned:'شيك مرتجع',cancelled:'مسودة ملغاة'
};
const terminal=new Set<ChequeStatus>(['collected','endorsed_collected','paid','returned','cancelled']);
const holderLabel=(type?:string|null)=>type==='customer'?'عميل':type==='employee'?'موظف':type==='expense'?'مصروف مستحق':'مورد';
const statusLabel=(v:ChequeRecord)=>v.status==='endorsed'&&v.holderType&&v.holderType!=='supplier'?
  'مظهّر إلى '+holderLabel(v.holderType):statusText[v.status];
const fmt=(n:number)=>n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const short=(s?:string|null)=>s||'—';
const today=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
const style='min-h-[38px] w-full rounded border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-300';
const label='mb-1 block text-xs font-semibold text-slate-700';
const id=()=>crypto.randomUUID();
type Row=LocalView&{value:ChequeRecord|null};
type Draft={
 mode:Mode;date:string;dueDate:string;chequeNumber:string;bankName:string;drawerName:string;
 partyId:string;bankTreasuryCode:string;amount:string;currency:string;exchangeRate:string;nonTransferable:boolean;notes:string;
};
const blank=(mode:Mode='receive',drawer=''):Draft=>({
 mode,date:today(),dueDate:today(),chequeNumber:'',bankName:'',drawerName:drawer,
 partyId:'',bankTreasuryCode:'',amount:'',currency:'ILS',exchangeRate:'1',nonTransferable:false,notes:''
});
const partiesFor=(parties:Party[],kind:'supplier'|'customer')=>parties
 .filter(p=>['both',kind].includes(p.type)&&!(p as Party&{_deleted?:boolean})._deleted&&
  !(p as Party&{deletedAt?:string}).deletedAt&&(p as Party&{status?:string}).status!=='inactive')
 .sort((a,b)=>(a.code||'').localeCompare(b.code||'','en',{numeric:true}));

export const ChequesView:React.FC=()=>{
 const {unifiedRepository,parties,treasuries,vouchers,currencies,employees,expenses,activeBranchId,settings,forceSyncNow}=useAccounting();
 const [records,setRecords]=useState<Row[]>([]);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [submitting,setSubmitting]=useState(false);
 const busyRef=useRef(false);
 const [filter,setFilter]=useState<'all'|'incoming'|'outgoing'>('all');
 const [query,setQuery]=useState('');
 const [selectedId,setSelectedId]=useState('');
 const [printCheque,setPrintCheque]=useState<ChequeRecord|null>(null);
 const [creating,setCreating]=useState(false);
 const [draft,setDraft]=useState<Draft>(()=>blank());
 const [selectedAction,setSelectedAction]=useState<ActionKind|null>(null);
 const [actionDate,setActionDate]=useState(today());
 const [bankCode,setBankCode]=useState('');
 const [supplierId,setSupplierId]=useState('');
 const [bankReference,setBankReference]=useState('');
 const [actionNotes,setActionNotes]=useState('');
 const [actionRate,setActionRate]=useState('1');
 const [directMode,setDirectMode]=useState(false);
 const [directSourceType,setDirectSourceType]=useState<'customer'|'supplier'>('customer');
 const [directSourceId,setDirectSourceId]=useState('');
 const [directTargetType,setDirectTargetType]=useState<'customer'|'supplier'|'employee'|'expense'>('supplier');
 const [directTargetId,setDirectTargetId]=useState('');
 const [directExpenseId,setDirectExpenseId]=useState('');
 const [directEndorseRate,setDirectEndorseRate]=useState('1');
 const [directHandOverProof,setDirectHandOverProof]=useState('');
 const reload=useCallback(async()=>{
  if(!unifiedRepository){setRecords([]);setLoading(false);return;}
  const all=(await unifiedRepository.all('cheques')) as Row[];
  setRecords(all.filter(r=>r.value!==null));
  setLoading(false);
 },[unifiedRepository]);
 useEffect(()=>{
  let active=true;
  if(!unifiedRepository){setLoading(false);return;}
  const run=()=>{if(active)void reload().catch(e=>setError(String(e)));};
  run();
  const dispose=unifiedRepository.subscribe((changed,keys)=>{
   if(changed&&(!keys||keys.some(k=>k.entity==='cheques'||k.entity==='chequeActions')))run();
  });
  return()=>{active=false;dispose();};
 },[unifiedRepository,reload]);
 const currencyList=useMemo(()=>(
   (currencies?.length?currencies:defaultCurrencies).filter(c=>(c.code==='ILS'||c.isActive!==false)&&
      /^[A-Z]{3}$/.test(c.code))
 ),[currencies]);
 const availableBanks=(currency:string)=>eligibleChequeBanks(treasuries,currency);
 const basePreview=(amount:number,rate:number)=>
   Number.isFinite(amount)&&Number.isFinite(rate)&&amount>0&&rate>0?
   Math.round(Math.round(amount*100)*rate)/100:0;
 const customers=useMemo(()=>partiesFor(parties,'customer'),[parties]);
 const suppliers=useMemo(()=>partiesFor(parties,'supplier'),[parties]);
 const receivableOptions=(kind:'customer'|'supplier')=>(kind==='customer'?customers:suppliers)
  .filter(p=>p.balance>0.009&&!['CUST-0001','SUPP-0001'].includes(String(p.code).toUpperCase()));
 const payableOptions=(kind:'customer'|'supplier')=>(kind==='customer'?customers:suppliers)
  .filter(p=>p.balance< -0.009&&!['CUST-0001','SUPP-0001'].includes(String(p.code).toUpperCase()));
 const dueExpenses=expenses.filter(e=>e.expensePostingVersion===1&&
  e.status!=='reversed'&&e.currency===draft.currency&&
  Number(e.remainingAmount||0)>0&&Array.isArray(e.settlements));
 const employeePayables=employees.filter(e=>e.status==='active'&&
  dueExpenses.some(ex=>ex.employeeId===e.id));
 const selected=records.find(r=>r.id===selectedId);
 const cheque=selected?.value;
 const visible=records.filter(row=>{
  const r=row.value!;
  return (filter==='all'||r.direction===filter)&&
   [r.serial,r.chequeNumber,r.drawerName,r.sourceCustomerName,r.supplierName,
    r.holderName,r.bankName,r.status].some(x=>String(x||'').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
 }).sort((a,b)=>b.value!.date.localeCompare(a.value!.date)||
   b.value!.serial.localeCompare(a.value!.serial,'en',{numeric:true}));
 const legacyCheques=useMemo(()=>vouchers.filter(v=>v.paymentMethod==='cheque'&&
   v.chequeNumber&&v.voucherNumber&&!v.voucherNumber.startsWith('AUTO-')),[vouchers]);
 const openStatuses=new Set<ChequeStatus>(['held','deposited','endorsed','delivered']);
 const nowDay=today();
 const weekDate=(()=>{const d=new Date(nowDay+'T12:00:00');d.setDate(d.getDate()+7);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');})();
 const dueAlerts={
  overdue:records.filter(r=>r.value&&openStatuses.has(r.value.status)&&r.value.dueDate<nowDay).length,
  nextSeven:records.filter(r=>r.value&&openStatuses.has(r.value.status)&&
    r.value.dueDate>=nowDay&&r.value.dueDate<=weekDate).length
 };
 const sums=useMemo(()=>({
  held:records.filter(r=>r.value?.status==='held').reduce((s,r)=>s+Number(r.value!.baseAmount??r.value!.amount),0),
  deposited:records.filter(r=>r.value?.status==='deposited').reduce((s,r)=>s+Number(r.value!.baseAmount??r.value!.amount),0),
  endorsed:records.filter(r=>r.value?.status==='endorsed').reduce((s,r)=>s+Number(r.value!.baseAmount??r.value!.amount),0),
  outgoing:records.filter(r=>r.value?.status==='delivered').reduce((s,r)=>s+Number(r.value!.baseAmount??r.value!.amount),0)
 }),[records]);
 const update=(k:keyof Draft,v:string|boolean)=>setDraft(prev=>({...prev,[k]:v}));
 const resetAction=(kind:ActionKind|null)=>{
  setSelectedAction(kind);setActionDate(today());setSupplierId('');setBankCode('');
  setBankReference('');setActionNotes('');setError('');setNotice('');
  const currency=cheque?.currency||'ILS';
  setActionRate(String(currency==='ILS'?1:(
    currencyList.find(c=>c.code===currency)?.rateAgainstBase||cheque?.exchangeRate||1)));
 };
 const send=async(kind:string,chequeId:string,expectedChequeVersion:number,extra:Record<string,unknown>)=>{
  if(busyRef.current)return;
  if(!unifiedRepository){setError('لا توجد قاعدة محلية جاهزة لحفظ حركة الشيك.');return;}
  if(!activeBranchId){setError('اختر فرعًا معتمدًا قبل إجراء حركة الشيك.');return;}
  busyRef.current=true;setSubmitting(true);setError('');setNotice('');
  const actionId='cact-'+id();
  const payload={id:actionId,chequeId,kind,date:['receive','issue','receive_transfer'].includes(kind)?draft.date:actionDate,
   expectedChequeVersion,branchId:activeBranchId,...extra};
  try{
   // Persist to the durable offline outbox before network access. A queue is
   // NOT a posted ledger; the screen must not report success until ack/pull.
   await unifiedRepository.commit([{
    entity:'chequeActions',id:actionId,value:payload as JsonObject
   }],'cheque-cmd-'+actionId);
   const status=await forceSyncNow();
   await reload();
   const confirmed=await unifiedRepository.all('cheques');
   const hasAction=confirmed.some(r=>r.id===chequeId&&
     (r.value as unknown as ChequeRecord)?.history?.some(h=>h.id===actionId)&&!r.pending);
   if(hasAction){
    setSelectedId(chequeId);setCreating(false);setDirectMode(false);resetAction(null);
    setNotice('تم اعتماد حركة الشيك محاسبيًا على الخادم وتحديث دفتر الشيكات.');
   }else{
    setNotice('حُفظ طلب العملية في قائمة المزامنة المحلية، لكنه لم يُعتمد بعد على الخادم. لا تُكرر العملية قبل مراجعة قائمة العمليات المعلقة. '+(status.message||''));
   }
  }catch(e){
   setError('تعذر تأكيد عملية الشيك. تحقق من قائمة المزامنة قبل إعادة تسجيلها: '+String(e));
  }finally{busyRef.current=false;setSubmitting(false);}
 };
 const submitNew=()=>{
  const amt=Number(draft.amount);
  const rate=Number(draft.exchangeRate);
  if(!draft.partyId||!draft.chequeNumber.trim()||!draft.bankName.trim()||
     !draft.drawerName.trim()||!draft.date||!draft.dueDate||
     !currencyList.some(c=>c.code===draft.currency)||
     !Number.isFinite(amt)||amt<=0||Math.round(amt*100)/100!==amt||
     !Number.isFinite(rate)||rate<=0||rate>100000||
     (draft.currency==='ILS'&&rate!==1)||
     basePreview(amt,rate)<=0||
     (draft.mode==='issue'&&(!draft.bankTreasuryCode||
       !availableBanks(draft.currency).some(b=>b.accountCode===draft.bankTreasuryCode)))){
   setError('تحقق من الطرف والبنك والعملة وسعر الصرف والمبلغ والتواريخ؛ سعر صرف الشيكل دائمًا 1.');return;
  }
  const chequeId='chq-'+id();
  void send(draft.mode,chequeId,0,{
   amount:amt,currency:draft.currency,exchangeRate:rate,chequeNumber:draft.chequeNumber.trim(),
   bankName:draft.bankName.trim(),drawerName:draft.drawerName.trim(),
   dueDate:draft.dueDate,
   ...(draft.mode==='receive'?{customerId:draft.partyId,nonTransferable:draft.nonTransferable}:
     {supplierId:draft.partyId,bankTreasuryCode:draft.bankTreasuryCode}),
   notes:draft.notes
  });
 };
 const submitDirect=()=>{
  if(busyRef.current)return;
  const amount=Number(draft.amount),receiptRate=Number(draft.exchangeRate);
  const transferRate=Number(directEndorseRate);
  const selectedExpense=dueExpenses.find(e=>e.id===directExpenseId);
  const isExpense=['expense','employee'].includes(directTargetType);
  if(!directSourceId||!directTargetId||!directHandOverProof.trim()||
     !draft.chequeNumber.trim()||!draft.bankName.trim()||!draft.drawerName.trim()||
     !draft.date||!draft.dueDate||!currencyList.some(c=>c.code===draft.currency)||
     !Number.isFinite(amount)||amount<=0||Math.round(amount*100)/100!==amount||
     !Number.isFinite(receiptRate)||receiptRate<=0||receiptRate>100000||
     draft.currency==='ILS'&&receiptRate!==1||
     !isExpense&&(!Number.isFinite(transferRate)||transferRate<=0||transferRate>100000||
      draft.currency==='ILS'&&transferRate!==1)||
     isExpense&&(!selectedExpense||Number(selectedExpense.remainingAmount)<amount||
      directTargetType==='employee'&&selectedExpense.employeeId!==directTargetId)||
     !isExpense&&directSourceId===directTargetId){
    setError('تأكد من طرف مدين وطرف مستحق صحيحين، ووجود مصروف معتمد عند اختيار موظف أو مصروف، ورقم الشيك والبنك والتواريخ وأسعار الصرف وإثبات التسليم.');
    return;
  }
  // ONE immutable command in the durable outbox. The server posts both
  // journal stages atomically, or posts neither. No customer/supplier
  // voucher is issued separately.
  void send('receive_transfer','chq-'+id(),0,{
   amount,currency:draft.currency,exchangeRate:receiptRate,
   ...(isExpense?{expenseId:directExpenseId}:
     {endorsementExchangeRate:transferRate}),
   chequeNumber:draft.chequeNumber.trim(),bankName:draft.bankName.trim(),
   drawerName:draft.drawerName.trim(),dueDate:draft.dueDate,
   sourceType:directSourceType,sourceId:directSourceId,
   targetType:directTargetType,targetId:directTargetId,
   handOverProof:directHandOverProof.trim(),notes:draft.notes
  });
 };
 const submitAction=()=>{
  if(!cheque||!selectedAction||!selected||selected.pending)return;
  const requiresBank=selectedAction==='deposit';
  const requiresSupplier=selectedAction==='endorse';
  const proof=['clear_incoming','clear_outgoing','clear_endorsed','return_incoming','return_outgoing','reverse_clearance'].includes(selectedAction);
  const custodyProof=['endorse','deliver','reaccept','reverse_clearance'].includes(selectedAction);
  const settlementRateRequired=['endorse','clear_incoming','clear_outgoing'].includes(selectedAction);
  const rate=Number(actionRate);
  if(requiresBank&&(!bankCode||!availableBanks(cheque.currency).some(b=>b.accountCode===bankCode))||
     requiresSupplier&&!supplierId||proof&&!bankReference.trim()||
     custodyProof&&!actionNotes.trim()||
     settlementRateRequired&&(!Number.isFinite(rate)||rate<=0||rate>100000||
      cheque.currency==='ILS'&&rate!==1)){
   setError('أكمل البنك أو المورد المستلم أو مرجع البنك أو إثبات التسليم/الاستلام المطلوب لهذه الحالة.');return;
  }
  void send(selectedAction,cheque.id,selected.version,{
   ...(requiresBank?{bankTreasuryCode:bankCode}:{}),
   ...(requiresSupplier?{supplierId}:{}),
   ...(proof?{bankReference:bankReference.trim()}:{}),
   ...(settlementRateRequired?{exchangeRate:rate}:{}),
   notes:actionNotes
  });
 };
 return <div className="space-y-3" dir="rtl" data-testid="cheques-ledger">
  <div className="flex flex-wrap gap-3 items-center justify-between bg-[#173e67] text-white rounded-lg px-4 py-3">
   <div><h1 className="text-lg font-black flex gap-2 items-center"><BookOpenCheck size={21}/>دفتر الشيكات والتظهير</h1>
    <p className="text-xs text-blue-100 mt-1">تتبع ورقة الشيك وحيازتها وتظهيرها وإيداعها وتحصيلها أو ارتجاعها. المقاصة البنكية هنا تخص الشيك فقط، وليست مقاصة الذمم.</p></div>
   <div className="flex flex-wrap gap-2">
   <button type="button" onClick={()=>{setCreating(false);setDirectMode(v=>!v);setError('');setNotice('');setDraft(blank());setDirectSourceId('');setDirectTargetId('');setDirectExpenseId('');setDirectHandOverProof('');setDirectEndorseRate('1');}}
    className="rounded bg-emerald-600 px-4 py-2 text-sm font-bold hover:bg-emerald-500 flex gap-2 items-center"><ArrowLeftRight size={16}/>استلام وتحويل شيك مباشرة</button>
   <button type="button" onClick={()=>{setDirectMode(false);setCreating(v=>!v);setError('');setNotice('');setDraft(blank('receive',settings.businessName||''));}}
    className="rounded bg-blue-600 px-4 py-2 text-sm font-bold hover:bg-blue-500 flex gap-2 items-center">
    <Plus size={16}/>تسجيل شيك جديد</button>
   </div>
  </div>
  <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
   {([
    ['بالخزنة',sums.held,<BookOpenCheck size={15}/>],
    ['مودعة غير محصّلة',sums.deposited,<Landmark size={15}/>],
    ['مظهّرة للأطراف',sums.endorsed,<ArrowLeftRight size={15}/>],
    ['صادرة غير مصروفة',sums.outgoing,<Clock3 size={15}/>]
   ] as const).map(([title,total,ic])=>
    <div key={title} className="p-3 border border-slate-200 bg-white rounded-lg">
     <p className="text-xs text-slate-500 flex items-center gap-1">{ic}{title}</p>
     <p className="mt-1 font-bold text-lg text-blue-900 tabular-nums">{fmt(total)} ₪</p>
    </div>)}
  </div>
  <p className="text-[11px] text-slate-500">الملخص بالشيكل وفق القيمة الدفترية التاريخية لكل شيك، أما رقم الشيك الأصلي فبعملته. لا تُضاف الشيكات غير المحصّلة إلى الرصيد البنكي.</p>
  <div className="flex flex-wrap gap-2 text-xs">
   <span className="rounded-lg border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2 font-semibold">يستحق خلال 7 أيام: {dueAlerts.nextSeven}</span>
   <span className="rounded-lg border border-rose-300 bg-rose-50 text-rose-900 px-3 py-2 font-semibold">متأخر عن الاستحقاق: {dueAlerts.overdue}</span>
   <span className="rounded-lg border border-blue-200 bg-blue-50 text-blue-900 px-3 py-2">بلوغ الاستحقاق لا يرحّل شيكًا للبنك آليًا.</span>
  </div>
  {directMode&&<section className="rounded-xl border border-emerald-300 bg-white p-4 space-y-3" data-testid="cheque-direct-transfer">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <div><h2 className="font-black text-lg text-emerald-900">استلام شيك وتظهيره مباشرة — تسوية وحيازة في اعتماد واحد</h2>
     <p className="text-xs text-slate-600">خطوة واحدة للمستخدم، وسجل استلام وتسليم مستقلان محاسبيًا. لا حركة بنك أو صندوق عند التظهير.</p></div>
    <button type="button" className="rounded border px-3 py-2 text-xs" disabled={submitting} onClick={()=>setDirectMode(false)}>إلغاء دون حفظ</button>
   </div>
   <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
    <div><label className={label}>من الطرف (ذمة مدينة لنا) *</label>
     <select className={style} value={directSourceType} onChange={e=>{
      setDirectSourceType(e.target.value as 'customer'|'supplier');setDirectSourceId('');}}>
      <option value="customer">عميل</option><option value="supplier">مورد له رصيد مدين</option>
     </select></div>
    <div><label className={label}>الطرف الذي سلمنا الشيك *</label>
     <select className={style} value={directSourceId} onChange={e=>setDirectSourceId(e.target.value)}>
      <option value="">اختر صاحب ذمة مدينة مثبتة</option>
      {receivableOptions(directSourceType).map(p=><option key={p.id} value={p.id}>{p.code} — {p.name} (علـيه {fmt(p.balance)} ₪)</option>)}
     </select></div>
    <div><label className={label}>إلى الطرف الذي سيتسلم الشيك *</label>
     <select className={style} value={directTargetType} onChange={e=>{
       setDirectTargetType(e.target.value as typeof directTargetType);setDirectTargetId('');setDirectExpenseId('');
      }}>
      <option value="supplier">مورد — له مستحقات علينا</option>
      <option value="customer">عميل — له رصيد دائن لدينا</option>
      <option value="employee">موظف — مستحق مصروف معتمد له</option>
      <option value="expense">مصروف آجل معتمد — غير مدفوع</option>
     </select></div>
    <div><label className={label}>المستفيد / الطرف الذي يأخذ أصل الشيك *</label>
     <select className={style} value={directTargetId} onChange={e=>{
      const val=e.target.value;setDirectTargetId(val);setDirectExpenseId(directTargetType==='expense'?val:'');
     }}>
      <option value="">اختر مستفيدًا عليه التزام موثق</option>
      {(['customer','supplier'] as string[]).includes(directTargetType)?
       payableOptions(directTargetType as 'customer'|'supplier').map(p=>
        <option key={p.id} value={p.id}>{p.code} — {p.name} (مستحق له {fmt(-p.balance)} ₪)</option>):
       directTargetType==='employee'?
        employeePayables.map(e=><option key={e.id} value={e.id}>{e.code} — {e.name}</option>):
        dueExpenses.map(e=><option key={e.id} value={e.id}>
         {e.invoiceNumber||e.id} — {e.beneficiary} (متبقي {fmt(Number(e.remainingAmount))} {e.currency})
        </option>)
      }
     </select></div>
    {directTargetType==='employee'&&<div className="md:col-span-2">
     <label className={label}>مستند المصروف المستحق لهذا الموظف *</label>
     <select className={style} value={directExpenseId} onChange={e=>setDirectExpenseId(e.target.value)}>
      <option value="">اختر مصروفًا معتمدًا غير مدفوع للموظف</option>
      {dueExpenses.filter(e=>e.employeeId===directTargetId).map(e=>
       <option key={e.id} value={e.id}>{e.invoiceNumber||e.id} — {e.categoryName} — {fmt(Number(e.remainingAmount))} {e.currency}</option>)}
     </select>
     <p className="text-[11px] text-amber-800 mt-1">لا تُسجَّل الرواتب أو السلف هنا دون مستند استحقاق مستقل؛ هذا المسار لسداد مصروف موظف معتمد.</p>
    </div>}
    <div className="md:col-span-2 flex items-end">
     <button type="button" disabled={submitting||!['customer','supplier'].includes(directTargetType)}
      onClick={()=>{
       if(!['customer','supplier'].includes(directTargetType))return;
       const oldSourceType=directSourceType;
       setDirectSourceType(directTargetType as 'customer'|'supplier');
       setDirectSourceId('');
       setDirectTargetType(oldSourceType);
       setDirectTargetId('');setDirectExpenseId('');
       setError('اختر الطرف المدين ثم الطرف الدائن في الاتجاه الجديد؛ لا يجوز اعتبار المديونية السابقة معكوسة تلقائيًا.');
      }} className="rounded border border-emerald-500 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900">
      تبديل الطرفين قبل الاعتماد ⇄
     </button>
    </div>
    <div><label className={label}>تاريخ استلام وتسليم الشيك *</label>
     <input className={style} type="date" value={draft.date} onChange={e=>update('date',e.target.value)}/></div>
    <div><label className={label}>تاريخ استحقاق الشيك *</label>
     <input className={style} type="date" value={draft.dueDate} onChange={e=>update('dueDate',e.target.value)}/></div>
    <div><label className={label}>رقم الشيك على الورقة *</label>
     <input className={style} value={draft.chequeNumber} onChange={e=>update('chequeNumber',e.target.value)}/></div>
    <div><label className={label}>البنك المسحوب عليه *</label>
     <input className={style} value={draft.bankName} onChange={e=>update('bankName',e.target.value)}/></div>
    <div><label className={label}>اسم ساحب الشيك الأصلي *</label>
     <input className={style} value={draft.drawerName} onChange={e=>update('drawerName',e.target.value)}/></div>
    <div><label className={label}>عملة الشيك *</label>
     <select className={style} value={draft.currency} onChange={e=>{
      const code=e.target.value,curr=currencyList.find(c=>c.code===code);
      const rate=code==='ILS'?1:curr?.rateAgainstBase||0;
      setDraft(v=>({...v,currency:code,exchangeRate:rate?String(rate):''}));
      setDirectEndorseRate(rate?String(rate):'');setDirectTargetId('');setDirectExpenseId('');
     }}>
      {currencyList.map(c=><option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}
     </select></div>
    <div><label className={label}>المبلغ الأصلي ({draft.currency}) *</label>
     <input className={style} type="number" min=".01" step=".01" value={draft.amount}
      onChange={e=>update('amount',e.target.value)}/></div>
    <div><label className={label}>سعر الصرف عند استلام الشيك *</label>
     <input className={style} type="number" step="any" min=".000001"
      disabled={draft.currency==='ILS'} value={draft.exchangeRate} onChange={e=>update('exchangeRate',e.target.value)}/></div>
    {(['customer','supplier'] as string[]).includes(directTargetType)&&
     <div><label className={label}>سعر الصرف عند تظهير الشيك *</label>
      <input className={style} type="number" step="any" min=".000001"
       disabled={draft.currency==='ILS'} value={directEndorseRate}
       onChange={e=>setDirectEndorseRate(e.target.value)}/></div>}
    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2">
     <label className={label}>المعادل الدفتري للاستلام</label>
     <p className="font-bold tabular-nums text-emerald-900">{fmt(basePreview(Number(draft.amount),Number(draft.exchangeRate)))} ₪</p>
    </div>
    {(['customer','supplier'] as string[]).includes(directTargetType)&&
     <div className="rounded-lg border border-blue-200 bg-blue-50 p-2">
      <label className={label}>المعادل الدفتري للتظهير</label>
      <p className="font-bold tabular-nums text-blue-900">{fmt(basePreview(Number(draft.amount),Number(directEndorseRate)))} ₪</p>
     </div>}
    {(['employee','expense'] as string[]).includes(directTargetType)&&directExpenseId&&
     <div className="rounded border border-amber-200 bg-amber-50 p-2">
      <label className={label}>متبقي المصروف بالعملة الأصلية</label>
      <p className="font-bold">{fmt(Number(dueExpenses.find(e=>e.id===directExpenseId)?.remainingAmount||0))} {draft.currency}</p>
      <p className="text-[11px] text-amber-900">التسوية بسعر الإثبات التاريخي للمصروف، وليس سعر السوق الجديد.</p>
     </div>}
    <div className="md:col-span-2 lg:col-span-4"><label className={label}>مرجع استلام المورد/العميل/الموظف لأصل الشيك — إثبات تسليم إلزامي *</label>
     <input className={style} value={directHandOverProof} onChange={e=>setDirectHandOverProof(e.target.value)}
      placeholder="رقم وصل موقع، محضر تسليم، أو دليل استلام أصل الشيك"/>
    </div>
    <div className="md:col-span-2 lg:col-span-4"><label className={label}>ملاحظات</label>
     <input className={style} value={draft.notes} onChange={e=>update('notes',e.target.value)}/></div>
   </div>
   <div className="flex flex-wrap gap-2 items-center justify-between border-t border-slate-100 pt-3">
    <p className="text-xs text-slate-600">الحفظ يراجع رصيد المصدر والمستفيد ومستند الاستحقاق على الخادم ويُعتمد بالكامل أو لا يُعتمد. لا ينشئ سند قبض وصرف إضافيين.</p>
    <div className="flex gap-2">
     <button type="button" disabled={submitting} onClick={()=>setDirectMode(false)}
      className="rounded border px-4 py-2 text-xs">إلغاء</button>
     <button type="button" disabled={submitting} onClick={submitDirect}
      className="rounded bg-emerald-700 px-5 py-2 font-bold text-white text-xs disabled:opacity-60">
      {submitting?'جارٍ إرسال الطلب…':'اعتماد الاستلام والتظهير معًا'}
     </button>
    </div>
   </div>
  </section>}
  {creating&&<section className="bg-white border border-blue-300 rounded-xl p-4 space-y-3">
   <h2 className="font-black text-blue-900">تسجيل أصل الشيك — رقم CHQ يصدر من الخادم بعد الاعتماد</h2>
   <div className="flex gap-2">
    {([['receive','شيك وارد من عميل'],['issue','شيك صادر من حسابنا']] as const).map(([v,t])=>
     <button type="button" key={v} onClick={()=>setDraft(blank(v,v==='issue'?settings.businessName||'مطبعة ومكتبة لبنان':''))}
      className={'px-4 py-2 rounded border font-bold text-xs '+(draft.mode===v?'bg-blue-700 text-white':'bg-white text-slate-600')}>{t}</button>)}
   </div>
   <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-3">
    <div><label className={label}>تاريخ التسجيل</label><input className={style} type="date" value={draft.date} onChange={e=>update('date',e.target.value)}/></div>
    <div><label className={label}>تاريخ الاستحقاق</label><input className={style} type="date" value={draft.dueDate} onChange={e=>update('dueDate',e.target.value)}/></div>
    <div><label className={label}>رقم الشيك على الورقة *</label><input className={style} value={draft.chequeNumber} onChange={e=>update('chequeNumber',e.target.value)}/></div>
    <div><label className={label}>قيمة الشيك بعملته الأصلية *</label>
     <input className={style} type="number" min=".01" step=".01" value={draft.amount} onChange={e=>update('amount',e.target.value)}/></div>
    <div><label className={label}>عملة الشيك *</label>
     <select className={style} value={draft.currency} onChange={e=>{
       const code=e.target.value;const curr=currencyList.find(c=>c.code===code);
       setDraft(p=>({...p,currency:code,exchangeRate:code==='ILS'?'1':String(curr?.rateAgainstBase||''),
        bankTreasuryCode:''}));
     }}>{currencyList.map(c=><option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}</select></div>
    <div><label className={label}>سعر الصرف (شيكل لكل 1 {draft.currency}) *</label>
     <input className={style} type="number" min=".000001" max="100000" step="any"
      disabled={draft.currency==='ILS'} value={draft.exchangeRate}
      onChange={e=>update('exchangeRate',e.target.value)}/></div>
    <div className="rounded border border-blue-200 bg-blue-50 p-2">
     <label className={label}>قيمة الشيك المقابلة بالشيكل</label>
     <p className="font-black text-blue-950 tabular-nums">{fmt(basePreview(Number(draft.amount),Number(draft.exchangeRate)))} ₪</p>
    </div>
    <div><label className={label}>البنك المسحوب عليه *</label><input className={style} value={draft.bankName} onChange={e=>update('bankName',e.target.value)}/></div>
    <div><label className={label}>اسم الساحب الأصلي *</label><input className={style} value={draft.drawerName} onChange={e=>update('drawerName',e.target.value)}/></div>
    <div><label className={label}>{draft.mode==='receive'?'استلمناه من العميل *':'الشيك للمورد *'}</label>
     <EntitySelect entityType="party" className={style} value={draft.partyId} onChange={e=>update('partyId',e.target.value)}>
      <option value="">اختر الطرف المسجل</option>
      {(draft.mode==='receive'?customers:suppliers).map(p=><option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
     </EntitySelect>
    </div>
    {draft.mode==='issue'&&<div><label className={label}>الحساب البنكي الذي سيسحب منه *</label>
     <select className={style} value={draft.bankTreasuryCode} onChange={e=>update('bankTreasuryCode',e.target.value)}>
      <option value="">اختر بنكًا</option>{availableBanks(draft.currency).map(t=><option key={t.id} value={t.accountCode}>{t.name} ({t.accountCode})</option>)}
     </select>
    </div>}
    {draft.mode==='receive'&&<label className="flex items-center gap-2 text-xs text-slate-700">
      <input type="checkbox" checked={draft.nonTransferable} onChange={e=>update('nonTransferable',e.target.checked)}/>الشيك غير قابل للتظهير
    </label>}
    <div className="md:col-span-2"><label className={label}>ملاحظات / أصل الشيك</label>
     <input className={style} value={draft.notes} onChange={e=>update('notes',e.target.value)}/></div>
   </div>
   <div className="flex flex-wrap gap-2 justify-end">
    <button type="button" onClick={()=>setCreating(false)} disabled={submitting} className="border rounded px-4 py-2">إلغاء</button>
    <button type="button" onClick={submitNew} disabled={submitting}
     className="rounded bg-emerald-700 text-white font-bold px-5 py-2 disabled:opacity-60">{submitting?'جارٍ الحفظ…':'حفظ في دفتر الشيكات'}</button>
   </div>
   <p className="text-[11px] text-slate-500">سعر الصرف يُحفظ تاريخيًا ولا يتغير بتحديث أسعار العملات لاحقًا. استلام الشيك يخفض ذمة العميل بقيمته المقابلة بالشيكل ولا يُضيف شيئًا للبنك؛ مسودة الصادر لا تنشئ قيدًا حتى تسليمها.</p>
  </section>}
  <section className="bg-white border border-slate-200 rounded-lg p-3 space-y-3">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <div className="flex gap-2">
     {([['all','جميع الشيكات'],['incoming','الواردة'],['outgoing','الصادرة']] as const).map(([k,t])=>
      <button type="button" key={k} onClick={()=>setFilter(k)}
       className={'rounded px-3 py-1.5 border text-xs '+(filter===k?'bg-blue-700 text-white':'bg-white text-slate-700')}>{t}</button>)}
    </div>
    <div className="relative">
     <Search size={14} className="absolute right-2 top-2.5 text-slate-400"/>
     <input className={style+' pr-8'} value={query} onChange={e=>setQuery(e.target.value)}
      placeholder="رقم الشيك، الساحب، العميل، المورد أو الحالة"/>
    </div>
   </div>
   {loading?<p className="text-xs p-4">قراءة سجل الشيكات المعتمد…</p>:
    visible.length===0?<p className="text-sm p-5 text-slate-500">لا توجد شيكات مسجلة تطابق البحث. لا تُستورد الشيكات القديمة تلقائيًا دون مطابقة.</p>:
    <div className="overflow-x-auto">
     <table className="w-full min-w-[760px] text-xs text-right">
      <thead className="bg-slate-100 text-slate-600"><tr>
       <th className="p-2">رقم النظام / الشيك</th><th className="p-2">الأطراف</th>
       <th className="p-2">الاستحقاق</th><th className="p-2">المبلغ</th>
       <th className="p-2">الحالة</th><th className="p-2">الإجراء</th>
      </tr></thead>
      <tbody>{visible.map(r=><tr key={r.id} className="border-t border-slate-100">
       <td className="p-2 font-mono"><div className="font-semibold">{r.value!.serial}</div><div className="text-slate-500">{r.value!.chequeNumber}</div></td>
       <td className="p-2">
        <div>{r.value!.direction==='incoming'?'من: ':'إلى: '}
         {r.value!.direction==='incoming'?short(r.value!.sourceName||r.value!.sourceCustomerName):short(r.value!.supplierName)}</div>
        {r.value!.holderId&&<div className="text-blue-600">حائز الشيك: {short(r.value!.holderName)}</div>}
       </td>
       <td className="p-2 font-mono">{r.value!.dueDate}</td>
       <td className="p-2 font-bold tabular-nums">{fmt(r.value!.amount)} {r.value!.currency}
        <div className="text-slate-500 font-normal">دفترًا: {fmt(r.value!.baseAmount??r.value!.amount)} ₪</div>
       </td>
       <td className="p-2">{r.pending?'قيد المزامنة':statusLabel(r.value!)}</td>
       <td className="p-2"><button className="text-blue-700 font-bold underline" type="button"
        onClick={()=>{setSelectedId(r.id);resetAction(null);}}>تفاصيل وحركات الشيك</button></td>
      </tr>)}</tbody>
     </table>
    </div>}
  </section>
  {cheque&&selected&&<section className="rounded-xl bg-white border border-blue-300 p-4 space-y-3" data-testid="cheque-detail">
   <div className="flex justify-between gap-2">
    <div><h2 className="font-black text-blue-950">{cheque.serial} — شيك {cheque.direction==='incoming'?'وارد':'صادر'}</h2>
     <p className="text-slate-500 text-xs">حالة: {statusLabel(cheque)} — رقم الورقة: {cheque.chequeNumber} — {cheque.bankName}</p>
     {cheque.sourceType&&<p className="text-xs mt-1">المصدر: {cheque.sourceType==='supplier'?'مورد':'عميل'} — {short(cheque.sourceName)} | المستفيد: {cheque.holderType==='expense'?'مصروف':cheque.holderType==='employee'?'موظف':cheque.holderType==='customer'?'عميل':'مورد'} — {short(cheque.holderName)}</p>}
     <p className="font-bold text-xs mt-1">المبلغ الأصلي: {fmt(cheque.amount)} {cheque.currency} | سعر الصرف المحفوظ: {cheque.exchangeRate??1} | القيمة الدفترية: {fmt(cheque.baseAmount??cheque.amount)} ₪</p>
     {cheque.clearingExchangeRate&&<p className="text-xs text-emerald-800">
      سعر الصرف عند التحصيل: {cheque.clearingExchangeRate} — المعادل: {fmt(cheque.clearingBaseAmount||0)} ₪
      {cheque.bankBookAmount!==undefined?' — القيمة الدفترية المخصومة من البنك: '+fmt(cheque.bankBookAmount)+' ₪':''}
     </p>}</div>
    <div className="flex gap-2"><button type="button" disabled={!!selected.pending||selected.version<1} onClick={()=>setPrintCheque(cheque)} className="border rounded px-3 py-1 text-xs">طباعة / PDF</button><button type="button" onClick={()=>{setSelectedId('');resetAction(null);}} className="border rounded px-3 py-1 text-xs">إغلاق التفاصيل</button></div>
   </div>
   <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs bg-slate-50 border rounded p-3">
    <div><span className="text-slate-500">الساحب</span><p className="font-bold">{cheque.drawerName}</p></div>
    <div><span className="text-slate-500">استُلم من</span><p className="font-bold">{short(cheque.sourceName||cheque.sourceCustomerName)}</p></div>
    <div><span className="text-slate-500">سُلّم للمستفيد / الحائز</span><p className="font-bold">{short(cheque.holderName||cheque.supplierName)}</p></div>
    <div><span className="text-slate-500">البنك المستهدف</span><p className="font-bold">{short(cheque.bankTreasuryCode)}</p></div>
   </div>
   <p className="font-semibold text-slate-900 text-xs">سجل انتقال الشيك (لا يُحذف)</p>
   <div className="flex flex-wrap gap-1">
    {cheque.history.map((h,k)=><div key={h.id} className="border rounded bg-slate-50 p-2 text-xs min-w-[130px]">
     <p className="font-semibold">{k+1}. {h.kind==='receive'?
      'استلام الشيك من '+(cheque.sourceType==='supplier'?'مورد':'عميل'):
      h.kind==='endorse'?'تظهير وتسليم الشيك إلى '+holderLabel(cheque.holderType):
      actionTitle[h.kind as ActionKind]||({'issue':'تحرير مسودة'} as Record<string,string>)[h.kind]||h.kind}</p>
     <p className="text-slate-500">{h.date}</p>
     {h.toSupplierId&&<p>إلى: {short(cheque.holderName)}</p>}
     {h.bankReference&&<p>مرجع: {h.bankReference}</p>}
     {h.exchangeRate!==undefined&&<p>سعر الصرف: {h.exchangeRate}</p>}
     {h.baseAmount!==undefined&&<p>المعادل: {fmt(h.baseAmount)} ₪</p>}
     {h.fxRealizedAmount!==undefined&&h.fxRealizedAmount!==0&&<p className="font-bold">فرق الصرف: {fmt(h.fxRealizedAmount)} ₪</p>}
    </div>)}
   </div>
   {(cheque.direction==='outgoing'&&cheque.status==='returned'?[]:actionByState[cheque.status]).length>0&&<div className="border-t pt-3">
    <p className="font-semibold text-xs mb-2">الإجراء التالي — لا يُعدّل الشيك السابق بل يُضاف حدث موثق</p>
    <div className="flex gap-2 flex-wrap mb-3">
     {(cheque.direction==='outgoing'&&cheque.status==='returned'?[]:actionByState[cheque.status]).map(kind=>
      <button type="button" key={kind} disabled={submitting||selected.pending}
       onClick={()=>resetAction(kind)}
       className={'rounded border text-xs px-3 py-2 '+(selectedAction===kind?'bg-blue-700 text-white':'bg-white text-blue-800')}>{actionTitle[kind]}</button>)}
    </div>
    {selectedAction&&<div className="rounded bg-slate-50 border p-3 space-y-3">
     <h3 className="font-bold text-blue-950">{actionTitle[selectedAction]}</h3>
     <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      <div><label className={label}>تاريخ الحركة</label><input className={style} type="date" value={actionDate} onChange={e=>setActionDate(e.target.value)}/></div>
      {selectedAction==='deposit'&&<div><label className={label}>البنك الذي يستلم الشيك للتحصيل</label>
       <select className={style} value={bankCode} onChange={e=>setBankCode(e.target.value)}>
        <option value="">اختر البنك</option>{availableBanks(cheque.currency).map(t=><option key={t.id} value={t.accountCode}>{t.name} — {t.accountCode}</option>)}
       </select></div>}
      {selectedAction==='endorse'&&<div><label className={label}>المورد الذي سيستلم الشيك</label>
       <EntitySelect entityType="supplier" className={style} value={supplierId} onChange={e=>setSupplierId(e.target.value)}>
        <option value="">اختر المورد</option>{suppliers.map(p=><option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
       </EntitySelect></div>}
      {['clear_incoming','clear_outgoing','clear_endorsed','return_incoming','return_outgoing','reverse_clearance'].includes(selectedAction)&&
       <div><label className={label}>رقم إشعار البنك / إثبات المرتجع *</label>
        <input className={style} value={bankReference} onChange={e=>setBankReference(e.target.value)}
         placeholder="مرجع بنكي/مستند رسمي"/></div>}
      {['endorse','clear_incoming','clear_outgoing'].includes(selectedAction)&&
       <div><label className={label}>سعر الصرف عند هذه الحركة (₪ لكل {cheque.currency}) *</label>
        <input type="number" className={style} min=".000001" max="100000" step="any"
         disabled={cheque.currency==='ILS'} value={actionRate} onChange={e=>setActionRate(e.target.value)}/>
        <p className="text-[11px] text-blue-900 mt-1">المعادل بسعر الحركة: {fmt(basePreview(cheque.amount,Number(actionRate)))} ₪</p>
       </div>}
      <div><label className={label}>{['endorse','deliver','reaccept','reverse_clearance'].includes(selectedAction)?'مرجع تسليم/استلام أصل الشيك *':'ملاحظات الحركة'}</label>
       <input className={style} value={actionNotes} onChange={e=>setActionNotes(e.target.value)}/></div>
     </div>
     <p className="text-[11px] text-slate-500">لا يُضاف المبلغ للبنك أو يُخصم منه إلا عند إثبات التحصيل أو الخصم. تسجل العملات الأجنبية بوحداتها الأصلية، والقيود بالشيكل، وتُحسب فروق الصرف دون تغيير السعر التاريخي. خصم الشيك الصادر من حساب عملة أجنبية يتطلب إثبات قيمة البنك الدفترية.</p>
     <button type="button" disabled={submitting||selected.pending}
      onClick={submitAction} className="bg-emerald-700 text-white font-bold rounded px-5 py-2.5 text-xs disabled:opacity-60">
      {submitting?'جارٍ المزامنة…':'اعتماد الحركة وتوثيق قيدها'}</button>
    </div>}
   </div>}
  </section>}
  {legacyCheques.length>0&&<section className="border border-slate-200 bg-white rounded-xl p-3">
    <h2 className="font-bold text-sm mb-1">شيكات سابقة مسجلة ضمن سندات قبض وصرف</h2>
    <p className="text-xs text-amber-900 mb-2">للعرض والمطابقة فقط: هذه المستندات سبق ترحيلها عبر طريقة الدفع البنكي القديمة ولم تتحول إلى دفتر الشيكات الجديد أو ترحّل للمرة الثانية.</p>
    <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-xs text-right">
      <thead className="bg-slate-100"><tr><th className="p-2">السند</th><th className="p-2">رقم الشيك</th><th className="p-2">الطرف</th><th className="p-2">الاستحقاق</th><th className="p-2">المبلغ</th></tr></thead>
      <tbody>{legacyCheques.map(v=><tr className="border-t" key={v.id}>
        <td className="p-2">{v.voucherNumber} — {v.type==='receipt'?'قبض':'صرف'}</td>
        <td className="p-2 font-mono">{v.chequeNumber}</td>
        <td className="p-2">{v.partyName}</td><td className="p-2">{short(v.chequeDueDate)}</td>
        <td className="p-2 font-bold">{fmt(Number(v.amount||0))} {v.currencySymbol||'₪'}</td>
      </tr>)}</tbody>
    </table></div>
   </section>}
  {printCheque&&<ChequePrintDocument cheque={printCheque} onClose={()=>setPrintCheque(null)}/>}
  {notice&&<div role="status" className="rounded border border-blue-200 bg-blue-50 text-blue-900 text-xs p-3">{notice}</div>}
  {error&&<div role="alert" className="rounded border border-red-200 bg-red-50 text-red-900 text-xs p-3">{error}</div>}
  <div className="flex flex-wrap items-start gap-2 text-xs text-slate-600">
   <CheckCircle2 size={17} className="text-emerald-700"/><span>التعديل المالي يأتي من معاملة ذرّية على PostgreSQL ويحفظ سجل الطرفين الأصلي والحالي.</span>
   <Clock3 size={17} className="text-amber-700"/><span>الشيك المستحق لا يُحصّل تلقائيًا بمرور التاريخ.</span>
   <FileWarning size={17} className="text-rose-700"/><span>الفواتير القديمة وشيكاتها لا تُحوّل تلقائيًا دون مراجعة ومطابقة.</span>
  </div>
 </div>;
};
