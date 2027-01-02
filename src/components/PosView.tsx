import {PosInvoiceOpenDialog,type InvoiceOpenRequest} from './PosInvoiceOpenDialog';
import {unchangedPosDraft,needsPosLeavePrompt} from '../utils/posDraftComparison';
import {consumeCashierRequest,peekCashierRequest} from '../utils/cashierNavigation';
import {cashierRevisionDisplay,revisionEntity,revisionSource,type CashierRevisionTarget} from '../utils/cashierRevision';
import {isCashSupplier} from '../utils/cashSupplier';
import {saleDiscountAmounts,invoiceLevelDiscount} from '../utils/salesDiscount';
import {calculateCashierPurchase,cashierPurchasePrice,cashierReturnQuote,cashierReturnSettlement,cashierHistoryRows,isCashierReturn,type CashierRow} from '../utils/cashierSharedPosting';
import {CashierOperationButton} from './pos/CashierOperationButton';
import {nextCashierOperation,CASHIER_OPERATION_META,type CashierOperation} from '../utils/cashierOperationMode';
import {PosQuotationsSidebar} from './pos/PosQuotationsSidebar';
import {activeDraftStorage,flushActiveDraft,flushActiveDraftSnapshot,activeDraftFailed} from '../services/localActiveDrafts';
import {readLocalHeldCache,checkpointLocalHeld,reconcileLocalHeld,confirmLocalHeld,removeLocalHeld,isHeldTransportUnavailable} from '../services/localHeldCache';
import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react'; // Trigger Sync
import { DateInput } from '../components/common/DateInput';
import { posDraftStorageKey } from '../utils/posDraftStorageKey';
import {POS_LEAVE_INTENT_EVENT,type PosLeaveIntentDetail} from '../utils/posLeaveNavigation';
import {QUERY_POS_VOUCHER_CUSTOMER_EVENT,type PosVoucherCustomerQuery} from '../utils/officialVoucherOverlay';
import {CashCustomerNotice} from './pos/CashCustomerNotice';
import {PosLeaveDialog} from './pos/PosLeaveDialog';
import { findRecoverableCashierDrafts, discardRecoverableCashierDraft, isRestorableCashierDraft, waitForCashierDraftCheckpoint, POS_DRAFT_REHYDRATE_EVENT } from '../utils/posDraftRecovery';
import { useAccounting } from '../context/AccountingContext';
import { useIsMobile } from '../hooks/useIsMobile';
import { MobilePosView } from './pos/MobilePosView';
import { InventoryItem, PaymentMethod, Invoice, InvoiceItem, Party } from '../types';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { RemoteBarcodeHub } from './pos/RemoteBarcodeHub';
import { CalculatorModal } from './pos/CalculatorModal';
import { PriceEditModal } from './pos/PriceEditModal';
import { CustomerLedgerModal } from './pos/CustomerLedgerModal';
import { RequisitionModal } from './pos/RequisitionModal';
import { FavoriteItemsDrawer } from './pos/FavoriteItemsDrawer';
import { InvoicesReviewModal } from './pos/InvoicesReviewModal';
import { HeldInvoicesModal, type HeldInvoiceData } from './pos/HeldInvoicesModal';
import {listCentralHeldInvoices,saveCentralHeldInvoice,deleteCentralHeldInvoice} from '../services/heldPosInvoices';
import { DraftInvoicesQueueModal } from './pos/DraftInvoicesQueueModal';
import { SheetInvoiceRow } from '../services/liveSheetService';
import {excelDraftToCashierLines,acknowledgeExcelDraftCashierSale,saveExcelCashierDraft} from '../services/excelDraftCashierBridge';
import {resolveRegisteredNameInput,normalizeWorkName} from '../services/smartExcelDraftParser';
import {writeExcelPreference} from '../services/excelStoragePreferences';
import { onlineInvoicePostingService } from '../services/onlineInvoicePostingService';
import { ItemSearchModal } from './pos/ItemSearchModal';
import { QuickAddPartyModal } from './pos/QuickAddPartyModal';
import { QuickAddItemModal } from './pos/QuickAddItemModal';
import { ItemAutocompleteInput } from './pos/ItemAutocompleteInput';
import { PosLineThumbnailGallery } from './pos/PosLineThumbnailGallery';
import { PosCustomerPricePanel } from './pos/PosCustomerPricePanel';
import {chooseCashierReturnField,cashierReturnAllowed,scheduleCashierFocus,barcodeIdleAllowed} from '../utils/cashierFocusReturn';
import { CustomerDisplayControl } from './pos/CustomerDisplayControl';
import {formatCustomerAmount,cashierLedTextSize,cashierLedGeometry} from '../utils/customerDisplayData';
import { PosCustomerSearchInput } from './pos/PosCustomerSearchInput';
import { AutocompleteCombobox, ComboboxOption } from './common/AutocompleteCombobox';
import { PosFavoritesSidebar } from './pos/PosFavoritesSidebar';
import { posSound } from '../utils/audio';
import { useHardwareBarcodeScanner } from '../utils/useBarcodeScanner';
import { matchItemByBarcode } from '../utils/barcodeGenerator';
import { findPartyByCodeOrNumber, isCashCustomerParty, sortPartiesByCode } from '../utils/partyUtils';
import { getAvailableUnitsOfMeasure, isSquareMeterUnit } from '../utils/unitsOfMeasure';
import { isDimensionalInvoiceItem } from '../utils/invoiceDimensions';
import {invoiceEditSignature} from '../utils/invoiceEditSignature';
import {localPosInvoiceForEditor,assertOpenedInvoice,posInvoiceEditOpeningMessage} from '../services/verifiedPosInvoiceEditBaseline';
import {verifyPosEditReceipt} from '../utils/posEditReceiptVerification';
import {resolvePosPaymentMethod} from '../utils/posPaymentMethod';
import {dateForNewPosInvoice,localPosToday} from '../utils/posInvoiceDate';
import {prepareInvoiceThumbnails} from '../utils/printQualityAssets';
import { matchKeyboardShortcut } from '../utils/keyboardShortcuts';
import { calculatePartyTrueBalance, calculateEmployeeTrueBalance } from '../utils/statementGenerator';
import {
  Search,
  Barcode,
  Trash2,
  Plus,
  Edit2,
  Printer,
  Save,
  RotateCcw,
  SkipBack,
  ChevronRight,
  ChevronLeft,
  SkipForward,
  PauseCircle,
  CreditCard,
  Banknote,
  Percent,
  X,
  Check,
  User,
  Users,
  Building,
  Package,
  Calendar,
  Layers,
  FileText,
  DollarSign,
  HelpCircle,
  Info,
  Tag,
  Star,
  ShoppingBag,
  GitBranch,
  Calculator,
  Truck,
  ArrowRight,
  Camera,
  AlertCircle,
  Coins,
  Sliders,
  Layout,
  Eye,
  EyeOff,
  Palette,
  Columns,
  Maximize2,
  Lock,
  Scan,
  Zap,
  Sparkles,
  Clock,
  CheckCircle2,
  Ruler,
  Paperclip,
  RefreshCw
} from 'lucide-react';
import { PosCustomButton, loadPosCustomButtons, savePosCustomButtons, DEFAULT_POS_BUTTONS, normalizeCoreShortcut } from '../types/posCustomizer';
import {
  PosLayoutConfig,
  DEFAULT_POS_LAYOUT_CONFIG,
  loadPosLayoutConfig,
  savePosLayoutConfig,
  PosColumnKey,
  DEFAULT_POS_COLUMN_WIDTHS,
  MIN_POS_COLUMN_WIDTHS,
  loadPosColumnWidths,
  savePosColumnWidths,
  resetPosColumnWidthsToDefault
} from '../types/posLayoutCustomizer';
import { PosCustomButtonRenderer } from './pos/PosCustomButtonRenderer';
import { DayInvoicesNavigator } from './pos/DayInvoicesNavigator';
import { PosButtonCustomizerModal } from './pos/PosButtonCustomizerModal';
import { PosLayoutDesignerDrawer } from './pos/PosLayoutDesignerDrawer';
import { PosBottomPaymentConsole } from './pos/PosBottomPaymentConsole';
import { SubCustomerField } from './pos/SubCustomerField';
import { peekMasterResult, consumeMasterResult } from '../utils/masterFormNavigation';
import { cleanSubCustomerName, registeredSubCustomer, isInvoiceOnlySubCustomer } from '../utils/subCustomerIdentity';
import { PosInlineBarcodeScanner } from './pos/PosInlineBarcodeScanner';
import { canAggregatePosQuantity } from '../utils/posQuantityAggregation';
import { CustomerSpecialPricesModal } from './pos/CustomerSpecialPricesModal';
import { PosDailyInvoicesSidebar } from './pos/PosDailyInvoicesSidebar';
import { LineAttachmentsModal } from './pos/LineAttachmentsModal';
import { InvoiceAuditLogModal } from './pos/InvoiceAuditLogModal';
import { DeletedInvoicesModal } from './pos/DeletedInvoicesModal';
import { PosInvoiceWorkflowStatus, LineAttachment } from '../types';
import {
  WORKFLOW_STATUS_OPTIONS,
  getInvoiceWorkflowStatusMeta,
  computeInvoicePaymentStatus,
  getInvoicePaymentStatusMeta,
  isInvoiceAccountingEligible
} from '../utils/invoiceStatusUtils';

export interface PosTableLine {
  id: string;
  itemCode?: string;       // رقم الصنف / كود الصنف المخزني
  barcode: string;
  itemName: string;        // الصنف
  description: string;     // الوصف
  notes: string;           // الملاحظات
  hasDimensions: boolean;  // هل الصنف يحتاج أبعاداً (طول × عرض × عدد)
  length: number;          // الطول
  width: number;           // العرض
  count: number;           // العدد
  quantity: number;        // الكمية
  unit: string;            // الوحدة
  unitPrice: number;       // السعر
  discount: number;        // الخصم
  tax: number;             // الضريبة
  taxRate?: number;        // نسبة الضريبة
  total: number;           // الإجمالي
  attachments: LineAttachment[]; // المرفقات
  inventoryItemId?: string;
  sourceInvoiceLineIndex?: number;
  imageThumbnail?: string; // الصورة المصغرة للبند
  /** Source draft item identity, not an invoice/stock movement identity. */
  excelSourceItemId?:string;
  /** Protect explicit source/manual prices when a customer changes. */
  excelPriceOrigin?:'excel'|'catalog'|'manual';
  /** Imported area size without verified physical units: never post it as a plain piece count. */
  excelMeasurementNeedsConfirmation?:boolean;
}

const generateUniqueLineId = () => `line-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;

// Helper to compute strictly sequential and gap-filling invoice numbers starting from 1
const getNextSequentialInvoiceNumber = (allInvoices: Invoice[]): string => {
  const usedNumbers = new Set<number>();
  for (const inv of allInvoices || []) {
    if (inv && inv.invoiceNumber) {
      const match = inv.invoiceNumber.match(/\d+/g);
      if (match && match.length > 0) {
        for (const m of match) {
          const num = parseInt(m, 10);
          if (!isNaN(num) && num > 0 && num < 100000) {
            usedNumbers.add(num);
          }
        }
      }
    }
  }

  let candidateNum = 1;
  while (usedNumbers.has(candidateNum)) {
    candidateNum++;
  }
  return String(candidateNum);
};

const DraggableDigitalDisplay = ({ amount,embedded=false }: {amount:number;embedded?:boolean}) => {
  // The reference panel has a persistent physical size (not text-sized).
  // Preserve saved cashier-relative x/y and w/h from the original display.
  // Neither a short 0.00 nor a long invoice total may resize the black panel.
  const [geometry] = useState(() => {
    let saved:unknown=null;
    try {saved=JSON.parse(localStorage.getItem('pos_digital_display_state')||'null');}
    catch { /* first use / damaged old preference */ }
    return cashierLedGeometry(saved,window.innerWidth,window.innerHeight);
  });
  const containerRef=useRef<HTMLDivElement|null>(null);
  const [embeddedFrame,setEmbeddedFrame]=useState({width:220,height:110});
  React.useLayoutEffect(()=>{
    if(!embedded || !containerRef.current)return;
    const element=containerRef.current;
    const update=()=>{
      const rect=element.getBoundingClientRect();
      if(rect.width>30&&rect.height>30)
        setEmbeddedFrame(prev=>prev.width===rect.width&&prev.height===rect.height
          ?prev:{width:rect.width,height:rect.height});
    };
    update();
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(update);
    observer?.observe(element);
    return()=>observer?.disconnect();
  },[embedded]);
  const frame=embedded?embeddedFrame:geometry;
  const formatted=formatCustomerAmount(amount);
  const ledFontFamily='"Arial Narrow", "Roboto Condensed", Arial, sans-serif';
  const [fontSize,setFontSize]=useState(()=>
    cashierLedTextSize(amount,frame.width,frame.height));
  React.useLayoutEffect(()=>{
    // Measure the actual rendered font at 100px instead of guessing widths
    // from character counts. The black panel itself never changes size.
    const context=document.createElement('canvas').getContext('2d');
    if(!context)return;
    context.font='900 100px '+ledFontFamily;
    const metrics=context.measureText(formatted);
    const inkHeight=metrics.actualBoundingBoxAscent+metrics.actualBoundingBoxDescent;
    setFontSize(cashierLedTextSize(amount,frame.width,frame.height,{
      width:metrics.width,
      height:inkHeight>0?inkHeight:78
    }));
  },[formatted,amount,frame.width,frame.height]);
  return (
    <div ref={containerRef} role="status" aria-label={'المجموع '+formatted} data-testid="pos-fixed-led-total"
      className={(embedded?'relative h-full w-full min-h-[100px] ':'absolute z-[60] ')+
        "print:hidden pointer-events-none select-none flex items-center justify-center overflow-hidden rounded-lg border-2 border-slate-700 bg-black px-1 shadow-[0_0_15px_rgba(239,68,68,0.4)]"}
      style={embedded?{boxSizing:'border-box'}:{
        left:geometry.x,top:geometry.y,
        width:geometry.width,height:geometry.height,
        boxSizing:'border-box'
      }} dir="ltr">
      <span className="block w-full text-center font-black tabular-nums tracking-tighter whitespace-nowrap text-red-500"
        style={{
          fontFamily:ledFontFamily,
          fontSize,
          lineHeight:1.05,
          textShadow:'0 0 8px rgba(239,68,68,0.75)'
        }}>{formatted}</span>
    </div>
  );
};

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

export const PosView: React.FC = () => {
  const {currentUser} = useAccounting();
  if (!currentUser?.id || currentUser.id === 'session-not-verified') return <div role="status">جارٍ تحميل حساب الكاشير…</div>;
  return <CashierSession key={currentUser.id} ownerId={currentUser.id} />;
};

const CashierSession:React.FC<{ownerId:string}>=({ownerId})=>{
  const {
    inventory,
    invoiceInventory,
    parties,
    addParty,
    updateParty,
    invoices,
    updateInvoice,
    settings,
    createPosSale,
    createPurchaseInvoice,createPurchaseReturn,createLinkedSalesReturnAtomic,stockMovements,getAllowedBranchesForUser,setSelectedPurchaseForPrint,setSelectedReturnForPrint,setSelectedSalesReturnForPrint,
    postPosSaleOnline,
    unifiedRepository,
    deleteInvoice,
    deletedInvoices,
    selectedInvoiceForPrint,
    setSelectedInvoiceForPrint,
    setDirectPrintOptions,
    setSelectedInvoiceForLifecycle,
    setSelectedPartyForStatement,
    setActiveTab,
    employees,
    addEmployee,
    setSelectedEmployeeForStatement,
    treasuries,
    currencies,
    branches,
    activeBranchId,
    currentUser,
    warehouses,
    activeWarehouseId,
    updateSettings,
    hasPermission,
    getItemPriceForCustomer,
    getCurrentUserPricePolicy,
    editingPosInvoiceId,
    setEditingPosInvoiceId,
    vouchers = [],
    purchases = [],
    purchaseReturns = [],
    salesReturns = [],
    printOrders = [],
    journalEntries = [],
    debtClearings = [],
    employeeAdvances = [],
    employeeDeductions = [],
    employeeIncentives = [],
    payrollSheets = []
  } = useAccounting();

  // Preserve Array.find's first-match behaviour, including legacy duplicate IDs.
  const inventoryById=useMemo(()=>{
    const byId=new Map<string,(typeof inventory)[number]>();
    for(const item of inventory)if(!byId.has(item.id))byId.set(item.id,item);
    return byId;
  },[inventory]);

  // Single-Entry automation notification state

  const [POS_FULL_DRAFT_KEY] = useState(() => posDraftStorageKey('pos_active_full_draft', ownerId));

type ExcelCashierOrigin={
  draftId:string;
  index:number;
  total:number;
  sourceAmount?:number;
  originalCustomerName?:string;
  matchedPartyStatus?:string;
  sourceDescription?:string;
  committedInvoiceId?:string;
  autoPaymentLeg?:'cash'|'bank';
  matchedTreasuryStatus?:'matched'|'default'|'review';
  sourcePaymentTreasury?:string;
};
interface PosFullDraftData {
  excelCashierOrigin?:ExcelCashierOrigin|null;
  operation?:CashierOperation;
  returnSourceId?:string;
  revisionTarget?:CashierRevisionTarget|null;
  editingSignature?: string | null;
  editingVersion?: number;
  resumedHeldId?: string | null;
  aggregateDuplicateItems?: boolean;
  useLastCustomerPrice?: boolean;
  currencyCode?: string;
  exchangeRate?: number;
  cashCurrencyCode?: string;
  bankCurrencyCode?: string;
  cashExchangeRate?: number;
  bankExchangeRate?: number;
  bankTreasuryCode?: string;
  paymentMethod?: PaymentMethod;
  workflowStatus?: PosInvoiceWorkflowStatus;
  draftId?: string;
  ownerId?: string;
  editingInvoiceId?: string | null;
  tableLines?: PosTableLine[];
  posTargetType?: 'customer' | 'supplier' | 'employee';
  selectedCustomerId?: string;
  customerCode?: string;
  customerName?: string;
  pricingTier?: 'retail' | 'wholesale' | 'special';
  transactionType?: 'cash' | 'credit';
  customCustomerText?: string;
  subCustomerId?: string;
  subCustomerName?: string;
  subCustomerPhone?: string;
  branch?: string;
  warehouse?: string;
  invoiceDate?: string;
  representative?: string;
  taxRate?: number;
  taxEnabled?: boolean;
  additionalCharges?: number;
  overallDiscount?: number;
  discountType?: 'amount' | 'percent';
  invoiceNotes?: string;
  paymentNotes?: string;
  shippingDetails?: { carrier: string; tracking: string; address: string };
  cashAmountInput?: string;
  bankAmountInput?: string;
  activeRowId?: string | null;
  focusedInputId?: string | null;
  timestamp?: number;
}

const getInitialPosDraft = (ownerId?:string): PosFullDraftData => {
  // Restore a previously saved, non-posted cashier form after F5/power-off.
  // Never load another user's draft or silently reopen an official edit as
  // a new invoice; existing official invoices must be opened from history.
  if(!ownerId)return {};
  try {
    const scoped=activeDraftStorage.getItem(POS_FULL_DRAFT_KEY);
    const raw=scoped ?? localStorage.getItem('pos_active_full_draft');
    if(!raw)return {};
    const draft=JSON.parse(raw) as PosFullDraftData;
    if(!draft||typeof draft!=='object'||Array.isArray(draft))return {};
    if(draft.ownerId!==ownerId)return {};
    if (draft.editingInvoiceId && (!draft.editingSignature ||
        (editingPosInvoiceId && editingPosInvoiceId !== draft.editingInvoiceId))) return {};
    if(!Array.isArray(draft.tableLines)||!draft.tableLines.length)return {};
    if(!draft.tableLines.every(line=>line&&typeof line==='object'&&
      typeof line.id==='string'&&typeof line.itemName==='string'))return {};
    if (!scoped) {
      activeDraftStorage.setItem(POS_FULL_DRAFT_KEY,raw);
      localStorage.removeItem('pos_active_full_draft');
    }
    return draft;
  }catch(error){
    console.warn('Unable to restore cashier form; existing local copy preserved',error);
    return {};
  }
};

  // Active top tab in POS window
  const [activeWindowTab, setActiveWindowTab] = useState<'pos' | 'items' | 'parties' | 'ledger' | 'home'>('pos');

  // Real-time online posting status & screen freeze guard: "وأثناء عدم الاتصال تضل الشاشات مجمدة محتفظة بمدخلاتها ولكن لا تحفظ إلا وقت الاتصال"
  const [isPostingCloudInvoice, setIsPostingCloudInvoice] = useState<boolean>(false);
  // A synchronous lock complements React state: rapid clicks/keyboard repeat
  // cannot send a second financial command before the busy state renders.
  const posSaveUiInFlightRef = useRef(false);
  // F5/closing the tab during an IndexedDB invoice transaction can abort the
  // write before it receives a durable receipt. The normal save button
  // already waits for commit; also warn on a manual browser refresh mid-save.
  useEffect(()=>{
    const warn=(event:BeforeUnloadEvent)=>{
      if(!posSaveUiInFlightRef.current)return;
      event.preventDefault();
      event.returnValue='';
    };
    window.addEventListener('beforeunload',warn);
    return()=>window.removeEventListener('beforeunload',warn);
  },[]);
  const [isNetworkOffline, setIsNetworkOffline] = useState<boolean>(() => typeof navigator !== 'undefined' ? !navigator.onLine : false);
  const [isOfflineFrozen, setIsOfflineFrozen] = useState<boolean>(false);
  const [offlinePendingPrintMode, setOfflinePendingPrintMode] = useState<'none' | 'prompt' | 'thermal-direct' | 'a4-direct' | 'a4-custom-direct'>('none');
  useEffect(() => {
    // A lost HTTP response has an UNKNOWN commit outcome. Never automatically
    // replay a financial edit when the browser's online event fires.
    const handleOnline = () => setIsNetworkOffline(false);
    const handleOffline = () => setIsNetworkOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);



  // Load persistent draft on initialization (لضمان بقاء كافة الإدخالات والبيانات عند التحديث F5)
  const savedPosDraft = useMemo(() => getInitialPosDraft(currentUser?.id), [currentUser?.id]);
  const [operation,setOperation]=useState<CashierOperation>(savedPosDraft.operation||'sale');
  // Track an imported, UNPOSTED Excel invoice through POS save and resume.
  // This identity is not an official invoice number.
  const [excelCashierOrigin,setExcelCashierOrigin]=useState<ExcelCashierOrigin|null>(
    savedPosDraft.excelCashierOrigin||null
  );
  const [revisionTarget,setRevisionTarget]=useState<CashierRevisionTarget|null>(savedPosDraft.revisionTarget||null);
  const [returnSourceId,setReturnSourceId]=useState(savedPosDraft.returnSourceId||'');
  const allowedOperations=new Set<CashierOperation>(['sale']);
  if(hasPermission('add')&&hasPermission('edit')&&hasPermission('view_accounting')&&hasPermission('view_inventory')){allowedOperations.add('purchase');allowedOperations.add('purchaseReturn');if(hasPermission('view_invoices'))allowedOperations.add('saleReturn');}
  const canReviseCashier=hasPermission('edit')&&hasPermission('view_accounting')&&hasPermission('view_inventory')&&(operation!=='saleReturn'||hasPermission('view_invoices'));
  if(revisionTarget&&canReviseCashier&&revisionEntity(operation)===revisionTarget.entity)allowedOperations.add(operation);
  const isReturnOperation=isCashierReturn(operation);
  const allowedBranchIds=new Set(getAllowedBranchesForUser().filter(b=>b.status==='active').map(b=>b.id));
  const returnSources=!isReturnOperation?[]:(operation==='saleReturn'?invoices.filter(i=>i.isAccountingPosted===true&&i.workflowStatus!=='quotation'&&!i.deletedAt):purchases).filter(i=>!i.invoiceNumber.startsWith('TEMP-')&&!!i.branchId&&allowedBranchIds.has(i.branchId));
  const returnSource=isReturnOperation?returnSources.find(i=>i.id===returnSourceId):undefined;
  const priorSalesReturns=useMemo(()=>salesReturns.filter(r=>!(revisionTarget?.entity==='salesReturns'&&r.id===revisionTarget.id)),[salesReturns,revisionTarget]);
  const priorPurchaseReturns=useMemo(()=>purchaseReturns.filter(r=>!(revisionTarget?.entity==='purchaseReturns'&&r.id===revisionTarget.id)),[purchaseReturns,revisionTarget]);
  const returnAvailability=useMemo(()=>{try{return returnSource?cashierReturnQuote(operation,returnSource,priorSalesReturns,priorPurchaseReturns,stockMovements,[]):null;}catch{return null;}},[operation,returnSource,priorSalesReturns,priorPurchaseReturns,stockMovements]);

  const draftIdRef = useRef(savedPosDraft.draftId || crypto.randomUUID());
  const resumedHeldInvoiceIdRef=useRef<string|null>(savedPosDraft.resumedHeldId||null);
  // A browser restart can create a new tab slot while older unsent drafts
  // remain in localStorage. Offer read-only discovery, never auto-replay them.
  const [recoverableDrafts, setRecoverableDrafts] = useState(() =>
    findRecoverableCashierDrafts(activeDraftStorage, ownerId, POS_FULL_DRAFT_KEY, draftIdRef.current));
  const [draftRestoreCandidate, setDraftRestoreCandidate] = useState<(typeof recoverableDrafts)[number] | null>(null);
  const [draftRestoreBusy, setDraftRestoreBusy] = useState(false);
  const [draftRestoreError, setDraftRestoreError] = useState('');
  const draftRestoreInFlightRef = useRef(false);
  const [leaveTargetTab,setLeaveTargetTab] = useState<string|null>(null);
  const [leaveBusy,setLeaveBusy] = useState(false);
  const leaveApprovedRef = useRef(false);
  const allowLocalHoldForLeaveRef = useRef(false);
  const [draftStorageFailed, setDraftStorageFailed] = useState(false);
  useEffect(()=>{const update=()=>setDraftStorageFailed(activeDraftFailed(POS_FULL_DRAFT_KEY));window.addEventListener('lobnan-draft-storage-state',update);return()=>window.removeEventListener('lobnan-draft-storage-state',update);},[POS_FULL_DRAFT_KEY]);
  const [saveNotice, setSaveNotice] = useState('');
  React.useEffect(() => {
    if (!saveNotice) return;
    const timer = setTimeout(() => setSaveNotice(''), 4500);
    return () => clearTimeout(timer);
  }, [saveNotice]);

  // Multi-Currency State (العملة الأساسية: الشيكل الفلسطيني ₪)
  const [selectedCurrencyCode, setSelectedCurrencyCode] = useState<string>(savedPosDraft.currencyCode || settings.baseCurrencyCode || 'ILS');
  const activeCurrency = useMemo(() => {
    return currencies.find(c => c.code === selectedCurrencyCode) || currencies.find(c => c.isBase) || {
      code: 'ILS',
      name: 'شيكل',
      symbol: '₪',
      rateAgainstBase: 1.0,
      isBase: true,
      isActive: true
    };
  }, [currencies, selectedCurrencyCode]);

  const [customExchangeRate, setCustomExchangeRate] = useState<number>(savedPosDraft.exchangeRate || activeCurrency.rateAgainstBase || 1.0);

  const previousCurrency = useRef(selectedCurrencyCode);
  // Synchronize exchange rate when currency changes
  useEffect(() => {
    if (previousCurrency.current === selectedCurrencyCode) return;
    previousCurrency.current = selectedCurrencyCode;
    setCustomExchangeRate(activeCurrency.rateAgainstBase || 1.0);
  }, [activeCurrency.rateAgainstBase, selectedCurrencyCode]);

  // Customer & Invoice Header State (Strictly main customers, sub-customers are completely separate)
  const customers = useMemo(() => sortPartiesByCode(parties.filter(p => (p.type === 'customer' || p.type === 'both') && !p.isSubCustomer)), [parties]);
  const suppliers = useMemo(() => sortPartiesByCode(parties.filter(p => (p.type === 'supplier' || p.type === 'both'))), [parties]);

  // الطرف المستهدف في الكاشير: عميل أو مورد أو موظف
  const [posTargetType, setPosTargetType] = useState<'customer' | 'supplier' | 'employee'>(() => {
    return savedPosDraft.posTargetType || 'customer';
  });

  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(() => {
    return savedPosDraft.selectedCustomerId || '';
  });
  const [customerCode, setCustomerCode] = useState<string>(() => {
    return savedPosDraft.customerCode || '';
  });
  const [customerName, setCustomerName] = useState<string>(() => {
    return savedPosDraft.customerName !== undefined ? savedPosDraft.customerName : 'عميل كاشير نقدي';
  });
  const [pricingTier, setPricingTier] = useState<'retail' | 'wholesale' | 'special'>(() => {
    return savedPosDraft.pricingTier || 'retail';
  });

  // تعيين العميل الافتراضي (CUST-0001) كزبون كاشير رئيسي فقط إذا لم تكن هناك مسودة سابقة محفوظة
  useEffect(() => {
    if (resumedHeldInvoiceIdRef.current) return;
    if (savedPosDraft.customerName && savedPosDraft.customerName !== 'عميل كاشير نقدي') return;
    if (savedPosDraft.selectedCustomerId) return;
    if (!selectedCustomerId && !customerCode && !editingPosInvoiceId && posTargetType === 'customer' && customerName === 'عميل كاشير نقدي') {
      const defaultCashCust = customers.find(c => c.code === 'CUST-0001' || c.code === '1');
      if (defaultCashCust) {
        setSelectedCustomerId(defaultCashCust.id);
        setCustomerName(defaultCashCust.name);
        setCustomerCode(defaultCashCust.code);
      }
    }
  }, [customers, posTargetType, savedPosDraft]);


  // خيارات البحث والمطابقة الذكية حسب نوع الطرف المختار (عميل - مورد - موظف)
  const targetComboboxOptions: ComboboxOption[] = useMemo(() => {
    if (posTargetType === 'customer') {
      return customers.map(c => ({
        id: c.id,
        name: c.name,
        code: c.code,
        subText: c.phone ? `هاتف: ${c.phone}` : (c.address || undefined),
        badge: (Number(c.balance) || 0) !== 0 ? `${(Number(c.balance) || 0).toFixed(2)} ₪` : undefined,
        extraSearchCorpus: `${c.phone || ''} ${c.address || ''}`,
        raw: c
      }));
    } else if (posTargetType === 'supplier') {
      return suppliers.map(s => ({
        id: s.id,
        name: s.name,
        code: s.code,
        subText: s.phone ? `هاتف: ${s.phone}` : 'مورد معتمد',
        badge: (Number(s.balance) || 0) !== 0 ? `${Math.abs(Number(s.balance) || 0).toFixed(2)} ₪` : undefined,
        extraSearchCorpus: `${s.phone || ''}`,
        raw: s
      }));
    } else {
      return employees.map(emp => {
        const empBal = calculateEmployeeTrueBalance(
          emp,
          vouchers,
          employeeAdvances,
          employeeDeductions,
          employeeIncentives,
          invoices,
          purchases,
          purchaseReturns,
          salesReturns,
          payrollSheets,
          journalEntries,
          debtClearings
        );
        const hasBal = Math.abs(empBal) >= 0.01;
        const badge = hasBal 
          ? `${Math.abs(empBal).toFixed(2)} ₪ ${empBal > 0 ? '(له)' : '(عليه)'}` 
          : (emp.phone || undefined);
        return {
          id: emp.id,
          name: emp.name,
          code: emp.code || emp.id,
          subText: `${emp.jobTitle || 'موظف'} - ${emp.department || 'عام'}`,
          badge,
          extraSearchCorpus: `${emp.phone || ''} ${emp.jobTitle || ''}`,
          raw: emp
        };
      });
    }
  }, [
    posTargetType,
    customers,
    suppliers,
    employees,
    vouchers,
    employeeAdvances,
    employeeDeductions,
    employeeIncentives,
    invoices,
    purchases,
    purchaseReturns,
    salesReturns,
    payrollSheets,
    journalEntries,
    debtClearings
  ]);

  // Pricing policies based on current user permissions & role
  const userPricePolicy = useMemo(() => {
    return getCurrentUserPricePolicy(currentUser);
  }, [getCurrentUserPricePolicy, currentUser]);

  const canUserEditPrices = userPricePolicy.canEditPrice;

  // Enforce allowed price tier if user is restricted
  useEffect(() => {
    if (userPricePolicy.allowedTier === 'price1' && pricingTier !== 'retail') {
      setPricingTier('retail');
    } else if (userPricePolicy.allowedTier === 'price2' && pricingTier !== 'wholesale') {
      setPricingTier('wholesale');
    } else if (userPricePolicy.allowedTier === 'price3' && pricingTier !== 'special') {
      setPricingTier('special');
    }
  }, [userPricePolicy.allowedTier, pricingTier]);
  const [transactionType, setTransactionType] = useState<'cash' | 'credit'>(() => {
    return savedPosDraft.transactionType || 'cash';
  });
  const [customCustomerText, setCustomCustomerText] = useState<string>(() => {
    return savedPosDraft.customCustomerText || '';
  });
  const [subCustomerId, setSubCustomerId] = useState<string>(() => {
    return savedPosDraft.subCustomerId || '';
  });
  const [subCustomerName, setSubCustomerName] = useState<string>(() => {
    return savedPosDraft.subCustomerName || '';
  });
  const [subCustomerPhone, setSubCustomerPhone] = useState<string>(() => {
    return savedPosDraft.subCustomerPhone || '';
  });

  // Checkboxes from screenshot
  const [aggregateDuplicateItems, setAggregateDuplicateItems] = useState<boolean>(savedPosDraft.aggregateDuplicateItems??true);
  const [useLastCustomerPrice, setUseLastCustomerPrice] = useState<boolean>(savedPosDraft.useLastCustomerPrice??false);

  // اعتماد كافة وحدات الأصناف المدخلة في البرنامج لجدول الكاشير
  const programUnits = useMemo(() => {
    return getAvailableUnitsOfMeasure(inventory, settings.unitsOfMeasure);
  }, [inventory, settings.unitsOfMeasure]);

  // Left header metadata
  const [branch, setBranch] = useState<string>(() => {
    if (savedPosDraft.branch) return savedPosDraft.branch;
    if (branches && branches.length > 0) {
      const b = branches.find(br => br.id === activeBranchId) || branches[0];
      return b.name;
    }
    return 'الفرع الرئيسي';
  });
  const [warehouse, setWarehouse] = useState<string>(() => {
    if (savedPosDraft.warehouse) return savedPosDraft.warehouse;
    if (warehouses && warehouses.length > 0) {
      const w = warehouses.find(wh => wh.id === activeWarehouseId) || warehouses[0];
      return w.name;
    }
    return 'المخزن الرئيسي';
  });
  const [invoiceSeqNumber, setInvoiceSeqNumber] = useState<string>('');
  const [invoiceDate, setInvoiceDate] = useState<string>(() => {
    return savedPosDraft.invoiceDate || new Date().toISOString().split('T')[0];
  });

  // Header Sub-tools State & Modals
  const [representative, setRepresentative] = useState<string>(() => {
    return savedPosDraft.representative || 'مندوب المبيعات الرئيسي';
  });
  const [taxRate, setTaxRate] = useState<number>(() => {
    return typeof savedPosDraft.taxRate === 'number' ? savedPosDraft.taxRate : (settings.vatRate || 0);
  });
  const [taxEnabled, setTaxEnabled] = useState<boolean>(() => {
    return typeof savedPosDraft.taxEnabled === 'boolean' ? savedPosDraft.taxEnabled : true;
  });
  const [additionalCharges, setAdditionalCharges] = useState<number>(() => {
    return typeof savedPosDraft.additionalCharges === 'number' ? savedPosDraft.additionalCharges : 0;
  });
  const [overallDiscount, setOverallDiscount] = useState<number>(() => {
    return typeof savedPosDraft.overallDiscount === 'number' ? savedPosDraft.overallDiscount : 0;
  });
  const [discountType, setDiscountType] = useState<'amount' | 'percent'>(() => {
    return savedPosDraft.discountType || 'amount';
  });
  const [invoiceNotes, setInvoiceNotes] = useState<string>(() => {
    return savedPosDraft.invoiceNotes || '';
  });
  const [paymentNotes, setPaymentNotes] = useState<string>(() => {
    return savedPosDraft.paymentNotes || '';
  });
  const [isAuditLogModalOpen, setIsAuditLogModalOpen] = useState(false);
  const [isDeletedInvoicesOpen, setIsDeletedInvoicesOpen] = useState(false);
  const [shippingDetails, setShippingDetails] = useState<{ carrier: string; tracking: string; address: string }>(() => {
    return savedPosDraft.shippingDetails || {
      carrier: 'توصيل محلي',
      tracking: '',
      address: ''
    };
  });

  // Modals for Header Sub-tools
  const [activeHeaderSubModal, setActiveHeaderSubModal] = useState<
    'representative' | 'tax' | 'additional' | 'discount' | 'notes' | 'shipping' | 'details' | 'currency' | null
  >(null);

  // Restore active, unsent lines (including dimensions/images/attachments).
  // New users without a saved form still receive a clean first row.
  const pendingGalleryUploadsRef=useRef(0);
  const [preparingThumbnailIds,setPreparingThumbnailIds]=useState<Record<string,boolean>>({});
  const [tableLines, setTableLines] = useState<PosTableLine[]>(() => {
    if(savedPosDraft.tableLines?.length)return savedPosDraft.tableLines;
    return [
      {
        id: generateUniqueLineId(),
        itemCode: '',
        barcode: '',
        itemName: '',
        description: '',
        notes: '',
        hasDimensions: false,
        length: 0,
        width: 0,
        count: 1,
        quantity: 1,
        unit: 'حبة',
        unitPrice: 0,
        discount: 0,
        tax: 0,
        total: 0,
        attachments: []
      }
    ];
  });

  // Unmount/navigation must NEVER destroy unsent cashier work.
  // Only an explicit cancel or a verified successful posting can clear it.

  const [activeRowId, setActiveRowId] = useState<string | null>(() => {
    return savedPosDraft.activeRowId || null;
  });
  const [activeLineForAttachments, setActiveLineForAttachments] = useState<PosTableLine | null>(null);
  const [closedGalleryLineId, setClosedGalleryLineId] = useState<string | null>(null);
  const galleryLine = tableLines.find(line => line.id === activeRowId);
  const galleryImages = useMemo(
    () => parseThumbnails(galleryLine?.imageThumbnail).filter((image): image is string => typeof image === 'string' && image.trim().length > 0),
    [galleryLine?.imageThumbnail]
  );
  useEffect(() => { setClosedGalleryLineId(null); }, [activeRowId]);

  // 1. Cash Payment State (المبلغ، العملة، سعر الصرف، الصندوق)
  const [cashAmountInput, setCashAmountInput] = useState<string>(() => {
    return savedPosDraft.cashAmountInput || '0';
  });

  // 2. Bank Payment State (المبلغ، عملة الدفع، سعر الصرف، الصندوق)
  const [bankAmountInput, setBankAmountInput] = useState<string>(() => {
    return savedPosDraft.bankAmountInput || '0';
  });

  // Add delivery service item automatically to table (يحدد له ملاحظات وسعر فقط)
  const handleAddDeliveryServiceLine = useCallback(() => {
    posSound.beep();
    const deliveryLine: PosTableLine = {
      id: generateUniqueLineId(),
      itemCode: 'DELIVERY',
      barcode: 'DELIVERY',
      itemName: 'خدمة توصيل',
      description: '',
      notes: 'خدمة توصيل مباشر',
      hasDimensions: false,
      length: 0,
      width: 0,
      count: 1,
      quantity: 1,
      unit: 'خدمة',
      unitPrice: 15,
      discount: 0,
      tax: 0,
      total: 15,
      attachments: [],
      inventoryItemId: 'srv-delivery'
    };

    setTableLines(prev => {
      if (prev.length === 1 && !(prev[0].itemName || '').trim() && prev[0].unitPrice === 0) {
        return [{ ...deliveryLine, id: prev[0].id }];
      }
      return [...prev, deliveryLine];
    });
    setActiveRowId(deliveryLine.id);
  }, []);

  // Bottom Payment State (الدفع النقدي، الدفع البنكي، العملات، والصناديق)
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(savedPosDraft.paymentMethod || 'cash');
  const [selectedTreasuryCode, setSelectedTreasuryCode] = useState<string>('1101');

  // 1. Cash Payment State (العملة، سعر الصرف، الصندوق)
  const currentEditingInvoiceIdRef = useRef<string | null>(savedPosDraft.editingInvoiceId || null);
  const openedInvoiceSignatureRef = useRef<string | null>(savedPosDraft.editingSignature || null);
  
  const [openedVersion,setOpenedVersion]=useState<number|undefined>(savedPosDraft.editingVersion);
  const [openGeneration,setOpenGeneration]=useState(0);
  const [invoiceWarning,setInvoiceWarning]=useState('');
  const conflictingInvoice=useRef<string|null>(null);
  const [invoiceOpen,setInvoiceOpen]=useState<InvoiceOpenRequest|null>(null);
  const captureOpenedDraft=useRef(false);
  const initialEditorDraft=useRef<string|null>(null);
  const latestEditorDraft=useRef<string|null>(null);
  const restoringEdit = useRef(savedPosDraft.editingInvoiceId);
  React.useLayoutEffect(() => {
    if (restoringEdit.current && !editingPosInvoiceId) {
      setEditingPosInvoiceId(restoringEdit.current);
      restoringEdit.current = null;
      return;
    }
    restoringEdit.current = null;
    currentEditingInvoiceIdRef.current = editingPosInvoiceId;
  }, [editingPosInvoiceId]);
  const [cashCurrencyCode, setCashCurrencyCode] = useState<string>(savedPosDraft.cashCurrencyCode || 'ILS');
  const [cashExchangeRate, setCashExchangeRate] = useState<number>(savedPosDraft.cashExchangeRate || 1.0);
  const [cashTreasuryCode, setCashTreasuryCode] = useState<string>(() => {
    return 'CASH-1101';
  });

  // 2. Bank Payment State (عملة الدفع، سعر الصرف، الصندوق)
  const [bankCurrencyCode, setBankCurrencyCode] = useState<string>(savedPosDraft.bankCurrencyCode || 'ILS');
  const [bankExchangeRate, setBankExchangeRate] = useState<number>(savedPosDraft.bankExchangeRate || 1.0);
  const [bankTreasuryCode, setBankTreasuryCode] = useState<string>(() => {
    return savedPosDraft.bankTreasuryCode || '';
  });

  // Synchronize selected treasuries when treasuries list is loaded or updated
  useEffect(() => {
    if (resumedHeldInvoiceIdRef.current) return;
    if (treasuries && treasuries.length > 0) {
      if (cashTreasuryCode !== 'CASH-1101') setCashTreasuryCode('CASH-1101');
      const nonCash=treasuries.filter(t=>t.type!=='cash_box'&&t.status!=='inactive'&&
        t.accountCode!=='CASH-1101'&&/^CASH-\d{4,}$/.test(t.accountCode||''));
      if (!excelCashierOrigin && !nonCash.some(t => t.accountCode === bankTreasuryCode))
        setBankTreasuryCode(nonCash[0]?.accountCode||'');
    }
  }, [treasuries, bankTreasuryCode, cashTreasuryCode,excelCashierOrigin?.draftId]);

  // Handle invoice exchange rate updates
  const handleExchangeRateChange = (newRate: number) => {
    const validRate = newRate > 0 ? newRate : 1.0;
    setCustomExchangeRate(validRate);
  };

  // Modals from Left Action Panel
  const [isCalculatorOpen, setIsCalculatorOpen] = useState(false);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const [quickAddInitialName, setQuickAddInitialName] = useState<string>('');
  const [quickAddTargetLineId, setQuickAddTargetLineId] = useState<string | null>(null);
  // Keep all POS entry points in the same screen: party, subcustomer,
  // supplier and employee share a modal instead of navigating away.
  const [partyDialog, setPartyDialog] = useState<{
    initialType: 'customer' | 'supplier' | 'employee';
    initialName?: string;
    initialPhone?: string;
    isSubCustomer?: boolean;
    parentPartyId?: string;
    partyToEdit?: Party | null;
  } | null>(null);
  const [isPriceEditOpen, setIsPriceEditOpen] = useState(false);
  const [isCustomerLedgerOpen, setIsCustomerLedgerOpen] = useState(false);
  const [isRequisitionOpen, setIsRequisitionOpen] = useState(false);
  const [isFavoritesOpen, setIsFavoritesOpen] = useState(false);
  const [isInvoicesReviewOpen, setIsInvoicesReviewOpen] = useState(false);
  const [isHeldInvoicesOpen, setIsHeldInvoicesOpen] = useState(false);
  const [isDraftQueueOpen, setIsDraftQueueOpen] = useState(false);
  const [isItemSearchOpen, setIsItemSearchOpen] = useState(false);
  const [isCameraScannerOpen, setIsCameraScannerOpen] = useState(false);

  // Barcode Hand Mode (تفعيل يد الباركود والكاميرا الذكية)
  const [isBarcodeHandMode, setIsBarcodeHandMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pos_barcode_hand_mode') === 'true';
    } catch {
      return false;
    }
  });

  const [quickBarcodeVal, setQuickBarcodeVal] = useState<string>('');
  const [isInlineCameraOpen, setIsInlineCameraOpen] = useState<boolean>(false);
  const [barcodeNotFoundAlert, setBarcodeNotFoundAlert] = useState<string | null>(null);

  useEffect(() => {
    if (barcodeNotFoundAlert) {
      const timer = setTimeout(() => {
        setBarcodeNotFoundAlert(null);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [barcodeNotFoundAlert]);

  // Invoice Workflow Status (حالة فاتورة الكاشير: جديدة، قيد التصميم، قيد التنفيذ، جاهزة للتسليم، مسلمة)
  const [invoiceWorkflowStatus, setInvoiceWorkflowStatus] = useState<PosInvoiceWorkflowStatus>(savedPosDraft.workflowStatus || 'new');

  React.useLayoutEffect(() => {
    // Do not let an old form autosave overwrite a recovery being staged.
    if (draftRestoreInFlightRef.current) return;
    try {
      const draft: PosFullDraftData = {
        draftId:draftIdRef.current, ownerId,operation,returnSourceId,revisionTarget,
        excelCashierOrigin,
        resumedHeldId:resumedHeldInvoiceIdRef.current,aggregateDuplicateItems,useLastCustomerPrice,
        editingInvoiceId:currentEditingInvoiceIdRef.current,
        editingSignature:openedInvoiceSignatureRef.current,editingVersion:currentEditingInvoiceIdRef.current?openedVersion:undefined,
        currencyCode:selectedCurrencyCode, exchangeRate:customExchangeRate,
        cashCurrencyCode, bankCurrencyCode, cashExchangeRate, bankExchangeRate,
        bankTreasuryCode, paymentMethod, workflowStatus:invoiceWorkflowStatus,
        tableLines,
        posTargetType,
        selectedCustomerId,
        customerCode,
        customerName,
        pricingTier,
        transactionType,
        customCustomerText,
        subCustomerId,
        subCustomerName,
        subCustomerPhone,
        branch,
        warehouse,
        invoiceDate,
        representative,
        taxRate,
        taxEnabled,
        additionalCharges,
        overallDiscount,
        discountType,
        invoiceNotes,
        paymentNotes,
        shippingDetails,
        cashAmountInput,
        bankAmountInput,
        activeRowId,
        timestamp: Date.now()
      };
      const serialized=JSON.stringify(draft);
      latestEditorDraft.current=serialized;
      if(captureOpenedDraft.current)initialEditorDraft.current=serialized;
      captureOpenedDraft.current=false;
      activeDraftStorage.setItem(POS_FULL_DRAFT_KEY, serialized);
      void flushActiveDraft(POS_FULL_DRAFT_KEY).then(()=>setDraftStorageFailed(false),()=>setDraftStorageFailed(true));
    } catch (error) {
      setDraftStorageFailed(true);
      captureOpenedDraft.current=false;
      initialEditorDraft.current=null;
      latestEditorDraft.current=null;
      console.warn('Failed to persist the active cashier form', error);
    }
  }, [
    POS_FULL_DRAFT_KEY, ownerId, operation,returnSourceId,revisionTarget,excelCashierOrigin,aggregateDuplicateItems,useLastCustomerPrice,selectedCurrencyCode, customExchangeRate,
    cashCurrencyCode, bankCurrencyCode, cashExchangeRate, bankExchangeRate,
    bankTreasuryCode, paymentMethod, invoiceWorkflowStatus, tableLines,
    posTargetType,
    selectedCustomerId,
    customerCode,
    customerName,
    pricingTier,
    transactionType,
    customCustomerText,
    subCustomerId,
    subCustomerName,
    subCustomerPhone,
    branch,
    warehouse,
    invoiceDate,
    representative,
    taxRate,
    taxEnabled,
    additionalCharges,
    overallDiscount,
    discountType,
    invoiceNotes,
    paymentNotes,
    shippingDetails,
    cashAmountInput,
    bankAmountInput,
    activeRowId,
    currentUser?.id,
    editingPosInvoiceId
  ]);

  // Customer Special Prices Modal
  const [isSpecialPricesModalOpen, setIsSpecialPricesModalOpen] = useState(false);

  // Quick Add Party Modal (شاشة إضافة عميل / مورد / موظف جديد)
  const [isAddPartyModalOpen, setIsAddPartyModalOpen] = useState(false);
  const [partyToEditInPos, setPartyToEditInPos] = useState<Party | null>(null);

  // Daily Invoices & Statuses Sidebar
  const [isDailyInvoicesOpen, setIsDailyInvoicesOpen] = useState(false);
  // Visual selection is independent of the actual editor identity.
  const [dailyMarkedInvoiceId,setDailyMarkedInvoiceId]=useState<string|null>(savedPosDraft.editingInvoiceId||null);
  const [dailySavedCustomer,setDailySavedCustomer]=useState<{id:string;name:string}|null>(null);
  const [dailyListMode,setDailyListMode]=useState<'sales'|'quotes'>('sales');
  const [isDailyInvoicesExpanded, setIsDailyInvoicesExpanded] = useState(false);

  // Refs for auto-focusing inputs and 5-second inactivity timer
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const quantityInputRef = useRef<HTMLInputElement | null>(null);
  const customerInputRef = useRef<HTMLInputElement | null>(null);
  const inactivityTimerRef = useRef<NodeJS.Timeout | null>(null);
  const cashierEntryRef = useRef<HTMLDivElement | null>(null);
  const wasDailyInvoicesOpenRef = useRef(false);
  const [dailyFocusRequest,setDailyFocusRequest] = useState(0);
  const [cashCustomerNotice,setCashCustomerNotice]=useState(false);
  const [newInvoiceConfirmation,setNewInvoiceConfirmation] = useState(false);
  const [newInvoiceBusy,setNewInvoiceBusy] = useState(false);
  const pendingPrintFocusRef=useRef(false);
  useEffect(()=>{
    if(!selectedInvoiceForPrint && pendingPrintFocusRef.current){
      pendingPrintFocusRef.current=false;
      setDailyFocusRequest(value=>value+1);
    }
  },[selectedInvoiceForPrint]);
  const handledDailyFocusRef = useRef(-1);
  const sidebarInteractionRef=useRef(false);
  // A user click or keyboard entry in the log owns focus until an explicit editor action.
  const requestEditorFocus=()=>{sidebarInteractionRef.current=false;setDailyFocusRequest(value=>value+1);};
  const lastCashierFieldRef=useRef<HTMLElement|null>(null);
  const focusReturnPendingRef=useRef(false);
  useEffect(()=>{
    const remember=(event:FocusEvent)=>{
      const field=event.target;
      if(field instanceof HTMLElement && cashierEntryRef.current?.contains(field) &&
        field.matches('input:not([disabled]):not([readonly]),textarea:not([disabled]):not([readonly])'))lastCashierFieldRef.current=field;
    };
    document.addEventListener('focusin',remember);
    return()=>document.removeEventListener('focusin',remember);
  },[]);

  // Restore keyboard focus only after the replacement invoice rows have committed.
  React.useLayoutEffect(() => {
    const closed = wasDailyInvoicesOpenRef.current && !isDailyInvoicesOpen;
    wasDailyInvoicesOpenRef.current = isDailyInvoicesOpen;
    const loaded = handledDailyFocusRef.current !== dailyFocusRequest;
    if (cashierOverlayOpen || selectedInvoiceForPrint || leaveTargetTab || newInvoiceConfirmation ||
      activeHeaderSubModal || isPostingCloudInvoice ||
      document.querySelector('[aria-modal="true"], [data-receipt-voucher-modal="true"], .account-transfer-overlay')) return;
    if (!document.hasFocus()) { focusReturnPendingRef.current=true; return; }
    handledDailyFocusRef.current = dailyFocusRequest;
    if (!closed && !loaded) return;
    if (!closed && sidebarInteractionRef.current) return;
    const root = cashierEntryRef.current;
    if (!root) return;
    const current = document.activeElement;
    if (!loaded && current instanceof HTMLElement && root.contains(current) &&
      current.matches('input:not([disabled]):not([readonly]),textarea:not([disabled]):not([readonly])')) return;
    const canFocus = (el: HTMLElement | null): el is HTMLElement =>
      !!el && root.contains(el) && el.isConnected && el.getClientRects().length > 0 &&
      !el.matches(':disabled,[readonly]') && !el.closest('[inert]');
    const rowId = tableLines.some(line=>line.id===activeRowId) ? activeRowId : tableLines[0]?.id;
    const rowFields = rowId ? ['item','notes','quantity','dim-quantity','price'].map(key =>
      document.getElementById(key+'-input-'+rowId)) : [];
    const firstEntry = root.querySelector<HTMLElement>('input[id^="item-input-"]:not([disabled]):not([readonly])');
    // When leaving a dialog, return to the previous mounted cashier input.
    // Barcode-hand mode takes precedence; invoice replacement falls back to
    // the current row if the prior input was removed after Save/Cancel.
    const target=chooseCashierReturnField(root,{
      barcodeHandMode:isBarcodeHandMode,barcode:barcodeInputRef.current,
      previous:lastCashierFieldRef.current,rowFields,firstItem:firstEntry,
      customer:customerInputRef.current
    });
    if (target && canFocus(target)) {
      target.dispatchEvent(new Event('pos:close-item-suggestions'));
      target.focus({preventScroll:true});
      focusReturnPendingRef.current=false;
      // The native keyboard owner may be lost after print/dialog close on
      // Electron. This bridge only succeeds for our foreground main window.
      const native=(window as unknown as {electronAPI?:{
        isElectron?:boolean;restoreKeyboardFocus?:()=>Promise<boolean>
      }}).electronAPI;
      if(native?.isElectron&&native.restoreKeyboardFocus)
        void native.restoreKeyboardFocus().catch(()=>{});
    }
  }, [isDailyInvoicesOpen,dailyFocusRequest,activeRowId,tableLines,isBarcodeHandMode,selectedInvoiceForPrint,leaveTargetTab,newInvoiceConfirmation]);

  // POS Buttons & UI Customization State (خاصة بكل مستخدم، مع التوريث من إعدادات مدير النظام كمرجعية أولى)
  const adminDefaultButtons = settings?.defaultPosButtons;
  const adminDefaultLayout = settings?.defaultPosLayout;
  const adminDefaultWidths = settings?.defaultPosColumnWidths;

  const [posButtons, setPosButtons] = useState<PosCustomButton[]>(() =>
    loadPosCustomButtons(currentUser?.id, adminDefaultButtons)
  );
  const [isLiveCustomizing, setIsLiveCustomizing] = useState<boolean>(false);
  const [isButtonCustomizerOpen, setIsButtonCustomizerOpen] = useState<boolean>(false);

  // POS Screen Layout & Designer State (خاصة بكل مستخدم مع التوريث من شاشة مدير النظام)
  const [posLayoutConfig, setPosLayoutConfig] = useState<PosLayoutConfig>(() => {
    return loadPosLayoutConfig(currentUser?.id, adminDefaultLayout);
  });

  // Excel-like Column Widths State (التحكم بعرض الأعمدة يدوياً بالماوس كشيت إكسل)
  const [columnWidths, setColumnWidths] = useState<Record<PosColumnKey, number>>(() =>
    loadPosColumnWidths(currentUser?.id, adminDefaultWidths)
  );
  const [activeResizingCol, setActiveResizingCol] = useState<PosColumnKey | null>(null);
  const [resizingGuideX, setResizingGuideX] = useState<number | null>(null);

  // Re-sync layout, buttons, and column widths if user switches or admin updates global baseline
  useEffect(() => {
    if (currentUser?.id) {
      const userButtons = loadPosCustomButtons(currentUser.id, settings?.defaultPosButtons);
      setPosButtons(userButtons);
      const userConfig = loadPosLayoutConfig(currentUser.id, settings?.defaultPosLayout);
      setPosLayoutConfig(userConfig);
      const userWidths = loadPosColumnWidths(currentUser.id, settings?.defaultPosColumnWidths);
      setColumnWidths(userWidths);
      // Rehydrating layout settings must not overwrite the original date of
      // a historical invoice currently open for editing.
      if (!currentEditingInvoiceIdRef.current && !editingPosInvoiceId &&
          userConfig.isDateLocked && userConfig.lockedDate) {
        setInvoiceDate(dateForNewPosInvoice(userConfig));
      }
    }
  }, [currentUser?.id, settings?.defaultPosLayout, settings?.defaultPosButtons, settings?.defaultPosColumnWidths]);

  // Excel-like Column Resizing Drag Handler (RTL aware)
  const handleResizeMouseDown = (colKey: PosColumnKey, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startWidth = columnWidths[colKey] || DEFAULT_POS_COLUMN_WIDTHS[colKey];
    const minWidth = MIN_POS_COLUMN_WIDTHS[colKey] || 32;

    setActiveResizingCol(colKey);
    setResizingGuideX(e.clientX);

    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    let currentWidth = startWidth;

    const onMouseMove = (moveEvent: MouseEvent) => {
      // In RTL table, moving mouse to the left (decreasing clientX) expands column width.
      const deltaX = startX - moveEvent.clientX;
      const newWidth = Math.max(minWidth, Math.round(startWidth + deltaX));
      currentWidth = newWidth;
      setResizingGuideX(moveEvent.clientX);

      setColumnWidths(prev => ({
        ...prev,
        [colKey]: newWidth
      }));
    };

    const onMouseUp = () => {
      setActiveResizingCol(null);
      setResizingGuideX(null);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);

      setColumnWidths(prev => {
        const updated = { ...prev, [colKey]: currentWidth };
        savePosColumnWidths(updated, currentUser?.id);
        return updated;
      });
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const handleResetSingleColumn = (colKey: PosColumnKey, e?: React.MouseEvent) => {
    if (e) {
      e.stopPropagation();
      e.preventDefault();
    }
    setColumnWidths(prev => {
      const updated = { ...prev, [colKey]: DEFAULT_POS_COLUMN_WIDTHS[colKey] };
      savePosColumnWidths(updated, currentUser?.id);
      return updated;
    });
  };

  const handleResetAllColumns = () => {
    const defaultWidths = resetPosColumnWidthsToDefault(currentUser?.id);
    setColumnWidths(defaultWidths);
  };

  // Calculate total visible table columns width
  const totalVisibleColsWidth = (
    (posLayoutConfig.tableColumns.showIndex ? (columnWidths.index || DEFAULT_POS_COLUMN_WIDTHS.index) : 0) +
    (posLayoutConfig.tableColumns.showItemCode ? (columnWidths.itemCode || DEFAULT_POS_COLUMN_WIDTHS.itemCode) : 0) +
    (columnWidths.itemName || DEFAULT_POS_COLUMN_WIDTHS.itemName) +
    (posLayoutConfig.tableColumns.showNotes ? (columnWidths.notes || DEFAULT_POS_COLUMN_WIDTHS.notes) : 0) +
    (posLayoutConfig.tableColumns.showDimensions ? ((columnWidths.length || DEFAULT_POS_COLUMN_WIDTHS.length) + (columnWidths.width || DEFAULT_POS_COLUMN_WIDTHS.width)) : 0) +
    (posLayoutConfig.tableColumns.showCount ? (columnWidths.count || DEFAULT_POS_COLUMN_WIDTHS.count) : 0) +
    (posLayoutConfig.tableColumns.showQuantity ? (columnWidths.quantity || DEFAULT_POS_COLUMN_WIDTHS.quantity) : 0) +
    (posLayoutConfig.tableColumns.showUnit ? (columnWidths.unit || DEFAULT_POS_COLUMN_WIDTHS.unit) : 0) +
    (posLayoutConfig.tableColumns.showUnitPrice ? (columnWidths.unitPrice || DEFAULT_POS_COLUMN_WIDTHS.unitPrice) : 0) +
    (posLayoutConfig.tableColumns.showDiscount ? (columnWidths.discount || DEFAULT_POS_COLUMN_WIDTHS.discount) : 0) +
    (posLayoutConfig.tableColumns.showTax ? (columnWidths.tax || DEFAULT_POS_COLUMN_WIDTHS.tax) : 0) +
    (columnWidths.total || DEFAULT_POS_COLUMN_WIDTHS.total) +
    (posLayoutConfig.tableColumns.showAttachments ? (columnWidths.attachments || DEFAULT_POS_COLUMN_WIDTHS.attachments) : 0) +
    (posLayoutConfig.tableColumns.showImageThumbnail ? (columnWidths.imageThumbnail || DEFAULT_POS_COLUMN_WIDTHS.imageThumbnail) : 0) +
    (posLayoutConfig.tableColumns.showDeleteButton ? (columnWidths.delete || DEFAULT_POS_COLUMN_WIDTHS.delete) : 0)
  );

  const renderResizeHandle = (colKey: PosColumnKey) => (
    <div
      onMouseDown={(e) => handleResizeMouseDown(colKey, e)}
      onDoubleClick={(e) => handleResetSingleColumn(colKey, e)}
      className={`pos-table-col-resizer transition-colors group/resizer ${
        activeResizingCol === colKey ? 'bg-blue-600/40' : 'hover:bg-blue-500/25'
      }`}
      title="اسحب بالماوس لتكبير أو تصغير العمود كالإكسل (نقر مزدوج للاستعادة)"
    >
      <div
        className={`w-[2px] h-full transition-all ${
          activeResizingCol === colKey
            ? 'bg-blue-700'
            : 'bg-transparent group-hover/resizer:bg-blue-600'
        }`}
      />
    </div>
  );

  const [isLayoutDesignerOpen, setIsLayoutDesignerOpen] = useState<boolean>(false);

  const isCurrentUserAdmin = Boolean(
    currentUser?.roleId === 'role-admin' ||
    currentUser?.id === 'usr-1' ||
    currentUser?.email === 'admin@example.invalid' ||
    currentUser?.email === 'press@example.invalid'
  );

  const handleSavePosLayoutConfig = (newConfig: PosLayoutConfig) => {
    const safeConfig = newConfig && typeof newConfig === 'object' ? newConfig : DEFAULT_POS_LAYOUT_CONFIG;
    setPosLayoutConfig(safeConfig);
    savePosLayoutConfig(safeConfig, currentUser?.id);

    // If current user is system administrator, update system default baseline
    if (isCurrentUserAdmin) {
      updateSettings({
        defaultPosLayout: safeConfig,
        userScreenConfigs: {
          ...(settings.userScreenConfigs || {}),
          [currentUser?.id || 'usr-1']: {
            ...(settings.userScreenConfigs?.[currentUser?.id || 'usr-1'] || {}),
            posLayout: safeConfig
          }
        }
      });
    } else if (currentUser?.id) {
      updateSettings({
        userScreenConfigs: {
          ...(settings.userScreenConfigs || {}),
          [currentUser.id]: {
            ...(settings.userScreenConfigs?.[currentUser.id] || {}),
            posLayout: safeConfig
          }
        }
      });
    }
  };

  const handleApplyAsSystemDefault = (layoutToApply: PosLayoutConfig) => {
    const safeConfig = layoutToApply && typeof layoutToApply === 'object' ? layoutToApply : DEFAULT_POS_LAYOUT_CONFIG;
    setPosLayoutConfig(safeConfig);
    savePosLayoutConfig(safeConfig, currentUser?.id);
    
    updateSettings({
        defaultPosLayout: safeConfig,
      defaultPosButtons: posButtons,
      defaultPosColumnWidths: columnWidths,
      userScreenConfigs: {
        ...(settings.userScreenConfigs || {}),
        [currentUser?.id || 'usr-1']: {
          ...(settings.userScreenConfigs?.[currentUser?.id || 'usr-1'] || {}),
          posLayout: safeConfig,
          posButtons: posButtons,
          posColumnWidths: columnWidths
        }
      }
    });
  };

  const handleResetToAdminDefaults = () => {
    const adminLayout = settings?.defaultPosLayout || DEFAULT_POS_LAYOUT_CONFIG;
    const adminButtons = (settings?.defaultPosButtons || DEFAULT_POS_BUTTONS).map(normalizeCoreShortcut);
    const adminWidths = settings?.defaultPosColumnWidths || DEFAULT_POS_COLUMN_WIDTHS;

    setPosLayoutConfig(adminLayout);
    setPosButtons(adminButtons);
    setColumnWidths(adminWidths);

    savePosLayoutConfig(adminLayout, currentUser?.id);
    savePosCustomButtons(adminButtons, currentUser?.id);
    savePosColumnWidths(adminWidths, currentUser?.id);

    if (currentUser?.id) {
      updateSettings({
        userScreenConfigs: {
          ...(settings.userScreenConfigs || {}),
          [currentUser.id]: {
            ...(settings.userScreenConfigs?.[currentUser.id] || {}),
            posLayout: adminLayout,
            posButtons: adminButtons,
            posColumnWidths: adminWidths
          }
        }
      });
    }
  };

  const handleToggleLayoutSection = (key: keyof PosLayoutConfig) => {
    setPosLayoutConfig(prev => {
      const base = prev || DEFAULT_POS_LAYOUT_CONFIG;
      const updated = {
        ...base,
        [key]: !base[key]
      };
      savePosLayoutConfig(updated, currentUser?.id);
      return updated;
    });
  };

  const handleSavePosButtons = (inputButtons: PosCustomButton[]) => {
    const newButtons = inputButtons.map(normalizeCoreShortcut);
    setPosButtons(newButtons);
    savePosCustomButtons(newButtons, currentUser?.id);
    if (isCurrentUserAdmin) {
      updateSettings({
        defaultPosButtons: newButtons,
        userScreenConfigs: {
          ...(settings.userScreenConfigs || {}),
          [currentUser?.id || 'usr-1']: {
            ...(settings.userScreenConfigs?.[currentUser?.id || 'usr-1'] || {}),
            posButtons: newButtons
          }
        }
      });
    } else if (currentUser?.id) {
      updateSettings({
        userScreenConfigs: {
          ...(settings.userScreenConfigs || {}),
          [currentUser.id]: {
            ...(settings.userScreenConfigs?.[currentUser.id] || {}),
            posButtons: newButtons
          }
        }
      });
    }
  };

  // Live in-place button reordering (swap with adjacent button)
  const handleMoveButtonInLive = (buttonId: string, direction: 'left' | 'right') => {
    setPosButtons(prev => {
      const targetBtn = prev.find(b => b.id === buttonId);
      if (!targetBtn) return prev;

      const sectionButtons = prev
        .filter(b => b.location === targetBtn.location)
        .sort((a, b) => a.order - b.order);

      const currentIndex = sectionButtons.findIndex(b => b.id === buttonId);
      if (currentIndex === -1) return prev;

      // In RTL display: 'right' means towards beginning (previous in list), 'left' means towards end (next in list)
      const targetIndex = direction === 'right' ? currentIndex - 1 : currentIndex + 1;
      if (targetIndex < 0 || targetIndex >= sectionButtons.length) return prev;

      const reordered = [...sectionButtons];
      const temp = reordered[currentIndex];
      reordered[currentIndex] = reordered[targetIndex];
      reordered[targetIndex] = temp;

      const updatedSection = reordered.map((btn, idx) => ({ ...btn, order: idx + 1 }));
      const others = prev.filter(b => b.location !== targetBtn.location);
      const combined = [...others, ...updatedSection];
      savePosCustomButtons(combined, currentUser?.id);
      return combined;
    });
  };

  const handleDeleteButtonInLive = (buttonId: string) => {
    if (confirm('هل ترغب في إخفاء أو حذف هذا الزر من الواجهة؟')) {
      setPosButtons(prev => {
        const filtered = prev.filter(b => b.id !== buttonId);
        savePosCustomButtons(filtered, currentUser?.id);
        return filtered;
      });
    }
  };

  // Dynamic Button Action Dispatcher
  const handleExecuteButtonAction = async (button: PosCustomButton) => {
    switch (button.actionType) {
      case 'save_invoice':
        handleSaveInvoice('none', true);
        break;
      case 'save_and_print':
        handleSaveInvoice('prompt', true);
        break;
      case 'save_and_print_a4_custom':
        handleSaveInvoice('a4-custom-direct', true);
        break;
      case 'quick_pay_cash':
        handleQuickPayCash('none');
        break;
      case 'pay_cash_and_print':
        handleQuickPayCash('thermal-direct');
        break;
      case 'pay_cash_and_print_a4_custom':
        handleQuickPayCash('a4-custom-direct');
        break;
      case 'quick_pay_card':
        handleQuickPayCard('prompt');
        break;
      case 'hold_invoice':
        handleHoldInvoice();
        break;
      case 'held_invoices_list':
        setIsHeldInvoicesOpen(true);
        break;
      case 'new_invoice':
        handleStartNewInvoice();
        break;
      case 'clear_invoice':
        handleClearInvoice();
        break;
      case 'nav_first':
        handleNavFirst();
        break;
      case 'nav_prev':
        handleNavPrev();
        break;
      case 'nav_next':
        handleNavNext();
        break;
      case 'nav_last':
        handleNavLast();
        break;
      case 'delete_invoice':
        if(!hasPermission('soft_delete')){alert('لا تملك صلاحية حذف الفواتير.');break;}
        if(!editingPosInvoiceId){alert('افتح الفاتورة المطلوب حذفها أولاً.');break;}
        if(await deleteInvoice(editingPosInvoiceId)){
          handleClearInvoiceDirect(true);
          posSound.beep();
        }
        break;
      case 'refresh_data':
        window.location.reload();
        break;
      case 'search_invoices':
        setIsInvoicesReviewOpen(true);
        break;
      case 'open_deleted_invoices':
        setIsDeletedInvoicesOpen(true);
        break;
      case 'open_customer_ledger':
        setIsCustomerLedgerOpen(true);
        break;
      case 'open_favorite_drawer':
        setIsFavoritesOpen(true);
        break;
      case 'open_item_search':
        setIsItemSearchOpen(true);
        break;
      case 'open_calculator':
        setIsCalculatorOpen(true);
        break;
      case 'open_camera_scanner':
        setIsInlineCameraOpen(prev => !prev);
        break;
      case 'open_cash_drawer':
        posSound.playCashBeep();
        alert('تم فتح درج النقدية بنجاح ⛁');
        break;
      case 'quick_discount_percent': {
        const pct = Number(button.actionPayload) || 5;
        setDiscountType('percent');
        setOverallDiscount(pct);
        posSound.beep();
        break;
      }
      case 'quick_discount_amount': {
        const amt = Number(button.actionPayload) || 10;
        setDiscountType('amount');
        setOverallDiscount(amt);
        posSound.beep();
        break;
      }
      case 'insert_item': {
        const it = inventory.find(i => i.id === button.actionPayload);
        if (it) {
          posSound.playCashBeep();
          handleAddItemToTable(it);
        }
        break;
      }
      case 'sound_test':
        posSound.playCashBeep();
        break;
      case 'open_invoice_details':
        handleOpenInvoiceDetailsPreview();
        break;
      case 'open_daily_invoices':
        setDailyListMode('sales');
        setIsDailyInvoicesOpen(open => dailyListMode==='sales'?!open:true);
        break;
      case 'add_delivery_service':
        handleAddDeliveryServiceLine();
        break;
      default:
        console.log('Action type not mapped:', button.actionType);
    }
  };

  // Owner-private PostgreSQL is authoritative. Device cache is only a fallback.
  const heldCacheKey='pos_held_private_cache_v1_'+String(currentUser?.id||'none');
  const [heldInvoices,setHeldInvoices]=useState<HeldInvoiceData[]>([]);
  const [heldLoading,setHeldLoading]=useState(true);
  const [heldBusy,setHeldBusy]=useState(false);
  const heldOperationRef=useRef(false);
  const refreshHolds=useRef<(()=>void)|null>(null);
  const heldGeneration=useRef(0);

  useEffect(()=>{
    let active=true,refreshing=false,rerun=false;
    const refresh=async()=>{
      if(!active||refreshing||heldOperationRef.current)return;
      if(!currentUser?.id){if(active)setHeldLoading(false);return;}
      refreshing=true;
      const generation=heldGeneration.current;
      const current=()=>active&&generation===heldGeneration.current&&!heldOperationRef.current;
      try{
        const cached=await readLocalHeldCache<HeldInvoiceData>(heldCacheKey);
        if(!current())return;
        setHeldInvoices(cached);
        setHeldLoading(false);
        if(!navigator.onLine||localStorage.getItem('accounting_is_local_only_mode')==='true')return;
        let remote=await listCentralHeldInvoices<HeldInvoiceData>('desktop');
        if(!current())return;
        // Recover locally secured holds after a network error. Every retry
        // reuses the same hold ID and cannot create a second invoice.
        const localPending=await readLocalHeldCache<HeldInvoiceData>(heldCacheKey);
        if(Array.isArray(localPending)){
          let changed=false;
          for(const held of localPending){
            if(!current())return;
            if(!held?.localOnly||!held?.id||!Array.isArray(held.lines)||
               remote.some(r=>r.id===held.id))continue;
            try{
              const confirmed={...held,localOnly:false};
              await saveCentralHeldInvoice('desktop',confirmed);
              changed=true;
            }catch(error){console.warn('Held invoice needs central retry',error);}
          }
          if(changed)remote=await listCentralHeldInvoices<HeldInvoiceData>('desktop');
        }
        // Migrate old local-only holds once; never copy another user's cache.
        if(!current())return;
        const ownerKey='pos_held_legacy_owner_v1';
        const migrationKey='pos_held_migration_done_v1_'+currentUser.id;
        const previousOwner=localStorage.getItem(ownerKey);
        if(!localStorage.getItem(migrationKey)&&(!previousOwner||previousOwner===currentUser.id)){
          const old=JSON.parse(localStorage.getItem('pos_held_invoices')||'[]');
          if(Array.isArray(old)){
            for(const held of old){
              if(!current())return;
              if(!held?.id||!Array.isArray(held.lines)||remote.some(v=>v.id===held.id))continue;
              await saveCentralHeldInvoice('desktop',held as HeldInvoiceData);
            }
          }
          localStorage.setItem(ownerKey,currentUser.id);
          localStorage.setItem(migrationKey,'1');
          remote=await listCentralHeldInvoices<HeldInvoiceData>('desktop');
        }
        // A legacy migration refresh must not discard local pending records.
        if(!current())return;
        const merged=await reconcileLocalHeld(heldCacheKey,remote,cached);
        if(current())setHeldInvoices(merged);
      }catch(error){
        console.warn('PostgreSQL held invoice loading failed',error);
        if(current())try{
          let cached=await readLocalHeldCache<HeldInvoiceData>(heldCacheKey);
          if((!Array.isArray(cached)||!cached.length)&&
             !localStorage.getItem('pos_held_migration_done_v1_'+currentUser.id)){
            const owner=localStorage.getItem('pos_held_legacy_owner_v1');
            if(!owner||owner===currentUser.id)
              cached=JSON.parse(localStorage.getItem('pos_held_invoices')||'[]');
          }
          if(current()&&Array.isArray(cached))setHeldInvoices(cached);
        }catch{}
      }finally{
        refreshing=false;
        if(active)setHeldLoading(false);
        if(active&&rerun){rerun=false;void refresh();}
      }
    };
    refreshHolds.current=()=>{if(refreshing)rerun=true;else void refresh();};
    setHeldLoading(true);
    setHeldInvoices([]);
    void refresh();
    window.addEventListener('online',refresh);
    // The API tunnel may recover while navigator.onLine remains true.
    const retry=window.setInterval(()=>{
      if(!active||refreshing||heldOperationRef.current||!currentUser?.id||!navigator.onLine)return;
      void readLocalHeldCache<HeldInvoiceData>(heldCacheKey).then(rows=>{
        if(active&&rows.some(row=>row.localOnly))void refresh();
      }).catch(error=>console.warn('Local hold retry check failed',error));
    },60000);
    return ()=>{active=false;refreshHolds.current=null;window.clearInterval(retry);window.removeEventListener('online',refresh);};
  },[currentUser?.id,isHeldInvoicesOpen]);


  // Selected customer object
  const currentCustomer = parties.find(p => p.id === selectedCustomerId);

  // Read-only, synchronous snapshot for the top-bar voucher overlays.
  // Neither the invoice editor nor its drafts are unmounted or saved here.
  useEffect(()=>{
    const provideSelectedCustomer=(event:Event)=>{
      const request=(event as CustomEvent<PosVoucherCustomerQuery>).detail;
      if(!request||request.ownerId!==ownerId||typeof request.respond!=='function')return;
      request.respond({
        ownerId,
        targetType:posTargetType,
        partyId:selectedCustomerId,
        ...(posTargetType==='customer'&&subCustomerId?{subCustomerId}: {})
      });
    };
    window.addEventListener(QUERY_POS_VOUCHER_CUSTOMER_EVENT,provideSelectedCustomer);
    return ()=>window.removeEventListener(QUERY_POS_VOUCHER_CUSTOMER_EVENT,provideSelectedCustomer);
  },[ownerId,posTargetType,selectedCustomerId,subCustomerId]);

  // Sync customer code and balance when customer selection changes
  useEffect(() => {
    if (resumedHeldInvoiceIdRef.current) return;
    if (currentCustomer) {
      setCustomerCode(currentCustomer.code || '');
      if (!customerName || customerName === 'عميل كاشير نقدي' || customerName === 'زبون نقدي') {
        setCustomerName(currentCustomer.name);
      }
    }
  }, [selectedCustomerId, currentCustomer]);

  // الرصيد الفعلي التراكمي المحسوب 100% للعميل أو المورد أو الموظف المحدد مباشرة من دفتر العمليات وكشف الحساب
  const activeTargetBalanceInfo = useMemo(() => {
    if (!selectedCustomerId) {
      return {
        balance: 0,
        formattedBalance: '0.00',
        label: subCustomerId ? 'رصيد الفرعي:' : 'الرصيد:',
        statusText: '',
        isDebit: false,
        isCredit: false,
        isZero: true,
        hasTarget: false
      };
    }

    if (posTargetType === 'employee') {
      const emp = employees.find(e => e.id === selectedCustomerId);
      if (!emp) {
        return {
          balance: 0,
          formattedBalance: '0.00',
          label: 'رصيد الموظف:',
          statusText: '',
          isDebit: false,
          isCredit: false,
          isZero: true,
          hasTarget: false
        };
      }
      const trueBal = calculateEmployeeTrueBalance(
        emp,
        vouchers,
        employeeAdvances,
        employeeDeductions,
        employeeIncentives,
        invoices,
        purchases,
        purchaseReturns,
        salesReturns,
        payrollSheets,
        journalEntries,
        debtClearings
      );
      // في كشف الموظف: موجب = مستحق له، سالب = سلف ومسحوبات عليه
      const isDueToEmp = trueBal > 0.005;
      const isOwedByEmp = trueBal < -0.005;
      const absBal = Math.abs(trueBal);
      return {
        balance: trueBal,
        formattedBalance: absBal.toFixed(2),
        label: 'رصيد الموظف:',
        statusText: isDueToEmp ? '(له مستحق)' : isOwedByEmp ? '(عليه سلفة)' : '(خالص)',
        isDebit: isOwedByEmp,
        isCredit: isDueToEmp,
        isZero: Math.abs(trueBal) < 0.01,
        hasTarget: true,
        targetName: emp.name
      };
    }

    if (posTargetType === 'supplier') {
      const supp = parties.find(p => p.id === selectedCustomerId);
      if (!supp) {
        return {
          balance: 0,
          formattedBalance: '0.00',
          label: 'رصيد المورد:',
          statusText: '',
          isDebit: false,
          isCredit: false,
          isZero: true,
          hasTarget: false
        };
      }
      const trueBal = calculatePartyTrueBalance(
        supp,
        invoices,
        vouchers,
        purchases,
        purchaseReturns,
        salesReturns,
        printOrders,
        journalEntries,
        debtClearings
      );
      // في كشف المورد: سالب = دائن له علينا، موجب = مدين لنا عليه
      const isOwedToSupplier = trueBal < -0.005;
      const isDueFromSupplier = trueBal > 0.005;
      const absBal = Math.abs(trueBal);
      return {
        balance: trueBal,
        formattedBalance: absBal.toFixed(2),
        label: 'رصيد المورد:',
        statusText: isOwedToSupplier ? '(له علينا)' : isDueFromSupplier ? '(لنا عليه)' : '(خالص)',
        isDebit: isDueFromSupplier,
        isCredit: isOwedToSupplier,
        isZero: Math.abs(trueBal) < 0.01,
        hasTarget: true,
        targetName: supp.name
      };
    }

    // posTargetType === 'customer'
    if (subCustomerId) {
      const subParty = parties.find(p => p.id === subCustomerId);
      const parentParty = parties.find(p => p.id === selectedCustomerId);
      const targetParty = subParty || parentParty;
      if (targetParty) {
        const trueBal = calculatePartyTrueBalance(
          targetParty,
          invoices,
          vouchers,
          purchases,
          purchaseReturns,
          salesReturns,
          printOrders,
          journalEntries,
          debtClearings,
          subCustomerId,
          parties.filter(p => p.isSubCustomer)
        );
        const isCustomerDebit = trueBal > 0.005;
        const isCustomerCredit = trueBal < -0.005;
        const absBal = Math.abs(trueBal);
        return {
          balance: trueBal,
          formattedBalance: absBal.toFixed(2),
          label: 'رصيد الفرعي:',
          statusText: isCustomerDebit ? '(عليه دين)' : isCustomerCredit ? '(له رصيد)' : '(خالص)',
          isDebit: isCustomerDebit,
          isCredit: isCustomerCredit,
          isZero: Math.abs(trueBal) < 0.01,
          hasTarget: true,
          targetName: subParty?.name || ''
        };
      }
    }

    // عميل رئيسي
    const cust = parties.find(p => p.id === selectedCustomerId);
    if (!cust) {
      return {
        balance: 0,
        formattedBalance: '0.00',
        label: 'الرصيد:',
        statusText: '',
        isDebit: false,
        isCredit: false,
        isZero: true,
        hasTarget: false
      };
    }

    const trueBal = calculatePartyTrueBalance(
      cust,
      invoices,
      vouchers,
      purchases,
      purchaseReturns,
      salesReturns,
      printOrders,
      journalEntries,
      debtClearings
    );
    const isCustomerDebit = trueBal > 0.005;
    const isCustomerCredit = trueBal < -0.005;
    const absBal = Math.abs(trueBal);
    return {
      balance: trueBal,
      formattedBalance: absBal.toFixed(2),
      label: 'الرصيد:',
      statusText: isCustomerDebit ? '(عليه دين)' : isCustomerCredit ? '(له رصيد)' : '(خالص)',
      isDebit: isCustomerDebit,
      isCredit: isCustomerCredit,
      isZero: Math.abs(trueBal) < 0.01,
      hasTarget: true,
      targetName: cust.name
    };
  }, [
    selectedCustomerId,
    subCustomerId,
    posTargetType,
    parties,
    employees,
    invoices,
    vouchers,
    purchases,
    purchaseReturns,
    salesReturns,
    printOrders,
    journalEntries,
    debtClearings,
    employeeAdvances,
    employeeDeductions,
    employeeIncentives,
    payrollSheets
  ]);

  // Financial Calculations
  // Subtotal is the gross amount before line and invoice-level discounts.
  // line.total is already net and must never be used as gross a second time.
  const operationRows:CashierRow[]=tableLines.filter(l=>!!l.itemName.trim()||l.unitPrice>0||l.total>0).map(l=>({itemId:l.inventoryItemId||'',itemName:l.itemName,quantity:l.quantity,unitPrice:l.unitPrice,discount:l.discount,notes:l.notes,unit:l.unit,itemCode:l.itemCode,barcode:l.barcode,hasDimensions:l.hasDimensions,length:l.length,width:l.width,count:l.count}));
  const operationCalc=useMemo(()=>{try{if(operation==='purchase')return calculateCashierPurchase(operationRows,taxEnabled?taxRate:0,overallDiscount,discountType,additionalCharges);if(isReturnOperation&&returnSource)return cashierReturnQuote(operation,returnSource,priorSalesReturns,priorPurchaseReturns,stockMovements,operationRows.filter(r=>r.quantity>0));return null;}catch{return null;}},[operation,returnSource,tableLines,taxEnabled,taxRate,overallDiscount,discountType,additionalCharges,priorSalesReturns,priorPurchaseReturns,stockMovements]);
  const saleSubtotal = useMemo(() => {
    return Number(tableLines.reduce((sum, line) =>
      sum + (Number(line.quantity) || 0) * (Number(line.unitPrice) || 0), 0).toFixed(2));
  }, [tableLines]);

  const calculatedSubtotal=operation==='sale'?saleSubtotal:operation==='purchase'?(operationCalc&&'gross' in operationCalc?operationCalc.gross:saleSubtotal):operationCalc?.subtotal||0;
  const activeTableLines = useMemo(() => {
    return tableLines.filter(l => ((l.itemName || '').trim() !== '') || l.unitPrice > 0 || l.total > 0);
  }, [tableLines]);

  const activeItemsCount = activeTableLines.length;

  const totalPiecesCount = useMemo(() => {
    return activeTableLines.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
  }, [activeTableLines]);

  const saleDiscounts = useMemo(() => saleDiscountAmounts(tableLines,calculatedSubtotal,overallDiscount,discountType),[calculatedSubtotal,overallDiscount,discountType,tableLines]);
  const saleDiscountTotal=saleDiscounts.discountTotal;

  const calculatedDiscountTotal=operation==='sale'?saleDiscountTotal:operation==='purchase'&&operationCalc&&'discountTotal' in operationCalc?operationCalc.discountTotal:0;
  const effectiveTaxRate = isReturnOperation?(returnSource?.taxRate||0):taxEnabled ? taxRate : 0;
  const netBeforeTax = Math.max(0, calculatedSubtotal - calculatedDiscountTotal);
  
  const saleTaxAmount = useMemo(() => {
    if (effectiveTaxRate > 0) {
      return Number(((netBeforeTax * effectiveTaxRate) / 100).toFixed(2));
    }
    // إذا لم تكن هناك ضريبة عامة، يتم حساب مجموع ضرائب البنود
    return tableLines.reduce((acc, line) => acc + (Number(line.tax) || 0), 0);
  }, [effectiveTaxRate, netBeforeTax, tableLines]);

  const calculatedTaxAmount=operation==='sale'?saleTaxAmount:operationCalc?.taxAmount||0;
  const calculatedTotalAmount = operation==='sale'?Number((netBeforeTax + calculatedTaxAmount + additionalCharges).toFixed(2)):operationCalc?.totalAmount||0;

  // Calculate Cash and Bank Payments in Base Currency (₪)
  const numCashAmount = parseFloat(cashAmountInput) || 0;
  const numCashRate = cashCurrencyCode==='ILS'?1:cashExchangeRate > 0 ? cashExchangeRate : 1.0;
  const cashPaidBase = Number((numCashAmount * numCashRate).toFixed(2));

  const numBankAmount = parseFloat(bankAmountInput) || 0;
  const numBankRate = bankCurrencyCode==='ILS'?1:bankExchangeRate > 0 ? bankExchangeRate : 1.0;
  const bankPaidBase = Number((numBankAmount * numBankRate).toFixed(2));

  const invoiceRate = selectedCurrencyCode === 'ILS' ? 1 : (customExchangeRate > 0 ? customExchangeRate : 1);
  const calculatedTotalBase = Number((calculatedTotalAmount * invoiceRate).toFixed(2));
  // A uniquely matched imported full payment follows the native sale calculator.
  useEffect(()=>{
    if(!excelCashierOrigin?.autoPaymentLeg||excelCashierOrigin.committedInvoiceId)return;
    const cash=excelCashierOrigin.autoPaymentLeg==='cash';
    const amount=String(Number((Math.max(0,calculatedTotalBase)/(cash?numCashRate:numBankRate)).toFixed(2)));
    setCashAmountInput(cash?amount:'0');setBankAmountInput(cash?'0':amount);
  },[excelCashierOrigin?.draftId,excelCashierOrigin?.autoPaymentLeg,excelCashierOrigin?.committedInvoiceId,calculatedTotalBase,numCashRate,numBankRate]);
  const releaseExcelAutoPayment=(reviewResolved=false)=>setExcelCashierOrigin(origin=>origin?{...origin,autoPaymentLeg:undefined,matchedTreasuryStatus:reviewResolved?undefined:origin.matchedTreasuryStatus}:origin);
  const parsedPaidBase = Number((cashPaidBase + bankPaidBase).toFixed(2));
  const parsedPaidAmount = Number((parsedPaidBase / invoiceRate).toFixed(2));
  const calculatedRemaining = Math.max(0, Number((calculatedTotalAmount - parsedPaidAmount).toFixed(2)));

  const currentPaymentStatus = computeInvoicePaymentStatus({
    totalAmount: calculatedTotalAmount,
    paidAmount: parsedPaidAmount,
    remainingAmount: calculatedRemaining,
    cashPaidAmount: cashPaidBase,
    bankPaidAmount: bankPaidBase,
    paymentMethod: parsedPaidAmount <= 0 ? 'credit' : (bankPaidBase > 0 ? 'card' : 'cash'),
  });
  const currentPaymentStatusMeta = getInvoicePaymentStatusMeta(currentPaymentStatus);

  // Quick Action Helpers - زر كامل يضع قيمة المتبقي مع الاحتفاظ بأي قيمة دفع أخرى موجودة
  const handleQuickFullCash = () => {
    releaseExcelAutoPayment(true);
    // 1. حساب المبلغ المدفوع بالبنك حالياً بالعملة الأساسية (الشيكل)
    const currentBankAmount = parseFloat(bankAmountInput) || 0;
    const bRate = numBankRate;
    const currentBankPaidBase = Number((currentBankAmount * bRate).toFixed(2));

    // 2. حساب المبلغ المتبقي بعد خصم أي مدفوعات بنكية سابقة
    const remainingBase = Math.max(0, Number((calculatedTotalBase - currentBankPaidBase).toFixed(2)));

    // 3. تحويل المبلغ المتبقي لعملة الدفع النقدي المختارة
    const cRate = numCashRate;
    const reqCash = Number((remainingBase / cRate).toFixed(2));

    // 4. تعيين المتبقي في خانة الدفع النقدي مع الاحتفاظ بالدفع البنكي كما هو دون تصفيره
    setCashAmountInput(String(reqCash));
    if(excelCashierOrigin&&currentBankAmount===0)setExcelCashierOrigin(o=>o?{...o,autoPaymentLeg:'cash',matchedTreasuryStatus:undefined}:o);

    // 5. تحديد طريقة الدفع المناسبة
    if (currentBankAmount > 0 && reqCash > 0) {
      setPaymentMethod('split');
    } else if (reqCash > 0) {
      setPaymentMethod('cash');
    } else if (currentBankAmount > 0) {
      setPaymentMethod('card');
    } else {
      setPaymentMethod('cash');
    }
  };

  const handleQuickFullBank = () => {
    releaseExcelAutoPayment(Boolean(bankTreasuryCode));
    // 1. حساب المبلغ المدفوع نقداً حالياً بالعملة الأساسية (الشيكل)
    const currentCashAmount = parseFloat(cashAmountInput) || 0;
    const cRate = numCashRate;
    const currentCashPaidBase = Number((currentCashAmount * cRate).toFixed(2));

    // 2. حساب المبلغ المتبقي بعد خصم أي مدفوعات نقدية سابقة
    const remainingBase = Math.max(0, Number((calculatedTotalBase - currentCashPaidBase).toFixed(2)));

    // 3. تحويل المبلغ المتبقي لعملة الدفع البنكي المختارة
    const bRate = numBankRate;
    const reqBank = Number((remainingBase / bRate).toFixed(2));

    // 4. تعيين المتبقي في خانة الدفع البنكي مع الاحتفاظ بالدفع النقدي كما هو دون تصفيره
    setBankAmountInput(String(reqBank));
    if(excelCashierOrigin&&currentCashAmount===0&&bankTreasuryCode)setExcelCashierOrigin(o=>o?{...o,autoPaymentLeg:'bank',matchedTreasuryStatus:'matched'}:o);

    // 5. تحديد طريقة الدفع المناسبة
    if (currentCashAmount > 0 && reqBank > 0) {
      setPaymentMethod('split');
    } else if (reqBank > 0) {
      setPaymentMethod('card');
    } else if (currentCashAmount > 0) {
      setPaymentMethod('cash');
    } else {
      setPaymentMethod('card');
    }
  };

  const handleQuickCredit = () => {
    releaseExcelAutoPayment(true);
    setCashAmountInput('0');
    setBankAmountInput('0');
    setPaymentMethod('credit');
  };

  // Quantity and Area Totals for table footer (synced with active lines)
  const totalItemsCount = activeItemsCount;

  // Formula to calculate row values based on user specifications:
  // حساب الأبعاد
  // إذا كان الصنف يحتاج أبعاداً:
  // الكمية = الطول × العرض × العدد
  // مثال: 2 متر × 3 متر × 2 = 12 متر مربع. إذا كان السعر 25: 12 × 25 = 300.
  // أما الصنف العادي فيستخدم كمية مباشرة.
  const calculateLineValues = useCallback((
    hasDimensions: boolean,
    length: number,
    width: number,
    count: number,
    rawQuantity: number,
    unitPrice: number,
    discount: number = 0,
    lineTax?: number
  ) => {
    let effectiveQuantity = Number(rawQuantity) || 1;
    if (hasDimensions) {
      const l = Number(length) || 0;
      const w = Number(width) || 0;
      const c = Number(count) || 1;
      effectiveQuantity = Number((l * w * c).toFixed(3));
    }

    const price = Number(unitPrice) || 0;
    const subtotal = effectiveQuantity * price;
    const lineDiscount = Number(discount) || 0;
    const net = Math.max(0, subtotal - lineDiscount);
    const lineTaxRate = taxEnabled ? taxRate : 0;
    const calculatedTax = lineTax !== undefined ? lineTax : Number(((net * lineTaxRate) / 100).toFixed(2));
    const total = Number((net + calculatedTax).toFixed(2));

    return {
      quantity: effectiveQuantity,
      subtotal: Number(subtotal.toFixed(2)),
      tax: calculatedTax,
      total
    };
  }, [taxEnabled, taxRate]);

  const calculateLineTotal = (
    length: number,
    width: number,
    qty: number,
    price: number,
    count: number = 1,
    hasDimensions: boolean = false,
    discount: number = 0,
    tax: number = 0
  ) => {
    return calculateLineValues(hasDimensions, length, width, count, qty, price, discount, tax).total;
  };

  // Add new empty row
  const handleAddNewRow = () => {
    const newLine: PosTableLine = {
      id: generateUniqueLineId(),
      itemCode: '',
      barcode: '',
      itemName: '',
      description: '',
      notes: '',
      hasDimensions: false,
      length: 0,
      width: 0,
      count: 1,
      quantity: 1,
      unit: 'حبة',
      unitPrice: 0,
      discount: 0,
      tax: 0,
      total: 0,
      attachments: []
    };
    setTableLines(prev => [...prev, newLine]);
    setActiveRowId(newLine.id);
    return newLine.id;
  };

  // Current customer object for lookup
  const selectedCustomerObj = useMemo(() => {
    return parties.find(p => p.id === selectedCustomerId) || null;
  }, [parties, selectedCustomerId]);

  const isCashCustomer = useMemo(() => {
    return isCashCustomerParty(selectedCustomerObj || selectedCustomerId, customerCode, customerName);
  }, [selectedCustomerObj, selectedCustomerId, customerCode, customerName]);

  const effectivePricingCustomerId = useMemo(() => {
    if (posTargetType !== 'customer') return undefined;
    if (isCashCustomer) return undefined;
    if (subCustomerId) return subCustomerId;
    return selectedCustomerId || undefined;
  }, [posTargetType, isCashCustomer, subCustomerId, selectedCustomerId]);

  const effectivePricingCustomerObj = useMemo(() => {
    if (isCashCustomer) return null;
    const custId = effectivePricingCustomerId || selectedCustomerId;
    if (!custId && !customerName) return null;
    return parties.find(p => 
      (custId && p.id === custId) ||
      (custId && p.code && p.code.toLowerCase() === custId.toLowerCase()) ||
      (customerName && p.name && p.name.trim().toLowerCase() === customerName.trim().toLowerCase())
    ) || null;
  }, [isCashCustomer, parties, effectivePricingCustomerId, selectedCustomerId, customerName]);

  // Helper to look up the last sale price for a registered customer for an item strictly from previous sales invoices
  const getLastSalePriceForCustomer = useCallback((itemId: string, custIdentifier?: string): number | undefined => {
    if (!custIdentifier || isCashCustomer) return undefined;
    const targetParty = parties.find(p =>
      p.id === custIdentifier ||
      (p.code && p.code.toLowerCase() === custIdentifier.toLowerCase()) ||
      (p.name && p.name.trim().toLowerCase() === custIdentifier.trim().toLowerCase())
    );
    if (!targetParty || isCashCustomerParty(targetParty)) return undefined;
    const targetId = targetParty.id;
    const targetName = targetParty.name.trim().toLowerCase();

    for (let i = 0; i < invoices.length; i++) {
      const inv = invoices[i];
      if (inv.status === 'deleted' || inv.status === 'cancelled') continue;
      const isTargetCust = (inv.customerId && inv.customerId === targetId) || (inv.customerName && inv.customerName.trim().toLowerCase() === targetName);
      if (!isTargetCust) continue;
      const matchLine = inv.items?.find(it => it.itemId === itemId || it.inventoryItemId === itemId || (it.barcode && matchItemByBarcode({ barcode: it.barcode } as any, it.barcode)));
      if (matchLine && typeof matchLine.unitPrice === 'number' && matchLine.unitPrice > 0) {
        return matchLine.unitPrice;
      }
    }
    return undefined;
  }, [invoices, parties, isCashCustomer]);

  // Compute item effective price honoring customer special prices & pricing tier
  const getItemEffectivePrice = useCallback((item: InventoryItem, tier: string = pricingTier): number => {
    if(operation==='purchase')return cashierPurchasePrice(item,selectedCurrencyCode==='ILS'?1:customExchangeRate);
    if(isReturnOperation)return returnAvailability?.available.find(r=>r.itemId===item.id)?.unitPrice||0;
    if (isCashCustomer) {
      const res = getItemPriceForCustomer(item, undefined, tier as any);
      return res.price;
    }
    const targetCustomerIdentifier = effectivePricingCustomerId || selectedCustomerId || customerName;
    const res = getItemPriceForCustomer(item, targetCustomerIdentifier, tier as any);

    // If the customer does NOT have an explicit special price, and "استخدام آخر سعر" checkbox is checked:
    if (!res.isSpecialPrice && useLastCustomerPrice) {
      const lastPrice = getLastSalePriceForCustomer(item.id, targetCustomerIdentifier);
      if (lastPrice !== undefined && lastPrice > 0) {
        return lastPrice;
      }
    }

    return res.price;
  }, [operation,isReturnOperation,returnAvailability,selectedCurrencyCode,customExchangeRate,isCashCustomer, getItemPriceForCustomer, effectivePricingCustomerId, selectedCustomerId, customerName, pricingTier, useLastCustomerPrice, getLastSalePriceForCustomer]);

  // Historical invoice prices are snapshots, never linked to today's master price.
  const preserveInvoicePrices=()=>Boolean(currentEditingInvoiceIdRef.current || editingPosInvoiceId || resumedHeldInvoiceIdRef.current);

  // Apply customer specific pricing to all lines currently in the table
  const applyCustomerPricingToLines = useCallback((
    customer: Party | null | undefined,
    currentLines: PosTableLine[],
    tierOverride?: 'retail' | 'wholesale' | 'special',
    forceUseLastPrice?: boolean
  ): PosTableLine[] => {
    if (operation!=='sale'||preserveInvoicePrices()) return currentLines;
    const activeTier = tierOverride || pricingTier;
    const isCustomerCash = isCashCustomerParty(customer || selectedCustomerId, customerCode, customerName);
    const targetCustId = isCustomerCash ? undefined : (customer?.id || customer?.name || effectivePricingCustomerId || selectedCustomerId);
    const shouldCheckLastPrice = !isCustomerCash && (forceUseLastPrice !== undefined ? forceUseLastPrice : useLastCustomerPrice);

    return currentLines.map(line => {
      const item = inventory.find(i => 
        (line.inventoryItemId && i.id === line.inventoryItemId) || 
        (line.barcode && matchItemByBarcode(i, line.barcode)) || 
        i.name === line.itemName
      );
      if (!item) return line;
      // Source or manually agreed prices survive customer switches. Only
      // catalog-generated prices are recalculated for a new customer.
      if(excelCashierOrigin&&
        (line.excelPriceOrigin==='excel'||line.excelPriceOrigin==='manual'))return line;

      let effectivePrice = item.sellingPrice;
      if (isCustomerCash) {
        const res = getItemPriceForCustomer(item, undefined, activeTier);
        effectivePrice = res.price;
      } else {
        const res = getItemPriceForCustomer(item, targetCustId, activeTier, customer??undefined);
        effectivePrice = res.price;
        if (!res.isSpecialPrice && shouldCheckLastPrice) {
          const lastPrice = getLastSalePriceForCustomer(item.id, targetCustId);
          if (lastPrice !== undefined && lastPrice > 0) {
            effectivePrice = lastPrice;
          }
        }
      }

      const calc = calculateLineValues(
        line.hasDimensions,
        Number(line.length) || 0,
        Number(line.width) || 0,
        Number(line.count) || 1,
        Number(line.quantity) || 1,
        effectivePrice,
        Number(line.discount) || 0,
        (taxEnabled && taxRate > 0) ? undefined : line.tax
      );

      return {
        ...line,
        inventoryItemId: item.id,
        unitPrice: effectivePrice,
        ...(excelCashierOrigin?{excelPriceOrigin:'catalog' as const}:{}),
        quantity: calc.quantity,
        tax: calc.tax,
        total: calc.total
      };
    });
  }, [operation,inventory, pricingTier, calculateLineValues, getItemPriceForCustomer, effectivePricingCustomerId, selectedCustomerId, taxEnabled, taxRate, customerCode, customerName, useLastCustomerPrice, getLastSalePriceForCustomer, editingPosInvoiceId]);

  // Re-evaluate line prices automatically whenever customer changes across POS (only during new sales when customer is manually switched, never when editing/loading an existing invoice)
  const isInvoiceLoadingRef = useRef<boolean>(false);
  const prevPricingCustIdRef = useRef(effectivePricingCustomerId);
  useEffect(() => {
    if (resumedHeldInvoiceIdRef.current || isInvoiceLoadingRef.current || editingPosInvoiceId || currentEditingInvoiceIdRef.current) {
      prevPricingCustIdRef.current = effectivePricingCustomerId;
      return;
    }
    if (prevPricingCustIdRef.current !== effectivePricingCustomerId) {
      prevPricingCustIdRef.current = effectivePricingCustomerId;
      if (tableLines.length > 0) {
        setTableLines(prev => applyCustomerPricingToLines(effectivePricingCustomerObj, prev));
      }
    }
  }, [effectivePricingCustomerId, effectivePricingCustomerObj, applyCustomerPricingToLines, tableLines.length, editingPosInvoiceId]);

  // Catalogs can arrive AFTER Excel's draft editor opens. Resolve a unique
  // registered item and its customer-specific price without replacing text in
  // the focused input or changing any manually/source-priced line.
  useEffect(()=>{
    if(!excelCashierOrigin||!inventory.length)return;
    setTableLines(prev=>{
      let changed=false;
      const next=prev.map(line=>{
        if(!line.itemName.trim()||line.excelPriceOrigin!=='catalog')return line;
        const match=inventory.find(i=>i.id===line.inventoryItemId)||
          inventory.find(i=>Boolean(line.itemCode)&&i.code===line.itemCode)||
          resolveRegisteredNameInput(line.itemName,inventory).match;
        if(!match)return line;
        const item=inventory.find(i=>i.id===match.id);
        if(!item)return line;
        const newPrice=getItemEffectivePrice(item);
        if(!Number.isFinite(newPrice)||newPrice<0)return line;
        if(line.inventoryItemId===item.id&&line.unitPrice===newPrice)return line;
        changed=true;
        const calc=calculateLineValues(line.hasDimensions,
          Number(line.length)||0,Number(line.width)||0,
          Number(line.count)||1,Number(line.quantity)||1,
          newPrice,Number(line.discount)||0,line.tax);
        return {...line,inventoryItemId:item.id,itemCode:item.code||line.itemCode,
          barcode:item.barcode||line.barcode,
          unit:item.unit||line.unit,unitPrice:newPrice,
          quantity:calc.quantity,total:calc.total,tax:calc.tax};
      });
      return changed?next:prev;
    });
  },[excelCashierOrigin?.draftId,inventory,getItemEffectivePrice,calculateLineValues]);

  // All cashier overlays share the same focus and scanner lifecycle.
  const cashierOverlayOpen=Boolean(cashCustomerNotice || (invoiceOpen&&invoiceOpen.phase!=='checking') || selectedInvoiceForPrint || leaveTargetTab || newInvoiceConfirmation || draftRestoreCandidate || partyDialog ||
    isQuickAddOpen || isDraftQueueOpen || isItemSearchOpen || isCameraScannerOpen || isInlineCameraOpen || isHeldInvoicesOpen ||
    isInvoicesReviewOpen || isPriceEditOpen || isCustomerLedgerOpen || isSpecialPricesModalOpen || isAddPartyModalOpen ||
    isButtonCustomizerOpen || isLayoutDesignerOpen || isDeletedInvoicesOpen || isAuditLogModalOpen ||
    isCalculatorOpen || isRequisitionOpen || isFavoritesOpen || activeLineForAttachments ||
    activeHeaderSubModal || isAddPartyModalOpen);
  const overlayWasOpenRef=useRef(false);
  React.useLayoutEffect(()=>{
    const closed=overlayWasOpenRef.current&&!cashierOverlayOpen;
    overlayWasOpenRef.current=cashierOverlayOpen;
    if(cashierOverlayOpen){
      focusReturnPendingRef.current=true;
      return;
    }
    if(!closed&&!focusReturnPendingRef.current)return;
    // Some modals unmount before their async Save finishes. Wait until the
    // write settles, and never focus an input behind another visible dialog.
    if(isPostingCloudInvoice||posSaveUiInFlightRef.current||heldBusy)return;
    const frame=requestAnimationFrame(()=>{
      const modalVisible=Boolean(document.querySelector(
        '[aria-modal="true"], [data-receipt-voucher-modal="true"], .account-transfer-overlay'
      ));
      if(!cashierReturnAllowed({
        foreground:document.hasFocus(),modalOpen:modalVisible,
        posting:isPostingCloudInvoice||posSaveUiInFlightRef.current||heldBusy
      }))return;
      const active=document.activeElement;
      if(active instanceof HTMLElement&&cashierEntryRef.current?.contains(active)&&
         active.matches('input:not([disabled]):not([readonly]),textarea:not([disabled]):not([readonly])')){
        focusReturnPendingRef.current=false;
        return;
      }
      sidebarInteractionRef.current=false;
      setDailyFocusRequest(value=>value+1);
    });
    return()=>cancelAnimationFrame(frame);
  },[cashierOverlayOpen,isPostingCloudInvoice,heldBusy]);

  // A native PDF/print window can temporarily own Windows keyboard focus.
  // Resume only after the actual cashier window is foreground again. The
  // customer-display controller also signals this after opening or closing
  // its second-screen view, without requesting a new accounting operation.
  useEffect(()=>{
    const resume=()=>{
      if(!focusReturnPendingRef.current || cashierOverlayOpen || activeHeaderSubModal ||
         isPostingCloudInvoice || posSaveUiInFlightRef.current || heldBusy)return;
      requestAnimationFrame(()=>{
        if(!cashierReturnAllowed({
          foreground:document.hasFocus(),
          modalOpen:Boolean(document.querySelector(
            '[aria-modal="true"], [data-receipt-voucher-modal="true"], .account-transfer-overlay'
          )),
          posting:isPostingCloudInvoice||posSaveUiInFlightRef.current||heldBusy
        }))return;
        const focused=document.activeElement;
        if(focused instanceof HTMLElement&&cashierEntryRef.current?.contains(focused)&&
           focused.matches('input:not([disabled]):not([readonly]),textarea:not([disabled]):not([readonly])')){
          focusReturnPendingRef.current=false;
          return;
        }
        sidebarInteractionRef.current=false;
        setDailyFocusRequest(value=>value+1);
      });
    };
    const explicit=()=>{focusReturnPendingRef.current=true;resume();};
    window.addEventListener('focus',resume);
    window.addEventListener('pos:return-keyboard-focus',explicit);
    return()=>{
      window.removeEventListener('focus',resume);
      window.removeEventListener('pos:return-keyboard-focus',explicit);
    };
  },[cashierOverlayOpen,activeHeaderSubModal,isPostingCloudInvoice,heldBusy]);

  // 10-second Inactivity timer: automatically returns focus to barcode input when in Barcode Hand Mode
  const resetInactivityTimer = useCallback(() => {
    if (!isBarcodeHandMode || isDailyInvoicesOpen || newInvoiceConfirmation || leaveTargetTab || cashierOverlayOpen) return;
    if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current);
    }
    inactivityTimerRef.current = setTimeout(() => {
      if(document.querySelector('[aria-modal="true"], [data-receipt-voucher-modal="true"], .account-transfer-overlay'))return;
      if (barcodeInputRef.current?.isConnected && document.hasFocus() && barcodeIdleAllowed(document.activeElement)) {
        barcodeInputRef.current.focus();
        barcodeInputRef.current.select();
      }
    }, 10000); // 10 seconds of no mouse or keyboard movement
  }, [isBarcodeHandMode,isDailyInvoicesOpen,newInvoiceConfirmation,leaveTargetTab,cashierOverlayOpen]);

  // Track mouse and keyboard activity when Barcode Hand Mode is active
  useEffect(() => {
    if (!isBarcodeHandMode || isDailyInvoicesOpen || newInvoiceConfirmation || leaveTargetTab || cashierOverlayOpen) {
      if (inactivityTimerRef.current) {
        clearTimeout(inactivityTimerRef.current);
      }
      return;
    }

    const handleUserActivity = () => {
      resetInactivityTimer();
    };

    window.addEventListener('mousemove', handleUserActivity, { passive: true });
    window.addEventListener('keydown', handleUserActivity, { passive: true });
    window.addEventListener('pointerdown', handleUserActivity, { passive: true });

    return () => {
      window.removeEventListener('mousemove', handleUserActivity);
      window.removeEventListener('keydown', handleUserActivity);
      window.removeEventListener('pointerdown', handleUserActivity);
      if (inactivityTimerRef.current) {
        clearTimeout(inactivityTimerRef.current);
      }
    };
  }, [isBarcodeHandMode, isDailyInvoicesOpen, newInvoiceConfirmation, leaveTargetTab, cashierOverlayOpen, resetInactivityTimer]);

  // Toggle Barcode Hand Mode
  const toggleBarcodeHandMode = (val: boolean) => {
    setIsBarcodeHandMode(val);
    try {
      localStorage.setItem('pos_barcode_hand_mode', String(val));
    } catch {}
    if (val) {
      posSound.beep();
      scheduleCashierFocus(cashierEntryRef,() => {
        if (barcodeInputRef.current) {
          barcodeInputRef.current.focus();
          barcodeInputRef.current.select();
        }
      }, 100);
    }
  };

  // Update line field with full dimension and calculation support
  const handleUpdateLine = (id: string, field: keyof PosTableLine, value: any) => {
    if(isReturnOperation&&!['quantity','notes','description','barcode','itemCode','itemName'].includes(field))return;
    resetInactivityTimer();
    setTableLines(prev =>
      prev.map(line => {
        if (line.id !== id) return line;

        const isSqCurrently = isSquareMeterUnit(line.unit);

        // A dimension-based quantity is calculated from length × width × count.
        // Never let direct field edits override the measured quantity.
        if(field==='quantity'&&isSqCurrently&&line.hasDimensions)return line;

        // إذا كانت وحدة الصنف ليست متر مربع فتغلق الطول والعرض والعدد
        if (!(isSqCurrently && line.hasDimensions) && (field === 'length' || field === 'width' || field === 'count')) {
          return line;
        }

        const updated = { ...line, [field]: value };
        if(excelCashierOrigin&&field==='unitPrice')
          updated.excelPriceOrigin='manual';
        if(excelCashierOrigin&&field==='itemName'&&line.inventoryItemId){
          const linked=inventory.find(i=>i.id===line.inventoryItemId);
          if(!linked||normalizeWorkName(String(value))!==normalizeWorkName(linked.name)){
            // Deleting/replacing an item name must never silently retain the
            // OLD inventory ID, barcode or customer-specific catalog price.
            updated.inventoryItemId=undefined;
            updated.itemCode='';
            updated.barcode='';
            if(updated.excelPriceOrigin==='catalog'){
              updated.unitPrice=0;
              updated.total=0;
            }
          }
        }

        // عند تعديل الوحدة: إذا كانت ليست متر مربع فتلقائياً تلغى وتغلق الأبعاد
        if (field === 'unit') {
          const isSqNew = isSquareMeterUnit(String(value || ''));
          if (!isSqNew) {
            updated.hasDimensions = false;
            updated.length = 0;
            updated.width = 0;
            updated.count = 1;
          } else {
            updated.hasDimensions = true;
            if (!updated.length || updated.length <= 0) updated.length = 1;
            if (!updated.width || updated.width <= 0) updated.width = 1;
            if (!updated.count || updated.count <= 0) updated.count = 1;
          }
        }

        // عند التبديل اليدوي لحساب الأبعاد
        if (field === 'hasDimensions') {
          if (value === true) {
            updated.hasDimensions = true;
            updated.unit = 'م²';
            if (!updated.length || updated.length <= 0) updated.length = 1;
            if (!updated.width || updated.width <= 0) updated.width = 1;
            if (!updated.count || updated.count <= 0) updated.count = 1;
          } else {
            updated.hasDimensions = false;
            updated.length = 0;
            updated.width = 0;
            updated.count = 1;
            if (isSquareMeterUnit(updated.unit)) {
              updated.unit = 'حبة';
            }
          }
        }

        // If user enters length or width and unit is square meter, auto-enable hasDimensions
        if ((field === 'length' || field === 'width') && Number(value) > 0 && isSquareMeterUnit(updated.unit) && !updated.hasDimensions) {
          updated.hasDimensions = true;
        }

        // Recalculate line totals and dimensional quantities
        if (['length', 'width', 'count', 'quantity', 'unitPrice', 'discount', 'tax', 'hasDimensions', 'unit'].includes(field)) {
          const isSq = isSquareMeterUnit(updated.unit);
          const effectiveHasDims = isSq && updated.hasDimensions;
          updated.hasDimensions = effectiveHasDims;
          if (!effectiveHasDims) {
            updated.length = 0;
            updated.width = 0;
            updated.count = 1;
          }

          const isQtyDirectEdit = field === 'quantity' || !effectiveHasDims;
          const rawQty = isQtyDirectEdit ? (Number(updated.quantity) || 1) : updated.quantity;

          const calc = calculateLineValues(
            effectiveHasDims,
            Number(updated.length) || 0,
            Number(updated.width) || 0,
            Number(updated.count) || 1,
            rawQty,
            Number(updated.unitPrice) || 0,
            Number(updated.discount) || 0,
            field === 'tax' ? Number(value) : ((taxEnabled && taxRate > 0) ? undefined : updated.tax)
          );

          updated.quantity = calc.quantity;
          if (field !== 'tax') {
            updated.tax = calc.tax;
          }
          updated.total = calc.total;
        }

        return updated;
      })
    );
  };

  // Delete line
  const handleDeleteLine = (id: string) => {
    posSound.error();
    setTableLines(prev => prev.filter(l => l.id !== id));
  };

  // Add item from search or favorites into table
  const handleAddItemToTable = useCallback((item: InventoryItem) => {
    if(isReturnOperation&&!returnAvailability?.available.some(r=>r.itemId===item.id&&r.remaining>0)){alert('اختر صنفًا متاحًا في الفاتورة الأصلية.');return;}
    posSound.beep();
    const price = getItemEffectivePrice(item);

    const isDimensionItem = !isReturnOperation&&isSquareMeterUnit(item.unit, item.unitCalculationType);

    // Only combine catalogue selections if they truly describe the same
    // sale line. A reused inventory ID must not overwrite changed dimensions,
    // price, discount, design attachments or handwritten specification.
    if (aggregateDuplicateItems || isReturnOperation) {
      const existingLine = tableLines.find(line =>
        canAggregatePosQuantity(line, item, {
          price, hasDimensions: isDimensionItem, taxEnabled
        })
      );
      if (existingLine) {
        // Calculate against the actual latest state, not a captured quantity.
        // Two rapid barcode scans must each increment exactly once.
        setTableLines(prev => prev.map(line => {
          if (line.id !== existingLine.id) return line;
          if (line.hasDimensions) {
            const newCount = (Number(line.count) || 1) + 1;
            const calc = calculateLineValues(
              true, line.length, line.width, newCount,
              line.quantity, line.unitPrice, line.discount,
              taxEnabled && taxRate > 0 ? undefined : line.tax
            );
            return { ...line, count: newCount, quantity: calc.quantity,
              tax: calc.tax, total: calc.total };
          }
          const newQty = (Number(line.quantity) || 0) + 1;
          const calc = calculateLineValues(
            false, line.length, line.width, line.count,
            newQty, line.unitPrice, line.discount,
            taxEnabled && taxRate > 0 ? undefined : line.tax
          );
          return { ...line, quantity: calc.quantity,
            tax: calc.tax, total: calc.total };
        }));
        setActiveRowId(existingLine.id);
        return;
      }
    }

    const defaultLength = isDimensionItem ? 1 : 0;
    const defaultWidth = isDimensionItem ? 1 : 0;
    const defaultCount = 1;
    const initialQty = isDimensionItem ? (defaultLength * defaultWidth * defaultCount) : 1;
    const initialTotal = Number((initialQty * price).toFixed(2));

    const newLine: PosTableLine = {
      id: generateUniqueLineId(),
      itemCode: item.code || '',
      barcode: item.barcode || '',
      itemName: item.name,
      description: item.category === 'shields_gifts' ? 'شكر وعرفان وتكريم' : '',
      notes: '',
      hasDimensions: isDimensionItem,
      length: defaultLength,
      width: defaultWidth,
      count: defaultCount,
      quantity: initialQty,
      unit: item.unit || (isDimensionItem ? 'م²' : 'حبة'),
      unitPrice: price,
      discount: 0,
      tax: 0,
      total: initialTotal,
      attachments: [],
      inventoryItemId: item.id
    };

    // If table currently has only one empty line, replace it with the chosen item
    if (tableLines.length === 1 && !(tableLines[0].itemName || '').trim() && tableLines[0].unitPrice === 0) {
      setTableLines([{ ...newLine, id: tableLines[0].id }]);
      setActiveRowId(tableLines[0].id);
      return;
    }

    setTableLines(prev => [...prev, newLine]);
    setActiveRowId(newLine.id);
  }, [isReturnOperation,returnAvailability,aggregateDuplicateItems, getItemEffectivePrice, tableLines, calculateLineValues,taxEnabled,taxRate]);

  // The complete master forms return the new record to POS without losing
  // the invoice draft that was auto-saved before navigation.
  React.useEffect(() => {
    // MobilePosView owns result selection when its responsive UI is active.
    if (typeof window !== 'undefined' && window.innerWidth < 768 &&
        sessionStorage.getItem('pos_force_desktop') !== 'true') return;
    const result = peekMasterResult();
    if (!result) return;
    if (result.kind === 'item') {
      const item = inventory.find(x => x.id === result.id);
      if (!item) return;
      consumeMasterResult();
      if(isReturnOperation&&!returnAvailability?.available.some(r=>r.itemId===item.id&&r.remaining>0)){alert('الصنف غير متاح للإرجاع.');return;}
      const price = getItemEffectivePrice(item);
      if (activeRowId && tableLines.some(l => l.id === activeRowId)) {
        setTableLines(prev => prev.map(l => l.id === activeRowId ? {
          ...l,
          itemCode: item.code || '',
          itemName: item.name,
          barcode: item.barcode || '',
          inventoryItemId: item.id,
          unit: item.unit,
          unitPrice: price,
          total: calculateLineTotal(l.length, l.width, l.quantity, price)
        } : l));
      } else handleAddItemToTable(item);
      return;
    }
    if(isReturnOperation)return;
    if (result.kind === 'employee') {
      const employee = employees.find(e => e.id === result.id);
      if (!employee) return;
      consumeMasterResult();
      setPosTargetType('employee');
      setSelectedCustomerId(employee.id);
      setCustomerName(employee.name);
      setCustomerCode(employee.code);
      return;
    }
    const party = parties.find(p => p.id === result.id);
    if (!party) return;
    consumeMasterResult();
    if (result.isSubCustomer) {
      setSubCustomerId(party.id);
      setSubCustomerName(party.name);
      setSubCustomerPhone(party.phone || '');
      setCustomCustomerText(party.name);
      return;
    }
    setPosTargetType(result.kind === 'supplier' ? 'supplier' : 'customer');
    setSelectedCustomerId(party.id);
    setCustomerName(party.name);
    setCustomerCode(party.code);
    if (result.kind === 'party') {
      setTableLines(prev => applyCustomerPricingToLines(party, prev));
    }
  }, [inventory, parties, employees, activeRowId, tableLines, handleAddItemToTable, getItemEffectivePrice]);

  // Unified barcode scanned handler (from hardware USB gun or camera)
  const handleBarcodeScanned = useCallback((scannedCode: string, source: 'camera' | 'keyboard' = 'keyboard') => {
    const cleanCode = scannedCode.trim();
    if (!cleanCode) return;
    const item = inventory.find(i => matchItemByBarcode(i, cleanCode));
    if (item) {
      setBarcodeNotFoundAlert(null);
      handleAddItemToTable(item);
      // Auto transition cursor to Quantity field ONLY when Barcode Hand Mode is active
      if (isBarcodeHandMode) {
        scheduleCashierFocus(cashierEntryRef,() => {
          if (quantityInputRef.current) {
            quantityInputRef.current.focus();
            quantityInputRef.current.select();
          }
          resetInactivityTimer();
        }, 80);
      }
    } else {
      posSound.error();
      setBarcodeNotFoundAlert(cleanCode);
      if (source !== 'camera') alert(`الصنف غير موجود\nالباركود: [${cleanCode}]`);
    }
  }, [inventory, handleAddItemToTable, isBarcodeHandMode, resetInactivityTimer]);

  // Reusable selector to bind a registered inventory item to a specific line
  const handleSelectItemForLine = useCallback((lineId: string, item: InventoryItem) => {
    if(isReturnOperation&&!returnAvailability?.available.some(r=>r.itemId===item.id&&r.remaining>0)){alert('الصنف غير متاح في الفاتورة الأصلية.');return;}
    posSound.beep();
    const price = getItemEffectivePrice(item);

    const isDimensionItem = !isReturnOperation&&isSquareMeterUnit(item.unit, item.unitCalculationType);

    setTableLines(prev =>
      prev.map(row => {
        if (row.id !== lineId) return row;
        // Re-selecting the same historical item cannot replace its saved price.
        if (preserveInvoicePrices() && row.inventoryItemId === item.id) return row;
        // Selecting a different registered item in a draft intentionally
        // starts using that item's current customer price. Reselecting the
        // same original item keeps a nonzero Excel/manual price intact.
        const keepPrice=Boolean(excelCashierOrigin)&&row.inventoryItemId===item.id&&
          (row.excelPriceOrigin==='excel'||row.excelPriceOrigin==='manual');
        const selectedPrice=keepPrice?row.unitPrice:price;
        const hasDims = isDimensionItem;
        const l = hasDims ? (row.length > 0 ? row.length : 1) : 0;
        const w = hasDims ? (row.width > 0 ? row.width : 1) : 0;
        const c = 1;
        const calc = calculateLineValues(
          hasDims,
          l,
          w,
          c,
          row.quantity || 1,
          selectedPrice,
          row.discount,
          (taxEnabled && taxRate > 0) ? undefined : row.tax
        );

        return {
          ...row,
          itemCode: item.code || '',
          inventoryItemId: item.id,
          itemName: item.name,
          barcode: item.barcode || '',
          unitPrice: selectedPrice,
          ...(excelCashierOrigin?{excelPriceOrigin:keepPrice?row.excelPriceOrigin:'catalog' as const}:{}),
          hasDimensions: hasDims,
          length: l,
          width: w,
          count: c,
          quantity: calc.quantity,
          tax: calc.tax,
          total: calc.total,
          unit: item.unit || (hasDims ? 'م²' : 'حبة'),
          description: item.category === 'shields_gifts' ? 'شكر وعرفان وتكريم' : (row.description || ''),
          imageThumbnail: item.imageUrl || row.imageThumbnail || ''
        };
      })
    );
  }, [isReturnOperation,returnAvailability,getItemEffectivePrice, calculateLineValues, taxEnabled, taxRate, editingPosInvoiceId]);

  // Handle direct item code input in row (بحث وتعيين الصنف عبر رقمه/كوده مباشرة)
  const handleItemCodeChangeInRow = (id: string, codeInput: string) => {
    handleUpdateLine(id, 'itemCode', codeInput);
    const trimmed = codeInput.trim();
    if (!trimmed) return;
    const item = inventory.find(i => 
      (i.code && i.code.toLowerCase() === trimmed.toLowerCase()) ||
      (i.id && i.id.toLowerCase() === trimmed.toLowerCase()) ||
      (i.barcode && i.barcode.toLowerCase() === trimmed.toLowerCase())
    );
    if (item) {
      handleSelectItemForLine(id, item);
    }
  };

  // Barcode Lookup in row (supports primary & multi-barcodes)
  const handleBarcodeChangeInRow = (id: string, code: string) => {
    handleUpdateLine(id, 'barcode', code);

    if (!code) return;
    const item = inventory.find(i => matchItemByBarcode(i, code));
    if (item) {
      posSound.beep();
      if(isReturnOperation){handleSelectItemForLine(id,item);return;}
      const price = getItemEffectivePrice(item);
      setTableLines(prev =>
        prev.map(line => {
          if (line.id !== id) return line;
          if (preserveInvoicePrices() && line.inventoryItemId === item.id) return line;
          const isDimensionItem = isSquareMeterUnit(item.unit, item.unitCalculationType);
          const hasDims = isDimensionItem;
          const length = hasDims ? (line.length > 0 ? line.length : 1) : 0;
          const width = hasDims ? (line.width > 0 ? line.width : 1) : 0;
          const count = 1;
          const calc = calculateLineValues(
            hasDims,
            length,
            width,
            count,
            line.quantity || 1,
            price,
            line.discount,
            (taxEnabled && taxRate > 0) ? undefined : line.tax
          );
          return {
            ...line,
            itemCode: item.code || '',
            itemName: item.name,
            unitPrice: price,
            inventoryItemId: item.id,
            hasDimensions: hasDims,
            length,
            width,
            count,
            quantity: calc.quantity,
            tax: calc.tax,
            total: calc.total,
            unit: item.unit || (hasDims ? 'م²' : 'حبة')
          };
        })
      );
      // If Hand Mode is active, transition cursor to quantity field
      if (isBarcodeHandMode) {
        scheduleCashierFocus(cashierEntryRef,() => {
          if (quantityInputRef.current) {
            quantityInputRef.current.focus();
            quantityInputRef.current.select();
          }
          resetInactivityTimer();
        }, 70);
      }
    } else {
      posSound.error();
      setBarcodeNotFoundAlert(code);
      alert(`الصنف غير موجود\nالباركود: [${code}]`);
    }
  };

  // Hardware Scanner Integration for POS Cashier (USB / Bluetooth)
  useHardwareBarcodeScanner({
    enabled: !isCameraScannerOpen && !isItemSearchOpen && !newInvoiceConfirmation && !leaveTargetTab && !selectedInvoiceForPrint && !cashierOverlayOpen,
    ignoreWithin: '[data-pos-daily-invoices]',
    minChars: 3,
    playSound: false,
    onScan: (scannedCode) => {
      handleBarcodeScanned(scannedCode);
    }
  });

  // Save Invoice Action (Strict Online Synchronous Posting)
  const handleNonSaleSave=async(printMode:string,forcedPayment?:{method:PaymentMethod;cashAmount?:number;bankAmount?:number;treasuryCode?:string})=>{
    if(revisionTarget&&(!canReviseCashier||revisionEntity(operation)!==revisionTarget.entity)){alert('لا يمكن تغيير نوع المستند أثناء التعديل.');return false;}
    if(!allowedOperations.has(operation)||(!revisionTarget&&!hasPermission('add'))||posSaveUiInFlightRef.current||heldOperationRef.current||pendingGalleryUploadsRef.current>0||!unifiedRepository)return false;
    if(currentEditingInvoiceIdRef.current||editingPosInvoiceId||invoiceWorkflowStatus==='quotation'){alert('لا يمكن تحويل فاتورة معتمدة أو عرض سعر إلى عملية أخرى.');return false;}
    if(!operationCalc||!operationRows.length||operationCalc.totalAmount<=0){alert('راجع الأصناف والكميات والأسعار والخصومات والفاتورة الأصلية.');return false;}
    const cash=forcedPayment?.cashAmount??numCashAmount,bank=forcedPayment?.bankAmount??numBankAmount;
    const bankCode=forcedPayment?.method==='card'||forcedPayment?.method==='bank_transfer'?forcedPayment.treasuryCode||bankTreasuryCode:bankTreasuryCode;
    const paidBase=Number((cash*numCashRate+bank*numBankRate).toFixed(2));
    if(![cash,bank,paidBase].every(Number.isFinite)||cash<0||bank<0||paidBase>calculatedTotalBase+0.005){alert('مبلغ التسوية غير صحيح.');return false;}
    if(revisionTarget&&!window.confirm('تأكيد تعديل المستند '+revisionTarget.number+' بنفس رقمه؟ سيتم تصحيح القيود والمخزون والتسوية، ويجب أن يعكس أي تغير بالدفع حركة المال الفعلية.'))return false;
    posSaveUiInFlightRef.current=true;setIsPostingCloudInvoice(true);
    try{
      if(operation==='purchase'){
        if(!('gross' in operationCalc))throw Error('PURCHASE_CALC_INVALID');
        const target=posTargetType==='employee'?employees.find(p=>p.id===selectedCustomerId):parties.find(p=>p.id===selectedCustomerId&&(p.type===posTargetType||p.type==='both'));
        if(!target||subCustomerId||subCustomerName.trim()||customCustomerText.trim())throw Error('اختر الطرف الرئيسي الصحيح للمشتريات.');
        if(operationRows.some(r=>!inventory.some(i=>i.id===r.itemId)))throw Error('PURCHASE_UNKNOWN_ITEM');
        const branchRecord=branches.find(b=>b.name===branch&&allowedBranchIds.has(b.id)),warehouseRecord=warehouses.find(w=>w.name===warehouse&&w.branchId===branchRecord?.id&&w.status==='active');
        if(!branchRecord||!warehouseRecord)throw Error('PURCHASE_WAREHOUSE_REQUIRED');
        const saved=revisionTarget?await unifiedRepository.reviseCashierDocument(revisionTarget,{date:invoiceDate,counterpartyType:posTargetType,counterpartyId:target.id,warehouseId:warehouseRecord.id,currency:activeCurrency.code,exchangeRate:invoiceRate,taxRate:effectiveTaxRate,overallDiscount,discountType,additionalCharges,items:operationRows,cash:{amount:cash,currency:cashCurrencyCode,rate:numCashRate,code:'CASH-1101'},bank:{amount:bank,currency:bankCurrencyCode,rate:numBankRate,code:bankCode},notes:invoiceNotes,paymentNotes}) as import('../types').PurchaseInvoice:await createPurchaseInvoice({requestId:draftIdRef.current,date:invoiceDate,supplierId:posTargetType==='supplier'?target.id:'',supplierName:target.name,counterpartyType:posTargetType,counterpartyId:target.id,counterpartyName:target.name,branchId:branchRecord.id,branchName:branchRecord.name,warehouseId:warehouseRecord.id,warehouseName:warehouseRecord.name,currency:activeCurrency.code,currencySymbol:activeCurrency.symbol,exchangeRate:invoiceRate,items:operationCalc.items,subtotal:operationCalc.subtotal,taxRate:effectiveTaxRate,taxAmount:operationCalc.taxAmount,totalAmount:operationCalc.totalAmount,paidAmount:Number((paidBase/invoiceRate).toFixed(2)),paymentMethod:bank>0?'bank_transfer':cash>0?'cash':'credit',treasuryAccountCode:bank>0?bankCode:cash>0?'CASH-1101':undefined,cashPaidAmount:cash,cashPaymentCurrency:cashCurrencyCode,cashPaymentExchangeRate:numCashRate,cashTreasuryAccountCode:'CASH-1101',bankPaidAmount:bank,bankPaymentCurrency:bankCurrencyCode,bankPaymentExchangeRate:numBankRate,bankTreasuryAccountCode:bankCode,notes:invoiceNotes,paymentReceiptNote:paymentNotes,overallDiscountAmount:operationCalc.overallDiscountAmount,additionalCharges});
        if(printMode!=='none')setSelectedPurchaseForPrint(saved);
      }else{
        if(!returnSource||!isReturnOperation||'gross' in operationCalc)throw Error('RETURN_SOURCE_REQUIRED');
        if(overallDiscount||additionalCharges||operationRows.some(r=>r.discount)||activeCurrency.code!==(returnSource.currency||'ILS')||invoiceRate!==(returnSource.exchangeRate||1))throw Error('لا يمكن تعديل خصم أو عملة أو سعر صرف المرتجع الأصلي.');
        const originalParty='customerId' in returnSource?returnSource.counterpartyId||returnSource.customerId:returnSource.counterpartyId||returnSource.supplierId;
        if(selectedCustomerId!==originalParty||posTargetType!==(returnSource.counterpartyType||(operation==='saleReturn'?'customer':'supplier')))throw Error('RETURN_ORIGINAL_PARTY_REQUIRED');
        if(operationRows.some(r=>!r.itemId||r.quantity<=0)||new Set(operationRows.map(r=>r.itemId)).size!==operationRows.length)throw Error('حدد كل صنف في سطر واحد وبكمية صحيحة.');
        if(operationRows.some(r=>{const original=returnAvailability?.available.find(a=>a.itemId===r.itemId);return !original||Math.abs(r.unitPrice-original.unitPrice)>0.000001;}))throw Error('RETURN_ORIGINAL_PRICE_REQUIRED');
        const settlement=cashierReturnSettlement(cash,bank,operationCalc.totalAmount,activeCurrency.code,cashCurrencyCode,bankCurrencyCode,bankCode||'');
        if(cash>0&&numCashRate!==invoiceRate||bank>0&&numBankRate!==invoiceRate)throw Error('RETURN_ORIGINAL_RATE_REQUIRED');
        if(revisionTarget&&revisionSource(revisionTarget)!==returnSource.id)throw Error('RETURN_ORIGINAL_SOURCE_IMMUTABLE');
        const request={requestId:draftIdRef.current,date:invoiceDate,...settlement,notes:[invoiceNotes,paymentNotes,...operationRows.filter(r=>r.notes?.trim()).map(r=>r.itemName+": "+r.notes)].filter(Boolean).join("\n")};
        if(operation==='saleReturn'){
          const saved=revisionTarget?await unifiedRepository.reviseCashierDocument(revisionTarget,{date:invoiceDate,...settlement,notes:request.notes,items:operationRows.map(r=>({itemId:r.itemId,quantity:r.quantity}))}) as import('../types').SalesReturn:await createLinkedSalesReturnAtomic({...request,invoiceId:returnSource.id,items:operationRows.map(r=>({itemId:r.itemId,quantity:r.quantity}))});if(printMode!=='none')setSelectedSalesReturnForPrint(saved);
        }else{
          const source=returnSource as import('../types').PurchaseInvoice;
          const saved=revisionTarget?await unifiedRepository.reviseCashierDocument(revisionTarget,{date:invoiceDate,...settlement,notes:request.notes,items:operationRows.map(r=>({itemId:r.itemId,quantity:r.quantity}))}) as import('../types').PurchaseReturn:await createPurchaseReturn({...request,purchaseInvoiceId:source.id,supplierId:source.supplierId,supplierName:source.supplierName,items:operationCalc.items,subtotal:operationCalc.subtotal,taxRate:source.taxRate,taxAmount:operationCalc.taxAmount,totalAmount:operationCalc.totalAmount});if(printMode!=='none')setSelectedReturnForPrint(saved);
        }
      }
      // The stable request ID prevents a stale held copy from being posted twice.
      if(resumedHeldInvoiceIdRef.current){const heldId=resumedHeldInvoiceIdRef.current;await deleteCentralHeldInvoice(heldId).catch(()=>{});setHeldInvoices(prev=>prev.filter(h=>h.id!==heldId));}
      handleClearInvoiceDirect(true);posSound.success();return true;
    }catch(error){alert('تعذر الحفظ: '+String(error));return false;}finally{posSaveUiInFlightRef.current=false;setIsPostingCloudInvoice(false);}
  };
  // Explicit Save Draft/Skip stores only an unposted Excel draft. Ordinary
  // cashier Save, Save+Print and payment shortcuts must post a REAL POS sale.
  const saveNativeExcelDraft=async():Promise<boolean>=>{
    if(!excelCashierOrigin)return false;
    if(excelCashierOrigin.committedInvoiceId){
      alert('الفاتورة معتمدة بالفعل، لكن سجل المسودة يحتاج إصلاحاً. لا تحفظها مجددًا.');
      return false;
    }
    if(posSaveUiInFlightRef.current||pendingGalleryUploadsRef.current>0){
      alert('توجد عملية حفظ أو تجهيز مرفقات قيد التنفيذ؛ لم نغيّر المسودة.');
      return false;
    }
    posSaveUiInFlightRef.current=true;
    setIsPostingCloudInvoice(true);
    try{
      const result=await saveExcelCashierDraft(excelCashierOrigin.draftId,{
        date:invoiceDate,customerName,customerId:selectedCustomerId||undefined,
        counterpartyType:posTargetType,
        subCustomerId,subCustomerName,subCustomerPhone,
        paymentMethod,notes:invoiceNotes,paymentNotes,
        autoPaymentLeg:excelCashierOrigin.autoPaymentLeg,matchedTreasuryStatus:excelCashierOrigin.matchedTreasuryStatus,
        lines:tableLines,totalAmount:calculatedTotalAmount,
        overallDiscount,discountType,additionalCharges,taxRate,taxEnabled,
        pricingTier,useLastCustomerPrice,
        currency:selectedCurrencyCode,exchangeRate:customExchangeRate,
        cashAmount:excelCashierOrigin.autoPaymentLeg?String(excelCashierOrigin.autoPaymentLeg==='cash'?Number((calculatedTotalBase/numCashRate).toFixed(2)):0):cashAmountInput,cashCurrency:cashCurrencyCode,
        cashExchangeRate,bankAmount:excelCashierOrigin.autoPaymentLeg?String(excelCashierOrigin.autoPaymentLeg==='bank'?Number((calculatedTotalBase/numBankRate).toFixed(2)):0):bankAmountInput,
        bankCurrency:bankCurrencyCode,bankExchangeRate,bankTreasuryCode
      });
      setSaveNotice('تم حفظ المسودة محلياً — لم تُنشأ فاتورة أو قيود محاسبية');
      if(result.nextDraft){
        openExcelDraftInCashier(result.nextDraft,result.nextIndex,result.remaining);
      }else{
        handleClearInvoiceDirect(true);
        setActiveTab('excel_drafts');
      }
      return true;
    }catch(error){
      // Remain in the same full POS editor, keeping every unsaved change.
      alert('تعذّر حفظ مسودة Excel في المخزن الآمن. بقيت البيانات على الشاشة؛ لا تغلق البرنامج.\\n'+String(error));
      return false;
    }finally{
      posSaveUiInFlightRef.current=false;
      setIsPostingCloudInvoice(false);
    }
  };

  const handleSaveInvoice = async (
    printMode: 'none' | 'prompt' | 'thermal-direct' | 'a4-direct' | 'a4-custom-direct' = 'none',
    isExplicitSave: boolean = false,
    forcedPayment?: {
      method: PaymentMethod;
      cashAmount?: number;
      bankAmount?: number;
      treasuryCode?: string;
    }
  ) => {
    // Imported drafts use the SAME atomic invoice posting path as any new POS sale.
    // The explicit Save Draft button alone invokes saveNativeExcelDraft().
    if(revisionTarget&&operation==='sale'){alert('وضع التعديل لا يسمح بحفظ فاتورة مبيعات جديدة.');return false;}
    if(operation!=='sale')return handleNonSaleSave(printMode,forcedPayment);
    if(pendingGalleryUploadsRef.current>0){
      alert('ما زال رفع الصور الأصلية للبند جارياً. لا تحفظ الفاتورة قبل اكتماله كي لا تفقد صور الطباعة عالية الدقة.');
      return;
    }
    // A green server indicator does not prove the browser's authoritative
    // IndexedDB/PG repository has booted. Never attempt a financial command
    // with a missing repository or silently clear the invoice afterward.
    if(invoiceOpen)return false;
    if (!unifiedRepository) {
      posSound.error();
      alert('لم تكتمل تهيئة مستودع الفواتير على هذا الجهاز بعد. لا تزال ملاحظاتك وكل مدخلاتك في شاشة الكاشير، ولم يُرسل أي حفظ إلى PostgreSQL. ستُعاد محاولة الاتصال تلقائياً؛ لا تُنشئ فاتورة جديدة ولا تمسح بيانات المتصفح.');
      return;
    }
    if(excelCashierOrigin?.committedInvoiceId){
      alert('سبق حفظ فاتورة الكاشير لهذه المسودة، لكن تعذّر تثبيت إيصال Excel. لا تحفظها ثانيةً؛ راجع رقم الفاتورة الموجود وحالة المسودات.');
      return false;
    }
    // Capture the invoice identity synchronously at the start of the click.
    // A sync/event render while awaiting PostgreSQL must never convert an edit
    // into a new sale or skip verification of the edited source invoice.
    const intendedEditingInvoiceId=currentEditingInvoiceIdRef.current||editingPosInvoiceId||null;
    // An external invoice-open request cannot turn the PREVIOUS cashier form
    // into an edit while its new, server-confirmed baseline is still loading.
    if(intendedEditingInvoiceId&&conflictingInvoice.current===intendedEditingInvoiceId){
      alert('تغيّرت الفاتورة أو تعذّر اعتمادها. بقيت مدخلاتك هنا. راجع النسخة المعتمدة قبل إعادة الحفظ.');
      return false;
    }
    if(intendedEditingInvoiceId &&
       lastLoadedInvoiceIdRef.current!==intendedEditingInvoiceId){
      posSound.error();
      alert('لم تكتمل مطابقة الفاتورة المفتوحة مع نسخة PostgreSQL المعتمدة بعد. لن نحفظ تعديلًا فوق فاتورة غير مؤكدة. أعد التحقق من شريط الكاشير بعد اكتمال المزامنة.');
      return false;
    }
    // 0. Active non-empty lines filter
    const activeLines = activeTableLines;
    if (activeLines.length === 0 || calculatedTotalAmount <= 0) {
      alert('الرجاء إدراج أصناف في الفاتورة قبل الحفظ.');
      return;
    }

    // 1. التحقق الصارم: لا يعتمد إدخال أي بند لا يندرج تحت رقم صنف معتمد
    const invalidLine = activeLines.find(line => {
      const isDelivery = line.inventoryItemId === 'srv-delivery' || line.barcode === 'DELIVERY' || line.itemName === 'خدمة توصيل' || line.itemName?.trim().startsWith('توصيل');
      if (isDelivery) return false;
      const matched = (line.inventoryItemId ? inventoryById.get(line.inventoryItemId) : inventory.find(i=>(line.itemCode && i.code && i.code.toLowerCase()===line.itemCode.trim().toLowerCase()) || (line.barcode && i.barcode===line.barcode)));
      return !matched;
    });

    if (invalidLine) {
      posSound.error();
      setActiveRowId(invalidLine.id);
      alert(
        `تنبيه نظامي صارم:\nالبند [${invalidLine.itemName || 'غير محدد'}] لا يندرج تحت رقم صنف معتمد في النظام!\n\nلا يعتبر هذا الإدخال صحيحاً؛ يجب اختيار الصنف من قائمة الأصناف لاعتماد رقمه المخزني أولاً، وبعدها يمكنك تعديل مسمى الصنف في الشاشة بحرية دون التأثير على قائمة الأصناف الأصلية.`
      );
      return;
    }

    // Validate selection against its own ID namespace. A supplier or employee
    // is not a customer record and must never be silently replaced by one.
    const selectedTarget = posTargetType === 'employee'
      ? employees.find(e => e.id === selectedCustomerId)
      : posTargetType === 'supplier'
        ? suppliers.find(p => p.id === selectedCustomerId)
        : customers.find(p => p.id === selectedCustomerId);
    if ((posTargetType !== 'customer' && !selectedTarget) ||
      (selectedCustomerId && !selectedTarget)) {
      alert('يرجى اختيار سجل صحيح من قائمة '+(posTargetType === 'employee' ? 'الموظفين' : posTargetType === 'supplier' ? 'الموردين' : 'العملاء')+'؛ لا يكفي إدخال الاسم وحده.');
      return;
    }

    // 2. Validation for cash customers without sub-customer name when invoice is unpaid (آجل):
    const hasSubCustomerName = !!(subCustomerName?.trim() || customCustomerText?.trim());

    if (isCashCustomer && !hasSubCustomerName && !forcedPayment && calculatedRemaining > 0.05) {
      posSound.error();
      setCashCustomerNotice(true);
      return;
    }

    // Offline-first: do not freeze checkout when offline.
    // postPosSaleOnline must confirm IndexedDB persistence before success.
    // Cloud approval and official numbering happen after reconnection.

    // 4. قفل التتابع السريع: منع الضغط المزدوج أثناء إنشاء الفاتورة
    if (isPostingCloudInvoice || posSaveUiInFlightRef.current) {
      return;
    }

    const itemsForContext = activeLines.map(line => {
      const isDelivery = line.inventoryItemId === 'srv-delivery' || line.barcode === 'DELIVERY' || line.itemName === 'خدمة توصيل' || line.itemName?.trim().startsWith('توصيل');
      const foundInv = (line.inventoryItemId ? inventoryById.get(line.inventoryItemId) : inventory.find(i=>(line.itemCode && i.code && i.code.toLowerCase()===line.itemCode.trim().toLowerCase()) || (line.barcode && i.barcode===line.barcode)));
      const matchedInv: InventoryItem = foundInv ? {...foundInv} : {
        id: line.inventoryItemId || (isDelivery ? 'srv-delivery' : 'custom-' + Date.now()),
        code: line.itemCode || (isDelivery ? 'DELIVERY' : ('ITM-' + line.id)),
        name: line.itemName,
        category: isDelivery ? 'services' : 'stationery',
        unit: line.unit || (isDelivery ? 'خدمة' : 'قطعة'),
        purchasePrice: isDelivery ? 0 : (line.unitPrice * 0.7),
        sellingPrice: line.unitPrice,
        stockQuantity: 0,
        minAlertQuantity: 0,
        barcode: line.barcode
      };

      if (isDelivery) {
        matchedInv.purchasePrice = 0;
        matchedInv.sellingPrice = line.unitPrice;
        matchedInv.stockQuantity = 0;
      }

      return {
        item: matchedInv,
        sourceInvoiceLineIndex: line.sourceInvoiceLineIndex,
        itemName: line.itemName,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        description: line.description,
        notes: line.notes,
        hasDimensions: line.hasDimensions,
        length: line.length,
        width: line.width,
        count: line.count,
        unit: line.unit,
        discount: line.discount,
        tax: line.tax,
        taxRate: line.taxRate,
        attachments: line.attachments,
        imageThumbnail: line.imageThumbnail
      };
    });

    if(excelCashierOrigin?.matchedTreasuryStatus==='review'&&!forcedPayment){alert('راجع صندوق الدفع المستورد واختر الصندوق الصحيح أو حدّد الدفع النقدي أو الآجل صراحة.');return;}
    const cashVal = forcedPayment && forcedPayment.cashAmount !== undefined
      ? forcedPayment.cashAmount
      : excelCashierOrigin?.autoPaymentLeg ? (excelCashierOrigin.autoPaymentLeg==='cash'?Number((calculatedTotalBase/numCashRate).toFixed(2)):0) : (parseFloat(cashAmountInput) || 0);
    const bankVal = forcedPayment && forcedPayment.bankAmount !== undefined
      ? forcedPayment.bankAmount
      : excelCashierOrigin?.autoPaymentLeg ? (excelCashierOrigin.autoPaymentLeg==='bank'?Number((calculatedTotalBase/numBankRate).toFixed(2)):0) : (parseFloat(bankAmountInput) || 0);
    const cBase = Number((cashVal * numCashRate).toFixed(2));
    const bBase = Number((bankVal * numBankRate).toFixed(2));
    const tPaidBase = Number((cBase + bBase).toFixed(2));

    if(tPaidBase>calculatedTotalBase&&(posTargetType!=='customer'||!selectedCustomerId||(isCashCustomer&&!subCustomerId))){alert('اختر حساب زبون محدد لتسجيل الدفعة الزائدة على حسابه.');return;}
    if(isCashCustomer&&!hasSubCustomerName&&calculatedTotalBase-tPaidBase>0.005){setCashCustomerNotice(true);return;}
    const effectiveMethod: PaymentMethod = forcedPayment
      ? forcedPayment.method
      : resolvePosPaymentMethod(cBase,bBase,paymentMethod);

    const effectiveTreasuryCode = bBase > cBase ? (forcedPayment?.method === 'card' ? forcedPayment.treasuryCode : bankTreasuryCode) : 'CASH-1101';
    if (bBase > 0 && !treasuries.some(t => t.accountCode === (forcedPayment?.method === 'card' ? forcedPayment.treasuryCode : bankTreasuryCode) && t.type !== 'cash_box' && t.status !== 'inactive')) {
      alert('اختر الصندوق غير النقدي الصحيح قبل اعتماد الفاتورة.');
      return;
    }

    // A previously posted bank/cash receipt is a real accounting event.
    // Reducing or reallocating it requires an explicit operator explanation;
    // never turn a paid invoice into credit by silently withdrawing money.
    let revisionSettlementEvidence: {
      kind: 'operator_verified_correction'; reason: string; confirmedAt: string
    } | undefined;
    const originalForSettlement = intendedEditingInvoiceId
      ? invoices.find(inv => inv.id === intendedEditingInvoiceId)
      : undefined;
    if (originalForSettlement) {
      const oldRate = Number(originalForSettlement.exchangeRate || 1);
      const oldPaid = Number(originalForSettlement.basePaidAmount ??
        Number(originalForSettlement.paidAmount || 0) * oldRate);
      const oldCash = Number(originalForSettlement.cashBaseAmount ??
        Number(originalForSettlement.cashPaidAmount || 0) *
          Number(originalForSettlement.cashExchangeRate || oldRate));
      const oldBank = Number(originalForSettlement.bankBaseAmount ??
        Number(originalForSettlement.bankPaidAmount || 0) *
          Number(originalForSettlement.bankExchangeRate || oldRate));
      const bankAccountChanged = oldBank > 0.005 && bBase > 0.005 &&
        !!originalForSettlement.bankTreasuryCode &&
        originalForSettlement.bankTreasuryCode !==
          (forcedPayment?.method === 'card' || forcedPayment?.method === 'bank_transfer'
            ? forcedPayment.treasuryCode : bankTreasuryCode);
      const reversesPriorReceipt = oldPaid > tPaidBase + 0.005 ||
        oldCash > cBase + 0.005 || oldBank > bBase + 0.005 ||
        bankAccountChanged;
      if (reversesPriorReceipt) {
        // Electron does not support native window.prompt. The existing
        // payment-notes field is the signed explanation for this correction.
        const explanation = paymentNotes.trim();
        if (explanation.length < 12 ||
            explanation === String(originalForSettlement.paymentNotes || '').trim()) {
          alert('لتصحيح قبض سابق، أضف سببًا جديدًا واضحًا في خانة ملاحظات السداد/البنك (12 حرفًا على الأقل)، ثم احفظ مرة أخرى.');
          return;
        }
        if (!window.confirm(
          'هذا التصحيح سيعكس قبضًا ماليًا سابقًا أو ينقله إلى خزينة أخرى.\n' +
          'أكد فقط إذا كان رد المال/نقله قد حدث فعلًا أو كان القيد السابق خاطئًا ويمكن إثبات ذلك.\n' +
          'سيُحتفظ بسبب التصحيح ومعلومات العملية في سجل الفاتورة.\n\n' +
          'سبب التصحيح: ' + explanation
        )) return;
        revisionSettlementEvidence = {
          kind: 'operator_verified_correction',
          reason: explanation,
          confirmedAt: new Date().toISOString()
        };
      }
    }

    if(excelCashierOrigin){
      if(!selectedCustomerId||!selectedTarget){
        alert('هذه مسودة Excel؛ يجب اختيار حساب مسجّل صحيح من نوع الطرف المحدد قبل الاعتماد.');
        return false;
      }
      const unconfirmedArea=activeLines.find(line=>line.excelMeasurementNeedsConfirmation &&
        isSquareMeterUnit(line.unit,inventory.find(i=>i.id===line.inventoryItemId)?.unitCalculationType));
      if(unconfirmedArea){
        alert('المقاس المساحي للبند «'+unconfirmedArea.itemName+'» غير مؤكد بوحدة متر مربع. افتح المسودة وأكّد الطول والعرض بالمتر والعدد قبل إنشاء فاتورة أو حركة مخزون.');
        setActiveRowId(unconfirmedArea.id);
        return false;
      }
      if(excelCashierOrigin.matchedPartyStatus==='fuzzy' &&
        !window.confirm('تأكد من حساب الزبون المستورد من Excel: «'+
          (excelCashierOrigin.originalCustomerName||'')+'» ← «'+customerName+
          '». هل هذا هو الزبون الصحيح؟'))return false;
      if(Number(excelCashierOrigin.sourceAmount)>0 &&
        Math.abs(calculatedTotalAmount-Number(excelCashierOrigin.sourceAmount))>0.01 &&
        !window.confirm('إجمالي Excel الأصلي '+excelCashierOrigin.sourceAmount+
          ' يختلف عن الإجمالي الحالي في الكاشير '+calculatedTotalAmount+
          '. هل راجعت الأسعار والكميات وتريد حفظ هذه القيم الجديدة؟'))return false;
    }

    posSaveUiInFlightRef.current = true;
    setIsPostingCloudInvoice(true);
    try {
      onlineInvoicePostingService.stageInvoiceDraft({
        lines: tableLines,
        customerName: customerName || customCustomerText || 'عميل كاشير نقدي',
        selectedCustomerId,
        notes: invoiceNotes,
        timestamp: Date.now()
      });
    } catch (error) {
      posSaveUiInFlightRef.current = false;
      setIsPostingCloudInvoice(false);
      posSound.error();
      alert('تعذّر الاحتفاظ بمسودة الحفظ في المتصفح، ولم نرسل أي طلب مالي جديد. احتفظ بالمدخلات على الشاشة وراجع مساحة التخزين قبل المحاولة.\n' + String(error));
      return;
    }

    // الترحيل المتزامن المباشر للسيرفر مع حماية عدم فقدان البيانات
    let postRes: Awaited<ReturnType<typeof postPosSaleOnline>>;
    try {
      postRes = await postPosSaleOnline(
      itemsForContext,
      customerName || customCustomerText || 'عميل كاشير نقدي',
      effectiveMethod,
      selectedCustomerId || undefined,
      invoiceNotes,
      {
        invoiceNumber: intendedEditingInvoiceId
          ? invoices.find(i => i.id === intendedEditingInvoiceId)?.invoiceNumber
          : undefined,
        date: invoiceDate,
        additionalCharges,
        overallDiscount: saleDiscounts.overallDiscount,
        taxRate: effectiveTaxRate,
        paidAmount: Number((tPaidBase / invoiceRate).toFixed(2)),
        representative,
        branch,
        branchId: branches.find(b => b.name === branch)?.id || activeBranchId,
        warehouse,
        userId: currentUser?.id,
        userName: currentUser?.fullName || currentUser?.username,
        posDraftId: draftIdRef.current,
        editingInvoiceId: intendedEditingInvoiceId || undefined,
        editingInvoiceSnapshot: openedInvoiceSignatureRef.current || undefined,
        editingInvoiceVersion: intendedEditingInvoiceId?openedVersion:undefined,
        counterpartyType: posTargetType,
        counterpartyId: selectedCustomerId || undefined,
        customCustomerText,
        subCustomerId: subCustomerId || '',
        subCustomerName: subCustomerName || '',
        subCustomerPhone: subCustomerPhone || '',
        treasuryAccountCode: effectiveTreasuryCode,
        currency: activeCurrency.code,
        currencySymbol: activeCurrency.symbol,
        exchangeRate: invoiceRate,
        cashPaidAmount: cashVal,
        cashCurrency: cashCurrencyCode,
        cashExchangeRate: numCashRate,
        cashTreasuryCode: 'CASH-1101',
        bankPaidAmount: bankVal,
        bankCurrency: bankCurrencyCode,
        bankExchangeRate: numBankRate,
        bankTreasuryCode: forcedPayment && (forcedPayment.method === 'card' || forcedPayment.method === 'bank_transfer') ? forcedPayment.treasuryCode : bankTreasuryCode,
        // Empty string is an intentional clearing of the previous receipt note.
        paymentNotes,
        revisionSettlementEvidence,
        workflowStatus: invoiceWorkflowStatus
      }
    );
    } catch (error) {
      posSaveUiInFlightRef.current = false;
      setIsPostingCloudInvoice(false);
      posSound.error();
      const message = String(error);
      const browserDbClosed = /InvalidStateError|database connection is closing|IDBDatabase/i.test(message);
      const unknownCommit = /Failed to fetch|NetworkError|fetch failed|TimeoutError|LOCAL_SYNC_HTTP_TIMEOUT|AbortError/i.test(message);
      alert(browserDbClosed
        ? 'تعذر الاتصال بمخزن المتصفح المحلي (IndexedDB): الاتصال مغلق أو قيد الإغلاق. قد يحدث ذلك بعد تحديث البرنامج أو فتحه في تبويب قديم. مدخلاتك باقية على الشاشة؛ لا تمسح بيانات الموقع، ولا تكرر الحفظ قبل مراجعة سجل الفاتورة.'
        : unknownCommit
          ? `تعذر التأكد من اعتماد الفاتورة بسبب انقطاع الاتصال: ${message}\nقد يكون PostgreSQL استلم التعديل رغم انقطاع الرد. لا تضغط حفظ مرة أخرى قبل مراجعة الفاتورة المعتمدة في السجل.`
          : `تعذر حفظ الفاتورة: ${message}\nمدخلاتك ما زالت موجودة على الشاشة، ولم نؤكد حفظها مركزيًا.`);
      return;
    }

    posSaveUiInFlightRef.current = false;
    setIsPostingCloudInvoice(false);

    if (!postRes.success || !postRes.invoice) {
      if (postRes.isBusy) return;
      const unknownCommit = /Failed to fetch|NetworkError|fetch failed|TimeoutError|LOCAL_SYNC_HTTP_TIMEOUT|AbortError/i.test(postRes.error || '');
      if (unknownCommit) {
        posSound.error();
        alert('تعذر تأكيد اعتماد تعديل الفاتورة بسبب انقطاع الاتصال. قد يكون PostgreSQL حفظ التعديل لكن الرد لم يصل إلى المتصفح. المدخلات باقية كما هي؛ راجع الفاتورة المعتمدة في السجل قبل إعادة الضغط على حفظ.\n' + (postRes.error || ''));
      } else if (postRes.isOffline) {
        setIsOfflineFrozen(true);
        setOfflinePendingPrintMode(printMode);
      } else {
        posSound.error();
        const repositoryUnavailable = /LOCAL_REPOSITORY_NOT_INITIALIZED|REPOSITORY_STARTUP_FAILED|SESSION_LOGIN_REQUIRED/.test(postRes.error || '');
        alert(repositoryUnavailable
          ? 'تعذّر حفظ الفاتورة لأن مستودع المزامنة المحلي غير جاهز أو لأن جلسة الدخول تحتاج تجديداً. لم تُمسح ملاحظاتك ولا تُعتبر العملية محفوظة في PostgreSQL. انتظر عودة حالة المستودع، أو أعد تسجيل الدخول إذا استمر التعطل، دون مسح بيانات الموقع.'
          : `لم يُعتمد تعديل الفاتورة:\n${postRes.error || 'خطأ غير معروف'}\nمدخلات الفاتورة ما زالت على الشاشة. لا تعتبر العملية محفوظة في PostgreSQL.`);
      }
      return;
    }

    const savedInvoice = postRes.invoice;
    const editingId=intendedEditingInvoiceId;
    let nextExcelDraftIndex:number|null=null;
    let nextExcelDraft:import('../services/liveSheetService').MultiItemDraftInvoice|null=null;
    let nextExcelRemaining=0;
    if(excelCashierOrigin&&!editingId){
      try{
        const receipt=await acknowledgeExcelDraftCashierSale(
          excelCashierOrigin.draftId,savedInvoice.id);
        nextExcelDraftIndex=receipt.nextIndex;
        nextExcelDraft=receipt.nextDraft;
        nextExcelRemaining=receipt.remaining;
      }catch(error){
        // The sale has already been posted. Never reset this form or allow
        // another Save if the Excel receipt failed to commit atomically.
        setExcelCashierOrigin({...excelCashierOrigin,committedInvoiceId:savedInvoice.id});
        alert('الفاتورة حُفظت فعليًا برقم '+savedInvoice.invoiceNumber+
          '، لكن تعذّر تثبيت حذف المسودة من المخزن. لا تضغط حفظ ثانية ولا تحذف بيانات البرنامج. راجع سجل المبيعات وإيصال المسودة.\\n'+String(error));
        return false;
      }
    }
    if(editingId){
      const mismatch=verifyPosEditReceipt(
        savedInvoice,editingId,activeLines,invoiceNotes,paymentNotes,invoiceDate,{
          customerId:selectedCustomerId,counterpartyId:selectedCustomerId,counterpartyType:posTargetType,
          subCustomerId,subCustomerName,subCustomerPhone,customCustomerText
        }
      );
      if(mismatch){
        // The server may already have committed another part of the revision.
        // Do not discard the editor, retry automatically, or declare success.
        // Re-open the authoritative invoice and compare before any new save.
        posSound.error();
        alert('لم يتطابق إيصال اعتماد تعديل الفاتورة مع البيانات المكتوبة ('+
          mismatch+'). احتفظنا بجميع مدخلاتك على الشاشة. تحقق من الفاتورة المعتمدة في السجل قبل إعادة الحفظ؛ لا تنشئ فاتورة مكررة.');
        return;
      }
    }
    // Auto-register an occasional / walk-in customer AFTER the invoice has a
    // durable save receipt. A failed posting must not create orphan party records.
    // Older name-only invoices are grouped read-only using the same identity key.
    // Atomic POS already created/linked this sub-customer in the invoice bundle.
    // Never run the legacy independent registration again after a successful sale.
    if (!editingId && posTargetType === 'customer' && selectedCustomerId && !savedInvoice.subCustomerId) {
      const parent = parties.find(p => p.id === selectedCustomerId && !p.isSubCustomer);
      const walkInName = cleanSubCustomerName(subCustomerName || customCustomerText);
      if (parent && walkInName && !registeredSubCustomer(parties, parent.id, walkInName)) {
        try {
          addParty({
            type: 'customer',
            name: walkInName,
            phone: subCustomerPhone || '',
            isSubCustomer: true,
            parentPartyId: parent.id,
            openingBalance: 0,
            initialBalance: 0
          });
        } catch (error) {
          // Invoice is already saved. Lookup by name still includes it, and
          // registration may be retried safely without changing the journal.
          console.warn('Walk-in sub-customer registration pending:', error);
        }
      }
    }
    if (postRes.warning) {
      // The server accepted the edit, but the browser receipt was not saved.
      // Show this separately from a rejected invoice to prevent duplicates.
      alert(postRes.warning);
    }
    setIsOfflineFrozen(false);
    onlineInvoicePostingService.clearStagedInvoiceDraft();

    posSound.success();
    draftIdRef.current = crypto.randomUUID();
    setSaveNotice(editingId?'حُفظ التعديل محليًا بانتظار اعتماد السيرفر. لم تتغيّر القيود بعد.':'محفوظة على هذا الجهاز — بانتظار المزامنة');

    // POS Sale is a direct sales invoice - no duplicate print orders or deposits are created
    if (printMode !== 'none') {
      pendingPrintFocusRef.current=true;
      if (printMode === 'thermal-direct') {
        setDirectPrintOptions({ format: 'thermal', autoPrint: true });
      } else if (printMode === 'a4-direct') {
        setDirectPrintOptions({ format: 'a4', autoPrint: true });
      } else if (printMode === 'a4-custom-direct') {
        setDirectPrintOptions({ format: 'a4-custom', autoPrint: true });
      } else {
        setDirectPrintOptions(null);
      }
      setSelectedInvoiceForPrint(savedInvoice);
    }

    // A confirmed edit closes the OLD invoice and opens a fresh POS invoice.
    // Never clear before a successful PostgreSQL receipt, note verification
    // and any local acknowledgement warning above. In particular, clearing
    // the editing identity after the reset is too late: an intervening sync
    // render could reopen the old invoice and overwrite the new draft.
    if (editingId) {
      currentEditingInvoiceIdRef.current = null;
      lastLoadedInvoiceIdRef.current = null;
      openedInvoiceSignatureRef.current = null;
      setEditingPosInvoiceId(null);
    }

    // The original hold stays available until the operator confirms the posting.
    // A subsequent unrelated invoice must always get a NEW hold identity.
    resumedHeldInvoiceIdRef.current=null;
    // Applies to both a confirmed edit and a newly approved POS sale.
    setInvoiceSeqNumber('');
    setExcelCashierOrigin(null);

    setTableLines([
      {
        id: generateUniqueLineId(),
        barcode: '',
        itemName: '',
        description: '',
        notes: '',
        hasDimensions: false,
        length: 1,
        width: 1,
        count: 1,
        quantity: 1,
        unit: 'حبة',
        unitPrice: 0,
        discount: 0,
        tax: 0,
        total: 0,
        attachments: []
      }
    ]);
    setAdditionalCharges(0);
    setOverallDiscount(0);
    setInvoiceNotes('');
    setPaymentNotes('');
    setCashAmountInput('0');
    setBankAmountInput('0');
    setInvoiceWorkflowStatus('new');
    setPaymentMethod('cash');
    setTransactionType('cash');
    setDiscountType('amount');
    setActiveRowId(null);
    setQuickBarcodeVal('');
    // Preserve the daily log, its filters, and the last successfully saved row.
    setDailyMarkedInvoiceId(savedInvoice.id);
    setDailySavedCustomer({id:savedInvoice.counterpartyId||savedInvoice.customerId||'',name:savedInvoice.customerName||''});
    if(printMode==='none')requestEditorFocus();
    setCashTreasuryCode('CASH-1101');
    setSelectedTreasuryCode('CASH-1101');
    setBankTreasuryCode('');
    setSelectedCurrencyCode(settings.baseCurrencyCode || 'ILS');
    setCustomExchangeRate(1);
    setCashCurrencyCode(settings.baseCurrencyCode || 'ILS');
    setBankCurrencyCode(settings.baseCurrencyCode || 'ILS');
    setCashExchangeRate(1);
    setBankExchangeRate(1);
    setBranch(branches.find(b => b.id === activeBranchId)?.name || 'الفرع الرئيسي');
    setWarehouse(warehouses.find(w => w.id === activeWarehouseId)?.name || 'المخزن الرئيسي');
    // After a successful create OR edit, the next blank invoice uses the
    // pinned date if enabled (e.g. 15/11 even when today is 17/11).
    // Never inherit the historical date of the invoice just edited.
    setInvoiceDate(dateForNewPosInvoice(posLayoutConfig));

    try {
      activeDraftStorage.removeItem(POS_FULL_DRAFT_KEY);
      // Retain the immutable completed attempt: an old recovery draft must
      // never create a second posting. A new form receives a new draft ID.
    } catch {}

    // Reset customer and sub-customer strictly to default cash customer ("زبون نقدي") for the next sale
    setSubCustomerId('');
    setSubCustomerName('');
    setSubCustomerPhone('');
    setCustomCustomerText('');
    setPosTargetType('customer');

    const defaultCashCust = customers.find(c => c.code === 'CUST-0001' || c.code === '1');
    if (defaultCashCust) {
      setSelectedCustomerId(defaultCashCust.id);
      setCustomerName(defaultCashCust.name);
      setCustomerCode(defaultCashCust.code);
    } else {
      setSelectedCustomerId('');
      setCustomerName('زبون نقدي');
      setCustomerCode('');
    }
    if(nextExcelDraftIndex!==null){
      if(nextExcelDraft){
        openExcelDraftInCashier(nextExcelDraft,nextExcelDraftIndex,nextExcelRemaining);
      }else{
        writeExcelPreference('accounting_drafts_open_dedicated','false');
        await completeCashierDeparture('excel_drafts');
      }
    }
    return true;
  };


  // Direct Pay Cash (زر دفع وسداد الفاتورة نقداً بصندوق النقدية وحفظها)
  const handleQuickPayCash = (printMode: 'none' | 'prompt' | 'thermal-direct' | 'a4-direct' | 'a4-custom-direct' = 'none') => {
    const validLines = tableLines.filter(
      l => (l.itemName && l.itemName.trim() !== '') || l.unitPrice > 0 || l.total > 0
    );
    if (validLines.length === 0 || calculatedTotalAmount <= 0) {
      alert('الرجاء إدراج أصناف في الفاتورة قبل الدفع.');
      return;
    }

    // Keep invoice and cash currencies independent; full payment is expressed in cash currency.
    const req = Number((calculatedTotalBase / numCashRate).toFixed(2));

    // 2. Main Cash Treasury (الصندوق المختار أو الصندوق الرئيسي 1101)
    const mainCashTreasury = 'CASH-1101';
    setCashTreasuryCode(mainCashTreasury);
    setSelectedTreasuryCode(mainCashTreasury);

    // 3. Mark invoice state as fully paid
    setPaymentMethod('cash');
    setCashAmountInput(String(req));
    setBankAmountInput('0');

    posSound.playCashBeep();

    // 4. Save invoice immediately with direct full cash payment in cash treasury
    handleSaveInvoice(printMode, true, {
      method: 'cash',
      cashAmount: req,
      bankAmount: 0,
      treasuryCode: mainCashTreasury
    });
  };

  // Direct Pay Visa / Card
  const handleQuickPayCard = (printMode: 'none' | 'prompt' | 'thermal-direct' | 'a4-direct' | 'a4-custom-direct' = 'prompt') => {
    setPaymentMethod('card');
    const rate = numBankRate;
    const req = Number((calculatedTotalBase / rate).toFixed(2));
    setBankAmountInput(String(req));
    setCashAmountInput('0');
    const bTreasury = bankTreasuryCode;
    if (!treasuries.some(t => t.accountCode === bTreasury && t.type !== 'cash_box' && t.status !== 'inactive')) {
      alert('اختر الصندوق غير النقدي قبل اعتماد الدفع.');
      return;
    }
    handleSaveInvoice(printMode, true, {
      method: 'card',
      cashAmount: 0,
      bankAmount: req,
      treasuryCode: bTreasury
    });
  };

  // معاينة وطباعة تفاصيل الفاتورة ومراجعة بنودها مع العميل قبل الحفظ أو السداد
  const handleOpenInvoiceDetailsPreview = () => {
    if(operation!=='sale'){alert('معاينة المستند المحاسبي متاحة بعد الحفظ.');return;}
    const linesToUse = activeTableLines.length > 0 ? activeTableLines : tableLines;
    if (linesToUse.length === 0 || (linesToUse.length === 1 && !linesToUse[0].itemName && linesToUse[0].unitPrice === 0)) {
      posSound.beep();
    }

    const itemsForInvoice: InvoiceItem[] = linesToUse.map((line, idx) => {
      const hasDims = isDimensionalInvoiceItem(line);
      return {
        id: line.id || `line-${idx}`,
        itemId: line.inventoryItemId || `item-${idx}`,
        itemName: line.itemName || 'صنف',
        quantity: Number(line.quantity) || 1,
        unitPrice: Number(line.unitPrice) || 0,
        total: Number(line.total) || 0,
        length: line.length,
        width: line.width,
        count: line.count || 1,
        unit: line.unit || (hasDims ? 'م²' : 'حبة'),
        discount: Number(line.discount) || 0,
        tax: Number(line.tax) || 0,
        taxRate: Number(line.taxRate) || 0,
        description: line.notes || line.description,
        hasDimensions: hasDims,
        attachments: line.attachments
      };
    });

    const cashVal = parseFloat(cashAmountInput) || 0;
    const bankVal = parseFloat(bankAmountInput) || 0;
    const cBase = Number((cashVal * numCashRate).toFixed(2));
    const bBase = Number((bankVal * numBankRate).toFixed(2));
    const tPaidBase = Number((cBase + bBase).toFixed(2));
    const effectivePaid = Number((tPaidBase / invoiceRate).toFixed(2));

    let effectiveMethod: PaymentMethod = 'credit';
    if (cBase > 0 && bBase === 0) effectiveMethod = 'cash';
    else if (bBase > 0 && cBase === 0) effectiveMethod = 'card';
    else if (cBase > 0 && bBase > 0) effectiveMethod = 'cash';
    else effectiveMethod = 'credit';

    const selectedCust = parties.find(p => p.id === selectedCustomerId);

    const draftInvoice: Invoice = {
      id: currentEditingInvoiceIdRef.current || editingPosInvoiceId || 'draft-pos-preview',
      invoiceNumber: (currentEditingInvoiceIdRef.current || editingPosInvoiceId)
        ? (invoices.find(i => i.id === (currentEditingInvoiceIdRef.current || editingPosInvoiceId))?.invoiceNumber || '')
        : '',
      date: invoiceDate || new Date().toISOString().split('T')[0],
      customerId: selectedCustomerId || undefined,
      counterpartyType: posTargetType,
      counterpartyId: selectedCustomerId || undefined,
      customerName: customerName || customCustomerText || 'عميل كاشير نقدي',
      customerPhone: subCustomerPhone || selectedCust?.phone || '',
      customerTaxNumber: selectedCust?.taxNumber || '',
      type: 'pos',
      items: itemsForInvoice,
      subtotal: calculatedSubtotal,
      discountTotal: calculatedDiscountTotal,
      taxRate: effectiveTaxRate,
      taxAmount: calculatedTaxAmount,
      totalAmount: calculatedTotalAmount,
      paidAmount: effectivePaid,
      remainingAmount: calculatedRemaining,
      paymentMethod: effectiveMethod,
      notes: invoiceNotes,
      status: effectivePaid >= calculatedTotalAmount ? 'paid' : (effectivePaid > 0 ? 'partial' : 'unpaid'),
      customCustomerText: customCustomerText,
      subCustomerId: subCustomerId || undefined,
      subCustomerName: subCustomerName || undefined,
      subCustomerPhone: subCustomerPhone || undefined,
      representative: representative,
      employeeId: posTargetType === 'employee' ? selectedCustomerId : undefined,
      branch: branch,
      branchId: branches.find(b => b.name === branch)?.id || activeBranchId,
      warehouse: warehouse,
      userId: currentUser?.id,
      userName: currentUser?.fullName || currentUser?.username,
      currency: activeCurrency.code,
      currencySymbol: activeCurrency.symbol,
      exchangeRate: invoiceRate,
      baseTotalAmount: calculatedTotalBase,
      basePaidAmount: tPaidBase,
      cashPaidAmount: cashVal,
      bankPaidAmount: bankVal,
      cashCurrency:cashCurrencyCode,bankCurrency:bankCurrencyCode,
      cashExchangeRate:numCashRate,bankExchangeRate:numBankRate,
      cashBaseAmount:cBase,bankBaseAmount:bBase,
      cashTreasuryCode: cashTreasuryCode,
      bankTreasuryCode: bankTreasuryCode,
      workflowStatus: invoiceWorkflowStatus
    };

    setDirectPrintOptions(null);
    setSelectedInvoiceForPrint(draftInvoice);
  };

  // Hold (F9): never clear current POS values before verified PostgreSQL save.
  const handleHoldInvoice = async () => {
    if(excelCashierOrigin)return saveNativeExcelDraft();
    if(revisionTarget){alert('لا يمكن تعليق تعديل مستند معتمد كفاتورة جديدة. احفظ التعديل أو ألغِه.');return false;}
    if(heldOperationRef.current||heldBusy||posSaveUiInFlightRef.current)return;
    if(!currentUser?.id){alert('يرجى تسجيل الدخول أولاً لحفظ المعلّق باسم مستخدمه.');return;}
    if(heldLoading){alert('جاري تحميل الفواتير المعلقة من قاعدة البيانات.');return;}
    if(currentEditingInvoiceIdRef.current||editingPosInvoiceId){
      alert('التعليق مخصص لفاتورة جديدة، وليس لتعديل فاتورة معتمدة.');return;
    }
    if(!tableLines.some(l=>(l.itemName||'').trim()||Number(l.total)>0)){
      alert('لا توجد بنود لتعليقها.');return;
    }
    if(heldInvoices.length>=50&&!resumedHeldInvoiceIdRef.current){
      alert('الحد الأقصى للفواتير المعلقة 50 فاتورة.');return;
    }
    if(pendingGalleryUploadsRef.current>0){alert('انتظر اكتمال تجهيز صور الفاتورة قبل تعليقها.');return;}
    const newHeld:HeldInvoiceData={
      id:resumedHeldInvoiceIdRef.current||'held-'+crypto.randomUUID(),
      heldAt:new Date().toLocaleString('ar-EG'),
      customerName,customerId:selectedCustomerId,customCustomerText,
      subCustomerName,subCustomerId,lines:structuredClone(tableLines),
      totalAmount:calculatedTotalAmount,notes:invoiceNotes,paymentNotes,
      fullDraft:{
        operation,returnSourceId,posTargetType,selectedCustomerId,customerCode,customerName,pricingTier,
        transactionType,customCustomerText,subCustomerId,subCustomerName,subCustomerPhone,
        branch,warehouse,invoiceDate,representative,taxRate,taxEnabled,
        additionalCharges,overallDiscount,discountType,invoiceNotes,paymentNotes,
        shippingDetails,cashAmountInput,bankAmountInput,paymentMethod,
        selectedCurrencyCode,customExchangeRate,cashCurrencyCode,cashExchangeRate,
        cashTreasuryCode,bankCurrencyCode,bankExchangeRate,bankTreasuryCode,
        invoiceWorkflowStatus,activeRowId,aggregateDuplicateItems,useLastCustomerPrice,draftId:draftIdRef.current
      }
    };
    // Durable recovery checkpoint before a network call; keep it until
    // PostgreSQL returns success or it can be retried after refreshing.
    const pendingHeld:HeldInvoiceData={...newHeld,localOnly:true};
    const freshHold=!resumedHeldInvoiceIdRef.current;
    let localBackupSaved=false;
    heldGeneration.current++;
    heldOperationRef.current=true;setHeldBusy(true);
    try{
      const rows=await checkpointLocalHeld(heldCacheKey,pendingHeld);
      localBackupSaved=true;
      setHeldInvoices(rows);
    }catch(error){
      heldOperationRef.current=false;setHeldBusy(false);
      alert('تعذّر حفظ المعلّق محلياً. بقيت كل المدخلات في الكاشير. '+String(error));
      return false;
    }
    try{
      // A fresh ID can use the existing recovery worker. Replacing a
      // resumed hold still needs a matching server receipt for that ID.
      if(!freshHold){
        const confirmedHeld={...newHeld,localOnly:false};
        if(typeof navigator!=='undefined'&&!navigator.onLine)throw Error('LOCAL_HELD_OFFLINE');
        await saveCentralHeldInvoice('desktop',confirmedHeld);
        const confirmedRows=await confirmLocalHeld(heldCacheKey,pendingHeld,confirmedHeld);
        setHeldInvoices(confirmedRows);
      }
      resumedHeldInvoiceIdRef.current=null;
      if(freshHold)setSaveNotice('تم التعليق على الجهاز بانتظار المزامنة');
      handleClearInvoiceDirect(true);
      setIsDailyInvoicesOpen(false);
      setDailyFocusRequest(value=>value+1);
      setPaymentNotes('');setPaymentMethod('cash');setTransactionType('cash');
      setDiscountType('amount');setInvoiceWorkflowStatus('new');
      setCashTreasuryCode('CASH-1101');setBankTreasuryCode('');
      posSound.success();
      return true;
    }catch(error){
      posSound.error();
      if(localBackupSaved)setHeldInvoices(prev=>[pendingHeld,...prev.filter(h=>h.id!==newHeld.id)]);
      if(localBackupSaved && (allowLocalHoldForLeaveRef.current||isHeldTransportUnavailable(error))){
        resumedHeldInvoiceIdRef.current=null;
        handleClearInvoiceDirect(true);
      setIsDailyInvoicesOpen(false);
      setDailyFocusRequest(value=>value+1);
        setPaymentNotes('');setPaymentMethod('cash');setTransactionType('cash');
        alert('تم تعليق الفاتورة محلياً على هذا الجهاز، لكن PostgreSQL لم يؤكد حفظها بعد. راجع قائمة المعلّقات بعد عودة الاتصال.');
        return true;
      }
      alert('لم يؤكد PostgreSQL حفظ المعلّق. بقيت بيانات الفاتورة في الكاشير.'+
        (localBackupSaved?' توجد نسخة استرداد محلية لهذه الفاتورة وستُعاد محاولة رفعها عند الاتصال.':' فشل حفظ نسخة الاسترداد أيضًا؛ لا تغلق الشاشة.')+'\n'+String(error));
    }finally{
      heldOperationRef.current=false;setHeldBusy(false);
      if(freshHold)refreshHolds.current?.();
    }
  };

  // Resuming leaves the PostgreSQL snapshot intact until explicitly deleted.
  const handleResumeHeldInvoice=(held:HeldInvoiceData):boolean=>{
    if(currentEditingInvoiceIdRef.current||editingPosInvoiceId){
      alert('أغلق تعديل الفاتورة المعتمدة أولاً.');return false;
    }
    const filled=tableLines.some(l=>(l.itemName||'').trim()||Number(l.total)>0)||Boolean(invoiceNotes.trim());
    if(filled&&!window.confirm('توجد فاتورة حالية، هل تريد استبدالها بالمعلّق؟'))return false;
    const d=held.fullDraft||{};
    const restoredOperation=d.operation||'sale';if(!allowedOperations.has(restoredOperation)){alert('لا توجد صلاحية لاستئناف هذه العملية.');return false;}
    setOperation(restoredOperation);setReturnSourceId(d.returnSourceId||'');
    const targetId=d.selectedCustomerId??held.customerId??'';
    // Establish restoration identity BEFORE any state changes. The effective pricing
    // customer may be the subcustomer or undefined for cash; it is not targetId.
    resumedHeldInvoiceIdRef.current=held.id;
    draftIdRef.current=d.draftId||crypto.randomUUID();
    prevPricingCustIdRef.current=targetId;
    setTableLines(structuredClone(held.lines));
    setDailyFocusRequest(value=>value+1);
    setPosTargetType(d.posTargetType||'customer');
    setSelectedCustomerId(targetId);
    setCustomerCode(d.customerCode||'');
    setCustomerName(d.customerName??held.customerName);
    setCustomCustomerText(d.customCustomerText??held.customCustomerText??'');
    setSubCustomerId(d.subCustomerId??held.subCustomerId??'');
    setSubCustomerName(d.subCustomerName??held.subCustomerName??'');
    setSubCustomerPhone(d.subCustomerPhone||'');
    if(d.pricingTier)setPricingTier(d.pricingTier);
    if(d.transactionType)setTransactionType(d.transactionType);
    if(d.branch)setBranch(d.branch);
    if(d.warehouse)setWarehouse(d.warehouse);
    if(d.invoiceDate)setInvoiceDate(d.invoiceDate);
    if(d.representative)setRepresentative(d.representative);
    if(typeof d.taxRate==='number')setTaxRate(d.taxRate);
    if(typeof d.taxEnabled==='boolean')setTaxEnabled(d.taxEnabled);
    setAdditionalCharges(d.additionalCharges??0);
    setOverallDiscount(d.overallDiscount??0);
    setDiscountType(d.discountType||'amount');
    setInvoiceNotes(d.invoiceNotes??held.notes??'');
    setPaymentNotes(d.paymentNotes??held.paymentNotes??'');
    if(d.shippingDetails)setShippingDetails(d.shippingDetails);
    setCashAmountInput(d.cashAmountInput??'0');
    setBankAmountInput(d.bankAmountInput??'0');
    setPaymentMethod(d.paymentMethod||'cash');
    const restoredCurrency=d.selectedCurrencyCode||'ILS';
    previousCurrency.current=restoredCurrency;setSelectedCurrencyCode(restoredCurrency);
    setCustomExchangeRate(typeof d.customExchangeRate==='number'?d.customExchangeRate:1);
    if(d.cashCurrencyCode)setCashCurrencyCode(d.cashCurrencyCode);
    if(typeof d.cashExchangeRate==='number')setCashExchangeRate(d.cashExchangeRate);
    setCashTreasuryCode(d.cashTreasuryCode||'CASH-1101');
    if(d.bankCurrencyCode)setBankCurrencyCode(d.bankCurrencyCode);
    if(typeof d.bankExchangeRate==='number')setBankExchangeRate(d.bankExchangeRate);
    setBankTreasuryCode(d.bankTreasuryCode??'');
    setAggregateDuplicateItems(d.aggregateDuplicateItems??true);
    setUseLastCustomerPrice(d.useLastCustomerPrice??false);
    setInvoiceWorkflowStatus(d.invoiceWorkflowStatus||'new');
    setActiveRowId(d.activeRowId||held.lines[0]?.id||null);
    resumedHeldInvoiceIdRef.current=held.id;
    posSound.success();
    return true;
  };

  const handleDeleteHeldInvoice=async(id:string)=>{
    if(heldOperationRef.current||heldBusy)return;
    if(!window.confirm('هل تريد حذف المعلّق من قاعدة PostgreSQL نهائيًا؟'))return;
    heldGeneration.current++;
    heldOperationRef.current=true;setHeldBusy(true);
    try{
      await deleteCentralHeldInvoice(id);
      const remaining=await removeLocalHeld<HeldInvoiceData>(heldCacheKey,id);
      setHeldInvoices(remaining);
      if(resumedHeldInvoiceIdRef.current===id)resumedHeldInvoiceIdRef.current=null;
      posSound.success();
    }catch(error){
      posSound.error();alert('لم يُحذف المعلّق من PostgreSQL، لذلك بقي في القائمة.\n'+String(error));
    }finally{heldOperationRef.current=false;setHeldBusy(false);}
  };

  // Load Draft Row to POS Screen
  const handleLoadDraftToPos = (draft: SheetInvoiceRow) => {
    if(operation!=='sale'){alert('مسودات المبيعات تُستعاد في وضع المبيعات فقط.');return;}
    // 1. Customer matching
    const draftCustName = (draft.customerName || '').trim().toLowerCase();
    const matchedParty = parties.find(
      p => (p.name || '').trim().toLowerCase() === draftCustName
    );
    if (matchedParty) {
      setSelectedCustomerId(matchedParty.id);
      setCustomerName(matchedParty.name);
      setCustomCustomerText('');
    } else {
      setSelectedCustomerId('');
      setCustomerName(draft.customerName || 'عميل كاشير نقدي');
      setCustomCustomerText(draft.customerName || '');
    }

    // 2. Inventory matching
    const draftItemName = (draft.itemName || '').trim().toLowerCase();
    const matchedItem = inventory.find(
      i => (i.name || '').trim().toLowerCase() === draftItemName ||
           (i.code || '').trim().toLowerCase() === draftItemName
    );

    const hasDims = (draft.length && draft.length > 0) || (draft.width && draft.width > 0);
    const draftLine: PosTableLine = {
      id: generateUniqueLineId(),
      barcode: matchedItem?.code || '',
      itemCode: matchedItem?.code,
      itemName: draft.itemName,
      description: draft.itemName,
      notes: draft.notes || '',
      hasDimensions: !!hasDims,
      length: draft.length || 1,
      width: draft.width || 1,
      count: draft.count || 1,
      quantity: draft.quantity > 0 ? draft.quantity : 1,
      unit: matchedItem?.unit || 'متر',
      unitPrice: draft.unitPrice >= 0 ? draft.unitPrice : 0,
      discount: 0,
      tax: 0,
      total: draft.totalAmount >= 0 ? draft.totalAmount : Number(((draft.quantity || 1) * (draft.unitPrice || 0)).toFixed(2)),
      attachments: (draft as any).attachments || [],
      imageThumbnail: (draft as any).imageThumbnail || matchedItem?.imageUrl || '',
      inventoryItemId: matchedItem?.id
    };

    setTableLines([draftLine]);
    setDailyFocusRequest(value=>value+1);
    if (draft.notes) setInvoiceNotes(draft.notes);
    if (draft.date) setInvoiceDate(draft.date);

    if (draft.paymentMethod === 'credit') {
      setPaymentMethod('credit');
    } else if (draft.paymentMethod === 'bank_transfer') {
      setPaymentMethod('bank_transfer');
    } else {
      setPaymentMethod('cash');
    }

    setIsDraftQueueOpen(false);
    posSound.success();
  };
  const [currentNavInvoiceIndex, setCurrentNavInvoiceIndex] = useState<number>(-1);

  const lastLoadedInvoiceIdRef = useRef<string | null>(savedPosDraft.editingInvoiceId || null);
  const [editOpenStatus,setEditOpenStatus]=useState<{
    id:string;loading:boolean;message:string
  }|null>(null);
  const [editOpenRetry,setEditOpenRetry]=useState(0);

  const loadInvoiceToScreen = (inv: Invoice,revision?:CashierRevisionTarget,version?:number) => {
    setExcelCashierOrigin(null);
    if(!revision&&revisionTarget){alert('احفظ التعديل الحالي أو ألغِه قبل فتح مستند آخر.');return;}
    if(!revision&&operation!=='sale'){printOperationDocument(inv.id);return;}
    resumedHeldInvoiceIdRef.current=null;
    if (!inv) return;
    sidebarInteractionRef.current=false;
    setDailyMarkedInvoiceId(inv.id);
    setDailySavedCustomer(null);
    isInvoiceLoadingRef.current = true;
    currentEditingInvoiceIdRef.current = revision?null:inv.id;
    lastLoadedInvoiceIdRef.current = revision?null:inv.id;
    setOpenedVersion(version);
    setOpenGeneration(n=>n+1);
    setInvoiceWarning('');
    openedInvoiceSignatureRef.current = revision?null:invoiceEditSignature(inv);
    initialEditorDraft.current=null;
    captureOpenedDraft.current=true;
    if(revision)setRevisionTarget(revision);

    const invCustId = inv.counterpartyId || inv.customerId || '';
    const recipientType = inv.counterpartyType || (
      employees.some(e => e.id === invCustId || e.id === inv.employeeId) ? 'employee' :
      suppliers.some(s => s.id === invCustId) ? 'supplier' : 'customer'
    );
    setPosTargetType(recipientType);
    setSelectedCustomerId(invCustId);
    const matchedTarget = recipientType === 'employee'
      ? employees.find(e => e.id === invCustId)
      : parties.find(p => p.id === invCustId);
    setCustomerCode(matchedTarget?.code || (inv as any).customerCode || '');
    // Resolve the cash-customer display name before capturing the opening
    // form, so the customer sync effect does not look like a manual edit.
    const cashAlias=!inv.customerName||inv.customerName==='عميل كاشير نقدي'||inv.customerName==='زبون نقدي';
    setCustomerName((cashAlias&&recipientType==='customer'&&matchedTarget?.name)||inv.customerName||'زبون نقدي');
    setCustomCustomerText(inv.customCustomerText || '');
    setSubCustomerId(inv.subCustomerId || '');
    setSubCustomerName(inv.subCustomerName || '');
    setSubCustomerPhone(inv.subCustomerPhone || '');
    setInvoiceNotes(inv.notes || '');
    setPaymentNotes(inv.paymentNotes || '');
    setRepresentative(inv.representative || '');
    // Reopening a posted invoice must restore its own branch and warehouse.
    // A previous screen selection is NOT an intentional invoice amendment.
    setBranch(inv.branch || '');
    setWarehouse(inv.warehouse || '');
    setInvoiceWorkflowStatus(inv.workflowStatus || 'new');

    try {
      localStorage.removeItem('alnoor_last_focused_element');
    } catch {}
    
    setInvoiceSeqNumber((inv.invoiceNumber || '').replace(/\D/g, '') || '1');
    if (inv.date) setInvoiceDate(inv.date);
    setAdditionalCharges(Number(inv.additionalCharges) || 0);
    // Stored discountTotal includes per-line discounts. Restore only the
    // invoice-level remainder or re-opening would silently double-discount.
    setDiscountType('amount');
    setOverallDiscount(revision?0:invoiceLevelDiscount(inv.discountTotal,inv.items||[]));
    if (inv.paymentMethod) setPaymentMethod(inv.paymentMethod);

    if (inv.cashTreasuryCode) {
      setCashTreasuryCode(inv.cashTreasuryCode);
    } else if (inv.treasuryAccountCode && inv.paymentMethod === 'cash') {
      setCashTreasuryCode(inv.treasuryAccountCode);
    }

    if (inv.bankTreasuryCode) {
      setBankTreasuryCode(inv.bankTreasuryCode);
    } else if (inv.treasuryAccountCode && (inv.paymentMethod === 'card' || inv.paymentMethod === 'bank_transfer')) {
      setBankTreasuryCode(inv.treasuryAccountCode);
    }

    if (inv.cashPaidAmount !== undefined || inv.bankPaidAmount !== undefined) {
      setCashAmountInput(String(Number(inv.cashPaidAmount) || 0));
      setBankAmountInput(String(Number(inv.bankPaidAmount) || 0));
    } else {
      if (inv.paymentMethod === 'card' || inv.paymentMethod === 'bank_transfer') {
        setBankAmountInput(String(Number(inv.paidAmount) || 0));
        setCashAmountInput('0');
      } else if (inv.paymentMethod === 'cash') {
        setCashAmountInput(String(Number(inv.paidAmount) || 0));
        setBankAmountInput('0');
      } else {
        setCashAmountInput('0');
        setBankAmountInput('0');
      }
    }
    setCashCurrencyCode(inv.cashCurrency||inv.currency||'ILS');
    setCashExchangeRate(inv.cashExchangeRate||inv.exchangeRate||1);
    setBankCurrencyCode(inv.bankCurrency||inv.currency||'ILS');
    setBankExchangeRate(inv.bankExchangeRate||inv.exchangeRate||1);
    previousCurrency.current=inv.currency||'ILS';
    setSelectedCurrencyCode(inv.currency||'ILS');
    setCustomExchangeRate(inv.exchangeRate||1);

    const effectiveTaxAmount = Number(inv.taxAmount !== undefined ? inv.taxAmount : inv.taxTotal) || 0;
    if (typeof inv.taxRate === 'number') {
      setTaxRate(inv.taxRate);
      setTaxEnabled(inv.taxRate > 0 || effectiveTaxAmount > 0);
    } else {
      // Never inherit the VAT rate of a different open invoice.
      setTaxRate(0);
      setTaxEnabled(effectiveTaxAmount > 0);
    }

    const rawItems = Array.isArray(inv.items) ? inv.items : [];
    if (rawItems.length === 0) {
      setTableLines([
        {
          id: generateUniqueLineId(),
          barcode: '',
          itemName: '',
          description: '',
          notes: '',
          hasDimensions: false,
          length: 1,
          width: 1,
          count: 1,
          quantity: 1,
          unit: 'حبة',
          unitPrice: 0,
          discount: 0,
          tax: 0,
          total: 0,
          attachments: []
        }
      ]);
      setEditingPosInvoiceId(revision?null:inv.id);
      setDailyFocusRequest(value=>value+1);
      setTimeout(() => {
        isInvoiceLoadingRef.current = false;
      }, 100);
      return;
    }

    const loadedLines: PosTableLine[] = rawItems.map((it: any, idx) => {
      const invItem = it.itemId ? inventoryById.get(it.itemId) : inventory.find(i=>it.itemCode && i.code===it.itemCode);
      const hasDims = isDimensionalInvoiceItem(it);
      const lengthVal = Number(it.length) || (hasDims ? 1 : 0);
      const widthVal = Number(it.width) || (hasDims ? 1 : 0);
      const countVal = Number(it.count) || 1;
      const qtyVal = Number(it.quantity ?? it.qty ?? 1);
      const unitPriceVal = Number(it.unitPrice !== undefined ? it.unitPrice : it.price) || 0;
      const discountVal = Number(it.discount) || 0;
      const taxVal = Number(it.tax) || 0;
      const calculatedLineTotal = it.total !== undefined 
        ? Number(it.total) 
        : (it.totalPrice !== undefined 
            ? Number(it.totalPrice) 
            : Math.max(0, (qtyVal * unitPriceVal) - discountVal + taxVal));

      return {
        id: 'loaded-' + (it.id || idx),
        sourceInvoiceLineIndex: idx,
        itemCode: it.itemCode || invItem?.code || '',
        barcode: it.barcode || invItem?.barcode || '',
        itemName: it.itemName || invItem?.name || '',
        description: it.description || '',
        notes: it.notes || '',
        hasDimensions: hasDims,
        length: lengthVal,
        width: widthVal,
        count: countVal,
        quantity: qtyVal,
        unit: it.unit || (hasDims ? 'م²' : (invItem?.unit || 'حبة')),
        unitPrice: unitPriceVal,
        discount: discountVal,
        tax: taxVal,
        taxRate: it.taxRate !== undefined ? Number(it.taxRate) : undefined,
        total: Number(calculatedLineTotal) || 0,
        attachments: it.attachments || [],
        imageThumbnail: it.imageThumbnail || invItem?.imageUrl || '',
        inventoryItemId: it.itemId || invItem?.id
      };
    });

    setTableLines(loadedLines);
    setDailyFocusRequest(value=>value+1);
    if (loadedLines.length > 0) {
      setActiveRowId(loadedLines[0].id);
    }
    setEditingPosInvoiceId(revision?null:inv.id);
    setTimeout(() => {
      isInvoiceLoadingRef.current = false;
    }, 100);
  };

  // An externally opened posted invoice (including "approve and edit"
  // from Excel drafts) must first use a confirmed, version-matched baseline.
  // An optimistic TEMP invoice may be renumbered by PostgreSQL moments later.
  // The editor must never take a fingerprint from that optimistic projection.
  useEffect(() => {
    if(!editingPosInvoiceId){
      setEditOpenStatus(null);
      if(!currentEditingInvoiceIdRef.current)lastLoadedInvoiceIdRef.current=null;
      return;
    }
    if(revisionTarget){
      setEditingPosInvoiceId(null);
      alert('احفظ تعديل المستند الحالي أولاً.');
      return;
    }
    if(operation!=='sale'){
      const dirty=tableLines.some(l=>!!l.itemName.trim()||Number(l.unitPrice||0)>0)||
        !!invoiceNotes.trim()||!!paymentNotes.trim()||
        Number(cashAmountInput||0)!==0||Number(bankAmountInput||0)!==0||!!returnSourceId;
      if(dirty){
        setEditingPosInvoiceId(null);
        alert('احفظ مسودة الكاشير الحالية أو علّقها قبل فتح فاتورة البيع.');
        return;
      }
      setOperation('sale');
      return;
    }
    if(lastLoadedInvoiceIdRef.current===editingPosInvoiceId){
      setEditOpenStatus(null);
      return;
    }
    if(!unifiedRepository){
      setEditOpenStatus({id:editingPosInvoiceId,loading:false,
        message:'مستودع الفواتير غير جاهز. لن نفتـح فاتورة معتمدة للتعديل قبل التحقق من نسخة الحفظ.'});
      return;
    }
    const invoiceId=editingPosInvoiceId;
    let active=true;
    setEditOpenStatus({id:invoiceId,loading:true,message:'جارٍ تحميل النسخة المحلية…'});
    void localPosInvoiceForEditor(unifiedRepository,invoiceId).then(({invoice:verified,version})=>{
      if(!active || currentEditingInvoiceIdRef.current!==invoiceId)return;
      loadInvoiceToScreen(verified,undefined,version);
      setEditOpenStatus(null);
    }).catch(error=>{
      if(!active)return;
      setEditOpenStatus({id:invoiceId,loading:false,
        message:posInvoiceEditOpeningMessage(error)});
    });
    return()=>{active=false;};
  }, [editingPosInvoiceId,operation,revisionTarget,unifiedRepository,editOpenRetry]);

  // Skip intermediate selections during rapid navigation. No network result
  // can replace typed data, change the editor identity or move keyboard focus.
  useEffect(()=>{
    setInvoiceWarning('');
    conflictingInvoice.current=null;
    const id=editingPosInvoiceId,signature=openedInvoiceSignatureRef.current;
    if(!id||!openedVersion||!signature||!unifiedRepository||
        lastLoadedInvoiceIdRef.current!==id||!navigator.onLine)return;
    let active=true;
    const timer=window.setTimeout(()=>{
      void unifiedRepository.getAuthoritativeInvoiceBaseline(id).then(row=>{
        if(active)assertOpenedInvoice(row.value as unknown as Invoice,row.version,signature,openedVersion);
      }).catch(error=>{
        if(!active||currentEditingInvoiceIdRef.current!==id)return;
        const conflict=/CONCURRENT_MODIFICATION|NOT_VISIBLE|PENDING_LOCAL/.test(String(error));
        if(conflict)conflictingInvoice.current=id;
        setInvoiceWarning(conflict
          ?'تغيّرت الفاتورة أو لم تعد متاحة. احتفظ بتعديلاتك وراجع النسخة المعتمدة قبل الحفظ.'
          :'تظهر النسخة المحلية. سيُراجع السيرفر رقم النسخة عند المزامنة قبل اعتماد التعديل.');
      });
    },500);
    return ()=>{active=false;window.clearTimeout(timer);};
  },[editingPosInvoiceId,openedVersion,openGeneration,unifiedRepository]);

  // A PostgreSQL ACK for the specific invoice makes a pending editor eligible
  // for another targeted read. No polling, bulk invoice download, or writes.
  useEffect(()=>{
    if(!editingPosInvoiceId||!unifiedRepository)return;
    const id=editingPosInvoiceId;
    return unifiedRepository.subscribe((_changed,keys)=>{
      if(lastLoadedInvoiceIdRef.current===id)return;
      if(keys?.some(key=>key.entity==='invoices'&&key.id===id))
        setEditOpenRetry(v=>v+1);
    });
  },[editingPosInvoiceId,unifiedRepository]);

  const operationHistory=useMemo(()=>operation==='sale'?invoices:cashierHistoryRows(operation,purchases,salesReturns,purchaseReturns),[operation,invoices,purchases,salesReturns,purchaseReturns]);
  const printOperationDocument=(id:string)=>{
    if(operation==='purchase'){const doc=purchases.find(r=>r.id===id);if(doc)setSelectedPurchaseForPrint(doc);}
    else if(operation==='saleReturn'){const doc=salesReturns.find(r=>r.id===id);if(doc)setSelectedSalesReturnForPrint(doc);}
    else if(operation==='purchaseReturn'){const doc=purchaseReturns.find(r=>r.id===id);if(doc)setSelectedReturnForPrint(doc);}
  };
  const invoicesForDate = useMemo(() => {
    return (operationHistory || [])
      .filter(inv => inv.workflowStatus!=='quotation' && (inv.date === invoiceDate || (inv.createdAt && inv.createdAt.split('T')[0] === invoiceDate)))
      .sort((a, b) => {
        const numA = parseInt((a.invoiceNumber || '').replace(/\D/g, ''), 10) || 0;
        const numB = parseInt((b.invoiceNumber || '').replace(/\D/g, ''), 10) || 0;
        if (numA !== numB) return numA - numB;
        return (a.createdAt || '').localeCompare(b.createdAt || '');
      });
  }, [operationHistory, invoiceDate]);

  const currentInvoiceIndexForDate = useMemo(() => {
    if(operation!=='sale')return -1;
    if (!editingPosInvoiceId) return -1;
    return invoicesForDate.findIndex(inv => inv.id === editingPosInvoiceId);
  }, [operation,invoicesForDate, editingPosInvoiceId]);

  // Daily list and numbered navigation share a confirmed local baseline.
  // Reopening a stale row must still protect edits with the discard prompt.
  const requestVerifiedSalesInvoiceOpen=(inv:Invoice)=>{
    if(operation!=='sale'){printOperationDocument(inv.id);return;}
    if(posSaveUiInFlightRef.current || isPostingCloudInvoice)return;
    if(revisionTarget){
      alert('احفظ تعديل المستند الحالي أو ألغِه قبل فتح فاتورة أخرى.');
      return;
    }
    if(excelCashierOrigin){
      alert('المسودة الحالية غير معتمدة. احفظها أو علّقها قبل فتح فاتورة محفوظة.');
      return;
    }
    if((invoiceOpen&&invoiceOpen.phase!=='checking')||heldOperationRef.current)return;
    if(inv.id===lastLoadedInvoiceIdRef.current&&!invoiceWarning){setInvoiceOpen(null);requestEditorFocus();return;}
    const dirty=editingPosInvoiceId
      ? !unchangedPosDraft(initialEditorDraft.current,latestEditorDraft.current)
      : tableLines.some(line=>line.itemName.trim()||Number(line.total)>0||line.notes?.trim()||
          line.description?.trim()||line.attachments?.length||Number(line.unitPrice)>0)||
        !!invoiceNotes.trim()||!!paymentNotes.trim()||!!subCustomerName.trim()||!!customCustomerText.trim()||
        !!resumedHeldInvoiceIdRef.current||!!Number(additionalCharges)||!!Number(overallDiscount)||
        Number(cashAmountInput||0)!==0||Number(bankAmountInput||0)!==0;
    // The sidebar row is for confirmation only. Load the committed record by ID.
    setInvoiceOpen({invoice:inv,phase:dirty?'confirm':'checking'});
  };

  React.useLayoutEffect(()=>{
    if(!invoiceOpen)return;
    if(operation!=='sale'||revisionTarget||excelCashierOrigin||isPostingCloudInvoice||heldBusy){
      setInvoiceOpen(null);
      return;
    }
    if(invoiceOpen.phase!=='checking')return;
    const {invoice}=invoiceOpen;
    let active=true;
    const before=latestEditorDraft.current;
    const fail=(error:string)=>setInvoiceOpen({invoice,phase:'failed',error});
    if(!unifiedRepository){fail('مستودع الفواتير غير جاهز. أعد المحاولة.');return;}
    void localPosInvoiceForEditor(unifiedRepository,invoice.id).then(({invoice:verified,version})=>{
      if(!active)return;
      if(posSaveUiInFlightRef.current||heldOperationRef.current||
         !unchangedPosDraft(before,latestEditorDraft.current)){
        setInvoiceOpen({invoice,phase:'confirm'});
        return;
      }
      handleClearInvoiceDirect(true);
      loadInvoiceToScreen(verified,undefined,version);
      setInvoiceOpen(null);
      restoreCashierAfterDialog();
    }).catch(error=>{if(active)fail(posInvoiceEditOpeningMessage(error));});
    return ()=>{active=false;};
  },[invoiceOpen,unifiedRepository,operation,editingPosInvoiceId,revisionTarget,excelCashierOrigin,isPostingCloudInvoice,heldBusy]);

  const handleNavFirst = () => {
    if (invoicesForDate.length === 0) return;
    requestVerifiedSalesInvoiceOpen(invoicesForDate[0]);
    posSound.beep();
  };

  const handleNavPrev = () => {
    if (invoicesForDate.length === 0) return;
    if (currentInvoiceIndexForDate === -1) {
      // إذا كان المستخدم في وضع إدخال فاتورة جديدة، الانتقال للسابق يفتح آخر فاتورة لليوم
      requestVerifiedSalesInvoiceOpen(invoicesForDate[invoicesForDate.length - 1]);
    } else {
      const idx = Math.max(0, currentInvoiceIndexForDate - 1);
      requestVerifiedSalesInvoiceOpen(invoicesForDate[idx]);
    }
    posSound.beep();
  };

  const handleNavNext = () => {
    if (invoicesForDate.length === 0) return;
    if (currentInvoiceIndexForDate === -1) return;
    if (currentInvoiceIndexForDate < invoicesForDate.length - 1) {
      requestVerifiedSalesInvoiceOpen(invoicesForDate[currentInvoiceIndexForDate + 1]);
    } else {
      // عند الوصول لآخر فاتورة اليوم، التالي ينقل المستخدم لإدخال فاتورة جديدة
      handleClearInvoiceDirect(true);
    }
    posSound.beep();
  };

  const handleNavLast = () => {
    if (invoicesForDate.length === 0) return;
    requestVerifiedSalesInvoiceOpen(invoicesForDate[invoicesForDate.length - 1]);
    posSound.beep();
  };

  const handleJumpToInvoiceIndex = (index1Based: number) => {
    if (invoicesForDate.length === 0) return;
    const targetIdx = index1Based - 1;
    if (targetIdx >= 0 && targetIdx < invoicesForDate.length) {
      requestVerifiedSalesInvoiceOpen(invoicesForDate[targetIdx]);
      posSound.beep();
    } else if (targetIdx >= invoicesForDate.length) {
      handleClearInvoiceDirect(true);
      posSound.beep();
    }
  };

  const handleClearInvoiceDirect = (silent = false) => {
    setOpenedVersion(undefined);
    initialEditorDraft.current=null;
    captureOpenedDraft.current=false;
    setExcelCashierOrigin(null);
    setRevisionTarget(null);
    draftIdRef.current = crypto.randomUUID();
    // Avoid reusing a held ID after abandoning a resumed invoice.
    resumedHeldInvoiceIdRef.current=null;
    setEditingPosInvoiceId(null);
    currentEditingInvoiceIdRef.current = null;
    lastLoadedInvoiceIdRef.current = null;
    openedInvoiceSignatureRef.current = null;
    isInvoiceLoadingRef.current = false;
    const newLineId=generateUniqueLineId();
    setActiveRowId(newLineId);
    sidebarInteractionRef.current=false;
    setDailyFocusRequest(value=>value+1);
    setTableLines([
      {
        id: newLineId,
        itemCode: '',
        barcode: '',
        itemName: '',
        description: '',
        notes: '',
        hasDimensions: false,
        unit: 'حبة',
        count: 1,
        discount: 0,
        tax: 0,
        attachments: [],
        length: 1,
        width: 1,
        quantity: 1,
        unitPrice: 0,
        total: 0
      }
    ]);
    setAdditionalCharges(0);
    setOverallDiscount(0);
    setInvoiceNotes('');
    setPaymentNotes('');
    setQuickBarcodeVal('');
    setInvoiceWorkflowStatus('new');
    setCashAmountInput('0');
    setBankAmountInput('0');

    setInvoiceSeqNumber('');
    // Ctrl+N, navigation beyond the last invoice, and Cancel/New all use
    // the saved date pin. Without a pin the device's current local date wins.
    setInvoiceDate(dateForNewPosInvoice(posLayoutConfig));
    try {
      activeDraftStorage.removeItem(POS_FULL_DRAFT_KEY);
    } catch {}

    setSubCustomerId('');
    setSubCustomerName('');
    setSubCustomerPhone('');
    setCustomCustomerText('');
    setReturnSourceId('');
    if(operation!=='sale'){const primary=operation==='purchase'?parties.find(isCashSupplier):undefined;setPosTargetType(operation==='saleReturn'?'customer':'supplier');setSelectedCustomerId(primary?.id||'');setCustomerCode(primary?.code||'');setCustomerName(primary?.name||'');return;}
    setPosTargetType('customer');

    const defaultCashCust = customers.find(c => c.code === 'CUST-0001' || c.code === '1');
    if (defaultCashCust) {
      setSelectedCustomerId(defaultCashCust.id);
      setCustomerName(defaultCashCust.name);
      setCustomerCode(defaultCashCust.code);
    } else {
      setSelectedCustomerId('');
      setCustomerName('زبون نقدي');
      setCustomerCode('');
    }
  };

  // The active draft has already been restored by the state initializers.
  // Never clear a draft automatically just because the app was reopened.

  // البدء بفاتورة جديدة فوراً وتفريغ الشاشة (جديد Ctrl+N)
  const handleStartNewInvoice = () => {
    if(excelCashierOrigin){
      void saveNativeExcelDraft();
      return;
    }
    if (posSaveUiInFlightRef.current) {
      alert('عملية حفظ الفاتورة لم تكتمل بعد. لا يمكن فتح فاتورة جديدة حتى يؤكد الجهاز حفظ العملية محلياً.');
      return;
    }
    if (heldOperationRef.current || newInvoiceConfirmation || selectedInvoiceForPrint) return;
    const hasUnsentInput = !!revisionTarget || !!currentEditingInvoiceIdRef.current || !!editingPosInvoiceId ||
      tableLines.some(line => !!line.itemName?.trim() || Number(line.unitPrice || 0) > 0) ||
      !!invoiceNotes.trim() || !!paymentNotes.trim() || !!subCustomerName.trim() ||
      !!customCustomerText.trim() || !!subCustomerId || Number(cashAmountInput||0)!==0 || Number(bankAmountInput||0)!==0 ||
      (!!selectedCustomerId && !(operation==='purchase'&&isCashSupplier({id:selectedCustomerId})) && !customers.some(c=>c.id===selectedCustomerId&&(c.code==='CUST-0001'||c.code==='1')));
    if (hasUnsentInput) {
      setNewInvoiceConfirmation(true);
      return;
    }
    completeNewInvoice();
  };

  const completeNewInvoice = () => {
    // Check again after the in-app confirmation; never reset an in-flight write.
    if (posSaveUiInFlightRef.current || heldOperationRef.current) return;
    setNewInvoiceConfirmation(false);
    handleClearInvoiceDirect(true);
    setPaymentMethod('cash');setTransactionType('cash');setDiscountType('amount');
    setSelectedCurrencyCode(settings.baseCurrencyCode||'ILS');setCustomExchangeRate(1);
    setCashCurrencyCode(settings.baseCurrencyCode||'ILS');setBankCurrencyCode(settings.baseCurrencyCode||'ILS');
    setCashExchangeRate(1);setBankExchangeRate(1);setCashTreasuryCode('CASH-1101');setSelectedTreasuryCode('CASH-1101');setBankTreasuryCode('');
    setRepresentative('');setShippingDetails({carrier:'',tracking:'',address:''});
    // A fresh editor does not dismiss the daily log or reopen the marked row.
    setDailyFocusRequest(value => value + 1);
    posSound.beep();
    try {
      localStorage.removeItem('alnoor_last_focused_element');
    } catch {}
  };
  const resolveNewInvoice=async(action:'save'|'hold'|'discard')=>{
    if(newInvoiceBusy||posSaveUiInFlightRef.current||heldOperationRef.current)return;
    if(action==='discard'){completeNewInvoice();return;}
    setNewInvoiceBusy(true);
    try{
      allowLocalHoldForLeaveRef.current=action==='hold';
      const ok=action==='save'?await handleSaveInvoice('none',true):await handleHoldInvoice();
      if(ok===true)completeNewInvoice();
    }finally{allowLocalHoldForLeaveRef.current=false;setNewInvoiceBusy(false);}
  };
  const restoreCashierAfterDialog=()=>{
    // Run after React unmounts the dialog, not while its buttons still own
    // focus. The shared overlay lifecycle will choose the valid POS field.
    focusReturnPendingRef.current=true;
    sidebarInteractionRef.current=false;
    setDailyFocusRequest(value=>value+1);
  };
  const cancelNewInvoice = () => {
    if(newInvoiceBusy)return;
    setNewInvoiceConfirmation(false);
    restoreCashierAfterDialog();
  };

  // Clear / Void Invoice (إلغاء)
  const handleClearInvoice = () => {
    if (confirm(editingPosInvoiceId ? 'هل ترغب في إلغاء التعديل والعودة إلى الكشف؟' : 'هل ترغب في تفريغ بيانات الفاتورة والبدء بفاتورة جديدة؟')) {
      if (editingPosInvoiceId) {
        setEditingPosInvoiceId(null);
      }
      handleClearInvoiceDirect();
      
      try {
        activeDraftStorage.removeItem(POS_FULL_DRAFT_KEY);
      } catch {}

      const defaultCashCust = customers.find(c => c.code === 'CUST-0001' || c.code === '1');
      if (defaultCashCust && posTargetType === 'customer') {
        setSelectedCustomerId(defaultCashCust.id);
        setCustomerName(defaultCashCust.name);
        setCustomerCode(defaultCashCust.code);
      } else {
        setSelectedCustomerId('');
        setCustomerName('عميل كاشير نقدي');
        setCustomerCode('');
      }

      setSubCustomerId('');
      setSubCustomerName('');
      setSubCustomerPhone('');
      setCustomCustomerText('');
      posSound.beep();
    } else {
      restoreCashierAfterDialog();
    }
  };

  // Keyboard Shortcuts (Ctrl+S, Alt+D, F2, F9, F10 and custom button shortcuts)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!cashierEntryRef.current || selectedInvoiceForPrint || document.querySelector('[data-receipt-voucher-modal="true"], [data-payment-voucher-modal="true"], .account-transfer-overlay')) return;
      const isCashierSaveShortcut = matchKeyboardShortcut(e, 'Ctrl+S');
      if ((e.defaultPrevented && !isCashierSaveShortcut) || e.isComposing || e.keyCode === 229) return;
      const keyTarget = e.target instanceof HTMLElement ? e.target : null;
      if (newInvoiceConfirmation || partyDialog || isQuickAddOpen || isDraftQueueOpen || leaveTargetTab ||
          isItemSearchOpen || isCameraScannerOpen || isInlineCameraOpen || isHeldInvoicesOpen || isInvoicesReviewOpen ||
          isPriceEditOpen || isCustomerLedgerOpen || isSpecialPricesModalOpen || isAddPartyModalOpen ||
          isButtonCustomizerOpen || isLayoutDesignerOpen || isDeletedInvoicesOpen || isAuditLogModalOpen ||
          isCalculatorOpen || isRequisitionOpen || isFavoritesOpen || activeLineForAttachments ||
          document.querySelector('[aria-modal="true"]')) return;
      if (keyTarget?.closest('[data-pos-daily-invoices]') || document.activeElement?.closest('[data-pos-daily-invoices]')) return;
      if (e.key === 'F5' || e.code === 'F5') return;
      // These five actions always take precedence over saved custom buttons.
      const action = isCashierSaveShortcut ? 'save' :
        matchKeyboardShortcut(e,'Ctrl+D') ? 'print' :
        matchKeyboardShortcut(e,'Alt+S') ? 'pay' :
        matchKeyboardShortcut(e,'Alt+D') ? 'pay-print' :
        matchKeyboardShortcut(e,'Ctrl+N') ? 'new' : null;
      if(action){
        e.preventDefault();e.stopPropagation();
        if(e.repeat || posSaveUiInFlightRef.current || heldOperationRef.current)return;
        if(action==='save')void handleSaveInvoice('none',true);
        else if(action==='print')void handleSaveInvoice('prompt',true);
        else if(action==='pay')handleQuickPayCash('none');
        else if(action==='pay-print')handleQuickPayCash('thermal-direct');
        else handleStartNewInvoice();
        return;
      }
      // F9 is reserved for hold, even when an old profile assigns it elsewhere.
      if(matchKeyboardShortcut(e,'F9')){
        e.preventDefault();e.stopPropagation();
        if(e.repeat || posSaveUiInFlightRef.current || heldOperationRef.current)return;
        void handleHoldInvoice();
        return;
      }
      // Retain unrelated custom shortcuts and add-row, not obsolete payment aliases.
      if (matchKeyboardShortcut(e,'Ctrl+Enter') || matchKeyboardShortcut(e,'F10')) return;
      const matchingBtn = posButtons.find(b => b.isVisible && b.shortcut &&
        !['save_invoice','save_and_print','quick_pay_cash','pay_cash_and_print','new_invoice','hold_invoice'].includes(b.actionType) &&
        matchKeyboardShortcut(e,b.shortcut) &&
        !(keyTarget?.closest('input,textarea,select,[contenteditable="true"]') &&
          !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length===1));
      if(matchingBtn || matchKeyboardShortcut(e,'F2')){
        e.preventDefault();e.stopPropagation();
        if(e.repeat || posSaveUiInFlightRef.current || heldOperationRef.current)return;
        if(matchingBtn)handleExecuteButtonAction(matchingBtn);
        else handleAddNewRow();
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [posButtons, handleSaveInvoice, handleHoldInvoice, handleExecuteButtonAction, handleAddNewRow, handleQuickPayCash, customerName, selectedCustomerId, partyDialog, isQuickAddOpen, isDraftQueueOpen,newInvoiceConfirmation,selectedInvoiceForPrint,leaveTargetTab,isItemSearchOpen,isCameraScannerOpen,isInlineCameraOpen,isHeldInvoicesOpen,isInvoicesReviewOpen,isPriceEditOpen,isCustomerLedgerOpen,isSpecialPricesModalOpen,isAddPartyModalOpen,isButtonCustomizerOpen,isLayoutDesignerOpen,isDeletedInvoicesOpen,isAuditLogModalOpen,isCalculatorOpen,isRequisitionOpen,isFavoritesOpen,activeLineForAttachments]);

  const isPhone = useIsMobile(768);
  const [forceDesktopMode, setForceDesktopMode] = useState<boolean>(() => {
    return !!peekCashierRequest()?.documentId||!!peekCashierRequest()?.excelDraft||!!editingPosInvoiceId||!!savedPosDraft.revisionTarget||(typeof sessionStorage !== 'undefined' && sessionStorage.getItem('pos_force_desktop') === 'true');
  });

  // Register before paint so rapid navigation cannot race a recently edited form.
  React.useLayoutEffect(()=>{
    if(isPhone && !forceDesktopMode)return;
    const onLeaveIntent=(event:Event)=>{
      if(leaveApprovedRef.current)return;
      const intent=event as CustomEvent<PosLeaveIntentDetail>;
      if(!intent.detail?.targetTab)return;
      if(leaveTargetTab || newInvoiceConfirmation || invoiceOpen){event.preventDefault();return;}
      const savedDocument=!!revisionTarget||!!currentEditingInvoiceIdRef.current||!!editingPosInvoiceId;
      const newDraftHasContent=!savedDocument && (
        !!excelCashierOrigin || !!resumedHeldInvoiceIdRef.current || !!returnSourceId ||
        !!overallDiscount || !!additionalCharges || !!subCustomerPhone.trim() ||
        !!shippingDetails.address?.trim() || (!!shippingDetails.carrier?.trim() && shippingDetails.carrier.trim()!=='توصيل محلي') || !!shippingDetails.tracking?.trim() ||
        tableLines.some(line=>!!line.itemName?.trim() || !!line.notes?.trim() || !!line.description?.trim() ||
          !!line.attachments?.length || Number(line.unitPrice||0)>0 ||
          Number(line.total||0)>0) ||
        !!invoiceNotes.trim() || !!paymentNotes.trim() ||
        !!subCustomerName.trim() || !!subCustomerId ||
        !!customCustomerText.trim() || Number(cashAmountInput)!==0 ||
        Number(bankAmountInput)!==0 ||
        (!!selectedCustomerId && !(operation==='purchase'&&isCashSupplier({id:selectedCustomerId})) && !customers.some(c => c.id===selectedCustomerId &&
          (c.code==='CUST-0001'||c.code==='1'))));
      if(needsPosLeavePrompt({
        savedDocument, newDraftHasContent,
        initial:initialEditorDraft.current, current:latestEditorDraft.current,
        busy:!!(posSaveUiInFlightRef.current || heldOperationRef.current || pendingGalleryUploadsRef.current>0)
      })){
        event.preventDefault();
        setLeaveTargetTab(intent.detail.targetTab);
        return;
      }
      // Prevent a stale automatic form copy from appearing on the next visit.
      try{
        const blank=JSON.stringify({ownerId,tableLines:[]});
        activeDraftStorage.setItem(POS_FULL_DRAFT_KEY,blank);
        if(activeDraftStorage.getItem(POS_FULL_DRAFT_KEY)!==blank)
          throw new Error('POS_DRAFT_CLEAR_NOT_CONFIRMED');
        // Drop only the editor identity after the blank checkpoint succeeds.
        // Never save, hold or issue a revision for a view-only visit.
        if(editingPosInvoiceId||currentEditingInvoiceIdRef.current)setEditingPosInvoiceId(null);
      }catch{
        event.preventDefault();
        alert('تعذّر تجهيز فاتورة فارغة عند العودة، لذلك بقيت شاشة الكاشير مفتوحة.');
      }
    };
    window.addEventListener(POS_LEAVE_INTENT_EVENT,onLeaveIntent);
    return()=>window.removeEventListener(POS_LEAVE_INTENT_EVENT,onLeaveIntent);
  },[isPhone,forceDesktopMode,editingPosInvoiceId,tableLines,invoiceNotes,paymentNotes,
    subCustomerName,subCustomerId,customCustomerText,cashAmountInput,bankAmountInput,
    selectedCustomerId,customers,ownerId,POS_FULL_DRAFT_KEY,leaveTargetTab,newInvoiceConfirmation,operation,revisionTarget,
    excelCashierOrigin,returnSourceId,overallDiscount,additionalCharges,subCustomerPhone,shippingDetails,setEditingPosInvoiceId,invoiceOpen]);

  const completeCashierDeparture=async(target:string)=>{
    // A confirmed blank checkpoint prevents the previous invoice from returning.
    try{
      const blank=JSON.stringify({ownerId,tableLines:[]});
      activeDraftStorage.setItem(POS_FULL_DRAFT_KEY,blank);
      if(activeDraftStorage.getItem(POS_FULL_DRAFT_KEY)!==blank)throw new Error('POS_DRAFT_CLEAR_NOT_CONFIRMED');
      await flushActiveDraft(POS_FULL_DRAFT_KEY);
    }catch(error){
      console.error('Unable to reset cashier draft before navigation',error);
      alert('تعذّر تأكيد فتح كاشير فارغ على هذا الجهاز. لن نغادر تلقائياً، ويرجى عدم مسح بيانات الموقع.');
      return;
    }
    leaveApprovedRef.current=true;
    try{setActiveTab(target);}finally{leaveApprovedRef.current=false;}
    setLeaveTargetTab(null);
  };
  const resolveCashierDeparture=async(action:'save'|'hold'|'discard')=>{
    if(!leaveTargetTab||leaveBusy||posSaveUiInFlightRef.current||heldOperationRef.current)return;
    const destination=leaveTargetTab;
    setLeaveBusy(true);
    try{
      if(action==='discard'){
        handleClearInvoiceDirect(true);
        setPaymentNotes('');setPaymentMethod('cash');setInvoiceWorkflowStatus('new');
        await completeCashierDeparture(destination);
        return;
      }
      allowLocalHoldForLeaveRef.current=action==='hold';
      const saved=action==='save'
        ? await handleSaveInvoice('none',true)
        : await handleHoldInvoice();
      if(saved===true)await completeCashierDeparture(destination);
    }catch(error){
      console.error('Cashier leave action failed',error);
      alert('تعذّر إكمال العملية، بقيت الفاتورة في شاشة الكاشير. تحقق من حالة الحفظ قبل إعادة المحاولة.');
    }finally{
      allowLocalHoldForLeaveRef.current=false;
      setLeaveBusy(false);
    }
  };

  const cycleCashierOperation=async()=>{
    if(excelCashierOrigin){
      alert('أنت في وضع مسودات Excel. احفظ أو اعتمد المسودة أولاً قبل تغيير نوع عملية الكاشير.');
      return;
    }
    if(posSaveUiInFlightRef.current||heldOperationRef.current||pendingGalleryUploadsRef.current>0||selectedInvoiceForPrint||newInvoiceConfirmation||leaveTargetTab)return;
    const dirty=!!revisionTarget||!!currentEditingInvoiceIdRef.current||!!editingPosInvoiceId||tableLines.some(l=>!!l.itemName?.trim()||Number(l.unitPrice||0)>0||Number(l.total||0)>0)||!!invoiceNotes.trim()||!!paymentNotes.trim()||!!subCustomerName.trim()||!!subCustomerId||!!customCustomerText.trim()||Number(cashAmountInput||0)!==0||Number(bankAmountInput||0)!==0||Number(additionalCharges||0)!==0||Number(overallDiscount||0)!==0|| (!!selectedCustomerId&&!(operation==='purchase'&&isCashSupplier({id:selectedCustomerId}))&&!customers.some(c=>c.id===selectedCustomerId&&(c.code==='CUST-0001'||c.code==='1')));
    if(dirty){alert('احفظ الفاتورة الحالية أو علّقها أو ألغها أولًا قبل تبديل نوع العملية.');return;}
    try{const blank=JSON.stringify({ownerId,tableLines:[]});activeDraftStorage.setItem(POS_FULL_DRAFT_KEY,blank);if(activeDraftStorage.getItem(POS_FULL_DRAFT_KEY)!==blank)throw Error('DRAFT_NOT_CONFIRMED');await flushActiveDraft(POS_FULL_DRAFT_KEY);}catch{alert('تعذر تأكيد المسودة المحلية؛ بقيت العملية الحالية.');return;}
    const next=nextCashierOperation(operation,allowedOperations);
    if(next===operation)return;
    setOperation(next);setReturnSourceId('');draftIdRef.current=crypto.randomUUID();
    setPosTargetType(next==='sale'||next==='saleReturn'?'customer':'supplier');setSelectedCustomerId('');setCustomerCode('');setCustomerName('');
    if(next==='purchase'){const primary=parties.find(isCashSupplier);setSelectedCustomerId(primary?.id||'');setCustomerCode(primary?.code||'');setCustomerName(primary?.name||'');}
    if(next==='sale'){const cust=customers.find(c=>c.code==='CUST-0001'||c.code==='1');setSelectedCustomerId(cust?.id||'');setCustomerCode(cust?.code||'');setCustomerName(cust?.name||'زبون نقدي');}
    setInvoiceWorkflowStatus('new');setPaymentMethod('credit');setIsDailyInvoicesOpen(false);setDailyListMode('sales');setDailyMarkedInvoiceId(null);
  };
  const selectReturnSource=(id:string)=>{
    if(!isReturnOperation||posSaveUiInFlightRef.current)return;
    if(revisionTarget){alert('الفاتورة الأصلية ثابتة أثناء تعديل المرتجع.');return;}
    if(tableLines.some(l=>l.itemName.trim())){alert('احفظ أو ألغ البنود الحالية قبل تغيير الفاتورة الأصلية.');return;}
    const source=returnSources.find(i=>i.id===id);if(!source)return;
    try{cashierReturnQuote(operation,source,salesReturns,purchaseReturns,stockMovements,[]);}catch(e){alert(String(e));return;}
    handleClearInvoiceDirect(true);setReturnSourceId(source.id);
    const type=source.counterpartyType||(operation==='saleReturn'?'customer':'supplier'),partyId=source.counterpartyId||('customerId' in source?source.customerId:source.supplierId);
    setPosTargetType(type);setSelectedCustomerId(partyId||'');setCustomerName('customerName' in source?source.customerName:source.supplierName);setCustomerCode(parties.find(p=>p.id===partyId)?.code||employees.find(p=>p.id===partyId)?.code||'');
    const code=source.currency||'ILS';previousCurrency.current=code;setSelectedCurrencyCode(code);setCustomExchangeRate(source.exchangeRate||1);setCashCurrencyCode(code);setBankCurrencyCode(code);setCashExchangeRate(source.exchangeRate||1);setBankExchangeRate(source.exchangeRate||1);setTaxRate(source.taxRate||0);setTaxEnabled(!!source.taxRate);
    setBranch(branches.find(b=>b.id===source.branchId)?.name||branch);if('warehouseId' in source)setWarehouse(warehouses.find(w=>w.id===source.warehouseId)?.name||warehouse);
  };
  /** Load any pending Excel draft directly into the FULL native cashier UI.
   * No sale is posted or invoice number allocated by this function.
   * The same function handles first open and automatic next/skip navigation. */
  const openExcelDraftInCashier=(
    draft:import('../services/liveSheetService').MultiItemDraftInvoice,
    index:number,total:number
  )=>{
    const targetType=draft.counterpartyType||'customer';
    // Resolve missing prices from the ACTUAL registered customer's special
    // price rules. Explicit Excel/manual prices are immutable until edited.
    const lines=excelDraftToCashierLines(draft,inventory,(item,customerId)=>
      getItemPriceForCustomer(item,targetType==='customer'?customerId:undefined,
        draft.pricingTier||pricingTier).price);
    handleClearInvoiceDirect(true);
    setOperation('sale');
    setRevisionTarget(null);
    setEditingPosInvoiceId(null);
    currentEditingInvoiceIdRef.current=null;
    lastLoadedInvoiceIdRef.current=null;
    openedInvoiceSignatureRef.current=null;
    setInvoiceSeqNumber('');
    draftIdRef.current=draft.id;
    setExcelCashierOrigin({
      draftId:draft.id,index:Math.max(0,index),total:Math.max(1,total),
      sourceAmount:draft.sourceTotalAmount,
      sourceDescription:draft.sourceDescription,
      originalCustomerName:draft.originalCustomerName||draft.customerName,
      matchedPartyStatus:draft.matchedPartyStatus,
      autoPaymentLeg:draft.autoPaymentLeg,matchedTreasuryStatus:draft.matchedTreasuryStatus,
      sourcePaymentTreasury:draft.paymentTreasury||draft.sourcePaymentMethod||draft.paymentNotes
    });
    setTableLines(lines);
    setActiveRowId(lines[0]?.id||null);
    setPosTargetType(targetType);
    setCustomerName(draft.customerName||'');
    setSelectedCustomerId(draft.customerId||'');
    setCustomerCode((targetType==='employee'
      ?employees.find(e=>e.id===draft.customerId)?.code
      :parties.find(p=>p.id===draft.customerId)?.code)||'');
    setCustomCustomerText('');
    setSubCustomerId(draft.subCustomerId||'');
    setSubCustomerName(draft.subCustomerName||'');
    setSubCustomerPhone(draft.subCustomerPhone||'');
    setInvoiceNotes(draft.notes||'');
    setPaymentNotes(draft.paymentNotes||'');
    setInvoiceDate(draft.date);
    setPaymentMethod(draft.paymentMethod||'credit');
    setTransactionType(draft.paymentMethod==='credit'?'credit':'cash');
    setInvoiceWorkflowStatus('new');
    setOverallDiscount(draft.discount||0);
    setDiscountType(draft.discountType||'amount');
    setAdditionalCharges(draft.additionalCharges||0);
    setTaxRate(draft.taxRate||0);
    setTaxEnabled(draft.taxEnabled||false);
    setPricingTier(draft.pricingTier||pricingTier);
    setUseLastCustomerPrice(draft.useLastCustomerPrice||false);
    setCashAmountInput(draft.cashAmount||'0');
    setBankAmountInput(draft.bankAmount||'0');
    setBankTreasuryCode(draft.bankTreasuryCode||'');
    setSelectedCurrencyCode(draft.currency||'ILS');
    setCustomExchangeRate(draft.exchangeRate||1);
    setCashCurrencyCode(draft.cashCurrency||draft.currency||'ILS');
    setCashExchangeRate(draft.cashExchangeRate||1);
    setBankCurrencyCode(draft.bankCurrency||draft.currency||'ILS');
    setBankExchangeRate(draft.bankExchangeRate||1);
    setDailyFocusRequest(value=>value+1);
  };

  const [requestedSource,setRequestedSource]=useState<{id:string;mode:CashierOperation}|null>(null);
  useEffect(()=>{
    if(isPhone&&!forceDesktopMode)return;
    const request=consumeCashierRequest();if(!request)return;
    const canOpenRevision=!!request.documentId&&hasPermission('edit')&&hasPermission('view_accounting')&&hasPermission('view_inventory')&&(request.operation!=='saleReturn'||hasPermission('view_invoices'));
    if(!allowedOperations.has(request.operation)&&!canOpenRevision){alert('لا تملك صلاحية العملية المطلوبة.');return;}
    const dirty=!!revisionTarget||!!editingPosInvoiceId||!!currentEditingInvoiceIdRef.current||tableLines.some(l=>!!l.itemName?.trim()||Number(l.unitPrice||0)>0||Number(l.total||0)>0)||!!invoiceNotes.trim()||!!paymentNotes.trim()||!!subCustomerName.trim()||!!subCustomerId||!!customCustomerText.trim()||Number(cashAmountInput||0)!==0||Number(bankAmountInput||0)!==0||Number(overallDiscount||0)!==0||Number(additionalCharges||0)!==0||!!returnSourceId||!!resumedHeldInvoiceIdRef.current||(!!selectedCustomerId&&!isCashSupplier({id:selectedCustomerId})&&!customers.some(c=>c.id===selectedCustomerId&&(c.code==='CUST-0001'||c.code==='1')));
    if(dirty||posSaveUiInFlightRef.current||heldOperationRef.current){alert('توجد مسودة في الكاشير. احفظها أو علّقها أولًا؛ لم تُستبدل بياناتها.');return;}
    if(request.excelDraft){
      try{
        openExcelDraftInCashier(request.excelDraft,
          request.excelDraftIndex||0,request.excelDraftTotal||1);
      }catch(error){
        alert('تعذّر تجهيز مسودة Excel في الكاشير. بقيت المسودة محفوظة ولم تُنشأ فاتورة.\\n'+String(error));
      }
      return;
    }
    if(request.documentId){
      const entity=revisionEntity(request.operation);if(!entity||!canOpenRevision||!unifiedRepository){alert('لا يمكن فتح التعديل قبل اتصال قاعدة البيانات.');return;}
      posSaveUiInFlightRef.current=true;setIsPostingCloudInvoice(true);
      void unifiedRepository.prepareCashierRevision(entity,request.documentId).then(target=>{
        const display=cashierRevisionDisplay(request.operation,target,branches,warehouses);
        handleClearInvoiceDirect(true);setOperation(request.operation);loadInvoiceToScreen(display,target);setReturnSourceId(revisionSource(target));
      }).catch(error=>alert('تعذر فتح التعديل: '+String(error))).finally(()=>{posSaveUiInFlightRef.current=false;setIsPostingCloudInvoice(false);});return;
    }
    const target=request.operation==='purchase'?(request.partyId?suppliers.find(p=>p.id===request.partyId):suppliers.find(isCashSupplier)):undefined;
    if(request.partyId&&!target){alert('المورد المطلوب غير متاح.');return;}
    handleClearInvoiceDirect(true);setOperation(request.operation);setReturnSourceId('');setPosTargetType(request.operation==='purchase'||request.operation==='purchaseReturn'?'supplier':'customer');setSelectedCustomerId(target?.id||'');setCustomerCode(target?.code||'');setCustomerName(target?.name||'');setPaymentMethod(isCashSupplier(target)?'cash':'credit');
    if(request.sourceId)setRequestedSource({id:request.sourceId,mode:request.operation});
  },[isPhone,forceDesktopMode]);
  useEffect(()=>{if(requestedSource&&requestedSource.mode===operation){setRequestedSource(null);if(returnSources.some(r=>r.id===requestedSource.id))selectReturnSource(requestedSource.id);else alert('الفاتورة الأصلية غير متاحة في هذا الفرع.');}},[requestedSource,operation]);
  const saveRevisionNotes=async()=>{
    if(!revisionTarget||!unifiedRepository||!canReviseCashier||posSaveUiInFlightRef.current)return;
    if(!window.confirm('حفظ الملاحظات فقط للمستند '+revisionTarget.number+'؟ أي تغيير آخر في الأصناف أو الدفع لن يُحفظ.'))return;
    posSaveUiInFlightRef.current=true;setIsPostingCloudInvoice(true);
    try{await unifiedRepository.reviseCashierDocument(revisionTarget,{mode:'notes',notes:invoiceNotes,...(revisionTarget.entity==='purchases'?{paymentNotes}: {})});handleClearInvoiceDirect(true);posSound.success();}catch(e){alert('تعذر الحفظ: '+String(e));}finally{posSaveUiInFlightRef.current=false;setIsPostingCloudInvoice(false);}
  };
  if (isPhone && !forceDesktopMode) {
    return (
      <MobilePosView
        onSwitchToDesktop={() => {
          setForceDesktopMode(true);
          sessionStorage.setItem('pos_force_desktop', 'true');
        }}
      />
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-[#dbe4ef] text-slate-800 text-xs font-sans select-none relative overflow-hidden" dir="rtl">
      {invoiceWarning&&editingPosInvoiceId&&<div role="status" className="bg-amber-50 px-3 py-1 text-amber-900">{invoiceWarning}</div>}
      {invoiceOpen&&invoiceOpen.phase!=='checking'&&<PosInvoiceOpenDialog request={invoiceOpen}
        onCancel={()=>{setInvoiceOpen(null);restoreCashierAfterDialog();}}
        onProceed={()=>setInvoiceOpen({...invoiceOpen,phase:'checking'})}/>}
      {excelCashierOrigin&&(
        <div role="status" data-excel-native-draft-mode="true"
          className="shrink-0 bg-amber-50 border-b border-amber-400 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="font-bold text-amber-950">
              وضع مسودة Excel داخل الكاشير نفسه — {excelCashierOrigin.index+1} من {excelCashierOrigin.total}.
              زر حفظ الكاشير ينشئ فاتورة مبيعات فعلية بقيودها وحركة مخزونها. للاحتفاظ دون اعتماد استخدم «حفظ مسودة والتالي».
              {excelCashierOrigin.matchedTreasuryStatus==='review'&&<span className="text-amber-700"> — اختر صندوق الدفع الصحيح: {excelCashierOrigin.sourcePaymentTreasury}</span>}
              {excelCashierOrigin.committedInvoiceId&&' تم اعتماد الفاتورة، لكن إيصال المسودة يحتاج مراجعة؛ لا تكرر الاعتماد.'}
            </span>
            {excelCashierOrigin.sourceDescription&&(
              <span className="max-w-[800px] truncate text-[11px] text-amber-900"
                title={excelCashierOrigin.sourceDescription}>
                بيان Excel الأصلي: {excelCashierOrigin.sourceDescription}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={Boolean(excelCashierOrigin.committedInvoiceId)||isPostingCloudInvoice}
              className="rounded bg-blue-700 px-3 py-1.5 font-bold text-white disabled:opacity-50"
              onClick={()=>void saveNativeExcelDraft()}
              title="حفظ جميع التعديلات في مخزن المسودات فقط ثم فتح المسودة التالية">
              حفظ مسودة والتالي
            </button>
            <button type="button" disabled={Boolean(excelCashierOrigin.committedInvoiceId)||isPostingCloudInvoice}
              className="rounded bg-emerald-700 px-3 py-1.5 font-bold text-white disabled:opacity-50"
              onClick={()=>{
                if(!window.confirm('اعتماد هذه المسودة كفاتورة فعلية؟ سيتم إنشاء رقم فاتورة وقيد محاسبي وحركة مخزون بعد نجاح الحفظ.'))return;
                void handleSaveInvoice('none',true);
              }}
              title="ينفذ اعتمادًا ماليًا فعليًا؛ زر حفظ الكاشير العادي يفعل الشيء نفسه">
              اعتماد الفاتورة
            </button>
            <button type="button" disabled={Boolean(excelCashierOrigin.committedInvoiceId)||isPostingCloudInvoice}
              className="rounded border border-amber-500 bg-white px-3 py-1.5 font-bold text-amber-900 disabled:opacity-50"
              onClick={()=>void saveNativeExcelDraft()}
              title="تخطي المسودة بعد حفظ أي تغييرات حالية، دون اعتمادها أو حذفها">
              تخطي مع حفظ المسودة
            </button>
          </div>
        </div>
      )}
      {editOpenStatus&&editingPosInvoiceId===editOpenStatus.id&&(
        <div role="alert" className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-amber-400 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-950">
          <span>{editOpenStatus.message}</span>
          <button type="button" disabled={editOpenStatus.loading}
            onClick={()=>setEditOpenRetry(v=>v+1)}
            className="shrink-0 rounded border border-amber-600 bg-white px-3 py-1.5 disabled:opacity-50">
            {editOpenStatus.loading?'جارٍ التحقق…':'إعادة التحقق وفتح النسخة المعتمدة'}
          </button>
          <button type="button" disabled={isPostingCloudInvoice}
            onClick={()=>{
              // Cancelling a pending read-only open never creates a financial entry.
              currentEditingInvoiceIdRef.current=null;
              lastLoadedInvoiceIdRef.current=null;
              openedInvoiceSignatureRef.current=null;
              setEditingPosInvoiceId(null);
              setEditOpenStatus(null);
              requestEditorFocus();
            }}
            className="shrink-0 rounded border border-slate-400 bg-white px-3 py-1.5">
            إلغاء فتح الفاتورة والعودة للكتابة
          </button>
        </div>
      )}
      {revisionTarget&&<div role="status" className="shrink-0 flex flex-wrap items-center gap-2 bg-amber-100 border-b border-amber-400 px-3 py-1 font-bold text-amber-900"><span>تعديل مستند معتمد: {revisionTarget.number} — حفظ بنفس الرقم</span><button type="button" disabled={isPostingCloudInvoice} onClick={()=>void saveRevisionNotes()} className="border border-amber-500 bg-white rounded px-2 py-1">حفظ الملاحظات فقط</button><button type="button" disabled={isPostingCloudInvoice} onClick={()=>{if(window.confirm("إلغاء التعديل دون حفظ؟"))handleClearInvoiceDirect(true);}} className="border border-amber-500 bg-white rounded px-2 py-1">إلغاء التعديل</button></div>}
      {cashCustomerNotice && <CashCustomerNotice onDismiss={()=>{
        setCashCustomerNotice(false);
        restoreCashierAfterDialog();
      }}/>}
      {newInvoiceConfirmation && <div data-pos-new-invoice-confirmation><PosLeaveDialog mode="new" busy={newInvoiceBusy}
        onCancel={cancelNewInvoice} onAction={action=>{void resolveNewInvoice(action);}}/></div>}
      {leaveTargetTab && <PosLeaveDialog busy={leaveBusy}
        onCancel={()=>{if(!leaveBusy){setLeaveTargetTab(null);restoreCashierAfterDialog();}}}
        onAction={action=>{void resolveCashierDeparture(action);}}/>}
      {recoverableDrafts.length > 0 && !savedPosDraft.tableLines?.some(line => !!line.itemName?.trim()) && (
        <div role="alert" className="bg-amber-50 border-b border-amber-400 px-3 py-2 text-amber-950 text-xs flex flex-wrap items-center gap-2">
          <strong>عُثر على مسودات كاشير من تبويبات سابقة. راجع سجل الفواتير قبل استعادتها أو إعادة حفظها.</strong>
          {recoverableDrafts.slice(0, 3).map(candidate => (
            <div key={candidate.key} className="inline-flex items-center gap-1">
            <button type="button"
              className="rounded border border-amber-600 bg-white px-2 py-1 font-bold hover:bg-amber-100"
              onClick={() => {
                if (posSaveUiInFlightRef.current || heldOperationRef.current) {
                  alert('انتظر اكتمال الحفظ المحلي الحالي أولاً.');
                  return;
                }
                setDraftRestoreError('');
                setDraftRestoreCandidate(candidate);
              }}>
              استعادة: {candidate.itemPreview} ({new Date(candidate.timestamp || Date.now()).toLocaleDateString('ar-EG')})
            </button>
            <button type="button" aria-label={'حذف المسودة: ' + candidate.itemPreview}
              className="rounded border border-red-600 bg-white px-2 py-1 font-bold text-red-700 hover:bg-red-50"
              onClick={async () => {
                if (posSaveUiInFlightRef.current) {
                  alert('انتظر اكتمال الحفظ المحلي الحالي أولاً.');
                  return;
                }
                if (!window.confirm('حذف نسخة الاسترداد المحلية: ' + candidate.itemPreview + '؟ تأكد من عدم استخدامها في تبويب آخر. لن تُحذف أي فاتورة معتمدة أو عملية مزامنة.')) return;
                try {
                  if (!discardRecoverableCashierDraft(activeDraftStorage, ownerId, POS_FULL_DRAFT_KEY, draftIdRef.current, candidate)) {
                    alert('المسودة تغيرت أو لم تعد متاحة. تمت إعادة فحص القائمة؛ لم نحذف نسخة أخرى.');
                  }
                  await flushActiveDraft(candidate.key);
                  setRecoverableDrafts(findRecoverableCashierDrafts(activeDraftStorage, ownerId, POS_FULL_DRAFT_KEY, draftIdRef.current));
                } catch {
                  alert('تعذر حذف نسخة الاسترداد المحلية. لم يتم تغيير الفواتير المعتمدة.');
                }
              }}>حذف المسودة</button>
            </div>
          ))}
        </div>
      )}
      {draftRestoreCandidate && (
        <div className="fixed inset-0 z-[660] flex items-center justify-center bg-slate-950/60 p-3 print:hidden" dir="rtl">
          <div role="dialog" aria-modal="true" aria-labelledby="pos-draft-restore-title"
            className="w-full max-w-lg rounded-xl border border-amber-300 bg-white p-5 text-slate-900 shadow-2xl">
            <h2 id="pos-draft-restore-title" className="mb-2 text-lg font-extrabold">استعادة مسودة الكاشير</h2>
            <p className="mb-3 text-sm">هل تريد فتح المسودة: <strong>{draftRestoreCandidate.itemPreview}</strong>؟</p>
            <p className="mb-4 text-sm text-amber-900">سيتم الاحتفاظ بنسخة من مدخلات الشاشة الحالية قبل الاستبدال. تأكد أن هذه المسودة ليست مفتوحة في تبويب آخر ولم يتم اعتمادها بالفعل، لتجنب إنشاء فاتورة مكررة.</p>
            <div className="flex gap-2">
              <button type="button" disabled={draftRestoreBusy} className="flex-1 rounded-lg bg-emerald-700 px-3 py-2 font-bold text-white disabled:opacity-50"
                onClick={async () => {
                  if (draftRestoreBusy || draftRestoreInFlightRef.current) return;
                  if (posSaveUiInFlightRef.current || heldOperationRef.current ||
                      currentEditingInvoiceIdRef.current || editingPosInvoiceId || revisionTarget) {
                    setDraftRestoreError('أكمل حفظ الفاتورة الحالية أو أغلق تعديل الفاتورة المعتمدة أولاً.');
                    return;
                  }
                  draftRestoreInFlightRef.current = true;
                  setDraftRestoreBusy(true);
                  setDraftRestoreError('');
                  const deadline = Date.now() + 12000;
                  const checkpoint = (key: string) => waitForCashierDraftCheckpoint(
                    flushActiveDraftSnapshot(key), Math.max(1, deadline - Date.now())
                  );
                  try {
                    const candidate = draftRestoreCandidate;
                    const latest = activeDraftStorage.getItem(candidate.key);
                    if (!latest || latest !== candidate.raw) throw new Error('RECOVERY_DRAFT_CHANGED');
                    const incoming = JSON.parse(latest);
                    if (!isRestorableCashierDraft(incoming, ownerId) ||
                        (incoming.draftId && incoming.draftId === draftIdRef.current)) {
                      throw new Error('RECOVERY_DRAFT_INVALID');
                    }
                    // Snapshot flush cannot be starved by new autosaves from another tab.
                    await checkpoint(POS_FULL_DRAFT_KEY);
                    const active = activeDraftStorage.getItem(POS_FULL_DRAFT_KEY);
                    if (active && active !== latest) {
                      // Never overwrite any current editor state without its own durable backup.
                      const backupKey = 'pos_active_full_draft:' + ownerId + ':backup-' + crypto.randomUUID();
                      activeDraftStorage.setItem(backupKey, active);
                      await checkpoint(backupKey);
                    }
                    // Other tabs can edit a draft while a backup is pending.
                    if (activeDraftStorage.getItem(candidate.key) !== latest ||
                        activeDraftStorage.getItem(POS_FULL_DRAFT_KEY) !== active) {
                      throw new Error('RECOVERY_SOURCE_CHANGED');
                    }
                    activeDraftStorage.setItem(POS_FULL_DRAFT_KEY, latest);
                    await checkpoint(POS_FULL_DRAFT_KEY);
                    if (activeDraftStorage.getItem(POS_FULL_DRAFT_KEY) !== latest) {
                      throw new Error('RECOVERY_CHECKPOINT_MISMATCH');
                    }
                    // Re-create the form directly from the confirmed local checkpoint.
                    // A full Electron window reload is not required and may stall.
                    window.dispatchEvent(new Event(POS_DRAFT_REHYDRATE_EVENT));
                  } catch (error) {
                    console.error('Cashier draft restore failed', error);
                    const timedOut = error instanceof Error && error.message === 'CASHIER_DRAFT_CHECKPOINT_TIMEOUT';
                    setDraftRestoreError(timedOut
                      ? 'انتهت مهلة تأكيد التخزين المحلي دون استجابة. لم نعتبر الاستعادة ناجحة. احتفظنا بنسخة المسودة الأصلية؛ يمكنك الإلغاء أو المحاولة مجدداً.'
                      : 'تعذّرت الاستعادة أو تغيرت بيانات المسودة أثناء العملية. لم نحذف المسودة الأصلية. لا تمسح بيانات البرنامج.');
                    setRecoverableDrafts(findRecoverableCashierDrafts(activeDraftStorage, ownerId, POS_FULL_DRAFT_KEY, draftIdRef.current));
                  } finally {
                    draftRestoreInFlightRef.current = false;
                    setDraftRestoreBusy(false);
                  }
                }}>تأكيد الاستعادة</button>
              <button type="button" disabled={draftRestoreBusy} className="flex-1 rounded-lg border border-slate-300 px-3 py-2 font-bold disabled:opacity-50"
                onClick={() => { setDraftRestoreError(''); setDraftRestoreCandidate(null); }}>إلغاء</button>
            </div>
            {draftRestoreBusy && <p role="status" className="mt-2 text-center text-sm">جاري التحقق من حفظ المسودة…</p>}
            {!!draftRestoreError && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-bold text-red-800">{draftRestoreError}</p>}
          </div>
        </div>
      )}
      {draftStorageFailed && <div role="alert">تعذّر حفظ المسودة على الجهاز. أبقِ الشاشة مفتوحة حتى يكتمل حفظ الفاتورة.</div>}
      {saveNotice && <div role="status" className="absolute top-2 left-2 z-50 rounded bg-emerald-900 px-3 py-2 text-white">{saveNotice}</div>}
      {/* Mobile Switch Back Bar */}
      {isPhone && forceDesktopMode && !revisionTarget && (
        <div className="bg-amber-500 text-slate-950 px-2 py-0.5 text-xs font-bold flex items-center justify-between z-50">
          <span>أنت الآن في وضع سطح المكتب الكامل</span>
          <button
            onClick={() => {
              setForceDesktopMode(false);
              sessionStorage.setItem('pos_force_desktop', 'false');
            }}
            className="bg-slate-900 text-white text-[10px] px-2 py-0.5 rounded-md font-bold"
          >
            📱 العودة لكاشير الهاتف السريع
          </button>
        </div>
      )}
      {/* كاميرا الباركود العائمة (PiP) */}
      <PosInlineBarcodeScanner
        isActive={isInlineCameraOpen}
        inventory={inventory}
        onScan={(code) => {
          handleBarcodeScanned(code, 'camera');
        }}
        onClose={() => setIsInlineCameraOpen(false)}
        onOpenFullModal={() => {
          setIsInlineCameraOpen(false);
          setIsCameraScannerOpen(true);
        }}
      />
      
      {!posLayoutConfig.showCustomerHeader&&<div className="absolute top-1 left-1 z-20"><CashierOperationButton mode={operation} onCycle={()=>void cycleCashierOperation()} disabled={isPostingCloudInvoice||heldBusy}/>{isReturnOperation&&<select aria-label="الفاتورة الأصلية" className="max-w-[230px] shrink-0 rounded border bg-white p-1" value={returnSourceId} onChange={e=>selectReturnSource(e.target.value)}><option value="">اختر الفاتورة الأصلية</option>{returnSources.map(r=><option key={r.id} value={r.id}>{r.invoiceNumber} — {'customerName' in r?r.customerName:r.supplierName}</option>)}</select>}</div>}
      {/* شاشة رقمية للإجمالي */}
      {!posLayoutConfig.showCustomerHeader && <DraggableDigitalDisplay amount={calculatedTotalAmount} />}
      {!posLayoutConfig.showCustomerHeader && (
        <div className="absolute top-1 right-2 z-[75] rounded bg-white/90 p-1 shadow-sm">
          <CustomerDisplayControl lines={activeTableLines} amount={calculatedTotalAmount} currency={activeCurrency.symbol} enabled={operation==='sale'}/>
        </div>
      )}

      {/* تنبيه: الصنف غير موجود */}
      {barcodeNotFoundAlert && (
        <div role="alert" className="fixed bottom-10 left-2 right-2 sm:right-auto sm:max-w-[calc(100vw-1rem)] z-[45] print:hidden bg-rose-600 text-white px-3 py-1.5 rounded-md shadow-lg flex items-center gap-2 border border-rose-300">
          <AlertCircle className="w-6 h-6 text-white shrink-0" />
          <div className="text-right">
            <div className="font-black text-sm">الصنف غير موجود</div>
            <div className="text-xs text-rose-100 font-mono font-bold">الباركود: [{barcodeNotFoundAlert}]</div>
          </div>
          <button
            type="button"
            onClick={() => setBarcodeNotFoundAlert(null)}
            className="mr-2 bg-white/20 hover:bg-white/30 text-white text-xs px-1.5 py-0.5 rounded cursor-pointer font-bold"
          >
            إغلاق
          </button>
        </div>
      )}

      {/* ❄️ شريط تجميد الشاشة وحفظ المدخلات عند انقطاع الاتصال (Zero Data Loss Offline Freeze) */}
      {isOfflineFrozen && (
        <div className="bg-gradient-to-r from-amber-600 via-amber-700 to-amber-800 text-white px-4 py-2.5 shadow-xl flex items-center justify-between z-50 border-b-2 border-amber-300">
          <div className="flex items-center gap-3">
            <span className="text-2xl animate-pulse">❄️</span>
            <div>
              <div className="font-black text-sm text-amber-100 flex items-center gap-2">
                <span>الشاشة مجمدة ومحتفظة بكافة المدخلات والأصناف بأمان (وضع عدم الاتصال)</span>
                <span className="bg-amber-950/70 text-amber-200 text-[10px] px-2 py-0.5 rounded-full font-bold">حماية البيانات 100%</span>
              </div>
              <div className="text-[11px] text-amber-200/90 mt-0.5">
                المدخلات باقية على الشاشة. لن نعيد إرسال حفظ مالي تلقائياً بعد انقطاع الاتصال؛ تحقق من النسخة المعتمدة في سجل الفواتير قبل إعادة المحاولة.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (currentEditingInvoiceIdRef.current) {
                  alert('قبل إعادة اعتماد تعديل سند محفوظ، تحقق من النسخة المعتمدة في سجل الفواتير ومن اتصال الخادم؛ ربما اكتمل الحفظ السابق ولم يصل تأكيده. افتح الفاتورة المعتمدة من السجل للمراجعة.');
                  return;
                }
                handleSaveInvoice(offlinePendingPrintMode || 'none');
              }}
              className="bg-white text-amber-900 hover:bg-amber-100 font-black text-xs px-3.5 py-1.5 rounded-lg shadow-md flex items-center gap-1.5 cursor-pointer transition-all active:scale-95"
            >
              <span>🔄</span>
              <span>{currentEditingInvoiceIdRef.current ? 'التحقق قبل إعادة تعديل السند' : 'إعادة محاولة الترحيل الآن'}</span>
            </button>
          </div>
        </div>
      )}



      {/* ========================================================= */}
      {/* 1. TOP TOOLBAR (شريط الأدوات العلوي) */}
      {/* ========================================================= */}
      <div className="bg-[#1f4a7c] text-white flex flex-col border-b border-[#143254]">
        {/* Navigation & Action Icon Toolbar */}
        {posLayoutConfig.showTopToolbar && (
          <div className="bg-[#eef4fb] text-slate-800 px-2.5 py-1.5 flex items-center justify-between border-b border-slate-300 shadow-2xs flex-nowrap overflow-x-auto gap-1.5 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
            <div className="flex items-center gap-1.5 flex-nowrap">
              <button type="button" aria-pressed={isDailyInvoicesOpen&&dailyListMode==='quotes'}
                onClick={()=>{setDailyListMode('quotes');setIsDailyInvoicesOpen(open=>dailyListMode==='quotes'?!open:true);}}
                data-testid="pos-quotations-button" className="shrink-0 h-8 px-2.5 bg-teal-700 hover:bg-teal-800 text-white rounded-lg font-bold text-xs flex items-center gap-1 whitespace-nowrap" title="قائمة مستقلة لعروض الأسعار">
                <FileText className="w-3.5 h-3.5"/> عروض الأسعار
              </button>
              {/* مجموعة أزرار شريط الأدوات العلوي مع أداة التنقل والتعداد التسلسلي المصغرة لفواتير اليوم المحدد */}
              {(() => {
                let toolbarButtons = posButtons
                  .filter(b => b.location === 'top_toolbar' && b.isVisible)
                  .sort((a, b) => a.order - b.order);

                // Ensure 'جديد' (Ctrl+N) is always present directly before 'إلغاء'
                if (!toolbarButtons.some(b => b.actionType === 'new_invoice' || b.id === 'btn_top_new')) {
                  const newBtn: PosCustomButton = {
                    id: 'btn_top_new',
                    label: 'جديد',
                    subLabel: 'فاتورة جديدة',
                    shortcut: 'Ctrl+N',
                    iconName: 'Plus',
                    actionType: 'new_invoice',
                    colorScheme: 'emerald',
                    location: 'top_toolbar',
                    order: 0,
                    isVisible: true
                  };
                  const cancelIdx = toolbarButtons.findIndex(b => b.actionType === 'clear_invoice' || b.id === 'btn_top_cancel');
                  if (cancelIdx >= 0) {
                    toolbarButtons = [
                      ...toolbarButtons.slice(0, cancelIdx),
                      newBtn,
                      ...toolbarButtons.slice(cancelIdx)
                    ];
                  } else {
                    toolbarButtons = [newBtn, ...toolbarButtons];
                  }
                }
                
                const hasNavFirst = toolbarButtons.some(b => b.actionType === 'nav_first');

                return (
                  <>
                    {toolbarButtons.map((btn, idx, arr) => {
                      if (btn.actionType === 'nav_first') {
                        return (
                          <DayInvoicesNavigator
                            key="day-invoices-nav"
                            invoiceDate={invoiceDate}
                            invoicesForDate={invoicesForDate}
                            currentInvoiceIndex={currentInvoiceIndexForDate}
                            onNavFirst={handleNavFirst}
                            onNavPrev={handleNavPrev}
                            onNavNext={handleNavNext}
                            onNavLast={handleNavLast}
                            onJumpToIndex={handleJumpToInvoiceIndex}
                            onNewInvoice={handleStartNewInvoice}
                          />
                        );
                      }
                      // تخطي أزرار التنقل الفردية الأخرى لأنها مدمجة بالكامل في المكون الموحد المصغر
                      if (btn.actionType === 'nav_prev' || btn.actionType === 'nav_next' || btn.actionType === 'nav_last') {
                        return null;
                      }

                      return (
                        <PosCustomButtonRenderer
                          key={btn.id}
                          button={btn}
                          isEditMode={isLiveCustomizing}
                          onExecuteAction={handleExecuteButtonAction}
                          onMoveRight={() => handleMoveButtonInLive(btn.id, 'right')}
                          onMoveLeft={() => handleMoveButtonInLive(btn.id, 'left')}
                          onEdit={() => setIsButtonCustomizerOpen(true)}
                          onDelete={() => handleDeleteButtonInLive(btn.id)}
                          canMoveRight={idx > 0}
                          canMoveLeft={idx < arr.length - 1}
                        />
                      );
                    })}

                    {!hasNavFirst && (
                      <DayInvoicesNavigator
                        key="day-invoices-nav-fallback"
                        invoiceDate={invoiceDate}
                        invoicesForDate={invoicesForDate}
                        currentInvoiceIndex={currentInvoiceIndexForDate}
                        onNavFirst={handleNavFirst}
                        onNavPrev={handleNavPrev}
                        onNavNext={handleNavNext}
                        onNavLast={handleNavLast}
                        onJumpToIndex={handleJumpToInvoiceIndex}
                        onNewInvoice={handleStartNewInvoice}
                      />
                    )}
                  </>
                );
              })()}

              {/* فاصل رأسي خفيف */}
              <span className="w-px h-6 bg-slate-300 mx-1" />

              {/* زر تفاصيل الفاتورة (مرفوع لشريط الأزرار العلوي) */}
              <button
                type="button"
                onClick={handleOpenInvoiceDetailsPreview}
                className="h-8 px-2.5 py-1 bg-white hover:bg-blue-50 border border-blue-300 hover:border-blue-400 text-blue-800 rounded-lg font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs transition-all whitespace-nowrap active:scale-95"
                title="معاينة وطباعة مسودة الفاتورة لمراجعة البنود والأسعار مع الزبون قبل الحفظ"
              >
                <Printer className="w-3.5 h-3.5 text-blue-600" />
                <span>تفاصيل الفاتورة</span>
              </button>

              {/* زر سجل فواتير اليوم (مرفوع لشريط الأزرار العلوي) */}
              <button
                type="button"
                aria-pressed={isDailyInvoicesOpen&&dailyListMode==='sales'}
                onClick={() => {setDailyListMode('sales');setIsDailyInvoicesOpen(open=>dailyListMode==='sales'?!open:true);}}
                className="h-8 px-2.5 py-1 bg-[#1f4a7c] hover:bg-[#183a62] text-white rounded-lg font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs transition-all whitespace-nowrap active:scale-95"
                title="سجل فواتير اليوم وحالاتها (جديدة، قيد التصميم، تنفيذ، جاهزة، مسلمة)"
              >
                <FileText className="w-3.5 h-3.5 text-blue-200" />
                <span>{operation==='sale'?'سجل فواتير اليوم':'سجل '+CASHIER_OPERATION_META[operation].label}</span>
              </button>


              <button
                type="button"
                aria-pressed={posLayoutConfig.showFavoritesSidebar !== false}
                onClick={() => handleToggleLayoutSection('showFavoritesSidebar')}
                className="h-8 px-2.5 py-1 bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-950 rounded-lg font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs transition-all whitespace-nowrap active:scale-95"
                title={posLayoutConfig.showFavoritesSidebar !== false ? 'إخفاء المفضلة' : 'إظهار المفضلة'}
              >
                <Star className="w-3.5 h-3.5" />
                <span>المفضلة</span>
              </button>

              {/* زر تخصيص الشاشة ومصمم الواجهة */}
              <button
                type="button"
                onClick={() => setIsLayoutDesignerOpen(true)}
                className="pos-layout-customizer-btn pos-advanced-config h-8 px-2.5 py-1 bg-white hover:bg-indigo-50 border border-indigo-300 hover:border-indigo-400 text-indigo-900 rounded-lg font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs transition-all whitespace-nowrap active:scale-95"
                title="تخصيص وإخفاء أو إظهار أقسام وأعمدة شاشة الكاشير"
              >
                <Layout className="w-3.5 h-3.5 text-indigo-600" />
                <span>تخصيص الشاشة 🎨</span>
              </button>

              {isLiveCustomizing && (
                <button
                  type="button"
                  onClick={() => setIsButtonCustomizerOpen(true)}
                  className="h-8 px-2.5 py-1 bg-amber-200 hover:bg-amber-300 text-amber-900 font-bold rounded-lg text-xs border border-dashed border-amber-500 flex items-center gap-1.5 cursor-pointer shadow-2xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>+ زر بالشريط العلوي</span>
                </button>
              )}
            </div>

            {isLiveCustomizing && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleToggleLayoutSection('showTopToolbar')}
                  className="text-[10px] bg-rose-500/80 hover:bg-rose-600 text-white px-1.5 py-0.5 rounded cursor-pointer"
                  title="إخفاء شريط الأدوات العلوي"
                >
                  ✕ إخفاء
                </button>
              </div>
            )}
          </div>
        )}

        {/* Live In-place Customization Mode Alert Banner */}
        {isLiveCustomizing && (
          <div className="bg-amber-100 border-b border-amber-300 px-3 py-2 text-amber-950 text-xs font-bold flex items-center justify-between flex-wrap gap-2 animate-in fade-in">
            <div className="flex items-center gap-2">
              <span className="flex h-2.5 w-2.5 rounded-full bg-amber-500 animate-pulse" />
              <span>
                وضع تخصيص الشاشة التفاعلي مُفعّل: يمكنك نقل الأزرار بالأسهم، أو النقر على [مصمم الواجهة 🎨] لحذف أو إظهار أي قسم وأعمدة الجدول والدفع.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsLayoutDesignerOpen(true)}
                className="px-2 py-0.5 bg-amber-400 hover:bg-amber-500 text-amber-950 font-black rounded-lg text-xs flex items-center gap-1 cursor-pointer shadow-xs"
              >
                <Layout className="w-3.5 h-3.5" />
                <span>مصمم الشاشة 🎨</span>
              </button>
              <button
                type="button"
                onClick={() => setIsButtonCustomizerOpen(true)}
                className="px-2 py-0.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg text-xs flex items-center gap-1 cursor-pointer shadow-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ إضافة زر مخصص</span>
              </button>
              <button
                type="button"
                onClick={() => setIsLiveCustomizing(false)}
                className="px-2 py-0.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs flex items-center gap-1 cursor-pointer shadow-xs"
              >
                <Check className="w-3.5 h-3.5" />
                <span>حفظ وإنهاء التخصيص</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ========================================================= */}
      {/* 2. MAIN POS WORKSPACE: FAVORITES SIDEBAR (RIGHT) & INVOICE WORKSPACE (LEFT) */}
      {/* مفضلة الكاشير تمتد لأعلى مقابل رقم الفاتورة */}
      {/* ========================================================= */}
      <div className="flex flex-col flex-1 min-h-0 gap-2 p-2 w-full lg:overflow-hidden overflow-y-auto">
        <div className="flex flex-col lg:flex-row gap-2.5 items-stretch w-full lg:h-full min-h-0">
          
          {isDailyInvoicesOpen && (
            <div data-pos-daily-invoices onPointerDownCapture={()=>{sidebarInteractionRef.current=true;}} onFocusCapture={()=>{sidebarInteractionRef.current=true;}} className={`shrink-0 w-full ${isDailyInvoicesExpanded ? 'lg:w-[48%] xl:w-[42%] lg:min-w-[560px]' : 'lg:w-[32%] xl:w-[28%] lg:min-w-[400px]'} min-w-[320px] overflow-hidden order-first flex flex-col lg:h-full min-h-[500px] lg:min-h-0 border border-slate-300 rounded-xl shadow-2xs z-10 bg-white transition-all duration-200`}>
              {dailyListMode==='quotes'&&operation==='sale'?<PosQuotationsSidebar
                onClose={()=>setIsDailyInvoicesOpen(false)}
                onOpen={inv=>{loadInvoiceToScreen(inv);setIsDailyInvoicesOpen(false);setDailyFocusRequest(value=>value+1);}}
                onPrint={inv=>{setDirectPrintOptions(null);setSelectedInvoiceForPrint(inv);}}/>
              :<PosDailyInvoicesSidebar
                documents={operation==='sale'?undefined:operationHistory}
                documentTitle={operation==='sale'?undefined:CASHIER_OPERATION_META[operation].label}
                isOpen={isDailyInvoicesOpen}
                onClose={() => setIsDailyInvoicesOpen(false)}
                isExpanded={isDailyInvoicesExpanded}
                onToggleExpand={() => setIsDailyInvoicesExpanded(!isDailyInvoicesExpanded)}
                markedInvoiceId={dailyMarkedInvoiceId}
                editingInvoiceId={editingPosInvoiceId}
                currentCustomerId={!editingPosInvoiceId&&dailySavedCustomer&&customers.some(c=>c.id===selectedCustomerId&&(c.code==='CUST-0001'||c.code==='1'))?dailySavedCustomer.id:selectedCustomerId}
                currentCustomerName={!editingPosInvoiceId&&dailySavedCustomer&&customers.some(c=>c.id===selectedCustomerId&&(c.code==='CUST-0001'||c.code==='1'))?dailySavedCustomer.name:customerName || customCustomerText || ''}
                onSelectInvoiceToLoad={(inv) => {
                  requestVerifiedSalesInvoiceOpen(inv);
                }}
                onPrintInvoice={(inv) => {
                  if(operation!=='sale'){printOperationDocument(inv.id);return;}
                  setSelectedInvoiceForPrint(inv);
                }}
                className="w-full h-full"
              />}
            </div>
          )}

          {/* المفضلة في الكاشير: قائمة تظهر بالجانب الأيمن وتمتد لأعلى مقابل رقم الفاتورة وعلى كامل الارتفاع */}
          {(posLayoutConfig.showFavoritesSidebar !== false || isLiveCustomizing) && (
            <div className="relative shrink-0 w-full lg:w-80 xl:w-92 order-first flex flex-col lg:h-full min-h-[300px] lg:min-h-0">
              {isLiveCustomizing && (
                <div className="flex items-center justify-between bg-amber-200/95 px-1.5 py-0.5 rounded-lg mb-1 text-[11px] text-amber-950 font-bold border border-amber-300 shadow-2xs">
                  <span className="flex items-center gap-1">
                    <Star className="w-3 h-3 text-amber-700 fill-amber-700" />
                    <span>مفضلة الكاشير (الممتدة لأعلى)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleToggleLayoutSection('showFavoritesSidebar')}
                    className="bg-rose-600 hover:bg-rose-700 text-white font-bold px-1.5 py-0.5 rounded text-[10px] cursor-pointer"
                    title={posLayoutConfig.showFavoritesSidebar !== false ? 'إخفاء شريط المفضلة' : 'إظهار شريط المفضلة'}
                  >
                    {posLayoutConfig.showFavoritesSidebar !== false ? '✕ إخفاء' : '✓ إظهار'}
                  </button>
                </div>
              )}
              {posLayoutConfig.showFavoritesSidebar !== false ? (
                <PosFavoritesSidebar
                  onSelectItem={handleAddItemToTable}
                  className="w-full flex-1 h-full min-h-0"
                />
              ) : (
                <div className="border-2 border-dashed border-amber-400 bg-amber-50/70 p-4 rounded-xl text-center text-amber-900 text-xs font-bold">
                  (مفضلة الكاشير مخفية حالياً - يمكنك إظهارها من مصمم الشاشة)
                </div>
              )}
            </div>
          )}

          {/* مساحة الفاتورة الرئيسية (يسار المفضلة في واجهة RTL): رأس الفاتورة في الأعلى وجدول الأصناف في الأسفل */}
          <div ref={cashierEntryRef} onPointerDownCapture={()=>{sidebarInteractionRef.current=false;}} className="flex-1 min-w-0 flex flex-col gap-1 lg:h-full lg:min-h-0">
            {/* 2A. INVOICE HEADER SECTION (رأس الفاتورة - تفاصيل العميل والفرع ورقم الفاتورة) */}
            {posLayoutConfig.showCustomerHeader && (
              <div className="bg-[#d3dfed] p-1 border border-slate-300 rounded-xl shadow-2xs w-full min-w-0">
          {isLiveCustomizing && (
            <div className="flex items-center justify-between bg-amber-200/90 px-2 py-0.5 rounded mb-2 text-xs text-amber-950 font-bold border border-amber-300">
              <span className="flex items-center gap-1.5">
                <Layout className="w-3.5 h-3.5 text-amber-800" />
                <span>قسم رأس الفاتورة والعميل (يمكنك إخفاؤه لزيادة مساحة جدول الكاشير)</span>
              </span>
              <button
                type="button"
                onClick={() => handleToggleLayoutSection('showCustomerHeader')}
                className="bg-rose-600 hover:bg-rose-700 text-white font-bold px-2 py-0.5 rounded text-[11px] cursor-pointer"
                title="إخفاء قسم رأس الفاتورة"
              >
                ✕ إخفاء هذا القسم
              </button>
            </div>
          )}
          <div data-testid="cashier-header-split" className="flex w-full min-w-0 items-stretch gap-1" dir="rtl">
            <div data-testid="cashier-header-fields" className="flex min-w-0 flex-1 flex-col">
          {/* Main Top Header System Strip (أعلى شاشة الكاشير): الفرع | المستخدم | رقم الفاتورة | التاريخ | حالة الفاتورة */}
          <div className="bg-white/90 border border-slate-300 rounded-lg p-1 mb-1 shadow-2xs w-full min-w-0">
            <div className="flex flex-nowrap items-center justify-start gap-1 text-xs w-full min-w-0 overflow-x-auto pb-0.5">
              
              <CashierOperationButton mode={operation} onCycle={()=>void cycleCashierOperation()} disabled={isPostingCloudInvoice||heldBusy}/>
              {isReturnOperation&&<select aria-label="الفاتورة الأصلية" className="max-w-[230px] shrink-0 rounded border bg-white p-1" value={returnSourceId} onChange={e=>selectReturnSource(e.target.value)}><option value="">اختر الفاتورة الأصلية</option>{returnSources.map(r=><option key={r.id} value={r.id}>{r.invoiceNumber} — {'customerName' in r?r.customerName:r.supplierName}</option>)}</select>}
              {/* 1. رقم الفاتورة (تسلسلي موحد غير مكرر لكل حالات الفاتورة يصدر بعد إتمام الحفظ) */}
              <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded-lg px-1.5 py-0.5 shrink-0 whitespace-nowrap">
                <span className="font-bold text-slate-700 text-xs shrink-0">رقم الفاتورة:</span>
                <div
                  className={`bg-blue-600 text-white font-mono font-black text-xs px-1.5 py-0.5 rounded shadow-2xs flex items-center gap-1`}
                  title="يتم توليد وإصدار رقم الفاتورة تلقائياً بعد إتمام عملية البيع والحفظ لضمان عدم تكرار الأرقام بين الأجهزة"
                >
                  <Lock className={`w-3.5 h-3.5 text-blue-200`} />
                  <span>
                    {(editingPosInvoiceId && invoices.some(i => i.id === editingPosInvoiceId))
                      ? `#${(invoices.find(i => i.id === editingPosInvoiceId)?.invoiceNumber)}`
                      : 'تلقائي عند الحفظ'}
                  </span>
                </div>
              </div>

              {/* 4. التاريخ (تلقائياً وقت الجهاز المعتمد مع إمكانية تثبيت التاريخ) */}
              <div className={`flex items-center gap-1 border rounded-lg px-1.5 py-0.5 shrink-0 whitespace-nowrap transition-colors ${
                posLayoutConfig.isDateLocked ? 'bg-amber-50/90 border-amber-400 ring-1 ring-amber-300' : 'bg-slate-50 border-slate-300'
              }`}>
                <Calendar className={`w-4 h-4 shrink-0 ${posLayoutConfig.isDateLocked ? 'text-amber-700' : 'text-emerald-700'}`} />
                <span className="font-bold text-slate-700 text-xs shrink-0">التاريخ:</span>
                <DateInput
                  value={invoiceDate}
                  onChange={e => {
                    const newDate = e.target.value;
                    setInvoiceDate(newDate);
                    if (posLayoutConfig.isDateLocked) {
                      const updated = { ...posLayoutConfig, lockedDate: newDate };
                      setPosLayoutConfig(updated);
                      savePosLayoutConfig(updated, currentUser?.id);
                    }
                  }}
                  className="bg-transparent border-none font-mono text-[14px] font-bold text-slate-800 focus:outline-none cursor-pointer w-[98px]"
                  title={
                    posLayoutConfig.isDateLocked
                      ? 'التاريخ مثبت على هذا اليوم لجميع العمليات الجديدة حتى إلغاء التثبيت'
                      : 'تلقائياً يتم استخدام وقت الكمبيوتر أو الهاتف أو التابلت المعتمد'
                  }
                />

                {/* زر التثبيت (أيقونة تك صغيرة لتثبيت التاريخ في كل العمليات أو إلغاء التثبيت) */}
                <button
                  type="button"
                  onClick={() => {
                    const nextLocked = !posLayoutConfig.isDateLocked;
                    // Capture exactly the date currently entered in the invoice,
                    // not the date of the computer when it is pinned.
                    const dateToLock = nextLocked ? (invoiceDate || localPosToday()) : '';
                    if (!nextLocked && !currentEditingInvoiceIdRef.current && !editingPosInvoiceId) {
                      // Removing the pin returns NEW invoices to the local day.
                      // An existing invoice being edited keeps its own date.
                      setInvoiceDate(localPosToday());
                    }
                    const updated = {
                      ...posLayoutConfig,
                      isDateLocked: nextLocked,
                      lockedDate: dateToLock
                    };
                    setPosLayoutConfig(updated);
                    savePosLayoutConfig(updated, currentUser?.id);
                    posSound.click();
                  }}
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-bold cursor-pointer transition-all border ${
                    posLayoutConfig.isDateLocked
                      ? 'bg-amber-600 hover:bg-amber-700 text-white border-amber-700 shadow-2xs'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-600 border-slate-300'
                  }`}
                  title={
                    posLayoutConfig.isDateLocked
                      ? 'التاريخ مثبت حالياً لكل العمليات - انقر لإلغاء التثبيت والعودة لتاريخ الجهاز'
                      : 'انقر لتثبيت هذا التاريخ في كافة الفواتير والعمليات القادمة'
                  }
                >
                  <Check className={`w-3 h-3 ${posLayoutConfig.isDateLocked ? 'text-white stroke-[3]' : 'text-slate-400 stroke-[2]'}`} />
                  <span className="text-[10px] whitespace-nowrap">
                    {posLayoutConfig.isDateLocked ? 'تاريخ مثبت' : 'تثبيت'}
                  </span>
                </button>
              </div>

              {/* 5. حالة الفاتورة (قائمة منسدلة معتمدة وموحدة) */}
              <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded-lg px-1.5 py-0.5 shrink-0 whitespace-nowrap">
                {!posLayoutConfig.showTopToolbar&&<button type="button" onClick={()=>{setDailyListMode('quotes');setIsDailyInvoicesOpen(open=>dailyListMode==='quotes'?!open:true);}} className="shrink-0 bg-teal-700 text-white rounded px-2 py-1 text-xs font-bold">عروض الأسعار</button>}
                <span className="font-bold text-slate-700 text-xs shrink-0">حالة الفاتورة:</span>
                <select
                  disabled={operation!=='sale'} value={invoiceWorkflowStatus}
                  onChange={e => {
                    setInvoiceWorkflowStatus(e.target.value as PosInvoiceWorkflowStatus);
                    posSound.click();
                  }}
                  className={`text-xs font-black px-1 py-0.5 rounded border cursor-pointer focus:outline-none w-[110px] ${
                    getInvoiceWorkflowStatusMeta(invoiceWorkflowStatus).bgColor
                  } ${getInvoiceWorkflowStatusMeta(invoiceWorkflowStatus).color} ${getInvoiceWorkflowStatusMeta(invoiceWorkflowStatus).borderColor}`}
                  title={getInvoiceWorkflowStatusMeta(invoiceWorkflowStatus).description}
                >
                  {WORKFLOW_STATUS_OPTIONS.map(opt => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label} {opt.isAccounting ? '●' : '○'}
                    </option>
                  ))}
                </select>
                {invoiceWorkflowStatus === 'quotation' && (
                  <span className="text-xs bg-amber-100 text-amber-900 font-bold px-2 py-0.5 rounded border border-amber-300">
                    عرض سعر (غير محاسبي)
                  </span>
                )}
              </div>

              {/* 6. المخزن */}
              <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded-lg px-1.5 py-0.5 shrink-0 whitespace-nowrap">
                <Package className="w-4 h-4 text-amber-700 shrink-0" />
                <span className="font-bold text-slate-700 text-xs shrink-0">المخزن:</span>
                <select
                  value={warehouse}
                  disabled={isReturnOperation}
                  onChange={e => setWarehouse(e.target.value)}
                  className="bg-transparent border-none text-xs font-bold text-slate-800 focus:outline-none cursor-pointer max-w-[190px]"
                  title="اختر المستودع"
                >
                  {warehouses && warehouses.length > 0 ? (
                    <>
                      {!warehouses.some(w => w.name === warehouse) && (
                        <option value={warehouse}>
                          {warehouse ? `${warehouse} (المخزن المسجل في الفاتورة)` : 'اختر المخزن الصحيح'}
                        </option>
                      )}
                      {warehouses.map(w => (
                        <option key={w.id} value={w.name}>
                          {w.name} ({w.code})
                        </option>
                      ))}
                    </>
                  ) : (
                    <>
                      <option value="المخزن الرئيسي">المخزن الرئيسي</option>
                      <option value="مستودع الخامات">مستودع الخامات</option>
                    </>
                  )}
                </select>
              </div>

              {/* 7. سعر البيع */}
              <div className={`flex items-center gap-1 border rounded-lg px-1.5 py-0.5 shrink-0 whitespace-nowrap ${
                userPricePolicy.allowedTier !== 'all' 
                  ? 'bg-amber-50/60 border-amber-300' 
                  : 'bg-slate-50 border-slate-300'
              }`}>
                <Tag className="w-4 h-4 text-emerald-700 shrink-0" />
                <span className="font-bold text-slate-700 text-xs shrink-0">سعر البيع:</span>
                <select
                  value={pricingTier}
                  disabled={userPricePolicy.allowedTier !== 'all'}
                  onChange={e => {
                    const newTier = e.target.value as 'retail' | 'wholesale' | 'special';
                    setPricingTier(newTier);
                    setTableLines(prev => applyCustomerPricingToLines(effectivePricingCustomerObj, prev, newTier));
                  }}
                  className="bg-transparent border-none text-xs font-bold text-emerald-900 focus:outline-none cursor-pointer disabled:opacity-85 disabled:cursor-not-allowed w-[80px]"
                  title={userPricePolicy.allowedTier !== 'all' ? `محدد ومقيد لصلاحية المستخدم (${userPricePolicy.allowedTier})` : 'فئة سعر البيع المعتمدة بالفاتورة'}
                >
                  {(userPricePolicy.allowedTier === 'all' || userPricePolicy.allowedTier === 'price1') && (
                    <option value="retail">سعر بيع</option>
                  )}
                  {(userPricePolicy.allowedTier === 'all' || userPricePolicy.allowedTier === 'price2') && (
                    <option value="wholesale">سعر بيع 1</option>
                  )}
                  {(userPricePolicy.allowedTier === 'all' || userPricePolicy.allowedTier === 'price3') && (
                    <option value="special">سعر بيع 2</option>
                  )}
                </select>
                {userPricePolicy.allowedTier !== 'all' && (
                  <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" title="تم قفل فئة السعر وفق صلاحيات المستخدم" />
                )}
              </div>

            </div>
          </div>

        {/* Customer, Sub-Customer, Balance & Order Options - ALL IN ONE SINGLE ROW */}
        <div className="bg-white/80 px-1.5 py-1 mb-1 rounded-xl border border-slate-300 flex flex-nowrap items-center gap-1 text-xs shadow-sm w-full min-w-0">
          {/* 1. زر تبديل دائري لاختيار الطرف (عميل - مورد - موظف) */}
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="font-bold text-slate-700 text-xs shrink-0">الطرف:</span>
            <button
              type="button"
              onClick={() => {
                const types: ('customer' | 'supplier' | 'employee')[] = ['customer', 'supplier', 'employee'];
                const currentIndex = types.indexOf(posTargetType);
                const newType = types[(currentIndex + 1) % types.length];
                setPosTargetType(newType);
                setSelectedCustomerId('');
                setCustomerCode('');
                setCustomerName(newType === 'customer' ? 'عميل كاشير نقدي' : '');
              }}
              className="bg-blue-50/80 hover:bg-blue-100 border border-blue-300 text-blue-900 rounded-lg px-1.5 py-0.5.5 text-[14px] font-bold focus:ring-2 focus:ring-blue-500 cursor-pointer shadow-xs transition-colors outline-none flex items-center gap-1 select-none min-w-[70px] justify-center"
              title="اضغط للتبديل بين عميل / مورد / موظف"
            >
              <RefreshCw className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>{posTargetType === 'customer' ? 'عميل' : posTargetType === 'supplier' ? 'مورد' : 'موظف'}</span>
            </button>
          </div>

          {/* 2. خانة إدخال وبحث ومطابقة أحرف وإمكانية الإضافة السريعة */}
          <div className="flex items-center gap-1 w-[320px] min-w-[170px] max-w-[320px] flex-[0_1_320px]">
            <div className="flex-1 min-w-0 relative group">
              <AutocompleteCombobox
                items={targetComboboxOptions}
                selectedId={selectedCustomerId}
                value={customerName}
                entityType={posTargetType}
                showCode={false}
                clearOnFocus={false}
                inputRef={customerInputRef}
                inputClassName="text-[14px] font-bold h-8 w-full min-w-0"
                placeholder={
                  posTargetType === 'customer'
                    ? 'اكتب اسم العميل للبحث...'
                    : posTargetType === 'supplier'
                    ? 'اكتب اسم المورد للبحث...'
                    : 'اكتب اسم الموظف للبحث...'
                }
                onSelect={opt => {
                  if (!opt.id) {
                    setSelectedCustomerId('');
                    setCustomerName('');
                    setCustomerCode('');
                    setCustomCustomerText('');
                    setSubCustomerId('');
                    setSubCustomerName('');
                    setSubCustomerPhone('');
                    return;
                  }
                  setSelectedCustomerId(opt.id);
                  setCustomerName(opt.name);
                  setCustomerCode(opt.code || opt.id);
                  const foundParty = opt.raw || parties.find(p => p.id === opt.id);
                  if (posTargetType === 'customer') {
                    setTableLines(prev => applyCustomerPricingToLines(foundParty, prev));
                  }
                  // Reset sub-customer
                  setSubCustomerId('');
                  setSubCustomerName('');
                  setSubCustomerPhone('');
                  setCustomCustomerText('');
                }}
                onChangeText={name => {
                  // Typing in the REAL cashier customer field must never
                  // snap back to the previously selected account, or leave a
                  // stale customer ID attached to a different visible name.
                  setCustomerName(name);
                  const selected=posTargetType==='employee'
                    ?employees.find(p=>p.id===selectedCustomerId)
                    :parties.find(p=>p.id===selectedCustomerId);
                  if(!selected||name!==selected.name){
                    setSelectedCustomerId('');
                    setCustomerCode('');
                    setCustomCustomerText('');
                    setSubCustomerId('');
                    setSubCustomerName('');
                    setSubCustomerPhone('');
                  }
                }}
                onQuickAdd={async name => {
                  setPartyDialog({initialType: posTargetType, initialName: name});
                }}
              />
            </div>
            <button
              type="button"
              onClick={() => setPartyDialog({initialType: posTargetType})}
              className="p-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg shadow-sm shrink-0 cursor-pointer transition-colors"
              title={
                posTargetType === 'customer'
                  ? 'فتح شاشة إضافة عميل جديد'
                  : posTargetType === 'supplier'
                  ? 'فتح شاشة إضافة مورد جديد'
                  : 'فتح شاشة إضافة موظف جديد'
              }
            >
              <Plus className="w-4 h-4" />
            </button>
            {selectedCustomerId && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (posTargetType === 'employee') {
                      const emp = employees.find(e => e.id === selectedCustomerId);
                      if (emp) setSelectedEmployeeForStatement(emp);
                    } else {
                      const p = parties.find(pt => pt.id === selectedCustomerId);
                      if (p) setSelectedPartyForStatement(p);
                    }
                  }}
                  title="كشف حساب"
                  className="p-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-blue-700 rounded-lg cursor-pointer shrink-0 transition-colors"
                >
                  <Search className="w-4 h-4" />
                </button>
                {currentCustomer && !isCashCustomerParty(currentCustomer) && (
                  <button
                    type="button"
                    onClick={() => {
                      setPartyDialog({initialType: currentCustomer.type === 'supplier' ? 'supplier' : 'customer', partyToEdit: currentCustomer});
                    }}
                    title="تعديل بيانات العميل الحالي"
                    className="p-1.5 bg-blue-50 hover:bg-blue-100 border border-blue-300 text-blue-700 rounded-lg cursor-pointer shrink-0 transition-colors"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </>
            )}
          </div>

          {/* 3. العميل الفرعي */}
          <div className="flex items-center gap-1 w-[320px] min-w-[170px] max-w-[320px] flex-[0_1_320px]">
            <span className="font-bold text-slate-700 text-xs shrink-0">الفرعي:</span>
            <div className="flex-1 min-w-0 flex items-center gap-1">
              <SubCustomerField
                compact={false}
                parentCustomerId={selectedCustomerId}
                parentCustomerName={customerName}
                parties={parties}
                invoices={invoices}
                customCustomerText={customCustomerText}
                onChangeCustomText={setCustomCustomerText}
                subCustomerId={subCustomerId}
                onSelectSubCustomer={sub => {
                  if (sub) {
                    // Old invoice-only names have no permanent party ID yet.
                    // Do not persist a synthetic lookup ID inside a financial invoice.
                    setSubCustomerId(isInvoiceOnlySubCustomer(sub) ? '' : sub.id);
                    setSubCustomerName(sub.name);
                    setSubCustomerPhone(sub.phone || '');
                    setTableLines(prev => applyCustomerPricingToLines(sub, prev));
                  } else {
                    setSubCustomerId('');
                    // Revert to main customer pricing
                    const mainCust = parties.find(p => p.id === selectedCustomerId);
                    setTableLines(prev => applyCustomerPricingToLines(mainCust, prev));
                  }
                }}
                subCustomerName={subCustomerName}
                onChangeSubCustomerName={setSubCustomerName}
                subCustomerPhone={subCustomerPhone}
                onChangeSubCustomerPhone={setSubCustomerPhone}
                onOpenSubCustomerStatement={sub => {
                  setSelectedPartyForStatement(sub);
                }}
                onSelectMainCustomer={cust => {
                  setSelectedCustomerId(cust.id);
                  setCustomerName(cust.name);
                  setCustomerCode(cust.code || cust.id);
                  setTableLines(prev => applyCustomerPricingToLines(cust, prev));
                  setCustomCustomerText('');
                  setSubCustomerId('');
                  setSubCustomerName('');
                  setSubCustomerPhone('');
                }}
                onQuickAddSub={(name, phone) => {
                  if (selectedCustomerId) {
                    setPartyDialog({initialType: 'customer', isSubCustomer: true, parentPartyId: selectedCustomerId, initialName: name, initialPhone: phone});
                  }
                }}
              />
              <button
                type="button"
                onClick={() => {
                  if (selectedCustomerId) setPartyDialog({initialType: 'customer', isSubCustomer: true, parentPartyId: selectedCustomerId, initialName: subCustomerName || customCustomerText, initialPhone: subCustomerPhone});
                }}
                className="p-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg shadow-sm shrink-0 cursor-pointer transition-colors"
                title="فتح شاشة إضافة عميل جديد"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* 4. الرصيد الفعلي المطابق 100% لكشف الحساب */}
          <div 
            className={`flex items-center gap-1.5 px-2 py-1 rounded-lg shrink-0 shadow-2xs border transition-colors whitespace-nowrap w-auto min-w-0 ${
              activeTargetBalanceInfo.isCredit 
                ? 'bg-emerald-50 border-emerald-200' 
                : 'bg-red-50 border-red-200'
            }`}
            title={`الرصيد الفعلي المطابق لكشف الحساب: ${activeTargetBalanceInfo.balance.toFixed(2)} ₪ ${activeTargetBalanceInfo.statusText}`}
          >
            <span className={`text-xs font-bold shrink-0 whitespace-nowrap ${
              activeTargetBalanceInfo.isCredit ? 'text-emerald-700' : 'text-red-600'
            }`}>
              {activeTargetBalanceInfo.label}
            </span>
            <span className={`font-mono font-black text-xs sm:text-sm shrink-0 whitespace-nowrap text-center px-1 ${
              activeTargetBalanceInfo.isCredit ? 'text-emerald-700' : 'text-red-600'
            }`}>
              {activeTargetBalanceInfo.formattedBalance} ₪
            </span>
            {activeTargetBalanceInfo.hasTarget && activeTargetBalanceInfo.statusText && (
              <span className={`text-[10px] font-bold px-1 py-0.5 rounded shrink-0 whitespace-nowrap text-center ${
                activeTargetBalanceInfo.isCredit 
                  ? 'bg-emerald-100 text-emerald-800' 
                  : 'bg-red-100/90 text-red-700'
              }`}>
                {activeTargetBalanceInfo.statusText}
              </span>
            )}
            {subCustomerId && (
              <button
                type="button"
                onClick={() => {
                  const sub = parties.find(p => p.id === subCustomerId);
                  if (sub) setSelectedPartyForStatement(sub);
                }}
                className="text-xs bg-red-600 hover:bg-red-700 text-white px-2 py-0.5 rounded font-bold cursor-pointer transition-colors shrink-0 whitespace-nowrap"
                title="كشف حساب الزبون الفرعي"
              >
                كشف
              </button>
            )}
          </div>

        </div>

        {/* Sub-tools Toolbar Row: ملاحظات الفاتورة | خدمة التوصيل | يد الباركود | سطر الباركود | كاميرا الباركود | تجميع الكميات | آخر سعر | الأسعار الخاصة */}
        {posLayoutConfig.showExtraHeaderOptions && (
          <div className="mt-0.5 pt-0.5 border-t border-slate-300/80 flex flex-nowrap overflow-x-auto items-center justify-start gap-1 text-xs w-full min-w-0">
            <div className="flex items-center gap-1 flex-nowrap flex-none w-max min-w-0">
              {/* خانة ملاحظات الفاتورة ككل (تظهر في كشف حساب العميل) */}
              <div
                className="flex items-center gap-1 bg-white border border-slate-300 hover:border-blue-400 focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-400 rounded-lg px-1.5 py-1 transition-all shadow-sm w-[450px] min-w-[185px] max-w-[450px] shrink-0"
                title="ملاحظة عامة خاصة بالفاتورة ككل وتظهر في كشف حساب العميل"
              >
                <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                <input
                  type="text"
                  value={invoiceNotes}
                  onChange={e => setInvoiceNotes(e.target.value)}
                  placeholder="ملاحظات الفاتورة (تظهر في كشف الحساب)..."
                  className="w-full min-w-0 text-[14px] text-slate-800 placeholder:text-slate-400 focus:outline-hidden bg-transparent font-medium h-7"
                />
                {invoiceNotes && (
                  <button
                    type="button"
                    onClick={() => setInvoiceNotes('')}
                    className="text-slate-400 hover:text-rose-600 text-[14px] font-bold px-1.5 cursor-pointer shrink-0 transition-colors"
                    title="مسح الملاحظة"
                  >
                    ✕
                  </button>
                )}
              </div>

              {/* زر خدمة توصيل (تنزل تلقائي كصنف يحدد له ملاحظات وسعر فقط) */}
              <button
                type="button"
                onClick={handleAddDeliveryServiceLine}
                className="px-1.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-xs cursor-pointer shadow-xs flex items-center gap-1 transition-colors shrink-0 whitespace-nowrap"
                title="إضافة خدمة توصيل تلقائياً كصنف في الفاتورة لتحديد الملاحظات والسعر"
              >
                <Truck className="w-4 h-4 text-emerald-100" />
                <span>+ خدمة توصيل</span>
              </button>

              <span className="w-px h-5 bg-slate-300 mx-0.5 shrink-0 hidden sm:block" />

              {/* حقل الباركود بعرض ثابت مختصر يكفي لإدخال الباركود دون شغل بقية سطر الكاشير */}
              <div className="relative w-[160px] max-w-full shrink-0">
                <input
                  ref={barcodeInputRef}
                  data-pos-barcode-input="true"
                  type="text"
                  value={quickBarcodeVal}
                  onChange={e => {
                    setQuickBarcodeVal(e.target.value);
                    resetInactivityTimer();
                  }}
                  onKeyDown={e => {
                    // A USB/Bluetooth gun may terminate with Enter or Tab.
                    // Read the actual input value, not a potentially stale
                    // React state snapshot after the scanner's final key.
                    if (e.key === 'Enter' || e.key === 'Tab') {
                      const scannedCode = e.currentTarget.value.trim();
                      if (!scannedCode) return;
                      e.preventDefault();
                      handleBarcodeScanned(scannedCode, 'keyboard');
                      setQuickBarcodeVal('');
                    }
                  }}
                  placeholder="باركود..."
                  className="w-full pl-8 pr-2.5 py-1 text-[14px] bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-mono shadow-inner text-center font-bold h-[35px]"
                  title="اكتب الباركود أو امسحه بقارئ USB/بلوتوث، ثم Enter أو Tab"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (barcodeInputRef.current) {
                      barcodeInputRef.current.focus();
                      barcodeInputRef.current.select();
                    }
                  }}
                  className="absolute left-1.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-blue-600 p-0.5 cursor-pointer"
                  title="رمز الباركود - انقر للتركيز"
                >
                  <Barcode className="w-4 h-4" />
                </button>
              </div>

              {/* كاميرا الباركود (فقط لوقو كاميرا) */}
              <button
                type="button"
                onClick={() => setIsInlineCameraOpen(prev => !prev)}
                className={`p-2 rounded-lg border flex items-center justify-center cursor-pointer transition-all shrink-0 ${
                  isInlineCameraOpen
                    ? 'bg-blue-600 text-white border-blue-700 shadow-inner ring-2 ring-blue-300'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100 hover:border-blue-400 shadow-2xs'
                }`}
                title={isInlineCameraOpen ? 'إيقاف كاميرا الباركود' : 'تشغيل كاميرا الباركود'}
              >
                <Camera className={`w-5 h-5 ${isInlineCameraOpen ? 'text-emerald-300 animate-pulse' : 'text-blue-600'}`} />
                {isInlineCameraOpen && <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping mr-1" />}
              </button>
              <RemoteBarcodeHub
                enabled={hasPermission('add') && operation==='sale' &&
                  !isPostingCloudInvoice && !heldBusy && !posSaveUiInFlightRef.current &&
                  !isDailyInvoicesOpen && !newInvoiceConfirmation && !leaveTargetTab &&
                  !selectedInvoiceForPrint && !isItemSearchOpen &&
                  !editingPosInvoiceId && !currentEditingInvoiceIdRef.current}
                onScan={(code) => {
                  const barcode=code.trim();
                  if(!barcode||!hasPermission('add')||operation!=='sale'||
                     isPostingCloudInvoice||posSaveUiInFlightRef.current||heldBusy||
                     isDailyInvoicesOpen||newInvoiceConfirmation||leaveTargetTab||
                     selectedInvoiceForPrint||isItemSearchOpen||editingPosInvoiceId||
                     currentEditingInvoiceIdRef.current)
                    return {ok:false,error:'الكاشير غير جاهز لاستقبال البنود.'};
                  const item=inventory.find(i=>matchItemByBarcode(i,barcode));
                  if(!item){
                    setBarcodeNotFoundAlert(barcode);
                    posSound.error();
                    return {ok:false,error:'BARCODE_NOT_FOUND'};
                  }
                  // Reuse the same trusted add-to-current-sale path as the
                  // USB scanner. The phone never modifies prices or posts.
                  handleAddItemToTable(item);
                  setBarcodeNotFoundAlert(null);
                  return {ok:true,itemName:item.name};
                }}
              />

              {/* تجميع الكميات */}
              <label title="يجمع الإضافات القادمة للصنف نفسه فقط عند تطابق السعر والوحدة والمقاسات والتفاصيل. إلغاء الخيار ينشئ بندًا مستقلًا، ولا يغيّر السطور السابقة."
                className="pos-advanced-config flex items-center gap-1.5 cursor-pointer shrink-0 text-xs text-slate-700 font-bold bg-white hover:bg-slate-50 px-1.5 py-0.5 rounded-lg border border-slate-300 select-none shadow-2xs transition-colors whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={aggregateDuplicateItems}
                  onChange={e => setAggregateDuplicateItems(e.target.checked)}
                  className="rounded text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer"
                />
                <span>تجميع الكميات</span>
              </label>

              {/* استخدام آخر سعر */}
              <label
                className={`pos-advanced-config flex items-center gap-1 shrink-0 text-xs font-bold px-1 py-0.5 rounded-lg border select-none shadow-2xs transition-colors ${
                  isCashCustomer
                    ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-60'
                    : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300 cursor-pointer'
                }`}
                title={isCashCustomer ? 'الزبون النقدي يندرج تحته عدة زبائن ولا يُطبق عليه آخر سعر أو أسعار خاصة' : 'استخدام آخر سعر بيع مسجل لهذا العميل إن وُجد'}
              >
                <input
                  type="checkbox"
                  disabled={isCashCustomer}
                  checked={!isCashCustomer && useLastCustomerPrice}
                  onChange={e => {
                    if (!isCashCustomer) {
                      const willUse = e.target.checked;
                      setUseLastCustomerPrice(willUse);
                      if (effectivePricingCustomerObj) {
                        setTableLines(prev => applyCustomerPricingToLines(effectivePricingCustomerObj, prev, undefined, willUse));
                      }
                    }
                  }}
                  className="rounded text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer disabled:cursor-not-allowed"
                />
                <span>استخدام آخر سعر</span>
              </label>

              {/* Special Prices Button for current customer (never for cash customer) */}
              {effectivePricingCustomerId && !isCashCustomer && (
                <button
                  type="button"
                  onClick={() => setIsSpecialPricesModalOpen(true)}
                  className="pos-advanced-config px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 rounded-lg font-bold text-xs cursor-pointer shadow-2xs flex items-center gap-1 shrink-0 whitespace-nowrap"
                  title="تحديد أو تعديل الأسعار الخاصة لهذا العميل"
                >
                  <DollarSign className="w-4 h-4 text-amber-700" />
                  <span>الأسعار الخاصة</span>
                </button>
              )}
            </div>

            {isLiveCustomizing && (
              <button
                type="button"
                onClick={() => handleToggleLayoutSection('showExtraHeaderOptions')}
                className="text-[10px] bg-rose-500 hover:bg-rose-600 text-white px-1.5 py-0.5 rounded cursor-pointer"
                title="إخفاء شريط خيارات الرأس الإضافية"
              >
                ✕ إخفاء الشريط
              </button>
            )}
          </div>
        )}
            </div>
            <div data-testid="pos-header-total-fill" className="w-[clamp(150px,17vw,280px)] shrink-0 self-stretch min-h-[110px]">
              {operation==='sale' ? (
                <PosCustomerPricePanel amount={calculatedTotalAmount}
                  currency={activeCurrency.symbol} lines={activeTableLines} enabled />
              ) : (
                <DraggableDigitalDisplay embedded amount={calculatedTotalAmount} />
              )}
            </div>
          </div>
      </div>
      )}

            {/* ========================================================= */}
            {/* 3. MAIN WORKSPACE: LEFT ACTION PANEL + CENTER ITEMS TABLE */}
            {/* ========================================================= */}
            <div className="flex-1 flex flex-col md:flex-row gap-2 overflow-hidden items-stretch">
              {/* ========================================================= */}
              {/* 3B. CENTER ITEMS TABLE (جدول أصناف الفاتورة بالمطابع) */}
              {/* ========================================================= */}
              <div className="flex-1 min-h-0 flex flex-col bg-white overflow-hidden border border-slate-400 rounded-none shadow-none pos-table-container">
          {/* The Data Table */}
          <div className="flex-1 overflow-x-auto overflow-y-auto min-h-0 w-full relative">
            <table
              className="w-full text-right border-collapse text-xs pos-table-grid"
              style={{
                tableLayout: 'fixed',
                minWidth: `${totalVisibleColsWidth}px`
              }}
            >
              {/* Colgroup defining each column's exact width for Excel-like resizing */}
              <colgroup>
                {posLayoutConfig.tableColumns.showIndex && (
                  <col style={{ width: `${columnWidths.index || DEFAULT_POS_COLUMN_WIDTHS.index}px` }} />
                )}
                {posLayoutConfig.tableColumns.showItemCode && (
                  <col style={{ width: `${columnWidths.itemCode || DEFAULT_POS_COLUMN_WIDTHS.itemCode}px` }} />
                )}
                <col style={{ width: `${columnWidths.itemName || DEFAULT_POS_COLUMN_WIDTHS.itemName}px` }} />
                {posLayoutConfig.tableColumns.showImageThumbnail && (
                  <col style={{ width: `${columnWidths.imageThumbnail || DEFAULT_POS_COLUMN_WIDTHS.imageThumbnail}px` }} />
                )}
                {posLayoutConfig.tableColumns.showNotes && (
                  <col style={{ width: `${columnWidths.notes || DEFAULT_POS_COLUMN_WIDTHS.notes}px` }} />
                )}
                {posLayoutConfig.tableColumns.showDimensions && (
                  <>
                    <col style={{ width: `${columnWidths.length || DEFAULT_POS_COLUMN_WIDTHS.length}px` }} />
                    <col style={{ width: `${columnWidths.width || DEFAULT_POS_COLUMN_WIDTHS.width}px` }} />
                  </>
                )}
                {posLayoutConfig.tableColumns.showCount && (
                  <col style={{ width: `${columnWidths.count || DEFAULT_POS_COLUMN_WIDTHS.count}px` }} />
                )}
                {posLayoutConfig.tableColumns.showQuantity && (
                  <col style={{ width: `${columnWidths.quantity || DEFAULT_POS_COLUMN_WIDTHS.quantity}px` }} />
                )}
                {posLayoutConfig.tableColumns.showUnit && (
                  <col style={{ width: `${columnWidths.unit || DEFAULT_POS_COLUMN_WIDTHS.unit}px` }} />
                )}
                {posLayoutConfig.tableColumns.showUnitPrice && (
                  <col style={{ width: `${columnWidths.unitPrice || DEFAULT_POS_COLUMN_WIDTHS.unitPrice}px` }} />
                )}
                {posLayoutConfig.tableColumns.showDiscount && (
                  <col style={{ width: `${columnWidths.discount || DEFAULT_POS_COLUMN_WIDTHS.discount}px` }} />
                )}
                {posLayoutConfig.tableColumns.showTax && (
                  <col style={{ width: `${columnWidths.tax || DEFAULT_POS_COLUMN_WIDTHS.tax}px` }} />
                )}
                <col style={{ width: `${columnWidths.total || DEFAULT_POS_COLUMN_WIDTHS.total}px` }} />
                {posLayoutConfig.tableColumns.showAttachments && (
                  <col style={{ width: `${columnWidths.attachments || DEFAULT_POS_COLUMN_WIDTHS.attachments}px` }} />
                )}
                {posLayoutConfig.tableColumns.showDeleteButton && (
                  <col style={{ width: `${columnWidths.delete || DEFAULT_POS_COLUMN_WIDTHS.delete}px` }} />
                )}
                {/* Trailing flexible filler col for wide displays */}
                <col />
              </colgroup>

              {/* Table Header matching user specifications with Excel-like mouse drag column resize handles */}
              <thead className="bg-[#b3cbe3] text-slate-900 font-bold border-b border-slate-400 sticky top-0 z-10 select-none">
                <tr>
                  {posLayoutConfig.tableColumns.showIndex !== false && (
                    <th
                      style={{ width: `${columnWidths.index || DEFAULT_POS_COLUMN_WIDTHS.index}px` }}
                      className="relative py-1.5 px-1 text-center border-l border-b border-slate-400 group/th"
                    >
                      <div className="flex items-center justify-center gap-0.5">
                        <span className="font-bold text-slate-900">م</span>
                        <button
                          type="button"
                          onClick={handleResetAllColumns}
                          className="opacity-0 group-hover/th:opacity-100 hover:text-blue-700 transition-opacity p-0.5 rounded cursor-pointer"
                          title="استعادة عرض كافة الأعمدة للافتراضي"
                        >
                          <RotateCcw className="w-2.5 h-2.5 text-slate-500 hover:text-blue-600" />
                        </button>
                      </div>
                      {renderResizeHandle('index')}
                    </th>
                  )}
                  {/* رقم الصنف */}
                  {posLayoutConfig.tableColumns.showItemCode && (
                    <th
                      style={{ width: `${columnWidths.itemCode || DEFAULT_POS_COLUMN_WIDTHS.itemCode}px` }}
                      className="relative py-1.5 px-2 text-center border-l border-b border-slate-400 group/th"
                    >
                      <div className="truncate">رقم الصنف</div>
                      {renderResizeHandle('itemCode')}
                    </th>
                  )}
                  {/* 1. الصنف */}
                  <th
                    style={{ width: `${columnWidths.itemName || DEFAULT_POS_COLUMN_WIDTHS.itemName}px` }}
                    className="relative py-1.5 px-2 text-right border-l border-b border-slate-400 group/th"
                  >
                    <div className="truncate">الصنف</div>
                    {renderResizeHandle('itemName')}
                  </th>
                  {/* صورة البند */}
                  {posLayoutConfig.tableColumns.showImageThumbnail && (
                    <th
                      style={{ width: `${columnWidths.imageThumbnail || DEFAULT_POS_COLUMN_WIDTHS.imageThumbnail}px` }}
                      className="relative py-1.5 px-1 text-center border-l border-b border-slate-400 group/th"
                    >
                      <div className="truncate">صورة</div>
                      {renderResizeHandle('imageThumbnail')}
                    </th>
                  )}
                  {/* 3. البيان / الملاحظات */}
                  {posLayoutConfig.tableColumns.showNotes && (
                    <th
                      style={{ width: `${columnWidths.notes || DEFAULT_POS_COLUMN_WIDTHS.notes}px` }}
                      className="relative py-1.5 px-2 text-right border-l border-b border-slate-400 group/th"
                    >
                      <div className="truncate">البيان / الملاحظات</div>
                      {renderResizeHandle('notes')}
                    </th>
                  )}
                  {/* 4 & 5. الطول والعرض */}
                  {posLayoutConfig.tableColumns.showDimensions && (
                    <>
                      <th
                        style={{ width: `${columnWidths.length || DEFAULT_POS_COLUMN_WIDTHS.length}px` }}
                        className="relative py-1.5 px-1 text-center border-l border-b border-slate-400 group/th"
                      >
                        <div className="truncate">الطول</div>
                        {renderResizeHandle('length')}
                      </th>
                      <th
                        style={{ width: `${columnWidths.width || DEFAULT_POS_COLUMN_WIDTHS.width}px` }}
                        className="relative py-1.5 px-1 text-center border-l border-b border-slate-400 group/th"
                      >
                        <div className="truncate">العرض</div>
                        {renderResizeHandle('width')}
                      </th>
                    </>
                  )}
                  {/* 6. العدد */}
                  {posLayoutConfig.tableColumns.showCount && (
                    <th
                      style={{ width: `${columnWidths.count || DEFAULT_POS_COLUMN_WIDTHS.count}px` }}
                      className="relative py-1.5 px-1 text-center border-l border-b border-slate-400 group/th"
                    >
                      <div className="truncate">العدد</div>
                      {renderResizeHandle('count')}
                    </th>
                  )}
                  {/* 7. الكمية */}
                  {posLayoutConfig.tableColumns.showQuantity && (
                    <th
                      style={{ width: `${columnWidths.quantity || DEFAULT_POS_COLUMN_WIDTHS.quantity}px` }}
                      className="relative py-1.5 px-1 text-center border-l border-b border-slate-400 group/th"
                    >
                      <div className="truncate">الكمية</div>
                      {renderResizeHandle('quantity')}
                    </th>
                  )}
                  {/* 8. الوحدة */}
                  {posLayoutConfig.tableColumns.showUnit && (
                    <th
                      style={{ width: `${columnWidths.unit || DEFAULT_POS_COLUMN_WIDTHS.unit}px` }}
                      className="relative py-1.5 px-1 text-center border-l border-b border-slate-400 group/th"
                    >
                      <div className="truncate">الوحدة</div>
                      {renderResizeHandle('unit')}
                    </th>
                  )}
                  {/* 9. السعر */}
                  {posLayoutConfig.tableColumns.showUnitPrice && (
                    <th
                      style={{ width: `${columnWidths.unitPrice || DEFAULT_POS_COLUMN_WIDTHS.unitPrice}px` }}
                      className="relative py-1.5 px-2 text-left border-l border-b border-slate-400 group/th"
                    >
                      <div className="truncate">السعر</div>
                      {renderResizeHandle('unitPrice')}
                    </th>
                  )}
                  {/* 10. الخصم */}
                  {posLayoutConfig.tableColumns.showDiscount && (
                    <th
                      style={{ width: `${columnWidths.discount || DEFAULT_POS_COLUMN_WIDTHS.discount}px` }}
                      className="relative py-1.5 px-1.5 text-left border-l border-b border-slate-400 group/th"
                    >
                      <div className="truncate">الخصم</div>
                      {renderResizeHandle('discount')}
                    </th>
                  )}
                  {/* 11. الضريبة */}
                  {posLayoutConfig.tableColumns.showTax && (
                    <th
                      style={{ width: `${columnWidths.tax || DEFAULT_POS_COLUMN_WIDTHS.tax}px` }}
                      className="relative py-1.5 px-1.5 text-left border-l border-b border-slate-400 group/th"
                    >
                      <div className="truncate">الضريبة</div>
                      {renderResizeHandle('tax')}
                    </th>
                  )}
                  {/* 12. الإجمالي */}
                  <th
                    style={{ width: `${columnWidths.total || DEFAULT_POS_COLUMN_WIDTHS.total}px` }}
                    className="relative py-1.5 px-2 text-left border-l border-b border-slate-400 group/th"
                  >
                    <div className="truncate">الإجمالي</div>
                    {renderResizeHandle('total')}
                  </th>
                  {/* 13. المرفقات */}
                  {posLayoutConfig.tableColumns.showAttachments && (
                    <th
                      style={{ width: `${columnWidths.attachments || DEFAULT_POS_COLUMN_WIDTHS.attachments}px` }}
                      className="relative py-1.5 px-1 text-center border-l border-b border-slate-400 group/th"
                    >
                      <div className="flex items-center justify-center gap-1 truncate">
                        <Paperclip className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span>مرفق</span>
                      </div>
                      {renderResizeHandle('attachments')}
                    </th>
                  )}
                  {/* 14. حذف */}
                  {posLayoutConfig.tableColumns.showDeleteButton && (
                    <th
                      style={{ width: `${columnWidths.delete || DEFAULT_POS_COLUMN_WIDTHS.delete}px` }}
                      className="relative py-1.5 px-1 text-center border-l border-b border-slate-400 group/th"
                    >
                      <div className="truncate">حذف</div>
                      {renderResizeHandle('delete')}
                    </th>
                  )}
                  {/* Filler column header to cleanly expand on wide displays */}
                  <th className="p-0 border-b border-slate-400 bg-linear-to-b from-[#edf3f9] to-[#cbdceb]" />
                </tr>
              </thead>

              <tbody 
                className="divide-y divide-slate-200 font-sans"
                onKeyDown={(e) => {
                  if (e.key === 'Tab' && !e.shiftKey) {
                    const target = e.target as HTMLElement;
                    const rows = Array.from(e.currentTarget.querySelectorAll('tr'));
                    const firstRow = rows[0] as HTMLTableRowElement | undefined;
                    
                    if (firstRow && firstRow.contains(target)) {
                      const focusableElements = Array.from(firstRow.querySelectorAll('button:not([disabled]), [href], input:not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')) as HTMLElement[];
                      const lastFocusable = focusableElements[focusableElements.length - 1];
                      
                      if (target === lastFocusable || target.closest('td:last-child')) {
                        e.preventDefault();
                        const newRowId = handleAddNewRow();
                        scheduleCashierFocus(cashierEntryRef,() => {
                          if (isBarcodeHandMode) {
                            const barcodeInput = document.getElementById(`barcode-input-${newRowId}`);
                            if (barcodeInput) barcodeInput.focus();
                          } else {
                            const itemInput = document.getElementById(`item-input-${newRowId}`);
                            if (itemInput) itemInput.focus();
                          }
                        }, 100);
                      }
                    }
                  }
                }}
              >
                {[...tableLines].reverse().map((line, idx) => {
                  const isActive = activeRowId === line.id;
                  const isLineSqMeter = isSquareMeterUnit(line.unit);
                  const entryIndex = tableLines.findIndex(l => l.id === line.id);
                  const serialIndex = entryIndex !== -1 ? entryIndex + 1 : (tableLines.length - idx);

                  return (
                    <tr
                      key={`pos-line-${line.id || idx}-${idx}`}
                      onClick={() => { setActiveRowId(line.id); setClosedGalleryLineId(null); }}
                      className={`transition-colors ${
                        isActive ? 'bg-[#ebf4ff] font-semibold active-row' : 'hover:bg-slate-50'
                      }`}
                    >
                      {/* Row Index - الترقيم المسلسل بناءً على الترتيب الأصلي لإدخال الفاتورة على الكاشير */}
                      {posLayoutConfig.tableColumns.showIndex !== false && (
                        <td
                          className="p-1 text-center font-mono text-slate-800 border-l border-b border-slate-300 bg-slate-100/80 font-black select-none"
                          title={`البند رقم ${serialIndex} حسب ترتيب الإدخال`}
                        >
                          {serialIndex}
                        </td>
                      )}

                      {/* رقم الصنف - Item Code */}
                      {posLayoutConfig.tableColumns.showItemCode && (
                        <td className="p-0 border-l border-b border-slate-300">
                          {line.inventoryItemId === 'srv-delivery' || line.itemName === 'خدمة توصيل' ? (
                            <div className="px-1 text-center font-mono text-[11px] font-bold text-emerald-700 bg-emerald-50/50 py-1 select-none">
                              DLV
                            </div>
                          ) : line.inventoryItemId ? (
                            // صنف معتمد ومختار: عرض رقم الصنف مغلقاً تماماً كعنصر ثابت غير قابل للفوكس أو حركة المؤشر إليه
                            <div
                              tabIndex={-1}
                              className="relative flex items-center justify-center h-full px-1 py-1 font-mono text-xs font-black text-blue-950 bg-slate-100/90 border border-slate-300/80 rounded select-none cursor-default mx-0.5 pointer-events-none"
                              title={`رقم الصنف المعتمد: ${line.itemCode || ''} (مغلق للتعديل - يعتمد تلقائياً عند اختيار الصنف ولا يتغير إلا باختيار صنف آخر من عمود الصنف)`}
                            >
                              <Lock className="w-3 h-3 text-slate-400 absolute left-1.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <span className="truncate pl-3">{line.itemCode || '—'}</span>
                            </div>
                          ) : (
                            // صنف لم يتم اختياره بعد: حقل إدخال للبحث برقم الصنف
                            <div className="relative flex items-center h-full px-1">
                              <input
                                id={`item-code-input-${line.id}`}
                                type="text"
                                value={line.itemCode || ''}
                                onChange={e => {
                                  handleUpdateLine(line.id, 'itemCode', e.target.value);
                                }}
                                onBlur={e => {
                                  handleItemCodeChangeInRow(line.id, e.target.value);
                                }}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleItemCodeChangeInRow(line.id, (e.target as HTMLInputElement).value);
                                    const nextInput = document.getElementById(`item-input-${line.id}`) || document.getElementById(`notes-input-${line.id}`);
                                    if (nextInput) nextInput.focus();
                                  }
                                }}
                                placeholder="رقم الصنف"
                                className={`w-full text-center font-mono text-xs font-bold py-1 px-1 rounded transition-colors focus:outline-hidden ${
                                  line.itemCode
                                    ? 'text-blue-700 bg-blue-50/40 font-black focus:ring-1 focus:ring-blue-500'
                                    : line.itemName?.trim()
                                    ? 'text-rose-600 bg-rose-50 border border-rose-300 placeholder-rose-400 font-semibold focus:ring-1 focus:ring-rose-500'
                                    : 'text-slate-700 bg-transparent placeholder-slate-400 hover:bg-slate-100/60 focus:ring-1 focus:ring-blue-500'
                                }`}
                                title={
                                  line.itemName?.trim()
                                    ? '⚠️ تحذير: هذا البند غير معتمد مخزنياً لأنه لا يندرج تحت رقم صنف! اختر الصنف من القائمة.'
                                    : 'أدخل رقم الصنف أو اختر الصنف من عمود الصنف'
                                }
                              />
                              {line.itemName?.trim() && !line.itemCode && (
                                <span className="absolute left-1.5 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-rose-500 animate-pulse pointer-events-none" title="غير معتمد - يلزم رقم صنف" />
                              )}
                            </div>
                          )}
                        </td>
                      )}

                      {/* 1. الصنف - Item Name with autocomplete + dimension toggle badge */}
                      <td className="p-0 border-l border-b border-slate-300">
                        {line.inventoryItemId === 'srv-delivery' || line.itemName === 'خدمة توصيل' ? (
                          <div className="flex items-center gap-1.5 px-2 py-1 bg-emerald-50 text-emerald-900 font-bold text-xs">
                            <Truck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            <span>خدمة توصيل</span>
                            <span className="text-[10px] text-emerald-700 bg-emerald-100 px-1 py-0.5 rounded font-normal mr-auto">
                              (خدمة بلا مخزن - بالتكلفة الأصلية)
                            </span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1 px-1">
                            <div className="flex-1">
                              <ItemAutocompleteInput
                                value={line.itemName}
                                lineId={line.id}
                                inventoryItemId={line.inventoryItemId}
                                barcode={line.barcode}
                                inventory={inventory}
                                suggestionInventory={invoiceInventory}
                                pricingTier={pricingTier}
                                currency={settings.currency}
                                isActiveRow={isActive}
                                onChangeText={text => handleUpdateLine(line.id, 'itemName', text)}
                                onSelectItem={item => {
                                  handleSelectItemForLine(line.id, item);
                                  scheduleCashierFocus(cashierEntryRef,() => {
                                    const notesInput = document.getElementById(`notes-input-${line.id}`) as HTMLInputElement | null;
                                    const lengthInput = document.getElementById(`length-input-${line.id}`) as HTMLInputElement | null;
                                    const widthInput = document.getElementById(`width-input-${line.id}`) as HTMLInputElement | null;
                                    const countInput = document.getElementById(`count-input-${line.id}`) as HTMLInputElement | null;
                                    const qtyInput = document.getElementById(`quantity-input-${line.id}`) as HTMLInputElement | null;
                                    const priceInput = document.getElementById(`price-input-${line.id}`) as HTMLInputElement | null;

                                    const targetInput = notesInput || lengthInput || widthInput || countInput || qtyInput || priceInput;
                                    if (targetInput) {
                                      targetInput.focus();
                                      if (typeof targetInput.select === 'function') {
                                        targetInput.select();
                                      }
                                    }
                                  }, 80);
                                }}
                                onQuickAdd={nameQuery => {
                                  setQuickAddInitialName(nameQuery);
                                  setQuickAddTargetLineId(line.id);
                                  setIsQuickAddOpen(true);
                                }}
                                onOpenSearchModal={() => setIsItemSearchOpen(true)}
                              />
                            </div>

                            {/* Dimension Mode Toggle Icon */}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!isLineSqMeter) {
                                  handleUpdateLine(line.id, 'unit', 'م²');
                                } else {
                                  handleUpdateLine(line.id, 'unit', 'حبة');
                                }
                              }}
                              className={`shrink-0 p-1 rounded transition-colors cursor-pointer ${
                                isLineSqMeter
                                  ? 'text-blue-600 bg-blue-50 hover:bg-blue-100'
                                  : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'
                              }`}
                              title={isLineSqMeter ? 'وحدة متر مربع (م²): طول×عرض×عدد مفعل (انقر للتحويل إلى كمية مباشرة)' : 'انقر للتحويل إلى وحدة متر مربع (م²) وفتح الطول والعرض والعدد'}
                            >
                              {isLineSqMeter ? <Ruler className="w-3.5 h-3.5" /> : <Package className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        )}
                      </td>

                      {/* صورة البند - Image Thumbnail */}
                      {posLayoutConfig.tableColumns.showImageThumbnail && (
                        <td className="p-0 border-l border-b border-slate-300 text-center bg-slate-50/50">
                          <div className="flex items-center justify-center h-full min-h-[36px] relative group/imgcell py-1 gap-1">
                            {line.imageThumbnail && (
                              <div className="flex items-center gap-1 px-1">
                                {/* Green Checkmark representing successful upload */}
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" title="تم تجهيز الصورة المصغرة داخل الفاتورة" />
                                
                                {/* Thumbnails Gallery */}
                                <div className="flex -space-x-1.5 rtl:space-x-reverse overflow-hidden">
                                  {parseThumbnails(line.imageThumbnail).slice(0, 3).map((imgStr, imgIdx) => (
                                    <div key={imgIdx} className="relative w-6 h-6 rounded-full overflow-hidden border border-white ring-1 ring-slate-200">
                                      <img src={imgStr} alt="" className="w-full h-full object-cover" />
                                    </div>
                                  ))}
                                  {parseThumbnails(line.imageThumbnail).length > 3 && (
                                    <div className="w-6 h-6 rounded-full bg-slate-200 text-slate-800 text-[8px] font-bold flex items-center justify-center border border-white ring-1 ring-slate-200">
                                      +{parseThumbnails(line.imageThumbnail).length - 3}
                                    </div>
                                  )}
                                </div>

                                {/* Delete Action */}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleUpdateLine(line.id, 'imageThumbnail', '');
                                  }}
                                  className="text-slate-400 hover:text-rose-600 p-0.5 rounded hover:bg-rose-50 cursor-pointer"
                                  title="حذف المصغرات فقط؛ لا حذف لمرفقات البند"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                              <label
                                className="w-8 h-8 rounded-md border border-dashed border-slate-300 hover:border-blue-500 hover:bg-blue-50 flex items-center justify-center cursor-pointer transition-all text-slate-400 hover:text-blue-600"
                                title="إضافة صورة مصغرة مستقلة عن مرفقات البند"
                              >
                                {preparingThumbnailIds[line.id] ? <span className="text-[10px] text-blue-700">...</span> : <Plus className="w-3.5 h-3.5" />}
                                <input
                                  type="file"
                                  accept="image/png,image/jpeg,image/webp"
                                  multiple
                                  disabled={Boolean(preparingThumbnailIds[line.id])}
                                  className="hidden"
                                  onChange={async (e) => {
                                    const input=e.currentTarget;
                                    const files = input.files;
                                    if (files && files.length > 0) {
                                      pendingGalleryUploadsRef.current++;
                                      setPreparingThumbnailIds(prev=>({...prev,[line.id]:true}));
                                      try{
                                        const thumbnails=await prepareInvoiceThumbnails(Array.from(files));
                                        if(thumbnails.length){
                                          setTableLines(prev=>prev.map(current=>current.id!==line.id?current:{
                                            ...current,
                                            imageThumbnail:JSON.stringify([...parseThumbnails(current.imageThumbnail),...thumbnails])
                                          }));
                                        }
                                      }catch(error){
                                        console.error('Invoice thumbnail preparation failed',error);
                                        alert('تعذّر تجهيز الصورة المصغرة. تأكد من نوع وصحة ملف الصورة.');
                                      }finally{
                                        pendingGalleryUploadsRef.current--;
                                        setPreparingThumbnailIds(prev=>{const next={...prev};delete next[line.id];return next;});
                                        input.value='';
                                      }
                                    }
                                  }}
                                />
                              </label>
                          </div>
                        </td>
                      )}

                      {/* 3. الملاحظات */}
                      {posLayoutConfig.tableColumns.showNotes && (
                        <td className="p-0 border-l border-b border-slate-300">
                          <input
                            id={`notes-input-${line.id}`}
                            type="text"
                            value={line.notes}
                            // onInput also receives synthetic native-input normalization
                            // and paste/IME updates. Do not allow a DOM-only note value
                            // to be erased by the next React render.
                            onInput={e => handleUpdateLine(line.id, 'notes', e.currentTarget.value)}
                            onChange={e => handleUpdateLine(line.id, 'notes', e.target.value)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                const lengthInput = document.getElementById(`length-input-${line.id}`) as HTMLInputElement | null;
                                const countInput = document.getElementById(`count-input-${line.id}`) as HTMLInputElement | null;
                                const qtyInput = (document.getElementById(`quantity-input-${line.id}`) || document.getElementById(`dim-quantity-input-${line.id}`)) as HTMLInputElement | null;
                                const priceInput = document.getElementById(`price-input-${line.id}`) as HTMLInputElement | null;
                                const target = (isLineSqMeter && lengthInput) ? lengthInput : (qtyInput || countInput || priceInput);
                                if (target) {
                                  target.focus();
                                  if (typeof target.select === 'function') target.select();
                                }
                              }
                            }}
                            placeholder="البيان أو ملاحظات البند..."
                            className="w-full px-2 py-1.5 bg-transparent border-0 rounded-none focus:outline-none text-xs text-slate-800"
                          />
                        </td>
                      )}

                      {/* 4 & 5. الطول والعرض */}
                      {posLayoutConfig.tableColumns.showDimensions && (
                        <>
                          <td className="p-0 border-l border-b border-slate-300 text-center">
                            {line.inventoryItemId === 'srv-delivery' || line.itemName === 'خدمة توصيل' || !isLineSqMeter ? (
                              <div
                                className="w-full h-8 flex items-center justify-center bg-slate-100/75 text-slate-400 font-mono text-xs select-none cursor-not-allowed"
                                title="مغلق: يتطلب وحدة متر مربع (م²)"
                              >
                                —
                              </div>
                            ) : (
                              <input
                                id={`length-input-${line.id}`}
                                type="number"
                                step="0.01"
                                min="0"
                                value={line.length}
                                onChange={e => handleUpdateLine(line.id, 'length', parseFloat(e.target.value) || 0)}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    const widthInput = document.getElementById(`width-input-${line.id}`) as HTMLInputElement | null;
                                    if (widthInput) {
                                      widthInput.focus();
                                      if (typeof widthInput.select === 'function') widthInput.select();
                                    }
                                  }
                                }}
                                className="w-full px-1 py-1.5 text-center bg-transparent border-0 rounded-none focus:outline-none font-mono text-xs font-bold text-slate-800"
                                placeholder="الطول"
                              />
                            )}
                          </td>
                          <td className="p-0 border-l border-b border-slate-300 text-center">
                            {line.inventoryItemId === 'srv-delivery' || line.itemName === 'خدمة توصيل' || !isLineSqMeter ? (
                              <div
                                className="w-full h-8 flex items-center justify-center bg-slate-100/75 text-slate-400 font-mono text-xs select-none cursor-not-allowed"
                                title="مغلق: يتطلب وحدة متر مربع (م²)"
                              >
                                —
                              </div>
                            ) : (
                              <input
                                id={`width-input-${line.id}`}
                                type="number"
                                step="0.01"
                                min="0"
                                value={line.width}
                                onChange={e => handleUpdateLine(line.id, 'width', parseFloat(e.target.value) || 0)}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    const countInput = document.getElementById(`count-input-${line.id}`) as HTMLInputElement | null;
                                    const priceInput = document.getElementById(`price-input-${line.id}`) as HTMLInputElement | null;
                                    const target = countInput || priceInput;
                                    if (target) {
                                      target.focus();
                                      if (typeof target.select === 'function') target.select();
                                    }
                                  }
                                }}
                                className="w-full px-1 py-1.5 text-center bg-transparent border-0 rounded-none focus:outline-none font-mono text-xs font-bold text-slate-800"
                                placeholder="العرض"
                              />
                            )}
                          </td>
                        </>
                      )}

                      {/* 6. العدد */}
                      {posLayoutConfig.tableColumns.showCount && (
                        <td className="p-0 border-l border-b border-slate-300 text-center">
                          {!isLineSqMeter ? (
                            <div
                              className="w-full h-8 flex items-center justify-center bg-slate-100/75 text-slate-400 font-mono text-xs select-none cursor-not-allowed"
                              title="مغلق: يتطلب وحدة متر مربع (م²)"
                            >
                              —
                            </div>
                          ) : (
                            <input
                              id={`count-input-${line.id}`}
                              type="number"
                              min="1"
                              step="1"
                              value={line.count || 1}
                              onChange={e => handleUpdateLine(line.id, 'count', parseInt(e.target.value, 10) || 1)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  const priceInput = document.getElementById(`price-input-${line.id}`) as HTMLInputElement | null;
                                  const target = priceInput;
                                  if (target) {
                                    target.focus();
                                    target.select?.();
                                  }
                                }
                              }}
                              className="w-full px-1 py-1.5 text-center bg-transparent border-0 rounded-none focus:outline-none font-mono text-xs font-bold text-slate-800"
                              placeholder="العدد"
                            />
                          )}
                        </td>
                      )}

                      {/* 7. الكمية */}
                      {posLayoutConfig.tableColumns.showQuantity && (
                        <td className="p-0 border-l border-b border-slate-300 text-center">
                          {isLineSqMeter && line.hasDimensions ? (
                            <div className="flex items-center justify-center">
                              <div
                                data-testid="pos-dimension-quantity-readonly"
                                aria-label="كمية محسوبة من الطول والعرض والعدد"
                                title="كمية محسوبة تلقائيًا من الطول × العرض × العدد — غير قابلة للتعديل مباشرة"
                                className="flex h-8 w-full cursor-not-allowed select-none items-center justify-center bg-slate-50/70 px-1 text-center font-mono text-xs font-black text-[#1f4a7c]"
                              >
                                {Number(line.quantity || 0).toLocaleString('en-US', {maximumFractionDigits: 3})}
                              </div>
                            </div>
                          ) : (
                            <input
                              id={`quantity-input-${line.id}`}
                              ref={isActive ? quantityInputRef : undefined}
                              type="number"
                              min="0.01"
                              step="any"
                              value={line.quantity}
                              onChange={e => {
                                handleUpdateLine(line.id, 'quantity', parseFloat(e.target.value) || 0);
                                resetInactivityTimer();
                              }}
                              onKeyDown={e => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  const priceInput = document.getElementById(`price-input-${line.id}`) as HTMLInputElement | null;
                                  if (priceInput && canUserEditPrices) {
                                    priceInput.focus();
                                    priceInput.select?.();
                                  } else if (barcodeInputRef.current) {
                                    barcodeInputRef.current.focus();
                                    barcodeInputRef.current.select();
                                  }
                                }
                              }}
                              className="w-full px-1 py-1.5 text-center bg-transparent border-0 rounded-none focus:outline-none font-mono text-xs font-bold text-slate-800"
                              placeholder="الكمية"
                            />
                          )}
                        </td>
                      )}

                      {/* 8. الوحدة */}
                      {posLayoutConfig.tableColumns.showUnit && (
                        <td className="p-0 border-l border-b border-slate-300 text-center">
                          <input
                            list="pos-units-datalist"
                            type="text"
                            value={line.unit || (isLineSqMeter ? 'م²' : 'حبة')}
                            onChange={e => handleUpdateLine(line.id, 'unit', e.target.value)}
                            className="w-full px-1 py-1.5 text-center bg-transparent border-0 rounded-none focus:outline-none text-xs text-slate-800 font-medium"
                            placeholder="الوحدة"
                            title="اختيار أو كتابة الوحدة المناسبة"
                          />
                        </td>
                      )}

                      {/* 9. السعر */}
                      {posLayoutConfig.tableColumns.showUnitPrice && (() => {
                        const matchedItem = inventory.find(i => 
                          (line.inventoryItemId && i.id === line.inventoryItemId) || 
                          (line.barcode && matchItemByBarcode(i, line.barcode)) || 
                          i.name === line.itemName
                        );
                        const priceInfo = (matchedItem && !isCashCustomer)
                          ? getItemPriceForCustomer(matchedItem, effectivePricingCustomerId, pricingTier as any)
                          : { isSpecialPrice: false, price: line.unitPrice, specialPriceLabel: undefined };
                        const isSpecialPrice = operation==='sale'&&!preserveInvoicePrices() && !isCashCustomer && Boolean(priceInfo.isSpecialPrice || pricingTier === 'special');
                        const specialTooltip = preserveInvoicePrices() ? 'سعر محفوظ في الفاتورة؛ لا يتغير بتعديل أسعار الأصناف أو العميل' : isCashCustomer ? "سعر الصنف" : (priceInfo.specialPriceLabel || (isSpecialPrice ? "سعر خاص معتمد لهذا العميل" : "سعر الصنف"));

                        return (
                          <td className={`p-0 border-l border-b border-slate-300 ${isSpecialPrice ? 'bg-amber-100/70 font-bold' : ''}`} title={specialTooltip}>
                            <div className="flex items-center gap-1 px-1">
                              {isSpecialPrice && (
                                <span className="text-[10px] text-amber-700 select-none shrink-0 font-bold" title={specialTooltip}>★</span>
                              )}
                              <input
                                id={`price-input-${line.id}`}
                                type="number"
                                step="0.01"
                                min="0"
                                readOnly={isReturnOperation||!canUserEditPrices}
                                disabled={isReturnOperation||!canUserEditPrices}
                                value={line.unitPrice}
                                onChange={e => {
                                  if (canUserEditPrices) {
                                    handleUpdateLine(line.id, 'unitPrice', parseFloat(e.target.value) || 0);
                                  }
                                }}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    if (barcodeInputRef.current) {
                                      barcodeInputRef.current.focus();
                                      barcodeInputRef.current.select();
                                    }
                                  }
                                }}
                                className={`w-full px-1.5 py-1.5 text-left border-0 rounded-none focus:outline-none font-mono text-xs font-bold transition-colors ${
                                  isSpecialPrice
                                    ? "bg-amber-100 text-amber-950 font-black"
                                    : !canUserEditPrices
                                    ? "bg-slate-100 text-slate-500 cursor-not-allowed"
                                    : line.inventoryItemId === 'srv-delivery' || line.itemName === 'خدمة توصيل'
                                    ? "bg-emerald-50 text-emerald-900 font-black text-sm"
                                    : "bg-transparent text-slate-800"
                                }`}
                                title={
                                  isSpecialPrice
                                    ? specialTooltip
                                    : !canUserEditPrices
                                    ? "تعديل السعر مقفل وغير مسموح به لصلاحية هذا المستخدم"
                                    : "سعر الوحدة"
                                }
                              />
                              {!canUserEditPrices && (
                                <Lock className="w-3 h-3 text-slate-400 shrink-0" title="تعديل السعر مقفل للمستخدم" />
                              )}
                            </div>
                          </td>
                        );
                      })()}

                      {/* 10. الخصم */}
                      {posLayoutConfig.tableColumns.showDiscount && (
                        <td className="p-0 border-l border-b border-slate-300">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={line.discount || 0}
                            onChange={e => handleUpdateLine(line.id, 'discount', parseFloat(e.target.value) || 0)}
                            className="w-full px-1.5 py-1.5 text-left bg-transparent border-0 rounded-none focus:outline-none font-mono text-xs font-medium text-rose-600"
                            placeholder="0.00"
                          />
                        </td>
                      )}

                      {/* 11. الضريبة */}
                      {posLayoutConfig.tableColumns.showTax && (
                        <td className="p-0 border-l border-b border-slate-300">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={line.tax || 0}
                            onChange={e => handleUpdateLine(line.id, 'tax', parseFloat(e.target.value) || 0)}
                            className="w-full px-1.5 py-1.5 text-left bg-transparent border-0 rounded-none focus:outline-none font-mono text-xs font-medium text-indigo-700"
                            placeholder="0.00"
                          />
                        </td>
                      )}

                      {/* 12. الإجمالي */}
                      <td className="px-2 py-1.5 text-left font-mono font-black text-sm text-[#1f4a7c] border-l border-b border-slate-300 bg-slate-50/70 select-none">
                        {(Number(line.total) || 0).toFixed(2)}
                      </td>

                      {/* 13. المرفقات */}
                      {posLayoutConfig.tableColumns.showAttachments && (
                        <td className="p-1 text-center border-l border-b border-slate-300">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveLineForAttachments(line);
                            }}
                            className={`px-1.5 py-0.5 rounded border text-xs font-bold flex items-center justify-center gap-1 mx-auto cursor-pointer transition-all ${
                              line.attachments && line.attachments.length > 0
                                ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700'
                                : 'bg-white hover:bg-blue-50 text-slate-700 hover:text-blue-700 border-slate-300 hover:border-blue-400'
                            }`}
                            title={`مرفقات البند (${line.attachments?.length || 0})`}
                          >
                            <Paperclip className="w-3.5 h-3.5 shrink-0" />
                            <span className="whitespace-nowrap">مرفق</span>
                            {line.attachments && line.attachments.length > 0 && (
                              <span className="text-[10px] font-mono font-black bg-white text-emerald-800 rounded-full px-1.5 py-0.2 leading-tight">
                                {line.attachments.length}
                              </span>
                            )}
                          </button>
                        </td>
                      )}

                      {/* 14. حذف */}
                      {posLayoutConfig.tableColumns.showDeleteButton && (
                        <td className="p-1 text-center border-b border-slate-300">
                          <button
                            type="button"
                            onClick={() => handleDeleteLine(line.id)}
                            className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded cursor-pointer transition-colors"
                            title="حذف هذا البند"
                          >
                            <X className="w-3.5 h-3.5 mx-auto" />
                          </button>
                        </td>
                      )}

                      {/* Filler cell matching header filler col */}
                      <td className="p-0 border-b border-slate-300 bg-white" />
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Excel-like Floating Vertical Guideline while dragging column boundary */}
            {activeResizingCol && resizingGuideX !== null && (
              <div
                className="fixed top-0 bottom-0 pointer-events-none z-[99999] border-r-2 border-dashed border-blue-600 shadow-[0_0_10px_rgba(37,99,235,0.7)]"
                style={{ left: `${resizingGuideX}px` }}
              >
                <div className="absolute top-4 -translate-x-1/2 bg-blue-700 text-white font-mono text-xs px-2 py-0.5 rounded shadow-lg whitespace-nowrap flex items-center gap-1 font-bold">
                  <span>عرض العمود:</span>
                  <span>{columnWidths[activeResizingCol]}px</span>
                </div>
              </div>
            )}

            {/* Datalist for Units based on all adopted program units */}
            <datalist id="pos-units-datalist">
              {programUnits.map(u => (
                <option key={u} value={u} />
              ))}
            </datalist>

            {/* Click to add new line row as shown in screenshot ("اضغط هنا لإضافة صنف جديد") */}
            <div
              onClick={handleAddNewRow}
              className="p-2.5 bg-slate-50 hover:bg-blue-50/70 border-b border-dashed border-slate-300 text-center text-slate-500 hover:text-blue-700 font-bold text-xs cursor-pointer transition-colors flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4 text-blue-600" />
              <span>اضغط هنا لإضافة صنف جديد إلى جدول الفاتورة</span>
            </div>
          </div>

          {/* Show a read-only gallery only while a line with thumbnail images is selected. */}
          {galleryLine && galleryImages.length > 0 && closedGalleryLineId !== galleryLine.id && (
            <PosLineThumbnailGallery
              key={galleryLine.id}
              itemName={galleryLine.itemName}
              images={galleryImages}
              onClose={() => setClosedGalleryLineId(galleryLine.id)}
            />
          )}

          {/* Table Summary Footer: عدد الأصناف - إجمالي القطع - الإجمالي - الخصم - الإضافي - الضريبة - المدفوع - المتبقي - سطر جديد */}
          {posLayoutConfig.showTableStatsFooter && (
            <div className="bg-[#b7cde3] p-0.5 border-t-2 border-slate-400 flex flex-wrap items-center justify-between gap-2 select-none shadow-xs">
              {/* Totals Breakdown Badges (عدد الأصناف | إجمالي القطع | الإجمالي | الخصم | الإضافي | الضريبة | المدفوع | المتبقي | سطر جديد) */}
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
                {/* 1. عدد الأصناف */}
                <div
                  className="bg-white text-slate-700 px-1.5 py-0.5 rounded-lg border border-slate-300 shadow-2xs flex items-center gap-1"
                  title="عدد الأصناف المسجلة في الفاتورة"
                >
                  <span className="text-[9px] text-slate-400 font-light font-sans font-bold">عدد الأصناف:</span>
                  <span className="font-bold text-xs text-blue-700">{activeItemsCount}</span>
                </div>

                {/* 2. إجمالي القطع */}
                <div
                  className="bg-white text-slate-700 px-1.5 py-0.5 rounded-lg border border-slate-300 shadow-2xs flex items-center gap-1"
                  title="إجمالي عدد القطع والكميات"
                >
                  <span className="text-[9px] text-slate-400 font-light font-sans font-bold">إجمالي القطع:</span>
                  <span className="font-bold text-xs text-emerald-700">{totalPiecesCount}</span>
                </div>

                {/* 3. الإجمالي */}
                <div
                  className="bg-[#122b49] text-white px-1.5 py-0.5 rounded-lg border border-blue-900/60 shadow-2xs flex items-center gap-1.5"
                  title="مجموع بنود الفاتورة قبل الخصم والإضافات"
                >
                  <span className="text-[10px] text-blue-200 font-sans font-bold">الإجمالي:</span>
                  <span className="font-black text-xs sm:text-sm text-white">{(Number(calculatedSubtotal) || 0).toFixed(2)}</span>
                  <span className="text-[10px] text-blue-200 font-sans">{activeCurrency.symbol}</span>
                  {selectedCurrencyCode !== 'ILS' && (
                    <span className="text-[9px] text-amber-300 font-sans border-r border-blue-700 pr-1">
                      ≈ {((Number(calculatedSubtotal) || 0) * invoiceRate).toFixed(2)} ₪
                    </span>
                  )}
                </div>

                {/* 4. الخصم */}
                <div
                  className="bg-white text-rose-700 px-1.5 py-0.5 rounded-lg border border-rose-300 shadow-2xs flex items-center gap-1"
                  title="إجمالي الخصم الممنوح"
                >
                  <span className="text-[10px] text-rose-500 font-sans font-bold">الخصم:</span>
                  <span className="font-bold text-xs">{(Number(calculatedDiscountTotal) || 0).toFixed(2)}</span>
                </div>

                {/* 5. الإضافي */}
                <div
                  className="bg-white text-amber-800 px-1.5 py-0.5 rounded-lg border border-amber-300 shadow-2xs flex items-center gap-1"
                  title="المصاريف أو الرسوم الإضافية"
                >
                  <span className="text-[10px] text-amber-600 font-sans font-bold">الإضافي:</span>
                  <span className="font-bold text-xs">{(Number(additionalCharges) || 0).toFixed(2)}</span>
                </div>

                {/* 6. الضريبة */}
                <div
                  className="bg-white text-blue-800 px-1.5 py-0.5 rounded-lg border border-blue-300 shadow-2xs flex items-center gap-1"
                  title="مبلغ ضريبة القيمة المضافة"
                >
                  <span className="text-[10px] text-blue-500 font-sans font-bold">الضريبة:</span>
                  <span className="font-bold text-xs">{(Number(calculatedTaxAmount) || 0).toFixed(2)}</span>
                </div>

                {/* 7. المدفوع */}
                <div
                  className="bg-white text-emerald-800 px-1.5 py-0.5 rounded-lg border border-emerald-400 shadow-2xs flex items-center gap-1.5"
                  title="المبلغ المدفوع فعلياً نقداً وبنكياً"
                >
                  <span className="text-[10px] text-emerald-600 font-sans font-bold">المدفوع:</span>
                  <span className="font-black text-xs text-emerald-700">{(Number(parsedPaidAmount) || 0).toFixed(2)} {activeCurrency.symbol}</span>
                </div>

                {/* 8. المتبقي (بارز جداً لسرعة التحصيل) */}
                <div
                  className={`px-2 py-0.5 rounded-lg border shadow-xs flex items-center gap-1.5 transition-all ${
                    calculatedRemaining > 0
                      ? 'bg-rose-600 text-white border-rose-700 ring-2 ring-rose-400/50'
                      : 'bg-emerald-600 text-white border-emerald-700'
                  }`}
                  title="المبلغ المتبقي المطلوب سداده أو تسجليه ذمم آجل"
                >
                  <span className="text-[10px] text-rose-100 font-sans font-bold">المتبقي:</span>
                  <span className="font-black text-xs sm:text-sm tracking-wider">{(Number(calculatedRemaining) || 0).toFixed(2)}</span>
                  <span className="text-[10px] text-white font-sans">{activeCurrency.symbol}</span>
                  {selectedCurrencyCode !== 'ILS' && (
                    <span className="text-[9px] text-amber-200 font-sans border-r border-rose-400/50 pr-1">
                      ≈ {Math.max(0,calculatedTotalBase-parsedPaidBase).toFixed(2)} ₪
                    </span>
                  )}
                </div>

                {/* 9. حالة الدفع (تم رفعها للسطر الأعلى بجانب المتبقي) */}
                <div
                  className="bg-white/95 text-slate-800 px-1.5 py-0.5 rounded-lg border border-slate-300 shadow-2xs flex items-center gap-1.5 shrink-0"
                  title="حالة دفع الفاتورة الحالية"
                >
                  <span className="text-[10px] text-slate-600 font-sans font-bold">حالة الدفع:</span>
                  <div className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border flex items-center gap-1 ${currentPaymentStatusMeta.badgeBg} ${currentPaymentStatusMeta.badgeText} ${currentPaymentStatusMeta.badgeBorder}`}>
                    <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
                    <span>{currentPaymentStatusMeta.label}</span>
                  </div>
                </div>
              </div>

              {/* Right: Reset Columns & Customization Buttons */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleResetAllColumns}
                  className="bg-white/90 hover:bg-white text-slate-700 hover:text-blue-800 px-1.5 py-0.5 rounded border border-slate-300 shadow-2xs flex items-center gap-1 cursor-pointer text-[10px] font-sans font-bold transition-colors"
                  title="إعادة ضبط عرض كافة أعمدة الجدول إلى الوضع الافتراضي"
                >
                  <RotateCcw className="w-2.5 h-2.5 text-blue-600" />
                  <span>ضبط عرض الأعمدة</span>
                </button>

                {isLiveCustomizing && (
                  <button
                    type="button"
                    onClick={() => handleToggleLayoutSection('showTableStatsFooter')}
                    className="text-[10px] bg-rose-500 hover:bg-rose-600 text-white px-1.5 py-0.5 rounded-md cursor-pointer font-sans font-bold"
                    title="إخفاء شريط إحصائيات الجدول"
                  >
                    ✕ إخفاء الشريط
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>


      {/* ========================================================= */}
      {/* 4. BOTTOM PAYMENT, TREASURY & TOTALS CONSOLE */}
      {/* (شريط الحسابات، الصندوق، ألية وعملة الدفع، والإجمالي) */}
      {/* ========================================================= */}
      <div className="bg-[#193a61] text-white p-1 border-t-2 border-[#143254] shadow-lg flex flex-col gap-1">
        {/* 4A. Integrated Payment, Treasury & Currency Console (عملة الفاتورة وسعر الصرف، الدفع النقدي، الدفع البنكي، الصناديق، سطر الملاحظات) */}
        {posLayoutConfig.showPaymentConsole && (
          <PosBottomPaymentConsole
            currencies={currencies}
            lockedReference={isReturnOperation}
            paymentDirection={operation==='purchase'||operation==='saleReturn'?'payment':'receipt'}
            overallDiscount={overallDiscount}
            onChangeOverallDiscount={setOverallDiscount}
            discountType={discountType}
            onChangeDiscountType={setDiscountType}
            invoiceCurrencyCode={selectedCurrencyCode}
            onSelectInvoiceCurrency={code => {
              setSelectedCurrencyCode(code);
              const found = currencies.find(c => c.code === code);
              if (found) {
                handleExchangeRateChange(code === 'ILS' ? 1.0 : (found.rateAgainstBase || 1.0));
              }
            }}
            invoiceExchangeRate={customExchangeRate}
            onChangeInvoiceExchangeRate={handleExchangeRateChange}
            activeInvoiceCurrency={activeCurrency}
            cashAmount={cashAmountInput}
            onChangeCashAmount={v=>{releaseExcelAutoPayment();setCashAmountInput(v);}}
            cashCurrencyCode={cashCurrencyCode}
            onChangeCashCurrency={setCashCurrencyCode}
            cashExchangeRate={cashExchangeRate}
            onChangeCashExchangeRate={setCashExchangeRate}
            cashTreasuryCode={cashTreasuryCode}
            onChangeCashTreasury={setCashTreasuryCode}
            bankAmount={bankAmountInput}
            onChangeBankAmount={v=>{releaseExcelAutoPayment();setBankAmountInput(v);}}
            bankCurrencyCode={bankCurrencyCode}
            onChangeBankCurrency={setBankCurrencyCode}
            bankExchangeRate={bankExchangeRate}
            onChangeBankExchangeRate={setBankExchangeRate}
            bankTreasuryCode={bankTreasuryCode}
            onChangeBankTreasury={code=>{
              setBankTreasuryCode(code);
              if(code&&excelCashierOrigin?.matchedTreasuryStatus==='review'){
                setExcelCashierOrigin(o=>o?{...o,matchedTreasuryStatus:'matched',autoPaymentLeg:'bank'}:o);
                setPaymentMethod('bank_transfer');
              }
            }}
            treasuries={treasuries}
            paymentNotes={paymentNotes}
            onChangePaymentNotes={setPaymentNotes}
            invoiceNotes={invoiceNotes}
            onChangeInvoiceNotes={setInvoiceNotes}
            calculatedTotalAmount={calculatedTotalAmount}
            onQuickFullCash={handleQuickFullCash}
            onQuickFullBank={handleQuickFullBank}
            onQuickCredit={handleQuickCredit}
            baseCurrencySymbol="₪"
            isEditMode={isLiveCustomizing}
            onToggleVisibility={() => handleToggleLayoutSection('showPaymentConsole')}
          />
        )}

        {/* 4B. Action Buttons - Full width across bottom row (إعطاء اتساع كامل للشاشة وإخفاء زر تخصيص الأسفل) */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-[#1f4a7c] w-full">
          {/* Big Colorful Action Buttons (Customizable) */}
          <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 w-full">
            {isLiveCustomizing && (
              <button
                type="button"
                onClick={() => setIsButtonCustomizerOpen(true)}
                className="px-1.5 py-0.5.5 bg-amber-400 hover:bg-amber-500 text-amber-950 font-bold rounded-xl text-xs border border-dashed border-amber-600 flex items-center gap-1 cursor-pointer shadow-xs ml-auto"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ زر أسفل الشاشة</span>
              </button>
            )}
            {posButtons
              .filter(b => b.location === 'bottom_bar' && b.isVisible)
              .sort((a, b) => a.order - b.order)
              .map((btn, idx, arr) => (
                <PosCustomButtonRenderer
                  key={btn.id}
                  button={btn}
                  isEditMode={isLiveCustomizing}
                  onExecuteAction={handleExecuteButtonAction}
                  onMoveRight={() => handleMoveButtonInLive(btn.id, 'right')}
                  onMoveLeft={() => handleMoveButtonInLive(btn.id, 'left')}
                  onEdit={() => setIsButtonCustomizerOpen(true)}
                  onDelete={() => handleDeleteButtonInLive(btn.id)}
                  canMoveRight={idx > 0}
                  canMoveLeft={idx < arr.length - 1}
                />
              ))}
          </div>
        </div>
      </div>
      </div>

      {/* ========================================================= */}
      {/* 5. MODALS & SUB-POPOVERS (مترابطة مع كل أزرار الشاشة) */}
      {/* ========================================================= */}

      {/* Header Sub-tools Modals */}
      {activeHeaderSubModal === 'currency' && (
        <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl p-5 max-w-md w-full text-slate-800 space-y-4">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <Coins className="w-5 h-5 text-emerald-600" />
              <span>تعديل عملة الفاتورة وسعر الصرف</span>
            </h3>

            <div className="space-y-3">
              <div>
                <label className="block text-slate-600 mb-1 text-[11px] font-semibold">
                  اختيار عملة الفاتورة:
                </label>
                <select
                  value={selectedCurrencyCode}
                  onChange={e => {
                    const code = e.target.value;
                    setSelectedCurrencyCode(code);
                    const found = currencies.find(c => c.code === code);
                    if (found) {
                      handleExchangeRateChange(found.rateAgainstBase || 1.0);
                    }
                  }}
                  className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold bg-white text-slate-800 cursor-pointer"
                >
                  {currencies.map(curr => (
                    <option key={curr.code} value={curr.code}>
                      {curr.symbol} {curr.name} ({curr.code}) {curr.isBase ? '- العملة الأساسية' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-600 mb-1 text-[11px] font-semibold">
                  سعر الصرف المباشر (1 {activeCurrency.symbol} مقابل الشيكل ₪):
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="0.001"
                    min="0.001"
                    disabled={selectedCurrencyCode === 'ILS'}
                    value={selectedCurrencyCode === 'ILS' ? 1.0 : customExchangeRate}
                    onChange={e => handleExchangeRateChange(parseFloat(e.target.value) || 1.0)}
                    className={`flex-1 border rounded-xl px-3 py-2 text-xs font-mono font-bold ${
                      selectedCurrencyCode === 'ILS'
                        ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
                        : 'bg-white border-amber-400 text-slate-900 focus:ring-2 focus:ring-amber-300'
                    }`}
                  />
                  <span className="text-sm font-bold text-slate-700">₪ شيكل</span>
                </div>
                <p className="text-[10px] text-slate-400 mt-1">
                  {selectedCurrencyCode === 'ILS'
                    ? 'الشيكل الفلسطيني هو العملة الأساسية لكافة العمليات المحاسبية وسعر صرفه دائماً 1.0.'
                    : `سعر صرف ${activeCurrency.name} حر وقابل للتعديل المباشر على مستوى الفاتورة.`}
                </p>
              </div>

              {/* أزرار أسعار صرف شائعة سريعة */}
              {selectedCurrencyCode !== 'ILS' && (
                <div>
                  <span className="block text-[10px] text-slate-400 font-light mb-1 font-semibold">أسعار صرف مقترحة سريعة:</span>
                  <div className="flex gap-2 flex-wrap">
                    {(selectedCurrencyCode === 'USD' ? [3.65, 3.68, 3.70, 3.72, 3.75] :
                      selectedCurrencyCode === 'JOD' ? [5.15, 5.18, 5.20, 5.22, 5.25] :
                      selectedCurrencyCode === 'EUR' ? [3.95, 4.00, 4.05, 4.10] : [activeCurrency?.rateAgainstBase || 1]).map(r => (
                      <button
                        key={r ?? '1'}
                        type="button"
                        onClick={() => handleExchangeRateChange(r || 1)}
                        className={`px-1.5 py-0.5 text-xs font-mono font-bold rounded-lg border cursor-pointer transition-colors ${
                          customExchangeRate === r ? 'bg-amber-100 border-amber-500 text-amber-900' : 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-700'
                        }`}
                      >
                        {(Number(r) || 1).toFixed(2)} ₪
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* ملخص التحويل المباشر */}
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">إجمالي الفاتورة الأساسي بالشيكل:</span>
                  <span className="font-bold font-mono text-slate-900">{calculatedTotalBase.toFixed(2)} ₪</span>
                </div>
                {selectedCurrencyCode !== 'ILS' && (
                  <div className="flex justify-between text-emerald-700 font-bold">
                    <span>ما يعادل بالعملة المختارة ({activeCurrency.name}):</span>
                    <span className="font-mono">
                      {calculatedTotalAmount.toFixed(2)} {activeCurrency.symbol}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => setActiveHeaderSubModal(null)}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl cursor-pointer shadow-xs text-xs"
              >
                تأكيد واعتماد
              </button>
            </div>
          </div>
        </div>
      )}

      {activeHeaderSubModal === 'representative' && (
        <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl p-5 max-w-sm w-full text-slate-800 space-y-4">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600" />
              <span>اختيار مندوب المبيعات</span>
            </h3>
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {employees.length > 0 && (
                <>
                  <div className="text-[11px] font-bold text-slate-500 mb-1">الموظفون وكادر العمل:</div>
                  {employees.map(emp => (
                    <div
                      key={emp.id}
                      onClick={() => {
                        setRepresentative(emp.name);
                        setActiveHeaderSubModal(null);
                      }}
                      className={`p-2 rounded-xl border cursor-pointer font-semibold text-xs transition-colors flex items-center justify-between ${
                        representative === emp.name ? 'bg-blue-50 border-blue-500 text-blue-800' : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span>{emp.name}</span>
                      <span className="text-[10px] text-slate-500 font-mono">[{emp.code || emp.id.slice(-4)}]</span>
                    </div>
                  ))}
                  <div className="text-[11px] font-bold text-slate-500 mt-2 mb-1">الأدوار الافتراضية:</div>
                </>
              )}
              {['مندوب المبيعات الرئيسي', 'كاشير الصالة', 'مندوب التوصيل', 'مسؤول التعاقدات الخارجية'].map(rep => (
                <div
                  key={rep}
                  onClick={() => {
                    setRepresentative(rep);
                    setActiveHeaderSubModal(null);
                  }}
                  className={`p-2 rounded-xl border cursor-pointer font-semibold text-xs transition-colors ${
                    representative === rep ? 'bg-blue-50 border-blue-500 text-blue-800' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {rep}
                </div>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                onClick={() => setActiveHeaderSubModal(null)}
                className="px-4 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {activeHeaderSubModal === 'tax' && (
        <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl p-5 max-w-sm w-full text-slate-800 space-y-4">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <Percent className="w-4 h-4 text-indigo-600" />
              <span>إعدادات ضريبة القيمة المضافة (VAT)</span>
            </h3>
            <div className="space-y-3">
              <label className="flex items-center gap-2 font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={taxEnabled}
                  onChange={e => setTaxEnabled(e.target.checked)}
                  className="rounded text-indigo-600 w-4 h-4 cursor-pointer"
                />
                <span>تطبيق الضريبة على هذه الفاتورة</span>
              </label>

              {taxEnabled && (
                <div>
                  <label className="block text-slate-600 mb-1 text-[11px] font-semibold">نسبة الضريبة (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={taxRate}
                    onChange={e => setTaxRate(parseFloat(e.target.value) || 0)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-1.5 text-xs font-mono font-bold"
                  />
                </div>
              )}
            </div>
            <div className="flex justify-end">
              <button
                onClick={() => setActiveHeaderSubModal(null)}
                className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl cursor-pointer"
              >
                حفظ
              </button>
            </div>
          </div>
        </div>
      )}

      {activeHeaderSubModal === 'additional' && (
        <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl p-5 max-w-sm w-full text-slate-800 space-y-4">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <DollarSign className="w-4 h-4 text-amber-600" />
              <span>المبالغ والمصاريف الإضافية</span>
            </h3>
            <div>
              <label className="block text-slate-600 mb-1 text-[11px] font-semibold">
                قيمة المصاريف الإضافية (توصيل، تركيب، تغليف):
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={additionalCharges}
                onChange={e => setAdditionalCharges(parseFloat(e.target.value) || 0)}
                className="w-full border border-slate-300 rounded-xl px-3 py-1.5 text-xs font-mono font-bold"
              />
            </div>
            <div className="flex justify-end">
              <button
                onClick={() => setActiveHeaderSubModal(null)}
                className="px-4 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl cursor-pointer"
              >
                حفظ
              </button>
            </div>
          </div>
        </div>
      )}

      {activeHeaderSubModal === 'discount' && (
        <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl p-5 max-w-sm w-full text-slate-800 space-y-4">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <Tag className="w-4 h-4 text-rose-600" />
              <span>تطبيق خصم عام على الفاتورة</span>
            </h3>
            <div className="space-y-3">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setDiscountType('amount')}
                  className={`flex-1 py-1.5 rounded-xl font-bold text-xs cursor-pointer ${
                    discountType === 'amount' ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  خصم بمبلغ ثابت
                </button>
                <button
                  type="button"
                  onClick={() => setDiscountType('percent')}
                  className={`flex-1 py-1.5 rounded-xl font-bold text-xs cursor-pointer ${
                    discountType === 'percent' ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  خصم بنسبة مئوية (%)
                </button>
              </div>

              <div>
                <label className="block text-slate-600 mb-1 text-[11px] font-semibold">
                  قيمة الخصم ({discountType === 'percent' ? '%' : settings.currency}):
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={overallDiscount}
                  onChange={e => setOverallDiscount(parseFloat(e.target.value) || 0)}
                  className="w-full border border-slate-300 rounded-xl px-3 py-1.5 text-xs font-mono font-bold"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                onClick={() => setActiveHeaderSubModal(null)}
                className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl cursor-pointer"
              >
                تطبيق الخصم
              </button>
            </div>
          </div>
        </div>
      )}

      {activeHeaderSubModal === 'shipping' && (
        <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl p-5 max-w-sm w-full text-slate-800 space-y-4">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <Truck className="w-4 h-4 text-blue-600" />
              <span>بيانات الشحن والتوصيل</span>
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-slate-600 mb-1 text-[11px] font-semibold">شركة / مندوب الشحن:</label>
                <input
                  type="text"
                  value={shippingDetails.carrier}
                  onChange={e => setShippingDetails(prev => ({ ...prev, carrier: e.target.value }))}
                  className="w-full border border-slate-300 rounded-xl px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1 text-[11px] font-semibold">عنوان التوصيل:</label>
                <input
                  type="text"
                  value={shippingDetails.address}
                  onChange={e => setShippingDetails(prev => ({ ...prev, address: e.target.value }))}
                  className="w-full border border-slate-300 rounded-xl px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1 text-[11px] font-semibold">رقم التتبع / البوليصة:</label>
                <input
                  type="text"
                  value={shippingDetails.tracking}
                  onChange={e => setShippingDetails(prev => ({ ...prev, tracking: e.target.value }))}
                  className="w-full border border-slate-300 rounded-xl px-3 py-1.5 text-xs font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                onClick={() => setActiveHeaderSubModal(null)}
                className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl cursor-pointer"
              >
                حفظ
              </button>
            </div>
          </div>
        </div>
      )}

      {activeHeaderSubModal === 'notes' && (
        <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl p-5 max-w-sm w-full text-slate-800 space-y-4">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <FileText className="w-4 h-4 text-blue-600" />
              <span>ملاحظات الفاتورة</span>
            </h3>
            <textarea
              rows={4}
              value={invoiceNotes}
              onChange={e => setInvoiceNotes(e.target.value)}
              placeholder="اكتب أي شروط أو ملاحظات خاصة بالفاتورة..."
              className="w-full border border-slate-300 rounded-xl p-3 text-xs bg-slate-50"
            />
            <div className="flex justify-end">
              <button
                onClick={() => setActiveHeaderSubModal(null)}
                className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl cursor-pointer"
              >
                حفظ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Action Panels Modals */}
      <CalculatorModal
        isOpen={isCalculatorOpen}
        onClose={() => setIsCalculatorOpen(false)}
        onApplyResult={val => {
          if (activeRowId) {
            handleUpdateLine(activeRowId, 'unitPrice', val);
          }
        }}
      />

      <QuickAddItemModal
        isOpen={isQuickAddOpen}
        initialName={quickAddInitialName}
        onClose={() => setIsQuickAddOpen(false)}
        onItemCreatedAndAdd={item => {
          if (quickAddTargetLineId && tableLines.some(l => l.id === quickAddTargetLineId)) {
            handleSelectItemForLine(quickAddTargetLineId, item);
          } else {
            handleAddItemToTable(item);
          }
          setQuickAddTargetLineId(null);
        }}
      />

      <PriceEditModal
        isOpen={isPriceEditOpen}
        onClose={() => setIsPriceEditOpen(false)}
        onPriceUpdated={(itemId, newPrice) => {
          if (preserveInvoicePrices()) return;
          setTableLines(prev =>
            prev.map(line => {
              if (line.inventoryItemId === itemId) {
                return {
                  ...line,
                  unitPrice: newPrice,
                  total: calculateLineTotal(line.length, line.width, line.quantity, newPrice)
                };
              }
              return line;
            })
          );
        }}
      />

      <CustomerLedgerModal
        isOpen={isCustomerLedgerOpen}
        onClose={() => setIsCustomerLedgerOpen(false)}
        currentCustomer={currentCustomer}
      />

      <RequisitionModal
        isOpen={isRequisitionOpen}
        onClose={() => setIsRequisitionOpen(false)}
      />

      <FavoriteItemsDrawer
        isOpen={isFavoritesOpen}
        onClose={() => setIsFavoritesOpen(false)}
        onSelectItem={item => handleAddItemToTable(item)}
      />

      <InvoicesReviewModal
        isOpen={isInvoicesReviewOpen}
        onClose={() => setIsInvoicesReviewOpen(false)}
        onLoadInvoiceToScreen={inv => requestVerifiedSalesInvoiceOpen(inv)}
      />

      <HeldInvoicesModal
        isOpen={isHeldInvoicesOpen}
        onClose={() => setIsHeldInvoicesOpen(false)}
        heldInvoices={heldInvoices}
        busy={heldBusy||heldLoading}
        onResumeInvoice={held => handleResumeHeldInvoice(held)}
        onDeleteHeldInvoice={id => handleDeleteHeldInvoice(id)}
      />

      <DraftInvoicesQueueModal
        isOpen={isDraftQueueOpen}
        onClose={() => setIsDraftQueueOpen(false)}
        onOpenInPos={draft => handleLoadDraftToPos(draft)}
      />

      <ItemSearchModal
        isOpen={isItemSearchOpen}
        onClose={() => setIsItemSearchOpen(false)}
        onSelectItem={item => handleAddItemToTable(item)}
      />

      <BarcodeScannerModal
        isOpen={isCameraScannerOpen}
        onClose={() => setIsCameraScannerOpen(false)}
        inventory={inventory}
        onScanItem={item => {
          handleAddItemToTable(item);
        }}
        onScanBarcode={barcode => {
          // Camera-not-found errors remain in the camera UI; never open a
          // blocking alert that steals webcam focus or barcode scanner input.
          handleBarcodeScanned(barcode, 'camera');
        }}
      />

      {/* POS Buttons & Interface Layout Customizer Modal */}
      <PosButtonCustomizerModal
        isOpen={isButtonCustomizerOpen}
        onClose={() => setIsButtonCustomizerOpen(false)}
        buttons={posButtons}
        onSaveButtons={handleSavePosButtons}
        onToggleLiveEdit={() => setIsLiveCustomizing(prev => !prev)}
        isLiveEditActive={isLiveCustomizing}
        inventory={inventory}
        onResetToAdminDefaults={handleResetToAdminDefaults}
      />

      {/* POS Full Layout Designer Drawer */}
      <PosLayoutDesignerDrawer
        isOpen={isLayoutDesignerOpen}
        onClose={() => setIsLayoutDesignerOpen(false)}
        config={posLayoutConfig}
        layoutConfig={posLayoutConfig}
        onSaveConfig={handleSavePosLayoutConfig}
        onUpdateLayoutConfig={handleSavePosLayoutConfig}
        onOpenButtonCustomizer={() => {
          setIsLayoutDesignerOpen(false);
          setIsButtonCustomizerOpen(true);
        }}
        isLiveEditActive={isLiveCustomizing}
        isLiveCustomizing={isLiveCustomizing}
        onToggleLiveEdit={() => setIsLiveCustomizing(prev => !prev)}
        onToggleLiveCustomizing={() => setIsLiveCustomizing(prev => !prev)}
        onResetColumnWidths={handleResetAllColumns}
        userName={currentUser?.fullName || currentUser?.username}
        isAdmin={isCurrentUserAdmin}
        onApplyAsSystemDefault={handleApplyAsSystemDefault}
        onResetToAdminDefaults={handleResetToAdminDefaults}
      />

      {/* Customer Special Prices Modal */}
      <CustomerSpecialPricesModal
        party={effectivePricingCustomerObj}
        isOpen={isSpecialPricesModalOpen}
        onClose={() => setIsSpecialPricesModalOpen(false)}
        onSavePrices={(prices) => {
          if (effectivePricingCustomerObj) {
            setTableLines(prev => applyCustomerPricingToLines({ ...effectivePricingCustomerObj, specialPrices: prices }, prev));
          }
        }}
      />

      {/* Quick Add / Edit Party Modal (شاشة إضافة أو تعديل عميل / مورد / موظف) */}
      <QuickAddPartyModal
        isOpen={Boolean(partyDialog)}
        initialType={partyDialog?.initialType || 'customer'}
        lockType
        initialName={partyDialog?.initialName}
        initialPhone={partyDialog?.initialPhone}
        isSubCustomer={partyDialog?.isSubCustomer}
        parentPartyId={partyDialog?.parentPartyId}
        partyToEdit={partyDialog?.partyToEdit || null}
        onClose={() => setPartyDialog(null)}
        onSuccess={party => {
          if (!partyDialog) return;
          if (partyDialog.isSubCustomer) {
            if (partyDialog.parentPartyId !== selectedCustomerId) return;
            setSubCustomerId(party.id);
            setSubCustomerName(party.name);
            setSubCustomerPhone(party.phone || '');
            setCustomCustomerText(party.name);
            return;
          }
          setPosTargetType(partyDialog.initialType);
          setSelectedCustomerId(party.id);
          setCustomerName(party.name);
          setCustomerCode(party.code);
          if (!partyDialog.partyToEdit) {
            setSubCustomerId('');
            setSubCustomerName('');
            setSubCustomerPhone('');
            setCustomCustomerText('');
          }
          if (partyDialog.initialType === 'customer') {
            const selectedParty = parties.find(p => p.id === party.id);
            setTableLines(prev => applyCustomerPricingToLines(
              selectedParty ? {...selectedParty, name: party.name} :
                ({id: party.id, name: party.name, code: party.code, type: 'customer'} as Party), prev
            ));
          }
        }}
      />

      {/* Item Line Attachments Modal */}
      {activeLineForAttachments && (
        <LineAttachmentsModal
          isOpen={Boolean(activeLineForAttachments)}
          onClose={() => setActiveLineForAttachments(null)}
          itemName={activeLineForAttachments.itemName || 'بند الفاتورة'}
          attachments={activeLineForAttachments.attachments || []}
          onSaveAttachments={(newAttachments) => {
            handleUpdateLine(activeLineForAttachments.id, 'attachments', newAttachments);
            setActiveLineForAttachments(null);
          }}
        />
      )}

      {/* Delete Audit Log Modal */}
      <InvoiceAuditLogModal
        isOpen={isAuditLogModalOpen}
        onClose={() => setIsAuditLogModalOpen(false)}
        initialInvoiceId="29"
      />

      {/* Deleted Invoices Modal (Recycle Bin / Restore & Edit) */}
      <DeletedInvoicesModal
        isOpen={isDeletedInvoicesOpen}
        onClose={() => setIsDeletedInvoicesOpen(false)}
        onLoadInvoiceToScreen={inv => loadInvoiceToScreen(inv)}
      />
    
    </div>
  </div></div>
  );
};
