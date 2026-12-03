import React,{useState,useRef} from 'react';
import {useAccounting} from '../../context/AccountingContext';
import {DateInput} from '../common/DateInput';
import {MAIN_CASH_TREASURY_CODE} from '../../utils/treasuryCodes';
import {flexibleRecovery} from '../../utils/employeeAdvanceRecovery';
export type PaymentTarget='supplier'|'customer'|'employee'|'expense';
type Props={target:PaymentTarget;setTarget:(v:PaymentTarget)=>void;onClose:()=>void};
const input='block w-full h-8 border border-slate-300 rounded px-2 text-xs';
export function OtherPaymentVoucherForm({target,setTarget,onClose}:Props){
 const {expenses,parties,employees,currencies,treasuries,settleExpense,createCounterpartyPaymentAtomic,addEmployeeAdvance,setSelectedVoucherForPrint}=useAccounting();
 const [id,setId]=useState(''),[date,setDate]=useState(new Date().toISOString().slice(0,10)),[currency,setCurrency]=useState('ILS'),[rate,setRate]=useState(1),[amount,setAmount]=useState(0),[method,setMethod]=useState<'cash'|'bank_transfer'>('cash'),[treasury,setTreasury]=useState(MAIN_CASH_TREASURY_CODE),[notes,setNotes]=useState(''),[busy,setBusy]=useState(false);
 const pending=useRef(false);
 const outstanding=expenses.filter(e=>e.expensePostingVersion===1&&e.status!=='reversed'&&(e.remainingAmount||0)>0);
 const selected=outstanding.find(e=>e.id===id);
 const customers=parties.filter(p=>(p.type==='customer'||p.type==='both')&&!p.isSubCustomer&&p.code!=='CUST-0001');
 const options=target==='expense'?outstanding.map(e=>({id:e.id,name:(e.invoiceNumber||e.taxInvoiceNumber||e.id)+' — '+e.beneficiary+' — '+(e.remainingAmount||0).toFixed(2)+' '+(e.currency||'ILS')})):target==='employee'?employees.map(e=>({id:e.id,name:e.name})):customers.map(p=>({id:p.id,name:p.name}));
 const choose=(v:string)=>{setId(v);setAmount(0);if(target==='expense'){const e=outstanding.find(x=>x.id===v);if(e){const c=e.currency||'ILS';setCurrency(c);setRate(c==='ILS'?1:currencies.find(x=>x.code===c)?.rateAgainstBase||e.exchangeRate||0);setAmount(e.remainingAmount||0);setNotes('');}}};
 const changeType=(v:PaymentTarget)=>{setId('');setAmount(0);setNotes('');setCurrency('ILS');setRate(1);setTarget(v);};
 const submit=async(e:React.FormEvent)=>{
  e.preventDefault();if(pending.current)return;
  if(!id||!Number.isFinite(amount)||amount<=0||!Number.isFinite(rate)||rate<=0||!date){alert('تحقق من المستفيد والمبلغ وسعر الصرف.');return;}
  if(target==='expense'&&(!selected||amount>(selected.remainingAmount||0))){alert('المبلغ يتجاوز المتبقي من المصروف.');return;}
  const code=method==='cash'?MAIN_CASH_TREASURY_CODE:treasury;
  if(!treasuries.some(t=>t.accountCode===code&&t.status==='active'&&(method==='cash'?t.type==='cash_box':t.type!=='cash_box'&&(!t.currency||t.currency===currency)))){alert('اختر صندوق الصرف المناسب للعملة.');return;}
  pending.current=true;setBusy(true);
  try{
   if(target==='expense')await settleExpense(id,{amount,method,treasuryCode:code,actualRate:rate,notes},date);
   else if(target==='employee')await addEmployeeAdvance(id,amount,date,code,notes||'سلفة موظف',true,flexibleRecovery(date));
   else {
    const customer=customers.find(p=>p.id===id);if(!customer)throw Error('العميل غير موجود');
    const saved=await createCounterpartyPaymentAtomic({type:'payment',partyType:'customer',partyId:id,partyName:customer.name,date,amount,baseAmount:amount,currency:'ILS',exchangeRate:1,discountAmount:0,baseDiscountAmount:0,paymentMethod:method,treasuryAccountCode:code,accountCode:'1201',description:notes||'صرف للعميل'});
    if((e.nativeEvent as SubmitEvent).submitter?.getAttribute('data-print'))setSelectedVoucherForPrint(saved);
   }
   onClose();
  }catch(error){alert(String(error));}finally{pending.current=false;setBusy(false);}
 };
 return <div className="fixed inset-0 z-[100] bg-slate-900/60 flex items-center justify-center p-3" dir="rtl"><form onSubmit={submit} className="bg-white w-full max-w-[540px] rounded-lg p-3 space-y-2 text-xs shadow-xl">
  <header className="flex justify-between items-center border-b pb-2"><strong>تحرير سند صرف جديد — ترقيم تلقائي</strong><button type="button" disabled={busy} onClick={onClose}>✕</button></header>
  <div className="flex gap-2 flex-wrap"><label className="w-[120px]">نوع المستفيد<select className={input} value={target} onChange={e=>changeType(e.target.value as PaymentTarget)}><option value="supplier">مورد</option><option value="customer">عميل</option><option value="employee">موظف</option><option value="expense">مصروفات</option></select></label><label className="w-[132px]">التاريخ<DateInput required value={date} onChange={e=>setDate(e.target.value)} className={input}/></label></div>
  <label className="block">{target==='expense'?'فاتورة المصروف غير المسددة':target==='employee'?'الموظف (سلفة)':'العميل'}<select required className={input} value={id} onChange={e=>choose(e.target.value)}><option value="">اختر</option>{options.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
  {target==='employee'&&<p className="text-slate-600">صرف الموظف هنا سلفة تُسترد من الراتب. الرواتب المعتمدة تُصرف من كشف الرواتب.</p>}
  {selected&&<p>المتبقي: {(selected.remainingAmount||0).toFixed(2)} {selected.currency||'ILS'} | سعر تسجيل المصروف: {selected.exchangeRate||1}</p>}
  <div className="flex gap-2 flex-wrap"><label className="w-[130px]">العملة<input disabled value={currency} className={input}/></label><label className="w-[100px]">سعر الصرف الفعلي<input required type="number" min=".000001" step="any" disabled={currency==='ILS'} value={rate} onChange={e=>setRate(Number(e.target.value))} className={input}/></label><label className="w-[120px]">المبلغ<input required type="number" min=".01" step=".01" max={selected?.remainingAmount} value={amount||''} onChange={e=>setAmount(Number(e.target.value))} className={input}/></label></div>
  <div className="flex gap-2"><label className="w-[120px]">طريقة الصرف<select value={method} className={input} onChange={e=>{const m=e.target.value as typeof method;setMethod(m);setTreasury(m==='cash'?MAIN_CASH_TREASURY_CODE:'');}}><option value="cash">نقداً</option><option value="bank_transfer">بنكي</option></select></label>{method==='bank_transfer'&&<label className="flex-1">الحساب البنكي<select required className={input} value={treasury} onChange={e=>setTreasury(e.target.value)}><option value="">اختر</option>{treasuries.filter(t=>t.status==='active'&&t.type!=='cash_box'&&(!t.currency||t.currency===currency)).map(t=><option key={t.id} value={t.accountCode}>{t.name}</option>)}</select></label>}</div>
  <label className="block">ملاحظة الصرف<textarea rows={2} value={notes} onChange={e=>setNotes(e.target.value)} className="block w-full border rounded p-1"/></label>
  <footer className="flex justify-end gap-2 border-t pt-2"><button type="button" disabled={busy} onClick={onClose} className="border rounded px-3 h-8">إلغاء</button><button type="submit" disabled={busy} className="bg-rose-700 text-white rounded px-3 h-8">حفظ</button>{target==='customer'&&<button type="submit" data-print="1" disabled={busy} className="bg-blue-700 text-white rounded px-3 h-8">حفظ وطباعة</button>}</footer>
 </form></div>;
}
