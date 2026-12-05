import {InputError} from './sync-domain.mjs';
import {allocateVoucherNumber} from './voucher-numbering.mjs';
import {miniPaymentChanges} from './telegram-mini-vouchers.mjs';
const fail=(code)=>{throw new InputError(code,409)};
/** Standalone customer disbursement (not a sales return). Same central serial
 * and posting as the Telegram customer disbursement. No old data is rewritten.
 * The existing parties shortcut is ILS only. */
export async function postNewCustomerPayment(client,workspace,voucher,applied){
 const v=voucher;
 if(v.type!=='payment'||v.voucherNumber!=='AUTO-PAYMENT'||v.partyType!=='customer'||v.accountCode!=='1201'||v.currency!=='ILS'||v.exchangeRate!==1||
    !Number.isFinite(v.amount)||v.amount<=0||Math.abs(v.amount*100-Math.round(v.amount*100))>1e-5||v.baseAmount!==v.amount||
    Number(v.discountAmount||0)!==0||Number(v.baseDiscountAmount||0)!==0||v.relatedDocId||v.relatedDocType||v.referenceInvoiceId||v.subCustomerId||
    !/^\d{4}-\d{2}-\d{2}$/.test(String(v.date||''))||!Number.isFinite(Date.parse(v.date+'T00:00:00Z'))||new Date(v.date+'T00:00:00Z').toISOString().slice(0,10)!==v.date)
   fail('CUSTOMER_PAYMENT_INVALID');
 const cash=v.paymentMethod==='cash';
 if(!cash&&!['bank_transfer','cheque','e_wallet','card','pos','electronic'].includes(v.paymentMethod))fail('CUSTOMER_PAYMENT_METHOD_INVALID');
 if(!/^CASH-\d{4,}$/.test(v.treasuryAccountCode||'')||cash!==(v.treasuryAccountCode==='CASH-1101'))fail('CUSTOMER_PAYMENT_TREASURY_INVALID');
 const rows=(await client.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND ((entity='parties' AND record_id=$2) OR (entity='treasuries' AND value->>'accountCode'=$3) OR (entity='accounts' AND value->>'code'=ANY($4::text[]))) FOR UPDATE",[workspace,v.partyId,v.treasuryAccountCode,[cash?'1101':'1102','1201']])).rows;
 const one=(e,code)=>{const found=rows.filter(r=>r.entity===e&&r.value&&(!code||r.value.code===code));if(found.length!==1)fail('CUSTOMER_PAYMENT_RECORD_NOT_UNIQUE');return found[0]};
 const party=one('parties'),treasury=one('treasuries');
 if(!['customer','both'].includes(party.value.type)||party.value.isSubCustomer||party.value._deleted||party.value.deletedAt||party.value.status==='inactive'||party.value.name!==v.partyName)fail('CUSTOMER_PAYMENT_PARTY_INVALID');
 // Refund the permanent cash customer's EXISTING credit only. Never invent a
 // new account receivable or turn a POS cash refund into an extra PAY.
 if(party.value.code==='CUST-0001'&&(
    v.paymentPurpose!=='refund_existing_credit'||
    !Number.isFinite(party.value.balance)||party.value.balance>=0||
    Math.round(v.amount*100)>Math.round(-party.value.balance*100)
 ))fail('CASH_CUSTOMER_CREDIT_NOT_PROVEN');
 if(treasury.value.status!=='active'||cash!==(treasury.value.type==='cash_box'))fail('CUSTOMER_PAYMENT_TREASURY_INVALID');
 const numbered={...v,voucherNumber:await allocateVoucherNumber(client,workspace,'PAY'),postingVersion:2};
 const effects=miniPaymentChanges({voucher:numbered,party,treasury,liquid:one('accounts',cash?'1101':'1102'),payable:one('accounts','1201'),now:new Date().toISOString()}).filter(c=>c.entity!=='vouchers');
 const result=await client.query("UPDATE sync_records SET value=$4,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3 AND version=1",[workspace,'vouchers',v.id,numbered]);
 if(result.rowCount!==1)fail('CUSTOMER_PAYMENT_UPDATE_FAILED');
 applied.find(c=>c.entity==='vouchers'&&c.id===v.id).value=numbered;
 for(const c of effects){
  const version=c.expectedVersion+1;
  if(c.expectedVersion===0)await client.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,$4,$5)',[workspace,c.entity,c.id,version,c.value]);
  else {const r=await client.query('UPDATE sync_records SET version=$4,value=$5,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3 AND version=$6',[workspace,c.entity,c.id,version,c.value,c.expectedVersion]);if(r.rowCount!==1)fail('CUSTOMER_PAYMENT_CONCURRENT_UPDATE');}
  applied.push({entity:c.entity,id:c.id,version,value:JSON.parse(JSON.stringify(c.value))});
 }
}
