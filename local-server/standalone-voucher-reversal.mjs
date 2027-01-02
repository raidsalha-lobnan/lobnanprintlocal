import {voucherMoney,linkedId} from './voucher-amendment-money.mjs';
import {loadLinkedAmendmentContext,planLinkedAmendment} from './voucher-amendment-linked.mjs';
import {InputError,validateJournal,validId} from './sync-domain.mjs';
import {proveVoucherTreasuryRoute,verifyVoucherTreasuryBook} from './voucher-treasury-revision.mjs';
import {proveAmendmentHistory} from './voucher-amendment-plan.mjs';
import {nativeBalances} from './treasury-currency-book.compiled.mjs';
import {planLinkedCustomerReceiptReversal} from './linked-receipt-reversal.mjs';
import {verifyWorkshopAdvanceReversalEvidence} from './workshop-advance-evidence.mjs';

const fail=(code,status=409)=>{throw new InputError(code,status)};
const cents=(value)=>{
 if(typeof value!=='number'||!Number.isFinite(value)||
    !Number.isSafeInteger(Math.round(value*100))||
    Math.abs(value*100-Math.round(value*100))>0.00001)
   fail('VOUCHER_REVERSAL_MONEY_INVALID');
 return Math.round(value*100);
};
const money=n=>n/100;
const versioned=(row,entity,value)=>({
 entity,id:row.record_id,expectedVersion:Number(row.version),value
});
const exact=(rows,code)=>{
 const result=rows.filter(row=>row.value?.code===code);
 if(result.length!==1)fail('VOUCHER_REVERSAL_ACCOUNT_MISSING_OR_DUPLICATE');
 return result[0];
};
export function voucherReversalCommandId(voucherId){
 const id='voucher-reversal-'+voucherId;
 if(!validId(voucherId)||!validId(id))
   fail('VOUCHER_REVERSAL_ID_INVALID',422);
 return id;
}
/** Reverse the final effective immutable post, not the original amount/date.
 * An amended voucher remains one document; the earlier compensation chain
 * is retained intact and the ordinary reversal only cancels its last post. */
function planAmendedVoucherReversal({voucherRow,journalRows,treasuryRows,partyRow,accountRows,actorId,reason,now,expectedVersion,linkedContext}){
 const v=voucherRow.value,proof=proveAmendmentHistory(v,journalRows,treasuryRows);
 const active=proof.original.value,source=proof.current,treasury=source.row.value;
 const type=v.type,partyType=v.partyType??'customer',partyCode=partyType==='supplier'?'2101':'1201';
 if(!partyRow?.value||partyRow.record_id!==v.partyId||partyRow.value.isSubCustomer||partyRow.value._deleted||partyRow.value.deletedAt||![partyType,'both'].includes(partyRow.value.type)||v.accountCode!==partyCode)
  fail('VOUCHER_REVERSAL_PARTY_NOT_PROVEN');
 if((partyRow.value.balanceReconciliations||[]).some(r=>r.id==='receipt-proven-baseline-'+v.id))fail('VOUCHER_REVERSAL_HISTORICAL_BALANCE_REVIEW');
 if(treasury.status!=='active')fail('VOUCHER_REVERSAL_TREASURY_INVALID');
 const m=voucherMoney(v),amount=m.native,discount=m.discountBase,sign=type==='receipt'?-1:1,delta=sign*m.book;
 if(amount<=0||discount<0||!Number.isSafeInteger(amount+discount))fail('VOUCHER_REVERSAL_SETTLEMENT_AMOUNT_INVALID');
 const held=verifyVoucherTreasuryBook(treasury),balance=cents(treasury.balance)+delta,native=cents(held[m.currency]??0)+sign*amount;
 if(balance<0||native<0)fail('VOUCHER_REVERSAL_TREASURY_FUNDS_REVIEW');
 if(!Number.isSafeInteger(balance)||!Number.isSafeInteger(native))fail('VOUCHER_REVERSAL_MONEY_INVALID');
 const date=new Date(now).toISOString().slice(0,10),commandId=voucherReversalCommandId(v.id);
 const journal={id:'je-voucher-reversal-'+v.id,entryNumber:'JE-REV-'+v.voucherNumber,date,createdAt:now,
  referenceType:'voucher_reversal',referenceId:v.id,reversesJournalId:active.id,
  description:'عكس سند '+v.voucherNumber+' — '+reason.trim(),lines:active.lines.map(l=>({...l,debit:l.credit,credit:l.debit,...(l.debitMinor!==undefined||l.creditMinor!==undefined?{debitMinor:l.creditMinor??cents(l.credit),creditMinor:l.debitMinor??cents(l.debit)}:{})}))};
 validateJournal(journal);
 const movement={id:'tx-voucher-reversal-'+v.id,treasuryId:source.row.record_id,treasuryName:treasury.name,date,
  type:delta>0?'deposit':'withdrawal',amount:money(amount),actualAmount:money(amount),currency:m.currency,currencySymbol:v.currencySymbol??m.currency,exchangeRate:m.rate,baseCurrency:'ILS',baseAmount:money(delta),actualBaseAmount:money(sign*m.base),
  balanceAfter:money(balance),balanceAfterCurrency:money(native),originalTransactionId:source.tx.id,
  referenceType:'voucher_reversal',referenceId:v.id,voucherNumber:v.voucherNumber,partyName:v.partyName,description:'عكس '+v.voucherNumber+' — '+reason.trim(),paymentMethod:v.paymentMethod};
 if(treasury.transactions.some(t=>t.id===movement.id||t.originalTransactionId===source.tx.id))fail('VOUCHER_REVERSAL_ALREADY_RECORDED');
 const accountKinds={'1101':'asset','1102':'asset','1201':'asset','2101':'liability','5299':'expense','4299':'income','4198':'income','5298':'expense'};
 const accountChanges=journal.lines.map(l=>{
  const row=exact(accountRows,l.accountCode),kind=accountKinds[l.accountCode];
  if(!kind||row.value.type!==kind&&!(kind==='income'&&row.value.type==='revenue'))fail('VOUCHER_REVERSAL_ACCOUNT_TYPE_MISMATCH');
  const next=cents(row.value.balance)+(['asset','expense'].includes(kind)?1:-1)*(cents(l.debit)-cents(l.credit));
  if(!Number.isSafeInteger(next))fail('VOUCHER_REVERSAL_MONEY_INVALID');
  return versioned(row,'accounts',{...row.value,balance:money(next)});
 });
 const treasuryValue={...treasury,balance:money(balance),currencyBalances:{...held,[m.currency]:money(native)},transactions:[movement,...treasury.transactions]};
 verifyVoucherTreasuryBook(treasuryValue);
 const partyBalance=cents(partyRow.value.balance)-sign*(m.relief+discount);
 if(!Number.isSafeInteger(partyBalance))fail('VOUCHER_REVERSAL_MONEY_INVALID');
 return {id:commandId,changes:[versioned(voucherRow,'vouchers',{...v,status:'reversed',reversedAt:now,reversedBy:actorId,reversalCommandId:commandId,reversalExpectedVersion:expectedVersion,reversalReason:reason.trim()}),
  {entity:'journalEntries',id:journal.id,expectedVersion:0,value:journal},versioned(partyRow,'parties',{...partyRow.value,balance:money(partyBalance)}),
  versioned(source.row,'treasuries',treasuryValue),...accountChanges,
  ...(linkedId(v)?[planLinkedAmendment(v,v,linkedContext,{cancel:true}).change]:[])]};
}

/**
 * Standalone ILS receipt or payment reversal only. Original voucher,
 * journal and treasury movement remain immutable evidence.
 * Any linked invoice, subcustomer, FX, discount, cheque, nonstandard journal
 * or unverified movement must use its own domain accounting correction.
 *
 * This pure function never issues SQL or changes input objects. The caller
 * builds the result exclusively from locked PostgreSQL authoritative rows.
 */
export function planStandaloneVoucherReversal({
 voucherRow,journalRows,treasuryRows,partyRow,accountRows,
 invoiceRow=null,linkedReceiptRows=[],linkedContext=null,
 actorId,reason,now,expectedVersion,verifiedWorkshopAdvance=false
}){
 const voucher=voucherRow?.value;
 if(!voucher||!validId(voucherRow.record_id)||voucher.id!==voucherRow.record_id||
    !['receipt','payment'].includes(voucher.type))
   fail('VOUCHER_REVERSAL_NOT_FOUND',404);
 if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1||
    Number(voucherRow.version)!==expectedVersion)
   fail('VOUCHER_REVERSAL_VERSION_CONFLICT');
 if(voucher.reversalCommandId||voucher.status==='reversed'||voucher.reversedAt)
   fail('VOUCHER_ALREADY_REVERSED');
 if(voucher.voucherRevisionHistory){
  if(voucher.paymentMethod==='cheque')fail('VOUCHER_REVERSAL_CHEQUE_LIFECYCLE_REVIEW');
  if(typeof reason!=='string'||reason.trim().length<6||reason.trim().length>500||!actorId||!Number.isFinite(Date.parse(now)))fail('VOUCHER_REVERSAL_AUDIT_REQUIRED',422);
  return planAmendedVoucherReversal({voucherRow,journalRows,treasuryRows,partyRow,accountRows,actorId,reason,now,expectedVersion,linkedContext});
 }
 if(!['ILS',undefined].includes(voucher.currency)||
    Number(voucher.exchangeRate??1)!==1 ||
    !['cash','bank_transfer','e_wallet'].includes(voucher.paymentMethod)||
    !/^CASH-\d{4,}$/.test(String(voucher.treasuryAccountCode||''))||
    (voucher.paymentMethod==='cash')!==(voucher.treasuryAccountCode==='CASH-1101')||
    voucher.relatedDocId||voucher.relatedDocType||
    ((voucher.workshopOrderId||voucher.workshopAdvanceVersion)&&
      !verifiedWorkshopAdvance)||
    voucher.subCustomerId||voucher.expensePaymentOrigin||
    voucher.fxLinkedReceiptVersion||voucher.fxLinkedPaymentVersion||
    voucher.receivableReliefBase!==undefined||voucher.payableReliefBase!==undefined||
    voucher.cashBookAmount!==undefined||voucher.fxRealizedAmount!==undefined||
    voucher.chequeNumber||voucher.paymentPurpose)
   fail('VOUCHER_REVERSAL_SPECIAL_SETTLEMENT_REVIEW_REQUIRED');
 const type=voucher.type,partyType=type==='receipt'?'customer':voucher.partyType;
 const expectedPartyAccount=partyType==='supplier'?'2101':'1201';
 if(!['customer','supplier'].includes(partyType)||
    type==='receipt'&&partyType!=='customer'||
    voucher.accountCode!==expectedPartyAccount)
   fail('VOUCHER_REVERSAL_PARTY_ACCOUNT_INVALID');
 const amount=cents(voucher.amount),base=cents(voucher.baseAmount);
 if(amount<=0||base!==amount||
    cents(Number(voucher.discountAmount??0))!==0||
    cents(Number(voucher.baseDiscountAmount??0))!==0)
   fail('VOUCHER_REVERSAL_SETTLEMENT_AMOUNT_INVALID');
 if(typeof reason!=='string'||reason.trim().length<6||reason.trim().length>500||
    typeof actorId!=='string'||!actorId||
    !Number.isFinite(Date.parse(now)))
   fail('VOUCHER_REVERSAL_AUDIT_REQUIRED',422);
 if(!/^(?:RCT|PAY)-[0-9-]+$/.test(String(voucher.voucherNumber||'')))
   fail('VOUCHER_REVERSAL_UNOFFICIAL_DOCUMENT');
 const corrected=Array.isArray(voucher.treasuryRevisionHistory)&&voucher.treasuryRevisionHistory.length>0;
 const proof=corrected?proveVoucherTreasuryRoute(voucher,treasuryRows,journalRows):null;
 if(!Array.isArray(journalRows)||!corrected&&journalRows.length!==1)
   fail('VOUCHER_REVERSAL_JOURNAL_NOT_UNIQUE');
 const journalRow=proof?.original||journalRows[0];
 const initialJournal=journalRow.value;
 const journal=proof?{...initialJournal,lines:initialJournal.lines.map(line=>['1101','1102'].includes(line.accountCode)?{...line,accountCode:voucher.paymentMethod==='cash'?'1101':'1102',accountName:accountRows.find(r=>r.value.code===(voucher.paymentMethod==='cash'?'1101':'1102'))?.value.name||line.accountName}:line)}:initialJournal;
 if(!journal||journal.referenceId!==voucher.id||journal.referenceType!==type||
    journal.id!==('je-'+type+'-'+voucher.id)||
    !Array.isArray(journal.lines)||journal.lines.length!==2||
    journalRow.record_id!==journal.id)
   fail('VOUCHER_REVERSAL_JOURNAL_EVIDENCE_MISMATCH');
 validateJournal(journal);
 const cash= voucher.paymentMethod==='cash';
 const liquidCode=cash?'1101':'1102',partyCode=expectedPartyAccount;
 const liquidLine=journal.lines.find(l=>l.accountCode===liquidCode);
 const partyLine=journal.lines.find(l=>l.accountCode===partyCode);
 const proper=type==='receipt'
   ?cents(liquidLine?.debit)===amount&&cents(liquidLine?.credit)===0&&
     cents(partyLine?.credit)===amount&&cents(partyLine?.debit)===0
   :cents(liquidLine?.credit)===amount&&cents(liquidLine?.debit)===0&&
     cents(partyLine?.debit)===amount&&cents(partyLine?.credit)===0;
 if(!liquidLine||!partyLine||!proper)
   fail('VOUCHER_REVERSAL_JOURNAL_EVIDENCE_MISMATCH');
 if(!Array.isArray(treasuryRows)||!corrected&&treasuryRows.length!==1||
    (proof?.current.row||treasuryRows[0]).value?.accountCode!==voucher.treasuryAccountCode)
   fail('VOUCHER_REVERSAL_TREASURY_NOT_UNIQUE');
 const treasuryRow=proof?.current.row||treasuryRows[0],treasury=treasuryRow.value;
 if(treasury.status!=='active'||(cash?treasury.type!=='cash_box':treasury.type==='cash_box')||
    !Array.isArray(treasury.transactions))
   fail('VOUCHER_REVERSAL_TREASURY_INVALID');
 const linked=treasury.transactions.filter(tx=>tx.referenceId===voucher.id);
 const originalTx=proof?.current.tx||(linked.length===1?linked[0]:null);
 if(!originalTx||!corrected&&originalTx.id!=='tx-'+type+'-'+voucher.id||
    originalTx.referenceType!==type||
    originalTx.type!==(type==='receipt'?'deposit':'withdrawal')||
    originalTx.currency!=='ILS'||cents(originalTx.amount)!==amount||
    cents(originalTx.baseAmount)!==(type==='receipt'?base:-base))
   fail('VOUCHER_REVERSAL_TREASURY_EVIDENCE_MISMATCH');
 const reverseId='tx-voucher-reversal-'+voucher.id;
 if(treasury.transactions.some(tx=>tx.id===reverseId||
    tx.originalTransactionId===originalTx.id))
   fail('VOUCHER_REVERSAL_ALREADY_RECORDED');
 if(!partyRow?.value||partyRow.record_id!==voucher.partyId||
    partyRow.value.isSubCustomer||
    partyRow.value._deleted||partyRow.value.deletedAt||
    ![partyType,'both'].includes(partyRow.value.type)||
    partyRow.value.name!==voucher.partyName)
   fail('VOUCHER_REVERSAL_PARTY_NOT_PROVEN');
 if((partyRow.value.balanceReconciliations||[]).some(row=>
    row.id==='receipt-proven-baseline-'+voucher.id))
   fail('VOUCHER_REVERSAL_HISTORICAL_BALANCE_REVIEW');
 const liquid=exact(accountRows,liquidCode),partyAccount=exact(accountRows,partyCode);
 if(liquid.value.type!=='asset'||partyAccount.value.type!==(partyType==='supplier'?'liability':'asset'))
   fail('VOUCHER_REVERSAL_ACCOUNT_TYPE_MISMATCH');
 const held=nativeBalances(treasury);
 const treasuryBalance=cents(treasury.balance),nativeBalance=cents(held.ILS??0);
 const partyBalance=cents(partyRow.value.balance);
 const liquidBalance=cents(liquid.value.balance),otherBalance=cents(partyAccount.value.balance);
 const sign=type==='receipt'?-1:1,treasuryDelta=sign*base;
 if(treasuryDelta<0&&(treasuryBalance+treasuryDelta<0||nativeBalance+treasuryDelta<0))
   fail('VOUCHER_REVERSAL_TREASURY_FUNDS_REVIEW');
 const date=new Date(now).toISOString().slice(0,10);
 const commandId=voucherReversalCommandId(voucher.id);
 const signedTx={id:reverseId,treasuryId:treasuryRow.record_id,
   treasuryName:treasury.name,date,
   type:treasuryDelta>0?'deposit':'withdrawal',
   amount:money(amount),actualAmount:money(amount),
   currency:'ILS',currencySymbol:'₪',exchangeRate:1,baseCurrency:'ILS',
   baseAmount:money(treasuryDelta),
   balanceAfter:money(treasuryBalance+treasuryDelta),
   balanceAfterCurrency:money(nativeBalance+treasuryDelta),
   originalTransactionId:originalTx.id,
   referenceType:'voucher_reversal',referenceId:voucher.id,
   voucherNumber:voucher.voucherNumber,partyName:voucher.partyName,
   description:'عكس '+voucher.voucherNumber+' — '+reason.trim(),
   paymentMethod:voucher.paymentMethod};
 const reversalJournal={
   id:'je-voucher-reversal-'+voucher.id,
   entryNumber:'JE-REV-'+voucher.voucherNumber,
   date,createdAt:now,referenceType:'voucher_reversal',
   referenceId:voucher.id,reversesJournalId:journal.id,
   ...(proof?{reversesTreasuryCorrections:proof.historical.map(h=>'je-vtr-'+h.commandId)}:{}),
   description:'عكس سند '+voucher.voucherNumber+' — '+reason.trim(),
   lines:journal.lines.map(line=>({...line,debit:line.credit,credit:line.debit}))
 };
 validateJournal(reversalJournal);
 // General-ledger balances store asset debits and liability credits as
 // positive values; undo only the exact verified original journal effects.
 const deltas=new Map(reversalJournal.lines.map(line=>[
   line.accountCode,cents(line.debit)-cents(line.credit)
 ]));
 const asset=(row)=>row.value.type==='asset'||row.value.type==='expense';
 const nextBalance=(row,current)=>money(current+(asset(row)?1:-1)*deltas.get(row.value.code));
 const voucherNext={...voucher,status:'reversed',reversedAt:now,
   reversedBy:actorId,reversalCommandId:commandId,
   reversalExpectedVersion:expectedVersion,reversalReason:reason.trim()};
 const invoiceEffect=voucher.referenceInvoiceId
   ?planLinkedCustomerReceiptReversal(voucher,invoiceRow,linkedReceiptRows)
   :null;
 return {id:commandId,changes:[
   ...(invoiceEffect?[invoiceEffect]:[]),
   versioned(voucherRow,'vouchers',voucherNext),
   {entity:'journalEntries',id:reversalJournal.id,
     expectedVersion:0,value:reversalJournal},
   versioned(partyRow,'parties',{
     ...partyRow.value,balance:money(partyBalance+(type==='receipt'?amount:-amount))
   }),
   versioned(treasuryRow,'treasuries',{
     ...treasury,balance:money(treasuryBalance+treasuryDelta),
     currencyBalances:{...held,ILS:money(nativeBalance+treasuryDelta)},
     transactions:[signedTx,...treasury.transactions]
   }),
   versioned(liquid,'accounts',{...liquid.value,balance:nextBalance(liquid,liquidBalance)}),
   versioned(partyAccount,'accounts',{...partyAccount.value,balance:nextBalance(partyAccount,otherBalance)})
 ]};
}

/**
 * Authenticated, online-only server reversal; no client may supply journal,
 * party, cash or account balance fields. The workspace lock, source checks,
 * immutable proof and final sync event are ONE PostgreSQL transaction.
 * A repeat of the same voucher/actor/reason/version returns the original
 * committed receipt without an additional debit, credit or treasury entry.
 */
export async function reverseStandaloneVoucher(service,workspace,request,actorId,access,
 {allowWorkshopAdvance=false}={}){
 const id=request?.voucherId,expectedVersion=request?.expectedVersion;
 const reason=request?.reason;
 if(!validId(id)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1||
    request?.confirmed!==true||typeof reason!=='string'||
    reason.trim().length<6||reason.trim().length>500)
   fail('VOUCHER_REVERSAL_REQUEST_INVALID',422);
 if(!actorId||!access?.profile?.id||access.profile.id!==actorId||
    !access?.can?.('soft_delete')||!access.can('view_accounting')||
    !access.can('edit'))
   fail('VOUCHER_REVERSAL_PERMISSION_DENIED',403);
 if(allowWorkshopAdvance&&(!access.admin||
    !access.can('view_print_orders')||
    !validId(request.workshopOrderId)))
   fail('WORKSHOP_ADVANCE_REVERSAL_PERMISSION_DENIED',403);
 const commandId=voucherReversalCommandId(id);
 return service.withTx(async client=>{
   await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
   await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
   const fetched=await client.query(
     "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND record_id=$2 FOR UPDATE",
     [workspace,id]);
   if(fetched.rows.length!==1||!fetched.rows[0].value)
     fail('VOUCHER_REVERSAL_NOT_FOUND',404);
   const voucherRow=fetched.rows[0],voucher=voucherRow.value;
   if(!access.canRead('vouchers',voucher,id))
     fail('VOUCHER_REVERSAL_PERMISSION_DENIED',403);
   const duplicate=await client.query(
     'SELECT actor_id,receipt FROM sync_commands WHERE workspace=$1 AND command_id=$2',
     [workspace,commandId]);
   if(duplicate.rows.length){
     const row=duplicate.rows[0];
     const approved=row.receipt?.changes?.find(c=>
       c.entity==='vouchers'&&c.id===id)?.value;
     if(row.actor_id!==actorId||approved?.reversalCommandId!==commandId||
       approved.reversalExpectedVersion!==expectedVersion||
       approved.reversalReason!==reason.trim())
       fail('VOUCHER_REVERSAL_RETRY_ID_OR_OWNER_MISMATCH');
     return row.receipt;
   }
   if(Number(voucherRow.version)!==expectedVersion)
     fail('VOUCHER_REVERSAL_VERSION_CONFLICT');
   const journalRows=(await client.query(
     "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2 AND value IS NOT NULL",
     [workspace,id])).rows;
   const treasuryRows=(await client.query(
     "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='treasuries' AND value IS NOT NULL AND (value->>'accountCode'=$2 OR ($4::boolean AND value->'transactions' @> jsonb_build_array(jsonb_build_object('referenceId',$3::text)))) FOR UPDATE",
     [workspace,voucher.treasuryAccountCode,id,!!(voucher.treasuryRevisionHistory?.length||voucher.voucherRevisionHistory?.length)])).rows;
   const partyRows=(await client.query(
     "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2 FOR UPDATE",
     [workspace,voucher.partyId])).rows;
   const counterparty=voucher.type==='receipt'||voucher.partyType==='customer'
      ?'1201':'2101';
   const liquid=voucher.paymentMethod==='cash'?'1101':'1102';
   const accountRows=(await client.query(
     "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='accounts' AND value->>'code'=ANY($2::text[]) FOR UPDATE",
     [workspace,voucher.voucherRevisionHistory?['1101','1102','1201','2101','5299','4299','4198','5298']:[liquid,counterparty]])).rows;
   // A permitted voucher action must not cross a branch boundary into a
   // hidden customer, treasury or GL card. Fail before planning/writing.
   for(const [entity,rows] of [
     ['parties',partyRows],['treasuries',treasuryRows],['accounts',accountRows],['journalEntries',journalRows]
   ]){
     if(rows.some(row=>!access.canRead(entity,row.value,row.record_id)))
       fail('VOUCHER_REVERSAL_LINKED_RECORD_PERMISSION_DENIED',403);
   }
   let invoiceRow=null,linkedReceiptRows=[];
   const linkedContext=voucher.voucherRevisionHistory?await loadLinkedAmendmentContext(client,workspace,voucher,access):null;
   if(voucher.referenceInvoiceId&&!linkedContext){
     if(voucher.type!=='receipt')
       fail('LINKED_RECEIPT_REVERSAL_SPECIAL_SETTLEMENT_REVIEW');
     const invoiceRows=(await client.query(
       "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND record_id=$2 FOR UPDATE",
       [workspace,voucher.referenceInvoiceId])).rows;
     if(invoiceRows.length!==1||!invoiceRows[0].value)
       fail('LINKED_RECEIPT_REVERSAL_INVOICE_NOT_FOUND');
     invoiceRow=invoiceRows[0];
     if(!access.canRead('invoices',invoiceRow.value,invoiceRow.record_id))
       fail('LINKED_RECEIPT_REVERSAL_PERMISSION_DENIED',403);
     linkedReceiptRows=(await client.query(
       "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND value->>'referenceInvoiceId'=$2 AND value IS NOT NULL",
       [workspace,voucher.referenceInvoiceId])).rows;
     // Do not reverse a receipt across later invoice corrections or returns.
     const conflicting=await client.query(
       "SELECT entity,record_id FROM sync_records WHERE workspace=$1 AND value IS NOT NULL AND ((entity='journalEntries' AND value->>'referenceId'=$2 AND value->>'referenceType'='invoice_correction') OR (entity='salesReturns' AND (value->>'invoiceId'=$2 OR value->>'sourceInvoiceId'=$2 OR value->>'originalInvoiceId'=$2))) LIMIT 1",
       [workspace,voucher.referenceInvoiceId]);
     if(conflicting.rows.length)fail('LINKED_RECEIPT_REVERSAL_INVOICE_CORRECTION_REVIEW');
     const sale=(await client.query(
       "SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2 AND value->>'referenceType'='pos_invoice'",
       [workspace,voucher.referenceInvoiceId])).rows;
     if(sale.length!==1)
       fail('LINKED_RECEIPT_REVERSAL_SALE_JOURNAL_UNPROVEN');
   }
   let verifiedWorkshopAdvance=false;
   if(allowWorkshopAdvance){
     if(voucher.workshopOrderId!==request.workshopOrderId||
        voucher.workshopAdvanceVersion!==1)
       fail('WORKSHOP_ADVANCE_REVERSAL_ORDER_MISMATCH',409);
     const original=(await client.query(
       "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='printOrders' AND record_id=$2 FOR UPDATE",
       [workspace,voucher.workshopOrderId])).rows;
     if(original.length!==1||!original[0].value||
        !access.canRead('printOrders',original[0].value,original[0].record_id))
       fail('WORKSHOP_ADVANCE_REVERSAL_ORDER_NOT_AUTHORIZED',403);
     verifiedWorkshopAdvance=verifyWorkshopAdvanceReversalEvidence(
       voucher,original[0],invoiceRow);
   }
   const plan=planStandaloneVoucherReversal({
     voucherRow,journalRows,treasuryRows,
     invoiceRow,linkedReceiptRows,linkedContext,
     partyRow:partyRows.length===1?partyRows[0]:null,
     accountRows,actorId,reason,now:new Date().toISOString(),
     expectedVersion,verifiedWorkshopAdvance
   });
   const command={id:plan.id,workspaceId:workspace,changes:plan.changes};
   const receipt=await service.pushInTx(workspace,command,actorId,client,
     null,false,null,null,null,false,false,null,id,
     voucher.referenceInvoiceId||null,null,null,null,
     voucher.voucherRevisionHistory?{voucherId:id,commandId:command.id,changes:command.changes}:null);
   const acknowledged=receipt.changes?.find(c=>
     c.entity==='vouchers'&&c.id===id)?.value;
   if(receipt.commandId!==commandId||
      acknowledged?.reversalCommandId!==commandId||
      acknowledged?.status!=='reversed')
     fail('VOUCHER_REVERSAL_POSTGRES_RECEIPT_MISSING');
   return receipt;
 });
}

