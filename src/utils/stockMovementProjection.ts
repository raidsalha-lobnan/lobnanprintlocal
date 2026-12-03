/**
 * Business-facing stock ledger projection.
 *
 * The underlying accounting correction entries remain immutable in the
 * protected audit ledger. Business stock cards show ONE effective sale for an
 * approved invoice revision, never intermediate reverse/repost steps.
 * A revision is consolidated only where the original sale can be identified
 * uniquely by immutable invoice identity + original invoice date.
 */
export interface MovementProjectionRow {
  id:string;
  itemId:string;
  type:string;
  quantity:number;
  date?:string;
  unitPrice?:number;
  totalValue?:number;
  balanceAfter?:number;
  referenceNumber?:string;
  sourceInvoiceId?:string;
  internalCorrection?:boolean;
  correctionGroupId?:string;
  approvedRevision?:boolean;
  referenceType?:string;
  referenceId?:string;
  originalMovementId?:string;
  cashierRevisionId?:string;
  warehouseId?:string;
  balanceBefore?:number;
  time?:string;
}
export interface InvoiceProjectionRef {
  id:string;
  invoiceNumber:string;
  date:string;
  tempInvoiceNumber?:string;
}
const key=(invoice:string,item:string)=>invoice+'\u001f'+item;

export function projectBusinessStockMovements<T extends MovementProjectionRow>(
  rows:readonly T[],
  invoices:readonly InvoiceProjectionRef[]=[]
):T[] {
  const invoiceById=new Map(invoices.map(i=>[i.id,i]));
  const retired=new Set<string>();
  const compatible=(a:T,b:T)=>a.itemId===b.itemId&&
    (a.warehouseId||'')===(b.warehouseId||'')&&
    a.type.startsWith('in_')!==b.type.startsWith('in_')&&
    Math.abs(a.quantity-b.quantity)<1e-6&&
    Number.isFinite(a.totalValue)&&Number.isFinite(b.totalValue)&&
    Math.round(Number(a.totalValue)*100)===Math.round(Number(b.totalValue)*100);
  // Full reversal of a purchase or actual return's old version. The final
  // re-posted movement remains (including a genuine return).
  for(const r of rows){
    if(!r.originalMovementId||!r.internalCorrection||
      !['purchase_correction','sales_return_correction','purchase_return_correction'].includes(r.referenceType||'')||
      !(r.approvedRevision||r.cashierRevisionId))continue;
    const o=rows.find(x=>x.id===r.originalMovementId);
    if(o&&!retired.has(o.id)&&!retired.has(r.id)&&compatible(o,r)){
      retired.add(o.id);retired.add(r.id);
    }
  }
  // A deleted sale is suppressed only where its immutable identity and
  // equal/opposite stock evidence prove the full cancellation.
  const orphanKeys=new Set(rows.filter(r=>r.internalCorrection&&r.approvedRevision&&r.correctionGroupId&&r.sourceInvoiceId&&!invoiceById.has(r.sourceInvoiceId)).map(r=>key(r.sourceInvoiceId!,r.itemId)));
  for(const k of orphanKeys){
    const [id,item]=k.split('\u001f');
    const group=rows.filter(r=>r.itemId===item&&!retired.has(r.id));
    const corrections=group.filter(r=>r.sourceInvoiceId===id&&r.internalCorrection&&r.approvedRevision&&r.correctionGroupId&&r.type==='in_adjustment'&&r.referenceType==='invoice_correction');
    const source=group.filter(r=>r.type==='out_sale'&&!r.internalCorrection&&(r.sourceInvoiceId===id||!r.sourceInvoiceId&&r.referenceNumber==='TEMP-'+id));
    if(corrections.length===1&&source.length===1&&compatible(source[0],corrections[0])){
      retired.add(source[0].id);retired.add(corrections[0].id);
    }
  }
  rows=rows.filter(r=>!retired.has(r.id));
  const corrections=new Map<string,{delta:number;ids:Set<string>;lastBalance?:number;costDelta:number;costProven:boolean}>();
  for(const row of rows){
    if(!row.internalCorrection||row.approvedRevision!==true||
      !row.sourceInvoiceId||!row.correctionGroupId||
      !['in_adjustment','out_adjustment'].includes(row.type))continue;
    const invoice=invoiceById.get(row.sourceInvoiceId);
    if(!invoice)continue;
    const k=key(invoice.id,row.itemId);
    const group=corrections.get(k)||{delta:0,ids:new Set<string>(),costDelta:0,costProven:true};
    // A restock reduces effective quantity sold. An additional issue adds it.
    group.delta+=row.type==='in_adjustment'?-row.quantity:row.quantity;
    if(Number.isFinite(row.totalValue))group.costDelta+=(row.type==='in_adjustment'?-1:1)*Math.round(Number(row.totalValue)*100);else group.costProven=false;
    group.ids.add(row.id);
    if(Number.isFinite(row.balanceAfter))group.lastBalance=row.balanceAfter;
    corrections.set(k,group);
  }
  const originals=new Map<string,T[]>();
  for(const row of rows){
    if(row.type!=='out_sale'||row.internalCorrection)continue;
    const invoice=row.sourceInvoiceId?invoiceById.get(row.sourceInvoiceId):
      invoices.find(i=>row.date===i.date && [
       i.invoiceNumber,i.tempInvoiceNumber,'TEMP-'+i.id
      ].filter(Boolean).includes(row.referenceNumber||''));
    if(!invoice)continue;
    const k=key(invoice.id,row.itemId);
    const matching=originals.get(k)||[];
    matching.push(row);
    originals.set(k,matching);
  }
  const effective=new Map<string,T>();
  const hidden=new Set<string>();
  for(const [k,correction] of corrections){
    const source=originals.get(k);
    // Do not erase unverified corrections or merge an ambiguous legacy sale.
    if(!source||source.length!==1)continue;
    const sale=source[0],quantity=Math.round((sale.quantity+correction.delta)*1e6)/1e6;
    if(!Number.isFinite(quantity)||quantity<0)continue;
    const provenCost=correction.costProven&&Number.isFinite(sale.totalValue)?Math.round(Number(sale.totalValue)*100)+correction.costDelta:undefined;
    if(provenCost!==undefined&&provenCost<0)continue;
    for(const id of correction.ids)hidden.add(id);
    if(quantity===0)hidden.add(sale.id);
    else effective.set(sale.id,{
      ...sale,quantity,
      ...(provenCost!==undefined?{totalValue:provenCost/100,unitPrice:provenCost/100/quantity}:Number.isFinite(sale.unitPrice)
        ? {totalValue:Math.round(quantity*Number(sale.unitPrice)*100)/100}:{}),
      ...(correction.lastBalance!==undefined?{balanceAfter:correction.lastBalance}:{})
    });
  }
  return rows.filter(row=>!hidden.has(row.id)).map(row=>effective.get(row.id)||row);
}

export function committedStockBalance(stockQuantity:number):number{
  if(!Number.isFinite(stockQuantity))throw new Error('INVALID_COMMITTED_STOCK_BALANCE');
  return stockQuantity;
}

/** Recompute the running balance from the committed current stock, before
 * filtering by date or movement type. No raw ledger rows are modified. */
export function businessStockRunningBalance<T extends MovementProjectionRow>(rows:readonly T[],closing:number):T[]{
 const sorted=rows.map((r,i)=>({r,i})).sort((a,b)=>String(b.r.date||'').localeCompare(String(a.r.date||''))||String(b.r.time||'').localeCompare(String(a.r.time||''))||a.i-b.i);
 let balance=committedStockBalance(closing);
 return sorted.map(({r})=>{
  const before=Math.round((balance-(r.type.startsWith('in_')?1:-1)*r.quantity)*1e6)/1e6;
  const projected={...r,balanceAfter:balance,balanceBefore:before};balance=before;return projected;
 });
}
