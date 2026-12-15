/** Exact small read-only server response. Never includes names, codes or amounts. */
export interface ManualJournalLedgerReadinessReport {
  ok:true;
  readOnly:true;
  source:string;
  counts:{
    accountRecords:number;
    journalRecords:number;
    eligibleAccounts:number;
    verifiedEligibleAccounts:number;
    mismatchedEligibleAccounts:number;
    invalidBalanceAccounts:number;
    protectedAccounts:number;
    duplicateAccountCodes:number;
    invalidAccountRecords:number;
    malformedJournalEntries:number;
    unbalancedJournalEntries:number;
    orphanAccountCodes:number;
  };
  ledgerBaselinesMatch:boolean;
  readyForProduction:false;
  requiresAllDeviceLegacyQueueReview:true;
  requiresApprovedAccountingCutover:true;
  noFinancialRecordPayloadReturned:true;
}
