import React from 'react';
import type {AdvanceRecoveryPlan,AdvanceRecoveryMode} from '../types';
export const recoveryLabels:Record<AdvanceRecoveryMode,string>={
 manual:'لا خصم من الراتب',flexible:'مبلغ متغير يحدد عند كل كشف',full:'دفعة واحدة بحدود المستحق',fixed:'قسط ثابت',count:'عدد أقساط',percent:'نسبة من الراتب'};
export function AdvanceRecoveryFields({plan,onChange}:{plan:AdvanceRecoveryPlan;onChange:(p:AdvanceRecoveryPlan)=>void}){
 const field='w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-xs';
 return <div className="space-y-2 text-xs" dir="rtl">
  <label className="block font-bold">آلية استرداد السلفة</label>
  <select className={field} value={plan.mode} onChange={e=>onChange({...plan,mode:e.target.value as AdvanceRecoveryMode,value:undefined})}>{Object.entries(recoveryLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>
  {plan.mode==='flexible'&&<p className="text-slate-600">لا يوجد قسط ثابت. يمكن تحديد قسط مختلف أو صفر في كل راتب.</p>}
  {plan.mode!=='manual'&&<>
   <div className="grid grid-cols-2 gap-2"><label>دورية الخصم<select className={field} value={plan.period} onChange={e=>onChange({...plan,period:e.target.value as AdvanceRecoveryPlan['period']})}><option value="any">أي كشف</option><option value="weekly">أسبوعي</option><option value="monthly">شهري</option><option value="daily">يومي</option></select></label><label>بداية الخصم<input type="date" required className={field} value={plan.startDate} onChange={e=>onChange({...plan,startDate:e.target.value})}/></label></div>
   {['fixed','count','percent'].includes(plan.mode)&&<label>{plan.mode==='count'?'عدد الأقساط':plan.mode==='percent'?'النسبة %':'قيمة القسط'}<input type="number" required min={plan.mode==='count'?1:.01} max={plan.mode==='percent'?100:undefined} step={plan.mode==='count'?1:.01} value={plan.value??''} className={field} onChange={e=>onChange({...plan,value:Number(e.target.value)})}/></label>}
   <label className="flex items-center gap-2"><input type="checkbox" checked={!!plan.paused} onChange={e=>onChange({...plan,paused:e.target.checked})}/>إيقاف الخصم مؤقتًا</label>
  </>}
 </div>;
}
