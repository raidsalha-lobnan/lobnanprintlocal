/** Statement print-only formatting: never changes journal or accounting balances. */
const clean=(value:string|undefined|null)=>String(value||'').trim();

export function formatReceiptStatementNotes(
  voucherNote:string|undefined,
  treasuryName:string|undefined,
  paymentNote:string|undefined
){
  const original=clean(voucherNote);
  const voucher=original==='سند قبض وتحصيل دفعة من العميل'?'':original;
  const treasury=clean(treasuryName);
  const settlement=clean(paymentNote);
  // Preserve two distinct note fields and the real treasury name in one row.
  // Omit genuinely empty fields rather than inventing data.
  return [
    voucher?'ملاحظة: '+voucher:'',
    treasury?'الصندوق: '+treasury:'',
    settlement?'ملاحظة: '+settlement:'',
  ].filter(Boolean).join('   |   ');
}

export function invoiceReceiptDetails(
  legs:ReadonlyArray<{treasuryName:string;baseAmount:number}>,note?:string
):string[]{
  if(legs.length<=1)return [formatReceiptStatementNotes('',legs[0]?.treasuryName,note)].filter(Boolean);
  const details=legs.map(leg=>[
    formatReceiptStatementNotes('',leg.treasuryName,''),leg.baseAmount.toFixed(2)+' ₪'
  ].filter(Boolean).join('   |   '));
  if(clean(note))details.push(formatReceiptStatementNotes('','',note));
  return details;
}

export function formatClearanceStatementNotes(reason:string|undefined,note:string|undefined){
  const primary=clean(reason),secondary=clean(note);
  return [primary,secondary].filter((value,index,list)=>Boolean(value)&&list.indexOf(value)===index).join(' - ');
}

export function splitReceiptStatementDisplay(credit:number,discount:number|undefined,runningBalance:number){
  const creditCents=Math.round((Number(credit)||0)*100);
  const requestedDiscount=Math.round((Number(discount)||0)*100);
  const discountCents=Math.max(0,Math.min(Math.max(0,creditCents),requestedDiscount));
  return {
    cashCredit:(creditCents-discountCents)/100,
    discount:discountCents/100,
    interimBalance:(Math.round((Number(runningBalance)||0)*100)+discountCents)/100,
  };
}
