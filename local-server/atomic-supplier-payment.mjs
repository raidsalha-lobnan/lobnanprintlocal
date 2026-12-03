import {nativeBalances} from './treasury-currency-book.compiled.mjs';
import {InputError,validateJournal} from './sync-domain.mjs';
export const SUPPLIER_DISCOUNT_CODE='4299';
export const SUPPLIER_DISCOUNT_NAME='خصومات تسوية مكتسبة من الموردين';
const fail=code=>{throw new InputError(code,409)};
const cents=(n)=>{if(typeof n!=='number'||!Number.isFinite(n)||Math.abs(n*100-Math.round(n*100))>1e-5||!Number.isSafeInteger(Math.round(n*100)))fail('PAYMENT_INVALID_MONEY');return Math.round(n*100)};
const round=n=>Math.round(n*100)/100;
export function buildSupplierPaymentEffects({voucher,party,treasury,liquid,payable,discountAccount,now}){
 const v=voucher,t=treasury.value,p=party.value;
 const a=cents(v.amount),base=cents(v.baseAmount),rebate=cents(v.discountAmount??0),d=cents(v.baseDiscountAmount??0),rate=v.exchangeRate;
 if(a<=0||base<=0||rebate<0||d<0||!Number.isFinite(rate)||rate<=0||Math.round(a*rate)!==base||Math.round(rebate*rate)!==d||v.currency==='ILS'&&rate!==1)fail('PAYMENT_CURRENCY_MISMATCH');
 if(!['supplier','both'].includes(p.type)||p.id==='pt-cash-supplier'||p._deleted||p.deletedAt||p.status==='inactive'||p.name!==v.partyName||v.partyId!==party.record_id||v.accountCode!=='2101'||v.partyType!=='supplier'||v.relatedDocId||v.referenceInvoiceId||v.subCustomerId)fail('PAYMENT_SUPPLIER_REQUIRED');
 const cash=v.paymentMethod==='cash';
 if(t.status!=='active'||v.treasuryAccountCode!==t.accountCode||cash!==(t.type==='cash_box')||cash&&t.accountCode!=='CASH-1101'||!cash&&!['bank_transfer','e_wallet','cheque'].includes(v.paymentMethod)||t.currency&&t.currency!==v.currency)fail('PAYMENT_TREASURY_INVALID');
 if(liquid.value.code!==(cash?'1101':'1102')||liquid.value.type!=='asset'||payable.value.code!=='2101'||payable.value.type!=='liability')fail('PAYMENT_LEDGER_ACCOUNT_INVALID');
 if(d&&discountAccount&&(discountAccount.value.code!==SUPPLIER_DISCOUNT_CODE||discountAccount.value.type!=='revenue'||discountAccount.value.name!==SUPPLIER_DISCOUNT_NAME||discountAccount.value._deleted))fail('PAYMENT_DISCOUNT_ACCOUNT_CONFLICT');
 const relief=(base+d)/100,actual=base/100,discount=d/100;
 // Standalone settlement rebate, not an invoice trade discount. A rebate tied to an item or purchase must use the purchase adjustment path.
 if(d&&(cents(p.balance)>=0||base+d> -cents(p.balance)))fail('PAYMENT_DISCOUNT_EXCEEDS_PAYABLE');
 const held=nativeBalances(t);
 if(v.currency!=='ILS'&&Number(held[v.currency]??0)<v.amount)fail('FX_INSUFFICIENT_NATIVE_BALANCE');
 const balance=round(cents(t.balance)/100-actual),currencyBalance=round(cents(held[v.currency]??0)/100-v.amount);
 const tx={id:'tx-payment-'+v.id,treasuryId:treasury.record_id,treasuryName:t.name,date:v.date,type:'withdrawal',amount:v.amount,actualAmount:v.amount,currency:v.currency,currencySymbol:v.currencySymbol,exchangeRate:rate,baseCurrency:'ILS',baseAmount:-actual,balanceAfter:balance,balanceAfterCurrency:currencyBalance,referenceType:'payment',referenceId:v.id,voucherNumber:v.voucherNumber,partyName:v.partyName,description:v.description,paymentMethod:v.paymentMethod};
 const lines=[{accountCode:'2101',accountName:payable.value.name,debit:relief,credit:0,counterpartyType:'supplier',counterpartyId:p.id||party.record_id},{accountCode:liquid.value.code,accountName:liquid.value.name,debit:0,credit:actual},...(d?[{accountCode:SUPPLIER_DISCOUNT_CODE,accountName:SUPPLIER_DISCOUNT_NAME,debit:0,credit:discount}]:[])];
 const journal={id:'je-payment-'+v.id,entryNumber:'JE-'+v.voucherNumber,date:v.date,createdAt:now,referenceType:'payment',referenceId:v.id,treasuryAccountCode:t.accountCode,description:v.description,lines};validateJournal(journal);
 const change=(entity,row,value)=>({entity,id:row.record_id,expectedVersion:Number(row.version),value});
 return [{entity:'journalEntries',id:journal.id,expectedVersion:0,value:journal},change('parties',party,{...p,balance:round(cents(p.balance)/100+relief)}),change('treasuries',treasury,{...t,balance,currencyBalances:{...held,[v.currency]:currencyBalance},transactions:[tx,...(t.transactions||[])]}),change('accounts',liquid,{...liquid.value,balance:round(cents(liquid.value.balance)/100-actual)}),change('accounts',payable,{...payable.value,balance:round(cents(payable.value.balance)/100-relief)}),...(d?[discountAccount?change('accounts',discountAccount,{...discountAccount.value,balance:round(cents(discountAccount.value.balance)/100+discount)}):{entity:'accounts',id:'account-supplier-settlement-discount-4299',expectedVersion:0,value:{code:SUPPLIER_DISCOUNT_CODE,name:SUPPLIER_DISCOUNT_NAME,type:'revenue',balance:discount,isSystem:true,description:'خصم تسوية مستقل غير مرتبط بتكلفة صنف'}}]:[])];
}
export async function postNewSupplierPayment(client,workspace,voucher,applied){
 if(voucher.voucherNumber!=='AUTO-PAYMENT'||voucher.type!=='payment')fail('PAYMENT_ATOMIC_MARKER_REQUIRED');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(voucher.date)||!Number.isFinite(Date.parse(voucher.date+'T00:00:00Z'))||new Date(voucher.date+'T00:00:00Z').toISOString().slice(0,10)!==voucher.date)fail('PAYMENT_DATE_INVALID');
 const year=voucher.date.slice(0,4),prefix='PAY-'+year+'-';
 const s=await client.query("SELECT COALESCE(MAX(CAST(substring(value->>'voucherNumber' FROM '^PAY-[0-9]{4}-([0-9]+)$') AS bigint)),0) AS max_seq FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND value->>'voucherNumber' LIKE $2",[workspace,prefix+'%']);
 const next=Number(s.rows[0]?.max_seq||0)+1;if(!Number.isSafeInteger(next)||next<1||next>999999999)fail('PAYMENT_SERIAL_EXHAUSTED');
 const v={...voucher,voucherNumber:prefix+String(next).padStart(4,'0'),postingVersion:2};
 const rows=(await client.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND ((entity='parties' AND record_id=$2) OR (entity='treasuries' AND value->>'accountCode'=$3) OR (entity='accounts' AND value->>'code'=ANY($4::text[]))) FOR UPDATE",[workspace,v.partyId,v.treasuryAccountCode,[v.paymentMethod==='cash'?'1101':'1102','2101',SUPPLIER_DISCOUNT_CODE]])).rows;
 const one=(e,code,optional=false)=>{const r=rows.filter(x=>x.entity===e&&(!code||x.value.code===code));if(r.length!==1&&!(optional&&r.length===0))fail('PAYMENT_RECORD_NOT_UNIQUE');return r[0]};
 const changes=buildSupplierPaymentEffects({voucher:v,party:one('parties'),treasury:one('treasuries'),liquid:one('accounts',v.paymentMethod==='cash'?'1101':'1102'),payable:one('accounts','2101'),discountAccount:one('accounts',SUPPLIER_DISCOUNT_CODE,true),now:new Date().toISOString()});
 const update=await client.query("UPDATE sync_records SET value=$4,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3 AND version=1",[workspace,'vouchers',v.id,v]);if(update.rowCount!==1)fail('PAYMENT_VOUCHER_UPDATE_FAILED');
 applied.find(x=>x.entity==='vouchers'&&x.id===v.id).value=v;
 for(const c of changes){const version=c.expectedVersion+1;if(c.expectedVersion===0)await client.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,$4,$5)',[workspace,c.entity,c.id,version,c.value]);else{const res=await client.query('UPDATE sync_records SET version=$4,value=$5,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3 AND version=$6',[workspace,c.entity,c.id,version,c.value,c.expectedVersion]);if(res.rowCount!==1)fail('PAYMENT_CONCURRENT_UPDATE');}applied.push({entity:c.entity,id:c.id,version,value:JSON.parse(JSON.stringify(c.value))});}
}
