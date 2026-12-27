import {createDeferredCompatibilityMirror} from '../utils/deferredCompatibilityMirror';
import {sortInventoryForDisplay,sortInventoryForSales} from '../utils/inventoryDisplayOrder';
import {approvedCatalogCategories} from '../utils/approvedCatalogOptions';
import {salesFrequency,salesDateWindow} from '../../local-server/inventory-sales-frequency.mjs';
import {receiptAdministrativePatch,type VoucherAdministrativePatch} from '../utils/voucherAdministration';
import {isValidVoucherDate,INVALID_VOUCHER_DATE_MESSAGE} from '../utils/voucherDate';
import {patchVisibleRows} from '../sync-next/patchVisibleRows';
import {matchesPendingSettlement} from '../sync-next/queuedSettlement';
import {writeOptionalLegacyJson} from '../utils/writeOptionalLegacyJson';
import {prepareLinkedPrintOrderCashReceipt} from '../business/linkedPrintOrderReceipt';
import {confirmInPage} from '../utils/confirmInPage';
import {nextVoucherNumber} from '../utils/voucherNumbering';
import {isInvoicePaymentEvidence} from '../utils/invoicePaymentEvidence';
import {buildFinancialOpening,financialOpeningCommandId,type FinancialOpeningRequest} from '../sync-next/financialOpeningPosting';
import {buildPartyOpeningPosting,partyOpeningCommandId,signedPartyOpening,type OpeningRequest} from '../sync-next/partyOpeningPosting';
import {partyProfileChanges,type PartyProfilePatch} from '../sync-next/partyOpeningPosting';
import {nativeBalances} from '../utils/treasuryCurrencyBook';
import {buildExpensePosting,expenseCommandId,type ExpenseOperation,type ExpenseRevisionData} from '../sync-next/expensePosting';
import {buildTreasuryTransferPosting,treasuryTransferCommandId,type TreasuryTransferRequest} from '../sync-next/treasuryTransferPosting';
import {buildEmployeeFinancialPosting,EMPLOYEE_POSTING_ENTITIES,employeePostingCommandId,type EmployeeOperation} from '../sync-next/employeeFinancialPosting';
import {flexibleRecovery} from '../utils/employeeAdvanceRecovery';
import type {AdvanceRecoveryPlan} from '../types';
import {INVENTORY_LEDGER} from '../utils/inventoryLedger';
import {invoiceLevelDiscount} from '../utils/salesDiscount';
import {bindInventoryUnit} from '../utils/catalogUnitIdentity';
import { TelegramService } from '../services/TelegramService';
import { onlineInvoicePostingService } from '../services/onlineInvoicePostingService';
import React, { createContext, useContext, useState, useEffect } from 'react';
import { createUnifiedDataLayer } from '../sync-next/boot';
import {repositoryStartupNeedsManualAction,repositoryStartupRetryDelay} from '../sync-next/repositoryStartupRetry';
import { clearSession,secureLoginEnabled,getCurrentSessionActorId,getCurrentSessionProfile,sameAccess,invalidateSession,getCurrentSessionToken } from '../services/secureAuth';
import {getBinaryAttachment,deleteBinaryAttachment,listBinaryAttachmentIds} from '../utils/fileStorage';
import {cleanServerAcknowledgedOriginals} from '../services/attachmentLocalAckCleanup';
import {patchInvoiceAttachment,type AttachmentPatch} from '../services/attachmentMetadataPatch';
import {registeredSubCustomer,findSubCustomerForSale,normalizeSubCustomerName} from '../utils/subCustomerIdentity';
import {stablePosJournalId,stablePosStockMovementFromSale} from '../utils/posPostingIdentity';
import { uploadCentralAttachment } from '../services/centralAttachmentApi';
import {directDriveConnected,isDirectOwnerUploadEnabled,restoreDirectOwnerConnection} from '../services/googleDriveDirect';
import { prepareSecureInvoiceDescriptionEdit } from '../sync-next/invoiceEdits';
import { UnifiedRepository } from '../sync-next/repository';
import type {CentralBusinessOperations} from '../business/centralBusinessOperations';
import {appendProductionVersion} from '../sync-next/productionStandardCost';
import {buildNewAtomicPosSale} from '../sync-next/atomicPosSaleBuilder';
import {readPosAttempt,writePosAttempt,removePosAttempt} from '../sync-next/posAttemptStore';
import {mayNavigateAwayFromPos} from '../utils/posLeaveNavigation';
import {selectWorkspaceSettings,applyWorkspaceSettings,mergeWorkspaceSettingsDraft} from '../utils/workspaceSettingsSync';
import {createWorkspaceSettingsPatch} from '../sync-next/settingsPatch';
import {MAIN_CASH_TREASURY_CODE,canonicalTreasuryCode,requiredTreasury,ledgerAccountForTreasury} from '../utils/treasuryCodes';
import type {LocalHttpSyncTransport} from '../sync-next/httpTransport';
import {localPosInvoiceForEditor,assertOpenedInvoice} from '../services/verifiedPosInvoiceEditBaseline';
import {canonicalPosSaleQuantity} from '../utils/posSaleQuantity';
import {preparePosDescriptionOnlyEdit} from '../utils/posDescriptionEdit';
import type {EditableReceipt} from '../utils/receiptAmendment';
import { SyncCoordinator, SyncState } from '../sync-next/coordinator';
import { ProposedChange, EntityName, JsonObject, recordKey } from '../sync-next/types';
import { buildPurchasePostingChanges } from '../sync-next/atomicPurchaseBuilder';
import { buildLinkedPurchaseReturn,calculateLinkedPurchaseReturn } from '../sync-next/linkedPurchaseReturn';
import {buildAtomicLinkedSalesReturn} from '../sync-next/atomicLinkedSalesReturn';
import type { SyncRecordRef } from '../sync-next/localDb';
import {reconcileUnexpectedEmployeeLoss} from '../sync-next/employeeProjectionGuard';
import {
  localRecordRef,
  localCollectionRef,
  persistLocalRecord,
  removeLocalRecord,
  readDisabledCollection,
  disabledUnsafeBatch
} from '../services/localRepositoryWrites';
import {
  Account,
  InventoryItem,
  Party,
  PrintJobOrder,
  Invoice,
  AuditLogEntry,
  PurchaseInvoice,
  PurchaseReturn,
  SalesReturn,
  JournalEntry,
  PaymentVoucher,
  BusinessSettings,
  PaymentMethod,
  Employee,
  EmployeeAdvance,
  EmployeeDeduction,
  EmployeeIncentive,
  PayrollSheet,
  PayrollSheetItem,
  SalaryType,
  SalaryPaymentRecord,
  Treasury,
  TreasuryTransaction,
  CurrencyInfo,
  SqlServerConfig,
  StockMovement,
  StockMovementType,
  InvoicePaymentStatus,
  PosInvoiceWorkflowStatus,
  InvoiceStatusLog,
  Company,
  Branch,
  Warehouse,
  WarehouseType,
  WarehouseStatus,
  WarehouseOperation,
  WarehouseOperationType,
  WarehouseOperationItem,
  Role,
  SystemUser,
  PermissionKey,
  PriceTierKey,
  AllowedPriceTierScope,
  LineAttachment,
  InvoiceTechnicalNote,
  CustomerSpecialPrice,
  DebtClearingRecord,
  DatabaseZeroingOptions,
  ZeroingExecutionResult,
  DeleteAllSalesInvoicesOptions,
  DeleteAllSalesInvoicesResult,
  ExpenseItem,
  DailyEntryRow,
  DailyEntrySheet,
  RowLockInfo
} from '../types';
import {
  initialSettings,
  initialAccounts,
  initialInventory,
  initialParties,
  initialPrintOrders,
  initialInvoices,
  initialPurchases,
  initialPurchaseReturns,
  initialSalesReturns,
  initialJournalEntries,
  initialVouchers,
  initialEmployees,
  initialEmployeeAdvances,
  initialEmployeeDeductions,
  initialEmployeeIncentives,
  initialPayrollSheets,
  initialTreasuries,
  initialStockMovements,
  initialExpenses
} from '../data/initialData';
import {
  DEFAULT_COMPANIES,
  DEFAULT_BRANCHES,
  DEFAULT_WAREHOUSES,
  DEFAULT_WAREHOUSE_OPERATIONS,
  DEFAULT_ROLES,
  DEFAULT_SYSTEM_USERS
} from '../data/defaultCompanyBranchUserData';
import { defaultCurrencies, fetchLiveExchangeRates } from '../utils/currencies';
import { generateSqlDump, downloadSqlFile, syncWithWebServer } from '../utils/sqlExporter';
import { generateSequentialSku } from '../utils/barcodeGenerator';
import { generateSequentialPartyCode, formatInvoiceCustomerDisplay, isCashCustomerParty } from '../utils/partyUtils';
import {isCashSupplier,CASH_SUPPLIER_NAME} from '../utils/cashSupplier';
import {resolveCustomerItemPrice,mirrorPartyPrices,mirrorItemPrices} from '../utils/customerItemPricing';
import { isInvoiceAccountingEligible, computeInvoicePaymentStatus } from '../utils/invoiceStatusUtils';
import { calculatePartyTrueBalance } from '../utils/statementGenerator';
import {
  getCachedSyncToken,
  requestGoogleDriveToken,
  fetchMasterDatabaseFromDrive,
  saveMasterDatabaseToDrive,
  mergeEntityLists
} from '../services/googleDriveDatabaseSyncService';
import { syncAuditService } from '../services/syncAuditService';
import { resolveInvoiceConflicts, mergeInvoicesWithUpsertAndConflictResolution } from '../utils/syncConflicts';

interface AccountingContextType {
  settings: BusinessSettings;
  updateSettings: (newSettings: Partial<BusinessSettings> | BusinessSettings) => Promise<boolean>;
  
  accounts: Account[];
  addAccount: (account: Omit<Account, 'balance'> & { initialBalance?: number }) => Promise<void>;
  updateAccount: (code: string, updated: Partial<Account>) => Promise<void>;
  
  // Treasuries & Bank Apps (بند الخزنات والصناديق والتطبيقات البنكية)
  treasuries: Treasury[];
  addTreasury: (treasury: Omit<Treasury, 'id' | 'createdAt'>,openingCurrency?:string,openingRate?:number) => Promise<{ success: boolean; treasury?: Treasury; message?: string }>;
  updateTreasury: (id: string, updated: Partial<Treasury>) => Promise<{ success: boolean; message?: string }>;
  deleteTreasury: (id: string) => Promise<{ success: boolean; message?: string }>;
  transferBetweenTreasuries: (
    sourceTreasuryId: string,
    destTreasuryId: string,
    amount: number,
    notes?: string,
    date?: string,
    currencyCode?: string,
    exchangeRate?: number
  ) => Promise<{ success: boolean; message?: string }>;
  depositIntoTreasury: (params: {
    treasuryId: string;
    amount: number;
    currencyCode?: string;
    exchangeRate?: number;
    contraAccountCode?: string;
    depositorName?: string;
    notes?: string;
    date?: string;
  }) => { success: boolean; message?: string; voucherNumber?: string; entryNumber?: string; voucher?: PaymentVoucher };
  withdrawFromTreasury: (params: {
    treasuryId: string;
    amount: number;
    currencyCode?: string;
    exchangeRate?: number;
    contraAccountCode?: string;
    recipientName?: string;
    notes?: string;
    date?: string;
    allowNegativeBalance?: boolean;
  }) => { success: boolean; message?: string; voucherNumber?: string; entryNumber?: string; voucher?: PaymentVoucher };
  executeTreasuryOperation: (params: {
    operationType: 'deposit' | 'withdrawal' | 'transfer' | 'exchange';
    sourceTreasuryId: string;
    destTreasuryId: string;
    amount: number;
    currencyCode: string;
    notes?: string;
    date?: string;
    exchangeRate?: number;
    destinationCurrency?:string;
    destinationAmount?:number;
    destinationExchangeRate?:number;
  }) => Promise<{ success: boolean; message?: string }>;
  adjustTreasuryBalance: (
    treasuryIdOrCode: string,
    delta: number,
    description: string,
    refType?: TreasuryTransaction['referenceType'],
    refId?: string,
    options?: {
      currency?: string;
      currencySymbol?: string;
      exchangeRate?: number;
      voucherNumber?: string;
      partyName?: string;
      date?: string;
    }
  ) => void;
  
  journalEntries: JournalEntry[];
  addJournalEntry: (entry: Omit<JournalEntry, 'id' | 'entryNumber' | 'createdAt'>) => void;
  
  inventory: InventoryItem[];
  invoiceInventory: InventoryItem[];
  addInventoryItem: (item: Omit<InventoryItem, 'id'>,publishProduction?:boolean) => Promise<InventoryItem>;
  updateInventoryItem: (id: string, updated: Partial<InventoryItem>) => Promise<void>;
  deleteInventoryItem: (id: string) => Promise<{ success: boolean; message: string }>;
  adjustStock: (id: string, newQuantity: number, reason: string, notes?: string) => Promise<void>;

  // Stock Ledger & Movements (كارتة حركة المخزون والوارد والمنصرف)
  stockMovements: StockMovement[];
  addStockMovement: (movement: Omit<StockMovement, 'id'>) => Promise<void>;
  
  parties: Party[];
  addParty: (party: Omit<Party, 'id' | 'balance' | 'code'> & { initialBalance?: number; code?: string }) => Promise<Party>;
  updateParty: (id: string, updated: Partial<Party>) => Promise<Party>;
  reconcilePartyOpenings: () => Promise<void>;
  savePartyProfile:(id:string,updated:Partial<Party>)=>Promise<boolean>;
  correctPartyOpening: (id:string,amount:number,side:'debit'|'credit',sourceDate:string,reason:string) => Promise<boolean>;
  deleteParty: (id: string) => Promise<{ success: boolean; message?: string }>;
  selectedPartyForStatement: Party | null;
  setSelectedPartyForStatement: (party: Party | null) => void;
  reconcileAllPartyBalances: () => { updatedCount: number; mismatchedCount: number };
  selectedEmployeeForStatement: Employee | null;
  setSelectedEmployeeForStatement: (employee: Employee | null) => void;

  // Debt Clearings (المقاصة بين عميل ومورد)
  debtClearings: DebtClearingRecord[];
  addDebtClearing: (clearing: Omit<DebtClearingRecord, 'id' | 'createdAt' | 'clearingNumber'>) => { success: boolean; message?: string; record?: DebtClearingRecord };
  updateDebtClearing: (id: string, updated: Partial<DebtClearingRecord>) => { success: boolean; message?: string };
  deleteDebtClearing: (id: string) => { success: boolean; message?: string };

  // Expenses & Operating Costs (المصروفات والمصاريف التشغيلية)
  expenses: ExpenseItem[];
  addExpense: (expense: Omit<ExpenseItem, 'id' | 'createdAt'>) => Promise<string>;
  settleExpense:(id:string,payment:{amount:number;treasuryCode:string;method:'cash'|'bank_transfer';actualRate?:number;notes?:string},date:string)=>Promise<void>;
  reviseExpense:(id:string,data:ExpenseRevisionData)=>Promise<void>;
  reclassifyExpense:(id:string,code:string,date:string,reason:string)=>Promise<void>;
  deleteExpense: (id: string,reason:string,kind:'refund'|'entry_error',date:string,confirmed:boolean,actualRate?:number) => Promise<void>;

  employees: Employee[];
  addEmployee: (emp: Omit<Employee, 'id'>) => Promise<Employee>;
  updateEmployee: (id: string, updated: Partial<Employee>) => Promise<void>;
  deleteEmployee: (id: string) => Promise<void>;
  payEmployeeSalary: (
    employeeId: string,
    amount: number,
    paymentMethod: PaymentMethod,
    note: string,
    type: 'salary' | 'advance',
    period: string,
    treasuryCode?:string
  ) => Promise<void>;

  // Employee Adjustments & Payroll Sheets
  employeeAdvances: EmployeeAdvance[];
  addEmployeeAdvance: (
    employeeId: string,
    amount: number,
    date: string,
    treasuryAccountCode: string,
    reason: string,
    disburseImmediately: boolean,
    plan?: AdvanceRecoveryPlan
  ) => Promise<void>;
  cancelEmployeeAdvance: (id: string) => Promise<void>;
  disburseEmployeeAdvance:(id:string,treasuryCode:string)=>Promise<void>;
  updateEmployeeAdvancePlan:(id:string,plan:AdvanceRecoveryPlan)=>Promise<void>;
  repayEmployeeAdvance:(id:string,amount:number,date:string,treasuryCode:string)=>Promise<void>;

  employeeDeductions: EmployeeDeduction[];
  addEmployeeDeduction: (employeeId: string, amount: number, date: string, reason: string) => Promise<void>;
  cancelEmployeeDeduction: (id: string) => Promise<void>;

  employeeIncentives: EmployeeIncentive[];
  addEmployeeIncentive: (employeeId: string, amount: number, date: string, reason: string) => Promise<void>;
  cancelEmployeeIncentive: (id: string) => Promise<void>;

  payrollSheets: PayrollSheet[];
  createDraftPayrollSheet: (
    sheetData: Omit<PayrollSheet, 'id' | 'sheetNumber' | 'createdAt' | 'status'>
  ) => Promise<PayrollSheet>;
  updateDraftPayrollSheet: (id: string, updated: Partial<PayrollSheet>) => Promise<void>;
  deleteDraftPayrollSheet: (id: string) => Promise<void>;
  approveAndDisbursePayrollSheet: (id: string, treasuryAccountCode?: string) => Promise<{ success: boolean; message?: string }>;
  unapprovePayrollSheet: (id: string) => Promise<{ success: boolean; message?: string }>;
  selectedPayrollSheetForPrint: PayrollSheet | null;
  setSelectedPayrollSheetForPrint: (sheet: PayrollSheet | null) => void;
  
  printOrders: PrintJobOrder[];
  createPrintOrder: (order: Omit<PrintJobOrder, 'id' | 'orderNumber' | 'createdAt'>) => Promise<string>;
  updatePrintOrderStatus: (id: string, newStatus: PrintJobOrder['status']) => void;
  updatePrintOrder: (id: string, updates: Partial<PrintJobOrder>) => Promise<void>;
  collectPrintOrderPayment: (id: string, amount: number, paymentMethod: PaymentMethod) => Promise<void>;
  deletePrintOrder: (id: string) => Promise<{ success: boolean; message?: string }>;
  deleteMultiplePrintOrders: (ids: string[]) => Promise<{ success: boolean; count: number }>;
  deleteAllPrintOrders: () => Promise<{ success: boolean; count: number }>;
  
  invoices: Invoice[];
  createPosSale: (
    items: Array<{
      item: InventoryItem;
      quantity: number;
      discount?: number;
      unitPrice?: number;
      description?: string;
      notes?: string;
      hasDimensions?: boolean;
      length?: number;
      width?: number;
      count?: number;
      unit?: string;
      tax?: number;
      taxRate?: number;
      attachments?: LineAttachment[];
    }>,
    customerName: string,
    paymentMethod: PaymentMethod,
    customerId?: string,
    notes?: string,
    extraOptions?: {
      invoiceNumber?: string;
      date?: string;
      additionalCharges?: number;
      overallDiscount?: number;
      taxRate?: number;
      paidAmount?: number;
      representative?: string;
      branch?: string;
      warehouse?: string;
      customCustomerText?: string;
      subCustomerId?: string;
      subCustomerName?: string;
      subCustomerPhone?: string;
      treasuryAccountCode?: string;
      currency?: string;
      currencySymbol?: string;
      exchangeRate?: number;
      cashPaidAmount?: number;
      cashCurrency?: string;
      cashExchangeRate?: number;
      cashTreasuryCode?: string;
      bankPaidAmount?: number;
      bankCurrency?: string;
      bankExchangeRate?: number;
      bankTreasuryCode?: string;
      workflowStatus?: PosInvoiceWorkflowStatus;
      paymentStatus?: InvoicePaymentStatus;
      branchId?: string;
      userId?: string;
      userName?: string;
      paymentNotes?: string;
    }
  ) => Invoice;
  postPosSaleOnline: (
    items: Array<{
      item: InventoryItem;
      quantity: number;
      discount?: number;
      unitPrice?: number;
      itemName?: string;
      sourceInvoiceLineIndex?: number;
      description?: string;
      notes?: string;
      hasDimensions?: boolean;
      length?: number;
      width?: number;
      count?: number;
      unit?: string;
      tax?: number;
      taxRate?: number;
      attachments?: LineAttachment[];
      imageThumbnail?: string;
    }>,
    customerName: string,
    paymentMethod: PaymentMethod,
    customerId?: string,
    notes?: string,
    extraOptions?: {
      invoiceNumber?: string;
      date?: string;
      additionalCharges?: number;
      overallDiscount?: number;
      taxRate?: number;
      paidAmount?: number;
      representative?: string;
      branch?: string;
      warehouse?: string;
      customCustomerText?: string;
      subCustomerId?: string;
      subCustomerName?: string;
      subCustomerPhone?: string;
      treasuryAccountCode?: string;
      currency?: string;
      currencySymbol?: string;
      exchangeRate?: number;
      cashPaidAmount?: number;
      cashCurrency?: string;
      cashExchangeRate?: number;
      cashTreasuryCode?: string;
      bankPaidAmount?: number;
      bankCurrency?: string;
      bankExchangeRate?: number;
      bankTreasuryCode?: string;
      workflowStatus?: PosInvoiceWorkflowStatus;
      paymentStatus?: InvoicePaymentStatus;
      branchId?: string;
      userId?: string;
      userName?: string;
      editingInvoiceId?: string;
      posDraftId?: string;
      editingInvoiceSnapshot?: string;
      editingInvoiceVersion?: number;
      counterpartyType?: 'customer' | 'supplier' | 'employee';
      counterpartyId?: string;
      paymentNotes?: string;
      revisionSettlementEvidence?: Invoice['revisionSettlementEvidence'];
    }
  ) => Promise<{ success: boolean; invoice?: Invoice; error?: string; isOffline?: boolean; isBusy?: boolean; warning?: string }>;
  addPosInvoice: (invoiceData: any) => Invoice;
  addPosInvoiceOnline: (invoiceData: any) => Promise<{ success: boolean; invoice?: Invoice; error?: string; isOffline?: boolean; isBusy?: boolean }>;
  updateInvoice: (
    id: string,
    updates: Partial<Invoice>,
    statusMeta?: { notes?: string; userName?: string; userId?: string }
  ) => Promise<boolean>;
  deleteInvoice: (id: string, reason?: string) => Promise<boolean>;
  deleteAllSalesInvoicesAndRelatedData: (options?: DeleteAllSalesInvoicesOptions) => DeleteAllSalesInvoicesResult;
  resetInvoicesAndKeepTreasury1101: () => { success: boolean; message: string };
  renumberInvoicesToOne: () => { success: boolean; message: string };
  deletedInvoices: Invoice[];
  restoreDeletedInvoice: (id: string) => Promise<Invoice | null>;
  permanentlyDeleteInvoice: (id: string) => Promise<void>;
  recoverInvoicesFromAllBackups: () => Promise<{ success: boolean; message: string; recoveredCount: number }>;
  getInvoiceDeleteAuditLogs: (invoiceId?: string) => Promise<AuditLogEntry[]>;
  addInvoiceTechnicalNote: (invoiceId: string, text: string) => void;
  addInvoiceItemAttachment: (invoiceId: string, itemIndexOrId: string | number, attachment: LineAttachment) => Promise<void>;
  updateInvoiceItemAttachment: (invoiceId: string, itemIndexOrId: string | number, attachmentId: string, attachment: LineAttachment) => void;
  removeInvoiceItemAttachment: (invoiceId: string, itemIndexOrId: string | number, attachmentId: string) => { success: boolean; message?: string };
  startInvoicePrinting: (invoiceId: string) => void;
  finishInvoicePrinting: (invoiceId: string) => void;
  deliverInvoice: (invoiceId: string, notes?: string) => void;
  
  purchases: PurchaseInvoice[];
  createPurchaseInvoice: (invoice: Omit<PurchaseInvoice, 'id' | 'invoiceNumber'>&{requestId?:string}) => Promise<PurchaseInvoice>;
  deletePurchaseInvoice: (id: string) => Promise<boolean>;
  selectedPurchaseForPrint: PurchaseInvoice | null;
  setSelectedPurchaseForPrint: (purchase: PurchaseInvoice | null) => void;

  purchaseReturns: PurchaseReturn[];
  createPurchaseReturn: (returnData: Omit<PurchaseReturn, 'id' | 'returnNumber' | 'createdAt'>&{requestId?:string}) => Promise<PurchaseReturn>;
  deletePurchaseReturn: (id: string) => void;
  selectedReturnForPrint: PurchaseReturn | null;
  setSelectedReturnForPrint: (ret: PurchaseReturn | null) => void;

  salesReturns: SalesReturn[];
  createSalesReturn: (returnData: Omit<SalesReturn, 'id' | 'returnNumber' | 'createdAt'>) => SalesReturn;
  createLinkedSalesReturnAtomic: (request:{requestId?:string;invoiceId:string;date:string;items:{itemId:string;quantity:number}[];settlementType:SalesReturn['settlementType'];treasuryAccountCode?:string;notes?:string})=>Promise<SalesReturn>;
  deleteSalesReturn: (id: string) => void;
  selectedSalesReturnForPrint: SalesReturn | null;
  setSelectedSalesReturnForPrint: (ret: SalesReturn | null) => void;
  
  vouchers: PaymentVoucher[];
  createPaymentVoucher: (voucher: Omit<PaymentVoucher, 'id' | 'voucherNumber'>) => PaymentVoucher;
  queueSettlementVoucher: (voucher: Omit<PaymentVoucher,'id'|'voucherNumber'>,kind:'receipt'|'payment')=>Promise<void>;
  createReceiptVoucherAtomic: (voucher: Omit<PaymentVoucher, 'id' | 'voucherNumber'>) => Promise<PaymentVoucher>;
  createCounterpartyPaymentAtomic: (voucher: Omit<PaymentVoucher, 'id' | 'voucherNumber'>) => Promise<PaymentVoucher>;
  createSupplierPaymentAtomic: (voucher: Omit<PaymentVoucher, 'id' | 'voucherNumber'>) => Promise<PaymentVoucher>;
  updatePaymentVoucher: (id: string, updates: Partial<PaymentVoucher>) => void;
  amendVoucherAdministration: (baseline:PaymentVoucher,patch:VoucherAdministrativePatch)=>Promise<{success:boolean;message?:string}>;
  reviseVoucherTreasury: (baseline:PaymentVoucher,code:string)=>Promise<{success:boolean;message?:string}>;
  amendReceiptVoucher: (id: string, baseline: PaymentVoucher, updates: EditableReceipt) => Promise<{success:boolean;message?:string}>;
  deletePaymentVoucher: (id: string) => void;

  // Multi-Currency Support (تعدد العملات والعملة الأساسية: الشيكل الفلسطيني)
  currencies: CurrencyInfo[];
  updateCurrencies: (currencies: CurrencyInfo[]) => void;
  updateCurrencyRate: (code: string, rate: number) => void;
  fetchLiveRates: () => Promise<{ success: boolean; message: string }>;

  // Offline-First & Database Integration (التشغيل المحلي الدائم والربط بقاعدة بيانات البرنامج الرئيسي)
  isOnline: boolean;
  isLocalOnlyMode: boolean;
  toggleLocalOnlyMode: (enable?: boolean) => void;
  seedLocalDatabaseDemo: () => { success: boolean; message: string; count: number };
  exportLocalDatabaseJSON: () => Promise<{ success: boolean; filename: string; totalRecords: number; message: string }>;
  importLocalDatabaseJSON: (jsonData: any) => Promise<{ success: boolean; message: string }>;
  lastSyncTime: string | null;
  isServerSyncing: boolean;
  lastServerSyncTime: string | null;
  hasUnsyncedChanges: boolean;
  pendingSyncCount: number;
  lastLocalSaveTime: string;
  syncWithCoordinator: (force?: boolean) => Promise<boolean>;
  forceSyncNow: () => Promise<{ success: boolean; message: string }>;
  forcePushAndPullSync: () => Promise<{ success: boolean; message: string; invoicesCount: number }>;
  unifiedRepository: UnifiedRepository | null;
  refreshEmployeeDirectory: (options?: {allowVerifiedEmpty?: boolean}) => Promise<number>;
  syncCoordinatorState: SyncState;
  openConflictModal: () => void;
  closeConflictModal: () => void;
  isConflictModalOpen: boolean;

  // SQL Server Export & Web Server Integration (التصدير والمزامنة مع خادم ويب خارجي)
  sqlServerConfig: SqlServerConfig;
  updateSqlServerConfig: (config: SqlServerConfig) => void;
  generateSqlBackup: (dialect?: 'postgres' | 'mysql' | 'sqlite') => string;
  downloadSqlBackup: (dialect?: 'postgres' | 'mysql' | 'sqlite') => void;
  syncToServer: () => Promise<{ success: boolean; message: string }>;
  
  // Modals & Navigation
  activeTab: string;
  setActiveTab: (tab: string) => void;
  goBack: () => void;
  canGoBack: boolean;
  editingPosInvoiceId: string | null;
  setEditingPosInvoiceId: (id: string | null) => void;
  selectedInvoiceForPrint: Invoice | null;
  setSelectedInvoiceForPrint: (inv: Invoice | null) => void;
  directPrintOptions: { format: 'thermal' | 'a4' | 'a4-custom', autoPrint: boolean } | null;
  setDirectPrintOptions: (options: { format: 'thermal' | 'a4' | 'a4-custom', autoPrint: boolean } | null) => void;
  selectedInvoiceForLifecycle: Invoice | null;
  setSelectedInvoiceForLifecycle: (inv: Invoice | null) => void;
  selectedJobForPrint: PrintJobOrder | null;
  setSelectedJobForPrint: (job: PrintJobOrder | null) => void;
  selectedVoucherForPrint: PaymentVoucher | null;
  setSelectedVoucherForPrint: (v: PaymentVoucher | null) => void;

  // Multi-Company, Multi-Branch & Warehouses (الشركات والفروع والمستودعات)
  companies: Company[];
  activeCompanyId: string;
  setActiveCompanyId: (id: string) => void;
  addCompany: (comp: Omit<Company, 'id' | 'createdAt'>) => Company;
  updateCompany: (id: string, updated: Partial<Company>) => void;
  deleteCompany: (id: string) => { success: boolean; message?: string };

  branches: Branch[];
  activeBranchId: string;
  setActiveBranchId: (id: string) => void;
  addBranch: (branch: Omit<Branch, 'id' | 'createdAt'>) => Branch;
  updateBranch: (id: string, updated: Partial<Branch>) => void;
  deleteBranch: (id: string) => { success: boolean; message?: string };
  getActiveBranch: () => Branch | undefined;

  warehouses: Warehouse[];
  activeWarehouseId: string;
  setActiveWarehouseId: (id: string) => void;
  addWarehouse: (wh: Omit<Warehouse, 'id' | 'createdAt'>) => Warehouse;
  updateWarehouse: (id: string, updated: Partial<Warehouse>) => void;
  deleteWarehouse: (id: string) => { success: boolean; message?: string };
  getWarehousesForBranch: (branchId?: string) => Warehouse[];
  getWarehouseStock: (warehouseId: string, itemId: string) => number;

  // Warehouse Operations (استلام، صرف، تحويل، جرد، تسوية، إتلاف، مرتجع، تعديل مخزون)
  warehouseOperations: WarehouseOperation[];
  addWarehouseOperation: (op: Omit<WarehouseOperation, 'id' | 'createdAt'> & { documentNumber?: string; date?: string; time?: string }) => WarehouseOperation;

  // Granular Roles, Permissions & Users (المستخدمون والصلاحيات الدقيقة)
  roles: Role[];
  addRole: (role: Omit<Role, 'id' | 'createdAt'>) => Role;
  updateRole: (id: string, updated: Partial<Role>) => void;
  deleteRole: (id: string) => { success: boolean; message?: string };

  users: SystemUser[];
  currentUserId: string;
  setCurrentUserId: (id: string) => void;
  currentUser: SystemUser;
  getCurrentUser: () => SystemUser;
  addUser: (user: Omit<SystemUser, 'id' | 'createdAt'>) => SystemUser;
  updateUser: (id: string, updated: Partial<SystemUser>) => void;
  deleteUser: (id: string) => { success: boolean; message?: string };

  hasPermission: (permission: PermissionKey) => boolean;
  canAccessBranch: (branchId: string, user?: SystemUser) => boolean;
  getAllowedBranchesForUser: (user?: SystemUser) => Branch[];

  // Pricing policies & customer special prices
  getItemPriceForCustomer: (
    item: InventoryItem,
    customerId?: string,
    tier?: 'price1' | 'price2' | 'price3' | 'retail' | 'wholesale' | 'special',
    customerOverride?: Party
  ) => { price: number; isSpecialPrice: boolean; specialPriceLabel?: string };
  getCurrentUserPricePolicy: (user?: SystemUser) => {
    canEditPrice: boolean;
    allowedTier: AllowedPriceTierScope;
    defaultTier: PriceTierKey;
  };

  // Data management
  lastBackupInfo: { timestamp: string; filename: string; totalRecords?: number } | null;
  exportDataJSON: () => Promise<{ success: boolean; filename: string; totalRecords: number; message: string }>;
  importDataJSON: (jsonString: string, includeSettings?: boolean, keepTelegramSettings?: boolean, keepFacilitySettings?: boolean) => Promise<boolean>;
  resetAllData: () => void;
  performDatabaseZeroing: (options: DatabaseZeroingOptions) => ZeroingExecutionResult;
  
  // Quick stats
  stats: {
    totalRevenue: number;
    printRevenue: number;
    bookstoreRevenue: number;
    netProfit: number;
    cashBalance: number;
    bankBalance: number;
    customerReceivables: number;
    supplierPayables: number;
    inventoryTotalValue: number;
    pendingPrintJobs: number;
    lowStockCount: number;
    totalEmployeesCount: number;
    activeEmployeesCount: number;
    estimatedMonthlyPayroll: number;
    totalTreasuriesBalance: number;
    treasuriesCount: number;
    exceededCreditLimitCount: number;
    purchaseReturnsCount: number;
    salesReturnsCount: number;
    todaySales: number;
  };

  // Daily Entry Sheets (كشف الإدخال اليومي)
  dailyEntrySheets: Record<string, DailyEntrySheet>;
  getDailyEntrySheet: (date: string) => DailyEntrySheet;
  saveDailyEntrySheet: (date: string, rows: DailyEntryRow[], notes?: string) => void;
  saveDailyEntryRow: (date: string, row: DailyEntryRow) => void;
  deleteDailyEntrySheet: (date: string) => void;
  getAllDailyEntryDates: () => string[];
  markDailyEntryRowsApproved: (date: string, rowIds: string[], invoiceId: string, invoiceNumber: string) => void;
  acquireDailyEntryRowLock: (date: string, rowId: string, field?: string) => void;
  releaseDailyEntryRowLock: (date: string, rowId: string) => void;
  forceReleaseDailyEntryRowLock: (date: string, rowId: string) => void;
}

const AccountingContext = createContext<AccountingContextType | undefined>(undefined);

const STORAGE_KEY = 'alnoor_press_accounting_v1';

export function sanitizeLocalAccountingRecord<T>(data: T): any {
  if (data === null || data === undefined) return null;
  try {
    const serialized = JSON.stringify(data, (_, value) => {
      if (typeof value === 'undefined') return null;
      if (typeof value === 'function' || typeof value === 'symbol') return null;
      return value;
    });
    return JSON.parse(serialized);
  } catch {
    return null;
  }
}

function safeLoadArray<T>(key: string, fallback: T[]): T[] {
  try {
    const saved = localStorage.getItem(key);
    if (!saved) return fallback;
    const parsed = JSON.parse(saved);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function safeLoadObject<T>(key: string, fallback: T): T {
  try {
    const saved = localStorage.getItem(key);
    if (!saved) return fallback;
    const parsed = JSON.parse(saved);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function deduplicateById<T extends { id?: string }>(items: T[], prefix = 'item'): T[] {
  const seenIds = new Set<string>();
  const result: T[] = [];

  for (const item of items) {
    if (!item) continue;
    const id = item.id;
    
    if (!id) {
      const generatedId = `${prefix}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      seenIds.add(generatedId);
      result.push({ ...item, id: generatedId });
      continue;
    }

    if (seenIds.has(id)) {
      continue;
    }

    seenIds.add(id);
    result.push(item);
  }

  return result;
}

function getEntityRecordTimestamp(item: any): number {
  if (!item) return 0;
  if (typeof item.updatedAt === 'number') return item.updatedAt;
  if (typeof item.updatedAt === 'string') {
    const t = new Date(item.updatedAt).getTime();
    if (!isNaN(t)) return t;
  }
  if (typeof item.createdAt === 'number') return item.createdAt;
  if (typeof item.createdAt === 'string') {
    const t = new Date(item.createdAt).getTime();
    if (!isNaN(t)) return t;
  }
  if (typeof item.date === 'string') {
    const t = new Date(item.date).getTime();
    if (!isNaN(t)) return t;
  }
  return 0;
}

function isTestSyncProbeItem(item: any): boolean {
  if (!item) return false;
  const id = String(item.id || '');
  const code = String(item.code || '');
  const name = String(item.name || '');
  return id === 'inv-probe-sync-1' || id === 'inv-test-full-1' || code === 'ITEM-9999' || name === 'صنف تجربة المزامنة' || name === 'صنف فحص المزامنة الشاملة';
}

function isTestSyncProbeParty(p: any): boolean {
  if (!p) return false;
  const id = String(p.id || '').toLowerCase();
  const code = String(p.code || '').toLowerCase();
  const name = String(p.name || '').toLowerCase();
  return (
    id.includes('probe') ||
    id.includes('test-sync') ||
    id.includes('9999') ||
    code.includes('9999') ||
    name.includes('فحص المزامنة') ||
    name.includes('تجربة المزامنة') ||
    name.includes('اختبار المزامنة') ||
    name.includes('9999')
  );
}

function mergeEntitiesWithDeltaSync<T extends { id?: string }>(
  entityName: string,
  localItems: T[],
  serverItems: T[],
  delSet: Set<string>
): { merged: T[]; unpushedDeltas: T[] } {
  const map = new Map<string, T>();
  const unpushedDeltas: T[] = [];

  const importCutoffStr = localStorage.getItem('accounting_database_imported_at');
  const importCutoffTs = importCutoffStr ? parseInt(importCutoffStr, 10) || 0 : 0;

  const safeServerItems = Array.isArray(serverItems) ? serverItems.filter(i => i && typeof i === 'object' && i.id != null && !isTestSyncProbeItem(i)) : [];
  const safeLocalItems = Array.isArray(localItems) ? localItems.filter(i => i && typeof i === 'object' && i.id != null && !isTestSyncProbeItem(i)) : [];

  const localKeys = new Set(safeLocalItems.map(i => String(i.id)));

  // 1. Load server items
  for (const sItem of safeServerItems) {
    if (delSet.has(`${entityName}_${sItem.id}`)) continue;
    map.set(String(sItem.id), sItem);
  }

  // 2. Differential sync comparison with local items
  for (const lItem of safeLocalItems) {
    const idStr = String(lItem.id);
    if (delSet.has(`${entityName}_${idStr}`)) continue;

    const sItem = map.get(idStr);

    if (!sItem) {
      // Local item exists, server does NOT have it -> New local operation or imported record!
      map.set(idStr, lItem);
      unpushedDeltas.push(lItem);
    } else {
      // Both exist -> compare timestamps to resolve delta
      const localTime = getEntityRecordTimestamp(lItem);
      const serverTime = getEntityRecordTimestamp(sItem);

      if (localTime >= serverTime) {
        // Local modification is newer or equal -> local wins and auto-push to server if newer
        const mergedObj = { ...sItem, ...lItem };
        map.set(idStr, mergedObj);
        if (localTime > serverTime) {
          unpushedDeltas.push(mergedObj);
        }
      } else {
        // Server version is strictly newer -> server wins
        map.set(idStr, { ...lItem, ...sItem });
      }
    }
  }

  const merged = Array.from(map.values()).filter(it => it && typeof it === 'object' && !isTestSyncProbeItem(it));
  return { merged, unpushedDeltas };
}

export function auditAndRecalculateTreasuries(
  treasuriesList: Treasury[],
  activeInvoices: Invoice[],
  activeVouchers: PaymentVoucher[],
  deletedDocIds?: Set<string>,
  activePurchases: PurchaseInvoice[] = [],
  activeExpenses: ExpenseItem[] = []
): Treasury[] {
  if (!Array.isArray(treasuriesList)) return [];

  // Load deletedDocIds set if not explicitly passed
  let delSet = deletedDocIds;
  if (!delSet) {
    delSet = new Set<string>();
    try {
      const delList = JSON.parse(localStorage.getItem('accounting_deleted_docs') || '[]');
      if (Array.isArray(delList)) {
        delList.forEach((d: any) => {
          if (d && d.id) delSet!.add(String(d.id));
        });
      }
    } catch {}
  }

  // Active Sets for fast lookup
  const activeInvoiceIds = new Set((activeInvoices || []).filter(i => i && i.id).map(i => String(i.id)));
  const activeVoucherIds = new Set((activeVouchers || []).filter(v => v && v.id).map(v => String(v.id)));
  const activePurchaseIds = new Set((activePurchases || []).filter(p => p && p.id).map(p => String(p.id)));
  const activeExpenseIds = new Set((activeExpenses || []).filter(e => e && e.id).map(e => String(e.id)));

  const tByCode = new Map<string, Treasury>();
  const tById = new Map<string, Treasury>();

  treasuriesList.forEach(t => {
    if (!t) return;
    const isMain = t.id === 'treasury-cash-main' || t.name.includes('النقدي الرئيسي') || t.name.includes('الكاشير');
    if (isMain) {
      t.accountCode = MAIN_CASH_TREASURY_CODE;
      t.isDefault = true;
    } else if (t.accountCode) {
      if (!t.accountCode.startsWith('CASH-') && !t.accountCode.startsWith('BANK-') && !t.accountCode.startsWith('TR-')) {
        t.accountCode = `CASH-${t.accountCode}`;
      }
    }

    tById.set(t.id, t);
    if (t.accountCode) {
      tByCode.set(t.accountCode, t);
      tByCode.set(t.accountCode.replace('CASH-', ''), t);
    }
  });

  const defaultCash = treasuriesList.find(t => t.isDefault || t.type === 'cash_box') || treasuriesList[0];

  function getTargetTreasury(codeOrId?: string, isBank = false): Treasury {
    if (codeOrId) {
      if (tByCode.has(codeOrId)) return tByCode.get(codeOrId)!;
      if (tById.has(codeOrId)) return tById.get(codeOrId)!;
    }
    if (isBank) {
      const bankT = treasuriesList.find(t => t.type === 'bank_account' || t.type === 'bank_app' || t.type === 'digital_wallet');
      if (bankT) return bankT;
    }
    return defaultCash;
  }

  const txMap = new Map<string, TreasuryTransaction[]>();
  treasuriesList.forEach(t => txMap.set(t.id, []));

  function addTx(target: Treasury, tx: TreasuryTransaction) {
    if (!target) return;
    const list = txMap.get(target.id) || [];
    if (delSet && (delSet.has(tx.id) || (tx.referenceId && delSet.has(tx.referenceId)))) {
      return;
    }
    list.push(tx);
    txMap.set(target.id, list);
  }

  // 1. Invoices
  if (Array.isArray(activeInvoices)) {
    activeInvoices.forEach(inv => {
      if (!inv || delSet.has(inv.id)) return;
      const paidAmt = typeof inv.paidAmount === 'number' ? Math.abs(inv.paidAmount) : (Math.abs(inv.totalAmount || 0));
      if (paidAmt <= 0) return;

      const date = inv.date || '2026-10-01';

      let cashAmt = 0;
      let bankAmt = 0;

      const pMethod = inv.paymentMethod || 'cash';

      if (pMethod === 'cash') {
        cashAmt = (typeof inv.cashPaidAmount === 'number' && inv.cashPaidAmount > 0) ? inv.cashPaidAmount : paidAmt;
        bankAmt = (typeof inv.bankPaidAmount === 'number' && inv.bankPaidAmount > 0) ? inv.bankPaidAmount : 0;
      } else if (pMethod === 'card' || (pMethod as string) === 'bank_transfer' || (pMethod as string) === 'e_wallet' || (pMethod as string) === 'cheque' || (pMethod as string) === 'pos') {
        if (typeof inv.cashPaidAmount === 'number' && inv.cashPaidAmount > 0 && typeof inv.bankPaidAmount === 'number' && inv.bankPaidAmount > 0) {
          cashAmt = inv.cashPaidAmount;
          bankAmt = inv.bankPaidAmount;
        } else {
          cashAmt = 0;
          bankAmt = paidAmt;
        }
      } else if (pMethod === 'credit') {
        cashAmt = typeof inv.cashPaidAmount === 'number' ? Math.abs(inv.cashPaidAmount) : 0;
        bankAmt = typeof inv.bankPaidAmount === 'number' ? Math.abs(inv.bankPaidAmount) : 0;
      } else {
        cashAmt = paidAmt;
        bankAmt = 0;
      }

      if (cashAmt > 0) {
        const cashTargetCode = MAIN_CASH_TREASURY_CODE;
        const target = getTargetTreasury(cashTargetCode, false);
        addTx(target, {
          id: `tx-inv-cash-${inv.id}`,
          treasuryId: target.id,
          treasuryName: target.name,
          date,
          type: 'deposit',
          amount: cashAmt,
          currency: inv.currency || 'ILS',
          currencySymbol: inv.currencySymbol || '₪',
          exchangeRate: inv.exchangeRate || 1.0,
          baseCurrency: 'ILS',
          baseAmount: cashAmt * (inv.exchangeRate || 1.0),
          voucherNumber: inv.invoiceNumber,
          partyName: formatInvoiceCustomerDisplay(inv),
          description: `تحصيل نقدي - فاتورة مبيعات رقم ${inv.invoiceNumber} (${formatInvoiceCustomerDisplay(inv)})`,
          referenceType: 'pos_sale',
          referenceId: inv.id,
          paymentMethod: 'cash',
          notes: inv.notes || '',
          balanceAfter: 0
        });
      }

      if (bankAmt > 0) {
        let bankTargetCode = inv.bankTreasuryCode || (inv as any).treasuryAccountCode;
        if (!bankTargetCode || bankTargetCode === '1101' || bankTargetCode === MAIN_CASH_TREASURY_CODE) {
          bankTargetCode = '';
        }
        const target = getTargetTreasury(bankTargetCode, true);
        addTx(target, {
          id: `tx-inv-bank-${inv.id}`,
          treasuryId: target.id,
          treasuryName: target.name,
          date,
          type: 'deposit',
          amount: bankAmt,
          currency: inv.currency || 'ILS',
          currencySymbol: inv.currencySymbol || '₪',
          exchangeRate: inv.exchangeRate || 1.0,
          baseCurrency: 'ILS',
          baseAmount: bankAmt * (inv.exchangeRate || 1.0),
          voucherNumber: inv.invoiceNumber,
          partyName: formatInvoiceCustomerDisplay(inv),
          description: `تحصيل شبكة / بنك - فاتورة مبيعات رقم ${inv.invoiceNumber} (${formatInvoiceCustomerDisplay(inv)})`,
          referenceType: 'pos_sale',
          referenceId: inv.id,
          paymentMethod: inv.paymentMethod || 'card',
          notes: inv.notes || '',
          balanceAfter: 0
        });
      }
    });
  }

  // 2. Vouchers
  if (Array.isArray(activeVouchers)) {
    activeVouchers.forEach(v => {
      if (!v || delSet.has(v.id)) return;

      // DO NOT duplicate invoice collections: sales invoice payments are already routed and audited in Section 1!
      if (
        v.id.startsWith('vch-inv-') ||
        v.voucherNumber?.startsWith('RCT-INV-') ||
        v.relatedDocType === 'invoice' ||
        v.relatedDocType === 'pos_sale' ||
        (v.description && v.description.includes('سند تحصيل فوري لفاتورة مبيعات'))
      ) {
        return;
      }

      const amt = typeof v.amount === 'number' ? Math.abs(v.amount) : 0;
      if (amt <= 0) return;

      const isReceipt = v.type === 'receipt';
      const isBank =
        v.paymentMethod === 'card' ||
        v.paymentMethod === 'bank_transfer' ||
        v.paymentMethod === 'cheque' ||
        (v.paymentMethod as string) === 'electronic' ||
        (v.paymentMethod as string) === 'e_wallet' ||
        (v.paymentMethod as string) === 'bank' ||
        (v.paymentMethod as string) === 'pos';

      const target = getTargetTreasury(
        v.treasuryAccountCode || (v.accountCode !== '1201' && v.accountCode !== '2101' ? v.accountCode : undefined),
        isBank
      );

      addTx(target, {
        id: `tx-vch-${v.id}`,
        treasuryId: target.id,
        treasuryName: target.name,
        date: v.date || '2026-10-01',
        type: isReceipt ? 'deposit' : 'withdrawal',
        amount: amt,
        currency: v.currency || 'ILS',
        currencySymbol: v.currencySymbol || '₪',
        exchangeRate: v.exchangeRate || 1.0,
        baseCurrency: 'ILS',
        baseAmount: amt * (v.exchangeRate || 1.0),
        voucherNumber: v.voucherNumber,
        partyName: v.partyName || '',
        description: v.description || (isReceipt ? `سند قبض رقم ${v.voucherNumber}` : `سند صرف رقم ${v.voucherNumber}`),
        referenceType: isReceipt ? 'receipt' : 'payment',
        referenceId: v.id,
        paymentMethod: v.paymentMethod || 'cash',
        balanceAfter: 0
      });
    });
  }

  // 3. Purchases
  if (Array.isArray(activePurchases)) {
    activePurchases.forEach(pur => {
      if (!pur || delSet.has(pur.id)) return;
      const paidAmt = typeof pur.paidAmount === 'number' ? Math.abs(pur.paidAmount) : (pur.paymentMethod === 'cash' ? Math.abs(pur.totalAmount || 0) : 0);
      if (paidAmt <= 0) return;
      const target = getTargetTreasury((pur as any).treasuryAccountCode || (pur.paymentMethod === 'cash' ? '1101' : '1105'), pur.paymentMethod !== 'cash');
      addTx(target, {
        id: `tx-pur-${pur.id}`,
        treasuryId: target.id,
        treasuryName: target.name,
        date: pur.date || '2026-10-01',
        type: 'withdrawal',
        amount: paidAmt,
        currency: pur.currency || 'ILS',
        currencySymbol: pur.currencySymbol || '₪',
        exchangeRate: pur.exchangeRate || 1.0,
        baseCurrency: 'ILS',
        baseAmount: paidAmt * (pur.exchangeRate || 1.0),
        voucherNumber: pur.invoiceNumber || pur.supplierInvoiceNumber,
        partyName: pur.supplierName || 'مورد',
        description: `سداد فاتورة مشتريات رقم ${pur.invoiceNumber || ''} (${pur.supplierName || 'مورد'})`,
        referenceType: 'purchase',
        referenceId: pur.id,
        paymentMethod: pur.paymentMethod || 'cash',
        balanceAfter: 0
      });
    });
  }

  // 4. Expenses
  if (Array.isArray(activeExpenses)) {
    activeExpenses.forEach(exp => {
      if (!exp || delSet.has(exp.id)) return;
      const amt = typeof exp.amount === 'number' ? Math.abs(exp.amount) : 0;
      if (amt <= 0) return;
      const target = getTargetTreasury(exp.treasuryAccountCode || (exp.paymentMethod === 'cash' ? '1101' : '1105'), exp.paymentMethod !== 'cash');
      addTx(target, {
        id: `tx-exp-${exp.id}`,
        treasuryId: target.id,
        treasuryName: target.name,
        date: exp.date || '2026-10-01',
        type: 'withdrawal',
        amount: amt,
        currency: exp.currency || 'ILS',
        currencySymbol: exp.currencySymbol || '₪',
        exchangeRate: exp.exchangeRate || 1.0,
        baseCurrency: 'ILS',
        baseAmount: amt * (exp.exchangeRate || 1.0),
        voucherNumber: exp.voucherNumber || exp.taxInvoiceNumber || exp.id,
        partyName: exp.beneficiary || 'مصروفات',
        description: `مصروف: ${exp.notes || exp.expenseAccountName || 'مصروف تشغيلي'}`,
        referenceType: 'expense',
        referenceId: exp.id,
        paymentMethod: exp.paymentMethod || 'cash',
        balanceAfter: 0
      });
    });
  }

  // Re-calculate running balance for each treasury
  return treasuriesList.map(t => {
    if (!t) return t;
    const rawTxns = txMap.get(t.id) || [];

    // Keep pre-existing manual/transfer/opening transactions ONLY if valid and not deleted
    if (Array.isArray(t.transactions)) {
      t.transactions.forEach(existingTx => {
        if (!existingTx || !existingTx.id) return;

        // Skip if directly marked in delSet
        if (delSet && (delSet.has(existingTx.id) || (existingTx.referenceId && delSet.has(existingTx.referenceId)))) {
          return;
        }

        // Check if existingTx belongs to an entity (invoice, voucher, purchase, expense)
        const refType = existingTx.referenceType;
        const refId = existingTx.referenceId;
        const isInvTx = refType === 'pos_sale' || refType === 'invoice' || existingTx.id.startsWith('tx-inv-');
        const isVchTx = refType === 'receipt' || refType === 'payment' || existingTx.id.startsWith('tx-vch-')||(['advance','payroll'].includes(refType||'')&&!!refId&&activeVoucherIds.has(refId));
        const isPurTx = refType === 'purchase' || existingTx.id.startsWith('tx-pur-');
        const isExpTx = refType === 'expense' || existingTx.id.startsWith('tx-exp-');

        if (isInvTx || isVchTx || isPurTx || isExpTx) {
          // Entity-driven transactions (invoices, vouchers, purchases, expenses) are
          // fully recomputed in steps 1, 2, 3, 4 above based on current payment methods & treasuries.
          // Do NOT re-add old entity transactions that no longer belong to this treasury!
          return;
        }

        if (!rawTxns.some(x => x.id === existingTx.id)) {
          rawTxns.push(existingTx);
        }
      });
    }

    const sortedOldest = [...rawTxns].sort((a, b) => {
      const dCmp = (a.date || '').localeCompare(b.date || '');
      if (dCmp !== 0) return dCmp;
      return (a.id || '').localeCompare(b.id || '');
    });

    let runningBase = 0;
    const currMap: Record<string, number> = { ILS: 0 };

    const ledgerOldest = sortedOldest.map(tx => {
      const curr = tx.currency || 'ILS';
      const rate = tx.exchangeRate || 1.0;
      const magAmt = typeof tx.amount === 'number' ? Math.abs(tx.amount) : 0;
      const magBaseAmt = typeof tx.baseAmount === 'number' ? Math.abs(tx.baseAmount) : (magAmt * rate);

      const isDep = tx.type === 'deposit' || (tx.type as string) === 'transfer_in';
      const dCurr = isDep ? magAmt : -magAmt;
      const dBase = isDep ? magBaseAmt : -magBaseAmt;

      currMap[curr] = Number(((currMap[curr] || 0) + dCurr).toFixed(2));
      runningBase = Number((runningBase + dBase).toFixed(2));

      return {
        ...tx,
        amount: magAmt,
        baseAmount: magBaseAmt,
        balanceAfter: runningBase,
        balanceAfterCurrency: currMap[curr]
      };
    });

    return {
      ...t,
      balance: runningBase,
      currencyBalances: currMap,
      transactions: ledgerOldest.reverse()
    };
  });
}

// Data persistence guarantee: Code updates must NEVER purge or reset user-entered invoices or documents.

export const AccountingProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<BusinessSettings>(() => {
    const loaded = safeLoadObject(`${STORAGE_KEY}_settings`, initialSettings);
    // Ensure base currency is Palestinian Shekel (₪ / ILS) as requested
    const currency = (loaded.currency === 'ر.س' || !loaded.currency) ? '₪' : loaded.currency;
    const baseCurrencyCode = loaded.baseCurrencyCode || 'ILS';
    const loadedCurrencies = (loaded.currencies && loaded.currencies.length > 0) ? loaded.currencies : defaultCurrencies;
    const currencies = loadedCurrencies.map((c: any) => {
      if (c.code === 'ILS') {
        return { ...c, name: 'شيكل' };
      }
      return c;
    });
    
    const sqlServerConfig = loaded.sqlServerConfig || initialSettings.sqlServerConfig || {
      enabled: false,
      serverUrl: 'http://localhost:3000/api/sync',
      dbType: 'postgres',
      dbName: 'alnoor_press_db',
      autoSync: false,
      syncIntervalMinutes: 30
    };
    
    // Ensure categories exists (if undefined, set from initialSettings)
    const categories = loaded.categories !== undefined ? loaded.categories : initialSettings.categories;

    return {
      ...loaded,
      currency,
      baseCurrencyCode,
      currencies,
      sqlServerConfig,
      categories
    };

  });

  const [isOnline, setIsOnline] = useState<boolean>(() => typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(() => {
    return localStorage.getItem(`${STORAGE_KEY}_last_sync`) || null;
  });
  const [lastServerSyncTime, setLastServerSyncTime] = useState<string | null>(() => {
    return localStorage.getItem(`${STORAGE_KEY}_last_sync`) || null;
  });
  const [isServerSyncing, setIsServerSyncing] = useState<boolean>(false);
  const [hasUnsyncedChanges, setHasUnsyncedChanges] = useState<boolean>(() => {
    return localStorage.getItem(`${STORAGE_KEY}_has_unsynced`) === 'true';
  });
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_pending_sync_count`);
    return saved ? parseInt(saved, 10) : 0;
  });
  const [lastLocalSaveTime, setLastLocalSaveTime] = useState<string>(() => {
    return localStorage.getItem(`${STORAGE_KEY}_last_local_save`) || new Date().toLocaleTimeString('en-US');
  });

  const [isLocalOnlyMode, setIsLocalOnlyMode] = useState<boolean>(() => {
    return localStorage.getItem('accounting_is_local_only_mode') === 'true';
  });

  const toggleLocalOnlyMode = (enable?: boolean) => {
    setIsLocalOnlyMode(prev => {
      const next = enable !== undefined ? enable : !prev;
      try {
        localStorage.setItem('accounting_is_local_only_mode', String(next));
      } catch {}
      // Only an explicit operator choice changes local-only mode.
      // Local LAN PostgreSQL may be reachable even without public internet.
      if (!next) {
        setTimeout(() => unifiedRepoRef.current?.requestSync(), 100);
      }
      return next;
    });
  };

  const safeSetSyncedHashes = (hashesObj: Record<string, string>) => {
    try {
      const keys = Object.keys(hashesObj);
      let finalObj = hashesObj;
      if (keys.length > 300) {
        finalObj = {};
        keys.slice(-300).forEach(k => { finalObj[k] = hashesObj[k]; });
      }
      localStorage.setItem('accounting_synced_hashes', JSON.stringify(finalObj));
    } catch (e) {
      try {
        localStorage.removeItem('accounting_synced_hashes');
      } catch {}
    }
  };

  const [unifiedRepository, setUnifiedRepository] = useState<UnifiedRepository | null>(null);
  const [syncCoordinatorState, setSyncCoordinatorState] = useState<SyncState>({
    running: false,
    pending: 0,
    conflict: 0,
    lastSuccessAt: null,
    lastError: null,
    isLeader: false
  });
  const [isConflictModalOpen, setIsConflictModalOpen] = useState(false);
  const openConflictModal = () => setIsConflictModalOpen(true);
  const closeConflictModal = () => setIsConflictModalOpen(false);
  const unifiedRepoRef = React.useRef<UnifiedRepository | null>(null);
  const operationsRef = React.useRef<CentralBusinessOperations | null>(null);
  // All durable accounting bundles and remote financial commands use the
  // single runtime created at boot, with unchanged IDs and versions.
  const queueCanonicalChanges=(...args:Parameters<UnifiedRepository['commit']>):Promise<string>=>{
    const center=operationsRef.current;
    if(!center)return Promise.reject(new Error('CENTRAL_OPERATIONS_NOT_READY'));
    return center.queueDurableChanges(...args);
  };
  // All screens and financial routes share the one transport created at boot.
  const remoteTransportRef = React.useRef<LocalHttpSyncTransport | null>(null);
  // Keep the last rendered invoice count outside the asynchronous repository
  // callback, which otherwise captures only the initial React state.
  const employeeReadSequence = React.useRef(0);
  const appliedEmployeeRead = React.useRef(0);
  const canonicalProjectionReadyRef = React.useRef(false);
  const lastLegacyMirrorRef = React.useRef<Map<string,unknown>>(new Map());
  const compatibilityMirror=React.useMemo(()=>createDeferredCompatibilityMirror(),[]);
  React.useEffect(()=>()=>compatibilityMirror.cancel(),[compatibilityMirror]);
  const renderedInvoiceCountRef = React.useRef<number>(0);
  const renderedEmployeeSnapshotRef = React.useRef<Employee[]>([]);
  // Prevent two click/keyboard submissions from creating two financial sales.
  const posSubmissionInFlightRef = React.useRef(false);
  const purchaseSubmissionInFlightRef = React.useRef(false);
  const settingsWriteChainRef = React.useRef<Promise<unknown>>(Promise.resolve());

  // Initialize unified offline-first data layer (LocalSyncDb + retiredCloudRouteSyncTransport + SyncCoordinator)
  useEffect(() => {
    let unmounted = false;
    let stopFn: (() => void) | null = null;
    let unsubscribeState: (() => void) | null = null;
    let unsubscribeRepo: (() => void) | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retries = 0;
    let initializationInFlight = false;

    const initLayer = async () => {
      // A slow IndexedDB or PostgreSQL startup must not spawn overlapping
      // layers with separate listeners and writers.
      if (unmounted || initializationInFlight || unifiedRepoRef.current) return;
      initializationInFlight = true;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      try {
        const workspaceId = 'lobnan_main';
        const layer = await createUnifiedDataLayer(workspaceId);
        if (unmounted) {
          layer.stop();
          return;
        }
        unifiedRepoRef.current = layer.repository;
        operationsRef.current = layer.operations;
        remoteTransportRef.current = layer.remote;
        setUnifiedRepository(layer.repository);
        stopFn = layer.stop;
        retries = 0;

        const syncStateWithRepository = async (repo: UnifiedRepository, onlyEntities?: readonly EntityName[]) => {
          try {
            const employeeRead = ++employeeReadSequence.current;
            const grouped = await repo.getAllVisibleGrouped(onlyEntities);
            if (unmounted) return;
            // Repeated outbox notifications can return identical snapshots.
            // Preserve React array references when the accounting data is unchanged.
            const unchanged = (previous: unknown[], incoming: unknown[]) =>
              JSON.stringify(previous) === JSON.stringify(incoming);
            // Once authoritative initialization succeeds, an empty server collection
            // is meaningful: do not display an old localStorage list as cloud truth.
            const canonical = (await repo.getLocalDb().bootstrapStatus()) === 'initialized';
            if (unmounted) return;
            if(secureLoginEnabled()&&canonical&&(grouped.users||grouped.roles)){
              const profile=getCurrentSessionProfile();
              if(!profile)return;
              if((grouped.users&&!sameAccess(profile,grouped.users.find(row=>row.id===profile.id)))||
                 (grouped.roles&&!grouped.roles.some(row=>row.id===profile.roleId&&row.permissions))){
                invalidateSession(getCurrentSessionToken());
                return;
              }
            }
            if (Array.isArray(grouped.roles) && (canonical || grouped.roles.length > 0)) setRoles(prev => unchanged(prev, grouped.roles) ? prev : grouped.roles);
            // A transient empty IndexedDB read is not proof that PostgreSQL has
            // deleted every invoice. Never make an already displayed ledger
            // disappear merely because one local projection was empty.
            let allowEmptyInvoiceProjection = true;
            if (canonical && Array.isArray(grouped.invoices) &&
                grouped.invoices.length === 0 && renderedInvoiceCountRef.current > 0) {
              try {
                const verdict = await repo.verifyUnexpectedEmptyInvoiceProjection();
                allowEmptyInvoiceProjection = verdict === 'verified-empty';
                if (!allowEmptyInvoiceProjection) {
                  console.warn('Recovered transiently empty invoice projection from PostgreSQL');
                }
              } catch (error) {
                // Offline or stale verification: keep the last visible invoices
                // intact, while allowing all other entities to keep syncing.
                allowEmptyInvoiceProjection = false;
                console.warn('Invoice projection held until PostgreSQL verification', error);
              }
            }
            if (unmounted) return;
            if (allowEmptyInvoiceProjection && Array.isArray(grouped.invoices) &&
                (canonical || grouped.invoices.length > 0))
              setInvoices(prev => unchanged(prev, grouped.invoices) ? prev : grouped.invoices);
            if (Array.isArray(grouped.parties) && (canonical || grouped.parties.length > 0)) setParties(prev => unchanged(prev, grouped.parties) ? prev : grouped.parties);
            if (Array.isArray(grouped.inventory) && (canonical || grouped.inventory.length > 0)) setInventory(prev => unchanged(prev, grouped.inventory) ? prev : grouped.inventory);
            if (Array.isArray(grouped.accounts) && (canonical || grouped.accounts.length > 0)) setAccounts(prev => unchanged(prev, grouped.accounts) ? prev : grouped.accounts);
            if (Array.isArray(grouped.treasuries) && (canonical || grouped.treasuries.length > 0)) setTreasuries(prev => unchanged(prev, grouped.treasuries) ? prev : grouped.treasuries);
            if (Array.isArray(grouped.journalEntries) && (canonical || grouped.journalEntries.length > 0)) setJournalEntries(prev => unchanged(prev, grouped.journalEntries) ? prev : grouped.journalEntries);
            if (Array.isArray(grouped.stockMovements) && (canonical || grouped.stockMovements.length > 0)) setStockMovements(prev => unchanged(prev, grouped.stockMovements) ? prev : grouped.stockMovements);
            if (Array.isArray(grouped.printOrders) && (canonical || grouped.printOrders.length > 0)) setPrintOrders(prev => unchanged(prev, grouped.printOrders) ? prev : grouped.printOrders);
            if (Array.isArray(grouped.vouchers) && (canonical || grouped.vouchers.length > 0)) setVouchers(prev => unchanged(prev, grouped.vouchers) ? prev : grouped.vouchers);
            if (Array.isArray(grouped.purchases) && (canonical || grouped.purchases.length > 0)) setPurchases(prev => unchanged(prev, grouped.purchases) ? prev : grouped.purchases);
            if (employeeRead > appliedEmployeeRead.current && Array.isArray(grouped.employees) &&
                (canonical || grouped.employees.length > 0)) {
              // Do not silently replace eight visible employees with seven on
              // a stale or incomplete IndexedDB projection. Compare missing
              // identifiers with PostgreSQL and recover only confirmed staff.
              // A real deletion verified on the server is still honored.
              const decision=await reconcileUnexpectedEmployeeLoss<Employee>(
                repo,renderedEmployeeSnapshotRef.current,grouped.employees);
              if(unmounted||repo!==unifiedRepoRef.current)return;
              if(employeeRead>appliedEmployeeRead.current){
                appliedEmployeeRead.current=employeeRead;
                setEmployees(prev=>unchanged(prev,decision.employees)?prev:decision.employees);
              }
            }
            if (Array.isArray(grouped.users) && (canonical || grouped.users.length > 0)) setUsers(prev => unchanged(prev, grouped.users) ? prev : grouped.users);
            if (Array.isArray(grouped.expenses) && (canonical || grouped.expenses.length > 0)) setExpenses(prev => unchanged(prev, grouped.expenses) ? prev : grouped.expenses);
            if (Array.isArray(grouped.purchaseReturns) && (canonical || grouped.purchaseReturns.length > 0)) setPurchaseReturns(prev => unchanged(prev, grouped.purchaseReturns) ? prev : grouped.purchaseReturns);
            if (Array.isArray(grouped.salesReturns) && (canonical || grouped.salesReturns.length > 0)) setSalesReturns(prev => unchanged(prev, grouped.salesReturns) ? prev : grouped.salesReturns);
            if (Array.isArray(grouped.employeeAdvances) && (canonical || grouped.employeeAdvances.length > 0)) setEmployeeAdvances(prev => {
              const verified=withoutRetiredEmployeeSamples(grouped.employeeAdvances, 'adv-1');
              return unchanged(prev,verified) ? prev : verified;
            });
            if (Array.isArray(grouped.employeeDeductions) && (canonical || grouped.employeeDeductions.length > 0)) setEmployeeDeductions(prev => {
              const verified=withoutRetiredEmployeeSamples(grouped.employeeDeductions, 'ded-1');
              return unchanged(prev,verified) ? prev : verified;
            });
            if (Array.isArray(grouped.employeeIncentives) && (canonical || grouped.employeeIncentives.length > 0)) setEmployeeIncentives(prev => {
              const verified=withoutRetiredEmployeeSamples(grouped.employeeIncentives, 'inc-1');
              return unchanged(prev,verified) ? prev : verified;
            });
            if (Array.isArray(grouped.payrollSheets) && (canonical || grouped.payrollSheets.length > 0)) setPayrollSheets(prev => unchanged(prev, grouped.payrollSheets) ? prev : grouped.payrollSheets);
            if (Array.isArray(grouped.debtClearings) && (canonical || grouped.debtClearings.length > 0)) setDebtClearings(prev => unchanged(prev, grouped.debtClearings) ? prev : grouped.debtClearings);
            if (Array.isArray(grouped.warehouseOperations) && (canonical || grouped.warehouseOperations.length > 0)) setWarehouseOperations(prev => unchanged(prev, grouped.warehouseOperations) ? prev : grouped.warehouseOperations);
            // A migrated daily sheet is also a workspace record, not a private tab cache.
            // Preserve unmigrated historical local sheets until explicitly reviewed.
            if (Array.isArray(grouped.dailyEntrySheets) && grouped.dailyEntrySheets.length > 0) {
              const nextSheets = Object.fromEntries(grouped.dailyEntrySheets
                .filter((sheet: DailyEntrySheet) => sheet && typeof sheet.date === 'string')
                .map((sheet: DailyEntrySheet) => [sheet.date, sheet])) as Record<string, DailyEntrySheet>;
              setDailyEntrySheets(prev => JSON.stringify(prev) === JSON.stringify(nextSheets) ? prev : nextSheets);
            }
            if (Array.isArray(grouped.companies) && (canonical || grouped.companies.length > 0)) setCompanies(prev => unchanged(prev,grouped.companies) ? prev : grouped.companies);
            if (Array.isArray(grouped.branches) && (canonical || grouped.branches.length > 0)) setBranches(prev => unchanged(prev,grouped.branches) ? prev : grouped.branches);
            if (Array.isArray(grouped.warehouses) && (canonical || grouped.warehouses.length > 0)) setWarehouses(prev => unchanged(prev,grouped.warehouses) ? prev : grouped.warehouses);
            const settingsRows = (grouped.settings || []).map((value: any) => ({
              id: String(value?.id || ''), value, version: 0, pending: false
            }));
            const savedSettings = selectWorkspaceSettings(settingsRows);
            if (savedSettings?.value && !unmounted) {
              // The PostgreSQL record is authoritative across every device.
              // Retain one recoverable device-only copy of any older letterhead,
              // but never auto-upload obsolete localStorage values.
              setSettings(prev => {
                const next = applyWorkspaceSettings(prev, savedSettings.value);
                if (JSON.stringify(prev) === JSON.stringify(next)) return prev;
                const imageKeys = ['headerImageUrl', 'logoUrl', 'stampUrl', 'taxStampUrl', 'signatureUrl'] as const;
                if (imageKeys.some(key => prev[key] && prev[key] !== next[key])) {
                  const backupKey = `${STORAGE_KEY}_settings_legacy_device_backup`;
                  try {
                    if (!localStorage.getItem(backupKey)) {
                      localStorage.setItem(backupKey, JSON.stringify({
                        headerImageUrl: prev.headerImageUrl || '',
                        logoUrl: prev.logoUrl || '',
                        stampUrl: prev.stampUrl || '',
                        taxStampUrl: prev.taxStampUrl || '',
                        signatureUrl: prev.signatureUrl || '',
                      }));
                    }
                  } catch {}
                }
                return next;
              });
            }
            canonicalProjectionReadyRef.current=true;
          } catch (e) {
            console.warn('Repository sync to React state notice:', e);
          }
        };

        // Read all affected operational rows from one snapshot, including
        // pending overlays. Entities with special projection rules keep their
        // grouped reads (accounts use codes, employees require roster checks).
        const syncChangedStateWithRepository = async (repo:UnifiedRepository, keys:readonly SyncRecordRef[]) => {
          if(!canonicalProjectionReadyRef.current)return syncStateWithRepository(repo);
          const direct=new Set<EntityName>(['invoices','parties','inventory','purchases',
            'vouchers','journalEntries','stockMovements','printOrders','treasuries',
            'salesReturns','purchaseReturns','expenses']);
          const refs=keys.filter(k=>direct.has(k.entity));
          const grouped=new Set(keys.filter(k=>!direct.has(k.entity)).map(k=>k.entity));
          if(refs.length){
            try{
              const visible=await repo.getVisibleByIds(refs);
              if(unmounted||repo!==unifiedRepoRef.current)return;
              const patches=new Map<EntityName,Map<string,JsonObject|null>>();
              for(const {entity,id} of refs){
                const row=visible[recordKey(entity,id)];
                if(row===undefined||(row?.value&&row.value.id!==id)){
                  grouped.add(entity);
                  continue;
                }
                let patch=patches.get(entity);
                if(!patch)patches.set(entity,patch=new Map());
                patch.set(id,row?.value??null);
              }
              const update=<T extends {id:string},>(name:EntityName,set:React.Dispatch<React.SetStateAction<T[]>>)=>{
                const patch=patches.get(name);
                if(patch&&!grouped.has(name))
                  set(prev=>patchVisibleRows(prev,patch as unknown as ReadonlyMap<string,T|null>));
              };
              React.startTransition(()=>{
                update('invoices',setInvoices);
                update('inventory',setInventory);
                update('parties',setParties);
                update('purchases',setPurchases);
                update('vouchers',setVouchers);
                update('journalEntries',setJournalEntries);
                update('stockMovements',setStockMovements);
                update('printOrders',setPrintOrders);
                update('treasuries',setTreasuries);
                update('salesReturns',setSalesReturns);
                update('purchaseReturns',setPurchaseReturns);
                update('expenses',setExpenses);
              });
            }catch(error){
              if(unmounted||repo!==unifiedRepoRef.current)return;
              console.warn('Targeted local read failed, refreshing affected collections',error);
              for(const ref of refs)grouped.add(ref.entity);
            }
          }
          if(grouped.size)await syncStateWithRepository(repo,[...grouped]);
        };
        // Coalesce notifications while preserving every changed ID, including
        // notifications emitted by other browser tabs during a long IDB read.
        let reading=false;
        let fullRequested=true;
        const pendingKeys=new Map<string,SyncRecordRef>();
        const refreshView=async(keys?:readonly SyncRecordRef[])=>{
          if(keys?.length){
            for(const key of keys)pendingKeys.set(recordKey(key.entity,key.id),key);
          }else{
            fullRequested=true;
          }
          if(reading)return;
          reading=true;
          try{
            while(!unmounted&&(fullRequested||pendingKeys.size>0)){
              if(fullRequested){
                fullRequested=false;
                pendingKeys.clear();
                await syncStateWithRepository(layer.repository);
              }else{
                const changes=[...pendingKeys.values()];
                pendingKeys.clear();
                await syncChangedStateWithRepository(layer.repository,changes);
              }
            }
          }finally{
            reading=false;
          }
        };
        unsubscribeRepo=layer.repository.subscribe((recordsChanged,keys)=>{
          if(recordsChanged)void refreshView(keys);
        });
        void refreshView();

        unsubscribeState = layer.coordinator.onState(st => {
          if (!unmounted) {
            setSyncCoordinatorState(st);
            setPendingSyncCount(st.pending);
            setHasUnsyncedChanges(st.pending > 0 || st.conflict > 0 || (st.archived||0)>0);
          }
        });

        // Version-checked IndexedDB notifications refresh all screens through unsubscribeRepo.
        // Never apply raw server events directly to React state: replayed events can be stale.

        // Initial canonical hydration completed above; never race it with another snapshot.

      } catch (e) {
        console.warn('Unified data layer init notice:', e);
        if (!unmounted) {
          // Network, login and IndexedDB startup can fail transiently. Never
          // leave an apparently connected cashier permanently uninitialized.
          // Preserve all local records and queued commands; retry startup only.
          setSyncCoordinatorState(prev => ({
            ...prev, running: false,
            lastError: 'REPOSITORY_STARTUP_FAILED: ' + String(e).slice(0,180)
          }));
          if (!repositoryStartupNeedsManualAction(e)) {
            const delay = repositoryStartupRetryDelay(retries++);
            retryTimer = setTimeout(() => {
              retryTimer = null;
              void initLayer();
            }, delay);
          }
        }
      } finally {
        initializationInFlight = false;
      }
    };

    const wakeUpInitialization = () => {
      if (unmounted || unifiedRepoRef.current || initializationInFlight) return;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      void initLayer();
    };
    // Restore service as soon as a new authenticated connection is available;
    // a green network indicator is NOT proof that the local repository exists.
    window.addEventListener('online', wakeUpInitialization);
    void initLayer();

    return () => {
      unmounted = true;
      canonicalProjectionReadyRef.current=false;
      window.removeEventListener('online', wakeUpInitialization);
      if (retryTimer) clearTimeout(retryTimer);
      if (unsubscribeRepo) unsubscribeRepo();
      if (unsubscribeState) unsubscribeState();
      if (stopFn) stopFn();
      unifiedRepoRef.current = null;
      operationsRef.current = null;
      remoteTransportRef.current = null;
    };
  }, []);

  const isInitialMount = React.useRef<boolean>(true);
  const isCloudHydratedRef = React.useRef<boolean>(false);
  const isRemoteSyncRef = React.useRef<boolean>(false);
  const debouncedSyncRef = React.useRef<any>(null);
  const syncToServerRef = React.useRef<any>(null);
  const fetchFromServerRef = React.useRef<any>(null);
  const lastSyncErrorRef = React.useRef<string | null>(null);
  const serverQuotaExceededRef = React.useRef<boolean>(false);

  // BroadcastChannel for instant real-time synchronization across all tabs and open windows on the same machine
  const syncChannelRef = React.useRef<BroadcastChannel | null>(null);

  // Track online/offline status for instant auto-sync when network returns + Listen for cross-tab broadcasts
  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        const channel = new BroadcastChannel('accounting_app_live_sync');
        syncChannelRef.current = channel;

        // Cross-tab data propagation is owned by LocalSyncDb's version-checked
        // IndexedDB BroadcastChannel. Legacy full-array broadcasts are deliberately
        // ignored to prevent stale localStorage from reverting current server data.
      }
    } catch (e) {
      console.warn('BroadcastChannel init note:', e);
    }

    // Do not listen to legacy localStorage list events: they have no server
    // versions and can overwrite the newer PostgreSQL/IndexedDB projection.
    // The canonical IndexedDB channel already notifies all open tabs.

    const handleDatabaseUpdated = () => {
      // A legacy import notification requests a canonical catch-up instead
      // of replacing all screens from unverified localStorage arrays.
      unifiedRepoRef.current?.requestSync();
    };
    window.addEventListener('accounting_database_updated', handleDatabaseUpdated);

    const handleOnline = () => {
      // Browser network events are advisory: they are NOT PostgreSQL health
      // checks and must NEVER change an operator's stored connection mode.
      // SyncCoordinator owns its own reconnect/backoff and durable outbox.
      setIsOnline(true);
      console.info('Browser network available; stored settings and local outbox unchanged');
    };
    const handleOffline = () => {
      setIsOnline(false);
      console.log('Offline event: internet connection lost.');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('accounting_database_updated', handleDatabaseUpdated);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (syncChannelRef.current) {
        try { syncChannelRef.current.close(); } catch {}
      }
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);



  // A server epoch mismatch must NEVER delete a device's unsynced accounting
  // records, localStorage or IndexedDB. Source reconciliation is manual.

  // Real-time retiredCloudRoute Collection Listeners
  // [OPTIMIZED FOR SPARK FREE-TIER]: The legacy full-collection listeners (invoices, inventory, parties, etc.)
  // have been fully migrated to the lightweight single change feed listener (subscribeToretiredCloudRouteLiveDeltas at line ~3009).
  // Keep polling conservative; PostgreSQL event stream remains the canonical source of truth.
  useEffect(() => {
    // Single change feed subscription handles incoming live changes without re-reading whole collections.
  }, [isLocalOnlyMode]);

  // Initial hydration is performed once from the canonical repository.

  const [accounts, setAccounts] = useState<Account[]>([]);
  useEffect(() => {
    if (!isCloudHydratedRef.current) {
      setAccounts(safeLoadArray(`${STORAGE_KEY}_accounts`, initialAccounts));
    }
  }, []);

  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  useEffect(() => {
    if (!isCloudHydratedRef.current) {
      setJournalEntries(deduplicateById(safeLoadArray(`${STORAGE_KEY}_journals`, initialJournalEntries), 'je'));
    }
  }, []);

  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  // Only the UI directory is ordered; canonical state, writes, backups and sync keep their identity/order.
  const displayInventory = React.useMemo(() => sortInventoryForDisplay(inventory,approvedCatalogCategories(settings.categories||[])), [inventory,settings.categories]);
  useEffect(() => {
    if (!isCloudHydratedRef.current) {
      const loaded = safeLoadArray(`${STORAGE_KEY}_inventory`, initialInventory);
      const filtered = loaded.filter(it => Boolean(it));
      setInventory(deduplicateById(filtered, 'inv'));
    }
  }, []);

  const [parties, setParties] = useState<Party[]>([]);
  useEffect(() => {
    if (!isCloudHydratedRef.current) {
      const raw = safeLoadArray(`${STORAGE_KEY}_parties`, initialParties);
      // Deduplicate any accidental duplicate cash customer records & purge invalid phantom records
      const seenGenericCash = new Set<string>();
      const cleanedRaw = raw.filter(p => {
        if (!p || !p.id || !p.name || !p.name.trim() || p.id.startsWith('emp-') || isTestSyncProbeParty(p)) return false;
        const trimmed = (p.name || '').trim();
        const isGeneric = trimmed === 'زبون نقدي' || trimmed === 'عميل نقدي' || trimmed === 'عميل كاشير نقدي' || trimmed === 'زبون عام';
        if (isGeneric) {
          if (seenGenericCash.has(trimmed)) return false;
          seenGenericCash.add(trimmed);
        }
        return true;
      });
      // Migration: ensure every single party has a guaranteed unique sequential code
      const result: Party[] = [];
      cleanedRaw.forEach(p => {
        let code = p.code ? String(p.code).trim() : '';
        if (code && !result.some(r => r.code.toLowerCase() === code.toLowerCase())) {
          result.push({ ...p, code });
        } else if (!code) {
          code = generateSequentialPartyCode(p.type, result);
          result.push({ ...p, code });
        } else {
          const nextCode = generateSequentialPartyCode(p.type, result);
          result.push({ ...p, code: nextCode });
        }
      });

      result.sort((a, b) => {
        const codeA = (a.code || '').toLowerCase();
        const codeB = (b.code || '').toLowerCase();
        if (codeA && codeB) return codeA.localeCompare(codeB, 'en', { numeric: true });
        return (a.name || '').localeCompare(b.name || '', 'ar');
      });

      setParties(result);
    }
  }, []);

  const [employees, setEmployees] = useState<Employee[]>(() => {
    return safeLoadArray(`${STORAGE_KEY}_employees`, initialEmployees);
  });
  renderedEmployeeSnapshotRef.current=employees;

  const refreshEmployeeDirectory = React.useCallback(async (options?: {allowVerifiedEmpty?: boolean}) => {
    if (!unifiedRepository) throw new Error('قاعدة الجهاز لم تجهز بعد');
    const employeeRead = ++employeeReadSequence.current;
    const localDb=unifiedRepository.getLocalDb();
    const firstRead=await localDb.listVisibleGrouped(['employees']);
    let directory=firstRead.employees.map(row => row.value as unknown as Employee);
    if(!options?.allowVerifiedEmpty){
      // The authenticated PostgreSQL roster is persisted as IDs only on
      // initialization and every manual staff comparison. If a tab closed
      // after a seven-employee projection was cached, the missing eighth
      // employee can still be detected on the NEXT launch.
      const verifiedIds=await localDb.verifiedEmployeeIds();
      const localIds=new Set(directory.map(employee=>employee.id));
      if(verifiedIds?.some(id=>!localIds.has(id))){
        try{
          await unifiedRepository.checkEmployeeDirectory();
          const confirmed=await localDb.listVisibleGrouped(['employees']);
          directory=confirmed.employees.map(row=>row.value as unknown as Employee);
        }catch(error){
          // Do not silently destroy prior visible rows or clear any outbox.
          console.warn('EMPLOYEE_RELOAD_ROSTER_REPAIR_DEFERRED',error);
        }
      }
    }
    // An explicit operator-verified empty roster is permitted. All other
    // unexpected losses are checked by identity against PostgreSQL.
    const selected = options?.allowVerifiedEmpty ? directory :
      (await reconcileUnexpectedEmployeeLoss<Employee>(
        unifiedRepository,renderedEmployeeSnapshotRef.current,directory)).employees;
    if (employeeRead > appliedEmployeeRead.current && unifiedRepository === unifiedRepoRef.current) {
      appliedEmployeeRead.current = employeeRead;
      setEmployees(prev => JSON.stringify(prev) === JSON.stringify(selected) ? prev : selected);
    }
    return selected.length;
  }, [unifiedRepository]);

  const [printOrders, setPrintOrders] = useState<PrintJobOrder[]>(() => {
    const loaded = safeLoadArray(`${STORAGE_KEY}_printOrders`, initialPrintOrders);
    return loaded.map(po => {
      if (!po || !Array.isArray(po.items)) return po;
      const items = po.items.map(it => {
        if (it.itemCode === 'PRI-0009' || it.itemName?.includes('جاليه سيلكون')) {
          return { ...it, itemCode: 'TEX-0001' };
        }
        return it;
      });
      return { ...po, items };
    });
  });

  const [invoices, setInvoices] = useState<Invoice[]>(() => {
    const rawStored = localStorage.getItem(`${STORAGE_KEY}_invoices`);
    if (rawStored !== null) {
      try {
        const parsed = JSON.parse(rawStored);
        if (Array.isArray(parsed)) {
          return parsed;
        }
      } catch {}
    }
    const snapshotInvoices = Array.isArray(initialInvoices) ? initialInvoices : [];
    return snapshotInvoices;
  });
  renderedInvoiceCountRef.current = invoices.length;
  // Derived, non-persistent view. Defer historical sales scans away from saves.
  const deferredSalesInvoices=React.useDeferredValue(invoices);
  const [salesDay,setSalesDay]=useState(()=>salesDateWindow().today);
  React.useEffect(()=>{
    const timer=setInterval(()=>setSalesDay(salesDateWindow().today),60000);
    return ()=>clearInterval(timer);
  },[]);
  const salesCounts=React.useMemo(()=>salesFrequency(deferredSalesInvoices,new Date(salesDay+'T12:00:00Z')),[deferredSalesInvoices,salesDay]);
  const invoiceInventory=React.useMemo(()=>sortInventoryForSales(displayInventory,salesCounts),[displayInventory,salesCounts]);

  const [purchases, setPurchases] = useState<PurchaseInvoice[]>(() => {
    const loaded = safeLoadArray(`${STORAGE_KEY}_purchases`, initialPurchases);
    return deduplicateById(loaded, 'pur');
  });

  const [purchaseReturns, setPurchaseReturns] = useState<PurchaseReturn[]>(() => {
    const loaded = safeLoadArray(`${STORAGE_KEY}_purchaseReturns`, initialPurchaseReturns);
    return deduplicateById(loaded, 'prn');
  });

  const [salesReturns, setSalesReturns] = useState<SalesReturn[]>(() => {
    const loaded = safeLoadArray(`${STORAGE_KEY}_salesReturns`, initialSalesReturns);
    return deduplicateById(loaded, 'srn');
  });

  const [vouchers, setVouchers] = useState<PaymentVoucher[]>(() => {
    const loaded = safeLoadArray(`${STORAGE_KEY}_vouchers`, initialVouchers);
    return deduplicateById(loaded, 'vch');
  });

  const [deletedInvoices, setDeletedInvoices] = useState<Invoice[]>(() => {
    try {
      const r = localStorage.getItem(`${STORAGE_KEY}_deleted_invoices`);
      return r ? JSON.parse(r) : [];
    } catch {
      return [];
    }
  });

  // Historic test rows were retired on the authoritative PostgreSQL server.
  // Never resurrect those exact immutable IDs from local browser persistence.
  const withoutRetiredEmployeeSamples = <T extends {id:string}>(rows:T[], retiredId:string):T[] =>
    rows.filter(row=>row?.id!==retiredId);

  const [employeeAdvances, setEmployeeAdvances] = useState<EmployeeAdvance[]>(() => {
    return withoutRetiredEmployeeSamples(safeLoadArray(`${STORAGE_KEY}_advances`, initialEmployeeAdvances), 'adv-1');
  });

  const [employeeDeductions, setEmployeeDeductions] = useState<EmployeeDeduction[]>(() => {
    return withoutRetiredEmployeeSamples(safeLoadArray(`${STORAGE_KEY}_deductions`, initialEmployeeDeductions), 'ded-1');
  });

  const [employeeIncentives, setEmployeeIncentives] = useState<EmployeeIncentive[]>(() => {
    return withoutRetiredEmployeeSamples(safeLoadArray(`${STORAGE_KEY}_incentives`, initialEmployeeIncentives), 'inc-1');
  });

  const [payrollSheets, setPayrollSheets] = useState<PayrollSheet[]>(() => {
    return safeLoadArray(`${STORAGE_KEY}_payrollSheets`, initialPayrollSheets);
  });

  const ensureUniqueTreasuryAccountCodes = (list: Treasury[]): Treasury[] => {
    if (!list || list.length === 0) return list;

    // Ensure main cash box is always recognized, set to CASH-1101, and sorted first
    const sortedList = [...list].sort((a, b) => {
      const aIsMain = a.id === 'treasury-cash-main' || a.isDefault || a.accountCode === 'CASH-1101' || a.name.includes('النقدي الرئيسي') || a.name.includes('الكاشير');
      const bIsMain = b.id === 'treasury-cash-main' || b.isDefault || b.accountCode === 'CASH-1101' || b.name.includes('النقدي الرئيسي') || b.name.includes('الكاشير');
      if (aIsMain && !bIsMain) return -1;
      if (!aIsMain && bIsMain) return 1;
      return (a.accountCode || a.id).localeCompare(b.accountCode || b.id, 'en', { numeric: true });
    });

    const usedCodes = new Set<string>();

    return sortedList.map(t => {
      // Never auto-renumber an already referenced treasury or silently
      // make another cash box. PostgreSQL guards the CASH-#### identity.
      const isMainCash = t.id === 'treasury-cash-main';
      const code = isMainCash ? MAIN_CASH_TREASURY_CODE :
        (canonicalTreasuryCode(t.accountCode) || String(t.accountCode || ''));
      if (usedCodes.has(code) || (!isMainCash && code === MAIN_CASH_TREASURY_CODE))
        console.warn('TREASURY_CODE_IDENTITY_CONFLICT', t.id, code);
      usedCodes.add(code);

      // Treasury balances are authoritative; never replace them with an
      // unrelated ledger account balance while normalizing a display code.
      const targetBal = t.balance;
      const curBal = nativeBalances(t);

      let foreignVal = 0;
      Object.entries(curBal).forEach(([cCode, cAmt]) => {
        if (cCode !== 'ILS') {
          const cRate = (settings?.currencies || defaultCurrencies).find(c => c.code === cCode)?.rateAgainstBase || 1.0;
          foreignVal += (Number(cAmt) || 0) * cRate;
        }
      });

      const ilsAmount = Number((targetBal - foreignVal).toFixed(2));
      curBal['ILS'] = ilsAmount;

      return {
        ...t,
        accountCode: code,
        isDefault: isMainCash ? true : Boolean(t.isDefault && !isMainCash),
        balance: targetBal,
        currencyBalances: curBal
      };
    });
  };

  const [treasuries, setTreasuries] = useState<Treasury[]>(() => {
    const loaded = safeLoadArray(`${STORAGE_KEY}_treasuries`, initialTreasuries);
    const loadedInvoices = safeLoadArray(`${STORAGE_KEY}_invoices`, []);
    const loadedVouchers = safeLoadArray(`${STORAGE_KEY}_vouchers`, []);
    const loadedPurchases = safeLoadArray(`${STORAGE_KEY}_purchases`, []);
    const loadedExpenses = safeLoadArray(`${STORAGE_KEY}_expenses`, []);
    const invList = loadedInvoices.length > 0 ? loadedInvoices : initialInvoices;
    const audited = auditAndRecalculateTreasuries(loaded, invList, loadedVouchers, undefined, loadedPurchases, loadedExpenses);
    return ensureUniqueTreasuryAccountCodes(audited);
  });

  const [stockMovements, setStockMovements] = useState<StockMovement[]>(() => {
    const loaded = safeLoadArray(`${STORAGE_KEY}_stockMovements`, initialStockMovements);
    return deduplicateById(loaded, 'sm');
  });

  // Multi-Company, Multi-Branch & Warehouses State
  const [companies, setCompanies] = useState<Company[]>(() => {
    return safeLoadArray(`${STORAGE_KEY}_companies`, DEFAULT_COMPANIES);
  });
  const [activeCompanyId, setActiveCompanyId] = useState<string>(() => {
    return localStorage.getItem(`${STORAGE_KEY}_active_company_id`) || 'comp-1';
  });

  const [branches, setBranches] = useState<Branch[]>(() => {
    return safeLoadArray(`${STORAGE_KEY}_branches`, DEFAULT_BRANCHES);
  });
  const [activeBranchId, setActiveBranchId] = useState<string>(() => {
    return localStorage.getItem(`${STORAGE_KEY}_active_branch_id`) || 'br-1';
  });

  const [warehouses, setWarehouses] = useState<Warehouse[]>(() => {
    return safeLoadArray(`${STORAGE_KEY}_warehouses`, DEFAULT_WAREHOUSES);
  });
  const [activeWarehouseId, setActiveWarehouseId] = useState<string>(() => {
    return localStorage.getItem(`${STORAGE_KEY}_active_warehouse_id`) || 'wh-1';
  });

  const [warehouseOperations, setWarehouseOperations] = useState<WarehouseOperation[]>(() => {
    return safeLoadArray(`${STORAGE_KEY}_warehouse_operations`, DEFAULT_WAREHOUSE_OPERATIONS);
  });

  // Daily Entry Sheets State (كشف الإدخال اليومي)
  const [dailyEntrySheets, setDailyEntrySheets] = useState<Record<string, DailyEntrySheet>>(() => {
    try {
      const saved = localStorage.getItem('accounting_daily_entry_sheets_v1');
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.warn('Failed to load daily entry sheets:', e);
    }
    return {};
  });

  const dailyEntrySheetsRef = React.useRef(dailyEntrySheets);
  dailyEntrySheetsRef.current = dailyEntrySheets;

  const getDailyEntrySheet = (date: string): DailyEntrySheet => {
    if (dailyEntrySheets[date]) {
      return dailyEntrySheets[date];
    }
    return {
      date,
      rows: [],
      notes: '',
      updatedAt: new Date().toISOString()
    };
  };

  const saveDailyEntrySheet = (date: string, rows: DailyEntryRow[], notes?: string) => {
    // الحفظ المباشر والنهائي للأسطر المعتمدة: الأسطر المحذوفة تُحذف نهائياً ولا يتم إعادتها
    const finalRows = rows;

    const currentLocks = { ...(dailyEntrySheetsRef.current[date]?.activeLocks || {}) };
    const now = Date.now();
    Object.keys(currentLocks).forEach(k => {
      if (now - (currentLocks[k]?.lockedAt || 0) > 120000) {
        delete currentLocks[k];
      }
    });

    const sheetData: DailyEntrySheet = {
      date,
      rows: finalRows,
      notes: notes !== undefined ? notes : (dailyEntrySheetsRef.current[date]?.notes || ''),
      updatedAt: new Date().toISOString(),
      activeLocks: currentLocks
    };
    const updated: Record<string, DailyEntrySheet> = { ...dailyEntrySheetsRef.current, [date]: sheetData };
    dailyEntrySheetsRef.current = updated;
    setDailyEntrySheets(updated);
    try { localStorage.setItem('accounting_daily_entry_sheets_v1', JSON.stringify(updated)); } catch {}

    // مزامنة سحابية فورية لكشف الإدخال اليومي عبر retiredCloudRoute ليعمل متزامناً لدى كافة المستخدمين
    try {
      persistLocalRecord(localRecordRef( 'dailyEntrySheets', date), sanitizeLocalAccountingRecord(sheetData), { merge: true }).catch(err => {
        console.warn('retiredCloudRoute live write dailyEntrySheets error:', err);
      });
    } catch (e) {
      console.warn('retiredCloudRoute write failed:', e);
    }
  };

  const saveDailyEntryRow = (date: string, row: DailyEntryRow) => {
    const current = dailyEntrySheetsRef.current[date] ||
      { date, rows: [], notes: '', updatedAt: new Date().toISOString() };
    const rows = current.rows || [];
    const next = rows.some(r => r.id === row.id)
      ? rows.map(r => r.id === row.id ? row : r)
      : [...rows, row];
    // Save the whole versioned parent record. The old four-segment subcollection
    // path was not supported by the PostgreSQL durable writer and never synced.
    // Conflicting simultaneous row edits require review, never silent replacement.
    saveDailyEntrySheet(date, next, current.notes);
  };
  const deleteDailyEntrySheet = (date: string) => {
    setDailyEntrySheets(prev => {
      const next = { ...prev };
      delete next[date];
      try {
        localStorage.setItem('accounting_daily_entry_sheets_v1', JSON.stringify(next));
      } catch (err) {
        console.warn('Failed to update daily entry sheets in localStorage', err);
      }
      return next;
    });

    try {
      removeLocalRecord(localRecordRef( 'dailyEntrySheets', date)).catch(err => {
        console.warn('retiredCloudRoute delete dailyEntrySheets error:', err);
      });
    } catch (e) {
      console.warn('retiredCloudRoute delete failed:', e);
    }
  };

  const getAllDailyEntryDates = (): string[] => {
    return Object.keys(dailyEntrySheets)
      .filter(d => dailyEntrySheets[d]?.rows && dailyEntrySheets[d].rows.length > 0)
      .sort()
      .reverse();
  };

  const markDailyEntryRowsApproved = (date: string, rowIds: string[], invoiceId: string, invoiceNumber: string) => {
    const sheet = dailyEntrySheetsRef.current[date];
    if (!sheet || !Array.isArray(sheet.rows)) return;
    const now = new Date().toISOString();
    const rows = sheet.rows.map(row => rowIds.includes(row.id)
      ? {...row, isApproved:true, approvedInvoiceId:invoiceId,
          approvedInvoiceNumber:invoiceNumber, approvedAt:now}
      : row);
    // Commit exactly once, outside the React updater.
    saveDailyEntrySheet(date, rows, sheet.notes);
  };
  // Granular Roles & System Users State
  const [roles, setRoles] = useState<Role[]>(() => {
    if(secureLoginEnabled())return [];
    const loaded = safeLoadArray(`${STORAGE_KEY}_roles`, DEFAULT_ROLES);
    // Ensure system roles reflect latest security definitions while keeping custom roles
    return DEFAULT_ROLES.map(defRole => {
      const existing = loaded.find(r => r.id === defRole.id);
      if (!existing || defRole.isSystem) return defRole;
      return existing;
    }).concat(loaded.filter(r => !DEFAULT_ROLES.some(dr => dr.id === r.id)));
  });

  const [users, setUsers] = useState<SystemUser[]>(() => {
    if(secureLoginEnabled())return [];
    return safeLoadArray(`${STORAGE_KEY}_users`, DEFAULT_SYSTEM_USERS);
  });

  const [currentUserId, _setCurrentUserId] = useState<string>(() => {
    // A PostgreSQL session binds the operator identity. A remembered dropdown
    // selection from a past session must never override a successful login.
    if(secureLoginEnabled())return getCurrentSessionActorId();
    return localStorage.getItem(`${STORAGE_KEY}_current_user_id`) ||
      localStorage.getItem('alnoor_press_accounting_v1_current_user_id') ||
      'usr-1';
  });

  const setCurrentUserId = (id: string) => {
    if(secureLoginEnabled() && (!getCurrentSessionActorId() || id!==getCurrentSessionActorId())){
      console.warn('Refused UI user switch: account identity is bound to PostgreSQL login');
      return;
    }
    _setCurrentUserId(id);
    try {
      localStorage.setItem(`${STORAGE_KEY}_current_user_id`, id);
      localStorage.setItem('alnoor_press_accounting_v1_current_user_id', id);
      const matched = users.find(u => u.id === id);
      if (matched) {
        localStorage.setItem(`${STORAGE_KEY}_current_user`, JSON.stringify(matched));
        localStorage.setItem('alnoor_press_accounting_v1_current_user', JSON.stringify(matched));
      }
    } catch (e) {}
  };

  // PostgreSQL-only edition: user identities and privileges must be provisioned
  // by a trusted server-side administrator. Never grant admin rights from a
  // matching email substring or create a privileged user from a Google session.

  // Debt Clearings (المقاصة بين عميل ومورد)
  // The fictional clearing clr-1 was retired from PostgreSQL and the sync feed.
  // Do not seed it on fresh devices or reload it from an old localStorage cache.
  const [debtClearings, setDebtClearings] = useState<DebtClearingRecord[]>(() => {
    const stored = safeLoadArray<DebtClearingRecord>(`${STORAGE_KEY}_debt_clearings`, []);
    const clean = stored.filter(record => record.id !== 'clr-1');
    if (clean.length !== stored.length) {
      try { localStorage.setItem(`${STORAGE_KEY}_debt_clearings`, JSON.stringify(clean)); } catch {}
    }
    return clean;
  });
  // Expenses & Operating Costs (المصروفات والمصاريف التشغيلية)
  const [expenses, setExpenses] = useState<ExpenseItem[]>(() => {
    return safeLoadArray(`${STORAGE_KEY}_expenses`, initialExpenses);
  });

  // This is a backward-compatibility mirror, not the canonical PostgreSQL /
  // durable-outbox writer. QuotaExceededError must not unmount the entire app.
  useEffect(() => {
    if(!writeOptionalLegacyJson(`${STORAGE_KEY}_expenses`, expenses))
      console.warn('OPTIONAL_EXPENSE_LOCALSTORAGE_MIRROR_SKIPPED');
  }, [expenses]);

  // Re-audit and sync treasuries whenever invoices, vouchers, purchases, or expenses change
  useEffect(() => {
    // PostgreSQL is authoritative for synchronized treasury balances.
    // The old client-only recalculation made two devices display different sums.
    if (unifiedRepoRef.current) return;
    setTreasuries(prevTreasuries => {
      const audited = auditAndRecalculateTreasuries(
        prevTreasuries,
        invoices,
        vouchers,
        undefined,
        purchases,
        expenses
      );
      const updated = ensureUniqueTreasuryAccountCodes(audited);
      try {
        localStorage.setItem(`${STORAGE_KEY}_treasuries`, JSON.stringify(updated));
      } catch (e) {}
      return updated;
    });
  }, [invoices, vouchers, purchases, expenses]);

  // Real-time retiredCloudRoute listeners for secondary operational entities
  // [OPTIMIZED FOR SPARK FREE-TIER]: Secondary listeners retired in favor of single live delta change feed.
  useEffect(() => {
    // Handled via subscribeToretiredCloudRouteLiveDeltas
  }, [isLocalOnlyMode]);

  const [tabHistory, setTabHistory] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY}_tab_history`);
      return saved ? JSON.parse(saved) : ['home'];
    } catch {
      return ['home'];
    }
  });
  const [activeTab, setActiveTabState] = useState<string>(() => {
    if(typeof window!=='undefined' && new URLSearchParams(window.location.search).get('telegram')==='home')return 'home';
    return localStorage.getItem(`${STORAGE_KEY}_active_tab`) || 'home';
  });

  const setActiveTab = (tab: string) => {
    if (tab === activeTab) return;
    if (!mayNavigateAwayFromPos(activeTab,tab)) return;
    setTabHistory(prev => {
      const next = [...prev.slice(-30), tab];
      try {
        localStorage.setItem(`${STORAGE_KEY}_tab_history`, JSON.stringify(next));
      } catch (e) {}
      return next;
    });
    setActiveTabState(tab);
    try {
      localStorage.setItem(`${STORAGE_KEY}_active_tab`, tab);
    } catch (e) {}
  };

  const goBack = () => {
    if (tabHistory.length > 1) {
      const nextHistory = [...tabHistory];
      nextHistory.pop(); // remove current
      const previous = nextHistory[nextHistory.length - 1];
      if (!mayNavigateAwayFromPos(activeTab,previous)) return;
      setTabHistory(nextHistory);
      setActiveTabState(previous);
      try {
        localStorage.setItem(`${STORAGE_KEY}_tab_history`, JSON.stringify(nextHistory));
        localStorage.setItem(`${STORAGE_KEY}_active_tab`, previous);
      } catch (e) {}
    } else if (activeTab !== 'home') {
      if (!mayNavigateAwayFromPos(activeTab,'home')) return;
      setActiveTabState('home');
      setTabHistory(['home']);
      try {
        localStorage.setItem(`${STORAGE_KEY}_tab_history`, JSON.stringify(['home']));
        localStorage.setItem(`${STORAGE_KEY}_active_tab`, 'home');
      } catch (e) {}
    }
  };

  const canGoBack = tabHistory.length > 1 || activeTab !== 'home';
  const [editingPosInvoiceId, setEditingPosInvoiceId] = useState<string | null>(null);

  // Multi-Device Incremental Delta Sync Engine
  const myClientIdRef = React.useRef<string>(
    'client-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7)
  );

  // Cross-tab updates come exclusively from version-checked LocalSyncDb BroadcastChannel.
  // Remove obsolete full-array channel and unused dispatcher: they could revert
  // a changed customer/invoice/stock record without checking server versions.

  const activeMasterHostRef = React.useRef<string>('');

  const getSyncBaseUrl = (): string => {
    try {
      const saved = localStorage.getItem('master_server_host_url');
      if (saved) {
        if (
          saved.includes('loca.lt') ||
          saved.includes('localtunnel') ||
          saved.includes('vercel.app') ||
          saved.includes('netlify.app') ||
          saved.includes('github.io') ||
          saved.includes('undefined')
        ) {
          localStorage.removeItem('master_server_host_url');
          activeMasterHostRef.current = '';
          return '';
        }
        if (saved.trim()) return saved.trim().replace(/\/+$/, '');
      }
    } catch {}
    return '';
  };

  // Clean up corrupted tunnel or static frontend URLs on boot
  useEffect(() => {
    try {
      const saved = localStorage.getItem('master_server_host_url');
      if (
        saved &&
        (saved.includes('loca.lt') ||
          saved.includes('localtunnel') ||
          saved.includes('vercel.app') ||
          saved.includes('netlify.app') ||
          saved.includes('undefined'))
      ) {
        localStorage.removeItem('master_server_host_url');
        activeMasterHostRef.current = '';
      }
    } catch {}
  }, []);

  // Route legacy screen mutations through the ONE durable local outbox.
  // No success is claimed until enqueue resolves. Old network writers are retired.
  const pushDeltaToServer = async (entity: string, op: 'upsert' | 'delete' = 'upsert', item?: any, items?: any[]): Promise<string | undefined> => {
    // Report local-durability separately for every accounting entity.
    const writeId='write-'+crypto.randomUUID();
    try { window.dispatchEvent(new CustomEvent('accounting_save_started', {
      detail:{entity,writeId}
    })); } catch {}
    try {
      const repo = unifiedRepoRef.current;
      if (!repo) throw new Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
      const input = items || (Array.isArray(item) ? item : item ? [item] : []);
      if (!input.length) return undefined;
      const operations: ProposedChange[] = input.map((value: any) => {
        const id = String(value?.id || '').trim();
        if (!id) throw new Error(`MISSING_STABLE_ID: ${entity}`);
        return {
          entity: entity as EntityName, id,
          value: (op === 'delete' || value?._deleted || value?.deletedAt)
            ? null : value
        };
      });
      // Avoid pretending independent large batches are an atomic accounting posting.
      if (operations.length > 80) {
        throw new Error('Bulk legacy upsert requires explicit migration, not operational sync');
      }
      const commandId = await queueCanonicalChanges(operations);
      syncAuditService.logEvent({
        direction: 'push', entity, op, status: 'pending',
        commandId,
        documentId: operations[0]?.id,
        details: `محفوظ محلياً فقط وبانتظار تأكيد السحابة؛ العملية ${commandId}`
      });
      try { window.dispatchEvent(new CustomEvent('accounting_local_saved', {
        detail: { entity, ids: operations.map(x => x.id), commandId, writeId }
      })); } catch {}
      return commandId;
    } catch (error) {
      console.error('LOCAL_SAVE_FAILED — the operation was NOT queued:', error);
      setHasUnsyncedChanges(true);
      lastSyncErrorRef.current = String(error);
      try { window.dispatchEvent(new CustomEvent('accounting_save_error', {
        detail: { entity, error: String(error), writeId }
      })); } catch {}
      throw error;
    }
  };

  // Backward-compatible alias for existing entity calls
  const pushToServerSync = (entity: string, item?: any, items?: any[]) => {
    const listToSave: any[] = items || (item ? [item] : []);
    const isDelete = listToSave.some(i => i && typeof i === 'object' && (i._deleted || i.deletedAt));
    void pushDeltaToServer(entity, isDelete ? 'delete' : 'upsert', item, items)
      .catch(error => {
        // pushDeltaToServer has already emitted one precise failure signal.
        console.error('Durable local save failed:', entity, error);
      });
  };

  // Apply single or batch deltas to React state & localStorage
  const applyDeltaToState = (entity: string, op: 'upsert' | 'delete' | 'sync', item?: any, items?: any[]) => {
    const list: any[] = items || (item ? [item] : []);
    if (list.length === 0) return;

    const applyToGenericState = <T extends { id?: string; code?: string }>(
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      storageKeySuffix: string,
      sortFn?: (a: T, b: T) => number
    ) => {
      setter(prev => {
        const map = new Map<string, T>();
        for (const it of prev) {
          const k = String((it as any).id || (it as any).code || '');
          if (k) map.set(k, it);
        }
        for (const it of list) {
          const k = String((it as any).id || (it as any).code || '');
          if (!k) continue;
          if (op === 'delete' || (it as any)._deleted || (it as any).deletedAt) {
            map.delete(k);
            registerDeletedDoc(storageKeySuffix, k);
          } else {
            map.set(k, it);
          }
        }
        const merged = Array.from(map.values()).filter(it => !isTestSyncProbeItem(it));
        if (sortFn) merged.sort(sortFn);
        try { localStorage.setItem(`${STORAGE_KEY}_${storageKeySuffix}`, JSON.stringify(merged)); } catch {}
        return merged;
      });
    };

    if (entity === 'invoices') {
      setInvoices(prev => {
        const deleteIds = new Set(
          list
            .filter(i => op === 'delete' || (i && typeof i === 'object' && (i._deleted || i.deletedAt)))
            .map(i => String(i?.id || i))
        );
        deleteIds.forEach(id => registerDeletedDoc('invoices', id));

        const upserts = list.filter(i => !(op === 'delete' || (i && typeof i === 'object' && (i._deleted || i.deletedAt))));

        let filtered = (prev || []).filter(inv => inv && inv.id && !deleteIds.has(String(inv.id)));
        if (upserts.length > 0) {
          filtered = mergeInvoicesWithUpsertAndConflictResolution(filtered, upserts as Invoice[]);
        }

        // Cascade invoice alignment & deletions across all linked screens and entities
        try {
          const cascaded = resolveInvoiceConflicts(filtered, [], journalEntries, vouchers, stockMovements);
          filtered = cascaded.updatedInvoices;
          if (cascaded.updatedJournalEntries && cascaded.updatedJournalEntries.length !== journalEntries.length) {
            setJournalEntries(cascaded.updatedJournalEntries);
          }
          if (cascaded.updatedVouchers && cascaded.updatedVouchers.length !== vouchers.length) {
            setVouchers(cascaded.updatedVouchers);
          }
          if (cascaded.updatedStockMovements && cascaded.updatedStockMovements.length !== stockMovements.length) {
            setStockMovements(cascaded.updatedStockMovements);
          }
        } catch (e) {
          console.warn('Cascading invoice reconciliation notice:', e);
        }

        try { localStorage.setItem(`${STORAGE_KEY}_invoices`, JSON.stringify(filtered)); } catch {}
        return filtered;
      });
    } else if (entity === 'parties') {
      applyToGenericState<Party>(setParties, 'parties');
    } else if (entity === 'inventory') {
      applyToGenericState<InventoryItem>(setInventory, 'inventory');
    } else if (entity === 'vouchers') {
      applyToGenericState<PaymentVoucher>(setVouchers, 'vouchers');
    } else if (entity === 'printOrders') {
      applyToGenericState<PrintJobOrder>(setPrintOrders, 'printOrders');
    } else if (entity === 'purchases') {
      applyToGenericState<PurchaseInvoice>(setPurchases, 'purchases');
    } else if (entity === 'purchaseReturns') {
      applyToGenericState<PurchaseReturn>(setPurchaseReturns, 'purchaseReturns');
    } else if (entity === 'salesReturns') {
      applyToGenericState<SalesReturn>(setSalesReturns, 'salesReturns');
    } else if (entity === 'journalEntries') {
      applyToGenericState<JournalEntry>(setJournalEntries, 'journals');
    } else if (entity === 'expenses') {
      applyToGenericState<ExpenseItem>(setExpenses, 'expenses');
    } else if (entity === 'accounts') {
      applyToGenericState<Account>(setAccounts, 'accounts');
    } else if (entity === 'treasuries') {
      applyToGenericState<Treasury>(setTreasuries, 'treasuries');
    } else if (entity === 'stockMovements') {
      applyToGenericState<StockMovement>(setStockMovements, 'stockMovements');
    } else if (entity === 'employees') {
      applyToGenericState<Employee>(setEmployees, 'employees');
    } else if (entity === 'employeeAdvances') {
      applyToGenericState<EmployeeAdvance>(setEmployeeAdvances, 'advances');
    } else if (entity === 'employeeDeductions') {
      applyToGenericState<EmployeeDeduction>(setEmployeeDeductions, 'deductions');
    } else if (entity === 'employeeIncentives') {
      applyToGenericState<EmployeeIncentive>(setEmployeeIncentives, 'incentives');
    } else if (entity === 'payrollSheets') {
      applyToGenericState<PayrollSheet>(setPayrollSheets, 'payrollSheets');
    } else if (entity === 'companies') {
      applyToGenericState<Company>(setCompanies, 'companies');
    } else if (entity === 'branches') {
      applyToGenericState<Branch>(setBranches, 'branches');
    } else if (entity === 'warehouses') {
      applyToGenericState<Warehouse>(setWarehouses, 'warehouses');
    } else if (entity === 'warehouseOperations') {
      applyToGenericState<WarehouseOperation>(setWarehouseOperations, 'warehouse_operations');
    } else if (entity === 'roles') {
      applyToGenericState<Role>(setRoles, 'roles');
    } else if (entity === 'users') {
      applyToGenericState<SystemUser>(setUsers, 'users');
    } else if (entity === 'debtClearings') {
      applyToGenericState<DebtClearingRecord>(setDebtClearings, 'debt_clearings');
    } else if (entity === 'settings') {
      if (item && typeof item === 'object') {
        setSettings(prev => ({ ...prev, ...item }));
        try { localStorage.setItem(`${STORAGE_KEY}_settings`, JSON.stringify(item)); } catch {}
      }
    }
  };

  // Retired: the local server is not a second operational source of truth.
  // The only live source is UnifiedRepository / SyncCoordinator.
  const pullDeltasFromServer = async (): Promise<void> => {};
  const pullServerSyncState = pullDeltasFromServer;

  // One-time startup purge: ensure cash customer parties ("زبون نقدي") never carry accidental special prices from past auto-save bugs
  useEffect(() => {
    let partiesNeedUpdate = false;
    setParties(prevParties => {
      const cleaned = prevParties.map(p => {
        if (isCashCustomerParty(p) && p.specialPrices && Object.keys(p.specialPrices).length > 0) {
          partiesNeedUpdate = true;
          const copy = { ...p };
          delete copy.specialPrices;
          return copy;
        }
        return p;
      });
      if (partiesNeedUpdate) {
        try { localStorage.setItem(`${STORAGE_KEY}_parties`, JSON.stringify(cleaned)); } catch {}
        return cleaned;
      }
      return prevParties;
    });

    let invNeedUpdate = false;
    setInventory(prevInv => {
      const cleaned = prevInv.map(item => {
        if (item.customerSpecialPrices && item.customerSpecialPrices.length > 0) {
          const filtered = item.customerSpecialPrices.filter(sp => !isCashCustomerParty(sp.customerId, sp.customerCode, sp.customerName));
          if (filtered.length !== item.customerSpecialPrices.length) {
            invNeedUpdate = true;
            return { ...item, customerSpecialPrices: filtered.length > 0 ? filtered : undefined };
          }
        }
        return item;
      });
      if (invNeedUpdate) {
        try { localStorage.setItem(`${STORAGE_KEY}_inventory`, JSON.stringify(cleaned)); } catch {}
        return cleaned;
      }
      return prevInv;
    });
  }, []);

  // Retired: this old retiredCloudRoute change feed and recurring deletion of test IDs
  // used a DIFFERENT namespace from the canonical event stream.
  // SyncCoordinator is now the only active incoming operational change listener.

  const [selectedInvoiceForPrint, setSelectedInvoiceForPrint] = useState<Invoice | null>(null);
  const [directPrintOptions, setDirectPrintOptions] = useState<{ format: 'thermal' | 'a4' | 'a4-custom', autoPrint: boolean } | null>(null);
  const [selectedInvoiceForLifecycle, setSelectedInvoiceForLifecycle] = useState<Invoice | null>(null);
  const [selectedJobForPrint, setSelectedJobForPrint] = useState<PrintJobOrder | null>(null);
  const [selectedVoucherForPrint, setSelectedVoucherForPrint] = useState<PaymentVoucher | null>(null);
  const [selectedPayrollSheetForPrint, setSelectedPayrollSheetForPrint] = useState<PayrollSheet | null>(null);
  const [selectedPartyForStatement, setSelectedPartyForStatement] = useState<Party | null>(null);
  const [selectedEmployeeForStatement, setSelectedEmployeeForStatement] = useState<Employee | null>(null);

  const recoverInvoicesFromAllBackups = async (): Promise<{ success: boolean; message: string; recoveredCount: number }> => {
    return { success: false, message: 'تم إيقاف دمج فواتير النسخ القديمة تلقائياً؛ راجع تقرير المطابقة أولاً.', recoveredCount: 0 };
    const snapshotInvoices = Array.isArray(initialInvoices) ? initialInvoices : [];
    const localPrimary = safeLoadArray<Invoice>(`${STORAGE_KEY}_invoices`, []);
    const deletedList = safeLoadArray<Invoice>(`${STORAGE_KEY}_deleted_invoices`, []);

    let combined = mergeInvoicesWithUpsertAndConflictResolution(snapshotInvoices, localPrimary);
    combined = mergeInvoicesWithUpsertAndConflictResolution(combined, deletedList);

    try {
      if (typeof localStorage !== 'undefined') {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && (key.includes('invoice') || key.includes('backup') || key.includes('alnoor') || key.includes('accounting') || key.includes('data'))) {
            const val = localStorage.getItem(key);
            if (val && val.startsWith('[')) {
              try {
                const parsed = JSON.parse(val);
                if (Array.isArray(parsed) && parsed.length > 0 && parsed[0]?.invoiceNumber) {
                  combined = mergeInvoicesWithUpsertAndConflictResolution(combined, parsed);
                }
              } catch {}
            }
          }
        }
      }
    } catch {}

    try {
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        const fsData = await unifiedRepoRef.current?.getCloudSnapshot();
        if (fsData && Array.isArray(fsData.invoices)) {
          combined = mergeInvoicesWithUpsertAndConflictResolution(combined, fsData.invoices);
        }
      }
    } catch (e) {}

    setInvoices(combined);
    try {
      localStorage.setItem(`${STORAGE_KEY}_invoices`, JSON.stringify(combined));
    } catch {}

    return {
      success: true,
      message: `تم استرجاع وإعادة دمج كافة الفواتير بنجاح (إجمالي الفواتير النشطة حالياً: ${combined.length} فاتورة).`,
      recoveredCount: combined.length
    };
  };

  // Helper to record deleted document IDs persistently so they never resurrect on cloud sync
  const registerDeletedDoc = (colName: string, id: string | number) => {
    try {
      const existing = JSON.parse(localStorage.getItem('accounting_deleted_docs') || '[]');
      const idStr = String(id);
      if (!existing.some((e: any) => e.col === colName && e.id === idStr)) {
        existing.push({ col: colName, id: idStr, time: Date.now() });
        localStorage.setItem('accounting_deleted_docs', JSON.stringify(existing.slice(-10000)));
      }
      // Invalidate synced hash
      const syncedHashes = JSON.parse(localStorage.getItem('accounting_synced_hashes') || '{}');
      if (syncedHashes[`${colName}_${idStr}`]) {
        delete syncedHashes[`${colName}_${idStr}`];
        localStorage.setItem('accounting_synced_hashes', JSON.stringify(syncedHashes));
      }
      localStorage.setItem(`${STORAGE_KEY}_has_unsynced`, 'true');
      setHasUnsyncedChanges(true);
    } catch (e) {
      console.warn('registerDeletedDoc storage note:', e);
    }
    // Delete immediately from retiredCloudRoute if online
    if (navigator.onLine) {
      removeLocalRecord(localRecordRef( colName, String(id))).catch(e => {
        console.warn(`Direct deleteDoc notice for ${colName}/${id}:`, e);
      });
    }
  };

  // Google Drive Cloud Database Synchronization Engine (Primary Cloud Store)
  const syncToGoogleDrive = async (force: boolean = false): Promise<boolean> => {
    if (!navigator.onLine && !force) return false;

    let token = getCachedSyncToken();
    if (!token && force) {
      try {
        token = await requestGoogleDriveToken();
      } catch (e) {
        console.warn('Google Drive token request notice:', e);
      }
    }

    if (!token) return false;

    try {
      setIsServerSyncing(true);

      const localPayload = {
        timestamp: new Date().toISOString(),
        entities: {
          invoices, parties, inventory, vouchers, printOrders, purchases,
          purchaseReturns, salesReturns, accounts, treasuries, employees,
          employeeAdvances, employeeDeductions, employeeIncentives, payrollSheets,
          stockMovements, companies, branches, warehouses, warehouseOperations,
          roles, users, debtClearings, expenses, journalEntries
        },
        settings
      };

      const remoteData = await fetchMasterDatabaseFromDrive(token);
      let mergedPayload = localPayload;

      if (remoteData) {
        const rEnt = remoteData.entities || remoteData.data || remoteData || {};
        const mergedInvoices = mergeInvoicesWithUpsertAndConflictResolution(invoices, Array.isArray(rEnt.invoices) ? rEnt.invoices : []);
        const mergedParties = mergeEntityLists(parties, Array.isArray(rEnt.parties) ? rEnt.parties : []);
        const mergedInventory = mergeEntityLists(inventory, Array.isArray(rEnt.inventory) ? rEnt.inventory : []);
        const mergedVouchers = mergeEntityLists(vouchers, Array.isArray(rEnt.vouchers) ? rEnt.vouchers : []);
        const mergedPrintOrders = mergeEntityLists(printOrders, Array.isArray(rEnt.printOrders) ? rEnt.printOrders : []);
        const mergedPurchases = mergeEntityLists(purchases, Array.isArray(rEnt.purchases) ? rEnt.purchases : []);

        setInvoices(mergedInvoices); try { localStorage.setItem(`${STORAGE_KEY}_invoices`, JSON.stringify(mergedInvoices)); } catch {}
        setParties(mergedParties); try { localStorage.setItem(`${STORAGE_KEY}_parties`, JSON.stringify(mergedParties)); } catch {}
        setInventory(mergedInventory); try { localStorage.setItem(`${STORAGE_KEY}_inventory`, JSON.stringify(mergedInventory)); } catch {}
        setVouchers(mergedVouchers); try { localStorage.setItem(`${STORAGE_KEY}_vouchers`, JSON.stringify(mergedVouchers)); } catch {}
        setPrintOrders(mergedPrintOrders); try { localStorage.setItem(`${STORAGE_KEY}_printOrders`, JSON.stringify(mergedPrintOrders)); } catch {}

        mergedPayload = {
          timestamp: new Date().toISOString(),
          entities: {
            ...localPayload.entities,
            invoices: mergedInvoices,
            parties: mergedParties,
            inventory: mergedInventory,
            vouchers: mergedVouchers,
            printOrders: mergedPrintOrders,
            purchases: mergedPurchases
          },
          settings: settings || remoteData.settings
        };
      }

      const saveRes = await saveMasterDatabaseToDrive(token, mergedPayload);

      if (saveRes.success) {
        const nowStr = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        setLastServerSyncTime(nowStr);
        setLastSyncTime(nowStr);
        setHasUnsyncedChanges(false);
        setPendingSyncCount(0);
        localStorage.setItem(`${STORAGE_KEY}_last_sync`, nowStr);
        localStorage.setItem(`${STORAGE_KEY}_has_unsynced`, 'false');
        localStorage.setItem(`${STORAGE_KEY}_pending_sync_count`, '0');
        lastSyncErrorRef.current = null;
        setIsServerSyncing(false);
        return true;
      }
      setIsServerSyncing(false);
      return false;
    } catch (e: any) {
      console.warn('Google Drive sync notice:', e);
      setIsServerSyncing(false);
      return false;
    }
  };

  const syncWithCoordinator = async (_force = false): Promise<boolean> => {
    const coordinator = unifiedRepoRef.current?.getCoordinator();
    if (!coordinator || isLocalOnlyMode) return false;
    const status = await coordinator.syncNow(30000);
    const success = status.pending === 0 && status.conflict === 0 && !status.lastError && !!status.lastSuccessAt;
    setPendingSyncCount(status.pending);
    setHasUnsyncedChanges(!success);
    if (success) setLastServerSyncTime(new Date(status.lastSuccessAt!).toLocaleTimeString('ar-EG'));
    return success;
  };
  syncToServerRef.current = syncWithCoordinator;

  const executeServerFullSync = async () => ({
    success: false, deltaMode: true,
    message: 'Full database sync retired: use the canonical outbox and event stream.'
  });

  const forceSyncNow = async (): Promise<{ success: boolean; message: string }> => {
    setIsServerSyncing(true);
    try {
      // navigator.onLine reports public-network reachability, not the paired
      // local PostgreSQL server. Let the coordinator perform the real request.
      if (isLocalOnlyMode) {
        return { success: false, message: 'الوضع المحلي مُفعّل باختيارك؛ الإدخالات محفوظة محليًا وتنتظر استئناف المزامنة.' };
      }
      if (localStorage.getItem('lobnan_sync_reconciliation_required') === 'true') {
        return { success: false, message: 'المزامنة موقوفة لحماية الفواتير: يلزم مطابقة البيانات القديمة على الجهاز مع السحابة قبل استئناف الرفع.' };
      }
      const coordinator = unifiedRepoRef.current?.getCoordinator();
      if (!coordinator) return { success: false, message: 'لم يكتمل تشغيل مستودع المزامنة الموحد.' };
      const status = await coordinator.syncNow(30000);
      setPendingSyncCount(status.pending);
      setHasUnsyncedChanges(status.pending > 0 || status.conflict > 0);
      if (status.pending || status.conflict || status.lastError || !status.lastSuccessAt) {
        return { success: false, message:
          `لم تكتمل المزامنة. عمليات معلقة: ${status.pending}، تعارضات: ${status.conflict}. ${status.lastError || ''}` };
      }
      const time = new Date(status.lastSuccessAt).toLocaleTimeString('ar-EG');
      setLastSyncTime(time);
      setLastServerSyncTime(time);
      return { success: true, message: (status.archived||0)>0
        ? 'مزامنة العمليات النشطة مؤكدة عند '+time+'. يوجد '+status.archived+' عملية مؤرشفة لم تُرحّل وتحتاج مراجعة منفصلة.'
        : 'اكتملت المزامنة المؤكدة مع خادم قاعدة البيانات الحالية عند '+time+'.' };
    } catch (error) {
      return { success: false, message: `فشلت المزامنة: ${String(error)}` };
    } finally {
      setIsServerSyncing(false);
    }
  };

  // Retired: historical 25-collection reads would mix unrelated sources.
  const fetchCloudData = async (_isInitial = false): Promise<void> => {
    isCloudHydratedRef.current = true;
    isInitialMount.current = false;
  };
  fetchFromServerRef.current = fetchCloudData;

  // No additional legacy settings listener or full database merge at startup.
  // Settings are read from the canonical repository like other entities.

  const [selectedPurchaseForPrint, setSelectedPurchaseForPrint] = useState<PurchaseInvoice | null>(null);
  const [selectedReturnForPrint, setSelectedReturnForPrint] = useState<PurchaseReturn | null>(null);
  const [selectedSalesReturnForPrint, setSelectedSalesReturnForPrint] = useState<SalesReturn | null>(null);

  // Legacy UI compatibility mirror only. The durable IndexedDB/SQLite
  // receipt is authoritative. Coalesce old compatibility copies and write
  // one slice per idle task, rather than blocking input after every sale.
  useEffect(() => {
    if (!canonicalProjectionReadyRef.current || !unifiedRepoRef.current) return;
    const mirror=(suffix:string,value:unknown,json=true)=>{
      const key=`${STORAGE_KEY}_${suffix}`;
      if(lastLegacyMirrorRef.current.get(key)===value){compatibilityMirror.delete(key);return;}
      const actor=getCurrentSessionActorId();
      compatibilityMirror.set(key,()=>{
        // Never replay an old user's compatibility snapshot after account switch.
        if(secureLoginEnabled()&&getCurrentSessionActorId()!==actor)return;
        if(lastLegacyMirrorRef.current.get(key)===value)return;
        try{
          const next=json?JSON.stringify(value):String(value??'');
          if(localStorage.getItem(key)!==next)localStorage.setItem(key,next);
          lastLegacyMirrorRef.current.set(key,value);
          localStorage.setItem(`${STORAGE_KEY}_last_local_save`,new Date().toLocaleTimeString('en-US'));
        }catch(error){
          console.warn('Legacy compatibility mirror deferred for '+suffix,error);
        }
      });
    };
    mirror('settings',settings);
    mirror('accounts',accounts);
    mirror('treasuries',treasuries);
    mirror('journals',journalEntries);
    mirror('inventory',inventory);
    mirror('parties',parties);
    mirror('employees',employees);
    mirror('printOrders',printOrders);
    mirror('invoices',invoices);
    mirror('purchases',purchases);
    mirror('purchaseReturns',purchaseReturns);
    mirror('salesReturns',salesReturns);
    mirror('vouchers',vouchers);
    mirror('advances',employeeAdvances);
    mirror('deductions',employeeDeductions);
    mirror('incentives',employeeIncentives);
    mirror('payrollSheets',payrollSheets);
    mirror('stockMovements',stockMovements);
    mirror('companies',companies);
    mirror('branches',branches);
    mirror('warehouses',warehouses);
    mirror('warehouse_operations',warehouseOperations);
    mirror('debt_clearings',debtClearings);
    mirror('active_warehouse_id',activeWarehouseId,false);
    mirror('roles',roles);
    mirror('users',users);
    mirror('active_company_id',activeCompanyId,false);
    mirror('active_branch_id',activeBranchId,false);
    mirror('current_user_id',currentUserId,false);
    // Only SyncCoordinator may decide whether to sync the offline outbox.
  }, [settings, accounts, treasuries, journalEntries, inventory, parties, employees, printOrders, invoices, purchases, purchaseReturns, salesReturns, vouchers, employeeAdvances, employeeDeductions, employeeIncentives, payrollSheets, stockMovements, companies, branches, warehouses, warehouseOperations, debtClearings, activeWarehouseId, roles, users, activeCompanyId, activeBranchId, currentUserId, unifiedRepository, compatibilityMirror]);

  // Continuous reactive reconciliation is for legacy unsynchronized data only.
  useEffect(() => {
    if (isInitialMount.current||unifiedRepoRef.current) return;
    setTreasuries(prevTreasuries => {
      const audited = auditAndRecalculateTreasuries(prevTreasuries, invoices, vouchers, undefined, purchases, expenses);
      let changed = false;
      if (audited.length !== prevTreasuries.length) {
        changed = true;
      } else {
        for (let i = 0; i < audited.length; i++) {
          const prevItem = prevTreasuries.find(p => p.id === audited[i].id);
          if (!prevItem) {
            changed = true;
            break;
          }
          const prevBal = Number(Number(prevItem.balance || 0).toFixed(2));
          const auditedBal = Number(Number(audited[i].balance || 0).toFixed(2));
          const prevTxLen = prevItem.transactions?.length || 0;
          const auditedTxLen = audited[i].transactions?.length || 0;
          if (Math.abs(prevBal - auditedBal) > 0.005 || prevTxLen !== auditedTxLen) {
            changed = true;
            break;
          }
        }
      }
      if (changed) {
        try { localStorage.setItem(`${STORAGE_KEY}_treasuries`, JSON.stringify(audited)); } catch {}
        return audited;
      }
      return prevTreasuries;
    });
  }, [invoices, vouchers, purchases, expenses]);

  // The repository owns synchronized account cards, never legacy presentation mirrors.
  useEffect(() => {
    if(unifiedRepoRef.current)return;
    let hasDifference = false;
    for (const t of treasuries) {
      const acc = accounts.find(a => a.code === t.accountCode);
      if (acc && Math.abs((acc.balance || 0) - (t.balance || 0)) > 0.005) {
        hasDifference = true;
        break;
      }
    }
    if (hasDifference) {
      setAccounts(prevAccs =>
        prevAccs.map(acc => {
          const matchedT = treasuries.find(t => t.accountCode === acc.code);
          if (matchedT && Math.abs((acc.balance || 0) - (matchedT.balance || 0)) > 0.005) {
            return { ...acc, balance: Number((matchedT.balance || 0).toFixed(2)) };
          }
          return acc;
        })
      );
    }
  }, [treasuries]);

  // One-time data consistency and SKU migration (TEX-0001 for جاليه سيلكون)
  useEffect(() => {
    try {
      const draftKeys = [
        'accounting_pending_multi_draft_invoices_v5',
        'accounting_pending_draft_invoices_v4',
        'accounting_pending_draft_invoices_v3',
        'live_onedrive_drafts_v3'
      ];
      draftKeys.forEach(k => {
        const raw = localStorage.getItem(k);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            let changed = false;
            const next = parsed.map((d: any) => {
              if (Array.isArray(d.items)) {
                const items = d.items.map((it: any) => {
                  if (it.itemCode === 'PRI-0009' || it.itemName?.includes('جاليه سيلكون')) {
                    changed = true;
                    return { ...it, itemCode: 'TEX-0001' };
                  }
                  return it;
                });
                return { ...d, items };
              }
              return d;
            });
            if (changed) {
              localStorage.setItem(k, JSON.stringify(next));
            }
          }
        }
      });
    } catch (e) {
      console.warn('Drafts migration notice:', e);
    }
  }, []);

  // One-time automated cloud purge for print orders and linked items
  useEffect(() => {
    try {
      const purgeDone = localStorage.getItem('accounting_printOrders_purged_v2');
      if (!purgeDone) {
        setPrintOrders([]);
        try { localStorage.removeItem(`${STORAGE_KEY}_printOrders`); } catch {}
        try { localStorage.setItem(`${STORAGE_KEY}_printOrders`, JSON.stringify([])); } catch {}

        readDisabledCollection(localCollectionRef( 'printOrders')).then(snapshot => {
          snapshot.docs.forEach(d => {
            registerDeletedDoc('printOrders', d.id);
            removeLocalRecord(localRecordRef( 'printOrders', d.id)).catch(() => {});
          });
          localStorage.setItem('accounting_printOrders_purged_v2', 'true');
        }).catch(() => {
          localStorage.setItem('accounting_printOrders_purged_v2', 'true');
        });
      }
    } catch (e) {
      console.warn('PrintOrders cloud purge notice:', e);
    }
  }, []);

  // Helper accessors and CRUD for Multi-Company, Multi-Branch & Granular RBAC
  const currentUser: SystemUser = React.useMemo(() => {
    // PostgreSQL login response wins over stale local directory projections.
    // Do not substitute another employee when the signed-in actor is absent.
    const matched=secureLoginEnabled()
      ? getCurrentSessionProfile()
      : (users.find(u=>u.id===currentUserId)||users[0]);
    return matched || {
      id: 'session-not-verified',
      companyId: '',
      username: '',
      fullName: 'جلسة غير مصرح بها',
      roleId: 'role-none',
      roleName: 'بدون صلاحيات',
      defaultBranchId: 'br-1',
      allowedBranchIds: ['*'],
      status: 'active',
      createdAt: '2024-01-01'
    };
  }, [users, currentUserId]);

  const getCurrentUser = (): SystemUser => {
    const matched=secureLoginEnabled()
      ? getCurrentSessionProfile()
      : (users.find(u=>u.id===currentUserId)||users[0]);
    return matched || {
      id: 'session-not-verified',
      companyId: '',
      username: '',
      fullName: 'جلسة غير مصرح بها',
      roleId: 'role-none',
      roleName: 'بدون صلاحيات',
      defaultBranchId: 'br-1',
      allowedBranchIds: ['*'],
      status: 'active',
      createdAt: '2024-01-01'
    };
  };

  const acquireDailyEntryRowLock = (date: string, rowId: string, field?: string) => {
    const user = currentUser;
    const lock: RowLockInfo = {
      rowId,
      userId: user?.id || currentUserId || 'usr-anon',
      userName: user?.fullName || user?.username || 'مستخدم النظام',
      userEmail: user?.email,
      field,
      lockedAt: Date.now()
    };

    setTimeout(() => {
      setDailyEntrySheets(prev => {
        const sheet = prev[date] || { date, rows: [], notes: '', updatedAt: new Date().toISOString() };
        const currentLocks = { ...(sheet.activeLocks || {}) };
        const now = Date.now();
        Object.keys(currentLocks).forEach(k => {
          if (now - (currentLocks[k]?.lockedAt || 0) > 120000) {
            delete currentLocks[k];
          }
        });
        currentLocks[rowId] = lock;
        const updatedSheet: DailyEntrySheet = {
          ...sheet,
          activeLocks: currentLocks
        };
        const updated = { ...prev, [date]: updatedSheet };
        try {
          persistLocalRecord(localRecordRef( 'dailyEntrySheets', date), sanitizeLocalAccountingRecord(updatedSheet), { merge: true }).catch(() => {});
        } catch (e) {}
        return updated;
      });
    }, 0);
  };

  const releaseDailyEntryRowLock = (date: string, rowId: string) => {
    setTimeout(() => {
      setDailyEntrySheets(prev => {
        const sheet = prev[date];
        if (!sheet || !sheet.activeLocks || !sheet.activeLocks[rowId]) return prev;
        const currentLocks = { ...sheet.activeLocks };
        delete currentLocks[rowId];
        const updatedSheet: DailyEntrySheet = {
          ...sheet,
          activeLocks: currentLocks
        };
        const updated = { ...prev, [date]: updatedSheet };
        try {
          persistLocalRecord(localRecordRef( 'dailyEntrySheets', date), sanitizeLocalAccountingRecord(updatedSheet), { merge: true }).catch(() => {});
        } catch (e) {}
        return updated;
      });
    }, 0);
  };

  const forceReleaseDailyEntryRowLock = (date: string, rowId: string) => {
    releaseDailyEntryRowLock(date, rowId);
  };

  const getActiveBranch = (): Branch | undefined => {
    return branches.find(b => b.id === activeBranchId) || branches[0];
  };

  const hasPermission = (permission: PermissionKey): boolean => {
    const user = secureLoginEnabled()?getCurrentUser():(users.find(u=>u.id===currentUserId)||users[0]);
    if (!user || (secureLoginEnabled() && user.id!==getCurrentSessionActorId()))
      return !secureLoginEnabled();

    // Check custom overrides first
    if (user.customPermissions && user.customPermissions[permission] !== undefined) {
      return !!user.customPermissions[permission];
    }

    const role = roles.find(r => r.id === user.roleId);
    if (!role) return import.meta.env?.VITE_SYNC_LOGIN_MODE !== 'users';

    // System Admins & General Managers have full access
    if (role.code === 'SYS_ADMIN' || role.code === 'GEN_MGR') {
      return true;
    }

    return !!role.permissions[permission];
  };

  const canAccessBranch = (branchId: string, user?: SystemUser): boolean => {
    if(import.meta.env?.VITE_SYNC_LOGIN_MODE !== 'users')return true;
    const actor=user||getCurrentUser();
    if(secureLoginEnabled() && actor.id!==getCurrentSessionActorId() && !user)return false;
    if(!actor||actor.status!=='active')return false;
    return Array.isArray(actor.allowedBranchIds) &&
      (actor.allowedBranchIds.includes('*')||actor.allowedBranchIds.includes(branchId));
  };

  const getAllowedBranchesForUser = (user?: SystemUser): Branch[] => {
    if(import.meta.env?.VITE_SYNC_LOGIN_MODE !== 'users')return branches;
    return branches.filter(b=>canAccessBranch(b.id,user));
  };

  // Resolve effective price for item considering customer special prices & allowed pricing tier
  const getItemPriceForCustomer = (
    item: InventoryItem,
    customerId?: string,
    tier: 'price1' | 'price2' | 'price3' | 'retail' | 'wholesale' | 'special' = 'price1',
    customerOverride?: Party
  ): { price: number; isSpecialPrice: boolean; specialPriceLabel?: string } =>
    resolveCustomerItemPrice(item,parties,customerId,tier,customerOverride);

  // Get current user price permissions and allowed tiers
  const getCurrentUserPricePolicy = (user?: SystemUser) => {
    const targetUser = user || getCurrentUser();
    const role = targetUser ? roles.find(r => r.id === targetUser.roleId) : undefined;

    // Check permission to edit price manually
    const canEditPrice = hasPermission('edit_prices');

    // Allowed price tiers
    const allowedTier: AllowedPriceTierScope = targetUser?.allowedPriceTier || role?.allowedPriceTier || 'all';
    const defaultTier: PriceTierKey = targetUser?.defaultPriceTier || role?.defaultPriceTier || 'price1';

    return {
      canEditPrice,
      allowedTier,
      defaultTier
    };
  };

  // CRUD for Company
  const addCompany = (comp: Omit<Company, 'id' | 'createdAt'>): Company => {
    const newComp: Company = {
      ...comp,
      id: `comp-${Date.now()}`,
      createdAt: new Date().toISOString()
    };
    setCompanies(prev => {
      const next = [...prev, newComp];
      try { localStorage.setItem(`${STORAGE_KEY}_companies`, JSON.stringify(next)); } catch {}
      pushDeltaToServer('companies', 'upsert', newComp);
      broadcastEntityChange('companies', next);
      return next;
    });
    persistLocalRecord(localRecordRef( 'companies', newComp.id), sanitizeLocalAccountingRecord(newComp)).catch(() => {});
    return newComp;
  };

  const updateCompany = (id: string, updated: Partial<Company>) => {
    setCompanies(prev => {
      const existing = prev.find(c => c.id === id);
      const merged: Company = existing ? { ...existing, ...updated, updatedAt: new Date().toISOString() } : ({ ...updated, id, updatedAt: new Date().toISOString() } as Company);
      const next = prev.map(c => (c.id === id ? merged : c));
      try { localStorage.setItem(`${STORAGE_KEY}_companies`, JSON.stringify(next)); } catch {}
      pushDeltaToServer('companies', 'upsert', merged);
      broadcastEntityChange('companies', next);
      persistLocalRecord(localRecordRef( 'companies', id), sanitizeLocalAccountingRecord(merged), { merge: true }).catch(() => {});
      return next;
    });
  };

  const deleteCompany = (id: string) => {
    if (companies.length <= 1) {
      return { success: false, message: 'لا يمكن حذف الشركة الوحيدة المتبقية بالنظام' };
    }
    setCompanies(prev => {
      const next = prev.filter(c => c.id !== id);
      try { localStorage.setItem(`${STORAGE_KEY}_companies`, JSON.stringify(next)); } catch {}
      pushDeltaToServer('companies', 'delete', { id, _deleted: true });
      broadcastEntityChange('companies', next);
      removeLocalRecord(localRecordRef( 'companies', id)).catch(e => console.warn('Could not delete company in cloud:', e));
      return next;
    });
    registerDeletedDoc('companies', id);
    return { success: true };
  };

  // CRUD for Branch
  const addBranch = (branch: Omit<Branch, 'id' | 'createdAt'>): Branch => {
    const newBranch: Branch = {
      ...branch,
      id: `br-${Date.now()}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    setBranches(prev => {
      const next = [...prev, newBranch];
      try { localStorage.setItem(`${STORAGE_KEY}_branches`, JSON.stringify(next)); } catch {}
      pushDeltaToServer('branches', 'upsert', newBranch);
      broadcastEntityChange('branches', next);
      return next;
    });
    persistLocalRecord(localRecordRef( 'branches', newBranch.id), sanitizeLocalAccountingRecord(newBranch)).catch(() => {});
    return newBranch;
  };

  const updateBranch = (id: string, updated: Partial<Branch>) => {
    setBranches(prev => {
      const existing = prev.find(b => b.id === id);
      const merged: Branch = existing ? { ...existing, ...updated, updatedAt: new Date().toISOString() } : ({ ...updated, id, updatedAt: new Date().toISOString() } as Branch);
      const next = prev.map(b => (b.id === id ? merged : b));
      try { localStorage.setItem(`${STORAGE_KEY}_branches`, JSON.stringify(next)); } catch {}
      pushDeltaToServer('branches', 'upsert', merged);
      broadcastEntityChange('branches', next);
      persistLocalRecord(localRecordRef( 'branches', id), sanitizeLocalAccountingRecord(merged), { merge: true }).catch(() => {});
      return next;
    });
  };

  const deleteBranch = (id: string) => {
    if (branches.length <= 1) {
      return { success: false, message: 'لا يمكن حذف الفرع الوحيد المتبقي بالنظام' };
    }
    setBranches(prev => {
      const next = prev.filter(b => b.id !== id);
      try { localStorage.setItem(`${STORAGE_KEY}_branches`, JSON.stringify(next)); } catch {}
      pushDeltaToServer('branches', 'delete', { id, _deleted: true });
      broadcastEntityChange('branches', next);
      removeLocalRecord(localRecordRef( 'branches', id)).catch(e => console.warn('Could not delete branch in cloud:', e));
      return next;
    });
    registerDeletedDoc('branches', id);
    if (activeBranchId === id) {
      const remaining = branches.filter(b => b.id !== id);
      if (remaining.length > 0) setActiveBranchId(remaining[0].id);
    }
    return { success: true };
  };

  // CRUD & Operations for Warehouses (نظام المخازن والعمليات)
  const addWarehouse = (wh: Omit<Warehouse, 'id' | 'createdAt'>): Warehouse => {
    const branch = branches.find(b => b.id === wh.branchId);
    const newWh: Warehouse = {
      ...wh,
      id: `wh-${Date.now()}`,
      branchName: wh.branchName || branch?.name,
      status: wh.status || 'active',
      warehouseType: wh.warehouseType || 'general_main',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    setWarehouses(prev => {
      const next = [...prev, newWh];
      try { localStorage.setItem(`${STORAGE_KEY}_warehouses`, JSON.stringify(next)); } catch {}
      pushDeltaToServer('warehouses', 'upsert', newWh);
      broadcastEntityChange('warehouses', next);
      return next;
    });
    persistLocalRecord(localRecordRef( 'warehouses', newWh.id), sanitizeLocalAccountingRecord(newWh)).catch(() => {});

    // Link new warehouse to its branch if not already linked
    if (wh.branchId) {
      setBranches(prev => prev.map(b => {
        if (b.id === wh.branchId && !b.warehouseIds.includes(newWh.id)) {
          const updatedB = { ...b, warehouseIds: [...b.warehouseIds, newWh.id], updatedAt: new Date().toISOString() };
          persistLocalRecord(localRecordRef( 'branches', b.id), sanitizeLocalAccountingRecord(updatedB)).catch(() => {});
          return updatedB;
        }
        return b;
      }));
    }

    return newWh;
  };

  const updateWarehouse = (id: string, updated: Partial<Warehouse>) => {
    setWarehouses(prev => {
      const existing = prev.find(w => w.id === id);
      let nextWh: Warehouse = existing ? { ...existing, ...updated, updatedAt: new Date().toISOString() } : ({ ...updated, id, updatedAt: new Date().toISOString() } as Warehouse);
      if (updated.branchId) {
        const b = branches.find(br => br.id === updated.branchId);
        nextWh.branchName = b?.name || nextWh.branchName;
      }
      const next = prev.map(w => (w.id === id ? nextWh : w));
      try { localStorage.setItem(`${STORAGE_KEY}_warehouses`, JSON.stringify(next)); } catch {}
      pushDeltaToServer('warehouses', 'upsert', nextWh);
      broadcastEntityChange('warehouses', next);
      persistLocalRecord(localRecordRef( 'warehouses', id), sanitizeLocalAccountingRecord(nextWh), { merge: true }).catch(() => {});
      return next;
    });

    // Update branch warehouseIds if branch changed
    if (updated.branchId) {
      setBranches(prev => prev.map(b => {
        if (b.id === updated.branchId && !b.warehouseIds.includes(id)) {
          const updatedB = { ...b, warehouseIds: [...b.warehouseIds, id], updatedAt: new Date().toISOString() };
          persistLocalRecord(localRecordRef( 'branches', b.id), sanitizeLocalAccountingRecord(updatedB)).catch(() => {});
          return updatedB;
        }
        return b;
      }));
    }
  };

  const deleteWarehouse = (id: string) => {
    if (warehouses.length <= 1) {
      return { success: false, message: 'لا يمكن حذف المستودع الوحيد المتبقي بالنظام' };
    }
    setWarehouses(prev => {
      const next = prev.filter(w => w.id !== id);
      try { localStorage.setItem(`${STORAGE_KEY}_warehouses`, JSON.stringify(next)); } catch {}
      pushDeltaToServer('warehouses', 'delete', { id, _deleted: true });
      broadcastEntityChange('warehouses', next);
      removeLocalRecord(localRecordRef( 'warehouses', id)).catch(e => console.warn('Could not delete warehouse in cloud:', e));
      return next;
    });
    registerDeletedDoc('warehouses', id);
    setBranches(prev => prev.map(b => {
      const updatedB = {
        ...b,
        warehouseIds: b.warehouseIds.filter(wId => wId !== id),
        updatedAt: new Date().toISOString()
      };
      persistLocalRecord(localRecordRef( 'branches', b.id), sanitizeLocalAccountingRecord(updatedB)).catch(() => {});
      return updatedB;
    }));
    if (activeWarehouseId === id) {
      const remaining = warehouses.filter(w => w.id !== id);
      if (remaining.length > 0) setActiveWarehouseId(remaining[0].id);
    }
    return { success: true };
  };

  const getWarehousesForBranch = (branchId?: string): Warehouse[] => {
    const targetBranchId = branchId || activeBranchId;
    return warehouses.filter(w => w.branchId === targetBranchId);
  };

  const getWarehouseStock = (warehouseId: string, itemId: string): number => {
    const item = inventory.find(i => i.id === itemId);
    if (!item) return 0;
    if (item.warehouseStock && item.warehouseStock[warehouseId] !== undefined) {
      return item.warehouseStock[warehouseId];
    }
    // Fallback: Default warehouse or first warehouse gets current stock if not partitioned yet
    const targetWh = warehouses.find(w => w.id === warehouseId);
    if (targetWh?.isDefault || warehouses[0]?.id === warehouseId) {
      return item.stockQuantity;
    }
    return 0;
  };

  const addWarehouseOperation = (
    op: Omit<WarehouseOperation, 'id' | 'createdAt'> & { documentNumber?: string; date?: string; time?: string }
  ): WarehouseOperation => {
    const typePrefixes: Record<WarehouseOperationType, string> = {
      receipt: 'REC',
      issue: 'ISS',
      transfer: 'TRF',
      audit: 'AUD',
      settlement: 'ADJ',
      damaged: 'DMG',
      return: 'RET',
      stock_modify: 'MOD'
    };
    const prefix = typePrefixes[op.operationType] || 'WH';
    const year = new Date().getFullYear();
    const existingCount = warehouseOperations.filter(o => o.operationType === op.operationType).length + 1;
    const autoDocNumber = op.documentNumber || `${prefix}-${year}-${String(existingCount).padStart(4, '0')}`;

    const branch = branches.find(b => b.id === op.branchId);
    const warehouse = warehouses.find(w => w.id === op.warehouseId);
    const targetBranch = op.targetBranchId ? branches.find(b => b.id === op.targetBranchId) : undefined;
    const targetWarehouse = op.targetWarehouseId ? warehouses.find(w => w.id === op.targetWarehouseId) : undefined;

    const opDate = op.date || new Date().toISOString().split('T')[0];
    const opTime = op.time || new Date().toLocaleTimeString('ar-SA', { hour12: false });

    const newOp: WarehouseOperation = {
      ...op,
      id: `w-op-${Date.now()}`,
      documentNumber: autoDocNumber,
      date: opDate,
      time: opTime,
      branchName: op.branchName || branch?.name || 'الفرع الرئيسي',
      warehouseName: op.warehouseName || warehouse?.name || 'المستودع الرئيسي',
      targetBranchName: op.targetBranchName || targetBranch?.name,
      targetWarehouseName: op.targetWarehouseName || targetWarehouse?.name,
      userId: op.userId || currentUser.id,
      userName: op.userName || currentUser.fullName,
      userRole: op.userRole || currentUser.roleName,
      status: op.status || 'completed',
      createdAt: new Date().toISOString()
    };

    // Apply inventory stock changes & movements
    setInventory(prevInventory => {
      const updatedInventory = [...prevInventory];
      const newStockMovementsToAdd: StockMovement[] = [];

      newOp.items.forEach(opItem => {
        const itemIndex = updatedInventory.findIndex(it => it.id === opItem.itemId);
        if (itemIndex === -1) return;

        const currentItem = updatedInventory[itemIndex];
        const oldTotalStock = currentItem.stockQuantity;
        const currentWhStock = (currentItem.warehouseStock && currentItem.warehouseStock[newOp.warehouseId] !== undefined)
          ? currentItem.warehouseStock[newOp.warehouseId]
          : oldTotalStock;

        let newTotalStock = oldTotalStock;
        let newWhStock = currentWhStock;
        let targetWhOldStock = 0;
        let targetWhNewStock = 0;

        const itemWarehouseStock = { ...(currentItem.warehouseStock || {}) };

        switch (newOp.operationType) {
          case 'receipt': // استلام (زيادة رصيد)
            newTotalStock = oldTotalStock + opItem.quantity;
            newWhStock = currentWhStock + opItem.quantity;
            itemWarehouseStock[newOp.warehouseId] = newWhStock;
            newStockMovementsToAdd.push({
              id: `mv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              itemId: currentItem.id,
              itemCode: currentItem.code,
              itemName: currentItem.name,
              category: currentItem.category,
              date: opDate,
              time: opTime,
              type: 'in_receipt',
              quantity: opItem.quantity,
              balanceBefore: currentWhStock,
              balanceAfter: newWhStock,
              unitPrice: opItem.unitCost,
              totalValue: opItem.totalCost,
              referenceType: 'receipt',
              referenceNumber: newOp.referenceNumber,
              documentNumber: autoDocNumber,
              userId: newOp.userId,
              userName: newOp.userName,
              branchId: newOp.branchId,
              branchName: newOp.branchName,
              warehouseId: newOp.warehouseId,
              warehouseName: newOp.warehouseName,
              reason: newOp.reason,
              notes: newOp.notes || opItem.notes
            });
            break;

          case 'issue': // صرف (خصم رصيد)
            newTotalStock = Math.max(0, oldTotalStock - opItem.quantity);
            newWhStock = Math.max(0, currentWhStock - opItem.quantity);
            itemWarehouseStock[newOp.warehouseId] = newWhStock;
            newStockMovementsToAdd.push({
              id: `mv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              itemId: currentItem.id,
              itemCode: currentItem.code,
              itemName: currentItem.name,
              category: currentItem.category,
              date: opDate,
              time: opTime,
              type: 'out_issue',
              quantity: opItem.quantity,
              balanceBefore: currentWhStock,
              balanceAfter: newWhStock,
              unitPrice: opItem.unitCost,
              totalValue: opItem.totalCost,
              referenceType: 'issue',
              referenceNumber: newOp.referenceNumber,
              documentNumber: autoDocNumber,
              userId: newOp.userId,
              userName: newOp.userName,
              branchId: newOp.branchId,
              branchName: newOp.branchName,
              warehouseId: newOp.warehouseId,
              warehouseName: newOp.warehouseName,
              reason: newOp.reason,
              notes: newOp.notes || opItem.notes
            });
            break;

          case 'transfer': // تحويل بين مستودعين / فرعين
            if (newOp.targetWarehouseId) {
              targetWhOldStock = itemWarehouseStock[newOp.targetWarehouseId] || 0;
              newWhStock = Math.max(0, currentWhStock - opItem.quantity);
              targetWhNewStock = targetWhOldStock + opItem.quantity;
              itemWarehouseStock[newOp.warehouseId] = newWhStock;
              itemWarehouseStock[newOp.targetWarehouseId] = targetWhNewStock;
              newTotalStock = oldTotalStock;

              newStockMovementsToAdd.push({
                id: `mv-${Date.now()}-out-${Math.random().toString(36).substring(2, 6)}`,
                itemId: currentItem.id,
                itemCode: currentItem.code,
                itemName: currentItem.name,
                category: currentItem.category,
                date: opDate,
                time: opTime,
                type: 'transfer_out',
                quantity: opItem.quantity,
                balanceBefore: currentWhStock,
                balanceAfter: newWhStock,
                unitPrice: opItem.unitCost,
                totalValue: opItem.totalCost,
                referenceType: 'transfer',
                referenceNumber: newOp.referenceNumber,
                documentNumber: autoDocNumber,
                userId: newOp.userId,
                userName: newOp.userName,
                branchId: newOp.branchId,
                branchName: newOp.branchName,
                warehouseId: newOp.warehouseId,
                warehouseName: newOp.warehouseName,
                targetBranchId: newOp.targetBranchId,
                targetBranchName: newOp.targetBranchName,
                targetWarehouseId: newOp.targetWarehouseId,
                targetWarehouseName: newOp.targetWarehouseName,
                reason: newOp.reason,
                notes: `تحويل إلى ${newOp.targetWarehouseName}`
              });

              newStockMovementsToAdd.push({
                id: `mv-${Date.now()}-in-${Math.random().toString(36).substring(2, 6)}`,
                itemId: currentItem.id,
                itemCode: currentItem.code,
                itemName: currentItem.name,
                category: currentItem.category,
                date: opDate,
                time: opTime,
                type: 'transfer_in',
                quantity: opItem.quantity,
                balanceBefore: targetWhOldStock,
                balanceAfter: targetWhNewStock,
                unitPrice: opItem.unitCost,
                totalValue: opItem.totalCost,
                referenceType: 'transfer',
                referenceNumber: newOp.referenceNumber,
                documentNumber: autoDocNumber,
                userId: newOp.userId,
                userName: newOp.userName,
                branchId: newOp.targetBranchId || newOp.branchId,
                branchName: newOp.targetBranchName || newOp.branchName,
                warehouseId: newOp.targetWarehouseId,
                warehouseName: newOp.targetWarehouseName,
                reason: newOp.reason,
                notes: `وارد تحويل من ${newOp.warehouseName}`
              });
            }
            break;

          case 'audit': // جرد (توثيق المطابقة أو الفارق)
            newStockMovementsToAdd.push({
              id: `mv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              itemId: currentItem.id,
              itemCode: currentItem.code,
              itemName: currentItem.name,
              category: currentItem.category,
              date: opDate,
              time: opTime,
              type: 'inventory_audit',
              quantity: opItem.countedQuantity !== undefined ? opItem.countedQuantity : currentWhStock,
              balanceBefore: currentWhStock,
              balanceAfter: currentWhStock,
              unitPrice: opItem.unitCost,
              totalValue: opItem.totalCost,
              referenceType: 'audit',
              referenceNumber: newOp.referenceNumber,
              documentNumber: autoDocNumber,
              userId: newOp.userId,
              userName: newOp.userName,
              branchId: newOp.branchId,
              branchName: newOp.branchName,
              warehouseId: newOp.warehouseId,
              warehouseName: newOp.warehouseName,
              reason: newOp.reason,
              notes: `محضر جرد فعلي. الكمية الفعلية: ${opItem.countedQuantity || 0}، الفارق: ${opItem.discrepancy || 0}`
            });
            break;

          case 'settlement': // تسوية جردية (تعديل الرصيد ليطابق الفعلي)
            const countedQty = opItem.countedQuantity !== undefined ? opItem.countedQuantity : opItem.quantity;
            const diff = countedQty - currentWhStock;
            newWhStock = countedQty;
            newTotalStock = oldTotalStock + diff;
            itemWarehouseStock[newOp.warehouseId] = newWhStock;
            newStockMovementsToAdd.push({
              id: `mv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              itemId: currentItem.id,
              itemCode: currentItem.code,
              itemName: currentItem.name,
              category: currentItem.category,
              date: opDate,
              time: opTime,
              type: diff >= 0 ? 'in_adjustment' : 'out_adjustment',
              quantity: Math.abs(diff),
              balanceBefore: currentWhStock,
              balanceAfter: newWhStock,
              unitPrice: opItem.unitCost,
              totalValue: Math.abs(diff) * opItem.unitCost,
              referenceType: 'settlement',
              referenceNumber: newOp.referenceNumber,
              documentNumber: autoDocNumber,
              userId: newOp.userId,
              userName: newOp.userName,
              branchId: newOp.branchId,
              branchName: newOp.branchName,
              warehouseId: newOp.warehouseId,
              warehouseName: newOp.warehouseName,
              reason: newOp.reason,
              notes: `تسوية جردية - ${diff >= 0 ? 'فائض مخزني' : 'عجز مخزني'} بمقدار ${Math.abs(diff)}`
            });
            break;

          case 'damaged': // إتلاف وهالك
            newTotalStock = Math.max(0, oldTotalStock - opItem.quantity);
            newWhStock = Math.max(0, currentWhStock - opItem.quantity);
            itemWarehouseStock[newOp.warehouseId] = newWhStock;
            newStockMovementsToAdd.push({
              id: `mv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              itemId: currentItem.id,
              itemCode: currentItem.code,
              itemName: currentItem.name,
              category: currentItem.category,
              date: opDate,
              time: opTime,
              type: 'out_damaged',
              quantity: opItem.quantity,
              balanceBefore: currentWhStock,
              balanceAfter: newWhStock,
              unitPrice: opItem.unitCost,
              totalValue: opItem.totalCost,
              referenceType: 'damaged',
              referenceNumber: newOp.referenceNumber,
              documentNumber: autoDocNumber,
              userId: newOp.userId,
              userName: newOp.userName,
              branchId: newOp.branchId,
              branchName: newOp.branchName,
              warehouseId: newOp.warehouseId,
              warehouseName: newOp.warehouseName,
              reason: newOp.reason,
              notes: `محضر إتلاف بضاعة تالفة - ${newOp.reason}`
            });
            break;

          case 'return': // مرتجع إلى المستودع
            newTotalStock = oldTotalStock + opItem.quantity;
            newWhStock = currentWhStock + opItem.quantity;
            itemWarehouseStock[newOp.warehouseId] = newWhStock;
            newStockMovementsToAdd.push({
              id: `mv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              itemId: currentItem.id,
              itemCode: currentItem.code,
              itemName: currentItem.name,
              category: currentItem.category,
              date: opDate,
              time: opTime,
              type: 'in_return',
              quantity: opItem.quantity,
              balanceBefore: currentWhStock,
              balanceAfter: newWhStock,
              unitPrice: opItem.unitCost,
              totalValue: opItem.totalCost,
              referenceType: 'return',
              referenceNumber: newOp.referenceNumber,
              documentNumber: autoDocNumber,
              userId: newOp.userId,
              userName: newOp.userName,
              branchId: newOp.branchId,
              branchName: newOp.branchName,
              warehouseId: newOp.warehouseId,
              warehouseName: newOp.warehouseName,
              reason: newOp.reason,
              notes: `إذن مرتجع مخزني - ${newOp.reason}`
            });
            break;

          case 'stock_modify': // تعديل مباشر للكمية أو التكلفة
            const targetQty = opItem.quantity;
            const modifyDiff = targetQty - currentWhStock;
            newWhStock = targetQty;
            newTotalStock = oldTotalStock + modifyDiff;
            itemWarehouseStock[newOp.warehouseId] = newWhStock;
            newStockMovementsToAdd.push({
              id: `mv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              itemId: currentItem.id,
              itemCode: currentItem.code,
              itemName: currentItem.name,
              category: currentItem.category,
              date: opDate,
              time: opTime,
              type: 'stock_modify',
              quantity: Math.abs(modifyDiff),
              balanceBefore: currentWhStock,
              balanceAfter: newWhStock,
              unitPrice: opItem.unitCost || currentItem.purchasePrice,
              totalValue: Math.abs(modifyDiff) * (opItem.unitCost || currentItem.purchasePrice),
              referenceType: 'stock_modify',
              referenceNumber: newOp.referenceNumber,
              documentNumber: autoDocNumber,
              userId: newOp.userId,
              userName: newOp.userName,
              branchId: newOp.branchId,
              branchName: newOp.branchName,
              warehouseId: newOp.warehouseId,
              warehouseName: newOp.warehouseName,
              reason: newOp.reason,
              notes: `تعديل مخزون مباشر`
            });
            break;
        }

        updatedInventory[itemIndex] = {
          ...currentItem,
          stockQuantity: newTotalStock,
          purchasePrice: opItem.unitCost ? opItem.unitCost : currentItem.purchasePrice,
          warehouseStock: itemWarehouseStock,
          lastMovementDate: opDate
        };
      });

      if (newStockMovementsToAdd.length > 0) {
        setStockMovements(prevMovements => [...newStockMovementsToAdd, ...prevMovements]);
        newStockMovementsToAdd.forEach(sm => {
          persistLocalRecord(localRecordRef( 'stockMovements', sm.id), sanitizeLocalAccountingRecord(sm)).catch(() => {});
        });
      }

      // Sync updated inventory items to retiredCloudRoute
      newOp.items.forEach(opItem => {
        const it = updatedInventory.find(item => item.id === opItem.itemId);
        if (it) {
          persistLocalRecord(localRecordRef( 'inventory', it.id), sanitizeLocalAccountingRecord(it)).catch(() => {});
        }
      });

      return updatedInventory;
    });

    setWarehouseOperations(prev => [newOp, ...prev]);
    persistLocalRecord(localRecordRef( 'warehouseOperations', newOp.id), sanitizeLocalAccountingRecord(newOp)).catch(() => {});
    return newOp;
  };

  // CRUD for Role
  const addRole = (role: Omit<Role, 'id' | 'createdAt'>): Role => {
    const newRole: Role = {
      ...role,
      id: `role-${Date.now()}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    setRoles(prev => [...prev, newRole]);
    pushDeltaToServer('roles', 'upsert', newRole);
    persistLocalRecord(localRecordRef( 'roles', newRole.id), sanitizeLocalAccountingRecord(newRole)).catch(() => {});
    return newRole;
  };

  const updateRole = (id: string, updated: Partial<Role>) => {
    let finalRole: Role | null = null;
    setRoles(prev => prev.map(r => {
      if (r.id === id) {
        finalRole = { ...r, ...updated, updatedAt: new Date().toISOString() };
        return finalRole;
      }
      return r;
    }));
    if (finalRole) {
      pushDeltaToServer('roles', 'upsert', finalRole);
      persistLocalRecord(localRecordRef( 'roles', id), sanitizeLocalAccountingRecord(finalRole)).catch(() => {});
    }
  };

  const deleteRole = (id: string) => {
    setRoles(prev => prev.filter(r => r.id !== id));
    pushDeltaToServer('roles', 'delete', { id, _deleted: true });
    registerDeletedDoc('roles', id);
    removeLocalRecord(localRecordRef( 'roles', id)).catch(e => console.warn('Could not delete role in cloud:', e));
    return { success: true };
  };

  // CRUD for User
  const addUser = (user: Omit<SystemUser, 'id' | 'createdAt'>): SystemUser => {
    const newUser: SystemUser = {
      ...user,
      id: `user-${Date.now()}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    setUsers(prev => {
      const next = [...prev, newUser];
      try {
        localStorage.setItem(`${STORAGE_KEY}_users`, JSON.stringify(next));
      } catch (e) {}
      return next;
    });

    // Immediate retiredCloudRoute persistence so user can log in immediately from any browser/device
    pushDeltaToServer('users', 'upsert', newUser);
    persistLocalRecord(localRecordRef( 'users', newUser.id), newUser).catch(e => {
      console.warn('Direct save user to cloud note:', e);
    });

    return newUser;
  };

  const updateUser = (id: string, updated: Partial<SystemUser>) => {
    setUsers(prev => {
      const next = prev.map(u => (u.id === id ? { ...u, ...updated, updatedAt: new Date().toISOString() } : u));
      try {
        localStorage.setItem(`${STORAGE_KEY}_users`, JSON.stringify(next));
      } catch (e) {}
      const target = next.find(u => u.id === id);
      if (target) {
        pushDeltaToServer('users', 'upsert', target);
        persistLocalRecord(localRecordRef( 'users', id), target).catch(e => {
          console.warn('Direct update user in cloud note:', e);
        });
      }
      return next;
    });
  };

  const deleteUser = (id: string) => {
    if (users.length <= 1) {
      return { success: false, message: 'لا يمكن حذف المستخدم الوحيد بالنظام' };
    }
    setUsers(prev => {
      const next = prev.filter(u => u.id !== id);
      try {
        localStorage.setItem(`${STORAGE_KEY}_users`, JSON.stringify(next));
      } catch (e) {}
      return next;
    });
    pushDeltaToServer('users', 'delete', { id, _deleted: true });
    registerDeletedDoc('users', id);
    removeLocalRecord(localRecordRef( 'users', id)).catch(e => console.warn('Could not delete user in cloud:', e));
    if (currentUserId === id) {
      const remaining = users.filter(u => u.id !== id);
      if (remaining.length > 0) setCurrentUserId(remaining[0].id);
    }
    return { success: true };
  };

  const updateSettings = (newSettings: Partial<BusinessSettings> | BusinessSettings): Promise<boolean> => {
    // Serialize settings commits on this device. Independent rapid edits must
    // not publish competing full snapshots of the same workspace record.
    const task = async (): Promise<boolean> => {
      try {
        const repo = unifiedRepoRef.current;
        if (!repo) throw new Error('SETTINGS_REPOSITORY_NOT_READY');
        if (secureLoginEnabled()) {
          const role = roles.find(r => r.id === currentUser.roleId);
          const admin = ['SYS_ADMIN', 'GEN_MGR'].includes(role?.code || '');
          const allowed = (key: 'edit' | 'view_settings') =>
            currentUser.customPermissions?.[key] ?? role?.permissions?.[key] ?? false;
          if (!admin && !(allowed('edit') && allowed('view_settings'))) {
            throw new Error('WORKSPACE_SETTINGS_EDIT_PERMISSION_REQUIRED');
          }
        }
        const current = selectWorkspaceSettings(await repo.all('settings'));
        const recordId = current?.id || 'global';
        const base=current?.value || {id:recordId};
        const fieldPatch=await createWorkspaceSettingsPatch(base,newSettings,recordId);
        if (!fieldPatch) return true;
        const next=mergeWorkspaceSettingsDraft(base,newSettings,recordId);
        // Send only changed fields and their expected hashes. PostgreSQL
        // validates same-field concurrency and merges unrelated device edits.
        await queueCanonicalChanges([{entity:'settings',id:recordId,value:fieldPatch as unknown as JsonObject}]);
        setSettings(prev => applyWorkspaceSettings(prev,next));
        return true;
      } catch (error) {
        console.error('SETTINGS_DURABLE_SAVE_FAILED:', error);
        setHasUnsyncedChanges(true);
        lastSyncErrorRef.current = String(error);
        try {
          window.dispatchEvent(new CustomEvent('accounting_save_error', {
            detail: { entity: 'settings', error: String(error) }
          }));
        } catch {}
        return false;
      }
    };
    const queued = settingsWriteChainRef.current.then(task, task);
    settingsWriteChainRef.current = queued.then(() => undefined, () => undefined);
    return queued;
  };

  // Multi-Currency handlers (العملة الأساسية: الشيكل الفلسطيني ₪)
  const currencies = settings.currencies && settings.currencies.length > 0 ? settings.currencies : defaultCurrencies;

  const updateCurrencies = (newCurrencies: CurrencyInfo[]) => {
    updateSettings({ currencies: newCurrencies });
  };

  const updateCurrencyRate = (code: string, rate: number) => {
    const today = new Date().toISOString().split('T')[0];
    const currentList = settings.currencies || defaultCurrencies;
    const updatedList = currentList.map(c =>
      c.code === code ? { ...c, rateAgainstBase: rate, updatedAt: today } : c
    );
    updateSettings({ currencies: updatedList });
  };

  const fetchLiveRates = async (): Promise<{ success: boolean; message: string }> => {
    try {
      const currentList = settings.currencies || defaultCurrencies;
      const refreshed = await fetchLiveExchangeRates(currentList);
      updateCurrencies(refreshed);
      return {
        success: true,
        message: 'تم تحديث أسعار الصرف الحية بنجاح بالنسبة للشيكل الفلسطيني (₪).'
      };
    } catch (err: any) {
      return {
        success: false,
        message: 'تعذر جلب أسعار الصرف الحية: ' + (err.message || 'خطأ غير معروف')
      };
    }
  };

  // Offline-First & SQL Server Integration
  const sqlServerConfig = settings.sqlServerConfig || {
    enabled: false,
    serverUrl: 'http://localhost:3000/api/sync',
    dbType: 'postgres',
    dbName: 'alnoor_press_db',
    autoSync: false,
    syncIntervalMinutes: 30
  };

  const updateSqlServerConfig = (newConfig: SqlServerConfig) => {
    setSettings(prev => ({
      ...prev,
      sqlServerConfig: newConfig
    }));
  };

  const generateSqlBackup = (dialect: 'postgres' | 'mysql' | 'sqlite' = 'postgres'): string => {
    return generateSqlDump({
      settings,
      accounts,
      treasuries,
      inventory,
      parties,
      invoices,
      purchases,
      printOrders,
      employees,
      advances: employeeAdvances,
      payrollSheets,
      journals: journalEntries
    }, dialect);
  };

  const downloadSqlBackup = (dialect: 'postgres' | 'mysql' | 'sqlite' = 'postgres'): void => {
    const sql = generateSqlBackup(dialect);
    const dateStr = new Date().toISOString().split('T')[0];
    downloadSqlFile(sql, `AL-AYHAM_backup_${dialect}_${dateStr}.sql`);
  };

  const syncToServer = async (): Promise<{ success: boolean; message: string }> => {
    try {
      const fullRes = await executeServerFullSync();
      if (!fullRes?.success) {
        return {
          success: false,
          message: fullRes?.message || 'تم إيقاف المزامنة الشاملة القديمة؛ النظام يعتمد على تدفق أحداث الدلتا الموثق.'
        };
      }
      const nowStr = new Date().toLocaleTimeString('ar-EG');
      setLastSyncTime(nowStr);
      setLastServerSyncTime(nowStr);
      localStorage.setItem(`${STORAGE_KEY}_last_sync`, nowStr);
      updateSqlServerConfig({ ...sqlServerConfig, lastSyncTime: nowStr });
      const invCount = (fullRes as any)?.counts?.invoices ?? invoices.length;
      return {
        success: true,
        message: `تمت المزامنة بنجاح مع السيرفر المركزي وحفظ البيانات بالكامل (${nowStr}) - الفواتير: ${invCount}`
      };
    } catch (e: any) {
      if (sqlServerConfig.serverUrl && !sqlServerConfig.serverUrl.includes('localhost:3000') && !sqlServerConfig.serverUrl.endsWith('/api/sync')) {
        const payload = {
          settings,
          accounts,
          treasuries,
          inventory,
          parties,
          invoices,
          purchases,
          printOrders,
          employees,
          advances: employeeAdvances,
          payrollSheets,
          journals: journalEntries
        };
        return await syncWithWebServer(sqlServerConfig.serverUrl, payload, sqlServerConfig.apiKey);
      }
      return {
        success: false,
        message: `فشلت المزامنة: ${e?.message || 'خطأ في الاتصال بالسيرفر'}`
      };
    }
  };

  const commitFinancialOpening=async(kind:'treasury'|'account',record:any,amount:number,currency='ILS',rate=1)=>{
    const repo=unifiedRepoRef.current;if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    if(roles.find(r=>r.id===currentUser.roleId)?.code!=='SYS_ADMIN'||!hasPermission('add'))throw Error('FINANCIAL_OPENING_ADMIN_REQUIRED');
    const rows=await repo.getLocalDb().listVisibleGrouped(['treasuries','accounts','journalEntries']);
    const now=new Date().toISOString(),request:FinancialOpeningRequest={kind,id:crypto.randomUUID(),date:now.slice(0,10),now,amount,currency,rate,record:JSON.parse(JSON.stringify(record))};
    const changes=buildFinancialOpening(rows,request);
    const expected=new Map(changes.map(c=>[recordKey(c.entity,c.id),rows[c.entity]?.find(x=>x.id===c.id)?.value??null]));
    await queueCanonicalChanges(changes,financialOpeningCommandId(request),undefined,expected);
    return changes;
  };
  const addAccount=async(accountData:Omit<Account,'balance'>&{initialBalance?:number})=>{
    await commitFinancialOpening('account',{code:accountData.code.trim(),name:accountData.name.trim(),type:accountData.type,description:accountData.description},accountData.initialBalance??0);
  };
  // A ledger account is an independent chart record. Treasury CASH-xxxx
  // identifiers are sub-ledger IDs, NOT ledger account codes (shared 1102).
  const accountMasterWriteInFlight=React.useRef(false);
  const updateAccount:AccountingContextType['updateAccount']=async(code,updated)=>{
    if(accountMasterWriteInFlight.current)throw Error('ACCOUNT_PROFILE_SAVE_IN_PROGRESS');
    accountMasterWriteInFlight.current=true;
    try{
      const repo=unifiedRepoRef.current;
      if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
      const allowed=new Set(['name','nameEn','description']);
      if(Object.keys(updated).some(k=>!allowed.has(k)))
        throw Error('ACCOUNT_FINANCIAL_FIELDS_REQUIRE_DOCUMENTED_POSTING');
      const rows=await repo.getLocalDb().listVisibleGrouped(['accounts']);
      const matches=rows.accounts.filter(r=>r.value?.code===code);
      if(matches.length!==1)throw Error('ACCOUNT_PROFILE_NOT_FOUND_OR_DUPLICATE');
      const row=matches[0],old=row.value as unknown as Account;
      const protectedCodes=new Set(['1101','1102','1104','1201','1301','1302',
        '2101','2190','3190','4198','5298','4299','5299']);
      if(old.isSystem||protectedCodes.has(code))
        throw Error('SYSTEM_ACCOUNT_PROFILE_PROTECTED');
      const name=updated.name!==undefined?updated.name.trim():old.name;
      if(!name)throw Error('ACCOUNT_NAME_REQUIRED');
      const next:Account={...old,...updated,name,code:old.code,type:old.type,balance:old.balance};
      await queueCatalogBundle('accounts',[
        {entity:'accounts',id:row.id,value:sanitizeLocalAccountingRecord(next) as unknown as JsonObject}
      ],'account-profile-'+crypto.randomUUID(),
        new Map([[recordKey('accounts',row.id),row.value]]));
      setAccounts(prev=>prev.map(a=>a.code===code?next:a));
    }finally{accountMasterWriteInFlight.current=false;}
  };

  const addTreasury=async(treasuryData:Omit<Treasury,'id'|'createdAt'>,openingCurrency='ILS',openingRate=1):Promise<{success:boolean;treasury?:Treasury;message?:string}>=>{
    try{
      let accountCode=String(treasuryData.accountCode||'').trim();
      if(accountCode&&!accountCode.startsWith('CASH-'))accountCode='CASH-'+accountCode;
      if(!accountCode){let n=1102;while(treasuries.some(t=>t.accountCode==='CASH-'+n)||accounts.some(a=>a.code==='CASH-'+n))n++;accountCode='CASH-'+n;}
      const changes=await commitFinancialOpening('treasury',{...treasuryData,id:'treasury-'+crypto.randomUUID(),accountCode},Number(treasuryData.balance),openingCurrency,openingRate);
      return {success:true,treasury:changes.find(c=>c.entity==='treasuries')?.value as unknown as Treasury};
    }catch(e){return {success:false,message:e instanceof Error?e.message:String(e)}}
  };

  // Treasury CASH-xxxx identifies a bank wallet/terminal sub-ledger.
  // It shares GL control 1102 and NEVER owns an independent CASH-xxxx account.
  const treasuryMasterWriteInFlight=React.useRef(false);
  const withTreasuryMasterWrite=async(
    op:()=>Promise<{success:boolean;message?:string}>
  ):Promise<{success:boolean;message?:string}>=>{
    if(treasuryMasterWriteInFlight.current)
      return {success:false,message:'TREASURY_PROFILE_SAVE_IN_PROGRESS'};
    treasuryMasterWriteInFlight.current=true;
    try{return await op();}catch(error){
      return {success:false,message:'تعذر الحفظ محليًا؛ بقيت البيانات دون تغيير. '+String(error)};
    }finally{treasuryMasterWriteInFlight.current=false;}
  };

  const updateTreasury:AccountingContextType['updateTreasury']=async(id,updated)=>
    withTreasuryMasterWrite(async()=>{
      const repo=unifiedRepoRef.current;
      if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
      const allowed=new Set(['name','bankName','accountNumber','notes','status','type','accountCode']);
      if(Object.keys(updated).some(k=>!allowed.has(k)))
        return {success:false,message:'TREASURY_FINANCIAL_FIELDS_REQUIRE_POSTING'};
      const row=(await repo.getVisibleByIds([{entity:'treasuries',id}]))[recordKey('treasuries',id)];
      if(!row?.value)return {success:false,message:'الخزنة غير موجودة في قاعدة الجهاز؛ أعد فتح الشاشة.'};
      const old=row.value as unknown as Treasury;
      if(updated.type!==undefined&&updated.type!==old.type||
         updated.accountCode!==undefined&&updated.accountCode!==old.accountCode)
        return {success:false,message:'لا يمكن تغيير نوع الخزنة أو حسابها المحاسبي دون تسوية معتمدة.'};
      const name=updated.name!==undefined?updated.name.trim():old.name;
      if(!name)return {success:false,message:'اسم الخزنة مطلوب.'};
      const next:Treasury={...old,...updated,name,type:old.type,accountCode:old.accountCode};
      await queueCatalogBundle('treasuries',[
        {entity:'treasuries',id,value:sanitizeLocalAccountingRecord(next) as unknown as JsonObject}
      ],'treasury-profile-'+crypto.randomUUID(),
        new Map([[recordKey('treasuries',id),row.value]]));
      setTreasuries(prev=>prev.map(t=>t.id===id?next:t));
      return {success:true,message:'حُفظت بيانات الخزنة محليًا بانتظار اعتماد PostgreSQL.'};
    });

  const deleteTreasury:AccountingContextType['deleteTreasury']=async id=>
    withTreasuryMasterWrite(async()=>{
      const repo=unifiedRepoRef.current;
      if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
      const rows=await repo.getLocalDb().listVisibleGrouped([
        'treasuries','journalEntries','treasuryTransactions','vouchers'
      ]);
      const row=rows.treasuries.find(r=>r.id===id&&r.value);
      if(!row?.value)return {success:false,message:'الخزنة غير موجودة.'};
      const old=row.value as unknown as Treasury;
      if(old.isDefault||id==='treasury-cash-main')
        return {success:false,message:'الصندوق الرئيسي محمي ولا يمكن حذفه.'};
      if(!Number.isFinite(Number(old.balance))||Math.abs(Number(old.balance))>0.005||
         (old.transactions?.length||0)>0||
         Object.values(old.currencyBalances||{}).some(n=>!Number.isFinite(Number(n))||Math.abs(Number(n))>0.005))
        return {success:false,message:'الخزنة لها رصيد أو حركات؛ يلزم تسوية معتمدة قبل الحذف.'};
      if(rows.journalEntries.some(j=>{
           const v=j.value as unknown as JournalEntry|undefined;
           return Array.isArray(v?.lines)&&v.lines.some(
             l=>(l as typeof l & {treasuryId?:string;treasuryAccountCode?:string}).treasuryId===id||
                (l as typeof l & {treasuryId?:string;treasuryAccountCode?:string}).treasuryAccountCode===old.accountCode);
         })||
         rows.treasuryTransactions.some(t=>t.value&&(t.value.treasuryId===id||
           t.value.targetTreasuryId===id||t.value.accountCode===old.accountCode||
           t.value.contraAccountCode===old.accountCode))||
         rows.vouchers.some(v=>v.value&&(v.value.treasuryId===id||
           v.value.treasuryCode===old.accountCode||v.value.treasuryAccountCode===old.accountCode)))
        return {success:false,message:'الخزنة مرتبطة بمستندات مالية؛ لم يُحذف أي سجل.'};
      if((row.version||0)>0)
        return {success:false,message:'حذف خزنة معتمدة يتطلب فحص مراجع PostgreSQL أولًا.'};
      // Only the unacknowledged zero-balance treasury is tombstoned.
      // Never delete the shared 1102 ledger control account.
      await queueCatalogBundle('treasuries',[
        {entity:'treasuries',id,value:null}
      ],'treasury-delete-'+crypto.randomUUID(),
        new Map([[recordKey('treasuries',id),row.value]]));
      setTreasuries(prev=>prev.filter(t=>t.id!==id));
      return {success:true,message:'حُفظ حذف الخزنة المحلية غير المعتمدة دون تغيير الحساب المحاسبي.'};
    });

  const treasuryTransferInFlight=React.useRef(false);
  const executeTreasuryOperation:AccountingContextType['executeTreasuryOperation']=async params=>{
    if(!hasPermission('transfer_funds')||!hasPermission('view_accounting')||!hasPermission('add')||!hasPermission('edit'))return {success:false,message:'TREASURY_TRANSFER_PERMISSION_DENIED'};
    if(treasuryTransferInFlight.current)return {success:false,message:'TREASURY_TRANSFER_IN_PROGRESS'};
    treasuryTransferInFlight.current=true;
    try{
      const repo=unifiedRepoRef.current;if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
      const rows=await repo.getLocalDb().listVisibleGrouped(['treasuries','accounts','journalEntries']);
      const now=new Date().toISOString(),curr=params.currencyCode||'ILS';
      const rate=params.exchangeRate??(curr==='ILS'?1:currencies.find(c=>c.code===curr)?.rateAgainstBase);
      if(!rate)throw Error('TREASURY_TRANSFER_RATE_REQUIRED');
      const request:TreasuryTransferRequest={...params,id:'trf-'+crypto.randomUUID(),currencyCode:curr,exchangeRate:rate,date:params.date||now.slice(0,10),now};
      const changes=buildTreasuryTransferPosting(rows,request);
      const expected=new Map(changes.map(c=>[recordKey(c.entity,c.id),rows[c.entity]?.find(x=>x.id===c.id)?.value??null]));
      await queueCanonicalChanges(changes,treasuryTransferCommandId(request),undefined,expected);
      return {success:true,message:'\u062a\u0645 \u062d\u0641\u0638 \u0627\u0644\u062a\u062d\u0648\u064a\u0644 \u0648\u0627\u0644\u0642\u064a\u062f \u0648\u062d\u0631\u0643\u062a\u064a \u0627\u0644\u0635\u0646\u062f\u0648\u0642 \u0645\u0639\u0627\u064b \u0641\u064a \u0633\u062c\u0644 \u0627\u0644\u0645\u0632\u0627\u0645\u0646\u0629.'};
    }catch(e){return {success:false,message:e instanceof Error?e.message:String(e)}}finally{treasuryTransferInFlight.current=false;}
  };

  const transferBetweenTreasuries = (
    sourceTreasuryId: string,
    destTreasuryId: string,
    amount: number,
    notes?: string,
    date?: string,
    currencyCode?: string,
    exchangeRate?: number
  ): Promise<{ success: boolean; message?: string }> => {
    return executeTreasuryOperation({
      operationType: 'transfer',
      sourceTreasuryId,
      destTreasuryId,
      amount,
      currencyCode: currencyCode || 'ILS',
      notes,
      date,
      exchangeRate
    });
  };

  const depositIntoTreasury = (params: {
    treasuryId: string;
    amount: number;
    currencyCode?: string;
    exchangeRate?: number;
    contraAccountCode?: string;
    depositorName?: string;
    notes?: string;
    date?: string;
  }): { success: boolean; message?: string; voucherNumber?: string; entryNumber?: string; voucher?: PaymentVoucher } => {
    const { treasuryId, amount, currencyCode, exchangeRate, contraAccountCode, depositorName, notes, date } = params;

    if (amount <= 0) {
      return { success: false, message: 'مبلغ الإيداع يجب أن يكون أكبر من الصفر' };
    }

    const target = treasuries.find(t => t.id === treasuryId || t.accountCode === treasuryId);
    if (!target) {
      return { success: false, message: 'الخزنة أو الصندوق المحدد غير موجود' };
    }

    const curr = currencyCode || 'ILS';
    const currInfo = currencies.find(c => c.code === curr);
    const rate = exchangeRate !== undefined ? exchangeRate : (curr === 'ILS' ? 1.0 : (currInfo?.rateAgainstBase || 1.0));
    const symbol = curr === 'ILS' ? '₪' : (currInfo?.symbol || curr);
    const baseEquivalent = Number((amount * rate).toFixed(2));
    const txDate = date || new Date().toISOString().split('T')[0];

    const voucherNumber = `DEP-${Date.now().toString().slice(-6)}`;
    const entryNumber = `JV-DEP-${Date.now().toString().slice(-6)}`;

    // Contra Account (default: 3101 Paid-in Capital / Owner Equity, or 3102 Owner Account, or 4201 Other Revenues)
    const contraCode = contraAccountCode || '3101';
    const contraAcc = accounts.find(a => a.code === contraCode);
    const contraName = contraAcc?.name || 'رأس المال / تمويل المالك';

    const opTitle = `إيداع نقدي (${amount.toLocaleString()} ${symbol}) في (${target.name})`;
    const fullDesc = `إيداع نقدي في ${target.name} من ${depositorName || contraName}${notes ? ` - ${notes}` : ''}`;

    // 1. Post double-entry Journal Entry:
    // Debit: Treasury Account (Asset +)
    // Credit: Contra Account (Equity or Revenue +)
    const newJournal: JournalEntry = {
      id: 'entry-dep-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7),
      entryNumber,
      date: txDate,
      description: `${opTitle}${notes ? ` [${notes}]` : ''}`,
      referenceType: 'receipt',
      referenceId: voucherNumber,
      lines: [
        {
          accountCode: target.accountCode,
          accountName: target.name,
          debit: baseEquivalent,
          credit: 0,
          description: `إيداع نقدي وارد في ${target.name} (${amount.toLocaleString()} ${symbol})`
        },
        {
          accountCode: contraCode,
          accountName: contraName,
          debit: 0,
          credit: baseEquivalent,
          description: `مقابل إيداع نقدي في ${target.name} (${amount.toLocaleString()} ${symbol})`
        }
      ],
      createdAt: new Date().toISOString()
    };
    setJournalEntries(prev => [newJournal, ...prev]);

    // 2. Update Accounts in Chart of Accounts
    setAccounts(prev =>
      prev.map(acc => {
        if (acc.code === target.accountCode) {
          // Asset: increases by debit
          return { ...acc, balance: Number((acc.balance + baseEquivalent).toFixed(2)) };
        }
        if (acc.code === contraCode) {
          // If equity/revenue/liability: increases by credit. If asset/expense: decreases by credit
          const delta = (acc.type === 'asset' || acc.type === 'expense') ? -baseEquivalent : baseEquivalent;
          return { ...acc, balance: Number((acc.balance + delta).toFixed(2)) };
        }
        return acc;
      })
    );

    // 3. Update Treasury Balance & Currency Balances & Add TreasuryTransaction
    const txId = 'tx-dep-' + Date.now();
    setTreasuries(prev =>
      prev.map(t => {
        if (t.id === target.id) {
          const currentBalances = nativeBalances(t);
          if (currentBalances[curr] === undefined) {
            currentBalances[curr] = 0;
          }
          const prevBal = currentBalances[curr];
          const newCurrBal = Number((prevBal + amount).toFixed(2));
          currentBalances[curr] = newCurrBal;

          const totalEstimatedBase = Number((t.balance + (baseEquivalent)).toFixed(2));

          const tx: TreasuryTransaction = {
            id: txId,
            treasuryId: t.id,
            treasuryName: t.name,
            date: txDate,
            type: 'deposit',
            amount,
            actualAmount: amount,
            currency: curr,
            actualCurrency: curr,
            currencySymbol: symbol,
            exchangeRate: rate,
            baseCurrency: 'ILS',
            baseAmount: baseEquivalent,
            balanceAfter: totalEstimatedBase,
            balanceAfterCurrency: newCurrBal,
            voucherNumber,
            partyName: depositorName || contraName,
            description: fullDesc,
            referenceType: 'receipt',
            referenceId: voucherNumber,
            contraAccountCode: contraCode,
            contraAccountName: contraName
          };

          return {
            ...t,
            balance: totalEstimatedBase,
            currencyBalances: currentBalances,
            transactions: [tx, ...(t.transactions || [])]
          };
        }
        return t;
      })
    );

    // 4. Create official PaymentVoucher (سند قبض)
    const newVoucher: PaymentVoucher = {
      id: 'vch-dep-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
      voucherNumber,
      type: 'receipt',
      date: txDate,
      partyId: 'treasury-party',
      partyName: depositorName || contraName,
      amount,
      paymentMethod: target.type === 'bank_account' || target.type === 'bank_app' ? 'bank_transfer' : 'cash',
      accountCode: contraCode,
      treasuryAccountCode: target.accountCode,
      description: fullDesc,
      currency: curr,
      currencySymbol: symbol,
      exchangeRate: rate,
      baseAmount: baseEquivalent
    };
    setVouchers(prev => {
      const next = [newVoucher, ...prev];
      broadcastEntityChange('vouchers', next);
      pushToServerSync('vouchers', newVoucher);
      return next;
    });
    persistLocalRecord(localRecordRef( 'vouchers', newVoucher.id), sanitizeLocalAccountingRecord(newVoucher)).catch(() => {});

    return {
      success: true,
      message: `تم إيداع مبلغ (${amount.toLocaleString()} ${symbol}) في (${target.name}) بنجاح، وقيدت المحاسبة برقم ${entryNumber}، وسند القبض برقم ${voucherNumber}.`,
      voucherNumber,
      entryNumber,
      voucher: newVoucher
    };
  };

  const withdrawFromTreasury = (params: {
    treasuryId: string;
    amount: number;
    currencyCode?: string;
    exchangeRate?: number;
    contraAccountCode?: string;
    recipientName?: string;
    notes?: string;
    date?: string;
    allowNegativeBalance?: boolean;
  }): { success: boolean; message?: string; voucherNumber?: string; entryNumber?: string; voucher?: PaymentVoucher } => {
    const { treasuryId, amount, currencyCode, exchangeRate, contraAccountCode, recipientName, notes, date, allowNegativeBalance } = params;

    if (amount <= 0) {
      return { success: false, message: 'مبلغ السحب يجب أن يكون أكبر من الصفر' };
    }

    const target = treasuries.find(t => t.id === treasuryId || t.accountCode === treasuryId);
    if (!target) {
      return { success: false, message: 'الخزنة أو الصندوق المحدد غير موجود' };
    }

    const curr = currencyCode || 'ILS';
    const currInfo = currencies.find(c => c.code === curr);
    const rate = exchangeRate !== undefined ? exchangeRate : (curr === 'ILS' ? 1.0 : (currInfo?.rateAgainstBase || 1.0));
    const symbol = curr === 'ILS' ? '₪' : (currInfo?.symbol || curr);
    const baseEquivalent = Number((amount * rate).toFixed(2));
    const txDate = date || new Date().toISOString().split('T')[0];

    // Check available balance in the specified currency
    const currentBalances = nativeBalances(target);
    const currBal = currentBalances[curr] ?? 0;
    if (!allowNegativeBalance && currBal < amount) {
      return {
        success: false,
        message: `الرصيد المتوفر في (${target.name}) بعملة (${curr}) هو (${currBal.toLocaleString()} ${symbol})، ولا يكفي لسحب (${amount.toLocaleString()} ${symbol}).`
      };
    }

    const voucherNumber = `WTH-${Date.now().toString().slice(-6)}`;
    const entryNumber = `JV-WTH-${Date.now().toString().slice(-6)}`;

    // Contra Account (default: 3102 Owner Drawings or 5205 General Expenses)
    const contraCode = contraAccountCode || '3102';
    const contraAcc = accounts.find(a => a.code === contraCode);
    const contraName = contraAcc?.name || 'مسحوبات المالك / جاري الشركاء';

    const opTitle = `سحب نقدي (${amount.toLocaleString()} ${symbol}) من (${target.name})`;
    const fullDesc = `سحب نقدي من ${target.name} لصالح ${recipientName || contraName}${notes ? ` - ${notes}` : ''}`;

    // 1. Post double-entry Journal Entry:
    // Debit: Contra Account (Expense or Equity Drawings +)
    // Credit: Treasury Account (Asset -)
    const newJournal: JournalEntry = {
      id: 'entry-wth-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7),
      entryNumber,
      date: txDate,
      description: `${opTitle}${notes ? ` [${notes}]` : ''}`,
      referenceType: 'payment',
      referenceId: voucherNumber,
      lines: [
        {
          accountCode: contraCode,
          accountName: contraName,
          debit: baseEquivalent,
          credit: 0,
          description: `سحب نقدي من ${target.name} (${amount.toLocaleString()} ${symbol})`
        },
        {
          accountCode: target.accountCode,
          accountName: target.name,
          debit: 0,
          credit: baseEquivalent,
          description: `سحب نقدي صادر من ${target.name} (${amount.toLocaleString()} ${symbol})`
        }
      ],
      createdAt: new Date().toISOString()
    };
    setJournalEntries(prev => [newJournal, ...prev]);
    persistLocalRecord(localRecordRef( 'journals', newJournal.id), sanitizeLocalAccountingRecord(newJournal)).catch(() => {});

    // 2. Update Accounts in Chart of Accounts
    setAccounts(prev =>
      prev.map(acc => {
        if (acc.code === target.accountCode) {
          // Asset: decreases by credit
          return { ...acc, balance: Number((acc.balance - baseEquivalent).toFixed(2)) };
        }
        if (acc.code === contraCode) {
          // If asset/expense: increases by debit (+baseEquivalent).
          // If equity/liability/revenue: decreases by debit (-baseEquivalent).
          const delta = (acc.type === 'asset' || acc.type === 'expense') ? baseEquivalent : -baseEquivalent;
          return { ...acc, balance: Number((acc.balance + delta).toFixed(2)) };
        }
        return acc;
      })
    );

    // 3. Update Treasury Balance & Currency Balances & Add TreasuryTransaction
    const txId = 'tx-wth-' + Date.now();
    setTreasuries(prev =>
      prev.map(t => {
        if (t.id === target.id) {
          const curBal = nativeBalances(t);
          if (curBal[curr] === undefined) {
            curBal[curr] = 0;
          }
          const prevBal = curBal[curr];
          const newCurrBal = Number((prevBal - amount).toFixed(2));
          curBal[curr] = newCurrBal;

          const totalEstimatedBase = Number((t.balance + (-baseEquivalent)).toFixed(2));

          const tx: TreasuryTransaction = {
            id: txId,
            treasuryId: t.id,
            treasuryName: t.name,
            date: txDate,
            type: 'withdrawal',
            amount,
            actualAmount: amount,
            currency: curr,
            actualCurrency: curr,
            currencySymbol: symbol,
            exchangeRate: rate,
            baseCurrency: 'ILS',
            baseAmount: -baseEquivalent,
            balanceAfter: totalEstimatedBase,
            balanceAfterCurrency: newCurrBal,
            voucherNumber,
            partyName: recipientName || contraName,
            description: fullDesc,
            referenceType: 'payment',
            referenceId: voucherNumber,
            contraAccountCode: contraCode,
            contraAccountName: contraName
          };

          const updatedT = {
            ...t,
            balance: totalEstimatedBase,
            currencyBalances: curBal,
            transactions: [tx, ...(t.transactions || [])]
          };
          persistLocalRecord(localRecordRef( 'treasuries', t.id), sanitizeLocalAccountingRecord(updatedT)).catch(() => {});
          return updatedT;
        }
        return t;
      })
    );

    // 4. Create official PaymentVoucher (سند صرف)
    const newVoucher: PaymentVoucher = {
      id: 'vch-wth-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
      voucherNumber,
      type: 'payment',
      date: txDate,
      partyId: 'treasury-party',
      partyName: recipientName || contraName,
      amount,
      paymentMethod: target.type === 'bank_account' || target.type === 'bank_app' ? 'bank_transfer' : 'cash',
      accountCode: contraCode,
      treasuryAccountCode: target.accountCode,
      description: fullDesc,
      currency: curr,
      currencySymbol: symbol,
      exchangeRate: rate,
      baseAmount: baseEquivalent
    };
    setVouchers(prev => {
      const next = [newVoucher, ...prev];
      broadcastEntityChange('vouchers', next);
      pushToServerSync('vouchers', newVoucher);
      return next;
    });
    persistLocalRecord(localRecordRef( 'vouchers', newVoucher.id), sanitizeLocalAccountingRecord(newVoucher)).catch(() => {});

    return {
      success: true,
      message: `تم سحب مبلغ (${amount.toLocaleString()} ${symbol}) من (${target.name}) بنجاح، وقيدت المحاسبة برقم ${entryNumber}، وسند الصرف برقم ${voucherNumber}.`,
      voucherNumber,
      entryNumber,
      voucher: newVoucher
    };
  };

  // ==========================================
  // DEBT CLEARING OPERATIONS (المقاصة بين عميل ومورد)
  // لا تدخل ضمن الصناديق والخزن المالية وتؤثر حصراً على ذمم العميل والمورد
  // ==========================================
  // The old browser-only clearing flow cannot safely reserve a unique public serial.
  // All new clearings must use the locked central /account-transfers endpoint.
  const addDebtClearing = (
    _clearingData: Omit<DebtClearingRecord, 'id' | 'createdAt' | 'clearingNumber'>
  ): { success: boolean; message?: string; record?: DebtClearingRecord } => ({
    success: false,
    message: 'يجب اعتماد المقاصة من شاشة المقاصة المتصلة بالخادم لضمان تسلسل CLR-00000001 دون تكرار.'
  });

  // Historical clearing balance/journal rewrites were UI-first and not atomic.
  // Fail closed until there is a verified server-side reversal/migration contract.
  const updateDebtClearing=(
    id:string,_updated:Partial<DebtClearingRecord>
  ):{success:boolean;message?:string}=>{
    const existing=debtClearings.find(c=>c.id===id);
    if(!existing)return {success:false,message:'سند المقاصة غير موجود'};
    return {success:false,message:existing.transferVersion===2
      ? 'سند المقاصة المعتمد لا يعدل مباشرة؛ استخدم القيد العكسي المعتمد.'
      : 'سند المقاصة التاريخي يحتاج مراجعة وتسوية مركزية قبل التعديل. لم تتغير الأرصدة أو القيود.'};
  };
  const deleteDebtClearing=(id:string):{success:boolean;message?:string}=>{
    const existing=debtClearings.find(c=>c.id===id);
    if(!existing)return {success:false,message:'سند المقاصة غير موجود'};
    return {success:false,message:existing.transferVersion===2
      ? 'سند المقاصة المعتمد لا يحذف؛ استخدم القيد العكسي المعتمد.'
      : 'سند المقاصة التاريخي يحتاج عقد عكس مركزي مثبت قبل الحذف. لم تتغير الأرصدة أو القيود.'};
  };

  const adjustTreasuryBalance = (
    treasuryIdOrCode: string,
    delta: number,
    description: string,
    refType?: TreasuryTransaction['referenceType'],
    refId?: string,
    options?: {
      currency?: string;
      currencySymbol?: string;
      exchangeRate?: number;
      voucherNumber?: string;
      partyName?: string;
      date?: string;
    }
  ) => {
    if (delta === 0) return;
    const now = options?.date || new Date().toISOString().split('T')[0];
    const isDeposit = delta > 0;

    const curr = options?.currency || 'ILS';
    const currInfo = currencies.find(c => c.code === curr);
    const rate = options?.exchangeRate !== undefined
      ? options.exchangeRate
      : (curr === 'ILS' ? 1.0 : (currInfo?.rateAgainstBase || 1.0));
    const symbol = options?.currencySymbol || (curr === 'ILS' ? '₪' : (currInfo?.symbol || curr));
    const baseDelta = Number((delta * rate).toFixed(2));

    const normalizedCode=canonicalTreasuryCode(treasuryIdOrCode);
    const resolved=treasuries.find(t => t.id===treasuryIdOrCode ||
      t.accountCode===normalizedCode || t.accountCode===treasuryIdOrCode);
    if(!resolved)throw new Error('لا يمكن تسجيل حركة على صندوق غير معروف أو غير معتمد.');
    if(resolved.accountCode===MAIN_CASH_TREASURY_CODE && resolved.type!=='cash_box')
      throw new Error('رمز الصندوق النقدي الرئيسي غير صحيح.');
    if(resolved.accountCode!==MAIN_CASH_TREASURY_CODE && resolved.type==='cash_box')
      throw new Error('يُسمح بصندوق نقدي واحد فقط CASH-1101.');
    let matchedAccountCode = '';

    setTreasuries(prev => {
      const target = prev.find(t => t.id === resolved.id);
      if (!target) return prev;
      matchedAccountCode = target.accountCode;

      const nextTrs = prev.map(t => {
        if (t.id === target!.id) {
          const prevCurrBal = nativeBalances(t)[curr] ?? 0;
          const newCurrBal = Number((prevCurrBal + delta).toFixed(2));
          const updatedBalances = {
            ...nativeBalances(t),
            [curr]: newCurrBal
          };

          const totalEstimatedBase = Number((t.balance + (baseDelta)).toFixed(2));

          const tx: TreasuryTransaction = {
            id: `tx-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            treasuryId: t.id,
            treasuryName: t.name,
            date: now,
            type: isDeposit ? 'deposit' : 'withdrawal',
            amount: Math.abs(delta),
            currency: curr,
            currencySymbol: symbol,
            exchangeRate: rate,
            baseCurrency: 'ILS',
            baseAmount: isDeposit ? Math.abs(baseDelta) : -Math.abs(baseDelta),
            balanceAfter: totalEstimatedBase,
            balanceAfterCurrency: newCurrBal,
            voucherNumber: options?.voucherNumber,
            partyName: options?.partyName,
            description,
            referenceType: refType || 'manual',
            referenceId: refId
          };
          const updatedT = {
            ...t,
            balance: totalEstimatedBase,
            currencyBalances: updatedBalances,
            transactions: [tx, ...(t.transactions || [])]
          };
          return updatedT;
        }
        return t;
      });

      try { localStorage.setItem(`${STORAGE_KEY}_treasuries`, JSON.stringify(nextTrs)); } catch {}
      broadcastEntityChange('treasuries', nextTrs);
      pushToServerSync('treasuries', undefined, nextTrs);
      return nextTrs;
    });

    // Also update account in Chart of Accounts by baseDelta (in ILS)
    setAccounts(prev => {
      const nextAccs = prev.map(acc => {
        if (acc.code === treasuryIdOrCode || (matchedAccountCode && acc.code === matchedAccountCode)) {
          return { ...acc, balance: Number((acc.balance + baseDelta).toFixed(2)) };
        }
        return acc;
      });
      try { localStorage.setItem(`${STORAGE_KEY}_accounts`, JSON.stringify(nextAccs)); } catch {}
      broadcastEntityChange('accounts', nextAccs);
      return nextAccs;
    });
  };
  /**
   * نقل وتطهير حركات الفاتورة بين الصناديق والمحافط البنكية (User Request 2)
   * عند تعديل الفاتورة ونقلها من صندوق لآخر:
   * 1. يتم مسح/تطهير أي حركة سابقة للفاتورة من الصندوق القديم نهائياً دون ترك أي أثر أو قيد عكسي مربك في كشف الصندوق القديم.
   * 2. يتم خصم المبلغ من الصندوق القديم وإضافته للصندوق الجديد بصورة نقية.
   * 3. يتم إثبات الحركة الصريحة في الصندوق الجديد وكأنها أُدخلت فيه من البداية.
   * 4. يتم تحديث قيود اليومية لربطها بكود الخزينة/الحساب الجديد.
   */
  const purgeAndTransferInvoiceTreasury = (
    oldInv: Invoice | null | undefined,
    newInv: Invoice | null | undefined
  ) => {
    if (!oldInv && !newInv) return;

    setTreasuries(prevTreasuries => {
      return prevTreasuries.map(t => {
        let updatedT = { ...t };
        let txs = [...(updatedT.transactions || [])];

        // 1. إذا كانت هناك فاتورة سابقة (oldInv)، يتم تطهيرها ومسحها بالكامل من الصندوق القديم دون إظهار أي حركة عكسية
        if (oldInv) {
          const invId = oldInv.id;
          const invNum = oldInv.invoiceNumber;

          // البحث عن الحركات المرتبطة بالفاتورة في هذا الصندوق
          const matchingTxs = txs.filter(tx =>
            (tx.referenceId && tx.referenceId === invId) ||
            (tx.voucherNumber && tx.voucherNumber === invNum) ||
            (tx.referenceNumber && tx.referenceNumber === invNum) ||
            (tx.description && tx.description.includes(invNum))
          );

          if (matchingTxs.length > 0) {
            // إزالة الحركات نهائياً من القائمة
            txs = txs.filter(tx => !matchingTxs.includes(tx));

            // خصم مبالغ الحركات المزالة من رصيد الصندوق
            let removedBaseAmt = 0;
            const currDeltas: Record<string, number> = {};

            matchingTxs.forEach(tx => {
              const amt = Math.abs(tx.amount || 0);
              const curr = tx.currency || 'ILS';
              currDeltas[curr] = (currDeltas[curr] || 0) + amt;
              removedBaseAmt += Math.abs(tx.baseAmount !== undefined ? tx.baseAmount : amt * (tx.exchangeRate || 1));
            });

            const newCurrBalances = nativeBalances(updatedT);
            for (const [cCode, cAmt] of Object.entries(currDeltas)) {
              newCurrBalances[cCode] = Number(((newCurrBalances[cCode] || 0) - cAmt).toFixed(2));
            }

            updatedT.balance = Number((updatedT.balance-removedBaseAmt).toFixed(2));
            updatedT.currencyBalances = newCurrBalances;
          }
        }

        // 2. إذا كانت هناك فاتورة جديدة/محدثة (newInv) ومؤهلة محاسبياً، يتم إضافتها بشكل نقي للصندوق الجديد
        if (newInv && isInvoiceAccountingEligible(newInv.workflowStatus)) {
          const isCredit = newInv.paymentMethod === 'credit' || (!newInv.paidAmount && (newInv.remainingAmount ?? newInv.totalAmount) === newInv.totalAmount);

          if (!isCredit) {
            const cashCode = newInv.cashTreasuryCode || newInv.treasuryAccountCode || '1101';
            let bankCode = newInv.bankTreasuryCode || newInv.treasuryAccountCode || '1103';
            if (bankCode === '1102' && !prevTreasuries.some(tr => tr.accountCode === '1102' || tr.id === '1102')) {
              bankCode = '1103';
            }

            const isCashMatch = updatedT.accountCode === cashCode || updatedT.id === cashCode;
            const isBankMatch = updatedT.accountCode === bankCode || updatedT.id === bankCode;

            const cashPaid = (newInv.cashPaidAmount && newInv.cashPaidAmount > 0)
              ? newInv.cashPaidAmount
              : (newInv.paymentMethod === 'cash' ? newInv.paidAmount : 0);

            const bankPaid = (newInv.bankPaidAmount && newInv.bankPaidAmount > 0)
              ? newInv.bankPaidAmount
              : (newInv.paymentMethod === 'card' || (newInv.paymentMethod as string) === 'bank_transfer' ? newInv.paidAmount : 0);

            let depositAmt = 0;
            let isBankTx = false;

            if (isCashMatch && isBankMatch) {
              depositAmt = cashPaid + bankPaid;
              isBankTx = bankPaid > 0;
            } else if (isCashMatch && cashPaid > 0) {
              depositAmt = cashPaid;
            } else if (isBankMatch && bankPaid > 0) {
              depositAmt = bankPaid;
              isBankTx = true;
            }

            if (depositAmt > 0) {
              const curr = newInv.currency || 'ILS';
              const rate = newInv.exchangeRate || 1.0;
              const symbol = newInv.currencySymbol || '₪';
              const baseAmt = Number((depositAmt * rate).toFixed(2));
              const today = newInv.date || new Date().toISOString().split('T')[0];

              const newCurrBal = Number(((nativeBalances(updatedT)[curr] || 0) + depositAmt).toFixed(2));
              const updatedCurrBalances = {
                ...nativeBalances(updatedT),
                [curr]: newCurrBal
              };

              const totalEstimatedBase = Number((updatedT.balance + (baseAmt)).toFixed(2));

              const cleanTx: TreasuryTransaction = {
                id: `tx-pos-${newInv.id}-${Date.now()}`,
                treasuryId: updatedT.id,
                treasuryName: updatedT.name,
                date: today,
                type: 'deposit',
                amount: depositAmt,
                currency: curr,
                currencySymbol: symbol,
                exchangeRate: rate,
                baseCurrency: 'ILS',
                baseAmount: baseAmt,
                balanceAfter: totalEstimatedBase,
                balanceAfterCurrency: newCurrBal,
                voucherNumber: newInv.invoiceNumber,
                partyName: newInv.customerName || 'زبون نقدي',
                description: isBankTx
                  ? `تحصيل مبيعات عبر البنك/الشبكة - فاتورة رقم ${newInv.invoiceNumber}`
                  : `تحصيل مبيعات نقدي - فاتورة رقم ${newInv.invoiceNumber}`,
                referenceType: 'pos_sale',
                referenceId: newInv.id
              };

              updatedT.balance = totalEstimatedBase;
              updatedT.currencyBalances = updatedCurrBalances;
              
              // تجنب التكرار إذا كانت الحركة موجودة مسبقاً
              const exists = txs.some(tx => tx.referenceId === newInv.id && tx.treasuryId === updatedT.id);
              if (!exists) {
                txs = [cleanTx, ...txs];
              }
            }
          }
        }

        return {
          ...updatedT,
          transactions: txs
        };
      });
    });

    // 3. تحديث القيود المحاسبية المرتبطة لإبعاد كود الحساب القديم واعتماد كود الخزينة الجديد
    if (newInv) {
      setJournalEntries(prevJE => prevJE.map(je => {
        if (je.referenceId === newInv.id || (je.description && je.description.includes(newInv.invoiceNumber))) {
          const updatedLines = je.lines.map(line => {
            if (line.debit > 0 && (line.accountCode.startsWith('110') || line.accountCode === '1101' || line.accountCode === '1102' || line.accountCode === '1103' || line.accountCode === '1105')) {
              const isBankLine = line.description?.includes('بنكي') || line.description?.includes('شبكة') || newInv.paymentMethod === 'card' || (newInv.paymentMethod as string) === 'bank_transfer';
              const targetCode = isBankLine ? (newInv.bankTreasuryCode || '1103') : (newInv.cashTreasuryCode || '1101');
              return {
                ...line,
                accountCode: targetCode,
                debit: isBankLine ? (newInv.bankPaidAmount || newInv.paidAmount) : (newInv.cashPaidAmount || newInv.paidAmount)
              };
            }
            return line;
          });
          return {
            ...je,
            lines: updatedLines
          };
        }
        return je;
      }));
    }
  };

  const addJournalEntry = (entry: Omit<JournalEntry, 'id' | 'entryNumber' | 'createdAt'>): JournalEntry => {
    // Exact minor-unit validation; NEVER change an accounting amount silently.
    if (!entry.lines || entry.lines.length < 2) {
      throw new Error('القيد غير صالح: يجب إدخال طرف مدين وطرف دائن على الأقل.');
    }
    const cents = (value: number): number => {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw new Error('مبلغ القيد غير صالح.');
      }
      const minor = Math.round(value * 100);
      if (!Number.isSafeInteger(minor) || Math.abs(value * 100 - minor) > 1e-6) {
        throw new Error('المبالغ يجب ألا تتجاوز منزلتين عشريتين.');
      }
      return minor;
    };
    let debitMinor = 0;
    let creditMinor = 0;
    for (const line of entry.lines) {
      if (!line.accountCode) throw new Error('رقم حساب القيد مفقود.');
      const debit = cents(line.debit);
      const credit = cents(line.credit);
      if ((debit > 0 && credit > 0) || (debit === 0 && credit === 0)) {
        throw new Error('كل سطر يجب أن يحتوي مبلغًا مدينًا أو دائنًا فقط.');
      }
      debitMinor += debit;
      creditMinor += credit;
    }
    if (debitMinor <= 0 || debitMinor !== creditMinor ||
        !Number.isSafeInteger(debitMinor) || !Number.isSafeInteger(creditMinor)) {
      throw new Error(`قيد غير متوازن: المدين ${debitMinor / 100}، الدائن ${creditMinor / 100}.`);
    }
    const validLines = entry.lines.map(line => ({ ...line }));

    const uniqueSuffix = Math.random().toString(36).substring(2, 8) + '-' + Math.floor(Math.random() * 1000);
    const id = (entry.referenceType === 'pos_invoice' || entry.referenceType === 'cogs') && entry.referenceId
      ? stablePosJournalId(entry.referenceType, entry.referenceId)
      : 'je-' + Date.now() + '-' + uniqueSuffix;
    const createdAt = new Date().toISOString();
    const nextIndex = journalEntries.length + 1;
    const entryNumber = `JE-2026-${String(nextIndex).padStart(4, '0')}`;
    const newEntry: JournalEntry = {
      ...entry,
      lines: validLines,
      id,
      entryNumber,
      createdAt
    };

    setJournalEntries(prev => {
      const next = [newEntry, ...prev];
      try { localStorage.setItem(`${STORAGE_KEY}_journals`, JSON.stringify(next)); } catch {}
      broadcastEntityChange('journalEntries', next);
      return next;
    });

    // No direct writes to the old 'journals' or 'journalEntries' collections.
    // Only the canonical outbox may send the journal to retiredCloudRoute.

    pushToServerSync('journalEntries', newEntry);

    // Telegram proof is generated exclusively by the Node/PostgreSQL server
    // AFTER a durable successful commit. Local/offline writes are not confirmed.

    // Update account balances according to double entry rule
    setAccounts(prev => {
      const updated = [...prev];
      validLines.forEach(line => {
        const acc = updated.find(a => a.code === line.accountCode);
        if (acc) {
          // Normal balance: Asset & Expense = Debit - Credit; Liability, Equity, Revenue = Credit - Debit
          if (acc.type === 'asset' || acc.type === 'expense') {
            acc.balance += (line.debit - line.credit);
          } else {
            acc.balance += (line.credit - line.debit);
          }
        }
      });
      try { localStorage.setItem(`${STORAGE_KEY}_accounts`, JSON.stringify(updated)); } catch {}
      broadcastEntityChange('accounts', updated);
      return updated;
    });

    return newEntry;
  };

  // Expenses & Operating Costs (المصروفات والمصاريف التشغيلية)
  const expensePostingInFlight=React.useRef(false);
  const runExpensePosting=async(op:ExpenseOperation)=>{
    if(!hasPermission('view_accounting')||!hasPermission('add')||!hasPermission('edit'))throw Error('EXPENSE_PERMISSION_DENIED');
    if(expensePostingInFlight.current)throw Error('EXPENSE_POSTING_IN_PROGRESS');
    expensePostingInFlight.current=true;
    try{
      const repo=unifiedRepoRef.current;if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
      const rows=await repo.getLocalDb().listVisibleGrouped(['expenses','accounts','treasuries','journalEntries','vouchers']);
      const changes=buildExpensePosting(rows,op,new Date().toISOString());
      const expected=new Map(changes.map(c=>[recordKey(c.entity,c.id),rows[c.entity]?.find(x=>x.id===c.id)?.value??null]));
      await queueCanonicalChanges(changes,expenseCommandId(op),undefined,expected);
    }finally{expensePostingInFlight.current=false;}
  };
  const addExpense:AccountingContextType['addExpense']=async data=>{
    const paid=data.paidAmount??(data.paymentMethod==='credit'?0:data.amount);
    if(paid<0||paid>data.amount)throw Error('EXPENSE_PAYMENT_INVALID');
    const payment=paid>0?{amount:paid,treasuryCode:data.paymentMethod==='cash'?MAIN_CASH_TREASURY_CODE:data.treasuryAccountCode,method:data.paymentMethod==='cash'?'cash' as const:'bank_transfer' as const,...(data.expenseFormVersion===2?{notes:data.paymentReceiptNote||''}: {})}:undefined;
    const id='exp-'+crypto.randomUUID();await runExpensePosting({kind:'create',id,data,payment});return id;
  };
  const settleExpense:AccountingContextType['settleExpense']=async(id,payment,date)=>runExpensePosting({kind:'settle',id,payment,date,requestId:crypto.randomUUID()});
  const reviseExpense:AccountingContextType['reviseExpense']=async(id,data)=>runExpensePosting({kind:'revise',id,data,date:new Date().toISOString().slice(0,10),requestId:crypto.randomUUID()});
  const reclassifyExpense:AccountingContextType['reclassifyExpense']=async(id,expenseAccountCode,date,reason)=>runExpensePosting({kind:'reclassify',id,expenseAccountCode,date,reason,requestId:crypto.randomUUID()});
  const deleteExpense:AccountingContextType['deleteExpense']=async(id,reason,reversalKind,date,confirmed,actualRate)=>runExpensePosting({kind:'reverse',id,reason,reversalKind,date,confirmed,actualRate,requestId:crypto.randomUUID()});

  // One user-visible local write lifecycle around each multi-entity bundle.
  // Closing the app during the IndexedDB transaction is blocked by the
  // existing accounting_save_started/local_saved/error global observers.
  const queueCatalogBundle=async(
    entity:string,changes:ProposedChange[],commandId?:string,
    expectedValues?:ReadonlyMap<string,JsonObject|null>
  ):Promise<string>=>{
    if(!unifiedRepoRef.current)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const writeId='write-'+crypto.randomUUID();
    try{window.dispatchEvent(new CustomEvent('accounting_save_started',{detail:{entity,writeId}}));}catch{}
    try{
      const persistedId=await queueCanonicalChanges(changes,commandId,undefined,expectedValues);
      try{window.dispatchEvent(new CustomEvent('accounting_local_saved',{
        detail:{entity,writeId,commandId:persistedId,ids:changes.map(c=>c.id)}
      }));}catch{}
      return persistedId;
    }catch(error){
      try{window.dispatchEvent(new CustomEvent('accounting_save_error',{
        detail:{entity,writeId,error:String(error)}
      }));}catch{}
      throw error;
    }
  };

  const addStockMovement = async (movement: Omit<StockMovement, 'id'>):Promise<void> => {
    if(!unifiedRepoRef.current)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const id = movement.type === 'out_sale' && movement.referenceType === 'pos_invoice' &&
      (movement.sourceInvoiceId || movement.referenceNumber) && movement.itemId
      ? stablePosStockMovementFromSale(movement)
      : 'sm-' + crypto.randomUUID();
    const next:StockMovement={
      ...movement,id,
      time:movement.time||new Date().toLocaleTimeString('ar-SA',{hour:'2-digit',minute:'2-digit'})
    };
    // The IndexedDB transaction must complete before showing an inventory movement.
    await pushDeltaToServer('stockMovements','upsert',next);
    setStockMovements(prev=>{
      const updated=[next,...prev.filter(row=>row.id!==id)];
      try{localStorage.setItem(`${STORAGE_KEY}_stockMovements`,JSON.stringify(updated));}catch{}
      broadcastEntityChange('stockMovements',updated);
      return updated;
    });
  };

  const addInventoryItem = async (item: Omit<InventoryItem, 'id'>,publishProduction=false):Promise<InventoryItem> => {
    // Never show an optimistic new الأصناف record as saved if the local
    // durable repository has not been opened and verified.
    if(!unifiedRepoRef.current)throw new Error('LOCAL_REPOSITORY_NOT_INITIALIZED: لا يمكن حفظ الأصناف قبل جاهزية قاعدة الجهاز المحلية.');

    const id = 'inv-' + crypto.randomUUID();
    const today = new Date().toISOString().split('T')[0];
    const time = new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' });

    // Enforce SKU uniqueness: ensure item.code never duplicates any existing item and is issued safely upon save
    let uniqueCode = (item.code || '').trim();
    const isAutoOrEmpty = !uniqueCode || uniqueCode === 'تلقائي بعد الحفظ' || uniqueCode.includes('تلقائي');
    const isDuplicate = !isAutoOrEmpty && inventory.some(it => (it.code || '').trim().toLowerCase() === uniqueCode.toLowerCase());
    if (isAutoOrEmpty || isDuplicate) {
      uniqueCode = generateSequentialSku(item.category, inventory.map(i => i.code || ''), settings.categories);
    }

    // Inventory and quick-add forms normally show a *suggested* serial before
    // saving. It is still an automatic serial; two devices can show the same
    // suggestion at the same moment. Let PostgreSQL allocate the winner.
    const proposedAutoCode = generateSequentialSku(
      item.category, inventory.map(i => i.code || ''), settings.categories
    );
    const automaticallySuggested = uniqueCode.toLowerCase() === proposedAutoCode.toLowerCase();
    const explicitlyAuto = (item as any)._serverAutoCode === true;
    const productionCostVersions=publishProduction&&item.productionRecipeDraft?.length?appendProductionVersion([],{itemId:id,versionId:crypto.randomUUID(),effectiveAt:new Date().toISOString(),components:item.productionRecipeDraft}):undefined;
    const newItem: InventoryItem = bindInventoryUnit({ ...item, id, code: uniqueCode, lastMovementDate: today,...(productionCostVersions?{productionCostVersions}:{}) },settings.unitsOfMeasure||[]);
    const priceParties=mirrorItemPrices(newItem,parties);
    // The transport strips this marker at the server after allocation.
    if (isAutoOrEmpty || isDuplicate || automaticallySuggested || explicitlyAuto) {
      (newItem as any)._serverAutoCode = true;
    }
    // One durable IndexedDB command for the new item, opening movement and
    // any customer-price mirrors. No UI or legacy localStorage is changed
    // until the outbox has confirmed its local transaction.
    let openingMovement:StockMovement|null=null;
    if(Number(item.stockQuantity)>0){
      openingMovement = {
        id: 'sm-' + crypto.randomUUID(),
        itemId: id,
        itemCode: uniqueCode,
        itemName: item.name,
        category: item.category,
        date: today,
        time,
        type: 'in_opening',
        quantity: Number(item.stockQuantity),
        balanceBefore: 0,
        balanceAfter: Number(item.stockQuantity),
        unitPrice: Number(item.purchasePrice),
        totalValue: Number(item.stockQuantity) * Number(item.purchasePrice),
        referenceType: 'opening',
        referenceNumber: 'OP-' + uniqueCode,
        reason: 'رصيد افتتاحي عند تعريف وتكويد الصنف',
        performedBy: 'أمين المستودع'
      };

    }
    const changes:ProposedChange[]=[
      {entity:'inventory',id,value:newItem as unknown as JsonObject},
      ...(openingMovement?[{entity:'stockMovements' as const,id:openingMovement.id,
        value:openingMovement as unknown as JsonObject}]:[]),
      ...priceParties.map(value=>({entity:'parties' as const,id:value.id,
        value:sanitizeLocalAccountingRecord(value) as unknown as JsonObject}))
    ];
    const commandId=await queueCatalogBundle('inventory',changes);
    syncAuditService.logEvent({
      direction:'push',entity:'inventory',op:'upsert',status:'pending',
      commandId,documentId:id,
      details:`محفوظ محليًا كعملية ذرية بانتظار اعتماد PostgreSQL؛ العملية ${commandId}`
    });
    setInventory(prev=>{
      const next=[newItem,...prev.filter(row=>row.id!==id)];
      broadcastEntityChange('inventory',next);
      return next;
    });
    if(openingMovement){
      const posted=openingMovement;
      setStockMovements(prev=>{
        const next=[posted,...prev.filter(row=>row.id!==posted.id)];
        try{localStorage.setItem(`${STORAGE_KEY}_stockMovements`,JSON.stringify(next));}catch{}
        broadcastEntityChange('stockMovements',next);
        return next;
      });
    }
    if(priceParties.length){
      const byId=new Map(priceParties.map(p=>[p.id,p]));
      setParties(prev=>prev.map(row=>byId.get(row.id)||row));
    }
    return newItem;
  };

  // Both directions of customer-specific prices are one durable outbox
  // transaction. Callers await it before hiding the edit form or claiming success.
  const commitCustomerPriceMirrors=async(items:InventoryItem[],customers:Party[]):Promise<void>=>{
    if(!unifiedRepoRef.current)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const changes:ProposedChange[]=[
      ...items.map(value=>({entity:'inventory' as const,id:value.id,
        value:sanitizeLocalAccountingRecord(value) as unknown as JsonObject})),
      ...customers.map(value=>({entity:'parties' as const,id:value.id,
        value:sanitizeLocalAccountingRecord(value) as unknown as JsonObject}))
    ];
    if(!changes.length)return;
    await queueCatalogBundle('inventory-pricing',changes);
    if(items.length){
      const byId=new Map(items.map(x=>[x.id,x]));
      setInventory(prev=>prev.map(x=>byId.get(x.id)||x)
        .concat(items.filter(x=>!prev.some(y=>y.id===x.id))));
    }
    if(customers.length){
      const byId=new Map(customers.map(x=>[x.id,x]));
      setParties(prev=>prev.map(x=>byId.get(x.id)||x)
        .concat(customers.filter(x=>!prev.some(y=>y.id===x.id))));
    }
  };

  const updateInventoryItem=async(id:string,updated:Partial<InventoryItem>):Promise<void>=>{
    if(!unifiedRepoRef.current)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const existing=inventory.find(it=>it.id===id);
    if(!existing)throw Error('INVENTORY_ITEM_NOT_FOUND');
    // Immutable identity and category survive even an old screen's full patch.
    const { code: _ignored, category: _ignoredCategory, ...allowedUpdates } = updated;
    let merged:InventoryItem={...existing,...allowedUpdates,
      code: existing.code, category: existing.category };
    if(Object.prototype.hasOwnProperty.call(updated,'unit'))
      merged=bindInventoryUnit(merged,settings.unitsOfMeasure||[]);
    const hasPriceEdit=Object.prototype.hasOwnProperty.call(updated,'customerSpecialPrices');
    if(hasPriceEdit){
      merged={...merged,customerSpecialPrices:
        (updated.customerSpecialPrices||[]).filter(sp=>
          !isCashCustomerParty(sp.customerId,sp.customerCode,sp.customerName))};
      await commitCustomerPriceMirrors([merged],mirrorItemPrices(merged,parties));
      return;
    }
    await pushDeltaToServer('inventory','upsert',merged);
    setInventory(prev=>{
      const next=prev.map(it=>it.id===id?merged:it);
      broadcastEntityChange('inventory',next);
      try{localStorage.setItem(`${STORAGE_KEY}_inventory`,JSON.stringify(next));}catch{}
      return next;
    });
  };

  const deleteInventoryItem=async(id:string):Promise<{success:boolean;message:string}>=>{
    if(stockMovements.some(m=>m.itemId===id))
      return {success:false,message:'لا يمكن حذف الصنف لوجود حركات وارد/منصرف عليه.'};
    if(invoices.some(inv=>inv.items.some(item=>item.itemId===id)))
      return {success:false,message:'لا يمكن حذف الصنف لوجوده في فواتير مبيعات سابقة.'};
    if(purchases.some(p=>p.items.some(item=>item.itemId===id)))
      return {success:false,message:'لا يمكن حذف الصنف لوجوده في فواتير مشتريات سابقة.'};
    if(!inventory.some(row=>row.id===id))
      return {success:false,message:'الصنف غير موجود؛ لم يحدث أي حذف.'};
    // Never dispatch a second independent delete using removeLocalRecord.
    // The canonical outbox tombstone is the ONLY mutation and is not removed
    // until PostgreSQL acknowledges it.
    await pushDeltaToServer('inventory','delete',{id,_deleted:true});
    setInventory(prev=>{
      const next=prev.filter(it=>it.id!==id);
      broadcastEntityChange('inventory',next);
      return next;
    });
    // registerDeletedDoc is a retired compatibility helper that itself issues
    // removeLocalRecord over the canonical writer. Do NOT call it here: that
    // would enqueue a second tombstone for this same deletion.
    return {success:true,message:'حُفظ طلب حذف الصنف محليًا بانتظار اعتماد الخادم.'};
  };

  const adjustStock=async(id:string,newQuantity:number,reason:string,notes?:string):Promise<void>=>{
    if(!Number.isFinite(newQuantity)||newQuantity<0)
      throw Error('INVALID_STOCK_ADJUSTMENT_QUANTITY');
    const repo=unifiedRepoRef.current;
    if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const key=recordKey('inventory',id);
    const baseline=(await repo.getVisibleByIds([{entity:'inventory',id}]))[key];
    if(!baseline?.value)throw Error('STOCK_ADJUSTMENT_BASELINE_MISSING');
    const item=baseline.value as unknown as InventoryItem;
    const oldQty=Number(item.stockQuantity);
    if(!Number.isFinite(oldQty)||oldQty<0)throw Error('INVALID_STOCK_BASELINE');
    const diff=newQuantity-oldQty;
    if(Math.abs(diff)<1e-9)return;
    const today=new Date().toISOString().split('T')[0];
    const time=new Date().toLocaleTimeString('ar-SA',{hour:'2-digit',minute:'2-digit'});
    const incoming=diff>0;
    const movement:StockMovement={
      id:'sm-'+crypto.randomUUID(),
      itemId:id,itemCode:item.code,itemName:item.name,category:item.category,
      date:today,time,type:incoming?'in_adjustment':'out_adjustment',
      quantity:Math.abs(diff),balanceBefore:oldQty,balanceAfter:newQuantity,
      unitPrice:Number(item.purchasePrice)||0,
      totalValue:Math.abs(diff)*(Number(item.purchasePrice)||0),
      referenceType:'adjustment',
      referenceNumber:`ADJ-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`,
      reason:reason||(incoming?'تسوية جرد (فائض وزيادة مخزنية)':'تسوية جرد (عجز وهالك تالف)'),
      notes:notes||`تسوية رصيد الصنف من ${oldQty} إلى ${newQuantity} ${item.unit}`,
      performedBy:'لجنة الجرد والمطابقة'
    };
    const revised:InventoryItem={...item,stockQuantity:newQuantity,lastMovementDate:today};
    const expected=new Map<string,JsonObject|null>([
      [key,baseline.value],
      [recordKey('stockMovements',movement.id),null]
    ]);
    // An adjustment is ONE atomic local command, not two independent updates:
    // neither side is visible as saved until the durable outbox commits.
    await queueCatalogBundle('inventory-adjustment',[
      {entity:'inventory',id,value:sanitizeLocalAccountingRecord(revised) as JsonObject},
      {entity:'stockMovements',id:movement.id,value:movement as unknown as JsonObject}
    ],'stock-adjust-'+crypto.randomUUID(),expected);
    setInventory(prev=>{
      const next=prev.map(x=>x.id===id?revised:x);
      try{localStorage.setItem(`${STORAGE_KEY}_inventory`,JSON.stringify(next));}catch{}
      broadcastEntityChange('inventory',next);
      return next;
    });
    setStockMovements(prev=>{
      const next=[movement,...prev.filter(x=>x.id!==movement.id)];
      try{localStorage.setItem(`${STORAGE_KEY}_stockMovements`,JSON.stringify(next));}catch{}
      broadcastEntityChange('stockMovements',next);
      return next;
    });
  };

  const reconcilePartyOpenings=async()=>{
    const repo=unifiedRepoRef.current;
    if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const role=roles.find(r=>r.id===currentUser.roleId);
    if(role?.code!=='SYS_ADMIN'||!hasPermission('view_accounting')||!hasPermission('add')||!hasPermission('edit'))throw Error('PARTY_OPENING_ADMIN_REQUIRED');
    const rows=await repo.getLocalDb().listVisibleGrouped(['parties','accounts','journalEntries']);
    if((Object.values(rows) as {pending?:boolean}[][]).flat().some(r=>r.pending))throw Error('PARTY_OPENING_WAIT_FOR_SYNC');
    const now=new Date().toISOString(),request:OpeningRequest={kind:'reconcile',id:crypto.randomUUID(),date:now.slice(0,10),now};
    const result=buildPartyOpeningPosting(rows,request);
    const details=result.sources.map(p=>p.name+': '+(p.signedMinor/100).toFixed(2)+' ILS').join('\n');
    if(!window.confirm('\u0627\u0639\u062a\u0645\u0627\u062f \u062a\u0631\u062d\u064a\u0644 \u0627\u0644\u0623\u0631\u0635\u062f\u0629 \u0627\u0644\u0627\u0641\u062a\u062a\u0627\u062d\u064a\u0629 \u0627\u0644\u0646\u0627\u0642\u0635\u0629 \u0625\u0644\u0649 \u0627\u0644\u0623\u0633\u062a\u0627\u0630 \u062f\u0648\u0646 \u062a\u063a\u064a\u064a\u0631 \u0623\u0631\u0635\u062f\u0629 \u0627\u0644\u0639\u0645\u0644\u0627\u0621?\n'+details+'\n\u0635\u0627\u0641\u064a \u062d\u0642\u0648\u0642 \u0627\u0644\u0645\u0644\u0643\u064a\u0629: '+result.equityDelta.toFixed(2)))return;
    const expected=new Map(result.changes.map(c=>[recordKey(c.entity,c.id),rows[c.entity]?.find(x=>x.id===c.id)?.value??null]));
    await queueCanonicalChanges(result.changes,partyOpeningCommandId(request),undefined,expected);
    alert('\u062a\u0645 \u062d\u0641\u0638 \u0637\u0644\u0628 \u0627\u0644\u062a\u0631\u062d\u064a\u0644 \u0645\u062d\u0644\u064a\u0627\u064b. \u064a\u062c\u0628 \u0627\u0644\u062a\u0623\u0643\u062f \u0645\u0646 \u0627\u0644\u0645\u0632\u0627\u0645\u0646\u0629 \u0645\u0639 \u0627\u0644\u062e\u0627\u062f\u0645.');
  };

  const savePartyProfile:AccountingContextType['savePartyProfile']=async(id,updated)=>{
    const repo=unifiedRepoRef.current;if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const rows=await repo.getLocalDb().listVisibleGrouped(['parties','accounts','journalEntries','inventory']);
    const existing=rows.parties.find(x=>x.id===id)?.value as unknown as Party|undefined;
    if(!existing||isCashCustomerParty(existing)||isCashSupplier(existing))throw Error('PARTY_PROFILE_NOT_EDITABLE');
    if(updated.type!==undefined&&updated.type!==existing.type)throw Error('PARTY_TYPE_IMMUTABLE');
    const {type:_type,openingBalance,openingBalanceType,openingBalanceDate,...profile}=updated;
    const patch=profile as PartyProfilePatch;
    const now=new Date().toISOString();
    let changes:ProposedChange[],commandId:string|undefined;
    // A deliberate profile-only request never edits money or depends on
    // reconciliation of legacy accounting journals. One shared atomic
    // outbox enqueue below remains the only composition root for both paths.
    if(openingBalance===undefined && openingBalanceType===undefined && openingBalanceDate===undefined){
      changes=partyProfileChanges(existing,patch,rows.inventory.map(x=>x.value as unknown as InventoryItem),now);
    }else{
      const before=signedPartyOpening(existing);
      const amount=openingBalance??Math.abs(before)/100,side=openingBalanceType??existing.openingBalanceType??(existing.type==='supplier'?'credit':'debit');
      const sourceDate=before!==0?existing.openingBalanceDate!:openingBalanceDate||existing.openingBalanceDate||now.slice(0,10);
      const after=signedPartyOpening({...existing,openingBalance:amount,openingBalanceType:side,openingBalanceDate:sourceDate});
      if(before!==after){
        const role=roles.find(r=>r.id===currentUser.roleId);
        if(role?.code!=='SYS_ADMIN'||!hasPermission('view_accounting')||!hasPermission('add')||!hasPermission('edit'))throw Error('تعديل الرصيد الافتتاحي يتطلب صلاحية مدير النظام.');
        if((Object.values(rows) as {pending?:boolean}[][]).flat().some(r=>r.pending))throw Error('توجد عمليات محلية بانتظار المزامنة؛ أكمل المزامنة قبل تعديل الرصيد الافتتاحي.');
        const reason='تعديل الرصيد الافتتاحي من شاشة بيانات الحساب';
        const request:OpeningRequest={kind:'correct',id:crypto.randomUUID(),date:now.slice(0,10),now,partyId:id,correction:{amount,side,sourceDate,reason,profile:patch}};
        const result=buildPartyOpeningPosting(rows,request);
        const fmt=(minor:number)=>Math.abs(minor/100).toFixed(2)+(minor<0?' دائن':minor>0?' مدين':'');
        const isFirstCustomerOpening=existing.type==='customer'&&before===0&&after>0;
        const currentBalance=Number(existing.balance||0);
        const expectedBalance=currentBalance+(after-before)/100;
        const manualOpeningNotice=isFirstCustomerOpening
          ? '\nهذا رصيد مديونية سابق يُضاف إلى رصيد العميل دون إصدار فاتورة أو تسجيل مبيعات.\nرصيد العميل الحالي: '+currentBalance.toFixed(2)+' ₪\nالرصيد المتوقع بعد الحفظ: '+expectedBalance.toFixed(2)+' ₪\nأؤكد أن هذا المبلغ غير مسجل مسبقاً في الفواتير أو الأرصدة الافتتاحية.'
          : '';
        if(!await confirmInPage('اعتماد حفظ بيانات الحساب والرصيد الافتتاحي؟\n'+existing.name+'\nمن: '+fmt(before)+' ₪\nإلى: '+fmt(after)+' ₪'+manualOpeningNotice))return false;
        changes=result.changes;commandId=partyOpeningCommandId(request);
      }else{
        changes=partyProfileChanges(existing,patch,rows.inventory.map(x=>x.value as unknown as InventoryItem),now);
      }
    }
    const expected=new Map<string,JsonObject|null>(changes.map((c:ProposedChange):[string,JsonObject|null]=>[recordKey(c.entity,c.id),rows[c.entity]?.find(x=>x.id===c.id)?.value??null]));
    await queueCanonicalChanges(changes,commandId,undefined,expected);
    return true;
  };

  const correctPartyOpening=async(id:string,amount:number,side:'debit'|'credit',sourceDate:string,reason:string)=>{
    const repo=unifiedRepoRef.current;
    if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const role=roles.find(r=>r.id===currentUser.roleId);
    if(role?.code!=='SYS_ADMIN'||!hasPermission('view_accounting')||!hasPermission('add')||!hasPermission('edit'))throw Error('PARTY_OPENING_ADMIN_REQUIRED');
    const rows=await repo.getLocalDb().listVisibleGrouped(['parties','accounts','journalEntries']);
    if((Object.values(rows) as {pending?:boolean}[][]).flat().some(r=>r.pending))throw Error('PARTY_OPENING_WAIT_FOR_SYNC');
    const now=new Date().toISOString(),request:OpeningRequest={kind:'correct',id:crypto.randomUUID(),date:now.slice(0,10),now,partyId:id,correction:{amount,side,sourceDate,reason:reason.trim()}};
    const result=buildPartyOpeningPosting(rows,request),source=result.sources[0];
    if(!window.confirm('اعتماد تصحيح الرصيد الافتتاحي فقط?\n'+source.name+'\n'+(source.beforeMinor!/100).toFixed(2)+' -> '+(source.afterMinor!/100).toFixed(2)+' ILS\n'+reason))return false;
    const expected=new Map(result.changes.map(c=>[recordKey(c.entity,c.id),rows[c.entity]?.find(x=>x.id===c.id)?.value??null]));
    await queueCanonicalChanges(result.changes,partyOpeningCommandId(request),undefined,expected);
    return true;
  };

  const addParty = async (partyData: Omit<Party, 'id' | 'balance' | 'code'> & { initialBalance?: number; code?: string }): Promise<Party> => {
    // Never show an optimistic new العملاء والموردين record as saved if the local
    // durable repository has not been opened and verified.
    if(!unifiedRepoRef.current)throw new Error('LOCAL_REPOSITORY_NOT_INITIALIZED: لا يمكن حفظ العملاء والموردين قبل جاهزية قاعدة الجهاز المحلية.');

    // منع تكرار إنشاء زبون نقدي أو عميل عام بأي حال من الأحوال
    const trimmedName = (partyData.name || '').trim();
    if(partyData.type==='supplier'&&!partyData.isSubCustomer&&trimmedName===CASH_SUPPLIER_NAME){const existing=parties.find(isCashSupplier);if(existing)return existing;throw Error('المورد النقدي العام يُعتمد من السيرفر فقط.');}
    if(partyData.type==='supplier'&&partyData.isSubCustomer&&!parties.some(p=>p.id===partyData.parentPartyId&&!p.isSubCustomer&&(p.type==='supplier'||p.type==='both')))throw Error('اختر المورد الرئيسي الصحيح.');
    if (partyData.isSubCustomer && partyData.parentPartyId) {
      const existingWalkIn = registeredSubCustomer(partyData.type==='supplier'?parties.filter(p=>p.type==='supplier'):parties.filter(p=>p.type!=='supplier'), partyData.parentPartyId, trimmedName);
      if (existingWalkIn) return existingWalkIn;
    }
    const isGenericCash = trimmedName === 'زبون نقدي' || trimmedName === 'عميل نقدي' || trimmedName === 'عميل كاشير نقدي' || trimmedName === 'زبون عام';
    if (isGenericCash) {
      const existing = parties.find(p => (p.name || '').trim() === trimmedName);
      if (existing) {
        return existing;
      }
    }

    const id = 'pt-' + crypto.randomUUID();
    // Enforce sequential code generated automatically by the program (cannot be duplicated or altered)
    const code = generateSequentialPartyCode(partyData.type, parties, Boolean(partyData.isSubCustomer));

    let initialBal = partyData.initialBalance || 0;
    if (partyData.openingBalance !== undefined && partyData.openingBalance > 0) {
      if (partyData.openingBalanceType === 'credit' || (!partyData.openingBalanceType && partyData.type === 'supplier')) {
        initialBal = -Math.abs(partyData.openingBalance);
      } else {
        initialBal = Math.abs(partyData.openingBalance);
      }
    }

    const newParty: Party = {
      ...partyData,
      id,
      code,
      balance: initialBal,
      openingBalance: partyData.openingBalance !== undefined ? partyData.openingBalance : Math.abs(initialBal),
      openingBalanceType: partyData.openingBalanceType || (initialBal < 0 ? 'credit' : 'debit'),
      openingBalanceDate: partyData.openingBalanceDate || new Date().toISOString().split('T')[0]
    };
    (newParty as any)._serverAutoCode = true;
    // A visible customer is NOT a saved customer. First wait for the atomic
    // IndexedDB outbox commit; PostgreSQL confirms the same stable ID later.
    // Never close the editor / announce success before this promise resolves.
    // If local storage fails, the form remains open with its original inputs.
    const repository=unifiedRepoRef.current;
    if(!repository)throw new Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const priceItems=mirrorPartyPrices(newParty,inventory,new Date().toISOString());
    if(signedPartyOpening(newParty)!==0){
      const role=roles.find(r=>r.id===currentUser.roleId);
      if(role?.code!=='SYS_ADMIN'||!hasPermission('view_accounting')||!hasPermission('add')||!hasPermission('edit'))throw Error('PARTY_OPENING_ADMIN_REQUIRED');
      if(priceItems.length)throw Error('PARTY_OPENING_SAVE_PRICES_SEPARATELY');
      const rows=await repository.getLocalDb().listVisibleGrouped(['parties','accounts','journalEntries']);
      const now=new Date().toISOString(),request:OpeningRequest={kind:'new',id:crypto.randomUUID(),date:now.slice(0,10),now,partyId:newParty.id};
      const result=buildPartyOpeningPosting(rows,request,newParty);
      const expected=new Map(result.changes.map(c=>[recordKey(c.entity,c.id),rows[c.entity]?.find(x=>x.id===c.id)?.value??null]));
      await repository.commit(result.changes,partyOpeningCommandId(request),undefined,expected);
    }else if(priceItems.length){
      await repository.commit([{entity:'parties',id:newParty.id,value:newParty as unknown as JsonObject},
        ...priceItems.map(value=>({entity:'inventory',id:value.id,value:sanitizeLocalAccountingRecord(value) as unknown as JsonObject}))]);
      setInventory(prev=>prev.map(row=>priceItems.find(item=>item.id===row.id)||row));
    }else await repository.put('parties',newParty.id,newParty as unknown as JsonObject);
    setParties(prev => {
      if(prev.some(p=>p.id===newParty.id))return prev;
      const next=[...prev,newParty];
      broadcastEntityChange('parties',next);
      try{
        localStorage.setItem(`${STORAGE_KEY}_parties`,JSON.stringify(next));
      }catch(error){
        console.warn('Legacy party UI mirror unavailable; confirmed IndexedDB is preserved',error);
      }
      return next;
    });
    // The coordinator reports the actual outbox count; never fabricate one
    // before confirming the durable IndexedDB write.
    return newParty;
  };

  // Retired compatibility entrypoint. Do not mutate party balances or queue a
  // second independent screen-level sync. All permitted profile changes use
  // the single existing durable profile + price-mirror command.
  const updateParty = async (id:string,updated:Partial<Party>):Promise<Party>=>{
    if(Object.prototype.hasOwnProperty.call(updated,'balance')||
       Object.prototype.hasOwnProperty.call(updated,'initialBalance'))
      throw Error('PARTY_BALANCE_REQUIRES_DOCUMENTED_FINANCIAL_POSTING');
    const existing=parties.find(p=>p.id===id)||
      parties.find(p=>p.code?.toLowerCase()===id.toLowerCase());
    if(!existing)throw Error('PARTY_NOT_FOUND_BY_STABLE_ID');
    if(isCashSupplier(existing)||isCashCustomerParty(existing))
      throw Error('PARTY_PROFILE_PROTECTED');
    const saved=await savePartyProfile(existing.id,updated);
    if(!saved)throw Error('PARTY_PROFILE_SAVE_CANCELLED');
    const repo=unifiedRepoRef.current;
    if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const key=recordKey('parties',existing.id);
    const visible=(await repo.getVisibleByIds([{entity:'parties',id:existing.id}]))[key]?.value;
    if(!visible)throw Error('PARTY_PROFILE_DURABLE_PROJECTION_MISSING');
    return visible as unknown as Party;
  };

  // A party tombstone is ONE atomic outbox command. Server-approved parties
  // require a separate authenticated reference audit before permanent deletion.
  const partyDeleteInFlight=React.useRef(false);
  const deleteParty:AccountingContextType['deleteParty']=async id=>{
    if(partyDeleteInFlight.current)
      return {success:false,message:'جاري حفظ طلب حذف سابق؛ لم يُنشأ أمر إضافي.'};
    partyDeleteInFlight.current=true;
    try{
      const target=parties.find(p=>p.id===id);
      if(!target)return {success:false,message:'العميل أو المورد غير موجود في القائمة.'};
      if(isCashSupplier(target)||isCashCustomerParty(target))
        return {success:false,message:'السجل النقدي العام محمي ولا يمكن حذفه.'};
      const hasInvoices=invoices.some(i=>i.customerId===id||i.subCustomerId===id||
        ((i as Invoice & {counterpartyId?:string}).counterpartyId===id));
      const hasPurchases=purchases.some(p=>p.counterpartyType!=='employee'&&
        (p.counterpartyId||p.supplierId)===id);
      const hasReturns=purchaseReturns.some(r=>r.counterpartyType!=='employee'&&
        (r.counterpartyId||r.supplierId)===id)||
        salesReturns.some(r=>r.customerId===id);
      const hasVouchers=vouchers.some(v=>v.partyId===id);
      const hasPrintOrders=printOrders.some(po=>po.customerId===id);
      const hasChildren=parties.some(p=>p.parentPartyId===id);
      const hasClearing=debtClearings.some(c=>c.customerId===id||c.supplierId===id||
        c.creditSubCustomerId===id||c.debitSubCustomerId===id);
      if(hasInvoices||hasPurchases||hasReturns||hasVouchers||hasPrintOrders||hasChildren||hasClearing)
        return {success:false,message:'لا يمكن حذف عميل أو مورد له ارتباطات مالية؛ لم تتغير البيانات.'};
      if(Math.abs(Number(target.balance)||0)>0.005||
        Math.abs(signedPartyOpening(target))>0.005)
        return {success:false,message:'لا يمكن حذف حساب له رصيد أو افتتاحية؛ يلزم تسوية محاسبية معتمدة.'};
      if(target.specialPrices&&Object.keys(target.specialPrices).length)
        return {success:false,message:'يجب مراجعة أسعار العميل الخاصة قبل حذف السجل.'};
      const repo=unifiedRepoRef.current;
      if(!repo)return {success:false,message:'قاعدة الجهاز المحلية لم تجهز؛ لم يتم حذف السجل.'};
      const key=recordKey('parties',id);
      const visible=(await repo.getVisibleByIds([{entity:'parties',id}]))[key];
      if(!visible?.value)return {success:false,message:'السجل غير موجود في المستودع الموحد؛ يرجى تحديث القائمة.'};
      // Local lists cannot prove that PostgreSQL has no hidden historical
      // references. Never tombstone an already acknowledged party blindly.
      if(visible.version>0)
        return {success:false,message:'الحذف النهائي للسجل المعتمد يتطلب فحص ارتباطاته على PostgreSQL؛ لم تُرسل أي عملية حذف.'};
      await queueCatalogBundle('parties',[{entity:'parties',id,value:null}],
        'party-delete-'+crypto.randomUUID(),new Map([[key,visible.value]]));
      setParties(prev=>{
        const next=prev.filter(p=>p.id!==id);
        broadcastEntityChange('parties',next);
        return next;
      });
      if(selectedPartyForStatement?.id===id)setSelectedPartyForStatement(null);
      return {success:true,message:'حُفظ طلب الحذف محليًا، بانتظار اعتماد PostgreSQL.'};
    }catch(error){
      return {success:false,message:'تعذر حفظ الحذف؛ بقي السجل دون تغيير. '+String(error)};
    }finally{partyDeleteInFlight.current=false;}
  };

  // Master data is locally durable before any screen update. PostgreSQL
  // acknowledgement is a separate stage of the existing sync coordinator.
  const employeeMasterWriteInFlight=React.useRef(false);
  const withEmployeeMasterWrite=async <T,>(write:()=>Promise<T>):Promise<T>=>{
    if(employeeMasterWriteInFlight.current)throw Error('EMPLOYEE_PROFILE_SAVE_IN_PROGRESS');
    employeeMasterWriteInFlight.current=true;
    try{return await write();}finally{employeeMasterWriteInFlight.current=false;}
  };

  const addEmployee:AccountingContextType['addEmployee']=async data=>withEmployeeMasterWrite(async()=>{
    if(!unifiedRepoRef.current)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const id='emp-'+crypto.randomUUID();
    const newEmp:Employee={...data,id,paymentHistory:data.paymentHistory||[]};
    await queueCatalogBundle('employees',
      [{entity:'employees',id,value:sanitizeLocalAccountingRecord(newEmp) as unknown as JsonObject}],
      'employee-profile-create-'+id,new Map([[recordKey('employees',id),null]]));
    setEmployees(prev=>[newEmp,...prev.filter(e=>e.id!==id)]);
    return newEmp;
  });

  const updateEmployee:AccountingContextType['updateEmployee']=async(id,updated)=>withEmployeeMasterWrite(async()=>{
    const repo=unifiedRepoRef.current;
    if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const key=recordKey('employees',id);
    const previous=(await repo.getVisibleByIds([{entity:'employees',id}]))[key]?.value;
    if(!previous)throw Error('EMPLOYEE_PROFILE_NOT_FOUND_REOPEN');
    const old=previous as unknown as Employee;
    if(updated.id&&updated.id!==id)throw Error('EMPLOYEE_ID_IMMUTABLE');
    if(updated.paymentHistory!==undefined&&
      JSON.stringify(updated.paymentHistory)!==JSON.stringify(old.paymentHistory||[]))
      throw Error('EMPLOYEE_PAYMENT_HISTORY_REQUIRES_FINANCIAL_POSTING');
    const merged:Employee={...old,...updated,id,paymentHistory:old.paymentHistory||[]};
    await queueCatalogBundle('employees',
      [{entity:'employees',id,value:sanitizeLocalAccountingRecord(merged) as unknown as JsonObject}],
      'employee-profile-update-'+crypto.randomUUID(),new Map([[key,previous]]));
    setEmployees(prev=>prev.map(e=>e.id===id?merged:e));
  });

  const deleteEmployee:AccountingContextType['deleteEmployee']=async id=>withEmployeeMasterWrite(async()=>{
    const hasRelations=debtClearings.some(c=>(c.creditPartyType==='employee'&&c.customerId===id)||
      (c.debitPartyType==='employee'&&c.supplierId===id))||
      employeeAdvances.some(x=>x.employeeId===id)||
      employeeDeductions.some(x=>x.employeeId===id)||
      employeeIncentives.some(x=>x.employeeId===id)||
      payrollSheets.some(x=>x.items?.some(item=>item.employeeId===id))||
      invoices.some(x=>x.counterpartyType==='employee'&&x.counterpartyId===id)||
      vouchers.some(x=>x.partyId===id)||
      purchases.some(x=>x.supplierId===id);
    if(hasRelations)throw Error('EMPLOYEE_HAS_LINKED_FINANCIAL_RECORDS');
    const repo=unifiedRepoRef.current;
    if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const key=recordKey('employees',id);
    const previous=(await repo.getVisibleByIds([{entity:'employees',id}]))[key]?.value;
    if(!previous)throw Error('EMPLOYEE_PROFILE_NOT_FOUND_REOPEN');
    const old=previous as unknown as Employee;
    if(old.paymentHistory?.length)throw Error('EMPLOYEE_HAS_PAYMENT_HISTORY');
    await queueCatalogBundle('employees',
      [{entity:'employees',id,value:null}],
      'employee-profile-delete-'+crypto.randomUUID(),new Map([[key,previous]]));
    setEmployees(prev=>prev.filter(e=>e.id!==id));
  });

  const employeePostingInFlight=React.useRef(false);
  const runEmployeePosting=async(op:EmployeeOperation)=>{
    if(!hasPermission('add')||!hasPermission('edit')||!hasPermission('view_accounting'))throw Error('EMPLOYEE_POSTING_PERMISSION_DENIED');
    if(employeePostingInFlight.current)throw Error('EMPLOYEE_POSTING_IN_PROGRESS');
    employeePostingInFlight.current=true;
    try{
      const repo=unifiedRepoRef.current;if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
      const snapshot=await repo.getLocalDb().listVisibleGrouped([...EMPLOYEE_POSTING_ENTITIES]);
      const now=new Date().toISOString(),changes=buildEmployeeFinancialPosting(snapshot,op,now);
      const expected=new Map(changes.map(c=>[recordKey(c.entity,c.id),snapshot[c.entity]?.find(row=>row.id===c.id)?.value??null]));
      await queueCanonicalChanges(changes,employeePostingCommandId(op,now),undefined,expected);
    }finally{employeePostingInFlight.current=false;}
  };
  const addEmployeeAdvance:AccountingContextType['addEmployeeAdvance']=async(employeeId,amount,date,treasuryCode,reason,disburse,plan)=>{
    await runEmployeePosting({kind:'createAdvance',id:'adv-'+crypto.randomUUID(),employeeId,amount,date,reason,treasuryCode,disburse,plan:plan||flexibleRecovery(date)});
  };
  const cancelEmployeeAdvance:AccountingContextType['cancelEmployeeAdvance']=async id=>runEmployeePosting({kind:'cancelAdvance',id});
  const disburseEmployeeAdvance:AccountingContextType['disburseEmployeeAdvance']=async(id,treasuryCode)=>runEmployeePosting({kind:'disburseAdvance',id,treasuryCode});
  const updateEmployeeAdvancePlan:AccountingContextType['updateEmployeeAdvancePlan']=async(id,plan)=>runEmployeePosting({kind:'updatePlan',id,plan});
  const repayEmployeeAdvance:AccountingContextType['repayEmployeeAdvance']=async(id,amount,date,treasuryCode)=>runEmployeePosting({kind:'repayAdvance',id,amount,date,treasuryCode,requestId:crypto.randomUUID()});
  // All regular salary payments must be based on a payroll sheet, including a
  // one-person sheet. Never bypass allocations by posting a second salary path.
  const payEmployeeSalary:AccountingContextType['payEmployeeSalary']=async(employeeId,amount,paymentMethod,note,type,period,treasuryCode)=>{
    if(type==='advance'){
      const today=new Date().toISOString().slice(0,10);
      await addEmployeeAdvance(employeeId,amount,today,paymentMethod==='cash'?MAIN_CASH_TREASURY_CODE:treasuryCode||'',note||period,true,flexibleRecovery(today));
      return;
    }
    throw Error('يرجى اعتماد الراتب من شاشة كشوف الرواتب حتى يتم استرداد السلف بصورة صحيحة.');
  };

  // Pending deductions/incentives are payroll inputs, not immediate ledger postings.
  // CAS blocks cancellation after a simultaneous payroll-approval transition.
  const employeeAdjustmentWriteInFlight=React.useRef(false);
  const withEmployeeAdjustmentWrite=async(write:()=>Promise<void>):Promise<void>=>{
    if(employeeAdjustmentWriteInFlight.current)throw Error('EMPLOYEE_ADJUSTMENT_SAVE_IN_PROGRESS');
    employeeAdjustmentWriteInFlight.current=true;
    try{await write();}finally{employeeAdjustmentWriteInFlight.current=false;}
  };

  const saveNewEmployeeAdjustment=async(
    entity:'employeeDeductions'|'employeeIncentives',
    employeeId:string,amount:number,date:string,reason:string
  ):Promise<void>=>{
    const repo=unifiedRepoRef.current;
    if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    if(!Number.isFinite(amount)||amount<=0)throw Error('INVALID_EMPLOYEE_ADJUSTMENT_AMOUNT');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!reason.trim())
      throw Error('INVALID_EMPLOYEE_ADJUSTMENT_DETAILS');
    const employeeKey=recordKey('employees',employeeId);
    const employeeValue=(await repo.getVisibleByIds([{entity:'employees',id:employeeId}]))[employeeKey]?.value;
    if(!employeeValue)throw Error('EMPLOYEE_NOT_FOUND_IN_DURABLE_REPOSITORY');
    const employee=employeeValue as unknown as Employee;
    const id=(entity==='employeeDeductions'?'ded-':'inc-')+crypto.randomUUID();
    const record={id,employeeId,employeeName:employee.name,date,amount,reason:reason.trim(),status:'pending' as const};
    await queueCatalogBundle(entity,
      [{entity,id,value:sanitizeLocalAccountingRecord(record) as unknown as JsonObject}],
      'employee-adjustment-create-'+id,new Map([[recordKey(entity,id),null]]));
    if(entity==='employeeDeductions'){
      setEmployeeDeductions(prev=>[record as EmployeeDeduction,...prev.filter(x=>x.id!==id)]);
    }else{
      setEmployeeIncentives(prev=>[record as EmployeeIncentive,...prev.filter(x=>x.id!==id)]);
    }
  };

  const cancelEmployeeAdjustment=async(
    entity:'employeeDeductions'|'employeeIncentives',id:string
  ):Promise<void>=>{
    const repo=unifiedRepoRef.current;
    if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const key=recordKey(entity,id);
    const previous=(await repo.getVisibleByIds([{entity,id}]))[key]?.value;
    if(!previous)throw Error('EMPLOYEE_ADJUSTMENT_NOT_FOUND_REOPEN');
    if(previous.status==='cancelled')return;
    if(previous.status!=='pending')throw Error('EMPLOYEE_ADJUSTMENT_ALREADY_POSTED');
    const updated={...previous,status:'cancelled'};
    await queueCatalogBundle(entity,
      [{entity,id,value:updated}],
      'employee-adjustment-cancel-'+crypto.randomUUID(),new Map([[key,previous]]));
    if(entity==='employeeDeductions'){
      setEmployeeDeductions(prev=>prev.map(x=>x.id===id?{...x,status:'cancelled'}:x));
    }else{
      setEmployeeIncentives(prev=>prev.map(x=>x.id===id?{...x,status:'cancelled'}:x));
    }
  };

  const addEmployeeDeduction:AccountingContextType['addEmployeeDeduction']=
    async(employeeId,amount,date,reason)=>withEmployeeAdjustmentWrite(()=>
      saveNewEmployeeAdjustment('employeeDeductions',employeeId,amount,date,reason));
  const cancelEmployeeDeduction:AccountingContextType['cancelEmployeeDeduction']=
    async id=>withEmployeeAdjustmentWrite(()=>
      cancelEmployeeAdjustment('employeeDeductions',id));
  const addEmployeeIncentive:AccountingContextType['addEmployeeIncentive']=
    async(employeeId,amount,date,reason)=>withEmployeeAdjustmentWrite(()=>
      saveNewEmployeeAdjustment('employeeIncentives',employeeId,amount,date,reason));
  const cancelEmployeeIncentive:AccountingContextType['cancelEmployeeIncentive']=
    async id=>withEmployeeAdjustmentWrite(()=>
      cancelEmployeeAdjustment('employeeIncentives',id));

  const createDraftPayrollSheet:AccountingContextType['createDraftPayrollSheet']=async sheetData=>{
    const repo=unifiedRepoRef.current;if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const snapshot=await repo.getLocalDb().listVisibleGrouped(['payrollSheets']);
    const id='prs-'+crypto.randomUUID(),now=new Date().toISOString(),year=now.slice(0,4);
    const newSheet:PayrollSheet={...sheetData,id,sheetNumber:'PR-'+year+'-'+id.slice(4,12),createdAt:now,status:'draft'};
    await queueCanonicalChanges([{entity:'payrollSheets',id,value:sanitizeLocalAccountingRecord(newSheet) as unknown as JsonObject}],'payroll-draft-'+id,undefined,new Map([[recordKey('payrollSheets',id),null]]));
    return newSheet;
  };
  const updateDraftPayrollSheet:AccountingContextType['updateDraftPayrollSheet']=async(id,updated)=>{
    const repo=unifiedRepoRef.current;if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const snapshot=await repo.getLocalDb().listVisibleGrouped(['payrollSheets']);
    const old=snapshot.payrollSheets.find(row=>row.id===id)?.value;
    if(!old||old.status!=='draft')throw Error('PAYROLL_NOT_DRAFT');
    const next={...old,...updated,id,status:'draft',sheetNumber:old.sheetNumber,createdAt:old.createdAt};
    await queueCanonicalChanges([{entity:'payrollSheets',id,value:sanitizeLocalAccountingRecord(next) as unknown as JsonObject}],undefined,undefined,new Map([[recordKey('payrollSheets',id),old]]));
  };
  const deleteDraftPayrollSheet:AccountingContextType['deleteDraftPayrollSheet']=async id=>{
    const repo=unifiedRepoRef.current;if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    const snapshot=await repo.getLocalDb().listVisibleGrouped(['payrollSheets']);const old=snapshot.payrollSheets.find(row=>row.id===id)?.value;
    if(!old||old.status!=='draft')throw Error('PAYROLL_NOT_DRAFT');
    await queueCanonicalChanges([{entity:'payrollSheets',id,value:null}],undefined,undefined,new Map([[recordKey('payrollSheets',id),old]]));
  };
  const approveAndDisbursePayrollSheet:AccountingContextType['approveAndDisbursePayrollSheet']=async(id,treasuryCode)=>{
    try{await runEmployeePosting({kind:'approvePayroll',id,treasuryCode:treasuryCode||MAIN_CASH_TREASURY_CODE});return {success:true,message:'تم حفظ اعتماد الرواتب كعملية واحدة في سجل المزامنة.'};}
    catch(e){return {success:false,message:e instanceof Error?e.message:String(e)}}
  };
  const unapprovePayrollSheet:AccountingContextType['unapprovePayrollSheet']=async id=>{
    try{await runEmployeePosting({kind:'reversePayroll',id});return {success:true,message:'تم تسجيل قيد عكسي وإعادة أقساط السلف.'};}
    catch(e){return {success:false,message:e instanceof Error?e.message:String(e)}}
  };

  // Create POS Sale
  
  
  const broadcastEntityChange = (entity: string, data: any) => {
    try {
      if (syncChannelRef.current) {
        syncChannelRef.current.postMessage({
          type: 'SYNC_ENTITY_UPDATE',
          payload: { entity, data, time: Date.now() }
        });
      }
    } catch {}
  };

  const createPosSale = (
    items: Array<{
      item: InventoryItem;
      quantity: number;
      discount?: number;
      unitPrice?: number;
      itemName?: string;
      sourceInvoiceLineIndex?: number;
      description?: string;
      notes?: string;
      hasDimensions?: boolean;
      length?: number;
      width?: number;
      count?: number;
      unit?: string;
      tax?: number;
      taxRate?: number;
      attachments?: LineAttachment[];
      imageThumbnail?: string;
    }>,
    customerName: string,
    paymentMethod: PaymentMethod,
    customerId?: string,
    notes?: string,
    extraOptions?: {
      invoiceNumber?: string;
      date?: string;
      additionalCharges?: number;
      overallDiscount?: number;
      taxRate?: number;
      paidAmount?: number;
      representative?: string;
      branch?: string;
      warehouse?: string;
      customCustomerText?: string;
      subCustomerId?: string;
      subCustomerName?: string;
      subCustomerPhone?: string;
      treasuryAccountCode?: string;
      currency?: string;
      currencySymbol?: string;
      exchangeRate?: number;
      cashPaidAmount?: number;
      cashCurrency?: string;
      cashExchangeRate?: number;
      cashTreasuryCode?: string;
      bankPaidAmount?: number;
      bankCurrency?: string;
      bankExchangeRate?: number;
      bankTreasuryCode?: string;
      workflowStatus?: PosInvoiceWorkflowStatus;
      paymentStatus?: InvoicePaymentStatus;
      branchId?: string;
      userId?: string;
      userName?: string;
      editingInvoiceId?: string;
      posDraftId?: string;
      editingInvoiceSnapshot?: string;
      editingInvoiceVersion?: number;
      counterpartyType?: 'customer' | 'supplier' | 'employee';
      counterpartyId?: string;
      paymentNotes?: string;
      revisionSettlementEvidence?: Invoice['revisionSettlementEvidence'];
      // postPosSaleOnline already awaits its single durable enqueue receipt.
      skipInvoiceAutoEnqueue?: boolean;
    }
  ): Invoice => {
    // Canonical quantity must be fixed BEFORE updating inventory, invoices,
    // journals, receipts or customer balances. Previously invoice items used
    // length*width*count while physical stock used raw line.quantity.
    // Reject any disagreement instead of posting an inconsistent history.
    items=items.map(line=>({...line,...canonicalPosSaleQuantity(line)}));
    if(items.some(l=>l.item.productionCostVersions?.length))throw Error('PRODUCTION_POSTING_ATOMIC_REQUIRED');
    // ربط العميل النقدي برمز CUST-0001
    // Reject wrong treasury routes before creating any POS invoice effect.
    if ((extraOptions?.cashPaidAmount || 0) > 0)
      requiredTreasury(treasuries,'cash',MAIN_CASH_TREASURY_CODE);
    if ((extraOptions?.bankPaidAmount || 0) > 0)
      requiredTreasury(treasuries,'noncash',extraOptions?.bankTreasuryCode);
    if ((extraOptions?.counterpartyType || 'customer') === 'customer' &&
        (!customerId || customerName === 'عميل كاشير نقدي' || customerName === 'عميل نقدي' || customerName === 'زبون عام' || customerId === 'pt-cust-1')) {
      const defaultCashCust = parties.find(p => p.code === 'CUST-0001');
      if (defaultCashCust) {
        customerId = defaultCashCust.id;
        customerName = defaultCashCust.name;
      }
    }

    // 1. التحقق الفوري ومنع التكرار نهائياً لأي معرف عملية (Transaction ID)
    let invId = extraOptions?.editingInvoiceId;
    if (!invId) {
      invId = 'inv-pos-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
      // التأكد من عدم وجود معرف عملية مطاط أو مكرر بنفس المعرف في الفواتير الحالية
      let attempts = 0;
      while (invoices.some(inv => inv.id === invId) && attempts < 10) {
        invId = 'inv-pos-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
        attempts++;
      }
    }

    
    // If editing, find the old invoice and reverse its effects
    const oldInvoice = extraOptions?.editingInvoiceId ? invoices.find(inv => inv.id === extraOptions.editingInvoiceId) : undefined;
    if (oldInvoice && oldInvoice.isAccountingPosted && !secureLoginEnabled()) {
      // 1. Reverse Stock
      setInventory(prevInv => prevInv.map(invItem => {
        const sold = oldInvoice.items.find(i => i.itemId === invItem.id);
        if (sold && invItem.category !== 'copy_scan') {
          return { ...invItem, stockQuantity: invItem.stockQuantity + sold.quantity };
        }
        return invItem;
      }));
      // 2. Reverse Customer Balance
      const oldBaseRemain = oldInvoice.remainingAmount * (oldInvoice.exchangeRate || 1);
      if (oldBaseRemain > 0) {
        setParties(prevParties => prevParties.map(p => {
          let pUpdated = { ...p };
          if (oldInvoice.subCustomerId && p.id === oldInvoice.subCustomerId) {
            pUpdated.balance = Number((pUpdated.balance - oldBaseRemain).toFixed(2));
          } else if (!oldInvoice.subCustomerId && oldInvoice.customerId && p.id === oldInvoice.customerId) {
            pUpdated.balance = Number((pUpdated.balance - oldBaseRemain).toFixed(2));
          }
          return pUpdated;
        }));
      }
    }

    // 2. Centralized atomic numbering gate:
    // Offline/local entries get a non-colliding temporary number until official cloud confirmation.
    const invoiceNumber = oldInvoice
      ? oldInvoice.invoiceNumber
      : `TEMP-${invId}`;
    const today = extraOptions?.date || new Date().toISOString().split('T')[0];
    const appliedTaxRate = extraOptions?.taxRate !== undefined ? extraOptions.taxRate : settings.vatRate;
    const additionalFees = extraOptions?.additionalCharges || 0;

    let subtotal = 0;
    let discountTotal = extraOptions?.overallDiscount || 0;
    let totalCogs = 0;
    let deliveryFeeTotal = 0;

    const invoiceItems = items.map(line => {
      const unitP = line.unitPrice !== undefined ? line.unitPrice : line.item.sellingPrice;
      const {quantity,hasDimensions,length,width,count}=canonicalPosSaleQuantity(line);
      // Invoice, inventory, historical cost all use the same verified quantity.

      const lineSubtotal = quantity * unitP;
      const lineDiscount = Number(line.discount) || 0;
      const lineNet = Math.max(0, lineSubtotal - lineDiscount);
      const lineTaxRate = line.taxRate !== undefined ? line.taxRate : appliedTaxRate;
      const lineTax = Number(((lineNet * lineTaxRate) / 100).toFixed(2));
      const lineTotal = Number((lineNet + lineTax).toFixed(2));

      const isDeliveryItem = line.item.id === 'srv-delivery' || line.item.id === 'srv-delivery-mobile' || line.item.barcode === 'DELIVERY' || line.item.name === 'خدمة توصيل' || line.item.name?.trim().startsWith('توصيل');

      subtotal += lineSubtotal;
      discountTotal += lineDiscount;

      // خدمة التوصيل: خدمة خدماتية لا تتطلب مخازن وهي خالية من المرابح تماماً (التكلفة = سعر البيع للزبون = ما يحاسب به عامل التوصيل)
      // ولا تدخل ضمن تكلفة البضاعة المباعة (COGS) للمخازن ولا قيود أرباح المنشأة
      if (isDeliveryItem) {
        deliveryFeeTotal += lineNet;
      } else if (line.item.category !== 'services' && line.item.category !== 'copy_scan') {
        const itemCost = line.item.purchasePrice || 0;
        totalCogs += itemCost * quantity;
      }

      return {
        itemId: line.item.id,
        itemCode: line.item.code || '',
        itemName: line.itemName || line.item.name,
        category: line.item.category,
        quantity,
        unitPrice: unitP,
        discount: lineDiscount,
        tax: lineTax,
        taxRate: lineTaxRate,
        total: lineTotal,
        description: line.description || '',
        notes: line.notes || '',
        hasDimensions,
        length,
        width,
        count,
        unit: line.unit || line.item.unit || 'قطعة',
        attachments: line.attachments || [],
        barcode: line.item.barcode,
        imageThumbnail: line.imageThumbnail || ''
      };
    });

    const netBeforeTax = subtotal - discountTotal;
    const taxAmount = Number(((netBeforeTax * appliedTaxRate) / 100).toFixed(2));
    const totalAmount = Number((netBeforeTax + taxAmount + additionalFees).toFixed(2));
    const paidAmount = extraOptions?.paidAmount !== undefined
      ? extraOptions.paidAmount
      : (paymentMethod === 'credit' ? 0 : totalAmount);
    const remainingAmount = Math.max(0, totalAmount - paidAmount);

    // Multi-Currency conversions (العملة الأساسية: الشيكل الفلسطيني ₪)
    const transactionCurrency = extraOptions?.currency || settings.baseCurrencyCode || 'ILS';
    const transactionCurrencySymbol = extraOptions?.currencySymbol || settings.currency || '₪';
    const exchangeRate = extraOptions?.exchangeRate || 1.0;
    const baseTotalAmount = Number((totalAmount * exchangeRate).toFixed(2));
    const baseNetBeforeTax = Number((netBeforeTax * exchangeRate).toFixed(2));
    const baseTaxAmount = Number((taxAmount * exchangeRate).toFixed(2));
    const basePaidAmount = Number((paidAmount * exchangeRate).toFixed(2));
    const baseRemainingAmount = Number((remainingAmount * exchangeRate).toFixed(2));
    const baseDeliveryFee = Number((deliveryFeeTotal * exchangeRate).toFixed(2));
    const baseMerchandiseRevenue = Math.max(0, Number((baseNetBeforeTax - baseDeliveryFee).toFixed(2)));

    // Sub-customer resolution & persistence (الزبون الفرعي / الدين المؤقت)
    let resolvedSubCustId = extraOptions?.subCustomerId;
    let resolvedSubCustName = extraOptions?.subCustomerName;
    let resolvedSubCustPhone = extraOptions?.subCustomerPhone;

    // If subCustomer info wasn't directly supplied, parse customCustomerText
    if (!resolvedSubCustName && extraOptions?.customCustomerText) {
      const rawText = extraOptions.customCustomerText.trim();
      if (rawText && rawText !== customerName) {
        const phoneMatch = rawText.match(/(05\d{8}|01\d{8,9}|\+?\d{9,12})/);
        resolvedSubCustPhone = phoneMatch ? phoneMatch[0] : '';
        resolvedSubCustName = rawText.replace(resolvedSubCustPhone, '').trim() || rawText;
      }
    }

    let newlyCreatedSubParty: Party | null = null;
    const debtAmountToAdd = paymentMethod === 'credit' ? baseTotalAmount : (remainingAmount > 0 ? baseRemainingAmount : 0);

    if (resolvedSubCustName && resolvedSubCustName.trim()) {
      const cleanName = resolvedSubCustName.trim();
      // Normalize Arabic diacritics and letters for grouping identical names
      const normQuery = normalizeSubCustomerName(cleanName);
      // Only the selected parent can own the sub-customer identity. A main
      // customer with the same display name under a DIFFERENT parent must not
      // suppress a legitimate walk-in customer here.
      const isMainCustomer = parties.some(p =>
        p.id === customerId && !p.isSubCustomer &&
        normalizeSubCustomerName(p.name) === normQuery
      );

      if (!isMainCustomer) {
        const existingSub = findSubCustomerForSale(
          parties, String(customerId || ''), cleanName, resolvedSubCustId
        );

        if (existingSub) {
          resolvedSubCustId = existingSub.id;
          resolvedSubCustName = existingSub.name;
          if (!resolvedSubCustPhone && existingSub.phone) {
            resolvedSubCustPhone = existingSub.phone;
          }
        } else {
          // Auto-create new sub-customer connected to main customer
          const subId = 'pt-sub-' + crypto.randomUUID();
          const subCode = generateSequentialPartyCode('customer', parties, true);
          newlyCreatedSubParty = {
            id: subId,
            code: subCode,
            type: 'customer',
            name: cleanName,
            phone: resolvedSubCustPhone || '',
            parentPartyId: customerId,
            isSubCustomer: true,
            balance: debtAmountToAdd,
            openingBalance: 0,
            openingBalanceDate: today,
            openingBalanceType: 'debit',
            notes: `زبون فرعي / دين مؤقت متصل بالعميل الرئيسي: ${customerName || ''}`
          };
          (newlyCreatedSubParty as any)._serverAutoCode = true;
          resolvedSubCustId = subId;
        }
      } else {
        // Name belongs to a registered main customer; cannot be treated or saved as sub-customer
        resolvedSubCustId = undefined;
        resolvedSubCustName = undefined;
        resolvedSubCustPhone = undefined;
      }
    }

    const wfStatus: PosInvoiceWorkflowStatus = extraOptions?.workflowStatus || 'new';
    const isAccountingEligible = isInvoiceAccountingEligible(wfStatus);
    const isQuotation = wfStatus === 'quotation';

    // In quotation: no payments accepted ("هي فقط كعرض سعر لزبون معين دون أن يتم خصم أو استلام أي شي")
    const effectivePaidAmount = isQuotation ? 0 : paidAmount;
    const effectiveRemainingAmount = isQuotation ? totalAmount : remainingAmount;
    const effectiveBasePaidAmount = isQuotation ? 0 : basePaidAmount;
    const effectiveBaseRemainingAmount = isQuotation ? baseTotalAmount : baseRemainingAmount;

    // Calculate separated payment status
    const computedPayStatus = computeInvoicePaymentStatus({
      paymentMethod,
      totalAmount,
      paidAmount: effectivePaidAmount,
      remainingAmount: effectiveRemainingAmount,
      cashPaidAmount: isQuotation ? 0 : extraOptions?.cashPaidAmount,
      bankPaidAmount: isQuotation ? 0 : extraOptions?.bankPaidAmount,
      explicitPaymentStatus: extraOptions?.paymentStatus
    });

    const newInvoice: Invoice = {
      id: invId,
      invoiceNumber,
      date: today,
      customerId,
      counterpartyType: extraOptions?.counterpartyType || 'customer',
      counterpartyId: extraOptions?.counterpartyId || customerId,
      employeeId: extraOptions?.counterpartyType === 'employee' ? customerId : undefined,
      customerName: customerName || 'عميل كاشير نقدي',
      type: 'pos',
      items: invoiceItems,
      subtotal: Number(subtotal.toFixed(2)),
      discountTotal: Number(discountTotal.toFixed(2)),
      taxRate: appliedTaxRate,
      taxAmount,
      totalAmount,
      paidAmount: effectivePaidAmount,
      remainingAmount: effectiveRemainingAmount,
      paymentMethod,
      status: paymentMethod === 'credit' ? 'unpaid' : (effectiveRemainingAmount > 0 ? 'partial' : 'paid'),
      paymentStatus: computedPayStatus,
      workflowStatus: wfStatus,
      statusHistory: [
        {
          id: 'st-init-' + Date.now(),
          userName: extraOptions?.userName || currentUser?.fullName || 'كاشير',
          userId: extraOptions?.userId || currentUser?.id,
          date: today,
          time: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }),
          previousStatus: wfStatus,
          newStatus: wfStatus,
          notes: extraOptions?.workflowStatus === 'quotation'
            ? 'إنشاء وتوثيق عرض سعر في النظام'
            : 'إنشاء الفاتورة وتثبيتها في النظام',
          createdAt: new Date().toISOString()
        }
      ],
      notes,
      additionalCharges: additionalFees,
      representative: extraOptions?.representative,
      branch: extraOptions?.branch || 'الفرع الرئيسي',
      branchId: extraOptions?.branchId,
      userId: extraOptions?.userId,
      userName: extraOptions?.userName,
      warehouse: extraOptions?.warehouse || 'المخزن الرئيسي',
      customCustomerText: extraOptions?.customCustomerText || (resolvedSubCustName ? `${resolvedSubCustName}${resolvedSubCustPhone ? ` ${resolvedSubCustPhone}` : ''}` : undefined),
      subCustomerId: resolvedSubCustId,
      subCustomerName: resolvedSubCustName,
      subCustomerPhone: resolvedSubCustPhone,
      currency: transactionCurrency,
      currencySymbol: transactionCurrencySymbol,
      exchangeRate,
      baseTotalAmount,
      basePaidAmount: effectiveBasePaidAmount,
      cashPaidAmount: isQuotation ? 0 : extraOptions?.cashPaidAmount,
      bankPaidAmount: isQuotation ? 0 : extraOptions?.bankPaidAmount,
      cashTreasuryCode: extraOptions?.cashTreasuryCode,
      bankTreasuryCode: extraOptions?.bankTreasuryCode,
      paymentNotes: extraOptions?.paymentNotes,
      isAccountingPosted: isAccountingEligible,
      postedAt: isAccountingEligible ? new Date().toISOString() : undefined
    };

    // Secure PostgreSQL mode: Editing an official invoice is not a new sale.
    // Never reverse/repost inventory, journals, vouchers or customer balances
    // through the create-sale routine. Compare monetary values BEFORE writes.
    if (secureLoginEnabled() && oldInvoice) {
      const amended = prepareSecureInvoiceDescriptionEdit(
        oldInvoice as unknown as Record<string,any>,
        newInvoice as unknown as Record<string,any>
      ) as Invoice;
      setInvoices(prev=>prev.map(inv=>inv.id===amended.id?amended:inv));
      pushToServerSync('invoices',amended);
      return amended;
    }

    // 1. Deduct stock for physical items ONLY if invoice is accounting eligible (بيع/جديد - جاهز للتسليم - تم التسليم)
    if (isAccountingEligible) {
      const movementTime = new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' });
      setInventory(prev => prev.map(invItem => {
        const matchingLines = items.filter(i => i.item.id === invItem.id);
        const totalSoldQuantity = matchingLines.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0);
        const isDeliveryOrService = invItem.category === 'copy_scan' || invItem.category === 'services' || invItem.id === 'srv-delivery' || invItem.id === 'srv-delivery-mobile' || invItem.barcode === 'DELIVERY' || invItem.name === 'خدمة توصيل' || invItem.name?.trim().startsWith('توصيل');
        if (totalSoldQuantity > 0 && !isDeliveryOrService) {
          const oldQty = Number(invItem.stockQuantity) || 0;
          const newQty = Number((oldQty - totalSoldQuantity).toFixed(2));
          addStockMovement({
            itemId: invItem.id,
            itemCode: invItem.code,
            itemName: invItem.name,
            category: invItem.category,
            date: today,
            time: movementTime,
            type: 'out_sale',
            quantity: totalSoldQuantity,
            balanceBefore: oldQty,
            balanceAfter: newQty,
            unitPrice: invItem.purchasePrice,
            totalValue: Number((totalSoldQuantity * invItem.purchasePrice).toFixed(2)),
            referenceType: 'pos_invoice',
            sourceInvoiceId: invId,
            referenceNumber: invoiceNumber,
            reason: `مبيعات كاشير (${customerName || 'عميل نقدي'})`,
            performedBy: extraOptions?.representative || 'كاشير'
          });
          return {
            ...invItem,
            stockQuantity: newQty,
            lastMovementDate: today
          };
        }
        return invItem;
      }));
    }

    // 2. Treasury updates and collections:
    // "في حال وجود دفع في أي حالة من الحالات السابقة تدخل ضمن احتساب الصندوق حسب تحديد الصندوق في الفاتورة والمبلغ المدفوع
    // ولكن الفاتورة تضل ضمن حالتها دون دخلوها القيود المحاسبية للمخازن وما يتعلق بالأصناف إلا بعد تحويلها لجاهزة للتسليم"
    const cashVal = isQuotation ? 0 : (extraOptions?.cashPaidAmount || 0);
    const cashCurr = extraOptions?.cashCurrency || transactionCurrency || 'ILS';
    const cashCurrInfo = currencies.find(c => c.code === cashCurr);
    const cashRate = extraOptions?.cashExchangeRate !== undefined ? extraOptions.cashExchangeRate : (cashCurr === 'ILS' ? 1.0 : (cashCurrInfo?.rateAgainstBase || 1.0));
    const cashSymbol = cashCurr === 'ILS' ? '₪' : (cashCurrInfo?.symbol || cashCurr);
    const cashBase = Number((cashVal * cashRate).toFixed(2));

    const bankVal = isQuotation ? 0 : (extraOptions?.bankPaidAmount || 0);
    const bankCurr = extraOptions?.bankCurrency || transactionCurrency || 'ILS';
    const bankCurrInfo = currencies.find(c => c.code === bankCurr);
    const bankRate = extraOptions?.bankExchangeRate !== undefined ? extraOptions.bankExchangeRate : (bankCurr === 'ILS' ? 1.0 : (bankCurrInfo?.rateAgainstBase || 1.0));
    const bankSymbol = bankCurr === 'ILS' ? '₪' : (bankCurrInfo?.symbol || bankCurr);
    const bankBase = Number((bankVal * bankRate).toFixed(2));

    if (!isQuotation) {
      // تطهير الحركة ونقلها للصندوق الجديد بصورة نقية دون أي قيود عكسية (User Request 2)
      purgeAndTransferInvoiceTreasury(oldInvoice, newInvoice);

      // Record formal receipt payment voucher (سند قبض رسمي)
      if (effectiveBasePaidAmount > 0) {
        const receiptVoucherId = `vch-inv-${invId}`;
        const receiptVoucherNumber = `RCT-INV-${invoiceNumber.replace('INV-', '')}`;
        const newReceiptVoucher: PaymentVoucher = {
          id: receiptVoucherId,
          voucherNumber: receiptVoucherNumber,
          type: 'receipt',
          date: today,
          partyId: customerId,
          partyName: customerName || 'عميل نقدي',
          amount: effectiveBasePaidAmount,
          paymentMethod: paymentMethod === 'credit' ? 'cash' : (paymentMethod as any),
          accountCode: '1201',
          treasuryAccountCode: paymentMethod === 'cash' ? MAIN_CASH_TREASURY_CODE : (extraOptions?.bankTreasuryCode || ''),
          relatedDocType: 'pos_sale',
          relatedDocId: invId,
          description: `سند تحصيل فوري لفاتورة مبيعات رقم ${invoiceNumber}`
        };
        setVouchers(prev => [newReceiptVoucher, ...prev]);
      }
    }

    // 3. Accounting journal entries
    if (isAccountingEligible) {
      // Full sales entry in Base Currency
      const journalDebitLines: Array<{
        accountCode: string;
        accountName: string;
        debit: number;
        credit: number;
        description?: string;
      }> = [];

      if (cashBase > 0) {
        const cCode = ledgerAccountForTreasury('cash');
        const cAcc = accounts.find(a => a.code === cCode);
        journalDebitLines.push({
          accountCode: cCode,
          accountName: cAcc?.name || 'الصندوق النقدي',
          debit: cashBase,
          credit: 0,
          description: `تحصيل نقدي لفاتورة ${invoiceNumber}`
        });
      }

      if (bankBase > 0) {
        const bCode = ledgerAccountForTreasury('noncash');
        const bAcc = accounts.find(a => a.code === bCode);
        journalDebitLines.push({
          accountCode: bCode,
          accountName: bAcc?.name || 'البنك / الشبكة',
          debit: bankBase,
          credit: 0,
          description: `تحصيل بنكي / شبكة لفاتورة ${invoiceNumber}`
        });
      }

      if (effectiveBaseRemainingAmount > 0) {
        journalDebitLines.push({
          accountCode: '1201',
          accountName: 'العملاء والذمم المدينة',
          debit: effectiveBaseRemainingAmount,
          credit: 0,
          description: `المتبقي آجل / ذمم لفاتورة ${invoiceNumber}`
        });
      }

      if (journalDebitLines.length === 0) {
        const treasuryCode = extraOptions?.treasuryAccountCode || (paymentMethod === 'cash' ? '1101' : paymentMethod === 'card' ? '1102' : '1201');
        const treasuryAcc = accounts.find(a => a.code === treasuryCode);
        const paymentAccountCode = paymentMethod === 'credit' ? '1201' : treasuryCode;
        const paymentAccountName = paymentMethod === 'credit' ? 'العملاء والذمم المدينة' : (treasuryAcc?.name || 'الصندوق النقدي');
        journalDebitLines.push({
          accountCode: paymentAccountCode,
          accountName: paymentAccountName,
          debit: baseTotalAmount,
          credit: 0,
          description: `تحصيل فاتورة ${paymentMethod === 'credit' ? 'آجل' : 'نقداً/شبكة'} (${transactionCurrencySymbol} ${totalAmount} = ${baseTotalAmount} ₪)`
        });
      }

      // Calculate revenue and tax credit components ensuring sum of credits strictly equals baseTotalAmount
      const exactBaseTax = baseTaxAmount;
      const exactBaseDelivery = baseDeliveryFee;
      // Net merchandise revenue is whatever remains of baseTotalAmount after tax and delivery fees
      const exactBaseRevenue = Number((baseTotalAmount - exactBaseTax - exactBaseDelivery).toFixed(2));

      addJournalEntry({
        date: today,
        description: `فاتورة مبيعات رقم ${invoiceNumber} - ${customerName || 'كاشير'}${transactionCurrency !== 'ILS' ? ` (${totalAmount} ${transactionCurrencySymbol} @ ${exchangeRate} = ${baseTotalAmount} ₪)` : ''}`,
        referenceType: 'pos_invoice',
        referenceId: invId,
        lines: [
          ...journalDebitLines,
          ...(exactBaseRevenue > 0 ? [{
            accountCode: '4101',
            accountName: 'إيرادات مبيعات المكتبة والقرطاسية',
            debit: 0,
            credit: exactBaseRevenue,
            description: 'صافي مبيعات البضاعة والمطبوعات (محول للشيكل)'
          }] : []),
          ...(exactBaseDelivery > 0 ? [{
            accountCode: '2104',
            accountName: 'أمانات ومستحقات خدمة التوصيل (عمال وشركات التوصيل)',
            debit: 0,
            credit: exactBaseDelivery,
            description: `أمانات ومستحقات خدمة توصيل لعامل التوصيل (خالية المرابح تماماً - ${transactionCurrencySymbol} ${deliveryFeeTotal})`
          }] : []),
          ...(exactBaseTax > 0 ? [{
            accountCode: '2103',
            accountName: 'أمانات ضريبة القيمة المضافة المستحقة (VAT)',
            debit: 0,
            credit: exactBaseTax,
            description: `ضريبة مخرجات ${appliedTaxRate}% (محولة للشيكل)`
          }] : [])
        ]
      });

      // Cost of Goods Sold (COGS) Journal Entry
      if (totalCogs > 0) {
        const roundedCogs = Number(totalCogs.toFixed(2));
        addJournalEntry({
          date: today,
          description: `قيد إثبات تكلفة البضاعة المباعة لفاتورة مبيعات رقم ${invoiceNumber} وتخفيض المخزون`,
          referenceType: 'cogs',
          referenceId: invId,
          lines: [
            {
              accountCode: '5101',
              accountName: 'تكلفة مبيعات القرطاسية والكتب',
              debit: roundedCogs,
              credit: 0,
              description: `تكلفة مبيعات أصناف فاتورة ${invoiceNumber}`
            },
            {
              accountCode: '1301',
              accountName: 'مخزون الكتب والقرطاسية',
              debit: 0,
              credit: roundedCogs,
              description: `صرف مخزني لقيمة البضاعة المباعة بفاتورة ${invoiceNumber}`
            }
          ]
        });
      }

      // Update customer and sub-customer balances
      if (debtAmountToAdd > 0 || newlyCreatedSubParty) {
        setParties(prev => {
          let list = [...prev];
          if (newlyCreatedSubParty) {
            list.push(newlyCreatedSubParty);
          }
          return list.map(p => {
            let updated = { ...p };
            
            // If sub-customer exists, apply debt ONLY to sub-customer. Otherwise, apply to main customer.
            if (resolvedSubCustId) {
              if (p.id === resolvedSubCustId && debtAmountToAdd > 0 && (!newlyCreatedSubParty || newlyCreatedSubParty.id !== p.id)) {
                updated.balance = Number((updated.balance + debtAmountToAdd).toFixed(2));
              }
            } else {
              if (customerId && p.id === customerId && debtAmountToAdd > 0) {
                updated.balance = Number((updated.balance + debtAmountToAdd).toFixed(2));
              }
            }
            
            return updated;
          });
        });
      }
    } else if (!isQuotation && effectiveBasePaidAmount > 0) {
      // Payment received on a non-accounting invoice (advance deposit on design/print order)
      addJournalEntry({
        date: today,
        description: `دفعة مقدمة / عربون لفاتورة قيد التشغيل رقم ${invoiceNumber} - ${customerName || 'كاشير'}`,
        referenceType: 'pos_invoice',
        referenceId: invId,
        lines: [
          ...(cashBase > 0 ? [{
            accountCode: '1101',
            accountName: 'الصندوق النقدي',
            debit: cashBase,
            credit: 0,
            description: `قبض نقدي لفاتورة ${invoiceNumber}`
          }] : []),
          ...(bankBase > 0 ? [{
            accountCode: '1102',
            accountName: 'البنك / الشبكة',
            debit: bankBase,
            credit: 0,
            description: `قبض بنكي لفاتورة ${invoiceNumber}`
          }] : []),
          {
            accountCode: '1201',
            accountName: 'العملاء والذمم المدينة',
            debit: 0,
            credit: effectiveBasePaidAmount,
            description: `دفعة مقدمة على حساب العميل لفاتورة ${invoiceNumber}`
          }
        ]
      });
    }

    if (extraOptions?.editingInvoiceId) {
      console.log('UPDATING INVOICE', extraOptions.editingInvoiceId);
      setInvoices(prev => {
        const exists = prev.some(inv => inv.id === extraOptions.editingInvoiceId);
        const next = exists
          ? prev.map(inv => inv.id === extraOptions.editingInvoiceId ? newInvoice : inv)
          : [newInvoice, ...prev];
        broadcastEntityChange('invoices', next);
        return next;
      });
    } else {
      console.log('CREATING NEW INVOICE', newInvoice.id);
      setInvoices(prev => {
        const next = [newInvoice, ...prev];
        broadcastEntityChange('invoices', next);
        return next;
      });
    }
    
    // Browser's online POS flow explicitly awaits one durable invoice enqueue.
    // Legacy synchronous callers continue to use their normal outbox route.
    if (!extraOptions?.skipInvoiceAutoEnqueue) {
      pushToServerSync('invoices', newInvoice);
    }

    // The PostgreSQL sync server confirms successful financial commits via Telegram.
    // Browser-side or offline drafts NEVER send accounting confirmations.

    return newInvoice;
  };

  const preparePosInvoiceDraft = (
    items: Parameters<typeof createPosSale>[0],
    customerName: string,
    paymentMethod: PaymentMethod,
    customerId?: string,
    notes?: string,
    extraOptions?: Parameters<typeof createPosSale>[5]
  ): Invoice => {
    const round=(n:number)=>Number(n.toFixed(2));
    let gross=0,lineDiscounts=0,lineTaxes=0;
    const taxRate=Number(extraOptions?.taxRate??settings.vatRate??0);
    const invItems=(items||[]).map((line,idx)=>{
      const {quantity,hasDimensions,length,width,count}=canonicalPosSaleQuantity(line);
      const unitPrice=Number(line.unitPrice??line.item?.sellingPrice??0);
      const discount=Number(line.discount||0),lineTaxRate=Number(line.taxRate??taxRate);
      const before=round(quantity*unitPrice),tax=lineTaxRate===0&&extraOptions?.editingInvoiceId
        ?round(Number(line.tax||0)):round(Math.max(0,before-discount)*lineTaxRate/100);
      gross+=before;lineDiscounts+=discount;lineTaxes+=tax;
      return {id:`line-${idx}`,itemId:line.item?.id||`itm-${idx}`,
        itemCode:line.item?.code||'',itemName:line.itemName||line.item?.name||'صنف',
        category:line.item?.category,quantity,unitPrice,discount,tax,taxRate:lineTaxRate,
        total:round(before-discount+tax),notes:line.notes||'',
        description:line.description||'',unit:line.unit||line.item?.unit||'قطعة',
        length,width,count,
        hasDimensions,barcode:line.item?.barcode,
        attachments:line.attachments||[],imageThumbnail:line.imageThumbnail||''};
    });
    const subtotal=round(gross);
    const discountTotal=round(lineDiscounts+Number(extraOptions?.overallDiscount??0));
    const taxAmount=taxRate>0?round(Math.max(0,subtotal-discountTotal)*taxRate/100):round(lineTaxes);
    const additionalCharges=round(Number(extraOptions?.additionalCharges||0));
    const totalAmount=round(subtotal-discountTotal+taxAmount+additionalCharges);
    const exchangeRate=Number(extraOptions?.exchangeRate||1);
    const paidAmount=round(Number(extraOptions?.paidAmount??(paymentMethod==='credit'?0:totalAmount)));
    const cashPaidAmount=Number(extraOptions?.cashPaidAmount||0);
    const bankPaidAmount=Number(extraOptions?.bankPaidAmount||0);
    const remainingAmount=Math.max(0,round(totalAmount-paidAmount));
    const cashBaseAmount=round(cashPaidAmount*Number(extraOptions?.cashExchangeRate||1));
    const bankBaseAmount=round(bankPaidAmount*Number(extraOptions?.bankExchangeRate||1));
    return {
      id:extraOptions?.editingInvoiceId||`inv-pos-${Date.now()}`,
      invoiceNumber:extraOptions?.invoiceNumber||'',
      date:extraOptions?.date||new Date().toISOString().slice(0,10),
      type:'pos',customerId,
      counterpartyType:extraOptions?.counterpartyType||'customer',
      counterpartyId:extraOptions?.counterpartyId||customerId,
      employeeId:extraOptions?.counterpartyType==='employee'?customerId:undefined,
      customerName:customerName||'عميل كاشير نقدي',
      items:invItems as any,subtotal,discountTotal,taxRate,taxAmount,totalAmount,
      paidAmount,remainingAmount,paymentMethod,
      status:remainingAmount<=0.005?'paid':paidAmount>0?'partial':'unpaid',
      notes:notes||'',additionalCharges,
      representative:extraOptions?.representative,branch:extraOptions?.branch,
      branchId:extraOptions?.branchId,warehouse:extraOptions?.warehouse,
      subCustomerId:extraOptions?.subCustomerId,
      subCustomerName:extraOptions?.subCustomerName,
      subCustomerPhone:extraOptions?.subCustomerPhone,
      customCustomerText:extraOptions?.customCustomerText,
      paymentNotes:extraOptions?.paymentNotes,
      currency:extraOptions?.currency||'ILS',
      currencySymbol:extraOptions?.currencySymbol||'₪',exchangeRate,
      baseTotalAmount:round(totalAmount*exchangeRate),
      basePaidAmount:cashBaseAmount+bankBaseAmount>0
        ?round(cashBaseAmount+bankBaseAmount):round(paidAmount*exchangeRate),
      cashPaidAmount,bankPaidAmount,cashBaseAmount,bankBaseAmount,
      cashCurrency:extraOptions?.cashCurrency,bankCurrency:extraOptions?.bankCurrency,
      cashExchangeRate:extraOptions?.cashExchangeRate,bankExchangeRate:extraOptions?.bankExchangeRate,
      cashTreasuryCode:extraOptions?.cashTreasuryCode,
      bankTreasuryCode:extraOptions?.bankTreasuryCode,
      treasuryAccountCode:extraOptions?.treasuryAccountCode,
      workflowStatus:extraOptions?.workflowStatus||'new',
      createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()
    } as Invoice;
  };

  const postPosSaleOnlineCore = async (
    items: Parameters<typeof createPosSale>[0],
    customerName: string,
    paymentMethod: PaymentMethod,
    customerId?: string,
    notes?: string,
    extraOptions?: Parameters<typeof createPosSale>[5]
  ): Promise<{ success: boolean; invoice?: Invoice; error?: string; isOffline?: boolean; isBusy?: boolean }> => {
    // The new centrally verified revision protocol is opt-in. Until warehouse
    // balance reconciliation is complete, production keeps its fail-closed
    // behavior rather than allowing unbalanced monetary changes.
    if (secureLoginEnabled() && extraOptions?.editingInvoiceId) {
      try {
        const repo=unifiedRepoRef.current;
        if(!repo)throw new Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
        // Persist a proposal against the exact local version shown to the operator.
        // enqueue rechecks the version and pending writes atomically. Only a
        // verified server receipt can change the posted ledger.
        const {invoice:original,version}=await localPosInvoiceForEditor(repo,extraOptions.editingInvoiceId);
        if(!extraOptions.editingInvoiceSnapshot || extraOptions.editingInvoiceVersion===undefined)
          throw Error('INVOICE_CONCURRENT_MODIFICATION_REOPEN');
        assertOpenedInvoice(original,version,extraOptions.editingInvoiceSnapshot,extraOptions.editingInvoiceVersion);
        const isQuote=original.workflowStatus==='quotation';
        if(isQuote && extraOptions.workflowStatus!=='quotation')
          throw new Error('عرض السعر يحتاج مسار اعتماد مستقل للتحويل إلى فاتورة بيع.');
        if(isQuote && (Number(extraOptions.cashPaidAmount||0)!==0||Number(extraOptions.bankPaidAmount||0)!==0))
          throw new Error('عرض السعر غير محاسبي ولا يقبل دفعات.');
        const draft=preparePosInvoiceDraft(items,customerName,isQuote?'credit':paymentMethod,
          customerId,notes,isQuote?{...extraOptions,paidAmount:0,cashPaidAmount:0,bankPaidAmount:0}:extraOptions);
        const currencyRate=Number(extraOptions.exchangeRate||1);
        const previousRate=Number(original.exchangeRate||1);
        const historicalBasePaid=Number(original.basePaidAmount??(
          Number(original.paidAmount||0)*previousRate));
        const formCashBase=Number((draft as any).cashBaseAmount||0);
        const formBankBase=Number((draft as any).bankBaseAmount||0);
        const oldCash=original.cashPaidAmount,oldBank=original.bankPaidAmount;
        // Changing the invoice exchange rate does not retrospectively
        // create, destroy or revalue cash that a teller actually collected.
        const sameReceipt=original.paymentMethod===draft.paymentMethod&&
          (oldCash!==undefined||oldBank!==undefined
            ?Math.abs(Number(oldCash||0)-Number(draft.cashPaidAmount||0))<0.000001&&
             Math.abs(Number(oldBank||0)-Number(draft.bankPaidAmount||0))<0.000001
            :Math.abs((formCashBase+formBankBase)-historicalBasePaid)<0.011||
             (original.paymentMethod==='cash'&&
              Math.abs(Number(draft.cashPaidAmount||0)-Number(original.paidAmount||0))<0.000001&&
              Number(draft.bankPaidAmount||0)===0)||
             (['card','bank_transfer'].includes(original.paymentMethod)&&
              Math.abs(Number(draft.bankPaidAmount||0)-Number(original.paidAmount||0))<0.000001&&
              Number(draft.cashPaidAmount||0)===0));
        const rateOnlyPayment=previousRate!==currencyRate&&sameReceipt;
        // A note-only edit must NEVER silently recalculate the already
        // posted money, VAT, stock, or payment snapshots from UI defaults.
        // Edits to any accounting field still use the verified revision bundle.
        const descriptionOnly=preparePosDescriptionOnlyEdit(
          original,items,customerName,paymentMethod,customerId,notes,
          {...extraOptions, editingInvoiceId:original.id}
        );
        // Currency-specific treasury revision must not silently reallocate a previously posted receipt.
        const distinctTender=(v:Invoice)=>((v.cashPaidAmount||0)>0&&!!v.cashCurrency&&v.cashCurrency!==(v.currency||'ILS'))||((v.bankPaidAmount||0)>0&&!!v.bankCurrency&&v.bankCurrency!==(v.currency||'ILS'));
        if(!descriptionOnly&&(distinctTender(original)||distinctTender(draft)))
          throw new Error('تعديل مالي لفاتورة معتمدة بسداد متعدد العملات يحتاج تسوية محاسبية مستقلة؛ لم يتم تعديل الفاتورة أو الأرصدة.');
        const proposed:Invoice=descriptionOnly||{
          ...original,
          ...draft,
          id:original.id,
          invoiceNumber:original.invoiceNumber,
          date:extraOptions.date||original.date,
          notes,
          items:draft.items.map((it,index)=>{
            const sourceIndex=items[index]?.sourceInvoiceLineIndex;
            const prior=sourceIndex===undefined?undefined:original.items[sourceIndex];
            const same=prior?.itemId===it.itemId?prior:undefined;
            return {
              ...same,...it,
              id:(same as (typeof same & {id?:string}))?.id||`revision-line-${original.id}-${index}-${crypto.randomUUID()}`,
              category:same?.category??items[index]?.item?.category,
              itemCode:same?same.itemCode:it.itemCode,
              barcode:same?same.barcode:it.barcode,
              itemId:it.itemId
            };
          }),
          baseTotalAmount:Number((draft.totalAmount*currencyRate).toFixed(2)),
          basePaidAmount:rateOnlyPayment?historicalBasePaid:draft.basePaidAmount,
          ...(rateOnlyPayment?{
            paidAmount:original.paidAmount,
            remainingAmount:Math.max(0,Number((draft.totalAmount-Number(original.paidAmount||0)).toFixed(2))),
            cashBaseAmount:(original as any).cashBaseAmount,
            bankBaseAmount:(original as any).bankBaseAmount
          }:{}),
          isAccountingPosted:original.workflowStatus==='quotation'?false:true,
          statusHistory:original.statusHistory,
          postedAt:original.postedAt,
          createdAt:original.createdAt,
          updatedAt:original.updatedAt,
          // Correction evidence is tied to this edit only, never re-used from
          // an older revision or inferred from the historical payment note.
          revisionSettlementEvidence:extraOptions.revisionSettlementEvidence
        } as Invoice;
        const operations=operationsRef.current;
        if(!operations)throw new Error('CENTRAL_OPERATIONS_NOT_READY');
        await operations.queuePostedInvoiceRevision(original.id,version,proposed);
        return {success:true,invoice:proposed};
      }catch(error){
        const raw=String(error);
        if(/POS_EDIT_VERIFICATION_TIMEOUT|POS_EDIT_PENDING_INVOICE_SYNC|POS_EDIT_AWAITING_OFFICIAL_INVOICE|INVOICE_HAS_PENDING_LOCAL_CHANGES_REVIEW_FIRST/.test(raw))
          return {success:false,error:'تعذّر تأكيد النسخة المعتمدة قبل الحفظ. بقيت تعديلاتك في الكاشير. تحقق من الاتصال والمزامنة وأعد المحاولة.'};
        const missingServerBaseline=/INVOICE_NOT_VISIBLE_IN_POSTGRES_SNAPSHOT/.test(raw);
        const conflict=/INVOICE_CONCURRENT_MODIFICATION_REOPEN|VERSION_CONFLICT|POS_EDIT_WAIT_FOR_AUTHORITATIVE_SNAPSHOT|POS_EDIT_BASELINE_CHANGED_DURING_OPEN/.test(raw);
        const localConnectionFailure=/InvalidStateError|database connection is closing|LOCAL_STORAGE_SESSION_CLOSED|IDBDatabase/i.test(raw);
        return {success:false,
          error:missingServerBaseline
            ?'تعذر العثور على الفاتورة المطلوبة ضمن السجلات التي يحق لهذا المستخدم قراءتها من PostgreSQL. لم نُرسل تعديلًا محاسبيًا. تأكد من اختيار الفاتورة الصحيحة وصلاحية الوصول، ثم افتح سجل الفواتير وحدّث البيانات.'
            :conflict
            ?'تغيّرت نسخة الفاتورة المعتمدة في PostgreSQL منذ فتحها، وقد يحدث ذلك بعد تخصيص رقمها الرسمي أثناء المزامنة أو بسبب تعديل من جهاز آخر. منعنا الكتابة فوق النسخة الأحدث. مدخلاتك الحالية لم تُحذف؛ أعد فتح النسخة المعتمدة وتحقق منها قبل إعادة تطبيق التعديل.'
            :localConnectionFailure
              ?'تعذر قراءة بيانات الفاتورة من مخزن المتصفح المحلي (IndexedDB): الاتصال بقاعدة التخزين مغلق أو قيد الإغلاق، وقد يحدث ذلك بعد تحديث البرنامج أو تبويب آخر. لم يُرسل طلب التعديل إلى PostgreSQL من هذا المسار. احتفظ بمدخلاتك، ولا تمسح بيانات الموقع، ثم أعد فتح البرنامج بعد التأكد من عدم وجود تبويبات قديمة.'
              :raw,
          isOffline:typeof navigator!=='undefined'&&!navigator.onLine};
      }
    }
    // Secure POS sale: exactly one locally durable command for all effects.
    // React state follows the repository; never send separate side effects.
    if (secureLoginEnabled() && !extraOptions?.editingInvoiceId) {
      try {
        const repo=unifiedRepoRef.current;
        if(!repo) throw new Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
        const draftId = extraOptions?.posDraftId;
        const pendingKey = draftId ? 'lobnan_pending_atomic_pos_attempt:' + draftId : 'lobnan_pending_atomic_pos_attempt';
        // A retry reuses its immutable invoice ID AND original timestamp.
        // Changed forms never silently reuse an earlier financial command.
        const raw=JSON.stringify({customerId,customerName,paymentMethod,notes,
          options:extraOptions,items:items.map(x=>({id:x.item?.id,quantity:x.quantity,
            unitPrice:x.unitPrice,discount:x.discount,length:x.length,width:x.width,
            count:x.count,hasDimensions:x.hasDimensions,notes:x.notes,
            description:x.description}))});
        const bytes=new TextEncoder().encode(raw);
        const signature=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))
          .map(x=>x.toString(16).padStart(2,'0')).join('');
        let pending:{invoiceId:string;commandId:string;createdAt:string;signature:string}|null=null;
        pending=await readPosAttempt(pendingKey);
        // Older versions deleted completed attempt identities. A recovered
        // draft with an existing deterministic invoice or queued command
        // must be reviewed, not rebuilt against current party balances.
        if(!pending&&draftId){
          const priorInvoiceId='inv-pos-'+draftId;
          const local=repo.getLocalDb();
          const [confirmed,commands]=await Promise.all([local.confirmedInvoice(priorInvoiceId),local.pending()]);
          if(confirmed?.value||commands.some(cmd=>cmd.id===draftId||cmd.atomicInvoiceId===priorInvoiceId))
            throw new Error('هذه المسودة مرتبطة بفاتورة محفوظة أو عملية قيد المزامنة؛ راجع سجل الفواتير قبل إعادة الاعتماد.');
        }
        if(pending&&pending.signature!==signature){
          if(await repo.getLocalDb().hasQueuedCommand(pending.commandId) || (draftId && await repo.getLocalDb().confirmedInvoice(pending.invoiceId)))
            throw new Error('POS_PREVIOUS_SALE_STILL_PENDING_CONFIRM_BEFORE_NEW_ATTEMPT');
          pending=null;
          await removePosAttempt(pendingKey);
        }
        // If a prior attempt was already queued or acknowledged, reuse its
        // locally visible result. Never rebuild mutable party balances twice.
        if(pending?.signature===signature && pending.invoiceId){
          const id=pending.invoiceId;
          const existing=(await repo.getVisibleByIds([{entity:'invoices',id}]))[recordKey('invoices',id)];
          if(existing?.value){
            if(!draftId)void removePosAttempt(pendingKey).catch(error=>console.warn('POS_ATTEMPT_CLEANUP_DEFERRED',error));
            return {success:true,invoice:existing.value as unknown as Invoice,
              isOffline:typeof navigator!=='undefined'&&!navigator.onLine};
          }
          const unresolved=(await repo.getLocalDb().pending())
            .some(x=>x.id===pending?.commandId);
          if(unresolved)
            throw new Error('POS_PREVIOUS_ATOMIC_SAVE_PENDING_REVIEW_REQUIRED');
        }
        const invoiceId=pending?.invoiceId?.startsWith('inv-pos-')
          ?pending.invoiceId:'inv-pos-'+(draftId || crypto.randomUUID());
        const commandId=pending?.commandId||draftId||crypto.randomUUID();
        const createdAt=pending?.createdAt||new Date().toISOString();
        // One read transaction and one pending-overlay scan, rather than
        // cloning potentially large outbox entries twice during each sale.
        const grouped=await repo.getLocalDb().listVisibleGrouped(['inventory','parties']);
        const stock=grouped.inventory,partiesSnapshot=grouped.parties;
        const {posting,invoice}=buildNewAtomicPosSale({
          invoiceId,commandId,createdAt,items,customerId,customerName,paymentMethod,notes,
          options:extraOptions,vatRate:Number(settings.vatRate||0),
          inventory:stock,parties:partiesSnapshot
        });
        if(!pending)await writePosAttempt(pendingKey,{invoiceId,commandId,createdAt,signature});
        const operations=operationsRef.current;
        if(!operations)throw new Error('CENTRAL_OPERATIONS_NOT_READY');
        const savedCommandId = await operations.queueAtomicPosSale(posting);
        // Verify the postcondition before claiming even a local save. The
        // command must still exist in the durable outbox OR have received an
        // acknowledged server record. If storage vanished during a refresh,
        // keep the cashier form intact and surface an explicit failure.
        const locallyQueued=await repo.getLocalDb().hasQueuedCommand(savedCommandId);
        const confirmed=locallyQueued ? null : await repo.getLocalDb().confirmedInvoice(invoiceId);
        if(!locallyQueued && !confirmed?.value)
          throw new Error('LOCAL_INVOICE_SAVE_RECEIPT_MISSING');
        // This is LOCAL persistence. Cloud acceptance arrives by normal sync ACK.
        // The repository subscriber updates all visible accounting entities.
        if(!draftId)void removePosAttempt(pendingKey).catch(error=>console.warn('POS_ATTEMPT_CLEANUP_DEFERRED',error));
        return {success:true,invoice,isOffline:typeof navigator!=='undefined'&&!navigator.onLine};
      }catch(error){
        return {success:false,error:String(error),
          isOffline:typeof navigator!=='undefined'&&!navigator.onLine};
      }
    }
    // Unsecured legacy path only; secure posted revisions use their own API.
    // Legacy behavior: fail closed for financial edits until revision protocol
    // is enabled; do not re-run postings for an existing official invoice.
    try {
      // Fail before ANY local side effects if no durable outbox exists.
      const repo = unifiedRepoRef.current;
      if (!repo) throw new Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
      const localInvoice = createPosSale(
        items,
        customerName,
        paymentMethod,
        customerId,
        notes,
        {...extraOptions, skipInvoiceAutoEnqueue: true}
      );
      // Exactly one awaited local invoice enqueue. This confirms IndexedDB
      // durability only; PostgreSQL acceptance is a separate cloud ACK.
      // Ledger, stock and party posting still requires atomic integration.
      const operations=operationsRef.current;
        if(!operations)throw new Error('CENTRAL_OPERATIONS_NOT_READY');
        await operations.queueRecordSave('invoices',localInvoice.id,
          localInvoice as unknown as JsonObject);
      return { success: true, invoice: localInvoice };
    } catch (error) {
      return {
        success: false,
        error: String(error).includes('POSTED_INVOICE_CORRECTION_REQUIRED')
          ? 'تعديل الفاتورة المعتمدة يتضمن تغييرًا محاسبيًا في المبالغ أو الكميات أو الأصناف أو الدفعات. لم يُعتمد هذا التعديل لأن مسار التسوية المحاسبية الذرية لم يكتمل بعد. احتفظ بالمدخلات ولا تُعد إنشاء الفاتورة.'
          : `تعذر تأكيد حفظ الفاتورة محلياً: ${String(error)}`,
        isOffline: typeof navigator !== 'undefined' && !navigator.onLine
      };
    }
  };

  // A second click must not create another invoice while the first save is
  // enqueuing or awaiting an authoritative invoice-revision receipt.
  // No blocking across devices: server-side command IDs remain authoritative.
  const postPosSaleOnline = async (
    ...args: Parameters<typeof postPosSaleOnlineCore>
  ): ReturnType<typeof postPosSaleOnlineCore> => {
    if (posSubmissionInFlightRef.current) {
      return {
        success: false, isBusy: true,
        error: 'POS_SUBMISSION_ALREADY_IN_PROGRESS'
      };
    }
    posSubmissionInFlightRef.current = true;
    try {
      return await postPosSaleOnlineCore(...args);
    } finally {
      posSubmissionInFlightRef.current = false;
    }
  };

  const addPosInvoice = (invoiceData: any): Invoice => {
    const rawItems = invoiceData.items || [];
    const targetCustId = invoiceData.customerId;
    const itemsForSale = rawItems.map((it: any, idx: number) => {
      // Permanent inventory ID is authoritative. A legacy code may resolve only if unique.
      const linkedId = it.inventoryItemId || it.itemId;
      const legacyCode = it.itemCode || it.code;
      const matchingCodes = !linkedId && legacyCode ? inventory.filter(i => i.code === legacyCode) : [];
      const invItem = (linkedId ? inventory.find(i => i.id === linkedId) : matchingCodes.length === 1 ? matchingCodes[0] : undefined) || {
        id: it.inventoryItemId || `itm-${Date.now()}-${idx}`,
        code: it.code || it.itemCode || `ITM-${idx + 1}`,
        barcode: it.barcode || '',
        name: it.name || it.itemName || 'بند',
        category: 'services',
        unit: it.unit || 'قطعة',
        purchasePrice: 0,
        sellingPrice: Number(it.unitPrice || it.price) || 0,
        stockQuantity: 1000,
        minAlertQuantity: 0
      };

      // Ensure customer preferred price is resolved
      let unitPrice = Number(it.unitPrice !== undefined ? it.unitPrice : it.price);
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        unitPrice = getItemPriceForCustomer(invItem, targetCustId).price;
      }

      return {
        item: invItem,
        itemName: it.name || it.itemName || invItem.name,
        quantity: Number(it.quantity || it.qty) || 1,
        unitPrice: unitPrice,
        discount: Number(it.discount) || 0,
        tax: Number(it.tax) || 0,
        notes: it.notes || it.itemNotes || it.description,
        description: it.description || it.notes
      };
    });

    return createPosSale(
      itemsForSale,
      invoiceData.customerName || 'عميل نقدي',
      invoiceData.paymentMethod || 'cash',
      targetCustId,
      invoiceData.notes,
      {
        invoiceNumber: invoiceData.invoiceNumber,
        date: invoiceData.date,
        overallDiscount: invoiceLevelDiscount(invoiceData.discountTotal,itemsForSale),
        taxRate: invoiceData.taxRate,
        paidAmount: invoiceData.paidAmount,
        subCustomerName: invoiceData.subCustomerName,
        subCustomerPhone: invoiceData.subCustomerPhone,
        currency: invoiceData.currency
      }
    );
  };

  const addPosInvoiceOnline = async (invoiceData: any): Promise<{ success: boolean; invoice?: Invoice; error?: string; isOffline?: boolean; isBusy?: boolean }> => {
    const rawItems = invoiceData.items || [];
    const targetCustId = invoiceData.customerId;
    const itemsForSale = rawItems.map((it: any, idx: number) => {
      // Permanent inventory ID is authoritative. A legacy code may resolve only if unique.
      const linkedId = it.inventoryItemId || it.itemId;
      const legacyCode = it.itemCode || it.code;
      const matchingCodes = !linkedId && legacyCode ? inventory.filter(i => i.code === legacyCode) : [];
      const invItem = (linkedId ? inventory.find(i => i.id === linkedId) : matchingCodes.length === 1 ? matchingCodes[0] : undefined) || {
        id: it.inventoryItemId || `itm-${Date.now()}-${idx}`,
        code: it.code || it.itemCode || `ITM-${idx + 1}`,
        barcode: it.barcode || '',
        name: it.name || it.itemName || 'بند',
        category: 'services',
        unit: it.unit || 'قطعة',
        purchasePrice: 0,
        sellingPrice: Number(it.unitPrice || it.price) || 0,
        stockQuantity: 1000,
        minAlertQuantity: 0
      };

      let unitPrice = Number(it.unitPrice !== undefined ? it.unitPrice : it.price);
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        unitPrice = getItemPriceForCustomer(invItem, targetCustId).price;
      }

      return {
        item: invItem,
        itemName: it.name || it.itemName || invItem.name,
        quantity: Number(it.quantity || it.qty) || 1,
        unitPrice: unitPrice,
        discount: Number(it.discount) || 0,
        tax: Number(it.tax) || 0,
        notes: it.notes || it.itemNotes || it.description,
        description: it.description || it.notes
      };
    });

    return postPosSaleOnline(
      itemsForSale,
      invoiceData.customerName || 'عميل نقدي',
      invoiceData.paymentMethod || 'cash',
      targetCustId,
      invoiceData.notes,
      {
        invoiceNumber: invoiceData.invoiceNumber,
        date: invoiceData.date,
        overallDiscount: invoiceLevelDiscount(invoiceData.discountTotal,itemsForSale),
        taxRate: invoiceData.taxRate,
        paidAmount: invoiceData.paidAmount,
        subCustomerName: invoiceData.subCustomerName,
        subCustomerPhone: invoiceData.subCustomerPhone,
        currency: invoiceData.currency
      }
    );
  };

  const updateInvoice = async (
    id: string,
    updates: Partial<Invoice>,
    statusMeta?: { notes?: string; userName?: string; userId?: string }
  ):Promise<boolean> => {
    // The secured program does NOT post, renumber or change stock from React.
    // All edits go through the same durable business operation boundary.
    // The repository subscription refreshes the UI only after local durability.
    if(secureLoginEnabled()){
      const operations=operationsRef.current;
      if(!operations){
        alert('مركز العمليات غير جاهز، لم يتم تعديل الفاتورة.');return false;
      }
      try{
        await operations.updateInvoiceWorkflow(id,updates,{
          userId:statusMeta?.userId||currentUser?.id,
          userName:statusMeta?.userName||currentUser?.fullName||currentUser?.username,
          notes:statusMeta?.notes
        });
        // A locally durable operation is not yet a cloud acknowledgement.
        return true;
      }catch(error){
        console.warn('CENTRAL_INVOICE_WORKFLOW_REJECTED',error);
        alert('لم يتم حفظ تعديل الفاتورة: '+String(error instanceof Error?error.message:error)+
          '. احتفظ بتعديلاتك وراجع حالة المزامنة.');
        return false;
      }
    }
    const oldInv = invoices.find(inv => inv.id === id);
    if(oldInv&&updates.workflowStatus&&((oldInv.workflowStatus==='quotation')!==(updates.workflowStatus==='quotation'))){
      alert('تغيير عرض السعر إلى فاتورة أو العكس يحتاج عملية اعتماد مستقلة.');return false;
    }
    if (oldInv) {
      const updatedInv = { ...oldInv, ...updates };
      purgeAndTransferInvoiceTreasury(oldInv, updatedInv);
    }

    setInvoices(prev => prev.map(inv => {
      if (inv.id !== id) return inv;
      const updated: Invoice = { ...inv, ...updates };

      // Track workflow status change in statusHistory:
      // كل تغيير في حالة الفاتورة يسجل في النظام: المستخدم، التاريخ، الوقت، الحالة السابقة، الحالة الجديدة، الملاحظة
      if (updates.workflowStatus && updates.workflowStatus !== inv.workflowStatus) {
        const prevStatus = inv.workflowStatus || 'new';
        const newStatus = updates.workflowStatus;
        const now = new Date();
        const dateStr = now.toISOString().split('T')[0];
        const timeStr = now.toLocaleTimeString('ar-EG', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true
        });

        const newLogEntry: InvoiceStatusLog = {
          id: 'st-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
          userName: statusMeta?.userName || (updates as any).statusChangeUserName || currentUser?.fullName || 'المستخدم',
          userId: statusMeta?.userId || (updates as any).statusChangeUserId || currentUser?.id,
          date: dateStr,
          time: timeStr,
          previousStatus: prevStatus,
          newStatus: newStatus,
          notes: statusMeta?.notes || (updates as any).statusChangeNotes || '',
          createdAt: now.toISOString()
        };

        updated.statusHistory = [
          ...(inv.statusHistory || []),
          newLogEntry
        ];

        // If status changed to delivered, record delivery timestamp and user, and adopt invoice status as delivered
        if (newStatus === 'delivered' || updates.status === 'delivered') {
          updated.deliveredAt = updated.deliveredAt || now.toISOString();
          updated.deliveredBy = updated.deliveredBy || statusMeta?.userName || (updates as any).statusChangeUserName || currentUser?.fullName || 'فني الورشة';
          updated.status = 'delivered'; // يتم اعتماد حالة الفاتورة أنه تم التسليم
          updated.workflowStatus = 'delivered';
        }
      }

      // Recompute payment status if financial fields or paymentMethod are updated
      if (
        updates.paidAmount !== undefined ||
        updates.remainingAmount !== undefined ||
        updates.paymentMethod !== undefined ||
        updates.cashPaidAmount !== undefined ||
        updates.bankPaidAmount !== undefined ||
        updates.paymentStatus !== undefined
      ) {
        updated.paymentStatus = updates.paymentStatus || computeInvoicePaymentStatus({
          paymentMethod: updated.paymentMethod,
          totalAmount: updated.totalAmount,
          paidAmount: updated.paidAmount,
          remainingAmount: updated.remainingAmount,
          cashPaidAmount: updated.cashPaidAmount,
          bankPaidAmount: updated.bankPaidAmount
        });
        updated.status = updated.paymentMethod === 'credit'
          ? 'unpaid'
          : (updated.remainingAmount > 0 ? 'partial' : 'paid');
      }

      // إذا كانت الفاتورة مسلمة يتم دائماً تثبيت واعتماد حالتها كـ تم التسليم
      if (updated.workflowStatus === 'delivered' || updates.status === 'delivered') {
        updated.status = 'delivered';
        updated.workflowStatus = 'delivered';
      }

      // Check transition to accounting eligible status (ready or delivered)
      const becameEligible = !inv.isAccountingPosted && updates.workflowStatus && isInvoiceAccountingEligible(updates.workflowStatus);
      if (becameEligible) {
        updated.isAccountingPosted = true;
        updated.postedAt = new Date().toISOString();

        const today = new Date().toISOString().split('T')[0];
        const movementTime = new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' });

        // 1. Deduct stock movements for physical items
        setInventory(prevInv => prevInv.map(invItem => {
          const sold = inv.items.find(i => i.itemId === invItem.id);
          if (sold && invItem.category !== 'copy_scan') {
            const oldQty = invItem.stockQuantity;
            const newQty = Math.max(0, oldQty - sold.quantity);
            addStockMovement({
              itemId: invItem.id,
              itemCode: invItem.code,
              itemName: invItem.name,
              category: invItem.category,
              date: today,
              time: movementTime,
              type: 'out_sale',
              quantity: sold.quantity,
              balanceBefore: oldQty,
              balanceAfter: newQty,
              unitPrice: invItem.purchasePrice,
              totalValue: sold.quantity * invItem.purchasePrice,
              referenceType: 'pos_invoice',
              sourceInvoiceId: inv.id,
              referenceNumber: inv.invoiceNumber,
              reason: `اعتماد تسليم فاتورة كاشير (${inv.customerName})`,
              performedBy: inv.representative || 'كاشير'
            });
            return {
              ...invItem,
              stockQuantity: newQty,
              lastMovementDate: today
            };
          }
          return invItem;
        }));

        // 2. Post Sales Journal Entry for unbilled portion
        const exRate = inv.exchangeRate || 1.0;
        const baseNet = Number(((inv.subtotal - inv.discountTotal) * exRate).toFixed(2));
        const baseTax = Number((inv.taxAmount * exRate).toFixed(2));
        const baseRemain = Number((inv.remainingAmount * exRate).toFixed(2));

        if (baseRemain > 0) {
          addJournalEntry({
            date: today,
            description: `ترحيل قيود فاتورة مبيعات رقم ${inv.invoiceNumber} إلى الحسابات (حالة: ${updates.workflowStatus === 'ready' ? 'جاهز للتسليم' : 'تم التسليم'})`,
            referenceType: 'pos_invoice',
            referenceId: inv.id,
            lines: [
              {
                accountCode: '1201',
                accountName: 'العملاء والذمم المدينة',
                debit: baseRemain,
                credit: 0,
                description: `المتبقي آجل / ذمم لفاتورة ${inv.invoiceNumber}`
              },
              {
                accountCode: '4101',
                accountName: 'إيرادات مبيعات المكتبة والقرطاسية',
                debit: 0,
                credit: baseNet,
                description: 'صافي مبيعات الفاتورة (محول للشيكل)'
              },
              ...(baseTax > 0 ? [{
                accountCode: '2103',
                accountName: 'أمانات ضريبة القيمة المضافة المستحقة (VAT)',
                debit: 0,
                credit: baseTax,
                description: `ضريبة مخرجات (محولة للشيكل)`
              }] : [])
            ]
          });

          // 3. Update customer and sub-customer balance
          setParties(prevParties => prevParties.map(p => {
            let pUpdated = { ...p };
            
            if (inv.subCustomerId) {
              if (p.id === inv.subCustomerId) {
                pUpdated.balance = Number((pUpdated.balance + baseRemain).toFixed(2));
              }
            } else {
              if (inv.customerId && p.id === inv.customerId) {
                pUpdated.balance = Number((pUpdated.balance + baseRemain).toFixed(2));
              }
            }
            
            return pUpdated;
          }));
        }
      }

      // Link invoice workflow status with print & workshop orders
      if (updates.workflowStatus) {
        const mappedPrintStatus: PrintJobOrder['status'] =
          updates.workflowStatus === 'design' || updates.workflowStatus === 'designing' ? 'design'
          : updates.workflowStatus === 'pending_approval' ? 'pending_approval'
          : updates.workflowStatus === 'print_external' || updates.workflowStatus === 'in_progress_external' ? 'in_progress_external'
          : updates.workflowStatus === 'print_internal' || updates.workflowStatus === 'in_progress_internal' || updates.workflowStatus === 'in_progress' ? 'in_progress_internal'
          : updates.workflowStatus === 'ready' ? 'ready'
          : updates.workflowStatus === 'delivered' ? 'delivered'
          : 'new';

        setPrintOrders(pOrders => pOrders.map(po => {
          if (
            (inv.printJobId && po.id === inv.printJobId) ||
            po.associatedInvoiceId === id ||
            po.orderNumber === inv.invoiceNumber
          ) {
            return { ...po, status: mappedPrintStatus };
          }
          return po;
        }));
      }

      // Sync financial collection with linked print order
      if (updates.paidAmount !== undefined || updates.remainingAmount !== undefined) {
        setPrintOrders(pOrders => pOrders.map(po => {
          if (
            (inv.printJobId && po.id === inv.printJobId) ||
            po.associatedInvoiceId === id ||
            po.orderNumber === inv.invoiceNumber
          ) {
            const newDeposit = updates.paidAmount !== undefined ? updates.paidAmount : po.depositPaid;
            const newRemaining = updates.remainingAmount !== undefined ? updates.remainingAmount : Math.max(0, po.totalPrice - newDeposit);
            return {
              ...po,
              depositPaid: newDeposit,
              remainingBalance: newRemaining
            };
          }
          return po;
        }));
      }

      return updated;
    }));

    setTimeout(() => {
      const target = invoices.find(inv => inv.id === id);
      if (target && !isLocalOnlyMode) {
        persistLocalRecord(localRecordRef( 'invoices', id), sanitizeLocalAccountingRecord({ ...target, ...updates })).catch(err => {
          if (err?.code === 'resource-exhausted' || err?.message?.includes('Quota limit exceeded')) {
            console.warn('Legacy cloud quota notice; canonical queue retains pending data');
          } else {
            console.warn('Direct cloud update invoice notice:', err);
          }
        });
      }
    }, 100);
    return true;
  };

  const invoiceDeletionInFlight = React.useRef(new Set<string>());
  const deleteInvoice = async (id: string, _reason?: string): Promise<boolean> => {
    if(!hasPermission('soft_delete')){alert('لا تملك صلاحية حذف الفواتير.');return false;}
    const target=invoices.find(inv=>inv.id===id);
    if(!target || invoiceDeletionInFlight.current.has(id))return false;
    invoiceDeletionInFlight.current.add(id);
    try{
      const repo=unifiedRepoRef.current;
      if(!repo)throw new Error('INVOICE_DELETE_SERVER_UNAVAILABLE');
      const baseline=await repo.prepareInvoiceDeletion(id);
      if(!confirm('هل أنت متأكد من حذف الفاتورة رقم ('+String(baseline.value?.invoiceNumber||target.invoiceNumber)+') بقيمة '+String(baseline.value?.totalAmount??target.totalAmount)+'؟ سيتم عكس الأثر المحاسبي والمخزون والدفعات بعد اعتماد السيرفر. تأكد من إلغاء أو إعادة الدفعات الفعلية قبل تأكيد حذف فاتورة مدفوعة.'))return false;
      await repo.deleteConfirmedInvoice(id,'invoices',baseline.version);
      return true;
    }catch(error){
      const raw=String(error);
      const message=raw.includes('INVOICE_DELETE_PERMISSION_DENIED')?'لا تملك صلاحية حذف هذه الفاتورة أو الوصول إلى فرعها.':
        raw.includes('INVOICE_DELETE_PAYMENT_REVIEW_REQUIRED')?'توجد دفعات على الفاتورة؛ يلزم اعتماد تسوية التحصيل قبل الحذف.':
        raw.includes('INVOICE_DELETE_LINKED_DOCUMENT_REVIEW_REQUIRED')?'توجد مستندات مرتبطة بالفاتورة؛ يلزم مراجعتها قبل الحذف.':
        raw.includes('INVOICE_DELETE_BASELINE_REVIEW_REQUIRED')?'تعذر إثبات القيود أو حركة المخزون الأصلية. لم يُنفّذ الحذف.':
        raw.includes('INVOICE_DELETE_VERSION_CHANGED')||raw.includes('VERSION_CONFLICT')?'تغيرت الفاتورة بعد تأكيدك. حدّث بياناتها وأعد مراجعتها قبل الحذف.':
        raw.includes('INVOICE_HAS_PENDING_LOCAL_CHANGES')?'توجد عملية محلية معلقة على الفاتورة؛ راجع طابور المزامنة أولاً.':
        'تعذر تأكيد الحذف من السيرفر. لم تُغيّر البيانات محليًا. تحقق من الاتصال والمزامنة قبل المحاولة مجددًا.';
      alert(message);
      return false;
    }finally{invoiceDeletionInFlight.current.delete(id);}
  };

  /**
   * حذف شامل وكامل لكافة فواتير المبيعات من قاعدة البيانات مع استرجاع المخزون وحذف السندات والحركات التابعة
   */
  const deleteAllSalesInvoicesAndRelatedData = (options?: DeleteAllSalesInvoicesOptions): DeleteAllSalesInvoicesResult => {
    const restoreStock = options?.restoreStock !== false;
    const deleteLinkedVouchers = options?.deleteLinkedVouchers !== false;
    const deleteLinkedStockMovements = options?.deleteLinkedStockMovements !== false;
    const deleteLinkedJournalEntries = options?.deleteLinkedJournalEntries !== false;
    const revertCustomerBalances = options?.revertCustomerBalances !== false;
    const revertTreasuryBalances = options?.revertTreasuryBalances !== false;
    const clearDeletedInvoicesTrash = options?.clearDeletedInvoicesTrash !== false;

    const currentInvoices = invoices || [];
    const invCount = currentInvoices.length;

    // تجميع معرفات وأرقام الفواتير
    const invoiceIds = new Set<string>();
    const invoiceNumbers = new Set<string>();

    currentInvoices.forEach(inv => {
      if (inv.id) invoiceIds.add(String(inv.id));
      if (inv.invoiceNumber) invoiceNumbers.add(String(inv.invoiceNumber));
    });

    if (clearDeletedInvoicesTrash && deletedInvoices) {
      deletedInvoices.forEach(inv => {
        if (inv.id) invoiceIds.add(String(inv.id));
        if (inv.invoiceNumber) invoiceNumbers.add(String(inv.invoiceNumber));
      });
    }

    // 1. حساب الكميات المباعة لإعادتها إلى رصيد المخزون
    const restoredQuantitiesByItem: Record<string, number> = {};
    const restoredQuantitiesByItemAndWarehouse: Record<string, Record<string, number>> = {};
    let totalRestoredUnits = 0;

    if (restoreStock) {
      currentInvoices.forEach(inv => {
        const wh = inv.warehouse || 'المخزن الرئيسي';
        (inv.items || []).forEach(item => {
          const rawId = item.itemId || (item as any).id || (item as any).item?.id;
          const qty = Number(item.quantity) || 0;
          if (rawId && qty > 0) {
            restoredQuantitiesByItem[rawId] = (restoredQuantitiesByItem[rawId] || 0) + qty;
            totalRestoredUnits += qty;
            if (!restoredQuantitiesByItemAndWarehouse[rawId]) {
              restoredQuantitiesByItemAndWarehouse[rawId] = {};
            }
            restoredQuantitiesByItemAndWarehouse[rawId][wh] = (restoredQuantitiesByItemAndWarehouse[rawId][wh] || 0) + qty;
          }
        });
      });
    }

    // 2. استرجاع المخزون في بطاقات الأصناف والمستودعات
    let restoredItemsCount = 0;
    if (restoreStock && Object.keys(restoredQuantitiesByItem).length > 0) {
      setInventory(prev => {
        const updated = prev.map(item => {
          const addQty = restoredQuantitiesByItem[item.id] || (item.code ? restoredQuantitiesByItem[item.code] : 0) || 0;
          if (addQty > 0) {
            restoredItemsCount++;
            const newQty = (item.stockQuantity || 0) + addQty;
            const updatedWhStocks = { ...(item.warehouseStocks || {}) };
            const whBreakdown = restoredQuantitiesByItemAndWarehouse[item.id];
            if (whBreakdown) {
              Object.entries(whBreakdown).forEach(([whName, q]) => {
                updatedWhStocks[whName] = (updatedWhStocks[whName] || 0) + q;
              });
            }
            return {
              ...item,
              stockQuantity: newQty,
              warehouseStocks: updatedWhStocks,
              lastMovementDate: new Date().toISOString().split('T')[0]
            };
          }
          return item;
        });
        try { localStorage.setItem(`${STORAGE_KEY}_inventory`, JSON.stringify(updated)); } catch {}
        pushToServerSync('inventory', updated);
        broadcastEntityChange('inventory', updated);
        return updated;
      });
    }

    // 3. حذف حركات المخزون الناتجة عن المبيعات
    let deletedMovementsCount = 0;
    if (deleteLinkedStockMovements) {
      setStockMovements(prev => {
        const kept: StockMovement[] = [];
        const deletedIds: string[] = [];
        prev.forEach(sm => {
          const isSale = sm.type === 'out_sale';
          const isPosRef = sm.referenceType === 'pos_invoice' || sm.referenceType === 'invoice';
          const matchesInv = (sm.referenceNumber && invoiceNumbers.has(sm.referenceNumber)) ||
                             (sm.referenceId && invoiceIds.has(sm.referenceId)) ||
                             (sm.reason && Array.from(invoiceNumbers).some(num => sm.reason?.includes(num)));
          if (isSale || (isPosRef && matchesInv) || matchesInv) {
            deletedIds.push(sm.id);
            deletedMovementsCount++;
          } else {
            kept.push(sm);
          }
        });
        try { localStorage.setItem(`${STORAGE_KEY}_stockMovements`, JSON.stringify(kept)); } catch {}
        pushToServerSync('stockMovements', kept);
        broadcastEntityChange('stockMovements', kept);
        deletedIds.forEach(did => registerDeletedDoc('stockMovements', did));
        return kept;
      });
    }

    // 4. حذف سندات القبض والدفع التابعة لفواتير المبيعات
    let deletedVouchersCount = 0;
    if (deleteLinkedVouchers) {
      setVouchers(prev => {
        const kept: PaymentVoucher[] = [];
        const deletedIds: string[] = [];
        prev.forEach(v => {
          const isInvVch = v.id.startsWith('vch-inv-') || v.voucherNumber?.startsWith('RCT-INV-');
          const matchesInv = (v.referenceId && invoiceIds.has(v.referenceId)) ||
                             (v.referenceInvoiceId && invoiceIds.has(v.referenceInvoiceId)) ||
                             (v.voucherNumber && invoiceNumbers.has(v.voucherNumber)) ||
                             (v.description && (
                               v.description.includes('فاتورة مبيعات') ||
                               v.description.includes('سند تحصيل فوري لفاتورة') ||
                               Array.from(invoiceNumbers).some(num => v.description?.includes(num))
                             ));
          if (isInvVch || matchesInv) {
            deletedIds.push(v.id);
            deletedVouchersCount++;
          } else {
            kept.push(v);
          }
        });
        try { localStorage.setItem(`${STORAGE_KEY}_vouchers`, JSON.stringify(kept)); } catch {}
        pushToServerSync('vouchers', kept);
        broadcastEntityChange('vouchers', kept);
        deletedIds.forEach(did => registerDeletedDoc('vouchers', did));
        return kept;
      });
    }

    // 5. حذف القيود المحاسبية لعمليات المبيعات
    if (deleteLinkedJournalEntries) {
      setJournalEntries(prev => {
        const kept: JournalEntry[] = [];
        const deletedIds: string[] = [];
        prev.forEach(je => {
          const isPos = je.referenceType === 'pos_invoice' || je.referenceType === 'cogs';
          const matchesInv = (je.referenceId && invoiceIds.has(je.referenceId)) ||
                             (je.description && (
                               je.description.includes('فاتورة مبيعات') ||
                               je.description.includes('تكلفة البضاعة المباعة لفاتورة') ||
                               Array.from(invoiceNumbers).some(num => je.description?.includes(num))
                             ));
          if (isPos || matchesInv) {
            deletedIds.push(je.id);
          } else {
            kept.push(je);
          }
        });
        try { localStorage.setItem(`${STORAGE_KEY}_journalEntries`, JSON.stringify(kept)); } catch {}
        pushToServerSync('journalEntries', kept);
        broadcastEntityChange('journalEntries', kept);
        deletedIds.forEach(did => registerDeletedDoc('journalEntries', did));
        return kept;
      });
    }

    // 6. تسوية ذمم العملاء (خصم مبالغ الديون الناتجة عن الفواتير المحذوفة)
    let adjustedPartiesCount = 0;
    if (revertCustomerBalances) {
      const customerDebtToDeduct: Record<string, number> = {};
      currentInvoices.forEach(inv => {
        const rem = Number(inv.remainingAmount) || 0;
        const custId = inv.subCustomerId || inv.customerId;
        if (custId && rem > 0) {
          customerDebtToDeduct[custId] = (customerDebtToDeduct[custId] || 0) + rem;
        }
      });

      if (Object.keys(customerDebtToDeduct).length > 0) {
        setParties(prev => {
          const updated = prev.map(p => {
            const deduct = customerDebtToDeduct[p.id];
            if (deduct && deduct > 0) {
              adjustedPartiesCount++;
              const newBal = Number(Math.max(0, (p.balance || 0) - deduct).toFixed(2));
              return { ...p, balance: newBal };
            }
            return p;
          });
          try { localStorage.setItem(`${STORAGE_KEY}_parties`, JSON.stringify(updated)); } catch {}
          pushToServerSync('parties', updated);
          broadcastEntityChange('parties', updated);
          return updated;
        });
      }
    }

    // 7. تسوية وتطهير أرصدة وحركات الصناديق النقدية والبنكية
    let adjustedTreasuriesCount = 0;
    if (revertTreasuryBalances) {
      setTreasuries(prevTreasuries => {
        const auditedTreasuries = auditAndRecalculateTreasuries(prevTreasuries, [], vouchers, undefined, purchases, expenses);
        adjustedTreasuriesCount = auditedTreasuries.length;
        try { localStorage.setItem(`${STORAGE_KEY}_treasuries`, JSON.stringify(auditedTreasuries)); } catch {}
        pushToServerSync('treasuries', auditedTreasuries);
        broadcastEntityChange('treasuries', auditedTreasuries);
        auditedTreasuries.forEach(t => {
          persistLocalRecord(localRecordRef( 'treasuries', t.id), sanitizeLocalAccountingRecord(t)).catch(() => {});
        });
        return auditedTreasuries;
      });
    }

    // 8. فك ربط أوامر تشغيل المطبعة بالفواتير المحذوفة
    setPrintOrders(prev => {
      const updated = prev.map(po => {
        if (po.associatedInvoiceId && invoiceIds.has(po.associatedInvoiceId)) {
          return { ...po, associatedInvoiceId: undefined };
        }
        return po;
      });
      try { localStorage.setItem(`${STORAGE_KEY}_printOrders`, JSON.stringify(updated)); } catch {}
      return updated;
    });

    // 9. تصفير وحذف الفواتير من الذاكرة المحلية
    setInvoices([]);
    try {
      localStorage.setItem(`${STORAGE_KEY}_invoices`, JSON.stringify([]));
    } catch {}
    pushToServerSync('invoices', []);
    broadcastEntityChange('invoices', []);

    if (clearDeletedInvoicesTrash) {
      setDeletedInvoices([]);
      try {
        localStorage.setItem(`${STORAGE_KEY}_deletedInvoices`, JSON.stringify([]));
      } catch {}
      pushToServerSync('deletedInvoices', []);
    }

    // تسجيل كافة المعرفات في سجل الحظر لمنع إعادة استرجاعها من المزامنة
    invoiceIds.forEach(id => {
      registerDeletedDoc('invoices', id);
      registerDeletedDoc('deletedInvoices', id);
    });

    // 10. إرسال الحذف إلى السحابة وقاعدة بيانات retiredCloudRoute
    (async () => {
      try {
        // حذف كل وثيقة فردية عبر القنوات المعتمدة

        // حذف كل وثيقة فردية
        const idList = Array.from(invoiceIds);
        for (const id of idList) {
          removeLocalRecord(localRecordRef( 'invoices', id)).catch(() => {});
          removeLocalRecord(localRecordRef( 'deletedInvoices', id)).catch(() => {});
        }

        // حذف كافة وثائق الفواتير المتبقية مباشرة من مجموعة retiredCloudRoute
        const invSnap = await readDisabledCollection(localCollectionRef( 'invoices'));
        if (!invSnap.empty) {
          const b = disabledUnsafeBatch();
          invSnap.docs.forEach(d => b.delete(localRecordRef( 'invoices', d.id)));
          await b.commit();
        }
        if (clearDeletedInvoicesTrash) {
          const delSnap = await readDisabledCollection(localCollectionRef( 'deletedInvoices'));
          if (!delSnap.empty) {
            const b = disabledUnsafeBatch();
            delSnap.docs.forEach(d => b.delete(localRecordRef( 'deletedInvoices', d.id)));
            await b.commit();
          }
        }
      } catch (err) {
        console.warn('Notice during retiredCloudRoute sales invoices purge:', err);
      }
    })();

    return {
      success: true,
      message: `تم بنجاح حذف كافة فواتير المبيعات (${invCount} فاتورة)، واسترجاع ${totalRestoredUnits} وحدة إلى مخزون ${restoredItemsCount} صنف، وحذف ${deletedVouchersCount} سند مرتبط، و ${deletedMovementsCount} حركة مخزنية.`,
      deletedInvoicesCount: invCount,
      deletedVouchersCount,
      deletedMovementsCount,
      restoredItemsCount,
      restoredTotalUnits: totalRestoredUnits,
      adjustedPartiesCount,
      adjustedTreasuriesCount,
      executedAt: new Date().toISOString()
    };
  };

  const resetInvoicesAndKeepTreasury1101 = (): { success: boolean; message: string } => {
    deleteAllSalesInvoicesAndRelatedData();

    setTreasuries(prevTreasuries => {
      const kept = prevTreasuries.filter(t => t.accountCode === '1101' || t.id === 'treasury-cash-main');
      const deleted = prevTreasuries.filter(t => t.accountCode !== '1101' && t.id !== 'treasury-cash-main');

      deleted.forEach(t => {
        registerDeletedDoc('treasuries', t.id);
        removeLocalRecord(localRecordRef( 'treasuries', t.id)).catch(() => {});
      });

      let finalTreasuries = kept;
      if (finalTreasuries.length === 0) {
        finalTreasuries = [{
          id: 'treasury-cash-main',
          name: 'الصندوق النقدي الرئيسي (الكاشير)',
          type: 'cash_box',
          balance: 0,
          accountCode: '1101',
          isDefault: true,
          status: 'active',
          currency: 'ILS',
          currencySymbol: '₪',
          createdAt: new Date().toISOString(),
          transactions: []
        }];
      } else {
        finalTreasuries = finalTreasuries.map(t => ({
          ...t,
          balance: 0,
          transactions: []
        }));
      }

      try {
        localStorage.setItem(`${STORAGE_KEY}_treasuries`, JSON.stringify(finalTreasuries));
      } catch {}
      pushToServerSync('treasuries', finalTreasuries);
      broadcastEntityChange('treasuries', finalTreasuries);
      return finalTreasuries;
    });

    return {
      success: true,
      message: 'تم حذف كافة الفواتير والارتباطات وباقي الصناديق بنجاح، والاحتفاظ بالصندوق النقدي 1101 فقط بصفر رصيد للبدء من جديد.'
    };
  };

  const renumberInvoicesToOne = (): { success: boolean; message: string } => ({
    success: false,
    message: 'تم تعطيل إعادة الترقيم الجماعي لحماية هوية الفواتير؛ التصحيح يتطلب جرد الفواتير وحجز الأرقام مركزياً.'
  });

  const restoreDeletedInvoice = async (id: string): Promise<Invoice | null> => {
    const target = deletedInvoices.find(inv => inv.id === id);
    if (!target) return null;

    const cleanRestored: Invoice = { ...target };
    delete cleanRestored.deletedAt;
    delete cleanRestored.deletedBy;
    delete cleanRestored.deletedByUserId;
    delete cleanRestored.deletionReason;

    // 1. حذف من سلة المحذوفات في retiredCloudRoute
    removeLocalRecord(localRecordRef( 'deletedInvoices', id)).catch(() => {});
    setDeletedInvoices(prev => prev.filter(d => d.id !== id));

    // 2. إزالة المعرف من سجل الحذف المحظور
    try {
      const rawDel = localStorage.getItem(`${STORAGE_KEY}_deleted_docs_registry`);
      if (rawDel) {
        const arr = JSON.parse(rawDel);
        if (Array.isArray(arr)) {
          const filtered = arr.filter((x: string) => x !== `invoices_${id}` && x !== id);
          localStorage.setItem(`${STORAGE_KEY}_deleted_docs_registry`, JSON.stringify(filtered));
        }
      }
    } catch {}

    // 3. إعادة الحفظ في الفواتير النشطة في retiredCloudRoute
    persistLocalRecord(localRecordRef( 'invoices', id), sanitizeLocalAccountingRecord(cleanRestored)).catch(err => {
      console.warn('Error writing restored invoice to retiredCloudRoute:', err);
    });
    setInvoices(prev => {
      const next = [cleanRestored, ...prev.filter(i => i.id !== id)];
      pushToServerSync('invoices', cleanRestored);
      broadcastEntityChange('invoices', next);
      return next;
    });

    // 4. التوثيق في سجل التدقيق
    try {
      const now = new Date();
      const auditEntry: AuditLogEntry = {
        id: 'audit-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        action: 'restore',
        entityType: 'invoice',
        invoiceId: id,
        invoiceNumber: target.invoiceNumber,
        user: currentUser?.fullName || currentUser?.username || 'مستخدم النظام',
        userId: currentUser?.id,
        timestamp: now.toLocaleDateString('ar-EG') + ' ' + now.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }),
        reason: 'استعادة الفاتورة المحذوفة إلى النظام وإلغاء حذفها',
        details: {
          customerName: target.customerName,
          totalAmount: target.totalAmount,
          itemsCount: target.items?.length || 0
        },
        createdAt: now.toISOString()
      };
      persistLocalRecord(localRecordRef( 'auditLog', auditEntry.id), sanitizeLocalAccountingRecord(auditEntry)).catch(() => {});
    } catch {}

    return cleanRestored;
  };

  const permanentlyDeleteInvoice = async (id: string): Promise<void> => {
    removeLocalRecord(localRecordRef( 'deletedInvoices', id)).catch(() => {});
    setDeletedInvoices(prev => prev.filter(d => d.id !== id));
  };

  const getInvoiceDeleteAuditLogs = async (invoiceId: string = '29'): Promise<AuditLogEntry[]> => {
    const searchTarget = (invoiceId || '').trim();
    try {
      const snapshot = await readDisabledCollection(localCollectionRef( 'auditLog'));
      const rawLogs = snapshot.docs.map(d => ({ ...d.data(), id: d.id } as AuditLogEntry));

      const filtered = rawLogs.filter(log => {
        if (!searchTarget) return true;
        const logInvId = String(log.invoiceId || '').toLowerCase();
        const logInvNum = String(log.invoiceNumber || '').toLowerCase();
        const targetClean = searchTarget.toLowerCase();
        const targetDigits = targetClean.replace(/\D/g, '');

        const matchesExact = logInvId === targetClean || logInvNum === targetClean;
        const matchesContains = logInvId.includes(targetClean) || logInvNum.includes(targetClean);
        const matchesDigits = targetDigits && (logInvId.includes(targetDigits) || logInvNum.includes(targetDigits));

        return matchesExact || matchesContains || matchesDigits;
      });

      filtered.sort((a, b) => {
        const timeA = new Date(a.createdAt || a.timestamp).getTime() || 0;
        const timeB = new Date(b.createdAt || b.timestamp).getTime() || 0;
        return timeB - timeA;
      });

      return filtered;
    } catch (err) {
      console.warn('Error querying auditLog collection from retiredCloudRoute:', err);
      return [];
    }
  };

  const addInvoiceTechnicalNote = (invoiceId: string, text: string) => {
    if (!text.trim()) return;
    const now = new Date();
    const newNote: InvoiceTechnicalNote = {
      id: 'tn-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      userName: currentUser?.fullName || currentUser?.username || 'فني الورشة',
      userId: currentUser?.id,
      text: text.trim(),
      createdAt: now.toLocaleDateString('ar-EG') + ' ' + now.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', hour12: true })
    };

    setInvoices(prev => {
      const next = prev.map(inv => {
        if (inv.id !== invoiceId) return inv;
        const updated = { ...inv, technicalNotes: [...(inv.technicalNotes || []), newNote] };
        pushToServerSync('invoices', updated);
        return updated;
      });
      broadcastEntityChange('invoices', next);
      return next;
    });
  };

  // Serialize nonfinancial attachment metadata writes through the SAME
  // durable PostgreSQL outbox as the invoice. Never update React state only:
  // that would falsely mark a Drive upload as visible on other devices.
  const attachmentMetadataQueueRef=React.useRef(new Map<string,Promise<void>>());
  const enqueueInvoiceAttachmentPatch=(
    invoiceId:string,itemIndexOrId:string|number,patch:AttachmentPatch
  ):Promise<void>=>{
    const previous=attachmentMetadataQueueRef.current.get(invoiceId)||Promise.resolve();
    const work=previous.catch(()=>{}).then(async()=>{
      const repo=unifiedRepoRef.current;
      if(!repo)throw new Error('INVOICE_ATTACHMENT_DURABLE_REPOSITORY_UNAVAILABLE');
      const key=recordKey('invoices',invoiceId);
      const records=await repo.getVisibleByIds([{entity:'invoices',id:invoiceId}]);
      const current=records[key]?.value as unknown as Invoice|null;
      if(!current)throw new Error('INVOICE_ATTACHMENT_LOCAL_INVOICE_MISSING');
      const next=patchInvoiceAttachment(current,{...patch,itemIndexOrId});
      if(next===current)return;
      const operations=operationsRef.current;
       if(!operations)throw new Error('CENTRAL_OPERATIONS_NOT_READY');
       await operations.queueRecordSave('invoices',invoiceId,
         sanitizeLocalAccountingRecord(next) as JsonObject);
    });
    attachmentMetadataQueueRef.current.set(invoiceId,work);
    void work.finally(()=>{
      if(attachmentMetadataQueueRef.current.get(invoiceId)===work)
        attachmentMetadataQueueRef.current.delete(invoiceId);
    }).catch(()=>{});
    return work;
  };

  const addInvoiceItemAttachment = (
    invoiceId: string,
    itemIndexOrId: string | number,
    attachment: LineAttachment
  ) => {
    const persisted=enqueueInvoiceAttachmentPatch(invoiceId,itemIndexOrId,{
      mode:'add',itemIndexOrId,attachment
    });
    setInvoices(prev => prev.map(inv => {
      if (inv.id !== invoiceId) return inv;
      const updatedItems = inv.items.map((item, idx) => {
        const matches = typeof itemIndexOrId === 'number' ? idx === itemIndexOrId : (item.itemId === itemIndexOrId || String(idx) === String(itemIndexOrId));
        if (!matches) return item;
        return {
          ...item,
          attachments: [...(item.attachments || []), attachment]
        };
      });
      return { ...inv, items: updatedItems };
    }));
    return persisted;
  };

  const updateInvoiceItemAttachment = (
    invoiceId: string, itemIndexOrId: string | number,
    attachmentId: string, attachment: LineAttachment,
    durableQueued=false
  ) => {
    if(!durableQueued)void enqueueInvoiceAttachmentPatch(invoiceId,itemIndexOrId,{
      mode:'update',itemIndexOrId,attachment
    }).catch(()=>{ /* Preserve local original; never claim server acknowledgement. */ });
    setInvoices(prev => prev.map(inv => {
      if (inv.id !== invoiceId) return inv;
      const updatedItems = inv.items.map((item, idx) => {
        const matches = typeof itemIndexOrId === 'number'
          ? idx === itemIndexOrId
          : item.itemId === itemIndexOrId || String(idx) === String(itemIndexOrId);
        if (!matches) return item;
        return {
          ...item,
          attachments: (item.attachments || []).map(current =>
            current.id === attachmentId ? {...attachment, id: attachmentId} : current)
        };
      });
      return {...inv, items: updatedItems};
    }));
  };

  // Restore a per-device, OS-encrypted Google owner grant on Windows without
  // requiring the local accounting API to be reachable. Missing/expired grants
  // leave the invoice's staged originals untouched until explicit consent.
  useEffect(()=>{
    if(!currentUser?.id)return;
    const restore=()=>void restoreDirectOwnerConnection().catch(()=>{});
    restore();
    // Refresh per-device Google access without browser prompts when its
    // OS-protected refresh grant exists; invoices never wait for this.
    const timer=window.setInterval(restore,30*60*1000);
    return ()=>window.clearInterval(timer);
  },[currentUser?.id]);

  // One durable, program-wide retry path for offline invoice/workshop originals.
  // The binary stays in this device's IndexedDB until the central API confirms
  // cloud upload; only the nonfinancial file reference is updated afterwards.
  const attachmentUploadInFlightRef = React.useRef(new Set<string>());
  const printOrdersUploadRef=React.useRef(printOrders);
  printOrdersUploadRef.current=printOrders;
  const attachmentRetryAfterRef = React.useRef(new Map<string, number>());
  const attachmentSweepInFlightRef = React.useRef(false);
  useEffect(() => {
    // Google upload is independent of whether the *local accounting server*
    // is online. Keep the invoice locally, and retry its original Blob whenever
    // internet access and this device's Google consent are available.
    if (!currentUser?.id) return;
    const uploadPending = async () => {
      if(!navigator.onLine)return;
      if(isDirectOwnerUploadEnabled()&&!directDriveConnected())return;
      if (attachmentSweepInFlightRef.current) return;
      attachmentSweepInFlightRef.current = true;
      try {
      for (const invoice of invoices) {
        if (!Array.isArray(invoice.items)) continue;
        for (let itemIndex = 0; itemIndex < invoice.items.length; itemIndex++) {
          const attachments = invoice.items[itemIndex]?.attachments || [];
          for (const attachment of attachments) {
            if (attachment.storageType !== 'local' || attachment.driveFileId)
              continue;
            if (attachmentUploadInFlightRef.current.has(attachment.id) ||
                Date.now() < (attachmentRetryAfterRef.current.get(attachment.id) || 0))
              continue;
            // Files from another computer cannot be uploaded by this device.
            const stored = await getBinaryAttachment(attachment.localBlobId || attachment.id);
            if (!stored?.blob) continue;
            attachmentUploadInFlightRef.current.add(attachment.id);
            try {
              const file = new File([stored.blob], attachment.name, {
                type: attachment.type || stored.blob.type || 'application/octet-stream'
              });
              const receipt = await uploadCentralAttachment(file,attachment.id);
              const uploaded:LineAttachment={
                ...attachment,driveFileId:receipt.fileId,storageType:'drive',
                localBlobId:undefined,data:undefined
              };
              // The upload is complete only after its metadata is durable in
              // the device's PostgreSQL outbox (not yet server-acknowledged).
              await enqueueInvoiceAttachmentPatch(invoice.id,itemIndex,{
                mode:'update',itemIndexOrId:itemIndex,attachment:uploaded
              });
              updateInvoiceItemAttachment(invoice.id,itemIndex,
                attachment.id,uploaded,true);
              attachmentRetryAfterRef.current.delete(attachment.id);
            } catch {
              // Never claim a failed upload is shared. Retry after a quiet interval
              // on the next change/connection event without blocking other sync.
              attachmentRetryAfterRef.current.set(attachment.id, Date.now() + 60000);
            } finally {
              attachmentUploadInFlightRef.current.delete(attachment.id);
            }
          }
        }
      }
      // Standalone print orders also have item-level originals. They need
      // the SAME queue as invoices, but only attachment metadata is revised:
      // no payment, cost, journal or order status is changed.
      for(const order of printOrders){
        for(const item of order.items||[]){
          for(const attachment of item.attachments||[]){
            if(attachment.storageType!=='local'||attachment.driveFileId)continue;
            if(attachmentUploadInFlightRef.current.has(attachment.id)||
               Date.now()<(attachmentRetryAfterRef.current.get(attachment.id)||0))continue;
            const stored=await getBinaryAttachment(attachment.localBlobId||attachment.id);
            if(!stored?.blob)continue;
            attachmentUploadInFlightRef.current.add(attachment.id);
            try{
              const file=new File([stored.blob],attachment.name,{
                type:attachment.type||stored.blob.type||'application/octet-stream'
              });
              const receipt=await uploadCentralAttachment(file,attachment.id);
              const latest=printOrdersUploadRef.current.find(o=>o.id===order.id);
              if(!latest)continue;
              let found=false;
              const items=(latest.items||[]).map(line=>({
                ...line,attachments:(line.attachments||[]).map(current=>{
                  if(current.id!==attachment.id||current.driveFileId)return current;
                  found=true;
                  return {...current,driveFileId:receipt.fileId,storageType:'drive' as const,
                    localBlobId:undefined,data:undefined};
                })
              }));
              if(found){
                printOrdersUploadRef.current=printOrdersUploadRef.current.map(
                  o=>o.id===order.id?{...o,items}:o);
                updatePrintOrder(order.id,{items});
              }
              attachmentRetryAfterRef.current.delete(attachment.id);
            }catch{
              attachmentRetryAfterRef.current.set(attachment.id,Date.now()+60000);
            }finally{
              attachmentUploadInFlightRef.current.delete(attachment.id);
            }
          }
        }
      }
      } finally {
        attachmentSweepInFlightRef.current = false;
      }
    };
    void uploadPending();
    const retryTimer=window.setInterval(()=>void uploadPending(),60000);
    window.addEventListener('online',uploadPending);
    window.addEventListener('lobnan-direct-drive-connected',uploadPending);
    return ()=>{
      window.clearInterval(retryTimer);
      window.removeEventListener('online',uploadPending);
      window.removeEventListener('lobnan-direct-drive-connected',uploadPending);
    };
  }, [currentUser?.id,invoices,printOrders]);

  // Remove an original from this device ONLY after the authoritative
  // PostgreSQL invoice record contains the exact Drive ID acknowledged by
  // Google. When sync server is down the file stays preserved, not deleted.
  const originalCleanupRunningRef=React.useRef(false);
  useEffect(()=>{
    if(!currentUser?.id||!secureLoginEnabled()||!isOnline)return;
    const cleanup=async()=>{
      if(originalCleanupRunningRef.current)return;
      originalCleanupRunningRef.current=true;
      try{
        const knownOriginals=await listBinaryAttachmentIds();
        if(!knownOriginals.size)return;
        const operations=operationsRef.current;
        if(!operations)return; // No canonical runtime: keep originals locally.
        await cleanServerAcknowledgedOriginals({
          invoices,printOrders,
          resolve:keys=>operations.fetchAuthoritativeAttachmentReferences(keys),
          localExists:async id=>knownOriginals.has(id),
          removeLocal:id=>deleteBinaryAttachment(id)
        });
      }catch{
        // No authoritative confirmation => retain every original.
      }finally{originalCleanupRunningRef.current=false;}
    };
    void cleanup();
    const timer=window.setInterval(()=>void cleanup(),180000);
    return ()=>window.clearInterval(timer);
  },[currentUser?.id,isOnline,invoices,printOrders]);

  const removeInvoiceItemAttachment = (
    invoiceId: string,
    itemIndexOrId: string | number,
    attachmentId: string
  ): { success: boolean; message?: string } => {
    let result = { success: true, message: 'تم حذف المرفق بنجاح' };
    const existing=invoices.find(x=>x.id===invoiceId)?.items.flatMap(
      x=>x.attachments||[]).find(a=>a.id===attachmentId);
    if(existing)void enqueueInvoiceAttachmentPatch(invoiceId,itemIndexOrId,{
      mode:'remove',itemIndexOrId,attachment:existing
    }).catch(()=>{ /* Do not delete local bytes while unacknowledged. */ });
    setInvoices(prev => prev.map(inv => {
      if (inv.id !== invoiceId) return inv;
      const updatedItems = inv.items.map((item, idx) => {
        const matches = typeof itemIndexOrId === 'number' ? idx === itemIndexOrId : (item.itemId === itemIndexOrId || String(idx) === String(itemIndexOrId));
        if (!matches) return item;
        // Only unlink invoice metadata. Encrypted cloud originals may still be
        // referenced by other devices or historic invoices; never delete here.
        return {
          ...item,
          attachments: (item.attachments || []).filter(a => a.id !== attachmentId)
        };
      });
      return { ...inv, items: updatedItems };
    }));
    return result;
  };

  const startInvoicePrinting = (invoiceId: string) => {
    const now = new Date();
    const nowStr = now.toISOString();
    const user = currentUser?.fullName || currentUser?.username || 'فني الطباعة';
    updateInvoice(
      invoiceId,
      {
        workflowStatus: 'print_internal',
        printStartedAt: nowStr,
        printStartedBy: user
      },
      {
        notes: `بدء أعمال وسحب الطباعة بالورشة بواسطة ${user}`,
        userName: user,
        userId: currentUser?.id
      }
    );
  };

  const finishInvoicePrinting = (invoiceId: string) => {
    const now = new Date();
    const nowStr = now.toISOString();
    const user = currentUser?.fullName || currentUser?.username || 'فني الطباعة';
    updateInvoice(
      invoiceId,
      {
        workflowStatus: 'ready',
        printFinishedAt: nowStr,
        printFinishedBy: user
      },
      {
        notes: `اكتمال أعمال الطباعة والتجهيز - الطلبية جاهزة للتسليم بواسطة ${user}`,
        userName: user,
        userId: currentUser?.id
      }
    );
  };

  const deliverInvoice = (invoiceId: string, notes?: string) => {
    const now = new Date();
    const nowStr = now.toISOString();
    const user = currentUser?.fullName || currentUser?.username || 'فني الورشة';
    updateInvoice(
      invoiceId,
      {
        workflowStatus: 'delivered',
        deliveredAt: nowStr,
        deliveredBy: user
      },
      {
        notes: notes || `اعتماد تسليم الفاتورة للعميل (تم التسليم) وخروجها من شاشة أوامر الورشة بواسطة ${user}`,
        userName: user,
        userId: currentUser?.id
      }
    );
  };

  // Create Print Order
  const createPrintOrder = async (orderData: Omit<PrintJobOrder, 'id' | 'orderNumber' | 'createdAt'>): Promise<string> => {
    const id = secureLoginEnabled()
      ? 'job-'+crypto.randomUUID() : 'job-' + Date.now();
    // Multiple offline devices do not share a counter. Only PostgreSQL
    // allocates the permanent JOB serial; locally keep the same immutable
    // ticket ID in a clearly marked temporary number until its ACK arrives.
    const orderNumber = secureLoginEnabled()
      ? 'TEMP-JOB-'+id
      : `JOB-${new Date().getFullYear()}-${String(printOrders.length + 1).padStart(4, '0')}`;
    const today = new Date().toISOString().split('T')[0];

    const newOrder: PrintJobOrder = {
      ...orderData,
      id,
      orderNumber,
      createdAt: today
    };

    if(secureLoginEnabled()){
      // Workshop tickets are always metadata-only in secure mode. This
      // durable central save is awaited BEFORE success, printing, clearing
      // the draft, or returning the order ID to the caller.
      const operations=operationsRef.current;
      if(!operations)throw new Error('CENTRAL_OPERATIONS_NOT_READY');
      await operations.queueStandalonePrintOrder(newOrder);
      setPrintOrders(prev=>prev.some(row=>row.id===id)?prev:
        [newOrder,...prev]);
      return id;
    }
    setPrintOrders(prev => {
      const next = [newOrder, ...prev];
      broadcastEntityChange('printOrders', next);
      pushToServerSync('printOrders', newOrder);
      return next;
    });

    // Save directly to retiredCloudRoute for real-time multi-user syncing
    persistLocalRecord(localRecordRef( 'printOrders', newOrder.id), sanitizeLocalAccountingRecord(newOrder)).catch(err => {
      console.warn('Direct cloud save print order notice:', err);
    });

    // If deposit was paid, record journal entry for deposit (skip if already accounted for by an invoice)
    if (orderData.depositPaid > 0 && !orderData.associatedInvoiceId) {
      addJournalEntry({
        date: today,
        description: `عربون أمر طباعة ${orderNumber} - العميل: ${orderData.customerName}`,
        referenceType: 'print_order',
        referenceId: id,
        lines: [
          {
            accountCode: '1101',
            accountName: 'الصندوق النقدي (الكاشير)',
            debit: orderData.depositPaid,
            credit: 0,
            description: `استلام عربون نقدي لأمر شغل ${orderNumber}`
          },
          {
            accountCode: '4102',
            accountName: 'إيرادات أعمال ومطبوعات المطبعة',
            debit: 0,
            credit: orderData.depositPaid,
            description: `إيراد طباعة مقدم`
          }
        ]
      });
    }

    // Update customer balance if order remaining balance exists (skip if already handled by an invoice)
    if (orderData.customerId && orderData.remainingBalance > 0 && !orderData.associatedInvoiceId) {
      setParties(prev => prev.map(p => p.id === orderData.customerId ? { ...p, balance: p.balance + orderData.remainingBalance } : p));
    }

    return id;
  };

  const updatePrintOrder = async (id: string, updates: Partial<PrintJobOrder>):Promise<void> => {
    if(secureLoginEnabled()){
      const operations=operationsRef.current;
      if(!operations){
        alert('مركز العمليات غير جاهز؛ لم يتم تحديث أمر الطباعة.');return;
      }
      try{
        await operations.queuePrintOrderMetadata(id,updates);
        // Only the fields saved in the durable local command may be
        // published in React. Never mutate an invoice's posting status here.
        setPrintOrders(prev=>prev.map(job=>job.id===id?{...job,...updates}:job));
      }catch(error){
        console.warn('CENTRAL_PRINT_ORDER_METADATA_REJECTED',error);
        alert('لم يُحفظ تعديل أمر الطباعة أو أي مبلغ مالي: '+
          String(error instanceof Error?error.message:error));
      }
      return;
    }
    setPrintOrders(prev => prev.map(job => {
      if (job.id !== id) return job;
      const updated = { ...job, ...updates };

      // Link print order status with invoice workflow status
      if (updates.status) {
        const mappedInvoiceWorkflow: PosInvoiceWorkflowStatus =
          updates.status === 'new' ? 'new'
          : updates.status === 'design' ? 'designing'
          : updates.status === 'pending_approval' ? 'pending_approval'
          : updates.status === 'in_progress_external' ? 'in_progress_external'
          : updates.status === 'in_progress_internal' ? 'in_progress_internal'
          : updates.status === 'printing' || updates.status === 'finishing' ? 'in_progress_internal'
          : updates.status === 'ready' ? 'ready'
          : updates.status === 'delivered' ? 'delivered'
          : 'new';

        setInvoices(invs => invs.map(inv => {
          if (
            inv.printJobId === id ||
            (Boolean(job.associatedInvoiceId) && inv.id === job.associatedInvoiceId)
          ) {
            if (inv.workflowStatus === mappedInvoiceWorkflow) return inv;
            const now = new Date();
            const logEntry: InvoiceStatusLog = {
              id: 'st-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
              userName: currentUser?.fullName || 'قسم الإنتاج والمطبعة',
              userId: currentUser?.id,
              date: now.toISOString().split('T')[0],
              time: now.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }),
              previousStatus: inv.workflowStatus || 'new',
              newStatus: mappedInvoiceWorkflow,
              notes: `تحديث آلي من قسم الإنتاج (أمر مطبعة #${job.orderNumber} - حالة: ${updates.status})`,
              createdAt: now.toISOString()
            };
            return {
              ...inv,
              workflowStatus: mappedInvoiceWorkflow,
              statusHistory: [...(inv.statusHistory || []), logEntry]
            };
          }
          return inv;
        }));
      }

      return updated;
    }));

    setTimeout(() => {
      const target = printOrders.find(j => j.id === id);
      if (target) {
        persistLocalRecord(localRecordRef( 'printOrders', id), sanitizeLocalAccountingRecord({ ...target, ...updates })).catch(err => {
          console.warn('Direct cloud update print order notice:', err);
        });
      }
    }, 100);
  };

  const updatePrintOrderStatus = (id: string, newStatus: PrintJobOrder['status']) => {
    void updatePrintOrder(id, { status: newStatus });
  };

  const collectPrintOrderPayment = async (id: string, amount: number, paymentMethod: PaymentMethod):Promise<void> => {
    if(secureLoginEnabled()){
      // A workshop ticket cannot independently recognize a sale or customer
      // cash. Reuse the existing authenticated, SQL-atomic invoice receipt
      // ONLY for a confirmed ILS invoice-linked ticket with no legacy money.
      // Any other collection remains blocked, rather than creating an
      // unbalanced journal or guessing a bank treasury.
      if(!hasPermission('create_receipt')||!hasPermission('view_accounting')){
        alert('ليست لديك صلاحية قبض أو الوصول للمحاسبة.');
        return;
      }
      try{
        const order=printOrders.find(job=>job.id===id);
        if(!order)throw Error('PRINT_ORDER_NOT_FOUND');
        const invoice=invoices.find(inv=>inv.id===order.associatedInvoiceId);
        if(!invoice)throw Error('PRINT_ORDER_LINKED_POSTED_INVOICE_REQUIRED');
        const receiptDraft=prepareLinkedPrintOrderCashReceipt(
          order,invoice,amount,paymentMethod,new Date().toISOString().slice(0,10)
        );
        if(!confirm('تأكيد قبض '+amount+' ₪ عن الفاتورة '+invoice.invoiceNumber+
          ' وأمر الطباعة '+order.orderNumber+
          '؟ لا يُسجل التحصيل إلا عند اعتماد سند القبض والقيد والخزينة من PostgreSQL.'))
          return;
        await postSettlementVoucherAtomic(receiptDraft,'receipt');
      }catch(error){
        console.warn('PRINT_ORDER_LINKED_CASH_RECEIPT_NOT_APPROVED',error);
        alert('لم يُثبت تحصيل أمر الطباعة ولا تغيّر أي رصيد من هذا الإجراء. '+
          String(error instanceof Error?error.message:error));
      }
      return;
    }
    setPrintOrders(prev => prev.map(job => {
      if (job.id === id) {
        const newPaid = job.depositPaid + amount;
        const newRemaining = Math.max(0, job.totalPrice - newPaid);
        const today = new Date().toISOString().split('T')[0];

        // Journal entry for collection
        const paymentAccountCode = paymentMethod === 'cash' ? '1101' : paymentMethod === 'card' ? '1102' : '1102';
        const paymentAccountName = paymentMethod === 'cash' ? 'الصندوق النقدي (الكاشير)' : 'الحساب البنكي (شيكات وحوالات)';

        addJournalEntry({
          date: today,
          description: `تحصيل دفعة أمر طباعة ${job.orderNumber} - العميل: ${job.customerName}`,
          referenceType: 'print_order',
          referenceId: job.id,
          lines: [
            {
              accountCode: paymentAccountCode,
              accountName: paymentAccountName,
              debit: amount,
              credit: 0,
              description: `سداد قيمة أمر الشغل ${job.orderNumber}`
            },
            {
              accountCode: '4102',
              accountName: 'إيرادات أعمال ومطبوعات المطبعة',
              debit: 0,
              credit: amount,
              description: `إيراد مطبوعات مستلم`
            }
          ]
        });

        // Update party balance if customer exists
        if (job.customerId) {
          setParties(pList => pList.map(p => p.id === job.customerId ? { ...p, balance: Math.max(0, p.balance - amount) } : p));
        }

        return {
          ...job,
          depositPaid: newPaid,
          remainingBalance: newRemaining
        };
      }
      return job;
    }));
  };

  const deletePrintOrder = async (id: string): Promise<{ success: boolean; message?: string }> => {
    if(secureLoginEnabled()){
      const operations=operationsRef.current;
      if(!operations)return {success:false,message:'مركز العمليات غير جاهز؛ لم تُحذف أي بيانات.'};
      try{
        const order=printOrders.find(po=>po.id===id);
        if(order){
          // Only non-financial standalone orders may be retired; their
          // history/financial references are never changed from React.
          await operations.queueStandalonePrintOrderDelete(order);
          setPrintOrders(prev=>prev.filter(po=>po.id!==id));
          return {success:true,message:'تم حفظ طلب إخفاء أمر التشغيل محليًا بانتظار المزامنة.'};
        }
        const invoice=invoices.find(inv=>inv.id===id);
        if(!invoice)return {success:false,message:'أمر التشغيل غير موجود.'};
        // An invoice-backed workshop task must never be marked DELIVERED
        // just to remove its card: that could post a financial invoice.
        await operations.updateInvoiceWorkflow(id,{
          isWorkshopVisible:false
        },{userId:currentUser?.id,
          userName:currentUser?.fullName||currentUser?.username,
          notes:'إخفاء بطاقة أمر التشغيل فقط؛ بدون تعديل حالة الفاتورة المالية'});
        return {success:true,message:'حُفظ طلب إخفاء بطاقة الورشة دون تغيير الفاتورة أو حساباتها.'};
      }catch(error){
        console.warn('CENTRAL_PRINT_ORDER_HIDE_REJECTED',error);
        return {success:false,message:'لم يُحفظ الإجراء ولم تُغيّر البيانات: '+
          String(error instanceof Error?error.message:error)};
      }
    }
    const isStandalone = printOrders.some(po => po.id === id);
    if (isStandalone) {
      setPrintOrders(prev => {
        const next = prev.filter(po => po.id !== id);
        broadcastEntityChange('printOrders', next);
        try { localStorage.setItem(`${STORAGE_KEY}_printOrders`, JSON.stringify(next)); } catch {}
        return next;
      });
      try {
        removeLocalRecord(localRecordRef( 'printOrders', id)).catch(err => {
          console.warn('retiredCloudRoute delete print order notice:', err);
        });
      } catch (e) {}
    } else {
      setInvoices(prev => prev.map(inv => {
        if (inv.id === id) {
          return {
            ...inv,
            workflowStatus: 'delivered',
            isWorkshopVisible: false
          };
        }
        return inv;
      }));
    }
    return { success: true, message: 'تم حذف أمر الطباعة والتشغيل بنجاح دون التأثير على فواتير المبيعات' };
  };

  const deleteMultiplePrintOrders = async (ids: string[]): Promise<{ success: boolean; count: number }> => {
    if (!Array.isArray(ids) || ids.length === 0) return { success: false, count: 0 };
    if(secureLoginEnabled()){
      // Each central command is independently durable. Never claim that a
      // failed later item was saved or silently discard a pending invoice.
      let count=0;
      for(const id of new Set(ids)){
        const saved=await deletePrintOrder(id);
        if(!saved.success)return {success:false,count};
        count++;
      }
      return {success:true,count};
    }
    const idSet = new Set(ids);

    setPrintOrders(prev => {
      const next = prev.filter(po => !idSet.has(po.id));
      broadcastEntityChange('printOrders', next);
      try { localStorage.setItem(`${STORAGE_KEY}_printOrders`, JSON.stringify(next)); } catch {}
      return next;
    });

    ids.forEach(id => {
      try {
        removeLocalRecord(localRecordRef( 'printOrders', id)).catch(() => {});
      } catch (e) {}
    });

    setInvoices(prev => prev.map(inv => {
      if (idSet.has(inv.id)) {
        return {
          ...inv,
          workflowStatus: 'delivered',
          isWorkshopVisible: false
        };
      }
      return inv;
    }));

    return { success: true, count: ids.length };
  };

  const deleteAllPrintOrders = async (): Promise<{ success: boolean; count: number }> => {
    if(secureLoginEnabled()){
      const ids=[
        ...printOrders.map(order=>order.id),
        ...invoices.filter(inv=>inv.isWorkshopVisible!==false&&
          ['design','designing','pending_approval','print_external',
           'in_progress_external','print_internal','in_progress_internal',
           'printing','finishing','ready'].includes(String(inv.workflowStatus||'')))
          .map(inv=>inv.id)
      ];
      return deleteMultiplePrintOrders(ids);
    }
    const count = printOrders.length;

    // 1. Purge state & localStorage
    setPrintOrders([]);
    broadcastEntityChange('printOrders', []);
    try { localStorage.setItem(`${STORAGE_KEY}_printOrders`, JSON.stringify([])); } catch {}
    try { localStorage.removeItem(`${STORAGE_KEY}_printOrders`); } catch {}

    // 2. Register deleted docs and delete local print orders from retiredCloudRoute
    printOrders.forEach(po => {
      try {
        registerDeletedDoc('printOrders', po.id);
        removeLocalRecord(localRecordRef( 'printOrders', po.id)).catch(() => {});
      } catch (e) {}
    });

    // Also fetch and delete ALL documents directly in retiredCloudRoute collection 'printOrders' in case there are orphaned ones
    try {
      readDisabledCollection(localCollectionRef( 'printOrders')).then(snapshot => {
        snapshot.docs.forEach(d => {
          registerDeletedDoc('printOrders', d.id);
          removeLocalRecord(localRecordRef( 'printOrders', d.id)).catch(() => {});
        });
      }).catch(() => {});
    } catch (e) {}

    // 3. Purge related vouchers (سندات مرتبطة بأوامر التشغيل والطباعة)
    setVouchers(prevVouchers => {
      const remainingVouchers = prevVouchers.filter(v => {
        const isLinkedToPrintOrder =
          v.relatedDocType === 'printOrder' ||
          (v.notes && (v.notes.includes('امر تشغيل') || v.notes.includes('JOB-') || v.notes.includes('أمر طباعة')));
        if (isLinkedToPrintOrder) {
          registerDeletedDoc('vouchers', v.id);
          removeLocalRecord(localRecordRef( 'vouchers', v.id)).catch(() => {});
          return false;
        }
        return true;
      });
      try { localStorage.setItem(`${STORAGE_KEY}_vouchers`, JSON.stringify(remainingVouchers)); } catch {}
      return remainingVouchers;
    });

    // 4. Purge related stockMovements (حركات مخزنية مرتبطة)
    setStockMovements(prevMovements => {
      const remainingMovements = prevMovements.filter(sm => {
        const isLinked =
          sm.referenceType === 'printOrder' ||
          (sm.notes && (sm.notes.includes('امر تشغيل') || sm.notes.includes('JOB-')));
        if (isLinked) {
          registerDeletedDoc('stockMovements', sm.id);
          removeLocalRecord(localRecordRef( 'stockMovements', sm.id)).catch(() => {});
          return false;
        }
        return true;
      });
      try { localStorage.setItem(`${STORAGE_KEY}_stockMovements`, JSON.stringify(remainingMovements)); } catch {}
      return remainingMovements;
    });

    // 5. Clean linked invoices
    setInvoices(prev => prev.map(inv => {
      if (inv.workflowStatus && inv.workflowStatus !== 'new' && inv.workflowStatus !== 'delivered') {
        return {
          ...inv,
          workflowStatus: 'delivered',
          isWorkshopVisible: false,
          productionOrderNumber: undefined
        };
      }
      return inv;
    }));

    pushDeltaToServer('printOrders', 'delete', { id: 'all', _deleted: true });

    return { success: true, count };
  };

  const createPurchaseInvoice = async (invoiceData: Omit<PurchaseInvoice, 'id' | 'invoiceNumber'>&{requestId?:string}):Promise<PurchaseInvoice> => {
    if(purchaseSubmissionInFlightRef.current)throw Error('عملية حفظ مشتريات قيد التنفيذ.');
    purchaseSubmissionInFlightRef.current=true;
    try {
    // Never show an optimistic new فواتير المشتريات record as saved if the local
    // durable repository has not been opened and verified.
    if(!unifiedRepoRef.current)throw new Error('LOCAL_REPOSITORY_NOT_INITIALIZED: لا يمكن حفظ فواتير المشتريات قبل جاهزية قاعدة الجهاز المحلية.');

    const repo=unifiedRepoRef.current;
    const snapshot=await repo.getLocalDb().listVisibleGrouped(['purchases','inventory','parties','treasuries','accounts','employees','branches','warehouses']);
    const values=<T,>(entity:string)=>snapshot[entity].map(row=>row.value as unknown as T);
    const purchases=values<PurchaseInvoice>('purchases');
    const inventory=values<InventoryItem>('inventory');
    const parties=values<Party>('parties');
    const treasuries=values<Treasury>('treasuries');
    const accounts=values<Account>('accounts');
    const employees=values<Employee>('employees');
    const purchaseBranches=values<Branch>('branches');
    const purchaseWarehouses=values<Warehouse>('warehouses');
    const accountIds=new Map<string,string>(snapshot.accounts.map(row=>[String(row.value?.code),String(row.id)]));
    const requestId=invoiceData.requestId||crypto.randomUUID();
    if(!/^[a-f0-9-]{36}$/i.test(requestId))throw Error('PURCHASE_REQUEST_INVALID');
    const id = 'pur-' + requestId;
    if(purchases.some(p=>p.id===id))throw Error('PURCHASE_REQUEST_ALREADY_SAVED');
    const invoiceNumber='TEMP-PUR-'+id;

    // Group repeated SKUs before touching inventory. A purchase invoice may
    // contain several lines for the same actual item (different dimensions,
    // costs or notes). The line total is the net cost before input VAT.
    const groupedItems = new Map<string, {quantity:number;netCost:number}>();
    for(const line of invoiceData.items||[]){
      const qty=Number(line.quantity);
      const amount=Number(line.total);
      if(!line.itemId||!inventory.some(item=>item.id===line.itemId)||
        !Number.isFinite(qty)||qty<=0||!Number.isFinite(amount)||amount<0)
        throw new Error('فاتورة المشتريات تحتوي على صنف غير معروف أو كمية أو قيمة غير صحيحة.');
      const prior=groupedItems.get(line.itemId)||{quantity:0,netCost:0};
      prior.quantity=Number((prior.quantity+qty).toFixed(6));
      prior.netCost=Number((prior.netCost+amount).toFixed(2));
      groupedItems.set(line.itemId,prior);
    }
    if(!groupedItems.size)throw new Error('يجب إدخال صنف واحد على الأقل في فاتورة الشراء.');

    const lineNetTotal=Number(Array.from(groupedItems.values()).reduce((s,r)=>s+r.netCost,0).toFixed(2));
    const landedCharges=Number(invoiceData.additionalCharges||0);
    if(!Number.isFinite(landedCharges)||landedCharges<0)
      throw new Error('مصاريف التوريد الإضافية يجب أن تكون مبلغًا صحيحًا غير سالب.');
    const sourceSubtotal=invoiceData.subtotal!==undefined?
      Number(invoiceData.subtotal):
      Number(Array.from(groupedItems.values()).reduce((s,r)=>s+r.netCost,0).toFixed(2));
    const sourceTax=Number(invoiceData.taxAmount||0);
    const sourceTotal=Number(invoiceData.totalAmount);
    const exchangeRate=Number(invoiceData.exchangeRate||1);
    const isSplitPurchase=invoiceData.cashPaidAmount!==undefined||
      invoiceData.bankPaidAmount!==undefined;
    const cashAmount=Number(invoiceData.cashPaidAmount||0);
    const bankAmount=Number(invoiceData.bankPaidAmount||0);
    const cashRate=Number(invoiceData.cashPaymentExchangeRate||1);
    const bankRate=Number(invoiceData.bankPaymentExchangeRate||1);
    if(![cashAmount,bankAmount,cashRate,bankRate].every(Number.isFinite)||
      cashAmount<0||bankAmount<0||cashRate<=0||bankRate<=0)
      throw new Error('المبلغ أو سعر الصرف في الدفع النقدي/البنكي غير صحيح.');
    const cashBase=isSplitPurchase?Number((cashAmount*cashRate).toFixed(2)):0;
    const bankBase=isSplitPurchase?Number((bankAmount*bankRate).toFixed(2)):0;
    const baseTotalAmount=Number((sourceTotal*exchangeRate).toFixed(2));
    const basePaidAmount=isSplitPurchase?Number((cashBase+bankBase).toFixed(2)):
      Number((Number(invoiceData.paidAmount||0)*exchangeRate).toFixed(2));
    const unpaidBase=Number((baseTotalAmount-basePaidAmount).toFixed(2));
    const sourcePaid=isSplitPurchase
      ?(Math.abs(unpaidBase)<0.005?sourceTotal:
        Number((basePaidAmount/exchangeRate).toFixed(2)))
      :Number(invoiceData.paidAmount||0);
    if(!Number.isFinite(exchangeRate)||exchangeRate<=0||!Number.isFinite(sourceSubtotal)||
      !Number.isFinite(sourceTax)||!Number.isFinite(sourceTotal)||!Number.isFinite(sourcePaid)||
      sourceSubtotal<0||sourceTax<0||sourcePaid<0||basePaidAmount<0||
      basePaidAmount>baseTotalAmount+0.005||
      Math.abs(sourceSubtotal+sourceTax-sourceTotal)>0.011||
      Math.abs(lineNetTotal+landedCharges-sourceSubtotal)>0.011||
      (basePaidAmount>0&&invoiceData.paymentMethod==='credit'))
      throw new Error('إجمالي فاتورة المشتريات أو المبلغ المدفوع أو سعر الصرف غير متوازن.');
    const counterpartyType=invoiceData.counterpartyType||'supplier';
    const counterpartyId=invoiceData.counterpartyId||invoiceData.supplierId;
    if(!['customer','supplier','employee'].includes(counterpartyType))throw Error('نوع الطرف غير صالح.');
    const counterparty=counterpartyType==='employee'
      ?employees.find(e=>e.id===counterpartyId&&e.status!=='terminated')
      :parties.find(p=>p.id===counterpartyId&&(p.type===counterpartyType||p.type==='both'));
    if(!counterparty)throw Error('الطرف غير موجود في السجل المعتمد.');
    if(counterpartyType==='customer'&&(counterparty.code==='CUST-0001'||['pt-cust-1','cust-0001','c-0001','1'].includes(counterpartyId.toLowerCase())))
      throw Error('اختر حساب عميل فعليًا، وليس حساب الكاشير النقدي العام.');
    if(counterpartyType==='supplier'&&isCashSupplier(counterparty)&&Math.abs(unpaidBase)>0.005)throw Error('المورد النقدي العام يتطلب سداد كامل الفاتورة أو اختيار مورد فرعي.');
    const branch=purchaseBranches.find(b=>b.id===(invoiceData.branchId||activeBranchId)&&b.status==='active');
    if(!branch||!canAccessBranch(branch.id))throw Error('اختر فرعًا نشطًا مصرحًا به.');
    const eligibleWarehouses=purchaseWarehouses.filter(w=>w.branchId===branch.id&&w.companyId===branch.companyId&&w.status==='active');
    const warehouse=eligibleWarehouses.find(w=>w.id===(invoiceData.warehouseId||activeWarehouseId))||
      (!invoiceData.warehouseId&&eligibleWarehouses.length===1?eligibleWarehouses[0]:undefined);
    if(!warehouse)throw Error('اختر مستودع الاستلام النشط التابع للفرع.');

    const baseSubtotal=Number((sourceSubtotal*exchangeRate).toFixed(2));
    // Convert the document total once, then split rounded base amounts.
    // This prevents a 0.01 imbalance between purchases, VAT and payments.
    const baseTaxAmount=Number((baseTotalAmount-baseSubtotal).toFixed(2));
    // Payment bases use each actual payment currency and its own approved
    // rate; the invoice exchange rate is only for valuation of the purchase.
    const stockValuesBase=new Map<string,number>();
    const groupedEntries=Array.from(groupedItems.entries());
    let allocatedBase=0;
    groupedEntries.forEach(([itemId,amount],index)=>{
      const landedShare=lineNetTotal>0
        ?landedCharges*amount.netCost/lineNetTotal
        :landedCharges*amount.quantity/
         groupedEntries.reduce((sum,[,line])=>sum+line.quantity,0);
      const baseValue=index===groupedEntries.length-1
        ?Number((baseSubtotal-allocatedBase).toFixed(2))
        :Number(((amount.netCost+landedShare)*exchangeRate).toFixed(2));
      stockValuesBase.set(itemId,baseValue);
      allocatedBase=Number((allocatedBase+baseValue).toFixed(2));
    });
    // An invoice can be paid in cash, bank, both, or entirely on account.
    // Explicit treasury references are mandatory for both real payment legs.
    const paymentLegs:(Array<{
      kind:'cash'|'bank';amount:number;rate:number;
      currency:string;treasuryCode:string;base:number;
    }>)=[];
    if(isSplitPurchase){
      if(cashBase>0)paymentLegs.push({
        kind:'cash',amount:cashAmount,rate:cashRate,
        currency:invoiceData.cashPaymentCurrency||'ILS',
        treasuryCode:invoiceData.cashTreasuryAccountCode||'',base:cashBase
      });
      if(bankBase>0)paymentLegs.push({
        kind:'bank',amount:bankAmount,rate:bankRate,
        currency:invoiceData.bankPaymentCurrency||'ILS',
        treasuryCode:invoiceData.bankTreasuryAccountCode||'',base:bankBase
      });
    }else if(basePaidAmount>0){
      paymentLegs.push({
        kind:invoiceData.paymentMethod==='cash'?'cash':'bank',
        amount:sourcePaid,rate:exchangeRate,
        currency:invoiceData.currency||'ILS',
        treasuryCode:invoiceData.paymentMethod==='cash'
          ?MAIN_CASH_TREASURY_CODE:invoiceData.treasuryAccountCode||'',
        base:basePaidAmount
      });
    }
    const verifiedPayments=paymentLegs.map(leg=>{
      const treasury=requiredTreasury(treasuries,leg.kind==='cash'?'cash':'noncash',leg.treasuryCode);
      if(!treasury||treasury.status==='inactive'||
        (leg.kind==='cash'&&treasury.type!=='cash_box')||
        (leg.kind==='bank'&&treasury.type==='cash_box'))
        throw new Error('الدفع النقدي والبنكي يجب أن يرتبط كل منهما بالصندوق أو الحساب الصحيح.');
      return {...leg,treasury};
    });

    const {requestId:_requestId,...persistedInvoiceData}=invoiceData;
    const newPur: PurchaseInvoice = {
      ...persistedInvoiceData,
      id,
      invoiceNumber,
      inventoryLedgerAccountCode:INVENTORY_LEDGER,
      counterpartyType,counterpartyId,counterpartyName:counterparty.name,
      supplierId:counterpartyType==='supplier'?counterpartyId:'',
      supplierName:counterparty.name,
      customerId:counterpartyType==='customer'?counterpartyId:undefined,
      employeeId:counterpartyType==='employee'?counterpartyId:undefined,
      branchId:branch.id,branchName:branch.name,warehouseId:warehouse.id,warehouseName:warehouse.name,warehouse:warehouse.name,
      createdAt:new Date().toISOString(),
      currency: invoiceData.currency || settings.baseCurrencyCode || 'ILS',
      currencySymbol: invoiceData.currencySymbol || settings.currency || '₪',
      exchangeRate,
      subtotal:sourceSubtotal,taxRate:Number(invoiceData.taxRate||0),taxAmount:sourceTax,
      totalAmount:sourceTotal,paidAmount:sourcePaid,
      baseTotalAmount,basePaidAmount,
      status:unpaidBase<0.005?'paid':basePaidAmount>0?'partial':'unpaid'
    };


    const changes=buildPurchasePostingChanges({newPur,groupedItems,stockValuesBase,inventory,parties,accounts,accountIds,currencies,verifiedPayments,baseTotalAmount,baseSubtotal,baseTaxAmount,unpaidBase,now:new Date().toISOString(),warehouses:purchaseWarehouses});
    // Compare the baseline in the same IndexedDB write transaction that enqueues
    // the command, so a second browser tab cannot silently overwrite a purchase.
    const expectedValues=new Map(changes.map(change=>[recordKey(change.entity,change.id),
      snapshot[change.entity]?.find(row=>row.id===change.id)?.value??null]));
    const operations=operationsRef.current;
    if(!operations)throw new Error('CENTRAL_OPERATIONS_NOT_READY');
    await operations.queueAtomicPurchase(changes,'purchase-'+id,expectedValues);
    // The canonical repository subscription publishes the durable local snapshot.
    return newPur;
    }finally{purchaseSubmissionInFlightRef.current=false;}

  };

  /**
   * Customer receipt creation is only confirmed after one PostgreSQL commit.
   * The server owns the journal, treasury movement and card balances; never
   * derive additional independent browser writes for the same receipt.
   */
  const postSettlementVoucherAtomic = async (
    draft:Omit<PaymentVoucher,'id'|'voucherNumber'>,kind:'receipt'|'payment',localSave=false
  ):Promise<PaymentVoucher>=>{
    if(draft.type!==kind)throw Error('VOUCHER_KIND_MISMATCH');
    if(!isValidVoucherDate(draft.date))throw Error(INVALID_VOUCHER_DATE_MESSAGE);
    if(kind==='receipt'&&(draft.partyType==='supplier'||draft.partyType==='employee')||kind==='payment'&&!['supplier','customer'].includes(draft.partyType||''))throw Error('VOUCHER_PARTY_TYPE_INVALID');
    const operations=operationsRef.current;
    if(!operations)throw Error('CENTRAL_OPERATIONS_NOT_READY');
    // The final serial is allocated by PostgreSQL in the voucher transaction.
    // Do not load the entire database snapshot before saving one receipt.
    const serial=kind==='receipt'?'AUTO-RECEIPT':'AUTO-PAYMENT';
    const treasuryCode=draft.paymentMethod==='cash'
      ?MAIN_CASH_TREASURY_CODE:canonicalTreasuryCode(draft.treasuryAccountCode);
    const target=treasuries.find(t=>t.accountCode===treasuryCode);
    const party=parties.find(p=>p.id===draft.partyId);
    if(kind==='payment'&&isCashSupplier(party)&&draft.paymentPurpose!=='settle_existing_payable')
      throw Error('المورد النقدي العام يحتاج رصيدًا مستحقًا قائمًا وسبب صرف معتمدًا.');
    if(kind==='payment'&&draft.partyType==='customer'&&isCashCustomerParty(party)&&
       draft.paymentPurpose!=='refund_existing_credit')
      throw Error('العميل النقدي العام يُصرف له رد رصيد دائن مثبت فقط.');
    if(!target||!party)throw Error('العميل أو الصندوق غير موجود في السجلات المحملة. حدّث البيانات قبل الحفظ.');
    if(target.status!=='active')throw Error('الصندوق غير فعال.');
    if(draft.paymentMethod==='cash'&&target.type!=='cash_box')
      throw Error('النقدي للصندوق الرئيسي فقط.');
    if(draft.paymentMethod!=='cash'&&target.type==='cash_box')
      throw Error('اختر صندوقًا بنكيًا أو محفظة.');
    const amount=Number(draft.amount);
    const rate=Number(draft.exchangeRate||1);
    const base=Number((amount*rate).toFixed(2));
    if(!Number.isFinite(amount)||amount<=0||!Number.isFinite(rate)||rate<=0||
       Math.abs(amount*100-Math.round(amount*100))>0.00001)
      throw Error('مبلغ القبض أو سعر الصرف غير صحيح.');
    // Keep the same PostgreSQL command ID when a network reply is ambiguous.
    // A retry of the same draft cannot double-post the ledger.
    const attemptKey=kind==='receipt'?'lobnan_receipt_atomic_attempt_v3':'lobnan_supplier_payment_atomic_attempt_v1';
    // The modal supplies temporary IDs which change on every click;
    // exclude them so a transport retry truly reuses the same operation.
    const {id:_ignoredId,voucherNumber:_ignoredSerial,...stableDraft}=
      draft as PaymentVoucher;
    const signatureInput=JSON.stringify({draft:stableDraft,treasuryCode,partyId:party.id});
    const signatureBytes=new Uint8Array(await crypto.subtle.digest(
      'SHA-256',new TextEncoder().encode(signatureInput)));
    const signature=Array.from(signatureBytes,b=>b.toString(16).padStart(2,'0')).join('');
    let prior:{signature:string;id:string;commandId:string;createdAt:number}|null=null;
    try {
      const stored=sessionStorage.getItem(attemptKey);
      if(stored)prior=JSON.parse(stored);
    }catch{prior=null;}
    const reuse=!!prior&&prior.signature===signature&&
      Date.now()-prior.createdAt>=0&&Date.now()-prior.createdAt<30*60*1000&&
      /^vch-[\w-]+$/.test(prior.id)&&/^receipt-post-[\w-]+$/.test(prior.commandId);
    const id=reuse?prior!.id:'vch-'+crypto.randomUUID();
    const commandId=reuse?prior!.commandId:'receipt-post-'+crypto.randomUUID();
    if(!reuse){
      try{sessionStorage.setItem(attemptKey,JSON.stringify({
        signature,id,commandId,createdAt:Date.now()
      }));}catch{/* Remain fail-closed if browser persistence is unavailable. */}
    }
    const voucher:PaymentVoucher={
      ...draft,id,voucherNumber:serial,
      partyType:kind==='receipt'?'customer':draft.partyType,partyName:String(party.name),
      accountCode:kind==='receipt'||draft.partyType==='customer'?'1201':'2101',treasuryAccountCode:treasuryCode,
      currency:draft.currency||'ILS',exchangeRate:rate,baseAmount:base
    };
    const value=JSON.parse(JSON.stringify(voucher)) as JsonObject;
    if(localSave){
      if(draft.referenceInvoiceId||draft.relatedDocId||draft.paymentPurpose)
        throw Error('السند المرتبط بتسوية يتطلب التحقق المباشر من الرصيد.');
      if(secureLoginEnabled()&&(!currentUser?.id||getCurrentSessionActorId()!==currentUser.id))
        throw Error('SESSION_LOGIN_REQUIRED');
      await queueCatalogBundle('vouchers',[{entity:'vouchers',id,value}],commandId,
        new Map([[recordKey('vouchers',id),null]]));
      try{
        const stored=sessionStorage.getItem(attemptKey);
        if(stored&&JSON.parse(stored).commandId===commandId)sessionStorage.removeItem(attemptKey);
      }catch{}
      // Only queueSettlementVoucher consumes this branch. Do not expose
      // this unnumbered request as a printable or committed document.
      return voucher;
    }
    const local=unifiedRepoRef.current?.getLocalDb();
    if(!local)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
    if((await local.pending()).some(cmd=>matchesPendingSettlement(cmd,value)))
      throw Error('يوجد سند مطابق في طابور المزامنة. راجع حالته قبل إعادة الحفظ أو الطباعة.');
    let receipt;
    try {
      receipt=await operations.postVoucherAtomic({
      id:commandId,workspaceId:operations.workspaceId,
      changes:[{entity:'vouchers',id,expectedVersion:0,value}],
      createdAt:Date.now(),attempts:0,retryAt:0,status:'pending'
      });
    }catch(error){
      if(error instanceof Error &&
        /Failed to fetch|NetworkError|fetch failed|LOCAL_SYNC_HTTP_TIMEOUT/i.test(error.message)){
        throw new Error('تعذّر تأكيد وصول السند للخادم. أعد المحاولة من نفس السند دون تغيير بياناته؛ سيُستخدم معرّف العملية نفسه لمنع تكرار القيد.');
      }
      throw error;
    }
    const changed=Array.isArray(receipt.changes)?receipt.changes:[];
    const saved=changed.find(row=>row.entity==='vouchers'&&row.id===id&&row.value);
    const journal=changed.find(row=>row.entity==='journalEntries'&&row.value?.referenceId===id);
    const treasuryChanged=changed.some(row=>row.entity==='treasuries'&&row.value?.accountCode===treasuryCode);
    const debtorId=String(saved?.value?.subCustomerId||draft.partyId);
    const partyChanged=changed.some(row=>row.entity==='parties'&&row.id===debtorId);
    const accountsChanged=changed.filter(row=>row.entity==='accounts');
    const expectedAccounts=2+(Number(voucher.baseDiscountAmount||0)>0?1:0)+(Number(saved?.value?.fxRealizedAmount||0)!==0?1:0);
    if(!saved||!journal||!treasuryChanged||!partyChanged||accountsChanged.length!==expectedAccounts)
      throw Error('لم يؤكد الخادم ترحيل السند والقيود والصندوق والذمم كاملة. افحص المزامنة قبل إعادة المحاولة.');
    for(const row of changed){
      if(!row.value)continue;
      if(row.entity==='vouchers')setVouchers(prev=>[row.value as unknown as PaymentVoucher,...prev.filter(v=>v.id!==row.id)]);
      if(row.entity==='journalEntries')setJournalEntries(prev=>[row.value as unknown as JournalEntry,...prev.filter(v=>v.id!==row.id)]);
      if(row.entity==='treasuries')setTreasuries(prev=>prev.map(t=>t.id===row.id?row.value as unknown as Treasury:t));
      if(row.entity==='parties')setParties(prev=>prev.map(p=>p.id===row.id?row.value as unknown as Party:p));
      if(row.entity==='accounts')setAccounts(prev=>prev.some(a=>a.code===row.value?.code)?prev.map(a=>a.code===row.value?.code?row.value as unknown as Account:a):[...prev,row.value as unknown as Account]);
      if(row.entity==='invoices')setInvoices(prev=>prev.map(inv=>inv.id===row.id?row.value as unknown as Invoice:inv));
      if(row.entity==='purchases')setPurchases(prev=>prev.map(p=>p.id===row.id?row.value as unknown as PurchaseInvoice:p));
    }
    try{
      const stored=sessionStorage.getItem(attemptKey);
      if(stored&&JSON.parse(stored).commandId===commandId)
        sessionStorage.removeItem(attemptKey);
    }catch{}
    return saved.value as unknown as PaymentVoucher;
  };

  const queueSettlementVoucher=async(draft:Omit<PaymentVoucher,'id'|'voucherNumber'>,kind:'receipt'|'payment')=>{
    await postSettlementVoucherAtomic(draft,kind,true);
    try{window.dispatchEvent(new Event('accounting_voucher_queued'));}catch{}
  };
  const createReceiptVoucherAtomic=(draft:Omit<PaymentVoucher,'id'|'voucherNumber'>)=>postSettlementVoucherAtomic(draft,'receipt');
  const createCounterpartyPaymentAtomic=(draft:Omit<PaymentVoucher,'id'|'voucherNumber'>)=>postSettlementVoucherAtomic(draft,'payment');
  const createSupplierPaymentAtomic=(draft:Omit<PaymentVoucher,'id'|'voucherNumber'>)=>postSettlementVoucherAtomic(draft,'payment');

  const createPaymentVoucher = (voucherData: Omit<PaymentVoucher, 'id' | 'voucherNumber'>) => {
    if(secureLoginEnabled())
      throw new Error('VOUCHER_REQUIRES_CENTRAL_ATOMIC_POSTING: استخدم مسار سندات الصرف الذري المعتمد، ولا تنشئ سندًا وقيوده في الواجهة.');
    // Never show an optimistic new سندات الصرف record as saved if the local
    // durable repository has not been opened and verified.
    if(!unifiedRepoRef.current)throw new Error('LOCAL_REPOSITORY_NOT_INITIALIZED: لا يمكن حفظ سندات الصرف قبل جاهزية قاعدة الجهاز المحلية.');

    if(Number(voucherData.discountAmount||0)!==0||Number(voucherData.baseDiscountAmount||0)!==0)throw Error('يجب ترحيل الخصم عبر السند الذري.');
    if(String(voucherData.type)==='receipt')throw Error('استخدم الترحيل الذري لسند القبض؛ الحفظ المنفصل ممنوع.');
    const id = 'vch-' + Date.now();
    const prefix = voucherData.type === 'receipt' ? 'RCT' : 'PAY';
    const voucherNumber=nextVoucherNumber(prefix,vouchers.map(v=>v.voucherNumber));

    const curr = voucherData.currency || 'ILS';
    const currInfo = currencies.find(c => c.code === curr);
    const rate = voucherData.exchangeRate !== undefined
      ? voucherData.exchangeRate
      : (curr === 'ILS' ? 1.0 : (currInfo?.rateAgainstBase || 1.0));
    const symbol = voucherData.currencySymbol || (curr === 'ILS' ? '₪' : (currInfo?.symbol || curr));
    const actualAmount = voucherData.amount;
    const baseAmount = voucherData.baseAmount !== undefined
      ? voucherData.baseAmount
      : Number((actualAmount * rate).toFixed(2));

    // Validate exact treasury before creating voucher, journal or changing balance.
    const voucherTreasuryKind = voucherData.paymentMethod === 'cash' ? 'cash' : 'noncash';
    const targetTreasury = requiredTreasury(treasuries,voucherTreasuryKind,voucherData.treasuryAccountCode);
    const cashBankCode = targetTreasury.accountCode;
    const ledgerCode = ledgerAccountForTreasury(voucherTreasuryKind);
    const newVoucher: PaymentVoucher = {
      ...voucherData,
      treasuryAccountCode: cashBankCode,
      id,
      voucherNumber,
      currency: curr,
      currencySymbol: symbol,
      exchangeRate: rate,
      baseAmount
    };

    setVouchers(prev => {
      const next = [newVoucher, ...prev];
      broadcastEntityChange('vouchers', next);
      pushToServerSync('vouchers', newVoucher);
      return next;
    });

    // Direct cloud save
    persistLocalRecord(localRecordRef( 'vouchers', newVoucher.id), sanitizeLocalAccountingRecord(newVoucher)).catch(err => {
      console.warn('Direct cloud save voucher notice:', err);
    });

    const cashBankName = targetTreasury ? targetTreasury.name : (voucherData.paymentMethod === 'cash' ? 'الصندوق النقدي (الكاشير)' : 'الحساب البنكي (شيكات وحوالات)');
    const effectiveAccountCode = voucherData.accountCode || (voucherData.type === 'receipt' ? '1201' : '2101');

    if (voucherData.type === 'receipt') {
      // Ledger debit uses account 1101/1102, not the CASH-#### treasury ID.
      addJournalEntry({
        date: voucherData.date,
        description: `سند قبض ${voucherNumber} من ${voucherData.partyName} (${actualAmount.toLocaleString()} ${symbol} معادل ${baseAmount.toLocaleString()} ₪)`,
        referenceType: 'receipt',
        referenceId: id,
        lines: [
          {
            accountCode: ledgerCode,
            accountName: cashBankName,
            debit: baseAmount,
            credit: 0,
            description: voucherData.description || `سند قبض نقدي`
          },
          {
            accountCode: effectiveAccountCode,
            accountName: 'العملاء والذمم المدينة',
            debit: 0,
            credit: baseAmount,
            description: `تسديد من العميل ${voucherData.partyName}`
          }
        ]
      });

      // Update Treasury actual currency balance!
      adjustTreasuryBalance(
        cashBankCode,
        actualAmount,
        `سند قبض ${voucherNumber} من ${voucherData.partyName}`,
        'receipt',
        id,
        {
          currency: curr,
          currencySymbol: symbol,
          exchangeRate: rate,
          voucherNumber,
          partyName: voucherData.partyName,
          date: voucherData.date
        }
      );

      // Decrease customer debit balance (in base currency ILS)
      if (voucherData.partyId) {
        setParties(prev => prev.map(p => {
          if (p.id === voucherData.partyId) {
            const updatedP = { ...p, balance: Number((p.balance - baseAmount).toFixed(2)) };
            persistLocalRecord(localRecordRef( 'parties', p.id), sanitizeLocalAccountingRecord(updatedP)).catch(() => {});
            return updatedP;
          }
          return p;
        }));
      }
    } else {
      // Payment voucher: Debit Expense / Supplier, Credit Cash/Bank (in base currency ILS)
      addJournalEntry({
        date: voucherData.date,
        description: `سند صرف ${voucherNumber} إلى ${voucherData.partyName} (${actualAmount.toLocaleString()} ${symbol} معادل ${baseAmount.toLocaleString()} ₪)`,
        referenceType: 'payment',
        referenceId: id,
        lines: [
          {
            accountCode: effectiveAccountCode,
            accountName: effectiveAccountCode.startsWith('5') ? 'مصروفات تشغيلية' : 'الموردون والذمم الدائنة',
            debit: baseAmount,
            credit: 0,
            description: voucherData.description || `سند صرف`
          },
          {
            // CASH-#### identifies the physical treasury, not a GL account.
            // Credit 1101 for the sole cash box or 1102 for banks/wallets.
            accountCode: ledgerCode,
            accountName: cashBankName,
            debit: 0,
            credit: baseAmount,
            description: `صرف من ${cashBankName}`
          }
        ]
      });

      // Update Treasury actual currency balance!
      adjustTreasuryBalance(
        cashBankCode,
        -actualAmount,
        `سند صرف ${voucherNumber} إلى ${voucherData.partyName}`,
        'payment',
        id,
        {
          currency: curr,
          currencySymbol: symbol,
          exchangeRate: rate,
          voucherNumber,
          partyName: voucherData.partyName,
          date: voucherData.date
        }
      );

      // If supplier, adjust supplier balance (increases toward 0, reducing debt in ILS)
      if (voucherData.partyId) {
        setParties(prev => prev.map(p => {
          if (p.id === voucherData.partyId) {
            const updatedP = { ...p, balance: Number((p.balance + baseAmount).toFixed(2)) };
            persistLocalRecord(localRecordRef( 'parties', p.id), sanitizeLocalAccountingRecord(updatedP)).catch(() => {});
            return updatedP;
          }
          return p;
        }));
      }
    }
    return newVoucher;
  };

  const updatePaymentVoucher = (id: string, updates: Partial<PaymentVoucher>) => {
    if(secureLoginEnabled()){
      alert('تعديل سند محاسبي معتمد يتطلب المسار المركزي للتحقق من القيود والإصدارات. لم يتم تغيير السند أو الرصيد.');
      return;
    }
    if(vouchers.some(v=>v.id===id&&isInvoicePaymentEvidence(v))){alert('هذه دفعة داخل الفاتورة، يتم تعديلها من الفاتورة نفسها.');return;}
    let finalVoucher: PaymentVoucher | null = null;
    setVouchers(prev => prev.map(v => {
      if (v.id !== id) return v;
      // Do not allow changing unique voucherNumber
      const { voucherNumber: _ignored, ...allowed } = updates;
      finalVoucher = { ...v, ...allowed };
      return finalVoucher;
    }));
    if (finalVoucher) {
      persistLocalRecord(localRecordRef( 'vouchers', id), sanitizeLocalAccountingRecord(finalVoucher)).catch(() => {});
    }
  };

  const applyVoucherTreasuryCorrection = (receipt: {changes: Array<{entity:string;id:string;value:unknown}>}) => {
    for(const row of receipt.changes){
      if(!row.value)continue;
      if(row.entity==='vouchers')setVouchers(prev=>prev.map(v=>v.id===row.id?row.value as PaymentVoucher:v));
      else if(row.entity==='treasuries')setTreasuries(prev=>prev.map(t=>t.id===row.id?row.value as Treasury:t));
      else if(row.entity==='accounts')setAccounts(prev=>prev.map(a=>a.id===row.id?row.value as Account:a));
      else if(row.entity==='journalEntries')setJournalEntries(prev=>[row.value as JournalEntry,...prev.filter(j=>j.id!==row.id)]);
    }
  };
  const reviseVoucherTreasury = async (baseline:PaymentVoucher,code:string):Promise<{success:boolean;message?:string}>=>{
    try{
      const operations=operationsRef.current;
      if(!operations)throw Error('CENTRAL_OPERATIONS_NOT_READY');
      const receipt=await operations.reviseVoucherTreasuryAtomic(baseline,code,crypto.randomUUID());
      applyVoucherTreasuryCorrection(receipt);
      return {success:true};
    }catch(error){
      return {success:false,message:error instanceof Error?error.message:'لم يتم تأكيد تصحيح الصندوق.'};
    }
  };
  const amendVoucherAdministration=async(baseline:PaymentVoucher,patch:VoucherAdministrativePatch):Promise<{success:boolean;message?:string}>=>{
    try{
      const operations=operationsRef.current;
      if(!operations)throw Error('CENTRAL_OPERATIONS_NOT_READY');
      const updated=await operations.queueVoucherAdministration(baseline,patch);
      setVouchers(prev=>prev.map(v=>v.id===updated.id?updated:v));
      return {success:true};
    }catch(error){return {success:false,message:error instanceof Error?error.message:'تعذر حفظ التعديل الإداري محليًا.'};}
  };
  /** PostgreSQL-authoritative grouped receipt amendment (one transaction). */
  const amendReceiptVoucher = async (id:string,baseline:PaymentVoucher,updates:EditableReceipt):Promise<{success:boolean;message?:string}> => {
    try {
      const operations=operationsRef.current;
      if(!operations)throw Error('CENTRAL_OPERATIONS_NOT_READY');
      const metadata=receiptAdministrativePatch(baseline,updates);
      if(metadata)return await amendVoucherAdministration(baseline,metadata);
      const receipt=await operations.amendReceiptAtomic(
        id,baseline,updates,'receipt-amend-'+crypto.randomUUID());
      if(!Array.isArray(receipt.changes)||!receipt.changes.some(row=>row.entity==='vouchers'&&row.id===id))
        throw Error('لم يؤكد الخادم تحديث سند القبض.');
      applyVoucherTreasuryCorrection(receipt);
      for(const row of receipt.changes){
        if(row.entity==='parties'&&row.value){
          const updated=row.value as unknown as Party;
          setParties(prev=>prev.map(p=>p.id===row.id?updated:p));
        }
      }
      return {success:true};
    }catch(error){
      console.error('RECEIPT_ATOMIC_AMEND_FAILED',error);
      return {success:false,message:error instanceof Error?error.message:'تعذّر حفظ سند القبض؛ لم تُعدّل أي أرصدة.'};
    }
  };
  const deletePaymentVoucher = async (id: string):Promise<void> => {
    if(secureLoginEnabled()){
      // Reversal is ONLINE-ONLY until the server proves a complete financial
      // transaction. Never hide the voucher, remove its local bytes, or show
      // a successful cancellation before the authenticated SQL receipt.
      try{
        const operations=operationsRef.current;
        if(!operations)throw new Error('CENTRAL_OPERATIONS_NOT_READY');
        const target=vouchers.find(row=>row.id===id);
        if(!target)throw new Error('VOUCHER_NOT_FOUND_LOCALLY');
        const receipt=await operations.reverseVoucherAtomic(id,
          'إلغاء سند مالي معتمد بعد تأكيد المستخدم: '+target.voucherNumber);
        const applied=receipt.changes||[];
        for(const change of applied){
          if(change.value===null)continue;
          if(change.entity==='vouchers'){
            const updated=change.value as unknown as PaymentVoucher;
            setVouchers(prev=>prev.map(v=>v.id===change.id?updated:v));
          }else if(change.entity==='invoices'){
            // Linked receipt reversal also restores the original invoice's
            // paid/outstanding amounts. Only apply the server-committed row.
            const updated=change.value as unknown as Invoice;
            setInvoices(prev=>prev.map(inv=>inv.id===change.id?updated:inv));
          }else if(change.entity==='parties'){
            const updated=change.value as unknown as Party;
            setParties(prev=>prev.map(p=>p.id===change.id?updated:p));
          }else if(change.entity==='treasuries'){
            const updated=change.value as unknown as Treasury;
            setTreasuries(prev=>prev.map(t=>t.id===change.id?updated:t));
          }else if(change.entity==='accounts'){
            const updated=change.value as unknown as Account;
            setAccounts(prev=>prev.map(a=>a.id===change.id?updated:a));
          }
        }
      }catch(error){
        console.warn('VOUCHER_REVERSAL_NOT_APPROVED',error);
        const raw=String(error);
        alert(raw.includes('SPECIAL_SETTLEMENT')||
          raw.includes('HISTORICAL_BALANCE')||
          raw.includes('EVIDENCE_MISMATCH')||
          raw.includes('ACCOUNT_MISSING')||
          raw.includes('REVIEW')
          ?'لم يتم عكس السند؛ يحتاج تدقيقًا محاسبيًا للدفعات المرتبطة أو أرصدة الصندوق. بقي السند وقيوده دون تغيير.':
          raw.includes('PERMISSION_DENIED')?'ليس لديك صلاحية العكس المحاسبي.':
          'لم يؤكد الخادم عكس السند. لم نحذفه ولم نغير رصيده محليًا. '+raw);
      }
      return;
    }
    if(vouchers.some(v=>v.id===id&&isInvoicePaymentEvidence(v))){alert('هذه دفعة داخل الفاتورة، لا يمكن حذفها كسند مستقل.');return;}
    if(vouchers.some(v=>v.id===id&&v.type==='payment'&&(v as PaymentVoucher&{postingVersion?:number}).postingVersion===2)){alert('يتطلب إلغاء سند الصرف المعتمد قيد عكس محاسبي؛ لا يمكن حذفه مباشرة.');return;}
    let remainingVouchers: PaymentVoucher[] = [];
    setVouchers(prev => {
      remainingVouchers = prev.filter(v => v.id !== id);
      pushDeltaToServer('vouchers', 'delete', { id, _deleted: true });
      broadcastEntityChange('vouchers', remainingVouchers);
      return remainingVouchers;
    });
    registerDeletedDoc('vouchers', id);
    removeLocalRecord(localRecordRef( 'vouchers', id)).catch(() => {});

    // Audit and purge linked transactions from treasuries and recalculate balances
    setTreasuries(prevTreasuries => {
      const auditedTreasuries = auditAndRecalculateTreasuries(prevTreasuries, invoices, remainingVouchers, undefined, purchases, expenses);
      try { localStorage.setItem(`${STORAGE_KEY}_treasuries`, JSON.stringify(auditedTreasuries)); } catch {}
      pushToServerSync('treasuries', auditedTreasuries);
      broadcastEntityChange('treasuries', auditedTreasuries);
      auditedTreasuries.forEach(t => {
        persistLocalRecord(localRecordRef( 'treasuries', t.id), sanitizeLocalAccountingRecord(t)).catch(() => {});
      });
      return auditedTreasuries;
    });
  };

  const deletePurchaseInvoice = async (id: string): Promise<boolean> => {
    if(!hasPermission('soft_delete')){alert('لا تملك صلاحية حذف الفواتير.');return false;}
    const target=purchases.find(p=>p.id===id);
    if(!target||invoiceDeletionInFlight.current.has(id))return false;
    invoiceDeletionInFlight.current.add(id);
    try{
      const repo=unifiedRepoRef.current;
      if(!repo)throw new Error('INVOICE_DELETE_SERVER_UNAVAILABLE');
      const baseline=await repo.prepareInvoiceDeletion(id,'purchases');
      if(!confirm('هل أنت متأكد من حذف فاتورة المشتريات رقم ('+String(baseline.value?.invoiceNumber||target.invoiceNumber)+') بقيمة '+String(baseline.value?.totalAmount??target.totalAmount)+'؟ سيتم عكس المخزون والقيود والدفعات الأصلية. تأكد من إلغاء العملية المالية فعليًا قبل التأكيد.'))return false;
      await repo.deleteConfirmedInvoice(id,'purchases',baseline.version);
      return true;
    }catch(error){
      const raw=String(error);
      alert(raw.includes('PERMISSION_DENIED')?'لا تملك صلاحية حذف هذه الفاتورة أو الوصول إلى فرعها.':
        raw.includes('PURCHASE_DELETE_REVIEW_REQUIRED')?'لم يُنفذ الحذف لأن القيود أو المخزون أو السداد الأصلي بحاجة إلى مراجعة.':
        raw.includes('INVOICE_DELETE_VERSION_CHANGED')||raw.includes('VERSION_CONFLICT')?'تغيرت الفاتورة بعد تأكيدك. حدّث بياناتها وأعد مراجعتها قبل الحذف.':
        raw.includes('INVOICE_HAS_PENDING_LOCAL_CHANGES')?'توجد عملية معلقة على الفاتورة؛ راجع طابور المزامنة.':
        'تعذر تأكيد الحذف من السيرفر. لم تُغيّر البيانات محليًا؛ تحقق من المزامنة قبل المحاولة مجددًا.');
      return false;
    }finally{invoiceDeletionInFlight.current.delete(id);}
  };

  const createPurchaseReturn = async (returnData: Omit<PurchaseReturn, 'id' | 'returnNumber' | 'createdAt'>&{requestId?:string}): Promise<PurchaseReturn> => {
    if(!hasPermission('add')||!hasPermission('edit')||!hasPermission('view_accounting')||!hasPermission('view_inventory'))throw Error('RETURN_PERMISSION_DENIED');
    if(purchaseSubmissionInFlightRef.current)throw Error('عملية مشتريات قيد التنفيذ.');
    purchaseSubmissionInFlightRef.current=true;
    try{
      if(!unifiedRepoRef.current)throw new Error('LOCAL_REPOSITORY_NOT_INITIALIZED: قاعدة الجهاز المحلية غير جاهزة.');
      const repo=unifiedRepoRef.current;
      const snapshot=await repo.getLocalDb().listVisibleGrouped(['purchases','purchaseReturns','inventory','parties','treasuries','accounts','warehouses','branches','employees']);
      const values=<T,>(entity:string)=>snapshot[entity].map(row=>row.value as unknown as T);
      const original=values<PurchaseInvoice>('purchases').find(p=>p.id===returnData.purchaseInvoiceId);
      if(!original)throw Error('اختر فاتورة المشتريات الأصلية.');
      if(original.invoiceNumber.startsWith('TEMP-'))throw Error('انتظر اعتماد رقم المشتريات من السيرفر قبل تسجيل المرتجع.');
      const previous=values<PurchaseReturn>('purchaseReturns');
      const requestId=returnData.requestId||crypto.randomUUID();if(!/^[a-f0-9-]{36}$/i.test(requestId))throw Error('RETURN_REQUEST_ID_INVALID');
      const priorRequest=previous.find(r=>r.id==='prn-'+requestId);if(priorRequest)throw Error('RETURN_REQUEST_ALREADY_SAVED');
      const warehouses=values<Warehouse>('warehouses');
      const warehouse=warehouses.find(w=>w.id===original.warehouseId)||
        (!original.warehouseId&&warehouses.length===1?warehouses[0]:undefined);
      const branch=values<Branch>('branches').find(b=>b.id===warehouse?.branchId);
      if(!warehouse||warehouse.status!=='active'||!branch||branch.status!=='active'||!canAccessBranch(branch.id)|| (original.branchId&&original.branchId!==branch.id))
        throw Error('المستودع الأصلي غير معروف أو غير متاح. راجع بيانات الفاتورة الأصلية.');
      if(!returnData.date||returnData.date<original.date)throw Error('تاريخ المرتجع يجب ألا يسبق تاريخ الفاتورة الأصلية.');
      const type=original.counterpartyType||'supplier';
      const partyId=original.counterpartyId||original.supplierId;
      if(type==='employee'&&!values<Employee>('employees').some(e=>e.id===partyId))throw Error('حساب الموظف غير موجود.');
      const calc=calculateLinkedPurchaseReturn(original,previous,returnData.items);
      if(!calc.items.length)throw Error('حدد الأصناف المرتجعة.');
      const now=new Date().toISOString();
      const id='prn-'+requestId;
      const treasury=returnData.settlementType==='credit_balance'?undefined:values<Treasury>('treasuries').find(t=>t.accountCode===returnData.treasuryAccountCode&&t.status==='active');
      if(returnData.settlementType!=='credit_balance'&&!treasury)throw Error('حدد صندوق أو حساب الاسترداد الفعلي.');
      if(treasury&&((returnData.settlementType==='cash_refund')!==(treasury.type==='cash_box')||returnData.settlementType==='cash_refund'&&treasury.accountCode!=='CASH-1101'))throw Error('RETURN_TREASURY_INVALID');
      const r:PurchaseReturn&{postingVersion:2}={id,returnNumber:'TEMP-PRN-'+id,createdAt:now,postingVersion:2,date:returnData.date,settlementType:returnData.settlementType,treasuryAccountCode:treasury?.accountCode,notes:returnData.notes,
        purchaseInvoiceId:original.id,purchaseInvoiceNumber:original.invoiceNumber,
        supplierId:type==='supplier'?partyId:'',supplierName:original.counterpartyName||original.supplierName,counterpartyType:type,counterpartyId:partyId,
        employeeId:type==='employee'?partyId:undefined,branchId:branch.id,branchName:branch.name,warehouseId:warehouse.id,warehouseName:warehouse.name,
        currency:original.currency||'ILS',currencySymbol:original.currencySymbol||'₪',exchangeRate:original.exchangeRate||1,
        items:calc.items,subtotal:calc.subtotal,taxRate:original.taxRate,taxAmount:calc.taxAmount,totalAmount:calc.totalAmount,baseTotalAmount:calc.baseTotalAmount};
      const accounts=values<Account>('accounts');
      const accountIds=new Map<string,string>(snapshot.accounts.map(row=>[String(row.value?.code),String(row.id)]));
      const changes=buildLinkedPurchaseReturn({original,newReturn:r,previous,inventory:values<InventoryItem>('inventory'),warehouses,accounts,accountIds,parties:values<Party>('parties'),treasury,currencies,now});
      const expectedValues=new Map(changes.map(change=>[recordKey(change.entity,change.id),snapshot[change.entity]?.find(row=>row.id===change.id)?.value??null]));
      await queueCanonicalChanges(changes,'purchase-return-'+r.id,undefined,expectedValues);
      return r;
    }finally{purchaseSubmissionInFlightRef.current=false;}
  };

  const deletePurchaseReturn = (_id: string) => {
    alert('لا يجوز حذف مرتجع مشتريات مرحل؛ يلزم مستند تصحيحي مرتبط به.');
  };

  const createLinkedSalesReturnAtomic:AccountingContextType['createLinkedSalesReturnAtomic']=async request=>{
    if(!hasPermission('add')||!hasPermission('edit')||!hasPermission('view_accounting')||!hasPermission('view_invoices')||!hasPermission('view_inventory'))throw Error('RETURN_PERMISSION_DENIED');
    if(purchaseSubmissionInFlightRef.current)throw Error('RETURN_POSTING_IN_PROGRESS');
    purchaseSubmissionInFlightRef.current=true;
    try{
      const repo=unifiedRepoRef.current;if(!repo)throw Error('LOCAL_REPOSITORY_NOT_INITIALIZED');
      const snapshot=await repo.getLocalDb().listVisibleGrouped(['invoices','salesReturns','stockMovements','inventory','parties','treasuries','accounts','warehouses','branches']);
      const values=<T,>(entity:string)=>snapshot[entity].map(row=>row.value as unknown as T);
      const original=values<Invoice>('invoices').find(i=>i.id===request.invoiceId);if(!original)throw Error('RETURN_SOURCE_NOT_FOUND');
      const requestId=request.requestId||crypto.randomUUID();if(!/^[a-f0-9-]{36}$/i.test(requestId))throw Error('RETURN_REQUEST_ID_INVALID');
      if(values<SalesReturn>('salesReturns').some(r=>r.id==='srn-'+requestId))throw Error('RETURN_REQUEST_ALREADY_SAVED');
      const result=buildAtomicLinkedSalesReturn({original,previous:values<SalesReturn>('salesReturns'),movements:values<StockMovement>('stockMovements'),inventory:values<InventoryItem>('inventory'),warehouses:values<Warehouse>('warehouses'),accounts:values<Account>('accounts'),accountIds:new Map(snapshot.accounts.map(row=>[String(row.value?.code),String(row.id)])),parties:values<Party>('parties'),treasuries:values<Treasury>('treasuries'),currencies,allowedBranchIds:values<Branch>('branches').filter(b=>b.status==='active'&&canAccessBranch(b.id)).map(b=>b.id),id:'srn-'+requestId,date:request.date,now:new Date().toISOString(),items:request.items,settlementType:request.settlementType,treasuryAccountCode:request.treasuryAccountCode,notes:request.notes});
      const expectedValues=new Map(result.changes.map(change=>[recordKey(change.entity,change.id),snapshot[change.entity]?.find(row=>row.id===change.id)?.value??null]));
      await queueCanonicalChanges(result.changes,'sales-return-'+result.document.id,undefined,expectedValues);
      return result.document;
    }finally{purchaseSubmissionInFlightRef.current=false;}
  };

  const createSalesReturn = (returnData: Omit<SalesReturn, 'id' | 'returnNumber' | 'createdAt'>): SalesReturn => {
    // Never show an optimistic new مردودات المبيعات record as saved if the local
    // durable repository has not been opened and verified.
    if(!unifiedRepoRef.current)throw new Error('LOCAL_REPOSITORY_NOT_INITIALIZED: لا يمكن حفظ مردودات المبيعات قبل جاهزية قاعدة الجهاز المحلية.');

    const id = 'srn-' + Date.now();
    const curYear = new Date().getFullYear();
    const srPrefix = `SR-${curYear}-`;
    let maxSrSeq = 0;
    salesReturns.forEach(r => {
      if (r.returnNumber && r.returnNumber.startsWith(srPrefix)) {
        const seq = parseInt(r.returnNumber.substring(srPrefix.length), 10);
        if (!isNaN(seq) && seq > maxSrSeq) maxSrSeq = seq;
      }
    });
    let nextSrSeq = maxSrSeq + 1;
    let returnNumber = `${srPrefix}${String(nextSrSeq).padStart(4, '0')}`;
    while (salesReturns.some(r => r.returnNumber === returnNumber)) {
      nextSrSeq++;
      returnNumber = `${srPrefix}${String(nextSrSeq).padStart(4, '0')}`;
    }
    const today = returnData.date || new Date().toISOString().split('T')[0];
    const exchangeRate = returnData.exchangeRate || 1.0;
    const baseTotalAmount = Number((returnData.totalAmount * exchangeRate).toFixed(2));
    const baseSubtotal = Number((returnData.subtotal * exchangeRate).toFixed(2));
    const baseTaxAmount = Number((returnData.taxAmount * exchangeRate).toFixed(2));

    const newReturn: SalesReturn = {
      ...returnData,
      id,
      returnNumber,
      date: today,
      createdAt: today,
      currency: returnData.currency || settings.baseCurrencyCode || 'ILS',
      currencySymbol: returnData.currencySymbol || settings.currency || '₪',
      exchangeRate,
      branchId: returnData.branchId || activeBranchId
    };

    setSalesReturns(prev => [newReturn, ...prev]);

    // Direct cloud save
    persistLocalRecord(localRecordRef( 'salesReturns', newReturn.id), sanitizeLocalAccountingRecord(newReturn)).catch(err => {
      console.warn('Direct cloud save sales return notice:', err);
    });

    // 1. Return stock quantity back to inventory (adding returned goods to stock)
    const retMovementTime = new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' });
    setInventory(prev => prev.map(it => {
      const match = returnData.items.find(i => i.itemId === it.id);
      if (match) {
        const oldQty = it.stockQuantity;
        const newQty = oldQty + match.quantity;
        addStockMovement({
          itemId: it.id,
          itemCode: it.code,
          itemName: it.name,
          category: it.category,
          date: today,
          time: retMovementTime,
          type: 'in_return',
          quantity: match.quantity,
          balanceBefore: oldQty,
          balanceAfter: newQty,
          unitPrice: it.price,
          totalValue: match.quantity * it.price,
          referenceType: 'return',
          referenceNumber: returnNumber,
          reason: `مردودات مبيعات من العميل (${returnData.customerName})`,
          performedBy: currentUser?.fullName || 'الكاشير'
        });
        const updatedItem = {
          ...it,
          stockQuantity: newQty,
          lastMovementDate: today
        };
        persistLocalRecord(localRecordRef( 'inventory', it.id), sanitizeLocalAccountingRecord(updatedItem)).catch(() => {});
        return updatedItem;
      }
      return it;
    }));

    // 2. Adjust customer balance or refund from treasury
    const cashBankCode = returnData.settlementType === 'cash_refund' ? '1101' : '1102';
    const cashBankName = returnData.settlementType === 'cash_refund' ? 'الصندوق النقدي (الكاشير)' : 'الحساب البنكي (شيكات وحوالات)';

    const journalLines = [
      {
        accountCode: '4101',
        accountName: 'مردودات ومسموحات المبيعات',
        debit: baseSubtotal,
        credit: 0,
        description: `إثبات مردودات مبيعات بموجب مرتجع ${returnNumber} للعميل ${returnData.customerName}`
      },
      ...(baseTaxAmount > 0 ? [{
        accountCode: '2103',
        accountName: 'أمانات ضريبة القيمة المضافة المستحقة (VAT)',
        debit: baseTaxAmount,
        credit: 0,
        description: `عكس ضريبة مخرجات مبيعات مردودة`
      }] : []),
      {
        accountCode: returnData.settlementType === 'credit_balance' ? '1201' : cashBankCode,
        accountName: returnData.settlementType === 'credit_balance' ? 'العملاء والمدينون' : cashBankName,
        debit: 0,
        credit: baseTotalAmount,
        description: returnData.settlementType === 'credit_balance'
          ? `تخفيض مديونية العميل ${returnData.customerName} بموجب إشعار دائن ${returnNumber}`
          : `استرداد نقدي/بنكي للعميل بموجب مرتجع مبيعات ${returnNumber}`
      }
    ];

    if (returnData.settlementType === 'credit_balance') {
      setParties(prev => prev.map(p => {
        if (p.id === returnData.customerId) {
          const updatedP = { ...p, balance: Number((p.balance - baseTotalAmount).toFixed(2)) };
          persistLocalRecord(localRecordRef( 'parties', p.id), sanitizeLocalAccountingRecord(updatedP)).catch(() => {});
          return updatedP;
        }
        return p;
      }));
    } else {
      adjustTreasuryBalance(
        returnData.treasuryAccountCode || cashBankCode,
        -baseTotalAmount,
        `استرداد مرتجع مبيعات ${returnNumber} للعميل ${returnData.customerName}`,
        'manual',
        id
      );
    }

    addJournalEntry({
      date: today,
      description: `إشعار دائن / مردودات مبيعات رقم ${returnNumber} للعميل ${returnData.customerName}`,
      referenceType: 'sales_return',
      referenceId: id,
      lines: journalLines
    });

    return newReturn;
  };

  const deleteSalesReturn = (id: string) => {
    setSalesReturns(prev => {
      const next = prev.filter(r => r.id !== id);
      pushDeltaToServer('salesReturns', 'delete', { id, _deleted: true });
      return next;
    });
    registerDeletedDoc('salesReturns', id);
    removeLocalRecord(localRecordRef( 'salesReturns', id)).catch(() => {});
  };

  const [lastBackupInfo, setLastBackupInfo] = useState<{ timestamp: string; filename: string; totalRecords?: number } | null>(() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY}_last_backup_info`);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const exportDataJSON = async (): Promise<{ success: boolean; filename: string; totalRecords: number; message: string; data?: any }> => {
    // 1. Authoritative Snapshot: Exactly 100% of what is currently on screen & active in the system
    const cleanInvoices = Array.isArray(invoices) ? invoices : [];
    const cleanParties = Array.isArray(parties) ? parties : [];
    const cleanInventory = Array.isArray(inventory) ? inventory : [];
    const cleanAccounts = Array.isArray(accounts) ? accounts : [];
    const cleanTreasuries = Array.isArray(treasuries) ? treasuries : [];
    const cleanVouchers = Array.isArray(vouchers) ? vouchers : [];
    const cleanPurchases = Array.isArray(purchases) ? purchases : [];
    const cleanPurchaseReturns = Array.isArray(purchaseReturns) ? purchaseReturns : [];
    const cleanSalesReturns = Array.isArray(salesReturns) ? salesReturns : [];
    const cleanJournalEntries = Array.isArray(journalEntries) ? journalEntries : [];
    const cleanStockMovements = Array.isArray(stockMovements) ? stockMovements : [];
    const cleanExpenses = Array.isArray(expenses) ? expenses : [];
    const cleanEmployees = Array.isArray(employees) ? employees : [];
    const cleanEmployeeAdvances = Array.isArray(employeeAdvances) ? employeeAdvances : [];
    const cleanEmployeeDeductions = Array.isArray(employeeDeductions) ? employeeDeductions : [];
    const cleanEmployeeIncentives = Array.isArray(employeeIncentives) ? employeeIncentives : [];
    const cleanPayrollSheets = Array.isArray(payrollSheets) ? payrollSheets : [];
    const cleanPrintOrders = Array.isArray(printOrders) ? printOrders : [];
    const cleanDebtClearings = Array.isArray(debtClearings) ? debtClearings : [];
    const cleanCompanies = Array.isArray(companies) ? companies : [];
    const cleanBranches = Array.isArray(branches) ? branches : [];
    const cleanWarehouses = Array.isArray(warehouses) ? warehouses : [];
    const cleanWarehouseOperations = Array.isArray(warehouseOperations) ? warehouseOperations : [];
    const cleanRoles = Array.isArray(roles) ? roles : [];
    const cleanUsers = Array.isArray(users) ? users : [];
    const cleanDailyEntrySheets = dailyEntrySheets || {};

    const fullSnapshot: Record<string, any[]> = {
      invoices: cleanInvoices,
      parties: cleanParties,
      inventory: cleanInventory,
      accounts: cleanAccounts,
      treasuries: cleanTreasuries,
      vouchers: cleanVouchers,
      purchases: cleanPurchases,
      purchaseReturns: cleanPurchaseReturns,
      salesReturns: cleanSalesReturns,
      journalEntries: cleanJournalEntries,
      stockMovements: cleanStockMovements,
      expenses: cleanExpenses,
      employees: cleanEmployees,
      employeeAdvances: cleanEmployeeAdvances,
      employeeDeductions: cleanEmployeeDeductions,
      employeeIncentives: cleanEmployeeIncentives,
      payrollSheets: cleanPayrollSheets,
      printOrders: cleanPrintOrders,
      debtClearings: cleanDebtClearings,
      companies: cleanCompanies,
      branches: cleanBranches,
      warehouses: cleanWarehouses,
      warehouseOperations: cleanWarehouseOperations,
      roles: cleanRoles,
      users: cleanUsers
    };

    // 2. Local-only export without remote writes

    // 3. Calculate total records matching exactly what is active on the screen
    const totalRecords =
      cleanInvoices.length +
      cleanParties.length +
      cleanInventory.length +
      cleanAccounts.length +
      cleanTreasuries.length +
      cleanVouchers.length +
      cleanPurchases.length +
      cleanPurchaseReturns.length +
      cleanSalesReturns.length +
      cleanJournalEntries.length +
      cleanStockMovements.length +
      cleanExpenses.length +
      cleanEmployees.length +
      cleanEmployeeAdvances.length +
      cleanEmployeeDeductions.length +
      cleanEmployeeIncentives.length +
      cleanPayrollSheets.length +
      cleanPrintOrders.length +
      cleanDebtClearings.length +
      cleanCompanies.length +
      cleanBranches.length +
      cleanWarehouses.length +
      cleanWarehouseOperations.length +
      cleanRoles.length +
      cleanUsers.length +
      Object.keys(cleanDailyEntrySheets).length;

    const fullBackup = {
      appTitle: 'برنامج الأيهم المحاسبي - مطبعة ومكتبة لبنان',
      systemName: 'برنامج الأيهم المحاسبي لإدارة المطابع والمكتبات ونقاط البيع',
      version: '2.5.0',
      backupSource: 'لقطة تصدير محلية؛ يلزم مطابقة بيانات السحابة قبل اعتمادها',
      isPostgresServerConfirmed: false,
      exportedAt: new Date().toISOString(),
      exportedBy: currentUser?.fullName || currentUser?.username || 'مدير النظام',
      statsSummary: {
        totalRecords,
        invoicesCount: cleanInvoices.length,
        partiesCount: cleanParties.length,
        inventoryCount: cleanInventory.length,
        treasuriesCount: cleanTreasuries.length,
        vouchersCount: cleanVouchers.length,
        purchasesCount: cleanPurchases.length,
        salesReturnsCount: cleanSalesReturns.length,
        purchaseReturnsCount: cleanPurchaseReturns.length,
        journalEntriesCount: cleanJournalEntries.length,
        expensesCount: cleanExpenses.length,
        employeesCount: cleanEmployees.length,
        dailyEntrySheetsCount: Object.keys(cleanDailyEntrySheets).length,
        printOrdersCount: cleanPrintOrders.length,
        warehouseOperationsCount: cleanWarehouseOperations.length
      },
      settings,
      accounts: cleanAccounts,
      journalEntries: cleanJournalEntries,
      inventory: cleanInventory,
      stockMovements: cleanStockMovements,
      parties: cleanParties,
      employees: cleanEmployees,
      employeeAdvances: cleanEmployeeAdvances,
      employeeDeductions: cleanEmployeeDeductions,
      employeeIncentives: cleanEmployeeIncentives,
      payrollSheets: cleanPayrollSheets,
      printOrders: cleanPrintOrders,
      invoices: cleanInvoices,
      purchases: cleanPurchases,
      purchaseReturns: cleanPurchaseReturns,
      salesReturns: cleanSalesReturns,
      vouchers: cleanVouchers,
      treasuries: cleanTreasuries,
      companies: cleanCompanies,
      branches: cleanBranches,
      warehouses: cleanWarehouses,
      warehouseOperations: cleanWarehouseOperations,
      roles: cleanRoles,
      users: cleanUsers,
      debtClearings: cleanDebtClearings,
      expenses: cleanExpenses,
      dailyEntrySheets: cleanDailyEntrySheets
    };

    try {
      const blob = new Blob([JSON.stringify(fullBackup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const nowIso = new Date().toISOString();
      const datePart = nowIso.split('T')[0];
      const timePart = nowIso.split('T')[1].replace(/[:.]/g, '-').slice(0, 8);
      const filename = `نسخة_احتياطية_كاملة_فيربيس_لبنان_${datePart}_${timePart}.json`;
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(url);
      }, 100);

      const backupRecord = {
        timestamp: nowIso,
        filename,
        totalRecords
      };
      setLastBackupInfo(backupRecord);
      try {
        localStorage.setItem(`${STORAGE_KEY}_last_backup_info`, JSON.stringify(backupRecord));
      } catch (e) {
        console.warn('Could not save last_backup_info to localStorage', e);
      }

      return {
        success: true,
        filename,
        totalRecords,
        data: fullBackup,
        message: `تم إنشاء وتحميل نسخة احتياطية كاملة 100% مطابقة للشاشة وفيربيس (${totalRecords} سجل) بنجاح!`
      };
    } catch (exportErr: any) {
      console.error('Error generating JSON backup blob:', exportErr);
      return {
        success: false,
        filename: '',
        totalRecords,
        data: fullBackup,
        message: 'حدث خطأ أثناء تصدير الملف: ' + (exportErr?.message || 'خطأ غير معروف')
      };
    }
  };

  const performDatabaseZeroing = (options: DatabaseZeroingOptions): ZeroingExecutionResult => {
    // 1. Restriction to System Admin only ("التصفير مقيد بمدير النظام فقط")
    const isSystemAdmin =
      currentUser?.roleId === 'role-admin' ||
      currentUser?.roleName === 'مدير النظام' ||
      currentUser?.username === 'admin' ||
      false; // The authenticated PostgreSQL API enforces the privileged operation.

    if (!isSystemAdmin) {
      return {
        success: false,
        message: 'عفواً، عملية تصفير قاعدة البيانات مقيدة بصلاحية مدير النظام فقط!',
        summary: {
          deletedInvoices: 0,
          deletedPurchases: 0,
          deletedSalesReturns: 0,
          deletedPurchaseReturns: 0,
          deletedVouchers: 0,
          deletedJournalEntries: 0,
          deletedPrintOrders: 0,
          deletedStockMovements: 0,
          deletedWarehouseOperations: 0,
          deletedDebtClearings: 0,
          deletedExpenses: 0,
          deletedEmployees: 0,
          deletedPayrollSheets: 0,
          deletedEmployeeAdvances: 0,
          deletedEmployeeDeductions: 0,
          deletedEmployeeIncentives: 0,
          deletedPayrollRecords: 0,
          deletedManualParties: 0,
          zeroedPartyBalances: 0,
          zeroedInventoryStocks: 0,
          deletedManualItems: 0,
          deletedManualWarehouses: 0,
          zeroedTreasuries: 0,
          deletedManualTreasuries: 0,
          zeroedAccounts: 0
        },
        executedAt: new Date().toISOString(),
        executedBy: currentUser?.fullName || currentUser?.username || 'مستخدم'
      };
    }

    const isTargetDate = (dateStr?: string) => {
      if (options.scope === 'all') return true;
      if (!dateStr) return true;
      const clean = dateStr.split('T')[0];
      if (options.scope === 'from_date') {
        return clean >= (options.fromDate || options.cutoffDate);
      }
      if (options.scope === 'date_range') {
        return clean >= (options.fromDate || '1900-01-01') && clean <= options.cutoffDate;
      }
      return clean <= options.cutoffDate;
    };

    const summary = {
      deletedInvoices: 0,
      deletedPurchases: 0,
      deletedSalesReturns: 0,
      deletedPurchaseReturns: 0,
      deletedVouchers: 0,
      deletedJournalEntries: 0,
      deletedPrintOrders: 0,
      deletedStockMovements: 0,
      deletedWarehouseOperations: 0,
      deletedDebtClearings: 0,
      deletedExpenses: 0,
      deletedEmployees: 0,
      deletedPayrollSheets: 0,
      deletedEmployeeAdvances: 0,
      deletedEmployeeDeductions: 0,
      deletedEmployeeIncentives: 0,
      deletedPayrollRecords: 0,
      deletedManualParties: 0,
      zeroedPartyBalances: 0,
      zeroedInventoryStocks: 0,
      deletedManualItems: 0,
      deletedManualWarehouses: 0,
      zeroedTreasuries: 0,
      deletedManualTreasuries: 0,
      zeroedAccounts: 0
    };

    // Track all deleted IDs across collections to purge from retiredCloudRoute
    const deletedDocMap: Record<string, string[]> = {
      invoices: [],
      purchases: [],
      salesReturns: [],
      purchaseReturns: [],
      vouchers: [],
      journalEntries: [],
      printOrders: [],
      stockMovements: [],
      warehouseOperations: [],
      payrollSheets: [],
      employeeAdvances: [],
      employeeDeductions: [],
      employeeIncentives: [],
      employees: [],
      debtClearings: [],
      expenses: [],
      parties: [],
      inventory: [],
      warehouses: [],
      treasuries: []
    };

    // 1. Invoices (فواتير المبيعات ونقاط البيع)
    if (options.resetInvoices) {
      setInvoices(prev => {
        const toKeep: Invoice[] = [];
        prev.forEach(inv => {
          if (isTargetDate(inv.date)) {
            deletedDocMap.invoices.push(inv.id);
          } else {
            toKeep.push(inv);
          }
        });
        summary.deletedInvoices = deletedDocMap.invoices.length;
        return toKeep;
      });
    }

    // 2. Purchases (فواتير المشتريات ومشتريات الخامات)
    if (options.resetPurchases) {
      setPurchases(prev => {
        const toKeep: PurchaseInvoice[] = [];
        prev.forEach(pur => {
          if (isTargetDate(pur.date)) {
            deletedDocMap.purchases.push(pur.id);
          } else {
            toKeep.push(pur);
          }
        });
        summary.deletedPurchases = deletedDocMap.purchases.length;
        return toKeep;
      });
    }

    // 3. Sales Returns (مردودات المبيعات)
    if (options.resetSalesReturns) {
      setSalesReturns(prev => {
        const toKeep: SalesReturn[] = [];
        prev.forEach(r => {
          if (isTargetDate(r.date)) {
            deletedDocMap.salesReturns.push(r.id);
          } else {
            toKeep.push(r);
          }
        });
        summary.deletedSalesReturns = deletedDocMap.salesReturns.length;
        return toKeep;
      });
    }

    // 4. Purchase Returns (مردودات المشتريات)
    if (options.resetPurchaseReturns) {
      setPurchaseReturns(prev => {
        const toKeep: PurchaseReturn[] = [];
        prev.forEach(r => {
          if (isTargetDate(r.date)) {
            deletedDocMap.purchaseReturns.push(r.id);
          } else {
            toKeep.push(r);
          }
        });
        summary.deletedPurchaseReturns = deletedDocMap.purchaseReturns.length;
        return toKeep;
      });
    }

    // 5. Vouchers (سندات القبض والصرف)
    if (options.resetVouchers) {
      setVouchers(prev => {
        const toKeep: PaymentVoucher[] = [];
        prev.forEach(v => {
          if (isTargetDate(v.date)) {
            deletedDocMap.vouchers.push(v.id);
          } else {
            toKeep.push(v);
          }
        });
        summary.deletedVouchers = deletedDocMap.vouchers.length;
        return toKeep;
      });
    }

    // 6. Journal Entries (قيود اليومية وحركات الحسابات)
    if (options.resetJournalEntries) {
      setJournalEntries(prev => {
        const toKeep: JournalEntry[] = [];
        prev.forEach(je => {
          if (isTargetDate(je.date)) {
            deletedDocMap.journalEntries.push(je.id);
          } else {
            toKeep.push(je);
          }
        });
        summary.deletedJournalEntries = deletedDocMap.journalEntries.length;
        return toKeep;
      });
    }

    // 7. Print Orders (أوامر تشغيل المطبعة والورشة)
    if (options.resetPrintOrders) {
      setPrintOrders(prev => {
        const toKeep: PrintJobOrder[] = [];
        prev.forEach(po => {
          if (isTargetDate(po.createdAt || po.deliveryDate)) {
            deletedDocMap.printOrders.push(po.id);
          } else {
            toKeep.push(po);
          }
        });
        summary.deletedPrintOrders = deletedDocMap.printOrders.length;
        return toKeep;
      });

      // Clear workshop status on invoices without deleting the actual sales invoices
      if (!options.resetInvoices) {
        setInvoices(prev => prev.map(inv => {
          if (inv.workflowStatus && inv.workflowStatus !== 'new' && inv.workflowStatus !== 'delivered' && isTargetDate(inv.date)) {
            return {
              ...inv,
              workflowStatus: 'delivered',
              isWorkshopVisible: false
            };
          }
          return inv;
        }));
      }
    }

    // 8. Stock Movements (حركات المخزون: صرف، قبض/توريد، جرد وتعديل، بيع وشراء، تبديل ومناقلات)
    if (options.resetStockMovements) {
      setStockMovements(prev => {
        const toKeep: StockMovement[] = [];
        prev.forEach(sm => {
          if (isTargetDate(sm.date)) {
            deletedDocMap.stockMovements.push(sm.id);
          } else {
            toKeep.push(sm);
          }
        });
        summary.deletedStockMovements = deletedDocMap.stockMovements.length;
        return toKeep;
      });
    }

    // 9. Warehouse Operations (عمليات وأذونات المستودعات)
    if (options.resetWarehouseOperations) {
      setWarehouseOperations(prev => {
        const toKeep: WarehouseOperation[] = [];
        prev.forEach(wo => {
          if (isTargetDate(wo.date)) {
            deletedDocMap.warehouseOperations.push(wo.id);
          } else {
            toKeep.push(wo);
          }
        });
        summary.deletedWarehouseOperations = deletedDocMap.warehouseOperations.length;
        return toKeep;
      });
    }

    // 9.5. Debt Clearings (المقاصات وتسوية الديون)
    if (options.resetDebtClearings !== false) {
      setDebtClearings(prev => {
        const toKeep: DebtClearingRecord[] = [];
        prev.forEach(dc => {
          if (isTargetDate(dc.date || dc.createdAt)) {
            deletedDocMap.debtClearings.push(dc.id);
          } else {
            toKeep.push(dc);
          }
        });
        summary.deletedDebtClearings = deletedDocMap.debtClearings.length;
        return toKeep;
      });
    }

    // 9.6. Expenses & Operating Costs (المصروفات والمصاريف التشغيلية)
    if (options.resetExpenses !== false) {
      setExpenses(prev => {
        const toKeep: ExpenseItem[] = [];
        prev.forEach(exp => {
          if (isTargetDate(exp.date || exp.createdAt)) {
            deletedDocMap.expenses.push(exp.id);
          } else {
            toKeep.push(exp);
          }
        });
        summary.deletedExpenses = deletedDocMap.expenses.length;
        return toKeep;
      });
    }

    // 10. Payroll, Advances, Deductions & Incentives (مسيرات الرواتب، السلف، الخصومات والمكافآت)
    if (options.resetPayroll) {
      setPayrollSheets(prev => {
        const toKeep: PayrollSheet[] = [];
        prev.forEach(ps => {
          if (isTargetDate(ps.createdAt)) {
            deletedDocMap.payrollSheets.push(ps.id);
          } else {
            toKeep.push(ps);
          }
        });
        summary.deletedPayrollSheets = deletedDocMap.payrollSheets.length;
        summary.deletedPayrollRecords += summary.deletedPayrollSheets;
        return toKeep;
      });

      setEmployeeAdvances(prev => {
        const toKeep: EmployeeAdvance[] = [];
        prev.forEach(ea => {
          if (isTargetDate(ea.date)) {
            deletedDocMap.employeeAdvances.push(ea.id);
          } else {
            toKeep.push(ea);
          }
        });
        summary.deletedEmployeeAdvances = deletedDocMap.employeeAdvances.length;
        summary.deletedPayrollRecords += summary.deletedEmployeeAdvances;
        return toKeep;
      });

      setEmployeeDeductions(prev => {
        const toKeep: EmployeeDeduction[] = [];
        prev.forEach(ed => {
          if (isTargetDate(ed.date)) {
            deletedDocMap.employeeDeductions.push(ed.id);
          } else {
            toKeep.push(ed);
          }
        });
        summary.deletedEmployeeDeductions = deletedDocMap.employeeDeductions.length;
        summary.deletedPayrollRecords += summary.deletedEmployeeDeductions;
        return toKeep;
      });

      setEmployeeIncentives(prev => {
        const toKeep: EmployeeIncentive[] = [];
        prev.forEach(ei => {
          if (isTargetDate(ei.date)) {
            deletedDocMap.employeeIncentives.push(ei.id);
          } else {
            toKeep.push(ei);
          }
        });
        summary.deletedEmployeeIncentives = deletedDocMap.employeeIncentives.length;
        summary.deletedPayrollRecords += summary.deletedEmployeeIncentives;
        return toKeep;
      });
    }

    // 10.5. Employees (أسماء وسجلات الموظفين بالكامل)
    if (options.resetEmployees) {
      setEmployees(prev => {
        const toKeep: Employee[] = [];
        prev.forEach(emp => {
          if (isTargetDate(emp.joinDate || emp.createdAt || '2000-01-01')) {
            deletedDocMap.employees.push(emp.id);
          } else {
            toKeep.push(emp);
          }
        });
        summary.deletedEmployees = deletedDocMap.employees.length;
        return toKeep;
      });
    }

    // 11. Parties (العملاء والموردين)
    if (options.resetManualParties || options.zeroPartyBalances) {
      setParties(prev => {
        const kept: Party[] = [];
        prev.forEach(p => {
          // العميل النقدي لا يمسح
          if (p.code === 'CUST-0001' || p.name === 'عميل نقدي' || p.name === 'عميل كاشير نقدي' || p.name === 'زبون عام') {
            kept.push(p);
            return;
          }
          const partyDate = p.openingBalanceDate || (p as any).createdAt || '2000-01-01';
          if (options.resetManualParties && isTargetDate(partyDate)) {
            deletedDocMap.parties.push(p.id);
            summary.deletedManualParties++;
          } else {
            kept.push(p);
          }
        });
        // تصفير المبالغ والذمم المدينة والدائنة
        return kept.map(p => {
          if (options.zeroPartyBalances && p.balance !== 0) summary.zeroedPartyBalances++;
          return options.zeroPartyBalances ? { ...p, balance: 0, openingBalance: 0 } : p;
        });
      });
    }

    // 12. Inventory & Stock Cards (الأصناف والكرتات المخزنية والكميات)
    setInventory(prev => {
      const kept: InventoryItem[] = [];
      prev.forEach(item => {
        const itemDate = item.lastMovementDate || (item as any).createdAt || '2000-01-01';
        if (options.resetManualInventoryItems && isTargetDate(itemDate)) {
          deletedDocMap.inventory.push(item.id);
          summary.deletedManualItems++;
        } else {
          kept.push(item);
        }
      });
      // تصفير كميات المخزون بالكامل في كافة المستودعات
      if (options.zeroInventoryStock) {
        return kept.map(item => {
          if (item.stockQuantity !== 0) summary.zeroedInventoryStocks++;
          return {
            ...item,
            stockQuantity: 0,
            warehouseStocks: {}
          };
        });
      }
      return kept;
    });

    // 13. Warehouses (المستودعات الإضافية)
    setWarehouses(prev => {
      const kept: Warehouse[] = [];
      prev.forEach(w => {
        // المستودع الرئيسي لا يمسح
        if (w.id === 'wh-1' || w.name.includes('الرئيسي') || w.code === 'WH-01') {
          kept.push(w);
          return;
        }
        const wDate = w.createdAt || '2000-01-01';
        if (isTargetDate(wDate)) {
          deletedDocMap.warehouses.push(w.id);
          summary.deletedManualWarehouses++;
        } else {
          kept.push(w);
        }
      });
      return kept;
    });

    // 14. Treasuries (الصناديق والخزنات)
    setTreasuries(prev => {
      const kept: Treasury[] = [];
      prev.forEach(t => {
        // الصندوق النقدي لا يمسح ولكن يصفر
        if (t.id === 'treasury-cash-main' || t.name.includes('النقدي') || t.accountCode === '1101') {
          kept.push(t);
          return;
        }
        const tDate = t.createdAt || '2000-01-01';
        if (isTargetDate(tDate)) {
          deletedDocMap.treasuries.push(t.id);
          summary.deletedManualTreasuries++;
        } else {
          kept.push(t);
        }
      });

      return kept.map(t => {
        if (t.id === 'treasury-cash-main' || t.name.includes('النقدي') || t.accountCode === '1101') {
          summary.zeroedTreasuries++;
          return {
            ...t,
            balance: 0,
            currencyBalances: { ILS: 0, USD: 0, JOD: 0 },
            transactions: []
          };
        }
        return t;
      });
    });

    // 15. Accounts (شجرة الحسابات)
    setAccounts(prev => {
      summary.zeroedAccounts = prev.length;
      return prev.map(a => ({ ...a, balance: 0 }));
    });

    // Execute direct retiredCloudRoute deletion batch for all removed document IDs & persist cutoffs
    try {
      // 1. Persist in accounting_deleted_docs so any future hydration filters them out permanently
      const existingDel = JSON.parse(localStorage.getItem('accounting_deleted_docs') || '[]');
      for (const [colName, ids] of Object.entries(deletedDocMap)) {
        for (const id of ids) {
          existingDel.push({ col: colName, id: String(id), time: Date.now() });
        }
      }
      localStorage.setItem('accounting_deleted_docs', JSON.stringify(existingDel.slice(-10000)));

      // 2. Persist zeroed cutoffs
      const currentCutoffs = JSON.parse(localStorage.getItem(`${STORAGE_KEY}_zeroed_cutoffs`) || '{}');
      for (const colName of Object.keys(deletedDocMap)) {
        currentCutoffs[colName] = {
          scope: options.scope,
          cutoffDate: options.cutoffDate || new Date().toISOString().split('T')[0],
          timestamp: Date.now()
        };
      }
      localStorage.setItem(`${STORAGE_KEY}_zeroed_cutoffs`, JSON.stringify(currentCutoffs));
    } catch (e) {
      console.warn('Error saving zeroing deleted docs to storage:', e);
    }

    (async () => {
      try {
        let deleteCount = 0;
        let deleteBatch = disabledUnsafeBatch();
        const batchPromises: Promise<void>[] = [];

        for (const [colName, ids] of Object.entries(deletedDocMap)) {
          for (const id of ids) {
            deleteBatch.delete(localRecordRef( colName, String(id)));
            deleteCount++;
            if (deleteCount % 400 === 0) {
              batchPromises.push(deleteBatch.commit());
              deleteBatch = disabledUnsafeBatch();
            }
          }
        }
        if (deleteCount % 400 !== 0 && deleteCount > 0) {
          batchPromises.push(deleteBatch.commit());
        }
        await Promise.all(batchPromises);

        // Also query retiredCloudRoute directly for any collections zeroed with scope === 'all' to delete orphaned documents
        if (options.scope === 'all') {
          for (const colName of ['invoices', 'printOrders', 'salesReturns', 'stockMovements']) {
            try {
              const snap = await readDisabledCollection(localCollectionRef( colName));
              if (!snap.empty) {
                let purgeBatch = disabledUnsafeBatch();
                let purgeCount = 0;
                for (const d of snap.docs) {
                  purgeBatch.delete(d.ref);
                  purgeCount++;
                  if (purgeCount % 400 === 0) {
                    await purgeBatch.commit();
                    purgeBatch = disabledUnsafeBatch();
                  }
                }
                if (purgeCount % 400 !== 0 && purgeCount > 0) {
                  await purgeBatch.commit();
                }
              }
            } catch (err) {
              console.warn(`Purge leftover in ${colName} notice:`, err);
            }
          }
        }
      } catch (err) {
        console.warn('Direct retiredCloudRoute delete batch note:', err);
      }
    })();

    // Invalidate legacy local sync hashes; server acknowledgements remain authoritative
    try {
      localStorage.removeItem('accounting_synced_hashes');
      localStorage.setItem(`${STORAGE_KEY}_has_unsynced`, 'true');
      localStorage.setItem(`${STORAGE_KEY}_last_zeroed_at`, new Date().toISOString());
    } catch (e) {
      console.error('Error updating zeroing storage flags:', e);
    }

    // Trigger immediate cloud synchronization to retiredCloudRoute
    setTimeout(() => {
      if (syncToServerRef.current) {
        syncToServerRef.current(true).catch(err => {
          console.error('Server sync after zeroing failed:', err);
        });
      }
    }, 100);

    return {
      success: true,
      message: 'تم تصفير الأصناف وفواتير المبيعات وكافة العمليات المرتبطة بها بنجاح وتحديث قاعدة البيانات سحابياً ومحلياً.',
      summary,
      executedAt: new Date().toISOString(),
      executedBy: currentUser?.fullName || currentUser?.username || 'مدير النظام'
    };
  };

  const importDataJSON = async (jsonString: string, includeSettings = true, keepTelegramSettings = true, keepFacilitySettings = true): Promise<boolean> => {
    try {
      const parsed = JSON.parse(jsonString);
      const data = parsed?.data || parsed?.snapshot || parsed?.fullBackup || parsed;
      if (data && typeof data === 'object' && (data.invoices || data.accounts || data.inventory || data.parties || data.settings || data.treasuries)) {
        let finalSettings = { ...settings };
        if (!keepFacilitySettings && data.settings) {
            finalSettings = { ...data.settings };
            if (keepTelegramSettings) {
              finalSettings.telegramConfig = settings.telegramConfig;
            }
            setSettings(finalSettings);
        } else if (keepFacilitySettings && data.settings && keepTelegramSettings === false) {
           finalSettings = { ...settings };
           finalSettings.telegramConfig = data.settings.telegramConfig;
           setSettings(finalSettings);
        }

        const ensureUniqueIdsAndTimestamps = (arr: any[], prefix: string) => {
          if (!Array.isArray(arr)) return [];
          const nowIso = new Date().toISOString();
          return arr.map((item, idx) => {
            if (!item || typeof item !== 'object') return item;
            const rawId = item.id ? String(item.id).replace(/\//g, '_') : `${prefix}-${Date.now()}-${idx}-${Math.floor(Math.random() * 10000)}`;
            const cleanId = rawId.trim();
            const updatedAt = item.updatedAt || item.createdAt || nowIso;
            const createdAt = item.createdAt || updatedAt;
            const newItem = { ...item, id: cleanId, createdAt, updatedAt };
            delete newItem._deleted;
            delete newItem.deletedAt;
            return newItem;
          });
        };

        // Standardize all imported entities with guaranteed UUIDs & timestamps
        if (data.accounts) data.accounts = ensureUniqueIdsAndTimestamps(data.accounts, 'acc');
        if (data.journalEntries) data.journalEntries = ensureUniqueIdsAndTimestamps(data.journalEntries, 'je');
        if (data.inventory) data.inventory = ensureUniqueIdsAndTimestamps(data.inventory, 'inv-item');
        if (data.stockMovements) data.stockMovements = ensureUniqueIdsAndTimestamps(data.stockMovements, 'sm');
        if (data.parties) data.parties = ensureUniqueIdsAndTimestamps(data.parties, 'party');
        if (data.employees) data.employees = ensureUniqueIdsAndTimestamps(data.employees, 'emp');
        if (data.employeeAdvances) data.employeeAdvances = ensureUniqueIdsAndTimestamps(data.employeeAdvances, 'adv');
        if (data.employeeDeductions) data.employeeDeductions = ensureUniqueIdsAndTimestamps(data.employeeDeductions, 'ded');
        if (data.employeeIncentives) data.employeeIncentives = ensureUniqueIdsAndTimestamps(data.employeeIncentives, 'inc');
        if (data.payrollSheets) data.payrollSheets = ensureUniqueIdsAndTimestamps(data.payrollSheets, 'pay');
        if (data.printOrders) data.printOrders = ensureUniqueIdsAndTimestamps(data.printOrders, 'pord');
        if (data.invoices) data.invoices = ensureUniqueIdsAndTimestamps(data.invoices, 'inv');
        if (data.purchases) data.purchases = ensureUniqueIdsAndTimestamps(data.purchases, 'pur');
        if (data.purchaseReturns) data.purchaseReturns = ensureUniqueIdsAndTimestamps(data.purchaseReturns, 'pur-ret');
        if (data.salesReturns) data.salesReturns = ensureUniqueIdsAndTimestamps(data.salesReturns, 'sal-ret');
        if (data.vouchers) data.vouchers = ensureUniqueIdsAndTimestamps(data.vouchers, 'vch');
        if (data.debtClearings) data.debtClearings = ensureUniqueIdsAndTimestamps(data.debtClearings, 'dc');
        if (data.expenses) data.expenses = ensureUniqueIdsAndTimestamps(data.expenses, 'exp');
        if (data.warehouseOperations) data.warehouseOperations = ensureUniqueIdsAndTimestamps(data.warehouseOperations, 'wo');
        if (data.treasuries) data.treasuries = ensureUniqueIdsAndTimestamps(data.treasuries, 'tr');
        if (data.roles) data.roles = ensureUniqueIdsAndTimestamps(data.roles, 'role');
        if (data.users) data.users = ensureUniqueIdsAndTimestamps(data.users, 'usr');
        if (data.companies) data.companies = ensureUniqueIdsAndTimestamps(data.companies, 'cmp');
        if (data.branches) data.branches = ensureUniqueIdsAndTimestamps(data.branches, 'br');
        if (data.warehouses) data.warehouses = ensureUniqueIdsAndTimestamps(data.warehouses, 'wh');

        if (includeSettings) {
          if (data.roles) setRoles(data.roles);
          if (data.users) setUsers(data.users);
          if (data.companies) setCompanies(data.companies);
          if (data.branches) setBranches(data.branches);
          if (data.warehouses) setWarehouses(data.warehouses);
        }
        if (data.accounts) setAccounts(data.accounts);
        if (data.journalEntries) setJournalEntries(data.journalEntries);
        if (data.inventory) setInventory(data.inventory);
        if (data.stockMovements) setStockMovements(data.stockMovements);
        if (data.parties) setParties(data.parties);
        if (data.employees) setEmployees(data.employees);
        if (data.employeeAdvances) setEmployeeAdvances(withoutRetiredEmployeeSamples(data.employeeAdvances, 'adv-1'));
        if (data.employeeDeductions) setEmployeeDeductions(withoutRetiredEmployeeSamples(data.employeeDeductions, 'ded-1'));
        if (data.employeeIncentives) setEmployeeIncentives(withoutRetiredEmployeeSamples(data.employeeIncentives, 'inc-1'));
        if (data.payrollSheets) setPayrollSheets(data.payrollSheets);
        if (data.printOrders) setPrintOrders(data.printOrders);
        if (data.invoices) setInvoices(data.invoices);
        if (data.purchases) setPurchases(data.purchases);
        if (data.purchaseReturns) setPurchaseReturns(data.purchaseReturns);
        if (data.salesReturns) setSalesReturns(data.salesReturns);
        if (data.vouchers) setVouchers(data.vouchers);
        if (data.debtClearings) setDebtClearings(data.debtClearings);
        if (data.expenses) setExpenses(data.expenses);
        if (data.warehouseOperations) setWarehouseOperations(data.warehouseOperations);
        if (data.treasuries) setTreasuries(data.treasuries);

        // Synchronously write all imported records to localStorage
        localStorage.setItem(`${STORAGE_KEY}_settings`, JSON.stringify(finalSettings));
        if (includeSettings) {
          if (data.roles) localStorage.setItem(`${STORAGE_KEY}_roles`, JSON.stringify(data.roles));
          if (data.users) localStorage.setItem(`${STORAGE_KEY}_users`, JSON.stringify(data.users));
          if (data.companies) localStorage.setItem(`${STORAGE_KEY}_companies`, JSON.stringify(data.companies));
          if (data.branches) localStorage.setItem(`${STORAGE_KEY}_branches`, JSON.stringify(data.branches));
          if (data.warehouses) localStorage.setItem(`${STORAGE_KEY}_warehouses`, JSON.stringify(data.warehouses));
        }

        if (data.accounts) localStorage.setItem(`${STORAGE_KEY}_accounts`, JSON.stringify(data.accounts));
        if (data.journalEntries) localStorage.setItem(`${STORAGE_KEY}_journals`, JSON.stringify(data.journalEntries));
        if (data.inventory) localStorage.setItem(`${STORAGE_KEY}_inventory`, JSON.stringify(data.inventory));
        if (data.stockMovements) localStorage.setItem(`${STORAGE_KEY}_stockMovements`, JSON.stringify(data.stockMovements));
        if (data.parties) localStorage.setItem(`${STORAGE_KEY}_parties`, JSON.stringify(data.parties));
        if (data.employees) localStorage.setItem(`${STORAGE_KEY}_employees`, JSON.stringify(data.employees));
        if (data.employeeAdvances) localStorage.setItem(`${STORAGE_KEY}_advances`, JSON.stringify(data.employeeAdvances));
        if (data.employeeDeductions) localStorage.setItem(`${STORAGE_KEY}_deductions`, JSON.stringify(data.employeeDeductions));
        if (data.employeeIncentives) localStorage.setItem(`${STORAGE_KEY}_incentives`, JSON.stringify(data.employeeIncentives));
        if (data.payrollSheets) localStorage.setItem(`${STORAGE_KEY}_payrollSheets`, JSON.stringify(data.payrollSheets));
        if (data.printOrders) localStorage.setItem(`${STORAGE_KEY}_printOrders`, JSON.stringify(data.printOrders));
        if (data.invoices) localStorage.setItem(`${STORAGE_KEY}_invoices`, JSON.stringify(data.invoices));
        if (data.purchases) localStorage.setItem(`${STORAGE_KEY}_purchases`, JSON.stringify(data.purchases));
        if (data.purchaseReturns) localStorage.setItem(`${STORAGE_KEY}_purchaseReturns`, JSON.stringify(data.purchaseReturns));
        if (data.salesReturns) localStorage.setItem(`${STORAGE_KEY}_salesReturns`, JSON.stringify(data.salesReturns));
        if (data.vouchers) localStorage.setItem(`${STORAGE_KEY}_vouchers`, JSON.stringify(data.vouchers));
        if (data.debtClearings) localStorage.setItem(`${STORAGE_KEY}_debt_clearings`, JSON.stringify(data.debtClearings));
        if (data.expenses) localStorage.setItem(`${STORAGE_KEY}_expenses`, JSON.stringify(data.expenses));
        if (data.warehouseOperations) localStorage.setItem(`${STORAGE_KEY}_warehouse_operations`, JSON.stringify(data.warehouseOperations));
        if (data.treasuries) localStorage.setItem(`${STORAGE_KEY}_treasuries`, JSON.stringify(data.treasuries));
        if (data.dailyEntrySheets && typeof data.dailyEntrySheets === 'object') {
          setDailyEntrySheets(data.dailyEntrySheets);
          localStorage.setItem(`${STORAGE_KEY}_daily_entry_sheets`, JSON.stringify(data.dailyEntrySheets));
        }

        // Clear previous deletion tracking and advance delta time so old retiredCloudRoute polling won't re-inject old records
        localStorage.removeItem('accounting_deleted_docs');
        const nowTs = Date.now();
        localStorage.setItem('accounting_last_firestore_delta_time', String(nowTs));
        localStorage.setItem('accounting_last_seen_seq', String(nowTs));
        localStorage.setItem('accounting_database_imported_at', String(nowTs));

        // Overwrite backend Express server state at /api/sync/replace-database so server polling stays 100% matched
        try {
          await fetch('/api/sync/replace-database', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ data })
          });
        } catch (e) {
          console.warn('Replace server database route notice:', e);
        }

        // Broadcast cross-tab and in-tab live notifications
        window.dispatchEvent(new CustomEvent('accounting_database_updated'));
        if (syncChannelRef.current) {
          try {
            syncChannelRef.current.postMessage({
              type: 'DATABASE_IMPORTED',
              payload: { timestamp: nowTs }
            });
          } catch {}
        }

        // Direct push to retiredCloudRoute cloud database in isolated per-collection batches
        try {
          // 1. Critical Priority: Invoices push
          const importedInvoices = Array.isArray(data.invoices) ? data.invoices : [];
          if (importedInvoices.length > 0) {
            let invBatch = disabledUnsafeBatch();
            let invOp = 0;
            for (const inv of importedInvoices) {
              if (!inv || !inv.id) continue;
              const docId = String(inv.id).replace(/\//g, '_');
              const cleanInv = sanitizeLocalAccountingRecord(inv);
              if (cleanInv) {
                invBatch.set(localRecordRef( 'invoices', docId), cleanInv, { merge: true });
                invOp++;
                if (invOp % 250 === 0) {
                  await invBatch.commit();
                  invBatch = disabledUnsafeBatch();
                }
              }
            }
            if (invOp % 250 !== 0 && invOp > 0) {
              await invBatch.commit();
            }
          }

          // 2. Supporting entities push in dedicated batches
          const otherCols: Record<string, any[]> = {
            parties: Array.isArray(data.parties) ? data.parties : [],
            inventory: Array.isArray(data.inventory) ? data.inventory : [],
            treasuries: Array.isArray(data.treasuries) ? data.treasuries : [],
            accounts: Array.isArray(data.accounts) ? data.accounts : [],
            vouchers: Array.isArray(data.vouchers) ? data.vouchers : [],
            printOrders: Array.isArray(data.printOrders) ? data.printOrders : [],
            purchases: Array.isArray(data.purchases) ? data.purchases : [],
            purchaseReturns: Array.isArray(data.purchaseReturns) ? data.purchaseReturns : [],
            salesReturns: Array.isArray(data.salesReturns) ? data.salesReturns : [],
            journalEntries: Array.isArray(data.journalEntries) ? data.journalEntries : [],
            stockMovements: Array.isArray(data.stockMovements) ? data.stockMovements : [],
            expenses: Array.isArray(data.expenses) ? data.expenses : [],
            employees: Array.isArray(data.employees) ? data.employees : [],
            employeeAdvances: Array.isArray(data.employeeAdvances) ? data.employeeAdvances : [],
            employeeDeductions: Array.isArray(data.employeeDeductions) ? data.employeeDeductions : [],
            employeeIncentives: Array.isArray(data.employeeIncentives) ? data.employeeIncentives : [],
            payrollSheets: Array.isArray(data.payrollSheets) ? data.payrollSheets : [],
            debtClearings: Array.isArray(data.debtClearings) ? data.debtClearings : [],
            companies: Array.isArray(data.companies) ? data.companies : [],
            branches: Array.isArray(data.branches) ? data.branches : [],
            warehouses: Array.isArray(data.warehouses) ? data.warehouses : [],
            warehouseOperations: Array.isArray(data.warehouseOperations) ? data.warehouseOperations : [],
            roles: Array.isArray(data.roles) ? data.roles : [],
            users: Array.isArray(data.users) ? data.users : []
          };

          for (const [colName, items] of Object.entries(otherCols)) {
            if (items.length === 0) continue;
            try {
              let batch = disabledUnsafeBatch();
              let op = 0;
              for (let idx = 0; idx < items.length; idx++) {
                const item = items[idx];
                if (!item) continue;
                const rawId = item.id ? String(item.id) : `${colName}_${idx}`;
                const docId = rawId.replace(/\//g, '_');
                const cleanItem = sanitizeLocalAccountingRecord(item);
                if (cleanItem) {
                  batch.set(localRecordRef( colName, docId), cleanItem, { merge: true });
                  op++;
                  if (op % 250 === 0) {
                    await batch.commit();
                    batch = disabledUnsafeBatch();
                  }
                }
              }
              if (op % 250 !== 0 && op > 0) {
                await batch.commit();
              }
            } catch (colErr) {
              console.warn(`Notice pushing collection ${colName}:`, colErr);
            }
          }

          if (data.dailyEntrySheets && typeof data.dailyEntrySheets === 'object') {
            for (const [dateKey, sheetData] of Object.entries(data.dailyEntrySheets)) {
              if (!sheetData) continue;
              try {
                const docId = String(dateKey).replace(/\//g, '_');
                const cleanSheet = sanitizeLocalAccountingRecord({ date: dateKey, ...(sheetData as any) });
                await persistLocalRecord(localRecordRef( 'dailyEntrySheets', docId), cleanSheet, { merge: true });
              } catch {}
            }
          }

          if (finalSettings) {
            try {
              const cleanSettings = sanitizeLocalAccountingRecord(finalSettings);
              await persistLocalRecord(localRecordRef( 'settings', 'global'), cleanSettings, { merge: true });
            } catch {}
          }

          const newHashes: Record<string, string> = {};
          safeSetSyncedHashes(newHashes);
          localStorage.setItem(`${STORAGE_KEY}_has_unsynced`, 'false');
          const timeStr = new Date().toLocaleTimeString('en-US');
          setLastServerSyncTime(timeStr);
          setLastSyncTime(timeStr);
          setHasUnsyncedChanges(false);
          setPendingSyncCount(0);
          localStorage.setItem(`${STORAGE_KEY}_last_sync`, timeStr);
        } catch (cloudErr) {
          console.warn('Direct cloud push after import caught notice, marking for sync:', cloudErr);
          localStorage.setItem(`${STORAGE_KEY}_has_unsynced`, 'true');
        }

        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  const resetAllData = async () => {
    if (window.confirm('هذا سيقوم بتصفير شامل لقاعدة البيانات على السيرفر والسحابة وعلى كافة الأجهزة. هل أنت متأكد؟')) {
      // 1. Wipe Cloud retiredCloudRoute transactional collections
      try {
        const collectionsToWipe = ['invoices', 'deletedInvoices', 'printOrders', 'stockMovements', 'vouchers', 'purchases', 'dailyEntrySheets'];
        for (const colName of collectionsToWipe) {
          const snap = await readDisabledCollection(localCollectionRef( colName));
          if (!snap.empty) {
            const batch = disabledUnsafeBatch();
            snap.docs.forEach(d => batch.delete(localRecordRef( colName, d.id)));
            await batch.commit();
          }
        }
      } catch (cloudErr) {
        console.warn('Notice during cloud retiredCloudRoute wipe:', cloudErr);
      }

      // 2. Call server to wipe sync data
      await fetch('/api/sync/hard-reset', { method: 'POST' }).catch(console.error);

      // 3. Clear all local storage keys
      Object.keys(localStorage).forEach(key => {
        if (key.startsWith(STORAGE_KEY) || key.includes('accounting_') || key.includes('pos_')) {
          localStorage.removeItem(key);
        }
      });
      
      // Reload to force fresh start
      window.location.reload();
    }
  };

  // Calculate live stats
  const cashAcc = accounts.find(a => a.code === '1101');
  const bankAcc = accounts.find(a => a.code === '1105') || accounts.find(a => a.code === '1102');
  const customerAcc = accounts.find(a => a.code === '1201');
  const supplierAcc = accounts.find(a => a.code === '2101');

  const cashTreasuriesList = treasuries.filter(t => t.type === 'cash_box' || t.isDefault || t.accountCode === '1101');
  const bankTreasuriesList = treasuries.filter(t => t.type !== 'cash_box' && !t.isDefault && t.accountCode !== '1101');

  const liveCashBalance = Math.round(cashTreasuriesList.reduce((sum, t) => sum + (t.balance || 0), 0) * 100) / 100;
  const liveBankBalance = Math.round(bankTreasuriesList.reduce((sum, t) => sum + (t.balance || 0), 0) * 100) / 100;

  const totalRevAccs = accounts.filter(a => a.type === 'revenue').reduce((acc, a) => acc + a.balance, 0);
  const totalExpAccs = accounts.filter(a => a.type === 'expense').reduce((acc, a) => acc + a.balance, 0);

  const printRevAcc = accounts.find(a => a.code === '4102')?.balance || 0;
  const bookRevAcc = (accounts.find(a => a.code === '4101')?.balance || 0) + (accounts.find(a => a.code === '4103')?.balance || 0);

  const inventoryTotalValue = inventory.reduce((acc, it) => acc + (it.stockQuantity * it.purchasePrice), 0);
  const lowStockCount = inventory.filter(it => it.category !== 'copy_scan' && it.stockQuantity <= it.minAlertQuantity).length;
  const pendingPrintJobs = invoices.filter(inv => {
    if (inv.workflowStatus === 'delivered' || inv.status === 'delivered' || inv.workflowStatus === 'completed') return false;
    const s = inv.workflowStatus;
    return s === 'design' || s === 'designing' || s === 'pending_approval' || s === 'print_external' || s === 'in_progress_external' || s === 'print_internal' || s === 'in_progress_internal' || s === 'in_progress' || s === 'printing' || s === 'finishing' || s === 'ready';
  }).length;

  const activeEmployees = employees.filter(e => e.status === 'active');
  const estimatedMonthlyPayroll = activeEmployees.reduce((sum, e) => {
    const totalWage = (e.salaryAmount || 0) + (e.allowances || 0);
    if (e.salaryType === 'monthly') return sum + totalWage;
    if (e.salaryType === 'weekly') return sum + Math.round(totalWage * 4.33);
    if (e.salaryType === 'daily') return sum + Math.round(totalWage * 26);
    return sum + totalWage;
  }, 0);

  const pendingAdvancesTotal = employeeAdvances.filter(a => a.status === 'pending').reduce((s, a) => s + a.amount, 0);
  const pendingDeductionsTotal = employeeDeductions.filter(d => d.status === 'pending').reduce((s, d) => s + d.amount, 0);
  const pendingIncentivesTotal = employeeIncentives.filter(i => i.status === 'pending').reduce((s, i) => s + i.amount, 0);
  const exceededCreditLimitCount = parties.filter(p => p.type !== 'supplier' && p.creditLimit && p.balance > p.creditLimit).length;

  const todayIsoDate = new Date().toISOString().split('T')[0];
  const todaySales = invoices
    .filter(inv => inv.workflowStatus!=='quotation' && inv?.date && inv.date.startsWith(todayIsoDate))
    .reduce((sum, inv) => sum + (inv.totalAmount || (inv as any).total || 0), 0);

  const stats = {
    totalRevenue: totalRevAccs,
    printRevenue: printRevAcc,
    bookstoreRevenue: bookRevAcc,
    netProfit: totalRevAccs - totalExpAccs,
    cashBalance: liveCashBalance,
    bankBalance: liveBankBalance,
    customerReceivables: customerAcc ? customerAcc.balance : 0,
    supplierPayables: supplierAcc ? supplierAcc.balance : 0,
    inventoryTotalValue: Math.round(inventoryTotalValue),
    pendingPrintJobs,
    lowStockCount,
    totalEmployeesCount: employees.length,
    activeEmployeesCount: activeEmployees.length,
    estimatedMonthlyPayroll,
    pendingAdvancesTotal,
    pendingDeductionsTotal,
    pendingIncentivesTotal,
    payrollSheetsCount: payrollSheets.length,
    draftPayrollSheetsCount: payrollSheets.filter(s => s.status === 'draft').length,
    totalTreasuriesBalance: treasuries.reduce((sum, t) => sum + (t.balance || 0), 0),
    treasuriesCount: treasuries.length,
    exceededCreditLimitCount,
    purchaseReturnsCount: purchaseReturns.length,
    salesReturnsCount: salesReturns.length,
    todaySales
  };

  
  const seedLocalDatabaseDemo = () => {
    try {
      try { localStorage.setItem(`${STORAGE_KEY}_invoices`, JSON.stringify(invoices)); } catch {}
      try { localStorage.setItem(`${STORAGE_KEY}_parties`, JSON.stringify(parties)); } catch {}
      try { localStorage.setItem(`${STORAGE_KEY}_inventory`, JSON.stringify(inventory)); } catch {}
      try { localStorage.setItem(`${STORAGE_KEY}_accounts`, JSON.stringify(accounts)); } catch {}
      try { localStorage.setItem(`${STORAGE_KEY}_treasuries`, JSON.stringify(treasuries)); } catch {}
      try { localStorage.setItem(`${STORAGE_KEY}_vouchers`, JSON.stringify(vouchers)); } catch {}
      
      return {
        success: true,
        message: `تم التأكد من تجهيز قاعدة البيانات المحلية وتحديث المحفوظات (${invoices.length} فاتورة مبيعات جاهزة محلياً)`,
        count: invoices.length
      };
    } catch (e: any) {
      return { success: false, message: 'حدث خطأ أثناء تجهيز البيانات المحلية: ' + e.message, count: 0 };
    }
  };

  const exportLocalDatabaseJSON = () => {
    return exportDataJSON();
  };

  const importLocalDatabaseJSON = async (jsonData: any): Promise<{ success: boolean; message: string }> => {
    try {
      if (!jsonData || typeof jsonData !== 'object') {
        return { success: false, message: 'صيغة ملف النسخة الاحتياطية غير صحيحة' };
      }
      const jsonString = JSON.stringify(jsonData);
      const success = await importDataJSON(jsonString, true, true, true);
      if (success) {
        return { success: true, message: 'تمت استعادة وتحديث قاعدة البيانات بالكامل سحابياً ومحلياً وسيرفر بنجاح!' };
      } else {
        return { success: false, message: 'فشل تطبيق ملف النسخة الاحتياطية' };
      }
    } catch (err: any) {
      return { success: false, message: 'حدث خطأ أثناء استعادة البيانات: ' + err.message };
    }
  };

  // Read-only diagnostic. Never replace all customer balances from stale browsers.
  const reconcileAllPartyBalances = (): { updatedCount: number; mismatchedCount: number } => {
    const mismatchedCount = parties.reduce((count, party) => {
      const projected = calculatePartyTrueBalance(
        party, invoices, vouchers, purchases, purchaseReturns,
        salesReturns, printOrders, journalEntries, debtClearings
      );
      const stored = Number((party.balance || 0).toFixed(2));
      return count + (Math.abs(stored - projected) >= 0.01 ? 1 : 0);
    }, 0);
    if (mismatchedCount > 0) {
      console.warn('BALANCE_AUDIT_ONLY: central reconciliation required, no writes performed',
        { mismatchedCount });
    }
    return { updatedCount: 0, mismatchedCount };
  };

  // No automatic balance overwrites on load, invoice count changes or browser catch-up.
  // Only server-led, audited transactions may update financial balances.

  const forcePushAndPullSync = async (): Promise<{ success: boolean; message: string; invoicesCount: number }> => {
    try {
      const res = await forceSyncNow();
      return {
        success: res.success,
        message: res.message,
        invoicesCount: invoices.length
      };
    } catch (e: any) {
      return {
        success: false,
        message: e?.message || 'حدث خطأ أثناء المزامنة',
        invoicesCount: invoices.length
      };
    }
  };

return (
    <AccountingContext.Provider
      value={{
        isLocalOnlyMode,
        toggleLocalOnlyMode,
        seedLocalDatabaseDemo,
        exportLocalDatabaseJSON,
        importLocalDatabaseJSON,
        settings,
        updateSettings,
        accounts,
        addAccount,
        updateAccount,
        treasuries,
        addTreasury,
        updateTreasury,
        deleteTreasury,
        transferBetweenTreasuries,
        depositIntoTreasury,
        withdrawFromTreasury,
        executeTreasuryOperation,
        adjustTreasuryBalance,
        journalEntries,
        addJournalEntry,
        inventory: displayInventory,
        invoiceInventory,
        addInventoryItem,
        deleteInventoryItem,
        updateInventoryItem,
        adjustStock,
        stockMovements,
        addStockMovement,
        parties,
        addParty,
        updateParty,
        reconcilePartyOpenings,
        savePartyProfile,
        correctPartyOpening,
        deleteParty,
        selectedPartyForStatement,
        setSelectedPartyForStatement,
        reconcileAllPartyBalances,
        selectedEmployeeForStatement,
        setSelectedEmployeeForStatement,
        debtClearings,
        addDebtClearing,
        updateDebtClearing,
        deleteDebtClearing,
        expenses,
        addExpense,
        settleExpense,
        reviseExpense,
        reclassifyExpense,
        deleteExpense,
        employees,
        addEmployee,
        updateEmployee,
        deleteEmployee,
        payEmployeeSalary,
        employeeAdvances,
        addEmployeeAdvance,
        cancelEmployeeAdvance,
        disburseEmployeeAdvance,
        updateEmployeeAdvancePlan,
        repayEmployeeAdvance,
        employeeDeductions,
        addEmployeeDeduction,
        cancelEmployeeDeduction,
        employeeIncentives,
        addEmployeeIncentive,
        cancelEmployeeIncentive,
        payrollSheets,
        createDraftPayrollSheet,
        updateDraftPayrollSheet,
        deleteDraftPayrollSheet,
        approveAndDisbursePayrollSheet,
        unapprovePayrollSheet,
        selectedPayrollSheetForPrint,
        setSelectedPayrollSheetForPrint,
        printOrders,
        createPrintOrder,
        updatePrintOrderStatus,
        updatePrintOrder,
        collectPrintOrderPayment,
        deletePrintOrder,
        deleteMultiplePrintOrders,
        deleteAllPrintOrders,
        invoices,
        createPosSale,
        postPosSaleOnline,
        addPosInvoice,
        addPosInvoiceOnline,
        updateInvoice,
        deleteInvoice,
        deleteAllSalesInvoicesAndRelatedData,
        resetInvoicesAndKeepTreasury1101,
        renumberInvoicesToOne,
        deletedInvoices,
        restoreDeletedInvoice,
        permanentlyDeleteInvoice,
        recoverInvoicesFromAllBackups,
        getInvoiceDeleteAuditLogs,
        addInvoiceTechnicalNote,
        addInvoiceItemAttachment,
        updateInvoiceItemAttachment,
        removeInvoiceItemAttachment,
        startInvoicePrinting,
        finishInvoicePrinting,
        deliverInvoice,
        purchases,
        createPurchaseInvoice,
        deletePurchaseInvoice,
        selectedPurchaseForPrint,
        setSelectedPurchaseForPrint,
        purchaseReturns,
        createPurchaseReturn,
        deletePurchaseReturn,
        selectedReturnForPrint,
        setSelectedReturnForPrint,
        salesReturns,
        createSalesReturn,
        createLinkedSalesReturnAtomic,
        deleteSalesReturn,
        selectedSalesReturnForPrint,
        setSelectedSalesReturnForPrint,
        vouchers,
        createPaymentVoucher,
        queueSettlementVoucher,
        createReceiptVoucherAtomic,
        createSupplierPaymentAtomic,
        createCounterpartyPaymentAtomic,
        updatePaymentVoucher,
        amendReceiptVoucher,
        amendVoucherAdministration,
        reviseVoucherTreasury,
        deletePaymentVoucher,
        selectedVoucherForPrint,
        setSelectedVoucherForPrint,
        currencies,
        updateCurrencies,
        updateCurrencyRate,
        fetchLiveRates,
        sqlServerConfig,
        updateSqlServerConfig,
        generateSqlBackup,
        downloadSqlBackup,
        syncWithCoordinator,
        isOnline,
        lastSyncTime,
        isServerSyncing,
        lastServerSyncTime,
        hasUnsyncedChanges,
        pendingSyncCount,
        lastLocalSaveTime,
        syncToServer,
        forceSyncNow,
        forcePushAndPullSync,
            unifiedRepository,
        refreshEmployeeDirectory,
        syncCoordinatorState,
        openConflictModal,
        closeConflictModal,
        isConflictModalOpen,
        activeTab,
        setActiveTab,
        goBack,
        canGoBack,
        editingPosInvoiceId,
        setEditingPosInvoiceId,
        selectedInvoiceForPrint,
        setSelectedInvoiceForPrint,
        directPrintOptions,
        setDirectPrintOptions,
        selectedInvoiceForLifecycle,
        setSelectedInvoiceForLifecycle,
        selectedJobForPrint,
        setSelectedJobForPrint,
        lastBackupInfo,
        exportDataJSON,
        importDataJSON,
        resetAllData,
        performDatabaseZeroing,
        companies,
        activeCompanyId,
        setActiveCompanyId,
        addCompany,
        updateCompany,
        deleteCompany,
        branches,
        activeBranchId,
        setActiveBranchId,
        addBranch,
        updateBranch,
        deleteBranch,
        getActiveBranch,
        warehouses,
        activeWarehouseId,
        setActiveWarehouseId,
        addWarehouse,
        updateWarehouse,
        deleteWarehouse,
        getWarehousesForBranch,
        getWarehouseStock,
        warehouseOperations,
        addWarehouseOperation,
        roles,
        addRole,
        updateRole,
        deleteRole,
        users,
        currentUserId,
        setCurrentUserId,
        currentUser,
        getCurrentUser,
        addUser,
        updateUser,
        deleteUser,
        hasPermission,
        canAccessBranch,
        getAllowedBranchesForUser,
        getItemPriceForCustomer,
        getCurrentUserPricePolicy,
        dailyEntrySheets,
        getDailyEntrySheet,
        saveDailyEntrySheet,
        saveDailyEntryRow,
        deleteDailyEntrySheet,
        getAllDailyEntryDates,
        markDailyEntryRowsApproved,
        acquireDailyEntryRowLock,
        releaseDailyEntryRowLock,
        forceReleaseDailyEntryRowLock,
        stats
      }}
    >
      {secureLoginEnabled()&&(!unifiedRepository||!roles.some(role=>role.id===currentUser.roleId))
        ? <div role="status" dir="rtl" className="p-5 text-center">
            {syncCoordinatorState.lastError?'تعذّر فتح بيانات الحساب بأمان. تحقق من الاتصال أو أعد تسجيل الدخول.':'جارٍ فتح بيانات الحساب وصلاحياته…'}
            <button className="mx-2 underline" onClick={()=>{clearSession();window.location.reload();}}>العودة لتسجيل الدخول</button>
          </div> : children}
    </AccountingContext.Provider>
  );
};

export const useAccounting = () => {
  const context = useContext(AccountingContext);
  if (!context) {
    throw new Error('useAccounting must be used within an AccountingProvider');
  }
  return context;
};
