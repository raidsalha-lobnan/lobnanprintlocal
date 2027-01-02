import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  FileSpreadsheet,
  CloudDownload,
  Upload,
  ClipboardPaste,
  CheckCircle2,
  Trash2,
  Edit3,
  Sparkles,
  AlertCircle,
  X,
  Plus,
  RefreshCw,
  ArrowRight,
  ArrowLeft,
  ExternalLink,
  Layers,
  Search,
  User,
  Calendar,
  CreditCard,
  Banknote,
  Coins,
  Percent,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  Check,
  Building2,
  Tag,
  Table,
  Paperclip,
  Maximize2,
  Minimize2,
  Landmark,
  Save,
  Printer,
  DollarSign,
  Lock,
  Ruler,
  Truck,
  CalendarCheck
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import {
  convertDailyEntryRowsToDrafts,
  calculateDailyEntryTotals,
  markDailyEntryRowsApprovedInStorage
} from '../services/dailyEntryService';
import {
  PaymentMethod,
  Party,
  InventoryItem,
  Currency,
  TreasuryAccount,
  LineAttachment,
  Invoice
} from '../types';
import {
  SheetInvoiceRow,
  MultiItemDraftInvoice,
  DraftInvoiceItem,
  DEFAULT_ONEDRIVE_SHEET_URL,
  parseExcelBuffer,
  parseClipboardText,
  convertSingleRowsToMultiDrafts,
  refreshExcelDraftQueueMatches,
  priceExcelDraftFromCatalog,
  syncExcelAutoPayment,
  isCatalogPricedDraftItem,
  normalizeArabicText,
  parseAnyDate
} from '../services/liveSheetService';
import { isSquareMeterUnit } from '../utils/unitsOfMeasure';
import { normalizeWorkName,rankWorkNameCandidates,confidentlyMatched,singleRelevantNameMatch,resolveRegisteredNameInput } from '../services/smartExcelDraftParser';
import {prepareExcelDraftPosDimensions,checkExcelDraftLinePosting} from '../services/excelDraftPostingSafety';
import { LineAttachmentsModal } from './pos/LineAttachmentsModal';
import { PosCustomerSearchInput } from './pos/PosCustomerSearchInput';
import { PosBottomPaymentConsole } from './pos/PosBottomPaymentConsole';
import {OneDrivePersonalImportPanel} from './OneDrivePersonalImportPanel';
import {ExcelClipboardGrid,type ExcelGridReviewMode} from './ExcelClipboardGrid';
import {OneDriveLocalImportPanel} from './OneDriveLocalImportPanel';
import {createExcelDraftRepository} from '../services/excelDraftRepository';
import {readExcelPreference,writeExcelPreference,EXCEL_QUOTA_WARNING}
  from '../services/excelStoragePreferences';
import {requiresOneDriveSignIn} from '../services/oneDriveLinkFallback';
import {parseExcelRowSelection,selectExcelDraftRows} from '../services/excelRowSelection';
import {mergeOneDriveDraftRows,cleanOneDriveRegistry,recordCreatedOneDriveInvoice,ONEDRIVE_REGISTRY_KEY}
  from '../services/oneDriveDraftImport';
import { CustomerSpecialPricesModal } from './pos/CustomerSpecialPricesModal';
import { posSound } from '../utils/audio';
import {secureLoginEnabled} from '../services/secureAuth';
import {requestCashier} from '../utils/cashierNavigation';
import {planExcelDraftMeasurements,confirmExcelDraftAreaMeasurements,refreshExcelDraftAreaPreviews,getExcelDraftActionableReview} from '../services/excelDraftMeasurementPlanner';
import {resolveExcelDraftCashierPrice} from '../services/excelDraftPricing';

const STORAGE_KEY_MULTI_DRAFTS = 'accounting_pending_multi_draft_invoices_v5';
const STORAGE_KEY_URL = 'accounting_live_sheet_url';
const STORAGE_KEY_ROW_SELECTION = 'accounting_live_sheet_selected_rows_v1';

// Palette of 6 Distinct Color Themes for Draft Invoice Cards & Borders
const DRAFT_THEMES = [
  {
    cardBorder: 'border-2 border-indigo-500 border-r-8 border-r-indigo-600 shadow-md bg-indigo-50/10',
    headerBg: 'bg-gradient-to-r from-[#182352] via-[#22316e] to-[#283878] text-white border border-indigo-900',
    badgeBg: 'bg-indigo-600 text-white',
  },
  {
    cardBorder: 'border-2 border-emerald-500 border-r-8 border-r-emerald-600 shadow-md bg-emerald-50/10',
    headerBg: 'bg-gradient-to-r from-[#0c382b] via-[#124535] to-[#17523f] text-white border border-emerald-900',
    badgeBg: 'bg-emerald-600 text-white',
  },
  {
    cardBorder: 'border-2 border-amber-500 border-r-8 border-r-amber-600 shadow-md bg-amber-50/10',
    headerBg: 'bg-gradient-to-r from-[#422c06] via-[#523708] to-[#5c3e08] text-white border border-amber-900',
    badgeBg: 'bg-amber-600 text-white',
  },
  {
    cardBorder: 'border-2 border-purple-500 border-r-8 border-r-purple-600 shadow-md bg-purple-50/10',
    headerBg: 'bg-gradient-to-r from-[#32134a] via-[#3f185d] to-[#491c6d] text-white border border-purple-900',
    badgeBg: 'bg-purple-600 text-white',
  },
  {
    cardBorder: 'border-2 border-rose-500 border-r-8 border-r-rose-600 shadow-md bg-rose-50/10',
    headerBg: 'bg-gradient-to-r from-[#470f20] via-[#591328] to-[#691831] text-white border border-rose-900',
    badgeBg: 'bg-rose-600 text-white',
  },
  {
    cardBorder: 'border-2 border-teal-500 border-r-8 border-r-teal-600 shadow-md bg-teal-50/10',
    headerBg: 'bg-gradient-to-r from-[#083b3b] via-[#0d4a4a] to-[#105757] text-white border border-teal-900',
    badgeBg: 'bg-teal-600 text-white',
  }
];

// Portal-based Live Autocomplete Input for Item Name in Table Rows (Unclipped Floating List)
const ItemNameCellInput: React.FC<{
  draftId: string;
  itemId: string;
  itemName: string;
  itemCode?:string;
  itemUnit?:string;
  matchedInventoryId?:string;
  customerId?: string;
  inventory: InventoryItem[];
  getItemPriceForCustomer: (item: InventoryItem, custId?: string) => { price: number; isSpecialPrice: boolean };
  onUpdateItem: (draftId: string, itemId: string, updates: Partial<DraftInvoiceItem>) => void;
  onSelectItem: (draftId: string, itemId: string, inv: InventoryItem) => void;
}> = ({
  draftId,
  itemId,
  itemName,
  itemCode,
  itemUnit,
  matchedInventoryId,
  customerId,
  inventory,
  getItemPriceForCustomer,
  onUpdateItem,
  onSelectItem
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex,setHighlightedIndex]=useState(-1);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const updateCoords = () => {
    if (inputRef.current) {
      const rect = inputRef.current.getBoundingClientRect();
      setCoords({
        top: rect.bottom,
        left: rect.left,
        width: Math.max(rect.width, 320)
      });
    }
  };

  const filteredItems = useMemo(() => {
    const q = normalizeWorkName(itemName);
    if (!q) return inventory.slice(0, 20);
    const direct = inventory.filter(i => {
      const nameNorm = normalizeWorkName(i.name);
      const codeNorm = normalizeWorkName(i.code);
      const barcodeNorm = normalizeWorkName(i.barcode || '');
      return nameNorm === q || codeNorm === q || barcodeNorm === q ||
        (q.length >= 3 && nameNorm.includes(q)) ||
        (nameNorm.length >= 4 && q.includes(nameNorm));
    }).slice(0, 20);
    // Exact-normalized and code matches appear first, then ranked near names.
    // Even weak alternatives are selectable through the same POS-style field.
    const ranked=rankWorkNameCandidates(itemName,inventory,20);
    const all=[...direct.sort((a,b)=>{
      const as=normalizeWorkName(a.name)===q||normalizeWorkName(a.code)===q?1:0;
      const bs=normalizeWorkName(b.name)===q||normalizeWorkName(b.code)===q?1:0;
      return bs-as;
    }),...ranked.map(row=>inventory.find(i=>i.id===row.id))
      .filter((i):i is InventoryItem=>Boolean(i))];
    return all.filter((row,index)=>all.findIndex(item=>item.id===row.id)===index).slice(0,20);
  }, [inventory, itemName]);

  return (
    <div className="relative w-full">
      <input
        ref={inputRef}
        type="text"
        value={itemName}
        onFocus={e => {
          e.currentTarget.select();
          updateCoords();
          setHighlightedIndex(-1);
          setIsOpen(true);
        }}
        onBlur={() => {
          setTimeout(() => setIsOpen(false), 220);
        }}
        onChange={e => {
          const val = e.target.value;
          onUpdateItem(draftId, itemId, { itemName: val });
          // Do not auto-replace user text while typing; replacing the entire
          // value after each keystroke moves the caret, preventing deletion
          // and typing another name. Choose with Enter or from the dropdown.
          setHighlightedIndex(-1);
          updateCoords();
          setIsOpen(true);
        }}
        onKeyDown={e=>{
          if(e.key==='ArrowDown'){
            e.preventDefault();setIsOpen(true);
            setHighlightedIndex(i=>(i+1)%Math.max(1,filteredItems.length));
          }else if(e.key==='ArrowUp'){
            e.preventDefault();setIsOpen(true);
            setHighlightedIndex(i=>(i<=0?filteredItems.length-1:i-1));
          }else if(e.key==='Enter'&&isOpen&&filteredItems.length){
            e.preventDefault();
            onSelectItem(draftId,itemId,filteredItems[Math.max(0,highlightedIndex)]);
            setIsOpen(false);
          }else if(e.key==='Escape'){setIsOpen(false);}
        }}
        placeholder="ابحث أو اكتب اسم الصنف/الباركود..."
        className="w-full p-1 bg-white border border-[#b8d3ec] hover:border-blue-400 focus:border-blue-600 rounded text-xs font-bold text-slate-900 outline-none placeholder:text-slate-400"
      />

      {matchedInventoryId&&itemCode&&(
        <span className="mt-0.5 inline-flex max-w-full truncate rounded bg-emerald-50 px-1.5 text-[10px] font-bold text-emerald-800"
          title="تم اختيار بطاقة الصنف المخزني: الكود والوحدة المعتمدان">✓ {itemCode} • الوحدة: {itemUnit||'قطعة'}</span>
      )}
      {isOpen && coords && createPortal(
        <div
          style={{
            position: 'fixed',
            top: `${coords.top + 2}px`,
            left: `${coords.left}px`,
            width: `${coords.width}px`,
            zIndex: 999999
          }}
          className="bg-white border-2 border-blue-500 rounded-xl shadow-2xl max-h-64 overflow-y-auto p-1 font-sans text-right animate-in fade-in zoom-in-95 duration-100"
          onMouseDown={e => e.preventDefault()}
        >
          <div className="text-[10px] font-bold text-slate-600 px-2 py-1 border-b border-slate-100 flex items-center justify-between bg-slate-50 rounded-t-lg">
            <span>اختر صنفاً من الأصناف المخزنة ({filteredItems.length}):</span>
            <span className="text-blue-600 font-mono text-[9px]">مطابقة حية</span>
          </div>
          {filteredItems.length === 0 ? (
            <div className="p-3 text-center text-xs text-slate-400 font-medium">
              لا توجد أصناف مطابقة للبحث
            </div>
          ) : (
            filteredItems.map((inv, idx) => {
              const { price, isSpecialPrice } = getItemPriceForCustomer(inv, customerId);
              return (
                <button
                  key={`onedrive-inv-${inv.id || idx}-${idx}`}
                  type="button"
                  onClick={() => {
                    onSelectItem(draftId, itemId, inv);
                    setIsOpen(false);
                  }}
                  onMouseEnter={()=>setHighlightedIndex(idx)}
                  className={"w-full text-right p-2 rounded-lg flex items-center justify-between text-xs border-b border-slate-100 last:border-0 cursor-pointer transition-colors group "+
                    (idx===highlightedIndex?'bg-blue-100':'hover:bg-blue-50')}
                >
                  <div className="min-w-0 flex-1 pl-2">
                    <span className="font-bold block text-slate-900 group-hover:text-blue-700 truncate">{inv.name}</span>
                    <div className="flex items-center gap-1.5 text-[10px] text-slate-500 font-mono mt-0.5">
                      <span className="bg-slate-100 px-1 rounded text-slate-700 font-bold">{inv.code}</span>
                      <span>•</span>
                      <span>الوحدة: {inv.unit || 'قطعة'}</span>
                      <span>•</span>
                      <span className="text-blue-600 font-bold">المتوفر: {inv.quantity}</span>
                    </div>
                  </div>
                  <div className="text-left shrink-0">
                    <span className="font-mono font-black text-emerald-700 text-sm block">
                      {price} ₪
                    </span>
                    {isSpecialPrice && (
                      <span className="text-[9px] bg-amber-100 text-amber-900 border border-amber-300 px-1 py-0.2 rounded font-bold block mt-0.5">
                        ⭐ سعر خاص
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>,
        document.body
      )}
    </div>
  );
};

export const ExcelOneDriveDraftsView: React.FC = () => {
  const {
    invoices,
    postPosSaleOnline,
    parties = [],
    employees = [],
    inventory = [],
    currencies = [],
    treasuries = [],
    settings,
    currentUser,
    branches = [],
    activeBranchId,
    setActiveTab,
    setEditingPosInvoiceId,
    setSelectedInvoiceForPrint,
    getItemPriceForCustomer,
    hasPermission,
    getDailyEntrySheet,
    getAllDailyEntryDates,
    markDailyEntryRowsApproved
  } = useAccounting();

  const effectiveDraftPrice=(item:InventoryItem,draft:MultiItemDraftInvoice)=>
    resolveExcelDraftCashierPrice(item,draft,getItemPriceForCustomer,parties,invoices);

  // Full Screen & View Modes
  // 'table' (كافة المسودات في قائمة عريضة) | 'dedicated_invoice' (شاشة الفاتورة الكاملة للمراجعة والاعتماد المتتابع)
  const [viewMode, setViewMode] = useState<'table' | 'dedicated_invoice'>('table');
  // The old on-page review and native POS must remain separate intentional
  // user choices. Never silently redirect the on-page review to the cashier.
  const [reviewMode,setReviewMode]=useState<ExcelGridReviewMode>('cashier');
  const [activeDraftIndex, setActiveDraftIndex] = useState<number>(0);

  // Customer Special Prices Modal
  const [isSpecialPricesModalOpen, setIsSpecialPricesModalOpen] = useState(false);

  // Active Item Autocomplete Index for table
  const [activeItemAutocompleteIdx, setActiveItemAutocompleteIdx] = useState<number | null>(null);

  // Line Attachments Modal State
  const [activeItemForAttachments, setActiveItemForAttachments] = useState<{
    draftId: string;
    itemId: string;
    itemName: string;
    attachments: LineAttachment[];
  } | null>(null);

  // Source Selector
  // Prefer the anonymous sharing link workflow; the account OAuth connection
  // remains optional and is not needed for publicly downloadable XLSX files.
  const [activeSourceTab, setActiveSourceTab] = useState<'url' | 'upload' | 'paste' | 'grid' | 'daily_entry' | 'onedrive_personal'>('url');
  const [gridOpened,setGridOpened]=useState(false);
  const [oneDriveChoice,setOneDriveChoice]=useState<'local'|'browser'>(()=>
    readExcelPreference('accounting_onedrive_choice_v1')==='browser'?'browser':'local');
  const [quotaNotice,setQuotaNotice]=useState('');
  const [dailyImportDate, setDailyImportDate] = useState<string>(() => {
    return new Date().toISOString().split('T')[0];
  });
  const [sheetUrl, setSheetUrl] = useState<string>(()=>
    readExcelPreference(STORAGE_KEY_URL,DEFAULT_ONEDRIVE_SHEET_URL));
  const [sheetRowsSpec,setSheetRowsSpec]=useState<string>(()=>
    readExcelPreference(STORAGE_KEY_ROW_SELECTION));
  const rowSelectionInfo=useMemo(()=>{
    try{const value=parseExcelRowSelection(sheetRowsSpec);return {value,error:''};}
    catch(e){return {value:null,error:e instanceof Error?e.message:'اختيار صفوف غير صالح'};}
  },[sheetRowsSpec]);
  useEffect(()=>{
    if(writeExcelPreference('accounting_onedrive_choice_v1',oneDriveChoice)!=='persistent')
      setQuotaNotice(EXCEL_QUOTA_WARNING);
  },[oneDriveChoice]);
  const [pasteText, setPasteText] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
    action?: {
      label: string;
      onClick: () => void;
    };
  } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [showOneDriveSignIn,setShowOneDriveSignIn]=useState(false);
  const [searchFilter, setSearchFilter] = useState('');
  const [collapsedDraftIds, setCollapsedDraftIds] = useState<Record<string, boolean>>({});

  // Helper functions for draft accordion collapse & expand
  const toggleDraftCollapse = (draftId: string) => {
    setCollapsedDraftIds(prev => ({
      ...prev,
      [draftId]: !prev[draftId]
    }));
  };

  const toggleAllDraftsCollapse = () => {
    const allCollapsed = draftInvoices.length > 0 && draftInvoices.every(d => collapsedDraftIds[d.id]);
    if (allCollapsed) {
      setCollapsedDraftIds({});
    } else {
      const map: Record<string, boolean> = {};
      draftInvoices.forEach(d => {
        map[d.id] = true;
      });
      setCollapsedDraftIds(map);
    }
  };

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Draft Invoices State (Stored in localStorage with auto-date extraction from imported raw cells)
  const [draftInvoices, setDraftInvoices] = useState<MultiItemDraftInvoice[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_MULTI_DRAFTS);
      if (saved) {
        const parsed: MultiItemDraftInvoice[] = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.map(draft => {
            let extractedDate = draft.date;
            // استخراج وتصحيح التاريخ تلقائياً من الصف الخام للإكسل إن وجد
            if (draft.rawHeaders && draft.rawRowCells && draft.rawRowCells.length > 0) {
              const dateIdx = draft.rawHeaders.findIndex(h => {
                const c = String(h || '').trim().toLowerCase();
                return c.includes('تاريخ') || c.includes('date');
              });
              if (dateIdx !== -1) {
                const rawDateCell = draft.rawRowCells[0][dateIdx];
                if (rawDateCell !== undefined && rawDateCell !== null && rawDateCell !== '') {
                  extractedDate = parseAnyDate(rawDateCell);
                }
              }
            } else if (draft.items && draft.items[0]?.rawCells) {
              const dateIdx = draft.rawHeaders?.findIndex(h => {
                const c = String(h || '').trim().toLowerCase();
                return c.includes('تاريخ') || c.includes('date');
              });
              if (dateIdx !== undefined && dateIdx !== -1) {
                const rawDateCell = draft.items[0].rawCells[dateIdx];
                if (rawDateCell !== undefined && rawDateCell !== null && rawDateCell !== '') {
                  extractedDate = parseAnyDate(rawDateCell);
                }
              }
            }
            return {
              ...draft,
              date: parseAnyDate(extractedDate)
            };
          });
        }
      }
    } catch {
      // ignore
    }
    return [];
  });

  // Keep both drafts and OneDrive import receipts outside Chromium's
  // LocalStorage quota on Windows. Never delete or migrate away the old value:
  // it remains a recovery copy for older installations.
  const vault=useRef(createExcelDraftRepository()).current;
  const vaultKind=vault.kind;
  const [vaultReady,setVaultReady]=useState(false);
  const [vaultProblem,setVaultProblem]=useState('');
  const vaultRevision=useRef(0);
  const vaultLedger=useRef(cleanOneDriveRegistry(null));
  const vaultQueue=useRef<Promise<unknown>>(Promise.resolve());
  const committedDraftsRef=useRef<MultiItemDraftInvoice[]|null>(null);
  const currentDraftsRef=useRef(draftInvoices);
  useEffect(()=>{currentDraftsRef.current=draftInvoices;},[draftInvoices]);
  useEffect(()=>{
    let mounted=true;
    void (async()=>{
      try{
        const existingLedger=(()=>{
          // A broken legacy receipt must not be mistaken for an empty one:
          // importing such a row again could create a duplicate invoice.
          const raw=localStorage.getItem(ONEDRIVE_REGISTRY_KEY);
          if(raw===null)return cleanOneDriveRegistry(null);
          const parsed=JSON.parse(raw);
          if(parsed?.schema!==1||!parsed?.rows||typeof parsed.rows!=='object')
            throw Error('EXCEL_LEGACY_RECEIPT_RECOVERY_REQUIRED');
          return cleanOneDriveRegistry(parsed);
        })();
        {
          const existing=await vault.load();
          if(!mounted)return;
          if(existing){
            vaultRevision.current=existing.revision;
            vaultLedger.current=cleanOneDriveRegistry(existing.ledger);
            committedDraftsRef.current=existing.drafts;
            currentDraftsRef.current=existing.drafts;
            setDraftInvoices(existing.drafts);
          }else{
            // On first use, verify the legacy copy before creating the new
            // durable snapshot. Never replace unparseable pending drafts with [].
            const oldRaw=localStorage.getItem(STORAGE_KEY_MULTI_DRAFTS);
            if(oldRaw!==null){
              const original=JSON.parse(oldRaw);
              if(!Array.isArray(original)||
                 original.length!==currentDraftsRef.current.length)
                throw Error('EXCEL_LEGACY_DRAFTS_RECOVERY_REQUIRED');
            }
            const migrated=await vault.save({
              expectedRevision:0,drafts:currentDraftsRef.current,ledger:existingLedger
            });
            vaultRevision.current=migrated.revision;
            vaultLedger.current=existingLedger;
            committedDraftsRef.current=currentDraftsRef.current;
          }
        }
        if(mounted)setVaultReady(true);
      }catch(err){
        // Do not silently discard corrupt or unwritable draft storage.
        console.error('EXCEL_DRAFT_VAULT_LOAD_FAILED',err);
        if(mounted)setVaultProblem(
          'تعذّر فتح مخزن مسودات Excel الآمن. أوقفنا التعديلات حمايةً للمسودات. '+
          'لا تحذف ملفات البرنامج أو التخزين المحلي؛ احتفظ بنسخة احتياطية وافحص التخزين.'
        );
      }
    })();
    return()=>{mounted=false;};
  },[]);
  const saveDraftSnapshot=async(
    drafts:MultiItemDraftInvoice[],
    ledger:ReturnType<typeof cleanOneDriveRegistry>=vaultLedger.current
  )=>{
    if(!vaultReady)throw Error('مخزن المسودات لم يكتمل تحميله بعد.');
    {
      const operation=vaultQueue.current.catch(()=>undefined).then(async()=>{
        const done=await vault.save({
          expectedRevision:vaultRevision.current,drafts,ledger
        });
        vaultRevision.current=done.revision;
      });
      vaultQueue.current=operation;
      await operation;
      // A legacy copy is a recovery aid only. Its quota can be full while
      // the pinned desktop or IndexedDB commit is durable.
      try{localStorage.setItem(STORAGE_KEY_MULTI_DRAFTS,JSON.stringify(drafts));}
      catch{setQuotaNotice(EXCEL_QUOTA_WARNING);}
      try{localStorage.setItem(ONEDRIVE_REGISTRY_KEY,JSON.stringify(ledger));}
      catch{setQuotaNotice(EXCEL_QUOTA_WARNING);}
    }
    committedDraftsRef.current=drafts;
    vaultLedger.current=ledger;
  };
  const importAuthenticatedOneDrive=async(
    buffer:ArrayBuffer,file:{id:string;name:string;eTag:string}
  )=>{
    const selection=parseExcelRowSelection(sheetRowsSpec);
    const allRows=parseExcelBuffer(buffer);
    const rows=selectExcelDraftRows(allRows,selection);
    if(rows.length===0)
      throw Error('لم يوجد أي سجل بيانات ضمن أرقام الصفوف '+sheetRowsSpec+
        '. راجع أرقام صفوف Excel الحقيقية وموقع صف العناوين.');
    const merged=mergeOneDriveDraftRows({
      fileId:file.id,fileEtag:file.eTag,rows,
      previous:currentDraftsRef.current,
      ledger:vaultLedger.current,
      parties,inventory,treasuries
    });
    // Atomic desktop commit: imported drafts and receipt ledger either both
    // survive restart or neither is acknowledged to the user.
    await saveDraftSnapshot(merged.drafts,merged.ledger);
    currentDraftsRef.current=merged.drafts;
    setDraftInvoices(merged.drafts);
    window.dispatchEvent(new CustomEvent('accounting_drafts_updated'));
    return merged;
  };

  // Persist every reviewed edit. Do not silently swallow a disk failure;
  // keep the unchanged legacy LocalStorage data as a fallback.
  useEffect(()=>{
    if(!vaultReady||committedDraftsRef.current===draftInvoices)return;
    void saveDraftSnapshot(draftInvoices).then(()=>{
      window.dispatchEvent(new CustomEvent('accounting_drafts_updated'));
    }).catch(err=>{
      console.error('EXCEL_DRAFT_SAVE_FAILED',err);
      setVaultProblem('تعذّر حفظ آخر تعديل لمسودات Excel بصورة دائمة. '+
        'لا تغلق البرنامج أو تحذف بياناته قبل معالجة مشكلة مساحة التخزين.');
    });
  },[draftInvoices,vaultReady]);
  // Imported drafts may hydrate before the local/central party and inventory
  // catalogs. Match automatically as soon as either catalog is available and
  // whenever the catalogs change. The pure reconciler returns the SAME array
  // when nothing changed, so the existing durable save effect writes only once
  // per real match; no extra network reads, buttons or accounting commands.
  useEffect(()=>{
    if(!vaultReady||vaultProblem||(!parties.length&&!inventory.length))return;
    setDraftInvoices(prev=>{
      const matches=refreshExcelDraftQueueMatches(prev,parties,inventory);
      let priced=false;
      const next=matches.map(d=>{
        const measured=refreshExcelDraftAreaPreviews(d,inventory);
        const updated=priceExcelDraftFromCatalog(measured,inventory,
          (item,customerId)=>effectiveDraftPrice(item,measured).price);
        if(updated!==d)priced=true;
        return updated;
      });
      return priced?next:matches;
    });
  },[vaultReady,vaultProblem,parties,inventory]);

  useEffect(()=>{
    if(writeExcelPreference(STORAGE_KEY_ROW_SELECTION,sheetRowsSpec)!=='persistent')
      setQuotaNotice(EXCEL_QUOTA_WARNING);
  },[sheetRowsSpec]);
  useEffect(()=>{
    if(sheetUrl&&writeExcelPreference(STORAGE_KEY_URL,sheetUrl)!=='persistent')
      setQuotaNotice(EXCEL_QUOTA_WARNING);
  },[sheetUrl]);

  // Check if opened from Daily Entry Sheet to directly enter dedicated_invoice mode
  useEffect(() => {
    try {
      const shouldOpenDedicated=readExcelPreference('accounting_drafts_open_dedicated');
      if(shouldOpenDedicated==='true'){
        writeExcelPreference('accounting_drafts_open_dedicated','false');
        const targetIdx=parseInt(readExcelPreference('accounting_drafts_active_index','0'),10);
        writeExcelPreference('accounting_drafts_active_index','0');
        // In desktop mode the native vault is authoritative; loading old
        // LocalStorage here could resurrect approved invoices after quota
        // failures and replace newly transferred daily-entry drafts.
        // The same durable repository is authoritative in Electron and
        // browsers. Never overwrite a newer queue with legacy LocalStorage.
        setViewMode('dedicated_invoice');
        setActiveDraftIndex(isNaN(targetIdx)?0:targetIdx);
      }
    } catch (err) {
      console.warn('Dedicated mode check error:', err);
    }
  }, []);

  // Current draft in dedicated invoice view
  const currentDraft = useMemo(() => {
    if (draftInvoices.length === 0) return null;
    const idx = Math.min(Math.max(0, activeDraftIndex), draftInvoices.length - 1);
    return draftInvoices[idx];
  }, [draftInvoices, activeDraftIndex]);

  // Every single-draft review uses the *real* cashier editor, not a
  // second imitation table. This also upgrades old saved review links.
  const nativeDraftRoutingRef=useRef<string|null>(null);
  useEffect(()=>{
    if(viewMode!=='dedicated_invoice'){
      nativeDraftRoutingRef.current=null;
      return;
    }
    if(!vaultReady||vaultProblem||reviewMode==='separate'||
      !currentDraft||!hasPermission('view_pos'))return;
    if(nativeDraftRoutingRef.current===currentDraft.id)return;
    nativeDraftRoutingRef.current=currentDraft.id;
    requestCashier({operation:'sale',excelDraft:currentDraft,
      excelDraftIndex:Math.max(0,activeDraftIndex),
      excelDraftTotal:draftInvoices.length},setActiveTab,true);
  },[vaultReady,vaultProblem,viewMode,reviewMode,currentDraft,activeDraftIndex,
    draftInvoices.length,hasPermission,setActiveTab]);

  // Each draft owns its account type. Employee records live in their own
  // directory; adapt them only for the shared search UI, never treat them as
  // accounting customer records when posting.
  const accountsForDraft=(kind:'customer'|'supplier'|'employee'):Party[]=>{
    if(kind==='employee')return employees.map(e=>({
      id:e.id,code:e.code,name:e.name,phone:e.phone||'',balance:0,type:'customer' as const
    }));
    return parties.filter(p=>!p.isSubCustomer&&
      (kind==='customer'?(p.type==='customer'||p.type==='both'):
        (p.type==='supplier'||p.type==='both')));
  };

  // Currently selected party object for the active draft
  const currentSelectedParty = useMemo(() => {
    if (!currentDraft||currentDraft.counterpartyType&&currentDraft.counterpartyType!=='customer')return null;
    return parties.find(p=>!p.isSubCustomer&&
      (p.type==='customer'||p.type==='both')&&p.id===currentDraft.customerId)||null;
  }, [parties, currentDraft]);

  // Filtered drafts for list view
  const displayedDrafts = useMemo(() => {
    if (!searchFilter.trim()) return draftInvoices;
    const q = searchFilter.toLowerCase().trim();
    return draftInvoices.filter(
      d =>
        d.customerName.toLowerCase().includes(q) ||
        (d.subCustomerName && d.subCustomerName.toLowerCase().includes(q)) ||
        d.date.includes(q) ||
        d.items.some(
          it =>
            it.itemName.toLowerCase().includes(q) ||
            (it.itemCode && it.itemCode.toLowerCase().includes(q)) ||
            (it.notes && it.notes.toLowerCase().includes(q))
        )
    );
  }, [draftInvoices, searchFilter]);

  // Financial Stats
  const selectedDrafts = useMemo(() => draftInvoices.filter(d => d.selected), [draftInvoices]);
  const totalDraftsAmount = useMemo(
    () => draftInvoices.reduce((sum, d) => sum + (Number(d.totalAmount) || 0), 0),
    [draftInvoices]
  );
  const selectedDraftsAmount = useMemo(
    () => selectedDrafts.reduce((sum, d) => sum + (Number(d.totalAmount) || 0), 0),
    [selectedDrafts]
  );

  // =========================================================================
  // ACTIONS & HANDLERS
  // =========================================================================

  // Public OneDrive share-link import: no login, no credentials, no write-back.
  const handleFetchFromLiveUrl=async()=>{
    if(!sheetUrl.trim()){setStatusMessage({type:'error',text:'يرجى إدخال رابط مشاركة الإكسل أولاً.'});return;}
    // Validate selection BEFORE transferring any XLSX content over the network.
    try{parseExcelRowSelection(sheetRowsSpec);}
    catch(e){setStatusMessage({type:'error',text:String(e instanceof Error?e.message:e)});return;}
    if(isLoading)return;
    setIsLoading(true);
    setStatusMessage({type:'info',text:'جارٍ قراءة ملف Excel من رابط المشاركة...'});
    try{
      const native=(globalThis as unknown as {electronAPI?:{
        oneDrivePublicExcel?:(url:string)=>Promise<{fileId:string;eTag:string;dataBase64:string}>
      }}).electronAPI?.oneDrivePublicExcel;
      const url=sheetUrl.trim();
      if(!native&&/onedrive\.live\.com|1drv\.ms/i.test(url))
        throw Error('تتطلب قراءة رابط OneDrive العام نسخة ويندوز الجديدة. يمكنك رفع ملف Excel في المتصفح.');
      let data:{success?:boolean;dataBase64?:string;fileId?:string;eTag?:string;message?:string};
      if(native)data={success:true,...await native(url)};
      else{
        const response=await fetch('/api/fetch-live-sheet',{
          method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url})
        });
        if(!response.ok)throw Error('تعذر جلب ملف Excel ('+response.status+')');
        data=await response.json();
      }
      if(!data.success||!data.dataBase64)throw Error(data.message||'لم يُرجع الرابط ملف Excel صالحًا');
      const binary=atob(data.dataBase64);
      const bytes=new Uint8Array(binary.length);
      for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
      const selection=parseExcelRowSelection(sheetRowsSpec);
      if(native){
        setShowOneDriveSignIn(false);
        const result=await importAuthenticatedOneDrive(bytes.buffer,{
          id:data.fileId||'',name:'ملف مشاركة OneDrive',eTag:data.eTag||''
        });
        setStatusMessage({type:'success',text:
          `الملف: ${result.added} مسودة جديدة، ${result.unchanged} دون تغيير، ${result.changedForReview} تغيّرات للمراجعة، ${result.skippedApproved} صفًا له فاتورة سابقة.`+
          (result.unstableRowIds?' يُنصح بإضافة عمود RowID ثابت لمنع الالتباس عند إعادة ترتيب الصفوف.':'')});
      }else{
        const rows=selectExcelDraftRows(parseExcelBuffer(bytes.buffer),selection);
        if(!rows.length)throw Error('لم توجد سجلات في صفوف Excel المحددة.');
        const drafts=convertSingleRowsToMultiDrafts(rows,false,parties,inventory,treasuries);
        const combined=[...drafts,...currentDraftsRef.current];
        await saveDraftSnapshot(combined);
        currentDraftsRef.current=combined;
        setDraftInvoices(combined);
        setStatusMessage({type:'success',text:`استُوردت ${drafts.length} مسودة.`});
      }
      posSound.playSuccessBeep();
    }catch(err:any){
      const code=String(err?.message||err);
      if(requiresOneDriveSignIn(err)){
        // A public editing link may still reject anonymous binary downloads.
        // Show the native Microsoft consent/file picker in the same workflow.
        // Never try to scrape cookies or silently ask for broader permissions.
        setShowOneDriveSignIn(true);
        setStatusMessage({type:'info',
          text:'لم يسمح OneDrive بقراءة الملف دون تسجيل دخول. فتحتُ خيار تسجيل الدخول الرسمي أدناه؛ بعد الموافقة اختر ملف Excel واستورد الصفوف المحددة دون تنزيل يدوي.'});
        return;
      }
      const message=code.includes('ONEDRIVE_SHARE_RETURNED_HTML_NOT_XLSX')
        ?'الرابط يعيد صفحة OneDrive بدل ملف Excel. تأكد من السماح بالتنزيل أو استخدم رفع الملف.'
        :code.includes('ONEDRIVE_SHARE_HTTP_403')||code.includes('ONEDRIVE_SHARE_HTTP_401')
        ?'رابط المشاركة لا يسمح بتنزيل الملف دون تسجيل دخول.'
        :code.includes('ONEDRIVE_SHARE_URL_NOT_ALLOWED')
        ?'تم رفض رابط غير تابع لمشاركة OneDrive المعتمدة لأسباب أمنية.'
        :code.includes('ONEDRIVE_SHARE_NOT_EXCEL_FILE')
        ?'لم يُرجع الرابط ملف XLSX صحيحًا؛ لم تُنشأ مسودات.'
        :code;
      setStatusMessage({type:'error',text:message});
    }finally{setIsLoading(false);}
  };

  // 2. Handle Upload Local File (.xlsx / .xls / .csv)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsLoading(true);
    setStatusMessage({ type: 'info', text: 'جاري معالجة ومطابقة ملف الإكسل...' });

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const buffer = evt.target?.result as ArrayBuffer;
        const selection=parseExcelRowSelection(sheetRowsSpec);
        const parsedRows=selectExcelDraftRows(parseExcelBuffer(buffer),selection);

        if (parsedRows.length === 0) {
          setStatusMessage({ type: 'error', text: 'لم يتم العثور على أسطر صالحة أو مطابقة في الملف.' });
          setIsLoading(false);
          return;
        }

        const newMultiDrafts = convertSingleRowsToMultiDrafts(parsedRows, false, parties, inventory, treasuries);
        const combined=[...newMultiDrafts,...currentDraftsRef.current];
        await saveDraftSnapshot(combined);
        currentDraftsRef.current=combined;
        setDraftInvoices(combined);
        setStatusMessage({
          type: 'success',
          text: `تم حفظ ${newMultiDrafts.length} مسودة فاتورة ومطابقة الأصناف والعملاء بنجاح!`
        });
        posSound.playSuccessBeep();
      } catch (err: any) {
        setStatusMessage({ type: 'error',
          text: 'تعذّرت قراءة أو حفظ ملف Excel. لم تُعلن المسودات محفوظة: '+String(err?.message||err) });
      } finally {
        setIsLoading(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  // 3. Handle Parse Paste Text
  const handleParsePaste = async () => {
    if (!pasteText.trim()) {
      setStatusMessage({ type: 'error', text: 'يرجى لصق بيانات الجدول أولاً' });
      return;
    }

    try {
      const parsedRows = parseClipboardText(pasteText);
      if (parsedRows.length === 0) {
        setStatusMessage({ type: 'error', text: 'لم نتمكن من قراءة أسطر الجدول. تأكد من نسخ صف العناوين والبيانات معاً.' });
        return;
      }

      const newMultiDrafts = convertSingleRowsToMultiDrafts(parsedRows, false, parties, inventory, treasuries);
      const combined=[...newMultiDrafts,...currentDraftsRef.current];
      await saveDraftSnapshot(combined);
      currentDraftsRef.current=combined;
      setDraftInvoices(combined);
      setPasteText('');
      setStatusMessage({
        type: 'success',
        text: `تم استيراد ${newMultiDrafts.length} مسودة فاتورة ومطابقة البيانات بنجاح!`
      });
      posSound.playSuccessBeep();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: 'تعذّرت معالجة النص أو حفظ المسودات بسبب التخزين. لم تُحذف البيانات: '+String(err?.message||err) });
    }
  };

  // Clipboard grid shares the same atomic durable vault and row receipt ledger.
  // A repeated import from the same named sheet/row position never creates another draft.
  const handleImportGrid = async (
    parsedRows:SheetInvoiceRow[],source:string,mode:ExcelGridReviewMode
  ):Promise<string> => {
    if(!vaultReady||vaultProblem)throw Error('مخزن المسودات الآمن غير جاهز.');
    if(!parsedRows.length)throw Error('لا توجد بيانات صالحة للتحويل.');
    const sourceFileId='clipboard-grid:'+source;
    const existingIds=new Set(currentDraftsRef.current.map(d=>d.id));
    const merged=mergeOneDriveDraftRows({
      fileId:sourceFileId,
      fileEtag:'manual',
      // Ledger prepends each row; reverse the batch to keep Excel's order.
      rows:[...parsedRows].reverse(),
      previous:currentDraftsRef.current,
      ledger:vaultLedger.current,
      parties,inventory,treasuries
    });
    // Reopen the same imported rows in either review mode, never duplicate a
    // draft or re-import an approved invoice when changing between buttons.
    // Catalogs may already have loaded before a new paste: price its newly
    // imported lines *now*, not only when an async catalog hydration occurs.
    // Existing drafts, manual prices and historical source totals stay intact.
    if(merged.added>0){
      merged.drafts=merged.drafts.map(d=>{
        if(existingIds.has(d.id))return d;
        const measured=refreshExcelDraftAreaPreviews(d,inventory);
        return priceExcelDraftFromCatalog(measured,inventory,(item)=>
          effectiveDraftPrice(item,measured).price);
      });
      await saveDraftSnapshot(merged.drafts,merged.ledger);
      currentDraftsRef.current=merged.drafts;
      setDraftInvoices(merged.drafts);
      window.dispatchEvent(new CustomEvent('accounting_drafts_updated'));
    }
    const newIndex=merged.drafts.findIndex(d=>!existingIds.has(d.id));
    const priorIndex=merged.drafts.findIndex(d=>
      d.sourceOneDriveFileId===sourceFileId&&!d.isApproved);
    const index=newIndex>=0?newIndex:priorIndex;
    const first=index>=0?merged.drafts[index]:undefined;
    if(first){
      if(mode==='cashier'&&hasPermission('view_pos')){
        setReviewMode('cashier');
        requestCashier({operation:'sale',excelDraft:first,
          excelDraftIndex:index,excelDraftTotal:merged.drafts.length},
          setActiveTab,true);
      }else{
        setReviewMode('separate');
        setActiveDraftIndex(index);
        setViewMode('dedicated_invoice');
      }
    }
    return 'تم حفظ '+merged.added+' مسودة جديدة؛ '+merged.unchanged+
      ' موجودة سابقًا دون تكرار، '+merged.changedForReview+
      ' تحتاج مراجعة، و'+merged.skippedApproved+
      ' فواتير معتمدة لم تُستورد مجددًا. '+
      (first?(mode==='cashier'&&hasPermission('view_pos')
        ?'فُتحت المسودة في الكاشير المتتابع.':'فُتحت المراجعة المستقلة خارج الكاشير.')
        :'لا توجد مسودة غير معتمدة لهذا النطاق؛ لم يُنشأ أي تكرار.');
  };

  // 4. Handle Import from Daily Entry Sheet (كشف الإدخال اليومي)
  const dailyEntryForDate = useMemo(() => {
    return getDailyEntrySheet(dailyImportDate);
  }, [dailyImportDate, getDailyEntrySheet]);

  const dailyEntryTotals = useMemo(() => {
    if (!dailyEntryForDate || !dailyEntryForDate.rows) return { totalRequired: 0, totalPaid: 0, validRowsCount: 0 };
    return calculateDailyEntryTotals(dailyEntryForDate.rows);
  }, [dailyEntryForDate]);

  const allDailyDates = useMemo(() => {
    return getAllDailyEntryDates();
  }, [getAllDailyEntryDates, activeSourceTab]);

  const handleImportFromDailyEntry = async () => {
    const sheet = getDailyEntrySheet(dailyImportDate);
    if (!sheet || !sheet.rows || sheet.rows.length === 0) {
      setStatusMessage({
        type: 'error',
        text: `لا توجد حركات مسجلة في كشف الإدخال اليومي لتاريخ ${dailyImportDate}.`
      });
      return;
    }

    const newMultiDrafts = convertDailyEntryRowsToDrafts(
      dailyImportDate,
      sheet.rows,
      parties,
      inventory,
      treasuries
    );

    if (newMultiDrafts.length === 0) {
      setStatusMessage({
        type: 'error',
        text: `لم يتم العثور على أسطر صالحة للترحيل في كشف يوم ${dailyImportDate}. يرجى التأكد من إدخال اسم الزبون أو الصنف والمبلغ المطلوب.`
      });
      return;
    }

    const combined=[...newMultiDrafts,...currentDraftsRef.current.filter(d=>
      !newMultiDrafts.some(n=>n.id===d.id))];
    try{
      await saveDraftSnapshot(combined);
    }catch(err){
      setStatusMessage({type:'error',
        text:'تعذّر حفظ مسودات الإدخال اليومي؛ لم يُعدّل الطابور. '+String(err)});
      return;
    }
    currentDraftsRef.current=combined;
    setDraftInvoices(combined);
    posSound.cash();
    setStatusMessage({
      type: 'success',
      text: `تم استيراد ${newMultiDrafts.length} مسودة فاتورة بنجاح من كشف الإدخال اليومي ليوم ${dailyImportDate}! يمكنك مراجعتها واعتمادها أدناه.`
    });
  };

  // Add brand new empty draft invoice
  const handleAddNewDraftInvoice = async () => {
    const todayStr = new Date().toISOString().split('T')[0];
    const defaultCashCust = parties.find(p => p.code === 'CUST-0001' || p.name.includes('كاشير') || p.name.includes('نقدي')) || parties[0];
    const newDraft: MultiItemDraftInvoice = {
      id: `mdraft-new-${Date.now()}`,
      date: todayStr,
      customerId: defaultCashCust?.id,
      customerName: defaultCashCust?.name || 'عميل كاشير نقدي',
      paymentMethod: 'cash',
      items: [
        {
          id: `item-${Date.now()}`,
          itemName: '',
          itemCode: '',
          count: 1,
          quantity: 1,
          unitPrice: 0,
          totalAmount: 0
        }
      ],
      totalAmount: 0,
      selected: true,
      isApproved: false,
      currency: 'ILS',
      currencySymbol: '₪',
      exchangeRate: 1.0,
      cashCurrency: 'ILS',
      cashExchangeRate: 1.0,
      cashTreasuryCode: 'CASH-1101',
      bankCurrency: 'ILS',
      bankExchangeRate: 1.0,
      bankTreasuryCode: ''
    };

    try{
      const combined=[newDraft,...currentDraftsRef.current];
      await saveDraftSnapshot(combined);
      currentDraftsRef.current=combined;
      setDraftInvoices(combined);
      if(hasPermission('view_pos')){
        requestCashier({operation:'sale',excelDraft:newDraft,
          excelDraftIndex:0,excelDraftTotal:combined.length},
          setActiveTab,true);
      }else{
        setActiveDraftIndex(0);
        setViewMode('dedicated_invoice');
      }
    }catch(error){
      setStatusMessage({type:'error',text:
        'تعذّر إنشاء المسودة في التخزين الآمن؛ لم نستبدل المسودات الحالية. '+String(error)});
    }
  };

  // Update specific draft in state
  const handleUpdateDraft = (draftId: string, updates: Partial<MultiItemDraftInvoice>) => {
    setDraftInvoices(prev =>
      prev.map(d => {
        if (d.id !== draftId) return d;
        let updated = { ...d, ...updates };
        if (('cashAmount' in updates || 'bankAmount' in updates) && !('autoPaymentLeg' in updates)) updated.autoPaymentLeg=undefined;
        if(updates.paymentMethod==='credit'||updates.paymentMethod==='cash')updated.matchedTreasuryStatus=undefined;
        if(updates.bankTreasuryCode && updated.matchedTreasuryStatus==='review' && treasuries.some(t=>t.accountCode===updates.bankTreasuryCode&&t.status==='active'&&t.type!=='cash_box')){
          updated.matchedTreasuryStatus='matched'; updated.paymentMethod='bank_transfer'; updated.autoPaymentLeg='bank';
        }

        // Exactly like cashier: changing a registered customer reapplies that
        // customer's special price to AUTO-priced lines only. Explicit Excel
        // and manually typed prices remain immutable.
        if(updates.customerId && updates.customerId!==d.customerId)
          updated=priceExcelDraftFromCatalog(updated,inventory,
            (item,customerId)=>effectiveDraftPrice(item,updated).price);

        const subtotal = (updated.items || []).reduce((sum, it) => sum + (Number(it.totalAmount) || 0), 0);
        let discountVal = 0;
        if (updated.discount && updated.discount > 0) {
          if (updated.discountType === 'percent') {
            discountVal = (subtotal * updated.discount) / 100;
          } else {
            discountVal = Math.min(subtotal, updated.discount);
          }
        }
        updated.totalAmount = Math.max(0, Number((subtotal - discountVal).toFixed(2)));

        return syncExcelAutoPayment(updated);
      })
    );
  };

  // Add Item to a specific draft
  const handleAddItemToDraft = (draftId: string) => {
    setDraftInvoices(prev =>
      prev.map(d => {
        if (d.id !== draftId) return d;
        const newItem: DraftInvoiceItem = {
          id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          itemName: '',
          itemCode: '',
          length: 1,
          width: 1,
          count: 1,
          quantity: 1,
          unitPrice: 0,
          totalAmount: 0
        };
        const updatedItems = [...d.items, newItem];
        const subtotal = updatedItems.reduce((sum, it) => sum + (Number(it.totalAmount) || 0), 0);
        return syncExcelAutoPayment({
          ...d,
          items: updatedItems,
          totalAmount: Math.max(0,Number((subtotal-(d.discountType==='percent'?subtotal*(d.discount||0)/100:Math.min(subtotal,d.discount||0))).toFixed(2)))
        });
      })
    );
    posSound.playSuccessBeep();
  };

  // Add Delivery Service to draft (+ خدمة توصيل)
  const handleAddDeliveryServiceToDraft = (draftId: string) => {
    setDraftInvoices(prev =>
      prev.map(d => {
        if (d.id !== draftId) return d;
        const deliveryItem: DraftInvoiceItem = {
          id: `item-dlv-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          itemName: 'خدمة توصيل',
          itemCode: 'DELIVERY',
          unit: 'خدمة',
          length: 1,
          width: 1,
          count: 1,
          quantity: 1,
          unitPrice: 15,
          totalAmount: 15,
          notes: 'خدمة توصيل مباشر',
          matchedInventoryId: 'srv-delivery'
        };
        const updatedItems = [...d.items, deliveryItem];
        const subtotal = updatedItems.reduce((sum, it) => sum + (Number(it.totalAmount) || 0), 0);
        return syncExcelAutoPayment({
          ...d,
          items: updatedItems,
          totalAmount: Math.max(0,Number((subtotal-(d.discountType==='percent'?subtotal*(d.discount||0)/100:Math.min(subtotal,d.discount||0))).toFixed(2)))
        });
      })
    );
    posSound.playSuccessBeep();
  };

  // Remove Item from a draft
  const handleRemoveItemFromDraft = (draftId: string, itemId: string) => {
    setDraftInvoices(prev =>
      prev.map(d => {
        if (d.id !== draftId) return d;
        if (d.items.length <= 1) {
          alert('يجب أن تحتوي الفاتورة على بند واحد على الأقل.');
          return d;
        }
        const updatedItems = d.items.filter(it => it.id !== itemId);
        const subtotal = updatedItems.reduce((sum, it) => sum + (Number(it.totalAmount) || 0), 0);
        return syncExcelAutoPayment({
          ...d,
          items: updatedItems,
          totalAmount: Math.max(0,Number((subtotal-(d.discountType==='percent'?subtotal*(d.discount||0)/100:Math.min(subtotal,d.discount||0))).toFixed(2)))
        });
      })
    );
  };

  // Update specific item inside draft (with Live Inventory Matching on Typing)
  const handleUpdateItem = (
    draftId: string,
    itemId: string,
    itemUpdates: Partial<DraftInvoiceItem>
  ) => {
    const targetDraft = draftInvoices.find(d => d.id === draftId);

    setDraftInvoices(prev =>
      prev.map(d => {
        if (d.id !== draftId) return d;
        const updatedItems = d.items.map(it => {
          if (it.id !== itemId) return it;
          const merged = { ...it, ...itemUpdates };
          if(itemUpdates.unitPrice!==undefined)merged.priceOrigin='manual';

          // Only a unique high-confidence match may change the catalog ID.
          // Typing an uncertain name must also clear a stale prior catalog ID.
          if (itemUpdates.itemName !== undefined) {
            const ranked = rankWorkNameCandidates(itemUpdates.itemName, inventory, 4);
            const confirmed = itemUpdates.matchedInventoryId
              ? inventory.find(i => i.id === itemUpdates.matchedInventoryId)
              : confidentlyMatched(ranked)||
                singleRelevantNameMatch(itemUpdates.itemName,ranked);
            const matchedInv = confirmed ? inventory.find(i => i.id === confirmed.id) : undefined;
            merged.catalogCandidates = ranked.map(x => ({id:x.id,name:x.name,score:x.score}));
            if (matchedInv) {
              const { price } = effectiveDraftPrice(matchedInv,d);
              merged.itemCode = matchedInv.code;
              merged.matchedInventoryId = matchedInv.id;
              merged.matchedInventoryName = matchedInv.name;
              merged.unit = matchedInv.unit;
              if(it.matchedInventoryId!==matchedInv.id||
                (itemUpdates.matchedInventoryId!==undefined&&!it.dimensionsExpanded)){
                Object.assign(merged,planExcelDraftMeasurements(merged,matchedInv));
              }
              // Imported Excel line prices must remain exactly as entered;
              // catalog price is only a display suggestion in the dropdown.
              if(itemUpdates.unitPrice===undefined&&isCatalogPricedDraftItem(it)){
                merged.unitPrice=price;
                merged.priceOrigin='catalog';
              }
            } else {
              merged.itemCode = '';
              merged.matchedInventoryId = undefined;
              merged.matchedInventoryName = undefined;
              merged.unit = undefined;
              merged.hasDimensions=false;
              merged.measurementsConfirmed=false;
              merged.measurementNeedsConfirmation=false;
              if(isCatalogPricedDraftItem(it)&&it.matchedInventoryId){
                merged.unitPrice=0;
                merged.priceOrigin='catalog';
              }
            }
          }

          // The dimension toggle is explicit (same as POS). A print-size
          // description such as 70x100 is NOT a quantity in square metres.
          const invItem=inventory.find(i=>i.id===merged.matchedInventoryId)||
            inventory.find(i=>!!merged.itemCode&&i.code===merged.itemCode);
          const isAreaUnit=invItem
            ?isSquareMeterUnit(invItem.unit,invItem.unitCalculationType)
            :isSquareMeterUnit(merged.unit);
          const isDim=isAreaUnit&&merged.hasDimensions===true&&(merged.dimensionsExpanded??merged.hasDimensions)===true;

          if(!isDim){
            merged.hasDimensions=false;
            if(isAreaUnit&&merged.measurementNeedsConfirmation&&
              merged.dimensionsExpanded&&
              (itemUpdates.length!==undefined||itemUpdates.width!==undefined||
                itemUpdates.count!==undefined||itemUpdates.quantity!==undefined)){
              // Provisional area preview behaves like POS for the visible
              // amount; the posting guard still refuses unconfirmed units.
              const l=Number(merged.length),w=Number(merged.width);
              const c=Number(merged.count);
              if(l>0&&w>0&&c>0)
                merged.quantity=Number((l*w*c).toFixed(3));
            }else if(!merged.dimensionsExpanded){
              merged.length=1;merged.width=1;
              merged.count=Number(merged.quantity)||1;
            }else if(!isAreaUnit&&itemUpdates.quantity!==undefined){
              // Piece quantities remain the explicitly entered stock count.
              merged.count=Number(merged.quantity)||1;
            }
          }else if(itemUpdates.hasDimensions!==undefined||
            itemUpdates.dimensionsExpanded!==undefined||
            itemUpdates.length!==undefined||itemUpdates.width!==undefined||
            itemUpdates.count!==undefined){
            const length=Number(merged.length),width=Number(merged.width);
            const count=Number(merged.count);
            if(length>0&&width>0&&count>0)
              merged.quantity=Number((length*width*count).toFixed(3));
          }

          if(itemUpdates.count!==undefined||itemUpdates.quantity!==undefined){
            merged.parseWarnings=(merged.parseWarnings||[]).filter(w=>
              !w.includes('العدد غير مذكور'));
          }
          if(itemUpdates.itemName!==undefined){
            if(merged.matchedInventoryId){
              merged.parseWarnings=(merged.parseWarnings||[]).filter(w=>
                w!=='لم تُؤكد مطابقة بطاقة الصنف؛ راجع الاقتراحات');
            }else if(merged.parsedFromDescription&&merged.itemName.trim()&&
              !(merged.parseWarnings||[]).includes('لم تُؤكد مطابقة بطاقة الصنف؛ راجع الاقتراحات')){
              merged.parseWarnings=[...(merged.parseWarnings||[]),
                'لم تُؤكد مطابقة بطاقة الصنف؛ راجع الاقتراحات'];
            }
          }
          // Catalog selection sets the supplied origin explicitly; the
          // unit-price edit handler marks only direct numeric typing as manual.
          if(itemUpdates.priceOrigin!==undefined)
            merged.priceOrigin=itemUpdates.priceOrigin;
          // Recalculate totalAmount. Never infer a quantity of one from zero.
          const qty = Number(merged.quantity)||0;
          const prc = merged.unitPrice || 0;
          merged.totalAmount = Number((qty * prc).toFixed(2));

          return merged;
        });

        const subtotal = updatedItems.reduce((sum, it) => sum + (Number(it.totalAmount) || 0), 0);
        let discountVal = 0;
        if (d.discount && d.discount > 0) {
          if (d.discountType === 'percent') {
            discountVal = (subtotal * d.discount) / 100;
          } else {
            discountVal = Math.min(subtotal, d.discount);
          }
        }
        const totalAmount = Math.max(0, Number((subtotal - discountVal).toFixed(2)));

        return syncExcelAutoPayment({
          ...d,
          items: updatedItems,
          totalAmount
        });
      })
    );
  };

  // Select Item from Inventory Autocomplete (Applies Special Price if Customer has one)
  const handleSelectItemFromInventory = (
    draftId: string,
    itemId: string,
    invItem: InventoryItem
  ) => {
    const targetDraft = draftInvoices.find(d => d.id === draftId);
    const {price}=targetDraft?effectiveDraftPrice(invItem,targetDraft)
      :getItemPriceForCustomer(invItem);
    const existing=targetDraft?.items.find(i=>i.id===itemId);
    const selectedSame=existing?.matchedInventoryId===invItem.id;
    const explicitPrice=selectedSame&&existing&&!isCatalogPricedDraftItem(existing);
    if(!existing)return;
    const dimensionPlan=planExcelDraftMeasurements(existing,invItem);
    handleUpdateItem(draftId,itemId,{
      itemCode:invItem.code,
      itemName:invItem.name,
      unit:invItem.unit,
      ...dimensionPlan,
      ...(!explicitPrice?{unitPrice:price,priceOrigin:'catalog' as const}:{}),
      matchedInventoryId:invItem.id,
      matchedInventoryName:invItem.name
    });
    setActiveItemAutocompleteIdx(null);
  };

  // Open/close measurements on the same draft line. Only confirmed
  // square-metre units calculate quantity from dimensions; poster sizes and
  // piece measurements remain descriptive and cannot inflate stock.
  const handleToggleDraftDimensions=(draftId:string,item:DraftInvoiceItem)=>{
    const catalog=inventory.find(i=>i.id===item.matchedInventoryId);
    const open=!(item.dimensionsExpanded||item.hasDimensions);
    if(!open){
      // Revert an UNCONFIRMED preview to its original piece/count amount.
      // Do not leave a provisional area in the draft as if it were verified.
      handleUpdateItem(draftId,item.id,{
        dimensionsExpanded:false,hasDimensions:false,
        ...(item.measurementNeedsConfirmation?
          {quantity:Number(item.count)||1}:{}),
        measurementNeedsConfirmation:false,measurementsConfirmed:false
      });
      return;
    }
    if(!catalog){
      handleUpdateItem(draftId,item.id,{
        dimensionsExpanded:true,hasDimensions:false,
        measurementNeedsConfirmation:false,measurementsConfirmed:false
      });
      return;
    }
    handleUpdateItem(draftId,item.id,planExcelDraftMeasurements(item,catalog));
  };

  const handleConfirmDraftDimensions=(draftId:string,item:DraftInvoiceItem)=>{
    const catalog=inventory.find(i=>i.id===item.matchedInventoryId);
    if(!catalog){
      setStatusMessage({type:'error',text:'اختر بطاقة الصنف المسجل قبل تأكيد مقاسه.'});
      return;
    }
    try{
      handleUpdateItem(draftId,item.id,
        confirmExcelDraftAreaMeasurements(item,catalog));
    }catch(error){
      setStatusMessage({type:'error',text:String(error)});
    }
  };

  // Save attachments for an item
  const handleSaveItemAttachments = (attachments: LineAttachment[]) => {
    if (!activeItemForAttachments) return;
    handleUpdateItem(activeItemForAttachments.draftId, activeItemForAttachments.itemId, {
      attachments
    });
    setActiveItemForAttachments(null);
  };

  const handleEditDraftInCashier=(draft:MultiItemDraftInvoice)=>{
    if(!vaultReady||vaultProblem){
      setStatusMessage({type:'error',text:'مخزن المسودات غير جاهز؛ لم نفتح فاتورة جديدة.'});
      return;
    }
    const current=currentDraftsRef.current.find(d=>d.id===draft.id);
    if(!current){
      setStatusMessage({type:'error',text:'المسودة لم تعد موجودة. أعد فتح قائمة المسودات.'});
      return;
    }
    requestCashier({
      operation:'sale',excelDraft:current,
      excelDraftIndex:currentDraftsRef.current.findIndex(d=>d.id===current.id),
      excelDraftTotal:currentDraftsRef.current.length
    },setActiveTab,hasPermission('view_pos'));
  };

  // Approve single draft invoice as real POS Sale (updates inventory, treasuries, journal, party balance, next invoice sequence, removes from drafts)
  const postingDraftsRef=useRef(new Set<string>());
  const postingPersistenceFaultRef=useRef(false);
  const handleApproveDraft = async (
    draft: MultiItemDraftInvoice, moveToNext = true
  ) => {
    if(!vaultReady||vaultProblem||postingPersistenceFaultRef.current){
      setStatusMessage({type:'error',text:'الحفظ المحلي للمسودات غير جاهز. لا يمكن اعتماد فاتورة قبل تأمين المسودات.'});
      return null;
    }
    if (!draft) {
      setStatusMessage({ type: 'error', text: 'خطأ: لم يتم العثور على بيانات المسودة.' });
      return null;
    }

    if(postingDraftsRef.current.has(draft.id))return null;
    if(!secureLoginEnabled()){
      setStatusMessage({type:'error',
        text:'لا يمكن ترحيل مسودات Excel مالية خارج مسار PostgreSQL الذرّي. فعّل خدمة المزامنة الموثقة، وستبقى المسودة محفوظة للمراجعة.'});
      return null;
    }
    postingDraftsRef.current.add(draft.id);
    try {
      if(draft.matchedTreasuryStatus==='review')throw Error('لم تتم مطابقة صندوق الدفع المستورد: '+(draft.paymentTreasury||draft.sourcePaymentMethod||draft.paymentNotes||'')+'؛ اختر الحساب الصحيح أو حدّد أن الفاتورة آجلة.');
      const safeItems = Array.isArray(draft.items) ? draft.items : [];
      if (safeItems.length === 0) {
        setStatusMessage({ type: 'error', text: 'لا يمكن اعتماد فاتورة فارغة لا تحتوي على أي بنود أو أصناف.' });
        return null;
      }
      const requestedType=draft.counterpartyType||'customer';
      const registeredAccount=requestedType==='employee'
        ?employees.find(e=>e.id===draft.customerId)
        :parties.find(p=>p.id===draft.customerId&&!p.isSubCustomer&&
          (requestedType==='customer'?(p.type==='customer'||p.type==='both'):
            (p.type==='supplier'||p.type==='both')));
      if(!registeredAccount){
        setStatusMessage({type:'error',text:'لم يتم تحديد رقم حساب صحيح للعميل/المورد/الموظف. اختر حسابًا مسجلًا في خانة الاسم قبل اعتماد الفاتورة.'});
        return null;
      }
      if(draft.sourceDescription){
        if(draft.matchedPartyStatus==='fuzzy' &&
          normalizeArabicText(draft.originalCustomerName||'')!==normalizeArabicText(draft.customerName) &&
          !window.confirm('تأكيد مطابقة الزبون قبل اعتماد الفاتورة: اسم Excel «'+
            (draft.originalCustomerName||'')+'» تمت مطابقته مع الحساب «'+draft.customerName+
            '». هل تأكدت أنه الزبون الصحيح؟'))return null;
        const original=draft.sourceTotalAmount;
        if(original!==undefined&&original>0&&Math.abs((Number(draft.totalAmount)||0)-original)>0.01){
          setStatusMessage({type:'error',
            text:`مبلغ Excel الأصلي ${original.toFixed(2)} لا يساوي مجموع البنود ${draft.totalAmount.toFixed(2)}. وزّع المبلغ وراجع الأسعار أولاً.`});
          return null;
        }
        // Unconfirmed area units are not approvable with a generic yes/no:
        // they require the explicit item-level metre confirmation first.
        if(safeItems.some(it=>getExcelDraftActionableReview(it)==='measure')){
          setStatusMessage({type:'error',text:
            'يوجد مقاس مساحي غير مؤكد. راجع الطول والعرض بالمتر واضغط «تأكيد بالمتر» قبل اعتماد الفاتورة.'});
          return null;
        }
        const uncertain=safeItems.filter(it=>
          ['item','count'].includes(getExcelDraftActionableReview(it)||''));
        if(uncertain.length&&!window.confirm(
          `يوجد ${uncertain.length} بند يحتاج اختيار صنف أو تأكيد عدد. هل راجعته وتريد المتابعة؟`
        ))return null;
      }

      const subtotal = safeItems.reduce((sum, it) => sum + (Number(it.totalAmount) || 0), 0);
      let discountVal = 0;
      if (draft.discount && draft.discount > 0) {
        if (draft.discountType === 'percent') {
          discountVal = Number(((subtotal * draft.discount) / 100).toFixed(2));
        } else {
          discountVal = Number(Math.min(subtotal, draft.discount).toFixed(2));
        }
      }
      const netTotal = Math.max(0, Number((subtotal - discountVal).toFixed(2)));

      // The same net total displayed in this editor supplies the imported full payment.
      draft=syncExcelAutoPayment({...draft,totalAmount:netTotal});
      const invoiceRate=draft.currency==='ILS'||!draft.currency?1:(draft.exchangeRate||1);
      const cRate = draft.cashCurrency==='ILS'||!draft.cashCurrency?1:draft.cashExchangeRate && draft.cashExchangeRate > 0 ? draft.cashExchangeRate : 1.0;
      const bRate = draft.bankCurrency==='ILS'||!draft.bankCurrency?1:draft.bankExchangeRate && draft.bankExchangeRate > 0 ? draft.bankExchangeRate : 1.0;
      const rawCash = parseFloat(draft.cashAmount || '') || 0;
      const rawBank = parseFloat(draft.bankAmount || '') || 0;
      const cashPaidBase = Number((rawCash * cRate).toFixed(2));
      const bankPaidBase = Number((rawBank * bRate).toFixed(2));
      if(rawBank>0&&!treasuries.some(t=>t.accountCode===draft.bankTreasuryCode&&t.type!=='cash_box'&&t.status==='active'))throw Error('اختر صندوق الدفع البنكي الصحيح قبل الاعتماد.');
      const totalPaid = Number((cashPaidBase + bankPaidBase).toFixed(2));

      // في حال لم يدخل مبلغ في النقدي أو البنكي تحفظ الفاتورة كأجل (دين على الزبون)
      const isZeroPayment = rawCash <= 0 && rawBank <= 0;
      const effectivePaymentMethod: PaymentMethod = isZeroPayment
        ? 'credit'
        : (rawCash > 0 ? 'cash' : 'bank_transfer');

      // Build PosSaleItems
      const posItems = safeItems.map((it, idx) => {
        const finalName = (it.itemName || '').trim() || it.matchedInventoryName || (it.notes || '').trim() || `بند مطبوعات #${idx + 1}`;

        let invItem = inventory.find(
          i =>
            (it.itemCode && (i.code || '').toLowerCase() === it.itemCode.toLowerCase()) ||
            (it.matchedInventoryId && i.id === it.matchedInventoryId) ||
            ((i.name || '').trim().toLowerCase() === finalName.toLowerCase())
        );

        if (!invItem) {
          // Atomic stock and cost journal updates require an authoritative
          // existing inventory record. Never invent a 1,000-unit product from
          // an Excel description and then post against a phantom item.
          throw Error('لا يمكن اعتماد صنف غير مطابق للمخزون: '+finalName+
            '. اختر صنفاً موجوداً من القائمة أو أضفه إلى دليل الأصناف أولاً. المسودة لم تُحذف.');
        }

        const postingDimensions=prepareExcelDraftPosDimensions(
          it,invItem,Boolean(draft.sourceDescription||draft.rawRowCells?.length)
        );
        // Fail BEFORE calling createPosSale. Its dimensional quantity formula
        // would otherwise recompute 70 × 100 as 7,000 and post that amount
        // even though the draft preview showed an ordinary 15-piece job.
        if(draft.sourceDescription||draft.rawRowCells?.length)
          checkExcelDraftLinePosting(it,postingDimensions.quantity);
        return {
          item: invItem,
          ...postingDimensions,
          unitPrice: it.unitPrice || 0,
          discount: 0,
          total: it.totalAmount || 0,
          notes: it.notes || it.sourceText || '',
          attachments: it.attachments || []
        };
      });

      // Never invent or silently reclassify an imported account. All three
      // POS counterparty types must use the exact verified registered ID.
      const customerParty=registeredAccount;

      // Local/offline drafts must use temporary numbers until confirmed and allocated by central cloud transaction


      // Date resolution: strictly take and parse invoice date from imported file
      const finalInvoiceDate = parseAnyDate(draft.date);

      // One verified sale + journals + inventory + customer balance in
      // ONE durable local outbox command and ONE PostgreSQL transaction.
      // Do not call createPosSale: its legacy path posts these separately.
      const postingResult=await postPosSaleOnline(
        posItems,
        customerParty.name,
        effectivePaymentMethod,
        customerParty.id,
        draft.notes || '',
        {
          date: finalInvoiceDate,
          overallDiscount: discountVal,
          paidAmount: isZeroPayment ? 0 : Number((totalPaid/invoiceRate).toFixed(2)),
          subCustomerId: draft.subCustomerId,
          subCustomerName: (draft.subCustomerName || '').trim() || undefined,
          subCustomerPhone: draft.subCustomerPhone,
          currency: draft.currency || 'ILS',
          currencySymbol: draft.currencySymbol || '₪',
          exchangeRate: draft.exchangeRate || 1.0,
          cashPaidAmount: isZeroPayment ? 0 : (rawCash > 0 ? rawCash : cashPaidBase),
          cashCurrency: draft.cashCurrency || 'ILS',
          cashExchangeRate: cRate,
          cashTreasuryCode: 'CASH-1101',
          bankPaidAmount: isZeroPayment ? 0 : (rawBank > 0 ? rawBank : bankPaidBase),
          bankCurrency: draft.bankCurrency || 'ILS',
          bankExchangeRate: bRate,
          bankTreasuryCode: draft.bankTreasuryCode || '',
          paymentNotes: draft.paymentNotes,
          userId: currentUser?.id,
          userName: currentUser?.name || currentUser?.fullName || 'مدير النظام',
          workflowStatus: 'new',
          counterpartyType:requestedType,
          counterpartyId:customerParty.id,
          posDraftId: draft.id
        }
      );
      if(!postingResult.success||!postingResult.invoice)
        throw Error(postingResult.error||'POS_ATOMIC_POSTING_DRAFT_NOT_SAVED');
      const savedInvoice=postingResult.invoice;
      const registeredInvoiceNumber=savedInvoice.invoiceNumber;

      // (Sequence storage removed to prevent numbering jumps)

      // تعليم وتظليل أسطر كشف الإدخال اليومي المعتمدة فوراً وتوثيق رقم الفاتورة
      if (draft.sourceDailyDate && draft.sourceDailyRowIds && draft.sourceDailyRowIds.length > 0) {
        markDailyEntryRowsApprovedInStorage(
          draft.sourceDailyDate,
          draft.sourceDailyRowIds,
          savedInvoice.id,
          registeredInvoiceNumber
        );
        if (markDailyEntryRowsApproved) {
          markDailyEntryRowsApproved(
            draft.sourceDailyDate,
            draft.sourceDailyRowIds,
            savedInvoice.id,
            registeredInvoiceNumber
          );
        }
      }

      // Save both the approved source row receipt and its draft removal in
      // one pinned-profile snapshot. A full LocalStorage does not cause a
      // second invoice to be generated the next time Excel is read.
      const next=currentDraftsRef.current.filter(d=>d.id!==draft.id);
      const updatedLedger=draft.sourceOneDriveRowKey?
        recordCreatedOneDriveInvoice(vaultLedger.current,draft,savedInvoice.id):
        vaultLedger.current;
      try{
        await saveDraftSnapshot(next,updatedLedger);
      }catch(error){
        postingPersistenceFaultRef.current=true;
        console.error('EXCEL_APPROVED_RECEIPT_NOT_SAVED',error);
        setVaultProblem('الفاتورة أنشئت محاسبيًا، لكن تعذّر تثبيت سجل مسودات Excel. '+
          'توقف الاعتماد حتى مراجعة رقم الفاتورة في سجل المبيعات، منعًا للتكرار.');
        setStatusMessage({type:'error',text:'الفاتورة '+registeredInvoiceNumber+
          ' أُنشئت، لكن حفظ سجل منع التكرار فشل. لا تعتمد هذه المسودة مرة أخرى؛ راجع سجل المبيعات.'});
        return savedInvoice;
      }
      currentDraftsRef.current=next;
      setDraftInvoices(next);

      try {
        posSound.playCashDrawer();
      } catch (e) {
        console.error(e);
      }

      // After an explicit posting via the separate "اعتماد وحفظ" action,
      // the confirmed sale can still be opened for a later audited edit.
      // The pre-posting review button never reaches this section.
      setStatusMessage({
        type: 'success',
        text: `تم اعتماد وحفظ الفاتورة (${registeredInvoiceNumber} - ${customerParty.name}) كفاتورة كاشير فعلية وحذفها من المسودات!`,
        action: savedInvoice ? {
          label: '✏️ تعديل الفاتورة في شاشة الكاشير',
          onClick: () => {
            setEditingPosInvoiceId(savedInvoice.id);
            setActiveTab('pos');
          }
        } : undefined
      });

      if (moveToNext) {
        if (draftInvoices.length <= 1) {
          setViewMode('table');
          setActiveDraftIndex(0);
          setStatusMessage({
            type: 'success',
            text: 'تهانينا! تم اعتماد وحفظ كافة المسودات في الطابور بالكامل كفواتير كاشير رسمية!',
            action: savedInvoice ? {
              label: 'تعديل الفاتورة في شاشة الكاشير ➔',
              onClick: () => {
                setEditingPosInvoiceId(savedInvoice.id);
                setActiveTab('pos');
              }
            } : undefined
          });
        } else {
          setActiveDraftIndex(prevIdx => {
            const remainingCount = draftInvoices.length - 1;
            if (prevIdx >= remainingCount) {
              return Math.max(0, remainingCount - 1);
            }
            return prevIdx;
          });
        }
      }

      return savedInvoice;
    } catch (err: any) {
      console.error("Error creating POS Sale from draft approval:", err);
      setStatusMessage({
        type: 'error',
        text: `خطأ أثناء اعتماد الفاتورة: ${err?.message || err || 'يرجى التحقق من المدخلات'}`
      });
      return null;
    }finally{
      postingDraftsRef.current.delete(draft.id);
    }
  };

  // Keyboard shortcut listener for Ctrl+Enter
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (viewMode === 'dedicated_invoice' && currentDraft) {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          handleApproveDraft(currentDraft, true);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [viewMode, currentDraft, draftInvoices]);

  // Helper to render Top Blue Header Bar for Draft Invoices (Dark Blue Header & Collapsible Accordion)
  const renderDraftTopHeaderBar = (
    draft: MultiItemDraftInvoice,
    indexDisplay: number,
    isCollapsed?: boolean,
    onToggleCollapse?: () => void,
    customHeaderBg?: string,
    customBadgeBg?: string
  ) => {
    const isFromExcel = Boolean(draft.rawHeaders || draft.rawRowCells || draft.items[0]?.rawCells);
    const headerBgClass = customHeaderBg || 'bg-[#183457] text-white border border-[#0f2845]';
    const badgeBgClass = customBadgeBg || 'bg-blue-600 text-white';
    const targetType=draft.counterpartyType||'customer';
    const matchingAccounts=accountsForDraft(targetType);
    const selectedAccount=matchingAccounts.find(p=>p.id===draft.customerId);

    return (
      <div className={`${headerBgClass} p-3 rounded-2xl flex flex-wrap items-center justify-between gap-3 sm:gap-4 shadow-md transition-all`}>
        {/* Left Side: Target Type Toggle Button + Customer Autocomplete + SubCustomer + Date */}
        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 text-xs flex-1 min-w-0">
          {/* Draft Queue Badge */}
          <div className="flex items-center gap-1.5 bg-[#0e2138]/90 px-3 py-1.5 rounded-xl border border-white/20 shrink-0">
            <span className={`w-6 h-6 rounded-full ${badgeBgClass} text-xs font-black flex items-center justify-center font-mono shadow-2xs`}>
              {indexDisplay}
            </span>
            <span className="font-bold text-xs text-slate-100">مسودة فاتورة</span>
          </div>

          {/* Excel Source Badge (الاكتفاء بأيقونة إكسل الخضراء المميزة فقط دون كتابة) */}
          {isFromExcel && (
            <span 
              className="p-1.5 bg-emerald-500/20 border border-emerald-400/60 text-emerald-300 rounded-xl flex items-center justify-center shrink-0 shadow-2xs"
              title="مستورد من ملف Excel / OneDrive"
            >
              <FileSpreadsheet className="w-4.5 h-4.5 text-emerald-400" />
            </span>
          )}

          {draft.sourceDescription&&draft.sourceTotalAmount!==undefined&&
            Math.abs((draft.totalAmount||0)-draft.sourceTotalAmount)>0.01&&(
              <span className="px-2 py-1 bg-amber-100 text-amber-900 border border-amber-400 rounded-md text-xs font-bold"
                title="الاستيراد لا يوزع المبلغ الأصلي على بنود مجهولة الأسعار">
                غير موزع: {(draft.sourceTotalAmount-draft.totalAmount).toFixed(2)} ₪
              </span>
          )}
          {draft.sourceDescription&&draft.matchedPartyStatus==='fuzzy'&&(
            <span className="px-2 py-1 bg-amber-100 text-amber-900 rounded-md text-xs"
              title={`الاسم الأصلي: ${draft.originalCustomerName||draft.customerName}`}>
              زبون مطابق جزئيًا — تأكيد عند الاعتماد
            </span>
          )}

          {/* Compact Summary Badges when Collapsed (عند ضب المسودة) */}
          {isCollapsed && (
            <div className="flex items-center gap-2 bg-black/40 border border-white/20 px-3 py-1.5 rounded-xl shrink-0 shadow-inner">
              <span className="font-bold text-amber-300 text-xs flex items-center gap-1">
                📦 <strong className="font-mono text-white text-xs">{draft.items.length}</strong> أصناف
              </span>
              <span className="text-white/30">|</span>
              <span className="font-mono font-black text-emerald-300 text-xs">
                ₪ {draft.totalAmount.toFixed(2)}
              </span>
            </div>
          )}

          {/* 1. Target Type Toggle Button (حذف كلمة الطرف والإبقاء على أيقونة التبديل فقط) */}
          <div className="flex items-center bg-[#0e2138]/90 p-1.5 rounded-xl border border-white/20 shrink-0">
            <button
              type="button"
              onClick={() => {
                const types:('customer'|'supplier'|'employee')[]=['customer','supplier','employee'];
                const nextType=types[(types.indexOf(targetType)+1)%types.length];
                handleUpdateDraft(draft.id,{
                  counterpartyType:nextType,customerId:undefined,customerName:'',
                  customerPhone:undefined,matchedPartyStatus:'none',
                  customerMatchCandidates:[],
                  subCustomerId:undefined,subCustomerName:'',subCustomerPhone:undefined
                });
              }}
              className="bg-blue-600 hover:bg-blue-500 text-white rounded-xl p-1.5 transition flex items-center justify-center cursor-pointer shadow-2xs select-none active:scale-95"
              title={`تبديل نوع الحساب (الحالي: ${targetType==='customer'?'عميل':targetType==='supplier'?'مورد':'موظف'})`}
            >
              <RefreshCw className="w-3.5 h-3.5 text-white" />
            </button>
            <span className="px-1 text-[10px] font-black text-white">
              {targetType==='customer'?'عميل':targetType==='supplier'?'مورد':'موظف'}
            </span>
          </div>

          {/* 2. Main Customer Autocomplete Search Input (تكبير اسم الزبون الرئيسي) */}
          <div className="w-48 sm:w-60 min-w-[190px] shrink-0">
            <PosCustomerSearchInput
              customers={matchingAccounts}
              selectedCustomerId={draft.customerId || ''}
              customerName={draft.customerName || ''}
              customerCode={selectedAccount?.code}
              enableNearestSuggestions
              onSelectCustomer={party => {
                handleUpdateDraft(draft.id, {
                  customerId: party.id,
                  customerName: party.name,
                  counterpartyType:targetType,
                  matchedPartyStatus:'exact',
                  customerPhone: party.phone || draft.customerPhone
                });
              }}
              onChangeCustomerName={name => {
                // The active input is the only selector: resolve unique full
                // names, codes and family names while typing. Ambiguous values
                // stay editable until a user picks a dropdown result.
                const result=resolveRegisteredNameInput(name,matchingAccounts,true);
                const match=result.match;
                handleUpdateDraft(draft.id,match
                  ? {customerId:match.id,customerName:name,
                      customerPhone:matchingAccounts.find(p=>p.id===match.id)?.phone||'',
                      matchedPartyStatus:result.status,
                      counterpartyType:targetType}
                  : {customerName:name,customerId:undefined,
                      matchedPartyStatus:'none',counterpartyType:targetType,
                      customerMatchCandidates:result.suggestions.map(p=>({id:p.id,name:p.name,score:p.score}))});
              }}
              placeholder={
                targetType === 'customer'
                  ? "ابحث باسم الزبون الرئيسي..."
                  : targetType === 'supplier'
                  ? "ابحث باسم المورد الرئيسي..."
                  : "ابحث باسم الموظف الرئيسي..."
              }
              clearOnFocus={false}
            />
          </div>
          <span className={"shrink-0 rounded-md px-2 py-1 font-mono text-[10px] font-bold "+(selectedAccount?"bg-emerald-100 text-emerald-900":"bg-amber-100 text-amber-900")}
            title={selectedAccount?"رقم الحساب المسجل الذي ستُربط به الفاتورة":"لم يتم اختيار حساب مسجل"}>
            {selectedAccount?('رقم '+(targetType==='customer'?'العميل':targetType==='supplier'?'المورد':'الموظف')+': '+selectedAccount.code):'لم يُحدد رقم حساب'}
          </span>

          {draft.sourceDescription&&draft.matchedPartyStatus==='none'&&(
            <span className="text-[10px] text-amber-200" title="عدّل الاسم في نفس الخانة، أو اختر الاسم الصحيح من قائمة البحث فيها">
              الزبون غير مطابق — عدّل الاسم في الخانة أعلاه
            </span>
          )}

          {/* 3. Sub-Customer Name Input (تكبير اسم الزبون الفرعي) */}
          <div className="flex items-center gap-1.5 bg-amber-50/95 border border-amber-400 px-3 py-1.5 rounded-xl text-xs w-48 sm:w-60 min-w-[190px] shrink-0 shadow-2xs">
            <Building2 className="w-4 h-4 text-amber-800 shrink-0" />
            <input
              type="text"
              value={draft.subCustomerName || ''}
              onChange={e => handleUpdateDraft(draft.id, { subCustomerName: e.target.value })}
              placeholder="اسم الزبون الفرعي..."
              className="w-full bg-transparent text-xs sm:text-sm font-black text-slate-900 outline-none placeholder:text-amber-800/60"
            />
          </div>

          {/* 4. Date Input (مساحة واسعة ومنفصلة للتاريخ) */}
          <div className="flex items-center gap-1.5 bg-white border border-slate-300 px-3 py-1.5 rounded-xl text-xs w-40 sm:w-44 min-w-[150px] shrink-0 shadow-2xs">
            <Calendar className="w-4 h-4 text-blue-600 shrink-0" />
            <input
              type="date"
              value={parseAnyDate(draft.date)}
              onChange={e => handleUpdateDraft(draft.id, { date: parseAnyDate(e.target.value) })}
              className="w-full bg-transparent text-xs font-mono font-black text-slate-900 outline-none cursor-pointer"
            />
          </div>

          {/* 5. Special Prices Button */}
          {targetType==='customer'&&selectedAccount&&currentSelectedParty && (
            <button
              type="button"
              onClick={() => setIsSpecialPricesModalOpen(true)}
              className="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/60 text-amber-300 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shrink-0 shadow-2xs"
              title="تحديد أو عرض الأسعار الخاصة بهذا العميل"
            >
              <DollarSign className="w-4 h-4 text-amber-400" />
              <span>الأسعار الخاصة</span>
            </button>
          )}
        </div>

        {/* Two invoice actions, both use the same source draft. */}
        <div className="flex items-center gap-2 shrink-0">
          <button type="button"
            onClick={()=>handleEditDraftInCashier(draft)}
            className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-bold flex items-center gap-1"
            title="فتح مسودة في الكاشير كفاتورة جديدة بلا رقم، تُرقّم فقط بعد الحفظ">
            <Edit3 className="w-3.5 h-3.5" />
            <span>تعديل في الكاشير</span>
          </button>
          <button type="button"
            onClick={()=>void handleApproveDraft(draft,true)}
            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold flex items-center gap-1"
            title="اعتماد مباشر عبر المسار المالي الذري ثم الانتقال للمسودة التالية">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>اعتماد مباشر</span>
          </button>

          {/* Delete Button */}
          <button
            type="button"
            onClick={() => {
              if (window.confirm('هل تريد حذف هذه المسودة من الطابور؟')) {
                setDraftInvoices(prev => prev.filter(d => d.id !== draft.id));
              }
            }}
            className="p-1.5 text-slate-300 hover:text-rose-400 hover:bg-black/30 rounded-lg transition cursor-pointer"
            title="حذف المسودة"
          >
            <Trash2 className="w-4 h-4" />
          </button>

          {/* Collapsible Accordion Toggle Button (زر ضب وتوسيع المسودة - الاكتفاء بالسهم فقط) */}
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className={`p-1.5 rounded-xl transition cursor-pointer shadow-2xs select-none active:scale-95 flex items-center justify-center ${
                isCollapsed
                  ? 'bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold border border-amber-300 animate-pulse'
                  : 'bg-white/15 hover:bg-white/25 text-white border border-white/20'
              }`}
              title={isCollapsed ? 'توسيع عرض تفاصيل وأصناف الفاتورة' : 'ضب الفاتورة لتصغير الحجم'}
            >
              {isCollapsed ? (
                <ChevronDown className="w-5 h-5 text-slate-950 font-black" />
              ) : (
                <ChevronUp className="w-5 h-5 text-white animate-bounce-slow" />
              )}
            </button>
          )}
        </div>
      </div>
    );
  };

  if(!vaultReady)return (
    <div className="w-full rounded-xl border border-amber-300 bg-amber-50 p-5 text-right space-y-2" dir="rtl">
      <h3 className="font-black text-amber-900">فحص سلامة حفظ مسودات Excel</h3>
      <p className="text-sm text-amber-900">
        {vaultProblem||'جارٍ فتح النسخة المحفوظة للمسودات وسجلات الاستيراد قبل السماح بأي تعديل...'}
      </p>
      <p className="text-xs text-amber-800">
        لن نحذف قاعدة البيانات أو إعدادات المتصفح. لا تستخدم مسح بيانات الموقع لمعالجة امتلاء المساحة.
      </p>
    </div>
  );
  return (
    <div className="w-full px-2 sm:px-4 py-2 sm:py-3 space-y-3 font-sans text-slate-800" dir="rtl">
      {quotaNotice&&
        <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-950">
          {quotaNotice} المسودات تُحفظ في مخزن مستقل عن LocalStorage، بعد تأكيد الحفظ.
        </p>}
      {vaultProblem&&
        <p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-3 text-xs font-bold text-red-900">
          {vaultProblem}
        </p>}
      <div className="flex flex-wrap justify-between gap-2 text-[11px] text-slate-600 border rounded-lg px-3 py-2 bg-slate-50">
        <span>مصدر حفظ المسودات الفعلي: <strong>{vaultKind==='desktop'?
          'ملفات محلية مثبتة على ويندوز':'IndexedDB داخل المتصفح'}</strong></span>
        <span>حالة المخزن: <strong>{vaultProblem?'تعذر الحفظ':vaultReady?'جاهز':'جار التحقق'}</strong></span>
        <span>رقم مراجعة البيانات: {vaultRevision.current}</span>
      </div>
      {/* 1. Header Banner & Action Bar */}
      <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-700 text-white flex items-center justify-center font-bold shadow-md shadow-emerald-700/20 shrink-0">
            <FileSpreadsheet className="w-6 h-6 text-emerald-100" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                إدارة واستيراد مسودات فواتير Excel و OneDrive
              </h2>
              <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-300 font-bold px-2 py-0.5 rounded-full">
                كاشير سريع متكامل
              </span>
            </div>
          </div>
        </div>

        {/* Stats & Quick Navigation (العنوان وجنبه التفاصيل سطر واحد) */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="bg-slate-50 px-3.5 py-1.5 rounded-xl border border-slate-200 text-xs flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500 font-bold">المسودات:</span>
              <strong className="text-slate-800 font-mono font-bold">{draftInvoices.length} مسودة</strong>
            </div>
            <div className="h-5 w-px bg-slate-300" />
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500 font-bold">المبلغ الإجمالي:</span>
              <strong className="text-emerald-700 font-mono font-black text-sm">
                {totalDraftsAmount.toLocaleString('en-US')} {settings.currency}
              </strong>
            </div>
          </div>

          <button
            type="button"
            onClick={handleAddNewDraftInvoice}
            className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>+ فاتورة مسودة جديدة</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('pos')}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-xs"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>شاشة الكاشير</span>
          </button>
        </div>
      </div>

      {/* 2. Inline feedback only — never overlay the navigation */}
      {statusMessage && (
        <>
          {/* Inline Feedback Banner */}
          <div
            role={statusMessage.type === "error" ? "alert" : "status"}
            className={`p-3 rounded-xl text-xs flex items-center justify-between shadow-2xs ${
              statusMessage.type === 'success'
                ? 'bg-emerald-600 text-white'
                : statusMessage.type === 'error'
                ? 'bg-rose-600 text-white'
                : 'bg-blue-600 text-white'
            }`}
          >
            <div className="flex items-center gap-2 font-medium flex-wrap">
              {statusMessage.type === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
              {statusMessage.type === 'error' && <AlertCircle className="w-4 h-4 shrink-0" />}
              {statusMessage.type === 'info' && <RefreshCw className="w-4 h-4 animate-spin shrink-0" />}
              <span>{statusMessage.text}</span>

              {statusMessage.action && (
                <button
                  type="button"
                  onClick={() => {
                    statusMessage.action?.onClick();
                    setStatusMessage(null);
                  }}
                  className="mr-2 px-3 py-0.5 bg-white text-emerald-900 hover:bg-emerald-50 rounded-lg text-xs font-black shadow-xs transition cursor-pointer flex items-center gap-1 active:scale-95"
                >
                  <Edit3 className="w-3.5 h-3.5 text-emerald-700" />
                  <span>{statusMessage.action.label}</span>
                </button>
              )}
            </div>
            <button onClick={() => setStatusMessage(null)} className="text-white/80 hover:text-white cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </>
      )}

      {/* ========================================================================= */}
      {/* VIEW MODE 1: DEDICATED FULL INVOICE SCREEN (المراجعة الفردية العريضة) */}
      {/* ========================================================================= */}
      {viewMode === 'dedicated_invoice' && currentDraft ? (
        <div className="bg-white rounded-2xl border border-slate-300 shadow-md overflow-hidden flex flex-col space-y-3.5 p-3 sm:p-4">
          {/* Step Navigation Bar */}
          <div className="bg-slate-900 text-white p-3 rounded-xl flex flex-wrap items-center justify-between gap-3 shrink-0 shadow-xs">
            <div className="flex items-center gap-3">
              <span className="text-xs font-bold text-slate-300">مسودة الفاتورة:</span>
              <span className="px-3 py-1 bg-blue-600 text-white rounded-lg text-xs font-black font-mono shadow-xs">
                {activeDraftIndex + 1} من {draftInvoices.length}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveDraftIndex(prev => Math.max(0, prev - 1))}
                disabled={activeDraftIndex === 0}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white rounded-lg text-xs font-bold flex items-center gap-1 transition cursor-pointer border border-slate-700"
              >
                <ChevronRight className="w-4 h-4" />
                <span>الفاتورة السابقة</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveDraftIndex(prev => (prev + 1) % Math.max(1,draftInvoices.length))}
                disabled={draftInvoices.length <= 1}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white rounded-lg text-xs font-bold flex items-center gap-1 transition cursor-pointer border border-slate-700"
              >
                <span>تخطي المسودة (تبقى محفوظة)</span>
                <ChevronLeft className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('daily_entry_sheet')}
                className="px-3 py-1.5 bg-blue-700 hover:bg-blue-600 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition border border-blue-600 cursor-pointer shadow-xs"
                title="الرجوع إلى كشف الإدخال اليومي لمشاهدة الأسطر المعتمدة والمظللة"
              >
                <CalendarCheck className="w-3.5 h-3.5" />
                <span>العودة للكشف اليومي 📅</span>
              </button>

              <button
                type="button"
                onClick={() => setViewMode('table')}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-bold flex items-center gap-1.5 transition border border-slate-700 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>عرض قائمة المسودات ({draftInvoices.length})</span>
              </button>
            </div>
          </div>

          {/* CARD 1: Top Blue Header Bar with Party Toggle & Search */}
          {renderDraftTopHeaderBar(currentDraft, activeDraftIndex + 1)}

          {/* CARD 2: EXACT 12 COLUMNS CASHIER TABLE */}
          <div className="bg-white rounded-xl p-3 border border-slate-300 shadow-2xs space-y-2">
            <div className="flex items-center justify-between text-xs font-black text-slate-900 border-b border-slate-200 pb-2">
              <div className="flex items-center gap-2">
                <Table className="w-4 h-4 text-blue-700" />
                <span>جدول بنود الفاتورة (الكاشير السريع) - {currentDraft.items.length} بنود</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleAddDeliveryServiceToDraft(currentDraft.id)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white shadow-2xs transition-colors cursor-pointer"
                  title="إضافة خدمة توصيل تلقائياً كبند في الفاتورة (تحديد الملاحظات والسعر فقط)"
                >
                  <Truck className="w-3.5 h-3.5" />
                  <span>+ خدمة توصيل</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAddItemToDraft(currentDraft.id)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs transition-colors cursor-pointer"
                  title="إضافة بند جديد (+)"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>+ بند جديد</span>
                </button>
              </div>
            </div>

            <div className="border border-[#94b8db] rounded-lg overflow-x-auto shadow-xs bg-white">
              <table className="w-full text-right border-collapse text-xs min-w-[980px]">
                <thead>
                  <tr className="bg-gradient-to-b from-[#dbe9f6] to-[#b8d3ec] text-[#0f2744] font-black border-b border-[#94b8db] select-none text-[12px]">
                    <th className="py-2 px-1 text-center w-10 border-l border-[#94b8db] font-bold text-slate-900">م</th>
                    <th className="py-2 px-2 border-l border-[#94b8db] w-56 sm:w-72 min-w-[220px]">اسم الصنف</th>
                    <th className="py-2 px-2 border-l border-[#94b8db] min-w-[160px]">البيان والملاحظات</th>
                    <th className="py-2 px-1 w-16 text-center border-l border-[#94b8db]">طول</th>
                    <th className="py-2 px-1 w-16 text-center border-l border-[#94b8db]">عرض</th>
                    <th className="py-2 px-1 w-16 text-center border-l border-[#94b8db]">عدد</th>
                    <th className="py-2 px-1 w-20 text-center border-l border-[#94b8db]">كمية</th>
                    <th className="py-2 px-1 w-20 text-center border-l border-[#94b8db]">السعر</th>
                    <th className="py-2 px-2 w-28 text-center border-l border-[#94b8db] bg-[#a9c9e8]">الإجمالي</th>
                    <th className="py-2 px-1 w-14 text-center border-l border-[#94b8db]">مرفق</th>
                    <th className="py-2 px-1 w-12 text-center">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#d4e4f4]">
                  {currentDraft.items.map((item, itIdx) => {
                    const invItem = inventory.find(
                      i => (item.itemCode && i.code?.toLowerCase() === item.itemCode.toLowerCase()) ||
                           (item.matchedInventoryId && i.id === item.matchedInventoryId) ||
                           i.name.trim().toLowerCase() === item.itemName.trim().toLowerCase()
                    );
                    const isDim=Boolean(item.dimensionsExpanded||item.hasDimensions);
                    const computeArea=isDim&&item.hasDimensions===true&&
                      (invItem?isSquareMeterUnit(invItem.unit,invItem.unitCalculationType):
                        isSquareMeterUnit(item.unit));

                    return (
                    <tr key={`excel-it-${item.id || itIdx}-${itIdx}`} className="hover:bg-blue-50/50 transition-colors">
                      <td className="p-1 text-center text-slate-800 font-mono font-black border-l border-[#d4e4f4]">
                        {itIdx + 1}
                      </td>

                      {/* Item Name Autocomplete */}
                      <td className="p-1 border-l border-[#d4e4f4]">
                        <ItemNameCellInput
                          draftId={currentDraft.id}
                          itemId={item.id}
                          itemName={item.itemName}
                          itemCode={item.itemCode}
                          itemUnit={item.unit}
                          matchedInventoryId={item.matchedInventoryId}
                          customerId={currentDraft.customerId}
                          inventory={inventory}
                          getItemPriceForCustomer={(item)=>effectiveDraftPrice(item,currentDraft)}
                          onUpdateItem={handleUpdateItem}
                          onSelectItem={handleSelectItemFromInventory}
                        />
                        <button type="button"
                          aria-label={(isDim?'إغلاق':'فتح')+' المقاسات للبند '+(itIdx+1)}
                          title={isDim?'إغلاق الطول والعرض والعدد مع إبقاء الكمية':'فتح الطول والعرض والعدد؛ المقاسات بالقطعة وصف فقط'}
                          onClick={()=>handleToggleDraftDimensions(currentDraft.id,item)}
                          className={"mt-0.5 inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold "+
                            (isDim?'border-blue-400 bg-blue-50 text-blue-800':'border-slate-300 bg-white text-slate-600')}>
                          <Ruler className="w-3 h-3" />{isDim?'إغلاق المقاسات':'فتح المقاسات'}
                        </button>
                        {getExcelDraftActionableReview(item)==='measure'&&(
                          <div role="status" className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-amber-900">
                            <span title="كمية المسودة وإجماليها محسوبان مؤقتًا. تأكد أن الطول والعرض بالمتر قبل اعتماد الفاتورة.">⚠ وحدة المقاس</span>
                            <button type="button" onClick={()=>handleConfirmDraftDimensions(currentDraft.id,item)}
                              className="rounded border border-amber-600 bg-amber-50 px-1 py-0.5 font-bold"
                              title="اعتماد الأبعاد الحالية بالمتر؛ يمنع الاعتماد المحاسبي قبل تأكيدها">تأكيد بالمتر</button>
                          </div>
                        )}
                        {getExcelDraftActionableReview(item)==='item'&&(
                          <span className="text-[10px] text-amber-700"
                            title="اختر صنفًا مسجلاً من القائمة قبل الاعتماد">⚠ اختر الصنف</span>
                        )}
                        {getExcelDraftActionableReview(item)==='count'&&(
                          <span className="text-[10px] text-amber-700"
                            title="العدد غير موجود في البيان الأصلي؛ راجع العدد">⚠ راجع العدد</span>
                        )}
                      </td>

                      {/* Notes */}
                      <td className="p-1 border-l border-[#d4e4f4]">
                        <input
                          type="text"
                          value={item.notes || ''}
                          onChange={e =>
                            handleUpdateItem(currentDraft.id, item.id, { notes: e.target.value })
                          }
                          placeholder="البيان والملاحظات..."
                          className="w-full p-1 bg-white border border-[#b8d3ec] hover:border-blue-400 focus:border-blue-600 rounded text-xs text-slate-700 outline-none"
                        />
                      </td>

                      {/* Length */}
                      <td className="p-1 border-l border-[#d4e4f4]">
                        {!isDim ? (
                          <div
                            className="w-full p-1 bg-slate-100 text-slate-500 rounded font-mono text-xs text-center font-bold select-none cursor-not-allowed flex items-center justify-center gap-0.5"
                            title="مغلق تلقائياً: الصنف لا يتطلب طولاً وعرضاً (الطول = 1)"
                          >
                            <Lock className="w-2.5 h-2.5 text-slate-400" />
                            <span>1</span>
                          </div>
                        ) : (
                          <input
                            type="number"
                            step="0.01"
                            value={item.length || ''}
                            onChange={e =>
                              handleUpdateItem(currentDraft.id, item.id, {
                                length: parseFloat(e.target.value) || 0
                              })
                            }
                            placeholder="-"
                            className="w-full p-1 bg-white border border-[#b8d3ec] rounded font-mono text-xs text-center outline-none"
                          />
                        )}
                      </td>

                      {/* Width */}
                      <td className="p-1 border-l border-[#d4e4f4]">
                        {!isDim ? (
                          <div
                            className="w-full p-1 bg-slate-100 text-slate-500 rounded font-mono text-xs text-center font-bold select-none cursor-not-allowed flex items-center justify-center gap-0.5"
                            title="مغلق تلقائياً: الصنف لا يتطلب طولاً وعرضاً (العرض = 1)"
                          >
                            <Lock className="w-2.5 h-2.5 text-slate-400" />
                            <span>1</span>
                          </div>
                        ) : (
                          <input
                            type="number"
                            step="0.01"
                            value={item.width || ''}
                            onChange={e =>
                              handleUpdateItem(currentDraft.id, item.id, {
                                width: parseFloat(e.target.value) || 0
                              })
                            }
                            placeholder="-"
                            className="w-full p-1 bg-white border border-[#b8d3ec] rounded font-mono text-xs text-center outline-none"
                          />
                        )}
                      </td>

                      {/* Count */}
                      <td className="p-1 border-l border-[#d4e4f4]">
                        {!isDim ? (
                          <div
                            className="w-full p-1 bg-slate-100 text-slate-700 rounded font-mono text-xs text-center font-bold select-none cursor-not-allowed flex items-center justify-center gap-0.5"
                            title="مغلق تلقائياً: العدد مطابق للكمية دائماً"
                          >
                            <Lock className="w-2.5 h-2.5 text-slate-400" />
                            <span>{item.quantity}</span>
                          </div>
                        ) : (
                          <input
                            type="number"
                            value={item.count || 1}
                            onChange={e =>
                              handleUpdateItem(currentDraft.id, item.id, {
                                count: parseInt(e.target.value, 10) || 1
                              })
                            }
                            className="w-full p-1 bg-white border border-[#b8d3ec] rounded font-mono text-xs text-center outline-none"
                          />
                        )}
                      </td>

                      {/* Quantity: read-only for explicit area calculations. */}
                      <td className="p-1 border-l border-[#d4e4f4]">
                        <input
                          type="number"
                          readOnly={computeArea}
                          title={computeArea?'الكمية محسوبة من الطول × العرض × العدد':'الكمية قابلة للكتابة مباشرة'}
                          step="0.01"
                          value={item.quantity}
                          onChange={e =>
                            handleUpdateItem(currentDraft.id, item.id, {
                              quantity: parseFloat(e.target.value) || 0
                            })
                          }
                          className="w-full p-1 bg-white border border-[#b8d3ec] rounded font-mono text-xs font-bold text-center text-blue-700 outline-none"
                        />
                      </td>

                      {/* Unit Price */}
                      <td className="p-1 border-l border-[#d4e4f4]">
                        <input
                          type="number"
                          step="0.01"
                          value={item.unitPrice}
                          onChange={e =>
                            handleUpdateItem(currentDraft.id, item.id, {
                              unitPrice: parseFloat(e.target.value) || 0
                            })
                          }
                          className="w-full p-1 bg-white border border-[#b8d3ec] rounded font-mono text-xs font-bold text-center text-slate-800 outline-none"
                        />
                      </td>

                      {/* Total */}
                      <td className="p-1 text-center font-mono font-black text-slate-900 bg-[#e3eef8] border-l border-[#d4e4f4] whitespace-nowrap">
                        ₪ {item.totalAmount.toFixed(2)}
                      </td>

                      {/* Attachments */}
                      <td className="p-1 text-center border-l border-[#d4e4f4]">
                        <button
                          type="button"
                          onClick={() =>
                            setActiveItemForAttachments({
                              draftId: currentDraft.id,
                              itemId: item.id,
                              itemName: item.itemName,
                              attachments: item.attachments || []
                            })
                          }
                          className={`p-1 rounded-md border flex items-center justify-center gap-0.5 mx-auto transition cursor-pointer ${
                            item.attachments && item.attachments.length > 0
                              ? 'bg-blue-50 text-blue-700 border-blue-300 font-bold'
                              : 'bg-white text-slate-400 border-slate-200 hover:text-blue-600 hover:border-blue-300'
                          }`}
                          title="المرفقات والملفات الخاصة بهذا البند"
                        >
                          <Paperclip className="w-3.5 h-3.5" />
                          {item.attachments && item.attachments.length > 0 && (
                            <span className="text-[10px] font-mono font-black">{item.attachments.length}</span>
                          )}
                        </button>
                      </td>

                      {/* Delete & Add New Item Action Cell */}
                      <td className="p-1 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleRemoveItemFromDraft(currentDraft.id, item.id)}
                            className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded transition cursor-pointer"
                            title="حذف هذا البند"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>

                          {/* زر (+) الصغير والأنيق في طرف أخر بند لإضافة بند جديد */}
                          {itIdx === currentDraft.items.length - 1 && (
                            <button
                              type="button"
                              onClick={() => handleAddItemToDraft(currentDraft.id)}
                              className="p-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md shadow-2xs transition cursor-pointer flex items-center justify-center active:scale-95"
                              title="إضافة بند جديد للفاتورة (+)"
                            >
                              <Plus className="w-3.5 h-3.5 font-bold" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                </tbody>
              </table>
            </div>
          </div>

          {/* CARD 2.5: LIVE EXCEL PREVIEW CARD UNDER INVOICE (صورة الجدول المستورد داخل ستروك ذهبي غامق وسميك بدون كتابة) */}
          {(currentDraft.rawHeaders || currentDraft.rawRowCells || currentDraft.items[0]?.rawCells) && (
            <div className="bg-amber-50/90 border-4 border-amber-600 rounded-xl p-2 shadow-md ring-2 ring-amber-700/20">
              <div className="overflow-x-auto bg-white rounded-lg border-2 border-amber-500 shadow-xs">
                <table className="w-full text-right border-collapse text-[11px]">
                  {currentDraft.rawHeaders && (
                    <thead>
                      <tr className="bg-amber-100/90 text-amber-950 font-black border-b-2 border-amber-500 font-mono">
                        {currentDraft.rawHeaders.map((h, hIdx) => (
                          <th key={hIdx} className="p-1.5 border-l border-amber-300 text-center whitespace-nowrap">
                            {h || `عمود ${hIdx + 1}`}
                          </th>
                        ))}
                      </tr>
                    </thead>
                  )}
                  <tbody>
                    {(currentDraft.rawRowCells || (currentDraft.items[0]?.rawCells ? [currentDraft.items[0].rawCells] : [])).map((cells, cIdx) => (
                      <tr key={cIdx} className="hover:bg-amber-50/60">
                        {cells.map((cell, cellIdx) => (
                          <td key={cellIdx} className="p-1.5 border-l border-amber-200 text-slate-900 font-bold whitespace-nowrap">
                            {String(cell || '-')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* CARD 3: POS Payment Console at Bottom */}
          <div className="pt-2">
            {currentDraft.matchedTreasuryStatus==='review'&&<p className="text-amber-700 text-xs font-bold">راجع صندوق الدفع المستورد: {currentDraft.paymentTreasury||currentDraft.sourcePaymentMethod||currentDraft.paymentNotes}</p>}
            <PosBottomPaymentConsole
              currencies={currencies}
              invoiceCurrencyCode={currentDraft.currency || 'ILS'}
              onSelectInvoiceCurrency={code => {
                const found = currencies.find(c => c.code === code);
                handleUpdateDraft(currentDraft.id, {
                  currency: code,
                  currencySymbol: found?.symbol || '₪',
                  exchangeRate: found?.rateAgainstBase || 1.0
                });
              }}
              invoiceExchangeRate={currentDraft.exchangeRate || 1.0}
              onChangeInvoiceExchangeRate={rate => handleUpdateDraft(currentDraft.id, { exchangeRate: rate })}
              cashAmount={currentDraft.cashAmount || ''}
              onChangeCashAmount={val => handleUpdateDraft(currentDraft.id, { cashAmount: val })}
              cashCurrencyCode={currentDraft.cashCurrency || 'ILS'}
              onChangeCashCurrency={code => handleUpdateDraft(currentDraft.id, { cashCurrency: code })}
              cashExchangeRate={currentDraft.cashExchangeRate || 1.0}
              onChangeCashExchangeRate={rate => handleUpdateDraft(currentDraft.id, { cashExchangeRate: rate })}
              cashTreasuryCode={'CASH-1101'}
              onChangeCashTreasury={code => handleUpdateDraft(currentDraft.id, { cashTreasuryCode: code })}
              bankAmount={currentDraft.bankAmount || ''}
              onChangeBankAmount={val => handleUpdateDraft(currentDraft.id, { bankAmount: val })}
              bankCurrencyCode={currentDraft.bankCurrency || 'ILS'}
              onChangeBankCurrency={code => handleUpdateDraft(currentDraft.id, { bankCurrency: code })}
              bankExchangeRate={currentDraft.bankExchangeRate || 1.0}
              onChangeBankExchangeRate={rate => handleUpdateDraft(currentDraft.id, { bankExchangeRate: rate })}
              bankTreasuryCode={currentDraft.bankTreasuryCode || ''}
              onChangeBankTreasury={code => handleUpdateDraft(currentDraft.id, { bankTreasuryCode: code })}
              treasuries={treasuries}
              paymentNotes={currentDraft.paymentNotes || ''}
              onChangePaymentNotes={notes => handleUpdateDraft(currentDraft.id,{paymentNotes:notes})}
              invoiceNotes={currentDraft.notes || ''}
              onChangeInvoiceNotes={notes => handleUpdateDraft(currentDraft.id, { notes })}
              overallDiscount={currentDraft.discount || 0}
              onChangeOverallDiscount={val => handleUpdateDraft(currentDraft.id, { discount: val })}
              discountType={currentDraft.discountType || 'amount'}
              onChangeDiscountType={type => handleUpdateDraft(currentDraft.id, { discountType: type })}
              calculatedTotalAmount={currentDraft.totalAmount}
              onQuickFullCash={() =>
                handleUpdateDraft(currentDraft.id, {
                  autoPaymentLeg: 'cash',
                  paymentMethod: 'cash',
                  cashAmount: currentDraft.totalAmount.toString(),
                  bankAmount: '0'
                })
              }
              onQuickFullBank={() =>
                handleUpdateDraft(currentDraft.id, {
                  autoPaymentLeg: 'bank',
                  paymentMethod: 'bank_transfer',
                  bankAmount: currentDraft.totalAmount.toString(),
                  cashAmount: '0'
                })
              }
              onQuickCredit={() =>
                handleUpdateDraft(currentDraft.id, {
                  paymentMethod: 'credit',
                  cashAmount: '0',
                  bankAmount: '0'
                })
              }
            />
          </div>

          {/* Bottom Approval Footer Bar */}
          <div className="bg-slate-900 text-white p-3 rounded-xl flex flex-wrap items-center justify-between gap-3 shadow-md">
            <div className="flex flex-col gap-1 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-slate-300">طريقة الاعتماد:</span>
                <span className="px-2.5 py-1 bg-blue-600 text-white rounded font-bold">
                  عملية بيع رسمية عند الضغط على «اعتماد مباشر» فقط
                </span>
              </div>
              <span className="text-amber-200">تعديل الكاشير لا يحجز رقم فاتورة ولا يرحّل قيدًا؛ الرقم عند الحفظ الفعلي فقط.</span>
            </div>

            <span className="text-xs font-bold text-white">
              «اعتماد مباشر» أو «تعديل في الكاشير» في شريط المسودة أعلاه، أو تخطَّها دون حذفها.
            </span>
          </div>
        </div>
      ) : (
        /* ========================================================================= */
        /* VIEW MODE 2: FULL WIDTH TABLE LIST OF DRAFTS (قائمة كافة المسودات) */
        /* ========================================================================= */
        <div className="space-y-3">
          {/* Data Import Toolbar */}
          <div className="bg-white p-3 sm:p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
            <div className="flex border-b border-slate-200 text-xs font-bold gap-4">
              <button type="button" onClick={()=>setActiveSourceTab('onedrive_personal')}
                className={`pb-2 flex items-center gap-1.5 border-b-2 ${activeSourceTab==='onedrive_personal'
                  ?'border-emerald-600 text-emerald-700 font-black'
                  :'border-transparent text-slate-500 hover:text-slate-800'}`}>
                <CloudDownload className="w-4 h-4"/> اختيار طريقة ربط OneDrive
              </button>
              <button
                type="button"
                onClick={() => setActiveSourceTab('url')}
                className={`pb-2 flex items-center gap-1.5 transition border-b-2 cursor-pointer ${
                  activeSourceTab === 'url'
                    ? 'border-blue-600 text-blue-600 font-black'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <CloudDownload className="w-4 h-4" />
                <span>سحب من رابط OneDrive المباشر</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveSourceTab('upload')}
                className={`pb-2 flex items-center gap-1.5 transition border-b-2 cursor-pointer ${
                  activeSourceTab === 'upload'
                    ? 'border-blue-600 text-blue-600 font-black'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Upload className="w-4 h-4" />
                <span>رفع ملف Excel أو CSV</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveSourceTab('paste')}
                className={`pb-2 flex items-center gap-1.5 transition border-b-2 cursor-pointer ${
                  activeSourceTab === 'paste'
                    ? 'border-blue-600 text-blue-600 font-black'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <ClipboardPaste className="w-4 h-4" />
                <span>نسخ ولصق جدول الإكسل</span>
              </button>

              <button type="button" onClick={() => {setGridOpened(true);setActiveSourceTab('grid');}}
                className={`pb-2 flex items-center gap-1.5 border-b-2 ${activeSourceTab==='grid'
                  ?'border-emerald-600 text-emerald-700 font-black'
                  :'border-transparent text-slate-500 hover:text-slate-800'}`}>
                <Table className="w-4 h-4"/><span>ورقة Excel — لصق في الخلايا</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveSourceTab('daily_entry')}
                className={`pb-2 flex items-center gap-1.5 transition border-b-2 cursor-pointer ${
                  activeSourceTab === 'daily_entry'
                    ? 'border-blue-600 text-blue-600 font-black'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <CalendarCheck className="w-4 h-4 text-emerald-600" />
                <span>استيراد مسودات الإدخال اليومي</span>
                <span className="text-[10px] bg-emerald-100 text-emerald-800 font-bold px-1.5 py-0.2 rounded-full">
                  جديد
                </span>
              </button>
            </div>

            {(activeSourceTab==='url'||activeSourceTab==='upload'||activeSourceTab==='onedrive_personal')&&(
              <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3 space-y-1" dir="rtl">
                <label htmlFor="excel-selected-rows" className="block text-sm font-bold text-blue-950">
                  أرقام صفوف Excel المطلوب استيرادها (إلزامي)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input id="excel-selected-rows" type="text" value={sheetRowsSpec}
                    onChange={e=>setSheetRowsSpec(e.target.value)}
                    dir="ltr" placeholder="150-200,205,210-220"
                    aria-invalid={!rowSelectionInfo.value}
                    className="flex-1 min-w-[250px] rounded-lg border border-blue-300 bg-white px-3 py-2 text-sm font-mono"/>
                  {rowSelectionInfo.value&&
                    <span className="text-xs font-bold text-emerald-700">
                      {rowSelectionInfo.value.count} صف محدد
                    </span>}
                </div>
                {rowSelectionInfo.error&&
                  <p role="alert" className="text-xs text-amber-800">{rowSelectionInfo.error}</p>}
                <p className="text-xs text-slate-600">
                  أدخل أرقام الصفوف كما تظهر على يسار Excel، وليس ترتيب السجلات في البرنامج.
                  مثال: 150-200 أو 150،155،160-170. لا تُستورد الصفوف الأخرى.
                </p>
              </div>
            )}
            {activeSourceTab==='onedrive_personal'&&(
              <div className="space-y-3" dir="rtl">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button type="button" onClick={()=>setOneDriveChoice('local')}
                    aria-pressed={oneDriveChoice==='local'}
                    className={`p-3 rounded-xl border-2 text-right transition cursor-pointer ${oneDriveChoice==='local'
                      ?'border-blue-600 bg-blue-50 text-blue-900':'border-slate-200 bg-white text-slate-700'}`}>
                    <span className="font-black text-sm block">① OneDrive على كمبيوتر ويندوز</span>
                    <span className="block text-xs mt-1">اختيار الملف مرة واحدة ثم قراءة الصفوف من نسخته المتزامنة. لا حاجة إلى Client ID.</span>
                  </button>
                  <button type="button" onClick={()=>setOneDriveChoice('browser')}
                    aria-pressed={oneDriveChoice==='browser'}
                    className={`p-3 rounded-xl border-2 text-right transition cursor-pointer ${oneDriveChoice==='browser'
                      ?'border-blue-600 bg-blue-50 text-blue-900':'border-slate-200 bg-white text-slate-700'}`}>
                    <span className="font-black text-sm block">② OneDrive من المتصفح</span>
                    <span className="block text-xs mt-1">افتح Excel بحسابك المعتاد ثم انسخ الصفوف، أو استخدم التفويض الرسمي عند إعداده.</span>
                  </button>
                </div>
                {oneDriveChoice==='local'?(
                  <OneDriveLocalImportPanel
                    onImport={importAuthenticatedOneDrive}
                    selectionKey={rowSelectionInfo.value?.key||''}/>
                ):(
                  <div className="space-y-3">
                    <div className="rounded-xl border border-blue-200 bg-white p-3 space-y-2">
                      <p className="font-bold text-sm">فتح Excel من المتصفح دون إعدادات المطور</p>
                      <p className="text-xs text-slate-700">
                        افتح ملفك في متصفحك المعتاد، وسجل الدخول هناك إن طُلب.
                        إذا لم يكن ربط Microsoft مفعلًا، يمكنك نسخ خلايا Excel
                        ولصقها في الأيهم دون مشاركة كلمة المرور أو تنزيل الملف.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={()=>{
                          try{
                            const target=new URL(sheetUrl);
                            if(target.protocol!=='https:'||
                              !['1drv.ms','onedrive.live.com'].includes(target.hostname))
                              throw Error('الرابط ليس رابط OneDrive موثوقًا');
                            window.open(target.toString(),'_blank','noopener,noreferrer');
                          }catch{
                            setStatusMessage({type:'error',text:'تأكد من صحة رابط OneDrive قبل فتحه.'});
                          }
                        }} className="px-3 py-2 rounded-lg bg-blue-700 text-white text-xs font-bold flex gap-1 items-center">
                          <ExternalLink className="w-4 h-4"/> فتح ملف OneDrive في المتصفح
                        </button>
                        <button type="button" onClick={()=>setActiveSourceTab('paste')}
                          className="px-3 py-2 rounded-lg border border-blue-300 bg-blue-50 text-blue-800 text-xs font-bold flex gap-1 items-center">
                          <ClipboardPaste className="w-4 h-4"/> الانتقال إلى نسخ ولصق الصفوف
                        </button>
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
                      <p className="font-bold text-sm">استيراد مصادق عليه عبر Microsoft</p>
                      <p className="text-xs text-slate-600">
                        لا يستطيع الأيهم استخدام ملفات تعريف الارتباط أو كلمة مرور المتصفح
                        لقراءة الملف تلقائيًا. هذا الخيار يتطلب معرّف تطبيق Microsoft عامًا
                        مسجّلًا مرة واحدة؛ بعدها يتم تسجيل دخولك في موقع Microsoft الرسمي.
                      </p>
                      <OneDrivePersonalImportPanel
                        onImport={importAuthenticatedOneDrive}
                        selectionKey={rowSelectionInfo.value?.key||''}
                        directShareUrl={sheetUrl.trim()}/>
                    </div>
                  </div>
                )}
              </div>
            )}
            {/* TAB 1: Live OneDrive URL */}
            {activeSourceTab === 'url' && (
              <div className="flex flex-col sm:flex-row items-center gap-2 pt-1">
                <div className="relative flex-1 w-full">
                  <FileSpreadsheet className="w-4 h-4 absolute right-3 top-3 text-emerald-600" />
                  <input
                    type="text"
                    value={sheetUrl}
                    onChange={e => {setSheetUrl(e.target.value);setShowOneDriveSignIn(false);}}
                    placeholder="ضع رابط مشاركة ملف الإكسل السحابي من OneDrive أو SharePoint..."
                    className="w-full pr-9 pl-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono outline-none focus:border-blue-500 focus:bg-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleFetchFromLiveUrl}
                  disabled={isLoading||!rowSelectionInfo.value}
                  title={rowSelectionInfo.value?'سحب صفوف Excel المختارة فقط':'حدد أرقام الصفوف أولًا'}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer w-full sm:w-auto justify-center"
                >
                  {isLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CloudDownload className="w-4 h-4" />}
                  <span>سحب ومطابقة المسودات الآن</span>
                </button>
              </div>
            )}
            {activeSourceTab==='url'&&showOneDriveSignIn&&(
              <div className="mt-3 space-y-2 rounded-xl border border-blue-300 bg-blue-50 p-3" dir="rtl">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold text-blue-950">
                    تعذرت القراءة العامة — تسجيل الدخول الرسمي إلى Microsoft
                  </p>
                  <button type="button" onClick={()=>setShowOneDriveSignIn(false)}
                    className="rounded-lg border border-slate-300 px-2 py-1 text-xs text-slate-700">
                    إخفاء شاشة الدخول
                  </button>
                </div>
                <p className="text-xs text-blue-900">
                  سيُفتح موقع Microsoft الرسمي لتسجيل الدخول. بعد الموافقة
                  سيقرأ الأيهم الملف من نفس الرابط الذي أدخلته دون البحث عنه
                  أو اختياره مرة أخرى. لا تُدخل كلمة مرور Microsoft داخل الأيهم.
                </p>
                <OneDrivePersonalImportPanel onImport={importAuthenticatedOneDrive}
                  selectionKey={rowSelectionInfo.value?.key||''}
                  directShareUrl={sheetUrl.trim()} autoStartAuthorization/>
              </div>
            )}

            {/* TAB 2: Upload File */}
            {activeSourceTab === 'upload' && (
              <div className="flex items-center gap-3 pt-1">
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileUpload}
                  accept=".xlsx, .xls, .csv"
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isLoading||!rowSelectionInfo.value}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>اختر ملف Excel من جهازك (.xlsx / .xls)</span>
                </button>
                <span className="text-xs text-slate-400 font-light">
                  يتم استخراج المسودات ومطابقة العناوين التلقائية فور الرفع
                </span>
              </div>
            )}

            {/* TAB 3: Paste Text */}
            {activeSourceTab === 'paste' && (
              <div className="space-y-2 pt-1">
                <textarea
                  value={pasteText}
                  onChange={e => setPasteText(e.target.value)}
                  placeholder="قم بتحديد الصفوف من برنامج الإكسل وانسخها (Ctrl+C)، ثم الصقها هنا مباشرة (Ctrl+V)..."
                  rows={3}
                  className="w-full p-2.5 text-xs font-mono border border-slate-300 rounded-lg outline-none focus:border-blue-500 bg-white"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleParsePaste}
                    className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>معالجة ومطابقة الأسطر</span>
                  </button>
                </div>
              </div>
            )}

            {gridOpened&&(
              <div className={activeSourceTab==='grid'?'block':'hidden'}>
                <ExcelClipboardGrid onImport={handleImportGrid} disabled={!vaultReady||Boolean(vaultProblem)}/>
              </div>
            )}

            {/* TAB 4: Import from Daily Entry Sheet (كشف الإدخال اليومي) */}
            {activeSourceTab === 'daily_entry' && (
              <div className="space-y-3 pt-1">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 border border-slate-200 p-2.5 rounded-xl">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                      <Calendar className="w-4 h-4 text-blue-600" />
                      <span>حدد اليوم المراد استيراده:</span>
                    </span>
                    <input
                      type="date"
                      value={dailyImportDate}
                      onChange={e => setDailyImportDate(e.target.value)}
                      className="bg-white border border-slate-300 rounded-lg px-2.5 py-1 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => setDailyImportDate(new Date().toISOString().split('T')[0])}
                      className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-xs font-bold text-slate-700 transition cursor-pointer"
                    >
                      اليوم الحالي
                    </button>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setActiveTab('daily_entry_sheet')}
                      className="px-3 py-1.5 bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 rounded-lg text-xs font-bold flex items-center gap-1 transition cursor-pointer"
                    >
                      <span>فتح شاشة كشف الإدخال اليومي</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={handleImportFromDailyEntry}
                      disabled={!dailyEntryForDate || !dailyEntryForDate.rows || dailyEntryForDate.rows.length === 0}
                      className="px-4 py-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white rounded-lg text-xs font-black flex items-center gap-1.5 shadow-sm transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>استيراد وترحيل مسودات يوم ({dailyImportDate}) 🚀</span>
                    </button>
                  </div>
                </div>

                {/* Available dates pills */}
                {allDailyDates.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
                    <span className="text-[11px] text-slate-500 font-bold shrink-0">
                      أيام مسجلة متوفرة:
                    </span>
                    {allDailyDates.map(d => {
                      const sheet = getDailyEntrySheet(d);
                      const validCount = sheet?.rows?.filter(r => (r.customerName && r.customerName.trim()) || (r.itemName && r.itemName.trim()) || Number(r.requiredAmount) > 0).length || 0;
                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setDailyImportDate(d)}
                          className={`px-2.5 py-0.5 rounded-lg text-[11px] font-mono font-bold transition shrink-0 cursor-pointer flex items-center gap-1 ${
                            dailyImportDate === d
                              ? 'bg-blue-600 text-white shadow-xs'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
                          }`}
                        >
                          <span>{d}</span>
                          <span className={`text-[9.5px] px-1 rounded-full font-bold ${dailyImportDate === d ? 'bg-blue-700 text-white' : 'bg-slate-200 text-slate-600'}`}>
                            {validCount}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Preview Table of Daily Entries */}
                {dailyEntryForDate && dailyEntryForDate.rows && dailyEntryForDate.rows.length > 0 ? (
                  <div className="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-2xs">
                    <div className="bg-slate-100 px-3 py-1.5 flex items-center justify-between text-xs font-bold text-slate-700 border-b border-slate-200">
                      <span>معاينة حركات كشف اليوم المراد استيراده ({dailyImportDate}):</span>
                      <div className="flex items-center gap-3">
                        <span>العدد: <strong className="font-mono text-slate-900">{dailyEntryTotals.validRowsCount}</strong></span>
                        <span>إجمالي المطلوب: <strong className="font-mono text-slate-900">{dailyEntryTotals.totalRequired.toFixed(2)} ₪</strong></span>
                        <span>إجمالي المدفوع: <strong className="font-mono text-emerald-700">{dailyEntryTotals.totalPaid.toFixed(2)} ₪</strong></span>
                      </div>
                    </div>
                    <div className="max-h-52 overflow-y-auto">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200 text-[10.5px]">
                          <tr>
                            <th className="p-1.5 text-center w-8 border-l border-slate-200">#</th>
                            <th className="p-1.5 border-l border-slate-200">الزبون الرئيسي</th>
                            <th className="p-1.5 border-l border-slate-200">الزبون الفرعي</th>
                            <th className="p-1.5 border-l border-slate-200">الصنف</th>
                            <th className="p-1.5 border-l border-slate-200">ملاحظات</th>
                            <th className="p-1.5 text-center border-l border-slate-200">المطلوب</th>
                            <th className="p-1.5 text-center border-l border-slate-200">المدفوع</th>
                            <th className="p-1.5">الصندوق</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {dailyEntryForDate.rows.filter(r => (r.customerName && r.customerName.trim()) || (r.itemName && r.itemName.trim()) || Number(r.requiredAmount) > 0).map((r, i) => (
                            <tr key={r.id || i} className="hover:bg-slate-50 text-[11px]">
                              <td className="p-1.5 text-center font-mono text-slate-400 border-l border-slate-200">{i + 1}</td>
                              <td className="p-1.5 font-bold text-slate-900 border-l border-slate-200">{r.customerName || '-'}</td>
                              <td className="p-1.5 text-slate-600 border-l border-slate-200">{r.subCustomerName || '-'}</td>
                              <td className="p-1.5 font-medium text-slate-800 border-l border-slate-200">{r.itemName || '-'}</td>
                              <td className="p-1.5 text-slate-500 border-l border-slate-200">{r.notes || '-'}</td>
                              <td className="p-1.5 text-center font-mono font-bold text-slate-900 border-l border-slate-200">{Number(r.requiredAmount || 0).toFixed(2)} ₪</td>
                              <td className="p-1.5 text-center font-mono font-bold text-emerald-700 border-l border-slate-200">{Number(r.paidAmount || 0).toFixed(2)} ₪</td>
                              <td className="p-1.5 text-slate-700">{r.treasuryName || '-'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="p-6 text-center bg-slate-50 border border-dashed border-slate-300 rounded-xl">
                    <CalendarCheck className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                    <p className="text-xs font-bold text-slate-700">
                      لا توجد حركات مسجلة في كشف الإدخال اليومي لتاريخ ({dailyImportDate})
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      يمكنك الانتقال إلى شاشة كشف الإدخال اليومي لتسجيل حركات هذا اليوم أو اختيار تاريخ آخر أعلاه.
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('daily_entry_sheet')}
                      className="mt-3 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>تسجيل حركات في كشف الإدخال اليومي الآن</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Action Toolbar */}
          {draftInvoices.length > 0 && (
            <div className="bg-white px-4 py-2.5 rounded-xl border border-slate-200 shadow-2xs flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const allSelected = displayedDrafts.every(d => d.selected);
                    const displayedIds = new Set(displayedDrafts.map(d => d.id));
                    setDraftInvoices(prev =>
                      prev.map(d =>
                        displayedIds.has(d.id)
                          ? { ...d, selected: !allSelected }
                          : d
                      )
                    );
                  }}
                  className="text-xs text-slate-700 font-bold hover:text-blue-600 cursor-pointer flex items-center gap-1.5"
                >
                  <input
                    type="checkbox"
                    checked={displayedDrafts.length > 0 && displayedDrafts.every(d => d.selected)}
                    onChange={() => {}}
                    className="rounded text-blue-600 cursor-pointer"
                  />
                  <span>تحديد الكل ({displayedDrafts.length})</span>
                </button>

                {selectedDrafts.length > 0 && (
                  <span className="text-xs text-blue-700 font-bold bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-lg">
                    تم تحديد {selectedDrafts.length} مسودة بمبلغ: {selectedDraftsAmount.toLocaleString('en-US')} {settings.currency}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute right-2.5 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    value={searchFilter}
                    onChange={e => setSearchFilter(e.target.value)}
                    placeholder="بحث في المسودات..."
                    className="bg-slate-50 border border-slate-300 rounded-lg pr-8 pl-3 py-1.5 text-xs w-44 focus:w-60 transition-all outline-none"
                  />
                </div>

                {/* Global Expand / Collapse All Button (زر ضب وتوسيع الكل) */}
                <button
                  type="button"
                  onClick={toggleAllDraftsCollapse}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                  title="ضب أو توسيع كافة المسودات المعروضة بضغطة واحدة"
                >
                  {displayedDrafts.length > 0 && displayedDrafts.every(d => collapsedDraftIds[d.id]) ? (
                    <>
                      <ChevronDown className="w-3.5 h-3.5 text-amber-400 font-bold" />
                      <span>توسيع الكل 🔽</span>
                    </>
                  ) : (
                    <>
                      <ChevronUp className="w-3.5 h-3.5 text-amber-400 font-bold" />
                      <span>ضب الكل (تصغير) 🔼</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setReviewMode('cashier');
                    setActiveDraftIndex(0);
                    setViewMode('dedicated_invoice');
                  }}
                  className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                  title="فتح أول فاتورة داخل الكاشير الحقيقي بالتتابع"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>فتح مسودات الكاشير ➔</span>
                </button>
                <button type="button" onClick={()=>{
                    setReviewMode('separate');
                    setActiveDraftIndex(0);
                    setViewMode('dedicated_invoice');
                  }}
                  className="px-3.5 py-1.5 bg-white border border-indigo-400 text-indigo-800 rounded-lg text-xs font-bold hover:bg-indigo-50"
                  title="مراجعة مسودات Excel خارج الكاشير مع أدوات المطابقة والأسعار والمقاسات">
                  مراجعة مستقلة خارج الكاشير
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('هل تريد تفريغ كافة المسودات في الطابور؟')) {
                      setDraftInvoices([]);
                      setStatusMessage({ type: 'info', text: 'تم تفريغ طابور المسودات بالكامل.' });
                    }
                  }}
                  className="px-2.5 py-1.5 text-rose-600 hover:bg-rose-50 border border-rose-200 rounded-lg text-xs font-bold flex items-center gap-1 transition cursor-pointer"
                  title="تفريغ كافة المسودات"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>تفريغ</span>
                </button>
              </div>
            </div>
          )}

          {/* List of Draft Invoices */}
          {draftInvoices.length === 0 ? (
            <div className="h-72 flex flex-col items-center justify-center text-center p-6 border-2 border-dashed border-slate-200 rounded-2xl bg-white">
              <div className="w-14 h-14 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mb-3">
                <FileSpreadsheet className="w-7 h-7" />
              </div>
              <h4 className="font-bold text-base text-slate-800 mb-1">لا توجد مسودات فواتير بانتظار الاعتماد حالياً</h4>
              <p className="text-xs text-slate-400 max-w-md mb-4 font-light">
                اضغط على زر "سحب ومطابقة المسودات الآن" لجلب الفواتير من رابط OneDrive، أو ارفع ملف Excel لإدخال الفواتير ومراجعتها كاشير سريعا
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleFetchFromLiveUrl}
                  disabled={isLoading}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-xs transition cursor-pointer"
                >
                  <CloudDownload className="w-4 h-4" />
                  <span>سحب البيانات الآن من OneDrive</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {displayedDrafts.map((draft, dIdx) => {
                const theme = DRAFT_THEMES[dIdx % DRAFT_THEMES.length];
                const isCollapsed = Boolean(collapsedDraftIds[draft.id]);

                return (
                  <div
                    key={`excel-draft-${draft.id || dIdx}-${dIdx}`}
                    className={`bg-white rounded-2xl border transition-all overflow-hidden ${theme.cardBorder} ${
                      draft.selected ? 'ring-2 ring-blue-500' : ''
                    }`}
                  >
                    {/* Header of each invoice card with distinct theme background & accordion toggle button */}
                    {renderDraftTopHeaderBar(
                      draft,
                      dIdx + 1,
                      isCollapsed,
                      () => toggleDraftCollapse(draft.id),
                      theme.headerBg,
                      theme.badgeBg
                    )}

                    {/* Body of Draft Invoice (Shown only when NOT collapsed) */}
                    {!isCollapsed && (
                      <>
                        {/* Items 12-Column Table */}
                        <div className="p-3 bg-white space-y-2">
                          <div className="border border-[#94b8db] rounded-lg overflow-x-auto shadow-2xs bg-white">
                            <table className="w-full text-right border-collapse text-xs min-w-[900px]">
                              <thead>
                                <tr className="bg-gradient-to-b from-[#dbe9f6] to-[#b8d3ec] text-[#0f2744] font-black border-b border-[#94b8db] select-none text-[11px]">
                                  <th className="py-2 px-1 text-center w-10 border-l border-[#94b8db] font-bold text-slate-900">م</th>
                                  <th className="py-2 px-2 border-l border-[#94b8db] w-56 sm:w-72 min-w-[220px]">اسم الصنف</th>
                                  <th className="py-2 px-2 border-l border-[#94b8db] min-w-[140px]">البيان والملاحظات</th>
                                  <th className="py-2 px-1 w-16 text-center border-l border-[#94b8db]">طول</th>
                                  <th className="py-2 px-1 w-16 text-center border-l border-[#94b8db]">عرض</th>
                                  <th className="py-2 px-1 w-16 text-center border-l border-[#94b8db]">عدد</th>
                                  <th className="py-2 px-1 w-20 text-center border-l border-[#94b8db]">كمية</th>
                                  <th className="py-2 px-1 w-20 text-center border-l border-[#94b8db]">السعر</th>
                                  <th className="py-2 px-2 w-28 text-center border-l border-[#94b8db] bg-[#a9c9e8]">الإجمالي</th>
                                  <th className="py-2 px-1 w-14 text-center border-l border-[#94b8db]">مرفق</th>
                                  <th className="py-2 px-1 w-12 text-center">حذف</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#d4e4f4]">
                                {draft.items.map((item, itIdx) => (
                                  <React.Fragment key={`excel-item-${item.id || itIdx}-${itIdx}`}>
                                    <tr className="hover:bg-blue-50/50">
                                      <td className="p-1 text-center text-slate-800 font-mono font-black border-l border-[#d4e4f4]">
                                        {itIdx + 1}
                                      </td>
                                      <td className="p-1 border-l border-[#d4e4f4]">
                                        <ItemNameCellInput
                                          draftId={draft.id}
                                          itemId={item.id}
                                          itemName={item.itemName}
                                          itemCode={item.itemCode}
                                          itemUnit={item.unit}
                                          matchedInventoryId={item.matchedInventoryId}
                                          customerId={draft.customerId}
                                          inventory={inventory}
                                          getItemPriceForCustomer={(i)=>effectiveDraftPrice(i,draft)}
                                          onUpdateItem={handleUpdateItem}
                                          onSelectItem={handleSelectItemFromInventory}
                                        />
                                        <button type="button"
                                          onClick={()=>handleToggleDraftDimensions(draft.id,item)}
                                          className="mt-0.5 inline-flex items-center gap-1 rounded border border-blue-300 bg-blue-50 px-1.5 py-0.5 text-[10px] font-bold text-blue-800"
                                          title="فتح/إغلاق أعمدة المقاسات لهذا الصنف دون تغيير كمية القطع">
                                          <Ruler className="w-3 h-3" />
                                          {(item.dimensionsExpanded||item.hasDimensions)?'إغلاق المقاسات':'فتح المقاسات'}
                                        </button>
                                        {getExcelDraftActionableReview(item)==='measure'&&(
                                          <div role="status" className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-amber-900">
                                            <span title="الإجمالي معاينة مؤقتة؛ راجع الأبعاد بالمتر">⚠ وحدة المقاس</span>
                                            <button type="button" onClick={()=>handleConfirmDraftDimensions(draft.id,item)}
                                              className="rounded border border-amber-500 bg-amber-50 px-1 py-0.5 font-bold">
                                              تأكيد بالمتر
                                            </button>
                                          </div>
                                        )}
                                        {getExcelDraftActionableReview(item)==='item'&&(
                                          <span className="text-[10px] text-amber-700">⚠ اختر الصنف</span>
                                        )}
                                        {getExcelDraftActionableReview(item)==='count'&&(
                                          <span className="text-[10px] text-amber-700">⚠ راجع العدد</span>
                                        )}
                                      </td>
                                      <td className="p-1 border-l border-[#d4e4f4]">
                                        <input
                                          type="text"
                                          value={item.notes || ''}
                                          onChange={e => handleUpdateItem(draft.id, item.id, { notes: e.target.value })}
                                          placeholder="البيان..."
                                          className="w-full p-1 bg-white border border-[#b8d3ec] rounded text-[11px] text-slate-700 outline-none"
                                        />
                                      </td>
                                      {/* 5, 6, 7. الطول والعرض والعدد */}
                                      {(() => {
                                        const invItem = inventory.find(
                                          i => (item.itemCode && i.code?.toLowerCase() === item.itemCode.toLowerCase()) ||
                                               (item.matchedInventoryId && i.id === item.matchedInventoryId) ||
                                               i.name.trim().toLowerCase() === item.itemName.trim().toLowerCase()
                                        );
                                        const isDim=Boolean(item.dimensionsExpanded||item.hasDimensions);


                                        if (!isDim) {
                                          return (
                                            <>
                                              <td className="p-1 border-l border-[#d4e4f4]">
                                                <div
                                                  className="w-full p-1 bg-slate-100 text-slate-500 rounded font-mono text-xs text-center font-bold select-none cursor-not-allowed flex items-center justify-center gap-0.5"
                                                  title="مغلق تلقائياً: الصنف لا يتطلب طولاً وعرضاً (الطول = 1)"
                                                >
                                                  <Lock className="w-2.5 h-2.5 text-slate-400" />
                                                  <span>1</span>
                                                </div>
                                              </td>
                                              <td className="p-1 border-l border-[#d4e4f4]">
                                                <div
                                                  className="w-full p-1 bg-slate-100 text-slate-500 rounded font-mono text-xs text-center font-bold select-none cursor-not-allowed flex items-center justify-center gap-0.5"
                                                  title="مغلق تلقائياً: الصنف لا يتطلب طولاً وعرضاً (العرض = 1)"
                                                >
                                                  <Lock className="w-2.5 h-2.5 text-slate-400" />
                                                  <span>1</span>
                                                </div>
                                              </td>
                                              <td className="p-1 border-l border-[#d4e4f4]">
                                                <div
                                                  className="w-full p-1 bg-slate-100 text-slate-700 rounded font-mono text-xs text-center font-bold select-none cursor-not-allowed flex items-center justify-center gap-0.5"
                                                  title="مغلق تلقائياً: العدد مطابق للكمية دائماً"
                                                >
                                                  <Lock className="w-2.5 h-2.5 text-slate-400" />
                                                  <span>{item.quantity}</span>
                                                </div>
                                              </td>
                                            </>
                                          );
                                        }

                                        return (
                                          <>
                                            <td className="p-1 border-l border-[#d4e4f4]">
                                              <input
                                                type="number"
                                                step="0.01"
                                                value={item.length || ''}
                                                onChange={e => handleUpdateItem(draft.id, item.id, { length: parseFloat(e.target.value) || 0 })}
                                                placeholder="-"
                                                className="w-full p-1 bg-white border border-[#b8d3ec] rounded font-mono text-xs text-center outline-none"
                                              />
                                            </td>
                                            <td className="p-1 border-l border-[#d4e4f4]">
                                              <input
                                                type="number"
                                                step="0.01"
                                                value={item.width || ''}
                                                onChange={e => handleUpdateItem(draft.id, item.id, { width: parseFloat(e.target.value) || 0 })}
                                                placeholder="-"
                                                className="w-full p-1 bg-white border border-[#b8d3ec] rounded font-mono text-xs text-center outline-none"
                                              />
                                            </td>
                                            <td className="p-1 border-l border-[#d4e4f4]">
                                              <input
                                                type="number"
                                                value={item.count || 1}
                                                onChange={e => handleUpdateItem(draft.id, item.id, { count: parseInt(e.target.value, 10) || 1 })}
                                                className="w-full p-1 bg-white border border-[#b8d3ec] rounded font-mono text-xs text-center outline-none"
                                              />
                                            </td>
                                          </>
                                        );
                                      })()}
                                      <td className="p-1 border-l border-[#d4e4f4]">
                                        <input
                                          type="number"
                                          readOnly={item.hasDimensions===true&&
                                            (item.dimensionsExpanded??item.hasDimensions)===true&&
                                            isSquareMeterUnit(item.unit)}
                                          title={item.hasDimensions&&isSquareMeterUnit(item.unit)
                                            ?'الكمية محسوبة من المقاسات':'الكمية قابلة للكتابة مباشرة'}
                                          step="0.01"
                                          value={item.quantity}
                                          onChange={e => handleUpdateItem(draft.id, item.id, { quantity: parseFloat(e.target.value) || 0 })}
                                          className="w-full p-1 bg-white border border-[#b8d3ec] rounded font-mono text-xs font-bold text-center text-blue-700 outline-none"
                                        />
                                      </td>
                                      <td className="p-1 border-l border-[#d4e4f4]">
                                        <input
                                          type="number"
                                          step="0.01"
                                          value={item.unitPrice}
                                          onChange={e => handleUpdateItem(draft.id, item.id, { unitPrice: parseFloat(e.target.value) || 0 })}
                                          className="w-full p-1 bg-white border border-[#b8d3ec] rounded font-mono text-xs font-bold text-center text-slate-800 outline-none"
                                        />
                                      </td>
                                      <td className="p-1 text-center font-mono font-black text-slate-900 bg-white border-l border-[#d4e4f4] whitespace-nowrap">
                                        ₪ {item.totalAmount.toFixed(2)}
                                      </td>
                                      <td className="p-1 text-center border-l border-[#d4e4f4]">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setActiveItemForAttachments({
                                              draftId: draft.id,
                                              itemId: item.id,
                                              itemName: item.itemName,
                                              attachments: item.attachments || []
                                            })
                                          }
                                          className={`p-1 rounded-md border flex items-center justify-center gap-0.5 mx-auto transition cursor-pointer ${
                                            item.attachments && item.attachments.length > 0
                                              ? 'bg-blue-50 text-blue-700 border-blue-300 font-bold'
                                              : 'bg-white text-slate-400 border-slate-200 hover:text-blue-600 hover:border-blue-300'
                                          }`}
                                          title="المرفقات والملفات الخاصة بهذا البند"
                                        >
                                          <Paperclip className="w-3.5 h-3.5" />
                                          {item.attachments && item.attachments.length > 0 && (
                                            <span className="text-[10px] font-mono font-black">{item.attachments.length}</span>
                                          )}
                                        </button>
                                      </td>
                                      {/* Delete & Add New Item Action Cell */}
                                      <td className="p-1 text-center">
                                        <div className="flex items-center justify-center gap-1">
                                          <button
                                            type="button"
                                            onClick={() => handleRemoveItemFromDraft(draft.id, item.id)}
                                            className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded transition cursor-pointer"
                                            title="حذف هذا البند"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>

                                          {/* زر (+) الصغير والأنيق في طرف أخر بند لإضافة بند جديد */}
                                          {itIdx === draft.items.length - 1 && (
                                            <button
                                              type="button"
                                              onClick={() => handleAddItemToDraft(draft.id)}
                                              className="p-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md shadow-2xs transition cursor-pointer flex items-center justify-center active:scale-95"
                                              title="إضافة بند جديد للفاتورة (+)"
                                            >
                                              <Plus className="w-3.5 h-3.5 font-bold" />
                                            </button>
                                          )}
                                        </div>
                                      </td>
                                    </tr>
                                  </React.Fragment>
                                ))}
                              </tbody>
                            </table>
                          </div>

                          {/* CARD 2.5: LIVE EXCEL PREVIEW CARD UNDER INVOICE (صورة الجدول المستورد داخل ستروك ذهبي غامق وسميك بدون كتابة) */}
                          {(draft.rawHeaders || draft.rawRowCells || draft.items[0]?.rawCells) && (
                            <div className="bg-amber-50/90 border-4 border-amber-600 rounded-xl p-2 shadow-md ring-2 ring-amber-700/20 mt-2">
                              <div className="overflow-x-auto bg-white rounded-lg border-2 border-amber-500 shadow-xs">
                                <table className="w-full text-right border-collapse text-[11px]">
                                  {draft.rawHeaders && (
                                    <thead>
                                      <tr className="bg-amber-100/90 text-amber-950 font-black border-b-2 border-amber-500 font-mono">
                                        {draft.rawHeaders.map((h, hIdx) => (
                                          <th key={hIdx} className="p-1.5 border-l border-amber-300 text-center whitespace-nowrap">
                                            {h || `عمود ${hIdx + 1}`}
                                          </th>
                                        ))}
                                      </tr>
                                    </thead>
                                  )}
                                  <tbody>
                                    {(draft.rawRowCells || (draft.items[0]?.rawCells ? [draft.items[0].rawCells] : [])).map((cells, cIdx) => (
                                      <tr key={cIdx} className="hover:bg-amber-50/60">
                                        {cells.map((cell, cellIdx) => (
                                          <td key={cellIdx} className="p-1.5 border-l border-amber-200 text-slate-900 font-bold whitespace-nowrap">
                                            {String(cell || '-')}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Full POS Payment Console inside every draft card */}
                        <div className="p-3 bg-slate-100/80 border-t border-slate-200">
                          {draft.matchedTreasuryStatus==='review'&&<p className="text-amber-700 text-xs font-bold">راجع صندوق الدفع المستورد: {draft.paymentTreasury||draft.sourcePaymentMethod||draft.paymentNotes}</p>}
                          <PosBottomPaymentConsole
                            currencies={currencies}
                            invoiceCurrencyCode={draft.currency || 'ILS'}
                            onSelectInvoiceCurrency={code => {
                              const found = currencies.find(c => c.code === code);
                              handleUpdateDraft(draft.id, {
                                currency: code,
                                currencySymbol: found?.symbol || '₪',
                                exchangeRate: found?.rateAgainstBase || 1.0
                              });
                            }}
                            invoiceExchangeRate={draft.exchangeRate || 1.0}
                            onChangeInvoiceExchangeRate={rate => handleUpdateDraft(draft.id, { exchangeRate: rate })}
                            cashAmount={draft.cashAmount || ''}
                            onChangeCashAmount={val => handleUpdateDraft(draft.id, { cashAmount: val })}
                            cashCurrencyCode={draft.cashCurrency || 'ILS'}
                            onChangeCashCurrency={code => handleUpdateDraft(draft.id, { cashCurrency: code })}
                            cashExchangeRate={draft.cashExchangeRate || 1.0}
                            onChangeCashExchangeRate={rate => handleUpdateDraft(draft.id, { cashExchangeRate: rate })}
                            cashTreasuryCode={'CASH-1101'}
                            onChangeCashTreasury={code => handleUpdateDraft(draft.id, { cashTreasuryCode: code })}
                            bankAmount={draft.bankAmount || ''}
                            onChangeBankAmount={val => handleUpdateDraft(draft.id, { bankAmount: val })}
                            bankCurrencyCode={draft.bankCurrency || 'ILS'}
                            onChangeBankCurrency={code => handleUpdateDraft(draft.id, { bankCurrency: code })}
                            bankExchangeRate={draft.bankExchangeRate || 1.0}
                            onChangeBankExchangeRate={rate => handleUpdateDraft(draft.id, { bankExchangeRate: rate })}
                            bankTreasuryCode={draft.bankTreasuryCode || ''}
                            onChangeBankTreasury={code => handleUpdateDraft(draft.id, { bankTreasuryCode: code })}
                            treasuries={treasuries}
                            paymentNotes={draft.paymentNotes || ''}
                            onChangePaymentNotes={notes => handleUpdateDraft(draft.id,{paymentNotes:notes})}
                            invoiceNotes={draft.notes || ''}
                            onChangeInvoiceNotes={notes => handleUpdateDraft(draft.id, { notes })}
                            overallDiscount={draft.discount || 0}
                            onChangeOverallDiscount={val => handleUpdateDraft(draft.id, { discount: val })}
                            discountType={draft.discountType || 'amount'}
                            onChangeDiscountType={type => handleUpdateDraft(draft.id, { discountType: type })}
                            calculatedTotalAmount={draft.totalAmount}
                            onQuickFullCash={() =>
                              handleUpdateDraft(draft.id, {
                                autoPaymentLeg: 'cash',
                  paymentMethod: 'cash',
                                cashAmount: draft.totalAmount.toString(),
                                bankAmount: '0'
                              })
                            }
                            onQuickFullBank={() =>
                              handleUpdateDraft(draft.id, {
                                autoPaymentLeg: 'bank',
                  paymentMethod: 'bank_transfer',
                                bankAmount: draft.totalAmount.toString(),
                                cashAmount: '0'
                              })
                            }
                            onQuickCredit={() =>
                              handleUpdateDraft(draft.id, {
                                paymentMethod: 'credit',
                                cashAmount: '0',
                                bankAmount: '0'
                              })
                            }
                          />
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 3. Line Attachments Modal */}
      {activeItemForAttachments && (
        <LineAttachmentsModal
          isOpen={Boolean(activeItemForAttachments)}
          onClose={() => setActiveItemForAttachments(null)}
          itemName={activeItemForAttachments.itemName}
          attachments={activeItemForAttachments.attachments}
          onSaveAttachments={handleSaveItemAttachments}
        />
      )}

      {/* 4. Customer Special Prices Modal */}
      {isSpecialPricesModalOpen && currentSelectedParty && (
        <CustomerSpecialPricesModal
          party={currentSelectedParty}
          isOpen={isSpecialPricesModalOpen}
          onClose={() => setIsSpecialPricesModalOpen(false)}
        />
      )}
    </div>
  );
};
