import {searchCashierItems} from '../../utils/cashierItemSearch';
import {invoiceCustomerLabel} from '../../utils/customerDisplayName';
import {consumeCashierRequest} from '../../utils/cashierNavigation';
import {isCashSupplier} from '../../utils/cashSupplier';
import {nextCashierOperation,type CashierOperation} from '../../utils/cashierOperationMode';
import {calculateCashierPurchase,cashierPurchasePrice,cashierReturnQuote,cashierReturnSettlement,isCashierReturn,type CashierRow} from '../../utils/cashierSharedPosting';
import {CashierOperationButton} from './CashierOperationButton';
import {activeDraftStorage,flushActiveDraft,activeDraftFailed,mobileDraftRecovery} from '../../services/localActiveDrafts';
import {readLocalHeldCache,checkpointLocalHeld,reconcileLocalHeld,confirmLocalHeld,removeLocalHeld,isHeldTransportUnavailable} from '../../services/localHeldCache';
import {posDraftStorageKey} from '../../utils/posDraftStorageKey';
import {POS_LEAVE_INTENT_EVENT,type PosLeaveIntentDetail} from '../../utils/posLeaveNavigation';
import {PosLeaveDialog} from './PosLeaveDialog';
import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useAccounting } from '../../context/AccountingContext';
import { sortPartiesByCode } from '../../utils/partyUtils';
import {peekMasterResult, consumeMasterResult} from '../../utils/masterFormNavigation';
import {QuickAddPartyModal} from './QuickAddPartyModal';
import {indexedSubCustomers, registeredSubCustomer, cleanSubCustomerName, isInvoiceOnlySubCustomer, subCustomerParentId} from '../../utils/subCustomerIdentity';
import { onlineInvoicePostingService } from '../../services/onlineInvoicePostingService';
import {
  ShoppingCart,
  Search,
  Plus,
  Minus,
  Trash2,
  Printer,
  CheckCircle,
  ArrowRight,
  User,
  Users,
  CreditCard,
  Banknote,
  Clock,
  Sparkles,
  Layers,
  ChevronDown,
  Check,
  X,
  Smartphone,
  Monitor,
  Barcode,
  Camera,
  AlertCircle,
  Ruler,
  FileText,
  Percent,
  Coins,
  DollarSign,
  UserPlus,
  Building2,
  ArrowLeftRight,
  PauseCircle,
  History,
  Truck,
  RotateCcw
} from 'lucide-react';
import { InventoryItem, Party, PaymentMethod, Invoice } from '../../types';
import { BarcodeScannerModal } from '../BarcodeScannerModal';
import { matchItemByBarcode } from '../../utils/barcodeGenerator';
import { posSound } from '../../utils/audio';
import { isSquareMeterUnit } from '../../utils/unitsOfMeasure';
import {listCentralHeldInvoices,saveCentralHeldInvoice,deleteCentralHeldInvoice} from '../../services/heldPosInvoices';

interface MobilePosViewProps {
  onSwitchToDesktop?: () => void;
  onCycleOperation?:()=>void;
}

export interface MobileCartItem {
  id: string;
  item: InventoryItem;
  quantity: number;
  unitPrice: number;
  discount: number;
  notes: string;
  hasDimensions: boolean;
  length: number;
  width: number;
  count: number;
}

export interface MobileHeldInvoice {
  id: string;
  heldAt: string;
  customerName: string;
  customerId?: string;
  subCustomerId?: string;
  customSubCustomerName?: string;
  partyTypeMode?: 'customer' | 'supplier' | 'employee' | 'walkin';
  cart: MobileCartItem[];
  totalAmount: number;
  globalDiscount?: string;
  notes?: string;
  fullDraft?: Record<string,any>;
  /** Local recovery copy pending server acknowledgement. */
  localOnly?: boolean;
}

export const MobilePosView: React.FC<MobilePosViewProps> = ({ onSwitchToDesktop,onCycleOperation }) => {
  const {
    inventory,
    invoiceInventory,
    parties,
    employees,
    addParty,
    invoices,
    treasuries,
    settings,
    currencies,
    createPosSale,
    createPurchaseInvoice,createPurchaseReturn,createLinkedSalesReturnAtomic,stockMovements,purchases,purchaseReturns,salesReturns,branches,warehouses,hasPermission,getAllowedBranchesForUser,setSelectedPurchaseForPrint,setSelectedSalesReturnForPrint,setSelectedReturnForPrint,
    postPosSaleOnline,
    setSelectedInvoiceForPrint,
    setDirectPrintOptions,
    setActiveTab,
    currentUserId,
    currentUser,
    activeBranchId,
    activeWarehouseId,
    getItemPriceForCustomer
  } = useAccounting();

  // Multi-Currency
  const baseCurrency = currencies.find(c => c.isBase) || { code: 'ILS', symbol: '₪', rateAgainstBase: 1.0 };
  const [selectedCurrencyCode, setSelectedCurrencyCode] = useState(()=>{try{return JSON.parse(activeDraftStorage.getItem(posDraftStorageKey('mobile_pos_active_draft',currentUser?.id||currentUserId))||'{}').selectedCurrencyCode||settings.baseCurrencyCode||'ILS';}catch{return settings.baseCurrencyCode||'ILS';}});
  const activeCurrency = currencies.find(c => c.code === selectedCurrencyCode) || baseCurrency;

  const MOBILE_POS_DRAFT_KEY = posDraftStorageKey('mobile_pos_active_draft', currentUser?.id || currentUserId);
  const savedMobileDraft = useMemo(() => {
    try {
      const raw = activeDraftStorage.getItem(MOBILE_POS_DRAFT_KEY);
      if (!raw) {
        const legacy = localStorage.getItem('mobile_pos_active_draft');
        if (legacy && window.confirm('توجد سلة قديمة محفوظة على هذا الجهاز. هل تريد استعادتها لهذا الحساب؟')) {
          activeDraftStorage.setItem(MOBILE_POS_DRAFT_KEY, legacy);
          localStorage.removeItem('mobile_pos_active_draft');
          return JSON.parse(legacy);
        }
      }
      if (raw) return JSON.parse(raw);
    } catch {}
    return {} as any;
  }, []);

  const [operation,setOperation]=useState<CashierOperation>(savedMobileDraft.operation||'sale');
  const [returnSourceId,setReturnSourceId]=useState<string>(savedMobileDraft.returnSourceId||'');
  const nonSaleLock=useRef(false);
  const allowedOperations=new Set<CashierOperation>(['sale']);
  if(hasPermission('add')&&hasPermission('edit')&&hasPermission('view_accounting')&&hasPermission('view_inventory')){allowedOperations.add('purchase');allowedOperations.add('purchaseReturn');if(hasPermission('view_invoices'))allowedOperations.add('saleReturn');}
  const isReturnOperation=isCashierReturn(operation),allowedBranchIds=new Set(getAllowedBranchesForUser().filter(b=>b.status==='active').map(b=>b.id));
  const returnSources=(operation==='saleReturn'?invoices.filter(i=>i.isAccountingPosted===true&&i.workflowStatus!=='quotation'&&!i.deletedAt):purchases).filter(i=>!i.invoiceNumber.startsWith('TEMP-')&&!!i.branchId&&allowedBranchIds.has(i.branchId));
  const returnSource=isReturnOperation?returnSources.find(i=>i.id===returnSourceId):undefined;
  const returnAvailability=useMemo(()=>{try{return returnSource?cashierReturnQuote(operation,returnSource,salesReturns,purchaseReturns,stockMovements,[]):null;}catch{return null;}},[operation,returnSource,salesReturns,purchaseReturns,stockMovements]);
  const [draftStorageFailed,setDraftStorageFailed]=useState(false);
  useEffect(()=>{const update=()=>setDraftStorageFailed(activeDraftFailed(MOBILE_POS_DRAFT_KEY));window.addEventListener('lobnan-draft-storage-state',update);return()=>window.removeEventListener('lobnan-draft-storage-state',update);},[MOBILE_POS_DRAFT_KEY]);
  const [recoverableMobileDrafts]=useState(()=>mobileDraftRecovery(currentUser?.id||currentUserId,MOBILE_POS_DRAFT_KEY));
  const draftId = useRef(savedMobileDraft.draftId || crypto.randomUUID());
  const resumedMobileHeldIdRef=useRef<string|null>(savedMobileDraft.resumedHeldId||null);
  const [leaveTargetTab,setLeaveTargetTab] = useState<string|null>(null);
  const [leaveBusy,setLeaveBusy] = useState(false);
  const leaveApprovedRef=useRef(false);
  const allowLocalHoldForLeaveRef=useRef(false);

  // 1. Customer / Supplier / Employee Mode & Inputs (زبون / مورد / موظف)
  const [partyTypeMode, setPartyTypeMode] = useState<'customer' | 'supplier' | 'employee'>(() => {
    return savedMobileDraft.partyTypeMode || 'customer';
  });
  const [customerNameInput, setCustomerNameInput] = useState<string>(() => {
    return savedMobileDraft.customerNameInput !== undefined ? savedMobileDraft.customerNameInput : 'زبون نقدي / عام';
  });
  const [customSubCustomerName, setCustomSubCustomerName] = useState<string>(() => {
    return savedMobileDraft.customSubCustomerName || '';
  });
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(() => {
    return savedMobileDraft.selectedCustomerId || '';
  });
  const [selectedSubCustomerId, setSelectedSubCustomerId] = useState<string>(() => {
    return savedMobileDraft.selectedSubCustomerId || '';
  });
  const [showPartySuggestions, setShowPartySuggestions] = useState<boolean>(false);
  const primarySupplier=parties.find(isCashSupplier);
  const resetPurchaseParty=()=>{setPartyTypeMode('supplier');setCustomerNameInput(primarySupplier?.name||'');setSelectedCustomerId(primarySupplier?.id||'');};
  const isDefaultPurchaseParty=operation==='purchase'&&partyTypeMode==='supplier'&&isCashSupplier({id:selectedCustomerId})&&customerNameInput===primarySupplier?.name;
  useEffect(()=>{if(operation==='purchase'&&partyTypeMode==='supplier'&&!selectedCustomerId&&!customerNameInput&&primarySupplier){setSelectedCustomerId(primarySupplier.id);setCustomerNameInput(primarySupplier.name);}},[operation,partyTypeMode,primarySupplier?.id]);

  // Bank treasury selection for card/bank payment
  const bankTreasuries = useMemo(() => (treasuries || []).filter(t =>
    t.status !== 'inactive' && t.type !== 'cash_box' && t.accountCode !== 'CASH-1101' &&
    /^CASH-\d{4,}$/.test(t.accountCode || '')), [treasuries]);
  const [selectedBankTreasuryCode, setSelectedBankTreasuryCode] = useState<string>(savedMobileDraft.selectedBankTreasuryCode||'');

  // Show the first actual noncash treasury until the user selects another.
  useEffect(() => {
    if (!bankTreasuries.some(t => t.accountCode === selectedBankTreasuryCode))
      setSelectedBankTreasuryCode(bankTreasuries[0]?.accountCode||'');
  }, [bankTreasuries, selectedBankTreasuryCode]);

  // Cash treasury selection for cash payment
  const cashTreasuries = useMemo(() => (treasuries || []).filter(t =>
    t.accountCode === 'CASH-1101' && t.type === 'cash_box' &&
    t.status !== 'inactive'), [treasuries]);
  const [selectedCashTreasuryCode, setSelectedCashTreasuryCode] = useState<string>('CASH-1101');

  useEffect(() => {
    if (selectedCashTreasuryCode !== 'CASH-1101') setSelectedCashTreasuryCode('CASH-1101');
  }, [cashTreasuries, selectedCashTreasuryCode]);

  // Payment currency & exchange rate state (Global / default, plus dedicated cash & bank rates)
  const [payCurrencyCode, setPayCurrencyCode] = useState<string>(savedMobileDraft.payCurrencyCode||selectedCurrencyCode);
  const [payExchangeRate, setPayExchangeRate] = useState<number>(savedMobileDraft.payExchangeRate||activeCurrency.rateAgainstBase||1.0);

  // Method-specific currency & exchange rate states (Cash vs Bank/Card)
  const [cashCurrencyCode, setCashCurrencyCode] = useState<string>(savedMobileDraft.cashCurrencyCode||settings.baseCurrencyCode||'ILS');
  const [cashExchangeRate, setCashExchangeRate] = useState<number>(savedMobileDraft.cashExchangeRate||1.0);

  const [bankCurrencyCode, setBankCurrencyCode] = useState<string>(savedMobileDraft.bankCurrencyCode||settings.baseCurrencyCode||'ILS');
  const [bankExchangeRate, setBankExchangeRate] = useState<number>(savedMobileDraft.bankExchangeRate||1.0);

  const [invoiceNotes, setInvoiceNotes] = useState<string>(() => savedMobileDraft.invoiceNotes || '');

  // The stored or explicitly selected invoice exchange rate is a snapshot.
  // Do not overwrite it when background currency data refreshes.

  useEffect(() => {
    const found = currencies.find(c => c.code === cashCurrencyCode);
    if (found) {
      setCashExchangeRate(found.rateAgainstBase || 1.0);
    }
  }, [cashCurrencyCode, currencies]);

  useEffect(() => {
    const found = currencies.find(c => c.code === bankCurrencyCode);
    if (found) {
      setBankExchangeRate(found.rateAgainstBase || 1.0);
    }
  }, [bankCurrencyCode, currencies]);

  // Parties / Employees suggestions matching
  const matchingParties = useMemo(() => {
    const q = customerNameInput.trim().toLowerCase();

    if (partyTypeMode === 'customer') {
      const allCustomers = sortPartiesByCode<Party>(parties.filter(p => (p.type === 'customer' || p.type === 'both') && !p.isSubCustomer));
      if (!q || q === 'زبون نقدي / عام') {
        return allCustomers.slice(0, 12);
      }
      return allCustomers.filter(p =>
        p.name.toLowerCase().includes(q) ||
        (p.phone && p.phone.includes(q)) ||
        (p.code && p.code.toLowerCase().includes(q))
      );
    }

    if (partyTypeMode === 'supplier') {
      const allSuppliers = sortPartiesByCode<Party>(parties.filter(p => (p.type === 'supplier' || p.type === 'both')));
      if (!q) {
        return allSuppliers.slice(0, 12);
      }
      return allSuppliers.filter(p =>
        p.name.toLowerCase().includes(q) ||
        (p.phone && p.phone.includes(q)) ||
        (p.code && p.code.toLowerCase().includes(q))
      );
    }

    if (partyTypeMode === 'employee') {
      const allEmployees = (employees || []).filter(e => e.status !== 'terminated');
      if (!q) {
        return allEmployees.slice(0, 12);
      }
      return allEmployees.filter(e =>
        e.name.toLowerCase().includes(q) ||
        (e.phone && e.phone.includes(q)) ||
        (e.code && e.code.toLowerCase().includes(q)) ||
        (e.jobTitle && e.jobTitle.toLowerCase().includes(q)) ||
        (e.department && e.department.toLowerCase().includes(q))
      );
    }

    return [];
  }, [parties, employees, customerNameInput, partyTypeMode]);

  // Sub-Customers matching for selected customer
  const subCustomersForCustomer = useMemo(() => {
    if (!selectedCustomerId) return [];
    return indexedSubCustomers(parties, invoices).filter(p => subCustomerParentId(p) === selectedCustomerId);
  }, [parties, invoices, selectedCustomerId]);

  const [showCustomerPicker, setShowCustomerPicker] = useState(false);
  const [quickPartyDialog, setQuickPartyDialog] = useState<{
    initialType: 'customer' | 'supplier' | 'employee';
    initialName: string;
  } | null>(null);
  const [customerSearch, setCustomerSearch] = useState('');


  const getOperationPrice=(item:InventoryItem)=>operation==='purchase'?{price:cashierPurchasePrice(item,selectedCurrencyCode==='ILS'?1:payExchangeRate),isSpecialPrice:false}:isReturnOperation?{price:returnAvailability?.available.find(r=>r.itemId===item.id)?.unitPrice||0,isSpecialPrice:false}:getItemPriceForCustomer(item,selectedCustomerId);
  // Cart state
  const [cart, setCart] = useState<MobileCartItem[]>(() => {
    return Array.isArray(savedMobileDraft.cart) ? savedMobileDraft.cart : [];
  });
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(() => {
    return savedMobileDraft.paymentMethod || 'cash';
  });
  const [globalDiscount, setGlobalDiscount] = useState<string>(() => {
    return savedMobileDraft.globalDiscount || '';
  });
  const [paidAmountInput, setPaidAmountInput] = useState<string>(savedMobileDraft.paidAmountInput || '');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [successNotification, setSuccessNotification] = useState<{ number: string; total: number } | null>(null);

  // Auto-save mobile POS draft (لضمان بقاء البيانات والأصناف عند التحديث أو F5)
  React.useLayoutEffect(() => {
    try {
      const hasContent =
        operation!=='sale'||cart.length > 0 ||
        (customerNameInput && customerNameInput !== 'زبون نقدي / عام') ||
        selectedCustomerId !== '' ||
        customSubCustomerName !== '' ||
        globalDiscount !== '' ||
        (invoiceNotes && invoiceNotes.trim() !== '');

      if (hasContent) {
        activeDraftStorage.setItem(MOBILE_POS_DRAFT_KEY, JSON.stringify({
          operation,returnSourceId,draftId:draftId.current, resumedHeldId:resumedMobileHeldIdRef.current,paidAmountInput,selectedBankTreasuryCode,selectedCashTreasuryCode,
          selectedCurrencyCode,payCurrencyCode,payExchangeRate,cashCurrencyCode,cashExchangeRate,bankCurrencyCode,bankExchangeRate,
          partyTypeMode,
          customerNameInput,
          customSubCustomerName,
          selectedCustomerId,
          selectedSubCustomerId,
          cart,
          paymentMethod,
          globalDiscount,
          invoiceNotes,
          timestamp: Date.now()
        }));
      } else {
        activeDraftStorage.removeItem(MOBILE_POS_DRAFT_KEY);
      }
    } catch {}
  }, [operation,returnSourceId,partyTypeMode, customerNameInput, customSubCustomerName, selectedCustomerId, selectedSubCustomerId, cart, paymentMethod, globalDiscount, invoiceNotes,paidAmountInput,selectedCurrencyCode,payCurrencyCode,payExchangeRate,cashCurrencyCode,cashExchangeRate,bankCurrencyCode,bankExchangeRate,selectedBankTreasuryCode,selectedCashTreasuryCode]);

  // Automatically re-evaluate cart item prices whenever customer changes in Mobile POS
  const prevMobileCustIdRef = useRef(selectedCustomerId);
  useEffect(() => {
    if(resumedMobileHeldIdRef.current){prevMobileCustIdRef.current=selectedCustomerId;return;}
    if(operation!=='sale'){prevMobileCustIdRef.current=selectedCustomerId;return;}
    if (prevMobileCustIdRef.current !== selectedCustomerId) {
      prevMobileCustIdRef.current = selectedCustomerId;
      if (cart.length > 0) {
        setCart(prev => prev.map(ci => {
          const matchedInv = inventory.find(i => i.id === ci.item.id) || ci.item;
          const { price } = getItemPriceForCustomer(matchedInv, selectedCustomerId);
          return {
            ...ci,
            item: matchedInv,
            unitPrice: price
          };
        }));
      }
    }
  }, [operation,selectedCustomerId, cart.length, inventory, getItemPriceForCustomer]);

  // Shortcut Modals & Operations State
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [showHeldModal, setShowHeldModal] = useState(false);
  const [showDeliveryModal, setShowDeliveryModal] = useState(false);
  const [showCurrencyModal, setShowCurrencyModal] = useState(false);
  const [deliveryFeeInput, setDeliveryFeeInput] = useState<string>('15');
  const [deliveryNotesInput, setDeliveryNotesInput] = useState<string>('');

  // Central PostgreSQL holds; local browser data is a per-user fallback only.
  const heldCacheKey='pos_mobile_held_private_cache_v1_'+String(currentUser?.id||'none');
  const [heldInvoices,setHeldInvoices]=useState<MobileHeldInvoice[]>([]);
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
        const cached=await readLocalHeldCache<MobileHeldInvoice>(heldCacheKey);
        if(!current())return;
        setHeldInvoices(cached);
        setHeldLoading(false);
        if(!navigator.onLine||localStorage.getItem('accounting_is_local_only_mode')==='true')return;
        let remote=await listCentralHeldInvoices<MobileHeldInvoice>('mobile');
        if(!current())return;
        // A pending local copy is recoverable across refreshes even if
        // PostgreSQL was unreachable at the time of suspension.
        const localPending=await readLocalHeldCache<MobileHeldInvoice>(heldCacheKey);
        if(Array.isArray(localPending)){
          let changed=false;
          for(const held of localPending){
            if(!current())return;
            if(!held?.localOnly||!held?.id||!Array.isArray(held.cart)||
               remote.some(r=>r.id===held.id))continue;
            try{
              await saveCentralHeldInvoice('mobile',{...held,localOnly:false});
              changed=true;
            }catch(error){console.warn('Mobile hold needs central retry',error);}
          }
          if(changed)remote=await listCentralHeldInvoices<MobileHeldInvoice>('mobile');
        }
        if(!current())return;
        const ownerKey='pos_mobile_held_legacy_owner_v1';
        const migratedKey='pos_mobile_held_migration_done_v1_'+currentUser.id;
        const previousOwner=localStorage.getItem(ownerKey);
        if(!localStorage.getItem(migratedKey)&&(!previousOwner||previousOwner===currentUser.id)){
          const old=JSON.parse(localStorage.getItem('pos_mobile_held_invoices')||'[]');
          if(Array.isArray(old)){
            for(const h of old){
              if(!current())return;
              if(!h?.id||!Array.isArray(h.cart)||remote.some(x=>x.id===h.id))continue;
              await saveCentralHeldInvoice('mobile',h as MobileHeldInvoice);
            }
          }
          localStorage.setItem(ownerKey,currentUser.id);
          localStorage.setItem(migratedKey,'1');
          remote=await listCentralHeldInvoices<MobileHeldInvoice>('mobile');
        }
        // Merge pending device recovery copies even after legacy migration.
        if(!current())return;
        const merged=await reconcileLocalHeld(heldCacheKey,remote,cached);
        if(current())setHeldInvoices(merged);
      }catch(error){
        console.warn('Unable to load mobile holds from PostgreSQL',error);
        if(current())try{
          let cached=await readLocalHeldCache<MobileHeldInvoice>(heldCacheKey);
          if((!Array.isArray(cached)||!cached.length)&&
             !localStorage.getItem('pos_mobile_held_migration_done_v1_'+currentUser.id)){
            const owner=localStorage.getItem('pos_mobile_held_legacy_owner_v1');
            if(!owner||owner===currentUser.id)
              cached=JSON.parse(localStorage.getItem('pos_mobile_held_invoices')||'[]');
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
      void readLocalHeldCache<MobileHeldInvoice>(heldCacheKey).then(rows=>{
        if(active&&rows.some(row=>row.localOnly))void refresh();
      }).catch(error=>console.warn('Local hold retry check failed',error));
    },60000);
    return ()=>{active=false;refreshHolds.current=null;window.clearInterval(retry);window.removeEventListener('online',refresh);};
  },[currentUser?.id,showHeldModal]);


  // 3. Unified Search & Barcode Input State (دمج البحث والباركود في خانة واحدة ذكية)
  const [searchBarcodeQuery, setSearchBarcodeQuery] = useState<string>('');
  const [itemSearchOpen,setItemSearchOpen]=useState(false);
  const [essentialQty, setEssentialQty] = useState<string>('1');
  const [essentialPrice, setEssentialPrice] = useState<string>('');
  const [matchedItem, setMatchedItem] = useState<InventoryItem | null>(null);
  const [isCameraModalOpen, setIsCameraModalOpen] = useState<boolean>(false);
  const [barcodeAlertMsg, setBarcodeAlertMsg] = useState<string | null>(null);

  // 4. Dimensions & Notes Modal State
  const [activeDimensionItem, setActiveDimensionItem] = useState<MobileCartItem | null>(null);
  const [dimLength, setDimLength] = useState<string>('1');
  const [dimWidth, setDimWidth] = useState<string>('1');
  const [dimCount, setDimCount] = useState<string>('1');
  const [dimNotes, setDimNotes] = useState<string>('');

  const barcodeInputRef = useRef<HTMLInputElement>(null);

  // Match barcode automatically
  useEffect(() => {
    const clean = searchBarcodeQuery.trim();
    if (!clean) {
      setMatchedItem(null);
      setEssentialPrice('');
      return;
    }
    const found = inventory.find(i => matchItemByBarcode(i, clean) || i.code === clean);
    if (found) {
      setMatchedItem(found);
      const prcInfo = getOperationPrice(found);
      setEssentialPrice(String(prcInfo.price || ''));
      setBarcodeAlertMsg(null);
    } else {
      setMatchedItem(null);
    }
  }, [operation,returnAvailability,selectedCurrencyCode,payExchangeRate,searchBarcodeQuery, inventory, selectedCustomerId, getItemPriceForCustomer]);

  // Categories
  const categories = useMemo(() => {
    const cats = new Set<string>();
    inventory.forEach(item => {
      if (item.category) cats.add(item.category);
    });
    return Array.from(cats);
  }, [inventory]);

  // Filtered inventory suggestions when typing
  const filteredItems = useMemo(() => itemSearchOpen||searchBarcodeQuery.trim()
    ? searchCashierItems(invoiceInventory, searchBarcodeQuery) : [], [invoiceInventory, searchBarcodeQuery,itemSearchOpen]);

  // Direct Add Item via Barcode or Search
  const handleDirectAdd = (targetItem?: InventoryItem, scannedBarcode?: string) => {
    const code = (scannedBarcode ?? searchBarcodeQuery).trim();
    // Resolve the exact decoded barcode before stale autocomplete results.
    const itemToAdd = targetItem ||
      (scannedBarcode ? inventory.find(i => matchItemByBarcode(i, code) || i.code === code) : matchedItem) ||
      inventory.find(i => matchItemByBarcode(i, code) || i.code === code);
    const qty = Math.max(0.01, parseFloat(essentialQty) || 1);

    if (itemToAdd) {
      if(isReturnOperation&&!returnAvailability?.available.some(r=>r.itemId===itemToAdd.id&&r.remaining>0)){alert('اختر صنفًا من الفاتورة الأصلية.');return;}
      const preferredPrice = getOperationPrice(itemToAdd).price;
      // Avoid reusing a manual price from a previous item during fast scans.
      const allowManualPrice = !scannedBarcode || matchedItem?.id === itemToAdd.id;
      const price = isReturnOperation ? preferredPrice
        : allowManualPrice && essentialPrice ? parseFloat(essentialPrice) || preferredPrice : preferredPrice;
      const requiresDimensions = !isReturnOperation&&isSquareMeterUnit(itemToAdd.unit, itemToAdd.unitCalculationType);

      setCart(prev => {
        const existingIdx = prev.findIndex(ci => ci.item.id === itemToAdd.id);
        if (existingIdx >= 0) {
          const updated = {
            ...prev[existingIdx],
            quantity: prev[existingIdx].quantity + qty,
            ...(essentialPrice ? { unitPrice: price } : {})
          };
          const rest = prev.filter((_, idx) => idx !== existingIdx);
          // Put updated item at the TOP!
          return [updated, ...rest];
        } else {
          const newItem: MobileCartItem = {
            id: `ci-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            item: itemToAdd,
            quantity: qty,
            unitPrice: price,
            discount: 0,
            notes: '',
            hasDimensions: requiresDimensions,
            length: 1,
            width: 1,
            count: 1
          };
          // Put new item at the TOP!
          return [newItem, ...prev];
        }
      });

      posSound.beep();
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(35);
      }

      setSearchBarcodeQuery('');
      setEssentialQty('1');
      setEssentialPrice('');
      setMatchedItem(null);
      setBarcodeAlertMsg(null);

      setTimeout(() => {
        barcodeInputRef.current?.focus();
      }, 50);
    } else if (searchBarcodeQuery.trim()) {
      posSound.error();
      setBarcodeAlertMsg(`الصنف غير موجود: ${searchBarcodeQuery.trim()}`);
      setTimeout(() => setBarcodeAlertMsg(null), 4000);
    }
  };

  // Quick Catalog Add
  const handleCatalogAdd = (item: InventoryItem) => {
    if(isReturnOperation&&!returnAvailability?.available.some(r=>r.itemId===item.id&&r.remaining>0)){alert('اختر صنفًا من الفاتورة الأصلية.');return;}
    const requiresDimensions = !isReturnOperation&& isSquareMeterUnit(item.unit, item.unitCalculationType);

    setCart(prev => {
      const existingIndex = prev.findIndex(ci => ci.item.id === item.id);
      if (existingIndex >= 0) {
        const updated = {
          ...prev[existingIndex],
          quantity: prev[existingIndex].quantity + 1
        };
        const rest = prev.filter((_, idx) => idx !== existingIndex);
        return [updated, ...rest];
      } else {
        const newItem: MobileCartItem = {
          id: `ci-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          item,
          quantity: 1,
          unitPrice: getOperationPrice(item).price || 0,
          discount: 0,
          notes: '',
          hasDimensions: requiresDimensions,
          length: 1,
          width: 1,
          count: 1
        };
        return [newItem, ...prev];
      }
    });

    posSound.beep();
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate(30);
    }
  };

  // Open Dimensions Modal
  const openDimensionsModal = (cartItem: MobileCartItem) => {
    setActiveDimensionItem(cartItem);
    setDimLength(String(cartItem.length || 1));
    setDimWidth(String(cartItem.width || 1));
    setDimCount(String(cartItem.count || 1));
    setDimNotes(cartItem.notes || '');
  };

  // Save Dimensions Modal
  const saveDimensions = () => {
    if (!activeDimensionItem) return;
    const l = Math.max(0.01, parseFloat(dimLength) || 1);
    const w = Math.max(0.01, parseFloat(dimWidth) || 1);
    const c = Math.max(1, parseFloat(dimCount) || 1);
    const calculatedArea = Number((l * w * c).toFixed(3));

    setCart(prev =>
      prev.map(item => {
        if (item.id === activeDimensionItem.id) {
          return {
            ...item,
            hasDimensions: true,
            length: l,
            width: w,
            count: c,
            quantity: calculatedArea,
            notes: dimNotes
          };
        }
        return item;
      })
    );

    setActiveDimensionItem(null);
    posSound.beep();
  };

  // Cart operations
  const updateQuantity = (id: string, delta: number) => {
    setCart(prev =>
      prev.map(ci => {
        if (ci.id === id) {
          const newQty = Math.max(0.01, ci.quantity + delta);
          return { ...ci, quantity: Number(newQty.toFixed(2)) };
        }
        return ci;
      })
    );
  };

  const updateUnitPrice = (id: string, price: number) => {
    setCart(prev =>
      prev.map(ci => {
        if (ci.id === id) {
          return { ...ci, unitPrice: Math.max(0, price) };
        }
        return ci;
      })
    );
  };

  const removeFromCart = (id: string) => {
    setCart(prev => prev.filter(ci => ci.id !== id));
  };

  const clearCart = () => {
    if(nonSaleLock.current)return;
    if (cart.length > 0 && window.confirm('هل تريد تفريغ سلة الفاتورة الحالية؟')) {
      draftId.current = crypto.randomUUID();
      setCart([]);
      setGlobalDiscount('');
      setPaidAmountInput('');
      setIsPaymentModalOpen(false);
    }
  };

  // -------------------------------------------------------------
  // Shortcuts Toolbar Handlers (تعليق، فواتير معلقة، توصيل، تجميع، إلغاء، حذف)
  // -------------------------------------------------------------
  const handleHoldInvoice = async () => {
    if(nonSaleLock.current)return;
    if(heldBusy||heldOperationRef.current)return;
    if(!currentUser?.id){alert('يرجى تسجيل الدخول أولاً لحفظ المعلّق باسم مستخدمه.');return;}
    if(heldLoading){alert('جاري تحميل المعلّقات من قاعدة البيانات.');return;}
    if(cart.length===0){posSound.error();alert('لا توجد بنود في الفاتورة لتعليقها.');return;}
    if(heldInvoices.length>=50&&!resumedMobileHeldIdRef.current){
      alert('الحد الأقصى 50 فاتورة معلقة.');return;
    }
    const newHeld:MobileHeldInvoice={
      id:resumedMobileHeldIdRef.current||'held-'+crypto.randomUUID(),
      heldAt:new Date().toLocaleString('ar-EG'),
      customerName:customerNameInput.trim()||'زبون نقدي / عام',
      customerId:selectedCustomerId,subCustomerId:selectedSubCustomerId,
      customSubCustomerName,partyTypeMode,
      cart:structuredClone(cart),totalAmount:netTotal,
      globalDiscount,notes:invoiceNotes,
      fullDraft:{
        operation,returnSourceId,paymentMethod,paidAmountInput,selectedCurrencyCode,payCurrencyCode,payExchangeRate,
        cashCurrencyCode,cashExchangeRate,bankCurrencyCode,bankExchangeRate,
        selectedBankTreasuryCode,selectedCashTreasuryCode,invoiceNotes,draftId:draftId.current
      }
    };
    // Per-user local recovery, written before remote save so an F5 does
    // not lose a hold during tunnel outages or server maintenance.
    const pendingHeld:MobileHeldInvoice={...newHeld,localOnly:true};
    const freshHold=!resumedMobileHeldIdRef.current;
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
        await saveCentralHeldInvoice('mobile',confirmedHeld);
        const confirmedRows=await confirmLocalHeld(heldCacheKey,pendingHeld,confirmedHeld);
        setHeldInvoices(confirmedRows);
      }
      resumedMobileHeldIdRef.current=null;
      draftId.current = crypto.randomUUID();
      setCart([]);setGlobalDiscount('');setPaidAmountInput('');setInvoiceNotes('');
      setCustomSubCustomerName('');setSelectedSubCustomerId('');
      if(operation==='purchase'){resetPurchaseParty();}else{setCustomerNameInput(operation==='sale'?'زبون نقدي / عام':'');setSelectedCustomerId('');}
      setReturnSourceId('');setPartyTypeMode(operation==='sale'||operation==='saleReturn'?'customer':'supplier');setIsPaymentModalOpen(false);
      posSound.success();
      setSuccessNotification({number:freshHold?'معلقة محلياً':'معلقة',total:newHeld.totalAmount});
      setTimeout(()=>setSuccessNotification(null),3500);
      return true;
    }catch(error){
      posSound.error();
      if(localBackupSaved)setHeldInvoices(prev=>[pendingHeld,...prev.filter(h=>h.id!==newHeld.id)]);
      if(localBackupSaved && (allowLocalHoldForLeaveRef.current||isHeldTransportUnavailable(error))){
        resumedMobileHeldIdRef.current=null;
        draftId.current=crypto.randomUUID();
        setCart([]);setGlobalDiscount('');setPaidAmountInput('');setInvoiceNotes('');
        setCustomSubCustomerName('');setSelectedSubCustomerId('');
        if(operation==='purchase'){resetPurchaseParty();}else{setCustomerNameInput(operation==='sale'?'زبون نقدي / عام':'');setSelectedCustomerId('');}
        setReturnSourceId('');setPartyTypeMode(operation==='sale'||operation==='saleReturn'?'customer':'supplier');setIsPaymentModalOpen(false);
        alert('تم تعليق الفاتورة محلياً على هذا الجهاز فقط؛ لم يؤكد PostgreSQL حفظها بعد. راجع المعلّقات بعد عودة الاتصال.');
        return true;
      }
      alert('لم يؤكد PostgreSQL حفظ المعلّق؛ بياناته بقيت في الكاشير.'+
        (localBackupSaved?' توجد نسخة محلية قابلة للاستعادة لحين عودة الاتصال.':' لم تُحفظ نسخة استرداد؛ لا تغلق الكاشير.')+'\n'+String(error));
    }finally{
      heldOperationRef.current=false;setHeldBusy(false);
      if(freshHold)refreshHolds.current?.();
    }
  };

  const handleResumeHeldInvoice = (held:MobileHeldInvoice) => {
    if(nonSaleLock.current)return;
    if(cart.length>0&&!window.confirm('توجد بنود في الفاتورة الحالية، هل تريد استبدالها بالمعلّق؟'))return;
    const d=held.fullDraft||{};
    const restoredOperation=d.operation||'sale';if(!allowedOperations.has(restoredOperation)){alert('لا توجد صلاحية لهذه العملية.');return;}
    setOperation(restoredOperation);setReturnSourceId(d.returnSourceId||'');
    resumedMobileHeldIdRef.current=held.id;
    draftId.current=d.draftId||crypto.randomUUID();
    prevMobileCustIdRef.current=held.customerId||'';
    setCart(structuredClone(held.cart));
    setCustomerNameInput(held.customerName||'زبون نقدي / عام');
    setSelectedCustomerId(held.customerId||'');
    setSelectedSubCustomerId(held.subCustomerId||'');
    setCustomSubCustomerName(held.customSubCustomerName||'');
    setPartyTypeMode(held.partyTypeMode==='walkin'?'customer':held.partyTypeMode||'customer');
    setGlobalDiscount(held.globalDiscount||'');
    setInvoiceNotes(d.invoiceNotes??held.notes??'');
    if(d.paymentMethod)setPaymentMethod(d.paymentMethod);
    setPaidAmountInput(d.paidAmountInput??'');
    if(d.selectedCurrencyCode)setSelectedCurrencyCode(d.selectedCurrencyCode);
    if(d.payCurrencyCode)setPayCurrencyCode(d.payCurrencyCode);
    if(typeof d.payExchangeRate==='number')setPayExchangeRate(d.payExchangeRate);
    if(d.cashCurrencyCode)setCashCurrencyCode(d.cashCurrencyCode);
    if(typeof d.cashExchangeRate==='number')setCashExchangeRate(d.cashExchangeRate);
    if(d.bankCurrencyCode)setBankCurrencyCode(d.bankCurrencyCode);
    if(typeof d.bankExchangeRate==='number')setBankExchangeRate(d.bankExchangeRate);
    setSelectedBankTreasuryCode(d.selectedBankTreasuryCode??'');
    if(d.selectedCashTreasuryCode)setSelectedCashTreasuryCode(d.selectedCashTreasuryCode);
    resumedMobileHeldIdRef.current=held.id;
    setShowHeldModal(false);posSound.beep();
  };

  const handleDeleteHeldInvoice=async(id:string)=>{
    if(heldBusy||heldOperationRef.current)return;
    if(!window.confirm('هل تريد حذف المعلّق نهائيًا من PostgreSQL؟'))return;
    heldGeneration.current++;
    heldOperationRef.current=true;setHeldBusy(true);
    try{
      await deleteCentralHeldInvoice(id);
      const remaining=await removeLocalHeld<MobileHeldInvoice>(heldCacheKey,id);
      setHeldInvoices(remaining);
      if(resumedMobileHeldIdRef.current===id)resumedMobileHeldIdRef.current=null;
      posSound.beep();
    }catch(error){
      alert('تعذر حذف الفاتورة المعلقة من PostgreSQL، وستبقى محفوظة.\n'+String(error));
    }finally{heldOperationRef.current=false;setHeldBusy(false);}
  };

  const handleApplyDelivery = (fee: number, notes: string) => {
    const deliveryInventoryItem: InventoryItem = {
      id: 'srv-delivery-mobile',
      code: 'DELIVERY',
      barcode: 'DELIVERY',
      name: 'خدمة توصيل',
      description: 'خدمة توصيل طلبات',
      sellingPrice: fee,
      purchasePrice: fee, // بالتكلفة الأصلية دون مربح
      stockQuantity: 0,   // ليس لها مخزن ولا رصيد
      minAlertQuantity: 0,
      unit: 'خدمة',
      category: 'خدمات'
    };

    setCart(prev => {
      const existingIdx = prev.findIndex(ci => ci.item.id === 'srv-delivery-mobile' || ci.item.name === 'خدمة توصيل');
      if (existingIdx >= 0) {
        const updated = {
          ...prev[existingIdx],
          unitPrice: fee,
          notes: notes || 'خدمة توصيل مباشر'
        };
        const rest = prev.filter((_, idx) => idx !== existingIdx);
        return [updated, ...rest];
      } else {
        const newItem: MobileCartItem = {
          id: `ci-delivery-${Date.now()}`,
          item: deliveryInventoryItem,
          quantity: 1,
          unitPrice: fee,
          discount: 0,
          notes: notes || 'خدمة توصيل مباشر',
          hasDimensions: false,
          length: 1,
          width: 1,
          count: 1
        };
        return [newItem, ...prev];
      }
    });

    setShowDeliveryModal(false);
    posSound.beep();
  };

  const handleRemoveDelivery = () => {
    setCart(prev => prev.filter(ci => ci.item.id !== 'srv-delivery-mobile' && ci.item.name !== 'خدمة توصيل'));
    setShowDeliveryModal(false);
    posSound.beep();
  };

  const handleConsolidateItems = () => {
    if (cart.length <= 1) {
      alert('لا توجد بنود كافية للتجميع.');
      return;
    }
    const map = new Map<string, MobileCartItem>();
    let mergedCount = 0;

    for (const ci of cart) {
      const key = `${ci.item.id}_${ci.unitPrice}_${ci.hasDimensions ? `${ci.length}x${ci.width}` : 'nodim'}_${ci.notes || ''}`;
      if (map.has(key)) {
        const existing = map.get(key)!;
        existing.quantity = Number((existing.quantity + ci.quantity).toFixed(2));
        mergedCount++;
      } else {
        map.set(key, { ...ci });
      }
    }

    if (mergedCount > 0) {
      setCart(Array.from(map.values()));
      posSound.beep();
      alert(`تم تجميع ${mergedCount} بند مكرر بنجاح.`);
    } else {
      alert('الأصناف مجمعة بالفعل، لا يوجد بنود مكررة.');
    }
  };

  const handleCancelInvoice = () => {
    if(nonSaleLock.current)return;
    if (cart.length === 0) {
      return;
    }
    if (window.confirm('هل تريد إلغاء الفاتورة بالكامل وتفريغ البنود؟')) {
      resumedMobileHeldIdRef.current=null;
      draftId.current = crypto.randomUUID();
      setCart([]);
      setGlobalDiscount('');
      setPaidAmountInput('');
      setInvoiceNotes('');
      setCustomerNameInput('زبون نقدي / عام');
      setSelectedCustomerId('');
      setSelectedSubCustomerId('');
      setCustomSubCustomerName('');
      setPartyTypeMode('customer');
      setIsPaymentModalOpen(false);
      posSound.beep();
    }
  };

  const handleDeleteTopItem = () => {
    if (cart.length === 0) {
      alert('الفاتورة فارغة، لا يوجد بنود لحذفها.');
      return;
    }
    const topItem = cart[0];
    if (window.confirm(`حذف آخر بند مضاف: "${topItem.item.name}"؟`)) {
      removeFromCart(topItem.id);
      posSound.beep();
    }
  };

  // Totals calculations
  const operationRows:CashierRow[]=cart.map(ci=>({itemId:ci.item.id,itemName:ci.item.name,quantity:ci.quantity,unitPrice:ci.unitPrice,discount:ci.discount,notes:ci.notes,unit:ci.item.unit,itemCode:ci.item.code,barcode:ci.item.barcode,hasDimensions:ci.hasDimensions,length:ci.length,width:ci.width,count:ci.count}));
  const operationCalc=useMemo(()=>{try{if(operation==='purchase')return calculateCashierPurchase(operationRows,settings.taxNumber?settings.taxRate||0:0,Number(globalDiscount||0),'amount',0);if(isReturnOperation&&returnSource)return cashierReturnQuote(operation,returnSource,salesReturns,purchaseReturns,stockMovements,operationRows);return null;}catch{return null;}},[operation,returnSource,cart,globalDiscount,settings.taxRate,settings.taxNumber,salesReturns,purchaseReturns,stockMovements]);
  const saleSubtotal = useMemo(() => {
    return cart.reduce((sum, item) => sum + (item.quantity * item.unitPrice), 0);
  }, [cart]);

  const subtotal=operation==='sale'?saleSubtotal:operation==='purchase'&&operationCalc&&'gross' in operationCalc?operationCalc.gross:operationCalc?.subtotal||0;
  const totalItemDiscounts = useMemo(() => {
    return cart.reduce((sum, item) => sum + (item.discount || 0), 0);
  }, [cart]);

  const parsedGlobalDiscount = Math.max(0, parseFloat(globalDiscount) || 0);
  const totalDiscount = totalItemDiscounts + parsedGlobalDiscount;

  const taxRate = settings.taxRate || 0;
  const taxableAmount = Math.max(0, subtotal - totalDiscount);
  const saleTaxAmount = settings.taxNumber ? Number(((taxableAmount * taxRate) / 100).toFixed(2)) : 0;
  const taxAmount=operation==='sale'?saleTaxAmount:operationCalc?.taxAmount||0;
  const netTotal = operation==='sale'?Number((taxableAmount + taxAmount).toFixed(2)):operationCalc?.totalAmount||0;

  // Invoice and tender are distinct. The numeric input is in the selected tender currency.
  const invoiceRate=selectedCurrencyCode==='ILS'?1:(payExchangeRate>0?payExchangeRate:1);
  const tenderCurrencyCode=paymentMethod==='card'?bankCurrencyCode:cashCurrencyCode;
  const tenderRate=tenderCurrencyCode==='ILS'?1:Math.max(0.0001,paymentMethod==='card'?bankExchangeRate:cashExchangeRate);
  const tenderSymbol=currencies.find(c=>c.code===tenderCurrencyCode)?.symbol||tenderCurrencyCode;
  const totalBase=Number((netTotal*invoiceRate).toFixed(2));
  const fullTender=Number((totalBase/tenderRate).toFixed(2));
  const rawLivePaid=paidAmountInput.trim()!==''?parseFloat(paidAmountInput):(operation!=='sale'||paymentMethod==='credit'?0:fullTender);
  const effectivePaid=Number.isFinite(rawLivePaid)?Math.max(0,rawLivePaid):0;
  const effectivePaidBase=Number((effectivePaid*tenderRate).toFixed(2));
  const effectiveRemaining=Math.max(0,Number((netTotal-effectivePaidBase/invoiceRate).toFixed(2)));

  const isMainCustomerSelected = Boolean(
    selectedCustomerId ||
    (partyTypeMode !== 'customer' && customerNameInput.trim() !== '') ||
    (partyTypeMode === 'customer' && customerNameInput.trim() !== '' && customerNameInput.trim() !== 'زبون نقدي / عام')
  );
  const hasSubCustomerSpecified = Boolean(
    selectedSubCustomerId ||
    customSubCustomerName.trim() !== ''
  );
  const isRemainingAllowed = isMainCustomerSelected || hasSubCustomerSpecified;

  // Handle Checkout & Save (Strict Online-Only Synchronous Posting)
  const handleNonSaleCheckout=async(autoPrint:boolean)=>{
    if(nonSaleLock.current||!allowedOperations.has(operation)||heldOperationRef.current||!operationCalc||operationCalc.totalAmount<=0)return false;
    const cash=paymentMethod==='card'||paymentMethod==='bank_transfer'?0:effectivePaid,bank=paymentMethod==='card'||paymentMethod==='bank_transfer'?effectivePaid:0;
    if(effectivePaidBase>totalBase+0.005){alert('التسوية تتجاوز الإجمالي.');return false;}
    nonSaleLock.current=true;
    try{
      const now=new Date(),date=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
      if(operation==='purchase'){
        if(!('gross' in operationCalc))throw Error('PURCHASE_CALC_INVALID');
        const target=partyTypeMode==='employee'?employees.find(p=>p.id===selectedCustomerId):parties.find(p=>p.id===selectedCustomerId&&(p.type===partyTypeMode||p.type==='both'));
        const branch=branches.find(b=>b.id===activeBranchId&&allowedBranchIds.has(b.id)),warehouse=warehouses.find(w=>w.id===activeWarehouseId&&w.branchId===branch?.id&&w.status==='active');
        if(!target||!branch||!warehouse||selectedSubCustomerId||customSubCustomerName.trim())throw Error('حدد الطرف الرئيسي والمخزن النشط.');
        const saved=await createPurchaseInvoice({requestId:draftId.current,date,supplierId:partyTypeMode==='supplier'?target.id:'',supplierName:target.name,counterpartyType:partyTypeMode,counterpartyId:target.id,counterpartyName:target.name,branchId:branch.id,branchName:branch.name,warehouseId:warehouse.id,warehouseName:warehouse.name,currency:activeCurrency.code,currencySymbol:activeCurrency.symbol,exchangeRate:invoiceRate,items:operationCalc.items,subtotal:operationCalc.subtotal,taxRate:settings.taxNumber?taxRate:0,taxAmount:operationCalc.taxAmount,totalAmount:operationCalc.totalAmount,paidAmount:Number((effectivePaidBase/invoiceRate).toFixed(2)),paymentMethod:bank>0?'bank_transfer':cash>0?'cash':'credit',cashPaidAmount:cash,cashPaymentCurrency:cashCurrencyCode,cashPaymentExchangeRate:cashCurrencyCode==='ILS'?1:cashExchangeRate,cashTreasuryAccountCode:'CASH-1101',bankPaidAmount:bank,bankPaymentCurrency:bankCurrencyCode,bankPaymentExchangeRate:bankCurrencyCode==='ILS'?1:bankExchangeRate,bankTreasuryAccountCode:selectedBankTreasuryCode,notes:invoiceNotes,overallDiscountAmount:operationCalc.overallDiscountAmount});
        setSuccessNotification({number:saved.invoiceNumber,total:saved.totalAmount});if(autoPrint)setSelectedPurchaseForPrint(saved);
      }else{
        if(!returnSource||'gross' in operationCalc||parsedGlobalDiscount||operationRows.some(r=>r.discount))throw Error('RETURN_SOURCE_REQUIRED');
        if(activeCurrency.code!==(returnSource.currency||'ILS')||invoiceRate!==(returnSource.exchangeRate||1))throw Error('RETURN_ORIGINAL_CURRENCY_REQUIRED');
        const originalParty=returnSource.counterpartyId||('customerName' in returnSource?returnSource.customerId:returnSource.supplierId);
        if(originalParty!==selectedCustomerId||partyTypeMode!==(returnSource.counterpartyType||(operation==='saleReturn'?'customer':'supplier')))throw Error('RETURN_ORIGINAL_PARTY_REQUIRED');
        if(operationRows.some(r=>!returnAvailability?.available.some(a=>a.itemId===r.itemId&&Math.abs(a.unitPrice-r.unitPrice)<0.000001)))throw Error('RETURN_ORIGINAL_PRICE_REQUIRED');
        const settlement=cashierReturnSettlement(cash,bank,operationCalc.totalAmount,activeCurrency.code,cashCurrencyCode,bankCurrencyCode,selectedBankTreasuryCode);
        if(effectivePaid>0&&tenderRate!==invoiceRate)throw Error('RETURN_ORIGINAL_RATE_REQUIRED');
        const request={requestId:draftId.current,date,...settlement,notes:invoiceNotes};
        if(operation==='saleReturn'){const saved=await createLinkedSalesReturnAtomic({...request,invoiceId:returnSource.id,items:operationRows.map(r=>({itemId:r.itemId,quantity:r.quantity}))});setSuccessNotification({number:saved.returnNumber,total:saved.totalAmount});if(autoPrint)setSelectedSalesReturnForPrint(saved);}
        else{const source=returnSource as import('../../types').PurchaseInvoice;const saved=await createPurchaseReturn({...request,purchaseInvoiceId:source.id,supplierId:source.supplierId,supplierName:source.supplierName,items:operationCalc.items,subtotal:operationCalc.subtotal,taxRate:source.taxRate,taxAmount:operationCalc.taxAmount,totalAmount:operationCalc.totalAmount});setSuccessNotification({number:saved.returnNumber,total:saved.totalAmount});if(autoPrint)setSelectedReturnForPrint(saved);}
      }
      resumedMobileHeldIdRef.current=null;draftId.current=crypto.randomUUID();setCart([]);setGlobalDiscount('');setPaidAmountInput('');setInvoiceNotes('');setReturnSourceId('');if(operation==='purchase'){resetPurchaseParty();setPaymentMethod('cash');}else{setCustomerNameInput('');setSelectedCustomerId('');setPaymentMethod('credit');}setSelectedSubCustomerId('');setCustomSubCustomerName('');setIsPaymentModalOpen(false);posSound.success();return true;
    }catch(e){alert('تعذر الحفظ: '+String(e));return false;}finally{nonSaleLock.current=false;}
  };
  const handleCheckout = async (autoPrint: boolean = false) => {
    if(operation!=='sale')return handleNonSaleCheckout(autoPrint);
    if (cart.length === 0) {
      alert('الرجاء إضافة أصناف إلى الفاتورة أولاً');
      return;
    }

    // Offline checkout is allowed after the durable IndexedDB local save succeeds.

    if (onlineInvoicePostingService.isPostingBusy()) {
      alert('جاري ترحيل فاتورة سابقة حالياً بالتتابع إلى السيرفر... يرجى الانتظار ثوانٍ معدودة لإتمام الترحيل أولاً بأول.');
      return;
    }

    try {
      const paid=effectivePaid;
      const remaining=effectiveRemaining;
      if(effectivePaidBase>totalBase&&(partyTypeMode!=='customer'||!selectedCustomerId||(parties.find(p=>p.id===selectedCustomerId)?.code==='CUST-0001'&&!selectedSubCustomerId))){alert('اختر حساب زبون محدد لتسجيل الدفعة الزائدة على حسابه.');return;}

      // If remaining balance exists, validate that it is associated with a specific customer or sub-customer
      if (totalBase-effectivePaidBase > 0.005) {
        const isMainCustomer = Boolean(
          selectedCustomerId ||
          (partyTypeMode !== 'customer' && customerNameInput.trim() !== '') ||
          (partyTypeMode === 'customer' && customerNameInput.trim() !== '' && customerNameInput.trim() !== 'زبون نقدي / عام')
        );
        const hasSubCustomer = Boolean(
          selectedSubCustomerId ||
          customSubCustomerName.trim() !== ''
        );

        if (!isMainCustomer && !hasSubCustomer) {
          alert(
            `خطأ في حفظ الفاتورة:\n\n` +
            `يوجد متبقي على الفاتورة بقيمة ${remaining.toFixed(2)} ${activeCurrency.symbol}.\n\n` +
            `لتسجيل متبقي (ذمة/آجل)، يجب إما:\n` +
            `1) اختيار أو كتابة اسم ${partyTypeMode === 'supplier' ? 'المورد' : partyTypeMode === 'employee' ? 'الموظف' : 'العميل'}.\n` +
            `2) أو كتابة اسم الزبون الفرعي في خانة الاسم الفرعي لتسجيل المديونية عليه.`
          );
          return;
        }
      }

      const itemsPayload = cart.map(ci => ({
        item: ci.item,
        quantity: ci.quantity,
        unitPrice: ci.unitPrice,
        discount: ci.discount,
        notes: ci.hasDimensions
          ? `مقاس: ${ci.length}م × ${ci.width}م (عدد ${ci.count}) | ${ci.notes}`
          : ci.notes
      }));

      let effectiveCustomerName = customerNameInput.trim();
      if (!effectiveCustomerName) {
        effectiveCustomerName = partyTypeMode === 'customer'
          ? 'زبون نقدي / عام'
          : partyTypeMode === 'supplier'
          ? 'مورد عام'
          : 'موظف';
      }

      const subCustName = selectedSubCustomerId
        ? parties.find(p => p.id === selectedSubCustomerId)?.name
        : customSubCustomerName.trim();

      // Store the parent separately. The explicit subcustomer fields below
      // preserve the walk-in or linked child for every display surface.
      if(partyTypeMode==='customer'){
        if(selectedCustomerId)effectiveCustomerName=parties.find(p=>p.id===selectedCustomerId)?.name||effectiveCustomerName;
        else if(effectiveCustomerName==='زبون نقدي / عام')effectiveCustomerName='زبون نقدي';
      }

      // Method-specific currency and exchange rate resolution
      const activeCashCurr = currencies.find(c => c.code === cashCurrencyCode) || activeCurrency;
      const activeBankCurr = currencies.find(c => c.code === bankCurrencyCode) || activeCurrency;

      const effectiveTreasuryCode = paymentMethod === 'card'
        ? selectedBankTreasuryCode
        : 'CASH-1101';
      if (paymentMethod === 'card' && !bankTreasuries.some(t => t.accountCode === selectedBankTreasuryCode)) {
        alert('اختر الصندوق البنكي أو المحفظة قبل الحفظ.');
        return;
      }

      onlineInvoicePostingService.stageInvoiceDraft({
        cart,
        customerNameInput,
        selectedCustomerId,
        timestamp: Date.now()
      });

      const postRes = await postPosSaleOnline(
        itemsPayload,
        effectiveCustomerName,
        paymentMethod,
        selectedCustomerId || undefined,
        invoiceNotes.trim() || `فاتورة كاشير هاتف - ${paymentMethod === 'cash' ? 'نقداً' : paymentMethod === 'card' ? 'شبكة/بنك' : 'آجل'}`,
        {
          taxRate: taxRate,
          paidAmount: Number((effectivePaidBase/invoiceRate).toFixed(2)),
          currency: activeCurrency.code,
          currencySymbol: activeCurrency.symbol,
          exchangeRate: invoiceRate,
          treasuryAccountCode: effectiveTreasuryCode,
          cashPaidAmount: paymentMethod === 'cash' || paymentMethod === 'credit' ? paid : 0,
          cashTreasuryCode: 'CASH-1101',
          cashCurrency: activeCashCurr.code,
          cashExchangeRate: cashCurrencyCode==='ILS'?1:cashExchangeRate,
          bankPaidAmount: paymentMethod === 'card' ? paid : 0,
          bankTreasuryCode: selectedBankTreasuryCode,
          bankCurrency: activeBankCurr.code,
          bankExchangeRate: bankCurrencyCode==='ILS'?1:bankExchangeRate,
          branchId: activeBranchId,
          counterpartyType: partyTypeMode,
          counterpartyId: selectedCustomerId || undefined,
          subCustomerId: selectedSubCustomerId && !isInvoiceOnlySubCustomer({id: selectedSubCustomerId}) ? selectedSubCustomerId : undefined,
          subCustomerName: subCustName || undefined,
          customCustomerText: subCustName || undefined,
          posDraftId:draftId.current,
          userId: currentUserId,
          userName: currentUser?.fullName || currentUser?.username || 'كاشير الهاتف',
          notes: invoiceNotes.trim()
        }
      );

      if (!postRes.success || !postRes.invoice) {
        alert(`تعذر الترحيل السحابي للفاتورة: ${postRes.error || 'خطأ غير معروف'}\nكافة الأصناف والمدخلات محفوظة في السلة.`);
        return;
      }

      const createdInvoice = postRes.invoice;
      // A walk-in sub-customer is recorded under the permanent main customer
      // only after this invoice has been durably accepted.
      // An atomically linked sub-customer must not be created a second time.
      if (partyTypeMode === 'customer' && selectedCustomerId && subCustName && !createdInvoice.subCustomerId) {
        const parent = parties.find(p => p.id === selectedCustomerId && !p.isSubCustomer);
        const walkInName = cleanSubCustomerName(subCustName);
        if (parent && walkInName && !registeredSubCustomer(parties, parent.id, walkInName)) {
          try {
            addParty({
              type: 'customer', name: walkInName,
              isSubCustomer: true, parentPartyId: parent.id,
              openingBalance: 0, initialBalance: 0
            });
          } catch (error) {
            // The accounting invoice remains saved; read-only history lookup
            // will still group it by its name and parent.
            console.warn('Mobile walk-in registration pending:', error);
          }
        }
      }
      onlineInvoicePostingService.clearStagedInvoiceDraft();

      setSuccessNotification({
        number: createdInvoice.invoiceNumber,
        total: netTotal
      });

      if (autoPrint) {
        setSelectedInvoiceForPrint(createdInvoice);
        setDirectPrintOptions({ format: 'thermal', autoPrint: true });
      }

      // Keep the old hold available but never reuse its ID for the next sale.
      resumedMobileHeldIdRef.current=null;
      // Reset
      try {
        activeDraftStorage.removeItem(MOBILE_POS_DRAFT_KEY);
        // Retain the immutable completed attempt: an old recovery draft must
      // never create a second posting. A new form receives a new draft ID.
      } catch {}
      draftId.current = crypto.randomUUID();
      setCart([]);
      setGlobalDiscount('');
      setPaidAmountInput('');
      setCustomSubCustomerName('');
      setSelectedSubCustomerId('');
      setInvoiceNotes('');
      setIsPaymentModalOpen(false);

      posSound.beep();
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([40, 60, 40]);
      }

      setTimeout(() => {
        setSuccessNotification(null);
      }, 5000);
      return true;
    } catch (e) {
      console.error('Error in mobile checkout:', e);
      alert('حدث خطأ أثناء حفظ الفاتورة');
    }
  };

  React.useEffect(() => {
    const result = peekMasterResult();
    if (!result) return;
    if (result.kind === 'employee') {
      const employee = employees.find(e => e.id === result.id);
      if (!employee) return;
      consumeMasterResult();
      setPartyTypeMode('employee');
      setSelectedCustomerId(employee.id);
      setCustomerNameInput(employee.name);
      return;
    }
    if (result.kind === 'item') {
      const item = inventory.find(i => i.id === result.id);
      if (!item) return;
      consumeMasterResult();
      // Item add remains an explicit cart action on mobile, not a hidden
      // creation of stock quantity or financial lines.
      setSearchBarcodeQuery(item.barcode || item.code || item.name);
      return;
    }
    const party = parties.find(p => p.id === result.id);
    if (!party) return;
    consumeMasterResult();
    if (result.isSubCustomer) {
      setSelectedSubCustomerId(party.id);
      setCustomSubCustomerName(party.name);
      return;
    }
    setPartyTypeMode(result.kind === 'supplier' ? 'supplier' : 'customer');
    setSelectedCustomerId(party.id);
    setCustomerNameInput(party.name);
  }, [parties, employees, inventory]);

  // Register before paint so rapid navigation cannot race a recently edited cart.
  React.useLayoutEffect(()=>{
    const onLeaveIntent=(event:Event)=>{
      if(leaveApprovedRef.current)return;
      const intent=event as CustomEvent<PosLeaveIntentDetail>;
      if(!intent.detail?.targetTab)return;
      const hasDraft=cart.length>0 || !!invoiceNotes.trim() ||
        !!customSubCustomerName.trim() || !!globalDiscount.trim() ||
        !!paidAmountInput.trim() || (!isDefaultPurchaseParty&&(!!selectedCustomerId || (customerNameInput.trim()!=='' && customerNameInput.trim()!=='زبون نقدي / عام'))) || !!selectedSubCustomerId;
      if(hasDraft || onlineInvoicePostingService.isPostingBusy() || heldOperationRef.current){
        event.preventDefault();
        setLeaveTargetTab(intent.detail.targetTab);
      }else{
        try{
          activeDraftStorage.setItem(MOBILE_POS_DRAFT_KEY,'{}');
          if(activeDraftStorage.getItem(MOBILE_POS_DRAFT_KEY)!=='{}')
            throw new Error('POS_DRAFT_CLEAR_NOT_CONFIRMED');
        }catch{
          event.preventDefault();
          alert('تعذّر تجهيز فاتورة فارغة عند العودة، لذلك بقيت شاشة الكاشير مفتوحة.');
        }
      }
    };
    window.addEventListener(POS_LEAVE_INTENT_EVENT,onLeaveIntent);
    return()=>window.removeEventListener(POS_LEAVE_INTENT_EVENT,onLeaveIntent);
  },[cart,invoiceNotes,customSubCustomerName,globalDiscount,paidAmountInput,
    customerNameInput,selectedCustomerId,selectedSubCustomerId,MOBILE_POS_DRAFT_KEY]);

  const completeMobileDeparture=async(destination:string)=>{
    try{
      activeDraftStorage.setItem(MOBILE_POS_DRAFT_KEY,'{}');
      if(activeDraftStorage.getItem(MOBILE_POS_DRAFT_KEY)!=='{}')throw new Error('POS_DRAFT_CLEAR_NOT_CONFIRMED');
      await flushActiveDraft(MOBILE_POS_DRAFT_KEY);
    }catch(error){
      console.error('Unable to reset mobile cashier draft before navigation',error);
      alert('تعذّر تأكيد فتح كاشير فارغ على هذا الجهاز. لن نغادر تلقائياً، ويرجى عدم مسح بيانات الموقع.');
      return;
    }
    leaveApprovedRef.current=true;
    try{setActiveTab(destination);}finally{leaveApprovedRef.current=false;}
    setLeaveTargetTab(null);
  };
  const resolveMobileDeparture=async(action:'save'|'hold'|'discard')=>{
    if(!leaveTargetTab||leaveBusy||onlineInvoicePostingService.isPostingBusy()||heldOperationRef.current)return;
    const destination=leaveTargetTab;
    setLeaveBusy(true);
    try{
    if(action==='discard'){
      draftId.current=crypto.randomUUID();
      resumedMobileHeldIdRef.current=null;
      setCart([]);setGlobalDiscount('');setPaidAmountInput('');setInvoiceNotes('');
      setCustomSubCustomerName('');setSelectedSubCustomerId('');
      if(operation==='purchase'){resetPurchaseParty();}else{setCustomerNameInput(operation==='sale'?'زبون نقدي / عام':'');setSelectedCustomerId('');}
      setReturnSourceId('');setPartyTypeMode(operation==='sale'||operation==='saleReturn'?'customer':'supplier');setIsPaymentModalOpen(false);
      await completeMobileDeparture(destination);
      return;
    }
      allowLocalHoldForLeaveRef.current=action==='hold';
      const saved=action==='save'?await handleCheckout(false):await handleHoldInvoice();
      if(saved===true)await completeMobileDeparture(destination);
    }catch(error){
      console.error('Cashier leave action failed',error);
      alert('تعذّر إكمال العملية، بقيت الفاتورة في شاشة الكاشير. تحقق من حالة الحفظ قبل إعادة المحاولة.');
    }finally{
      allowLocalHoldForLeaveRef.current=false;
      setLeaveBusy(false);
    }
  };

  const cycleCashierOperation=async()=>{
    if(nonSaleLock.current||onlineInvoicePostingService.isPostingBusy()||heldOperationRef.current||leaveTargetTab||isPaymentModalOpen)return;
    const dirty=cart.length>0||!!invoiceNotes.trim()||!!customSubCustomerName.trim()||Number(globalDiscount||0)!==0||Number(paidAmountInput||0)!==0||!!selectedSubCustomerId||(!isDefaultPurchaseParty&&(!!selectedCustomerId||(customerNameInput.trim()!==''&&customerNameInput.trim()!=='زبون نقدي / عام')));
    if(dirty){alert('احفظ الفاتورة أو علّقها أو ألغها أولًا قبل تبديل العملية.');return;}
    try{activeDraftStorage.setItem(MOBILE_POS_DRAFT_KEY,'{}');if(activeDraftStorage.getItem(MOBILE_POS_DRAFT_KEY)!=='{}')throw Error('DRAFT_NOT_CONFIRMED');await flushActiveDraft(MOBILE_POS_DRAFT_KEY);}catch{alert('تعذر تأكيد المسودة المحلية.');return;}
    const next=nextCashierOperation(operation,allowedOperations);if(next===operation)return;
    const generalSupplier=next==='purchase'?parties.find(isCashSupplier):undefined;
    setOperation(next);setReturnSourceId('');draftId.current=crypto.randomUUID();setPartyTypeMode(next==='sale'||next==='saleReturn'?'customer':'supplier');setCustomerNameInput(next==='sale'?'زبون نقدي / عام':generalSupplier?.name||'');setSelectedCustomerId(generalSupplier?.id||'');setPaidAmountInput('');setPaymentMethod(next==='sale'||generalSupplier?'cash':'credit');
  };
  const chooseReturnSource=(id:string)=>{
    if(nonSaleLock.current||cart.length&&!window.confirm('تغيير الفاتورة الأصلية وإلغاء البنود الحالية؟'))return;
    const source=returnSources.find(r=>r.id===id);if(!source)return;
    try{cashierReturnQuote(operation,source,salesReturns,purchaseReturns,stockMovements,[]);}catch(e){alert(String(e));return;}
    setCart([]);setReturnSourceId(id);draftId.current=crypto.randomUUID();setGlobalDiscount('');setPaidAmountInput('');setPaymentMethod('credit');
    const code=source.currency||'ILS',rate=source.exchangeRate||1;setSelectedCurrencyCode(code);setPayCurrencyCode(code);setPayExchangeRate(rate);setCashCurrencyCode(code);setBankCurrencyCode(code);setCashExchangeRate(rate);setBankExchangeRate(rate);
    setPartyTypeMode(source.counterpartyType||(operation==='saleReturn'?'customer':'supplier'));setSelectedCustomerId(source.counterpartyId||('customerName' in source?source.customerId:source.supplierId)||'');setCustomerNameInput('customerName' in source?source.customerName:source.supplierName);setSelectedSubCustomerId('');setCustomSubCustomerName('');
  };
  const [requestedSource,setRequestedSource]=useState<{id:string;mode:CashierOperation}|null>(null);
  useEffect(()=>{
    const request=consumeCashierRequest();if(!request)return;
    if(!allowedOperations.has(request.operation)){alert('لا تملك صلاحية العملية المطلوبة.');return;}
    const dirty=cart.length>0||!!invoiceNotes.trim()||!!customSubCustomerName.trim()||Number(globalDiscount||0)!==0||Number(paidAmountInput||0)!==0||!!selectedSubCustomerId||!!returnSourceId||!!resumedMobileHeldIdRef.current||(!isDefaultPurchaseParty&&(!!selectedCustomerId||(customerNameInput.trim()!==''&&customerNameInput.trim()!=='زبون نقدي / عام')));
    if(dirty||nonSaleLock.current||heldOperationRef.current){alert('توجد مسودة في الكاشير. احفظها أو علّقها أولًا؛ لم تُستبدل بياناتها.');return;}
    const target=request.operation==='purchase'?(request.partyId?parties.find(p=>p.id===request.partyId&&(p.type==='supplier'||p.type==='both')):parties.find(isCashSupplier)):undefined;
    if(request.partyId&&!target){alert('المورد المطلوب غير متاح.');return;}
    setOperation(request.operation);setReturnSourceId('');draftId.current=crypto.randomUUID();setPartyTypeMode(request.operation==='purchase'||request.operation==='purchaseReturn'?'supplier':'customer');setCustomerNameInput(target?.name||'');setSelectedCustomerId(target?.id||'');setPaidAmountInput('');setPaymentMethod(isCashSupplier(target)?'cash':'credit');if(request.sourceId)setRequestedSource({id:request.sourceId,mode:request.operation});
  },[]);
  useEffect(()=>{if(requestedSource&&requestedSource.mode===operation){setRequestedSource(null);if(returnSources.some(r=>r.id===requestedSource.id))chooseReturnSource(requestedSource.id);else alert('الفاتورة الأصلية غير متاحة في هذا الفرع.');}},[requestedSource,operation]);
  return (
    <div className="flex flex-col h-full bg-[#f1f5f9] w-full overflow-hidden text-slate-800 selection:bg-blue-500 selection:text-white" dir="rtl">
      {draftStorageFailed&&<div role="alert" className="bg-amber-100 text-red-800 p-2 text-xs">تعذّر تأكيد حفظ المسودة محلياً. لا تغلق الكاشير قبل حفظها أو تعليقها بنجاح.</div>}
      {!cart.length&&recoverableMobileDrafts.length>0&&<div className="bg-amber-50 p-2 text-xs">مسودات من جلسات سابقة (راجع سجل الفواتير قبل الاستعادة): {recoverableMobileDrafts.map(d=><button key={d.key} className="border rounded px-2 py-1" onClick={async()=>{if(!window.confirm('استعادة المسودة؟ تأكد أنها غير مفتوحة في تبويب آخر وغير معتمدة مسبقاً.'))return;try{activeDraftStorage.setItem(MOBILE_POS_DRAFT_KEY,d.raw);await flushActiveDraft(MOBILE_POS_DRAFT_KEY);window.location.reload();}catch{alert('تعذّر تأكيد حفظ نسخة الاسترداد.');}}}>{d.customer}</button>)}</div>}
      {leaveTargetTab && <PosLeaveDialog busy={leaveBusy}
        onCancel={()=>{if(!leaveBusy)setLeaveTargetTab(null);}}
        onAction={action=>{void resolveMobileDeparture(action);}}/>}
      {/* ========================================================================= */}
      {/* TOP HEADER: Shortcuts Toolbar (تعليق، المعلقة، توصيل، تجميع، إلغاء، حذف، العملة) */}
      {/* ========================================================================= */}
      <div className="bg-[#0f172a] text-white px-2 py-1 shadow-md shrink-0 border-b border-slate-800">
        <div className="flex items-center justify-between gap-1.5 w-full">
          {/* Action buttons in 2 compact rows without any scrollbar */}
          <div className="flex items-center gap-1 flex-1 min-w-0">
            {/* زر الرجوع للرئيسية */}
            <button
              onClick={() => setActiveTab('home')}
              className="h-[52px] px-2 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-300 hover:text-white active:scale-95 transition-all flex items-center justify-center shrink-0 border border-slate-700/80"
              title="الرئيسية"
            >
              <ArrowRight className="w-4 h-4" />
            </button>

            {/* شبكة الأزرار على سطرين متجانبين */}
            <CashierOperationButton mode={operation} onCycle={()=>void cycleCashierOperation()} disabled={heldBusy||nonSaleLock.current}/>
            <div className="grid grid-rows-2 grid-flow-col auto-cols-fr gap-1 flex-1 min-w-0">
              {/* Row 1, Col 1: تعليق الفاتورة */}
              <button
                type="button"
                onClick={handleHoldInvoice}
                className="h-[25px] px-1.5 rounded-md bg-slate-800 hover:bg-amber-500/20 text-amber-400 border border-slate-700 hover:border-amber-500/50 flex items-center justify-center gap-1 text-[10px] font-bold active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                title="تعليق الفاتورة الحالية"
              >
                <PauseCircle className="w-3 h-3 text-amber-400 shrink-0" />
                <span>تعليق</span>
              </button>

              {/* Row 2, Col 1: الفواتير المعلقة */}
              <button
                type="button"
                onClick={() => setShowHeldModal(true)}
                className="h-[25px] px-1.5 rounded-md bg-slate-800 hover:bg-blue-500/20 text-blue-400 border border-slate-700 hover:border-blue-500/50 flex items-center justify-center gap-1 text-[10px] font-bold active:scale-95 transition-all relative cursor-pointer whitespace-nowrap"
                title="الفواتير المعلقة"
              >
                <History className="w-3 h-3 text-blue-400 shrink-0" />
                <span>المعلقة</span>
                {heldInvoices.length > 0 && (
                  <span className="bg-blue-500 text-white font-mono text-[8px] font-black rounded-full px-1 py-0 leading-tight">
                    {heldInvoices.length}
                  </span>
                )}
              </button>

              {/* Row 1, Col 2: خدمة التوصيل */}
              <button
                type="button"
                onClick={() => setShowDeliveryModal(true)}
                className="h-[25px] px-1.5 rounded-md bg-slate-800 hover:bg-emerald-500/20 text-emerald-400 border border-slate-700 hover:border-emerald-500/50 flex items-center justify-center gap-1 text-[10px] font-bold active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                title="خدمة التوصيل"
              >
                <Truck className="w-3 h-3 text-emerald-400 shrink-0" />
                <span>توصيل</span>
              </button>

              {/* Row 2, Col 2: زر تجميع الأصناف */}
              <button
                type="button"
                onClick={handleConsolidateItems}
                className="h-[25px] px-1.5 rounded-md bg-slate-800 hover:bg-purple-500/20 text-purple-400 border border-slate-700 hover:border-purple-500/50 flex items-center justify-center gap-1 text-[10px] font-bold active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                title="تجميع الأصناف المتشابهة"
              >
                <Layers className="w-3 h-3 text-purple-400 shrink-0" />
                <span>تجميع</span>
              </button>

              {/* Row 1, Col 3: زر إلغاء */}
              <button
                type="button"
                onClick={handleCancelInvoice}
                className="h-[25px] px-1.5 rounded-md bg-slate-800 hover:bg-orange-500/20 text-orange-400 border border-slate-700 hover:border-orange-500/50 flex items-center justify-center gap-1 text-[10px] font-bold active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                title="إلغاء الفاتورة وتفريغ السلة"
              >
                <RotateCcw className="w-3 h-3 text-orange-400 shrink-0" />
                <span>إلغاء</span>
              </button>

              {/* Row 2, Col 3: زر حذف */}
              <button
                type="button"
                onClick={handleDeleteTopItem}
                className="h-[25px] px-1.5 rounded-md bg-slate-800 hover:bg-rose-500/20 text-rose-400 border border-slate-700 hover:border-rose-500/50 flex items-center justify-center gap-1 text-[10px] font-bold active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                title="حذف آخر صنف مضاف"
              >
                <Trash2 className="w-3 h-3 text-rose-400 shrink-0" />
                <span>حذف</span>
              </button>
            </div>
          </div>

          {/* Left side: Currency Button & Exchange Rate Input & Desktop switch */}
          <div className="flex flex-col gap-1 shrink-0">
            {/* Row 1: Currency Button + Desktop switch */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowCurrencyModal(true)}
                className="h-[25px] px-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 flex items-center gap-1 text-[10px] font-bold active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                title="اختيار العملة"
              >
                <Coins className="w-3 h-3 text-amber-400 shrink-0" />
                <span>العملة ({activeCurrency.symbol})</span>
              </button>

              {onSwitchToDesktop && (
                <button
                  onClick={onSwitchToDesktop}
                  className="h-[25px] w-[25px] rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 flex items-center justify-center active:scale-95 transition-all shrink-0"
                  title="عرض مكتبي"
                >
                  <Monitor className="w-3 h-3 text-blue-400" />
                </button>
              )}
            </div>

            {/* Row 2: Exchange Rate Input (خانة كتابة وتحديد سعر الصرف) */}
            <div className="h-[25px] bg-slate-800/90 border border-slate-700 rounded-md px-1.5 flex items-center justify-between gap-1 shadow-xs">
              <span className="text-[9px] font-bold text-amber-400/90 shrink-0 select-none">سعر الصرف:</span>
              <input
                type="number"
                step="any"
                min="0.0001"
                disabled={selectedCurrencyCode==='ILS'}
                value={selectedCurrencyCode==='ILS'?1:payExchangeRate}
                onChange={(e) => {
                  const val = Math.max(0.0001, parseFloat(e.target.value) || 1.0);
                  setPayExchangeRate(val);
                }}
                className="w-14 text-center text-[10px] font-mono font-black text-white bg-slate-900/80 border border-slate-600/80 rounded px-0.5 py-0.5 focus:border-amber-400 focus:bg-slate-950 outline-none transition-colors"
                title="تحديد سعر صرف العملة المعتمد في الفاتورة"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Success Notification Banner */}
      {successNotification && (
        <div className="bg-emerald-600 text-white p-2.5 px-4 flex items-center justify-between text-xs font-bold animate-in slide-in-from-top duration-200 shrink-0 shadow-md">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4" />
            <span>حُفظت الفاتورة #{successNotification.number} على هذا الجهاز بانتظار المزامنة ({successNotification.total.toFixed(2)} {activeCurrency.symbol})</span>
          </div>
          <button onClick={() => setSuccessNotification(null)} className="p-1">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MAIN CASHIER BODY (Scrollable Layout ordered as requested)                 */}
      {/* 1. اسم الزبون                                                             */}
      {/* 2. تحته الزبون الفرعي                                                    */}
      {/* 3. تحته البحث بالباركود أو الصنف وزر الكاميرا                            */}
      {/* 4. تحت الفاتورة وقائمة الأصناف مع المقاسات والملاحظات                     */}
      {/* 5. تحت تدرج آلية الدفع كاملة                                              */}
      {/* ========================================================================= */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5">
        {/* ========================================================================= */}
        {/* 1. اسم العميل والاسم الفرعي وزر التبديل (عميل / مورد / زبون)              */}
        {/* ========================================================================= */}
        <div className="bg-white p-2.5 rounded-2xl border border-slate-200 shadow-xs space-y-2">
          {isReturnOperation&&<select className="w-full rounded border p-1 text-xs" aria-label="الفاتورة الأصلية" value={returnSourceId} onChange={e=>chooseReturnSource(e.target.value)}><option value="">اختر الفاتورة الأصلية</option>{returnSources.map(r=><option key={r.id} value={r.id}>{r.invoiceNumber} — {'customerName' in r?r.customerName:r.supplierName}</option>)}</select>}
          {/* Main Customer Name Input with Toggle Button */}
          <div className="flex items-center gap-1.5">
            {/* Toggle Button: زبون ⇆ مورد ⇆ موظف */}
            <button
              type="button"
              onClick={() => {
                setPartyTypeMode(prev => {
                  let next: 'customer' | 'supplier' | 'employee' = 'customer';
                  if (prev === 'customer') next = 'supplier';
                  else if (prev === 'supplier') next = 'employee';
                  else next = 'customer';

                  if (next === 'customer') {
                    setCustomerNameInput('زبون نقدي / عام');
                  } else {
                    setCustomerNameInput(next==='supplier'&&operation==='purchase'?primarySupplier?.name||'':'');
                  }
                  setSelectedCustomerId(next==='supplier'&&operation==='purchase'?primarySupplier?.id||'':'');
                  setSelectedSubCustomerId('');
                  setShowPartySuggestions(false);
                  posSound.beep();
                  return next;
                });
              }}
              className={`h-9 px-3 rounded-full border-2 font-extrabold text-xs flex items-center gap-1.5 shrink-0 transition-all cursor-pointer shadow-xs active:scale-95 ${
                partyTypeMode === 'customer'
                  ? 'bg-amber-50/80 text-amber-900 border-amber-400 hover:bg-amber-100'
                  : partyTypeMode === 'supplier'
                  ? 'bg-purple-50/80 text-purple-900 border-purple-400 hover:bg-purple-100'
                  : 'bg-teal-50/80 text-teal-900 border-teal-400 hover:bg-teal-100'
              }`}
              title="اضغط للتبديل: زبون ⇆ مورد ⇆ موظف"
            >
              <span className="text-[13px]">
                {partyTypeMode === 'customer' ? 'زبون' : partyTypeMode === 'supplier' ? 'مورد' : 'موظف'}
              </span>
              <ArrowLeftRight className="w-3.5 h-3.5 opacity-80 shrink-0" />
            </button>

            {/* Customer / Supplier / Employee Name Input with live search/suggestions */}
            <div className="relative flex-1">
              <div className="flex items-center">
                <input
                  type="text"
                  value={!selectedCustomerId&&customerNameInput==='زبون نقدي / عام'?'':customerNameInput}
                  onChange={(e) => {
                    setCustomerNameInput(e.target.value);
                    setSelectedCustomerId('');
                    setShowPartySuggestions(true);
                  }}
                  onFocus={() => setShowPartySuggestions(true)}
                  placeholder={
                    partyTypeMode === 'customer'
                      ? 'اسم الزبون (افتراضي: زبون نقدي)...'
                      : partyTypeMode === 'supplier'
                      ? 'أدخل أو ابحث عن اسم المورد...'
                      : 'أدخل أو ابحث عن اسم الموظف...'
                  }
                  className="w-full bg-slate-50 hover:bg-slate-100/80 focus:bg-white border border-slate-200 focus:border-blue-500 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 placeholder-slate-400 focus:outline-none transition-colors"
                />
                {customerNameInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomerNameInput(partyTypeMode === 'customer' ? 'زبون نقدي / عام' : partyTypeMode==='supplier'&&operation==='purchase'?primarySupplier?.name||'':'');
                      setSelectedCustomerId(partyTypeMode==='supplier'&&operation==='purchase'?primarySupplier?.id||'':'');
                      setSelectedSubCustomerId('');
                      setShowPartySuggestions(false);
                    }}
                    className="absolute left-2 text-slate-400 hover:text-slate-600 p-1"
                    title={partyTypeMode === 'customer' ? 'إعادة تعيين للزبون العام' : 'مسح خانة البحث'}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Suggestions Dropdown (Filtered by Party Type) */}
              {showPartySuggestions && matchingParties.length > 0 && (
                <div className="absolute top-full right-0 left-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-50 max-h-52 overflow-y-auto divide-y divide-slate-100">
                  <div className="px-3 py-1 bg-slate-50 border-b border-slate-100 flex items-center justify-between text-[10px] text-slate-500 font-bold sticky top-0">
                    <span>
                      {partyTypeMode === 'customer' ? 'الزبائن والعملاء' : partyTypeMode === 'supplier' ? 'الموردين' : 'الموظفين'}
                    </span>
                    <span className="font-mono text-slate-400">{matchingParties.length} نتيجة</span>
                  </div>
                  {matchingParties.map((item: any, idx: number) => {
                    if (partyTypeMode === 'employee') {
                      return (
                        <button
                          key={`mob-emp-sug-${item.id || idx}-${idx}`}
                          type="button"
                          onClick={() => {
                            setCustomerNameInput(item.name);
                            setSelectedCustomerId(item.id);
                            setSelectedSubCustomerId('');
                            setShowPartySuggestions(false);
                            posSound.beep();
                          }}
                          className="w-full text-right px-3 py-2 text-xs font-bold hover:bg-teal-50 flex items-center justify-between transition-colors cursor-pointer"
                        >
                          <div className="flex flex-col text-right">
                            <span className="text-slate-800 font-extrabold">{item.name}</span>
                            <span className="text-[10px] text-slate-500 font-normal">
                              {item.jobTitle || 'موظف'} {item.department ? `• قسم: ${item.department}` : ''} {item.phone ? `• هاتف: ${item.phone}` : ''}
                            </span>
                          </div>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded font-bold bg-teal-50 text-teal-700 border border-teal-200 shrink-0">
                            {item.code || 'موظف'}
                          </span>
                        </button>
                      );
                    }

                    // Customer or Supplier
                    return (
                      <button
                        key={`mob-cust-sug-${item.id || idx}-${idx}`}
                        type="button"
                        onClick={() => {
                          setCustomerNameInput(item.name);
                          setSelectedCustomerId(item.id);
                          setSelectedSubCustomerId('');
                          setShowPartySuggestions(false);
                          posSound.beep();
                        }}
                        className={`w-full text-right px-3 py-2 text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                          partyTypeMode === 'supplier' ? 'hover:bg-purple-50' : 'hover:bg-blue-50'
                        }`}
                      >
                        <div className="flex flex-col text-right">
                          <span className="text-slate-800 font-extrabold">{item.name}</span>
                          <span className="text-[10px] text-slate-500 font-normal">
                            {item.phone ? `هاتف: ${item.phone}` : ''} {item.code ? `• كود: ${item.code}` : ''}
                          </span>
                        </div>
                        {item.balance !== undefined && item.balance !== 0 ? (
                          <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-bold shrink-0 ${
                            item.balance > 0 ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}>
                            {item.balance.toFixed(2)} {activeCurrency.symbol}
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold text-slate-400 shrink-0">
                            {partyTypeMode === 'supplier' ? 'مورد' : 'عميل'}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Sub-Customer / Department Name Input (Shown for Customers) */}
          {partyTypeMode === 'customer' && (
            <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
              <span className="text-[11px] font-bold text-slate-400 shrink-0 px-1">الاسم الفرعي:</span>
              {subCustomersForCustomer.length > 0 && (
                <select
                  value={selectedSubCustomerId}
                  onChange={(e) => {
                    const match = subCustomersForCustomer.find(p => p.id === e.target.value);
                    setSelectedSubCustomerId(match && !isInvoiceOnlySubCustomer(match) ? match.id : '');
                    setCustomSubCustomerName(match?.name || '');
                  }}
                  className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-800 focus:outline-none focus:border-blue-500"
                >
                  <option value="">-- اختياري: اختر الفرع أو الجهة التابعة --</option>
                  {subCustomersForCustomer.map(sub => (
                    <option key={sub.id} value={sub.id}>
                      {sub.name} {sub.phone ? `(${sub.phone})` : ''}
                    </option>
                  ))}
                </select>
              )}
                <input
                  type="text"
                  placeholder="الاسم الفرعي / القسم / المستلم (اختياري)..."
                  value={customSubCustomerName}
                  onChange={(e) => {setCustomSubCustomerName(e.target.value);setSelectedSubCustomerId('');}}
                  className="flex-1 bg-slate-50 hover:bg-slate-100/80 focus:bg-white border border-slate-200 focus:border-blue-500 rounded-xl px-2.5 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-none transition-colors"
                />
              {(selectedSubCustomerId || customSubCustomerName) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSubCustomerId('');
                    setCustomSubCustomerName('');
                  }}
                  className="p-1.5 text-slate-400 hover:text-rose-500 rounded-lg shrink-0"
                  title="مسح الاسم الفرعي"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* ========================================================================= */}
        {/* 3. دمج البحث والباركود في خانة واحدة ذكية ومضغوطة للشاشة                  */}
        {/* ========================================================================= */}
        <div className="bg-white p-2 rounded-2xl border border-blue-200 shadow-xs space-y-1.5">
          {/* Matched item indicator (if barcode/code recognized) */}
          {matchedItem && (
            <div className="flex items-center justify-between bg-emerald-50 border border-emerald-200 px-2 py-1 rounded-xl text-xs font-bold text-emerald-800 animate-in fade-in">
              <span className="truncate flex-1">الصنف: {matchedItem.name}</span>
              <span className="font-mono text-emerald-700 mr-2 shrink-0 flex items-center gap-1">
                {(() => {
                  const prcInfo = getOperationPrice(matchedItem);
                  return (
                    <>
                      {prcInfo.isSpecialPrice && <span className="text-[10px] text-amber-600 font-bold">★ سعر خاص:</span>}
                      <span>{(prcInfo.price || 0).toFixed(2)} {activeCurrency.symbol}</span>
                    </>
                  );
                })()}
              </span>
            </div>
          )}

          {/* Unified Barcode/Search, Qty, Price, Add Button Row */}
          <div className="grid grid-cols-12 gap-1.5 items-end">
            {/* Unified Search / Barcode Input with Camera + Search/Barcode icons */}
            <div className="col-span-5 relative">
              <label className="block text-[10px] font-bold text-slate-500 mb-0.5">البحث أو الباركود:</label>
              <div className="relative">
                <input
                  ref={barcodeInputRef}
                  data-pos-barcode-input="true"
                  type="text"
                  value={searchBarcodeQuery}
                  onFocus={()=>setItemSearchOpen(true)}
                  onBlur={()=>setItemSearchOpen(false)}
                  onChange={e => setSearchBarcodeQuery(e.target.value)}
                  onKeyDown={e => {
                    const code = e.currentTarget.value.trim();
                    const isExactBarcode = Boolean(code) && inventory.some(i =>
                      matchItemByBarcode(i, code) || i.code === code);
                    if (e.key === 'Enter' || (e.key === 'Tab' && isExactBarcode)) {
                      e.preventDefault();
                      handleDirectAdd(undefined, isExactBarcode ? code : undefined);
                    }
                  }}
                  placeholder="اسم أو باركود..."
                  className="w-full bg-slate-50 border border-slate-300 focus:border-blue-500 rounded-xl pr-2 pl-7 py-1.5 text-xs font-bold text-slate-900 shadow-inner focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setIsCameraModalOpen(true)}
                  className="absolute left-1 top-1/2 -translate-y-1/2 p-1 text-blue-600 hover:bg-blue-100 rounded-lg cursor-pointer"
                  title="مسح بالكاميرا"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Quantity */}
            <div className="col-span-2">
              <label className="block text-[10px] font-bold text-slate-500 mb-0.5 text-center">الكمية:</label>
              <input
                type="number"
                min="0.01"
                step="any"
                value={essentialQty}
                onChange={e => setEssentialQty(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleDirectAdd();
                  }
                }}
                className="w-full bg-slate-50 border border-slate-300 focus:border-blue-500 rounded-xl py-1.5 px-1 text-xs font-mono font-black text-center text-slate-900 shadow-inner focus:outline-none"
              />
            </div>

            {/* Price */}
            <div className="col-span-3">
              <label className="block text-[10px] font-bold text-slate-500 mb-0.5 text-center">السعر:</label>
              <input
                type="number"
                step="any"
                value={essentialPrice}
                onChange={e => setEssentialPrice(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleDirectAdd();
                  }
                }}
                placeholder="0.00"
                className="w-full bg-slate-50 border border-slate-300 focus:border-blue-500 rounded-xl py-1.5 px-1 text-xs font-mono font-black text-center text-slate-900 shadow-inner focus:outline-none"
              />
            </div>

            {/* Add Button */}
            <div className="col-span-2">
              <button
                type="button"
                onClick={() => handleDirectAdd()}
                className="w-full h-[33px] bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-1 shadow-sm transition-all cursor-pointer"
                title="إضافة الصنف"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>إضافة</span>
              </button>
            </div>
          </div>

          {/* Search suggestions dropdown when typing */}
          {(itemSearchOpen||searchBarcodeQuery.trim()) && !matchedItem && filteredItems.length > 0 && (
            <div className="max-h-40 overflow-y-auto space-y-1 divide-y divide-slate-100 bg-slate-50 rounded-xl p-1 border border-blue-200 shadow-md">
              {filteredItems.map((item, idx) => (
                <div
                  key={`mob-bc-item-${item.id || idx}-${idx}`}
                  onMouseDown={e=>e.preventDefault()}
                  onClick={() => {
                    setItemSearchOpen(false);
                    handleDirectAdd(item);
                  }}
                  className="p-1.5 flex items-center justify-between text-xs hover:bg-blue-100/70 rounded-lg cursor-pointer transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-bold text-slate-800 block truncate">{item.name}</span>
                    <span className="text-[10px] text-slate-400 font-mono">#{item.code || item.barcode || '—'}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-bold font-mono text-blue-600 text-xs flex items-center gap-1">
                      {(() => {
                        const pInfo = getOperationPrice(item);
                        return (
                          <>
                            {pInfo.isSpecialPrice && <span className="text-[10px] text-amber-600 font-bold" title="سعر خاص للعميل">★</span>}
                            <span>{(pInfo.price || 0).toFixed(2)} {activeCurrency.symbol}</span>
                          </>
                        );
                      })()}
                    </span>
                    <div className="w-5 h-5 rounded bg-emerald-600 text-white flex items-center justify-center">
                      <Plus className="w-3 h-3" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {barcodeAlertMsg && (
            <div className="text-xs font-bold text-rose-700 bg-rose-50 px-2.5 py-1 rounded-lg border border-rose-200 flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{barcodeAlertMsg}</span>
            </div>
          )}
        </div>

        {/* ========================================================================= */}
        {/* 4. الفاتورة وقائمة الأصناف مع المقاسات والملاحظات                          */}
        {/* ========================================================================= */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          {/* Cart items list - sequential index and newest item always on top */}
          <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {cart.map((ci, index) => {
              const lineTotal = ci.quantity * ci.unitPrice - (ci.discount || 0);
              const isNameLong = ci.item.name.length > 22;
              return (
                <div key={ci.id} className="px-2.5 py-1.5 space-y-1 hover:bg-slate-50/80 transition-colors">
                  {/* Top: Sequential number + Name & Line Total */}
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 flex-1 min-w-0">
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-slate-100 text-slate-700 font-mono text-[10px] font-black border border-slate-200 shrink-0">
                        #{index + 1}
                      </span>
                      <span
                        className={`font-bold text-slate-900 truncate block flex-1 ${isNameLong ? 'text-[11px]' : 'text-xs'}`}
                        title={ci.item.name}
                      >
                        {ci.item.name}
                      </span>
                    </div>
                    <span className="text-xs font-black font-mono text-emerald-600 shrink-0">
                      {lineTotal.toFixed(2)} {activeCurrency.symbol}
                    </span>
                  </div>

                  {/* Micro-badge for dimensions & notes if present */}
                  {(ci.hasDimensions || ci.notes) && (
                    <div className="bg-amber-50 text-amber-900 text-[9px] font-bold px-1.5 py-0.5 rounded border border-amber-200/80 flex items-center gap-1 truncate max-w-full">
                      <Ruler className="w-2.5 h-2.5 text-amber-600 shrink-0" />
                      <span className="truncate">
                        {ci.hasDimensions ? `${ci.length}م × ${ci.width}م (${ci.count}ق = ${ci.quantity}م²)` : ''}
                        {ci.notes ? ` • ${ci.notes}` : ''}
                      </span>
                    </div>
                  )}

                  {/* Bottom: Price Input (Editable!) + Stepper + Dimensions + Delete */}
                  <div className="flex items-center justify-between gap-1 pt-0.5">
                    {/* Price Input (Directly editable on mobile!) */}
                    {(() => {
                      const isSpecial = getOperationPrice(ci.item).isSpecialPrice;
                      return (
                        <div className={`flex items-center gap-1 px-1.5 py-0.5 rounded-lg border shrink-0 ${isSpecial ? 'bg-amber-100/80 border-amber-300 font-bold' : 'bg-slate-100 border-slate-200'}`} title={isSpecial ? 'سعر خاص معتمد لهذا العميل' : undefined}>
                          <span className={`text-[10px] font-bold ${isSpecial ? 'text-amber-800' : 'text-slate-500'}`}>
                            {isSpecial ? '★ خاص:' : 'السعر:'}
                          </span>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            readOnly={isReturnOperation} value={ci.unitPrice}
                            onChange={(e) => updateUnitPrice(ci.id, parseFloat(e.target.value) || 0)}
                            className="w-14 text-center text-xs font-mono font-bold bg-white border border-slate-300 rounded px-1 py-0.5 text-slate-900 focus:outline-none focus:border-blue-500"
                            title="تعديل سعر الصنف"
                          />
                        </div>
                      );
                    })()}

                    {/* Stepper (Quantity) */}
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => updateQuantity(ci.id, -1)}
                        className="w-6 h-6 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center font-bold active:scale-95 text-xs"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="number"
                        step="any"
                        value={ci.quantity}
                        onChange={(e) => {
                          const val = Math.max(0.01, parseFloat(e.target.value) || 1);
                          setCart(prev => prev.map(item => item.id === ci.id ? { ...item, quantity: val } : item));
                        }}
                        className="w-10 text-center text-xs font-mono font-bold bg-slate-50 border border-slate-200 rounded py-0.5"
                      />
                      <button
                        type="button"
                        onClick={() => updateQuantity(ci.id, 1)}
                        className="w-6 h-6 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center font-bold active:scale-95 text-xs"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>

                    {/* Dimensions & Trash */}
                    <div className="flex items-center gap-1 shrink-0">
                      {isSquareMeterUnit(ci.item.unit, ci.item.unitCalculationType) && (
                        <button
                          type="button"
                          onClick={() => openDimensionsModal(ci)}
                          className={`p-1 rounded-md text-[10px] font-bold flex items-center gap-0.5 border transition-colors cursor-pointer ${
                            ci.hasDimensions || ci.notes
                              ? 'bg-amber-100 border-amber-300 text-amber-800'
                              : 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200'
                          }`}
                          title="المقاسات والملاحظات"
                        >
                          <Ruler className="w-3 h-3 text-amber-600" />
                          <span className="text-[9px] hidden min-[360px]:inline">مقاس</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => removeFromCart(ci.id)}
                        className="p-1 text-slate-400 hover:text-rose-600 rounded transition-colors"
                        title="حذف الصنف"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}

            {cart.length === 0 && (
              <div className="text-center py-8 text-slate-400">
                <ShoppingCart className="w-8 h-8 mx-auto mb-1.5 opacity-30 text-slate-500" />
                <p className="text-xs font-bold text-slate-600">الفاتورة فارغة</p>
                <p className="text-[11px] text-slate-400 mt-0.5">امسح الباركود أو ابحث عن الأصناف لإضافتها</p>
              </div>
            )}
          </div>
        </div>

      </div>

      {/* ========================================================================= */}
      {/* BOTTOM BAR: Quick Summary & Open Payment Modal Button                     */}
      {/* ========================================================================= */}
      {cart.length > 0 && (
        <div className="bg-white border-t border-slate-200 p-2 px-3 shadow-lg flex items-center justify-between gap-3 shrink-0 z-20">
          <div className="flex flex-col min-w-0">
            <span className="text-[11px] font-bold text-slate-500 truncate">
              {cart.length} صنف • الإجمالي:
            </span>
            <span className="text-base font-black text-blue-700 font-mono">
              {netTotal.toFixed(2)} {activeCurrency.symbol}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsPaymentModalOpen(true)}
            className="flex-1 max-w-[220px] bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-black py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer"
          >
            <CreditCard className="w-4 h-4" />
            <span>الدفع وإنهاء الفاتورة</span>
          </button>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: Payment & Final Checkout (شاشة الدفع وإنهاء الفاتورة)             */}
      {/* ========================================================================= */}
      {isPaymentModalOpen && (
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex flex-col justify-end animate-in fade-in">
          <div className="bg-white rounded-t-3xl p-3.5 space-y-2.5 max-h-[90vh] overflow-y-auto animate-in slide-in-from-bottom duration-200 shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold">
                  <CreditCard className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-black text-slate-900">شاشة الدفع وإنهاء الفاتورة</h3>
                  <p className="text-[10px] text-slate-500 font-mono">
                    {cart.length} صنف • الصافي المطلوب: {netTotal.toFixed(2)} {activeCurrency.symbol}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPaymentModalOpen(false)}
                className="p-1.5 rounded-lg bg-slate-100 text-slate-400 hover:text-slate-600 active:scale-95"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Payment Method Selector (Compact 3 buttons) */}
            <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setPaymentMethod('cash')}
                className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-all cursor-pointer ${
                  paymentMethod === 'cash'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Banknote className="w-3.5 h-3.5" />
                <span>نقدي</span>
              </button>
              <button
                type="button"
                onClick={() => setPaymentMethod('card')}
                className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-all cursor-pointer ${
                  paymentMethod === 'card'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>شبكة/بنك</span>
              </button>
              <button
                type="button"
                onClick={() => setPaymentMethod('credit')}
                className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-all cursor-pointer ${
                  paymentMethod === 'credit'
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>آجل (ذمم)</span>
              </button>
            </div>

            {/* Cash Payment Details: Currency, Exchange Rate & Treasury */}
            {paymentMethod === 'cash' && (
              <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-2 space-y-2 animate-in fade-in">
                {/* Currency & Exchange Rate Row for Cash */}
                <div className="flex items-center justify-between gap-2 bg-white/90 p-1.5 rounded-lg border border-emerald-200">
                  <span className="text-[11px] font-bold text-emerald-950 flex items-center gap-1 shrink-0">
                    <Coins className="w-3.5 h-3.5 text-emerald-600" />
                    <span>عملة النقد:</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={cashCurrencyCode}
                      onChange={(e) => {
                        const code = e.target.value;
                        setCashCurrencyCode(code);
                        const curr = currencies.find(c => c.code === code);
                        setCashExchangeRate(code === 'ILS' ? 1.0 : curr?.rateAgainstBase || 1.0);
                      }}
                      className="bg-emerald-50 text-[11px] font-bold text-emerald-950 px-2 py-1 rounded border border-emerald-300 focus:outline-none cursor-pointer"
                      title="عملة الدفع النقدي"
                    >
                      {currencies.map(c => (
                        <option key={c.code} value={c.code}>
                          {c.name || c.code} ({c.symbol})
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-1 bg-white px-1.5 py-0.5 rounded border border-emerald-300" title="سعر صرف العملة النقدية">
                      <span className="text-[9px] text-slate-500 font-bold">صرف:</span>
                      <input
                        type="number"
                        step="any"
                        min="0.0001"
                        disabled={cashCurrencyCode === 'ILS'}
                        value={cashCurrencyCode === 'ILS' ? 1 : cashExchangeRate}
                        onChange={(e) => setCashExchangeRate(Math.max(0.0001, parseFloat(e.target.value) || 1.0))}
                        className={`w-12 text-center text-[11px] font-mono font-bold rounded px-0.5 py-0.5 ${
                          cashCurrencyCode === 'ILS' ? 'opacity-60 cursor-not-allowed bg-slate-100' : 'bg-white text-slate-900'
                        }`}
                        title="سعر صرف العملة النقدية لتحديد القيمة بالشيكل"
                      />
                    </div>
                  </div>
                </div>

                {/* Cash Treasury Selector (إذا وجد أكثر من صندوق نقدي) */}
                {cashTreasuries.length > 1 && (
                  <div className="space-y-1">
                    <label className="block text-[10px] font-bold text-emerald-900 flex items-center gap-1">
                      <span>صندوق النقدية للإيداع:</span>
                    </label>
                    <select
                      value={selectedCashTreasuryCode}
                      onChange={(e) => setSelectedCashTreasuryCode(e.target.value)}
                      className="w-full bg-white border border-emerald-300 rounded-lg px-2 py-1 text-xs font-bold text-slate-800 focus:outline-none focus:border-emerald-500"
                    >
                      {cashTreasuries.map(c => (
                        <option key={c.accountCode || c.id} value={c.accountCode}>
                          {c.name} ({c.accountCode})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            {/* Bank/Card Payment Details: Currency, Exchange Rate & Bank Account / Treasury Dropdown */}
            {paymentMethod === 'card' && (
              <div className="bg-blue-50/80 border border-blue-200 rounded-xl p-2 space-y-2 animate-in fade-in">
                {/* Currency & Exchange Rate Row for Bank/Card */}
                <div className="flex items-center justify-between gap-2 bg-white/90 p-1.5 rounded-lg border border-blue-200">
                  <span className="text-[11px] font-bold text-blue-950 flex items-center gap-1 shrink-0">
                    <Coins className="w-3.5 h-3.5 text-blue-600" />
                    <span>عملة البنك:</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={bankCurrencyCode}
                      onChange={(e) => {
                        const code = e.target.value;
                        setBankCurrencyCode(code);
                        const curr = currencies.find(c => c.code === code);
                        setBankExchangeRate(code === 'ILS' ? 1.0 : curr?.rateAgainstBase || 1.0);
                      }}
                      className="bg-blue-50 text-[11px] font-bold text-blue-950 px-2 py-1 rounded border border-blue-300 focus:outline-none cursor-pointer"
                      title="عملة الدفع البنكي / الشبكة"
                    >
                      {currencies.map(c => (
                        <option key={c.code} value={c.code}>
                          {c.name || c.code} ({c.symbol})
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-1 bg-white px-1.5 py-0.5 rounded border border-blue-300" title="سعر صرف العملة البنكية">
                      <span className="text-[9px] text-slate-500 font-bold">صرف:</span>
                      <input
                        type="number"
                        step="any"
                        min="0.0001"
                        disabled={bankCurrencyCode === 'ILS'}
                        value={bankCurrencyCode === 'ILS' ? 1 : bankExchangeRate}
                        onChange={(e) => setBankExchangeRate(Math.max(0.0001, parseFloat(e.target.value) || 1.0))}
                        className={`w-12 text-center text-[11px] font-mono font-bold rounded px-0.5 py-0.5 ${
                          bankCurrencyCode === 'ILS' ? 'opacity-60 cursor-not-allowed bg-slate-100' : 'bg-white text-slate-900'
                        }`}
                        title="سعر صرف العملة البنكية لتحديد القيمة بالشيكل"
                      />
                    </div>
                  </div>
                </div>

                {/* Bank Account / Treasury Dropdown */}
                <div className="space-y-1">
                  <label className="block text-[10px] font-bold text-blue-900 flex items-center gap-1">
                    <Building2 className="w-3.5 h-3.5 text-blue-600" />
                    <span>الصندوق أو الحساب البنكي المسجل:</span>
                  </label>
                  <select
                    value={selectedBankTreasuryCode}
                    disabled={bankTreasuries.length===0}
                    onChange={(e) => setSelectedBankTreasuryCode(e.target.value)}
                    className="w-full bg-white border border-blue-300 rounded-lg px-2 py-1 text-xs font-bold text-slate-800 focus:outline-none focus:border-blue-500"
                  >
                    {bankTreasuries.map(b => (
                      <option key={b.accountCode || b.id} value={b.accountCode}>
                        {b.name} ({b.accountCode})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Invoice / Payment Notes Field */}
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                placeholder="ملاحظات الفاتورة أو الدفع (اختياري)..."
                value={invoiceNotes}
                onChange={(e) => setInvoiceNotes(e.target.value)}
                className="w-full bg-slate-50 hover:bg-slate-100/80 focus:bg-white border border-slate-200 focus:border-blue-500 rounded-xl px-2.5 py-1 text-xs text-slate-800 placeholder-slate-400 focus:outline-none transition-colors"
              />
              {invoiceNotes && (
                <button
                  type="button"
                  onClick={() => setInvoiceNotes('')}
                  className="p-1 text-slate-400 hover:text-rose-500 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Financial Summary Breakdown (Compact 2-col / inline) */}
            <div className="bg-slate-50 rounded-xl p-2 space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-slate-600">
                <span className="text-[11px]">المجموع:</span>
                <span className="font-mono font-bold text-slate-800">{subtotal.toFixed(2)} {activeCurrency.symbol}</span>
              </div>

              {/* Discount Input */}
              <div className="flex items-center justify-between text-slate-700">
                <span className="flex items-center gap-0.5 text-[11px]">
                  <Percent className="w-3 h-3 text-amber-500" />
                  <span>خصم:</span>
                </span>
                <div className="w-20">
                  <input
                    type="number"
                    placeholder="0.00"
                    value={globalDiscount}
                    onChange={(e) => setGlobalDiscount(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-md px-1.5 py-0.5 text-xs font-mono text-center font-bold text-rose-600 focus:outline-none focus:border-rose-400"
                  />
                </div>
              </div>

              {settings.taxNumber && (
                <div className="flex items-center justify-between text-slate-600">
                  <span className="text-[11px]">ضريبة ({taxRate}%):</span>
                  <span className="font-mono font-bold">{taxAmount.toFixed(2)} {activeCurrency.symbol}</span>
                </div>
              )}

              {/* Net Total */}
              <div className="flex items-center justify-between pt-1 border-t border-slate-200 text-xs font-black text-slate-900">
                <span>الصافي المطلوب:</span>
                <div className="text-left font-mono">
                  <span className="text-sm font-black text-blue-700">
                    {netTotal.toFixed(2)} {activeCurrency.symbol}
                  </span>
                  {/* Converted amount in selected payment method currency if different */}
                  {(() => {
                    const currentMethodCurrCode = tenderCurrencyCode;
                    const currentMethodRate = tenderRate;
                    const currentMethodCurr = currencies.find(c => c.code === currentMethodCurrCode);
                    if (currentMethodCurrCode !== activeCurrency.code && currentMethodRate > 0) {
                      return (
                        <span className="block text-[10px] text-emerald-700 font-bold">
                          ≈ {(totalBase / currentMethodRate).toFixed(2)} {currentMethodCurr?.symbol || currentMethodCurrCode}
                        </span>
                      );
                    }
                    return null;
                  })()}
                </div>
              </div>

              {/* Paid Amount Input Row (Available for Cash, Card, Credit) */}
              <div className="pt-1.5 border-t border-slate-200 space-y-1">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1 text-[11px] font-bold text-slate-700">
                    <span>المبلغ المدفوع:</span>
                    <button
                      type="button"
                      onClick={() => setPaidAmountInput(String(fullTender))}
                      className="text-[10px] text-blue-600 hover:underline cursor-pointer"
                      title="دفع كامل المبلغ"
                    >
                      (كامل)
                    </button>
                  </div>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      step="any"
                      placeholder={paymentMethod === 'credit' ? '0.00' : String(fullTender)}
                      value={paidAmountInput}
                      onChange={(e) => setPaidAmountInput(e.target.value)}
                      className="w-24 bg-white border border-slate-300 focus:border-blue-500 rounded-md px-1.5 py-0.5 text-xs font-mono text-center font-bold text-slate-900 focus:outline-none"
                    />
                    <span className="text-[10px] font-bold text-slate-500">{tenderSymbol}</span>
                  </div>
                </div>
                <div className="text-[10px] text-slate-500">المعادل بالشيكل: {effectivePaidBase.toFixed(2)} ₪</div>

                {/* Remaining debt balance & validation badge if remaining > 0 */}
                {effectiveRemaining > 0 && (
                  <div className="mt-1 pt-1 border-t border-slate-200 space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-bold text-rose-700">
                      <span>المتبقي (ذمة):</span>
                      <span className="font-mono text-xs">
                        {effectiveRemaining.toFixed(2)} {activeCurrency.symbol}
                      </span>
                    </div>

                    {!isRemainingAllowed ? (
                      <div className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-1.5 flex items-start gap-1">
                        <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                        <span>لتسجيل متبقي، يجب اختيار عميل رئيسي أو كتابة اسم الزبون الفرعي.</span>
                      </div>
                    ) : (
                      <div className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1 flex items-center gap-1">
                        <Check className="w-3 h-3 text-emerald-600 shrink-0" />
                        <span>سيتم تسجيل المتبقي على حساب العميل / الزبون الفرعي.</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Action Buttons: Save & Save/Print (Compact height) */}
            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => handleCheckout(false)}
                className="w-full bg-slate-900 hover:bg-slate-800 text-white py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all shadow-sm cursor-pointer"
              >
                <Check className="w-4 h-4 text-emerald-400" />
                <span>حفظ الفاتورة</span>
              </button>

              <button
                type="button"
                onClick={() => handleCheckout(true)}
                className="w-full bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all shadow-md cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>حفظ وطباعة</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: Held Invoices (الفواتير المعلقة)                                   */}
      {/* ========================================================================= */}
      {showHeldModal && (
        <div className="fixed inset-0 z-[115] bg-black/70 backdrop-blur-xs flex flex-col justify-end animate-in fade-in">
          <div className="bg-white rounded-t-3xl p-4 space-y-3 max-h-[85vh] overflow-y-auto animate-in slide-in-from-bottom duration-200">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center font-bold">
                  <History className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-black text-slate-900">الفواتير المعلقة ({heldInvoices.length})</h3>
                  <p className="text-[10px] text-slate-500">المعلّقات المؤكَّد حفظها تبقى قابلة للاستئناف</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowHeldModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {heldLoading ? (<p className="text-center p-5 text-xs text-blue-600">جارٍ قراءة الفواتير المعلقة من الجهاز...</p>) : heldInvoices.length === 0 ? (
              <div className="text-center py-8 text-slate-400 space-y-1">
                <PauseCircle className="w-10 h-10 mx-auto text-slate-300" />
                <p className="text-xs font-bold text-slate-600">لا توجد فواتير معلقة حالياً</p>
                <p className="text-[11px] text-slate-400">يمكنك تعليق أي فاتورة مفتوحة عبر زر "تعليق" في الشريط العلوي</p>
              </div>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {heldInvoices.map((held, hIdx) => (
                  <div
                    key={`held-mob-${held.id || hIdx}-${hIdx}`}
                    className="p-3 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-between gap-2 hover:bg-blue-50/50 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-xs text-slate-900 truncate">
                          {invoiceCustomerLabel({customerId:held.customerId,
                            customerName:!held.customerId&&held.customerName==='زبون نقدي / عام'?'زبون نقدي':held.customerName,
                            subCustomerId:held.subCustomerId,subCustomerName:held.customSubCustomerName},parties)}
                          {held.localOnly && <span className="text-[9px] text-amber-700 mr-1">(محلي فقط)</span>}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono">({held.heldAt})</span>
                      </div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-2">
                        <span>{held.cart.length} أصناف</span>
                        <span>•</span>
                        <span className="font-mono font-bold text-emerald-600">
                          {held.totalAmount.toFixed(2)} {activeCurrency.symbol}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={heldBusy}
                        onClick={() => handleResumeHeldInvoice(held)}
                        className="bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold px-2.5 py-1.5 rounded-xl flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                        <span>استئناف</span>
                      </button>
                      <button
                        type="button"
                        disabled={heldBusy}
                        onClick={() => void handleDeleteHeldInvoice(held.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 active:scale-95 transition-all cursor-pointer"
                        title="حذف الفاتورة المعلقة"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: Delivery Service (خدمة التوصيل)                                    */}
      {/* ========================================================================= */}
      {showDeliveryModal && (
        <div className="fixed inset-0 z-[115] bg-black/70 backdrop-blur-xs flex flex-col justify-end animate-in fade-in">
          <div className="bg-white rounded-t-3xl p-4 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold">
                  <Truck className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-black text-slate-900">إضافة خدمة توصيل</h3>
                  <p className="text-[10px] text-slate-500">إدراج أجرة التوصيل كبند مباشر في الفاتورة</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDeliveryModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">قيمة رسوم التوصيل ({activeCurrency.symbol}):</label>
              <input
                type="number"
                step="any"
                min="0"
                value={deliveryFeeInput}
                onChange={(e) => setDeliveryFeeInput(e.target.value)}
                placeholder="15"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-center font-mono font-black text-sm text-slate-900 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">عنوان / تفاصيل التوصيل (اختياري):</label>
              <input
                type="text"
                value={deliveryNotesInput}
                onChange={(e) => setDeliveryNotesInput(e.target.value)}
                placeholder="مثال: توصيل سريع للمنزل - الحي الشمالي..."
                className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-xs text-slate-900 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleApplyDelivery(parseFloat(deliveryFeeInput) || 0, deliveryNotesInput)}
                className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold py-2.5 rounded-xl flex items-center justify-center gap-1.5 active:scale-95 shadow-md cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>إدراج في الفاتورة</span>
              </button>

              {cart.some(ci => ci.item.id === 'srv-delivery-mobile' || ci.item.name === 'خدمة توصيل') && (
                <button
                  type="button"
                  onClick={handleRemoveDelivery}
                  className="bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold px-3 py-2.5 rounded-xl flex items-center justify-center gap-1 active:scale-95 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>إلغاء التوصيل</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: Currency Selector (شاشة اختيار العملة)                             */}
      {/* ========================================================================= */}
      {showCurrencyModal && (
        <div className="fixed inset-0 z-[115] bg-black/70 backdrop-blur-xs flex flex-col justify-end animate-in fade-in">
          <div className="bg-white rounded-t-3xl p-4 space-y-3 max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center font-bold">
                  <Coins className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-black text-slate-900">اختيار عملة الفاتورة</h3>
                  <p className="text-[10px] text-slate-500">العملة الحالية: {activeCurrency.name || activeCurrency.code} ({activeCurrency.symbol})</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCurrencyModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-1.5">
              {currencies.map(c => {
                const isSelected = selectedCurrencyCode === c.code;
                return (
                  <button
                    key={c.code}
                    type="button"
                    onClick={() => {
                      setSelectedCurrencyCode(c.code);
                      setPayCurrencyCode(c.code);
                      setPayExchangeRate(c.rateAgainstBase || 1.0);
                      setShowCurrencyModal(false);
                      posSound.beep();
                    }}
                    className={`w-full p-2.5 rounded-2xl border text-right flex items-center justify-between transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-amber-50 border-amber-300 font-bold text-amber-950'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-7 h-7 rounded-xl bg-white border border-slate-200 font-mono font-black text-xs flex items-center justify-center text-slate-800">
                        {c.symbol}
                      </span>
                      <div>
                        <div className="text-xs font-bold">{c.name || c.code}</div>
                        <div className="text-[10px] text-slate-400 font-mono">{c.code} • سعر الصرف: {c.rateAgainstBase || 1.0}</div>
                      </div>
                    </div>
                    {isSelected && (
                      <span className="w-5 h-5 rounded-full bg-amber-500 text-white flex items-center justify-center">
                        <Check className="w-3 h-3" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: Dimensions & Notes for Custom Sized Items (المقاسات والملاحظات)    */}
      {/* ========================================================================= */}
      {activeDimensionItem && (
        <div className="fixed inset-0 z-[110] bg-black/70 backdrop-blur-xs flex flex-col justify-end animate-in fade-in">
          <div className="bg-white rounded-t-3xl p-4 space-y-3 max-h-[85vh] overflow-y-auto animate-in slide-in-from-bottom duration-200">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center font-bold">
                  <Ruler className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-900">المقاسات وملاحظات التشغيل</h3>
                  <p className="text-[11px] text-slate-500 truncate max-w-xs">{activeDimensionItem.item.name}</p>
                </div>
              </div>
              <button
                onClick={() => setActiveDimensionItem(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Inputs: Length, Width, Count */}
            <div className="grid grid-cols-3 gap-2 bg-slate-50 p-3 rounded-2xl border border-slate-200">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1 text-center">الطول (متر):</label>
                <input
                  type="number"
                  step="any"
                  value={dimLength}
                  onChange={(e) => setDimLength(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-xl py-2 px-1 text-xs font-mono font-bold text-center text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1 text-center">العرض (متر):</label>
                <input
                  type="number"
                  step="any"
                  value={dimWidth}
                  onChange={(e) => setDimWidth(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-xl py-2 px-1 text-xs font-mono font-bold text-center text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1 text-center">العدد (قطع):</label>
                <input
                  type="number"
                  step="any"
                  value={dimCount}
                  onChange={(e) => setDimCount(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-xl py-2 px-1 text-xs font-mono font-bold text-center text-slate-900"
                />
              </div>
            </div>

            {/* Calculated Area Preview */}
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 flex items-center justify-between text-xs text-amber-900 font-bold">
              <span>المساحة الإجمالية المحتسبة:</span>
              <span className="font-mono text-sm">
                {(Math.max(0.01, parseFloat(dimLength) || 1) * Math.max(0.01, parseFloat(dimWidth) || 1) * Math.max(1, parseFloat(dimCount) || 1)).toFixed(3)} م²
              </span>
            </div>

            {/* Notes textarea */}
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                الملاحظات ومواصفات الطباعة والتشغيل:
              </label>
              <textarea
                rows={3}
                placeholder="أدخل أي ملاحظات خاصة بالتشغيل، القص، السلفنة، الخامات..."
                value={dimNotes}
                onChange={(e) => setDimNotes(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Save Button */}
            <button
              type="button"
              onClick={saveDimensions}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-2.5 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition-all cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>تطبيق المقاسات والملاحظات على الصنف</span>
            </button>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: Customer / Supplier / Employee Picker                              */}
      {/* ========================================================================= */}
      {showCustomerPicker && (
        <div className="fixed inset-0 z-[110] bg-black/70 flex flex-col justify-end animate-in fade-in">
          <div className="bg-white rounded-t-3xl max-h-[85vh] flex flex-col p-4 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="font-bold text-xs text-slate-800">
                {partyTypeMode === 'customer' ? 'اختر الزبون / العميل' : partyTypeMode === 'supplier' ? 'اختر المورد' : 'اختر الموظف'}
              </h3>
              <button
                onClick={() => setShowCustomerPicker(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Search Input & Quick Add Button */}
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder={
                    partyTypeMode === 'customer'
                      ? 'ابحث باسم الزبون أو الهاتف...'
                      : partyTypeMode === 'supplier'
                      ? 'ابحث باسم المورد أو الهاتف...'
                      : 'ابحث باسم الموظف أو الوظيفة...'
                  }
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl py-2 pr-9 pl-3 text-xs"
                />
              </div>
              {(
                <button
                  type="button"
                  onClick={() => {
                    setShowCustomerPicker(false);
                    setQuickPartyDialog({initialType: partyTypeMode, initialName: customerSearch.trim()});
                  }}
                  className="bg-emerald-600 text-white text-xs font-bold px-3 py-2 rounded-xl flex items-center gap-1 shrink-0"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>جديد</span>
                </button>
              )}
            </div>

            {/* Entity List */}
            <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 max-h-64 divide-y divide-slate-100">
              {partyTypeMode === 'employee' ? (
                (employees || [])
                  .filter(e => e.status !== 'terminated')
                  .filter(e =>
                    e.name.toLowerCase().includes(customerSearch.toLowerCase()) ||
                    (e.phone && e.phone.includes(customerSearch)) ||
                    (e.jobTitle && e.jobTitle.toLowerCase().includes(customerSearch.toLowerCase())) ||
                    (e.department && e.department.toLowerCase().includes(customerSearch.toLowerCase()))
                  )
                  .map((emp, idx) => (
                    <button
                      key={`mob-emp-${emp.id || idx}-${idx}`}
                      onClick={() => {
                        setSelectedCustomerId(emp.id);
                        setCustomerNameInput(emp.name);
                        setSelectedSubCustomerId('');
                        setCustomSubCustomerName('');
                        setShowCustomerPicker(false);
                        posSound.beep();
                      }}
                      className={`w-full p-2.5 rounded-xl text-right flex items-center justify-between text-xs transition-colors cursor-pointer ${
                        selectedCustomerId === emp.id
                          ? 'bg-teal-50 border border-teal-300 font-bold text-teal-900'
                          : 'hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <div>
                        <div className="font-bold">{emp.name}</div>
                        <span className="text-[10px] text-slate-400">
                          {emp.jobTitle || 'موظف'} {emp.department ? `• ${emp.department}` : ''} {emp.phone ? `• ${emp.phone}` : ''}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded font-bold bg-teal-50 text-teal-700 border border-teal-200 shrink-0">
                        {emp.code || 'موظف'}
                      </span>
                    </button>
                  ))
              ) : (
                parties
                  .filter(p => !p.isSubCustomer && (
                    partyTypeMode === 'supplier'
                      ? (p.type === 'supplier' || p.type === 'both')
                      : (p.type === 'customer' || p.type === 'both')
                  ))
                  .filter(c =>
                    c.name.toLowerCase().includes(customerSearch.toLowerCase()) ||
                    (c.phone && c.phone.includes(customerSearch))
                  )
                  .map((c, idx) => (
                    <button
                      key={`mob-party-${c.id || idx}-${idx}`}
                      onClick={() => {
                        setSelectedCustomerId(c.id);
                        setCustomerNameInput(c.name);
                        setSelectedSubCustomerId('');
                        setCustomSubCustomerName('');
                        setShowCustomerPicker(false);
                        posSound.beep();
                      }}
                      className={`w-full p-2.5 rounded-xl text-right flex items-center justify-between text-xs transition-colors cursor-pointer ${
                        selectedCustomerId === c.id
                          ? 'bg-blue-50 border border-blue-300 font-bold text-blue-900'
                          : 'hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <div>
                        <div className="font-bold">{c.name}</div>
                        {c.phone && <span className="text-[10px] text-slate-400 font-mono">{c.phone}</span>}
                      </div>
                      {c.balance !== undefined && c.balance !== 0 && (
                        <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-bold ${
                          c.balance > 0 ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'
                        }`}>
                          {c.balance.toFixed(2)} {activeCurrency.symbol}
                        </span>
                      )}
                    </button>
                  ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      <QuickAddPartyModal
        isOpen={Boolean(quickPartyDialog)}
        initialType={quickPartyDialog?.initialType || 'customer'}
        lockType
        initialName={quickPartyDialog?.initialName}
        onClose={() => setQuickPartyDialog(null)}
        onSuccess={party => {
          if (!quickPartyDialog) return;
          setPartyTypeMode(quickPartyDialog.initialType);
          setSelectedCustomerId(party.id);
          setCustomerNameInput(party.name);
          setSelectedSubCustomerId('');
          setCustomSubCustomerName('');
          setCustomerSearch('');
          setShowCustomerPicker(false);
        }}
      />

      {/* Camera Barcode Scanner Modal */}
      <BarcodeScannerModal
        isOpen={isCameraModalOpen}
        onClose={() => setIsCameraModalOpen(false)}
        inventory={inventory}
        mode="pos"
        currency={activeCurrency.symbol}
        onScanBarcode={(scannedCode) => {
          setSearchBarcodeQuery(scannedCode);
          setIsCameraModalOpen(false);
          const found = inventory.find(i => matchItemByBarcode(i, scannedCode) || i.code === scannedCode);
          if (found) {
            handleDirectAdd(found, scannedCode);
          }
        }}
        onScanItem={(scannedItem) => {
          setIsCameraModalOpen(false);
          handleDirectAdd(scannedItem, scannedItem.barcode || scannedItem.code || scannedItem.id);
        }}
      />
    </div>
  );
};
