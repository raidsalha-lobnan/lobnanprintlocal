import {miniCurrencies} from './telegram-mini-financial-options.mjs';
import {InputError} from './sync-domain.mjs';
import {buildStandaloneTreasuryPosting,standaloneTreasuryCommandId} from './treasury-transfer-builder.compiled.mjs';
const fail=(message,detail)=>{throw new InputError(message,409,detail)};
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
export async function validateStandaloneTreasuryCommand(client,workspace,command){
 const requested=command.id.startsWith('treasury-standalone-');
 const marked=command.changes.filter(c=>['vouchers','journalEntries'].includes(c.entity)&&(c.value?.treasuryStandaloneVersion!==undefined||c.value?.relatedDocType==='treasury_standalone'));
 if(!requested){
  if(marked.some(c=>c.expectedVersion===0))fail('TREASURY_STANDALONE_REQUIRES_ATOMIC_CLIENT');
  // Old standalone client requests cannot silently become customer receipts.
  if(command.changes.some(c=>c.entity==='vouchers'&&c.expectedVersion===0&&c.value?.partyId==='treasury-party'&&/^(DEP|WTH)-/.test(c.value?.voucherNumber||'')))fail('TREASURY_STANDALONE_REQUIRES_ATOMIC_CLIENT');
  return false;
 }
 const roots=marked.filter(c=>c.entity==='journalEntries'&&c.value?.treasuryStandaloneVersion===1),request=roots[0]?.value?.treasuryStandaloneRequest;
 if(roots.length!==1||!request||standaloneTreasuryCommandId(request)!==command.id)fail('TREASURY_STANDALONE_REQUEST_INVALID');
 const q=await client.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL",[workspace,['treasuries','accounts','vouchers','journalEntries','settings']]);
 const rows={treasuries:[],accounts:[],vouchers:[],journalEntries:[],settings:[]};
 for(const r of q.rows)if(r.value?._deleted!==true)rows[r.entity].push({id:r.record_id,version:Number(r.version),value:r.value});
 const settings=rows.settings.find(r=>r.id==='global')?.value||rows.settings.find(r=>r.id==='workspace-settings')?.value||{};
 if(!miniCurrencies(settings).some(c=>c.code===request.currencyCode))fail('TREASURY_STANDALONE_CURRENCY_NOT_ENABLED');
 let expected;try{expected=buildStandaloneTreasuryPosting(rows,request)}catch(e){fail('TREASURY_STANDALONE_RECALCULATION_FAILED',{reason:String(e.message||e)})}
 if(expected.length!==command.changes.length)fail('TREASURY_STANDALONE_EFFECT_COUNT');
 for(const c of expected){
  const actual=command.changes.find(a=>a.entity===c.entity&&a.id===c.id),version=rows[c.entity].find(x=>x.id===c.id)?.version||0;
  if(!actual||actual.expectedVersion!==version||!equal(actual.value,c.value))fail('TREASURY_STANDALONE_EFFECT_MISMATCH',{entity:c.entity,id:c.id});
 }
 return true;
}

export function assertStandaloneEvidence(entity,previous,value,authorized){
 if(authorized)return;
 if(['vouchers','journalEntries'].includes(entity)&&(previous?.treasuryStandaloneVersion||value?.treasuryStandaloneVersion||previous?.relatedDocType==='treasury_standalone'||value?.relatedDocType==='treasury_standalone')&&!equal(previous,value))fail('TREASURY_STANDALONE_EVIDENCE_IMMUTABLE');
 if(entity==='treasuries'){
  const before=(previous?.transactions||[]).filter(t=>t.treasuryStandaloneVersion===1),after=(value?.transactions||[]).filter(t=>t.treasuryStandaloneVersion===1);
  if(!equal(before,after))fail('TREASURY_STANDALONE_EVIDENCE_IMMUTABLE');
 }
}
