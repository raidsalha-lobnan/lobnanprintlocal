import React,{useState} from 'react';
import {authHeaders,publicSyncApiUrl,secureLoginEnabled} from '../services/secureAuth';

type Day={day:string;started:string|null;reads:number|null;estimate:number|null;
  created:number;updated:number;writes:number;deleted:number;
  sources:{bootstrap:number;manifest:number;events:number;head:number;settings:number;other:number;empty:number;requests:number;bytes:number}};
const fmt=(v:number|null)=>v===null?'غير مقاس':v.toLocaleString('en-US');
const labels={bootstrap:'تحميل كامل',manifest:'قوائم الإصدارات',events:'تغييرات المزامنة',head:'فحص التحديث',settings:'فحص الإعدادات',other:'قراءات أخرى',empty:'طلبات فارغة'};
const limits={estimate:50000,writes:20000,deleted:20000};
function quota(label:string,n:number|null,limit:number){
  const pct=n===null?null:n*100/limit;
  const color=pct===null?'bg-slate-300':pct>=100?'bg-red-600':pct>=80?'bg-amber-500':'bg-emerald-600';
  return <div className="rounded-lg border border-slate-200 p-3">
    <div className="flex justify-between font-bold"><span>{label}</span><span dir="ltr">{pct===null?'—':pct.toFixed(1)+'%'}</span></div>
    <div dir="ltr" className="my-2 h-2 overflow-hidden rounded bg-slate-100"><div className={color+' h-full'} style={{width:Math.min(pct??0,100)+'%'}}/></div>
    <span dir="ltr">{fmt(n)} / {fmt(limit)}</span>{n!==null&&n>=limit&&<strong className="mr-2 text-red-700">{n===limit?'بلغ الحد':'تجاوز الحد'}</strong>}
  </div>;
}
export function DailyUsagePanel(){
  const [days,setDays]=useState<Day[]>([]);
  const [index,select]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const load=async()=>{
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
  };
  const day=days[index];
  const measured=days.filter(d=>d.estimate!==null);
  const over=days.filter(d=>(d.estimate??0)>limits.estimate||d.writes>limits.writes||d.deleted>limits.deleted);
  return <section dir="rtl" className="rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-800">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="text-sm font-bold">الاستهلاك اليومي ومقارنة Cloud Firestore</h3>
        <p className="mt-1 text-slate-600">جميع أجهزة المنشأة · آخر 30 يومًا بتوقيت المحيط الهادئ · اليوم الحالي غير مكتمل</p></div>
      <button type="button" disabled={busy} onClick={()=>void load()} className="rounded-md bg-sky-800 px-3 py-2 font-bold text-white disabled:opacity-50">{busy?'جارٍ الحساب…':day?'تحديث الإحصاءات':'عرض الاستهلاك'}</button>
    </div>
    {error&&<p role="alert" className="mt-2 text-red-700">{error}</p>}
    {day&&<>
      <div className="my-3 flex flex-wrap items-center gap-3">
        <label>التاريخ <select className="rounded border p-1" value={index} onChange={e=>select(Number(e.target.value))}>{days.map((d,i)=><option key={d.day} value={i}>{d.day}{i===0?' (اليوم)':''}</option>)}</select></label>
        <span>أيام لها قياسات قراءة ولو جزئية — {measured.length}</span>
        <strong className={over.length?'text-red-700':'text-slate-700'}>أيام تجاوزت حصة واحدة على الأقل وفق التقدير — {over.length}</strong>
      </div>
      <div className="grid gap-2 md:grid-cols-3">
        {quota('قراءات مقدّرة',day.estimate,limits.estimate)}
        {quota('كتابة (إضافة + تعديل)',day.writes,limits.writes)}
        {quota('حذف',day.deleted,limits.deleted)}
      </div>
      {day.started?<div className="my-3 rounded-lg bg-slate-50 p-3 leading-6">
        <strong>مصادر القراءات من أول طلب مرصود الساعة {new Date(day.started).toLocaleTimeString('en-GB',{timeZone:'America/Los_Angeles'})}</strong>
        <div className="flex flex-wrap gap-x-5">{(Object.keys(labels) as (keyof typeof labels)[]).map(k=><span key={k}>{labels[k]} <b>{fmt(day.sources[k])}</b></span>)}</div>
        <p>طلبات القراءة {fmt(day.sources.requests)} · حجم ردودها {(day.sources.bytes/1048576).toFixed(2)} MiB</p>
      </div>:<p className="my-2 text-amber-800">لا توجد قياسات قراءة لهذا اليوم. لا يمكن استنتاج استهلاكه من الكتابات.</p>}
      <div className="max-h-64 overflow-auto">
        <table className="w-full whitespace-nowrap text-right tabular-nums">
          <thead className="sticky top-0 bg-slate-100"><tr>{['التاريخ','قراءات مرصودة','قراءات مقدّرة','إضافة','تعديل','إجمالي الكتابة','حذف'].map(t=><th key={t} className="p-2">{t}</th>)}</tr></thead>
          <tbody>{days.map((d,i)=><tr key={d.day} className={'border-b '+(i===index?'bg-sky-50':'')}>
            <td className="p-2"><button type="button" className="font-bold text-sky-800 underline" onClick={()=>select(i)}>{d.day}</button></td>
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
