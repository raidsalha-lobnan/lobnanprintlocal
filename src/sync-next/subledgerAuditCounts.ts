/** Count-only output of the existing PostgreSQL operational finance audit.
 * This is a diagnostic triage, NEVER an accounting cutover approval.
 */
export interface SubledgerAuditCountReport {
  ok:true;
  readOnly:true;
  source:string;
  counts:{
    accounts:number;
    parties:number;
    journalEntries:number;
    invoices:number;
    vouchers:number;
    treasuries:number;
    inventory:number;
    stockMovements:number;
    purchases:number;
    operationalFindings:number;
    financialChainFindings:number;
    highFinancialFindings:number;
    reviewFinancialFindings:number;
    findingsByEntity:{
      accounts:number;parties:number;treasuries:number;vouchers:number;
      inventory:number;stockMovements:number;invoices:number;
      purchases:number;expenses:number;payrollSheets:number;other:number;
    };
  };
  readyForProduction:false;
  completeHistoricalReconciliation:false;
  reconciledAllSubsidiaryBalances:false;
  allDeviceOutboxesReviewed:false;
  noFinancialRecordPayloadReturned:true;
}
