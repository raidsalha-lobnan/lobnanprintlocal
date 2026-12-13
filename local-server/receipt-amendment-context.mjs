import {InputError} from './sync-domain.mjs';

const validRecordId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,200}$/.test(id);
const validTreasuryCode=code=>typeof code==='string'&&/^CASH-[0-9]{4,}$/.test(code);
const contextDenied=()=>new InputError('RECEIPT_AMENDMENT_CONTEXT_NOT_ACCESSIBLE',403);
const rowKey=(entity,id)=>entity+'\u001f'+id;

function sourceTreasuryCode(voucher){
  const preferred=String(voucher?.treasuryAccountCode||'');
  const legacy=String(voucher?.accountCode||'');
  return preferred||(legacy.startsWith('CASH-')?legacy:'');
}

/**
 * Read-only, scoped PostgreSQL counterpart to buildReceiptAmendment().
 *
 * The source voucher, old/new party, and old/new treasury are read from one
 * REPEATABLE READ transaction. Presence of a linked financial journal is
 * checked by SQL WITHOUT returning any journal contents/IDs.
 *
 * No snapshot, serial allocation, outbox change, cursor movement, financial
 * posting or new database index is permitted here.
 */
export async function readReceiptAmendmentContext(service,workspace,access,input){
  const voucherId=input?.voucherId;
  const newPartyId=input?.partyId;
  const newTreasuryCode=input?.treasuryAccountCode;
  if(!validRecordId(voucherId)||!validRecordId(newPartyId)||
     !validTreasuryCode(newTreasuryCode))
    throw new InputError('INVALID_RECEIPT_AMENDMENT_CONTEXT',400);
  if(!access?.can?.('view')||!access.can('view_accounting')||
     !access.can('edit')||(!access.can('create_receipt')&&!access.can('create_payment')))
    throw contextDenied();

  return service.withTx(async client=>{
    const voucherResult=await client.query(
      "SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND record_id=$2 AND value IS NOT NULL LIMIT 1",
      [workspace,voucherId]
    );
    const voucher=voucherResult.rows[0];
    if(!voucher||voucher.value?.type!=='receipt'||
       !access.canRead('vouchers',voucher.value,voucherId))
      throw contextDenied();
    const oldPartyId=voucher.value.partyId;
    const oldTreasuryCode=sourceTreasuryCode(voucher.value);
    if(!validRecordId(oldPartyId)||!validTreasuryCode(oldTreasuryCode))
      throw new InputError('RECEIPT_AMENDMENT_SOURCE_INVALID',409);

    const partyIds=[...new Set([oldPartyId,newPartyId])];
    const treasuryCodes=[...new Set([oldTreasuryCode,newTreasuryCode])];
    // SQL parameters are identifiers, NOT client-controlled entity names or
    // WHERE fragments. This query is bounded to at most four dependencies.
    const references=await client.query(
      `SELECT entity,record_id,version,value FROM sync_records
       WHERE workspace=$1 AND value IS NOT NULL
       AND ((entity='parties' AND record_id=ANY($2::text[]))
         OR (entity='treasuries' AND value->>'accountCode'=ANY($3::text[])))`,
      [workspace,partyIds,treasuryCodes]
    );
    const parties=new Map(),treasuries=new Map();
    for(const row of references.rows){
      // Match the existing permission-filtered bootstrap: unrelated
      // branches are invisible, but must not block an accessible counterpart
      // that happens to use the same treasury account code.
      if(!access.canRead(row.entity,row.value,row.record_id))continue;
      if(row.entity==='parties'){
        if(parties.has(row.record_id))throw new InputError('RECEIPT_AMENDMENT_DUPLICATE_PARTY',409);
        parties.set(row.record_id,row);
      }else if(row.entity==='treasuries'){
        const code=row.value?.accountCode;
        if(treasuries.has(code))throw new InputError('RECEIPT_AMENDMENT_DUPLICATE_TREASURY_CODE',409);
        treasuries.set(code,row);
      }else throw new InputError('RECEIPT_AMENDMENT_CONTEXT_ENTITY_INVALID',500);
    }
    if(partyIds.some(id=>!parties.has(id))||treasuryCodes.some(code=>!treasuries.has(code)))
      throw contextDenied();

    const linked=await client.query(
      `SELECT EXISTS(
         SELECT 1 FROM sync_records
         WHERE workspace=$1 AND entity='journalEntries'
           AND value IS NOT NULL AND value->>'referenceId'=$2
       ) AS linked`,
      [workspace,voucherId]
    );
    if(typeof linked.rows[0]?.linked!=='boolean')
      throw new InputError('RECEIPT_AMENDMENT_JOURNAL_PROOF_UNAVAILABLE',503);

    const records=[
      voucher,...parties.values(),...treasuries.values()
    ].map(row=>({
      key:rowKey(row.entity,row.record_id),
      entity:row.entity,id:row.record_id,
      version:Number(row.version),value:row.value
    }));
    if(records.length>5||records.some(row=>
      !Number.isSafeInteger(row.version)||row.version<1||!row.value))
      throw new InputError('INVALID_RECEIPT_AMENDMENT_CONTEXT_RESULT',503);
    return {records,linkedJournal:linked.rows[0].linked};
  },'REPEATABLE READ READ ONLY');
}
