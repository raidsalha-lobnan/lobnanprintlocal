import {InputError} from './sync-domain.mjs';

// One on-demand PostgreSQL snapshot; return counts only, never names or amounts.
const accountTypes=new Set(['asset','expense','liability','equity','revenue']);
const controls=new Set([
  '1101','1102','1104','1201','1301','1302','2101','2190','3190',
  '4198','5298','4299','5299','1135','1136','1137','2185','2186'
]);
const cents=(n,negative=false)=>{
  if(typeof n!=='number'||!Number.isFinite(n)||(!negative&&n<0)||
     !Number.isSafeInteger(Math.round(n*100))||
     Math.abs(n*100-Math.round(n*100))>1e-6)return null;
  return Math.round(n*100);
};
const protectedAccount=a=>a?.isSystem===true||controls.has(String(a?.code||''));

export function summarizeManualJournalLedgerReadiness(records){
  const accounts=[],journals=[];
  for(const row of records||[]){
    if(!row?.value||row.value._deleted===true)continue;
    if(row.entity==='accounts')accounts.push(row);
    if(row.entity==='journalEntries')journals.push(row);
  }
  const counts={
    accountRecords:accounts.length,journalRecords:journals.length,
    eligibleAccounts:0,verifiedEligibleAccounts:0,mismatchedEligibleAccounts:0,
    invalidBalanceAccounts:0,protectedAccounts:0,duplicateAccountCodes:0,
    protectedMatchedJournalNet:0,protectedDifferentFromJournalNet:0,
    protectedWithoutJournalEvidence:0,protectedInvalidBalanceAccounts:0,
    protectedDuplicateCodeRecords:0,
    invalidAccountRecords:0,malformedJournalEntries:0,
    unbalancedJournalEntries:0,orphanAccountCodes:0
  };
  const codeAccounts=new Map(),journalNet=new Map(),orphanCodes=new Set();
  for(const row of accounts){
    const a=row.value;
    if(typeof a?.code!=='string'||!a.code.trim()||!accountTypes.has(a?.type)){
      counts.invalidAccountRecords++;continue;
    }
    const code=a.code.trim();
    const list=codeAccounts.get(code)||[];
    list.push(a);codeAccounts.set(code,list);
    if(protectedAccount(a))counts.protectedAccounts++;
  }
  for(const list of codeAccounts.values())
    if(list.length>1)counts.duplicateAccountCodes++;
  for(const row of journals){
    const lines=row.value?.lines;
    if(!Array.isArray(lines)||lines.length<2||lines.length>250){
      counts.malformedJournalEntries++;continue;
    }
    let debit=0,credit=0,invalid=false;
    const effects=[];
    for(const line of lines){
      const code=typeof line?.accountCode==='string'?line.accountCode.trim():'';
      const d=cents(line?.debit),c=cents(line?.credit);
      if(!code||d===null||c===null||(d===0&&c===0)||(d>0&&c>0)){
        invalid=true;break;
      }
      debit+=d;credit+=c;
      if(!Number.isSafeInteger(debit)||!Number.isSafeInteger(credit)){
        invalid=true;break;
      }
      effects.push([code,d-c]);
    }
    if(invalid){counts.malformedJournalEntries++;continue;}
    if(debit===0||debit!==credit){counts.unbalancedJournalEntries++;continue;}
    for(const [code,net] of effects){
      if(!codeAccounts.has(code))orphanCodes.add(code);
      const next=(journalNet.get(code)||0)+net;
      if(!Number.isSafeInteger(next))
        throw new InputError('MANUAL_JOURNAL_READINESS_INTEGER_OVERFLOW',422);
      journalNet.set(code,next);
    }
  }
  counts.orphanAccountCodes=orphanCodes.size;
  for(const [code,list] of codeAccounts.entries()){
    if(list.length!==1){
      counts.protectedDuplicateCodeRecords+=list.filter(protectedAccount).length;
      continue;
    }
    const account=list[0];
    if(protectedAccount(account)){
      // Snapshot-only; this does not validate subordinate cash/party/stock ledgers.
      const actual=cents(account.balance,true);
      if(actual===null)counts.protectedInvalidBalanceAccounts++;
      else if(!journalNet.has(code))counts.protectedWithoutJournalEvidence++;
      else{
        const sign=account.type==='asset'||account.type==='expense'?1:-1;
        if(actual===sign*journalNet.get(code))
          counts.protectedMatchedJournalNet++;
        else counts.protectedDifferentFromJournalNet++;
      }
      continue;
    }
    counts.eligibleAccounts++;
    const actual=cents(account.balance,true);
    if(actual===null){counts.invalidBalanceAccounts++;continue;}
    const sign=account.type==='asset'||account.type==='expense'?1:-1;
    if(actual!==sign*(journalNet.get(code)||0))
      counts.mismatchedEligibleAccounts++;
    else counts.verifiedEligibleAccounts++;
  }
  const unresolved=counts.mismatchedEligibleAccounts+counts.invalidBalanceAccounts+
    counts.duplicateAccountCodes+counts.invalidAccountRecords+
    counts.malformedJournalEntries+counts.unbalancedJournalEntries+
    counts.orphanAccountCodes;
  return {
    ok:true,readOnly:true,source:'PostgreSQL repeatable-read snapshot',counts,
    ledgerBaselinesMatch:counts.eligibleAccounts>0&&unresolved===0,
    readyForProduction:false,
    requiresAllDeviceLegacyQueueReview:true,
    requiresApprovedAccountingCutover:true,
    noFinancialRecordPayloadReturned:true
  };
}

export async function readManualJournalLedgerReadiness(pool,workspace){
  if(typeof workspace!=='string'||!workspace||workspace.length>180)
    throw new InputError('MANUAL_JOURNAL_READINESS_WORKSPACE_INVALID',422);
  const client=await pool.connect();
  let active=false;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    active=true;
    const result=await client.query(
      'SELECT entity,record_id,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL ORDER BY entity,record_id LIMIT 25001',
      [workspace,['accounts','journalEntries']]
    );
    if(result.rows.length>25000)
      throw new InputError('MANUAL_JOURNAL_READINESS_LIMIT_EXCEEDED',422);
    const report=summarizeManualJournalLedgerReadiness(result.rows);
    await client.query('COMMIT');
    active=false;
    return report;
  }catch(error){
    if(active)await client.query('ROLLBACK').catch(()=>{});
    throw error;
  }finally{client.release();}
}
