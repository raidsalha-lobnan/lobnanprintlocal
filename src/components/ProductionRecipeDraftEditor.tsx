import {EntitySelect} from './common/EntitySelect';
import React from 'react';
import type {InventoryItem} from '../types';
import type {ProductionComponentInput,ProductionCostVersion} from '../sync-next/productionStandardCost';

type Props={itemId?:string;inventory:InventoryItem[];value:ProductionComponentInput[];onChange:(value:ProductionComponentInput[])=>void;sellingPrice:number;activeVersion?:ProductionCostVersion;canPublish:boolean;publish:boolean;onPublish:(value:boolean)=>void};
const field='w-full min-w-0 border border-slate-300 rounded p-1 text-xs bg-white';
const unitCost=(c:ProductionComponentInput)=>c.estimatedCostPerOutput??(c.outputQuantity>0?c.inputQuantity*c.standardUnitCost/c.outputQuantity:0);
export function ProductionRecipeDraftEditor({itemId,inventory,value,onChange,sellingPrice,activeVersion,canPublish,publish,onPublish}:Props){
  const total=value.reduce((n,c)=>n+unitCost(c),0);
  const update=(index:number,patch:Partial<ProductionComponentInput>)=>onChange(value.map((c,i)=>i===index?{...c,...patch}:c));
  const available=inventory.filter(it=>it.id!==itemId);
  return <details className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs" dir="rtl" open={value.length>0||undefined}>
    <summary className="font-bold cursor-pointer">مكونات الإنتاج والتكلفة التقديرية</summary>
    {activeVersion&&<p className="mt-2 text-emerald-800">تركيبة معتمدة منذ {new Date(activeVersion.effectiveAt).toLocaleString('ar')}. الفواتير السابقة لا تتغير.</p>}
    {canPublish?<label className="mt-2 flex gap-2 items-center font-bold"><input type="checkbox" checked={publish} onChange={e=>onPublish(e.target.checked)}/>اعتماد التركيبة عند الحفظ للمبيعات الجديدة فقط</label>:<p className="mt-2 text-amber-800">اعتماد التركيبة من صلاحية مدير النظام. التعديلات هنا مسودة فقط.</p>}
    {activeVersion&&value.length===0&&<p className="text-amber-800">حذف صفوف المسودة لا يلغي الإصدار المعتمد؛ احتفظ بالتركيبة أو عدلها.</p>}
    <p className="mt-1 text-slate-600">اكتب التكلفة التقديرية للوحدة يدويًا، أو اتركها فارغة لاحتسابها من كمية الاستهلاك وتكلفة الخام.</p>
    {value.map((c,i)=><div key={i} className="mt-2 border rounded bg-white p-2 space-y-2">
      <div className="flex gap-2">
        <EntitySelect entityType="item" aria-label="الخامة" className={field} value={c.itemId} onChange={e=>{
          const raw=available.find(it=>it.id===e.target.value);
          update(i,{itemId:e.target.value,standardUnitCost:raw?.purchasePrice??0});
        }}>
          <option value="">اختر الخامة</option>
          {c.itemId&&!available.some(it=>it.id===c.itemId)&&<option value={c.itemId}>خامة غير متاحة</option>}
          {available.filter(it=>it.id===c.itemId||!value.some(v=>v.itemId===it.id)).map(it=><option key={it.id} value={it.id}>{it.name} — {it.unit}</option>)}
        </EntitySelect>
        <button type="button" className="text-red-700 shrink-0" onClick={()=>onChange(value.filter((_,j)=>i!==j))}>حذف</button>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <label>كمية الخام المستهلكة<input className={field} type="number" min="0.000001" step="any" value={c.inputQuantity} onChange={e=>update(i,{inputQuantity:Number(e.target.value)})}/></label>
        <label>عدد الوحدات الناتجة<input className={field} type="number" min="0.000001" step="any" value={c.outputQuantity} onChange={e=>update(i,{outputQuantity:Number(e.target.value)})}/></label>
        <label>تكلفة وحدة الخام ₪<input className={field} type="number" min="0" step="any" value={c.standardUnitCost} onChange={e=>update(i,{standardUnitCost:Number(e.target.value)})}/></label>
        <label>التقدير اليدوي للوحدة ₪<input className={field} type="number" min="0" step="any" placeholder="تلقائي عند الفراغ" value={c.estimatedCostPerOutput??''} onChange={e=>update(i,{estimatedCostPerOutput:e.target.value===''?undefined:Number(e.target.value)})}/></label>
      </div>
      <div className="text-slate-600">تكلفة الخامة لكل وحدة: {unitCost(c).toFixed(4)} ₪</div>
    </div>)}
    <button type="button" className="mt-2 text-blue-700 font-bold" onClick={()=>onChange([...value,{itemId:'',inputQuantity:1,outputQuantity:1,standardUnitCost:0}])}>+ إضافة خامة</button>
    <div className="mt-2 border-t pt-2 flex flex-wrap justify-between gap-2 font-bold"><span>التكلفة التقديرية للوحدة: {total.toFixed(4)} ₪</span><span>مجمل الربح التقديري: {(sellingPrice-total).toFixed(4)} ₪</span></div>
  </details>;
}
