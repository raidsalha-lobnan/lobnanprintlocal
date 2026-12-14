import React,{useState} from 'react';
import {
 beginSyncTrafficMeasurement,stopSyncTrafficMeasurement,
 readSyncTrafficMeasurement,type SyncTrafficKind
} from '../sync-next/syncTrafficMeter';

const categories:Record<SyncTrafficKind,string>={
 head:'فحص تغييرات الخادم',
 pull:'سحب التغييرات',
 push:'إرسال العمليات',
 bootstrap:'تحميل البداية',
 targetedRead:'قراءة سجلات محددة',
 receiptCheck:'التحقق من تأكيد العمليات',
 other:'عمليات اتصال أخرى'
};
const asKb=(bytes:number)=>(bytes/1024).toFixed(2)+' كيلوبايت';

export const SyncTrafficMeterPanel:React.FC=()=>{
 const [sample,setSample]=useState(()=>readSyncTrafficMeasurement());
 const refresh=()=>setSample(readSyncTrafficMeasurement());
 const start=()=>{beginSyncTrafficMeasurement();refresh();};
 const stop=()=>{stopSyncTrafficMeasurement();refresh();};
 const elapsed=(sample.elapsedMs/60000).toFixed(1);
 const started=sample.startedAt!==null;
 return <section dir="rtl" className="rounded-xl border border-slate-300 bg-white p-3 space-y-3"
   data-sync-traffic-meter="local-only">
  <header className="flex flex-wrap items-start justify-between gap-2">
   <div>
    <h3 className="font-black text-sm">قياس استهلاك المزامنة — هذا التبويب فقط</h3>
    <p className="text-xs text-slate-600 mt-1">
     لا يُنشئ هذا القياس أي اتصال جديد أو قراءة قاعدة بيانات؛ يحصي طلبات مزامنة PostgreSQL القائمة.
    </p>
   </div>
   <div className="flex flex-wrap gap-2">
    {!sample.active&&<button type="button" onClick={start}
      className="rounded-lg border border-slate-400 px-3 py-2 text-xs font-bold">
      {started?'بدء قياس جديد':'بدء القياس'}
    </button>}
    {sample.active&&<button type="button" onClick={stop}
      className="rounded-lg border border-slate-400 px-3 py-2 text-xs font-bold">
      إيقاف القياس
    </button>}
    <button type="button" onClick={refresh} disabled={!started}
      className="rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:opacity-50">
      عرض النتائج الحالية
    </button>
   </div>
  </header>
  {started&&<div className="space-y-2">
   <p className="text-xs text-slate-700">
    {sample.active?'القياس مستمر':'القياس متوقف'} — المدة: {elapsed} دقيقة.
   </p>
   <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
    <div className="rounded bg-slate-100 p-2"><div>عدد الاتصالات</div><b>{sample.totals.requests}</b></div>
    <div className="rounded bg-slate-100 p-2"><div>طلبات قراءة HTTP</div><b>{sample.totals.readOnlyRequests}</b></div>
    <div className="rounded bg-slate-100 p-2"><div>طلبات كتابة محتملة HTTP</div><b>{sample.totals.writeIntentRequests}</b></div>
    <div className="rounded bg-slate-100 p-2"><div>طلبات لم تُصنّف</div><b>{sample.totals.unclassifiedRequests}</b></div>
    <div className="rounded bg-slate-100 p-2"><div>اتصالات فاشلة</div><b>{sample.totals.errors}</b></div>
    <div className="rounded bg-slate-100 p-2"><div>JSON مرسل</div><b>{asKb(sample.totals.uploadedJsonBytes)}</b></div>
    <div className="rounded bg-slate-100 p-2"><div>JSON مستلم بعد فك الضغط</div><b>{asKb(sample.totals.downloadedJsonBytes)}</b></div>
   </div>
   <p className="text-xs text-slate-700">
    استجابات HTTP التي أبلغ الخادم عن حجمها:
    {' '}{sample.totals.responsesWithHttpBodyLength}
    {' '}من أصل{' '}{sample.totals.requests}
    {' '}طلبًا؛ الحجم المُبلّغ:{' '}
    <strong>{asKb(sample.totals.reportedHttpBodyBytes)}</strong>
    {' '}؛ استجابات Gzip المبلغ عنها:
    {' '}{sample.totals.gzipResponses}.
    لا تُقارن الإجماليْن كتوفير دقيق إذا لم يتوفر Content-Length لكل الاستجابات.
   </p>
   <div className="overflow-x-auto">
    <table className="w-full text-right text-xs border-collapse">
     <thead><tr className="border-b border-slate-300">
      <th className="p-1">نوع الطلب</th><th className="p-1">العدد</th>
      <th className="p-1">المُرسل</th><th className="p-1">المستلم</th>
     </tr></thead>
     <tbody>{(Object.keys(categories) as SyncTrafficKind[]).map(kind=>
      <tr key={kind} className="border-b border-slate-100">
       <td className="p-1">{categories[kind]}</td>
       <td className="p-1">{sample.breakdown[kind].requests}</td>
       <td className="p-1">{asKb(sample.breakdown[kind].uploadedJsonBytes)}</td>
       <td className="p-1">{asKb(sample.breakdown[kind].downloadedJsonBytes)}</td>
      </tr>)}</tbody>
    </table>
   </div>
  </div>}
  <p className="text-xs text-slate-600">
   القياس اختياري ومحلي بالذاكرة، ويُصفّر عند إغلاق التبويب. الأرقام تمثل
   حجم JSON بعد فك ضغط الاستجابة. قد يتوفر حجم جسم HTTP الذي أبلغه
   الخادم لبعض الطلبات فقط؛ وهو ليس استهلاك الإنترنت الفعلي ولا يشمل
   ترويسات HTTP أو TLS أو الاتصالات الأخرى كالصور وTelegram وOneDrive.
   هذه أعداد طلبات بوابة المزامنة حسب المسار، وليست عدد استعلامات SELECT أو
   أوامر INSERT/UPDATE داخل PostgreSQL. وطلب الكتابة المحتمل لا يعني
   اعتمادًا ماليًا ناجحًا؛ يجب الرجوع إلى وصل الخادم.
   لا تُحفظ أسماء العملاء أو محتويات الفواتير أو رموز الدخول.
  </p>
 </section>;
};
