import {calculateProductionConsumption,captureProductionCost,validateProductionVersion,type ProductionCostSnapshot,type ProductionCostVersion} from './productionStandardCost';
export type ProductionSaleBasis=Record<string,ProductionCostSnapshot|{kind:'direct';unitCost:number}|{kind:'service'}>;
type CatalogItem={id:string;category?:string;barcode?:string;purchasePrice?:number;productionCostVersions?:readonly ProductionCostVersion[]};
type Line={itemId:string;quantity:number;category?:string};
const fail=(s:string):never=>{throw Error(s)};
const scaled=(n:number,d:number)=>{const x=Math.round(n*d);if(!Number.isFinite(n)||!Number.isSafeInteger(x))fail('PRODUCTION_POSTING_PRECISION');return x};
const physical=(i:{itemId?:string;id?:string;category?:string;barcode?:string})=>!['services','copy_scan'].includes(i.category||'')&&!['srv-delivery','srv-delivery-mobile'].includes(i.itemId||i.id||'')&&i.barcode!=='DELIVERY';
const canonical=(v:unknown):unknown=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).filter(([,x])=>x!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,canonical(x)])):v;
export const sameProductionEvidence=(a:unknown,b:unknown)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
export function activeProductionVersion(item:CatalogItem,at:string){
 const history=item.productionCostVersions||[];
 if(!history.length)return undefined;
 const time=Date.parse(at);
 if(!Number.isFinite(time))fail('PRODUCTION_POSTING_DATE_INVALID');
 for(const v of history){validateProductionVersion(v);if(v.itemId!==item.id)fail('PRODUCTION_POSTING_WRONG_RECIPE_OWNER');}
 if(!history.some(v=>Date.parse(v.effectiveAt)<=time))return undefined;
 return captureProductionCost(history,item.id,at);
}
/** Only new invoices with an effective recipe carry this new evidence. Old invoices
 * without this field never acquire a recipe from a current catalog lookup. */
export function captureProductionSaleBasis(lines:readonly Line[],catalog:readonly CatalogItem[],at:string):ProductionSaleBasis|undefined{
 const index=new Map(catalog.map(c=>[c.id,c]));
 const ids=[...new Set(lines.map(l=>l.itemId))];
 if(!ids.some(id=>{const item=index.get(id);return item&&activeProductionVersion(item,at);}))return undefined;
 const basis:ProductionSaleBasis=Object.create(null);
 let composite=false;
 for(const id of ids){
  const item=index.get(id);
  if(!item){if(lines.filter(l=>l.itemId===id).every(l=>!physical(l))){basis[id]={kind:'service'};continue;}fail('PRODUCTION_POSTING_ITEM_MISSING');}
  const active=activeProductionVersion(item!,at);
  if(active){
   if(active.components.some(c=>{const raw=index.get(c.itemId);return !raw||!physical(raw)||activeProductionVersion(raw,at)!==undefined;}))
     fail('PRODUCTION_POSTING_RAW_MATERIAL_INVALID');
   basis[id]=active;composite=true;
  }else if(physical(item!)){
   const cost=Number(item!.purchasePrice??0);
   if(!Number.isFinite(cost)||cost<0)fail('PRODUCTION_POSTING_DIRECT_COST_INVALID');
   basis[id]={kind:'direct',unitCost:cost};
  }else basis[id]={kind:'service'};
 }
 return composite?basis:undefined;
}
export function projectProductionMaterials(lines:readonly Line[],basis:ProductionSaleBasis){
 const sold=new Map<string,number>();
 for(const l of lines){
  if(!l.itemId||!Number.isFinite(l.quantity)||l.quantity<=0||!Object.prototype.hasOwnProperty.call(basis,l.itemId))fail('PRODUCTION_POSTING_SNAPSHOT_REQUIRED');
  const q=scaled(l.quantity,1e6);if(q<=0)fail('PRODUCTION_POSTING_QUANTITY_INVALID');
  sold.set(l.itemId,scaled((sold.get(l.itemId)||0)/1e6+q/1e6,1e6));
 }
 const materials=new Map<string,{quantityMinor:number;costMinor:number}>();
 const add=(id:string,quantity:number,cost:number)=>{
  const p=materials.get(id)||{quantityMinor:0,costMinor:0};
  const q=p.quantityMinor+scaled(quantity,1e6),c=p.costMinor+scaled(cost,100);
  if(!Number.isSafeInteger(q)||!Number.isSafeInteger(c)||q<=0||c<0)fail('PRODUCTION_POSTING_TOTAL_INVALID');
  materials.set(id,{quantityMinor:q,costMinor:c});
 };
 for(const [id,q] of sold){
  const s=basis[id],quantity=q/1e6;
  if(s.kind==='service')continue;
  if(s.kind==='direct'){
   if(!Number.isFinite(s.unitCost)||s.unitCost<0)fail('PRODUCTION_POSTING_DIRECT_COST_INVALID');
   add(id,quantity,scaled(quantity*s.unitCost,100)/100);continue;
  }
  if(s.itemId!==id)fail('PRODUCTION_POSTING_WRONG_RECIPE_OWNER');
  for(const c of calculateProductionConsumption(s,quantity).components)add(c.itemId,c.quantity,c.totalCost);
 }
 const rows=[...materials].sort(([a],[b])=>a.localeCompare(b)).map(([itemId,m])=>({itemId,quantity:m.quantityMinor/1e6,totalCost:m.costMinor/100,unitPrice:(m.costMinor/100)/(m.quantityMinor/1e6)}));
 return {rows,totalCost:scaled(rows.reduce((n,r)=>n+r.totalCost,0),100)/100};
}
/** A revision cannot replace a captured version or use today's prices. A new
 * line without an original snapshot must be independently resolved by the server. */
export function preserveProductionRevisionBasis(original:ProductionSaleBasis,proposed:readonly Line[],historicAddition?:ProductionSaleBasis):ProductionSaleBasis{
 const basis:ProductionSaleBasis=Object.assign(Object.create(null),original);
 for(const line of proposed){
  if(Object.prototype.hasOwnProperty.call(basis,line.itemId))continue;
  if(!historicAddition||!Object.prototype.hasOwnProperty.call(historicAddition,line.itemId))fail('PRODUCTION_POSTING_HISTORICAL_ADDITION_UNPROVEN');
  basis[line.itemId]=historicAddition[line.itemId];
 }
 return basis;
}
export function projectProductionRevision(before:readonly Line[],after:readonly Line[],basis:ProductionSaleBasis){
 const original=projectProductionMaterials(before,basis),next=projectProductionMaterials(after,basis);
 const a=new Map(original.rows.map(r=>[r.itemId,r])),b=new Map(next.rows.map(r=>[r.itemId,r]));
 const rows=[...new Set([...a.keys(),...b.keys()])].sort().map(itemId=>{
  const old=a.get(itemId),current=b.get(itemId);
  return {itemId,oldQuantity:old?.quantity||0,newQuantity:current?.quantity||0,
   oldCost:old?.totalCost||0,newCost:current?.totalCost||0,
   quantityDelta:scaled((current?.quantity||0)-(old?.quantity||0),1e6)/1e6,
   costDelta:scaled((current?.totalCost||0)-(old?.totalCost||0),100)/100};
 }).filter(r=>r.quantityDelta!==0||r.costDelta!==0);
 return {rows,totalCostDelta:scaled(next.totalCost-original.totalCost,100)/100};
}
