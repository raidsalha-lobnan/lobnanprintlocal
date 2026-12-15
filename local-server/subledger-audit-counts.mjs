import {runWorkspaceReadOnlyAudit} from './operational-health-audit.mjs';

// Administrative, explicitly requested, count-only snapshot. It reuses the
// existing read-only financial-chain audit and never returns private rows.
const entityBuckets=[
  'accounts','parties','treasuries','vouchers','inventory',
  'stockMovements','invoices','purchases','expenses','payrollSheets','other'
];
const finiteCount=n=>Number.isSafeInteger(n)&&n>=0?n:0;

// Only static, code-defined diagnostic types may leave the server. Record IDs,
// account names, amounts and even unexpected error/type strings stay private.
const approvedFinancialKinds=new Set([
  'INVALID_LEDGER_LINE','LEDGER_ACCOUNT_CODE_MISSING','UNBALANCED_JOURNAL',
  'JOURNAL_UNKNOWN_ACCOUNT','ACCOUNT_CARD_INVALID','GL_CARD_DISCREPANCY',
  'STOCK_ITEM_MISSING','STOCK_SOURCE_INVOICE_MISSING',
  'INVOICE_SALES_JOURNAL_CARDINALITY','INVOICE_COGS_JOURNAL_DUPLICATE',
  'INVOICE_REVENUE_MISMATCH','INVOICE_COUNTERPARTY_NOT_FOUND',
  'INVOICE_EMPLOYEE_TYPE_IMPLICIT','INVOICE_ITEM_NOT_FOUND',
  'ZERO_COST_PHYSICAL_INVOICE','HISTORICAL_COGS_EVIDENCE_INCOMPLETE',
  'VOUCHER_JOURNAL_CARDINALITY','VOUCHER_TREASURY_CARDINALITY',
  'VOUCHER_TREASURY_POSTING_MISMATCH','VOUCHER_PARTY_ALLOCATION_MISMATCH',
  'RECEIPT_AR_MISMATCH','PAYMENT_SETTLEMENT_MISMATCH',
  'VOUCHER_PARTY_MISSING','VOUCHER_TREASURY_MISSING',
  'CUSTOMER_CARD_DISCREPANCY','PURCHASE_SUPPLIER_NOT_FOUND',
  'PURCHASE_JOURNAL_NOT_FOUND','EXPENSE_CLEARING_EVIDENCE_MISSING',
  'EXPENSE_CLEARING_NATIVE_BALANCE_MISMATCH',
  'EXPENSE_SETTLEMENT_BALANCE_MISMATCH','EXPENSE_SETTLEMENT_EVIDENCE_MISSING',
  'EXPENSE_JOURNAL_NOT_FOUND','PAYROLL_JOURNAL_MISSING',
  'PAYROLL_ADVANCE_ALLOCATION_MISSING','PAYROLL_APPROVED_WITHOUT_ITEMS',
  'PAYROLL_EMPLOYEE_MISSING','APPROVED_PAYROLL_WITHOUT_PAYMENT_EVIDENCE',
  'EMPLOYEE_ADJUSTMENT_OWNER_MISSING','ADVANCE_RECOVERY_BALANCE_MISMATCH',
  'ADVANCE_DISBURSEMENT_VOUCHER_MISSING',
  'PARTY_CONTROL_CLASSIFICATION_REVIEW','PARTY_CONTROL_ACCOUNT_MISMATCH'
]);
const approvedOperationalKinds=new Set([
  'DUPLICATE_BUSINESS_CODE','DUPLICATE_INVOICE_NUMBER',
  'INVALID_INVOICE_TOTAL','INVALID_INVOICE_SUBTOTAL',
  'INVOICE_ITEM_SUM_DIFFERS_FROM_SUBTOTAL','INVOICE_HEADER_TOTAL_MISMATCH',
  'INVOICE_PARTY_REFERENCE_NOT_IN_PARTIES_OR_EMPLOYEES',
  'INVOICE_PRODUCT_REFERENCE_NOT_FOUND','INVALID_JOURNAL_LINES',
  'UNBALANCED_JOURNAL','JOURNAL_INVOICE_ID_NOT_FOUND',
  'POSTED_INVOICE_WITHOUT_LINKED_REVENUE',
  'MULTIPLE_SALES_JOURNALS_NEED_NET_RECONCILIATION',
  'MULTIPLE_COGS_JOURNALS_NEED_NET_RECONCILIATION',
  'STOCK_ITEM_REFERENCE_MISSING','INVALID_STOCK_QUANTITY',
  'EXPLICIT_STOCK_INVOICE_REFERENCE_MISSING'
]);
const countApprovedKinds=(items,field,allowlist,unknown)=>{
  const counts=new Map();
  for(const item of items){
    const kind=typeof item?.[field]==='string'&&allowlist.has(item[field])
      ?item[field]:unknown;
    counts.set(kind,(counts.get(kind)||0)+1);
  }
  return [...counts].sort(([a],[b])=>a.localeCompare(b,'en'))
    .map(([kind,count])=>({kind,count}));
};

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
      verifiedDeletedInvoices:finiteCount(report.verifiedDeletedInvoiceCount),
      unverifiedTombstoneRefs:finiteCount(report.missingInvoiceEvidence?.unverifiedTombstoneRefs),
      unverifiedSoftDeletedRefs:finiteCount(report.missingInvoiceEvidence?.unverifiedSoftDeletedRefs),
      noInvoiceRecordRefs:finiteCount(report.missingInvoiceEvidence?.noInvoiceRecordRefs),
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
      financialFindingTypes:countApprovedKinds(chain.problems,'kind',
        approvedFinancialKinds,'OTHER_FINANCIAL_FINDING'),
      operationalFindingTypes:countApprovedKinds(report.issues,'type',
        approvedOperationalKinds,'OTHER_OPERATIONAL_FINDING'),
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
