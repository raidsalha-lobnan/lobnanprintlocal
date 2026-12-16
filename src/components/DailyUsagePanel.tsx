import React,{useState} from 'react';
import {authHeaders,publicSyncApiUrl,secureLoginEnabled} from '../services/secureAuth';

import {UsageAssessment} from './UsageAssessment';
import {quotas as limits,type UsageDay as Day,type Period} from '../utils/usageAssessment';
const fmt=(v:number|null)=>v===null?'غير مقاس':v.toLocaleString('en-US');
export function DailyUsagePanel(){
  const [days,setDays]=useState<Day[]>([]);
  const [index,select]=useState(0);
  const [period,change]=useState<Period>(1);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const load=React.useCallback(async()=>{
    setBusy(true);setError('');
    try{
      if(!secureLoginEnabled())throw new Error('يلزم تسجيل الدخول إلى خادم البرنامج.');
      const api=publicSyncApiUrl();
      const response=await fetch(api+'/api/v1/admin/daily-usage',{headers:authHeaders(api),cache:'no-store'});
      if(!response.ok)throw new Error(response.status===403?'التقرير لمدير النظام فقط.':response.status===404?'حدّث خدمة المزامنة على الجهاز الرئيسي.':'تعذّر تحميل الإحصاءات من الخادم.');
      const result=await response.json();
      if(!Array.isArray(result?.days)||!result.days.length)throw new Error('لم تصل إحصاءات صالحة.');
      setDays(result.days);select(0);
    }catch(e){setDays([]);setError(e instanceof Error?e.message:'تعذّر الاتصال بالخادم.');}
    finally{setBusy(false);}
  },[]);
  React.useEffect(()=>{void load();},[load]);
  const day=days[index];
  return <section dir="rtl" className="rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-800">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="text-sm font-bold">استهلاك الأجهزة على الخادم وتقدير حصة Cloud Firestore</h3>
        <p className="mt-1 text-slate-600">جميع أجهزة المنشأة · اليوم و30 يومًا سابقة بتوقيت المحيط الهادئ</p></div>
      <button type="button" disabled={busy} onClick={()=>void load()} className="rounded-md bg-sky-800 px-3 py-2 font-bold text-white disabled:opacity-50">{busy?'جارٍ الحساب…':day?'تحديث الإحصاءات':'عرض الاستهلاك'}</button>
    </div>
    {error&&<p role="alert" className="mt-2 text-red-700">{error}</p>}
    {day&&<>
      {days.length<31||typeof day.readReady!=='boolean'
        ?<p className="mt-2 text-amber-800">حدّث خدمة المزامنة على الجهاز الرئيسي لتفعيل تقييم الفترات وتفاصيل السجلات.</p>
        :<>
          {period===1&&<label className="mt-3 block">التاريخ <select className="rounded border p-1" value={index} onChange={e=>select(Number(e.target.value))}>{days.map((d,i)=><option key={d.day} value={i}>{d.day}{i===0?' (اليوم)':''}</option>)}</select></label>}
          <UsageAssessment days={days} index={index} period={period} change={change}/>
        </>}
      {period===1&&day.started&&<p className="mb-2 text-slate-600">أول طلب مرصود الساعة {new Date(day.started).toLocaleTimeString('en-GB',{timeZone:'America/Los_Angeles'})} · طلبات القراءة {fmt(day.sources.requests)} · حجم ردودها {(day.sources.bytes/1048576).toFixed(2)} MiB</p>}
      <h4 className="mb-2 font-bold">السجلات اليومية المعتمدة وتقدير القراءات · اختر تاريخًا لعرض تفاصيله</h4>
      <div className="max-h-64 overflow-auto">
        <table className="w-full whitespace-nowrap text-right tabular-nums">
          <thead className="sticky top-0 bg-slate-100"><tr>{['التاريخ','سجلات وفحوص مرسلة','قراءات مقدّرة','إضافة','تعديل','إجمالي الكتابة','حذف'].map(t=><th key={t} className="p-2">{t}</th>)}</tr></thead>
          <tbody>{days.map((d,i)=><tr key={d.day} className={'border-b '+(period===1&&i===index?'bg-sky-50':'')}>
            <td className="p-2"><button type="button" className="font-bold text-sky-800 underline" onClick={()=>{select(i);change(1);}}>{d.day}</button></td>
            {([d.reads,d.estimate,d.created,d.updated,d.writes,d.deleted]).map((n,j)=><td key={j} className={'p-2 '+(n!==null&&n>([Infinity,limits.estimate,Infinity,Infinity,limits.writes,limits.deleted][j])?'font-bold text-red-700':'')}>{fmt(n)}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
      <div className="mt-2 space-y-1 leading-5 text-slate-600">
        <p>نحسب كل سجل مرسل في مسارات المزامنة، وكل فحص للرأس أو الإعدادات قراءة واحدة. نضيف قراءة لكل طلب فارغ في التقدير. نعتمد التغييرات المثبتة في سجل المزامنة المتاح، ونفترض مستندًا لكل سجل وحذفًا فعليًا لكل سجل محذوف.</p>
        <p>لا تشمل المقارنة الذاكرة المحلية أو الاستعلامات الداخلية والتقارير المباشرة أو كلفة الفهارس وقواعد الأمان والمستمعين. قد تفقد آخر 30 ثانية من القراءات عند التوقف المفاجئ. راجع أيضًا التخزين (1 GiB) والنقل الصادر (10 GiB شهريًا) قبل اتخاذ قرار النقل.</p>
      </div>
    </>}
  </section>;
}
