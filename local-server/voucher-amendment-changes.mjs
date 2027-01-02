import {createHash} from 'node:crypto';
import {InputError,validateCommand} from './sync-domain.mjs';
import {planVoucherAmendment,amendmentFacts} from './voucher-amendment-plan.mjs';
import {verifyVoucherTreasuryBook} from './voucher-treasury-revision.mjs';

const fail=code=>{throw new InputError('VOUCHER_AMEND_'+code,409);};
const minor=n=>{
 if(typeof n!=='number'||!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))||
    Math.abs(n*100-Math.round(n*100))>1e-5)fail('MONEY_INVALID');
 return Math.round(n*100);
};
const add=(a,b)=>{const n=minor(a)+minor(b);if(!Number.isSafeInteger(n))fail('MONEY_INVALID');return n/100;};
const one=(rows,fn)=>{const rs=rows.filter(fn);if(rs.length!==1)fail('SOURCE_NOT_UNIQUE');return rs[0];};
const versioned=(entity,row,value)=>({entity,id:row.record_id,expectedVersion:Number(row.version),value});
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
export const amendmentRequestFingerprint=request=>createHash('sha256').update(JSON.stringify(canonical({
 voucherId:request.voucherId,expectedVersion:request.expectedVersion,commandId:request.commandId,patch:request.patch
}))).digest('hex');

/** Produce exact versioned writes. This is intentionally not exposed to
 * public push until the SQL authorization and all dependent read projections
 * are integrated. No source row is rewritten except mutable balance cards. */
export function buildVoucherAmendmentChanges(input,workspace){
 const {voucherRow,treasuryRows,partyRows,accountRows,request}=input;
 const plan=planVoucherAmendment(input);
 if(plan.kind!=='financial')fail('USE_ADMINISTRATIVE_ROUTE');
 const newJournals=[...plan.journalReversals,plan.journalReplacement];
 const movements=[...plan.treasuryReversals,plan.treasuryReplacement];
 const source=voucherRow.value;
 const history={commandId:request.commandId,expectedVersion:request.expectedVersion,actor:input.actor,at:input.now,
  requestFingerprint:amendmentRequestFingerprint(request),
  before:amendmentFacts(source),after:amendmentFacts(plan.voucher),
  reversesJournalIds:plan.journalReversals.map(j=>j.reversesJournalId),
  reversesTransactionIds:plan.treasuryReversals.map(t=>t.originalTransactionId)};
 const updated={...plan.voucher,voucherRevisionHistory:[...(source.voucherRevisionHistory||[]),history]};
 const changes=[versioned('vouchers',voucherRow,updated)];
 for(const j of newJournals)changes.push({entity:'journalEntries',id:j.id,expectedVersion:0,value:j});
 for(const [id,delta] of Object.entries(plan.treasuryDeltas)){
  const row=one(treasuryRows,r=>r.record_id===id),v=row.value,held=verifyVoucherTreasuryBook(v);
  const fresh=movements.filter(x=>x.treasuryId===id);
  if(!fresh.length||new Set(fresh.map(t=>t.id)).size!==fresh.length||
     fresh.some(t=>(v.transactions||[]).some(old=>old.id===t.id)))fail('MOVEMENT_ID_ALREADY_USED');
  let balance=v.balance;const native={...held};
  const appended=[];
  // All events are committed together. Record deposits before withdrawals
  // so a date-only change cannot create a transient negative running balance.
  for(const t of [...fresh].sort((a,b)=>b.baseAmount-a.baseAmount)){
   const c=t.currency||'ILS',sign=t.type==='deposit'?1:-1;
   balance=add(balance,t.baseAmount);native[c]=add(native[c]??0,sign*t.amount);
   if(balance<0||native[c]<0)fail('INSUFFICIENT_TREASURY_BALANCE');
   appended.unshift({...t,balanceAfter:balance,balanceAfterCurrency:native[c]});
  }
  if(balance!==add(v.balance,delta)||Object.entries(plan.nativeDeltas[id]).some(([c,n])=>native[c]!==add(held[c]??0,n)))fail('TREASURY_DELTA_MISMATCH');
  const value={...v,balance,currencyBalances:native,transactions:[...appended,...(v.transactions||[])]};
  verifyVoucherTreasuryBook(value);
  changes.push(versioned('treasuries',row,value));
 }
 for(const [id,delta] of Object.entries(plan.partyDeltas)){
  if(!delta)continue;
  const row=one(partyRows,r=>r.record_id===id);
  changes.push(versioned('parties',row,{...row.value,balance:add(row.value.balance,delta)}));
 }
 for(const [code,delta] of Object.entries(plan.accountDeltas)){
  if(!delta)continue;
  const row=one([...accountRows,...plan.newAccounts],r=>r.value.code===code);
  changes.push(versioned('accounts',row,{...row.value,balance:add(row.value.balance,delta)}));
 }
 if(plan.linkedChange)changes.push(plan.linkedChange);
 // Strip undefined fields before fingerprinting; same JSON is sent to SQL.
 const command=JSON.parse(JSON.stringify({id:request.commandId,workspaceId:workspace,changes}));
 validateCommand(command,workspace);
 return command;
}
