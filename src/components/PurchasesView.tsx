import {independentVouchers} from '../utils/businessDocumentProjection';
import {requestCashier} from '../utils/cashierNavigation';
import {purchaseTreasuryLabels} from '../utils/purchaseTreasuryLabels';
import {sortPartiesByCode} from '../utils/partyUtils';
import {isCashSupplier} from '../utils/cashSupplier';
import {CashierOperationButton} from './pos/CashierOperationButton';
import {displayDocumentNumber, matchesDocumentNumber, displayDocumentReference} from '../utils/documentNumberDisplay';
import React, { useState, useMemo } from 'react';
import { DateInput } from '../components/common/DateInput';
import { useAccounting } from '../context/AccountingContext';
import { claimMasterForm } from '../utils/masterFormNavigation';
import { PurchaseInvoice, PurchaseReturn, PaymentMethod, Party, PaymentVoucher } from '../types';
import {
  Truck,
  Plus,
  Search,
  Calendar,
  Layers,
  Trash2,
  DollarSign,
  CheckCircle,
  Building2,
  Printer,
  RotateCcw,
  Receipt,
  FileText,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Wallet,
  RefreshCw,
  Coins,
  Edit2,
  Phone,
  Mail,
  MapPin,
  User,
  Lock,
  ExternalLink,
  Filter,
  Check,
  Building
} from 'lucide-react';
import { SupplierModal } from './purchases/SupplierModal';
import { SuppliersCompactDirectory } from './SuppliersCompactDirectory';
import {PurchaseInvoiceLinesTable,emptyPurchaseLine,purchaseDraftForItem,purchaseLineAmounts,purchaseLineSummary,type PurchaseLineDraft} from './purchases/PurchaseInvoiceLinesTable';
import {PurchaseInvoiceFooter} from './purchases/PurchaseInvoiceFooter';
import {calculatePurchaseBreakdown,calculatePurchaseSettlement,purchaseMoney,type PurchasePaymentLeg} from '../utils/purchasePaymentConsole';
import { PaymentVoucherModal } from './purchases/PaymentVoucherModal';
import { AutocompleteCombobox } from './common/AutocompleteCombobox';
import { PosFavoritesSidebar } from './pos/PosFavoritesSidebar';
import { matchKeyboardShortcut } from '../utils/keyboardShortcuts';
import type { InventoryItem } from '../types';
import {calculateLinkedPurchaseReturn} from '../sync-next/linkedPurchaseReturn';

interface PurchasesViewProps {
  initialTab?: 'suppliers' | 'invoices' | 'returns' | 'vouchers';
  openNewInvoiceOnMount?:boolean;
  cashierCycle?:()=>void;
  cashierClose?:()=>void;
}

export const PurchasesView: React.FC<PurchasesViewProps> = ({ initialTab = 'suppliers',openNewInvoiceOnMount=false,cashierCycle,cashierClose }) => {
  const {
    purchases,
    purchaseReturns,
    vouchers,
    invoices,
    salesReturns,
    printOrders,
    debtClearings,
    parties,
    addParty,
    inventory,
    addInventoryItem,
    treasuries,
    createPurchaseInvoice,
    deletePurchaseInvoice, hasPermission,setActiveTab:navigateTab,
    createPurchaseReturn,
    deletePurchaseReturn,
    deletePaymentVoucher,
    deleteParty,
    setSelectedPurchaseForPrint,
    setSelectedReturnForPrint,
    setSelectedVoucherForPrint,
    setSelectedPartyForStatement,
    settings,
    currencies, currentUserId, activeBranchId, activeWarehouseId, warehouses, employees, getAllowedBranchesForUser, setSelectedEmployeeForStatement, selectedPurchaseForPrint, selectedReturnForPrint
  } = useAccounting();

  // Top Active Tab: Suppliers vs Invoices vs Returns vs Payment Vouchers
  const [activeTab, setActiveTabState] = useState<'suppliers' | 'invoices' | 'returns' | 'vouchers'>(initialTab);

  const setActiveTab = React.useCallback((tab: 'suppliers' | 'invoices' | 'returns' | 'vouchers') => {
    setActiveTabState(tab);
    try {
      localStorage.setItem('purchases_subtab', tab);
    } catch {}
  }, []);

  React.useEffect(() => { setActiveTabState(initialTab); }, [initialTab]);
  const [searchQuery, setSearchQuery] = useState('');

  // Suppliers Management State
  const [showSupplierModal, setShowSupplierModal] = useState(false);
  const [supplierToEdit, setSupplierToEdit] = useState<Party | null>(null);
  const [supplierFilter, setSupplierFilter] = useState<'all' | 'creditor' | 'debtor' | 'balanced'>('all');

  // Supplier Payment Voucher Modal State
  const [showVoucherModal, setShowVoucherModal] = useState(false);
  const [voucherToEdit, setVoucherToEdit] = useState<PaymentVoucher | null>(null);
  const [voucherTargetSupplier, setVoucherTargetSupplier] = useState<Party | null>(null);
  const [voucherDefaultAmount, setVoucherDefaultAmount] = useState<number | undefined>(undefined);

  // New Purchase Invoice Modal State
  const [showNewPurchaseModal, setShowNewPurchaseModal] = useState(false);
  const [purchaseSidebar,setPurchaseSidebar]=useState<'favorites'|'daily'|'none'>('favorites');

  const purchaseFormRef=React.useRef<HTMLFormElement>(null);
  const purchaseSaveLock=React.useRef(false);
  const [purchaseSaveBusy,setPurchaseSaveBusy]=useState(false);
  const [purchaseNotice,setPurchaseNotice]=useState('');
  const [dailySelection,setDailySelection]=useState('');
  const [heldRevision,setHeldRevision]=useState(0);
  const [showHeldPurchases,setShowHeldPurchases]=useState(false);
  const heldKey='pos_purchase_held_v1:'+currentUserId+':'+activeBranchId;

  const [supplierId, setSupplierId] = useState('');
  type PurchaseTarget='supplier'|'customer'|'employee';
  const [purchaseTarget,setPurchaseTarget]=useState<PurchaseTarget>('supplier');
  const [purchaseBranchId,setPurchaseBranchId]=useState('');
  const [purchaseWarehouseId,setPurchaseWarehouseId]=useState('');
  const allowedPurchaseBranches=getAllowedBranchesForUser().filter(b=>b.status==='active');
  const eligiblePurchaseWarehouses=warehouses.filter(w=>w.branchId===purchaseBranchId&&w.status==='active');
  const purchaseBranch=allowedPurchaseBranches.find(b=>b.id===purchaseBranchId);
  const purchaseWarehouse=eligiblePurchaseWarehouses.find(w=>w.id===purchaseWarehouseId&&w.companyId===purchaseBranch?.companyId);
  const purchaseTargetLabel=purchaseTarget==='supplier'?'المورد':purchaseTarget==='customer'?'العميل':'الموظف';
  const changePurchaseBranch=(id:string)=>{
    setPurchaseBranchId(id);
    const options=warehouses.filter(w=>w.branchId===id&&w.status==='active');
    setPurchaseWarehouseId(options.find(w=>w.id===activeWarehouseId)?.id||options.find(w=>w.isDefault)?.id||(options.length===1?options[0].id:''));
  };

  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(new Date().toISOString().split('T')[0]);
  const [invoiceCurrency, setInvoiceCurrency] = useState(settings.baseCurrencyCode || 'ILS');
  const [invoiceExchangeRate, setInvoiceExchangeRate] = useState<number>(1.0);
  const [cashPurchasePayment,setCashPurchasePayment]=useState<PurchasePaymentLeg>({
    amount:0,currency:'ILS',rate:1,treasuryCode:''
  });
  const [bankPurchasePayment,setBankPurchasePayment]=useState<PurchasePaymentLeg>({
    amount:0,currency:'ILS',rate:1,treasuryCode:''
  });
  const [overallPurchaseDiscount,setOverallPurchaseDiscount]=useState(0);
  const [purchaseAdditionalCharges,setPurchaseAdditionalCharges]=useState(0);
  const [purchasePaymentNotes,setPurchasePaymentNotes]=useState('');
  const [notes, setNotes] = useState('');
  const [taxRate, setTaxRate] = useState<number>(settings.vatRate || 0);
  const [items, setItems] = useState<PurchaseLineDraft[]>(()=>[emptyPurchaseLine()]);

  // New Purchase Return Modal State
  const [showReturnModal, setShowReturnModal] = useState(false);
  const [returnSaveBusy,setReturnSaveBusy]=useState(false);
  const returnSaveLock=React.useRef(false);
  const [linkedPurchaseId, setLinkedPurchaseId] = useState('');
  const [returnDate, setReturnDate] = useState(new Date().toISOString().split('T')[0]);
  const [returnReason, setReturnReason] = useState('خامات غير مطابقة للمواصفات');
  const [settlementType, setSettlementType] = useState<'credit_balance' | 'cash_refund'>('credit_balance');
  const [returnTreasuryCode, setReturnTreasuryCode] = useState('');
  const [returnItems, setReturnItems] = useState<Array<{ itemId: string; itemName: string; quantity: number; unitPrice: number }>>([]);
  const [returnNotes, setReturnNotes] = useState('');

  // All suppliers list (both or supplier type)
  const suppliers = useMemo(() => {
    return sortPartiesByCode(parties.filter(p => p.type === 'supplier' || p.type === 'both'));
  }, [parties]);

  const purchaseCounterparties=purchaseTarget==='employee'
    ?employees.filter(e=>e.status!=='terminated')
    :parties.filter(p=>(p.type===purchaseTarget||p.type==='both')&&(purchaseTarget!=='customer'||p.code!=='CUST-0001'));
  const selectedPurchaseCounterparty=purchaseCounterparties.find(p=>p.id===supplierId);
  React.useEffect(()=>{if(showNewPurchaseModal&&purchaseTarget==='supplier'&&!supplierId){const primary=suppliers.find(isCashSupplier);if(primary)setSupplierId(primary.id);}},[showNewPurchaseModal,purchaseTarget,supplierId,suppliers]);

  // Next purchase invoice number preview
  const previewPurchaseNumber = 'يُعتمد عند المزامنة';

  // Next purchase return number preview
  const previewReturnNumber = 'تلقائي عند الاعتماد المركزي';

  const handleQuickAddPurchaseItem = async (name:string,index:number,price:number)=>{
    const trimmed=name.trim();if(!trimmed)return;
    const item=await addInventoryItem({
      name:trimmed,code:'',barcode:'',category:'خامات ومستلزمات عامة',
      unit:'قطعة',purchasePrice:Math.max(0,Number(price*invoiceExchangeRate)||0),
      sellingPrice:0,stockQuantity:0,minAlertQuantity:5
    });
    setItems(prev=>prev.map((r,k)=>k===index?purchaseDraftForItem(item,r,invoiceExchangeRate):r));
  };

  const handleCurrencyChange = (currCode: string) => {
    setInvoiceCurrency(currCode);
    const curr = currencies.find(c => c.code === currCode);
    const rate=currCode==='ILS'?1:curr?.rateAgainstBase||1;
    // Currency selection defines the unit of the entered values; never reprice the draft.
    setInvoiceExchangeRate(rate);
    setCashPurchasePayment(prev=>prev.currency===currCode?{...prev,rate}:prev);
    setBankPurchasePayment(prev=>prev.currency===currCode?{...prev,rate}:prev);
  };

  // Calculations for Purchase Invoice

  const nonEmptyPurchaseRow=(r:PurchaseLineDraft)=>!!r.itemId||!!r.notes.trim()||r.unitPrice!==0||r.discount!==0||r.quantity!==1||r.count!==1||r.length!==1||r.width!==1;
  const postingRows=items.filter(nonEmptyPurchaseRow);
  const purchaseTotals=purchaseLineSummary(postingRows,taxRate);
  const purchaseBreakdown=(()=>{
    try{return calculatePurchaseBreakdown(postingRows,taxRate,
      overallPurchaseDiscount,purchaseAdditionalCharges);}
    catch{return null;}
  })();
  const subtotal=purchaseBreakdown?.subtotal||0;
  const taxAmount=purchaseBreakdown?.tax||0;
  const grandTotal=purchaseBreakdown?.total||0;
  const purchaseSettlement=(()=>{
    if(!purchaseBreakdown)return null;
    try{return calculatePurchaseSettlement(grandTotal,invoiceExchangeRate,
      cashPurchasePayment,bankPurchasePayment);}
    catch{return null;}
  })();
  const cashPurchaseAccounts=treasuries.filter(t=>t.status==='active'&&t.type==='cash_box'&&t.accountCode==='CASH-1101');
  const bankPurchaseAccounts=treasuries.filter(t=>t.status==='active'&&t.type!=='cash_box');
  const validPurchasePayment=!!purchaseSettlement&&
    (cashPurchasePayment.amount===0||cashPurchaseAccounts.some(t=>t.accountCode===cashPurchasePayment.treasuryCode))&&
    (bankPurchasePayment.amount===0||bankPurchaseAccounts.some(t=>t.accountCode===bankPurchasePayment.treasuryCode));
  const quickPayPurchase=(method:'cash'|'bank')=>{
    const target=method==='cash'?cashPurchasePayment:bankPurchasePayment;
    const other=method==='cash'?bankPurchasePayment:cashPurchasePayment;
    const limit=purchaseMoney(grandTotal*invoiceExchangeRate);
    const otherBase=purchaseMoney(other.amount*other.rate);
    const remainBase=Math.max(0,purchaseMoney(limit-otherBase));
    if(!Number.isFinite(target.rate)||target.rate<=0)return;
    const amount=Math.max(0,Math.floor(remainBase/target.rate*100+1e-7)/100);
    const eligible=method==='cash'?cashPurchaseAccounts:bankPurchaseAccounts;
    const setter=method==='cash'?setCashPurchasePayment:setBankPurchasePayment;
    setter(prev=>({...prev,amount:purchaseMoney(amount),
      treasuryCode:prev.treasuryCode||eligible[0]?.accountCode||''}));
  };

  const handleOpenNewPurchase = (preselectedSupplier?: Party, keepDate=false) => {
    setPurchaseTarget('supplier');
    setSupplierId(preselectedSupplier?.id||suppliers.find(isCashSupplier)?.id||'');
    if(!keepDate){
      const branch=allowedPurchaseBranches.find(b=>b.id===activeBranchId)||allowedPurchaseBranches.find(b=>b.isMain)||(allowedPurchaseBranches.length===1?allowedPurchaseBranches[0]:undefined);
      changePurchaseBranch(branch?.id||'');
    }
    setSupplierInvoiceNumber('');
    if(!keepDate)setPurchaseDate(new Date().toISOString().split('T')[0]);
    setInvoiceCurrency(settings.baseCurrencyCode || 'ILS');
    setInvoiceExchangeRate(1.0);
    setCashPurchasePayment({amount:0,currency:'ILS',rate:1,
      treasuryCode:cashPurchaseAccounts[0]?.accountCode||''});
    setBankPurchasePayment({amount:0,currency:'ILS',rate:1,
      treasuryCode:bankPurchaseAccounts[0]?.accountCode||''});
    setOverallPurchaseDiscount(0);
    setPurchaseAdditionalCharges(0);
    setPurchasePaymentNotes('');
    setNotes('');
    setItems([emptyPurchaseLine()]);
    setTaxRate(settings.vatRate||0);
    setShowNewPurchaseModal(true);
  };

  // A home shortcut opens the same official purchase editor immediately.
  // Using its existing initializer preserves supplier, warehouse, currency
  // and save/posting validation; it never creates a parallel document path.
  const openedHomePurchase=React.useRef(false);
  React.useEffect(()=>{
    if(!openNewInvoiceOnMount||openedHomePurchase.current)return;
    openedHomePurchase.current=true;
    handleOpenNewPurchase();
  },[openNewInvoiceOnMount]);

  const hasPurchaseDraft=postingRows.length>0||!!notes.trim()||
    !!supplierInvoiceNumber.trim()||!!purchasePaymentNotes.trim()||
    cashPurchasePayment.amount!==0||bankPurchasePayment.amount!==0||
    overallPurchaseDiscount!==0||purchaseAdditionalCharges!==0;
  const confirmPurchaseDiscard=()=>!purchaseSaveLock.current&&(!hasPurchaseDraft||window.confirm('هل تريد إلغاء مدخلات فاتورة المشتريات الحالية؟'));
  const closePurchaseCashier=()=>{if(confirmPurchaseDiscard()){setShowNewPurchaseModal(false);cashierClose?.();}};
  const cyclePurchaseCashier=()=>{if(purchaseSaveLock.current)return;if(hasPurchaseDraft){alert('احفظ فاتورة المشتريات أو علّقها أو ألغها أولًا قبل تبديل العملية.');return;}cashierCycle?.();};
  const cashierOpened=React.useRef(false);
  React.useEffect(()=>{if(cashierCycle&&!cashierOpened.current){cashierOpened.current=true;handleOpenNewPurchase();}},[cashierCycle]);
  const resetPurchaseCashier=()=>{
    if(confirmPurchaseDiscard())handleOpenNewPurchase(undefined,true);
  };
  const addPurchaseFavorite=(item:InventoryItem)=>{
    setItems(prev=>{
      const index=prev.findIndex(row=>!row.itemId&&!row.notes);
      if(index<0)return [...prev,purchaseDraftForItem(item,undefined,invoiceExchangeRate)];
      return prev.map((row,i)=>i===index?purchaseDraftForItem(item,row,invoiceExchangeRate):row);
    });
  };

  const dailyPurchaseRecords=useMemo(()=>purchases.filter(p=>p.date.slice(0,10)===purchaseDate).sort((a,b)=>a.invoiceNumber.localeCompare(b.invoiceNumber,undefined,{numeric:true})),
    [purchases,purchaseDate]);
  const dailyIndex=dailyPurchaseRecords.findIndex(p=>p.id===dailySelection);
  const navigatePurchase=(delta:number)=>{
    if(!dailyPurchaseRecords.length)return;
    const next=dailyIndex<0?(delta<0?dailyPurchaseRecords.length-1:0):Math.max(0,Math.min(dailyPurchaseRecords.length-1,dailyIndex+delta));
    setDailySelection(dailyPurchaseRecords[next].id);setPurchaseSidebar('daily');
  };
  type HeldPurchase={id:string;createdAt:string;supplierId:string;purchaseTarget?:PurchaseTarget;purchaseBranchId?:string;purchaseWarehouseId?:string;supplierInvoiceNumber:string;purchaseDate:string;invoiceCurrency:string;invoiceExchangeRate:number;cash:PurchasePaymentLeg;bank:PurchasePaymentLeg;discount:number;charges:number;paymentNotes:string;notes:string;taxRate:number;items:PurchaseLineDraft[]};
  const heldPurchases=useMemo<HeldPurchase[]>(()=>{
    try{const data=JSON.parse(localStorage.getItem(heldKey)||'[]');return Array.isArray(data)?data:[];}catch{return [];}
  },[heldKey,heldRevision]);
  const holdPurchase=()=>{
    if(purchaseSaveLock.current||!hasPurchaseDraft)return;
    try{
      const draft:HeldPurchase={id:crypto.randomUUID(),createdAt:new Date().toISOString(),supplierId,purchaseTarget,purchaseBranchId,purchaseWarehouseId,supplierInvoiceNumber,purchaseDate,invoiceCurrency,invoiceExchangeRate,cash:cashPurchasePayment,bank:bankPurchasePayment,discount:overallPurchaseDiscount,charges:purchaseAdditionalCharges,paymentNotes:purchasePaymentNotes,notes,taxRate,items};
      const next=[draft,...heldPurchases];
      localStorage.setItem(heldKey,JSON.stringify(next));setHeldRevision(v=>v+1);
      handleOpenNewPurchase(undefined,true);setPurchaseNotice('تم تعليق الفاتورة على هذا الجهاز دون ترحيل قيود.');
    }catch{alert('تعذر حفظ المسودة محليًا. لم تُمسح المدخلات.');}
  };
  const resumePurchase=(draft:HeldPurchase)=>{
    if(!confirmPurchaseDiscard())return;
    try{
      localStorage.setItem(heldKey,JSON.stringify(heldPurchases.filter(p=>p.id!==draft.id)));
      setHeldRevision(v=>v+1);
      setSupplierId(draft.supplierId);setPurchaseTarget(draft.purchaseTarget||'supplier');if(draft.purchaseBranchId)setPurchaseBranchId(draft.purchaseBranchId);if(draft.purchaseWarehouseId)setPurchaseWarehouseId(draft.purchaseWarehouseId);setSupplierInvoiceNumber(draft.supplierInvoiceNumber);
      setPurchaseDate(draft.purchaseDate);setInvoiceCurrency(draft.invoiceCurrency);setInvoiceExchangeRate(draft.invoiceExchangeRate);
      setCashPurchasePayment(draft.cash);setBankPurchasePayment(draft.bank);
      setOverallPurchaseDiscount(draft.discount);setPurchaseAdditionalCharges(draft.charges);
      setPurchasePaymentNotes(draft.paymentNotes);setNotes(draft.notes);setTaxRate(draft.taxRate);setItems(draft.items);
      setShowHeldPurchases(false);setPurchaseNotice('تم استئناف المسودة.');
    }catch{alert('تعذر استئناف المسودة.');}
  };


  const handleSavePurchase=async(mode:'save'|'print'|'pay'|'pay-print'='save')=>{
    if(purchaseSaveLock.current)return;
    const counterparty=selectedPurchaseCounterparty;
    if(!counterparty){alert('يجب اختيار الطرف المحاسبي الصحيح.');return;}
    if(!purchaseBranch||!purchaseWarehouse){alert('حدد الفرع ومستودع الاستلام التابع له.');return;}
    if(!purchaseDate){alert('يجب تحديد تاريخ الفاتورة.');return;}
    if(!purchaseTotals.valid||!purchaseBreakdown||grandTotal<=0){
      alert('راجع بنود فاتورة المشتريات والخصم والإضافة وضريبة المدخلات وسعر الصرف؛ يجب أن تكون جميع القيم صحيحة.');return;
    }
    const fullCash=mode==='pay'||mode==='pay-print';
    const cash=fullCash?{...cashPurchasePayment,amount:purchaseMoney(grandTotal*invoiceExchangeRate/cashPurchasePayment.rate),treasuryCode:cashPurchaseAccounts[0]?.accountCode||''}:cashPurchasePayment;
    const bank=fullCash?{...bankPurchasePayment,amount:0}:bankPurchasePayment;
    let settlement;
    try{settlement=calculatePurchaseSettlement(grandTotal,invoiceExchangeRate,cash,bank);}catch{alert('راجع المبلغ المدفوع وسعر الصرف.');return;}
    if((cash.amount>0&&!cashPurchaseAccounts.some(t=>t.accountCode===cash.treasuryCode))||(bank.amount>0&&!bankPurchaseAccounts.some(t=>t.accountCode===bank.treasuryCode))||(fullCash&&settlement.remainingBase>0.005)){
      alert('تأكد من عدم تجاوز إجمالي الفاتورة وحدد الصندوق النقدي والحساب البنكي الصحيح لكل دفعة.');return;
    }
    if(purchaseTarget==='supplier'&&isCashSupplier(counterparty)&&settlement.remainingBase>0.005){alert('سدد كامل الفاتورة أو اختر موردًا فرعيًا.');return;}
    const currencyInfo=currencies.find(curr=>curr.code===invoiceCurrency);
    const purchaseItems=postingRows.map((line,i)=>{
      const amount=purchaseLineAmounts(line,taxRate);
      const final=purchaseBreakdown.lines[i];
      return {itemId:line.itemId,itemName:line.itemName,itemCode:line.itemCode,
        barcode:line.barcode,notes:line.notes,unit:line.unit,
        unitCalculationType:line.unitCalculationType,hasDimensions:line.hasDimensions,
        length:line.length,width:line.width,count:line.count,
        quantity:amount.quantity,unitPrice:line.unitPrice,
        discount:final.discount,tax:final.tax,total:final.net,
        totalAfterTax:final.total};
    });
    const paymentMethod:PaymentMethod=bank.amount>0?
      'bank_transfer':cash.amount>0?'cash':'credit';
    purchaseSaveLock.current=true;setPurchaseSaveBusy(true);
    try{
      const saved=await createPurchaseInvoice({
        date:purchaseDate,supplierId:purchaseTarget==='supplier'?counterparty.id:'',supplierName:counterparty.name,
        counterpartyType:purchaseTarget,counterpartyId:counterparty.id,counterpartyName:counterparty.name,
        branchId:purchaseBranch.id,branchName:purchaseBranch.name,warehouseId:purchaseWarehouse.id,warehouseName:purchaseWarehouse.name,
        supplierInvoiceNumber:supplierInvoiceNumber.trim()||undefined,
        currency:invoiceCurrency,currencySymbol:currencyInfo?.symbol||settings.currency||'₪',
        exchangeRate:invoiceExchangeRate,items:purchaseItems,
        subtotal,taxRate,taxAmount,totalAmount:grandTotal,
        paidAmount:settlement.paidInvoice,
        paymentMethod,
        treasuryAccountCode:paymentMethod==='credit'?undefined:
          paymentMethod==='cash'?cash.treasuryCode:
          bank.treasuryCode,
        notes,overallDiscountPercent:overallPurchaseDiscount,
        overallDiscountAmount:purchaseBreakdown.overallDiscount,
        additionalCharges:purchaseAdditionalCharges,
        cashPaidAmount:cash.amount,
        cashPaymentCurrency:cash.currency,
        cashPaymentExchangeRate:cash.rate,
        cashTreasuryAccountCode:cash.treasuryCode,
        cashBasePaidAmount:settlement.cashBase,
        bankPaidAmount:bank.amount,
        bankPaymentCurrency:bank.currency,
        bankPaymentExchangeRate:bank.rate,
        bankTreasuryAccountCode:bank.treasuryCode,
        bankBasePaidAmount:settlement.bankBase,
        paymentReceiptNote:purchasePaymentNotes
      });
      handleOpenNewPurchase(undefined,true);
      setPurchaseNotice('حُفظت محليًا: '+saved.invoiceNumber+' — بانتظار المزامنة المركزية.');
      if(mode==='print'||mode==='pay-print')setSelectedPurchaseForPrint(saved);
    }catch(error){
      alert('تعذر حفظ فاتورة الشراء: '+(error instanceof Error?error.message:String(error)));
    }finally{purchaseSaveLock.current=false;setPurchaseSaveBusy(false);}
  };


  React.useEffect(()=>{
    if(!showNewPurchaseModal||selectedPurchaseForPrint||selectedReturnForPrint)return;
    const handler=(e:KeyboardEvent)=>{
      const mode=matchKeyboardShortcut(e,'Ctrl+S')?'save':matchKeyboardShortcut(e,'Ctrl+D')?'print':matchKeyboardShortcut(e,'Alt+S')?'pay':matchKeyboardShortcut(e,'Alt+C')||matchKeyboardShortcut(e,'Alt+D')?'pay-print':null;
      if(mode||matchKeyboardShortcut(e,'Ctrl+N')||matchKeyboardShortcut(e,'F9')){
        e.preventDefault();e.stopImmediatePropagation();
        if(e.repeat||purchaseSaveLock.current)return;
        if(mode)void handleSavePurchase(mode);
        else if(matchKeyboardShortcut(e,'F9'))holdPurchase();
        else resetPurchaseCashier();
      }
    };
    window.addEventListener('keydown',handler,true);
    return ()=>window.removeEventListener('keydown',handler,true);
  });
  // --- Purchase Return Handlers ---
  const linkedReturnInvoice=purchases.find(p=>p.id===linkedPurchaseId);
  const selectReturnInvoice=(id:string)=>{
    const original=purchases.find(p=>p.id===id);
    if(!original){setLinkedPurchaseId('');setReturnItems([]);return;}
    try{
      const calc=calculateLinkedPurchaseReturn(original,purchaseReturns,[]);
      setLinkedPurchaseId(id);
      setReturnItems(calc.available.filter(i=>i.remaining>0).map(i=>({itemId:i.itemId,itemName:i.itemName,quantity:0,unitPrice:i.unitPrice})));
    }catch(error){alert(String(error));setLinkedPurchaseId('');setReturnItems([]);}
  };
  const handleOpenNewReturn=(prefillInvoice?:PurchaseInvoice)=>{
    selectReturnInvoice(prefillInvoice?.id||'');
    setReturnDate(new Date().toISOString().slice(0,10));
    setReturnReason('خامات غير مطابقة للمواصفات');
    setSettlementType('credit_balance');setReturnTreasuryCode('');setReturnNotes('');
    setShowReturnModal(true);
  };
  const handleReturnItemChange=(idx:number,field:'quantity'|'unitPrice',val:number)=>{
    if(field!=='quantity')return;
    setReturnItems(prev=>prev.map((line,i)=>i===idx?{...line,quantity:val}:line));
  };
  let returnCalc:ReturnType<typeof calculateLinkedPurchaseReturn>|null=null;
  let returnError='';
  if(linkedReturnInvoice){try{
    if(returnItems.some(i=>!Number.isFinite(i.quantity)||i.quantity<0))throw Error('الكمية غير صالحة.');
    returnCalc=calculateLinkedPurchaseReturn(linkedReturnInvoice,purchaseReturns,returnItems.filter(i=>i.quantity>0));
  }catch(error){returnError=error instanceof Error?error.message:String(error);}}
  const handleSaveReturn=async(e:React.FormEvent)=>{
    e.preventDefault();
    if(returnSaveLock.current||!linkedReturnInvoice||!returnCalc||!returnCalc.items.length)return;
    if(settlementType==='cash_refund'&&!returnTreasuryCode){alert('اختر خزينة الاسترداد.');return;}
    returnSaveLock.current=true;setReturnSaveBusy(true);
    try{
      const saved=await createPurchaseReturn({
        date:returnDate,purchaseInvoiceId:linkedReturnInvoice.id,purchaseInvoiceNumber:linkedReturnInvoice.invoiceNumber,
        supplierId:linkedReturnInvoice.supplierId,supplierName:linkedReturnInvoice.supplierName,
        items:returnCalc.items,subtotal:returnCalc.subtotal,taxRate:linkedReturnInvoice.taxRate,
        taxAmount:returnCalc.taxAmount,totalAmount:returnCalc.totalAmount,settlementType,
        treasuryAccountCode:settlementType==='cash_refund'?returnTreasuryCode:undefined,
        notes:[returnReason,returnNotes].filter(Boolean).join(' — ')
      });
      setShowReturnModal(false);setSelectedReturnForPrint(saved);
    }catch(error){alert('تعذر اعتماد المرتجع: '+(error instanceof Error?error.message:String(error)));}
    finally{returnSaveLock.current=false;setReturnSaveBusy(false);}
  };

  // --- Supplier Payment Voucher Handlers ---
  const handleOpenVoucherModal = (supplier?: Party, defaultAmt?: number) => {
    setVoucherToEdit(null);
    setVoucherTargetSupplier(supplier || null);
    setVoucherDefaultAmount(defaultAmt);
    setShowVoucherModal(true);
  };

  const handleEditVoucher = (voucher: PaymentVoucher) => {
    setVoucherToEdit(voucher);
    setVoucherTargetSupplier(parties.find(p => p.id === voucher.partyId) || null);
    setVoucherDefaultAmount(voucher.amount);
    setShowVoucherModal(true);
  };

  // --- Supplier Modal Handlers ---
  const handleOpenAddSupplier = () => {
    setSupplierToEdit(null);
    setShowSupplierModal(true);
  };

  React.useEffect(() => {
    const request = claimMasterForm('supplier');
    if (!request) return;
    handleOpenAddSupplier();
  }, []);

  const handleEditSupplier = (supplier: Party) => {
    if(isCashSupplier(supplier)){alert('المورد النقدي العام محمي.');return;}
    setSupplierToEdit(supplier);
    setShowSupplierModal(true);
  };

  const supplierDeleteInFlightRef=React.useRef(false);
  const handleDeleteSupplier=async(supplier:Party)=>{
    if(supplierDeleteInFlightRef.current)return;
    if(isCashSupplier(supplier)){alert('المورد النقدي العام محمي.');return;}
    const hasPurchases=purchases.some(p=>p.supplierId===supplier.id);
    const hasReturns=purchaseReturns.some(r=>r.supplierId===supplier.id);
    const hasVouchers=vouchers.some(v=>v.partyId===supplier.id);
    const hasSales=invoices.some(inv=>inv.customerId===supplier.id||
      inv.counterpartyId===supplier.id);
    const hasOtherReferences=salesReturns.some(r=>r.customerId===supplier.id)||
      printOrders.some(p=>p.customerId===supplier.id)||
      debtClearings.some(r=>r.supplierId===supplier.id||r.customerId===supplier.id);
    if(hasPurchases||hasReturns||hasVouchers||hasSales||hasOtherReferences){
      alert('لا يمكن حذف المورد لوجود مراجع مالية؛ يمكن تعديل بياناته.');
      return;
    }
    if(!window.confirm('هل تريد حذف المورد ('+supplier.name+') ذو الكود ('+supplier.code+')؟'))return;
    supplierDeleteInFlightRef.current=true;
    try{
      const result=await deleteParty(supplier.id);
      if(!result.success)alert(result.message||'تعذر حفظ حذف المورد.');
    }catch(error){
      alert('تعذر حفظ الحذف محليًا؛ لم يتغير المورد. '+String(error));
    }finally{supplierDeleteInFlightRef.current=false;}
  };

  // --- Filtered Data Collections ---
  const filteredSuppliers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return suppliers.filter(s => {
      const matchSearch =
        !q ||
        s.name.toLowerCase().includes(q) ||
        (s.code && s.code.toLowerCase().includes(q)) ||
        (s.phone && s.phone.includes(q)) ||
        (s.taxNumber && s.taxNumber.includes(q)) ||
        (s.city && s.city.toLowerCase().includes(q));

      if (!matchSearch) return false;

      if (supplierFilter === 'creditor') return s.balance < -0.01; // We owe them money
      if (supplierFilter === 'debtor') return s.balance > 0.01; // They owe us
      if (supplierFilter === 'balanced') return Math.abs(s.balance) <= 0.01; // Settled
      return true;
    });
  }, [suppliers, searchQuery, supplierFilter]);

  const filteredPurchases = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return purchases.filter(p => {
      return (
        !q ||
        matchesDocumentNumber(p.invoiceNumber,q) ||
        p.supplierName.toLowerCase().includes(q) ||
        (p.supplierInvoiceNumber && p.supplierInvoiceNumber.toLowerCase().includes(q))
      );
    });
  }, [purchases, searchQuery]);

  const filteredReturns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return purchaseReturns.filter(r => {
      return (
        !q ||
        r.returnNumber.toLowerCase().includes(q) ||
        r.supplierName.toLowerCase().includes(q) ||
        (r.purchaseInvoiceNumber && r.purchaseInvoiceNumber.toLowerCase().includes(q))
      );
    });
  }, [purchaseReturns, searchQuery]);

  const supplierVouchers = useMemo(() => {
    return independentVouchers(vouchers).filter(v => v.type === 'payment' && suppliers.some(s => s.id === v.partyId));
  }, [vouchers, suppliers]);

  const filteredVouchers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return supplierVouchers.filter(v => {
      return !q || v.voucherNumber.toLowerCase().includes(q) || v.partyName.toLowerCase().includes(q);
    });
  }, [supplierVouchers, searchQuery]);

  // KPI Calculations
  const totalPurchasesAmount = purchases.reduce((sum, p) => sum + (p.baseTotalAmount ?? p.totalAmount * (p.exchangeRate || 1)), 0);
  const totalPaidAmount = purchases.reduce((sum, p) => sum + (p.basePaidAmount ?? p.paidAmount * (p.exchangeRate || 1)), 0);
  const totalRemainingDebt = totalPurchasesAmount - totalPaidAmount;
  const totalReturnsAmount = purchaseReturns.reduce((sum, r) => sum + (r.totalAmount * (r.exchangeRate || 1)), 0);
  const totalCreditorSuppliersDebt = suppliers.reduce((sum, s) => s.balance < 0 ? sum + Math.abs(s.balance) : sum, 0);

  const purchaseCashier=showNewPurchaseModal?(<div className="fixed inset-0 z-[100] flex bg-[#dbe4ef]" dir="rtl" role="dialog" aria-modal="true" aria-label="كاشير المشتريات">
          <div className="flex h-full w-full min-h-0 flex-col overflow-hidden bg-[#dbe4ef] text-right font-sans">
            <div className="flex shrink-0 items-center justify-between border-b border-[#143254] bg-[#1f4a7c] px-3 py-1.5 text-white">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                  <Truck className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-white flex items-center gap-2">
                    {cashierCycle?<CashierOperationButton mode="purchase" onCycle={cyclePurchaseCashier} disabled={purchaseSaveBusy}/>:<span>كاشير المشتريات | فاتورة مشتريات</span>}
                    <span className="font-mono text-xs bg-blue-50 text-blue-800 px-2 py-0.5 rounded border border-blue-200">
                      {previewPurchaseNumber}
                    </span>
                  </h3>

                </div>
              </div>

              <button
                onClick={closePurchaseCashier}
                className="text-white p-1.5 rounded-lg hover:bg-blue-800 transition-colors"
              >
                ✕
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-slate-300 bg-[#eef4fb] px-2.5 py-1.5 text-xs font-bold whitespace-nowrap">
              <button type="button" disabled={purchaseSaveBusy} onClick={()=>void handleSavePurchase("save")} className="h-8 rounded-lg bg-blue-700 px-3 text-white">حفظ (Ctrl+S)</button>

              <button type="button" disabled={purchaseSaveBusy} onClick={()=>void handleSavePurchase('print')} className="h-8 rounded-lg bg-blue-800 px-3 text-white">حفظ وطباعة (Ctrl+D)</button>
              <button type="button" disabled={purchaseSaveBusy} onClick={()=>void handleSavePurchase('pay')} className="h-8 rounded-lg bg-emerald-700 px-3 text-white">دفع وحفظ (Alt+S)</button>
              <button type="button" disabled={purchaseSaveBusy} onClick={()=>void handleSavePurchase('pay-print')} className="h-8 rounded-lg bg-emerald-800 px-3 text-white">دفع وطباعة (Alt+C)</button>
              <button type="button" disabled={purchaseSaveBusy} onClick={holdPurchase} className="h-8 rounded-lg bg-amber-600 px-3 text-white">تعليق (F9)</button>
              <button type="button" disabled={purchaseSaveBusy} onClick={()=>setShowHeldPurchases(v=>!v)} className="h-8 rounded-lg border border-amber-400 bg-amber-50 px-3 text-amber-900">المعلقة ({heldPurchases.length})</button>
              <button type="button" onClick={resetPurchaseCashier} className="h-8 rounded-lg border border-blue-300 bg-white px-3 text-blue-800">فاتورة جديدة (Ctrl+N)</button>
              <button type="button" onClick={()=>setPurchaseSidebar(v=>v==='daily'?'none':'daily')} className="h-8 rounded-lg bg-[#1f4a7c] px-3 text-white">سجل فواتير اليوم ({dailyPurchaseRecords.length})</button>
              <button type="button" onClick={()=>setPurchaseSidebar(v=>v==='favorites'?'none':'favorites')} className="h-8 rounded-lg border border-amber-300 bg-amber-100 px-3 text-amber-950">المفضلة</button>
              <button type="button" onClick={closePurchaseCashier} className="h-8 rounded-lg border border-slate-300 bg-white px-3 text-slate-700">إلغاء</button>
            </div>

            {purchaseNotice&&<div role="status" className="shrink-0 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">{purchaseNotice}</div>}
            {showHeldPurchases&&<div className="shrink-0 max-h-40 overflow-auto border-b border-amber-300 bg-amber-50 p-2 text-xs">
              {heldPurchases.length===0&&<span>لا توجد فواتير معلقة على هذا الجهاز.</span>}
              {heldPurchases.map(d=><button type="button" key={d.id} disabled={purchaseSaveBusy} onClick={()=>resumePurchase(d)} className="ml-2 mb-1 rounded border border-amber-300 bg-white px-3 py-1">{(d.purchaseTarget==='employee'?employees:parties).find(p=>p.id===d.supplierId)?.name||'طرف غير محدد'} — {d.purchaseDate} — {d.items.filter(r=>r.itemId).length} بند | استئناف</button>)}
            </div>}
            <form ref={purchaseFormRef} onSubmit={e=>{e.preventDefault();void handleSavePurchase();}} className="flex min-h-0 flex-1 flex-col overflow-hidden p-1.5 text-xs">
              <div className={"flex min-h-0 flex-1 gap-2 overflow-hidden "+(purchaseSaveBusy?"pointer-events-none opacity-70":"")}>
                {purchaseSidebar==='favorites'&&<aside className="hidden h-full w-72 shrink-0 overflow-hidden rounded-lg border border-slate-300 lg:flex xl:w-80">
                  <PosFavoritesSidebar purchaseMode onSelectItem={addPurchaseFavorite} className="h-full w-full"/>
                </aside>}
                {purchaseSidebar==='daily'&&<aside className="flex h-full w-[min(30%,320px)] shrink-0 flex-col overflow-hidden rounded-lg border border-slate-300 bg-white">

                  <div className="shrink-0 bg-[#1f4a7c] p-2 font-bold text-white">فواتير المشتريات – {purchaseDate}</div>
                  <div className="flex items-center justify-between gap-1 bg-blue-50 p-1 text-[11px] font-bold">
                    <button type="button" onClick={()=>navigatePurchase(-1)}>السابق</button><span>{dailyIndex+1} / {dailyPurchaseRecords.length}</span><button type="button" onClick={()=>navigatePurchase(1)}>التالي</button>
                  </div>
                  <div className="min-h-0 flex-1 overflow-auto">
                    {dailyPurchaseRecords.length===0&&<div className="p-3 text-slate-500">لا توجد فواتير لهذا التاريخ</div>}
                    {dailyPurchaseRecords.map(p=><div key={p.id} className={"flex items-center justify-between gap-1 border-b border-slate-200 p-2 "+(dailySelection===p.id?"bg-blue-100":"")} onClick={()=>setDailySelection(p.id)}>
                      <div className="min-w-0"><div className="font-bold text-blue-900">{p.invoiceNumber}</div><div className="truncate">{p.supplierName}</div><div>{p.totalAmount.toFixed(2)} {p.currencySymbol||settings.currency}</div></div>
                      <button type="button" className="rounded border border-blue-300 p-1 text-blue-700" title="طباعة فاتورة محفوظة" onClick={()=>{if(!purchaseSaveLock.current)setSelectedPurchaseForPrint(p);}}><Printer className="h-4 w-4"/></button>
                    </div>)}
                  </div>
                </aside>}
                <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-300 bg-white">
              {/* Only identifying information stays above the item table. */}
              <div className="shrink-0 space-y-1.5 border-b border-slate-200 bg-white px-2.5 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex min-w-[270px] flex-[2] items-center gap-1.5">
                    <div className="flex shrink-0 gap-0.5 rounded border border-blue-300 bg-blue-50 p-0.5">
                      {(['supplier','customer','employee'] as const).map(type=><button key={type} type="button" onClick={()=>{setPurchaseTarget(type);setSupplierId(type==='supplier'?suppliers.find(isCashSupplier)?.id||'':'');}} className={'rounded px-2 py-1 font-bold '+(purchaseTarget===type?'bg-[#1f4a7c] text-white':'text-blue-900')}>{type==='supplier'?'مورد':type==='customer'?'عميل':'موظف'}</button>)}
                    </div>
                    <span className="shrink-0 text-[11px] font-black text-slate-700">{purchaseTargetLabel} <b className="text-rose-600">*</b>:</span>
                    <div className="min-w-0 flex-1">
                      <AutocompleteCombobox
                        items={purchaseCounterparties.map(s=>({
                          id:s.id,name:s.name,code:s.code,
                          subText:'parentPartyId' in s&&s.parentPartyId?('فرعي: '+(parties.find(p=>p.id===s.parentPartyId)?.name||'')):(s.phone||undefined),
                          badge:'balance' in s&&s.balance?`${Math.abs(s.balance).toFixed(2)} ${settings.currency}`:undefined,
                          raw:s
                        }))}
                        selectedId={supplierId}
                        entityType={purchaseTarget}
                        placeholder={`اختر ${purchaseTargetLabel} / ابحث بالاسم أو الرقم...`}
                        allowQuickAdd={purchaseTarget!=='employee'}
                        onSelect={opt=>setSupplierId(opt.id)}
                        onQuickAdd={async name=>{
                          if(purchaseTarget==='employee')return;
                          const parent=purchaseTarget==='supplier'?suppliers.find(isCashSupplier):undefined;
                          const created=await addParty({name,type:purchaseTarget,phone:'',initialBalance:0,...(parent?{isSubCustomer:true,parentPartyId:parent.id}:{})});
                          setSupplierId(created.id);
                        }}
                      />
                    </div>
                  </div>
                  <label className="flex min-w-[190px] flex-[0.75] items-center gap-1.5">
                    <span className="shrink-0 whitespace-nowrap text-[10px] font-bold text-slate-600">رقم الفاتورة الخارجية:</span>
                    <input type="text" value={supplierInvoiceNumber}
                      onChange={e=>setSupplierInvoiceNumber(e.target.value)}
                      placeholder="رقم المورد الخارجي" aria-label="رقم الفاتورة الخارجية"
                      className="h-8 min-w-0 flex-1 rounded border border-slate-300 bg-slate-50 px-2 text-[11px] font-mono"/>
                  </label>
                  <label className="flex w-[210px] shrink-0 items-center gap-1.5">
                    <span className="shrink-0 text-[10px] font-bold text-slate-600">التاريخ:</span>
                    <DateInput required value={purchaseDate} onChange={e=>setPurchaseDate(e.target.value)}
                      className="h-8 w-full min-w-0 rounded border border-slate-300 bg-slate-50 px-1 text-xs font-mono"/>
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex min-w-[210px] flex-1 items-center gap-1.5"><span className="font-bold text-blue-900">الفرع المستلم:</span>
                    <select aria-label="الفرع المستلم" className="h-8 min-w-0 flex-1 rounded border border-slate-300 bg-white px-2" value={purchaseBranchId} onChange={e=>changePurchaseBranch(e.target.value)}><option value="">اختر الفرع</option>{allowedPurchaseBranches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select>
                  </label>
                  <label className="flex min-w-[230px] flex-1 items-center gap-1.5"><span className="font-bold text-blue-900">مستودع الاستلام:</span>
                    <select aria-label="مستودع الاستلام" className="h-8 min-w-0 flex-1 rounded border border-slate-300 bg-white px-2" value={purchaseWarehouseId} onChange={e=>setPurchaseWarehouseId(e.target.value)}><option value="">اختر المستودع</option>{eligiblePurchaseWarehouses.filter(w=>w.companyId===purchaseBranch?.companyId).map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select>
                  </label>
                </div>
                <label className="flex items-center gap-1.5">
                  <span className="shrink-0 whitespace-nowrap text-[10px] font-black text-blue-800">ملاحظات الفاتورة:</span>
                  <input type="text" value={notes} onChange={e=>setNotes(e.target.value)}
                    placeholder="ملاحظات الفاتورة العامة أو شروط التوريد أو التسليم (تظهر على المستند)..."
                    className="h-7 min-w-0 flex-1 rounded border border-slate-300 bg-slate-50 px-2 text-[11px] outline-none focus:border-blue-500"/>
                </label>
              </div>

              {/* Item grid is the only vertically scrolling body. */}
              <div className="min-h-0 min-w-0 flex-1 overflow-hidden px-1.5 py-1">
                <PurchaseInvoiceLinesTable rows={items} setRows={setItems}
                  inventory={inventory} taxRate={taxRate} currency={invoiceCurrency}
                  exchangeRate={invoiceExchangeRate} onQuickAdd={handleQuickAddPurchaseItem}/>
              </div>

              {/* Same order and visual structure as the POS bottom console. */}
              <PurchaseInvoiceFooter
                lineCount={items.filter(r=>!!r.itemId).length}
                totalPieces={items.filter(r=>!!r.itemId).reduce((n,r)=>n+(r.hasDimensions?r.count:r.quantity),0)}
                currency={invoiceCurrency}
                exchangeRate={invoiceExchangeRate}
                currencies={currencies}
                treasuries={treasuries}
                taxRate={taxRate}
                discountPercent={overallPurchaseDiscount}
                additionalCharges={purchaseAdditionalCharges}
                cash={cashPurchasePayment}
                bank={bankPurchasePayment}
                paymentNotes={purchasePaymentNotes}
                totals={purchaseBreakdown||{
                  lines:[],gross:0,lineDiscount:0,overallDiscount:0,
                  additionalCharges:0,subtotal:0,tax:0,total:0
                }}
                paidInvoice={purchaseSettlement?.paidInvoice||0}
                remainingInvoice={purchaseSettlement?.remainingInvoice||grandTotal}
                paidBase={purchaseSettlement?.paidBase||0}
                remainingBase={purchaseSettlement?.remainingBase||grandTotal*invoiceExchangeRate}
                onCurrency={handleCurrencyChange}
                onExchangeRate={setInvoiceExchangeRate}
                onTaxRate={setTaxRate}
                onDiscountPercent={setOverallPurchaseDiscount}
                onAdditionalCharges={setPurchaseAdditionalCharges}
                onCash={patch=>setCashPurchasePayment(prev=>({...prev,...patch}))}
                onBank={patch=>setBankPurchasePayment(prev=>({...prev,...patch}))}
                onPaymentNotes={setPurchasePaymentNotes}
                onFullCash={()=>quickPayPurchase('cash')}
                onFullBank={()=>quickPayPurchase('bank')}
                onClearPayments={()=>{
                  setCashPurchasePayment(prev=>({...prev,amount:0}));
                  setBankPurchasePayment(prev=>({...prev,amount:0}));
                }}
                onCancel={closePurchaseCashier}
                valid={!purchaseSaveBusy&&!!selectedPurchaseCounterparty&&!!purchaseBranch&&!!purchaseWarehouse&&purchaseTotals.valid&&!!purchaseBreakdown&&validPurchasePayment}
              />
                </div>
              </div>
            </form>
          </div>
        </div>):null;
  if(cashierCycle)return purchaseCashier||<div role="status">جارٍ فتح كاشير المشتريات...</div>;
  return (
    <div className={activeTab === 'suppliers'
      ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden font-sans text-right'
      : 'h-full overflow-y-auto space-y-3 font-sans text-right'}>
      {activeTab !== 'suppliers' && (<>
      {/* Top Header & Fast Actions */}
      <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
            <Truck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-black text-slate-900">
              إدارة المشتريات والموردين ومردودات الخامات وسندات الصرف
            </h2>
            <p className="text-[10px] text-slate-400 font-light">
              دورة مشتريات متكاملة: موردين بأكواد تسلسلية غير متكررة، فواتير توريد، مرتجعات مخزنية، وسندات صرف تفصيلية
            </p>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-2">
          <button
            onClick={handleOpenAddSupplier}
            className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-3 py-1.5 rounded-lg shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>إضافة مورد جديد</span>
          </button>

          <button
            onClick={() => requestCashier({operation:"purchase"},navigateTab,hasPermission("view_pos")&&hasPermission("add")&&hasPermission("edit")&&hasPermission("view_accounting")&&hasPermission("view_inventory"))}
            className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-3 py-1.5 rounded-lg shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>فاتورة مشتريات</span>
          </button>

          <button
            onClick={() => requestCashier({operation:"purchaseReturn"},navigateTab,hasPermission("view_pos")&&hasPermission("add")&&hasPermission("edit")&&hasPermission("view_accounting")&&hasPermission("view_inventory"))}
            className="flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold px-3 py-1.5 rounded-lg shadow-xs transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>مرتجع مشتريات</span>
          </button>

          <button
            onClick={() => handleOpenVoucherModal()}
            className="flex items-center gap-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold px-3 py-1.5 rounded-lg shadow-xs transition-colors cursor-pointer"
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>سند صرف لمورد</span>
          </button>
        </div>
      </div>

      {/* KPI Financial Overview Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-slate-400 font-light font-semibold">إجمالي المشتريات:</span>
            <span className="text-[10px] font-mono bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded font-bold">
              {purchases.length} فاتورة
            </span>
          </div>
          <div className="text-base font-black text-slate-900 mt-1 font-mono">
            {totalPurchasesAmount.toLocaleString('ar-SA', { minimumFractionDigits: 2 })} <span className="text-[11px] font-normal text-slate-500">{settings.currency}</span>
          </div>
          <span className="text-[10px] text-slate-400">توريدات الخامات والأوراق</span>
        </div>

        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-slate-400 font-light font-semibold">المبالغ المنصرفة:</span>
            <span className="text-[10px] font-mono bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded font-bold">
              {supplierVouchers.length} سند صرف
            </span>
          </div>
          <div className="text-base font-black text-emerald-600 mt-1 font-mono">
            {totalPaidAmount.toLocaleString('ar-SA', { minimumFractionDigits: 2 })} <span className="text-[11px] font-normal text-slate-500">{settings.currency}</span>
          </div>
          <span className="text-[10px] text-emerald-700">سداد نقدي وبنكي للموردين</span>
        </div>

        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-slate-400 font-light font-semibold">مستحقات الموردين:</span>
            <span className="text-[10px] font-mono bg-rose-50 text-rose-700 px-1.5 py-0.5 rounded font-bold">
              التزام علينا
            </span>
          </div>
          <div className="text-base font-black text-rose-600 mt-1 font-mono">
            {totalCreditorSuppliersDebt.toLocaleString('ar-SA', { minimumFractionDigits: 2 })} <span className="text-[11px] font-normal text-slate-500">{settings.currency}</span>
          </div>
          <span className="text-[10px] text-slate-400">صافي ذمم دائنة واجبة السداد</span>
        </div>

        <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-slate-400 font-light font-semibold">مردودات المشتريات:</span>
            <span className="text-[10px] font-mono bg-amber-50 text-amber-700 px-1.5 py-0.5 rounded font-bold">
              {purchaseReturns.length} إشعار
            </span>
          </div>
          <div className="text-base font-black text-amber-700 mt-1 font-mono">
            {totalReturnsAmount.toLocaleString('ar-SA', { minimumFractionDigits: 2 })} <span className="text-[11px] font-normal text-slate-500">{settings.currency}</span>
          </div>
          <span className="text-[10px] text-amber-800">خامات معادة خارجة من المخزن</span>
        </div>
      </div>

      {/* Main Four-Tab Navigation & Search Toolbar */}
      <div className="bg-white p-2.5 rounded-xl border border-slate-200 shadow-xs flex flex-col lg:flex-row items-center justify-between gap-2.5 text-xs">
        <div className="flex items-center bg-slate-100 p-1 rounded-xl w-full lg:w-auto font-semibold overflow-x-auto">
          {/* Tab 1: Suppliers */}
          <button
            onClick={() => setActiveTab('suppliers')}
            className={`flex-1 sm:flex-initial px-3.5 py-1.5 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              activeTab === 'suppliers'
                ? 'bg-white text-indigo-700 shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>الموردين ({suppliers.length})</span>
          </button>

          {/* Tab 2: Purchase Invoices */}
          <button
            onClick={() => setActiveTab('invoices')}
            className={`flex-1 sm:flex-initial px-3.5 py-1.5 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              activeTab === 'invoices'
                ? 'bg-white text-blue-700 shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Truck className="w-3.5 h-3.5" />
            <span>فاتورة مشتريات ({purchases.length})</span>
          </button>

          {/* Tab 3: Purchase Returns */}
          <button
            onClick={() => setActiveTab('returns')}
            className={`flex-1 sm:flex-initial px-3.5 py-1.5 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              activeTab === 'returns'
                ? 'bg-white text-amber-700 shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>مرتجع فاتورة مشتريات ({purchaseReturns.length})</span>
          </button>

          {/* Tab 4: Payment Vouchers */}
          <button
            onClick={() => setActiveTab('vouchers')}
            className={`flex-1 sm:flex-initial px-3.5 py-1.5 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              activeTab === 'vouchers'
                ? 'bg-white text-rose-700 shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>سندات الموردين ({supplierVouchers.length})</span>
          </button>
        </div>

        {/* Search & Filter Toolbar */}
        <div className="flex items-center gap-2 w-full lg:w-auto">
          {activeTab === 'suppliers' && (
            <div className="flex items-center bg-slate-100 p-0.5 rounded-lg text-[11px] font-medium">
              <button
                onClick={() => setSupplierFilter('all')}
                className={`px-2 py-1 rounded cursor-pointer ${
                  supplierFilter === 'all' ? 'bg-white text-slate-900 font-bold shadow-2xs' : 'text-slate-600'
                }`}
              >
                الكل
              </button>
              <button
                onClick={() => setSupplierFilter('creditor')}
                className={`px-2 py-1 rounded cursor-pointer ${
                  supplierFilter === 'creditor' ? 'bg-white text-rose-700 font-bold shadow-2xs' : 'text-slate-600'
                }`}
              >
                مستحق له سداد
              </button>
              <button
                onClick={() => setSupplierFilter('balanced')}
                className={`px-2 py-1 rounded cursor-pointer ${
                  supplierFilter === 'balanced' ? 'bg-white text-emerald-700 font-bold shadow-2xs' : 'text-slate-600'
                }`}
              >
                حساب خالص
              </button>
            </div>
          )}

          <div className="relative flex-1 lg:w-64">
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder={
                activeTab === 'suppliers'
                  ? 'بحث باسم المورد، الكود، الهاتف...'
                  : activeTab === 'invoices'
                  ? 'بحث برقم الفاتورة، اسم المورد...'
                  : activeTab === 'returns'
                  ? 'بحث برقم المرتجع، المورد...'
                  : 'بحث برقم سند الصرف، اسم المورد...'
              }
              className="w-full bg-slate-50 border border-slate-200 rounded-lg pr-8 pl-3 py-1.5 text-xs focus:bg-white focus:ring-1 focus:ring-blue-500"
            />
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
          </div>
        </div>
      </div>

      </>)}
      {activeTab === 'suppliers' && (
        <SuppliersCompactDirectory
          onAdd={handleOpenAddSupplier}
          onEdit={handleEditSupplier}
          onDelete={handleDeleteSupplier}
          onPurchase={supplier=>requestCashier({operation:"purchase",partyId:supplier?.id},navigateTab,hasPermission("view_pos")&&hasPermission("add")&&hasPermission("edit")&&hasPermission("view_accounting")&&hasPermission("view_inventory"))}
          onReturn={()=>requestCashier({operation:"purchaseReturn"},navigateTab,hasPermission("view_pos")&&hasPermission("add")&&hasPermission("edit")&&hasPermission("view_accounting")&&hasPermission("view_inventory"))}
          onPay={supplier => handleOpenVoucherModal(supplier)}
          onTab={setActiveTab}
        />
      )}

      {/* ========================================================= */}
      {/* --- TAB 2: PURCHASE INVOICES LIST (فواتير مشتريات) --- */}
      {/* ========================================================= */}
      {activeTab === 'invoices' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200 text-[11px]">
                <tr>
                  <th className="p-3">رقم الفاتورة</th>
                  <th className="p-3">التاريخ</th>
                  <th className="p-3">المورد</th>
                  <th className="p-3">فاتورة المورد اليدوية</th>
                  <th className="p-3 font-mono">الإجمالي ({settings.currency})</th>
                  <th className="p-3 font-mono">المدفوع</th>
                  <th className="p-3 font-mono">المتبقي آجل</th>
                  <th className="p-3">طريقة الصرف</th>
                  <th className="p-3 min-w-[120px]">الصندوق المصروف منه</th>
                  <th className="p-3">حالة السداد</th>
                  <th className="p-3 text-center">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {filteredPurchases.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="p-8 text-center text-slate-400">
                      لا توجد فواتير مشتريات مسجلة
                    </td>
                  </tr>
                ) : (
                  filteredPurchases.map(p => {
                    const supp = p.counterpartyType==='employee'?undefined:parties.find(pt => pt.id === (p.counterpartyId||p.supplierId));
                    const emp=p.counterpartyType==='employee'?employees.find(e=>e.id===p.counterpartyId):undefined;
                    const baseTotal = p.baseTotalAmount ?? p.totalAmount * (p.exchangeRate || 1);
                    const basePaid = p.basePaidAmount ?? p.paidAmount * (p.exchangeRate || 1);
                    const remaining = Math.max(0, baseTotal - basePaid);
                    const treasuryLabels=purchaseTreasuryLabels(p,treasuries,vouchers);
                    const isFullyPaid = remaining <= 0.01;
                    const isPartiallyPaid = basePaid > 0 && remaining > 0.01;

                    return (
                      <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                        {/* Unique Sequential Purchase Number */}
                        <td className="p-3">
                          <span className="font-mono font-black text-xs text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                            {displayDocumentNumber(p.invoiceNumber)}
                          </span>
                        </td>

                        <td className="p-3 text-slate-500 font-mono text-[11px]">{p.date}</td>

                        {/* Supplier info */}
                        <td className="p-3 font-bold text-slate-900">
                          <div className="flex items-center gap-1.5">
                            <span>{p.supplierName}</span><span className="text-[10px] text-blue-800">{p.counterpartyType==='employee'?'موظف':p.counterpartyType==='customer'?'عميل':'مورد'}</span>
                            {supp?.code && (
                              <span className="text-[10px] font-mono text-slate-500">
                                ({supp.code})
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="p-3 font-mono text-slate-600 text-[11px]">
                          {p.supplierInvoiceNumber || '-'}{p.warehouseName&&<div className="text-[10px] text-slate-500">{p.branchName} / {p.warehouseName}</div>}
                        </td>

                        {/* Total Amount */}
                        <td className="p-3 font-mono font-bold text-slate-900">
                          {baseTotal.toLocaleString('ar-SA', { minimumFractionDigits: 2 })}
                          {p.currency && p.currency !== (settings.baseCurrencyCode || 'ILS') && (
                            <span className="text-[10px] text-slate-400 block font-normal">
                              ({p.totalAmount.toFixed(2)} {p.currency})
                            </span>
                          )}
                        </td>

                        {/* Paid Amount */}
                        <td className="p-3 font-mono text-emerald-700 font-semibold">
                          {basePaid.toLocaleString('ar-SA', { minimumFractionDigits: 2 })}
                        </td>

                        {/* Remaining Amount */}
                        <td className="p-3 font-mono font-bold">
                          {remaining > 0 ? (
                            <span className="text-rose-700">{remaining.toLocaleString('ar-SA', { minimumFractionDigits: 2 })}</span>
                          ) : (
                            <span className="text-slate-400 font-normal">0.00</span>
                          )}
                        </td>

                        {/* Payment Method */}
                        <td className="p-3 text-[11px]">
                          <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded font-medium">
                            {(p.cashBasePaidAmount||0)>0&&(p.bankBasePaidAmount||0)>0?'نقداً + بنكي':p.paymentMethod === 'cash' ? 'نقداً (صندوق)' : p.paymentMethod === 'bank_transfer' ? 'تحويل بنكي' : 'آجل على الحساب'}
                          </span>
                        </td>

                        {/* Actual disbursement treasury */}
                        <td className="p-3 text-[11px] font-medium text-slate-700" title={treasuryLabels.join(" / ")}>
                          {treasuryLabels.length?treasuryLabels.map((name,i)=><div key={i}>{name}</div>):<span className="text-slate-400">—</span>}
                        </td>

                        {/* Status */}
                        <td className="p-3">
                          <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            isFullyPaid
                              ? 'bg-emerald-100 text-emerald-800'
                              : isPartiallyPaid
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}>
                            {isFullyPaid ? 'مسددة بالكامل' : isPartiallyPaid ? 'مسددة جزئياً' : 'آجلة على الحساب'}
                          </span>
                        </td>

                        {/* Actions */}
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-1">
                            {/* Print Purchase Invoice */}
                            <button
                              onClick={() => setSelectedPurchaseForPrint(p)}
                              className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg cursor-pointer transition-colors"
                              title="معاينة وطباعة فاتورة الشراء والتوريد"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>

                            {hasPermission("edit")&&<button type="button" title="تعديل فاتورة المشتريات في الكاشير" className="p-1.5 text-amber-700 hover:bg-amber-50 rounded" onClick={()=>requestCashier({operation:"purchase",documentId:p.id},navigateTab,hasPermission("view_pos")&&hasPermission("edit")&&hasPermission("view_accounting")&&hasPermission("view_inventory"))}>✎</button>}
                            {/* Create Return from this Invoice */}
                            <button
                              onClick={() => requestCashier({operation:"purchaseReturn",sourceId:p.id},navigateTab,hasPermission("view_pos")&&hasPermission("add")&&hasPermission("edit")&&hasPermission("view_accounting")&&hasPermission("view_inventory"))}
                              className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg cursor-pointer transition-colors"
                              title="إنشاء مرتجع مشتريات من هذه الفاتورة"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>

                            {/* Pay Remaining with Voucher */}
                            {remaining > 0 && supp && (!p.counterpartyType||p.counterpartyType==='supplier') && (
                              <button
                                onClick={() => handleOpenVoucherModal(supp, remaining)}
                                className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer transition-colors"
                                title="صرف دفعة للمورد المحدد في سجل سندات الصرف المعتمد"
                              >
                                <Receipt className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {/* Supplier Statement */}
                            {supp && (
                              <button
                                onClick={() => setSelectedPartyForStatement(supp)}
                                className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg cursor-pointer transition-colors"
                                title="كشف حساب الطرف"
                              >
                                <FileText className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {emp&&<button type="button" title="كشف حساب الموظف" onClick={()=>setSelectedEmployeeForStatement(emp)} className="p-1.5 text-indigo-700"><FileText className="w-3.5 h-3.5"/></button>}
                            {/* Delete Invoice */}
                            {hasPermission('soft_delete') && <button
                              onClick={() => { void deletePurchaseInvoice(p.id); }}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer transition-colors"
                              title="حذف الفاتورة"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* --- TAB 3: PURCHASE RETURNS LIST (مرتجع مشتريات) --- */}
      {/* ========================================================= */}
      {activeTab === 'returns' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200 text-[11px]">
                <tr>
                  <th className="p-3">رقم المرتجع</th>
                  <th className="p-3">التاريخ</th>
                  <th className="p-3">المورد</th>
                  <th className="p-3">الفاتورة الأصلية</th>
                  <th className="p-3">الخامات المعادة</th>
                  <th className="p-3">سبب الإرجاع</th>
                  <th className="p-3 font-mono">الإجمالي المسترجع ({settings.currency})</th>
                  <th className="p-3">طريقة التسوية</th>
                  <th className="p-3 text-center">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {filteredReturns.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-8 text-center text-slate-400">
                      لا توجد مردودات مشتريات مسجلة
                    </td>
                  </tr>
                ) : (
                  filteredReturns.map(r => {
                    const supp = parties.find(pt => pt.id === r.supplierId);
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="p-3 font-mono font-bold text-amber-700">
                          <span className="bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                            {r.returnNumber}
                          </span>
                        </td>
                        <td className="p-3 text-slate-500 font-mono text-[11px]">{r.date}</td>
                        <td className="p-3 font-bold text-slate-900">{r.supplierName}</td>
                        <td className="p-3 font-mono text-slate-600 text-[11px]">
                          {r.purchaseInvoiceNumber || 'إرجاع مباشر'}
                        </td>
                        <td className="p-3 text-slate-600 text-[11px]">
                          {r.items.map(i => `${i.itemName} (${i.quantity})`).join('، ')}
                        </td>
                        <td className="p-3 text-slate-600 text-[11px]">
                          <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                            {r.reason || 'خامات غير مطابقة'}
                          </span>
                        </td>
                        <td className="p-3 font-mono font-bold text-amber-800">
                          {(r.totalAmount * (r.exchangeRate || 1)).toLocaleString('ar-SA', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="p-3">
                          <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            r.settlementType === 'cash_refund'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-blue-100 text-blue-800'
                          }`}>
                            {r.settlementType === 'cash_refund' ? 'استرداد نقدي/بنكي' : 'خصم من رصيد المورد'}
                          </span>
                        </td>
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              onClick={() => setSelectedReturnForPrint(r)}
                              className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg cursor-pointer transition-colors"
                              title="طباعة إشعار مدين / مرتجع A4"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                            {hasPermission("edit")&&<button type="button" title="تعديل مرتجع المشتريات في الكاشير" className="p-1.5 text-amber-700 hover:bg-amber-50 rounded" onClick={()=>requestCashier({operation:"purchaseReturn",documentId:r.id},navigateTab,hasPermission("view_pos")&&hasPermission("edit")&&hasPermission("view_accounting")&&hasPermission("view_inventory"))}>✎</button>}
                            {supp && (
                              <button
                                onClick={() => setSelectedPartyForStatement(supp)}
                                className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg cursor-pointer transition-colors"
                                title="كشف حساب المورد"
                              >
                                <FileText className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              onClick={() => {
                                if (window.confirm(`هل أنت متأكد من حذف إشعار المرتجع ${r.returnNumber}؟`)) {
                                  deletePurchaseReturn(r.id);
                                }
                              }}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer transition-colors"
                              title="حذف"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* --- TAB 4: PAYMENT VOUCHERS LIST (سندات صرف) --- */}
      {/* ========================================================= */}
      {activeTab === 'vouchers' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50">
            <div>
              <h3 className="font-bold text-xs text-slate-900">سندات صرف الموردين المرتبطة</h3>
              <p className="text-[11px] text-slate-600 mt-1">هذه قائمة سياقية لسندات الموردين من السجل المالي نفسه، وليست دفتر صرف آخر.</p>
            </div>
            {hasPermission('view_accounting') && (
              <button type="button" onClick={() => navigateTab('payment_vouchers')}
                className="text-xs font-bold text-blue-800 border border-blue-200 bg-white hover:bg-blue-50 px-3 py-1.5 rounded-lg">
                فتح سجل سندات الصرف الرئيسي
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200 text-[11px]">
                <tr>
                  <th className="p-3">رقم سند الصرف</th>
                  <th className="p-3">التاريخ</th>
                  <th className="p-3">المورد المستلم</th>
                  <th className="p-3 font-mono">المبلغ المسدد ({settings.currency})</th>
                  <th className="p-3">طريقة الدفع والحساب</th>
                  <th className="p-3">البيان والشرح المحاسبي</th>
                  <th className="p-3 text-center">الإجراءات والطباعة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {filteredVouchers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-400">
                      لا توجد سندات صرف مسجلة للموردين
                    </td>
                  </tr>
                ) : (
                  filteredVouchers.map(v => {
                    const supp = parties.find(p => p.id === v.partyId);
                    return (
                      <tr key={v.id} className="hover:bg-slate-50/80 transition-colors">
                        {/* Unique Sequential Payment Voucher Number */}
                        <td className="p-3">
                          <span className="font-mono font-black text-xs text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                            {v.voucherNumber}
                          </span>
                        </td>

                        <td className="p-3 text-slate-500 font-mono text-[11px]">{v.date}</td>

                        {/* Supplier */}
                        <td className="p-3 font-bold text-slate-900">
                          <div className="flex items-center gap-1.5">
                            <span>{v.partyName}</span>
                            {supp?.code && (
                              <span className="text-[10px] font-mono text-slate-500">
                                ({supp.code})
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Amount */}
                        <td className="p-3 font-mono font-black text-slate-900 text-xs">
                          {v.amount.toLocaleString('ar-SA', { minimumFractionDigits: 2 })} {v.currencySymbol || settings.currency || '₪'}
                        </td>

                        {/* Payment Method Details */}
                        <td className="p-3">
                          <div className="text-[11px] space-y-0.5">
                            <span className="bg-slate-100 text-slate-800 px-2 py-0.5 rounded font-bold">
                              {v.paymentMethod === 'cash' ? 'نقداً من الصندوق' : v.paymentMethod === 'cheque' ? 'شيك بنكي' : 'تحويل بنكي'}
                            </span>
                            {v.paymentMethod === 'cheque' && v.chequeNumber && (
                              <div className="text-[10px] text-amber-700 font-mono mt-0.5">
                                شيك: {v.chequeNumber} {v.chequeDueDate ? `(استحقاق: ${v.chequeDueDate})` : ''}
                              </div>
                            )}
                            {v.paymentMethod === 'bank_transfer' && v.transferReference && (
                              <div className="text-[10px] text-blue-700 font-mono mt-0.5">
                                حوالة: {v.transferReference}
                              </div>
                            )}
                          </div>
                        </td>

                        {/* Description */}
                        <td className="p-3 text-slate-600 text-[11px] max-w-xs truncate">
                          {v.description}
                        </td>

                        {/* Actions */}
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            {/* Print Voucher */}
                            <button
                              onClick={() => setSelectedVoucherForPrint(v)}
                              className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
                              title="طباعة سند الصرف الرسمي"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              <span>طباعة</span>
                            </button>

                            {/* Edit Voucher */}
                            <button
                              onClick={() => handleEditVoucher(v)}
                              className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                              title="تعديل سند الصرف"
                            >
                              <Edit2 className="w-3 h-3" />
                              <span>تعديل</span>
                            </button>

                            {/* Supplier Statement */}
                            {supp && (
                              <button
                                onClick={() => setSelectedPartyForStatement(supp)}
                                className="p-1 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded cursor-pointer transition-colors"
                                title="كشف حساب المورد"
                              >
                                <FileText className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {/* Delete Voucher */}
                            <button
                              onClick={() => {
                                if (window.confirm(`هل أنت متأكد من حذف سند الصرف رقم ${v.voucherNumber}؟`)) {
                                  deletePaymentVoucher(v.id);
                                }
                              }}
                              className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded cursor-pointer transition-colors"
                              title="حذف السند"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* --- MODAL: NEW PURCHASE INVOICE (فاتورة مشتريات) --- */}
      {/* ========================================================= */}
      {purchaseCashier}

      {/* ========================================================= */}
      {/* --- MODAL: PURCHASE RETURN (مرتجع مشتريات) --- */}
      {/* ========================================================= */}
      {showReturnModal && (
        <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white rounded-xl max-w-2xl w-full p-5 shadow-2xl border border-slate-200 max-h-[92vh] overflow-y-auto my-auto text-right font-sans">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-4">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
                  <RotateCcw className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                    <span>تحرير إشعار مرتجع مشتريات</span>
                    <span className="font-mono text-xs bg-amber-50 text-amber-800 px-2 py-0.5 rounded border border-amber-200">
                      {previewReturnNumber}
                    </span>
                  </h3>
                  <p className="text-[10px] text-slate-400 font-light">
                    إرجاع خامات تالفة أو غير مطابقة للمورد وخصمها من رصيد المخزن والمديونية
                  </p>
                </div>
              </div>

              <button
                onClick={() => setShowReturnModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveReturn} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1 text-[11px]">الطرف الأصلي:</label>
                  <div className="rounded border bg-white p-2 text-xs font-bold">{linkedReturnInvoice?.counterpartyName||linkedReturnInvoice?.supplierName||'اختر الفاتورة'}</div>
                  <div className="text-[10px] text-slate-600">{linkedReturnInvoice?.branchName} / {linkedReturnInvoice?.warehouseName||'المستودع الأصلي'}</div>
                </div>
                <div>
                  <label className="block text-slate-700 font-medium mb-1 text-[11px]">الفاتورة المرجعية:</label>
                  <select required disabled={returnSaveBusy} value={linkedPurchaseId} onChange={e=>selectReturnInvoice(e.target.value)} className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs">
                    <option value="">اختر الفاتورة الأصلية</option>
                    {purchases.map(p=><option key={p.id} value={p.id}>{p.invoiceNumber} — {p.counterpartyName||p.supplierName} — {p.date}</option>)}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-medium mb-1 text-[11px]">تاريخ المرتجع:</label>
                  <DateInput required value={returnDate} onChange={e => setReturnDate(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs font-mono"
                  />
                </div>
              </div>

              {/* Settlement Type */}
              <div className="bg-amber-50/70 p-3 rounded-lg border border-amber-200/80 space-y-2">
                <span className="font-bold text-amber-950 block text-xs">طريقة تسوية المردودات:</span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSettlementType('credit_balance')}
                    className={`p-2 rounded-lg border font-bold text-center cursor-pointer transition-all ${
                      settlementType === 'credit_balance'
                        ? 'bg-blue-50 border-blue-600 text-blue-900 ring-2 ring-blue-500/20'
                        : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    تسوية على حساب الطرف
                  </button>

                  <button
                    type="button"
                    onClick={() => setSettlementType('cash_refund')}
                    className={`p-2 rounded-lg border font-bold text-center cursor-pointer transition-all ${
                      settlementType === 'cash_refund'
                        ? 'bg-emerald-50 border-emerald-600 text-emerald-900 ring-2 ring-emerald-500/20'
                        : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    استرداد نقدي / بنكي فوري
                  </button>
                </div>
              </div>

              {settlementType==='cash_refund'&&<label className="block text-xs font-bold">خزينة الاسترداد ({linkedReturnInvoice?.currency||'ILS'}):<select required value={returnTreasuryCode} onChange={e=>setReturnTreasuryCode(e.target.value)} className="w-full rounded border p-2"><option value="">اختر الخزينة</option>{treasuries.filter(t=>t.status==='active').map(t=><option key={t.id} value={t.accountCode}>{t.name}</option>)}</select></label>}
              {/* Reason */}
              <div>
                <label className="block text-slate-700 font-medium mb-1 text-[11px]">سبب الإرجاع:</label>
                <input
                  type="text"
                  required
                  value={returnReason}
                  onChange={e => setReturnReason(e.target.value)}
                  placeholder="خامات تالفة، مقاس غير مطابق، جودة الورق..."
                  className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs"
                />
              </div>

              {/* Returned Items */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800 text-xs">الخامات المعادة (تخرج من المخزن بالسالب):</span>

                </div>

                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {returnItems.map((line, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 bg-slate-50 p-2 rounded-lg border border-slate-200 items-center">
                      <div className="col-span-5 font-semibold text-slate-900 text-xs truncate">
                        {line.itemName}<span className="block text-[10px] text-slate-500">المتاح للإرجاع: {returnCalc?.available.find(i=>i.itemId===line.itemId)?.remaining??'—'}</span>
                      </div>

                      <div className="col-span-3">
                        <input
                          type="number"
                          min="0" step="any" max={returnCalc?.available.find(i=>i.itemId===line.itemId)?.remaining}
                          placeholder="الكمية المعادة"
                          value={line.quantity}
                          onChange={e => handleReturnItemChange(idx, 'quantity', Number(e.target.value))}
                          className="w-full bg-white border border-slate-300 rounded p-1.5 text-center text-xs font-mono font-bold"
                        />
                      </div>

                      <div className="col-span-3">
                        <input
                          type="number"
                          step="any" readOnly
                          min="0"
                          placeholder="سعر الوحدة الأصلي بعد الخصم"
                          value={line.unitPrice}
                          aria-label="سعر الوحدة الأصلي بعد الخصم"
                          className="w-full bg-white border border-slate-300 rounded p-1.5 font-mono text-left text-xs font-bold"
                        />
                      </div>

                      <div className="col-span-1 text-center">
                        <button
                          type="button"
                          onClick={() => handleReturnItemChange(idx,'quantity',0)}
                          disabled={returnSaveBusy}
                          className="text-slate-400 hover:text-rose-500 disabled:opacity-30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5 mx-auto" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Total */}
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 flex justify-between font-black text-slate-900 text-sm">
                <span>إجمالي قيمة المردودات:</span>
                <span className="font-mono text-amber-800">{returnCalc?.totalAmount.toFixed(2)||'0.00'} {linkedReturnInvoice?.currencySymbol||settings.currency}</span>
              </div>

              {returnError&&<div role="alert" className="text-xs text-red-700">{returnError}</div>}
              {/* Notes */}
              <div>
                <label className="block text-slate-700 font-medium mb-1 text-[11px]">ملاحظات إضافية:</label>
                <input
                  type="text"
                  value={returnNotes}
                  onChange={e => setReturnNotes(e.target.value)}
                  placeholder="رقم سند الاستلام من مندوب المورد..."
                  className="w-full bg-slate-50 border border-slate-300 rounded-lg p-2 text-xs"
                />
              </div>

              {/* Footer */}
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  disabled={returnSaveBusy} onClick={() => setShowReturnModal(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit" disabled={returnSaveBusy||!returnCalc?.items.length||!!returnError}
                  className="px-5 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg shadow-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>اعتماد المرتجع وخصم الكميات من المخزن</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* --- MODAL: SUPPLIER ADD / EDIT --- */}
      {/* ========================================================= */}
      <SupplierModal
        isOpen={showSupplierModal}
        onClose={() => {
          setShowSupplierModal(false);
          setSupplierToEdit(null);
        }}
        supplierToEdit={supplierToEdit}
      />

      {/* ========================================================= */}
      {/* --- MODAL: PAYMENT VOUCHER ADD / EDIT --- */}
      {/* ========================================================= */}
      <PaymentVoucherModal
        isOpen={showVoucherModal}
        onClose={() => {
          setShowVoucherModal(false);
          setVoucherToEdit(null);
          setVoucherTargetSupplier(null);
          setVoucherDefaultAmount(undefined);
        }}
        voucherToEdit={voucherToEdit}
        defaultSupplier={voucherTargetSupplier}
        defaultAmount={voucherDefaultAmount}
      />
    </div>
  );
};
