import {InputError} from './sync-domain.mjs';
import {buildTreasuryTransferPosting,treasuryTransferCommandId} from './treasury-transfer-builder.compiled.mjs';
const fail=(message,detail)=>{throw new InputError(message,409,detail)};
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
export async function validateTreasuryTransferCommand(client,workspace,command){
 const requested=command.id.startsWith('treasury-transfer-');
 const transferJournals=command.changes.filter(c=>c.entity==='journalEntries'&&c.value?.referenceType==='transfer');
 const treasuryUpdates=command.changes.filter(c=>c.entity==='treasuries');
 if(!requested&&!transferJournals.length&&!treasuryUpdates.some(c=>(c.value?.transactions||[]).some(t=>t.referenceType==='transfer')))return;
 if(!requested){
  if(transferJournals.some(c=>c.expectedVersion===0))fail('TREASURY_TRANSFER_REQUIRES_ATOMIC_CLIENT');
  for(const c of treasuryUpdates){
   const transfers=(c.value?.transactions||[]).filter(t=>t.referenceType==='transfer');
   if(!transfers.length)continue;
   const previous=(await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='treasuries' AND record_id=$2",[workspace,c.id])).rows[0]?.value;
   const ids=new Set((previous?.transactions||[]).map(t=>t.id));
   if(transfers.some(t=>!ids.has(t.id)))fail('TREASURY_TRANSFER_REQUIRES_ATOMIC_CLIENT');
  }
  return;
 }
 if(transferJournals.length!==1)fail('TREASURY_TRANSFER_JOURNAL_REQUIRED');
 const root=transferJournals[0].value,r=root.treasuryTransferRequest;
 if(root.treasuryTransferVersion!==1||!r||treasuryTransferCommandId(r)!==command.id)fail('TREASURY_TRANSFER_REQUEST_INVALID');
 const db=(await client.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL",[workspace,['treasuries','accounts','journalEntries']])).rows;
 const rows={treasuries:[],accounts:[],journalEntries:[]};
 for(const v of db)if(v.value?._deleted!==true)rows[v.entity].push({id:v.record_id,value:v.value,version:Number(v.version)});
 let expected;try{expected=buildTreasuryTransferPosting(rows,r)}catch(e){fail('TREASURY_TRANSFER_RECALCULATION_FAILED',{reason:String(e.message||e)})}
 if(expected.length!==command.changes.length)fail('TREASURY_TRANSFER_EFFECT_COUNT');
 for(const c of expected){
  const actual=command.changes.find(x=>x.entity===c.entity&&x.id===c.id),version=rows[c.entity].find(x=>x.id===c.id)?.version||0;
  if(!actual||actual.expectedVersion!==version||!equal(actual.value,c.value))fail('TREASURY_TRANSFER_EFFECT_MISMATCH',{entity:c.entity,id:c.id});
 }
}
