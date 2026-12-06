import type {Invoice, InvoiceItem} from '../types';

/** A printed part is a page of ONE accounting invoice, not another sale. */
export function printedInvoicePartNumber(base:string, pageIndex:number, pageCount:number){
 return pageCount>1?`${base}-${String(pageIndex+1).padStart(2,'0')}`:base;
}
export function printedInvoicePageLabel(pageIndex:number,pageCount:number){
 return `${pageIndex+1} من ${pageCount}`;
}
export interface InvoicePrintPageAmount{
 subtotal:number;
 discount:number;
 tax:number;
 total:number;
 itemTotal:number;
}
const cents=(value:number)=>Math.round((Number(value)||0)*100);
const money=(value:number)=>value/100;
/** Allocate existing invoice monetary amounts by value of the saved items,
 * rounded in cumulative cents. The printed part subtotals add up exactly
 * to the unchanged accounting invoice totals, including the final residual.
 */
function allocateInCents(amount:number,weights:number[]):number[]{
 if(!weights.length)return [];
 const total=cents(amount);
 const denominator=weights.reduce((sum,w)=>sum+Math.max(0,w),0);
 const actual=denominator>0?weights.map(w=>Math.max(0,w)):weights.map(()=>1);
 const divisor=denominator||weights.length;
 let allocated=0,cumulative=0;
 return actual.map((w,index)=>{
  cumulative+=w;
  const target=index===actual.length-1?total:Math.round(total*cumulative/divisor);
  const portion=target-allocated;
  allocated=target;
  return portion;
 });
}
export function calculateInvoicePrintPageAmounts(
 invoice:Pick<Invoice,'subtotal'|'discountTotal'|'taxAmount'|'totalAmount'>,
 pages:readonly (readonly Pick<InvoiceItem,'total'>[])[]
):InvoicePrintPageAmount[]{
 const itemTotal=pages.map(items=>items.reduce((total,item)=>total+cents(item.total),0));
 const sub=allocateInCents(invoice.subtotal,itemTotal);
 const discounts=allocateInCents(invoice.discountTotal,itemTotal);
 const taxes=allocateInCents(invoice.taxAmount,itemTotal);
 const totals=allocateInCents(invoice.totalAmount,itemTotal);
 return itemTotal.map((part,i)=>({
  subtotal:money(sub[i]),discount:money(discounts[i]),
  tax:money(taxes[i]),total:money(totals[i]),itemTotal:money(part)
 }));
}
