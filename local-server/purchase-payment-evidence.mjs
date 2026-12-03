import {InputError} from './sync-domain.mjs';
import {invoiceVoucherOrigin} from './invoice-payment-evidence.compiled.mjs';
const fail=()=>{throw new InputError('PURCHASE_PAYMENT_EVIDENCE_MUST_MATCH_INVOICE_POSTING',409);};
const cents=v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(Math.round(v*100)-v*100)<0.00001?Math.round(v*100):NaN;
/** Validate only new invoice-origin evidence, never reclassify existing records.
 * Cashier revisions have their own independently verified central posting plan.
 * A purchase receipt is already included in the purchase journal; no second
 * standalone voucher journal or treasury transaction may be attached to it.
 */
export function validateNewPurchasePaymentEvidence(command){
 const changes=command.changes||[];
 const purchase=changes.find(c=>c.entity==='purchases'&&c.expectedVersion===0&&c.value);
 if(!purchase)return;
 const evidence=changes.filter(c=>c.entity==='vouchers'&&c.expectedVersion===0&&invoiceVoucherOrigin(c.value)==='purchase');
 if(!evidence.length)return;
 const doc=purchase.value,partyId=doc.counterpartyId||doc.supplierId;
 const journal=changes.filter(c=>c.entity==='journalEntries'&&c.value?.referenceType==='purchase'&&c.value?.referenceId===purchase.id);
 if(journal.length!==1)fail();
 const treasuries=changes.filter(c=>c.entity==='treasuries'&&c.value);
 const amounts=new Map(),used=new Set();
 for(const row of evidence){
  const v=row.value,base=cents(v.baseAmount??v.amount),currency=v.currency||'ILS',amount=cents(v.amount),rate=Number(v.exchangeRate??1);
  if(v.type!=='payment'||v.relatedDocId!==purchase.id||v.partyId!==partyId||!Number.isFinite(base)||base<=0||!Number.isFinite(amount)||amount<=0||!Number.isFinite(rate)||rate<=0||Math.round(amount*rate)!==base||v.postingVersion===2||v.employeePostingVersion===3)fail();
  if(changes.some(c=>c.entity==='journalEntries'&&c.value?.referenceId===row.id))fail();
  const ts=treasuries.filter(c=>c.value.accountCode===v.treasuryAccountCode);
  if(ts.length!==1||used.has(v.treasuryAccountCode))fail();
  const t=ts[0].value,code=t.type==='cash_box'?'1101':'1102';
  if((v.paymentMethod==='cash')!==(code==='1101'))fail();
  const legs=(t.transactions||[]).filter(m=>m.referenceType==='purchase'&&m.referenceId===purchase.id&&m.voucherNumber===v.voucherNumber);
  if(legs.length!==1||(t.transactions||[]).some(m=>m.referenceId===row.id))fail();
  const m=legs[0];
  if(m.type!=='withdrawal'||(m.currency||'ILS')!==currency||cents(m.actualAmount??m.amount)!==amount||cents(m.baseAmount)!==-base||Number(m.exchangeRate??1)!==rate)fail();
  used.add(v.treasuryAccountCode);amounts.set(code,(amounts.get(code)||0)+base);
 }
 for(const code of ['1101','1102']){
  const net=journal[0].value.lines.filter(l=>l.accountCode===code).reduce((n,l)=>n+cents(l.credit??0)-cents(l.debit??0),0);
  if(net!==(amounts.get(code)||0))fail();
 }
}
