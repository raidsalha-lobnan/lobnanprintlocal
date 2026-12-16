import {ServerTrafficPanel} from './ServerTrafficPanel';
import React from 'react';
import {usageAssessment,safetyPercent,type UsageDay,type Period} from '../utils/usageAssessment';

const names={estimate:'القراءات المقدّرة',writes:'الكتابات',deleted:'الحذف'};
const entities:Record<string,string>={
  invoices:'فواتير البيع',parties:'العملاء والموردون',inventory:'المخزون',vouchers:'السندات',purchases:'المشتريات',
  purchaseReturns:'مرتجعات الشراء',salesReturns:'مرتجعات البيع',accounts:'الحسابات',treasuries:'الخزائن',
  treasuryTransactions:'حركات الخزينة',employees:'الموظفون',employeeAdvances:'السلف',employeeDeductions:'الخصومات',
  employeeIncentives:'الحوافز',payrollSheets:'الرواتب',expenses:'المصروفات',journalEntries:'القيود المحاسبية',
  stockMovements:'حركات المخزون',printOrders:'أوامر الطباعة',debtClearings:'المقاصات',cheques:'الشيكات',chequeActions:'حركات الشيكات',
  companies:'الشركات',branches:'الفروع',warehouses:'المستودعات',roles:'الأدوار',users:'المستخدمون',
  dailyEntrySheets:'الإدخال اليومي',settings:'الإعدادات',unknown:'غير مصنّف'
};
const titles={over:'تجاوز الحصة المجانية',limit:'بلغ الحصة المجانية',warning:'تجاوز هامش الأمان',safe:'ضمن هامش الأمان',partial:'القياس غير مكتمل'};
const tones={over:'text-red-800 bg-red-50',limit:'text-red-800 bg-red-50',warning:'text-amber-900 bg-amber-50',safe:'text-emerald-800 bg-emerald-50',partial:'text-slate-700 bg-slate-100'};
const fmt=(n:number|null)=>n===null?'—':n.toLocaleString('en-US',{maximumFractionDigits:1});
export function UsageAssessment({days,index,period,change}:{days:UsageDay[];index:number;period:Period;change:(p:Period)=>void}){
  const {rows,stats,status,pressure}=usageAssessment(days,period,index);
  const current=period===1&&index===0;
  const sum=(key:'created'|'updated')=>rows.reduce((n,r)=>n+r[key],0);
  return <div className="my-3 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex rounded-lg bg-slate-100 p-1">
        {([1,7,30] as const).map(p=><button key={p} type="button" aria-pressed={p===period}
          onClick={()=>change(p)} className={'rounded-md px-3 py-2 font-bold '+(p===period?'bg-white text-sky-900 shadow-sm':'text-slate-600')}>
          {p===1?'يومي':p===7?'أسبوعي · 7 أيام':'شهري · 30 يومًا'}
        </button>)}
      </div>
      {period!==1&&<span dir="ltr">{rows[rows.length-1]?.day} – {rows[0]?.day}</span>}
    </div>
    <ServerTrafficPanel days={rows}/>
    <h4 className="font-bold text-sm">تقدير حصة Firestore حسب السجلات المرسلة والتغييرات المعتمدة</h4>
    <div className={'flex flex-wrap items-center justify-between gap-2 rounded-lg p-3 '+tones[status]}>
      <strong className="text-sm">{current&&status==='partial'&&stats.every(s=>s.max!==null)?'ضمن هامش الأمان حتى الآن':titles[status]}</strong>
      {pressure&&!!pressure.max&&<span>الأعلى نسبةً إلى حصته اليومية <b>{names[pressure.key]} · {fmt(pressure.ratio)}%</b> يوم {pressure.date}</span>}
    </div>
    <div className="grid gap-2 lg:grid-cols-3">
      {stats.map(s=><div key={s.key} className="min-w-0 rounded-lg border border-slate-200 p-3 leading-6">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <strong className="text-sm">{names[s.key]}</strong>
          <span className={'rounded px-2 font-bold '+tones[s.status]}>{current&&s.status==='partial'&&s.max!==null?'حتى الآن':titles[s.status]}</span>
        </div>
        <div className="mt-2 flex justify-between"><span>{period===1?'الاستهلاك':'أعلى يوم'}</span><b dir="ltr">{fmt(s.max)} / {fmt(s.limit)} {s.ratio!==null?'('+fmt(s.ratio)+'%)':''}</b></div>
        <div dir="ltr" className="relative my-2 h-2 rounded bg-slate-100">
          <div className={'h-full rounded '+(s.status==='over'||s.status==='limit'?'bg-red-600':s.unsafe?'bg-amber-500':s.status==='partial'?'bg-sky-600':'bg-emerald-600')} style={{width:Math.min(s.ratio??0,100)+'%'}}/>
          <span className="absolute -top-1 h-4 w-px bg-slate-800" style={{left:safetyPercent+'%'}}/>
        </div>
        <div className="flex justify-between text-slate-600"><span>حد الأمان اليومي</span><b>{fmt(s.safe)}</b></div>
        {period!==1&&<>
          <div className="flex justify-between"><span>تاريخ الذروة</span><span>{s.date??'—'}</span></div>
          <div className="flex justify-between"><span>المتوسط اليومي ({s.samples} من {period})</span><b>{fmt(s.average)}</b></div>
          <div className="flex justify-between"><span>إجمالي مرصود</span><b>{fmt(s.total)}</b></div>
          <p>فوق الأمان {s.unsafe} أيام · فوق الحصة {s.exceeded} أيام</p>
        </>}
        {s.key==='writes'&&<p>إضافة {fmt(sum('created'))} · تعديل {fmt(sum('updated'))}</p>}
        <h4 className="mt-2 border-t border-slate-100 pt-2 font-bold">{s.key==='estimate'?'أعلى مصادر القراءة':'أعلى أنواع السجلات'}</h4>
        {s.ranking.slice(0,3).map(r=><div key={r.name} className="flex flex-wrap justify-between gap-1">
          <span>{s.key==='estimate'?r.name:entities[r.name]??r.name}</span><b dir="ltr">{fmt(r.count)} · {fmt(r.share)}%</b>
        </div>)}
        {s.ranking.length>3&&<details><summary className="cursor-pointer text-sky-800">بقية المصادر</summary>
          {s.ranking.slice(3).map(r=><div key={r.name} className="flex flex-wrap justify-between gap-1">
            <span>{s.key==='estimate'?r.name:entities[r.name]??r.name}</span><b dir="ltr">{fmt(r.count)} · {fmt(r.share)}%</b>
          </div>)}
        </details>}
        {!s.ranking.length&&<p className="text-slate-500">{s.total===0?'لا عمليات':'لا تتوفر تفاصيل'}</p>}
      </div>)}
    </div>
    <p className="leading-5 text-slate-600">نترك 30% من كل حصة احتياطًا. نقارن الذروة اليومية بالحد حتى لو كان المتوسط منخفضًا. يستبعد المتوسط اليوم الجاري وأول يوم للرصد والأيام بلا قياس. تشمل الذروة والإجمالي كل ما رُصد في الفترة.</p>
  </div>;
}
