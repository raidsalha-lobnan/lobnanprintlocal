import {loadLinkedAmendmentContext} from './voucher-amendment-linked.mjs';
import {InputError,validId} from './sync-domain.mjs';
import {buildVoucherAmendmentChanges,amendmentRequestFingerprint} from './voucher-amendment-changes.mjs';

const fail=(code,status=409)=>{throw new InputError('VOUCHER_AMEND_'+code,status);};

/** Internal SQL service. The HTTP and durable queue must call this service,
 * never public push with client-calculated journal or balance snapshots.
 * Not registered as a live route until the read-side/queue integration is ready. */
export async function amendPostedVoucher(service,workspace,request,actor,access){
 if(!validId(request?.voucherId)||!/^vam-[a-zA-Z0-9-]{1,100}$/.test(request?.commandId||'')||
    !Number.isSafeInteger(request.expectedVersion)||request.expectedVersion<1||
    !request.patch||typeof request.patch!=='object'||Array.isArray(request.patch)||
    Object.keys(request).some(k=>!['voucherId','commandId','expectedVersion','patch'].includes(k)))
  fail('REQUEST_INVALID',422);
 if(!actor||actor!==access?.profile?.id||!access.can('view')||!access.can('view_accounting')||!access.can('edit'))
  fail('PERMISSION_DENIED',403);
 const hash=amendmentRequestFingerprint(request),id=request.voucherId;
 return service.withTx(async client=>{
  await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
  await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
  const rows=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND record_id=$2 FOR UPDATE",[workspace,id])).rows;
  const voucher=rows[0];
  if(rows.length!==1||!voucher.value||!access.canRead('vouchers',voucher.value,id)||
     !['receipt','payment'].includes(voucher.value.type)||
     !access.can(voucher.value.type==='receipt'?'create_receipt':'create_payment'))fail('PERMISSION_DENIED',403);
  // A lost HTTP response can be retried after the voucher has advanced;
  // compare the original actor + request, not the new current version.
  const duplicate=(await client.query('SELECT actor_id,receipt FROM sync_commands WHERE workspace=$1 AND command_id=$2',[workspace,request.commandId])).rows[0];
  if(duplicate){
   const prior=duplicate.receipt?.changes?.find(c=>c.entity==='vouchers'&&c.id===id)?.value?.voucherRevisionHistory?.at(-1);
   if(duplicate.actor_id!==actor||prior?.commandId!==request.commandId||prior?.requestFingerprint!==hash)
    fail('IDEMPOTENCY_KEY_REUSED');
   return duplicate.receipt;
  }
  if(Number(voucher.version)!==request.expectedVersion)fail('VERSION_CONFLICT');
  const v=voucher.value;
  const treasuryRows=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='treasuries' AND value IS NOT NULL AND (value->>'accountCode'=ANY($2::text[]) OR value->'transactions' @> jsonb_build_array(jsonb_build_object('referenceId',$3::text))) FOR UPDATE",[workspace,[v.treasuryAccountCode,request.patch.treasuryAccountCode??v.treasuryAccountCode],id])).rows;
  const journalRows=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2 FOR UPDATE",[workspace,id])).rows;
  const partyRows=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=ANY($2::text[]) FOR UPDATE",[workspace,[v.partyId,request.patch.partyId??v.partyId]])).rows;
  const accountRows=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='accounts' AND value->>'code'=ANY($2::text[]) FOR UPDATE",[workspace,['1101','1102','1201','2101','5299','4299','4198','5298']])).rows;
  for(const [entity,records] of Object.entries({treasuries:treasuryRows,journalEntries:journalRows,parties:partyRows,accounts:accountRows}))
   if(records.some(r=>!r.value||!access.canRead(entity,r.value,r.record_id)))fail('PERMISSION_DENIED',403);
  let chequeContext=null;
  if(v.paymentMethod==='cheque'){
   // A directly cleared legacy voucher is NOT a cheque lifecycle record.
   // Conservatively reject any duplicate number, even across banks.
   const checks=(await client.query("SELECT entity,record_id FROM sync_records WHERE workspace=$1 AND value IS NOT NULL AND entity IN ('cheques','vouchers') AND (lower(trim(value->>'chequeNumber'))=lower(trim($2::text)) OR entity='cheques' AND (value->>'sourceDocumentId'=$3 OR value->>'voucherId'=$3)) FOR UPDATE",[workspace,v.chequeNumber??'',id])).rows;
   chequeContext={registerMatches:checks.filter(r=>r.entity==='cheques').length,voucherMatches:checks.filter(r=>r.entity==='vouchers').length};
  }
  const linkedContext=await loadLinkedAmendmentContext(client,workspace,v,access);
  const command=buildVoucherAmendmentChanges({voucherRow:voucher,treasuryRows,journalRows,partyRows,accountRows,linkedContext,chequeContext,request,actor,now:new Date().toISOString()},workspace);
  return service.pushInTx(workspace,command,actor,client,null,false,null,null,null,false,false,null,null,null,null,null,
   {voucherId:id,commandId:command.id,changes:command.changes});
 });
}
