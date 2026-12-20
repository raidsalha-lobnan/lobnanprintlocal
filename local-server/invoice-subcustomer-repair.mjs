import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {invoiceAmounts,minor,counterpartyType} from './invoice-revision-ledger.mjs';
import {SyncService} from './sync-service.mjs';

const changes=e=>e?.changes||[];
const invoiceChange=(e,id)=>changes(e).find(c=>c.entity==='invoices'&&c.id===id);
import {staleSubCustomerRevision,subCustomerRevisionIntent} from './invoice-subcustomer-history.mjs';

/** Only a proved, most recent atomic clearing is auto-repairable. It already
 * applied the correct debtor deltas; replaying it would move money twice. */
export function proveSubCustomerRepair(row,events,priorPartyRows,linkedDocuments=[]){
 const inv=row.value,id=row.record_id;
 if(!staleSubCustomerRevision(inv))return {status:'NOT_A_CANDIDATE'};
 const review=reason=>({status:'REVIEW',invoiceNumber:inv.invoiceNumber,reason});
 const intents=subCustomerRevisionIntent(inv);
 const intent=intents.at(-1), commandId=intent.id.slice('revision-'.length);
 if(!id||inv.id!==id||!inv.isOfficial||inv.isAccountingPosted!==true||
    counterpartyType(inv)!=='customer'||!inv.customerId||inv.customerId===inv.subCustomerId||
    String(inv.customCustomerText||'').trim()||linkedDocuments.length)
  return review('AMBIGUOUS_CUSTOMER_OR_LINKED_DOCUMENT');
 const ordered=events.slice().sort((a,b)=>Number(a.sequence)-Number(b.sequence));
 const latest=ordered.at(-1),previous=ordered.at(-2);
 const after=invoiceChange(latest,id),before=invoiceChange(previous,id);
 if(latest?.command_id!==commandId||!after||!before||
    Number(after.version)!==Number(row.version)||Number(before.version)+1!==Number(after.version)||
    Number(latest.sequence)<=Number(previous.sequence)||
    !isDeepStrictEqual(after.value,inv)||
    before.value?.subCustomerId!==inv.subCustomerId||
    before.value.customerId!==inv.customerId||counterpartyType(before.value)!=='customer')
  return review('LATEST_EVENT_NOT_PROVEN');
 // Any earlier stale clear may have already moved the same debt; never guess.
 if(ordered.slice(0,-1).some(e=>staleSubCustomerRevision(invoiceChange(e,id)?.value)))
  return review('EARLIER_STALE_CLEAR_REQUIRES_RECONCILIATION');
 let oldDebt,newDebt;
 try{oldDebt=invoiceAmounts(before.value).outstanding;newDebt=invoiceAmounts(inv).outstanding;}
 catch{return review('INVALID_AMOUNTS');}
 const expected=new Map([[inv.subCustomerId,-oldDebt],[inv.customerId,newDebt]].filter(([,n])=>n!==0));
 const partyChanges=changes(latest).filter(c=>c.entity==='parties');
 if(partyChanges.length!==expected.size)return review('PARTY_DELTA_CARDINALITY');
 for(const change of partyChanges){
  const prior=priorPartyRows.find(p=>p.id===change.id);
  if(!expected.has(change.id)||!prior?.value||!change.value||
     Number(prior.version)+1!==Number(change.version))return review('PARTY_BASELINE_NOT_PROVEN');
  try{
   if(minor(change.value.balance)-minor(prior.value.balance)!==expected.get(change.id))
    return review('PARTY_DELTA_NOT_PROVEN');
  }catch{return review('INVALID_PARTY_BALANCE');}
 }
 return {status:'VERIFIED',invoiceNumber:inv.invoiceNumber,id,version:Number(row.version),
  sourceCommandId:commandId,oldSubCustomerId:inv.subCustomerId,
  oldDebt:oldDebt/100,newDebt:newDebt/100};
}
export function repairedSubCustomerValue(row,proof,now){
 if(proof.status!=='VERIFIED'||proof.id!==row.record_id||proof.version!==Number(row.version))
  throw Error('SUBCUSTOMER_REPAIR_PROOF_MISMATCH');
 const value={...row.value,updatedAt:now};
 for(const key of ['subCustomerId','subCustomerName','subCustomerPhone','customCustomerText'])delete value[key];
 value.statusHistory=[...(row.value.statusHistory||[]),{
  id:'ownership-repair-'+proof.sourceCommandId,createdAt:now,date:now.slice(0,10),
  userName:'معالجة مركزية',previousStatus:value.workflowStatus||'new',
  newStatus:value.workflowStatus||'new',
  notes:'تصحيح ارتباط الزبون الفرعي فقط بعد إثبات الترحيل السابق؛ دون قيود أو مخزون أو أرصدة جديدة',
  ownershipRepair:{sourceCommandId:proof.sourceCommandId,previousSubCustomerId:proof.oldSubCustomerId}
 }];
 return value;
}
async function loadProof(client,workspace,row){
 const id=row.record_id;
 const events=(await client.query("SELECT sequence,command_id,changes FROM sync_events WHERE workspace=$1 AND changes @> $2::jsonb ORDER BY sequence",[workspace,JSON.stringify([{entity:'invoices',id}])])).rows;
 const latest=events.at(-1);
 const intent=subCustomerRevisionIntent(row.value).at(-1);
 const requestId=intent?.id.slice('revision-'.length);
 const receipt=(await client.query("SELECT receipt FROM sync_invoice_revision_requests WHERE workspace=$1 AND invoice_id=$2 AND request_id=$3",[workspace,id,requestId])).rows[0]?.receipt;
 if(!receipt||receipt.commandId!==requestId||!isDeepStrictEqual(receipt.changes,latest?.changes))
  return {status:'REVIEW',invoiceNumber:row.value.invoiceNumber,reason:'REVISION_RECEIPT_NOT_PROVEN'};
 const priorPartyRows=[];
 for(const change of changes(latest).filter(c=>c.entity==='parties')){
  const before=(await client.query("SELECT changes FROM sync_events WHERE workspace=$1 AND sequence<$2 AND changes @> $3::jsonb ORDER BY sequence DESC LIMIT 1",[workspace,latest.sequence,JSON.stringify([{entity:'parties',id:change.id}])])).rows[0];
  const prior=changes(before).find(c=>c.entity==='parties'&&c.id===change.id);
  if(prior)priorPartyRows.push(prior);
 }
 const linked=(await client.query("SELECT entity,record_id FROM sync_records WHERE workspace=$1 AND entity IN ('vouchers','salesReturns','printOrders','debtClearings') AND value IS NOT NULL AND (value->>'invoiceId'=$2 OR value->>'referenceInvoiceId'=$2 OR value->>'sourceInvoiceId'=$2 OR value->>'associatedInvoiceId'=$2 OR value->>'relatedDocId'=$2 OR value->>'referenceId'=$2) LIMIT 1",[workspace,id])).rows;
 return proveSubCustomerRepair(row,events,priorPartyRows,linked);
}
export async function runSubCustomerRepair(pool,{workspace='lobnan_main',apply=false}={}){
 if(workspace!=='lobnan_main'&&!(process.env.TEST_DATABASE_URL&&/^ci-[a-z0-9-]+$/.test(workspace)))throw Error('SUBCUSTOMER_REPAIR_WORKSPACE_INVALID');
 if(apply&&(process.env.SUBCUSTOMER_REPAIR_ALL_DEVICES_SYNCED!=='YES'||process.env.SUBCUSTOMER_REPAIR_APPROVAL!=='VERIFIED-ONLY'))
  throw Error('SUBCUSTOMER_REPAIR_REQUIRES_SYNC_AND_LOCAL_APPROVAL');
 const service=new SyncService(pool);
 const execute=async client=>{
  if(apply){
   const lock=await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
   if(lock.rows.length!==1)throw Error('SUBCUSTOMER_REPAIR_WORKSPACE_NOT_FOUND');
  }
  const rows=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND value IS NOT NULL AND COALESCE(value->>'subCustomerId','')<>''",[workspace])).rows;
  const result=[];
  for(const row of rows.filter(r=>staleSubCustomerRevision(r.value))){
   const proof=await loadProof(client,workspace,row);
   if(!apply||proof.status!=='VERIFIED'){result.push(proof);continue;}
   const commandId='subcustomer-repair-'+createHash('sha256').update(row.record_id+'|'+proof.sourceCommandId).digest('hex');
   const repaired=repairedSubCustomerValue(row,proof,new Date().toISOString());
   const receipt=await service.pushInTx(workspace,{id:commandId,workspaceId:workspace,
    changes:[{entity:'invoices',id:row.record_id,expectedVersion:proof.version,value:repaired}]},null,client,row.record_id);
   if(receipt.changes.length!==1||receipt.changes[0].entity!=='invoices'||receipt.changes[0].id!==row.record_id||receipt.changes[0].value?.subCustomerId)
    throw Error('SUBCUSTOMER_REPAIR_UNEXPECTED_WRITES');
   result.push({...proof,status:'APPLIED'});
  }
  return {readOnly:!apply,scanned:rows.length,results:result};
 };
 if(apply)return service.withTx(execute);
 const client=await pool.connect();
 try{await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const result=await execute(client);await client.query('COMMIT');return result;
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}
 finally{client.release();}
}
