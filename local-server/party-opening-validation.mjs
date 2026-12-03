import {InputError} from './sync-domain.mjs';
import {buildPartyOpeningPosting,partyOpeningCommandId,signedPartyOpening} from './party-opening-builder.compiled.mjs';
const fail=(reason,detail)=>{throw new InputError(reason,409,detail)};
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const eq=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
export async function validatePartyOpeningCommand(client,workspace,command){
 const journals=command.changes.filter(c=>c.entity==='journalEntries'&&c.value?.referenceType==='party_opening');
 const requested=command.id.startsWith('party-opening-');
 if(!requested){
  if(journals.length)fail('PARTY_OPENING_REQUIRES_ATOMIC_COMMAND');
  for(const c of command.changes.filter(c=>c.entity==='parties')){
   const old=(await client.query('SELECT version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',[workspace,'parties',c.id])).rows[0]?.value;
   const fields=['openingBalance','initialBalance','openingBalanceType','openingBalanceDate','type'];
   if(old&&c.value&&!c.value._deleted&&fields.every(k=>eq(old[k]??null,c.value[k]??null)))continue;
   let amount,prior;try{amount=c.value?signedPartyOpening(c.value):0;prior=old?signedPartyOpening(old):0}catch(e){fail(e.message)}
   if(!old&&amount||old&&(amount!==prior||amount!==0&&(c.value?.type!==old.type||c.value?.openingBalanceDate!==old.openingBalanceDate)||(!c.value||c.value._deleted)&&prior!==0))fail('PARTY_OPENING_REQUIRES_ATOMIC_COMMAND');
  }
  return;
 }
 if(journals.length!==1||journals[0].expectedVersion!==0)fail('PARTY_OPENING_JOURNAL_REQUIRED');
 const root=journals[0].value,r=root.partyOpeningRequest;
 if(!r||root.partyOpeningVersion!==(r.kind==='correct'?2:1)||partyOpeningCommandId(r)!==command.id)fail('PARTY_OPENING_REQUEST_INVALID');
 const db=(await client.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL",[workspace,['parties','accounts','journalEntries',...(r.kind==='correct'&&r.correction?.profile?.specialPrices!==undefined?['inventory']:[])]])).rows;
 const rows={parties:[],accounts:[],journalEntries:[],inventory:[]};for(const x of db)rows[x.entity].push({id:x.record_id,version:Number(x.version),value:x.value});
 const newParty=r.kind==='new'?command.changes.find(c=>c.entity==='parties'&&c.id===r.partyId&&c.expectedVersion===0)?.value:undefined;
 let result;try{result=buildPartyOpeningPosting(rows,r,newParty)}catch(e){fail(e.message)}
 const expected=result.changes;
 // Rebuild only the validated profile fields and their price mirrors in the same opening command; no unrelated writes.
 if(expected.length!==command.changes.length)fail('PARTY_OPENING_EFFECT_COUNT');
 for(const c of expected){const actual=command.changes.find(x=>x.entity===c.entity&&x.id===c.id),version=rows[c.entity].find(x=>x.id===c.id)?.version||0;
  if(!actual||actual.expectedVersion!==version||!eq(actual.value,c.value))fail('PARTY_OPENING_EFFECT_MISMATCH',{entity:c.entity,id:c.id});
 }
}
