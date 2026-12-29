import {nativeBalances} from '../utils/treasuryCurrencyBook';
import type {Account,AdvanceRecoveryPlan,EmployeeAdvance,PayrollSheet,PayrollSheetItem,PaymentVoucher,Treasury,TreasuryTransaction,Employee,EmployeeDeduction,EmployeeIncentive} from '../types';
import {canonicalTreasuryCode,requiredTreasury,ledgerAccountForTreasury,MAIN_CASH_TREASURY_CODE} from '../utils/treasuryCodes';
import {applyPayrollAllocations,beforeAdvance,eligibleAdvances,flexibleRecovery,outstandingAdvance,payrollMoney,validateRecoveryPlan} from '../utils/employeeAdvanceRecovery';
import {validateChanges,type EntityName,type ProposedChange,type JsonObject} from './types';
export const EMPLOYEE_POSTING_ENTITIES=['employeeAdvances','payrollSheets','employeeDeductions','employeeIncentives','employees','accounts','treasuries','vouchers','journalEntries'] as const;
export const employeePostingCommandId=(op:EmployeeOperation,now:string)=>'employee-posting-'+op.kind+'-'+op.id+'-'+now;
export type EmployeePostingRows=Record<string,readonly {id:string;value:any;version?:number}[]>;
export type EmployeeOperation=
 |{kind:'createAdvance';id:string;employeeId:string;amount:number;date:string;reason:string;treasuryCode:string;disburse:boolean;plan:AdvanceRecoveryPlan}
 |{kind:'disburseAdvance'|'cancelAdvance';id:string;treasuryCode?:string}
 |{kind:'updatePlan';id:string;plan:AdvanceRecoveryPlan}
 |{kind:'repayAdvance';id:string;amount:number;date:string;treasuryCode:string;requestId:string}
 |{kind:'approvePayroll';id:string;treasuryCode:string}
 |{kind:'reversePayroll';id:string};
const fail=(msg:string):never=>{throw Error(msg)};
const amount=(n:unknown)=>{if(typeof n!=='number'||!Number.isFinite(n)||n<0||Math.abs(n*100-Math.round(n*100))>0.00001||!Number.isSafeInteger(Math.round(n*100)))fail('EMPLOYEE_AMOUNT_INVALID');return payrollMoney(n as number)};
const positive=(n:unknown)=>{const v=amount(n);if(v<=0)fail('EMPLOYEE_AMOUNT_POSITIVE_REQUIRED');return v};
const dateOf=(d:string)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d)fail('EMPLOYEE_DATE_INVALID');return d};
const money=payrollMoney;
export function buildEmployeeFinancialPosting(rows:EmployeePostingRows,op:EmployeeOperation,now:string):ProposedChange[]{
 const today=dateOf(now.slice(0,10));if(!Number.isFinite(Date.parse(now)))fail('EMPLOYEE_DATE_INVALID');
 const changes=new Map<string,ProposedChange>();
 const values=<T,>(e:string):T[]=>(rows[e]||[]).map(r=>r.value).filter(Boolean);
 const row=(e:string,id:string)=>(rows[e]||[]).find(r=>r.id===id&&r.value);
 const put=(entity:EntityName,id:string,value:unknown)=>{changes.set(entity+'|'+id,{entity,id,value:JSON.parse(JSON.stringify(value)) as JsonObject})};
 const accounts=values<Account>('accounts'),employees=values<Employee>('employees'),advances=values<EmployeeAdvance>('employeeAdvances'),sheets=values<PayrollSheet>('payrollSheets');
 const emp=(id:string)=>{const e=employees.find(x=>x.id===id);if(!e)fail('EMPLOYEE_NOT_FOUND');return e!};
 const account=(code:string)=>{const a=accounts.find(x=>x.code===code);if(!a)fail('EMPLOYEE_GL_ACCOUNT_MISSING_'+code);if(a!.type!==(code==='5201'?'expense':'asset')||!Number.isFinite(Number(a!.balance)))fail('EMPLOYEE_GL_ACCOUNT_INVALID_'+code);return a!};
 const treasury=(code:string)=>{const normalized=canonicalTreasuryCode(code);if(!normalized)fail('EMPLOYEE_TREASURY_REQUIRED');const t=requiredTreasury(values<Treasury>('treasuries'),normalized===MAIN_CASH_TREASURY_CODE?'cash':'noncash',normalized);if(t.status!=='active'||t.currency&&t.currency!=='ILS')fail('EMPLOYEE_ILS_TREASURY_REQUIRED');return t};
 const method=(t:Treasury)=>t.type==='cash_box'?'cash' as const:'bank_transfer' as const;
 const gl=(t:Treasury)=>ledgerAccountForTreasury(t.type==='cash_box'?'cash':'noncash');
 const marker={employeePostingVersion:3,lastEmployeeOperation:op.kind,employeeOperation:op,employeeOperationAt:now};
 const unique=(e:string,id:string)=>{if(row(e,id))fail('EMPLOYEE_POSTING_ALREADY_EXISTS')};
 const journal=(ref:string,date:string,description:string,lines:Array<{code:string;debit:number;credit:number;counterpartyId?:string}>,referenceType:'payment'|'receipt'='payment')=>{
  const filtered=lines.filter(l=>l.debit!==0||l.credit!==0);
  if(!filtered.length)return;
  const id='je-'+ref;unique('journalEntries',id);
  let debit=0,credit=0;const deltas=new Map<string,number>();
  const out=filtered.map(l=>{const a=account(l.code),d=amount(l.debit),c=amount(l.credit);if(d&&c)fail('EMPLOYEE_JOURNAL_INVALID');debit=money(debit+d);credit=money(credit+c);deltas.set(l.code,money((deltas.get(l.code)||0)+(['asset','expense'].includes(a.type)?d-c:c-d)));return {accountCode:a.code,accountName:a.name,debit:d,credit:c,description,...(l.counterpartyId?{counterpartyId:l.counterpartyId}:{})}});
  if(debit!==credit||debit<=0||out.length<2)fail('EMPLOYEE_JOURNAL_UNBALANCED');
  put('journalEntries',id,{id,entryNumber:'JE-'+ref,date,createdAt:now,referenceId:ref,referenceType,description,lines:out,employeePostingVersion:3});
  for(const [code,delta] of deltas){const a=account(code),id=(rows.accounts||[]).find(r=>r.value?.code===code)?.id;if(!id)fail('EMPLOYEE_GL_ID_MISSING');put('accounts',id!,{...a,balance:money(Number(a.balance)+delta)})}
 };
 const voucher=(t:Treasury,id:string,partyId:string,partyName:string,n:number,date:string,relatedDocType:string,relatedDocId:string,description:string,receipt=false)=>{
  if(!n)return undefined;
  unique('vouchers',id);
  const voucherNumber=(receipt?'RC-':'PV-')+id;
  const v:PaymentVoucher&{employeePostingVersion:3}={id,voucherNumber,type:receipt?'receipt':'payment',date,partyId,partyName,...(partyId!=='payroll-batch'?{partyType:'employee',employeeId:partyId}:{}),amount:n,baseAmount:n,currency:'ILS',currencySymbol:'₪',exchangeRate:1,paymentMethod:method(t),treasuryAccountCode:t.accountCode,accountCode:relatedDocType.startsWith('payroll')?'5201':'1104',relatedDocType,relatedDocId,description,employeePostingVersion:3};
  put('vouchers',id,v);
  const delta=receipt?n:-n,balances=nativeBalances(t),previous=Number(balances.ILS||0);
  balances.ILS=money(previous+delta);
  const balance=money(Number(t.balance)+delta);
  if(!Number.isFinite(balance)||!Number.isFinite(balances.ILS))fail('EMPLOYEE_TREASURY_BALANCE_INVALID');
  const tx:TreasuryTransaction={id:'tx-'+id,treasuryId:t.id,treasuryName:t.name,date,type:receipt?'deposit':'withdrawal',amount:n,currency:'ILS',currencySymbol:'₪',exchangeRate:1,baseCurrency:'ILS',baseAmount:delta,balanceAfter:balance,balanceAfterCurrency:balances.ILS,voucherNumber,partyName,description,referenceType:relatedDocType.startsWith('payroll')?'payroll':'advance',referenceId:id};
  put('treasuries',t.id,{...t,balance,currencyBalances:balances,transactions:[tx,...(t.transactions||[])]});
  return v;
 };
 const withBalance=(a:EmployeeAdvance,entries:NonNullable<EmployeeAdvance['recoveryEntries']>)=>{
  const recovered=money(entries.reduce((s,x)=>s+positive(x.amount),0)),remaining=money(a.amount-recovered);
  if(remaining<0||new Set(entries.map(x=>x.id)).size!==entries.length)fail('ADVANCE_RECOVERY_EXCEEDS_BALANCE');
  return {...a,recoveryEntries:entries,recoveredAmount:recovered,remainingAmount:remaining,status:remaining===0?'deducted' as const:'pending' as const};
 };
 const postAdvance=(a:EmployeeAdvance,code:string,date:string)=>{
  const e=emp(a.employeeId),t=treasury(code),n=positive(a.amount);
  const v=voucher(t,'adv-'+a.id,e.id,e.name,n,date,'employee_advance',a.id,'صرف سلفة '+e.name)!;
  journal(v.id,date,v.description,[{code:'1104',debit:n,credit:0,counterpartyId:e.id},{code:gl(t),debit:0,credit:n}]);
  put('employees',e.id,{...e,paymentHistory:[{id:'sp-'+a.id,date,amount:n,type:'advance',period:date,paymentMethod:method(t),voucherNumber:v.voucherNumber,notes:a.reason},...(e.paymentHistory||[])]});
  put('employeeAdvances',a.id,{...withBalance(a,[]),...marker,disbursedImmediately:true,disbursedAt:date,treasuryAccountCode:t.accountCode,treasuryName:t.name,voucherNumber:v.voucherNumber});
 };
 if(op.kind==='createAdvance'){
  unique('employeeAdvances',op.id);const e=emp(op.employeeId),n=positive(op.amount),date=dateOf(op.date);
  if(date>today)fail('ADVANCE_FUTURE_DATE');const plan=validateRecoveryPlan(op.plan);
  const a:EmployeeAdvance={id:op.id,employeeId:e.id,employeeName:e.name,date,amount:n,reason:String(op.reason||''),treasuryAccountCode:canonicalTreasuryCode(op.treasuryCode),treasuryName:'',status:'pending',disbursedImmediately:false,recoveryPlan:plan,employeePostingVersion:3,recoveryEntries:[],recoveredAmount:0,remainingAmount:0};
  if(op.disburse)postAdvance(a,op.treasuryCode,date);else put('employeeAdvances',a.id,{...a,...marker});
 }else if(['disburseAdvance','cancelAdvance','updatePlan','repayAdvance'].includes(op.kind)){
  const a=advances.find(x=>x.id===op.id);
  if(!a||a.employeePostingVersion!==3||a.status==='cancelled')fail('ADVANCE_LEGACY_OR_MISSING_REVIEW');
  const current=a!;
  if(op.kind==='disburseAdvance'){
   if(current.disbursedImmediately)fail('ADVANCE_ALREADY_DISBURSED');postAdvance(current,op.treasuryCode||current.treasuryAccountCode,today);
  }else if(op.kind==='cancelAdvance'){
   if(current.disbursedImmediately)fail('ADVANCE_RETURN_FUNDS_FIRST');put('employeeAdvances',current.id,{...current,...marker,status:'cancelled'});
  }else if(op.kind==='updatePlan'){
   if(current.status==='deducted')fail('ADVANCE_ALREADY_SETTLED');put('employeeAdvances',current.id,{...current,...marker,recoveryPlan:validateRecoveryPlan(op.plan)});
  }else if(op.kind==='repayAdvance'){
   const n=positive(op.amount),date=dateOf(op.date),e=emp(current.employeeId);
   if(!current.disbursedImmediately||n>outstandingAdvance(current)||date<(current.disbursedAt||current.date)||date>today)fail('ADVANCE_REPAYMENT_INVALID');
   const t=treasury(op.treasuryCode),v=voucher(t,'repay-'+op.requestId,e.id,e.name,n,date,'employee_advance_repayment',current.id,'تسديد سلفة '+e.name,true)!;
   journal(v.id,date,v.description,[{code:gl(t),debit:n,credit:0},{code:'1104',debit:0,credit:n,counterpartyId:e.id}],'receipt');
   put('employeeAdvances',current.id,{...withBalance(current,[...(current.recoveryEntries||[]),{id:v.id,date,amount:n,kind:'receipt',voucherNumber:v.voucherNumber}]),...marker});
  }
 }else if(op.kind==='approvePayroll'){
  const sheet=sheets.find(s=>s.id===op.id);if(!sheet||sheet.status!=='draft')fail('PAYROLL_NOT_DRAFT');
  const s=sheet!,period=s.salaryType;
  if(!['daily','weekly','monthly'].includes(period))fail('PAYROLL_PERIOD_INVALID');
  const start=dateOf(s.startDate||today),end=dateOf(s.endDate||today);if(end<start)fail('PAYROLL_DATE_RANGE_INVALID');
  const cutoff=end<today?end:today;
  const included=s.items.filter(i=>i.isIncluded);if(!included.length||new Set(included.map(i=>i.employeeId)).size!==included.length)fail('PAYROLL_EMPLOYEE_SELECTION_INVALID');
  const deductions=values<EmployeeDeduction>('employeeDeductions'),incentives=values<EmployeeIncentive>('employeeIncentives');
  let totalBasic=0,totalAllowances=0,totalIncentives=0,totalDeductions=0,totalAdvances=0,totalNet=0;
  const deductionIds:string[]=[],incentiveIds:string[]=[],lines:Array<{code:string;debit:number;credit:number;counterpartyId?:string}>=[];
  const checked=included.map(line=>{
   const e=emp(line.employeeId);
   if(sheets.some(other=>other.id!==s.id&&other.status==='approved'&&other.startDate&&other.endDate&&other.startDate<=end&&other.endDate>=start&&other.items.some(i=>i.employeeId===e.id&&i.isIncluded)))fail('PAYROLL_PERIOD_ALREADY_APPROVED');
   for(const v of [line.basicSalary,line.allowances,line.incentives,line.deductions,line.advancesDeducted,line.netSalary])amount(v);
   const net=beforeAdvance(line);if(net<0)fail('PAYROLL_DEDUCTIONS_EXCEED_ENTITLEMENT');
   const allocations=line.advanceAllocations||[];
   if(new Set(allocations.map(a=>a.advanceId)).size!==allocations.length)fail('PAYROLL_ADVANCE_DUPLICATE');
   const eligible=eligibleAdvances(advances,e.id,cutoff,period);
   for(const a of allocations){positive(a.amount);if(!eligible.some(x=>x.id===a.advanceId&&a.amount<=outstandingAdvance(x)))fail('PAYROLL_ADVANCE_CHANGED_REOPEN');}
   const exact=money(allocations.reduce((n,a)=>n+a.amount,0));
   if(exact>net||exact!==line.advancesDeducted||money(net-exact)!==line.netSalary)fail('PAYROLL_ADVANCE_ALLOCATION_INVALID');
   const ds=deductions.filter(d=>d.employeeId===e.id&&d.status==='pending'&&d.date<=cutoff);
   const ins=incentives.filter(d=>d.employeeId===e.id&&d.status==='pending'&&d.date<=cutoff);
   if(ds.length&&money(ds.reduce((n,d)=>n+d.amount,0))!==line.deductions||ins.length&&money(ins.reduce((n,d)=>n+d.amount,0))!==line.incentives)fail('PAYROLL_PENDING_ADJUSTMENTS_CHANGED');
   for(const d of ds){deductionIds.push(d.id);put('employeeDeductions',d.id,{...d,status:'deducted',payrollSheetId:s.id,payrollSheetTitle:s.title,deductedAt:today})}
   for(const i of ins){incentiveIds.push(i.id);put('employeeIncentives',i.id,{...i,status:'paid',payrollSheetId:s.id,payrollSheetTitle:s.title,paidAt:today})}
   for(const allocation of allocations){const a=eligible.find(x=>x.id===allocation.advanceId)!;put('employeeAdvances',a.id,{...withBalance(a,[...(a.recoveryEntries||[]),{id:'payroll-'+s.id+'-'+a.id,date:today,kind:'payroll',amount:allocation.amount,payrollSheetId:s.id}]),employeePostingVersion:3});}
   totalBasic=money(totalBasic+line.basicSalary);totalAllowances=money(totalAllowances+line.allowances);totalIncentives=money(totalIncentives+line.incentives);totalDeductions=money(totalDeductions+line.deductions);totalAdvances=money(totalAdvances+exact);totalNet=money(totalNet+line.netSalary);
   if(net)lines.push({code:'5201',debit:net,credit:0,counterpartyId:e.id});
   if(exact)lines.push({code:'1104',debit:0,credit:exact,counterpartyId:e.id});
   return {...line,advanceAllocations:allocations};
  });
  if(money(totalNet+totalAdvances)<=0)fail('PAYROLL_ENTITLEMENT_POSITIVE_REQUIRED');
  const t=totalNet>0?treasury(op.treasuryCode):undefined;
  if(t&&Number(nativeBalances(t).ILS??0)<totalNet)fail('PAYROLL_TREASURY_INSUFFICIENT');
  const v=t?voucher(t,'salary-'+s.id,'payroll-batch',s.title,totalNet,today,'payroll',s.id,'صرف رواتب '+s.sheetNumber):undefined;
  if(t)lines.push({code:gl(t),debit:0,credit:totalNet});
  journal('salary-'+s.id,today,s.title,lines);
  for(const i of checked){const e=emp(i.employeeId);if(i.netSalary>0)put('employees',e.id,{...e,paymentHistory:[{id:'sp-'+s.id+'-'+e.id,date:today,amount:i.netSalary,type:'salary',period:s.period,paymentMethod:t?method(t):'cash',voucherNumber:v?.voucherNumber,notes:s.title},...(e.paymentHistory||[])]})}
  put('payrollSheets',s.id,{...s,...marker,items:s.items.map(i=>checked.find(c=>c.employeeId===i.employeeId&&i.isIncluded)||i),startDate:start,endDate:end,totalBasic,totalAllowances,totalIncentives,totalDeductions,totalAdvances,totalNet,employeesCount:checked.length,status:'approved',disbursedAt:today,treasuryAccountCode:t?.accountCode||'',treasuryName:t?.name||'',voucherNumber:v?.voucherNumber,adjustmentIds:{deductions:deductionIds,incentives:incentiveIds}});
 }else if(op.kind==='reversePayroll'){
  const s=sheets.find(x=>x.id===op.id);
  if(!s||s.status!=='approved'||s.employeePostingVersion!==3)fail('PAYROLL_LEGACY_REVERSAL_REVIEW');
  const sheet=s!;
  const oldJournal=row('journalEntries','je-salary-'+sheet.id)?.value;
  if(!oldJournal&&money(sheet.totalNet+sheet.totalAdvances)>0)fail('PAYROLL_ORIGINAL_JOURNAL_MISSING');
  for(const i of sheet.items.filter(x=>x.isIncluded))for(const alloc of i.advanceAllocations||[]){
   const a=advances.find(x=>x.id===alloc.advanceId),entries=a?.recoveryEntries||[];
   if(!a||entries.at(-1)?.payrollSheetId!==sheet.id||entries.at(-1)?.amount!==alloc.amount)fail('PAYROLL_LATER_ADVANCE_RECOVERY_REVIEW');
   put('employeeAdvances',a!.id,withBalance(a!,entries.slice(0,-1)));
  }
  for(const e of ['employeeDeductions','employeeIncentives'] as const)for(const id of sheet.adjustmentIds?.[e==='employeeDeductions'?'deductions':'incentives']||[]){
   const d=row(e,id)?.value;if(!d||d.payrollSheetId!==sheet.id)fail('PAYROLL_ADJUSTMENT_REVERSAL_REVIEW');
   const {payrollSheetId,payrollSheetTitle,deductedAt,paidAt,...rest}=d;put(e,id,{...rest,status:'pending'});
  }
  const t=sheet.totalNet>0?treasury(sheet.treasuryAccountCode):undefined;
  const v=t?voucher(t,'reverse-salary-'+sheet.id,'payroll-batch',sheet.title,sheet.totalNet,today,'payroll_reversal',sheet.id,'عكس صرف رواتب '+sheet.sheetNumber,true):undefined;
  if(oldJournal)journal('reverse-salary-'+sheet.id,today,'عكس '+sheet.title,oldJournal.lines.map((l:any)=>({code:l.accountCode,debit:l.credit,credit:l.debit,counterpartyId:l.counterpartyId})),v?'receipt':'payment');
  put('payrollSheets',sheet.id,{...sheet,...marker,status:'reversed',reversedAt:today,reversalVoucherNumber:v?.voucherNumber});
 }else fail('EMPLOYEE_OPERATION_INVALID');
 const result=[...changes.values()];validateChanges(result);return result;
}

// Telegram payroll drafts use the same allocation and rounding primitives as Windows.
export {suggestedAllocations,applyPayrollAllocations,eligibleAdvances,outstandingAdvance,payrollMoney} from '../utils/employeeAdvanceRecovery';
