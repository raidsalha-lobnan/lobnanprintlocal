import {InputError,validId,validateJournal} from './sync-domain.mjs';
import {nativeBalances} from './treasury-currency-book.compiled.mjs';
import {isInvoicePaymentEvidence} from './invoice-payment-evidence.compiled.mjs';

export const VOUCHER_TREASURY_CORRECTION='voucher_treasury_correction';
const fail=(code,status=409)=>{throw new InputError('VOUCHER_TREASURY_'+code,status);};
const minor=n=>{
 if(typeof n!=='number'||!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))||Math.abs(n*100-Math.round(n*100))>1e-5)fail('MONEY_INVALID');
 return Math.round(n*100);
};
const ledger=code=>code==='CASH-1101'?'1101':'1102';
const codeValid=code=>typeof code==='string'&&/^CASH-\d{4,}$/.test(code);
const sign=t=>t==='receipt'?1:-1;
const txnSign=t=>t.type==='deposit'?1:t.type==='withdrawal'?-1:0;
const versioned=(entity,row,value)=>({entity,id:row.record_id,expectedVersion:Number(row.version),value});
const one=(rows,predicate,reason)=>{const found=rows.filter(predicate);if(found.length!==1)fail(reason);return found[0];};
const hasSpecial=v=>isInvoicePaymentEvidence(v)||((v.relatedDocId||v.relatedDocType)&&!(v.type==='payment'&&v.relatedDocType==='purchase_settlement'&&v.relatedDocId&&v.fxLinkedPaymentVersion===1))||v.workshopOrderId||v.workshopAdvanceVersion||v.employeeId||v.employeePostingVersion||v.expensePostingVersion||v.expensePaymentOrigin||v.paymentPurpose||v.chequeNumber||v.paymentMethod==='cheque'||v.reversalCommandId||v.status==='reversed'||v._deleted;
const supportedMethod=m=>['cash','bank_transfer','e_wallet','card','pos','electronic'].includes(m);

/** Verify foreign-currency carrying values without inventing a cash transfer
 * or FX profit/loss. The correction removes the exact misclassified historical
 * movement; subsequent economic withdrawals still use the normal book policy. */
export function verifyVoucherTreasuryBook(t){
 const holdings=nativeBalances(t), currencies=new Set(Object.keys(holdings));
 for(const tx of t.transactions||[])if(tx.currency&&tx.currency!=='ILS')currencies.add(tx.currency);
 let total=minor(holdings.ILS??0);
 for(const c of currencies){
  if(c==='ILS')continue;
  const rows=(t.transactions||[]).filter(tx=>tx.currency===c), ids=new Set();
  let units=0,base=0;
  for(const tx of rows){
   if(!tx.id||ids.has(tx.id)||!['deposit','withdrawal','transfer_in','transfer_out'].includes(tx.type))fail('FX_BOOK_NOT_PROVEN');
   ids.add(tx.id);
   const s=['deposit','transfer_in'].includes(tx.type)?1:-1,b=minor(tx.baseAmount);
   if(s*b<=0||minor(tx.amount)<=0)fail('FX_BOOK_NOT_PROVEN');
   units+=s*minor(tx.amount);base+=b;
  }
  if(units!==minor(holdings[c]??0)||units<0||base<0||(!units&&base))fail('FX_BOOK_NOT_PROVEN');
  total+=base;
 }
 if(total!==minor(t.balance))fail('FX_BOOK_NOT_PROVEN');
 return holdings;
}
function assertMovement(t,v,amount,base,expectedDirection){
 if(!t||t.referenceId!==v.id||t.voucherNumber!==v.voucherNumber||
    (t.currency||'ILS')!==(v.currency||'ILS')||minor(t.amount)!==amount||
    minor(t.baseAmount)!==expectedDirection*base||txnSign(t)!==expectedDirection)
  fail('MOVEMENT_EVIDENCE_MISMATCH');
}
function correctionLine(account,amount,role,treasuryAccountCode){
 return {accountCode:account.code,accountName:account.name,debit:amount>0?amount/100:0,credit:amount<0?-amount/100:0,
  description:role,treasuryAccountCode};
}

const relatedCommandExists=(rows,id)=>rows.some(r=>(r.value.transactions||[]).some(tx=>tx.id==='tx-vtr-undo-'+id||tx.id==='tx-vtr-post-'+id));
export function proveVoucherTreasuryRoute(v,treasuryRows,journalRows){
 const id=v.id,oldCode=v.treasuryAccountCode,curr=v.currency||'ILS';
 const source=one(treasuryRows,r=>r.value.accountCode===oldCode,'SOURCE_NOT_UNIQUE');
 const direction=sign(v.type),amount=minor(v.amount),base=minor(v.type==='payment'?(v.cashBookAmount??v.baseAmount):v.baseAmount);
 const original=one(journalRows,r=>r.value.referenceType===v.type,'INITIAL_JOURNAL_NOT_UNIQUE');
 if(original.value.referenceId!==id)fail('INITIAL_JOURNAL_NOT_UNIQUE');
 validateJournal(original.value);
 const historical=Array.isArray(v.treasuryRevisionHistory)?v.treasuryRevisionHistory:[];
 if(!Array.isArray(v.treasuryRevisionHistory??[])||historical.length>100)fail('HISTORY_NOT_PROVEN');
 const journals=journalRows.filter(r=>r.value.referenceType===VOUCHER_TREASURY_CORRECTION);
 if(journalRows.length!==1+journals.length||journals.length!==historical.length)fail('JOURNAL_HISTORY_NOT_PROVEN');
 const related=treasuryRows.flatMap(row=>(row.value.transactions||[]).filter(t=>t.referenceId===id).map(tx=>({row,tx})));
 const initial=one(related,r=>r.tx.referenceType===v.type&&!r.tx.voucherTreasuryRevisionId,'INITIAL_MOVEMENT_NOT_UNIQUE');
 assertMovement(initial.tx,v,amount,base,direction);
 let current=initial;
 const consumed=new Set([initial.tx.id]);
 let priorCode=initial.row.value.accountCode;
 const initialLiquid=original.value.lines.filter(l=>['1101','1102'].includes(l.accountCode));
 if(initialLiquid.length!==1||initialLiquid[0].accountCode!==ledger(priorCode)||
    minor(initialLiquid[0].debit)-minor(initialLiquid[0].credit)!==direction*base)fail('LEDGER_NOT_PROVEN');
 for(const h of historical){
  if(!h||h.from!==priorCode||!codeValid(h.to)||h.from===h.to||!validId(h.commandId))fail('HISTORY_NOT_PROVEN');
  const rev=one(related,r=>r.tx.id==='tx-vtr-undo-'+h.commandId,'HISTORY_REVERSAL_MISSING');
  const post=one(related,r=>r.tx.id==='tx-vtr-post-'+h.commandId,'HISTORY_POST_MISSING');
  const j=one(journals,r=>r.record_id==='je-vtr-'+h.commandId,'HISTORY_JOURNAL_MISSING');
  if(rev.tx.voucherTreasuryRevisionId!==h.commandId||post.tx.voucherTreasuryRevisionId!==h.commandId||
     rev.tx.originalTransactionId!==current.tx.id||rev.row.record_id!==current.row.record_id||
     rev.tx.referenceType!==VOUCHER_TREASURY_CORRECTION||post.tx.referenceType!==v.type||
     post.row.value.accountCode!==h.to||j.value.voucherTreasuryRevisionId!==h.commandId||
     j.value.lines.length!==2)fail('HISTORY_NOT_PROVEN');
  assertMovement(rev.tx,v,amount,base,-direction);assertMovement(post.tx,v,amount,base,direction);
  validateJournal(j.value);
  const [a,b]=j.value.lines;
  if(a.accountCode!==ledger(h.from)||b.accountCode!==ledger(h.to)||
     minor(a.debit)-minor(a.credit)!==-direction*base||
     minor(b.debit)-minor(b.credit)!==direction*base)fail('HISTORY_LEDGER_NOT_PROVEN');
  consumed.add(rev.tx.id);consumed.add(post.tx.id);current=post;priorCode=h.to;
 }
 if(new Set(related.map(r=>r.tx.id)).size!==related.length||related.length!==consumed.size||priorCode!==oldCode||current.row.record_id!==source.record_id||
    current.tx.treasuryId!==source.record_id)fail('EFFECTIVE_MOVEMENT_NOT_PROVEN');
 return {original,current,historical};
}

/** Pure planner shared by receipt and disbursement routes. Only routing
 * changes are allowed: no party, amount, discount, document date or FX rate
 * changes. Source, destination, ledger and history are authoritative SQL rows. */
export function planVoucherTreasuryRevision({voucherRow,treasuryRows,journalRows,accountRows,request,actor,now,linkedDocument=null}){
 const v=voucherRow?.value,id=request.voucherId,commandId=request.commandId;
 if(!v||v.id!==id||!['receipt','payment'].includes(v.type)||hasSpecial(v)||!supportedMethod(v.paymentMethod)||
    !/^(RCT|PAY)-[0-9-]+$/.test(String(v.voucherNumber||'')))fail('SPECIAL_DOCUMENT_REQUIRES_DOMAIN_REVISION');
 // A later settlement has its own independent payment journal. Initial
 // invoice tender evidence must always be corrected in the invoice engine.
 const linkedId=v.referenceInvoiceId||v.relatedDocId;
 if(linkedId){
  const d=linkedDocument?.value,receipt=v.type==='receipt';
  if(!d||linkedDocument.record_id!==linkedId||d.id!==linkedId||
    (receipt?v.relatedDocId||v.referenceInvoiceId!==d.id||d.customerId!==v.partyId:
      v.referenceInvoiceId||v.relatedDocType!=='purchase_settlement'||(d.counterpartyId||d.supplierId)!==v.partyId)||
    (d.currency||'ILS')!==(v.currency||'ILS')||d._deleted||d.isDeleted||
    (receipt&&d.isAccountingPosted!==true)||
    minor(receipt?d.receiptVoucherTotalBase:d.paymentVoucherTotalBase)<minor(receipt?(v.receivableReliefBase??v.baseAmount):(v.payableReliefBase??v.baseAmount)))
   fail('LINKED_SETTLEMENT_EVIDENCE_REQUIRED');
 }
 if(Number(voucherRow.version)!==request.expectedVersion)fail('VERSION_CONFLICT');
 const oldCode=v.treasuryAccountCode,newCode=request.treasuryAccountCode;
 if(!codeValid(oldCode)||!codeValid(newCode)||oldCode===newCode)fail('ROUTE_INVALID',422);
 if((oldCode==='CASH-1101')!==(v.paymentMethod==='cash'))fail('SOURCE_ROUTE_NOT_PROVEN');
 const source=one(treasuryRows,r=>r.value.accountCode===oldCode,'SOURCE_NOT_UNIQUE');
 const target=one(treasuryRows,r=>r.value.accountCode===newCode,'TARGET_NOT_UNIQUE');
 if(source.record_id===target.record_id||target.value.status!=='active'||(source.value.type==='cash_box')!==(oldCode==='CASH-1101')||(target.value.type==='cash_box')!==(newCode==='CASH-1101'))fail('TARGET_INVALID');
 const curr=v.currency||'ILS';
 if(!/^[A-Z]{3}$/.test(curr)||[source,target].some(r=>r.value.type!=='cash_box'&&r.value.currency&&r.value.currency!==curr))fail('CURRENCY_MISMATCH');
 const direction=sign(v.type),amount=minor(v.amount),base=minor(v.type==='payment'?(v.cashBookAmount??v.baseAmount):v.baseAmount);
 if(amount<=0||base<=0||(curr==='ILS'&&amount!==base))fail('MONEY_INVALID');
 const {original,current,historical}=proveVoucherTreasuryRoute(v,treasuryRows,journalRows);
 if(relatedCommandExists(treasuryRows,commandId))fail('HISTORY_NOT_PROVEN');
 const sourceAccount=one(accountRows,r=>r.value.code===ledger(oldCode),'LEDGER_ACCOUNT_NOT_UNIQUE');
 const targetAccount=one(accountRows,r=>r.value.code===ledger(newCode),'LEDGER_ACCOUNT_NOT_UNIQUE');
 if([sourceAccount,targetAccount].some(r=>r.value.type!=='asset'))fail('LEDGER_ACCOUNT_INVALID');
 const method=newCode==='CASH-1101'?'cash':target.value.type==='digital_wallet'?'e_wallet':'bank_transfer';
 const date=now.slice(0,10);
 const movement=(r,isUndo)=>{
  const t=r.value,s=isUndo?-direction:direction;
  const held=verifyVoucherTreasuryBook(t),balance=(minor(t.balance)+s*base)/100;
  const native=(minor(held[curr]??0)+s*amount)/100;
  if(native<0||balance<0)fail('INSUFFICIENT_TREASURY_BALANCE');
  const tx={...current.tx,id:(isUndo?'tx-vtr-undo-':'tx-vtr-post-')+commandId,treasuryId:r.record_id,treasuryName:t.name,
   // The reversal is recorded now; the effective register retains the
   // original document date on its replacement transaction.
   date:isUndo?date:v.date,type:s>0?'deposit':'withdrawal',amount:amount/100,actualAmount:amount/100,
   currency:curr,baseAmount:s*base/100,balanceAfter:balance,balanceAfterCurrency:native,
   referenceType:isUndo?VOUCHER_TREASURY_CORRECTION:v.type,
   voucherTreasuryRevisionId:commandId,
   description:(isUndo?'تصحيح تصنيف الصندوق: عكس ':'تصحيح تصنيف الصندوق: ')+v.voucherNumber,
   paymentMethod:isUndo?v.paymentMethod:method};
  // Actual-base fields on FX payments have a signed direction as well.
  if(typeof current.tx.actualBaseAmount==='number')tx.actualBaseAmount=s*Math.abs(current.tx.actualBaseAmount);
  delete tx.originalTransactionId;
  if(isUndo)tx.originalTransactionId=current.tx.id;
  const value={...t,balance,currencyBalances:{...held,[curr]:native},transactions:[tx,...(t.transactions||[])]};
  verifyVoucherTreasuryBook(value);
  return versioned('treasuries',r,value);
 };
 const newHistory={commandId,from:oldCode,to:newCode,actor,expectedVersion:request.expectedVersion,at:now};
 const proposed={...v,treasuryAccountCode:newCode,paymentMethod:method,treasuryRevisionHistory:[...historical,newHistory]};
 const journal={id:'je-vtr-'+commandId,entryNumber:'JE-VTR-'+commandId,date,createdAt:now,referenceType:VOUCHER_TREASURY_CORRECTION,
  referenceId:id,voucherTreasuryRevisionId:commandId,description:'تصحيح الصندوق لسند '+v.voucherNumber,
  lines:[correctionLine(sourceAccount.value,-direction*base,'عكس تصنيف الصندوق الأصلي',oldCode),
   correctionLine(targetAccount.value,direction*base,'إثبات الصندوق الصحيح',newCode)]};
 validateJournal(journal);
 const changes=[versioned('vouchers',voucherRow,proposed),movement(source,true),movement(target,false),
  {entity:'journalEntries',id:journal.id,expectedVersion:0,value:journal}];
 if(sourceAccount.record_id!==targetAccount.record_id){
  changes.push(versioned('accounts',sourceAccount,{...sourceAccount.value,balance:(minor(sourceAccount.value.balance)-direction*base)/100}),
   versioned('accounts',targetAccount,{...targetAccount.value,balance:(minor(targetAccount.value.balance)+direction*base)/100}));
 }
 return changes;
}

/** Server-only trust, tied to the exact planned command, under the workspace
 * row lock. The public sync endpoint cannot pass this private service argument. */
export async function reviseVoucherTreasury(service,workspace,request,actor,access){
 if(!validId(request?.voucherId)||!/^vtr-[a-zA-Z0-9-]{1,125}$/.test(request?.commandId||'')||
  !Number.isSafeInteger(request.expectedVersion)||request.expectedVersion<1||!codeValid(request.treasuryAccountCode)||request.confirmed!==true)
  fail('REQUEST_INVALID',422);
 if(!actor||actor!==access?.profile?.id||!access.can('view')||!access.can('view_accounting')||!access.can('edit'))fail('PERMISSION_DENIED',403);
 return service.withTx(async client=>{
  await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
  await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
  const id=request.voucherId;
  const v=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND record_id=$2 FOR UPDATE",[workspace,id])).rows;
  if(v.length!==1||!v[0].value||!access.canRead('vouchers',v[0].value,id)||
    !access.can(v[0].value.type==='receipt'?'create_receipt':'create_payment'))fail('PERMISSION_DENIED',403);
  const duplicate=(await client.query('SELECT actor_id,receipt FROM sync_commands WHERE workspace=$1 AND command_id=$2',[workspace,request.commandId])).rows[0];
  if(duplicate){
   const h=duplicate.receipt?.changes?.find(c=>c.entity==='vouchers'&&c.id===id)?.value?.treasuryRevisionHistory?.at(-1);
   if(duplicate.actor_id!==actor||h?.commandId!==request.commandId||h?.to!==request.treasuryAccountCode||h?.expectedVersion!==request.expectedVersion)fail('IDEMPOTENCY_KEY_REUSED');
   return duplicate.receipt;
  }
  const oldCode=v[0].value.treasuryAccountCode;
  const treasuryRows=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='treasuries' AND value IS NOT NULL AND (value->>'accountCode'=ANY($2::text[]) OR value->'transactions' @> jsonb_build_array(jsonb_build_object('referenceId',$3::text))) FOR UPDATE",[workspace,[oldCode,request.treasuryAccountCode],id])).rows;
  const journalRows=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2 FOR UPDATE",[workspace,id])).rows;
  const accountRows=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='accounts' AND value->>'code'=ANY($2::text[]) FOR UPDATE",[workspace,[...new Set([ledger(oldCode),ledger(request.treasuryAccountCode)])]])).rows;
  if(treasuryRows.some(r=>!access.canRead('treasuries',r.value,r.record_id))||journalRows.some(r=>!access.canRead('journalEntries',r.value,r.record_id))||accountRows.some(r=>!access.canRead('accounts',r.value,r.record_id)))fail('PERMISSION_DENIED',403);
  let linkedDocument=null;
  const voucher=v[0].value,linkedId=voucher.referenceInvoiceId||voucher.relatedDocId;
  if(linkedId){
   const entity=voucher.type==='receipt'?'invoices':'purchases';
   const rows=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3 AND value IS NOT NULL FOR UPDATE",[workspace,entity,linkedId])).rows;
   if(rows.length!==1||!access.canRead(entity,rows[0].value,linkedId))fail('LINKED_SETTLEMENT_EVIDENCE_REQUIRED');
   linkedDocument=rows[0];
  }
  const changes=planVoucherTreasuryRevision({voucherRow:v[0],treasuryRows,journalRows,accountRows,request,actor,linkedDocument,now:new Date().toISOString()});
  const command={id:request.commandId,workspaceId:workspace,changes};
  return service.pushInTx(workspace,command,actor,client,null,false,null,null,null,false,false,null,null,null,null,{voucherId:id,commandId:command.id,changes});
 });
}
