// Monetary boundary: overallDiscount always means the invoice-level amount,
// never the combined line + invoice discount. Stored discountTotal is combined.
const cents=(v:unknown)=>Math.round((Number(v)||0)*100);
export function sumSaleLineDiscounts(lines:readonly {discount?:number}[]):number{
 return lines.reduce((sum,line)=>sum+cents(line.discount),0)/100;
}
export function saleDiscountAmounts(lines:readonly {discount?:number}[],gross:number,value:number,type:'amount'|'percent'){
 const lineDiscount=sumSaleLineDiscounts(lines);
 const overallDiscount=cents(type==='percent'?gross*value/100:value)/100;
 return {lineDiscount,overallDiscount,discountTotal:(cents(lineDiscount)+cents(overallDiscount))/100};
}
export function invoiceLevelDiscount(total:unknown,lines:readonly {discount?:number}[]):number{
 return Math.max(0,cents(total)-cents(sumSaleLineDiscounts(lines)))/100;
}
