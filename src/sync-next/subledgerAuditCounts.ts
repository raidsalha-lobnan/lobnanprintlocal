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
    verifiedDeletedInvoices:number;
    unverifiedTombstoneRefs:number;
    unverifiedSoftDeletedRefs:number;
    noInvoiceRecordRefs:number;
    invoices:number;
    vouchers:number;
    treasuries:number;
    inventory:number;
    stockMovements:number;
    purchases:number;
    operationalFindings:number;
    financialChainFindings:number;
    /** Approved diagnostic codes and counts only. Never amounts or record identities. */
    financialFindingTypes:Array<{kind:string;count:number}>;
    operationalFindingTypes:Array<{kind:string;count:number}>;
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


/** Labels are advisory explanations of the *type* of exception, not a diagnosis
 * of the affected record or an instruction to repair financial postings.
 */
const findingLabels:Record<string,string>={
  GL_CARD_DISCREPANCY:'اختلاف بين رصيد بطاقة الحساب وصافي القيود',
  ACCOUNT_CARD_INVALID:'رصيد بطاقة حساب غير صالح',
  JOURNAL_UNKNOWN_ACCOUNT:'قيد يشير إلى حساب غير موجود',
  INVALID_LEDGER_LINE:'سطر قيد مالي غير صالح',
  LEDGER_ACCOUNT_CODE_MISSING:'سطر قيد دون رمز حساب',
  UNBALANCED_JOURNAL:'قيد غير متوازن',
  STOCK_ITEM_MISSING:'حركة مخزون تشير إلى صنف غير موجود',
  STOCK_SOURCE_INVOICE_MISSING:'حركة مخزون تشير إلى فاتورة غير موجودة',
  INVOICE_SALES_JOURNAL_CARDINALITY:'عدد قيود المبيعات المرتبطة بالفاتورة غير صحيح',
  INVOICE_COGS_JOURNAL_DUPLICATE:'تكرار محتمل في قيود تكلفة فاتورة',
  INVOICE_REVENUE_MISMATCH:'اختلاف قيمة الفاتورة عن قيد المبيعات',
  INVOICE_COUNTERPARTY_NOT_FOUND:'طرف فاتورة غير موجود',
  INVOICE_EMPLOYEE_TYPE_IMPLICIT:'فاتورة موظف تحتاج تحديد نوع الطرف',
  INVOICE_ITEM_NOT_FOUND:'صنف فاتورة غير موجود',
  ZERO_COST_PHYSICAL_INVOICE:'فاتورة صنف مادي بتكلفة صفر تستلزم مراجعة',
  HISTORICAL_COGS_EVIDENCE_INCOMPLETE:'أدلة تكلفة المخزون التاريخية غير مكتملة',
  VOUCHER_JOURNAL_CARDINALITY:'عدد القيود المرتبطة بالسند غير صحيح',
  VOUCHER_TREASURY_CARDINALITY:'عدد حركات الخزينة المرتبطة بالسند غير صحيح',
  VOUCHER_TREASURY_POSTING_MISMATCH:'اختلاف حركة الخزينة عن قيد السند',
  VOUCHER_PARTY_ALLOCATION_MISMATCH:'اختلاف توزيع السند على الطرف',
  RECEIPT_AR_MISMATCH:'اختلاف توزيع سند القبض على الذمم',
  PAYMENT_SETTLEMENT_MISMATCH:'اختلاف تسوية سند الصرف',
  VOUCHER_PARTY_MISSING:'طرف السند غير موجود',
  VOUCHER_TREASURY_MISSING:'خزينة السند غير موجودة',
  CUSTOMER_CARD_DISCREPANCY:'اختلاف بطاقة العميل عن تسويات القيود',
  PURCHASE_SUPPLIER_NOT_FOUND:'مورد مشتريات غير موجود',
  PURCHASE_JOURNAL_NOT_FOUND:'قيد مشتريات غير موجود',
  EXPENSE_CLEARING_EVIDENCE_MISSING:'دليل مقاصة المصروف غير مكتمل',
  EXPENSE_CLEARING_NATIVE_BALANCE_MISMATCH:'اختلاف الرصيد الأصلي لمقاصة المصروف',
  EXPENSE_SETTLEMENT_BALANCE_MISMATCH:'اختلاف رصيد تسوية المصروف',
  EXPENSE_SETTLEMENT_EVIDENCE_MISSING:'دليل تسوية المصروف غير مكتمل',
  EXPENSE_JOURNAL_NOT_FOUND:'قيد المصروف غير موجود',
  PAYROLL_JOURNAL_MISSING:'قيد الرواتب غير موجود',
  PAYROLL_ADVANCE_ALLOCATION_MISSING:'دليل تخصيص سلفة على الرواتب غير موجود',
  PAYROLL_APPROVED_WITHOUT_ITEMS:'كشف رواتب معتمد دون بنود',
  PAYROLL_EMPLOYEE_MISSING:'موظف في كشف الرواتب غير موجود',
  APPROVED_PAYROLL_WITHOUT_PAYMENT_EVIDENCE:'كشف رواتب معتمد دون دليل صرف',
  EMPLOYEE_ADJUSTMENT_OWNER_MISSING:'تسوية موظف دون موظف مرتبط',
  ADVANCE_RECOVERY_BALANCE_MISMATCH:'اختلاف رصيد استرداد السلفة',
  ADVANCE_DISBURSEMENT_VOUCHER_MISSING:'سند صرف السلفة غير موجود',
  PARTY_CONTROL_CLASSIFICATION_REVIEW:'حساب طرف مزدوج يحتاج مراجعة تصنيف',
  PARTY_CONTROL_ACCOUNT_MISMATCH:'اختلاف حساب الذمم الإجمالي عن بطاقات الأطراف',
  DUPLICATE_BUSINESS_CODE:'رمز مكرر لأحد سجلات الأعمال',
  DUPLICATE_INVOICE_NUMBER:'رقم فاتورة مكرر',
  INVALID_INVOICE_TOTAL:'إجمالي فاتورة غير صالح',
  INVALID_INVOICE_SUBTOTAL:'مجموع فرعي لفاتورة غير صالح',
  INVOICE_ITEM_SUM_DIFFERS_FROM_SUBTOTAL:'بنود الفاتورة لا توافق مجموعها الفرعي',
  INVOICE_HEADER_TOTAL_MISMATCH:'مجموع ترويسة الفاتورة لا يوافق حسابها',
  INVOICE_PARTY_REFERENCE_NOT_IN_PARTIES_OR_EMPLOYEES:'مرجع طرف فاتورة غير موجود',
  INVOICE_PRODUCT_REFERENCE_NOT_FOUND:'مرجع صنف فاتورة غير موجود',
  INVALID_JOURNAL_LINES:'سطور قيد غير صالحة',
  JOURNAL_INVOICE_ID_NOT_FOUND:'قيد مرتبط بفاتورة غير موجودة',
  POSTED_INVOICE_WITHOUT_LINKED_REVENUE:'فاتورة مرحّلة دون قيد مبيعات مرتبط',
  MULTIPLE_SALES_JOURNALS_NEED_NET_RECONCILIATION:'قيود مبيعات متعددة تحتاج مقارنة الصافي',
  MULTIPLE_COGS_JOURNALS_NEED_NET_RECONCILIATION:'قيود تكلفة متعددة تحتاج مقارنة الصافي',
  STOCK_ITEM_REFERENCE_MISSING:'مرجع صنف حركة مخزون غير موجود',
  INVALID_STOCK_QUANTITY:'كمية حركة مخزون غير صالحة',
  EXPLICIT_STOCK_INVOICE_REFERENCE_MISSING:'مرجع فاتورة حركة مخزون غير موجود',
  OTHER_FINANCIAL_FINDING:'نوع ملاحظة مالية غير مصنف',
  OTHER_OPERATIONAL_FINDING:'نوع ملاحظة تشغيلية غير مصنف'
};
export const describeSubledgerFindingKind=(kind:string)=>
  findingLabels[kind]||'نوع ملاحظة غير مصنف';
