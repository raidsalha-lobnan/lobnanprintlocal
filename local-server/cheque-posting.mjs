import {InputError,validateJournal} from './sync-domain.mjs';
import {CHEQUE_ACCOUNTS,planChequeTransition} from './cheque-domain.mjs';
import {verifyVoucherTreasuryBook} from './voucher-treasury-revision.mjs';
import {applyExpenseClearing} from './expense-clearing.mjs';
import {nativeBalances,verifiedCurrencyIssueMinor} from './treasury-currency-book.compiled.mjs';
import {FX_GAIN_CODE,FX_LOSS_CODE,FX_GAIN_NAME,FX_LOSS_NAME} from './linked-receipt-fx.mjs';

const fail=(code)=>{throw new InputError(code,409);};
const cents=n=>{
 if(typeof n!=='number'||!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))||
    Math.abs(Math.round(n*100)-n*100)>1e-6)fail('CHEQUE_LEDGER_PRECISION_INVALID');
 return Math.round(n*100);
};
const cash=n=>Math.round(n)/100;
const ID=/^[a-zA-Z0-9_-]{1,180}$/;
const suspense=new Map(Object.values(CHEQUE_ACCOUNTS).map(v=>[v.code,v]));
const fxAccounts=new Map([
 [FX_GAIN_CODE,{code:FX_GAIN_CODE,name:FX_GAIN_NAME,type:'revenue'}],
 [FX_LOSS_CODE,{code:FX_LOSS_CODE,name:FX_LOSS_NAME,type:'expense'}]
]);

async function getRow(client,workspace,entity,id){
 const rows=(await client.query(
  'SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3 FOR UPDATE',
  [workspace,entity,id])).rows;
 if(rows.length!==1||!rows[0].value)fail('CHEQUE_REFERENCED_RECORD_MISSING');
 return rows[0];
}
async function upsertDerived(client,workspace,entity,id,value,applied){
 const result=await client.query(
  'SELECT version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3 FOR UPDATE',
  [workspace,entity,id]);
 const prior=result.rows[0],version=prior?Number(prior.version)+1:1;
 if(prior&&prior.value===null)fail('CHEQUE_DERIVED_TOMBSTONE');
 if(prior){
  const q=await client.query(
   'UPDATE sync_records SET version=$4,value=$5::jsonb,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3 AND version=$6',
   [workspace,entity,id,version,JSON.stringify(value),version-1]);
  if(q.rowCount!==1)fail('CHEQUE_CONCURRENT_MODIFICATION');
 }else await client.query(
  'INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4::jsonb)',
  [workspace,entity,id,JSON.stringify(value)]);
 applied.push({entity,id,version,value});
}

/** Called INSIDE an already locked workspace push transaction.
 * The public command is a SINGLE immutable "chequeActions" record; every
 * balance, ledger and cheque snapshot is derived only by this server adapter.
 * A second device cannot deposit and endorse the same cheque concurrently.
 */
export async function postChequeAction(client,workspace,action,actorId,applied){
 if(!action||!ID.test(String(action.id||''))||!ID.test(String(action.chequeId||''))||
    !action.kind||!Number.isSafeInteger(action.expectedChequeVersion))
   fail('CHEQUE_ACTION_FORMAT_INVALID');
 const created=['receive','issue','receive_transfer'].includes(action.kind);
 const query=await client.query(
  'SELECT version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3 FOR UPDATE',
  [workspace,'cheques',action.chequeId]);
 const current=query.rows[0],old=current?.value||null;
 if(Number(current?.version||0)!==action.expectedChequeVersion)
   fail('CHEQUE_VERSION_CONFLICT_RELOAD_CURRENT_CHEQUE');
 if(created&&current||!created&&!old)fail('CHEQUE_ALREADY_EXISTS_OR_NOT_FOUND');
 if(!created && old.branchId!==action.branchId)fail('CHEQUE_BRANCH_IMMUTABLE');
 // Serial numbers never reuse old (including cancelled/returned) identities.
 let serial;
 if(created){
  const direction=action.kind==='issue'?'OUT':'IN';
  const max=(await client.query(
    "SELECT COALESCE(MAX(CAST(substring(value->>'serial' FROM $2) AS bigint)),0) AS n FROM sync_records WHERE workspace=$1 AND entity='cheques'",
    [workspace,'^CHQ-'+direction+'-([0-9]{1,8})$'])).rows[0]?.n||0;
  if(Number(max)>=99999999)fail('CHEQUE_SERIAL_EXHAUSTED');
  serial='CHQ-'+direction+'-'+String(Number(max)+1).padStart(8,'0');
  const duplicates=(await client.query(
    "SELECT value FROM sync_records WHERE workspace=$1 AND entity='cheques' AND value->>'chequeNumber'=$2",
    [workspace,String(action.chequeNumber||'').trim()])).rows;
  const canonical=s=>String(s||'').trim().toLocaleLowerCase('en');
  if(duplicates.some(r=>
    canonical(r.value.bankName)===canonical(action.bankName)&&
    (action.kind==='issue'
      ?r.value.direction==='outgoing'&&r.value.bankTreasuryCode===action.bankTreasuryCode
      :r.value.direction==='incoming'&&canonical(r.value.drawerName)===canonical(action.drawerName))))
      fail('CHEQUE_DUPLICATE_BANK_DRAWER_NUMBER');
  const direct=(await client.query("SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND value->>'paymentMethod'='cheque' AND value->>'chequeNumber'=$2 AND COALESCE(value->>'status','')<>'reversed' LIMIT 1",[workspace,String(action.chequeNumber||'').trim()])).rows;
  if(direct.length)fail('CHEQUE_DIRECT_VOUCHER_ALREADY_EXISTS');

 }
 // For foreign outgoing cheques the bank must be debited at its proven
 // historical currency carrying amount, NOT the current market spot rate.
 // Validate native holdings and complete audit trail before any write.
 let bankBookAmount;
 if(old&&action.kind==='clear_outgoing'&&old.currency!=='ILS'){
  const bank=await getBank(client,workspace,old.bankTreasuryCode,old.currency);
  try{bankBookAmount=verifiedCurrencyIssueMinor(bank.value,old.currency,old.amount)/100}
  catch{fail('CHEQUE_FOREIGN_BANK_BOOK_BASELINE_REVIEW_REQUIRED')}
 }
 let clearanceJournal,clearanceMovement;
 if(action.kind==='reverse_clearance'&&old){
  const prior=old.history?.at(-1);
  if(!prior||!['clear_incoming','clear_outgoing','clear_endorsed'].includes(prior.kind))fail('CHEQUE_CLEARANCE_REVERSAL_INVALID_STATE');
  clearanceJournal=(await getRow(client,workspace,'journalEntries','je-cheque-'+prior.id)).value;
  if(prior.kind!=='clear_endorsed'){
   const treasury=await getBank(client,workspace,old.bankTreasuryCode,old.currency);
   const matches=(treasury.value.transactions||[]).filter(tx=>tx.id==='tx-cheque-'+prior.id);
   if(matches.length!==1||(treasury.value.transactions||[]).some(tx=>tx.originalTransactionId===matches[0].id))
    fail('CHEQUE_CLEARANCE_BANK_MOVEMENT_REVIEW_REQUIRED');
   clearanceMovement=matches[0];
   verifyVoucherTreasuryBook(treasury.value);
  }
 }
 let expenseEffect,expenseRow;
 const directExpense=action.kind==='receive_transfer'&&
  ['expense','employee'].includes(action.targetType);
 if(directExpense){
  expenseRow=await getRow(client,workspace,'expenses',action.expenseId);
  if(expenseRow.value._deleted||expenseRow.value.status==='reversed'||
     (expenseRow.value.currency||'ILS')!==action.currency)
   fail('CHEQUE_PAYABLE_EXPENSE_CURRENCY_OR_STATUS_INVALID');
  if(action.targetType==='employee'&&
     (!ID.test(String(action.targetId||''))||
      expenseRow.value.employeeId!==action.targetId))
   fail('CHEQUE_EMPLOYEE_REQUIRES_OWN_POSTED_EXPENSE');
  if(action.targetType==='expense'&&action.targetId!==action.expenseId)
   fail('CHEQUE_EXPENSE_REFERENCE_MISMATCH');
  expenseEffect=applyExpenseClearing(expenseRow.value,{
   id:action.id,date:action.date,nativeAmount:action.amount
  });
 }
 if(action.kind==='return_incoming'&&old?.targetExpenseId&&old.status==='endorsed'){
  expenseRow=await getRow(client,workspace,'expenses',old.targetExpenseId);
  expenseEffect=applyExpenseClearing(expenseRow.value,{
   id:action.id,date:action.date,nativeAmount:old.amount,
   reverseOf:old.lastDirectTransferId,originalBaseAmount:old.endorsementBaseAmount
  });
 }
 const plan=planChequeTransition(old,action,{
  serial,actorId,now:new Date().toISOString(),bankBookAmount,clearanceJournal,clearanceMovement,
  targetExpenseBaseAmount:expenseEffect?.baseAmount,
  targetExpenseRate:expenseRow?.value?.exchangeRate||(expenseRow?.value?.currency==='ILS'?1:undefined)
 });
 const next=plan.next;
 // Capture verifiable party identity from PostgreSQL, not user-supplied names.
 const patches=new Map();
 if(expenseEffect&&expenseRow){
  patches.set('expenses:'+expenseRow.record_id,{row:expenseRow,value:expenseEffect.value});
  plan.next.targetExpenseId=expenseRow.record_id;
 }
 for(const change of plan.partyDeltas){
  const key='parties:'+change.id;
  const row=patches.get(key)?.row||await getRow(client,workspace,'parties',change.id);
  const party=patches.get(key)?.value||row.value;
  if(action.kind==='receive_transfer'&&
     ['CUST-0001','SUPP-0001'].includes(String(party.code||'').toUpperCase()))
    fail('CHEQUE_DIRECT_CASH_PARTY_NOT_A_RECEIVABLE_OR_PAYABLE');
  if(party._deleted||party.deletedAt||party.status==='inactive'||
    !(change.type==='supplier'?['supplier','both']:['customer','both']).includes(party.type))
    fail('CHEQUE_PARTY_TYPE_OR_STATUS_INVALID');
  const before=cents(party.balance),changeMinor=cents(change.delta);
  // Advance receipts/payments have distinct financial treatment and cannot
  // be disguised as payment of an existing AR/AP debt.
  if(change.role==='source'&&before< -changeMinor)
    fail('CHEQUE_SOURCE_RECEIVABLE_INSUFFICIENT');
  if(change.role==='target'&&before> -changeMinor)
    fail('CHEQUE_TARGET_PAYABLE_INSUFFICIENT');
  if(!change.role&&change.type==='customer'&&changeMinor<0&&before< -changeMinor)
    fail('CHEQUE_CUSTOMER_RECEIVABLE_INSUFFICIENT');
  if(!change.role&&change.type==='supplier'&&changeMinor>0&&before> -changeMinor)
    fail('CHEQUE_SUPPLIER_PAYABLE_INSUFFICIENT');
  patches.set(key,{row,value:{...party,balance:cash(before+changeMinor)}});
 }
 // For future disclosures the cheque retains both the original and the
 // current holder, whether it is deposited, endorsed or bank-cleared.
 if(next.sourceType){
  const source=await getRow(client,workspace,'parties',next.sourceId);
  if(source.value._deleted||source.value.deletedAt||
     !['both',next.sourceType].includes(source.value.type))
    fail('CHEQUE_DIRECT_SOURCE_INVALID');
  next.sourceName=source.value.name;
 }
 const firstCustomer=next.sourceCustomerId&&await getRow(client,workspace,'parties',next.sourceCustomerId);
 if(firstCustomer){
  if(!['customer','both'].includes(firstCustomer.value.type))fail('CHEQUE_SOURCE_NOT_CUSTOMER');
  next.sourceCustomerName=firstCustomer.value.name;
 }
 if(next.sourceSupplierId){
  const source=await getRow(client,workspace,'parties',next.sourceSupplierId);
  if(!['supplier','both'].includes(source.value.type))fail('CHEQUE_SOURCE_NOT_SUPPLIER');
  next.sourceSupplierName=source.value.name;
 }
 const firstSupplier=next.supplierId&&await getRow(client,workspace,'parties',next.supplierId);
 if(firstSupplier){
  if(!['supplier','both'].includes(firstSupplier.value.type))fail('CHEQUE_PAYEE_NOT_SUPPLIER');
  next.supplierName=firstSupplier.value.name;
 }
 if(next.holderId){
  const type=next.holderType||'supplier';
  if(type==='customer'||type==='supplier'){
   const holder=await getRow(client,workspace,'parties',next.holderId);
   if(holder.value._deleted||holder.value.deletedAt||
      ![type,'both'].includes(holder.value.type))fail('CHEQUE_HOLDER_PARTY_INVALID');
   next.holderName=holder.value.name;
  }else if(type==='employee'){
   const employee=await getRow(client,workspace,'employees',next.holderId);
   if(employee.value.status!=='active')fail('CHEQUE_EMPLOYEE_INACTIVE');
   next.holderName=employee.value.name;
  }else if(type==='expense'){
   const expense=expenseRow?.value|| (await getRow(client,workspace,'expenses',next.holderId)).value;
   next.holderName=String(expense.invoiceNumber||expense.id)+' — '+String(expense.beneficiary||'مصروف');
  }else fail('CHEQUE_HOLDER_TYPE_INVALID');
 }
 let treasury;
 if(created&&action.kind==='issue'){
  treasury=await getBank(client,workspace,next.bankTreasuryCode,next.currency);
 }else if(action.kind==='deposit'){
  treasury=await getBank(client,workspace,action.bankTreasuryCode,next.currency);
 }
 if(plan.bankUnitsDelta!==0){
  treasury=await getBank(client,workspace,plan.bankTreasuryCode,next.currency);
  const t=treasury.value,oldBalance=cents(t.balance);
  let held;
  try{held=nativeBalances(t)}
  catch{fail('CHEQUE_BANK_NATIVE_BALANCE_REVIEW_REQUIRED')}
  const before=cents(held[next.currency]??0);
  const nativeChange=cents(plan.bankUnitsDelta);
  if(nativeChange<0&&before< -nativeChange)
   fail('CHEQUE_BANK_NATIVE_BALANCE_INSUFFICIENT');
  const newNative=cash(before+nativeChange);
  const newBalance=cash(oldBalance+cents(plan.bankDelta));
  if(plan.reversalEvidence&&newBalance<0)fail('CHEQUE_BANK_BASE_BALANCE_INSUFFICIENT');
  const tx={id:'tx-cheque-'+action.id,referenceType:'cheque',
    referenceId:next.id,chequeSerial:next.serial,chequeNumber:next.chequeNumber,
    treasuryId:treasury.record_id,treasuryName:t.name,treasuryAccountCode:t.accountCode,
    date:action.date,type:plan.bankUnitsDelta>0?'deposit':'withdrawal',
    currency:next.currency,currencySymbol:next.currency==='ILS'?'₪':next.currency,
    amount:Math.abs(plan.bankUnitsDelta),
    baseCurrency:'ILS',exchangeRate:plan.reversalEvidence?.exchangeRate??next.clearingExchangeRate??next.exchangeRate,
    baseAmount:plan.bankDelta,
    ...(next.currency!=='ILS'?{
      actualBaseAmount:Math.sign(plan.bankUnitsDelta)*(plan.reversalEvidence?.actualBaseAmount??next.clearingBaseAmount)
    }:{}),
    balanceAfter:newBalance,balanceAfterCurrency:newNative,
    ...(plan.reversalEvidence?{originalTransactionId:plan.reversalEvidence.movementId}:{}),
    description:'تسوية شيك '+next.serial+' — '+action.kind};
  const nextTreasury={...t,balance:newBalance,currencyBalances:{...held,[next.currency]:newNative},
    transactions:[tx,...(Array.isArray(t.transactions)?t.transactions:[])]};
  if(plan.reversalEvidence)verifyVoucherTreasuryBook(nextTreasury);
  patches.set('treasuries:'+treasury.record_id,{row:treasury,value:nextTreasury});
 }
 const uniqueCodes=[...new Set(plan.lines.map(l=>l.accountCode))];
 for(const code of uniqueCodes){
  const found=(await client.query(
   "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='accounts' AND value->>'code'=$2 FOR UPDATE",
   [workspace,code])).rows;
  if(found.length>1)fail('CHEQUE_DUPLICATE_GL_ACCOUNT');
  const row=found[0];
  const spec=suspense.get(code)||fxAccounts.get(code);
  if(!row&&!spec)fail('CHEQUE_REQUIRED_GL_ACCOUNT_MISSING');
  const oldAccount=row?.value,account=oldAccount||{code,name:spec.name,type:spec.type,isSystem:true,balance:0};
  if(!account||account._deleted||!['asset','liability','revenue','expense'].includes(account.type)||
     (spec&&(account.type!==spec.type||account.name!==spec.name)))
    fail('CHEQUE_SUSPENSE_ACCOUNT_CONFLICT');
  const delta=plan.lines.filter(l=>l.accountCode===code)
    .reduce((n,l)=>n+cents(['asset','expense'].includes(account.type)?l.debit-l.credit:l.credit-l.debit),0);
  const newBalance=cents(account.balance)+delta;
  if(suspense.has(code)&&newBalance<0)fail('CHEQUE_NEGATIVE_SUSPENSE_BALANCE');
  if(code==='2190'&&newBalance<0)fail('CHEQUE_EXPENSE_LEDGER_PAYABLE_INSUFFICIENT');
  const id=row?.record_id||(fxAccounts.has(code)?'account-fx-'+code:'system-cheque-account-'+code);
  patches.set('accounts:'+id,{row:{entity:'accounts',record_id:id,version:Number(row?.version||0)},
    value:{...account,balance:cash(newBalance)}});
 }
 // Write ONE immutable journal event per financial lifecycle transition.
 if(plan.affectsLedger){
  const entry={id:'je-cheque-'+action.id,entryNumber:'JE-'+next.serial+'-'+
    String(next.history.length).padStart(2,'0'),date:action.date,
    createdAt:new Date().toISOString(),referenceType:'cheque',referenceId:next.id,
    chequeActionId:action.id,chequeNumber:next.chequeNumber,
    ...(plan.reversalEvidence?{reversesJournalId:plan.reversalEvidence.journalId}:{}),
    currency:next.currency,amount:next.amount,exchangeRate:next.exchangeRate,
    baseAmount:next.baseAmount,
    ...(next.endorsementExchangeRate?{endorsementExchangeRate:next.endorsementExchangeRate}:{}),
    ...(plan.fxGain?{fxRealizedAmount:plan.fxGain}:{}),
    ...(next.clearingExchangeRate?{clearingExchangeRate:next.clearingExchangeRate}:{}),
    description:action.kind+' — '+next.serial+' — '+next.drawerName,
    lines:plan.lines.map(l=>({
      ...l,accountName:suspense.get(l.accountCode)?.name||fxAccounts.get(l.accountCode)?.name||
         (l.accountCode==='1201'?'ذمم العملاء':l.accountCode==='2101'?'ذمم الموردين':l.accountCode==='2190'?'مصروفات مستحقة':'البنك')
    }))};
  validateJournal(entry);
  await upsertDerived(client,workspace,'journalEntries',entry.id,entry,applied);
 }
 for(const [key,{row,value}] of patches){
  const [entity,id]=key.split(':');
  if(!row?.version){
    await upsertDerived(client,workspace,entity,id,value,applied);
  }else await upsertDerived(client,workspace,entity,id,value,applied);
 }
 await upsertDerived(client,workspace,'cheques',next.id,next,applied);
}
async function getBank(client,workspace,code,currency='ILS'){
 if(typeof code!=='string'||!/^CASH-\d{4,}$/.test(code)||code==='CASH-1101')
   fail('CHEQUE_BANK_TREASURY_REQUIRED');
 const rows=(await client.query(
  "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='treasuries' AND value->>'accountCode'=$2 FOR UPDATE",
  [workspace,code])).rows;
 if(rows.length!==1)fail('CHEQUE_BANK_NOT_UNIQUE');
 const row=rows[0],t=row.value;
 if(!t||t.status!=='active'||!['bank_account','bank_app'].includes(t.type)||
   t.currency&&t.currency!==currency)fail('CHEQUE_ONLY_ACTIVE_MATCHING_BANK_SUPPORTED');
 return row;
}
