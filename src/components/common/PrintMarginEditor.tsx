import React,{useState} from 'react';
import {defaultMargins,marginLimit,readMargins,type PrintMargins,type PrintFamily,type MarginBox} from '../../utils/printMargins';

const families={reports:'التقارير والكشوف',registers:'سجلات الفواتير والكشوف المستقلة',invoices:'الفواتير والمرتجعات',vouchers:'السندات (نسختان)'};
const edges={top:'أعلى',right:'يمين',bottom:'أسفل',left:'يسار'};
export function PrintMarginEditor({value,onChange,landscape,header,height,gap}:{
 value?:PrintMargins;onChange:(v:PrintMargins)=>void;landscape:boolean;header:string;height:number;gap:number
}){
 const [family,setFamily]=useState<PrintFamily>('reports');
 const voucher=family==='vouchers';
 const wide=landscape&&!voucher;
 const w=wide?297:210,h=voucher?148.5:wide?210:297;
 const pair={first:readMargins(value,family,'first'),next:readMargins(value,family,'next')};
 return <section className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <label className="font-bold">هوامش الطباعة وPDF (مم)
    <select className="mx-2 rounded border bg-white p-2" value={family} onChange={e=>setFamily(e.target.value as PrintFamily)}>
     {Object.entries(families).map(([key,label])=><option key={key} value={key}>{label}</option>)}
    </select>
   </label>
   <button type="button" className="text-blue-800 underline" onClick={()=>onChange({[family]:defaultMargins[family]})}>استعادة هوامش هذا النوع</button>
  </div>
  <p>معاينة تخطيطية مباشرة لمساحة المحتوى. الخط المتقطع يوضح حدود الهوامش. {voucher?'تطبق الهوامش على كل نسخة من السند.':'يمكن تغيير الاتجاه عند الطباعة.'}</p>
  <div className="grid gap-4 sm:grid-cols-2">
   {(voucher?['first'] as const:['first','next'] as const).map(which=>{
    const m=pair[which];
    return <fieldset key={which} className="min-w-0 space-y-2">
     <legend className="font-bold">{voucher?'نسخة السند':which==='first'?'الصفحة الأولى':'الصفحات التالية'}</legend>
     <div className="grid grid-cols-4 gap-1">
      {(Object.keys(edges) as (keyof MarginBox)[]).map(edge=><label key={edge}>{edges[edge]}
       <input className="w-full rounded border bg-white p-1" dir="ltr" type="number" min="0" max={marginLimit(family)} step="0.1"
        value={m[edge]} onChange={e=>{
         const next={...m,[edge]:Math.min(marginLimit(family),Math.max(0,Number(e.target.value)||0))};
         onChange({[family]:{...pair,[which]:next}});
        }}/>
      </label>)}
     </div>
     <div className="relative mx-auto overflow-hidden bg-white shadow ring-1 ring-slate-300" style={{aspectRatio:w+'/'+h,width:'100%',maxWidth:wide||voucher?320:205}}>
      <div className="absolute overflow-hidden border border-dashed border-blue-500" style={{top:m.top/h*100+'%',right:m.right/w*100+'%',bottom:m.bottom/h*100+'%',left:m.left/w*100+'%'}}>
       {(which==='first'||family==='invoices')&&<div className="bg-blue-50" style={{height:Math.max(20,Math.min(65,height||44))/(h-m.top-m.bottom)*100+'%',marginBottom:Math.max(0,Math.min(12,gap))/(w-m.left-m.right)*100+'%'}}>
        {header?<img className="h-full w-full object-contain" src={header} alt="الترويسة"/>:<span>ترويسة المنشأة</span>}
       </div>}
       <div style={{height:'55%',background:'repeating-linear-gradient(#cbd5e1 0 1px, transparent 1px 12px)'}}/>
      </div>
     </div>
     <div dir="ltr" className="text-center text-slate-600">{(w-m.left-m.right).toFixed(1)} × {(h-m.top-m.bottom).toFixed(1)} mm</div>
    </fieldset>;
   })}
  </div>
 </section>;
}
