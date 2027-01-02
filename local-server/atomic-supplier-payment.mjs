import {linkedSettlementJournals,purchaseSourceJournals} from './voucher-amendment-linked.mjs';
import {isValidVoucherDate} from './settlement-date.mjs';
import {allocateVoucherNumber} from './voucher-numbering.mjs';
import {FX_GAIN_CODE,FX_LOSS_CODE,FX_GAIN_NAME,FX_LOSS_NAME} from './linked-receipt-fx.mjs';
import {nativeBalances,verifiedCurrencyIssueMinor} from './treasury-currency-book.compiled.mjs';
import {InputError,validateJournal} from './sync-domain.mjs';
export const SUPPLIER_DISCOUNT_CODE='4299';
export const SUPPLIER_DISCOUNT_NAME='خصومات تسوية مكتسبة من الموردين';
const fail=code=>{throw new InputError(code,409)};
const cents=(n)=>{if(typeof n!=='number'||!Number.isFinite(n)||Math.abs(n*100-Math.round(n*100))>1e-5||!Number.isSafeInteger(Math.round(n*100)))fail('PAYMENT_INVALID_MONEY');return Math.round(n*100)};
const round=n=>Math.round(n*100)/100;
export function buildSupplierPaymentEffects({voucher,party,treasury,liquid,payable,discountAccount,fxGainAccount,fxLossAccount,linked,now}){
 const v=voucher,t=treasury.value,p=party.value;
 const a=cents(v.amount),base=cents(v.baseAmount),rebate=cents(v.discountAmount??0),d=cents(v.baseDiscountAmount??0),rate=v.exchangeRate;
 if(a<=0||base<=0||rebate<0||d<0||!Number.isFinite(rate)||rate<=0||Math.round(a*rate)!==base||Math.round(rebate*rate)!==d||v.currency==='ILS'&&rate!==1)fail('PAYMENT_CURRENCY_MISMATCH');
 if(!['supplier','both'].includes(p.type)||p._deleted||p.deletedAt||p.status==='inactive'||p.name!==v.partyName||v.partyId!==party.record_id||v.accountCode!=='2101'||v.partyType!=='supplier'||(v.relatedDocId&&!linked)||v.referenceInvoiceId||v.subCustomerId)fail('PAYMENT_SUPPLIER_REQUIRED');
 // The permanent cash supplier is NOT a free-standing expense or advance account.
 // It may only settle an already recorded payable, up to that payable's value.
 if(party.record_id==='pt-cash-supplier'&&(
   v.paymentPurpose!=='settle_existing_payable'||v.relatedDocId||d!==0||
   !Number.isFinite(p.balance)||cents(p.balance)>=0||
   base> -cents(p.balance)))fail('CASH_SUPPLIER_PAYABLE_NOT_PROVEN');
 const cash=v.paymentMethod==='cash';
 if(t.status!=='active'||v.treasuryAccountCode!==t.accountCode||cash!==(t.type==='cash_box')||cash&&t.accountCode!=='CASH-1101'||!cash&&!['bank_transfer','e_wallet','cheque'].includes(v.paymentMethod)||!cash&&t.currency&&t.currency!==v.currency)fail('PAYMENT_TREASURY_INVALID');
 if(liquid.value.code!==(cash?'1101':'1102')||liquid.value.type!=='asset'||payable.value.code!=='2101'||payable.value.type!=='liability')fail('PAYMENT_LEDGER_ACCOUNT_INVALID');
 if(d&&discountAccount&&(discountAccount.value.code!==SUPPLIER_DISCOUNT_CODE||discountAccount.value.type!=='revenue'||discountAccount.value.name!==SUPPLIER_DISCOUNT_NAME||discountAccount.value._deleted))fail('PAYMENT_DISCOUNT_ACCOUNT_CONFLICT');
 const relief=((linked?.reliefMinor??base)+d)/100,actual=base/100,discount=d/100;
 // Standalone settlement rebate, not an invoice trade discount. A rebate tied to an item or purchase must use the purchase adjustment path.
 if(d&&(cents(p.balance)>=0||base+d> -cents(p.balance)))fail('PAYMENT_DISCOUNT_EXCEEDS_PAYABLE');
 const held=nativeBalances(t);
 if(v.currency!=='ILS'&&Number(held[v.currency]??0)<v.amount)fail('FX_INSUFFICIENT_NATIVE_BALANCE');
 const book=linked||v.fxLinkedPaymentVersion===1&&v.currency!=='ILS'?verifiedCurrencyIssueMinor(t,v.currency,v.amount)/100:actual;
 const gain=round(relief-discount-book);
 const fx=gain===0?null:gain>0?{code:FX_GAIN_CODE,name:FX_GAIN_NAME,type:'revenue',debit:0,credit:gain}:{code:FX_LOSS_CODE,name:FX_LOSS_NAME,type:'expense',debit:-gain,credit:0};
 const fxRow=fx?.code===FX_GAIN_CODE?fxGainAccount:fxLossAccount;
 if(fx&&fxRow&&(fxRow.value.code!==fx.code||fxRow.value.type!==fx.type||fxRow.value.name!==fx.name||fxRow.value._deleted))fail('FX_LEDGER_ACCOUNT_CONFLICT');
 const balance=round(cents(t.balance)/100-book),currencyBalance=round(cents(held[v.currency]??0)/100-v.amount);
 const tx={id:'tx-payment-'+v.id,treasuryId:treasury.record_id,treasuryName:t.name,date:v.date,type:'withdrawal',amount:v.amount,actualAmount:v.amount,currency:v.currency,currencySymbol:v.currencySymbol,exchangeRate:rate,baseCurrency:'ILS',baseAmount:-book,...(linked||v.fxLinkedPaymentVersion===1&&v.currency!=='ILS'?{actualBaseAmount:-actual}:{}),balanceAfter:balance,balanceAfterCurrency:currencyBalance,referenceType:'payment',referenceId:v.id,voucherNumber:v.voucherNumber,partyName:v.partyName,description:v.description,paymentMethod:v.paymentMethod};
 const lines=[{accountCode:'2101',accountName:payable.value.name,debit:relief,credit:0,counterpartyType:'supplier',counterpartyId:p.id||party.record_id},{accountCode:liquid.value.code,accountName:liquid.value.name,debit:0,credit:book},...(fx?[{accountCode:fx.code,accountName:fx.name,debit:fx.debit,credit:fx.credit}]:[]),...(d?[{accountCode:SUPPLIER_DISCOUNT_CODE,accountName:SUPPLIER_DISCOUNT_NAME,debit:0,credit:discount}]:[])];
 const journal={id:'je-payment-'+v.id,entryNumber:'JE-'+v.voucherNumber,date:v.date,createdAt:now,referenceType:'payment',referenceId:v.id,treasuryAccountCode:t.accountCode,description:v.description,...(linked||v.fxLinkedPaymentVersion===1&&v.currency!=='ILS'?{cashBookAmount:book,payableReliefBase:relief-discount,fxRealizedAmount:gain}:{}),lines};validateJournal(journal);
 const change=(entity,row,value)=>({entity,id:row.record_id,expectedVersion:Number(row.version),value});
 return [{entity:'journalEntries',id:journal.id,expectedVersion:0,value:journal},change('parties',party,{...p,balance:round(cents(p.balance)/100+relief)}),change('treasuries',treasury,{...t,balance,currencyBalances:{...held,[v.currency]:currencyBalance},transactions:[tx,...(t.transactions||[])]}),change('accounts',liquid,{...liquid.value,balance:round(cents(liquid.value.balance)/100-book)}),change('accounts',payable,{...payable.value,balance:round(cents(payable.value.balance)/100-relief)}),...(fx?[fxRow?change('accounts',fxRow,{...fxRow.value,balance:round(cents(fxRow.value.balance)/100+Math.abs(gain))}):{entity:'accounts',id:'account-fx-'+fx.code,expectedVersion:0,value:{code:fx.code,name:fx.name,type:fx.type,balance:Math.abs(gain),isSystem:true}}]:[]),...(d?[discountAccount?change('accounts',discountAccount,{...discountAccount.value,balance:round(cents(discountAccount.value.balance)/100+discount)}):{entity:'accounts',id:'account-supplier-settlement-discount-4299',expectedVersion:0,value:{code:SUPPLIER_DISCOUNT_CODE,name:SUPPLIER_DISCOUNT_NAME,type:'revenue',balance:discount,isSystem:true,description:'خصم تسوية مستقل غير مرتبط بتكلفة صنف'}}]:[])];
}
export async function postNewSupplierPayment(client,workspace,voucher,applied){
 if(voucher.voucherNumber!=='AUTO-PAYMENT'||voucher.type!=='payment')fail('PAYMENT_ATOMIC_MARKER_REQUIRED');
 if(voucher.paymentMethod==='cheque'&&typeof voucher.chequeNumber==='string'&&voucher.chequeNumber.trim()){
  const conflicts=(await client.query("SELECT record_id FROM sync_records WHERE workspace=$1 AND value IS NOT NULL AND value->>'chequeNumber'=$2 AND (entity='cheques' OR (entity='vouchers' AND record_id<>$3 AND value->>'paymentMethod'='cheque' AND COALESCE(value->>'status','')<>'reversed')) LIMIT 1",[workspace,voucher.chequeNumber.trim(),voucher.id])).rows;
  if(conflicts.length)throw new InputError('CHEQUE_ALREADY_ACCOUNTED',409);
 }

 if(!isValidVoucherDate(voucher.date))fail('PAYMENT_DATE_INVALID');
 const voucherNumber=await allocateVoucherNumber(client,workspace,'PAY');
 if(voucher.payableReliefBase!==undefined||voucher.cashBookAmount!==undefined||voucher.fxRealizedAmount!==undefined)fail('PAYMENT_SERVER_FIELDS_FORBIDDEN');
 let v={...voucher,voucherNumber,postingVersion:2};
 let linked=null;
 if(v.relatedDocId||v.relatedDocType){
  if(v.relatedDocType!=='purchase_settlement'||v.fxLinkedPaymentVersion!==1||!v.relatedDocId||v.currency==='ILS'||Number(v.discountAmount||0)!==0||Number(v.baseDiscountAmount||0)!==0)fail('PAYMENT_LINKED_PURCHASE_INVALID');
  const r=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='purchases' AND record_id=$2 FOR UPDATE",[workspace,v.relatedDocId])).rows;
  if(r.length!==1)fail('PAYMENT_LINKED_PURCHASE_NOT_FOUND');
  const row=r[0],p=row.value,rate=p.exchangeRate;
  if((p.counterpartyType||'supplier')!=='supplier'||(p.counterpartyId||p.supplierId)!==v.partyId||p.currency!==v.currency||p._deleted||p.date>v.date||!Number.isFinite(rate)||rate<=0)fail('PAYMENT_LINKED_PURCHASE_INVALID');
  const total=cents(p.totalAmount),paid=cents(p.paidAmount||0),baseTotal=cents(p.baseTotalAmount),basePaid=cents(p.basePaidAmount||0),remaining=total-paid,baseRemaining=baseTotal-basePaid,amount=cents(v.amount);
  if(remaining<=0||baseRemaining<=0||paid<0||basePaid<0||amount<=0||amount>remaining||Math.abs(Math.round(remaining*rate)-baseRemaining)>1)fail('PAYMENT_LINKED_PURCHASE_BASELINE_REVIEW');
  const refs=(await client.query("SELECT entity,value FROM sync_records WHERE workspace=$1 AND value IS NOT NULL AND ((entity='purchaseReturns' AND (value->>'purchaseInvoiceId'=$2 OR value->>'originalPurchaseId'=$2 OR value->>'sourcePurchaseId'=$2)) OR (entity='vouchers' AND record_id<>$3 AND value->>'relatedDocId'=$2))",[workspace,p.id,v.id])).rows;
  if(refs.some(x=>x.entity==='purchaseReturns'||x.value.type!=='payment'||!['purchase','purchase_settlement'].includes(x.value.relatedDocType)))fail('PAYMENT_LINKED_PURCHASE_BASELINE_REVIEW');
  const prior=refs.filter(x=>x.value.relatedDocType==='purchase_settlement').map(x=>x.value);
  const js=(await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=ANY($2::text[])",[workspace,[p.id,...prior.map(x=>x.id)]])).rows.map(x=>x.value);
  const orig=purchaseSourceJournals(js,p.id),settled=linkedSettlementJournals(prior,js,'2101',-1,v.partyId);
  if(!orig.length)fail('PAYMENT_LINKED_PURCHASE_BASELINE_REVIEW');
  let ap=0;
  for(const j of [...orig,...settled]){
   const lines=j.lines||[];if(!lines.length||lines.reduce((n,l)=>n+cents(l.debit)-cents(l.credit),0)!==0)fail('PAYMENT_LINKED_PURCHASE_BASELINE_REVIEW');
   ap+=lines.filter(l=>l.accountCode==='2101').reduce((n,l)=>n+cents(l.credit)-cents(l.debit),0);
  }
  if(ap!==baseRemaining)fail('PAYMENT_LINKED_PURCHASE_BASELINE_REVIEW');
  const reliefMinor=amount===remaining?baseRemaining:Number((2n*BigInt(amount)*BigInt(baseRemaining)+BigInt(remaining))/(2n*BigInt(remaining)));
  if(reliefMinor<=0||reliefMinor>baseRemaining||amount<remaining&&reliefMinor===baseRemaining)fail('PAYMENT_LINKED_PURCHASE_BASELINE_REVIEW');
  linked={row,reliefMinor,value:{...p,paidAmount:(paid+amount)/100,basePaidAmount:(basePaid+reliefMinor)/100,paymentVoucherTotalBase:round(Number(p.paymentVoucherTotalBase||0)+reliefMinor/100),status:amount===remaining?'paid':'partial'}};
 }
 const rows=(await client.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND ((entity='parties' AND record_id=$2) OR (entity='treasuries' AND value->>'accountCode'=$3) OR (entity='accounts' AND value->>'code'=ANY($4::text[]))) FOR UPDATE",[workspace,v.partyId,v.treasuryAccountCode,[v.paymentMethod==='cash'?'1101':'1102','2101',SUPPLIER_DISCOUNT_CODE,FX_GAIN_CODE,FX_LOSS_CODE]])).rows;
 const one=(e,code,optional=false)=>{const r=rows.filter(x=>x.entity===e&&(!code||x.value.code===code));if(r.length!==1&&!(optional&&r.length===0))fail('PAYMENT_RECORD_NOT_UNIQUE');return r[0]};
 if(v.currency!=='ILS'&&v.fxLinkedPaymentVersion!==1){
  const treasury=one('treasuries');
  if(verifiedCurrencyIssueMinor(treasury.value,v.currency,v.amount)!==cents(v.baseAmount))fail('PAYMENT_FX_REQUIRES_UPDATED_CLIENT');
 }
 const changes=buildSupplierPaymentEffects({voucher:v,party:one('parties'),treasury:one('treasuries'),liquid:one('accounts',v.paymentMethod==='cash'?'1101':'1102'),payable:one('accounts','2101'),discountAccount:one('accounts',SUPPLIER_DISCOUNT_CODE,true),fxGainAccount:one('accounts',FX_GAIN_CODE,true),fxLossAccount:one('accounts',FX_LOSS_CODE,true),linked,now:new Date().toISOString()});
 if(linked){
  const party=one('parties');
  if(-cents(party.value.balance)<linked.reliefMinor)fail('PAYMENT_LINKED_PURCHASE_PARTY_BALANCE_REVIEW');
  changes.push({entity:'purchases',id:linked.row.record_id,expectedVersion:Number(linked.row.version),value:linked.value});
 }
 if(linked||v.fxLinkedPaymentVersion===1&&v.currency!=='ILS'){
  const j=changes.find(c=>c.entity==='journalEntries').value;
  v={...v,payableReliefBase:j.payableReliefBase,cashBookAmount:j.cashBookAmount,fxRealizedAmount:j.fxRealizedAmount};
 }
 const update=await client.query("UPDATE sync_records SET value=$4,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3 AND version=1",[workspace,'vouchers',v.id,v]);if(update.rowCount!==1)fail('PAYMENT_VOUCHER_UPDATE_FAILED');
 applied.find(x=>x.entity==='vouchers'&&x.id===v.id).value=v;
 for(const c of changes){const version=c.expectedVersion+1;if(c.expectedVersion===0)await client.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,$4,$5)',[workspace,c.entity,c.id,version,c.value]);else{const res=await client.query('UPDATE sync_records SET version=$4,value=$5,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3 AND version=$6',[workspace,c.entity,c.id,version,c.value,c.expectedVersion]);if(res.rowCount!==1)fail('PAYMENT_CONCURRENT_UPDATE');}applied.push({entity:c.entity,id:c.id,version,value:JSON.parse(JSON.stringify(c.value))});}
}
