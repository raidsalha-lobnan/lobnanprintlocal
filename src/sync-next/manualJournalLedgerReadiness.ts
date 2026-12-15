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
    protectedMatchedJournalNet:number;
    protectedDifferentFromJournalNet:number;
    protectedWithoutJournalEvidence:number;
    protectedInvalidBalanceAccounts:number;
    protectedDuplicateCodeRecords:number;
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


/**
 * Explain whether the count-only audit actually covered any eligible accounts.
 * Never infer that 0 mismatches means a successful audit when 0 accounts qualified.
 */
export function describeManualJournalLedgerReadiness(report:ManualJournalLedgerReadinessReport):string{
  const c=report.counts;
  if(c.eligibleAccounts===0){
    if(c.accountRecords===0)
      return 'لم يعثر الفحص على أي سجل حسابات نشط في PostgreSQL ضمن مساحة العمل. صفر فروقات لا يعني تطابق الأرصدة؛ راجع وجود سجلات الأستاذ ومصدر مزامنتها.';
    if(c.protectedAccounts===c.accountRecords)
      return 'جميع سجلات الحسابات الموجودة نظامية أو محمية، ولذلك استُبعدت عمدًا من مطابقة القيود اليدوية. صفر فروقات لا يعني تدقيق أرصدتها؛ تحتاج الحسابات المحمية إلى مراجعة عبر مساراتها المالية المتخصصة.';
    return 'لا توجد حسابات مؤهلة للمقارنة؛ قد تكون السجلات محمية أو مكررة أو غير صالحة. صفر فروقات لا يعني تطابق الأرصدة؛ راجع أعداد السجلات قبل اعتماد القيد المركزي.';
  }
  return report.ledgerBaselinesMatch
    ? 'الأرصدة المؤهلة التي أمكن تدقيقها متطابقة في لقطة PostgreSQL، لكن هذا لا يغطي الحسابات المحمية ولا يجيز الانتقال الإنتاجي قبل مراجعة بقية الأجهزة.'
    : 'توجد حسابات أو قيود تحتاج مراجعة قبل تفعيل القيد المركزي؛ لم يتم تصحيح أي مبلغ.';
}
