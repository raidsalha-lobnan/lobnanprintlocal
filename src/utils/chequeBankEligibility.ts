import type {Treasury} from '../types';

/** Banks that genuinely present cheques for clearing.
 * The Islamic bank account is stored as bank_app in the existing workspace.
 * Wallets and cash boxes must never be counted as cheque-clearing banks.
 */
export function eligibleChequeBanks(treasuries:readonly Treasury[],currency='ILS'):Treasury[]{
 return treasuries.filter(t=>
   t.status==='active'&&['bank_account','bank_app'].includes(t.type)&&
   (!t.currency||t.currency===currency)&&Boolean(t.accountCode)
 ).sort((a,b)=>a.name.localeCompare(b.name,'ar'));
}
