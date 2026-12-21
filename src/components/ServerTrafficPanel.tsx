import React from 'react';
import {summarizeTraffic,type TrafficDay} from '../utils/serverTraffic';

const types={read:'قراءة',write:'كتابة وتعديل',remove:'حذف',mixed:'كتابة وحذف معًا',fragment:'أجزاء رفع',report:'طلبات PDF'};
const labels:Record<string,string>={
  head:'فحص التحديثات',settings:'فحص الإعدادات',bootstrap:'التحميل الكامل',manifest:'قوائم الإصدارات',resolve:'جلب سجلات محددة',
  events:'مزامنة التغييرات',invoice:'جلب فاتورة',directory:'دليل الحسابات',context:'تفاصيل السند',receipts:'تأكيد الاعتماد',
  'chunk-status':'استئناف رفع الأجزاء',held:'المسودات',tax:'الأرشيف الضريبي',fragment:'رفع جزء',pdf:'توليد PDF',push:'إرسال العمليات','push/chunks/commit':'اعتماد الرفع',
  'invoices/delete':'حذف فاتورة','purchases/delete':'حذف مشتريات','admin/directory':'إدارة الحسابات','account-transfers':'التحويلات',
  'cashier/revise':'تعديل الكاشير','invoices/revise':'تعديل الفواتير','invoices/confirm-quantities':'تأكيد الكميات',
  'vouchers/reverse':'عكس السندات','workshop/advance/reverse':'عكس الدفعات','workshop/advance/allocate':'تخصيص الدفعات',
  'tax-print-archive':'الأرشيف الضريبي','pos/held':'المسودات'
};
const fmt=(v:number)=>v.toLocaleString('en-US',{maximumFractionDigits:1});
export function ServerTrafficPanel({days}:{days:TrafficDay[]}){
  const {counts,failed,total,samples,peak,peakDay,ranked,averageMs}=summarizeTraffic(days);
  return <section className="rounded-lg border border-sky-200 bg-sky-50/40 p-3 leading-6">
    <h4 className="font-bold text-sm text-sky-950">طلبات الأجهزة المسجّلة على خادم المزامنة</h4>
    {!samples?<p className="text-amber-800">{days.some(d=>!d.traffic)?'حدّث خادم المزامنة لقياس الطلبات.':'لم تُسجّل طلبات في هذه الفترة. لا تتوفر أعداد الطلبات قبل التحديث.'}</p>:<>
      <div className="my-2 flex flex-wrap gap-x-6 gap-y-1">
        <strong>إجمالي المحاولات {fmt(total)}</strong><span>ناجحة {fmt(total-failed)}</span>
        <span className={failed?'text-red-800':''}>فشل أو انقطاع {fmt(failed)}</span>
        <span>متوسط زمن المعالجة على الخادم {fmt(averageMs??0)} ملّي ثانية</span>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        {(Object.keys(types) as (keyof typeof types)[]).map(k=><div key={k} className="rounded-md border border-slate-200 bg-white px-3 py-1">
          <span>{types[k]} ناجحة</span><div className="text-lg font-bold tabular-nums">{fmt(counts[k])}</div>
        </div>)}
      </div>
      {days.length>1&&<p className="mt-2">رُصدت طلبات في {samples} من {days.length} أيام · متوسط المحاولات لأيام النشاط {fmt(total/samples)} · أعلى يوم {peakDay} بعدد {fmt(peak)}</p>}
      <div className="mt-2 max-h-48 overflow-auto"><table className="w-full text-right whitespace-nowrap tabular-nums">
        <thead className="sticky top-0 bg-sky-100"><tr>{['العملية','النوع','المحاولات','النسبة','الفشل','متوسط الزمن على الخادم'].map(t=><th className="px-2" key={t}>{t}</th>)}</tr></thead>
        <tbody>{ranked.map(r=><tr key={r.route+r.kind} className="border-b border-slate-200">
          <td className="px-2">{labels[r.route]??r.route}</td><td className="px-2">{types[r.kind]}</td>
          <td className="px-2">{fmt(r.requests)}</td><td className="px-2">{fmt(r.requests*100/total)}%</td>
          <td className="px-2">{fmt(r.failed)}</td><td className="px-2">{fmt(r.ms/r.requests)} ملّي ثانية</td>
        </tr>)}</tbody>
      </table></div>
    </>}
    <p className="mt-2 text-slate-600">طلبات المزامنة والعمليات المدرجة بعد المصادقة فقط. تُحسب كل إعادة إرسال محاولة مستقلة. قد يغيّر طلب واحد عدة سجلات. لا ندخل نشاط الجهاز المحلي أو فتح هذا التقرير في العدّ. تُحفظ المجاميع كل 30 ثانية وقد تفقد آخر دفعة عند توقف الخادم فجأة.</p>
  </section>;
}
