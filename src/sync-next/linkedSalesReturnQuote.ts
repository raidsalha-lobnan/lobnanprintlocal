import type {Invoice,SalesReturn,StockMovement} from '../types';
// Calculation only. Not a posting command. Fail closed when historic evidence is incomplete.
type Request={itemId:string;quantity:number};
const money=(n:number)=>{if(!Number.isFinite(n))throw Error('SALE_RETURN_VALUE_INVALID');return Math.round((n+Number.EPSILON)*100)/100;};
const qty=(n:number)=>Math.round(n*1e6)/1e6;
const valid=(n:number)=>Number.isFinite(n)&&n>=0;
export function originalSaleStockMovements(original:Invoice,movements:StockMovement[]){
 const owned=movements.filter(m=>m.sourceInvoiceId===original.id&&m.type==='out_sale'&&m.referenceType==='pos_invoice');
 if(original.costPostingEvidence?.source!=='verified_legacy_stock_movements')return owned;
 const temp=movements.filter(m=>m.referenceNumber==='TEMP-'+original.id&&m.type==='out_sale'&&!m.sourceInvoiceId&&!(m as StockMovement&{referenceId?:string}).referenceId&&m.referenceType==='pos_invoice'&&m.date===original.date);
 if(owned.length&&temp.length)throw Error('SALE_RETURN_AMBIGUOUS_LEGACY_STOCK');
 return owned.length?owned:temp;
}
export function quoteLinkedSalesReturn(original:Invoice,previous:SalesReturn[],movements:StockMovement[],requested:Request[]){
 if(original.isAccountingPosted!==true||original.workflowStatus==='quotation'||original.deletedAt||original.invoiceNumber.startsWith('TEMP-'))throw Error('SALE_RETURN_SOURCE_NOT_POSTED');
 if(Number(original.additionalCharges||0)!==0)throw Error('SALE_RETURN_ADDITIONAL_CHARGES_REVIEW');
 const rows=new Map<string,{itemId:string;itemName:string;quantity:number;net:number;tax:number;cost:number}>();
 let gross=0;
 for(const line of original.items){
  const q=line.quantity,p=line.unitPrice,d=line.discount;
  if(!line.itemId||!valid(q)||q===0||!valid(p)||!valid(d)||d>money(q*p))throw Error('SALE_RETURN_SOURCE_LINE_INVALID');
  const amount=money(q*p);gross=money(gross+amount);
  const row=rows.get(line.itemId)||{itemId:line.itemId,itemName:line.itemName,quantity:0,net:0,tax:0,cost:0};
  row.quantity=qty(row.quantity+q);row.net=money(row.net+amount-d);rows.set(line.itemId,row);
 }
 const groups=[...rows.values()],net=money(original.subtotal-original.discountTotal),tax=money(original.taxAmount);
 const lineNet=money(groups.reduce((sum,r)=>sum+r.net,0));
 if(!groups.length||!valid(net)||!valid(tax)||money(original.subtotal)!==gross||net>lineNet||money(net+tax)!==money(original.totalAmount))throw Error('SALE_RETURN_SOURCE_TOTAL_INVALID');
 const evidence=original.costPostingEvidence;
 if(!evidence||evidence.version!==1||!['atomic_pos_stock_movements','verified_legacy_stock_movements'].includes(evidence.source))throw Error('SALE_RETURN_COST_EVIDENCE_REQUIRED');
 const stock=originalSaleStockMovements(original,movements);
 if(evidence.source==='verified_legacy_stock_movements'){
  const proof=evidence.recovery;
  if(!proof||!proof.costJournalId||! /^[a-f0-9]{64}$/.test(proof.proofHash)||!Array.isArray(proof.movementIds)||proof.movementIds.length!==stock.length||new Set(proof.movementIds).size!==stock.length||stock.some(m=>!proof.movementIds.includes(m.id)))throw Error('SALE_RETURN_LEGACY_PROOF_INVALID');
 }
 const costByItem=new Map<string,{quantity:number;cost:number}>();
 for(const move of stock){
  if(!rows.has(move.itemId)||!valid(move.quantity)||move.quantity===0||move.totalValue===undefined||!valid(move.totalValue))throw Error('SALE_RETURN_STOCK_EVIDENCE_INVALID');
  const old=costByItem.get(move.itemId)||{quantity:0,cost:0};
  old.quantity=qty(old.quantity+move.quantity);old.cost=money(old.cost+move.totalValue);costByItem.set(move.itemId,old);
 }
 if(costByItem.size!==evidence.physicalItemCount||money([...costByItem.values()].reduce((s,r)=>s+r.cost,0))!==money(evidence.totalCost))throw Error('SALE_RETURN_COST_EVIDENCE_MISMATCH');
 // Service/mixed documents, or missing warehouse evidence, need separate posting policy.
 // Do not infer physical stock or manufacture historical costs from today's inventory.
 if(costByItem.size!==groups.length)throw Error('SALE_RETURN_SERVICE_REVIEW');
 let allocatedNet=0,allocatedTax=0;
 for(const [i,row] of groups.entries()){
  const cost=costByItem.get(row.itemId);
  if(!cost||qty(cost.quantity)!==row.quantity)throw Error('SALE_RETURN_STOCK_QUANTITY_MISMATCH');
  row.cost=cost.cost;
  const weight=lineNet>0?row.net/lineNet:0;
  row.net=i===groups.length-1?money(net-allocatedNet):money(net*weight);
  row.tax=i===groups.length-1?money(tax-allocatedTax):money(tax*(net>0?row.net/net:0));
  if(row.net<0||row.tax<0)throw Error('SALE_RETURN_ALLOCATION_INVALID');
  allocatedNet=money(allocatedNet+row.net);allocatedTax=money(allocatedTax+row.tax);
 }
 const linked=previous.filter(r=>r.invoiceId===original.id);
 const prior=new Map<string,number>();
 for(const r of linked){
  for(const line of r.items){
   if(!rows.has(line.itemId)||!valid(line.quantity)||line.quantity===0)throw Error('SALE_RETURN_HISTORY_INVALID');
   prior.set(line.itemId,qty((prior.get(line.itemId)||0)+line.quantity));
  }
 }
 const part=(value:number,q:number,max:number)=>money(value*q/max);
 const available=groups.map(row=>{
  const before=prior.get(row.itemId)||0;
  if(before>row.quantity)throw Error('SALE_RETURN_QUANTITY_EXCEEDED');
  return {...row,remaining:qty(row.quantity-before),unitPrice:row.net/row.quantity};
 });
 const priorNet=money(groups.reduce((s,r)=>s+part(r.net,prior.get(r.itemId)||0,r.quantity),0));
 const priorTax=money(groups.reduce((s,r)=>s+part(r.tax,prior.get(r.itemId)||0,r.quantity),0));
 if(priorNet!==money(linked.reduce((s,r)=>s+r.subtotal,0))||priorTax!==money(linked.reduce((s,r)=>s+r.taxAmount,0)))throw Error('SALE_RETURN_HISTORY_VALUE_MISMATCH');
 const selected=new Map<string,number>();
 for(const r of requested){
  if(!rows.has(r.itemId)||!valid(r.quantity)||r.quantity===0||qty(r.quantity)!==r.quantity)throw Error('SALE_RETURN_REQUEST_INVALID');
  selected.set(r.itemId,qty((selected.get(r.itemId)||0)+r.quantity));
 }
 const items=[...selected].map(([id,q])=>{
  const row=rows.get(id)!,before=prior.get(id)||0,after=qty(before+q);
  if(after>row.quantity)throw Error('SALE_RETURN_QUANTITY_EXCEEDED');
  const delta=(v:number)=>money(part(v,after,row.quantity)-part(v,before,row.quantity));
  const total=delta(row.net);
  return {itemId:id,itemName:row.itemName,quantity:q,unitPrice:total/q,total,tax:delta(row.tax),originalCost:delta(row.cost)};
 });
 const subtotal=money(items.reduce((s,r)=>s+r.total,0)),taxAmount=money(items.reduce((s,r)=>s+r.tax,0)),totalAmount=money(subtotal+taxAmount),originalCost=money(items.reduce((s,r)=>s+r.originalCost,0));
 const fx=original.exchangeRate??1;
 if(!Number.isFinite(fx)||fx<=0)throw Error('SALE_RETURN_EXCHANGE_RATE_INVALID');
 return {available,items,subtotal,taxAmount,totalAmount,originalCost,baseTotalAmount:money(money((priorNet+priorTax+totalAmount)*fx)-money((priorNet+priorTax)*fx))};
}
