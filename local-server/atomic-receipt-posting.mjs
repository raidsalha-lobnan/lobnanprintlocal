import {linkedSettlementJournals} from './voucher-amendment-linked.mjs';
import {isValidVoucherDate} from './settlement-date.mjs';
import {allocateVoucherNumber} from './voucher-numbering.mjs';
import {linkedReceiptAllocation} from './linked-receipt-fx.mjs';
import {nativeBalances} from './treasury-currency-book.compiled.mjs';
import {InputError} from './sync-domain.mjs';
import {proveCustomerBalanceBeforeReceipt} from './verified-receipt-balance.mjs';
import {verifyWorkshopAdvanceEvidence} from './workshop-advance-evidence.mjs';

const round=(n)=>Math.round(n*100)/100;
function cents(value,field){
 const n=Number(value);
 if(!Number.isFinite(n)||n<=0||!Number.isSafeInteger(Math.round(n*100))||
    Math.abs(n*100-Math.round(n*100))>0.00001)
  throw new InputError('INVALID_RECEIPT_'+field,422);
 return Math.round(n*100);
}
const DISCOUNT_ACCOUNT_CODE='5299';
const DISCOUNT_ACCOUNT_NAME='خصومات مسموح بها للعملاء';
function discountCents(value){
 const n=Number(value??0);
 if(!Number.isFinite(n)||n<0||!Number.isSafeInteger(Math.round(n*100))||
  Math.abs(n*100-Math.round(n*100))>0.00001)
  throw new InputError('RECEIPT_DISCOUNT_INVALID',422);
 return Math.round(n*100);
}
const bankMethods=new Set(['bank_transfer','e_wallet','cheque','card','pos','electronic']);
const safeArray=value=>Array.isArray(value)?value:[];
const plus=(a,b)=>round(Number(a||0)+b);
const normalizedName=v=>String(v||'').normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g,'').replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/\s+/g,' ').trim().toLocaleLowerCase('ar');
const validSub=(r,parent)=>r?.value&&!r.value._deleted&&!r.value.deletedAt&&r.value.status!=='inactive'&&r.value.isSubCustomer===true&&['customer','both'].includes(r.value.type)&&(r.value.parentPartyId||r.value.parentCustomerId)===parent;

/**
 * A receipt is an indivisible PostgreSQL transaction: voucher, balanced
 * journal, party receivable, targeted treasury movement and both GL cards.
 * This function runs after the new voucher INSERT, inside SyncService's
 * workspace-locked transaction and before its sync event is committed.
 * Old clients must not post the journal or treasury delta a second time.
 */
export async function postNewCustomerReceipt(client,workspace,voucher,applied){
 if(!voucher||voucher.type!=='receipt')return;
 if(voucher.paymentMethod==='cheque'&&typeof voucher.chequeNumber==='string'&&voucher.chequeNumber.trim()){
  const conflicts=(await client.query("SELECT record_id FROM sync_records WHERE workspace=$1 AND value IS NOT NULL AND value->>'chequeNumber'=$2 AND (entity='cheques' OR (entity='vouchers' AND record_id<>$3 AND value->>'paymentMethod'='cheque' AND COALESCE(value->>'status','')<>'reversed')) LIMIT 1",[workspace,voucher.chequeNumber.trim(),voucher.id])).rows;
  if(conflicts.length)throw new InputError('CHEQUE_ALREADY_ACCOUNTED',409);
 }

 if(voucher.receivableReliefBase!==undefined||voucher.fxRealizedAmount!==undefined)throw new InputError('RECEIPT_SERVER_FIELDS_FORBIDDEN',422);
 const amountMinor=cents(voucher.amount,'AMOUNT');
 const baseMinor=cents(voucher.baseAmount,'BASE_AMOUNT');
 const rate=Number(voucher.exchangeRate??1);
 if(!/^[A-Z]{3}$/.test(voucher.currency||'ILS')||(voucher.currency||'ILS')==='ILS'&&rate!==1)throw new InputError('RECEIPT_CURRENCY_CONVERSION_MISMATCH',422);
 const discountMinor=discountCents(voucher.discountAmount);
 const baseDiscountMinor=discountCents(voucher.baseDiscountAmount);
 if(!Number.isFinite(rate)||rate<=0||
    Math.round(discountMinor*rate)!==baseDiscountMinor)
  throw new InputError('RECEIPT_DISCOUNT_CURRENCY_CONVERSION_MISMATCH',422);
 if(baseMinor+baseDiscountMinor>Number.MAX_SAFE_INTEGER)
  throw new InputError('RECEIPT_SETTLEMENT_OVERFLOW',422);
 if(discountMinor>0&&voucher.referenceInvoiceId)
  throw new InputError('RECEIPT_INVOICE_LINKED_DISCOUNT_USE_INVOICE_SETTLEMENT',422);
 if(!Number.isFinite(rate)||rate<=0||Math.round(amountMinor*rate)!==baseMinor)
   throw new InputError('RECEIPT_CURRENCY_CONVERSION_MISMATCH',422);
 if(!voucher.id||!voucher.partyId||!voucher.partyName||voucher.partyType==='supplier'||
    voucher.partyType==='employee'||voucher.accountCode!=='1201'||
    voucher.relatedDocId||voucher.relatedDocType)
   throw new InputError('RECEIPT_ONLY_CUSTOMER_ON_ACCOUNT_USE_SETTLEMENT_FOR_INVOICE',422);
 // A tagged standalone workshop advance must prove the exact saved workshop
 // customer, original job identity and absence of legacy financial effects.
 // This is a strict opt-in validation ONLY; ordinary receipts are unchanged.
 const workshopTagged=voucher.workshopOrderId!==undefined||
   voucher.workshopAdvanceVersion!==undefined;
 if(workshopTagged){
  const jobRows=await client.query(
   "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='printOrders' AND record_id=$2 FOR UPDATE",
   [workspace,voucher.workshopOrderId]);
  verifyWorkshopAdvanceEvidence(voucher,jobRows.rows.length===1?jobRows.rows[0]:null);
  // Until the original advance-to-invoice settlement/reversal contract exists,
  // accept at most one tagged advance per workshop order. Historical vouchers,
  // including reversed ones, require explicit review, never an inferred refund.
  const prior=await client.query(
   "SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND record_id<>$3 AND value->>'workshopOrderId'=$2 AND value IS NOT NULL LIMIT 1",
   [workspace,voucher.workshopOrderId,voucher.id]);
  if(prior.rows.length)throw new InputError('WORKSHOP_ADVANCE_ALREADY_RECORDED_REVIEW_REQUIRED',409);
 }
 const code=String(voucher.treasuryAccountCode||'');
 const cash=code==='CASH-1101';
 if(!/^CASH-\d{4,}$/.test(code)||
   (cash&&voucher.paymentMethod!=='cash')||
   (!cash&&!bankMethods.has(voucher.paymentMethod)))
   throw new InputError('RECEIPT_TREASURY_METHOD_MISMATCH',422);
 // The workspace row is already locked by SyncService.pushInTx.
 // Allocate the RCT number here, not from an expensive full browser bootstrap.
 // AUTO-RECEIPT is deliberately invalid on older servers (safe rollback).
 if(voucher.voucherNumber==='AUTO-RECEIPT'){
  if(!isValidVoucherDate(voucher.date))
   throw new InputError('RECEIPT_DATE_OR_SERIAL_INVALID',422);
  voucher={...voucher,voucherNumber:await allocateVoucherNumber(client,workspace,'RCT')};
  const update=await client.query(
   "UPDATE sync_records SET value=$4,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3 AND version=1",
   [workspace,'vouchers',voucher.id,voucher]);
  if(update.rowCount!==1)throw new InputError('RECEIPT_ATOMIC_SERIAL_UPDATE_FAILED',409);
  const record=applied.find(x=>x.entity==='vouchers'&&x.id===voucher.id);
  if(!record)throw new InputError('RECEIPT_APPLIED_RECORD_MISSING',409);
  record.value=voucher;
 }
 if(!isValidVoucherDate(voucher.date)||
  !/^RCT-(?:\d{8}|\d{4}-\d{4,})$/.test(String(voucher.voucherNumber||'')))
   throw new InputError('RECEIPT_DATE_OR_SERIAL_INVALID',422);
 const duplicate=await client.query(
  "SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND record_id<>$2 AND value->>'voucherNumber'=$3 LIMIT 1",
  [workspace,voucher.id,voucher.voucherNumber]);
 if(duplicate.rows.length)throw new InputError('DUPLICATE_RECEIPT_NUMBER',409);
 const existed=await client.query(
  "SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND (value->>'referenceId'=$2 OR value->>'entryNumber'=$3) LIMIT 1",
  [workspace,voucher.id,'JE-'+voucher.voucherNumber]);
 if(existed.rows.length)throw new InputError('DUPLICATE_RECEIPT_LEDGER',409);
 const rows=await Promise.all([
  client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2 FOR UPDATE",[workspace,voucher.partyId]),
  client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='treasuries' AND value->>'accountCode'=$2 FOR UPDATE",[workspace,code]),
  client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='accounts' AND value->>'code'=$2 FOR UPDATE",[workspace,cash?'1101':'1102']),
  client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='accounts' AND value->>'code'='1201' FOR UPDATE",[workspace])
 ]);
 if(rows.some(x=>x.rows.length!==1))throw new InputError('RECEIPT_LINKED_RECORD_NOT_UNIQUE',409);
 const [parent,treasury,liquid,receivable]=rows.map(x=>x.rows[0]);
 if(!['customer','both'].includes(parent.value.type)||parent.value.isSubCustomer||parent.value._deleted||parent.value.deletedAt||parent.value.name!==voucher.partyName)throw new InputError('RECEIPT_CUSTOMER_NOT_AUTHORIZED',409);
 let party=parent;
 const name=normalizedName(voucher.subCustomerName);
 if(voucher.subCustomerId||name){
  const children=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND (value->>'parentPartyId'=$2 OR value->>'parentCustomerId'=$2) FOR UPDATE",[workspace,parent.record_id])).rows;
  const matches=children.filter(r=>validSub(r,parent.record_id)&&(voucher.subCustomerId?r.record_id===voucher.subCustomerId&&(!name||normalizedName(r.value.name)===name):normalizedName(r.value.name)===name));
  if(matches.length!==1)throw new InputError('RECEIPT_SUBCUSTOMER_NOT_AUTHORIZED',409);
  party=matches[0];
  voucher={...voucher,subCustomerId:party.record_id,subCustomerName:party.value.name};
  const updated=await client.query("UPDATE sync_records SET value=$4,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3 AND version=1",[workspace,'vouchers',voucher.id,voucher]);
  if(updated.rowCount!==1)throw new InputError('RECEIPT_SUBCUSTOMER_UPDATE_FAILED',409);
  const appliedVoucher=applied.find(x=>x.entity==='vouchers'&&x.id===voucher.id);if(!appliedVoucher)throw new InputError('RECEIPT_APPLIED_RECORD_MISSING',409);appliedVoucher.value=voucher;
 }else if(parent.value.code==='CUST-0001')throw new InputError('RECEIPT_SUBCUSTOMER_REQUIRED',409);
 let discountAccount=null;
 if(baseDiscountMinor>0){
  const accounts=await client.query(
   "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='accounts' AND value->>'code'=$2 FOR UPDATE",
   [workspace,DISCOUNT_ACCOUNT_CODE]);
  if(accounts.rows.length>1)throw new InputError('RECEIPT_DISCOUNT_ACCOUNT_NOT_UNIQUE',409);
  discountAccount=accounts.rows[0]||null;
  if(discountAccount&&(
    discountAccount.value.type!=='expense'||
    discountAccount.value.name!==DISCOUNT_ACCOUNT_NAME||
    discountAccount.value.code!==DISCOUNT_ACCOUNT_CODE))
   throw new InputError('RECEIPT_DISCOUNT_ACCOUNT_CONFLICT',409);
 }
 let linkedInvoice=null,allocation=null,fxAccount=null;
 if(voucher.referenceInvoiceId){
  const linked=await client.query(
   "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND record_id=$2 FOR UPDATE",
   [workspace,voucher.referenceInvoiceId]);
  if(linked.rows.length!==1)throw new InputError('RECEIPT_LINKED_INVOICE_NOT_FOUND',409);
  linkedInvoice=linked.rows[0];
  const inv=linkedInvoice.value;
  const total=Number(inv.totalAmount),paid=Number(inv.paidAmount||0);
  const remaining=Number(inv.remainingAmount??round(total-paid));

  if(!Number.isFinite(total)||!Number.isFinite(paid)||!Number.isFinite(remaining)||
     inv.customerId!==voucher.partyId||(inv.subCustomerId||'')!==(voucher.subCustomerId||'')||String(inv.currency||'ILS')!==String(voucher.currency||'ILS')||
     Math.abs(round(total-paid)-remaining)>0.01||
     amountMinor/100>remaining+0.005||remaining<=0)
   throw new InputError('RECEIPT_LINKED_INVOICE_AMOUNT_OR_PARTY_MISMATCH',409);
  if((inv.currency||'ILS')!=='ILS'){
   if(voucher.fxLinkedReceiptVersion!==1&&Number(inv.exchangeRate||1)!==rate)throw new InputError('RECEIPT_LINKED_FX_ALLOCATION_REQUIRED',409);
   allocation=linkedReceiptAllocation(inv,amountMinor,baseMinor);
   if(allocation.fx&&voucher.fxLinkedReceiptVersion!==1)throw new InputError('RECEIPT_LINKED_FX_ALLOCATION_REQUIRED',409);
   // Prove the outstanding historical AR from original and linked receipt journals.
   const prior=(await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND record_id<>$3 AND value->>'referenceInvoiceId'=$2 AND value IS NOT NULL",[workspace,inv.id,voucher.id])).rows.map(r=>r.value);
   if(prior.some(v=>v.type!=='receipt'||v.relatedDocType||v.partyId!==inv.customerId))throw new InputError('RECEIPT_LINKED_FX_BASELINE_REVIEW_REQUIRED',409);
   const refs=[inv.id,...prior.map(v=>v.id)];
   const js=(await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=ANY($2::text[])",[workspace,refs])).rows.map(r=>r.value);
   const baseJ=js.filter(j=>j.referenceId===inv.id&&['pos_invoice','invoice_correction'].includes(j.referenceType));
   const linkedJ=linkedSettlementJournals(prior,js,'1201',1,inv.customerId);
   if(baseJ.filter(j=>j.referenceType==='pos_invoice').length!==1)throw new InputError('RECEIPT_LINKED_FX_BASELINE_REVIEW_REQUIRED',409);
   let ar=0;
   for(const j of [...baseJ,...linkedJ]){
    const ls=j.lines||[];
    if(!ls.length||ls.some(l=>!Number.isFinite(l.debit)||!Number.isFinite(l.credit))||Math.round(ls.reduce((n,l)=>n+l.debit-l.credit,0)*100)!==0)throw new InputError('RECEIPT_LINKED_FX_BASELINE_REVIEW_REQUIRED',409);
    ar+=Math.round(ls.filter(l=>l.accountCode==='1201').reduce((n,l)=>n+l.debit-l.credit,0)*100);
   }
   if(ar!==allocation.baseRemaining)throw new InputError('RECEIPT_LINKED_FX_BASELINE_REVIEW_REQUIRED',409);
   if(allocation.fx){
    const fx=allocation.fx;
    const found=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='accounts' AND value->>'code'=$2 FOR UPDATE",[workspace,fx.code])).rows;
    if(found.length>1||found.some(r=>r.value.type!==fx.type||r.value.name!==fx.name||r.value._deleted))throw new InputError('FX_LEDGER_ACCOUNT_CONFLICT',409);
    fxAccount=found[0]||null;
   }
   voucher={...voucher,receivableReliefBase:allocation.relief/100,fxRealizedAmount:(baseMinor-allocation.relief)/100};
   const r=await client.query("UPDATE sync_records SET value=$4,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3 AND version=1",[workspace,'vouchers',voucher.id,voucher]);
   if(r.rowCount!==1)throw new InputError('RECEIPT_FX_VOUCHER_UPDATE_FAILED',409);
   applied.find(x=>x.entity==='vouchers'&&x.id===voucher.id).value=voucher;
  }
 }
 if(treasury.value.status!=='active'||
   (cash&&treasury.value.type!=='cash_box')||
   (!cash&&treasury.value.type==='cash_box')||
   liquid.value.type!=='asset'||receivable.value.type!=='asset')
   throw new InputError('RECEIPT_TARGET_ACCOUNT_INVALID',409);
 const oldBalance=Number(treasury.value.balance);
 const cachedPartyBalance=Number(party.value.balance);
 const provenPartyBalance=party===parent?await proveCustomerBalanceBeforeReceipt(client,workspace,party,voucher.id):null;
 const partyBalance=provenPartyBalance===null?cachedPartyBalance:provenPartyBalance;
 if(!Number.isFinite(oldBalance)||!Number.isFinite(partyBalance))
  throw new InputError('RECEIPT_BALANCE_BASELINE_INVALID',422);
 const currency=String(voucher.currency||'ILS');
 const held=nativeBalances(treasury.value);
 if(!cash&&treasury.value.currency&&treasury.value.currency!==currency)throw new InputError('RECEIPT_TREASURY_CURRENCY_MISMATCH',409);
 const local=Number(held[currency]??0);
 if(!Number.isFinite(local))throw new InputError('RECEIPT_CURRENCY_BALANCE_INVALID',422);
 const amount=amountMinor/100,base=baseMinor/100;
 const baseDiscount=baseDiscountMinor/100;
 const receiptRelief=allocation?allocation.relief/100:base;
 const receivableRelief=round(receiptRelief+baseDiscount);
 const balance=plus(oldBalance,base),currencyBalance=plus(local,amount);
 const tx={id:'tx-receipt-'+voucher.id,treasuryId:treasury.record_id,
  treasuryName:treasury.value.name,date:voucher.date,type:'deposit',amount,
  actualAmount:amount,currency,currencySymbol:voucher.currencySymbol||'₪',
  exchangeRate:rate,baseCurrency:'ILS',baseAmount:base,
  balanceAfter:balance,balanceAfterCurrency:currencyBalance,
  referenceType:'receipt',referenceId:voucher.id,
  voucherNumber:voucher.voucherNumber,partyName:voucher.partyName,
  ...(voucher.subCustomerId?{subCustomerId:voucher.subCustomerId,subCustomerName:voucher.subCustomerName}:{}),
  description:'سند قبض '+voucher.voucherNumber+' من '+voucher.partyName,
  paymentMethod:voucher.paymentMethod};
 const existingTx=safeArray(treasury.value.transactions);
 if(existingTx.some(x=>x.referenceId===voucher.id||x.id===tx.id))
  throw new InputError('DUPLICATE_RECEIPT_TREASURY_TRANSACTION',409);
 const now=new Date().toISOString();
 const journalId='je-receipt-'+voucher.id;
 const ledgerCode=cash?'1101':'1102';
 const journal={id:journalId,entryNumber:'JE-'+voucher.voucherNumber,
  date:voucher.date,createdAt:now,referenceType:'receipt',
  referenceId:voucher.id,
  description:'سند قبض '+voucher.voucherNumber+' من '+voucher.partyName,
  treasuryAccountCode:code,...(allocation?{fxRealizedAmount:voucher.fxRealizedAmount,receivableReliefBase:receiptRelief}:{}),lines:[
   {accountCode:ledgerCode,accountName:liquid.value.name,debit:base,credit:0,
    description:'إيداع في '+code+' بموجب '+voucher.voucherNumber},
   ...(baseDiscountMinor>0?[{accountCode:DISCOUNT_ACCOUNT_CODE,
    accountName:DISCOUNT_ACCOUNT_NAME,debit:baseDiscount,credit:0,
    description:'خصم تسوية ممنوح للعميل بموجب '+voucher.voucherNumber}]:[]),
   ...(allocation?.fx?[{accountCode:allocation.fx.code,accountName:allocation.fx.name,debit:allocation.fx.debit,credit:allocation.fx.credit}]:[]),
   {accountCode:'1201',accountName:receivable.value.name,debit:0,credit:receivableRelief,
    counterpartyType:'customer',counterpartyId:parent.record_id,...(voucher.subCustomerId?{subCustomerId:voucher.subCustomerId,subCustomerName:voucher.subCustomerName}:{}),
    description:'تسديد من '+voucher.partyName+' بموجب '+voucher.voucherNumber}
  ]};
 const updates=[
  ...(linkedInvoice?[{
   entity:'invoices',row:linkedInvoice,
   value:{...linkedInvoice.value,
    paidAmount:plus(linkedInvoice.value.paidAmount||0,amount),
    basePaidAmount:plus(linkedInvoice.value.basePaidAmount||0,receiptRelief),
    receiptVoucherTotalBase:plus(linkedInvoice.value.receiptVoucherTotalBase||0,receiptRelief),
    remainingAmount:plus(linkedInvoice.value.remainingAmount,-amount),
    baseRemainingAmount:plus(linkedInvoice.value.baseRemainingAmount??linkedInvoice.value.baseTotalAmount??linkedInvoice.value.totalAmount,-receiptRelief),
    status:plus(linkedInvoice.value.remainingAmount,-amount)<=0.005?'paid':'partial'}
  }]:[]),
  {entity:'treasuries',row:treasury,value:{...treasury.value,balance,
    currencyBalances:{...held,[currency]:currencyBalance},
    transactions:[tx,...existingTx]}},
  {entity:'parties',row:party,value:{
   ...party.value,balance:plus(partyBalance,-receivableRelief),
   ...(provenPartyBalance!==null&&Math.abs(cachedPartyBalance-provenPartyBalance)>0.005?{
    balanceReconciliations:[...(Array.isArray(party.value.balanceReconciliations)?
     party.value.balanceReconciliations:[]),{
      id:'receipt-proven-baseline-'+voucher.id,
      at:now,reason:'VERIFIED_INVOICES_AND_PRIOR_RECEIPTS',
      previousBalance:cachedPartyBalance,provenBalance:provenPartyBalance,
      postedToGeneralLedger:false,originalDocumentsUnchanged:true
    }]
   }:{})
  }},
  {entity:'accounts',row:liquid,value:{...liquid.value,balance:plus(liquid.value.balance,base)}},
  {entity:'accounts',row:receivable,value:{...receivable.value,balance:plus(receivable.value.balance,-receivableRelief)}},
  ...(fxAccount?[{entity:'accounts',row:fxAccount,value:{...fxAccount.value,balance:plus(fxAccount.value.balance,Math.abs(voucher.fxRealizedAmount))}}]:[]),
  ...(discountAccount?[{entity:'accounts',row:discountAccount,value:{
   ...discountAccount.value,balance:plus(discountAccount.value.balance,baseDiscount)
  }}]:[])
 ];
 if(allocation?.fx&&!fxAccount){
  const fx=allocation.fx,id='account-fx-'+fx.code,value={code:fx.code,name:fx.name,type:fx.type,balance:Math.abs(voucher.fxRealizedAmount),isSystem:true};
  await client.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[workspace,'accounts',id,value]);
  applied.push({entity:'accounts',id,version:1,value});
 }
 if(baseDiscountMinor>0&&!discountAccount){
  const id='account-receipt-discount-'+DISCOUNT_ACCOUNT_CODE;
  const value={code:DISCOUNT_ACCOUNT_CODE,name:DISCOUNT_ACCOUNT_NAME,
   type:'expense',balance:baseDiscount,isSystem:true,
   description:'خصومات تسوية العملاء المثبتة بسندات القبض'};
  await client.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',
   [workspace,'accounts',id,value]);
  applied.push({entity:'accounts',id,version:1,value});
 }
 await client.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',
 [workspace,'journalEntries',journalId,journal]);
 applied.push({entity:'journalEntries',id:journalId,version:1,value:journal});
 if(party!==parent)applied.push({entity:'parties',id:parent.record_id,version:Number(parent.version),value:parent.value});
 for(const change of updates){
  const nextVersion=Number(change.row.version)+1;
  await client.query('UPDATE sync_records SET version=$4,value=$5,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3',
   [workspace,change.entity,change.row.record_id,nextVersion,change.value]);
  applied.push({entity:change.entity,id:change.row.record_id,version:nextVersion,value:change.value});
 }
}
