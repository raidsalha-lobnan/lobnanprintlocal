import {marginVars} from '../utils/printMargins';
import {resolveReportPaperOrientation,type ReportOrientationChoice} from '../utils/reportPrintAppearance';
import {saveReportPdf,requirePdfRoot,printReportSurface} from '../utils/reportPdfEngine';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import {accountStatementPdfFilename} from '../utils/accountStatementPdf';
import {waitForStatementPrintPhotos} from '../utils/statementPrintReadiness';
import {printStatementWithNativeBrowser} from '../utils/nativeStatementPrint';

import { DateInput } from '../components/common/DateInput';
import { useAccounting } from '../context/AccountingContext';
import {
  generateAccountStatement,
  generateEmployeeStatement,
  exportStatementToCSV,
  exportEmployeeStatementToCSV,
  StatementRow,
  EmployeeStatementRow
} from '../utils/statementGenerator';
import { formatNumber } from '../utils/numberFormat';
import { hasVisibleInvoiceDimensions, displayDimension } from '../utils/invoiceDimensions';
import { tafqeet } from '../utils/tafqeet';
import {
  X,
  Printer,
  Download,
  Calendar,
  Filter,
  Users,
  Building,
  UserCheck,
  Phone,
  CreditCard,
  Receipt,
  FileText,
  BadgeDollarSign,
  Briefcase,
  ChevronDown,
  Info,
  Image as ImageIcon,
  Eye
} from 'lucide-react';
import { OfficialStamp } from './common/OfficialStamp';
import { Party, Employee } from '../types';
import { PrintHeader } from './common/PrintHeader';
import { UnifiedPartyStatementDocument } from './UnifiedPartyStatementDocument';
import { ReportsLivePreview } from './ReportsLivePreview';
import { ReportsPreviewFirstStatement } from './ReportsPreviewFirstStatement';
import { UnifiedEmployeeStatementDocument } from './UnifiedEmployeeStatementDocument';
import { formatDateDisplay } from '../utils/dateUtils';
import { AutocompleteCombobox, ComboboxOption } from './common/AutocompleteCombobox';
import {initialStatementPartyKind, matchesStatementPartyKind, type StatementPartyKind} from '../utils/statementPartySelection';
import { Search } from 'lucide-react';

const LegacyStatementPreview:React.FC<{toolbarId?:string;orientation?:'portrait'|'landscape';reportKey:string;children:React.ReactNode;onReady?:(key:string,root:HTMLElement)=>void;onFailure?:(key:string,reason:string)=>void}> = ({toolbarId,reportKey,children}) => <ReportsLivePreview toolbarId={toolbarId} reportKey={reportKey}>{children}</ReportsLivePreview>;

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

export const AccountStatementModal: React.FC = () => {
  const {
    selectedPartyForStatement,
    setSelectedPartyForStatement,
    selectedEmployeeForStatement,
    setSelectedEmployeeForStatement,
    parties,
    employees,
    invoices,
    purchases,
    purchaseReturns,
    salesReturns,
    vouchers,
    treasuries,
    printOrders,
    journalEntries,
    employeeAdvances,
    employeeDeductions,
    employeeIncentives,
    payrollSheets,
    debtClearings,
    settings
  } = useAccounting();

  // Mode: 'party' or 'employee'
  const [statementMode, setStatementMode] = useState<'party' | 'employee'>('party');
  const [partyKind, setPartyKind] = useState<StatementPartyKind>(() => initialStatementPartyKind(selectedPartyForStatement));
  const [selectedPartyId, setSelectedPartyId] = useState<string>('');
  const [selectedEmpId, setSelectedEmpId] = useState<string>('');

  // Synchronize initial selection when modal opens
  useEffect(() => {
    if (selectedEmployeeForStatement) {
      setStatementMode('employee');
      setSelectedEmpId(selectedEmployeeForStatement.id);
    } else if (selectedPartyForStatement) {
      setStatementMode('party');
      setSelectedPartyId(selectedPartyForStatement.id);
      // Dual-role accounts retain the explicitly selected customer/supplier tab.
      if (selectedPartyForStatement.type !== 'both') {
        setPartyKind(initialStatementPartyKind(selectedPartyForStatement));
      }
    }
  }, [selectedPartyForStatement, selectedEmployeeForStatement]);

  // Each new statement opens with today's date in both editable numeric date fields.
  const todayForStatement = () => {
    const now = new Date();
    return [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'),
      String(now.getDate()).padStart(2,'0')].join('-');
  };
  const [fromDate, setFromDate] = useState<string>(todayForStatement);
  const [toDate, setToDate] = useState<string>(todayForStatement);
  const [filterType, setFilterType] = useState<'all' | 'debit' | 'credit'>('all');
  const [showItemDetails, setShowItemDetails] = useState<boolean>(true);
  const [showImageThumbnailsInStatement, setShowImageThumbnailsInStatement] = useState<boolean>(false);
  const [previewModalImage, setPreviewModalImage] = useState<{ url: string; name: string } | null>(null);


  // Active party or employee
  const currentParty = useMemo(() => {
    // Never reuse the previous tab's entity as a statement subject.
    const selected = selectedPartyId
      ? (parties.find(p => p.id === selectedPartyId) ||
        (selectedPartyForStatement?.id === selectedPartyId ? selectedPartyForStatement : null))
      : null;
    return selected && matchesStatementPartyKind(selected, partyKind) ? selected : null;
  }, [selectedPartyId, selectedPartyForStatement, parties, partyKind]);

  const parentParty = useMemo(() => {
    if (currentParty && currentParty.parentCustomerId) {
      return parties.find(p => p.id === currentParty.parentCustomerId) || null;
    }
    return null;
  }, [currentParty, parties]);

  const clientDisplayName = useMemo(() => {
    if (!currentParty) return '';
    if (currentParty.isSubCustomer && parentParty) {
      return `${parentParty.name} / ${currentParty.name}`;
    }
    if (currentParty.parentCustomerName) {
      return `${currentParty.parentCustomerName} / ${currentParty.name}`;
    }
    return currentParty.name;
  }, [currentParty, parentParty]);

  const currentEmployee = useMemo(() => {
    if (selectedEmpId) {
      return employees.find(e => e.id === selectedEmpId) || null;
    }
    return selectedEmployeeForStatement;
  }, [selectedEmpId, selectedEmployeeForStatement, employees]);

  // Each statement tab receives only the parties eligible for its financial role.
  const partyOptions: ComboboxOption[] = useMemo(() => {
    return parties.filter(p => matchesStatementPartyKind(p, partyKind)).map(p => {
      const badge = p.isSubCustomer
        ? (partyKind === 'customer' ? 'زبون فرعي' : 'مورد فرعي')
        : (partyKind === 'customer' ? 'عميل' : 'مورد');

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
  }, [parties, partyKind, settings.currency]);

  // خيارات القائمة المنسدلة للبحث والمطابقة للموظفين
  const employeeOptions: ComboboxOption[] = useMemo(() => {
    return employees.map(e => ({
      id: e.id,
      name: e.name,
      code: e.code,
      subText: `${e.jobTitle || e.position || 'موظف'}${e.phone ? ' | ' + e.phone : ''}`,
      badge: 'موظف',
      extraSearchCorpus: `${e.name} ${e.code || ''} ${e.phone || ''} ${e.jobTitle || ''}`,
      raw: e
    }));
  }, [employees]);

  // Generate Party Statement
  const partyStatement = useMemo(() => {
    if (statementMode !== 'party' || !currentParty) return null;
    return generateAccountStatement({
      party: currentParty,
      fromDate: fromDate || undefined,
      toDate: toDate || undefined,
      invoices,
      purchases,
      purchaseReturns,
      salesReturns,
      vouchers,
      treasuries,
      printOrders,
      journalEntries,
      debtClearings
    });
  }, [statementMode, currentParty, fromDate, toDate, invoices, purchases, purchaseReturns, salesReturns, vouchers, treasuries, printOrders, journalEntries, debtClearings]);

  // Generate Employee Statement
  const employeeStatement = useMemo(() => {
    if (statementMode !== 'employee' || !currentEmployee) return null;
    return generateEmployeeStatement({
      employee: currentEmployee,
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
  }, [statementMode, currentEmployee, fromDate, toDate, vouchers, employeeAdvances, employeeDeductions, employeeIncentives, invoices, purchases, purchaseReturns, payrollSheets, journalEntries, debtClearings]);

  // Hooks must run in the same order whether the modal is open or closed.
  // An early return before these hooks caused React error #310 when reopened.
  const [serverPdfDownloading,setServerPdfDownloading]=useState(false);
  const pdfInFlight=useRef(false);
  const [previewReadyKey,setPreviewReadyKey]=useState('');
  const [legacyPreviewKey,setLegacyPreviewKey]=useState('');
  const previewRoot=useRef<{key:string;root:HTMLElement}|null>(null);
  const [printChoice,setPrintChoice]=useState<ReportOrientationChoice>('default');
  const statementKey=statementMode==='employee'?'employee_statement':partyKind==='customer'?'customer_statement':'supplier_statement';
  const orientation=printChoice==='default'?resolveReportPaperOrientation(settings,statementKey):printChoice;
  useEffect(()=>setPrintChoice('default'),[statementKey,selectedPartyForStatement?.id,selectedEmployeeForStatement?.id]);
  const reportPreviewKey=useMemo(()=>JSON.stringify([statementMode,partyKind,currentParty?.id,currentEmployee?.id,fromDate,toDate,filterType,showItemDetails,showImageThumbnailsInStatement,orientation,settings.printMargins,settings.reportHeaderHeightMm,settings.reportHeaderGapMm,settings.headerImageUrl,settings.signatureUrl,settings.stampUrl]),
    [statementMode,partyKind,currentParty?.id,currentEmployee?.id,fromDate,toDate,filterType,showItemDetails,showImageThumbnailsInStatement,orientation,settings.printMargins,settings.reportHeaderHeightMm,settings.reportHeaderGapMm,settings.headerImageUrl,settings.signatureUrl,settings.stampUrl]);
  const isOpen = Boolean(selectedPartyForStatement || selectedEmployeeForStatement);
  // Reset the default period on each fresh opening, not while the user edits it.
  useEffect(() => {
    if (!isOpen) return;
    const today = todayForStatement();
    setFromDate(today);
    setToDate(today);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleClose = () => {
    setSelectedPartyForStatement(null);
    setSelectedEmployeeForStatement(null);
    setSelectedPartyId('');
    setSelectedEmpId('');
  };

  const previewForOutput=():HTMLElement=>{
    const snapshot=previewRoot.current;
    if(legacyPreviewKey===reportPreviewKey)return requirePdfRoot('.print-area .report-a4-container',document);
    if(!snapshot||snapshot.key!==reportPreviewKey||!snapshot.root.isConnected)throw Error('STATEMENT_PREVIEW_NOT_READY');
    return snapshot.root;
  };

  const onPreviewReady=(key:string,root:HTMLElement)=>{previewRoot.current={key,root};setPreviewReadyKey(key);};
  const onPreviewFailure=(key:string,reason:string)=>{
    if(previewRoot.current?.key===key)previewRoot.current=null;
    setPreviewReadyKey('');
    if(/^(?:STATEMENT_PRINT_|REPORT_GENERIC_)/.test(reason))setLegacyPreviewKey(key);
  };
  const StatementPreviewRenderer = legacyPreviewKey===reportPreviewKey ? LegacyStatementPreview : ReportsPreviewFirstStatement;
  const previewReady=previewReadyKey===reportPreviewKey&&!!previewRoot.current?.root.isConnected;

  const handlePrint = () => {
    void (async()=>{
      const ready=await waitForStatementPrintPhotos();
      if(!ready&&!window.confirm('لم تكتمل بعض الصور الأصلية. هل تريد الطباعة بالصور المتاحة؟'))return;
      await printReportSurface(previewForOutput());
    })().catch(error=>alert('تعذّرت الطباعة: '+(error instanceof Error?error.message:String(error))));
  };

  const handleSavePdf = async () => {
    if(pdfInFlight.current) return;
    if(statementMode==='party'&&!partyStatement) return;
    if(statementMode==='employee'&&!employeeStatement) return;
    const primaryName = statementMode==='employee'
      ? (currentEmployee?.name||'موظف')
      : (parentParty?.name||currentParty?.parentCustomerName||currentParty?.name||'عميل');
    const secondaryName = statementMode==='party' &&
      (parentParty||currentParty?.parentCustomerName)
      ? currentParty?.name : undefined;
    const filename=accountStatementPdfFilename({
      primaryName,secondaryName,fromDate,toDate,
      kind:statementMode==='employee'?'employee':'party',showItemDetails,showImages:showImageThumbnailsInStatement
    });
    pdfInFlight.current=true;
    setServerPdfDownloading(true);
    try{
      const ready=await waitForStatementPrintPhotos();
      if(!ready&&!window.confirm('لم تكتمل بعض الصور الأصلية. هل تريد الحفظ بالصور المتاحة؟'))return;
      const root=previewForOutput();
      await saveReportPdf(root,{filename,paper:'a4',numberPages:true});
    }catch(error){
      console.error('Original print PDF export failed',error);
      alert('تعذّر إنشاء PDF. لم تتغير البيانات المحاسبية. '+(error instanceof Error?error.message:''));
    }finally{
      pdfInFlight.current=false;
      setServerPdfDownloading(false);
    }
  };

  const handleExportCSV = () => {
    if (statementMode === 'party' && partyStatement) {
      exportStatementToCSV(partyStatement, settings.currency || '₪');
    } else if (statementMode === 'employee' && employeeStatement) {
      exportEmployeeStatementToCSV(employeeStatement, settings.currency || '₪');
    }
  };

  const setDatePreset = (preset: 'all' | 'today' | 'this_month' | 'last_month' | 'this_year') => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const todayStr = now.toISOString().split('T')[0];

    if (preset === 'all') {
      setFromDate('');
      setToDate('');
    } else if (preset === 'today') {
      setFromDate(todayStr);
      setToDate(todayStr);
    } else if (preset === 'this_month') {
      const firstDay = new Date(y, m, 1).toISOString().split('T')[0];
      const lastDay = new Date(y, m + 1, 0).toISOString().split('T')[0];
      setFromDate(firstDay);
      setToDate(lastDay);
    } else if (preset === 'last_month') {
      const firstDay = new Date(y, m - 1, 1).toISOString().split('T')[0];
      const lastDay = new Date(y, m, 0).toISOString().split('T')[0];
      setFromDate(firstDay);
      setToDate(lastDay);
    } else if (preset === 'this_year') {
      const firstDay = `${y}-01-01`;
      const lastDay = `${y}-12-31`;
      setFromDate(firstDay);
      setToDate(lastDay);
    }
  };

  // Filtered rows for party
  const displayedPartyRows = partyStatement ? partyStatement.rows.filter(r => {
    if (filterType === 'debit') return r.debit > 0;
    if (filterType === 'credit') return r.credit > 0;
    return true;
  }) : [];

  // Filtered rows for employee
  const displayedEmployeeRows = employeeStatement ? employeeStatement.rows.filter(r => {
    if (filterType === 'debit') return (r.advance > 0 || r.deduction > 0 || r.disbursement > 0);
    if (filterType === 'credit') return r.entitlement > 0;
    return true;
  }) : [];

  // A dual-role party follows the selected tab, not a fixed customer priority.
  const isCustomer = Boolean(currentParty) && partyKind === 'customer';
  const isSupplier = Boolean(currentParty) && partyKind === 'supplier';
  const selectPartyKind = (kind: StatementPartyKind) => {
    if (statementMode === 'party' && partyKind === kind) return;
    setStatementMode('party');
    setPartyKind(kind);
    setSelectedPartyId(''); // Require an explicit entity in the newly chosen list.
  };

  const empTafqeet = employeeStatement ? tafqeet(employeeStatement.closingBalance, 'شيكل', 'أغورة') : '';

  return (
    <div className="statement-fit-overlay fixed inset-0 z-[100] bg-slate-900/75 flex items-center justify-center p-1 overflow-hidden print:p-0 print:bg-white print:static print:overflow-visible print-area" dir="rtl">
      <div role="dialog" aria-modal="true" aria-label="كشف الحساب" data-native-field-editing className="statement-fit-dialog statement-side-layout bg-white rounded-lg w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col print:max-h-none print:max-w-none print:border-none print:shadow-none print:w-full print:rounded-none">
        
        <aside className="statement-controls-sidebar print:hidden" aria-label="إعدادات كشف الحساب">
        {/* Top Control Bar (Hidden in Print) */}
        <div className="statement-fit-header bg-slate-900 text-white flex flex-wrap items-center justify-between print:hidden border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <FileText className="w-4 h-4 text-blue-300 shrink-0" />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm sm:text-base font-bold text-white">
                  {statementMode === 'employee'
                    ? `كشف مالي تفصيلي للموظف: ${currentEmployee?.name || 'اختر موظف'}`
                    : `كشف حساب مالي تفصيلي: ${currentParty?.name || 'اختر حساب'}`}
                </h2>
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                  statementMode === 'employee' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' :
                  isCustomer ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30' :
                  'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                }`}>
                  {statementMode === 'employee' ? 'موظف' : isCustomer ? 'عميل' : 'مورد خامات'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleExportCSV}
              className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold px-3 py-1.5 rounded-lg border border-slate-700 transition-colors cursor-pointer"
              title="تصدير كشف الحساب إلى إكسل CSV"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              <span>تصدير CSV</span>
            </button>

            <select aria-label="الاتجاه لهذه الطباعة" value={printChoice} className="rounded bg-white p-1 text-slate-900"
              onChange={e=>setPrintChoice(e.target.value as ReportOrientationChoice)}>
              <option value="default">الاتجاه الافتراضي</option>
              <option value="portrait">طولي A4</option><option value="landscape">عرضي A4</option>
            </select>
            <button
              type="button"
              onClick={() => {void handleSavePdf();}}
              disabled={serverPdfDownloading || (!partyStatement && !employeeStatement) || (!previewReady&&legacyPreviewKey!==reportPreviewKey)}
              className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:cursor-wait disabled:opacity-60 text-white text-xs font-bold px-3.5 py-1.5 rounded-lg shadow-sm transition-colors cursor-pointer"
              title="حفظ PDF مطابق للمستند المطبوع"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{serverPdfDownloading?'جاري إنشاء PDF...':'حفظ PDF مباشر'}</span>
            </button>

            <button
              onClick={handlePrint}
              className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-3.5 py-1.5 rounded-lg shadow-sm transition-colors cursor-pointer"
              title="طباعة رسمية A4 مع ترويسة المنشأة"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة A4</span>
            </button>

            <button
              onClick={handleClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              title="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Entity Switcher & Date Filters (Hidden in Print) */}
        <div className="statement-fit-filters bg-slate-50 border-b border-slate-200 text-xs print:hidden">
          
          {/* Separate customer, supplier, and employee directories. */}
          <div className="statement-filter-row flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-700">نوع الكشف:</span>
              <div className="flex rounded-lg bg-slate-200/80 p-0.5 border border-slate-300">
                <button
                  type="button"
                  onClick={() => selectPartyKind('customer')}
                  aria-pressed={statementMode === 'party' && partyKind === 'customer'}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-bold transition-all cursor-pointer ${
                    statementMode === 'party' && partyKind === 'customer'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>عميل</span>
                </button>
                <button
                  type="button"
                  onClick={() => selectPartyKind('supplier')}
                  aria-pressed={statementMode === 'party' && partyKind === 'supplier'}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-bold transition-all cursor-pointer ${
                    statementMode === 'party' && partyKind === 'supplier'
                      ? 'bg-white text-purple-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Building className="w-3.5 h-3.5" />
                  <span>مورد</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStatementMode('employee');
                    if (!selectedEmpId && employees.length > 0) setSelectedEmpId(employees[0].id);
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-bold transition-all cursor-pointer ${
                    statementMode === 'employee'
                      ? 'bg-white text-amber-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>موظف</span>
                </button>
              </div>
            </div>

            {/* Quick Entity Selector with Top Bar Toggles & Counts */}
            <div className="statement-entity-controls flex items-center gap-2 flex-wrap flex-1">
              <div className="flex items-center gap-1.5 font-bold text-slate-700 whitespace-nowrap text-xs">
                <div className={`p-1.5 rounded-lg ${statementMode === 'party' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-700'}`}>
                  {statementMode === 'party' ? <Users className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                </div>
                <span>{statementMode === 'party' ? (partyKind === 'customer' ? 'العميل:' : 'المورد:') : 'الموظف:'}</span>
              </div>
              <div className="statement-entity-picker">
                {statementMode === 'party' ? (
                  <AutocompleteCombobox
                    key={partyKind}
                    items={partyOptions}
                    selectedId={currentParty?.id || ''}
                    value={currentParty?.name || ''}
                    onSelect={(opt) => {
                      if (opt.raw && matchesStatementPartyKind(opt.raw, partyKind)) {
                        setSelectedPartyId(opt.raw.id);
                        setSelectedEmployeeForStatement(null);
                        setSelectedPartyForStatement(opt.raw);
                      } else if (!opt.id) {
                        setSelectedPartyId('');
                      }
                    }}
                    allowQuickAdd={false}
                    entityType={partyKind}
                    placeholder={partyKind === 'customer' ? 'ابحث عن عميل بالاسم أو الكود...' : 'ابحث عن مورد بالاسم أو الكود...'}
                    className="w-full text-xs"
                    inputClassName="py-1 px-2.5 text-xs font-bold bg-white"
                  />
                ) : (
                  <AutocompleteCombobox
                    items={employeeOptions}
                    selectedId={currentEmployee?.id || ''}
                    value={currentEmployee?.name || ''}
                    onSelect={(opt) => {
                      if (opt.raw) {
                        setSelectedEmpId(opt.raw.id);
                        setSelectedPartyForStatement(null);
                        setSelectedEmployeeForStatement(opt.raw);
                      }
                    }}
                    entityType="employee"
                    placeholder="ابحث واكتب اسم الموظف..."
                    className="w-full text-xs"
                    inputClassName="py-1 px-2.5 text-xs font-bold bg-white"
                  />
                )}
              </div>

              {statementMode === 'party' && (
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="h-6 w-px bg-slate-300 self-center hidden sm:block mx-1"></div>
                  
                  <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer font-bold select-none font-semibold">
                    <input
                      type="checkbox"
                      checked={showItemDetails}
                      onChange={e => setShowItemDetails(e.target.checked)}
                      className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500"
                    />
                    <span>تفاصيل البنود</span>
                  </label>

                  <button
                    type="button"
                    aria-pressed={showImageThumbnailsInStatement}
                    onClick={() => setShowImageThumbnailsInStatement(prev => !prev)}
                    className={`px-2 py-0.5 rounded text-xs font-bold cursor-pointer transition-all flex items-center gap-1 border select-none ${
                      showImageThumbnailsInStatement
                        ? 'bg-purple-600 text-white border-purple-700 hover:bg-purple-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                    title={showImageThumbnailsInStatement ? 'إخفاء مصغرات صور الأصناف من الكشف' : 'إظهار مصغرات صور الأصناف تحت جدول الفاتورة'}
                  >
                    <ImageIcon className={`w-3.5 h-3.5 ${showImageThumbnailsInStatement ? 'text-amber-300' : 'text-purple-600'}`} />
                    <span>{showImageThumbnailsInStatement ? 'إخفاء صور الأصناف' : 'إظهار صور الأصناف'}</span>
                  </button>

                  <div className="text-[10px] text-slate-500 font-bold bg-slate-100 border border-slate-200 rounded px-2 py-0.5">
                    عدد الحركات: <strong className="font-mono text-slate-900">{displayedPartyRows.length}</strong>
                  </div>
                </div>
              )}

              {statementMode === 'employee' && (
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="h-6 w-px bg-slate-300 self-center hidden sm:block mx-1"></div>
                  
                  <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer font-bold select-none font-semibold">
                    <input
                      type="checkbox"
                      checked={showItemDetails}
                      onChange={e => setShowItemDetails(e.target.checked)}
                      className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500"
                    />
                    <span>التفاصيل</span>
                  </label>
                  <button type="button" aria-pressed={showImageThumbnailsInStatement}
                    onClick={() => setShowImageThumbnailsInStatement(prev => !prev)}
                    className={`px-2 py-0.5 rounded text-xs font-bold cursor-pointer flex items-center gap-1 border ${
                      showImageThumbnailsInStatement
                        ? 'bg-purple-600 text-white border-purple-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                    title={showImageThumbnailsInStatement ? 'إخفاء صور بنود فواتير الموظف' : 'إظهار صور بنود فواتير الموظف'}>
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>{showImageThumbnailsInStatement ? 'إخفاء صور الأصناف' : 'إظهار صور الأصناف'}</span>
                  </button>

                  <div className="text-[10px] text-slate-500 font-bold bg-slate-100 border border-slate-200 rounded px-2 py-0.5">
                    عدد الحركات: <strong className="font-mono text-slate-900">{displayedEmployeeRows.length}</strong>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Date Filter & Options Bar */}
          <div className="statement-filter-row flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-600 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <span>الفترة:</span>
              </span>

              <DateInput
                value={fromDate}
                allowEmpty
                onChange={e => setFromDate(e.target.value)}
                className="bg-white border border-slate-300 rounded-md px-2 py-1 text-xs text-slate-700 font-mono focus:ring-1 focus:ring-blue-500"
                title="من تاريخ"
              />
              <span className="text-slate-400 font-bold">إلى</span>
              <DateInput allowEmpty value={toDate} onChange={e => setToDate(e.target.value)}
                className="bg-white border border-slate-300 rounded-md px-2 py-1 text-xs text-slate-700 font-mono focus:ring-1 focus:ring-blue-500"
                title="إلى تاريخ"
              />

              <div className="flex items-center bg-slate-200/80 p-0.5 rounded-md gap-0.5 mr-1">
                <button
                  onClick={() => setDatePreset('all')}
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                    !fromDate && !toDate ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  الكل
                </button>
                <button
                  onClick={() => setDatePreset('today')}
                  className="px-2 py-0.5 rounded text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  اليوم
                </button>
                <button
                  onClick={() => setDatePreset('this_month')}
                  className="px-2 py-0.5 rounded text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  هذا الشهر
                </button>
                <button
                  onClick={() => setDatePreset('last_month')}
                  className="px-2 py-0.5 rounded text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  الشهر الماضي
                </button>
                <button
                  onClick={() => setDatePreset('this_year')}
                  className="px-2 py-0.5 rounded text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  هذا العام
                </button>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1">
                <span className="font-semibold text-slate-600 flex items-center gap-1">
                  <Filter className="w-3.5 h-3.5 text-slate-400" />
                  <span>تصفية:</span>
                </span>
                <select
                  value={filterType}
                  onChange={e => setFilterType(e.target.value as any)}
                  className="bg-white border border-slate-300 rounded-md px-2 py-1 text-xs text-slate-700 focus:ring-1 focus:ring-blue-500"
                >
                  <option value="all">كل الحركات</option>
                  <option value="debit">{statementMode === 'employee' ? 'سلف ومنصرفات (مدين -)' : 'الحركات المدينة فقط (مدين / سحوبات)'}</option>
                  <option value="credit">{statementMode === 'employee' ? 'رواتب واستحقاقات (دائن +)' : 'الحركات الدائنة فقط (دائن / مقبوضات)'}</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        <div id="statement-pager-toolbar" className="statement-pager-toolbar reports-pager-toolbar print:hidden" aria-label="التحكم بصفحات كشف الحساب"/>
        </aside>
        {/* The shared physical HTML document is the only normal output source. */}
        <div className="statement-preview-viewport">
          {legacyPreviewKey===reportPreviewKey&&<p role="status" className="print:hidden text-[10px] text-amber-800 px-2 py-1 bg-amber-50">هذا الكشف يحتوي على تفاصيل لا يمكن احتواؤها في صفحة واحدة؛ فُعّلت المعاينة الاحتياطية لتجنب قص البنود.</p>}
          <StatementPreviewRenderer toolbarId="statement-pager-toolbar" orientation={orientation} reportKey={reportPreviewKey} onReady={onPreviewReady} onFailure={onPreviewFailure}>
          <div data-report-orientation={orientation} data-print-margins={'reports'}
            style={marginVars(settings.printMargins) as React.CSSProperties} className="space-y-4 print:p-0 print:overflow-visible report-a4-container">
          
          {/* ========================================================= */}
          {/* SECTION 1: PARTY FINANCIAL STATEMENT (CUSTOMER / SUPPLIER)*/}
          {/* ========================================================= */}
          {statementMode === 'party' && !partyStatement && (
            <div className="p-8 text-center text-slate-600 font-semibold">
              {partyKind === 'customer' ? 'اختر عميلاً من قائمة العملاء لعرض كشفه.' : 'اختر مورداً من قائمة الموردين لعرض كشفه.'}
            </div>
          )}
          {statementMode === 'party' && partyStatement && (
            <UnifiedPartyStatementDocument
              partyStatement={partyStatement}
              isCustomer={isCustomer}
              settings={settings}
              clientDisplayName={clientDisplayName}
              fromDate={fromDate}
              toDate={toDate}
              showItemDetails={showItemDetails}
              showImageThumbnailsInStatement={showImageThumbnailsInStatement}
              filterType={filterType}
              setPreviewModalImage={setPreviewModalImage}
            />
          )}

          {/* ========================================================= */}
          {/* SECTION 2: EMPLOYEE FINANCIAL STATEMENT                   */}
          {/* ========================================================= */}
          {statementMode === 'employee' && employeeStatement && (
            <UnifiedEmployeeStatementDocument
              statement={employeeStatement}
              settings={settings}
              fromDate={fromDate}
              toDate={toDate}
              filterType={filterType}
              showItemDetails={showItemDetails}
              showImageThumbnailsInStatement={showImageThumbnailsInStatement}
              setPreviewModalImage={setPreviewModalImage}
            />
          )}

          {/* Footer Official Notice */}
          <div className="text-center text-[10px] text-slate-400 pt-3 border-t border-slate-100">
            تم استخراج كشف الحساب المالي آلياً عبر نظام إدارة الحسابات والمطابع - يرجى مراجعة الإدارة المالية في حال وجود أي استفسار أو تدقيق.
          </div>
        </div>

          </StatementPreviewRenderer>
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
    </div>
  );
};
