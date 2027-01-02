import type {SyncCommand} from './types';

/** Only the old snapshot/version conflict of an immutable opening correction
 * qualifies. Accounting-evidence, permission and ambiguous errors stay held. */
export function isRecoverablePartyOpening(command:SyncCommand):boolean{
 if(!['conflict','rejected'].includes(command.status)||(command.autoRecoveryAttempts??0)>0||
    String(command.error||'').startsWith('PARTY_OPENING_RECOVERY_REVIEW:')||!/\b(?:VERSION_CONFLICT|PARTY_OPENING_EFFECT_MISMATCH)\b/.test(command.error||'')||
    !command.id.startsWith('party-opening-')||command.atomicInvoiceId||command.invoiceRevision||
    command.documentRecovery||command.settlementDateCorrection)return false;
 const journals=command.changes.filter(c=>c.entity==='journalEntries');
 const root=journals[0]?.value as any,request=root?.partyOpeningRequest;
 return journals.length===1&&journals[0].expectedVersion===0&&root?.referenceType==='party_opening'&&
   root.partyOpeningVersion===2&&request?.kind==='correct'&&command.id==='party-opening-'+request.id&&
   journals[0].id==='je-party-opening-'+request.id&&
   command.changes.filter(c=>c.entity==='parties').length===1&&
   command.changes.some(c=>c.entity==='parties'&&c.id===request.partyId&&c.expectedVersion>0)&&
   command.changes.every(c=>c.value!==null&&['parties','accounts','inventory','journalEntries'].includes(c.entity));
}

const canonical=(v:any):any=>Array.isArray(v)?v.map(canonical):
 v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;

/** Rebased account/party snapshots can differ; the original journal cannot.
 * A partial/mismatched response never acknowledges a financial command. */
export function completePartyOpeningReceipt(command:SyncCommand,changes:readonly import('./types').AppliedChange[]):boolean{
 if(!command.id.startsWith('party-opening-'))return true;
 return changes.length>=command.changes.length&&command.changes.every(c=>{
  const matches=changes.filter(x=>x.entity===c.entity&&x.id===c.id);
  if(matches.length!==1||!matches[0].value||!Number.isSafeInteger(matches[0].version)||matches[0].version<=c.expectedVersion)return false;
  return c.entity!=='journalEntries'||JSON.stringify(canonical(matches[0].value))===JSON.stringify(canonical(c.value));
 });
}
