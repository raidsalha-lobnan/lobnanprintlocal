import {isVoucherAdministrativeUpdate} from './voucher-administration.mjs';
import {InputError,validId,validateCommand,fingerprint} from './sync-domain.mjs';
import {authorizeCommand} from './access-policy.mjs';
import {validateAtomicInvoicePosting} from './atomic-invoice-posting.mjs';
import {isValidVoucherDate} from './settlement-date.mjs';

const fail=(code,status=409)=>{throw new InputError(code,status)};
const specialVoucher=v=>v.workshopOrderId||v.workshopAdvanceVersion||v.paymentPurpose||v.postingVersion||v.employeeId||
 (v.referenceInvoiceId&&(v.type!=='receipt'||v.relatedDocId||v.relatedDocType))||
 ((v.relatedDocId||v.relatedDocType)&&!(v.type==='payment'&&v.relatedDocType==='purchase_settlement'&&v.relatedDocId&&v.fxLinkedPaymentVersion===1));
const unchangedLink=(a,b)=>['referenceInvoiceId','relatedDocId','relatedDocType','fxLinkedPaymentVersion','fxLinkedReceiptVersion'].every(k=>(a[k]??null)===(b[k]??null))&&
 (!(a.referenceInvoiceId||a.relatedDocId)||['partyId','partyType','currency','subCustomerId','subCustomerName'].every(k=>(a[k]??null)===(b[k]??null)));

function primary(c){
 if(!c||!['invoices','vouchers'].includes(c.entity)||!validId(c.id)||!c.value||
    c.value.id!==c.id||!Number.isSafeInteger(c.expectedVersion)||c.expectedVersion<0)
  fail('DOCUMENT_RECOVERY_INVALID_TARGET',422);
 return c;
}
function allowed(access,actor,c){
 if(!actor||access?.profile?.id!==actor||!access.canRead(c.entity,c.value,c.id))
  fail('DOCUMENT_RECOVERY_PERMISSION_DENIED',403);
}
async function evidence(client,workspace,commandId,c,actor,access){
 const [record,prior,revision]=await Promise.all([
  client.query('SELECT version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',[workspace,c.entity,c.id]),
  client.query('SELECT fingerprint,actor_id,receipt FROM sync_commands WHERE workspace=$1 AND command_id=$2',[workspace,commandId]),
  client.query('SELECT actor_id,invoice_id,receipt FROM sync_invoice_revision_requests WHERE workspace=$1 AND request_id=$2',[workspace,commandId])
 ]);
 const row=record.rows[0],p=prior.rows[0],r=revision.rows[0];
 if((p&&p.actor_id!==actor)||(r&&r.actor_id!==actor))fail('COMMAND_OWNER_MISMATCH',403);
 if(row&&!row.value&&!access.admin)fail('DOCUMENT_RECOVERY_PERMISSION_DENIED',403);
 if(row?.value&&!access.canRead(c.entity,row.value,c.id))fail('DOCUMENT_RECOVERY_PERMISSION_DENIED',403);
 if(p&&!p.receipt?.changes?.some(x=>x.entity===c.entity&&x.id===c.id))fail('DOCUMENT_RECOVERY_COMMAND_TARGET_MISMATCH');
 if(r&&(c.entity!=='invoices'||r.invoice_id!==c.id))fail('DOCUMENT_RECOVERY_COMMAND_TARGET_MISMATCH');
 return {row,p,r};
}
/** Explicit scoped comparison, no financial mutation and no global snapshot. */
export async function inspectDocumentRecovery(service,workspace,body,actor,access){
 const c=primary(body?.original);
 if(!validId(body?.commandId))fail('DOCUMENT_RECOVERY_INVALID_TARGET',422);
 allowed(access,actor,c);
 return service.withTx(async client=>{
  const {row,p,r}=await evidence(client,workspace,body.commandId,c,actor,access);
  return {record:row?{entity:c.entity,id:c.id,version:Number(row.version),value:row.value}:null,
    committed:!!(p||r)};
 });
}
/** Corrected NEW document only. Work under the normal workspace lock; an
 * uncertain earlier post must never turn into a second ledger operation. */
export async function recoverDocument(service,workspace,body,actor,access){
 const command=body?.command,original=primary(body?.original);
 validateCommand(command,workspace);
 allowed(access,actor,original);
 const c=primary(command.changes.find(x=>x.entity===original.entity&&x.id===original.id));
 const v=c.value,o=original.value;
 if(command.id.startsWith('voucher-admin-')){
  if(original.entity!=='vouchers'||original.expectedVersion<1||c.expectedVersion<original.expectedVersion||
     command.changes.length!==1||command.atomicInvoiceId||command.invoiceRevision)
   fail('DOCUMENT_RECOVERY_INVALID_ADMINISTRATIVE_UPDATE',422);
  return service.withTx(async client=>{
   await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
   await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
   const {row,p,r}=await evidence(client,workspace,command.id,c,actor,access);
   await authorizeCommand(client,workspace,access,command);
   if(p){
    if(p.fingerprint!==fingerprint(command))fail('DOCUMENT_RECOVERY_ALREADY_COMMITTED_DIFFERENT_REQUEST');
    return service.pushInTx(workspace,command,actor,client);
   }
   if(r||!row?.value||Number(row.version)!==c.expectedVersion||!isVoucherAdministrativeUpdate(command,c,row.value))
    fail('DOCUMENT_RECOVERY_INVALID_ADMINISTRATIVE_UPDATE');
   return service.pushInTx(workspace,command,actor,client);
  });
 }
 if(c.expectedVersion!==0||original.expectedVersion!==0||command.invoiceRevision||
    command.changes.filter(x=>['invoices','vouchers'].includes(x.entity)).length!==1||
    !isValidVoucherDate(v.date))fail('DOCUMENT_RECOVERY_INVALID_NEW_DOCUMENT',422);
 if(c.entity==='vouchers'){
  if(command.changes.length!==1||command.atomicInvoiceId||!/^receipt-post-[\w-]+$/.test(command.id)||
     !/^vch-[\w-]+$/.test(c.id)||!['receipt','payment'].includes(v.type)||v.type!==o.type||
     v.voucherNumber!==o.voucherNumber||v.voucherNumber!==(v.type==='receipt'?'AUTO-RECEIPT':'AUTO-PAYMENT')||
     specialVoucher(v)||specialVoucher(o)||!unchangedLink(v,o))fail('DOCUMENT_RECOVERY_LINKED_DOCUMENT_REVIEW_REQUIRED',422);
 }else{
  if(command.atomicInvoiceId!==c.id||!c.id.startsWith('inv-pos-')||
     v.type!=='pos'||o.type!=='pos'||v.invoiceNumber!==o.invoiceNumber||
     v.invoiceNumber!=='TEMP-'+c.id||command.miniSaleSettlement)
   fail('DOCUMENT_RECOVERY_ATOMIC_INVOICE_REQUIRED',422);
  validateAtomicInvoicePosting(command);
 }
 return service.withTx(async client=>{
  await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
  await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
  const {row,p,r}=await evidence(client,workspace,command.id,c,actor,access);
  await authorizeCommand(client,workspace,access,command);
  if(p){
   if(p.fingerprint!==fingerprint(command))fail('DOCUMENT_RECOVERY_ALREADY_COMMITTED_DIFFERENT_REQUEST');
   return service.pushInTx(workspace,command,actor,client);
  }
  if(row||r)fail('DOCUMENT_RECOVERY_PRIOR_EFFECT_REVIEW_REQUIRED');
  const ids=[...command.changes.filter(x=>['journalEntries','stockMovements','treasuryTransactions'].includes(x.entity)).map(x=>x.id),
    'je-receipt-'+c.id,'je-payment-'+c.id,'tx-receipt-'+c.id,'tx-payment-'+c.id];
  const effects=await client.query(`
   SELECT 1 FROM sync_records WHERE workspace=$1 AND (
     (entity IN ('journalEntries','stockMovements','treasuryTransactions','vouchers') AND
      (record_id=ANY($3::text[]) OR value->>'referenceId'=$2 OR value->>'voucherId'=$2 OR
       value->>'sourceInvoiceId'=$2 OR value->>'invoiceId'=$2 OR value->>'referenceInvoiceId'=$2 OR value->>'relatedDocId'=$2))
     OR (entity='treasuries' AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(value->'transactions')='array'
        THEN value->'transactions' ELSE '[]'::jsonb END) t
      WHERE t->>'referenceId'=$2 OR t->>'voucherId'=$2 OR t->>'invoiceId'=$2 OR t->>'id'=ANY($3::text[])))
   ) LIMIT 1`,[workspace,c.id,ids]);
  const events=await client.query(`
   SELECT 1 FROM sync_events WHERE workspace=$1 AND command_id=$2
   UNION ALL SELECT 1 FROM sync_telegram_outbox WHERE workspace=$1 AND command_id=$2 LIMIT 1`,[workspace,command.id]);
  if(effects.rows.length||events.rows.length)fail('DOCUMENT_RECOVERY_PRIOR_EFFECT_REVIEW_REQUIRED');
  // Check both versions: editing the date/amount must not hide a previously
  // recreated document. A possible match is review, never an automatic ACK.
  for(const candidate of [o,v]){
   const match=c.entity==='vouchers'?await client.query(`
    SELECT 1 FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND record_id<>$2
     AND value->>'partyId'=$3 AND ($4='' OR value->>'date'=$4)
     AND value->'amount'=$5::jsonb AND value->>'type'=$6
     AND COALESCE(value->>'currency','ILS')=$7 AND value->>'treasuryAccountCode'=$8
     AND value->>'voucherNumber' ~ '^(RCT|PAY)-[0-9]' LIMIT 1`,
     [workspace,c.id,candidate.partyId,candidate.date||'',JSON.stringify(candidate.amount??null),candidate.type,candidate.currency||'ILS',candidate.treasuryAccountCode]):
    await client.query(`
    SELECT 1 FROM sync_records WHERE workspace=$1 AND entity='invoices' AND record_id<>$2
     AND value->>'customerId'=$3 AND ($4='' OR value->>'date'=$4)
     AND value->'totalAmount'=$5::jsonb AND COALESCE(value->>'currency','ILS')=$6
     AND COALESCE(value->>'invoiceNumber','') NOT LIKE 'TEMP-%' LIMIT 1`,
     [workspace,c.id,candidate.customerId,candidate.date||'',JSON.stringify(candidate.totalAmount??null),candidate.currency||'ILS']);
   if(match.rows.length)fail('DOCUMENT_RECOVERY_POSSIBLE_DUPLICATE');
  }
  return service.pushInTx(workspace,command,actor,client);
 });
}
