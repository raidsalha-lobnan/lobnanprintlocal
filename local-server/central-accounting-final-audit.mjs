import {readSubledgerAuditCountsReadOnly} from './subledger-audit-counts.mjs';
import {readCentralFinancialReadiness} from './central-financial-readiness.mjs';
import {readManualJournalLedgerReadiness} from './manual-journal-ledger-readiness.mjs';

const REPAIR_COMMAND='verified-card-cache-reconcile-inv-00001178-v1';
const allowedKinds=new Set([
 'CUSTOMER_CARD_DISCREPANCY','PARTY_CONTROL_ACCOUNT_MISMATCH',
 'PARTY_CONTROL_CLASSIFICATION_REVIEW','GL_CARD_DISCREPANCY',
 'UNBALANCED_JOURNAL','INVOICE_SALES_JOURNAL_CARDINALITY',
 'VOUCHER_JOURNAL_CARDINALITY','VOUCHER_TREASURY_CARDINALITY',
 'VOUCHER_TREASURY_POSTING_MISMATCH','RECEIPT_AR_MISMATCH',
 'VOUCHER_PARTY_ALLOCATION_MISMATCH','PAYMENT_SETTLEMENT_MISMATCH'
]);
const int=n=>Number.isSafeInteger(Number(n))&&Number(n)>=0?Number(n):0;
const countKinds=(arr)=>Object.fromEntries([...allowedKinds].sort()
  .map(kind=>[kind,int(arr?.find(row=>row.kind===kind)?.count)]));
const isMoney=n=>typeof n==='number'&&Number.isFinite(n)&&
  Number.isSafeInteger(Math.round(n*100))&&Math.abs(Math.round(n*100)-n*100)<0.00001;

export function summarizeCentralAccountingGate({
 first,second,subledger,financial,manual,repairReceipt,repairCard
}){
 if(!subledger?.readOnly||!financial?.readOnly||!manual?.readOnly||
    !subledger?.noFinancialRecordPayloadReturned||
    !manual?.noFinancialRecordPayloadReturned||
    !subledger?.counts||!financial?.counts||!manual?.counts||
    !Number.isSafeInteger(Number(first?.next_sequence))||
    !Number.isSafeInteger(Number(second?.next_sequence)))
  throw Error('CENTRAL_GATE_SOURCE_INCOMPLETE');
 const eventCursorStable=String(first.next_sequence)===String(second.next_sequence);
 const eventHeadMatchesWorkspaceCursor=Number(second.next_sequence)===
   Number(second.last_sequence??0);
 const repairChanges=repairReceipt?.changes;
 const repairFormat=Array.isArray(repairChanges)&&repairChanges.length===1&&
   repairChanges[0].entity==='parties'&&
   typeof repairChanges[0].id==='string'&&
   repairChanges[0].value?.balanceReconciliations?.some?.(r=>r.id===REPAIR_COMMAND)===true;
 const repaired=repairFormat&&repairCard?.record_id===repairChanges[0].id&&
   isMoney(repairCard?.value?.balance)&&
   isMoney(repairChanges[0].value.balance)&&
   repairCard.value.balance===repairChanges[0].value.balance;
 const types=countKinds(subledger.counts.financialFindingTypes);
 const m=manual.counts;
 const mismatch=types.CUSTOMER_CARD_DISCREPANCY+
   types.PARTY_CONTROL_ACCOUNT_MISMATCH+types.GL_CARD_DISCREPANCY;
 const financialRisks=int(subledger.counts.highFinancialFindings)+
   int(financial.counts.unpostedWithPayment)+
   int(financial.counts.unpostedReadyOrDelivered)+
   int(m.mismatchedEligibleAccounts)+int(m.protectedDifferentFromJournalNet)+
   int(m.unbalancedJournalEntries)+int(m.malformedJournalEntries)+
   int(m.orphanAccountCodes);
 const inconclusive=!eventCursorStable||!eventHeadMatchesWorkspaceCursor||
   !repaired||financialRisks>0||int(subledger.counts.reviewFinancialFindings)>0;
 return {
  audit:'UNIFIED_CENTRAL_ACCOUNTING_GATE_READ_ONLY',
  readOnly:true,
  snapshotStableAcrossSubAudits:eventCursorStable,
  eventHeadMatchesWorkspaceCursor,
  previousOneCaseRepairPublishedAndCurrent:!!repaired,
  counts:{
   invoices:int(subledger.counts.invoices),
   parties:int(subledger.counts.parties),
   journalEntries:int(subledger.counts.journalEntries),
   vouchers:int(subledger.counts.vouchers),
   financialChainFindings:int(subledger.counts.financialChainFindings),
   highFinancialFindings:int(subledger.counts.highFinancialFindings),
   reviewFinancialFindings:int(subledger.counts.reviewFinancialFindings),
   operationalFindings:int(subledger.counts.operationalFindings),
   customerAndControlMismatchFindings:mismatch,
   customerAndControlClassificationReview:types.PARTY_CONTROL_CLASSIFICATION_REVIEW,
   unpostedInvoices:int(financial.counts.unpostedInvoices),
   unpostedWithPayment:int(financial.counts.unpostedWithPayment),
   unpostedReadyOrDelivered:int(financial.counts.unpostedReadyOrDelivered),
   manualEligibleAccountMismatches:int(m.mismatchedEligibleAccounts),
   protectedAccountJournalMismatches:int(m.protectedDifferentFromJournalNet),
   invalidOrUnbalancedJournals:int(m.malformedJournalEntries)+
     int(m.unbalancedJournalEntries),
   orphanJournalAccountCodes:int(m.orphanAccountCodes),
   financialFindingKinds:subledger.counts.financialFindingTypes,
   operationalFindingKinds:subledger.counts.operationalFindingTypes
  },
  nextAction:inconclusive?'REVIEW_SERVER_FINDINGS':'VERIFY_DEVICE_OUTBOXES_AND_REAL_UI',
  // Even a clean PostgreSQL audit cannot prove local outboxes are empty,
  // nor that every legacy counterparty/subcustomer was reconciled.
  allDeviceOutboxesReviewed:false,
  reconciledAllHistoricalSubsidiaryBalances:false,
  approvedForAccountingCutover:false,
  requiresNoAutomaticWrite:true,
  noNamesIdsAmountsOrCredentialsReturned:true
 };
}
export async function runCentralAccountingGate(pool,workspace='lobnan_main',{
 readSubledger=readSubledgerAuditCountsReadOnly,
 readFinancial=readCentralFinancialReadiness,
 readManual=readManualJournalLedgerReadiness
}={}){
 if(workspace!=='lobnan_main'&&!/^ci-central-gate-[a-z0-9-]{6,80}$/.test(workspace))
  throw Error('CENTRAL_GATE_WORKSPACE_DENIED');
 const getHead=async()=>{
  const w=(await pool.query(
   'SELECT next_sequence FROM sync_workspaces WHERE id=$1',[workspace])).rows;
  if(w.length!==1)throw Error('CENTRAL_GATE_WORKSPACE_NOT_FOUND');
  const last=(await pool.query(
   'SELECT COALESCE(MAX(sequence),0) AS last_sequence FROM sync_events WHERE workspace=$1',
   [workspace])).rows[0];
  return {...w[0],last_sequence:last?.last_sequence??0};
 };
 const first=await getHead();
 const subledger=await readSubledger(pool,workspace);
 const financial=await readFinancial(pool,workspace);
 const manual=await readManual(pool,workspace);
 const matches=(await pool.query(
  'SELECT receipt FROM sync_commands WHERE workspace=$1 AND command_id=$2',
  [workspace,REPAIR_COMMAND])).rows;
 if(matches.length>1)throw Error('CENTRAL_GATE_REPAIR_DUPLICATE');
 const repairReceipt=matches[0]?.receipt;
 const change=repairReceipt?.changes;
 const id=Array.isArray(change)&&change.length===1&&change[0].entity==='parties'
   ?change[0].id:null;
 const cards=id?(await pool.query(
  "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",
  [workspace,id])).rows:[];
 const second=await getHead();
 return summarizeCentralAccountingGate({
  first,second,subledger,financial,manual,
  repairReceipt,repairCard:cards.length===1?cards[0]:null
 });
}
