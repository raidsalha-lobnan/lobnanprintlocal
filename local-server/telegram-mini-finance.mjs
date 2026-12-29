import crypto from 'node:crypto';
import {InputError} from './sync-domain.mjs';
import {authorizeCommand} from './access-policy.mjs';
import {CHEQUE_ACTIONS} from './cheque-domain.mjs';
import {EMPLOYEE_POSTING_ENTITIES,buildEmployeeFinancialPosting,employeePostingCommandId,suggestedAllocations,eligibleAdvances,outstandingAdvance,payrollMoney,applyPayrollAllocations} from './employee-financial-builder.compiled.mjs';
import {buildTreasuryTransferPosting,treasuryTransferCommandId,buildStandaloneTreasuryPosting,standaloneTreasuryCommandId,standaloneTreasuryContraAllowed,STANDALONE_TREASURY_ACCOUNTS} from './treasury-transfer-builder.compiled.mjs';
import {miniCurrencies,miniCurrencyFields} from './telegram-mini-financial-options.mjs';

const fail=(code,status=409)=>{throw new InputError(code,status)};
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const str=(v,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
const id=v=>{if(typeof v!=='string'||!(/^[a-zA-Z0-9_-]{1,180}$/).test(v))fail('MINI_FINANCE_ID_INVALID',422);return v;};
const date=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)fail('MINI_FINANCE_DATE_INVALID',422);return v;};
const money=v=>{if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1e8||Math.abs(v*100-Math.round(v*100))>0.00001)fail('MINI_FINANCE_AMOUNT_INVALID',422);return payrollMoney(v)};
const positive=v=>{const n=money(v);if(n<=0)fail('MINI_FINANCE_POSITIVE_REQUIRED',422);return n;};
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const fingerprint=v=>crypto.createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
const live=r=>r.value&&!r.value._deleted;
const values=(rows,e)=>(rows[e]||[]).map(r=>r.value);
const find=(rows,e,key)=>(rows[e]||[]).find(r=>r.id===key);
const requireVisible=(rows,auth,e,key)=>{const r=find(rows,e,id(key));if(!r||!auth.access.canRead(e,r.value,r.id))fail('MINI_FINANCE_RECORD_NOT_VISIBLE',403);return r;};
const exact=(r,version)=>{if(!Number.isSafeInteger(version)||version!==r.version)fail('MINI_FINANCE_VERSION_CHANGED');return r;};
const permitted=(auth,permission)=>{if(!auth.access.can(permission))fail('MINI_FINANCE_PERMISSION_DENIED',403);};
const newCheques=new Set(['receive','issue','receive_transfer']);
const employeeActions=new Set(['createAdvance','disburseAdvance','cancelAdvance','updatePlan','repayAdvance','createPayroll','editPayroll','deletePayroll','approvePayroll','reversePayroll','createDeduction','createIncentive','cancelDeduction','cancelIncentive']);
const salaryTypes=['daily','weekly','monthly'];
export function miniFinanceCapabilities(access){
 const can=p=>access.can(p),accounting=can('view_accounting'),add=can('add');
 return {cheques:accounting,employees:accounting,treasury:accounting&&can('transfer_funds'),receive:accounting&&add&&can('create_receipt'),issue:accounting&&add&&can('create_payment'),moveCheque:accounting&&add&&can('transfer_funds'),add:accounting&&add,edit:accounting&&can('edit'),remove:accounting&&can('soft_delete'),standaloneDeposit:accounting&&add&&can('edit')&&can('transfer_funds')&&can('create_receipt'),standaloneWithdrawal:accounting&&add&&can('edit')&&can('transfer_funds')&&can('create_payment')};
}
export function standaloneTreasuryAccountOptions(rows,access){
 return Object.fromEntries(Object.keys(STANDALONE_TREASURY_ACCOUNTS).map(kind=>[kind,rows.filter(r=>r.entity==='accounts'&&r.value&&!r.value._deleted&&standaloneTreasuryContraAllowed(r.value,kind)&&access.canRead('accounts',r.value,r.record_id)).filter(r=>rows.filter(x=>x.entity==='accounts'&&x.value?.code===r.value.code&&!x.value?._deleted).length===1).map(r=>({code:r.value.code,name:r.value.name})).sort((a,b)=>a.code.localeCompare(b.code,'en',{numeric:true}))]));
}
async function readRows(db,workspace,entities){
 const q=await db.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL",[workspace,entities]);
 const rows=Object.fromEntries(entities.map(e=>[e,[]]));
 for(const r of q.rows)if(live(r))rows[r.entity].push({id:r.record_id,version:Number(r.version),value:r.value});
 return rows;
}
const selectFields=(v,fields)=>Object.fromEntries(fields.filter(k=>v[k]!==undefined).map(k=>[k,v[k]]));
const LIST_FIELDS={
 cheques:['serial','chequeNumber','status','direction','location','amount','currency','exchangeRate','dueDate','date','branchId','bankTreasuryCode','bankName','drawerName','sourceCustomerId','supplierId','holderId','holderType','nonTransferable'],
 employeeAdvances:['employeeId','employeeName','amount','date','status','disbursedImmediately','reason','treasuryAccountCode','recoveryPlan','voucherNumber','employeePostingVersion'],
 payrollSheets:['sheetNumber','title','status','startDate','endDate','period','salaryType','calculationSystem','treasuryAccountCode','totalNet','totalAdvances','employeePostingVersion','items','notes'],
 employeeDeductions:['employeeId','employeeName','date','amount','reason','status'],
 employeeIncentives:['employeeId','employeeName','date','amount','reason','status'],
 employees:['name','code','status','salaryType','salaryAmount','allowances','department','jobTitle'],
 branches:['name','code'],
 expenses:['expenseNumber','description','date','amount','remainingAmount','partyType','partyId','employeeId','status','currency','expensePostingVersion','paymentStatus','paidAmount']
};
function visibleRecord(auth,rows,e,r){
 if(!auth.access.canRead(e,r.value,r.id))return false;
 if(e==='payrollSheets')return (r.value.items||[]).every(x=>{const emp=find(rows,'employees',x.employeeId);return emp&&auth.access.canRead('employees',emp.value,emp.id);});
 if(['employeeAdvances','employeeDeductions','employeeIncentives'].includes(e)){const emp=find(rows,'employees',r.value.employeeId);return !!emp&&auth.access.canRead('employees',emp.value,emp.id);}
 return true;
}
export async function listMiniFinance(service,auth,section){
 permitted(auth,'view_accounting');
 if(!['cheques','employees','treasury'].includes(section))fail('MINI_FINANCE_SECTION_INVALID',422);
 if(section==='treasury'){
  permitted(auth,'transfer_funds');
  const q=await service.pool.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND value->>'treasuryStandaloneVersion'='1' ORDER BY value->>'date' DESC,record_id DESC",[service.workspace]);
  return {ok:true,records:{treasuryVouchers:q.rows.filter(r=>live(r)&&auth.access.canRead('vouchers',r.value,r.record_id)).map(r=>({id:r.record_id,version:Number(r.version),...selectFields(r.value,['voucherNumber','type','date','partyName','amount','currency','status','description'])}))}};
 }
 const entities=section==='cheques'?['cheques','branches','expenses']:section==='employees'?['employees','employeeAdvances','employeeDeductions','employeeIncentives','payrollSheets']:['branches'];
 const rows=await readRows(service.pool,service.workspace,entities);
 return {ok:true,records:Object.fromEntries(entities.map(e=>[e,rows[e].filter(r=>visibleRecord(auth,rows,e,r)).sort((a,b)=>String(b.value.date||b.value.createdAt||'').localeCompare(String(a.value.date||a.value.createdAt||''))||a.id.localeCompare(b.id)).map(r=>({id:r.id,version:r.version,...selectFields(r.value,LIST_FIELDS[e]),...(e==='employeeAdvances'?{remainingAmount:outstandingAdvance(r.value)}:{}),...(e==='payrollSheets'?{items:(r.value.items||[]).map(i=>selectFields(i,['employeeId','employeeName','employeeCode','jobTitle','department','salaryType','workDays','basicSalary','allowances','incentives','deductions','advanceAllocations','advancesDeducted','netSalary','isIncluded','notes']))}:{})}))]))};
}
function employeeVisible(rows,auth,key){const r=requireVisible(rows,auth,'employees',key);if(['inactive','terminated'].includes(r.value.status))fail('MINI_FINANCE_EMPLOYEE_INACTIVE');return r.value;}
function treasuryVisible(rows,auth,code){const matches=(rows.treasuries||[]).filter(r=>r.value.accountCode===code);if(matches.length!==1)fail('MINI_FINANCE_TREASURY_REQUIRED');return requireVisible(rows,auth,'treasuries',matches[0].id).value;}
function payrollPeriod(body,now){
 const startDate=date(body.startDate),endDate=date(body.endDate);
 const calculationSystem=body.calculationSystem;
 if(endDate<startDate||!['all',...salaryTypes].includes(calculationSystem))fail('MINI_FINANCE_PAYROLL_PERIOD_INVALID',422);
 const salaryType=calculationSystem==='all'?'monthly':calculationSystem;
 const cutoff=endDate<now.slice(0,10)?endDate:now.slice(0,10);
 return {startDate,endDate,calculationSystem,salaryType,cutoff};
}
function payrollLines(rows,auth,body,now){
 const {salaryType,calculationSystem,cutoff}=payrollPeriod(body,now);
 if(!Array.isArray(body.employeeIds)||!body.employeeIds.length||body.employeeIds.length>60||new Set(body.employeeIds).size!==body.employeeIds.length)fail('MINI_FINANCE_PAYROLL_SELECTION_INVALID',422);
 const days=body.workDays??26,weeks=body.weeks??1;
 if(!Number.isInteger(days)||days<0||days>366||!Number.isInteger(weeks)||weeks<1||weeks>52)fail('MINI_FINANCE_PAYROLL_DAYS_INVALID',422);
 return body.employeeIds.map(key=>{
  const e=employeeVisible(rows,auth,key);
  if(calculationSystem!=='all'&&e.salaryType!==calculationSystem)fail('MINI_FINANCE_PAYROLL_SALARY_TYPE_CHANGED');
  const basicSalary=money(payrollMoney((e.salaryAmount||0)*(e.salaryType==='daily'?days:e.salaryType==='weekly'&&calculationSystem==='all'?weeks:1))),allowances=money(e.allowances||0);
  const total=entity=>{
   const relevant=(rows[entity]||[]).filter(r=>r.value.employeeId===e.id&&r.value.status==='pending'&&r.value.date<=cutoff);
   // Never omit hidden adjustments from a financial calculation and never
   // disclose their amounts. A fully authorized payroll operator must review.
   if(relevant.some(r=>!auth.access.canRead(entity,r.value,r.id)))fail('MINI_FINANCE_PAYROLL_SCOPE_DENIED',403);
   return payrollMoney(relevant.reduce((n,r)=>n+r.value.amount,0));
  };
  const incentives=total('employeeIncentives'),deductions=total('employeeDeductions');
  const advances=values(rows,'employeeAdvances'),available=payrollMoney(Math.max(0,basicSalary+allowances+incentives-deductions));
  const eligible=eligibleAdvances(advances,e.id,cutoff,salaryType);
  if(eligible.some(a=>!auth.access.canRead('employeeAdvances',a,a.id)))fail('MINI_FINANCE_PAYROLL_SCOPE_DENIED',403);
  const allocations=suggestedAllocations(advances,e.id,cutoff,salaryType,available);
  const advancesDeducted=payrollMoney(allocations.reduce((n,x)=>n+x.amount,0));
  return {id:'psi-'+e.id,employeeId:e.id,employeeName:e.name,employeeCode:e.code,department:e.department,jobTitle:e.jobTitle,salaryType:e.salaryType,...(e.salaryType==='daily'?{workDays:days}:{}),basicSalary,allowances,incentives,deductions,advanceAllocations:allocations,advancesDeducted,netSalary:payrollMoney(available-advancesDeducted),isIncluded:true,eligible:eligible.map(a=>({id:a.id,date:a.date,remaining:outstandingAdvance(a),reason:a.reason}))};
 });
}
export async function previewMiniPayroll(service,auth,body){
 permitted(auth,'view_accounting');permitted(auth,'add');
 const rows=await readRows(service.pool,service.workspace,['employees','employeeAdvances','employeeDeductions','employeeIncentives']);
 return {ok:true,items:payrollLines(rows,auth,body,new Date().toISOString())};
}
function planPayrollDraft(rows,auth,body,now,key,old){
 const {startDate,endDate,calculationSystem,salaryType,cutoff}=payrollPeriod(body,now);
 const title=str(body.title),treasury=treasuryVisible(rows,auth,body.treasuryCode);
 if(!title||treasury.status!=='active'||(treasury.currency||'ILS')!=='ILS')fail('MINI_FINANCE_PAYROLL_FIELDS_INVALID',422);
 if(!Array.isArray(body.items)||!body.items.length||body.items.length>60||new Set(body.items.map(i=>i.employeeId)).size!==body.items.length)fail('MINI_FINANCE_PAYROLL_SELECTION_INVALID',422);
 const items=body.items.map(i=>{
  const e=employeeVisible(rows,auth,i.employeeId);
  if(calculationSystem!=='all'&&salaryType!==e.salaryType)fail('MINI_FINANCE_PAYROLL_SALARY_TYPE_CHANGED');
  const item={id:'psi-'+e.id,employeeId:e.id,employeeName:e.name,employeeCode:e.code,jobTitle:e.jobTitle,department:e.department,salaryType:e.salaryType,basicSalary:money(i.basicSalary),allowances:money(i.allowances),incentives:money(i.incentives),deductions:money(i.deductions),isIncluded:true,notes:str(i.notes)};
  if(e.salaryType==='daily'&&Number.isInteger(i.workDays)&&i.workDays>=0&&i.workDays<=366)item.workDays=i.workDays;
  if(item.basicSalary+item.allowances+item.incentives<item.deductions)fail('PAYROLL_DEDUCTIONS_EXCEED_ENTITLEMENT');
  const allocations=i.advanceAllocations||[];
  if(!Array.isArray(allocations)||new Set(allocations.map(a=>a.advanceId)).size!==allocations.length)fail('PAYROLL_ADVANCE_DUPLICATE');
  const clean=allocations.map(a=>({advanceId:requireVisible(rows,auth,'employeeAdvances',a.advanceId).id,amount:positive(a.amount)}));
  const normalized=applyPayrollAllocations(item,clean,values(rows,'employeeAdvances'),cutoff,salaryType);
  if(clean.length!==normalized.advanceAllocations.length||clean.some(a=>!normalized.advanceAllocations.some(x=>x.advanceId===a.advanceId&&x.amount===a.amount)))fail('PAYROLL_ADVANCE_CHANGED_REOPEN');
  return normalized;
 });
 const sum=k=>payrollMoney(items.reduce((n,i)=>n+i[k],0));
 return JSON.parse(JSON.stringify({id:key,sheetNumber:old?.sheetNumber||'PR-'+now.slice(0,4)+'-'+key.slice(4,12),createdAt:old?.createdAt||now,status:'draft',title,period:str(body.period)||startDate+' / '+endDate,startDate,endDate,salaryType,calculationSystem,treasuryAccountCode:treasury.accountCode,treasuryName:treasury.name,items,totalBasic:sum('basicSalary'),totalAllowances:sum('allowances'),totalIncentives:sum('incentives'),totalDeductions:sum('deductions'),totalAdvances:sum('advancesDeducted'),totalNet:sum('netSalary'),employeesCount:items.length,notes:str(body.notes,400)}));
}
function currency(rows,code,rate){
 const settings=find(rows,'settings','global')?.value||find(rows,'settings','workspace-settings')?.value||{};
 if(!miniCurrencies(settings).some(c=>c.code===code))fail('MINI_FINANCE_CURRENCY_NOT_ENABLED');
 return miniCurrencyFields(code,rate);
}
function chequePlan(rows,auth,draftId,b){
 if(!CHEQUE_ACTIONS.has(b.action))fail('MINI_FINANCE_CHEQUE_ACTION_INVALID',422);
 const created=newCheques.has(b.action),key=created?'chq-tg-'+draftId:id(b.chequeId);
 const prior=created?null:exact(requireVisible(rows,auth,'cheques',key),b.expectedVersion);
 const a={id:'cact-tg-'+draftId,chequeId:key,kind:b.action,date:date(b.date),expectedChequeVersion:prior?.version||0,branchId:created?requireVisible(rows,auth,'branches',b.branchId).id:prior.value.branchId,notes:str(b.notes,400)};
 if(created){
  Object.assign(a,currency(rows,b.currency,b.exchangeRate),{amount:positive(b.amount),chequeNumber:str(b.chequeNumber,120),bankName:str(b.bankName,120),drawerName:str(b.drawerName),dueDate:date(b.dueDate),nonTransferable:b.nonTransferable===true});
  if(b.action==='receive')a.customerId=id(b.customerId);
  if(b.action==='issue'){a.supplierId=id(b.supplierId);a.bankTreasuryCode=str(b.bankTreasuryCode);}
  if(b.action==='receive_transfer'){
   Object.assign(a,{sourceType:str(b.sourceType),sourceId:id(b.sourceId),targetType:str(b.targetType),targetId:id(b.targetId),handOverProof:str(b.handOverProof)});
   if(b.expenseId)a.expenseId=id(b.expenseId);
   if(b.endorsementExchangeRate!==undefined)a.endorsementExchangeRate=b.endorsementExchangeRate;
  }
 }else{
  if(b.bankTreasuryCode)a.bankTreasuryCode=str(b.bankTreasuryCode);
  if(b.supplierId)a.supplierId=id(b.supplierId);
  if(b.bankReference)a.bankReference=str(b.bankReference,160);
  if(b.exchangeRate!==undefined)a.exchangeRate=b.exchangeRate;
 }
 return {entity:'cheques',recordId:key,commandId:'cheque-cmd-'+a.id,changes:[{entity:'chequeActions',id:a.id,expectedVersion:0,value:a}]};
}
function recoveryPlan(b){
 const p=b.plan;if(!p||typeof p!=='object')fail('MINI_FINANCE_RECOVERY_PLAN_REQUIRED',422);
 return {mode:str(p.mode),period:str(p.period),startDate:date(p.startDate),...(p.value!==undefined?{value:p.value}:{}),...(typeof p.paused==='boolean'?{paused:p.paused}:{})};
}
function employeePlan(rows,auth,draftId,b,now){
 const action=b.action;if(!employeeActions.has(action))fail('MINI_FINANCE_EMPLOYEE_ACTION_INVALID',422);
 if(['createPayroll','editPayroll','deletePayroll'].includes(action)){
  const root=action==='createPayroll'?'prs-'+draftId:id(b.recordId);
  const old=action==='createPayroll'?null:exact(requireVisible(rows,auth,'payrollSheets',root),b.expectedVersion);
  if(old&&(!visibleRecord(auth,rows,'payrollSheets',old)||old.value.status!=='draft'))fail('PAYROLL_NOT_DRAFT');
  const value=action==='deletePayroll'?null:planPayrollDraft(rows,auth,b,now,root,old?.value);
  return {entity:'payrollSheets',recordId:root,commandId:'mini-employee-'+draftId,changes:[{entity:'payrollSheets',id:root,value,expectedVersion:old?.version||0}],deleted:!value,number:old?.value.sheetNumber};
 }
 if(['createDeduction','createIncentive','cancelDeduction','cancelIncentive'].includes(action)){
  const deduction=action.endsWith('Deduction'),entity=deduction?'employeeDeductions':'employeeIncentives',created=action.startsWith('create'),root=created?(deduction?'ded-':'inc-')+draftId:id(b.recordId);
  const old=created?null:exact(requireVisible(rows,auth,entity,root),b.expectedVersion);
  if(old&&old.value.status!=='pending')fail('MINI_FINANCE_ADJUSTMENT_NOT_PENDING');
  const e=created?employeeVisible(rows,auth,b.employeeId):requireVisible(rows,auth,'employees',old.value.employeeId).value;
  if(created&&!str(b.reason,400))fail('MINI_FINANCE_ADJUSTMENT_REASON_REQUIRED',422);
  const value=created?{id:root,employeeId:e.id,employeeName:e.name,date:date(b.date),amount:positive(b.amount),reason:str(b.reason,400),status:'pending'}:{...old.value,status:'cancelled'};
  return {entity,recordId:root,commandId:'mini-employee-'+draftId,changes:[{entity,id:root,expectedVersion:old?.version||0,value}]};
 }
 const payroll=['approvePayroll','reversePayroll'].includes(action),entity=payroll?'payrollSheets':'employeeAdvances',created=action==='createAdvance',root=created?'adv-'+draftId:id(b.recordId);
 const old=created?null:exact(requireVisible(rows,auth,entity,root),b.expectedVersion);
 if(old&&!visibleRecord(auth,rows,entity,old))fail('MINI_FINANCE_RECORD_NOT_VISIBLE',403);
 if(!payroll){if(created)employeeVisible(rows,auth,b.employeeId);else requireVisible(rows,auth,'employees',old.value.employeeId);}
 let op={kind:action,id:root};
 if(created){op={...op,employeeId:id(b.employeeId),amount:positive(b.amount),date:date(b.date),reason:str(b.reason,400),treasuryCode:treasuryVisible(rows,auth,b.treasuryCode).accountCode,disburse:b.disburse===true,plan:recoveryPlan(b)};if(op.disburse)permitted(auth,'create_payment');}
 if(action==='disburseAdvance'||action==='approvePayroll'){permitted(auth,'create_payment');op.treasuryCode=treasuryVisible(rows,auth,b.treasuryCode).accountCode;}
 if(action==='updatePlan')op.plan=recoveryPlan(b);
 if(action==='repayAdvance'){permitted(auth,'create_receipt');op={...op,amount:positive(b.amount),date:date(b.date),treasuryCode:treasuryVisible(rows,auth,b.treasuryCode).accountCode,requestId:draftId};}
 if(action==='reversePayroll'){permitted(auth,'create_receipt');if(old.value.totalNet>0)treasuryVisible(rows,auth,old.value.treasuryAccountCode);}
 let changes;try{changes=buildEmployeeFinancialPosting(rows,op,now)}catch(e){fail(String(e.message||e));}
 return {entity,recordId:root,commandId:employeePostingCommandId(op,now),changes:changes.map(c=>({...c,expectedVersion:find(rows,c.entity,c.id)?.version||0}))};
}
const standaloneActions=new Set(['standaloneDeposit','standaloneWithdrawal']);
function treasuryPlan(rows,auth,draftId,b,now){
 permitted(auth,'transfer_funds');
 if(standaloneActions.has(b.action)){
  const operationType=b.action==='standaloneDeposit'?'deposit':'withdrawal';
  permitted(auth,operationType==='deposit'?'create_receipt':'create_payment');
  const t=requireVisible(rows,auth,'treasuries',b.treasuryId);
  const matches=rows.accounts.filter(a=>a.value.code===b.contraAccountCode);
  if(matches.length!==1)fail('TREASURY_STANDALONE_CONTRA_INVALID');
  requireVisible(rows,auth,'accounts',matches[0].id);
  const r={id:'trf-'+draftId,operationType,treasuryId:t.id,contraAccountCode:str(b.contraAccountCode),amount:positive(b.amount),currencyCode:b.currency,exchangeRate:b.exchangeRate,date:date(b.date),partyName:str(b.partyName),notes:str(b.notes,400),now};
  currency(rows,b.currency,b.exchangeRate);
  let changes;try{changes=buildStandaloneTreasuryPosting(rows,r)}catch(e){fail(String(e.message||e));}
  return {entity:'journalEntries',recordId:'je-'+r.id,commandId:standaloneTreasuryCommandId(r),voucherId:'vch-'+r.id,changes:changes.map(c=>({...c,expectedVersion:find(rows,c.entity,c.id)?.version||0}))};
 }

 requireVisible(rows,auth,'treasuries',b.sourceTreasuryId);requireVisible(rows,auth,'treasuries',b.destTreasuryId);
 if(!['deposit','withdrawal','transfer','exchange'].includes(b.action))fail('MINI_FINANCE_TREASURY_ACTION_INVALID',422);
 const r={id:'trf-'+draftId,operationType:b.action,sourceTreasuryId:b.sourceTreasuryId,destTreasuryId:b.destTreasuryId,amount:positive(b.amount),currencyCode:b.currency,exchangeRate:b.exchangeRate,date:date(b.date),notes:str(b.notes,400),now};
 // An exchange from ILS quotes the actual foreign rate, not ILS=1.
 currency(rows,b.currency,b.currency==='ILS'?1:b.exchangeRate);
 if(b.action==='exchange'){
  currency(rows,b.destinationCurrency,b.destinationCurrency==='ILS'?1:(b.currency==='ILS'?b.exchangeRate:b.destinationExchangeRate));
  Object.assign(r,{destinationCurrency:b.destinationCurrency,destinationAmount:positive(b.destinationAmount),...(b.destinationExchangeRate!==undefined?{destinationExchangeRate:b.destinationExchangeRate}:{})});
 }
 let changes;try{changes=buildTreasuryTransferPosting(rows,r)}catch(e){fail(String(e.message||e));}
 return {entity:'journalEntries',recordId:'je-'+r.id,commandId:treasuryTransferCommandId(r),changes:changes.map(c=>({...c,expectedVersion:find(rows,c.entity,c.id)?.version||0}))};
}
export async function commitMiniFinance(service,auth,draftId,kind,body){
 permitted(auth,'view_accounting');
 if(!uuid(draftId)||!['cheque','employee','treasury'].includes(kind)||!body||typeof body!=='object'||Array.isArray(body))fail('MINI_FINANCE_REQUEST_INVALID',422);
 if(kind==='treasury')permitted(auth,'transfer_funds');
 const workspace=service.workspace,hash=fingerprint({kind,body});
 return service.syncService.withTx(async client=>{
  await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
  await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
  const previous=(await client.query('SELECT telegram_user_id,app_user_id,fingerprint,kind,receipt FROM sync_telegram_financial_requests WHERE workspace=$1 AND request_id=$2',[workspace,draftId])).rows[0];
  if(previous){
   if(previous.telegram_user_id!==auth.telegramUserId||previous.app_user_id!==auth.user.id)fail('MINI_FINANCE_REQUEST_OWNER_MISMATCH',403);
   if(previous.fingerprint!==hash||previous.kind!==kind)fail('MINI_FINANCE_REQUEST_REUSED');
   return previous.receipt;
  }
  const entities=kind==='cheque'?['cheques','branches','settings']:kind==='employee'?EMPLOYEE_POSTING_ENTITIES:['treasuries','accounts','journalEntries','settings',...(standaloneActions.has(body.action)?['vouchers']:[])];
  const rows=await readRows(client,workspace,entities),now=new Date().toISOString();
  const plan=kind==='cheque'?chequePlan(rows,auth,draftId,body):kind==='employee'?employeePlan(rows,auth,draftId,body,now):treasuryPlan(rows,auth,draftId,body,now);
  if(!plan.changes.length||plan.changes.length>80)fail('MINI_FINANCE_TOO_MANY_EFFECTS');
  const command={id:plan.commandId,workspaceId:workspace,actorId:auth.user.id,createdAt:Date.parse(now),attempts:0,retryAt:0,status:'pending',changes:plan.changes};
  await authorizeCommand(client,workspace,auth.access,command);
  const result=await service.syncService.pushInTx(workspace,command,auth.user.id,client);
  const root=result.changes.find(c=>c.entity===plan.entity&&c.id===plan.recordId);
  if(!root||(!plan.deleted&&!root.value)||(plan.deleted&&root.value!==null))fail('MINI_FINANCE_CONFIRMATION_MISSING',503);
  const record=root.value||{},number=record.serial||record.sheetNumber||record.voucherNumber||record.entryNumber||plan.number||plan.recordId;
  if(kind==='cheque'&&!record.history?.some(h=>h.id==='cact-tg-'+draftId))fail('MINI_FINANCE_CONFIRMATION_MISSING',503);
  const voucher=plan.voucherId?result.changes.find(c=>c.entity==='vouchers'&&c.id===plan.voucherId):null;
  if(plan.voucherId&&(!voucher?.value||voucher.value.treasuryStandaloneVersion!==1))fail('MINI_FINANCE_CONFIRMATION_MISSING',503);
  const receipt={ok:true,kind,draftId,commandId:plan.commandId,recordId:plan.recordId,number:voucher?.value.voucherNumber||number,status:plan.deleted?'deleted':record.status||'posted',version:root.version,...(voucher?{voucherId:voucher.id,voucherNumber:voucher.value.voucherNumber,voucherVersion:voucher.version}:{})};
  await client.query('INSERT INTO sync_telegram_financial_requests(workspace,request_id,telegram_user_id,app_user_id,kind,fingerprint,receipt) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)',[workspace,draftId,auth.telegramUserId,auth.user.id,kind,hash,JSON.stringify(receipt)]);
  return receipt;
 });
}
