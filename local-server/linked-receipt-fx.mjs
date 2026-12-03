import {InputError} from './sync-domain.mjs';
export const FX_GAIN_CODE='4198',FX_LOSS_CODE='5298';
export const FX_GAIN_NAME='\u0623\u0631\u0628\u0627\u062d \u0641\u0631\u0648\u0642 \u0627\u0644\u0639\u0645\u0644\u0629';
export const FX_LOSS_NAME='\u062e\u0633\u0627\u0626\u0631 \u0641\u0631\u0648\u0642 \u0627\u0644\u0639\u0645\u0644\u0629';
const fail=()=>{throw new InputError('RECEIPT_LINKED_FX_BASELINE_REVIEW_REQUIRED',409)};
const minor=v=>{if(typeof v!=='number'||!Number.isFinite(v)||!Number.isSafeInteger(Math.round(v*100))||Math.abs(v*100-Math.round(v*100))>1e-5)fail();return Math.round(v*100)};
export function linkedReceiptAllocation(inv,amountMinor,actualMinor){
 const total=minor(inv.totalAmount),paid=minor(inv.paidAmount??0),remaining=minor(inv.remainingAmount);
 const baseTotal=minor(inv.baseTotalAmount),basePaid=minor(inv.basePaidAmount??0),baseRemaining=minor(inv.baseRemainingAmount);
 const historicalRate=inv.exchangeRate;
 if(inv.isAccountingPosted!==true||inv.workflowStatus==='quotation'||inv.counterpartyType&&inv.counterpartyType!=='customer'||!Number.isFinite(historicalRate)||historicalRate<=0||total<=0||paid<0||remaining<=0||total-paid!==remaining||baseTotal<=0||basePaid<0||baseRemaining<=0||baseTotal-basePaid!==baseRemaining||amountMinor<=0||amountMinor>remaining||actualMinor<=0)fail();
 // Allocate remaining historical liability proportionately; the final payment absorbs rounding.
 const relief=amountMinor===remaining?baseRemaining:Number((2n*BigInt(amountMinor)*BigInt(baseRemaining)+BigInt(remaining))/(2n*BigInt(remaining)));
 if(relief<=0||relief>baseRemaining||amountMinor<remaining&&relief===baseRemaining)fail();
 const gain=actualMinor-relief;
 return {relief,remaining,baseRemaining,fx:gain?{code:gain>0?FX_GAIN_CODE:FX_LOSS_CODE,name:gain>0?FX_GAIN_NAME:FX_LOSS_NAME,type:gain>0?'revenue':'expense',debit:gain<0?-gain/100:0,credit:gain>0?gain/100:0}:null};
}
