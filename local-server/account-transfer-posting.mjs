import {buildExpensePosting,expenseCommandId} from './expense-posting-builder.compiled.mjs';
import {applyExpenseClearing} from './expense-clearing.mjs';
import {createHash} from 'node:crypto';
import {InputError,validId} from './sync-domain.mjs';
import {buildAccountTransferPlan,TRANSFER_ACCOUNTS,TRANSFER_DISCOUNT_ACCOUNTS} from './account-transfer-plan.mjs';

const fail=(code,status=422)=>{throw new InputError(code,status);};
const money=n=>{
 if(typeof n!=='number'||!Number.isFinite(n)||Math.abs(n)>=1e12||
  Math.abs(n*100-Math.round(n*100))>0.00001)fail('ACCOUNT_TRANSFER_INVALID_BALANCE',409);
 return Math.round(n*100)/100;
};
const clean=(v,max)=>{if(typeof v!=='string'||v.length>max)fail('ACCOUNT_TRANSFER_INVALID_TEXT');return v.trim();};
const partyInput=p=>{
 if(!p||!Object.hasOwn(TRANSFER_ACCOUNTS,p.type)||!validId(p.id))
  fail('ACCOUNT_TRANSFER_PARTY_INVALID');
 if(p.subCustomerId!==undefined&&(p.type!=='customer'||!validId(p.subCustomerId)||p.subCustomerId.startsWith('invoice-sub:')))fail('ACCOUNT_TRANSFER_SUBCUSTOMER_INVALID');
 return {type:p.type,id:p.id,...(p.subCustomerId?{subCustomerId:p.subCustomerId}:{})};
};
// The second step supplies only expense document fields. The server creates
// the expense with zero cash paid; the clearing itself relieves the liability.
const expenseDraft=d=>{
 if(!d||typeof d!=='object'||!Array.isArray(d.expenseDetails)||d.expenseDetails.length<1||d.expenseDetails.length>200)fail('EXPENSE_CLEARING_DRAFT_INVALID');
 if(d.expenseFormVersion!==2||!['maintenance','rent','utilities','marketing','hospitality','supplies','other'].includes(d.category)||!/^([A-Z]{3})$/.test(d.currency||'')||!Number.isFinite(d.exchangeRate)||d.exchangeRate<=0||d.currency==='ILS'&&d.exchangeRate!==1)fail('EXPENSE_CLEARING_DRAFT_INVALID');
 return {expenseFormVersion:2,expenseAccountCode:clean(d.expenseAccountCode,10),category:d.category,categoryName:clean(d.categoryName,100),beneficiary:clean(d.beneficiary,300),notes:clean(d.notes||'',2000),taxInvoiceNumber:clean(d.taxInvoiceNumber||'',100),currency:d.currency,currencySymbol:clean(d.currencySymbol||d.currency,12),exchangeRate:d.exchangeRate,amount:money(d.amount),subtotal:money(d.subtotal),overallDiscountAmount:money(d.overallDiscountAmount??0),expenseDetails:d.expenseDetails.map(l=>({description:clean(l.description,300),quantity:l.quantity,unitPrice:l.unitPrice,discount:l.discount??0,notes:clean(l.notes||'',2000)}))};
};
export function normalizeAccountTransferRequest(input){
 if(!input||!/^[-a-zA-Z0-9_]{12,100}$/.test(String(input.requestId||'')))
  fail('ACCOUNT_TRANSFER_REQUEST_ID_REQUIRED');
 const date=clean(input.date,10);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||
  Number.isNaN(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)
  fail('ACCOUNT_TRANSFER_INVALID_DATE');
 const requestId=String(input.requestId);
 if(input.discountContract!==undefined&&input.discountContract!==1)fail('ACCOUNT_TRANSFER_DISCOUNT_CONTRACT_INVALID');
 const discountContract=input.discountContract===1?{discountContract:1}:{};
 if(input.reversesId!==undefined){
  if(!validId(input.reversesId))fail('ACCOUNT_TRANSFER_INVALID_REVERSAL');
  if(input.sourceDiscount!==undefined||input.targetDiscount!==undefined)fail('ACCOUNT_TRANSFER_DISCOUNT_REVERSAL_IMMUTABLE');
  return {requestId,date,...discountContract,reversesId:input.reversesId,reason:clean(input.reason||'عكس سند مقاصة',500),notes:clean(input.notes||'',2000)};
 }
 const source=partyInput(input.source),target=partyInput(input.target);
 const amount=money(input.amount),balanceSide=input.balanceSide;
 const sourceDiscount=input.sourceDiscount===undefined?0:money(input.sourceDiscount);
 const targetDiscount=input.targetDiscount===undefined?0:money(input.targetDiscount);
 if(sourceDiscount<0||targetDiscount<0)fail('ACCOUNT_TRANSFER_DISCOUNT_INVALID');
 if((sourceDiscount||targetDiscount)&&input.discountContract!==1)fail('ACCOUNT_TRANSFER_DISCOUNT_CONTRACT_REQUIRED');
 if((sourceDiscount||targetDiscount)&&(source.type==='expense'||target.type==='expense'||
    sourceDiscount&&source.type==='employee'||targetDiscount&&target.type==='employee'))fail('ACCOUNT_TRANSFER_DISCOUNT_PARTY_UNSUPPORTED');
 const discounts=sourceDiscount||targetDiscount?{sourceDiscount,targetDiscount}:{};
 if(source.type==='expense'||target.type==='expense'&&(source.type!=='customer'||balanceSide!=='debit'))fail('EXPENSE_CLEARING_CUSTOMER_TO_EXPENSE_ONLY');
 if(amount<=0||!['debit','credit'].includes(balanceSide))fail('ACCOUNT_TRANSFER_INVALID_DIRECTION_OR_AMOUNT');
 if(input.replacesId!==undefined&&!validId(input.replacesId))fail('ACCOUNT_TRANSFER_INVALID_REPLACEMENT');
 const isNew=target.type==='expense'&&target.id==='new-expense';
 if(isNew!==!!input.newExpense||isNew&&input.replacesId)fail('EXPENSE_CLEARING_DRAFT_REQUIRED');
 const newExpense=isNew?expenseDraft(input.newExpense):undefined;
 if(newExpense&&amount>newExpense.amount)fail('EXPENSE_CLEARING_EXCEEDS_DUE');
 return {requestId,date,source,target,amount,balanceSide,...discountContract,...discounts,reason:clean(input.reason,500),notes:clean(input.notes||'',2000),...(input.replacesId?{replacesId:input.replacesId}:{}),...(newExpense?{newExpense}:{})};
}
/** Public clearing serials are eight digits, global across years.
 * Reversals and amendments retain the original number and do not reserve one.
 * Existing year-formatted records MUST be migrated, never silently skipped.
 */
export function nextClearingNumber(serials){
 let sequence=0;
 for(const row of serials){
  const value=row.number;
  if(!/^CLR-\d{8}$/.test(value||''))fail('ACCOUNT_TRANSFER_SERIAL_FORMAT_MIGRATION_REQUIRED',409);
  const n=Number(value.slice(4));
  if(!Number.isSafeInteger(n)||n<1||n>99999999)fail('ACCOUNT_TRANSFER_SERIAL_INVALID',409);
  sequence=Math.max(sequence,n);
 }
 if(sequence>=99999999)fail('ACCOUNT_TRANSFER_SERIAL_EXHAUSTED',409);
 return 'CLR-'+String(sequence+1).padStart(8,'0');
}
export async function allocateClearingNumber(client,workspace){
 // Caller holds the workspace row lock, serializing every new document.
 const serials=(await client.query(
  "SELECT value->>'clearingNumber' AS number FROM sync_records WHERE workspace=$1 AND entity='debtClearings' AND value IS NOT NULL",
  [workspace])).rows;
 return nextClearingNumber(serials);
}
const hash=r=>createHash('sha256').update(JSON.stringify(r)).digest('hex');
const rowChange=(entity,row,value)=>({entity,id:row.record_id,expectedVersion:Number(row.version),value});
const create=(entity,id,value)=>({entity,id,expectedVersion:0,value});

/** The endpoint never trusts balances, names, accounts or journal lines sent by the browser.
 * A single workspace-locked SQL transaction commits the clearing, journal, party
 * cards and general ledger. Same command ID can be retried after a lost response.
 */
export async function postAccountTransfer(service,workspace,input,actorId,access){
 if(!actorId||!access?.can('view_accounting')||!access.can('add'))fail('ACCOUNT_TRANSFER_PERMISSION_DENIED',403);
 const r=normalizeAccountTransferRequest(input);
 if(r.replacesId){
  if(!access.can('edit'))fail('ACCOUNT_TRANSFER_PERMISSION_DENIED',403);
  return service.withTx(async client=>{
   const nested={withTx:fn=>fn(client),pushInTx:service.pushInTx.bind(service)};
   const original=(await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='debtClearings' AND record_id=$2",[workspace,r.replacesId])).rows[0]?.value;
   if(!original||!access.canRead('debtClearings',original,r.replacesId))fail('ACCOUNT_TRANSFER_REVERSAL_NOT_ALLOWED',409);
   await postAccountTransfer(nested,workspace,{requestId:r.requestId+'-reverse',date:original.date,reversesId:r.replacesId,...(r.discountContract?{discountContract:1}:{}),reason:'عكس سند للتعديل',notes:''},actorId,access);
   return postSingleAccountTransfer(nested,workspace,r,actorId,access);
  });
 }
 return postSingleAccountTransfer(service,workspace,r,actorId,access);
}
async function postSingleAccountTransfer(service,workspace,r,actorId,access){
 const fingerprint=hash(r);
 const commandId='account-transfer-'+r.requestId,id='clr-transfer-'+r.requestId;
 return service.withTx(async client=>{
  await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
  await client.query('SELECT id FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
  const previous=(await client.query(
   'SELECT actor_id,receipt FROM sync_commands WHERE workspace=$1 AND command_id=$2',
   [workspace,commandId])).rows[0];
  if(previous){
   const saved=previous.receipt?.changes?.find(c=>c.entity==='debtClearings'&&c.id===id)?.value;
   if(previous.actor_id!==actorId||saved?.requestFingerprint!==fingerprint)
    fail('ACCOUNT_TRANSFER_REQUEST_REUSED',409);
   if(!access.canRead('debtClearings',saved,id))fail('ACCOUNT_TRANSFER_PERMISSION_DENIED',403);
   // Keep the original immutable command receipt, but return the current
   // projection after an audited public-number reconciliation.
   const current=(await client.query(
    "SELECT value FROM sync_records WHERE workspace=$1 AND entity='debtClearings' AND record_id=$2",
    [workspace,id])).rows[0]?.value;
   if(!current||![2,3].includes(current.transferVersion))fail('ACCOUNT_TRANSFER_RECORD_MISSING',409);
   return {record:current,commandId};
  }
  let source=r.source,target=r.target,amount=r.amount,balanceSide=r.balanceSide,sourceDiscount=r.sourceDiscount??0,targetDiscount=r.targetDiscount??0,originalTransfer;
  if(r.reversesId){
   if(!access.can('edit'))fail('ACCOUNT_TRANSFER_PERMISSION_DENIED',403);
   const original=(await client.query(
    "SELECT value FROM sync_records WHERE workspace=$1 AND entity='debtClearings' AND record_id=$2",
    [workspace,r.reversesId])).rows[0]?.value;
   if(!original||![2,3].includes(original.transferVersion)||original.reversesId||
     !access.canRead('debtClearings',original,r.reversesId))
    fail('ACCOUNT_TRANSFER_REVERSAL_NOT_ALLOWED',409);
   if(original.transferVersion===3&&r.discountContract!==1)fail('ACCOUNT_TRANSFER_DISCOUNT_CONTRACT_REQUIRED',409);
   const prior=(await client.query(
    "SELECT 1 FROM sync_records WHERE workspace=$1 AND entity='debtClearings' AND value->>'reversesId'=$2 LIMIT 1",
    [workspace,r.reversesId])).rows[0];
   if(prior)fail('ACCOUNT_TRANSFER_ALREADY_REVERSED',409);
   source=partyInput({type:original.sourceType,id:original.sourceId,subCustomerId:original.sourceSubCustomerId});
   target=partyInput({type:original.targetType,id:original.targetId,subCustomerId:original.targetSubCustomerId});
   originalTransfer=original;amount=money(original.amount);
   sourceDiscount=money(original.sourceDiscount??0);targetDiscount=money(original.targetDiscount??0);
   if(original.transferVersion===3&&!(sourceDiscount||targetDiscount))fail('ACCOUNT_TRANSFER_DISCOUNT_EVIDENCE_INVALID',409);
   balanceSide=original.balanceSide==='debit'?'credit':'debit';
  }
  const resolve=async p=>{
   const entity=p.type==='expense'?'expenses':p.type==='employee'?'employees':'parties';
   const row=(await client.query(
    'SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3 FOR UPDATE',
    [workspace,entity,p.id])).rows[0];
   const value=row?.value;
   if(!value||value._deleted||!access.canRead(entity,value,p.id)||
      (entity==='parties'&&value.type!==p.type&&value.type!=='both'))
    fail('ACCOUNT_TRANSFER_PARTY_NOT_AVAILABLE',409);
   if(entity==='parties'&&value.isSubCustomer)fail('ACCOUNT_TRANSFER_MAIN_PARTY_REQUIRED',409);
   let subCustomerName;
   if(p.subCustomerId){
    const sub=(await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",[workspace,p.subCustomerId])).rows[0]?.value;
    if(!sub||sub._deleted||sub.isSubCustomer!==true||!['customer','both'].includes(sub.type)||String(sub.parentPartyId||sub.parentCustomerId||'')!==p.id||!access.canRead('parties',sub,p.subCustomerId))fail('ACCOUNT_TRANSFER_SUBCUSTOMER_PARENT_MISMATCH',409);
    subCustomerName=sub.name;
   }
   return {row,party:{...p,name:entity==='expenses'?(value.invoiceNumber||value.id)+' — '+value.categoryName+' — '+value.beneficiary:value.name,code:value.code,subCustomerName},entity};
  };
  const a=await resolve(source);
  if(r.newExpense){
   const expenseId='exp-clr-'+fingerprint.slice(0,40);
   const entities=['expenses','accounts','treasuries','journalEntries','vouchers'];
   const rows=Object.fromEntries(entities.map(e=>[e,[]]));
   const db=(await client.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL",[workspace,entities])).rows;
   for(const x of db)if(!x.value?._deleted)rows[x.entity].push({id:x.record_id,value:x.value,version:Number(x.version)});
   const op={kind:'create',id:expenseId,data:{...r.newExpense,date:r.date,paymentMethod:'credit',treasuryAccountCode:'',treasuryName:''}};
   let changes;
   try{changes=buildExpensePosting(rows,op,new Date().toISOString());}catch(e){fail('EXPENSE_CLEARING_DRAFT_INVALID',422);}
   if(changes.some(c=>c.entity==='vouchers'||c.entity==='treasuries'))fail('EXPENSE_CLEARING_NO_CASH_ALLOWED',409);
   changes=changes.map(c=>{const old=rows[c.entity].find(x=>x.id===c.id);if(!access.canChange(c.entity,c.value,old?.value??null))fail('ACCOUNT_TRANSFER_PERMISSION_DENIED',403);return {...c,expectedVersion:old?.version||0};});
   const receipt=await service.pushInTx(workspace,{id:expenseCommandId(op),workspaceId:workspace,changes},actorId,client);
   if(!receipt.changes.some(c=>c.entity==='expenses'&&c.id===expenseId&&c.value?.invoiceNumber))fail('EXPENSE_CLEARING_CREATION_FAILED',409);
   target={type:'expense',id:expenseId};
  }
  const b=await resolve(target);
  const expense=b.entity==='expenses'?b.row.value:null;
  let expenseEffect,nativeAmount;
  if(expense){
   if(a.party.type!=='customer'||(!r.reversesId&&balanceSide!=='debit')||r.date>new Date().toISOString().slice(0,10))fail('EXPENSE_CLEARING_DIRECTION_INVALID',409);
   nativeAmount=r.reversesId?originalTransfer.expenseNativeAmount:amount;
   expenseEffect=applyExpenseClearing(expense,{id,date:r.date,nativeAmount,reverseOf:r.reversesId,originalBaseAmount:originalTransfer?.amount});
   amount=expenseEffect.baseAmount;
  }
  const plan=buildAccountTransferPlan({source:a.party,target:b.party,amount,balanceSide,sourceDiscount,targetDiscount,reverseDiscounts:!!r.reversesId});
  const transferVersion=sourceDiscount||targetDiscount?3:2;
  // Discounted reversals must match the immutable original journal exactly,
  // including subcustomer allocation and the original allowed/earned account.
  if(r.reversesId&&transferVersion===3){
   const oldJournal=(await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND record_id=$2",[workspace,originalTransfer.journalEntryId])).rows[0]?.value;
   const legs=plan.lines.map((line,i)=>{const p=i===0?(balanceSide==='debit'?b:a):i===1?(balanceSide==='debit'?a:b):null;return {...line,...(p?.party.subCustomerId?{subCustomerId:p.party.subCustomerId}: {})};});
   const signatures=(lines,reverse)=>lines.map(l=>JSON.stringify([l.accountCode,l.counterpartyType??null,l.counterpartyId??null,l.subCustomerId??null,reverse?l.credit:l.debit,reverse?l.debit:l.credit])).sort();
   if(oldJournal?.referenceId!==originalTransfer.id||oldJournal.accountTransferVersion!==3||!Array.isArray(oldJournal.lines)||JSON.stringify(signatures(oldJournal.lines,true))!==JSON.stringify(signatures(legs,false)))
    fail('ACCOUNT_TRANSFER_DISCOUNT_EVIDENCE_INVALID',409);
  }
  const now=new Date().toISOString();
  // Reversals and amendments are operations on the original clearing document.
  // They retain its public number; only a genuinely new clearing allocates one.
  let replaced;
  if(r.replacesId){
   replaced=(await client.query(
    "SELECT value FROM sync_records WHERE workspace=$1 AND entity='debtClearings' AND record_id=$2",
    [workspace,r.replacesId])).rows[0]?.value;
   if(!replaced||![2,3].includes(replaced.transferVersion)||replaced.reversesId||
      !access.canRead('debtClearings',replaced,r.replacesId))
    fail('ACCOUNT_TRANSFER_REPLACEMENT_NOT_ALLOWED',409);
   if(replaced.transferVersion===3&&r.discountContract!==1)fail('ACCOUNT_TRANSFER_DISCOUNT_CONTRACT_REQUIRED',409);
  }
  const clearingNumber=r.reversesId?originalTransfer.clearingNumber
   :r.replacesId?replaced.clearingNumber
   :await allocateClearingNumber(client,workspace);
  if(!/^CLR-\d{8}$/.test(clearingNumber||''))fail('ACCOUNT_TRANSFER_SERIAL_INVALID',409);
  const journalEntryNumber='JV-'+clearingNumber+
   (r.reversesId?'-REV-'+r.requestId:r.replacesId?'-EDIT-'+r.requestId:'');
  const journalId='entry-'+id,changes=[],balances=new Map();
  // Aggregate by actual ledger owner. A transfer between two subcustomers of
  // one parent changes the allocations but leaves its total unchanged.
  const grouped=new Map();
  for(const effect of plan.effects){const key=effect.entity+':'+effect.id;const prev=grouped.get(key);grouped.set(key,{...effect,signedLedgerDelta:Math.round(((prev?.signedLedgerDelta||0)+effect.signedLedgerDelta)*100)/100});}
  for(const effect of grouped.values()){
   const resolved=[a,b].find(x=>x.entity===effect.entity&&x.party.id===effect.id);
   if(effect.entity==='expenses'){
    if(!expenseEffect||!access.canChange('expenses',expenseEffect.value,resolved.row.value))fail('ACCOUNT_TRANSFER_PERMISSION_DENIED',403);
    changes.push(rowChange('expenses',resolved.row,expenseEffect.value));
    balances.set(effect.entity+':'+effect.id,{before:expenseEffect.before,after:expenseEffect.after});continue;
   }
   if(effect.entity==='employees'){
    // Employee balance is derived from its approved statement, not a mutable card.
    balances.set(effect.entity+':'+effect.id,{before:null,after:null});
    continue;
   }
   const value=resolved.row.value,before=money(value.balance);
   const after=money(Math.round((before+effect.signedLedgerDelta)*100)/100);
   const next={...value,balance:after};
   if(!access.canChange('parties',next,value))fail('ACCOUNT_TRANSFER_PERMISSION_DENIED',403);
   if(effect.signedLedgerDelta!==0)changes.push(rowChange('parties',resolved.row,next));
   balances.set(effect.entity+':'+effect.id,{before,after});
  }
  for(const [code,delta] of Object.entries(plan.accountDeltas)){
   const rows=(await client.query(
    "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='accounts' AND value->>'code'=$2 FOR UPDATE",
    [workspace,code])).rows;
   const discountAccount=Object.values(TRANSFER_DISCOUNT_ACCOUNTS).find(a=>a.code===code);
   if(!rows.length&&discountAccount&&delta>0&&!r.reversesId){
    const value={code,name:discountAccount.name,type:discountAccount.type,balance:delta,isSystem:true};
    if(!access.canChange('accounts',value,null))fail('ACCOUNT_TRANSFER_PERMISSION_DENIED',403);
    changes.push(create('accounts',discountAccount.id,value));continue;
   }
   if(rows.length!==1)fail('ACCOUNT_TRANSFER_LEDGER_ACCOUNT_NOT_UNIQUE',409);
   const row=rows[0],value=row.value;
   if(value._deleted||value.type!==(discountAccount?.type||(['2101','2190'].includes(code)?'liability':'asset'))||
      discountAccount&&value.name!==discountAccount.name)fail('ACCOUNT_TRANSFER_LEDGER_ACCOUNT_TYPE_INVALID',409);
   const before=money(value.balance),after=money(Math.round((before+delta)*100)/100);
   if(delta===0)continue;
   const next={...value,balance:after};
   if(!access.canChange('accounts',next,value))fail('ACCOUNT_TRANSFER_PERMISSION_DENIED',403);
   changes.push(rowChange('accounts',row,next));
  }
  const credit=balanceSide==='debit'?a:b,debit=balanceSide==='debit'?b:a;
  const cb=balances.get(credit.entity+':'+credit.party.id),db=balances.get(debit.entity+':'+debit.party.id);
  // Legacy names represent the credit and debit legs, respectively. Explicit
  // types prevent employee IDs from being interpreted as customer/supplier IDs.
  const record={id,clearingNumber,journalEntryNumber,date:r.date,amount,reason:r.reason,notes:r.notes,
   createdBy:access.profile?.fullName||actorId,createdAt:now,
   ...(expense?{expenseNativeAmount:nativeAmount,expenseCurrency:expense.currency||'ILS'}:{}),
   transferVersion,...(transferVersion===3?{sourceDiscount,targetDiscount}:{}),requestFingerprint:fingerprint,sourceId:a.party.id,sourceType:a.party.type,
   sourceName:a.party.name,targetId:b.party.id,targetType:b.party.type,targetName:b.party.name,
   balanceSide,creditPartyType:credit.party.type,debitPartyType:debit.party.type,
   ...(a.party.subCustomerId?{sourceSubCustomerId:a.party.subCustomerId,sourceSubCustomerName:a.party.subCustomerName}:{}),
   ...(b.party.subCustomerId?{targetSubCustomerId:b.party.subCustomerId,targetSubCustomerName:b.party.subCustomerName}:{}),
   ...(credit.party.subCustomerId?{creditSubCustomerId:credit.party.subCustomerId,creditSubCustomerName:credit.party.subCustomerName}:{}),
   ...(debit.party.subCustomerId?{debitSubCustomerId:debit.party.subCustomerId,debitSubCustomerName:debit.party.subCustomerName}:{}),
   customerId:credit.party.id,customerName:credit.party.name,
   supplierId:debit.party.id,supplierName:debit.party.name,
   customerOldBalance:cb.before,customerNewBalance:cb.after,
   supplierOldBalance:db.before,supplierNewBalance:db.after,journalEntryId:journalId,
   ...(r.reversesId?{reversesId:r.reversesId}:{}) ,...(r.replacesId?{replacesId:r.replacesId}:{})};
  const journal={id:journalId,entryNumber:journalEntryNumber,date:r.date,
   description:'مقاصة وتحويل حسابات: '+a.party.name+' / '+b.party.name+' - '+r.reason,
   referenceType:'clearance',referenceId:id,accountTransferVersion:transferVersion,lines:plan.lines.map((line,i)=>{const leg=i===0?debit:i===1?credit:null;return {...line,...(leg?.party.subCustomerId?{subCustomerId:leg.party.subCustomerId,subCustomerName:leg.party.subCustomerName}: {})};}),createdAt:now};
  if(!access.canChange('debtClearings',record,null)||!access.canChange('journalEntries',journal,null))
   fail('ACCOUNT_TRANSFER_PERMISSION_DENIED',403);
  changes.push(create('debtClearings',id,record),create('journalEntries',journalId,journal));
  const receipt=await service.pushInTx(workspace,{id:commandId,workspaceId:workspace,changes},
   actorId,client,null,false,id);
  const saved=receipt.changes.find(c=>c.entity==='debtClearings'&&c.id===id)?.value;
  if(!saved||!receipt.changes.some(c=>c.entity==='journalEntries'&&c.id===journalId))
   fail('ACCOUNT_TRANSFER_RECEIPT_INVALID',409);
  return {record:saved,commandId};
 });
}
