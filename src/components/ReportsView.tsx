import {marginVars} from '../utils/printMargins';
import {expenseCategoryReportOptions} from '../utils/expenseCategoryRegistry';
import {expensesForReport} from '../utils/operationalReportData';
import {displayVoucherNumber} from '../utils/voucherNumbering';
import {invoiceVoucherOrigin} from '../utils/invoicePaymentEvidence';
import {businessVouchers,independentVouchers,businessPayrolls,projectBusinessTreasury} from '../utils/businessDocumentProjection';
import {financialStatementTotals} from '../utils/financialStatementTotals';
import {isCashSupplier} from '../utils/cashSupplier';
import {periodReportPdfFilename} from '../../local-server/pdf-filename-policy.mjs';
import {downloadOriginalPdf,openReportPdfForPrint,renderReportSurfacePdf} from '../utils/reportPdfEngine';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import {accountStatementPdfFilename} from '../utils/accountStatementPdf';
import {ReportsExactPdfPreview} from './ReportsExactPdfPreview';
import {ReportsPreviewFirstStatement} from './ReportsPreviewFirstStatement';


import {publicSyncApiUrl} from '../services/secureAuth';
import { DateInput } from '../components/common/DateInput';
import { useReportsSidebarFit } from './useReportsSidebarFit';
import { useAccounting } from '../context/AccountingContext';
import {
  BarChart3,
  Printer,
  FileSpreadsheet,
  TrendingUp,
  Percent,
  DollarSign,
  ShieldCheck,
  Calendar,
  Users,
  Truck,
  Boxes,
  Wallet,
  Receipt,
  UserCheck,
  CreditCard,
  Landmark,
  Layers,
  Search,
  Filter,
  Download,
  CheckCircle,
  FileText,
  Building,
  ChevronDown,
  Image as ImageIcon,
  Eye,
  X
} from 'lucide-react';
import { Party } from '../types';
import { generateAccountStatement, generateEmployeeStatement, StatementRow } from '../utils/statementGenerator';
import { tafqeetArabic } from '../utils/tafqeet';
import { PrintHeader } from './common/PrintHeader';
import {resolveReportPaperOrientation,type ReportOrientationChoice} from '../utils/reportPrintAppearance';
import { UnifiedPartyStatementDocument } from './UnifiedPartyStatementDocument';
import { UnifiedEmployeeStatementDocument } from './UnifiedEmployeeStatementDocument';
import { OfficialStamp } from './common/OfficialStamp';
import { ReportSignatures } from './common/ReportSignatures';
import { AutocompleteCombobox, ComboboxOption } from './common/AutocompleteCombobox';
import { formatInvoiceCustomerDisplay } from '../utils/partyUtils';
import { isConfirmedSalesInvoice } from '../utils/invoiceConfirmation';
import { OperationalReportDocument } from './reports/OperationalReportDocument';

const parseThumbnails = (val?: string): string[] => {
  if (!val) return [];
  const trimmed = val.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return [val];
};

export type ReportType =
  | 'customer_statement'
  | 'customer_items'
  | 'supplier_statement'
  | 'supplier_items'
  | 'receipt_vouchers'
  | 'payment_vouchers'
  | 'employee_statement'
  | 'payroll_sheets'
  | 'treasuries_movement'
  | 'income'
  | 'balance_sheet'
  | 'vat'
  | 'purchases_report'
  | 'inventory_report'
  | 'expenses_report';

interface ReportsViewProps {
  initialReport?: ReportType;
  /** Print/export callers select exactly the same report, party and period. */
  exportSelection?: {
    partyId?: string;
    subPartyId?: string;
    employeeId?: string;
    fromDate?: string;
    toDate?: string;
    showItemDetails?: boolean;
    showImages?: boolean;
    expenseCategory?: string;
    expenseQuery?: string;
  };
}

export const ReportsView: React.FC<ReportsViewProps> = ({ initialReport, exportSelection }) => {
  const {
    accounts,
    settings,
    invoices: allInvoices,
    salesReturns,
    purchases,
    purchaseReturns,
    vouchers:rawVouchers,expenses,
    printOrders,
    parties,
    inventory,
    employees,
    payrollSheets,
    treasuries,
    journalEntries,
    currencies,
    employeeAdvances,
    employeeDeductions,
    employeeIncentives,
    debtClearings,
    reconcilePartyOpenings,currentUser,roles
  } = useAccounting();

  const vouchers=React.useMemo(()=>businessVouchers(rawVouchers,expenses,payrollSheets),[rawVouchers,expenses,payrollSheets]);
  const registerVouchers=React.useMemo(()=>independentVouchers(rawVouchers,expenses,payrollSheets),[rawVouchers,expenses,payrollSheets]);
  const invoices=React.useMemo(()=>allInvoices.filter(inv=>inv.workflowStatus!=='quotation'),[allInvoices]);
  const [activeReport, setActiveReport] = useState<ReportType>(initialReport || 'customer_statement');
  const [currentChoice,setPrintChoice]=useState<ReportOrientationChoice>('default');
  React.useLayoutEffect(()=>setPrintChoice('default'),[activeReport,settings.reportPaperOrientation]);
  const reportOrientation=currentChoice==='default'?resolveReportPaperOrientation(settings,activeReport):currentChoice;
  const reportLayout={
    'data-report-orientation':reportOrientation,
    'data-print-margins':'reports',
    style:marginVars(settings.printMargins) as React.CSSProperties,
  };
  const reportsConsoleRef = useRef<HTMLDivElement>(null);
  const { sidebarRef, sidebarContentRef } = useReportsSidebarFit();

  // Fit the reports workspace in the visible app area; no document-level scrollbar.
  React.useLayoutEffect(() => {
    const node = reportsConsoleRef.current;
    if (!node) return;
    const fit = () => {
      const top = node.getBoundingClientRect().top;
      node.style.height = Math.max(350, window.innerHeight - top - 7) + 'px';
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  useEffect(() => {
    if (initialReport) {
      setActiveReport(initialReport);
    }
  }, [initialReport]);

  // Common filters
  const [fromDate, setFromDate] =  useState<string>(exportSelection?.fromDate || '');
  const [toDate, setToDate] = useState<string>(exportSelection?.toDate || '');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const reportExpenseCategories=expenseCategoryReportOptions(settings.expenseCategoryRegistry,expenses);
  const [expenseCategory,setExpenseCategory]=useState(exportSelection?.expenseCategory||'all');
  const [expenseQuery,setExpenseQuery]=useState(exportSelection?.expenseQuery||'');
  const filteredExpenseRows=useMemo(()=>expensesForReport(expenses,fromDate,toDate,expenseCategory,expenseQuery),[expenses,fromDate,toDate,expenseCategory,expenseQuery]);

  // 1 & 2: Customer selection (Main & Sub)
  const mainCustomers = useMemo(() => {
    return parties.filter(p => (p.type === 'customer' || p.type === 'both') && !p.parentPartyId && !p.isSubCustomer);
  }, [parties]);

  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(() => {
    const target=parties.find(p=>p.id===exportSelection?.partyId);
    return target?.parentPartyId || target?.parentCustomerId || target?.id || mainCustomers[0]?.id || '';
  });
  const [selectedSubCustomerId, setSelectedSubCustomerId] = useState<string>(() => {
    const target=parties.find(p=>p.id===exportSelection?.partyId);
    return exportSelection?.subPartyId || ((target?.parentPartyId || target?.parentCustomerId) ? target.id : 'all');
  });

  const subCustomersForSelected = useMemo(() => {
    if (!selectedCustomerId) return [];

    const map = new Map<string, Party>();

    // 1. Registered sub-customer parties in database
    parties
      .filter(p => p.parentPartyId === selectedCustomerId || (p.isSubCustomer && p.parentPartyId === selectedCustomerId))
      .forEach(p => map.set(p.id, p));

    // 2. Discover any sub-customers from invoices linked to selectedCustomerId
    invoices.forEach(inv => {
      if (inv.customerId === selectedCustomerId) {
        if (inv.subCustomerId && !map.has(inv.subCustomerId)) {
          const found = parties.find(p => p.id === inv.subCustomerId);
          if (found) map.set(found.id, found);
        }
        const subName = (inv.subCustomerName || inv.customCustomerText || '').trim();
        if (subName && !Array.from(map.values()).some(p => p.name.trim().toLowerCase() === subName.toLowerCase())) {
          const synthId = inv.subCustomerId || `synth-sub-${subName}`;
          map.set(synthId, {
            id: synthId,
            code: synthId,
            type: 'customer',
            name: subName,
            parentPartyId: selectedCustomerId,
            isSubCustomer: true,
            balance: 0
          } as Party);
        }
      }
    });

    return Array.from(map.values());
  }, [parties, invoices, selectedCustomerId]);

  // 3 & 4: Supplier selection (Main & Sub)
  const mainSuppliers = useMemo(() => {
    return parties.filter(p => (p.type === 'supplier' || p.type === 'both') && !p.parentPartyId && !p.isSubCustomer);
  }, [parties]);

  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(() => {
    const target=parties.find(p=>p.id===exportSelection?.partyId);
    return target?.parentPartyId || target?.parentCustomerId || target?.id || mainSuppliers.find(isCashSupplier)?.id || '';
  });
  const [selectedSubSupplierId, setSelectedSubSupplierId] = useState<string>(() => {
    const target=parties.find(p=>p.id===exportSelection?.partyId);
    return exportSelection?.subPartyId || ((target?.parentPartyId || target?.parentCustomerId) ? target.id : 'all');
  });

  React.useEffect(()=>{if(!selectedSupplierId){const primary=mainSuppliers.find(isCashSupplier);if(primary)setSelectedSupplierId(primary.id);}},[mainSuppliers,selectedSupplierId]);
  const subSuppliersForSelected = useMemo(() => {
    if (!selectedSupplierId) return [];
    return parties.filter(p => p.parentPartyId === selectedSupplierId&&p.type==='supplier'&&p.isSubCustomer);
  }, [parties, selectedSupplierId]);

  // خيارات قائمة الزبائن المنسدلة للبحث والمطابقة الفورية
  const customerComboboxOptions: ComboboxOption[] = useMemo(() => {
    return parties
      .filter(p => p.type === 'customer' || p.type === 'both')
      .map(p => {
        let badge = p.isSubCustomer ? 'زبون فرعي' : 'عميل';
        let subText = p.phone || '';
        if (p.parentCustomerName) {
          subText = `تابع لـ: ${p.parentCustomerName}${p.phone ? ' | ' + p.phone : ''}`;
        } else if (p.currentBalance !== undefined) {
          subText = `الرصيد: ${p.currentBalance.toFixed(2)} ${settings.currency || '₪'}${p.phone ? ' | ' + p.phone : ''}`;
        }
        return {
          id: p.id,
          name: p.name,
          code: p.code,
          subText,
          badge,
          extraSearchCorpus: `${p.name} ${p.code || ''} ${p.phone || ''} ${p.parentCustomerName || ''} ${p.city || ''}`,
          raw: p
        };
      });
  }, [parties, settings.currency]);

  // خيارات قائمة الموردين المنسدلة للبحث والمطابقة الفورية
  const supplierComboboxOptions: ComboboxOption[] = useMemo(() => {
    return parties
      .filter(p => p.type === 'supplier' || p.type === 'both')
      .map(p => {
        let badge = 'مورد';
        let subText = p.phone || '';
        if (p.currentBalance !== undefined) {
          subText = `المستحق: ${p.currentBalance.toFixed(2)} ${settings.currency || '₪'}${p.phone ? ' | ' + p.phone : ''}`;
        }
        return {
          id: p.id,
          name: p.name,
          code: p.code,
          subText,
          badge,
          extraSearchCorpus: `${p.name} ${p.code || ''} ${p.phone || ''} ${p.city || ''}`,
          raw: p
        };
      });
  }, [parties, settings.currency]);

  // خيارات قائمة الموظفين المنسدلة للبحث والمطابقة الفورية برقم أو اسم الموظف
  const employeeComboboxOptions: ComboboxOption[] = useMemo(() => {
    return employees.map(emp => ({
      id: emp.id,
      name: emp.name,
      code: emp.code || emp.id.slice(-4),
      subText: `${emp.jobTitle || 'موظف'}${emp.phone ? ' | هاتف: ' + emp.phone : ''}`,
      badge: emp.department || 'عام',
      extraSearchCorpus: `${emp.name} ${emp.code || ''} ${emp.jobTitle || ''} ${emp.phone || ''} ${emp.department || ''}`,
      raw: emp
    }));
  }, [employees]);

  // 5: Receipt vouchers treasury filter
  const [receiptTreasuryFilter, setReceiptTreasuryFilter] = useState<string>('all');

  // 6: Payment vouchers treasury filter
  const [paymentTreasuryFilter, setPaymentTreasuryFilter] = useState<string>('all');

  // 7: Employee selection
  const [selectedEmpId, setSelectedEmpId] = useState<string>(exportSelection?.employeeId || employees[0]?.id || '');

  // 9: Treasuries selection
  const [selectedTreasuryCode, setSelectedTreasuryCode] = useState<string>('all');

  const [showStatementItemDetails, setShowStatementItemDetails] = useState<boolean>(exportSelection?.showItemDetails ?? true);
  const [showStatementImageThumbnails, setShowStatementImageThumbnails] = useState<boolean>(exportSelection?.showImages ?? false);

  // Invalidate the exact PDF whenever persisted accounting content changes,
  // even if the report type, filter and number of records stay unchanged.
  const reportDataSignature = useMemo(()=>{
    let hash=2166136261;
    const feed=(value:unknown)=>{
      const s=String(value??'');
      for(let i=0;i<s.length;i++)hash=Math.imul(hash^s.charCodeAt(i),16777619);
    };
    const sources:ReadonlyArray<readonly unknown[]>=[
      allInvoices,rawVouchers,purchases,purchaseReturns,salesReturns,expenses,
      printOrders,parties,inventory,employees,payrollSheets,treasuries,
      accounts,journalEntries,currencies,employeeAdvances,employeeDeductions,
      employeeIncentives,debtClearings
    ];
    for(const rows of sources){
      feed(rows.length);
      for(const value of rows){
        const row=value as Record<string,unknown>;
        for(const field of ['id','updatedAt','date','workflowStatus','status','totalAmount','amount','paidAmount','remainingAmount','balance','notes','name','itemName'])feed(row[field]);
        if(Array.isArray(row.items))for(const item of row.items){
          const line=item as Record<string,unknown>;
          for(const field of ['itemId','itemName','description','quantity','unitPrice','total','notes'])feed(line[field]);
        }
      }
    }
    return (hash>>>0).toString(36);
  },[allInvoices,rawVouchers,purchases,purchaseReturns,salesReturns,expenses,printOrders,
    parties,inventory,employees,payrollSheets,treasuries,accounts,journalEntries,
    currencies,employeeAdvances,employeeDeductions,employeeIncentives,debtClearings]);

  // Every Reports Center family uses one preview-first HTML revision. PDF and
  // physical printing are on-demand conversions of the displayed page boxes.
  const reportPreviewKey = JSON.stringify([
    activeReport,fromDate,toDate,searchQuery,expenseCategory,expenseQuery,
    selectedCustomerId,selectedSubCustomerId,selectedSupplierId,selectedSubSupplierId,
    selectedEmpId,receiptTreasuryFilter,paymentTreasuryFilter,selectedTreasuryCode,
    showStatementItemDetails,showStatementImageThumbnails,
    reportDataSignature,
    settings.businessName,settings.currency,settings.headerImageUrl,
    settings.businessNameEn,settings.activityType,settings.phone,settings.phones,settings.address,settings.addresses,
    settings.showTaxNumberInPrints,settings.taxNumber,settings.showCrNumberInPrints,settings.crNumber,
    settings.logoUrl,settings.stampUrl,settings.signatureUrl,
    settings.printMargins,settings.reportHeaderHeightMm,settings.reportHeaderGapMm,reportOrientation
  ]);
  const exactPdfRef = useRef<{key:string;source:Uint8Array|HTMLElement}|null>(null);
  const [exactPdfReadyKey,setExactPdfReadyKey] = useState('');
  const [fallbackPdfPreviewKey,setFallbackPdfPreviewKey] = useState('');
  const exactPdfReady = exactPdfReadyKey===reportPreviewKey &&
    exactPdfRef.current?.key===reportPreviewKey;
  const onExactPdfReady = React.useCallback((key:string,source:Uint8Array|HTMLElement)=>{
    exactPdfRef.current={key,source};
    setExactPdfReadyKey(key);
  },[]);
  const onExactPdfFailure = React.useCallback((key:string,message:string)=>{
    if(exactPdfRef.current?.key===key)exactPdfRef.current=null;
    setExactPdfReadyKey('');
    // A transaction taller than the physical sheet needs the established
    // continuous-flow fallback, not a cropped or unusable blank HTML preview.
    if(/^(?:STATEMENT_PRINT_(?:FIRST_TRANSACTION_TOO_TALL|TRANSACTION_TOO_TALL|FINAL_BLOCK_TOO_TALL)|REPORT_GENERIC_)/.test(message))
      setFallbackPdfPreviewKey(key);
  },[]);
  const requestPdfFromCurrentPreview = async ():Promise<Uint8Array> => {
    const snapshot=exactPdfRef.current;
    if(!snapshot||snapshot.key!==reportPreviewKey)throw Error('REPORT_PREVIEW_NOT_READY');
    // No PDF exists until Save or Print is actually clicked. Both outputs use
    // this identical, already-visible physical-page HTML revision.
    if(snapshot.source instanceof Uint8Array)return snapshot.source;
    if(!snapshot.source.isConnected)throw Error('REPORT_PREVIEW_NOT_MOUNTED');
    const bytes=new Uint8Array(await (await renderReportSurfacePdf(snapshot.source)).arrayBuffer());
    if(exactPdfRef.current!==snapshot)throw Error('REPORT_PREVIEW_CHANGED_DURING_EXPORT');
    return bytes;
  };
  const handlePrint = () => {
    if(serverPdfInFlight.current)return;
    serverPdfInFlight.current=true;
    setServerPdfDownloading(true);
    try {
      // On-demand conversion uses the exact page-box HTML already shown.
      void requestPdfFromCurrentPreview().then(openReportPdfForPrint).catch(error=>{
        window.alert('تعذر فتح ملف PDF للطباعة: '+(error instanceof Error?error.message:String(error)));
      }).finally(()=>{serverPdfInFlight.current=false;setServerPdfDownloading(false);});
    } catch(error) {
      serverPdfInFlight.current=false;setServerPdfDownloading(false);
      window.alert('معاينة PDF لم تجهز بعد. '+(error instanceof Error?error.message:String(error)));
    }
  };
  const [serverPdfDownloading,setServerPdfDownloading]=useState(false);
  const serverPdfInFlight=useRef(false);
  const handleDownloadDetailedStatementPdf = async () => {
    if(serverPdfInFlight.current)return;
    let filename=periodReportPdfFilename(activeReport,{fromDate,toDate});
    if(activeReport==='customer_statement'&&customerStatementData.party){
      filename=accountStatementPdfFilename({primaryName:customerStatementData.party.name,secondaryName:selectedSubCustObj?.name,fromDate,toDate,showItemDetails:showStatementItemDetails,showImages:showStatementImageThumbnails});
    }else if(activeReport==='supplier_statement'&&supplierStatementData.party){
      filename=accountStatementPdfFilename({primaryName:supplierStatementData.party.name,secondaryName:selectedSubSuppObj?.name,fromDate,toDate,showItemDetails:showStatementItemDetails,showImages:showStatementImageThumbnails});
    }else if(activeReport==='employee_statement'){
      const employee=employees.find(e=>e.id===selectedEmpId);
      if(employee)filename=accountStatementPdfFilename({primaryName:employee.name,fromDate,toDate,kind:'employee',showItemDetails:showStatementItemDetails,showImages:showStatementImageThumbnails});
    }
    serverPdfInFlight.current=true;
    setServerPdfDownloading(true);
    try{
      await downloadOriginalPdf(await requestPdfFromCurrentPreview(),filename);
    }catch(error){
      console.error('Original print PDF failed',error);
      alert('تعذّر إنشاء ملف PDF. لم تتغير البيانات المحاسبية. '+(error instanceof Error?error.message:''));
    }finally{serverPdfInFlight.current=false;setServerPdfDownloading(false);}
  };

  // Export CSV helper
  const downloadCSV = (filename: string, headers: string[], rows: (string | number)[][]) => {
    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filename}_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
  };

  // -------------------------------------------------------------
  // REPORT 1: Detailed Customer Statement (كشف حساب تفصيلي عميل)
  // -------------------------------------------------------------
  const [previewModalImage, setPreviewModalImage] = useState<{ url: string; name: string } | null>(null);

  const selectedSubCustObj = useMemo(() => {
    if (!selectedSubCustomerId || selectedSubCustomerId === 'all') return null;
    return subCustomersForSelected.find(s => s.id === selectedSubCustomerId);
  }, [subCustomersForSelected, selectedSubCustomerId]);

  const selectedSubSuppObj = useMemo(() => {
    if (!selectedSubSupplierId || selectedSubSupplierId === 'all') return null;
    return subSuppliersForSelected.find(s => s.id === selectedSubSupplierId);
  }, [subSuppliersForSelected, selectedSubSupplierId]);

  const customerStatementData = useMemo(() => {
    const cust = parties.find(p => p.id === selectedCustomerId);
    if (!cust) return { party: null, statement: null, rows: [], totalDebit: 0, totalCredit: 0, balance: 0, openingBalance: 0, fromDate, toDate };

    const statement = generateAccountStatement({
      party: cust,
      invoices,
      purchases,
      purchaseReturns,
      salesReturns,
      vouchers,
      treasuries,
      printOrders,
      journalEntries,
      debtClearings,
      fromDate,
      toDate,
      subCustomerId: selectedSubCustomerId,
      subCustomers: subCustomersForSelected
    });

    return {
      party: cust,
      statement,
      rows: statement.rows,
      totalDebit: statement.totalDebit,
      totalCredit: statement.totalCredit,
      balance: statement.closingBalance,
      openingBalance: statement.openingBalance,
      fromDate,
      toDate
    };
  }, [parties, selectedCustomerId, selectedSubCustomerId, subCustomersForSelected, invoices, purchases, purchaseReturns, salesReturns, vouchers, treasuries, printOrders, journalEntries, debtClearings, fromDate, toDate]);

  // -----------------------------------------------------------------------------------
  // REPORT 2: Customer Items Aggregated (كشف حساب الأصناف للعميل مع تجميع الأصناف المتشابهة)
  // -----------------------------------------------------------------------------------
  const customerItemsData = useMemo(() => {
    const cust = parties.find(p => p.id === selectedCustomerId);
    if (!cust) return { party: null, items: [], totalQuantity: 0, totalAmount: 0 };

    const targetCustomerIds = new Set<string>();
    targetCustomerIds.add(cust.id);
    if (selectedSubCustomerId === 'all') {
      subCustomersForSelected.forEach(sub => targetCustomerIds.add(sub.id));
    } else if (selectedSubCustomerId) {
      targetCustomerIds.clear();
      targetCustomerIds.add(selectedSubCustomerId);
    }

    // Map: itemKey -> aggregated data
    const map = new Map<string, {
      itemId: string;
      itemCode: string;
      itemName: string;
      description?: string;
      notes?: string;
      unit: string;
      category: string;
      totalQuantity: number;
      totalAmount: number;
      lastDate: string;
      invoiceCount: number;
    }>();

    invoices.forEach(inv => {
      // IDs are authoritative: never attach another customer's invoice by a matching name.
      const isMatch = selectedSubCustomerId && selectedSubCustomerId !== 'all'
        ? inv.subCustomerId === selectedSubCustomerId
        : Boolean((inv.customerId && targetCustomerIds.has(inv.customerId)) ||
          (inv.subCustomerId && targetCustomerIds.has(inv.subCustomerId)));
      if (!isMatch) return;
      if (fromDate && inv.date < fromDate) return;
      if (toDate && inv.date > toDate) return;

      inv.items.forEach((line, lineIndex) => {
        // Aggregate by permanent inventory ID, never by a mutable description.
        const linkedId = line.itemId || line.item?.id;
        const currentItem = linkedId ? inventory.find(item => item.id === linkedId) : undefined;
        const key = linkedId || `unlinked:${inv.id}:${lineIndex}`;
        const name = currentItem?.name || line.itemName || line.item?.name || line.description || 'صنف غير محدد';
        const code = currentItem?.code || line.itemCode || line.item?.code || '-';
        const unit = line.unit || line.item?.unit || 'قطعة';
        const category = line.item?.category || 'عام';
        const qty = line.quantity || 1;
        const lineTotal = (line.unitPrice || line.item?.price || 0) * qty - (line.discount || 0);
        const noteText = line.notes || (line as any).note || '';
        const descText = line.description && line.description !== name ? line.description : '';

        if (!map.has(key)) {
          map.set(key, {
            itemId: key,
            itemCode: code,
            itemName: name,
            description: descText,
            notes: noteText,
            unit,
            category,
            totalQuantity: qty,
            totalAmount: lineTotal,
            lastDate: inv.date,
            invoiceCount: 1
          });
        } else {
          const prev = map.get(key)!;
          prev.totalQuantity += qty;
          prev.totalAmount += lineTotal;
          prev.invoiceCount += 1;
          if (!prev.notes && noteText) prev.notes = noteText;
          if (!prev.description && descText) prev.description = descText;
          if (inv.date > prev.lastDate) {
            prev.lastDate = inv.date;
          }
        }
      });
    });

    const items = Array.from(map.values()).sort((a, b) => b.totalAmount - a.totalAmount);
    const totalQuantity = items.reduce((s, i) => s + i.totalQuantity, 0);
    const totalAmount = items.reduce((s, i) => s + i.totalAmount, 0);

    return {
      party: cust,
      items,
      totalQuantity,
      totalAmount
    };
  }, [parties, selectedCustomerId, selectedSubCustomerId, subCustomersForSelected, invoices, inventory, fromDate, toDate]);

  // -------------------------------------------------------------
  // REPORT 3: Detailed Supplier Statement (كشف حساب تفصيلي مورد)
  // -------------------------------------------------------------
  const supplierStatementData = useMemo(() => {
    const supp = parties.find(p => p.id === selectedSupplierId);
    if (!supp) return { party: null, statement: null, rows: [], totalDebit: 0, totalCredit: 0, balance: 0, openingBalance: 0, fromDate, toDate };

    const statement = generateAccountStatement({
      party: supp,
      supplierHierarchy:true,
      invoices,
      purchases,
      purchaseReturns,
      salesReturns,
      vouchers,
      treasuries,
      printOrders,
      journalEntries,
      debtClearings,
      fromDate,
      toDate,
      subCustomerId: selectedSubSupplierId,
      subCustomers: subSuppliersForSelected
    });

    return {
      party: supp,
      statement,
      rows: statement.rows,
      totalDebit: statement.totalDebit,
      totalCredit: statement.totalCredit,
      balance: statement.closingBalance,
      openingBalance: statement.openingBalance,
      fromDate,
      toDate
    };
  }, [parties, selectedSupplierId, selectedSubSupplierId, subSuppliersForSelected, invoices, purchases, purchaseReturns, salesReturns, vouchers, treasuries, printOrders, journalEntries, debtClearings, fromDate, toDate]);

  // -----------------------------------------------------------------------------------
  // REPORT 4: Supplier Items Aggregated (كشف حساب الأصناف للمورد مع تجميع الأصناف المتشابهة)
  // -----------------------------------------------------------------------------------
  const supplierItemsData = useMemo(() => {
    const supp = parties.find(p => p.id === selectedSupplierId);
    if (!supp) return { party: null, items: [], totalQuantity: 0, totalAmount: 0 };

    const targetSuppIds = new Set<string>();
    targetSuppIds.add(supp.id);
    if (selectedSubSupplierId === 'all') {
      subSuppliersForSelected.forEach(sub => targetSuppIds.add(sub.id));
    } else if (selectedSubSupplierId) {
      targetSuppIds.clear();
      targetSuppIds.add(selectedSubSupplierId);
    }

    const map = new Map<string, {
      itemId: string;
      itemName: string;
      description?: string;
      notes?: string;
      totalQuantity: number;
      totalAmount: number;
      lastDate: string;
      invoiceCount: number;
    }>();

    purchases.forEach(pur => {
      const isMatch = pur.counterpartyType ? pur.counterpartyType==='supplier' && targetSuppIds.has(pur.counterpartyId||pur.supplierId) : (pur.supplierId && targetSuppIds.has(pur.supplierId)) || (pur.supplierName === supp.name);
      if (!isMatch) return;
      if (fromDate && pur.date < fromDate) return;
      if (toDate && pur.date > toDate) return;

      pur.items.forEach(line => {
        const key = line.itemId || line.itemName;
        const name = line.itemName;
        const qty = line.quantity || 1;
        const lineTotal = line.unitPrice * qty;
        const noteText = (line as any).notes || (line as any).note || '';
        const descText = (line as any).description && (line as any).description !== name ? (line as any).description : '';

        if (!map.has(key)) {
          map.set(key, {
            itemId: key,
            itemName: name,
            description: descText,
            notes: noteText,
            totalQuantity: qty,
            totalAmount: lineTotal,
            lastDate: pur.date,
            invoiceCount: 1
          });
        } else {
          const prev = map.get(key)!;
          prev.totalQuantity += qty;
          prev.totalAmount += lineTotal;
          prev.invoiceCount += 1;
          if (!prev.notes && noteText) prev.notes = noteText;
          if (!prev.description && descText) prev.description = descText;
          if (pur.date > prev.lastDate) {
            prev.lastDate = pur.date;
          }
        }
      });
    });

    const items = Array.from(map.values()).sort((a, b) => b.totalAmount - a.totalAmount);
    const totalQuantity = items.reduce((s, i) => s + i.totalQuantity, 0);
    const totalAmount = items.reduce((s, i) => s + i.totalAmount, 0);

    return {
      party: supp,
      items,
      totalQuantity,
      totalAmount
    };
  }, [parties, selectedSupplierId, selectedSubSupplierId, subSuppliersForSelected, purchases, fromDate, toDate]);

  // -------------------------------------------------------------
  // REPORT 5: Detailed Receipt Vouchers (كشف تفصيلي سندات القبض)
  // -------------------------------------------------------------
  const receiptVouchersData = useMemo(() => {
    return registerVouchers.filter(v => {
      if (v.type !== 'receipt') return false;
      if (receiptTreasuryFilter !== 'all' && v.accountCode !== receiptTreasuryFilter && v.treasuryAccountCode !== receiptTreasuryFilter) return false;
      if (fromDate && v.date < fromDate) return false;
      if (toDate && v.date > toDate) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          (v.voucherNumber.toLowerCase().includes(q)||displayVoucherNumber(v,rawVouchers).toLowerCase().includes(q)) ||
          (v.partyName && v.partyName.toLowerCase().includes(q)) ||
          (v.description && v.description.toLowerCase().includes(q))
        );
      }
      return true;
    }).sort((a, b) => b.date.localeCompare(a.date));
  }, [registerVouchers, receiptTreasuryFilter, fromDate, toDate, searchQuery]);

  // -------------------------------------------------------------
  // REPORT 6: Detailed Payment Vouchers (كشف تفصيلي سندات الصرف)
  // -------------------------------------------------------------
  const paymentVouchersData = useMemo(() => {
    return registerVouchers.filter(v => {
      if (v.type !== 'payment') return false;
      if (paymentTreasuryFilter !== 'all' && v.accountCode !== paymentTreasuryFilter && v.treasuryAccountCode !== paymentTreasuryFilter) return false;
      if (fromDate && v.date < fromDate) return false;
      if (toDate && v.date > toDate) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          (v.voucherNumber.toLowerCase().includes(q)||displayVoucherNumber(v,rawVouchers).toLowerCase().includes(q)) ||
          (v.partyName && v.partyName.toLowerCase().includes(q)) ||
          (v.description && v.description.toLowerCase().includes(q))
        );
      }
      return true;
    }).sort((a, b) => b.date.localeCompare(a.date));
  }, [registerVouchers, paymentTreasuryFilter, fromDate, toDate, searchQuery]);

  // -------------------------------------------------------------
  // REPORT 7: Detailed Employee Statement (كشف حساب تفصيلي موظف)
  // -------------------------------------------------------------
  const employeeStatementData = useMemo(() => {
    const emp = employees.find(e => e.id === selectedEmpId);
    if (!emp) return { employee: null, statement: null, rows: [], totalDue: 0, totalPaid: 0, netBalance: 0 };

    const statement = generateEmployeeStatement({
      employee: emp,
      fromDate: fromDate || undefined,
      toDate: toDate || undefined,
      vouchers,
      advances: employeeAdvances,
      deductions: employeeDeductions,
      incentives: employeeIncentives,
      invoices,
      purchases,
      purchaseReturns,
      payrollSheets,
      journalEntries,
      debtClearings
    });

    const mappedRows = statement.rows.map(r => ({
      date: r.date,
      type: r.typeLabel,
      refNumber: r.referenceNumber,
      description: r.description,
      dueAmount: r.entitlement,
      paidAmount: r.advance + r.deduction + r.disbursement,
      runningBalance: r.runningBalance,
      notes: r.notes
    }));

    return {
      employee: emp,
      statement,
      rows: mappedRows,
      totalDue: statement.totalDue,
      totalPaid: statement.totalPaid,
      netBalance: statement.closingBalance
    };
  }, [
    employees,
    selectedEmpId,
    fromDate,
    toDate,
    vouchers,
    employeeAdvances,
    employeeDeductions,
    employeeIncentives,
    invoices,
    purchases,
    purchaseReturns,
    payrollSheets,
    journalEntries,
    debtClearings
  ]);

  // -------------------------------------------------------------
  // REPORT 8: Payroll Sheets Report (كشف رواتب الموظفين)
  // -------------------------------------------------------------
  const payrollSheetsData = useMemo(() => {
    return businessPayrolls(payrollSheets || []).filter(sheet => {
      const sheetDate = sheet.createdAt || sheet.disbursedAt || (sheet as any).periodMonth || '';
      if (fromDate && sheetDate < fromDate) return false;
      if (toDate && sheetDate > toDate) return false;
      return true;
    }).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [payrollSheets, fromDate, toDate]);

  // -------------------------------------------------------------
  // REPORT 9: Treasuries Movement Report (كشف تفصيلي للصناديق)
  // -------------------------------------------------------------
  const treasuriesMovementData = useMemo(() => {
    const targetTreasuries = selectedTreasuryCode === 'all'
      ? treasuries
      : treasuries.filter(t => t.accountCode === selectedTreasuryCode);

    interface TreasuryRow {
      date: string;
      treasuryName: string;
      type: string;
      docNumber: string;
      partyName: string;
      actualCurrency: string;
      actualAmount: number;
      exchangeRate: number;
      inflow: number;  // مقبوضات واردة بالعملة الأساسية (شيكل)
      outflow: number; // مدفوعات منصرفة بالعملة الأساسية (شيكل)
      notes: string;
      timestamp?: number;
    }

    const rows: TreasuryRow[] = [];
    const seenTxKeys = new Set<string>();
    const seenInvoiceNumbers = new Set<string>();

    const getCleanDate = (d?: string) => {
      if (!d) return '';
      return d.split('T')[0];
    };

    // 1. Primary Source: All transactions recorded on the target treasuries (t.transactions)
    for(const t of treasuries)for(const tx of t.transactions||[]){
      const num=tx.voucherNumber||tx.referenceId||tx.id;
      seenTxKeys.add(t.accountCode+'_'+num);
      if(tx.referenceId)seenTxKeys.add(t.accountCode+'_'+tx.referenceId);
      if(['pos_sale','sale','invoice','invoice_delete'].includes(String(tx.referenceType))){
        if(tx.referenceId)seenInvoiceNumbers.add(tx.referenceId);
        if(tx.voucherNumber)seenInvoiceNumbers.add(tx.voucherNumber);
      }
    }
    targetTreasuries.forEach(t => {
      projectBusinessTreasury(t,rawVouchers,expenses,payrollSheets).forEach(tx => {
        const cleanDate = getCleanDate(tx.date);
        const actualCurr = tx.currency || tx.actualCurrency || 'ILS';
        const rate = Number(tx.exchangeRate) || 1.0;
        const actualAmt = Math.abs(Number(tx.actualAmount !== undefined ? tx.actualAmount : tx.amount) || 0);
        const baseAmt = Math.abs(Number(tx.baseAmount !== undefined ? tx.baseAmount : (actualAmt * rate)) || 0);
        const isIncome = tx.type === 'deposit' || tx.type === 'transfer_in';

        let opLabel = 'حركة مالية';
        if ((tx.referenceType as string) === 'purchase_delete') {
          opLabel = 'إلغاء سداد مشتريات';
        } else if ((tx.referenceType as string) === 'invoice_delete') {
          opLabel = 'إلغاء تحصيل فاتورة';
        } else if (['pos_sale','sale','invoice'].includes(String(tx.referenceType))) {
          opLabel = 'دفعة ضمن فاتورة مبيعات';
        } else if (tx.referenceType === 'purchase') {
          opLabel = 'دفعة ضمن فاتورة مشتريات';
        } else if (tx.type === 'transfer_in') {
          opLabel = 'تحويل وارد';
        } else if (tx.type === 'transfer_out') {
          opLabel = 'تحويل صادر';
        } else if (tx.referenceType === 'receipt' || (isIncome && (tx.voucherNumber?.startsWith('RCT-') || tx.voucherNumber?.startsWith('RC-')))) {
          opLabel = 'سند قبض';
        } else if (tx.referenceType === 'payment' || (!isIncome && (tx.voucherNumber?.startsWith('PV-') || tx.voucherNumber?.startsWith('PAY-')))) {
          opLabel = 'سند صرف';
        } else if (tx.referenceType === 'expense') {
          opLabel = 'مصروفات نقدية';
        } else if (tx.referenceType === 'payroll') {
          opLabel = 'صرف رواتب';
        } else if (tx.referenceType === 'advance') {
          opLabel = 'سلفة موظف';
        } else {
          opLabel = isIncome ? 'إيداع نقدي' : 'سحب نقدي';
        }

        const linkedDoc=['pos_sale','sale','invoice'].includes(String(tx.referenceType))?invoices.find(i=>i.id===tx.referenceId)?.invoiceNumber:tx.referenceType==='purchase'?purchases.find(p=>p.id===tx.referenceId)?.invoiceNumber:undefined;
        const sourceVoucher=rawVouchers.find(v=>v.id===tx.referenceId);
        const initialExpense=sourceVoucher?.expensePaymentOrigin==='initial'?expenses.find(e=>e.id===sourceVoucher.relatedDocId):undefined;
        if(initialExpense)opLabel='دفعة ضمن فاتورة مصروف';
        const docNum = initialExpense?.invoiceNumber || linkedDoc || (sourceVoucher?displayVoucherNumber(sourceVoucher,rawVouchers):tx.voucherNumber) || tx.referenceId || tx.id.slice(0, 10);
        const party = tx.partyName || (tx.targetTreasuryName ? `إلى/من: ${tx.targetTreasuryName}` : '-');

        // Deduplication tracking: Ensure an invoice is never duplicated across treasuries unless paid via two distinct receipts/vouchers
        const isInvTx = (docNum && docNum.startsWith('INV-')) || tx.referenceType === 'pos_sale' || tx.referenceType === 'invoice';
        if (isInvTx) {
          if (docNum) seenInvoiceNumbers.add(docNum);
          if (tx.referenceId) seenInvoiceNumbers.add(tx.referenceId);
          if (tx.voucherNumber) seenInvoiceNumbers.add(tx.voucherNumber);
        }

        const uniqueKey = `${t.accountCode}_${docNum}_${cleanDate}_${baseAmt}`;
        seenTxKeys.add(uniqueKey);
        if (docNum && docNum !== '-') seenTxKeys.add(`${t.accountCode}_${docNum}`);

        rows.push({
          date: cleanDate,
          treasuryName: t.name,
          type: opLabel,
          docNumber: docNum,
          partyName: party,
          actualCurrency: actualCurr,
          actualAmount: actualAmt,
          exchangeRate: rate,
          inflow: isIncome ? baseAmt : 0,
          outflow: !isIncome ? baseAmt : 0,
          notes: tx.description || '-',
          timestamp: new Date(tx.date).getTime() || 0
        });
      });
    });

    // 2. Secondary Source: Sales Invoices with cash/card payment linked to target treasuries
    invoices.forEach(inv => {
      if ((inv.paidAmount || 0) <= 0 || Number(inv.basePaidAmount??inv.paidAmount)-Number(inv.receiptVoucherTotalBase||0)<=0) return;

      const docNum = inv.invoiceNumber;

      // CRITICAL RULE: If invoice transaction is already recorded in any treasury, SKIP to avoid duplicate across treasuries!
      if (seenInvoiceNumbers.has(docNum) || (inv.id && seenInvoiceNumbers.has(inv.id))) {
        return;
      }

      let invTreasuryCode = inv.treasuryAccountCode ||
        (inv.paymentMethod === 'cash' ? (inv.cashTreasuryCode || 'CASH-1101') : (inv.bankTreasuryCode || ''));

      if (invTreasuryCode === '1102' && !treasuries.some(tr => tr.accountCode === '1102' || tr.id === '1102')) {
        invTreasuryCode = '1105';
      }

      const isMatch = selectedTreasuryCode === 'all' || selectedTreasuryCode === invTreasuryCode;
      if (!isMatch) return;

      if (seenTxKeys.has(`${invTreasuryCode}_${docNum}`)) return;
      seenTxKeys.add(`${invTreasuryCode}_${docNum}`);
      seenInvoiceNumbers.add(docNum);

      const tObj = treasuries.find(t => t.accountCode === invTreasuryCode || t.id === invTreasuryCode);
      const cleanDate = getCleanDate(inv.date || inv.createdAt);
      const curr = inv.currency || 'ILS';
      const rate = Number(inv.exchangeRate) || 1.0;
      const baseAmt=Math.max(0,Number(inv.basePaidAmount??(Number(inv.paidAmount||0)*rate))-Number(inv.receiptVoucherTotalBase||0));
      const actualAmt=baseAmt/rate;

      rows.push({
        date: cleanDate,
        treasuryName: tObj?.name || 'الصندوق',
        type: 'دفعة ضمن فاتورة مبيعات',
        docNumber: docNum,
        partyName: formatInvoiceCustomerDisplay(inv, parties),
        actualCurrency: curr,
        actualAmount: actualAmt,
        exchangeRate: rate,
        inflow: baseAmt,
        outflow: 0,
        notes: inv.notes || inv.paymentNotes || `تحصيل فاتورة مبيعات رقم ${inv.invoiceNumber}`,
        timestamp: new Date(inv.date || inv.createdAt || '').getTime() || 0
      });
    });

    // 3. Secondary Source: Vouchers linked to target treasuries not already recorded
    vouchers.forEach(v => {
      const vTreasuryCode = v.treasuryAccountCode || v.accountCode;
      const isMatch = selectedTreasuryCode === 'all' || selectedTreasuryCode === vTreasuryCode;
      if (!isMatch) return;

      const origin=invoiceVoucherOrigin(v);
      if(v.expensePaymentOrigin==='initial'&&seenTxKeys.has(vTreasuryCode+'_'+v.id))return;
      if(origin==='revision')return;
      if(origin==='sale'&&(seenInvoiceNumbers.has(v.relatedDocId||'')||seenTxKeys.has(vTreasuryCode+'_'+(v.relatedDocId||''))))return;
      if(origin==='purchase'&&seenTxKeys.has(vTreasuryCode+'_'+(v.relatedDocId||'')))return;
      const docNum = v.expensePaymentOrigin==='initial'?expenses.find(e=>e.id===v.relatedDocId)?.invoiceNumber||v.voucherNumber:origin==='sale'?invoices.find(i=>i.id===v.relatedDocId)?.invoiceNumber||v.voucherNumber:origin==='purchase'?purchases.find(p=>p.id===v.relatedDocId)?.invoiceNumber||v.voucherNumber:v.voucherNumber;
      if (seenTxKeys.has(`${vTreasuryCode}_${docNum}`)||seenTxKeys.has(vTreasuryCode+"_"+v.id)) return;

      const tObj = treasuries.find(t => t.accountCode === vTreasuryCode);
      const cleanDate = getCleanDate(v.date);
      const curr = v.currency || 'ILS';
      const rate = Number(v.exchangeRate) || 1.0;
      const actualAmt = Number(v.amount) || 0;
      const baseAmt = Number(v.baseAmount) || (actualAmt * rate);
      const isReceipt = v.type === 'receipt';

      rows.push({
        date: cleanDate,
        treasuryName: tObj?.name || 'الخزينة',
        type: v.expensePaymentOrigin==='initial'?'دفعة ضمن فاتورة مصروف':origin==='sale'?'دفعة ضمن فاتورة مبيعات':origin==='purchase'?'دفعة ضمن فاتورة مشتريات':isReceipt ? 'سند قبض' : 'سند صرف',
        docNumber: docNum,
        partyName: v.partyName || '-',
        actualCurrency: curr,
        actualAmount: actualAmt,
        exchangeRate: rate,
        inflow: isReceipt ? baseAmt : 0,
        outflow: !isReceipt ? baseAmt : 0,
        notes: v.description || '-',
        timestamp: new Date(v.date).getTime() || 0
      });
    });

    // Filter by date range
    const filtered = rows.filter(r => {
      if (fromDate && r.date < fromDate) return false;
      if (toDate && r.date > toDate) return false;
      return true;
    }).sort((a, b) => {
      const cmp = b.date.localeCompare(a.date);
      if (cmp !== 0) return cmp;
      return (b.timestamp || 0) - (a.timestamp || 0);
    });

    const totalInflow = filtered.reduce((s, r) => s + r.inflow, 0);
    const totalOutflow = filtered.reduce((s, r) => s + r.outflow, 0);

    // Target holdings by currency
    const targetHoldings: Record<string, number> = {};
    targetTreasuries.forEach(t => {
      if (t.currencyBalances && Object.keys(t.currencyBalances).length > 0) {
        Object.entries(t.currencyBalances).forEach(([c, amt]) => {
          targetHoldings[c] = (targetHoldings[c] || 0) + (Number(amt) || 0);
        });
      } else {
        targetHoldings['ILS'] = (targetHoldings['ILS'] || 0) + (t.balance || 0);
      }
    });

    // Net movements grouped by actual currency
    const currencyMovements: Record<string, { in: number; out: number }> = {};
    filtered.forEach(r => {
      if (!currencyMovements[r.actualCurrency]) {
        currencyMovements[r.actualCurrency] = { in: 0, out: 0 };
      }
      if (r.inflow > 0) {
        currencyMovements[r.actualCurrency].in += r.actualAmount;
      }
      if (r.outflow > 0) {
        currencyMovements[r.actualCurrency].out += r.actualAmount;
      }
    });

    return {
      targetTreasuries,
      rows: filtered,
      totalInflow,
      totalOutflow,
      netMovement: totalInflow - totalOutflow,
      targetHoldings,
      currencyMovements
    };
  }, [treasuries, selectedTreasuryCode, vouchers, rawVouchers,expenses,payrollSheets,invoices,purchases,fromDate,toDate]);

  // -------------------------------------------------------------
  // Financial Statements Data (Income & Balance Sheet)
  // -------------------------------------------------------------
  const financialTotals=financialStatementTotals(accounts);
  const {grossProfit,netProfit,totalAssets,totalLiabilities,totalEquity}=financialTotals;
  const totalRevenues=financialTotals.salesRevenue;
  const totalCogs=financialTotals.cogsTotal;
  const totalExpenses=financialTotals.operatingTotal;
  const fxGains=financialTotals.fxGainTotal,fxLosses=financialTotals.fxLossTotal;
  const totalCurrentAssets=financialTotals.currentAssets,totalFixedAssets=financialTotals.fixedAssets;
  const renderFinancialRows=(rows:readonly {code:string;name:string;balance:number}[])=>rows.map(a=><div key={a.code} className="flex justify-between gap-2"><span>{a.name} ({a.code})</span><span className="font-mono font-semibold">{a.balance.toLocaleString('ar-SA',{minimumFractionDigits:2,maximumFractionDigits:2})}</span></div>);

  // VAT calculations
  // A local TEMP sale has not posted in PostgreSQL; never include it in tax reports.
  const confirmedSalesForTax = invoices.filter(isConfirmedSalesInvoice);
  const totalSalesTaxable = confirmedSalesForTax.reduce((acc, inv) => acc + (inv.subtotal - inv.discountTotal), 0);
  const totalOutputVat = confirmedSalesForTax.reduce((acc, inv) => acc + inv.taxAmount, 0);
  const totalPurchasesTaxable = purchases.reduce((acc, p) => acc + p.subtotal, 0);
  const totalInputVat = purchases.reduce((acc, p) => acc + p.taxAmount, 0);
  const netVatPayable = totalOutputVat - totalInputVat;

  // Report navigation tabs metadata
  interface ReportTabItem {
    id: ReportType;
    name: string;
    icon: React.ElementType;
  }

  interface ReportCategory {
    group: string;
    items: ReportTabItem[];
  }

  const reportsCategories: ReportCategory[] = [
    {group:'الكشوفات التشغيلية المشتركة مع تلجرام',items:[
      {id:'purchases_report' as const,name:'كشف فواتير المشتريات',icon:Truck},
      {id:'inventory_report' as const,name:'كشف نواقص المخزون',icon:Boxes},
      {id:'expenses_report' as const,name:'كشف المصروفات',icon:Wallet},
    ]},
    {
      group: 'تقارير العملاء والمبيعات',
      items: [
        { id: 'customer_statement' as const, name: '1. كشف حساب تفصيلي عميل', icon: Users },
        { id: 'customer_items' as const, name: '2. كشف حساب الأصناف للعميل', icon: Boxes }
      ]
    },
    {
      group: 'تقارير الموردين والمشتريات',
      items: [
        { id: 'supplier_statement' as const, name: '3. كشف حساب تفصيلي مورد', icon: Truck },
        { id: 'supplier_items' as const, name: '4. كشف حساب الأصناف للمورد', icon: Boxes }
      ]
    },
    {
      group: 'سندات القبض والصرف',
      items: [
        { id: 'receipt_vouchers' as const, name: '5. كشف تفصيلي سندات القبض', icon: Receipt },
        { id: 'payment_vouchers' as const, name: '6. كشف تفصيلي سندات الصرف', icon: Wallet }
      ]
    },
    {
      group: 'الموظفون والخزائن',
      items: [
        { id: 'employee_statement' as const, name: '7. كشف حساب تفصيلي موظف', icon: UserCheck },
        { id: 'payroll_sheets' as const, name: '8. كشف رواتب الموظفين', icon: FileSpreadsheet },
        { id: 'treasuries_movement' as const, name: '9. كشف تفصيلي للصناديق', icon: Landmark }
      ]
    },
    {
      group: 'القوائم الختامية والضريبية',
      items: [
        { id: 'income' as const, name: 'قائمة الدخل والأرباح', icon: TrendingUp },
        { id: 'balance_sheet' as const, name: 'الميزانية العمومية', icon: BarChart3 },
        { id: 'vat' as const, name: 'الإقرار الضريبي المعتمد', icon: Percent }
      ]
    }
  ];

  const useHtmlPagePreview=fallbackPdfPreviewKey!==reportPreviewKey;
  const PreviewRenderer = useHtmlPagePreview ? ReportsPreviewFirstStatement : ReportsExactPdfPreview;

  return (
    <div ref={reportsConsoleRef} className="reports-dashboard flex flex-col gap-0 min-h-0 print:block" dir="rtl">
      {/* أدوات التقارير مرتبة طولياً بجوار المعاينة */}
      <div className="reports-dashboard-grid grid grid-cols-1 lg:grid-cols-[minmax(390px,32%)_minmax(0,1fr)] gap-3 items-stretch flex-1 min-h-0 print:block print:space-y-0">
        <aside ref={sidebarRef} className="reports-sidebar self-start print:hidden bg-white rounded-xl border border-slate-200 shadow-xs p-2.5 flex flex-col gap-2 min-h-0 overflow-visible" aria-label="اختيار التقرير وإعداداته">
      {/* شريط عنوان مختصر مع عداد وتقليب صفحات A4 */}
      <header className="reports-dashboard-header flex items-center justify-start gap-1.5 px-1 py-1 border-b border-slate-100 min-w-0 print:hidden">
        <div className="reports-header-title flex items-center gap-1 min-w-0" title="مركز التقارير المحاسبية والتفصيلية">
          <div className="w-5 h-5 rounded bg-blue-50 text-blue-600 flex items-center justify-center shrink-0"><BarChart3 className="w-3.5 h-3.5" /></div>
          <h1 className="font-bold text-slate-900 text-xs truncate whitespace-nowrap">مركز التقارير المحاسبية والتفصيلية</h1>
        </div>
        <div id="reports-pager-toolbar" className="reports-pager-toolbar min-w-0 print:hidden" aria-label="التحكم بصفحات التقرير" />
      </header>
          <div ref={sidebarContentRef} className="reports-sidebar-content">
          <div className="reports-action-row grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {void handleDownloadDetailedStatementPdf();}}
              disabled={serverPdfDownloading || !exactPdfReady}
              className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-wait text-white text-xs font-bold px-3.5 py-2.5 rounded-lg shadow-xs transition-colors cursor-pointer"
              title="حفظ PDF بنفس تنسيق الطباعة والصور والتفاصيل"
            >
              <Download className="w-4 h-4" />
              <span>{serverPdfDownloading?'جاري إنشاء PDF...':'حفظ PDF مباشر'}</span>
            </button>
          <button
            onClick={handlePrint}
            disabled={!exactPdfReady || serverPdfDownloading}
            title="فتح ملف PDF المطابق للمعاينة للطباعة"
            className="w-full flex items-center justify-center gap-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold px-3.5 py-2.5 rounded-lg shadow-xs transition-colors cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة التقرير</span>
          </button>
          </div>
          <label className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-white px-2 py-2 text-xs font-semibold text-slate-800">
            الاتجاه لهذه الطباعة
            <select value={currentChoice}
              onChange={e=>setPrintChoice(e.target.value as ReportOrientationChoice)}
              aria-label="الاتجاه لهذه الطباعة"
              className="rounded border border-slate-300 bg-white px-3 py-1.5 font-bold">
              <option value="default">الافتراضي ({resolveReportPaperOrientation(settings,activeReport)==='landscape'?'عرضي':'طولي'})</option>
              <option value="portrait">طولي A4</option>
              <option value="landscape">عرضي A4</option>
            </select>
          </label>
          {fallbackPdfPreviewKey===reportPreviewKey && (
            <p role="status" className="text-[10px] text-amber-800 bg-amber-50 px-2 py-1 rounded">
              يحتوي المستند على كتلة لا يمكن تقسيمها على A4؛ استُخدمت المعاينة الاحتياطية حتى لا يُقص المحتوى عند الطباعة.
            </p>
          )}

          {/* Reports stay available, grouped by their existing accounting purpose.
              Nothing is collapsed/hidden by default; selection and filters stay intact. */}
          <section className="reports-selector border-t border-slate-200 pt-2 space-y-1" aria-label="اختيار التقرير">
            <div className="reports-report-selector-list flex flex-col gap-2" aria-label="مجموعات التقارير">
              {[...reportsCategories.slice(1, 5), reportsCategories[0], ...reportsCategories.slice(5)].map(category => (
                <section key={category.group}
                  className="reports-report-group rounded-lg border border-slate-200 bg-slate-50/60 p-1.5"
                  aria-label={category.group}>
                  <h2 className="px-2 py-1 text-[11px] font-black text-slate-700">{category.group}</h2>
                  <div className="flex flex-col gap-0.5">
                    {category.items.map(item => {
                      const Icon = item.icon;
                      const isSelected = activeReport === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setActiveReport(item.id)}
                          aria-pressed={isSelected}
                          className={['w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-right font-semibold transition-all cursor-pointer',
                            isSelected ? 'bg-blue-600 text-white shadow-xs font-bold' : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'].join(' ')}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="min-w-0">{item.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          </section>

          {/* فلاتر مشتركة ضمن نفس العمود */}
          <section className="reports-filters border-t border-slate-200 pt-2 space-y-1 text-xs">
        <div className="reports-filter-fields flex flex-col items-stretch gap-1.5 w-full min-w-0">
          {/* Customer Selector if activeReport is customer_statement or customer_items */}
          {(activeReport === 'customer_statement' || activeReport === 'customer_items') && (
            <div className="reports-entity-picker flex flex-col items-stretch gap-1 min-w-0 w-full">
              <div className="flex items-center gap-1.5 font-bold text-slate-700 whitespace-nowrap text-xs">
                <div className="p-1 rounded bg-blue-100 text-blue-700">
                  <Users className="w-3.5 h-3.5" />
                </div>
                <span>الزبون / العميل:</span>
              </div>
              <div className="w-full min-w-0">
                <AutocompleteCombobox
                  items={customerComboboxOptions}
                  selectedId={selectedSubCustomerId !== 'all' ? selectedSubCustomerId : selectedCustomerId}
                  value={parties.find(p => p.id === (selectedSubCustomerId !== 'all' ? selectedSubCustomerId : selectedCustomerId))?.name || ''}
                  onSelect={(opt) => {
                    if (opt.raw) {
                      if (opt.raw.parentPartyId) {
                        setSelectedCustomerId(opt.raw.parentPartyId);
                        setSelectedSubCustomerId(opt.raw.id);
                      } else {
                        setSelectedCustomerId(opt.raw.id);
                        setSelectedSubCustomerId('all');
                      }
                    }
                  }}
                  entityType="customer"
                  placeholder="ابحث واكتب اسم الزبون للمطابقة..."
                  className="w-full text-xs"
                  inputClassName="py-1 px-2.5 text-xs font-bold bg-slate-50 border-slate-200"
                />
              </div>

              {subCustomersForSelected.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-slate-500">الزبون الفرعي:</span>
                  <select
                    value={selectedSubCustomerId}
                    onChange={e => setSelectedSubCustomerId(e.target.value)}
                    className="w-full bg-blue-50 border border-blue-200 rounded-lg px-2.5 py-2 text-xs text-blue-900 font-semibold"
                  >
                    <option value="all">كل الزبائن الفرعيين والتابعِين</option>
                    {subCustomersForSelected.map(sub => (
                      <option key={sub.id} value={sub.id}>
                        {sub.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}


            </div>
          )}

          {/* Supplier Selector if activeReport is supplier_statement or supplier_items */}
          {(activeReport === 'supplier_statement' || activeReport === 'supplier_items') && (
            <div className="reports-entity-picker flex flex-col items-stretch gap-1 min-w-0 w-full">
              <div className="flex items-center gap-1.5 font-bold text-slate-700 whitespace-nowrap text-xs">
                <div className="p-1 rounded bg-amber-100 text-amber-700">
                  <Truck className="w-3.5 h-3.5" />
                </div>
                <span>المورد:</span>
              </div>
              <div className="w-full min-w-0">
                <AutocompleteCombobox
                  items={supplierComboboxOptions}
                  selectedId={selectedSubSupplierId !== 'all' ? selectedSubSupplierId : selectedSupplierId}
                  value={parties.find(p => p.id === (selectedSubSupplierId !== 'all' ? selectedSubSupplierId : selectedSupplierId))?.name || ''}
                  onSelect={(opt) => {
                    if (opt.raw) {
                      if (opt.raw.parentPartyId) {
                        setSelectedSupplierId(opt.raw.parentPartyId);
                        setSelectedSubSupplierId(opt.raw.id);
                      } else {
                        setSelectedSupplierId(opt.raw.id);
                        setSelectedSubSupplierId('all');
                      }
                    }
                  }}
                  entityType="supplier"
                  placeholder="ابحث واكتب اسم المورد للمطابقة..."
                  className="w-full text-xs"
                  inputClassName="py-1 px-2.5 text-xs font-bold bg-slate-50 border-slate-200"
                />
              </div>

              {subSuppliersForSelected.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-slate-500">الفرعي:</span>
                  <select
                    value={selectedSubSupplierId}
                    onChange={e => setSelectedSubSupplierId(e.target.value)}
                    className="w-full bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 text-xs text-amber-900 font-semibold"
                  >
                    <option value="all">كل الفروع التابعة</option>
                    {subSuppliersForSelected.map(sub => (
                      <option key={sub.id} value={sub.id}>
                        {sub.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}


            </div>
          )}

          {/* Employee Selector if activeReport is employee_statement */}
          {activeReport === 'employee_statement' && (
            <div className="reports-entity-picker flex flex-col items-stretch gap-1 min-w-0 w-full">
              <div className="flex items-center gap-1.5 font-bold text-slate-700 whitespace-nowrap text-xs">
                <UserCheck className="w-4 h-4 text-purple-600" />
                <span>اختيار الموظف:</span>
              </div>
              <div className="w-full min-w-0">
                <AutocompleteCombobox
                  items={employeeComboboxOptions}
                  selectedId={selectedEmpId}
                  value={employees.find(employee=>employee.id===selectedEmpId)?.name||''}
                  onSelect={employee=>setSelectedEmpId(employee.id)}
                  entityType="employee"
                  placeholder="ابحث بالاسم أو رقم الموظف..."
                />
              </div>


            </div>
          )}

          {/* Treasury Filter if activeReport is treasuries_movement, receipt_vouchers, or payment_vouchers */}
          {(activeReport === 'treasuries_movement' || activeReport === 'receipt_vouchers' || activeReport === 'payment_vouchers') && (
            <div className="reports-treasury-picker flex flex-col items-stretch gap-1 w-full">
              <span className="font-bold text-slate-700">الخزينة / الحساب:</span>
              <select
                value={
                  activeReport === 'treasuries_movement'
                    ? selectedTreasuryCode
                    : activeReport === 'receipt_vouchers'
                    ? receiptTreasuryFilter
                    : paymentTreasuryFilter
                }
                onChange={e => {
                  const val = e.target.value;
                  if (activeReport === 'treasuries_movement') setSelectedTreasuryCode(val);
                  else if (activeReport === 'receipt_vouchers') setReceiptTreasuryFilter(val);
                  else setPaymentTreasuryFilter(val);
                }}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs text-slate-800"
              >
                <option value="all">كل الخزائن والحسابات البنكية</option>
                {treasuries.map(t => (
                  <option key={t.id} value={t.accountCode}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {activeReport==='expenses_report'&&<div className="flex flex-col gap-1 text-xs"><label>نوع المصروف<select className="block w-full border rounded px-2 py-1" value={expenseCategory} onChange={e=>setExpenseCategory(e.target.value)}><option value="all">كل المصروفات</option>{reportExpenseCategories.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label><input className="border rounded px-2 py-1" value={expenseQuery} onChange={e=>setExpenseQuery(e.target.value)} placeholder="بحث بالرقم أو المستفيد أو البند"/><div className="flex justify-between"><span>عدد المصروفات: {filteredExpenseRows.length}</span><button type="button" onClick={()=>{setExpenseCategory('all');setExpenseQuery('');setFromDate('');setToDate('');}}>إلغاء التصفية</button></div></div>}
        {/* Date Filter Inputs */}
        <div className="reports-date-range grid grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 border-t border-slate-200 pt-2 text-slate-600">
          <span className="text-xs font-bold text-slate-600">من تاريخ:</span>
          <DateInput value={fromDate} onChange={e => setFromDate(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs"
          />
          <span className="text-xs font-bold text-slate-600">إلى تاريخ:</span>
          <DateInput value={toDate} onChange={e => setToDate(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs"
          />

        </div>
            {/* عدد الحركات وإلغاء الفترة في نفس السطر، لجميع أنواع الحسابات */}
            {(activeReport === 'customer_statement' || activeReport === 'supplier_statement' || activeReport === 'employee_statement' || fromDate || toDate) && (
            <div className="reports-movement-toolbar flex items-center justify-between gap-2">
              {(activeReport === 'customer_statement' || activeReport === 'supplier_statement' || activeReport === 'employee_statement') && (
                <span className="reports-movement-count bg-slate-100 border border-slate-200 rounded-md px-2 py-1 font-bold text-slate-700">
                  عدد الحركات: <strong className="font-mono text-slate-900">{activeReport === 'customer_statement' ? (customerStatementData?.rows?.length || 0) : activeReport === 'supplier_statement' ? (supplierStatementData?.rows?.length || 0) : (employeeStatementData?.rows?.length || 0)}</strong>
                </span>
              )}
              {(fromDate || toDate) && (
                <button type="button" onClick={() => { setFromDate(''); setToDate(''); }} className="reports-clear-date bg-rose-50 text-rose-700 border border-rose-200 rounded-md px-3 py-1 font-bold hover:bg-rose-100 cursor-pointer">إلغاء</button>
              )}
            </div>
            )}
            <div className="reports-summary-options">
              {activeReport === 'customer_statement' && (
                <div className="reports-statement-options grid grid-cols-2 gap-1 w-full">
                  <div className="h-6 w-px bg-slate-200 self-center hidden sm:block mx-0.5"></div>

                  <button
                    type="button"
                    onClick={() => setShowStatementItemDetails(prev => !prev)}
                    className={`px-2 py-1 rounded-lg font-bold text-[10.5px] cursor-pointer transition-colors flex items-center gap-1.5 border select-none ${
                      showStatementItemDetails
                        ? 'bg-blue-600 text-white border-blue-700 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    <span>{showStatementItemDetails ? 'إخفاء تفاصيل الفواتير' : 'إظهار تفاصيل الفواتير والمقاسات'}</span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={showStatementImageThumbnails}
                    onClick={() => setShowStatementImageThumbnails(prev => !prev)}
                    className={`px-2 py-1 rounded-lg font-bold text-[10.5px] cursor-pointer transition-all flex items-center gap-1 border select-none ${
                      showStatementImageThumbnails
                        ? 'bg-purple-600 text-white border-purple-700 shadow-2xs hover:bg-purple-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                    title={showStatementImageThumbnails ? 'إخفاء مصغرات صور الأصناف من الكشف' : 'إظهار مصغرات صور الأصناف تحت جدول الفاتورة'}
                  >
                    <ImageIcon className={`w-3 h-3 ${showStatementImageThumbnails ? 'text-amber-300' : 'text-purple-600'}`} />
                    <span>{showStatementImageThumbnails ? 'إخفاء صور الأصناف' : 'إظهار صور الأصناف'}</span>
                  </button>


                </div>
              )}
              {activeReport === 'supplier_statement' && (
                <div className="reports-statement-options grid grid-cols-2 gap-1 w-full">
                  <div className="h-6 w-px bg-slate-200 self-center hidden sm:block mx-0.5"></div>

                  <button
                    type="button"
                    onClick={() => setShowStatementItemDetails(prev => !prev)}
                    className={`px-2 py-1 rounded-lg font-bold text-[10.5px] cursor-pointer transition-colors flex items-center gap-1.5 border select-none ${
                      showStatementItemDetails
                        ? 'bg-amber-700 text-white border-amber-800 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    <span>{showStatementItemDetails ? 'إخفاء تفاصيل الفواتير' : 'إظهار تفاصيل الفواتير والمقاسات'}</span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={showStatementImageThumbnails}
                    onClick={() => setShowStatementImageThumbnails(prev => !prev)}
                    className={`px-2 py-1 rounded-lg font-bold text-[10.5px] cursor-pointer transition-all flex items-center gap-1 border select-none ${
                      showStatementImageThumbnails
                        ? 'bg-purple-600 text-white border-purple-700 shadow-2xs hover:bg-purple-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                    title={showStatementImageThumbnails ? 'إخفاء مصغرات صور الأصناف من الكشف' : 'إظهار مصغرات صور الأصناف تحت جدول الفاتورة'}
                  >
                    <ImageIcon className={`w-3 h-3 ${showStatementImageThumbnails ? 'text-amber-300' : 'text-purple-600'}`} />
                    <span>{showStatementImageThumbnails ? 'إخفاء صور الأصناف' : 'إظهار صور الأصناف'}</span>
                  </button>
                </div>
              )}
              {activeReport === 'employee_statement' && (
                <div className="reports-statement-options grid grid-cols-2 gap-1 w-full">
                  <button type="button" aria-pressed={showStatementItemDetails}
                    onClick={() => setShowStatementItemDetails(prev => !prev)}
                    className={`px-2 py-1 rounded-lg font-bold text-[10.5px] flex items-center gap-1 border ${
                      showStatementItemDetails ? 'bg-blue-600 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}>
                    <span>{showStatementItemDetails ? 'إخفاء البنود والتفاصيل' : 'إظهار البنود والتفاصيل'}</span>
                  </button>
                  <button type="button" aria-pressed={showStatementImageThumbnails}
                    onClick={() => setShowStatementImageThumbnails(prev => !prev)}
                    className={`px-2 py-1 rounded-lg font-bold text-[10.5px] flex items-center gap-1 border ${
                      showStatementImageThumbnails ? 'bg-purple-600 text-white border-purple-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}>
                    <ImageIcon className="w-3 h-3" />
                    <span>{showStatementImageThumbnails ? 'إخفاء صور الأصناف' : 'إظهار صور الأصناف'}</span>
                  </button>
                </div>
              )}
            </div>
          </section>
          </div>
        </aside>

        {/* معاينة المستند مع الاحتفاظ بمحتوى وطباعة التقرير */}
        <div className="reports-preview-area min-w-0 h-full min-h-0 overflow-hidden print:block">
          <PreviewRenderer reportKey={reportPreviewKey} orientation={reportOrientation}
            onReady={onExactPdfReady} onFailure={onExactPdfFailure}>
      {/* ========================================================================= */}
      {/* 1. كشف حساب تفصيلي عميل */}
      {/* ========================================================================= */}
      {activeReport === 'customer_statement' && (
        <div {...reportLayout} className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 sm:p-6 space-y-3 print:p-0 print:border-0 print:shadow-none report-a4-container">
          {customerStatementData.statement ? (
            <UnifiedPartyStatementDocument
              partyStatement={customerStatementData.statement}
              isCustomer={true}
              settings={settings}
              clientDisplayName={selectedSubCustObj
                 ? `${customerStatementData.party?.name || 'غير محدد'} / ${selectedSubCustObj.name}`
                 : (customerStatementData.party?.name || 'غير محدد')}
              fromDate={fromDate}
              toDate={toDate}
              showItemDetails={showStatementItemDetails}
              showImageThumbnailsInStatement={showStatementImageThumbnails}
              setPreviewModalImage={setPreviewModalImage}
            />
          ) : <div className="text-center text-slate-500 p-8">اختر عميلاً لعرض كشف حسابه</div>}
        </div>
      )}

      {/* ========================================================================= */}
      {/* 2. كشف حساب الأصناف للعميل (تجميع الأصناف المتشابهة للفترة) */}
      {/* ========================================================================= */}
      {activeReport === 'customer_items' && (
        <div {...reportLayout} className="report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3">
          <PrintHeader
            title="كشف مبيعات الأصناف التراكمي للعميل"
            subtitle={customerItemsData.party ? `العميل: ${customerItemsData.party.name}` : undefined}
            docDate={new Date().toISOString().split('T')[0]}
          />
          <div className="flex items-center justify-between border-b pb-2">
            <div>
              <span className="text-[10px] text-indigo-600 font-bold bg-indigo-50 px-2 py-0.5 rounded">تقرير مبيعات الأصناف التراكمي</span>
              <h2 className="text-sm font-bold text-slate-900 mt-1">
                كشف الأصناف المسحوبة للعميل: {customerItemsData.party?.name}
              </h2>
              <p className="text-[10px] text-slate-400 font-light mt-0.5">
                تجميع كميات وقيم الأصناف ومواد الطباعة المسحوبة من قبل العميل للفترة المحددة
              </p>
            </div>

            <div className="text-left">
              <span className="text-[11px] text-slate-400 block">إجمالي قيمة المشتريات:</span>
              <strong className="text-lg font-mono font-bold text-indigo-600">
                {customerItemsData.totalAmount.toLocaleString('ar-SA')} {settings.currency}
              </strong>
              <span className="text-[10px] text-slate-400 block font-mono">
                إجمالي الوحدات: {customerItemsData.totalQuantity.toLocaleString('ar-SA')}
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right report-table border-collapse">
              <thead className="bg-slate-800 text-white font-semibold border-b">
                <tr>
                  <th className="text-center w-10 min-w-10">م</th>
                  <th>اسم الصنف / المطبوع</th>
                  <th>التصنيف</th>
                  <th>الوحدة</th>
                  <th className="text-center w-14 min-w-14">إجمالي الكمية</th>
                  <th className="text-left w-20 min-w-20">متوسط السعر</th>
                  <th className="text-left w-24 min-w-24">إجمالي القيمة</th>
                  <th className="text-center w-20 min-w-20">آخر سحب</th>
                  <th className="text-center w-16 min-w-16">عدد الفواتير</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-slate-700">
                {customerItemsData.items.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-6 text-center text-slate-400">لا توجد مسحوبات أصناف لهذا العميل خلال الفترة</td>
                  </tr>
                ) : (
                  customerItemsData.items.map((item, itemIdx) => {
                    const avgPrice = item.totalQuantity > 0 ? item.totalAmount / item.totalQuantity : 0;
                    return (
                      <tr key={`cust-item-${item.itemId || itemIdx}-${itemIdx}`} className="hover:bg-slate-50">
                        <td className="font-mono font-bold text-slate-600 text-center">{itemIdx + 1}</td>
                        <td className="font-bold text-slate-900">
                          {item.itemName}
                        </td>
                        <td className="text-slate-600">{item.category}</td>
                        <td className="text-slate-500">{item.unit}</td>
                        <td className="font-mono font-bold text-indigo-700 text-center">
                          {item.totalQuantity.toLocaleString('ar-SA')}
                        </td>
                        <td className="font-mono text-slate-700 text-left">
                          {avgPrice.toLocaleString('ar-SA', { maximumFractionDigits: 2 })} {settings.currency}
                        </td>
                        <td className="font-mono font-bold text-slate-900 text-left">
                          {item.totalAmount.toLocaleString('ar-SA')} {settings.currency}
                        </td>
                        <td className="font-mono text-slate-500 text-center">{item.lastDate}</td>
                        <td className="font-mono text-blue-600 font-semibold text-center">{item.invoiceCount}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              <tfoot className="bg-slate-100 font-bold border-t border-slate-300">
                <tr>
                  <td colSpan={4} className="text-slate-800">الإجمالي العام:</td>
                  <td className="font-mono text-indigo-700 font-black text-center">{customerItemsData.totalQuantity.toLocaleString('ar-SA')}</td>
                  <td></td>
                  <td className="font-mono text-slate-900 font-black text-left">{customerItemsData.totalAmount.toLocaleString('ar-SA')} {settings.currency}</td>
                  <td colSpan={2}></td>
                </tr>
              </tfoot>
            </table>
          </div>
          {/* Signatures */}
          <ReportSignatures rightLabel="إعداد التقرير" centerLabel="توقيع وختم العميل بالمطابقة" leftLabel="المدير المالي والاعتماد" />

        </div>
      )}

      {/* ========================================================================= */}
      {/* 3. كشف حساب تفصيلي مورد */}
      {/* ========================================================================= */}
      {activeReport === 'supplier_statement' && (
        <div {...reportLayout} className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 sm:p-6 space-y-3 print:p-0 print:border-0 print:shadow-none report-a4-container">
          {supplierStatementData.statement ? (
            <UnifiedPartyStatementDocument
              partyStatement={supplierStatementData.statement}
              isCustomer={false}
              settings={settings}
              clientDisplayName={selectedSubSuppObj
                 ? `${supplierStatementData.party?.name || 'غير محدد'} / ${selectedSubSuppObj.name}`
                 : (supplierStatementData.party?.name || 'غير محدد')}
              fromDate={fromDate}
              toDate={toDate}
              showItemDetails={showStatementItemDetails}
              showImageThumbnailsInStatement={showStatementImageThumbnails}
              setPreviewModalImage={setPreviewModalImage}
            />
          ) : <div className="text-center text-slate-500 p-8">اختر مورداً لعرض كشف حسابه</div>}
        </div>
      )}

      {/* ========================================================================= */}
      {/* 4. كشف حساب الأصناف للمورد (تجميع الأصناف المتشابهة للفترة) */}
      {/* ========================================================================= */}
      {activeReport === 'supplier_items' && (
        <div {...reportLayout} className="report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3">
          <PrintHeader
            title="كشف الخامات والمشتريات التراكمي للمورد"
            subtitle={supplierItemsData.party ? `المورد: ${supplierItemsData.party.name}` : undefined}
            docDate={new Date().toISOString().split('T')[0]}
          />
          <div className="flex items-center justify-between border-b pb-2">
            <div>
              <span className="text-[10px] text-amber-700 font-bold bg-amber-50 px-2 py-0.5 rounded">تقرير خامات ومشتريات المورد التراكمي</span>
              <h2 className="text-sm font-bold text-slate-900 mt-1">
                كشف الخامات الموردة من: {supplierItemsData.party?.name}
              </h2>
              <p className="text-[10px] text-slate-400 font-light mt-0.5">
                تجميع الخامات ومستلزمات الإنتاج وألواح الورق الموردة من هذا المورد خلال الفترة المحددة
              </p>
            </div>

            <div className="text-left">
              <span className="text-[11px] text-slate-400 block">إجمالي قيمة التوريدات:</span>
              <strong className="text-lg font-mono font-bold text-amber-700">
                {supplierItemsData.totalAmount.toLocaleString('ar-SA')} {settings.currency}
              </strong>
              <span className="text-[10px] text-slate-400 block font-mono">
                إجمالي الكميات: {supplierItemsData.totalQuantity.toLocaleString('ar-SA')}
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right report-table border-collapse">
              <thead className="bg-slate-800 text-white font-semibold border-b">
                <tr>
                  <th>اسم الخامة / الصنف</th>
                  <th className="text-center w-16 min-w-16">إجمالي الكمية</th>
                  <th className="text-left w-24 min-w-24">متوسط التكلفة</th>
                  <th className="text-left w-24 min-w-24">إجمالي القيمة</th>
                  <th className="text-center w-20 min-w-20">آخر توريد</th>
                  <th className="text-center w-16 min-w-16">عدد الفواتير</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-slate-700">
                {supplierItemsData.items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-400">لا توجد توريدات أصناف من هذا المورد خلال الفترة</td>
                  </tr>
                ) : (
                  supplierItemsData.items.map((item, itemIdx) => {
                    const avgCost = item.totalQuantity > 0 ? item.totalAmount / item.totalQuantity : 0;
                    return (
                      <tr key={`supp-item-${item.itemId || itemIdx}-${itemIdx}`} className="hover:bg-slate-50">
                        <td className="font-bold text-slate-900">
                          {item.itemName}
                        </td>
                        <td className="font-mono font-bold text-amber-700 text-center">
                          {item.totalQuantity.toLocaleString('ar-SA')}
                        </td>
                        <td className="font-mono text-slate-700 text-left">
                          {avgCost.toLocaleString('ar-SA', { maximumFractionDigits: 2 })} {settings.currency}
                        </td>
                        <td className="font-mono font-bold text-slate-900 text-left">
                          {item.totalAmount.toLocaleString('ar-SA')} {settings.currency}
                        </td>
                        <td className="font-mono text-slate-500 text-center">{item.lastDate}</td>
                        <td className="font-mono text-amber-600 font-semibold text-center">{item.invoiceCount}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              <tfoot className="bg-slate-100 font-bold border-t border-slate-300">
                <tr>
                  <td className="text-slate-800">الإجمالي العام:</td>
                  <td className="font-mono text-amber-700 font-black text-center">{supplierItemsData.totalQuantity.toLocaleString('ar-SA')}</td>
                  <td></td>
                  <td className="font-mono text-slate-900 font-black text-left">{supplierItemsData.totalAmount.toLocaleString('ar-SA')} {settings.currency}</td>
                  <td colSpan={2}></td>
                </tr>
              </tfoot>
            </table>
          </div>
          {/* Signatures */}
          <ReportSignatures rightLabel="إعداد التقرير" centerLabel="مصادقة وختم المورد" leftLabel="المدير المالي والاعتماد" />

        </div>
      )}

      {/* ========================================================================= */}
      {/* 5. كشف تفصيلي سندات القبض */}
      {/* ========================================================================= */}
      {activeReport === 'receipt_vouchers' && (
        <div {...reportLayout} className="report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3">
          <PrintHeader
            title="تقرير وكشف سندات القبض"
            subtitle="سجل المبالغ المقبوضة والتحصيلات المالية"
            docDate={new Date().toISOString().split('T')[0]}
          />
          <div className="flex items-center justify-between border-b pb-2">
            <div>
              <span className="text-[10px] text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded">تقرير التحصيلات والمقبوضات</span>
              <h2 className="text-sm font-bold text-slate-900 mt-1">كشف تفصيلي لسندات القبض</h2>
              <p className="text-[10px] text-slate-400 font-light mt-0.5">سجل كافة المبالغ المقبوضة من العملاء وجهات التحصيل المختلفة</p>
            </div>

            <div className="text-left">
              <span className="text-[11px] text-slate-400 block">إجمالي المقبوضات:</span>
              <strong className="text-lg font-mono font-bold text-emerald-600">
                {receiptVouchersData.reduce((s, v) => s + v.amount, 0).toLocaleString('ar-SA')} {settings.currency}
              </strong>
              <span className="text-[10px] text-slate-400 block">عدد السندات: {receiptVouchersData.length}</span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right report-table border-collapse">
              <thead className="bg-slate-800 text-white font-semibold border-b">
                <tr>
                  <th className="w-20 min-w-20 text-center">رقم السند</th>
                  <th className="w-20 min-w-20 text-center">التاريخ</th>
                  <th>اسم العميل / المستلم منه</th>
                  <th>البيان والشرح</th>
                  <th className="w-20 min-w-20 text-center">طريقة القبض</th>
                  <th className="w-24 min-w-24">الخزينة</th>
                  <th className="w-24 min-w-24 text-left">المبلغ المقبوض</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-slate-700">
                {receiptVouchersData.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-slate-400">لا توجد سندات قبض مطابقة</td>
                  </tr>
                ) : (
                  receiptVouchersData.map((v, idx) => (
                    <tr key={`${v.id || 'rec-v'}-${idx}`} className="hover:bg-slate-50">
                      <td className="font-mono font-bold text-emerald-700 text-center">{displayVoucherNumber(v,rawVouchers)}</td>
                      <td className="font-mono text-slate-600 text-center">{v.date}</td>
                      <td className="font-semibold text-slate-900">{v.partyName}</td>
                      <td className="text-slate-600 max-w-[200px] truncate">{v.description}</td>
                      <td className="text-center">
                        <span className="bg-emerald-50 text-emerald-800 px-1.5 py-0.5 rounded text-[10.5px] font-medium">
                          {v.paymentMethod === 'cash' ? 'نقداً' : v.paymentMethod === 'bank_transfer' ? 'تحويل بنكي' : 'شيك'}
                        </span>
                      </td>
                      <td className="text-slate-600 font-medium">
                        {treasuries.find(t => t.accountCode === v.accountCode || t.accountCode === v.treasuryAccountCode)?.name || 'الخزينة'}
                      </td>
                      <td className="font-mono font-bold text-emerald-700 text-left">
                        {v.amount.toLocaleString('ar-SA')} {settings.currency}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot className="bg-slate-100 font-bold border-t border-slate-300">
                <tr>
                  <td colSpan={6} className="text-slate-800">إجمالي المقبوضات:</td>
                  <td className="font-mono font-black text-emerald-700 text-left">
                    {receiptVouchersData.reduce((s, v) => s + v.amount, 0).toLocaleString('ar-SA')} {settings.currency}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          {/* Signatures */}
          <ReportSignatures rightLabel="أمين الصندوق / المحصل" centerLabel="المراجع والمحاسب" leftLabel="المدير المالي والاعتماد" />
        </div>
      )}

      {/* ========================================================================= */}
      {/* 6. كشف تفصيلي سندات الصرف */}
      {/* ========================================================================= */}
      {activeReport === 'payment_vouchers' && (
        <div {...reportLayout} className="report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3">
          <PrintHeader
            title="تقرير وكشف سندات الصرف"
            subtitle="سجل المدفوعات والمنصرفات والمسددات"
            docDate={new Date().toISOString().split('T')[0]}
          />
          <div className="flex items-center justify-between border-b pb-2">
            <div>
              <span className="text-[10px] text-rose-700 font-bold bg-rose-50 px-2 py-0.5 rounded">تقرير المدفوعات والمنصرفات</span>
              <h2 className="text-sm font-bold text-slate-900 mt-1">كشف تفصيلي لسندات الصرف</h2>
              <p className="text-[10px] text-slate-400 font-light mt-0.5">سجل المبالغ المسددة للموردين والمصروفات والعهد النقدية والبنكية</p>
            </div>

            <div className="text-left">
              <span className="text-[11px] text-slate-400 block">إجمالي المنصرفات:</span>
              <strong className="text-lg font-mono font-bold text-rose-600">
                {paymentVouchersData.reduce((s, v) => s + v.amount, 0).toLocaleString('ar-SA')} {settings.currency}
              </strong>
              <span className="text-[10px] text-slate-400 block">عدد السندات: {paymentVouchersData.length}</span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right report-table border-collapse">
              <thead className="bg-slate-800 text-white font-semibold border-b">
                <tr>
                  <th className="w-20 min-w-20 text-center">رقم السند</th>
                  <th className="w-20 min-w-20 text-center">التاريخ</th>
                  <th>المستفيد / المورد</th>
                  <th>البيان والشرح</th>
                  <th className="w-20 min-w-20 text-center">طريقة الصرف</th>
                  <th className="w-24 min-w-24">الخزينة</th>
                  <th className="w-24 min-w-24 text-left">المبلغ المصروف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-slate-700">
                {paymentVouchersData.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-slate-400">لا توجد سندات صرف مطابقة</td>
                  </tr>
                ) : (
                  paymentVouchersData.map((v, idx) => (
                    <tr key={`${v.id || 'pay-v'}-${idx}`} className="hover:bg-slate-50">
                      <td className="font-mono font-bold text-rose-700 text-center">{displayVoucherNumber(v,rawVouchers)}</td>
                      <td className="font-mono text-slate-600 text-center">{v.date}</td>
                      <td className="font-semibold text-slate-900">{v.partyName}</td>
                      <td className="text-slate-600 max-w-[200px] truncate">{v.description}</td>
                      <td className="text-center">
                        <span className="bg-rose-50 text-rose-800 px-1.5 py-0.5 rounded text-[10.5px] font-medium">
                          {v.paymentMethod === 'cash' ? 'نقداً' : v.paymentMethod === 'bank_transfer' ? 'تحويل بنكي' : 'شيك'}
                        </span>
                      </td>
                      <td className="text-slate-600 font-medium">
                        {treasuries.find(t => t.accountCode === v.accountCode || t.accountCode === v.treasuryAccountCode)?.name || 'الخزينة'}
                      </td>
                      <td className="font-mono font-bold text-rose-700 text-left">
                        {v.amount.toLocaleString('ar-SA')} {settings.currency}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot className="bg-slate-100 font-bold border-t border-slate-300">
                <tr>
                  <td colSpan={6} className="text-slate-800">إجمالي المنصرفات:</td>
                  <td className="font-mono font-black text-rose-700 text-left">
                    {paymentVouchersData.reduce((s, v) => s + v.amount, 0).toLocaleString('ar-SA')} {settings.currency}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          {/* Signatures */}
          <ReportSignatures rightLabel="أمين الصندوق / الصارف" centerLabel="المستلم / المستفيد" leftLabel="المدير المالي والاعتماد" />
        </div>
      )}

      {/* ========================================================================= */}
      {/* 7. كشف حساب تفصيلي موظف */}
      {/* ========================================================================= */}
      {activeReport === 'employee_statement' && (
        <div {...reportLayout} className="report-a4-container bg-white p-4 sm:p-6 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3">
          {employeeStatementData.statement ? (
            <UnifiedEmployeeStatementDocument
              statement={employeeStatementData.statement}
              settings={settings}
              fromDate={fromDate}
              toDate={toDate}
              showItemDetails={showStatementItemDetails}
              showImageThumbnailsInStatement={showStatementImageThumbnails}
              setPreviewModalImage={setPreviewModalImage}
            />
          ) : (
            <div className="text-center text-slate-500 p-8">اختر موظفًا لعرض كشف حسابه التفصيلي.</div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* 8. كشف مسيرات الرواتب */}
      {/* ========================================================================= */}
      {activeReport === 'payroll_sheets' && (
        <div {...reportLayout} className="report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3">
          <PrintHeader
            title="كشف مسيرات الرواتب الشهرية"
            subtitle="ملخص الرواتب والبدلات والاستقطاعات المعتمدة"
            docDate={new Date().toISOString().split('T')[0]}
          />
          <div className="flex items-center justify-between border-b pb-2">
            <div>
              <span className="text-[10px] text-blue-700 font-bold bg-blue-50 px-2 py-0.5 rounded">شؤون الموظفين والرواتب</span>
              <h2 className="text-sm font-bold text-slate-900 mt-1">كشف مسيرات الرواتب الشهرية</h2>
              <p className="text-[10px] text-slate-400 font-light mt-0.5">ملخص المسيرات المعتمدة والمسودات ومبالغ الرواتب الإجمالية والصافية</p>
            </div>

            <div className="text-left">
              <span className="text-[11px] text-slate-400 block">إجمالي الرواتب المصروفة:</span>
              <strong className="text-lg font-mono font-bold text-blue-700">
                {payrollSheetsData.filter(s => s.status === 'approved').reduce((s, p) => s + p.totalNet, 0).toLocaleString('ar-SA')} {settings.currency}
              </strong>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right report-table border-collapse">
              <thead className="bg-slate-800 text-white font-semibold border-b">
                <tr>
                  <th className="text-center w-16 min-w-16">رقم المسير</th>
                  <th>شهر الاستحقاق</th>
                  <th className="text-center w-24 min-w-24">الحالة</th>
                  <th className="text-center w-20 min-w-20">عدد الموظفين</th>
                  <th className="text-left w-20 min-w-20">الأساسي</th>
                  <th className="text-left w-20 min-w-20">البدلات</th>
                  <th className="text-left w-20 min-w-20">الاستقطاعات</th>
                  <th className="text-left w-24 min-w-24">صافي الرواتب</th>
                  <th className="text-center w-20 min-w-20">تاريخ الاعتماد</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-slate-700">
                {payrollSheetsData.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-6 text-center text-slate-400">لا توجد مسيرات رواتب مسجلة</td>
                  </tr>
                ) : (
                  payrollSheetsData.map(sheet => {
                    const sheetItems = (sheet as any).items || (sheet as any).lines || [];
                    const employeesCount = sheetItems.length || sheet.employeesCount || 0;
                    return (
                      <tr key={sheet.id} className="hover:bg-slate-50">
                        <td className="font-mono font-bold text-blue-600 text-center">{sheet.sheetNumber}</td>
                        <td className="font-mono font-bold text-slate-900">{sheet.period || (sheet as any).periodMonth || sheet.title}</td>
                        <td className="text-center">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            sheet.status === 'approved' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-700 border border-amber-200'
                          }`}>
                            {sheet.status === 'approved' ? 'معتمد ومصروف' : 'مسودة قيد المراجعة'}
                          </span>
                        </td>
                        <td className="font-mono text-center">{employeesCount} موظف</td>
                        <td className="font-mono text-slate-700 text-left">{sheet.totalBasic.toLocaleString('ar-SA')}</td>
                        <td className="font-mono text-emerald-700 text-left">+{sheet.totalAllowances.toLocaleString('ar-SA')}</td>
                        <td className="font-mono text-rose-700 text-left">-{sheet.totalDeductions.toLocaleString('ar-SA')}</td>
                        <td className="font-mono font-bold text-slate-900 text-left">{sheet.totalNet.toLocaleString('ar-SA')} {settings.currency}</td>
                        <td className="font-mono text-slate-500 text-center">{sheet.disbursedAt || (sheet as any).approvedAt || sheet.createdAt || '-'}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {/* Signatures */}
          <ReportSignatures rightLabel="إعداد شؤون الموظفين" centerLabel="المراجعة المالية" leftLabel="المدير العام والاعتماد" />
        </div>
      )}

      {/* ========================================================================= */}
      {/* 9. كشف تفصيلي للصناديق */}
      {/* ========================================================================= */}
      {activeReport === 'treasuries_movement' && (
        <div {...reportLayout} className="report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3">
          <PrintHeader
            title="كشف حركات الصناديق والحسابات البنكية"
            subtitle="سجل التدفقات النقدية والمقبوضات والمنصرفات"
            docDate={new Date().toISOString().split('T')[0]}
          />
          <div className="flex flex-col md:flex-row md:items-center justify-between border-b pb-2 gap-2">
            <div>
              <span className="text-[10px] text-teal-700 font-bold bg-teal-50 px-2 py-0.5 rounded">إدارة السيولة والخزائن</span>
              <h2 className="text-sm font-bold text-slate-900 mt-1">كشف حركات الصناديق والحسابات البنكية</h2>
              <p className="text-[10px] text-slate-400 font-light mt-0.5">تفاصيل التدفقات النقدية الداخلة والخارجة وحركات العملات الفعلية وأسعار الصرف</p>
            </div>

            {/* Holdings breakdown by currency */}
            <div className="text-right sm:text-left space-y-1">
              <span className="text-[10px] text-slate-400 font-light block font-semibold">الموجودات الفعلية في الصناديق المختارة:</span>
              <div className="flex flex-wrap items-center gap-1.5 justify-end">
                {Object.entries(treasuriesMovementData.targetHoldings).map(([currCode, amt]) => {
                  const currObj = currencies.find(c => c.code === currCode);
                  const sym = currCode === 'ILS' ? '₪' : (currObj?.symbol || currCode);
                  const name = currObj?.name || currCode;
                  const num = Number(amt) || 0;
                  return (
                    <div key={currCode} className="bg-slate-50 border border-slate-200 px-2 py-0.5 rounded text-xs flex items-center gap-1">
                      <span className="text-slate-500 font-sans">{name}:</span>
                      <strong className="font-mono text-slate-900">{num.toLocaleString('ar-SA')} {sym}</strong>
                    </div>
                  );
                })}
              </div>
              <div className="text-[10px] text-slate-400">
                المعادل المحاسبي الإجمالي: <strong className="font-mono text-teal-700 font-bold">{treasuriesMovementData.targetTreasuries.reduce((s, t) => s + t.balance, 0).toLocaleString('ar-SA')} ₪</strong>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right report-table border-collapse">
              <thead className="bg-slate-800 text-white font-semibold border-b">
                <tr>
                  <th className="w-20 min-w-20 text-center">التاريخ</th>
                  <th className="w-24 min-w-24">الصندوق</th>
                  <th className="w-20 min-w-20 text-center">العملية</th>
                  <th className="w-16 min-w-16 text-center">المستند</th>
                  <th>الطرف / المستفيد</th>
                  <th className="w-20 min-w-20 text-left">المبلغ الفعلي</th>
                  <th className="w-16 min-w-16 text-center">الصرف</th>
                  <th className="w-20 min-w-20 text-left">وارد (₪)</th>
                  <th className="w-20 min-w-20 text-left">منصرف (₪)</th>
                  <th>البيان والشرح</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-slate-700">
                {treasuriesMovementData.rows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-6 text-center text-slate-400">لا توجد حركات مسجلة للصناديق خلال الفترة</td>
                  </tr>
                ) : (
                  treasuriesMovementData.rows.map((row, idx) => {
                    const currObj = currencies.find(c => c.code === row.actualCurrency);
                    const sym = row.actualCurrency === 'ILS' ? '₪' : (currObj?.symbol || row.actualCurrency);

                    return (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="font-mono text-slate-600 text-center whitespace-nowrap">{row.date}</td>
                        <td className="font-semibold text-slate-900">{row.treasuryName}</td>
                        <td className="text-center font-medium whitespace-nowrap">{row.type}</td>
                        <td className="font-mono text-blue-600 font-bold text-center whitespace-nowrap">{row.docNumber}</td>
                        <td className="text-slate-700">{row.partyName}</td>
                        <td className="font-mono font-bold text-slate-900 text-left whitespace-nowrap">
                          {row.actualAmount.toLocaleString('ar-SA')} {sym}
                        </td>
                        <td className="font-mono text-center text-slate-500 whitespace-nowrap">
                          {row.exchangeRate.toFixed(4)}
                        </td>
                        <td className="font-mono font-bold text-emerald-700 text-left whitespace-nowrap">
                          {row.inflow > 0 ? row.inflow.toLocaleString('ar-SA') : '-'}
                        </td>
                        <td className="font-mono font-bold text-rose-700 text-left whitespace-nowrap">
                          {row.outflow > 0 ? row.outflow.toLocaleString('ar-SA') : '-'}
                        </td>
                        <td className="text-slate-500 max-w-[150px] truncate">{row.notes}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              <tfoot className="bg-slate-100 font-bold border-t border-slate-300">
                <tr>
                  <td colSpan={7} className="text-slate-800">
                    <div className="space-y-1">
                      <span>إجمالي التدفقات المكافئة (شيكل):</span>
                      {/* Currency Movements Breakdown */}
                      <div className="flex flex-wrap gap-2 text-[10.5px] font-normal text-slate-600">
                        <span>صافي حركة العملات:</span>
                        {Object.entries(treasuriesMovementData.currencyMovements).map(([currCode, mov]) => {
                          const m = mov as { in: number; out: number };
                          const net = m.in - m.out;
                          const currObj = currencies.find(c => c.code === currCode);
                          const sym = currCode === 'ILS' ? '₪' : (currObj?.symbol || currCode);
                          return (
                            <span key={currCode} className={`font-mono font-bold px-1.5 py-0.5 rounded ${net >= 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                              {currCode}: {net >= 0 ? '+' : ''}{net.toLocaleString('ar-SA')} {sym}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  </td>
                  <td className="font-mono text-emerald-700 font-black text-left whitespace-nowrap">
                    +{treasuriesMovementData.totalInflow.toLocaleString('ar-SA')} ₪
                  </td>
                  <td className="font-mono text-rose-700 font-black text-left whitespace-nowrap">
                    -{treasuriesMovementData.totalOutflow.toLocaleString('ar-SA')} ₪
                  </td>
                  <td className="font-mono text-teal-700 font-black text-left whitespace-nowrap">
                    صافي: {treasuriesMovementData.netMovement.toLocaleString('ar-SA')} ₪
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          {/* Signatures */}
          <ReportSignatures rightLabel="مسؤول الصندوق" centerLabel="المراجع الداخلي" leftLabel="المدير المالي والاعتماد" />
        </div>
      )}

      {/* ========================================================================= */}
      {/* FINANCIAL STATEMENTS: Income Statement */}
      {/* ========================================================================= */}
      {(['purchases_report','inventory_report','expenses_report'] as const).includes(activeReport as any) && (
        <OperationalReportDocument layout={reportLayout} kind={activeReport as 'purchases_report'|'inventory_report'|'expenses_report'}
          fromDate={fromDate} toDate={toDate} filteredExpenseRows={activeReport==='expenses_report'?filteredExpenseRows:undefined} filterLabel={activeReport==='expenses_report'?[expenseCategory==='all'?'كل المصروفات':reportExpenseCategories.find(c=>c.id===expenseCategory)?.label,expenseQuery?'بحث: '+expenseQuery:''].filter(Boolean).join(' | '):undefined}/>
      )}
      {activeReport === 'income' && (
        <div {...reportLayout} className="report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3">
          <PrintHeader
            title="قائمة الدخل والأرباح والخسائر"
            subtitle={`للفترة المنتهية في ${new Date().toLocaleDateString('ar-SA')}`}
            docDate={new Date().toISOString().split('T')[0]}
          />

          <div className="space-y-3 text-xs">
            <div>
              <div className="font-bold text-xs text-slate-900 bg-slate-100 p-2 rounded mb-1 flex justify-between border border-slate-300">
                <span>أولاً: الإيرادات التشغيلية (Revenues)</span>
                <span className="font-mono text-blue-700 font-black">{totalRevenues.toLocaleString('ar-SA')} {settings.currency}</span>
              </div>
              <div className="space-y-1 px-2 text-xs">{renderFinancialRows(financialTotals.sales)}</div>
            </div>

            <div>
              <div className="font-bold text-xs text-slate-900 bg-slate-100 p-2 rounded mb-1 flex justify-between border border-slate-300">
                <span>ثانياً: تكلفة المبيعات والخامات (Cost of Goods Sold)</span>
                <span className="font-mono text-rose-600 font-black">({totalCogs.toLocaleString('ar-SA')}) {settings.currency}</span>
              </div>
              <div className="space-y-1 px-2 text-xs">{renderFinancialRows(financialTotals.cogs)}</div>
            </div>

            <div className="bg-emerald-50 border border-emerald-300 p-2 rounded flex justify-between text-xs font-bold text-emerald-900">
              <span>مجمل الربح (Gross Profit):</span>
              <span className="font-mono font-black">{grossProfit.toLocaleString('ar-SA')} {settings.currency}</span>
            </div>

            <div>
              <div className="font-bold text-xs text-slate-900 bg-slate-100 p-2 rounded mb-1 flex justify-between border border-slate-300">
                <span>ثالثاً: المصروفات التشغيلية والعمومية (Operating Expenses)</span>
                <span className="font-mono text-rose-600 font-black">({totalExpenses.toLocaleString('ar-SA')}) {settings.currency}</span>
              </div>
              <div className="space-y-1 px-2 text-xs">{renderFinancialRows(financialTotals.operating)}</div>
            </div>

            <div className="space-y-1 px-2 text-xs">
              <div className="font-bold border-b py-1">الإيرادات الأخرى وخصومات التسوية وفروق العملات</div>
              {renderFinancialRows(financialTotals.otherRevenue)}
              {renderFinancialRows(financialTotals.settlementDiscounts)}
              <div className="flex justify-between"><span>أرباح فروق العملة</span><span>{fxGains.toFixed(2)}</span></div>
              <div className="flex justify-between"><span>خسائر فروق العملة</span><span>{fxLosses.toFixed(2)}</span></div>
            </div>
            <div className="bg-slate-900 text-white p-2.5 rounded flex justify-between text-xs font-bold">
              <span>صافي الربح للفترة (Net Profit):</span>
              <span className="font-mono font-black text-emerald-400">{netProfit.toLocaleString('ar-SA')} {settings.currency}</span>
            </div>
          </div>
          {/* Signatures */}
          <ReportSignatures rightLabel="إعداد المحاسب القانوني" centerLabel="المراجع المالي" leftLabel="المدير العام والاعتماد" />
        </div>
      )}

      {/* ========================================================================= */}
      {/* FINANCIAL STATEMENTS: Balance Sheet */}
      {/* ========================================================================= */}
      {activeReport === 'balance_sheet' && (
        <div {...reportLayout} className="report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3">
          {roles.find(r=>r.id===currentUser.roleId)?.code==='SYS_ADMIN'&&<div className="print:hidden"><button type="button" className="border rounded p-2 text-xs font-bold text-blue-700" onClick={()=>void reconcilePartyOpenings().catch(e=>alert(String(e.message||e)))}>مطابقة وترحيل الأرصدة الافتتاحية للذمم</button></div>}
          <PrintHeader
            title="الميزانية العمومية والمركز المالي"
            subtitle={`كما في تاريخ ${new Date().toLocaleDateString('ar-SA')}`}
            docDate={new Date().toISOString().split('T')[0]}
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-900 bg-slate-100 p-1.5 rounded border border-slate-300">
                الجانب الأيمن: الأصول (Assets)
              </h4>
              <div className="space-y-1 text-xs">
                {renderFinancialRows(financialTotals.assetCurrent)}
                <div className="flex justify-between border-t font-bold"><span>إجمالي الأصول المتداولة</span><span>{totalCurrentAssets.toFixed(2)}</span></div>
                {renderFinancialRows(financialTotals.assetFixed)}
                <div className="flex justify-between border-t font-bold"><span>إجمالي الأصول الثابتة</span><span>{totalFixedAssets.toFixed(2)}</span></div>
                {financialTotals.otherAssets.length>0&&<><div className="font-bold border-t">أصول أخرى</div>{renderFinancialRows(financialTotals.otherAssets)}</>}
                <div className="flex justify-between bg-blue-50 border p-2 rounded font-bold"><span>إجمالي الأصول</span><span>{totalAssets.toFixed(2)} {settings.currency}</span></div>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-900 bg-slate-100 p-1.5 rounded border border-slate-300">
                الجانب الأيسر: الخصوم وحقوق الملكية
              </h4>
              <div className="space-y-1 text-xs">
                {renderFinancialRows(financialTotals.liabilities)}
                <div className="flex justify-between border-t font-bold"><span>إجمالي الالتزامات</span><span>{totalLiabilities.toFixed(2)}</span></div>
                {renderFinancialRows(financialTotals.equity)}
                <div className="flex justify-between"><span>صافي الربح أو الخسارة</span><span>{netProfit.toFixed(2)}</span></div>
                <div className="flex justify-between border-t font-bold"><span>إجمالي حقوق الملكية</span><span>{totalEquity.toFixed(2)}</span></div>
                <div className="flex justify-between bg-blue-50 border p-2 rounded font-bold"><span>إجمالي الخصوم وحقوق الملكية</span><span>{(totalLiabilities+totalEquity).toFixed(2)} {settings.currency}</span></div>
                <div className={'flex justify-between font-bold '+(Math.abs(financialTotals.balanceDifference)>.005?'text-rose-700':'text-emerald-700')}><span>فرق الميزانية</span><span>{financialTotals.balanceDifference.toFixed(2)}</span></div>
              </div>
            </div>
          </div>
          {/* Signatures */}
          <ReportSignatures rightLabel="إعداد المحاسب القانوني" centerLabel="المراجع المالي" leftLabel="مجلس الإدارة والاعتماد" />
        </div>
      )}

      {/* ========================================================================= */}
      {/* FINANCIAL STATEMENTS: VAT Return */}
      {/* ========================================================================= */}
      {activeReport === 'vat' && (
        <div {...reportLayout} className="report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3">
          <PrintHeader
            title="إقرار ضريبة القيمة المضافة المعتمد"
            subtitle={`الرقم الضريبي: ${settings.taxNumber || '-'}`}
            docDate={new Date().toISOString().split('T')[0]}
          />

          <div className="space-y-3 text-xs">
            <div>
              <div className="font-bold text-xs text-slate-900 bg-slate-100 p-2 rounded mb-1 flex justify-between border border-slate-300">
                <span>1. المبيعات وضريبة المخرجات:</span>
                <span className="font-mono text-blue-700 font-black">{totalOutputVat.toLocaleString('ar-SA')} {settings.currency}</span>
              </div>
              <div className="space-y-1 px-2 text-xs">
                <div className="flex justify-between">
                  <span>المبيعات الخاضعة للنسبة الأساسية ({settings.vatRate || 0}%):</span>
                  <span className="font-mono font-semibold">{totalSalesTaxable.toLocaleString('ar-SA')} {settings.currency}</span>
                </div>
                <div className="flex justify-between">
                  <span>ضريبة المخرجات المستحقة:</span>
                  <span className="font-mono font-semibold text-blue-600">{totalOutputVat.toLocaleString('ar-SA')} {settings.currency}</span>
                </div>
              </div>
            </div>

            <div>
              <div className="font-bold text-xs text-slate-900 bg-slate-100 p-2 rounded mb-1 flex justify-between border border-slate-300">
                <span>2. المشتريات وضريبة المدخلات:</span>
                <span className="font-mono text-emerald-700 font-black">{totalInputVat.toLocaleString('ar-SA')} {settings.currency}</span>
              </div>
              <div className="space-y-1 px-2 text-xs">
                <div className="flex justify-between">
                  <span>المشتريات الخاضعة للنسبة الأساسية:</span>
                  <span className="font-mono font-semibold">{totalPurchasesTaxable.toLocaleString('ar-SA')} {settings.currency}</span>
                </div>
                <div className="flex justify-between">
                  <span>ضريبة المدخلات القابلة للخصم:</span>
                  <span className="font-mono font-semibold text-emerald-600">{totalInputVat.toLocaleString('ar-SA')} {settings.currency}</span>
                </div>
              </div>
            </div>

            <div className="bg-slate-900 text-white p-2.5 rounded flex justify-between text-xs font-bold">
              <span>صافي الضريبة المستحقة للسداد:</span>
              <span className="font-mono font-black text-amber-400">{netVatPayable.toLocaleString('ar-SA')} {settings.currency}</span>
            </div>
          </div>
          {/* Signatures */}
          <ReportSignatures rightLabel="إعداد مسؤول الضرائب" centerLabel="المراجع القانوني" leftLabel="المفوض بالتوقيع والاعتماد" />
        </div>
      )}

          </PreviewRenderer>
        </div>
      </div>

      {/* Image Preview Lightbox Modal */}
      {previewModalImage && (
        <div
          className="fixed inset-0 z-[150] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150 print:hidden"
          onClick={() => setPreviewModalImage(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full overflow-hidden border border-slate-300 animate-in zoom-in-95 duration-150"
            onClick={e => e.stopPropagation()}
          >
            <div className="p-3.5 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-purple-400" />
                <span className="font-bold text-sm truncate">{previewModalImage.name}</span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewModalImage(null)}
                className="p-1 rounded-lg hover:bg-white/20 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 bg-slate-950 flex items-center justify-center max-h-[75vh] overflow-hidden">
              <img
                src={previewModalImage.url}
                alt={previewModalImage.name}
                className="max-h-[70vh] max-w-full object-contain rounded-lg shadow-lg"
              />
            </div>
            <div className="p-3 bg-slate-100 border-t border-slate-200 flex items-center justify-between text-xs">
              <span className="text-slate-600 font-medium">صورة مصغرة لبند الفاتورة في كشف الحساب</span>
              <button
                type="button"
                onClick={() => setPreviewModalImage(null)}
                className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-lg cursor-pointer transition-colors"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
