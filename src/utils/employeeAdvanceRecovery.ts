import type {AdvanceRecoveryPlan,EmployeeAdvance,PayrollAdvanceAllocation,PayrollSheetItem,SalaryType} from '../types';
export const payrollMoney=(n:number)=>Math.round((n+Number.EPSILON)*100)/100;
export const flexibleRecovery=(date:string):AdvanceRecoveryPlan=>({mode:'flexible',period:'any',startDate:date});
export function validateRecoveryPlan(p:AdvanceRecoveryPlan){
 if(!p||!['manual','flexible','full','fixed','count','percent'].includes(p.mode)||!['any','daily','weekly','monthly'].includes(p.period)||!/^\d{4}-\d{2}-\d{2}$/.test(p.startDate)||!Number.isFinite(Date.parse(p.startDate))||new Date(p.startDate).toISOString().slice(0,10)!==p.startDate||p.paused!==undefined&&typeof p.paused!=='boolean')throw Error('ADVANCE_RECOVERY_PLAN_INVALID');
 if(['fixed','count','percent'].includes(p.mode)&&(!Number.isFinite(p.value)||Number(p.value)<=0||p.mode==='count'&&!Number.isSafeInteger(p.value)||p.mode==='percent'&&Number(p.value)>100))throw Error('ADVANCE_RECOVERY_VALUE_INVALID');
 return {...p};
}
export function outstandingAdvance(a:EmployeeAdvance):number{
 if(!a.disbursedImmediately||a.status==='cancelled')return 0;
 if(a.employeePostingVersion!==3)return a.status==='deducted'?0:payrollMoney(Number(a.amount)||0);
 return payrollMoney(a.amount-(a.recoveryEntries||[]).reduce((s,r)=>s+Number(r.amount),0));
}
export function eligibleAdvances(advances:EmployeeAdvance[],employeeId:string,date:string,period:SalaryType){
 return advances.filter(a=>a.employeeId===employeeId&&a.employeePostingVersion===3&&a.status==='pending'&&a.disbursedImmediately&&outstandingAdvance(a)>0&&(a.disbursedAt||a.date)<=date&&!a.recoveryPlan?.paused&&a.recoveryPlan?.mode!=='manual'&&(a.recoveryPlan?.startDate||a.date)<=date&&(a.recoveryPlan?.period==='any'||!a.recoveryPlan?.period||a.recoveryPlan.period===period)).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
}
export const beforeAdvance=(line:Pick<PayrollSheetItem,'basicSalary'|'allowances'|'incentives'|'deductions'>)=>payrollMoney(line.basicSalary+line.allowances+line.incentives-line.deductions);
export function suggestedAllocations(advances:EmployeeAdvance[],employeeId:string,date:string,period:SalaryType,net:number):PayrollAdvanceAllocation[]{
 let available=Math.max(0,net);const allocations:PayrollAdvanceAllocation[]=[];
 for(const a of eligibleAdvances(advances,employeeId,date,period)){
  const p=a.recoveryPlan||flexibleRecovery(a.date),remaining=outstandingAdvance(a);
  const suggested=p.mode==='full'?remaining:p.mode==='fixed'?Number(p.value):p.mode==='count'?Math.ceil(a.amount*100/Number(p.value))/100:p.mode==='percent'?payrollMoney(Math.max(0,net)*Number(p.value)/100):0;
  const amount=payrollMoney(Math.min(remaining,available,Math.max(0,suggested||0)));
  if(amount>0)allocations.push({advanceId:a.id,amount});available=payrollMoney(available-amount);
 }
 return allocations;
}
export function applyPayrollAllocations(line:PayrollSheetItem,allocations:PayrollAdvanceAllocation[],advances:EmployeeAdvance[],date:string,period:SalaryType):PayrollSheetItem{
 const available=Math.max(0,beforeAdvance(line));let room=available;
 const eligible=eligibleAdvances(advances,line.employeeId,date,period);
 const clean:PayrollAdvanceAllocation[]=[];
 for(const a of eligible){
  const requested=Number(allocations.find(x=>x.advanceId===a.id)?.amount||0);
  const amount=payrollMoney(Math.min(outstandingAdvance(a),room,Math.max(0,Number.isFinite(requested)?requested:0)));
  if(amount>0)clean.push({advanceId:a.id,amount});room=payrollMoney(room-amount);
 }
 return {...line,advanceAllocations:clean,advancesDeducted:payrollMoney(available-room),netSalary:room};
}
