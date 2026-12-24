import {isDeepStrictEqual} from 'node:util';
import {isInvoicePaymentEvidence} from './invoice-payment-evidence.compiled.mjs';

// Only document prose may change. The complete authoritative financial and
// historical snapshot (including unknown future fields) must remain identical.
export function isVoucherAdministrativeUpdate(command,change,before){
 const after=change?.value;
 if(command?.changes?.length!==1||command.atomicInvoiceId||command.invoiceRevision||command.miniSaleSettlement||change.entity!=='vouchers'||!before||!after||
    !['receipt','payment'].includes(before.type)||before.status==='reversed'||
    before.reversalCommandId||before.expensePostingVersion||before.employeePostingVersion||
    before.workshopAdvanceVersion||isInvoicePaymentEvidence(before))return false;
 if(change.expectedVersion<1||before.id!==change.id||after.id!==change.id)return false;
 const fields=new Set(['description','paymentNotes']);
 let changed=false;
 for(const key of new Set([...Object.keys(before),...Object.keys(after)])){
  if(isDeepStrictEqual(before[key],after[key]))continue;
  if(!fields.has(key)||typeof after[key]!=='string'||after[key].length>1000)return false;
  changed=true;
 }
 return changed;
}
