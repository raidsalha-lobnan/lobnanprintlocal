import {InputError,validateCommand,fingerprint} from './sync-domain.mjs';
import {authorizeCommand} from './access-policy.mjs';
import {isValidVoucherDate} from './settlement-date.mjs';

/**
 * A deliberate date-only recovery of one UNPOSTED standalone voucher.
 * Client assertions are not proof: reuse the original command and voucher
 * IDs, authenticate the actor, then inspect the authoritative evidence while
 * holding the SAME workspace lock as normal financial posting. The check,
 * number allocation, voucher, ledger, and receipt commit together.
 */
export async function recoverSettlementDate(service,workspace,body,actorId,access){
 const command=body?.command,originalDate=body?.originalDate;
 validateCommand(command,workspace);
 const c=command.changes[0],v=c?.value;
 if(!actorId||access?.profile?.id!==actorId||command.changes.length!==1||command.atomicInvoiceId||command.invoiceRevision||
    !/^receipt-post-[\w-]+$/.test(command.id)||c.entity!=='vouchers'||c.expectedVersion!==0||
    !/^vch-[\w-]+$/.test(c.id)||!v||v.id!==c.id||
    (v.type==='receipt'?v.voucherNumber!=='AUTO-RECEIPT':
      v.type!=='payment'||v.voucherNumber!=='AUTO-PAYMENT')||
    v.referenceInvoiceId||v.relatedDocId||v.relatedDocType||v.workshopOrderId||
    v.workshopAdvanceVersion||v.paymentPurpose||v.postingVersion||
    (originalDate!==null&&typeof originalDate!=='string')||
    isValidVoucherDate(originalDate)||!isValidVoucherDate(v.date))
   throw new InputError('SETTLEMENT_DATE_CORRECTION_INVALID',422);
 return service.withTx(async client=>{
   // Same commit serialization used by SyncService.pushInTx.
   await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
   await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
   await authorizeCommand(client,workspace,access,command);
   const prior=(await client.query(
     'SELECT fingerprint,actor_id FROM sync_commands WHERE workspace=$1 AND command_id=$2',
     [workspace,command.id])).rows[0];
   if(prior){
     if(prior.actor_id!==actorId)throw new InputError('COMMAND_OWNER_MISMATCH',403);
     if(prior.fingerprint!==fingerprint(command))throw new InputError('IDEMPOTENCY_KEY_REUSED',409);
     // Exact retry after a lost response: the ordinary service returns the
     // immutable original receipt rather than allocating a second number.
     return service.pushInTx(workspace,command,actorId,client);
   }
   const effectIds=['je-receipt-'+c.id,'je-payment-'+c.id,'tx-receipt-'+c.id,'tx-payment-'+c.id];
   const priorEffect=await client.query(`
     SELECT 1 FROM sync_records
     WHERE workspace=$1 AND (
       (entity='vouchers' AND record_id=$2)
       OR (entity IN ('journalEntries','treasuryTransactions') AND
           (record_id=ANY($3::text[]) OR value->>'referenceId'=$2 OR value->>'voucherId'=$2))
       OR (entity='treasuries' AND EXISTS (
         SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(value->'transactions')='array'
           THEN value->'transactions' ELSE '[]'::jsonb END) AS tx
         WHERE tx->>'referenceId'=$2 OR tx->>'voucherId'=$2 OR tx->>'id'=ANY($3::text[])
       ))
     ) LIMIT 1`,[workspace,c.id,effectIds]);
   const priorEvent=await client.query(`
     SELECT 1 FROM sync_events WHERE workspace=$1 AND command_id=$2
     UNION ALL SELECT 1 FROM sync_telegram_outbox WHERE workspace=$1 AND command_id=$2 LIMIT 1`,
     [workspace,command.id]);
   if(priorEffect.rows.length||priorEvent.rows.length)
     throw new InputError('SETTLEMENT_DATE_CORRECTION_PRIOR_EFFECT_REVIEW_REQUIRED',409);
   // A manually recreated voucher can have a different ID. Do not infer
   // that an identical-looking payment is distinct or silently acknowledge
   // it as this command. Require an operator to reconcile that case.
   const matchingVoucher=await client.query(`
     SELECT 1 FROM sync_records WHERE workspace=$1 AND entity='vouchers'
       AND record_id<>$2 AND value->>'partyId'=$3 AND value->>'date'=$4
       AND value->'amount'=$5::jsonb AND value->>'type'=$6
       AND value->>'currency'=$7 AND value->>'treasuryAccountCode'=$8
       AND value->>'voucherNumber' ~ '^(RCT|PAY)-[0-9]'
       LIMIT 1`,[workspace,c.id,v.partyId,v.date,JSON.stringify(v.amount??null),v.type,v.currency,v.treasuryAccountCode]);
   if(matchingVoucher.rows.length)
     throw new InputError('SETTLEMENT_DATE_CORRECTION_PRIOR_EFFECT_POSSIBLE_DUPLICATE',409);
   // Use the actual production validation/posting code. No trusted flag,
   // alternate balance calculation, or bypass of any financial constraint.
   return service.pushInTx(workspace,command,actorId,client);
 });
}
