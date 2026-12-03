// Stored total alone cannot prove the operator's intended general discount.
// A repeated line discount implies total >= 2 * sum(line discounts) when
// the separately entered general discount was nonnegative. Report candidates
// and never repair them automatically. Currency amounts remain separate.
const cents=v=>Math.round(Number(v)*100);
export function assessSalesDiscounts(rows){
 const result={scanned:rows.length,withLineDiscount:0,noDuplicatePattern:0,arithmeticReview:0,candidateCount:0,candidates:[],arithmeticCases:[]};
 for(const row of rows){
  const v=row?.value??row;
  if(!v||!Array.isArray(v.items))continue;
  const lines=v.items.map(it=>cents(it.discount??0));
  if(!lines.some(x=>x>0))continue;
  result.withLineDiscount++;
  const line=lines.reduce((a,b)=>a+b,0),discount=cents(v.discountTotal??0),gross=cents(v.subtotal),tax=cents(v.taxAmount??0),fees=cents(v.additionalCharges??0),total=cents(v.totalAmount);
  const evidence={invoiceNumber:v.invoiceNumber||'',date:v.date||'',currency:v.currency||'ILS',workflowStatus:v.workflowStatus||'',posted:v.isAccountingPosted===true,lineDiscount:line/100,storedDiscount:discount/100,storedTotal:total/100};
  if(![line,discount,gross,tax,fees,total].every(Number.isFinite)||lines.some(x=>!Number.isFinite(x)||x<0)||discount<line||Math.abs(gross-discount+tax+fees-total)>1){
   result.arithmeticReview++;result.arithmeticCases.push(evidence);continue;
  }
  if(discount<2*line){result.noDuplicatePattern++;continue;}
  result.candidates.push({...evidence,pattern:discount===2*line?'exact_double':'possible_double_plus_general',impliedGeneralIfNoBug:(discount-line)/100,possibleIntendedGeneralIfBug:(discount-2*line)/100,possibleExcessDiscountBeforeTax:line/100});
 }
 result.candidateCount=result.candidates.length;
 result.candidates.sort((a,b)=>a.date.localeCompare(b.date)||a.invoiceNumber.localeCompare(b.invoiceNumber));
 return result;
}
