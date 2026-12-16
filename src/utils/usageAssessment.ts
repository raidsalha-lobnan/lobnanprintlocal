import type {TrafficBin} from './serverTraffic';
export const quotas={estimate:50000,writes:20000,deleted:20000};
export const safetyPercent=70;
export const readLabels={bootstrap:'التحميل الكامل',manifest:'قوائم الإصدارات',events:'تغييرات المزامنة',head:'فحص التحديث',settings:'فحص الإعدادات',other:'قراءات أخرى',empty:'الطلبات الفارغة'};
type Counts={created:number;updated:number;deleted:number};
export type UsageDay=Counts & {traffic?:TrafficBin[];day:string;started:string|null;reads:number|null;estimate:number|null;writes:number;
  readReady:boolean;writeReady:boolean;entities:Record<string,Counts>;
  sources:Record<keyof typeof readLabels,number>&{bytes:number;requests:number}};
export type Metric=keyof typeof quotas;
export type Period=1|7|30;
export const metrics:Metric[]=['estimate','writes','deleted'];
export function usageAssessment(days:UsageDay[],period:Period,index=0){
  // API returns today first. A weekly/monthly peak is a daily peak, never a pooled allowance.
  const rows=period===1?days.slice(index,index+1):days.slice(1,period+1);
  const today=days[0]?.day;
  const stats=metrics.map(key=>{
    const limit=quotas[key],safe=limit*safetyPercent/100;
    const measured=rows.filter(d=>d[key]!=null);
    const complete=measured.filter(d=>d.day!==today&&(key==='estimate'?d.readReady:d.writeReady));
    const total=measured.reduce((n,d)=>n+(d[key]??0),0);
    const average=complete.length?complete.reduce((n,d)=>n+(d[key]??0),0)/complete.length:null;
    const peak=measured.reduce<UsageDay|undefined>((best,d)=>!best||(d[key]??0)>(best[key]??0)?d:best,undefined);
    const max=peak?.[key]??null;
    const unsafe=measured.filter(d=>(d[key]??0)>safe).length;
    const exceeded=measured.filter(d=>(d[key]??0)>limit).length;
    const status=exceeded?'over':max===limit?'limit':unsafe?'warning':complete.length===period?'safe':'partial';
    const groups=new Map<string,number>();
    function add(name:string,n:number){if(n>0)groups.set(name,(groups.get(name)??0)+n);}
    for(const d of measured){
      if(key==='estimate'){
        for(const k of Object.keys(readLabels) as (keyof typeof readLabels)[])add(readLabels[k],d.sources[k]);
      }else{
        for(const [name,c] of Object.entries(d.entities??{}))add(name,key==='writes'?c.created+c.updated:c.deleted);
      }
    }
    const ranking=[...groups.entries()].sort((a,b)=>b[1]-a[1]).map(([name,count])=>({name,count,share:count*100/total}));
    return {key,limit,safe,total:measured.length?total:null,average,max,date:peak?.day,unsafe,exceeded,
      status,ranking,samples:complete.length,ratio:max===null?null:max*100/limit};
  });
  const pressure=stats.filter(s=>s.ratio!==null).sort((a,b)=>(b.ratio??0)-(a.ratio??0))[0];
  const status=stats.some(s=>s.status==='over')?'over':stats.some(s=>s.status==='limit')?'limit':
    stats.some(s=>s.status==='warning')?'warning':stats.every(s=>s.status==='safe')?'safe':'partial';
  return {rows,stats,pressure,status};
}
