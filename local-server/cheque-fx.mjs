import {InputError} from './sync-domain.mjs';
export const failFx=code=>{throw new InputError(code,409);};
export const asMinor=(v,code='CHEQUE_MONEY_INVALID')=>{
 if(typeof v!=='number'||!Number.isFinite(v)||!Number.isSafeInteger(Math.round(v*100))||
    Math.abs(v*100-Math.round(v*100))>1e-5)failFx(code);
 return Math.round(v*100);
};
export const moneyFromMinor=n=>{
 if(!Number.isSafeInteger(n))failFx('CHEQUE_MINOR_AMOUNT_INVALID');
 return n/100;
};
export function chequeRate(currency,rate){
 if(typeof currency!=='string'||!/^[A-Z]{3}$/.test(currency))failFx('CHEQUE_CURRENCY_INVALID');
 if(currency==='ILS'){
  if(rate!==undefined&&rate!==1)failFx('CHEQUE_ILS_EXCHANGE_RATE_MUST_BE_ONE');
  return 1;
 }
 if(typeof rate!=='number'||!Number.isFinite(rate)||rate<=0||rate>100000)
  failFx('CHEQUE_EXCHANGE_RATE_INVALID');
 return rate;
}
export function chequeBaseMinor(unitsMinor,rate){
 if(!Number.isSafeInteger(unitsMinor)||unitsMinor<=0||!Number.isFinite(rate)||rate<=0)
  failFx('CHEQUE_FX_CONVERSION_INVALID');
 const base=Math.round(unitsMinor*rate);
 if(!Number.isSafeInteger(base)||base<=0||base>10_000_000_000)
  failFx('CHEQUE_FX_BASE_AMOUNT_OUT_OF_RANGE');
 return base;
}
/** Positive gain -> 4198 income; negative loss -> 5298 expense.
 * fx only balances differences in book value, never "revalues" the
 * original cheque or bank's previous currency holdings. */
export function chequeFxLine(gainMinor){
 if(!Number.isSafeInteger(gainMinor))failFx('CHEQUE_FX_DIFF_INVALID');
 return gainMinor>0?{
  accountCode:'4198',debit:0,credit:moneyFromMinor(gainMinor)
 }:gainMinor<0?{
  accountCode:'5298',debit:moneyFromMinor(-gainMinor),credit:0
 }:null;
}
