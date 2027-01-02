import type {Treasury} from '../types';
import {MAIN_CASH_TREASURY_CODE,TREASURY_CODE_PATTERN,supportsTreasuryCurrency} from './treasuryCodes';

/** Mirrors the existing posting policy without silently choosing a treasury. */
export function expenseTreasuryOptions(treasuries:readonly Treasury[],method:'cash'|'bank_transfer',currency:string):Treasury[]{
 return treasuries.filter(t=>t.status==='active'&&TREASURY_CODE_PATTERN.test(t.accountCode)&&
   treasuries.filter(x=>x.accountCode===t.accountCode&&x.status!=='inactive').length===1&&
   supportsTreasuryCurrency(t,currency)&&
   (method==='cash'?t.type==='cash_box'&&t.accountCode===MAIN_CASH_TREASURY_CODE:
   t.type!=='cash_box'&&t.accountCode!==MAIN_CASH_TREASURY_CODE));
}
