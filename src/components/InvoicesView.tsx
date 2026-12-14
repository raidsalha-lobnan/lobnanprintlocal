import {displayDocumentNumber, matchesDocumentNumber, displayDocumentReference} from '../utils/documentNumberDisplay';
import React, { useState } from 'react';
import { useAccounting } from '../context/AccountingContext';
import type {SyncCommand, StoredRecord} from '../sync-next/types';
import { Invoice } from '../types';
import {
  FileText,
  Search,
  Printer,
  Calendar,
  CreditCard,
  Banknote,
  Building2,
  GitBranch,
  History,
  Trash2,
  ShieldAlert,
  Edit3,
  Wallet,
  X
} from 'lucide-react';
import { InvoiceStatusHistoryModal } from './pos/InvoiceStatusHistoryModal';
import { DraftInvoicesQueueModal } from './pos/DraftInvoicesQueueModal';
import { DeletedInvoicesModal } from './pos/DeletedInvoicesModal';
import { InvoiceAuditLogModal } from './pos/InvoiceAuditLogModal';
import {InvoiceRevisionReviewModal} from './InvoiceRevisionReviewModal';
import {
  getInvoiceWorkflowStatusMeta,
  getInvoicePaymentStatusMeta,
  computeInvoicePaymentStatus,
  getInvoiceTreasuryDisplay
} from '../utils/invoiceStatusUtils';
import { formatDateDisplay } from '../utils/dateUtils';
import { formatInvoiceCustomerDisplay } from '../utils/partyUtils';
import { printDetailedSalesInvoiceRegister } from '../utils/printDetailedSalesInvoiceRegister';
import { approvedCatalogCategories } from '../utils/approvedCatalogOptions';
import { salesReportPeriod } from '../utils/salesReportPeriod';
import { salesReportCustomerName } from '../utils/salesReportCustomer';
import { separateInvoiceConfirmation, separateQuotationConfirmation } from '../utils/invoiceConfirmation';

type InvoiceDateFilterMode = 'all' | 'single' | 'range';
const DEFAULT_INVOICES_PAGE_SIZE = 12;
const COMPACT_INVOICE_ROW_HEIGHT = 30;

// Filter by the invoice's currently approved document date, not creation,
// import or audit timestamps. Historical DD/MM/YYYY invoices are supported.
const toInvoiceDateKey = (raw: string | null | undefined): string => {
  if (!raw) return '';
  const datePart = String(raw).trim().split('T')[0].replace(/[.]/g, '/');
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(datePart);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  const legacy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(datePart);
  if (legacy) return `${legacy[3]}-${legacy[2].padStart(2, '0')}-${legacy[1].padStart(2, '0')}`;
  return '';
};

const currentLocalDate = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

export const InvoicesView: React.FC<{ mode?: 'sales' | 'quotations' }> = ({mode='sales'}) => {
  const isQuote = mode === 'quotations';
  const {
    invoices,
    deletedInvoices,
    treasuries,
    inventory,
    parties,
    setSelectedInvoiceForPrint,
    setSelectedInvoiceForLifecycle,
    settings,
    setActiveTab,
    setEditingPosInvoiceId,
    openConflictModal,
    unifiedRepository, currentUser, hasPermission,
    deleteInvoice
  } = useAccounting();

  const [revisions, setRevisions] = useState<{cmd: SyncCommand; server?: StoredRecord}[]>([]);
  const [selectedRevisionId,setSelectedRevisionId]=useState<string|null>(null);
  const lastRevisionStatusesRef=React.useRef<Map<string,string>|null>(null);
  // Read the actual durable outbox, not the official-invoice React projection:
  // rejected/offline operations disappear from ordinary rows by design, but
  // the operator must ALWAYS see their local existence after a refresh.
  const [localInvoiceQueue, setLocalInvoiceQueue] = useState<SyncCommand[]>([]);
  React.useEffect(() => {
    if (!unifiedRepository || !currentUser?.id) {
      lastRevisionStatusesRef.current=null;
      setRevisions([]);
      setLocalInvoiceQueue([]);
      return;
    }
    const db = unifiedRepository.getLocalDb();
    let generation = 0;
    const reload = async () => {
      const sequence = ++generation;
      const operations=(await db.pending()).filter(cmd =>
        cmd.actorId===currentUser.id && cmd.changes.some(change=>change.entity==='invoices'));
      const review=operations.filter(cmd=>
        cmd.invoiceRevision || (cmd.atomicInvoiceId && cmd.status !== 'pending'));
      const rows = await Promise.all(review.map(async cmd => ({
        cmd, server: cmd.invoiceRevision && cmd.status === 'conflict'
          ? await db.confirmedInvoice(cmd.changes[0].id) : undefined
      })));
      if (sequence === generation) {
        const currentStatuses=new Map(review.map(item=>[item.id,item.status]));
        const previousStatuses=lastRevisionStatusesRef.current;
        // Pop up only on an actual new rejection transition, not every
        // refresh of an already-rejected invoice or each app startup.
        const justRejected=previousStatuses&&review.find(item=>
          item.invoiceRevision&&item.status==='rejected'&&
          previousStatuses.has(item.id)&&previousStatuses.get(item.id)!=='rejected');
        lastRevisionStatusesRef.current=currentStatuses;
        setLocalInvoiceQueue(operations);
        setRevisions(rows);
        if(justRejected)setSelectedRevisionId(justRejected.id);
      }
    };
    const refresh = () => { void reload().catch(console.error); };
    const stop = db.subscribe(refresh);
    refresh();
    return () => { ++generation; lastRevisionStatusesRef.current=null; stop(); };
  }, [unifiedRepository, currentUser?.id]);
  const resolveRevision = async (cmd: SyncCommand, version: number, useLocal: boolean) => {
    if (!unifiedRepository || !window.confirm(useLocal
      ? 'إرسال التعديل المحلي بعد مقارنة جميع حقوله بالنسخة المعتمدة؟'
      : 'الاحتفاظ بالنسخة المعتمدة وأرشفة التعديل المحلي؟')) return;
    try {
      await unifiedRepository.getLocalDb().resolveReviewedRevision(cmd.id, version, useLocal);
      unifiedRepository.requestSync();
    } catch (error) { window.alert(String(error)); }
  };
  const [searchQuery, setSearchQuery] = useState('');
  const [invoicePage, setInvoicePage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_INVOICES_PAGE_SIZE);
  const tableViewportRef = React.useRef<HTMLDivElement | null>(null);
  // The register is a fixed-height panel: choose how many 30px rows fit.
  // ResizeObserver also handles additional sync warnings and a wrapped toolbar.
  React.useLayoutEffect(() => {
    const viewport = tableViewportRef.current;
    if (!viewport) return;
    const measure = () => {
      const height = viewport.clientHeight;
      if (height <= 0) return;
      const headerHeight = viewport.querySelector('thead')?.getBoundingClientRect().height || 30;
      const next = Math.max(1, Math.floor((height - headerHeight - 3) / COMPACT_INVOICE_ROW_HEIGHT));
      setPageSize(previous => previous === next ? previous : next);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(viewport);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, []);
  const [filterType, setFilterType] = useState<string>('all');
  const [dateFilterMode, setDateFilterMode] = useState<InvoiceDateFilterMode>('all');
  const [singleDate, setSingleDate] = useState<string>(currentLocalDate);
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [selectedInvoiceForStatus, setSelectedInvoiceForStatus] = useState<Invoice | null>(null);
  const [isDraftQueueOpen, setIsDraftQueueOpen] = useState<boolean>(false);
  const [isDeletedInvoicesOpen, setIsDeletedInvoicesOpen] = useState<boolean>(false);
  const [isAuditLogOpen, setIsAuditLogOpen] = useState<boolean>(false);

  // Never count a locally queued TEMP document as an officially numbered sale.
  // It remains visible below in a separate, non-printable recovery section.
  const {confirmed: confirmedInvoices, awaitingConfirmation} = React.useMemo(
    ()=>isQuote ? separateQuotationConfirmation(invoices) : separateInvoiceConfirmation(invoices),[invoices,isQuote]);
  const scopedDeleted = (deletedInvoices || []).filter(inv => (inv.workflowStatus === 'quotation') === isQuote);
  const belongsToRegister = (cmd: SyncCommand) => {
    const change = cmd.changes.find(entry => entry.entity === 'invoices');
    if (!change) return false;
    const status = change.value?.workflowStatus ?? invoices.find(inv=>inv.id===change.id)?.workflowStatus;
    return (status === 'quotation') === isQuote;
  };
  const scopedQueue = localInvoiceQueue.filter(belongsToRegister);
  const selectedRevision=revisions.find(({cmd})=>
    cmd.id===selectedRevisionId&&cmd.actorId===currentUser?.id&&belongsToRegister(cmd));
  const localPendingInvoices=scopedQueue.filter(cmd=>cmd.status==='pending'&&!cmd.invoiceRevision).length;
  const localBlockedInvoices=scopedQueue.filter(cmd=>cmd.status!=='pending').length;
  const filteredInvoices = React.useMemo(() => confirmedInvoices
    .filter(inv => {
      const matchType = filterType === 'all' || inv.type === filterType;
      const invoiceDate = toInvoiceDateKey(inv.date);
      const matchDate = dateFilterMode === 'all' ||
        (dateFilterMode === 'single' && invoiceDate === singleDate) ||
        (dateFilterMode === 'range' && !!invoiceDate &&
          (!dateFrom || invoiceDate >= dateFrom) &&
          (!dateTo || invoiceDate <= dateTo));
      const q = searchQuery.trim().toLowerCase();
      const matchSearch =
        !q ||
        matchesDocumentNumber(inv.invoiceNumber,q) ||
        inv.customerName.toLowerCase().includes(q) ||
        (inv.subCustomerName && inv.subCustomerName.toLowerCase().includes(q)) ||
        formatInvoiceCustomerDisplay(inv, parties).toLowerCase().includes(q);
      return matchType && matchSearch && matchDate;
    })
    .sort((a, b) => {
      // Sort strictly by invoice number descending: highest / latest number is at top of table
      const numA = parseInt((a.invoiceNumber || '').replace(/\D/g, ''), 10) || 0;
      const numB = parseInt((b.invoiceNumber || '').replace(/\D/g, ''), 10) || 0;
      if (numA !== numB) return numB - numA;
      const strCmp = (b.invoiceNumber || '').localeCompare(a.invoiceNumber || '', undefined, { numeric: true });
      if (strCmp !== 0) return strCmp;
      const createdCmp = (b.createdAt || '').localeCompare(a.createdAt || '');
      if (createdCmp !== 0) return createdCmp;
      return (b.date || '').localeCompare(a.date || '');
    }), [confirmedInvoices,filterType,dateFilterMode,singleDate,dateFrom,dateTo,searchQuery,parties]);

  const totalInvoiced = React.useMemo(
    () => filteredInvoices.reduce((acc, inv) => acc + inv.totalAmount, 0),
    [filteredInvoices]
  );
  // Keep every filter, total and exported report scoped to ALL matching invoices;
  // only the expensive DOM table is paged. Never drop an accounting record.
  React.useEffect(() => setInvoicePage(1), [
    searchQuery,filterType,dateFilterMode,singleDate,dateFrom,dateTo
  ]);
  const invoicePageCount = Math.max(1,Math.ceil(filteredInvoices.length / pageSize));
  const displayedInvoicePage = Math.min(invoicePage,invoicePageCount);
  const visibleInvoices = React.useMemo(() => filteredInvoices.slice(
    (displayedInvoicePage-1)*pageSize,
    displayedInvoicePage*pageSize
  ),[filteredInvoices,displayedInvoicePage,pageSize]);



  const handlePrintDetailedInvoices = () => {
    const periodLabel = salesReportPeriod(filteredInvoices, {
      mode: dateFilterMode, singleDate, dateFrom, dateTo,
    });
    const invoiceTypeLabel = filterType === 'pos' ? 'فواتير نقاط البيع' :
      filterType === 'print_order' ? 'فواتير أوامر الطباعة' : 'كافة أنواع الفواتير';
    const categoryNames = new Map(
      approvedCatalogCategories(settings.categories || []).map(category => [category.id, category.name])
    );
    const categoryByItem = new Map(inventory.map(item => [item.id, item.category]));
    printDetailedSalesInvoiceRegister(filteredInvoices, {
      companyName: settings.businessName || settings.name || 'المنشأة',
      settings,
      periodLabel,
      invoiceTypeLabel: isQuote ? 'عروض الأسعار' : invoiceTypeLabel,
      quotationRegister: isQuote,
      searchLabel: searchQuery.trim(),
      customerName: invoice => salesReportCustomerName(invoice, parties),
      categoryName: invoice => {
        const ids = [...new Set((invoice.items || []).map(item =>
          categoryByItem.get(item.itemId) || item.category
        ).filter((value): value is string => Boolean(value)))];
        return ids.map(id => categoryNames.get(id) || id).join('، ');
      },
      treasuries,
    });
  };


  return (
    <div className="flex h-full min-h-0 w-full flex-col gap-1.5 overflow-hidden" data-testid={isQuote ? "quotations-fixed-screen" : "sales-invoices-fixed-screen"}>
      {/* One compact, responsive sales register command bar. */}
      <section
        className="flex shrink-0 flex-nowrap items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 shadow-xs"
        dir="rtl"
        aria-label={isQuote ? "سجل عروض الأسعار وأدواته" : "سجل فواتير المبيعات وأدواته"}
      >
        <button type="button" data-testid="invoice-register-switch" onClick={()=>setActiveTab(isQuote ? "invoices" : "quotations")} title={isQuote ? "العودة لسجل فواتير المبيعات" : "فتح سجل عروض الأسعار المستقل"} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap h-8 rounded-md border border-teal-700 bg-teal-700 px-2 text-xs font-bold text-white hover:bg-teal-800 print:hidden">
          <FileText className="h-3.5 w-3.5 shrink-0" />
          {isQuote ? "فواتير المبيعات" : "عروض الأسعار"}
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overflow-y-hidden whitespace-nowrap">
        <div className="flex shrink-0 items-center gap-2 border-l border-slate-200 pl-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700">
            <FileText className="h-4 w-4" />
          </span>
          <h2 className="whitespace-nowrap text-sm font-bold text-slate-900">
            {isQuote ? 'سجل عروض الأسعار' : 'سجل فواتير المبيعات'}
          </h2>
        </div>

        <div className="relative min-w-[175px] max-w-[280px] flex-[1_1_190px]">
          <Search className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            aria-label={isQuote ? "بحث في عروض الأسعار" : "بحث في فواتير المبيعات"}
            placeholder={isQuote ? "رقم العرض أو اسم العميل..." : "رقم الفاتورة أو اسم العميل..."}
            value={searchQuery}
            onChange={event => setSearchQuery(event.target.value)}
            className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pr-9 pl-2 text-xs text-slate-800 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <select
          value={filterType}
          onChange={event => setFilterType(event.target.value)}
          aria-label="تصفية فواتير المبيعات حسب النوع"
          className="h-9 min-w-[125px] rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs font-medium text-slate-700"
        >
          <option value="all">{isQuote ? "كل أنواع العروض" : "كل أنواع الفواتير"}</option>
          <option value="pos">نقطة بيع</option>
          <option value="print_order">أوامر طباعة</option>
        </select>

        <div className="flex shrink-0 items-center gap-1.5" aria-label="تصفية الفواتير حسب التاريخ">
          <Calendar className="h-4 w-4 text-indigo-500" />
          <select
            id="sales-invoices-date-mode"
            value={dateFilterMode}
            onChange={event => setDateFilterMode(event.target.value as InvoiceDateFilterMode)}
            aria-label="فترة الفواتير"
            className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-700"
          >
            <option value="all">جميع التواريخ</option>
            <option value="single">تاريخ محدد</option>
            <option value="range">فترة زمنية</option>
          </select>
          {dateFilterMode === 'single' && (
            <input
              type="date"
              aria-label="تاريخ الفواتير المطلوب"
              value={singleDate}
              onChange={event => setSingleDate(event.target.value)}
              dir="ltr"
              className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-1.5 text-xs text-slate-800"
            />
          )}
          {dateFilterMode === 'range' && (
            <>
              <input
                type="date"
                aria-label="من تاريخ"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={event => setDateFrom(event.target.value)}
                dir="ltr"
                className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-1.5 text-xs text-slate-800"
              />
              <input
                type="date"
                aria-label="إلى تاريخ"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={event => setDateTo(event.target.value)}
                dir="ltr"
                className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-1.5 text-xs text-slate-800"
              />
            </>
          )}
          {dateFilterMode !== 'all' && (
            <button
              type="button"
              onClick={() => { setDateFilterMode('all'); setDateFrom(''); setDateTo(''); }}
              title="إلغاء تصفية التاريخ"
              aria-label="إلغاء تصفية التاريخ"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
          <button
            type="button"
            onClick={handlePrintDetailedInvoices}
            disabled={filteredInvoices.length === 0}
            title="طباعة كشف تفصيلي بالفواتير المعروضة طبقًا للتصفية"
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-indigo-700 px-2.5 text-xs font-bold text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            <Printer className="h-4 w-4" />
            طباعة الكشف
          </button>

          <button
            type="button"
            onClick={() => setIsDeletedInvoicesOpen(true)}
            title="عرض سلة فواتير المبيعات المحذوفة واسترجاعها"
            className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-lg border border-amber-200 bg-amber-50 px-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
            المحذوفة
            {scopedDeleted.length > 0 && (
              <span className="rounded-full bg-amber-200 px-1.5 text-[10px] font-bold">{scopedDeleted.length}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setIsAuditLogOpen(true)}
            title="سجل تدقيق عمليات حذف الفواتير"
            className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            سجل الحذف
          </button>

        </div>

        <div className="flex shrink-0 items-center gap-2 border-r border-slate-200 pr-2 text-[11px]">
          <span className="whitespace-nowrap font-bold tabular-nums text-slate-900" title="إجمالي مبالغ جميع الفواتير المطابقة للبحث والتصفية">
            {totalInvoiced.toLocaleString('ar-SA')} {settings.currency}
          </span>
        </div>
        </div>
        <nav className="flex shrink-0 items-center gap-1 border-r border-slate-200 pr-2 text-xs print:hidden"
          dir="rtl" aria-label="التنقل بين صفحات فواتير المبيعات" data-testid="sales-invoices-pagination">
          <span className="whitespace-nowrap rounded bg-slate-50 px-2 py-1 font-bold tabular-nums text-slate-700"
            title="إجمالي عدد فواتير المبيعات المعتمدة في قاعدة البيانات" data-testid="sales-invoices-total-count">
            {isQuote ? <>إجمالي العروض: {confirmedInvoices.length}</> : <>إجمالي الفواتير: {confirmedInvoices.length}</>}
          </span>
          {(localPendingInvoices>0||localBlockedInvoices>0)&&
            <button type="button" onClick={openConflictModal}
              data-testid="sales-invoices-local-queue"
              title="عمليات محفوظة في قاعدة الجهاز ولم تؤكدها PostgreSQL؛ لا تعِد إدخالها، افتح للمراجعة"
              className="whitespace-nowrap rounded border border-amber-300 bg-amber-50 px-2 py-1 font-bold tabular-nums text-amber-900 hover:bg-amber-100">
              محلي غير معتمد: {localPendingInvoices}
              {localBlockedInvoices>0?' • مراجعة: '+localBlockedInvoices:''}
            </button>}
          <button type="button" onClick={()=>setInvoicePage(1)}
            disabled={displayedInvoicePage<=1} title="الصفحة الأولى"
            className="rounded border border-slate-300 bg-white px-1.5 py-1 font-bold whitespace-nowrap disabled:opacity-40">الأولى</button>
          <button type="button" onClick={()=>setInvoicePage(p=>Math.max(1,p-1))}
            disabled={displayedInvoicePage<=1} title="الصفحة السابقة"
            className="rounded border border-slate-300 bg-white px-1.5 py-1 font-bold whitespace-nowrap disabled:opacity-40">السابق</button>
          <span className="min-w-[54px] text-center font-bold tabular-nums text-indigo-800" role="status"
            aria-label="رقم الصفحة الحالية من إجمالي الصفحات">{displayedInvoicePage} / {invoicePageCount}</span>
          <button type="button" onClick={()=>setInvoicePage(p=>Math.min(invoicePageCount,p+1))}
            disabled={displayedInvoicePage>=invoicePageCount} title="الصفحة التالية"
            className="rounded border border-slate-300 bg-white px-1.5 py-1 font-bold whitespace-nowrap disabled:opacity-40">التالي</button>
          <button type="button" onClick={()=>setInvoicePage(invoicePageCount)}
            disabled={displayedInvoicePage>=invoicePageCount} title="الصفحة الأخيرة"
            className="rounded border border-slate-300 bg-white px-1.5 py-1 font-bold whitespace-nowrap disabled:opacity-40">الأخيرة</button>
        </nav>
      </section>

      {/* Keep compact notices; complete error and audit open in a large dialog. */}
      <div className="max-h-24 shrink-0 space-y-1 overflow-y-auto empty:hidden" data-testid="sales-invoice-revision-notices">
        {revisions.filter(({cmd})=>cmd.actorId===currentUser?.id&&belongsToRegister(cmd)).map(({cmd})=>{
          const change=cmd.changes.find(entry=>entry.entity==='invoices');
          if(!change)return null;
          return <div key={cmd.id} dir="rtl"
            className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm print:hidden"
            data-testid="sales-invoice-revision-notice">
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-800"/>
            <strong className="shrink-0 text-amber-950">
              {cmd.invoiceRevision?(isQuote?'تعديل عرض سعر':'تعديل فاتورة'):
                isQuote?'عرض سعر جديد':'فاتورة جديدة'}{' '}
              {String(change.value?.invoiceNumber||change.id)}
            </strong>
            <span className="shrink-0 text-amber-900">
              {cmd.status==='pending'?'بانتظار المزامنة':'يحتاج مراجعة'}
            </span>
            {cmd.error&&<span className="min-w-0 flex-1 truncate text-xs text-amber-950"
              title="اضغط عرض التفاصيل لقراءة رسالة الخادم كاملة">
              {String(cmd.error)}
            </span>}
            <button type="button" onClick={()=>setSelectedRevisionId(cmd.id)}
              data-testid="open-invoice-revision-review"
              aria-label={'عرض تفاصيل المزامنة كاملة للفاتورة '+String(change.value?.invoiceNumber||change.id)}
              className="shrink-0 rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500">
              عرض التفاصيل في نافذة منبثقة
            </button>
          </div>;
        })}
      </div>
      {/* Locally durable sales are not official PostgreSQL invoices yet.
          Keep them accessible for recovery, but NEVER in official totals or prints. */}
      {awaitingConfirmation.length > 0 && (
        <section
          data-testid="sales-awaiting-postgres-confirmation"
          dir="rtl"
          className="rounded-xl border border-amber-300 bg-amber-50/70 px-3 py-2.5 space-y-2 print:hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0" />
              <strong className="text-xs text-amber-950">
                {awaitingConfirmation.length} {isQuote ? "عرض سعر" : "فاتورة"} محفوظة محليًا ولم تتسلم رقمًا رسميًا بعد
              </strong>
            </div>
            <button
              type="button"
              onClick={openConflictModal}
              className="text-xs font-semibold text-amber-900 underline underline-offset-2 hover:text-amber-700"
            >
              متابعة حالة المزامنة
            </button>
          </div>
          <p className="text-xs text-amber-900">
            يحاول البرنامج مزامنتها تلقائيًا. هذه المستندات غير مدرجة في الإجمالي أو الكشف الرسمي؛ لا تُعد إدخالها ولا تحذف بيانات المتصفح.
          </p>
          <div className="flex flex-wrap gap-2">
            {awaitingConfirmation.map(invoice => (
              <div
                key={invoice.id}
                title={invoice.invoiceNumber}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-amber-200 bg-white px-2 py-1.5 text-xs"
              >
                <span className="font-semibold text-amber-900">بانتظار اعتماد PostgreSQL</span>
                <span className="font-mono text-slate-500" dir="ltr">
                  {displayDocumentNumber(invoice.invoiceNumber).length > 28 ? displayDocumentNumber(invoice.invoiceNumber).slice(0, 24) + '…' : displayDocumentNumber(invoice.invoiceNumber)}
                </span>
                <span className="text-slate-700">{formatInvoiceCustomerDisplay(invoice, parties)}</span>
                <span className="font-semibold tabular-nums">{invoice.totalAmount.toLocaleString('ar-SA')} {invoice.currencySymbol || settings.currency}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Only this table fills the remaining screen height. The footer never scrolls away. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xs" data-testid="sales-invoices-table-panel">
        <div ref={tableViewportRef} className="min-h-0 flex-1 overflow-x-auto overflow-y-hidden">
          <table className={`w-full text-right text-xs ${filteredInvoices.length >= pageSize ? 'h-full' : ''}`}>
            <thead className="sticky top-0 z-10 bg-slate-50 text-slate-700 font-bold border-b border-slate-200">
              <tr className="whitespace-nowrap">
                <th className="py-1 px-3">{isQuote ? "رقم العرض" : "رقم الفاتورة"}</th>
                <th className="py-1 px-3">التاريخ</th>
                <th className="py-1 px-3 min-w-[220px] max-w-[340px]">العميل</th>
                <th className="py-1 px-3">النوع</th>
                {!isQuote && <><th className="py-1 px-3">طريقة الدفع</th>
                <th className="py-1 px-2 text-center">الصندوق / الخزينة</th></>}
                <th className="py-1 px-2 text-center w-28 min-w-[105px] max-w-[110px]">قبل الضريبة</th>
                <th className="py-1 px-2 text-center w-28 min-w-[105px] max-w-[110px]">الضريبة ({settings.vatRate}%)</th>
                <th className="py-1 px-2 text-center w-28 min-w-[105px] max-w-[110px]">الإجمالي</th>
                <th className="py-1 px-3">الحالة</th>
                <th className="py-1 px-2 text-center shrink-0">الإجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredInvoices.length === 0 && (
                <tr>
                  <td colSpan={isQuote ? 9 : 11} className="py-10 px-4 text-center text-sm text-slate-500">
                    {isQuote ? "لا توجد عروض أسعار تطابق البحث." : "لا توجد فواتير تطابق التاريخ أو خيارات البحث المحددة."}
                  </td>
                </tr>
              )}
              {visibleInvoices.map((inv, idx) => (
                <tr key={`${inv.id || 'inv'}-${idx}`} className="h-[30px] hover:bg-slate-50/80 whitespace-nowrap transition-colors">
                  <td className="py-0.5 px-3 whitespace-nowrap align-middle">
                    <button
                      onClick={() => {
                        setEditingPosInvoiceId(inv.id);
                        setActiveTab('pos');
                      }}
                      className="font-mono font-bold text-indigo-600 hover:text-indigo-800 hover:underline flex items-center gap-1 cursor-pointer"
                      title="فتح لتعديل الفاتورة المباشر في شاشة الكاشير"
                    >
                      {displayDocumentNumber(inv.invoiceNumber)}
                    </button>
                  </td>
                  <td className="py-0.5 px-3 text-slate-500 whitespace-nowrap font-mono text-[11px] align-middle">{formatDateDisplay(inv.date)}</td>
                  <td className="py-0.5 px-3 font-bold text-slate-900 whitespace-nowrap min-w-[220px] max-w-[340px] truncate align-middle" title={formatInvoiceCustomerDisplay(inv, parties)}>
                    {formatInvoiceCustomerDisplay(inv, parties)}
                  </td>
                  <td className="py-0.5 px-3 whitespace-nowrap align-middle">
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-md font-medium inline-block ${
                        inv.type === 'pos' ? 'bg-sky-50 text-sky-700 border border-sky-200' : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                      }`}
                    >
                      {inv.type === 'pos' ? 'نقطة بيع' : 'أمر مطبعة'}
                    </span>
                  </td>
                  {!isQuote && <><td className="py-0.5 px-3 whitespace-nowrap align-middle">
                    <span className="text-[11px] bg-slate-100 text-slate-700 px-2 py-0.5 rounded inline-flex items-center gap-1 w-max">
                      {inv.paymentMethod === 'cash' ? (
                        <>
                          <Banknote className="w-3 h-3 text-emerald-600" />
                          <span>نقدي</span>
                        </>
                      ) : inv.paymentMethod === 'card' ? (
                        <>
                          <CreditCard className="w-3 h-3 text-blue-600" />
                          <span>شبكة</span>
                        </>
                      ) : (
                        <>
                          <Building2 className="w-3 h-3 text-amber-600" />
                          <span>آجل</span>
                        </>
                      )}
                    </span>
                  </td>
                  <td className="py-0.5 px-2 text-center whitespace-nowrap align-middle">
                    {(() => {
                      const tInfo = getInvoiceTreasuryDisplay(inv, treasuries);
                      return (
                        <span
                          className={`text-[11px] border px-2 py-0.5 rounded-md font-semibold inline-flex items-center gap-1 shadow-2xs max-w-[210px] truncate ${tInfo.badgeClass}`}
                          title={tInfo.label}
                        >
                          {tInfo.iconType === 'cash' && <Banknote className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                          {tInfo.iconType === 'bank' && <CreditCard className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                          {tInfo.iconType === 'wallet' && <Wallet className="w-3.5 h-3.5 text-cyan-600 shrink-0" />}
                          {tInfo.iconType === 'credit' && <span className="text-slate-400 font-bold px-0.5">—</span>}
                          <span className="truncate">{tInfo.label}</span>
                        </span>
                      );
                    })()}
                  </td></>}
                  <td className="py-0.5 px-2 text-center font-mono font-semibold text-slate-600 whitespace-nowrap align-middle w-28 min-w-[105px] max-w-[110px]">
                    {((inv.subtotal || 0) - (inv.discountTotal || 0)).toLocaleString('ar-SA')} {inv.currencySymbol || settings.currency}
                  </td>
                  <td className="py-0.5 px-2 text-center font-mono text-slate-500 whitespace-nowrap align-middle w-28 min-w-[105px] max-w-[110px]">
                    {(inv.taxAmount || 0).toLocaleString('ar-SA')} {inv.currencySymbol || settings.currency}
                  </td>
                  <td className="py-0.5 px-2 text-center font-mono font-bold text-slate-900 text-xs whitespace-nowrap align-middle w-28 min-w-[105px] max-w-[110px]">
                    {(inv.totalAmount || 0).toLocaleString('ar-SA')} {inv.currencySymbol || settings.currency}
                  </td>
                  <td className="py-0.5 px-3 whitespace-nowrap align-middle">
                    {(() => {
                      const wfMeta = getInvoiceWorkflowStatusMeta(inv.workflowStatus);
                      const computedPayStatus = computeInvoicePaymentStatus({
                        paymentMethod: inv.paymentMethod,
                        totalAmount: inv.totalAmount,
                        paidAmount: inv.paidAmount,
                        remainingAmount: inv.remainingAmount,
                        cashPaidAmount: inv.cashPaidAmount,
                        bankPaidAmount: inv.bankPaidAmount,
                        explicitPaymentStatus: inv.paymentStatus
                      });
                      const payMeta = getInvoicePaymentStatusMeta(computedPayStatus);
                      return (
                        <div className="flex items-center gap-1.5 whitespace-nowrap">
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded font-bold border ${wfMeta.badgeBg} ${wfMeta.badgeText} ${wfMeta.badgeBorder} inline-flex items-center gap-1`}
                            title={wfMeta.description}
                          >
                            <span>{wfMeta.label}</span>
                          </span>

                          {!isQuote && <span
                            className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold ${payMeta.bgColor} ${payMeta.color} ${payMeta.borderColor} inline-flex items-center`}
                            title={payMeta.description}
                          >
                            {payMeta.label}
                          </span>}
                        </div>
                      );
                    })()}
                  </td>
                  <td className="py-0.5 px-2 text-center whitespace-nowrap align-middle shrink-0">
                    <div className="flex items-center justify-center gap-1 whitespace-nowrap">
                      <button
                        onClick={() => {
                          setEditingPosInvoiceId(inv.id);
                          setActiveTab('pos');
                        }}
                        className="flex items-center gap-0.5 px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded text-[10.5px] font-semibold cursor-pointer transition-colors border border-amber-200"
                        title="تعديل الفاتورة في شاشة الكاشير والمبيعات"
                      >
                        <Edit3 className="w-3 h-3 text-amber-600" />
                        <span>تعديل</span>
                      </button>
                      <button
                        onClick={() => setSelectedInvoiceForStatus(inv)}
                        className="flex items-center gap-0.5 px-1.5 py-0.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded text-[10.5px] font-semibold cursor-pointer transition-colors border border-blue-200"
                        title={`سجل توثيق حالات الفاتورة (${inv.statusHistory?.length || 1})`}
                      >
                        <History className="w-3 h-3 text-blue-600" />
                        <span>سجل الحالة</span>
                      </button>
                      {!isQuote && <button
                        onClick={() => setSelectedInvoiceForLifecycle(inv)}
                        className="flex items-center gap-0.5 px-1.5 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded text-[10.5px] font-semibold cursor-pointer transition-colors border border-emerald-200"
                        title="عرض مسار الحركة الآلية للعملية (7 مراحل)"
                      >
                        <GitBranch className="w-3 h-3 text-emerald-600" />
                        <span>مسار الحركة</span>
                      </button>}
                      <button
                        onClick={() => setSelectedInvoiceForPrint(inv)}
                        className="flex items-center gap-0.5 px-1.5 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded text-[10.5px] font-semibold cursor-pointer transition-colors border border-indigo-200"
                        title={isQuote ? "طباعة عرض السعر" : "طباعة الفاتورة"}
                      >
                        <Printer className="w-3 h-3 text-indigo-600" />
                        <span>طباعة</span>
                      </button>
                      {hasPermission('soft_delete') && <button
                        onClick={() => { void deleteInvoice(inv.id); }}
                        className="flex items-center gap-0.5 px-1.5 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded text-[10.5px] font-semibold cursor-pointer transition-colors border border-rose-200"
                        title="حذف الفاتورة بعد الاعتماد المحاسبي"
                      >
                        <Trash2 className="w-3 h-3 text-rose-600" />
                        <span>حذف</span>
                      </button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

      </div>

      {/* Preserve local rejected operations; merely opening this dialog is read-only. */}
      {selectedRevision&&
        <InvoiceRevisionReviewModal
          key={selectedRevision.cmd.id}
          cmd={selectedRevision.cmd}
          server={selectedRevision.server}
          isQuote={isQuote}
          onClose={()=>setSelectedRevisionId(null)}
          onResolveRevision={resolveRevision}
          onQuantityResolved={()=>setSelectedRevisionId(null)}
          onRetryQuotation={async cmd=>{
            if(!unifiedRepository)return;
            try{
              await unifiedRepository.getLocalDb().retryRejectedQuotationRevision(cmd.id);
              unifiedRepository.requestSync();
            }catch(error){window.alert(String(error));}
          }}
        />}

      {/* Invoice Status & Audit History Modal */}
      {selectedInvoiceForStatus && (
        <InvoiceStatusHistoryModal
          invoice={selectedInvoiceForStatus}
          isOpen={!!selectedInvoiceForStatus}
          onClose={() => setSelectedInvoiceForStatus(null)}
        />
      )}

      {/* Live Sheet / OneDrive / Excel Drafts Modal */}
      <DraftInvoicesQueueModal
        isOpen={isDraftQueueOpen}
        onClose={() => setIsDraftQueueOpen(false)}
        onOpenInPos={() => {
          setIsDraftQueueOpen(false);
          setActiveTab('pos');
        }}
      />

      {/* Deleted Invoices Modal (Recycle Bin / Restore & Edit) */}
      <DeletedInvoicesModal
        scope={mode}
        isOpen={isDeletedInvoicesOpen}
        onClose={() => setIsDeletedInvoicesOpen(false)}
        onLoadInvoiceToScreen={(inv) => {
          setEditingPosInvoiceId(inv.id);
          setActiveTab('pos');
          setIsDeletedInvoicesOpen(false);
        }}
      />

      {/* Delete Audit Log Modal */}
      <InvoiceAuditLogModal
        isOpen={isAuditLogOpen}
        onClose={() => setIsAuditLogOpen(false)}
        initialInvoiceId="29"
      />
    </div>
  );
};
