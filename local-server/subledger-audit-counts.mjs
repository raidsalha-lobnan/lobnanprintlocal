import {runWorkspaceReadOnlyAudit} from './operational-health-audit.mjs';

// Administrative, explicitly requested, count-only snapshot. It reuses the
// existing read-only financial-chain audit and never returns private rows.
const entityBuckets=[
  'accounts','parties','treasuries','vouchers','inventory',
  'stockMovements','invoices','purchases','expenses','payrollSheets','other'
];
const finiteCount=n=>Number.isSafeInteger(n)&&n>=0?n:0;

export function summarizeSubledgerAuditCounts(report){
  const chain=report?.financialChains;
  if(!chain||!Array.isArray(chain.problems)||!Array.isArray(report?.issues))
    throw Error('SUBLEDGER_AUDIT_SOURCE_INVALID');
  const findingsByEntity=Object.fromEntries(entityBuckets.map(key=>[key,0]));
  for(const issue of chain.problems){
    const key=entityBuckets.includes(issue.entity)?issue.entity:'other';
    findingsByEntity[key]++;
  }
  const records=report?.counts||{};
  return {
    ok:true,readOnly:true,source:'PostgreSQL repeatable-read operational snapshot',
    counts:{
      accounts:finiteCount(records.accounts),
      parties:finiteCount(records.parties),
      journalEntries:finiteCount(records.journalEntries),
      invoices:finiteCount(records.invoices),
      vouchers:finiteCount(records.vouchers),
      treasuries:finiteCount(records.treasuries),
      inventory:finiteCount(records.inventory),
      stockMovements:finiteCount(records.stockMovements),
      purchases:finiteCount(records.purchases),
      operationalFindings:finiteCount(report.issueCount),
      financialChainFindings:finiteCount(chain.issueCount),
      highFinancialFindings:finiteCount(chain.byLevel?.high),
      reviewFinancialFindings:finiteCount(chain.byLevel?.review),
      findingsByEntity
    },
    // These audits find known exceptions. Zero findings cannot certify that
    // every historical source and every subsidiary balance was reconciled.
    readyForProduction:false,
    completeHistoricalReconciliation:false,
    reconciledAllSubsidiaryBalances:false,
    allDeviceOutboxesReviewed:false,
    noFinancialRecordPayloadReturned:true
  };
}

export async function readSubledgerAuditCountsReadOnly(pool,workspace){
  if(typeof workspace!=='string'||!workspace||workspace.length>180)
    throw Error('SUBLEDGER_AUDIT_WORKSPACE_INVALID');
  const full=await runWorkspaceReadOnlyAudit(pool,workspace);
  return summarizeSubledgerAuditCounts(full);
}
