import {useCashierExitFocus} from './utils/useCashierExitFocus';
import {LocalServerSetup} from './components/LocalServerSetup';
import {secureLoginEnabled,getCurrentSessionProfile,sessionInvalidated,clearSession} from './services/secureAuth';
import { ManualInvoiceView } from './components/ManualInvoiceView';
import React, { useEffect } from 'react';
import { OfflineIndicator } from './components/OfflineIndicator';
import { TelegramBotIntegration } from './components/TelegramBotIntegration';
import { AccountingProvider, useAccounting } from './context/AccountingContext';
import { Navbar } from './components/Navbar';
import {explainSyncFailure} from './sync-next/syncFailureGuide';
import {shouldUpgradeClientBuild} from './utils/buildUpgrade';
import {isEntityPickerTextInput} from './utils/entityPickerFocus';
import {repositoryStartupNeedsManualAction} from './sync-next/repositoryStartupRetry';
import { DesktopStatusBar } from './components/DesktopStatusBar';
import { HomeScreenView } from './components/HomeScreenView';
import { DashboardView } from './components/DashboardView';
import { PosView } from './components/PosView';
import { POS_DRAFT_REHYDRATE_EVENT } from './utils/posDraftRecovery';
import { MASTER_OPEN_EVENT, MASTER_DONE_EVENT, peekMasterFormRequest } from './utils/masterFormNavigation';
import { PrintOrdersView } from './components/PrintOrdersView';
import { NewPrintOrderView } from './components/NewPrintOrderView';
import { InvoicesView } from './components/InvoicesView';
import { ExcelOneDriveDraftsView } from './components/ExcelOneDriveDraftsView';
import { DailyEntrySheetView } from './components/DailyEntrySheetView';
import { SpecialInvoiceView } from './components/SpecialInvoiceView';
import { TaxInvoicePrintView } from './components/TaxInvoicePrintView';
import {startAccountTransferRecovery} from './services/accountTransferOutbox';
import {flushTaxPending} from './services/sharedTaxArchive';
import {flushInvoiceQrPending} from './services/invoiceQrPdfOutbox';
import { InventoryView } from './components/InventoryView';
import { PurchasesView } from './components/PurchasesView';
import { AccountingView } from './components/AccountingView';
import { ReportsView } from './components/ReportsView';
import { PartiesView } from './components/PartiesView';
import { EmployeesView } from './components/EmployeesView';
import { TreasuriesView } from './components/TreasuriesView';
import { SettingsView } from './components/SettingsView';
import { BranchesManagementView } from './components/BranchesManagementView';
import { UsersPermissionsView } from './components/UsersPermissionsView';
import { WarehouseOperationsView } from './components/WarehouseOperationsView';
import { SalesReturnsView,SalesReturnPrintModal } from './components/SalesReturnsView';
import { ReceiptVouchersView } from './components/ReceiptVouchersView';
import { PaymentVouchersView } from './components/PaymentVouchersView';
import {ReceiptVoucherModal} from './components/pos/ReceiptVoucherModal';
import {PaymentVoucherModal} from './components/purchases/PaymentVoucherModal';
import {OPEN_OFFICIAL_VOUCHER_OVERLAY_EVENT,isQuickOfficialVoucherKind,queryPosVoucherCustomer,type QuickOfficialVoucherKind} from './utils/officialVoucherOverlay';
import { ChequesView } from './components/ChequesView';
import { ExpensesView } from './components/ExpensesView';
import { DebtClearingView } from './components/DebtClearingView';
import { AuditLogView } from './components/AuditLogView';
import { SyncAuditStatementView } from './components/SyncAuditStatementView';
import { InvoicePrintModal } from './components/InvoicePrintModal';
import { JobTicketModal } from './components/JobTicketModal';
import { PayrollPrintModal } from './components/PayrollPrintModal';
import { AccountStatementModal } from './components/AccountStatementModal';
import { PurchasePrintModal } from './components/PurchasePrintModal';
import { VoucherPrintModal } from './components/VoucherPrintModal';
import { TransactionLifecycleModal } from './components/TransactionLifecycleModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginView } from './components/LoginView';
import { TelegramVoucherEntry } from './components/TelegramVoucherEntry';
import {PARTY_FINANCE_OPEN_EVENT, partyFinanceRoute, validPartyFinanceIntent, type PartyFinanceIntent} from './utils/partyFinanceNavigation';
import {subCustomerParentId} from './utils/subCustomerIdentity';

const MainLayout: React.FC = () => {
  const {
    activeTab,
    hasUnsyncedChanges,
    unifiedRepository,
    syncCoordinatorState,
    openConflictModal,
    settings,
    setActiveTab,
    hasPermission,
    currentUser,
    parties,
    selectedInvoiceForPrint,
    selectedInvoiceForLifecycle,
    selectedJobForPrint,
    selectedVoucherForPrint,
    selectedPayrollSheetForPrint,
    selectedPartyForStatement,
    selectedEmployeeForStatement,
    selectedPurchaseForPrint,
    selectedReturnForPrint,
    selectedSalesReturnForPrint,
  } = useAccounting();

  // Customer list routes to the EXISTING financial registers. This event
  // only carries an account-scoped party identifier; it never posts a voucher.
  const [partyFinanceIntent,setPartyFinanceIntent]=React.useState<PartyFinanceIntent|null>(null);
  React.useEffect(()=>{
    const handleFinanceOpen=(event:Event)=>{
      const value=(event as CustomEvent<unknown>).detail;
      if(!validPartyFinanceIntent(value,currentUser?.id||''))return;
      const main=parties.find(p=>p.id===value.partyId&&!p.isSubCustomer &&
        (p.type==='customer'||p.type==='both'));
      if(!main || !hasPermission('view_accounting') ||
        (value.kind==='receipt'&&!hasPermission('create_receipt')) ||
        (value.kind==='payment'&&!hasPermission('create_payment')) ||
        (value.kind==='clearing'&&main.code==='CUST-0001'))return;
      if(value.subCustomerId){
        const child=parties.find(p=>p.id===value.subCustomerId&&p.isSubCustomer&&
          subCustomerParentId(p)===main.id&&!p.id.startsWith('invoice-sub:'));
        if(!child||value.kind==='payment')return;
      }
      setPartyFinanceIntent(value);
      setActiveTab(partyFinanceRoute(value.kind));
    };
    window.addEventListener(PARTY_FINANCE_OPEN_EVENT,handleFinanceOpen);
    return()=>window.removeEventListener(PARTY_FINANCE_OPEN_EVENT,handleFinanceOpen);
  },[currentUser?.id,parties,hasPermission,setActiveTab]);
  React.useEffect(()=>{
    if(partyFinanceIntent && activeTab!==partyFinanceRoute(partyFinanceIntent.kind))
      setPartyFinanceIntent(null);
  },[activeTab,partyFinanceIntent]);
  React.useEffect(()=>{setPartyFinanceIntent(null);},[currentUser?.id]);

  // Top-bar vouchers are independent overlays over the CURRENT editor.
  // Never change activeTab, unmount the POS form, or read a stale cashier draft.
  const [officialVoucherOverlay,setOfficialVoucherOverlay]=React.useState<{
    kind:QuickOfficialVoucherKind;
    ownerId:string;
    partyId?:string;
    subCustomerId?:string;
    initialNotice?:string;
    customerMode?:boolean;
  }|null>(null);
  const voucherOriginFocus=React.useRef<HTMLElement|null>(null);
  React.useEffect(()=>{
    const open=(event:Event)=>{
      const kind=(event as CustomEvent<{kind?:unknown}>).detail?.kind;
      if(!isQuickOfficialVoucherKind(kind)||!currentUser?.id||
         !hasPermission('view_accounting')||
         !hasPermission(kind==='receipt'?'create_receipt':'create_payment'))return;
      let partyId: string|undefined;
      let subCustomerId: string|undefined;
      let initialNotice: string|undefined;
      let customerMode=false;
      if(activeTab==='pos'){
        const snapshot=queryPosVoucherCustomer(currentUser.id);
        if(snapshot?.targetType==='customer'){
          customerMode=true;
          const main=parties.find(p=>p.id===snapshot.partyId&&!p.isSubCustomer&&
            (p.type==='customer'||p.type==='both'));
          if(main){
            if(snapshot.subCustomerId){
              const child=parties.find(p=>p.id===snapshot.subCustomerId&&p.isSubCustomer&&
                subCustomerParentId(p)===main.id&&!p.id.startsWith('invoice-sub:'));
              if(!child)initialNotice='العميل الفرعي غير مسجل رسميًا، لذلك لم نحدد طرفًا ماليًا تلقائيًا.';
              else if(kind==='payment')initialNotice='لا يمكن صرف سند زبون فرعي على حساب الرئيسي تلقائيًا. اختر الحساب المعتمد صراحةً.';
              else {partyId=main.id;subCustomerId=child.id;}
            }else partyId=main.id;
          }
        }
      }
      voucherOriginFocus.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
      setOfficialVoucherOverlay({kind,ownerId:currentUser.id,partyId,subCustomerId,initialNotice,customerMode});
    };
    window.addEventListener(OPEN_OFFICIAL_VOUCHER_OVERLAY_EVENT,open);
    return()=>window.removeEventListener(OPEN_OFFICIAL_VOUCHER_OVERLAY_EVENT,open);
  },[activeTab,currentUser?.id,parties,hasPermission]);
  React.useEffect(()=>{setOfficialVoucherOverlay(null);},[activeTab,currentUser?.id]);
  const closeOfficialVoucherOverlay=()=>{
    setOfficialVoucherOverlay(null);
    const trigger=voucherOriginFocus.current;
    voucherOriginFocus.current=null;
    if(trigger?.isConnected)requestAnimationFrame(()=>trigger.focus({preventScroll:true}));
  };
  const safeOfficialVoucher=officialVoucherOverlay?.ownerId===currentUser?.id?officialVoucherOverlay:null;
  const officialVoucherParty=parties.find(p=>p.id===safeOfficialVoucher?.partyId&&!p.isSubCustomer &&
    (p.type==='customer'||p.type==='both'))||null;
  const officialVoucherSub=parties.find(p=>p.id===safeOfficialVoucher?.subCustomerId&&p.isSubCustomer &&
    subCustomerParentId(p)===officialVoucherParty?.id&&!p.id.startsWith('invoice-sub:'))||null;

  // Explicitly reopen the cashier editor after a confirmed draft restore.
  // Avoid full-window reloads and keep the account/session and repository mounted.
  const [posDraftRestoreRevision, setPosDraftRestoreRevision] = React.useState(0);
  React.useEffect(() => {
    const rehydrate = () => setPosDraftRestoreRevision(value => value + 1);
    window.addEventListener(POS_DRAFT_REHYDRATE_EVENT, rehydrate);
    return () => window.removeEventListener(POS_DRAFT_REHYDRATE_EVENT, rehydrate);
  }, []);

  // Telegram's admin link contains NO login or OAuth credentials. The app
  // navigates only after its ordinary login and admin role checks succeed.
  React.useEffect(() => {
    if (!currentUser?.id) return;
    const url=new URL(window.location.href);
    if (url.searchParams.get('open')!=='settings_backup') return;
    url.searchParams.delete('open');
    window.history.replaceState(window.history.state,'',url.pathname+url.search+url.hash);
    const isAdmin=currentUser.roleId==='role-admin'||currentUser.id==='usr-1'||
      currentUser.roleName==='مدير النظام';
    if (isAdmin && hasPermission('view_settings')) setActiveTab('settings_backup');
  },[currentUser?.id,currentUser?.roleId,currentUser?.roleName,hasPermission,setActiveTab]);

  // Invoice PDFs are queued independently of cashier saving and resume on
  // reconnection / next login, including after the invoice preview closes.
  React.useEffect(()=>{
    if(!currentUser?.id)return;
    const retry=()=>void flushInvoiceQrPending().catch(()=>{});
    retry();
    const timer=window.setInterval(retry,20000);
    window.addEventListener('online',retry);
    return()=>{window.clearInterval(timer);window.removeEventListener('online',retry)};
  },[currentUser?.id]);

  // Independent tax-print outbox: retry after reconnection, even outside its screen.
  React.useEffect(()=>{
    if(!currentUser?.id)return;
    const retry=()=>void flushTaxPending().catch(()=>{});
    retry();const timer=window.setInterval(retry,15000);window.addEventListener('online',retry);
    return()=>{window.clearInterval(timer);window.removeEventListener('online',retry);};
  },[currentUser?.id]);

  // Durable clearing recovery is independent of the currently open screen.
  React.useEffect(()=>{
    if(!currentUser?.id||!secureLoginEnabled())return;
    return startAccountTransferRecovery(currentUser.id,()=>unifiedRepository?.requestSync());
  },[currentUser?.id,unifiedRepository]);

  // All Create buttons reach the ONE master-data form of their entity.
  React.useEffect(() => {
    const onOpen = () => {
      const request = peekMasterFormRequest();
      if (!request) return;
      const tab = request.kind === 'party' ? 'parties'
        : request.kind === 'item' ? 'inventory'
        : request.kind === 'supplier' ? 'purchases_suppliers' : 'employees';
      setActiveTab(tab);
    };
    const onDone = () => setActiveTab('pos');
    window.addEventListener(MASTER_OPEN_EVENT, onOpen);
    window.addEventListener(MASTER_DONE_EVENT, onDone);
    return () => {
      window.removeEventListener(MASTER_OPEN_EVENT, onOpen);
      window.removeEventListener(MASTER_DONE_EVENT, onDone);
    };
  }, [setActiveTab]);

  const [voucherQueued,setVoucherQueued]=React.useState(false);
  React.useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>|undefined;
    const show=()=>{
      clearTimeout(timer);
      setVoucherQueued(true);
      timer=setTimeout(()=>setVoucherQueued(false),5000);
    };
    window.addEventListener('accounting_voucher_queued',show);
    return ()=>{clearTimeout(timer);window.removeEventListener('accounting_voucher_queued',show);};
  },[]);
  const [localWriteCount,setLocalWriteCount]=React.useState(0);
  const outstandingLocalWrites=React.useRef(new Set<string>());
  const [localSaveFailure,setLocalSaveFailure]=React.useState<{
    entity:string;raw:string;title:string;explanation:string;nextStep:string
  }|null>(null);
  React.useEffect(()=>{
    const onStarted=(event:Event)=>{
      const writeId=(event as CustomEvent<{writeId?:string}>).detail?.writeId;
      if(!writeId)return;
      outstandingLocalWrites.current.add(writeId);
      setLocalWriteCount(outstandingLocalWrites.current.size);
    };
    const onFinished=(event:Event)=>{
      const writeId=(event as CustomEvent<{writeId?:string}>).detail?.writeId;
      if(!writeId)return;
      outstandingLocalWrites.current.delete(writeId);
      setLocalWriteCount(outstandingLocalWrites.current.size);
    };
    const onFailure=(event:Event)=>{
      onFinished(event);
      const detail=(event as CustomEvent<{entity?:string;error?:string}>).detail;
      const raw=String(detail?.error||'UNKNOWN_LOCAL_WRITE_FAILURE');
      const entity=String(detail?.entity||'');
      const guide=explainSyncFailure(raw,entity);
      setLocalSaveFailure({entity,raw,title:guide.title,
        explanation:guide.explanation,nextStep:guide.nextStep});
    };
    window.addEventListener('accounting_save_started',onStarted);
    window.addEventListener('accounting_local_saved',onFinished);
    window.addEventListener('accounting_save_error',onFailure);
    return()=>{
      window.removeEventListener('accounting_save_started',onStarted);
      window.removeEventListener('accounting_local_saved',onFinished);
      window.removeEventListener('accounting_save_error',onFailure);
    };
  },[]);

  // Protect the tiny window between an optimistic form action and durable
  // IndexedDB transaction completion. This is a browser best effort only:
  // mobile shutdown and forced OS termination may ignore beforeunload.
  React.useEffect(()=>{
    const warnUnconfirmedLocalSave=(event:BeforeUnloadEvent)=>{
      if(outstandingLocalWrites.current.size===0)return;
      event.preventDefault();
      event.returnValue='';
    };
    window.addEventListener('beforeunload',warnUnconfirmedLocalSave);
    return()=>window.removeEventListener('beforeunload',warnUnconfirmedLocalSave);
  },[]);

  const isPrintModalActive = Boolean(
    selectedInvoiceForPrint ||
    selectedInvoiceForLifecycle ||
    selectedJobForPrint ||
    selectedVoucherForPrint ||
    selectedPayrollSheetForPrint ||
    selectedPartyForStatement ||
    selectedEmployeeForStatement ||
    selectedPurchaseForPrint ||
    selectedReturnForPrint ||
    selectedSalesReturnForPrint
  );

  // Sync document title with configured appTitle
  React.useEffect(() => {
    const title = settings?.appTitle || 'برنامج الأيهم المحاسبي - مطبعة ومكتبة لبنان - م.رائد صالحة';
    document.title = title;
  }, [settings?.appTitle]);


  // Never interrupt an active accounting session with an automatic page reload.
  // A refresh remounts AccountingProvider and temporarily hides IndexedDB records
  // while the authoritative projection is initialized again. Let the operator
  // explicitly apply a new build from a safe screen instead.
  const [availableBuildVersion, setAvailableBuildVersion] = React.useState<string | null>(null);
  const [buildUpdateRequested,setBuildUpdateRequested]=React.useState(false);
  // The button is always clickable. When a financial form is in use, queue
  // mandatory updating until the operator safely returns to the dashboard.
  // Durable pending PostgreSQL sync does not make the button permanently inert.
  const mayApplyBuildUpdate = !hasUnsyncedChanges && localWriteCount===0 && !isPrintModalActive &&
    (activeTab === 'home' || activeTab === 'dashboard');
  const applyBuildUpdateManually = async () => {
    if (!mayApplyBuildUpdate) return;
    setBuildUpdateRequested(false);
    if ('serviceWorker' in navigator) {
      try {
        const registration = await navigator.serviceWorker.getRegistration();
        // A waiting Workbox upgrade is only activated by this explicit click,
        // never by polling while an invoice/receipt is being edited.
        if (registration?.waiting) {
          let finished = false;
          const reloadOnce = () => {
            if (finished) return;
            finished = true;
            window.location.reload();
          };
          navigator.serviceWorker.addEventListener('controllerchange', reloadOnce, {once: true});
          registration.waiting.postMessage({type: 'SKIP_WAITING'});
          // Some browsers do not emit controllerchange when another tab
          // holds the old worker. Keep the explicitly requested refresh live.
          window.setTimeout(reloadOnce,3500);
          return;
        }
      } catch (error) {
        console.warn('Manual service-worker upgrade unavailable', error);
      }
    }
    window.location.reload();
  };
  const requestBuildUpdate = () => {
    if (!mayApplyBuildUpdate) {
      setBuildUpdateRequested(true);
      window.alert('طلب التحديث محفوظ. احفظ العمل الجاري وأكمل المزامنة ثم عد إلى الرئيسية لتطبيق التحديث بأمان.');
      return;
    }
    void applyBuildUpdateManually();
  };
  React.useEffect(()=>{
    if(buildUpdateRequested && availableBuildVersion && mayApplyBuildUpdate)
      void applyBuildUpdateManually();
  },[buildUpdateRequested,availableBuildVersion,mayApplyBuildUpdate]);
  React.useEffect(() => {
    const loadedBuildSha = String(import.meta.env.VITE_CLIENT_BUILD_SHA || '').trim();
    let currentServerVersion: string | null = null;
    let checking = false;
    const checkVersion = async () => {
      if (checking) return;
      checking = true;
      try {
        const res = await fetch('/api/app-version', {cache: 'no-store'});
        if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) return;
        const data = await res.json();
        const next = typeof data.version === 'string' ? data.version.trim() : '';
        if (!next) return;
        const upgradeAvailable = shouldUpgradeClientBuild(loadedBuildSha,currentServerVersion,next);
        currentServerVersion = next;
        if (upgradeAvailable) {
          setAvailableBuildVersion(next);
          setBuildUpdateRequested(true);
        }
      } catch (e) {
        // An unavailable version endpoint never interrupts offline work.
      } finally { checking = false; }
    };
    const onVisibility = () => { if (document.visibilityState === 'visible') void checkVersion(); };
    void checkVersion();
    const timer = setInterval(() => { void checkVersion(); }, 15000);
    document.addEventListener('visibilitychange', onVisibility);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); };
  }, []);

  // Enforce screen permissions
  React.useEffect(() => {
    const isAllowed = () => {
      switch(activeTab) {
        case 'home':
        case 'dashboard':
          return hasPermission('view_dashboard');
        case 'pos':
          return hasPermission('view_pos');
        case 'print_orders':
        case 'new_print_order':
          return hasPermission('view_print_orders');
        case 'manual_invoices':
        case 'invoices':
        case 'quotations':
        case 'excel_drafts':
        case 'daily_entry_sheet':
        case 'special_invoice':
        case 'tax_invoice_print':
        case 'sales_returns':
          return hasPermission('view_invoices');
        case 'inventory':
        case 'warehouses':
        case 'purchases':
        case 'purchases_new_invoice':
        case 'purchases_invoices':
        case 'purchases_suppliers':
        case 'purchases_returns':
          return hasPermission('view_inventory');
        case 'accounting':
        case 'expenses':
        case 'debt_clearing':
        case 'treasuries':
          return hasPermission('view_accounting');
        case 'treasuries_new_transfer':
          return hasPermission('view_accounting') && hasPermission('transfer_funds');
        case 'receipt_vouchers':
          return hasPermission('view_accounting') && hasPermission('create_receipt');
        case 'payment_vouchers':
          return hasPermission('view_accounting') && hasPermission('create_payment');
        case 'reports':
        case 'report_customer_statement':
        case 'report_supplier_statement':
        case 'report_employee_statement':
        case 'report_customer_items':
        case 'report_supplier_items':
        case 'report_receipt_vouchers':
        case 'report_payment_vouchers':
        case 'report_payroll_sheets':
        case 'report_treasuries_movement':
          return hasPermission('view_reports');
        case 'settings':
        case 'settings_general':
        case 'settings_currency':
        case 'settings_telegram':
        case 'settings_sql':
        case 'settings_backup':
        case 'employees':
        case 'employees_adjustments':
        case 'employees_payroll':
          return hasPermission('view_settings');
        case 'users_permissions':
        case 'branches':
          return currentUser?.roleId === 'role-admin' || currentUser?.id === 'usr-1' || currentUser?.roleName === 'مدير النظام';
        case 'parties':
          return hasPermission('view_settings') || hasPermission('view') || hasPermission('view_invoices') || hasPermission('view_pos');
        default:
          return true;
      }
    };

    if (!isAllowed()) {
      if (hasPermission('view_pos')) setActiveTab('pos');
      else if (hasPermission('view_print_orders')) setActiveTab('print_orders');
      else if (hasPermission('view_dashboard')) setActiveTab('dashboard');
      else setActiveTab('settings');
    }
  }, [activeTab, hasPermission, setActiveTab]);


  // Global auto-select, full field highlight & active cell/field memory across page reloads (F5 / Refresh)
  // عند وضع المؤشر في أي خانة يتم تحديد وتعليم محتواها وخانتها بالكامل، وحفظها لتبقى في نفس الخانة عند التحديث
  useEffect(() => {
    let activeMouseDownTarget: HTMLElement | null = null;

    const saveActiveField = (target: HTMLElement | null) => {
      if (!target) return;
      if (
        (target instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'file', 'image', 'reset'].includes(target.type)) ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        try {
          const id = target.id || '';
          const name = target.getAttribute('name') || '';
          const placeholder = target.getAttribute('placeholder') || '';
          const dataPosField = target.getAttribute('data-pos-field') || '';
          const dataRowId = target.getAttribute('data-row-id') || '';
          const ariaLabel = target.getAttribute('aria-label') || '';
          const title = target.getAttribute('title') || '';
          
          let inputIndex = -1;
          if(!id && !(dataRowId && dataPosField)){
            try {
              const allInputs = Array.from(document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea, select'));
              inputIndex = allInputs.indexOf(target);
            } catch {}
          }

          let selectionStart: number | null = null;
          let selectionEnd: number | null = null;
          try {
            if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
              selectionStart = target.selectionStart;
              selectionEnd = target.selectionEnd;
            }
          } catch {}
          
          localStorage.setItem('alnoor_last_focused_element', JSON.stringify({
            id,
            name,
            placeholder,
            dataPosField,
            dataRowId,
            ariaLabel,
            title,
            inputIndex,
            selectionStart,
            selectionEnd,
            activeTab,
            timestamp: Date.now()
          }));
        } catch {}
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      activeMouseDownTarget=null;
      if(target.closest('[data-pos-daily-invoices]'))return;
      if(target.closest('[data-native-field-editing]')||target instanceof HTMLInputElement&&['date','time','datetime-local','month','week'].includes(target.type))return;
      if (
        (target instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'file', 'image', 'reset'].includes(target.type)) ||
        target instanceof HTMLTextAreaElement
      ) {
        if (document.activeElement !== target) {
          activeMouseDownTarget = target;
        }
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement;
      saveActiveField(target);
      // Entity search pickers must select existing names even inside native-editing
      // dialogs; a typed name replaces the selected text on the first keystroke.
      if (target instanceof HTMLInputElement && isEntityPickerTextInput(target)) {
        const originalName = target.value;
        // Focus selects the existing customer name, but never re-select text
        // typed in the milliseconds before this deferred callback executes.
        setTimeout(() => {
          if (target.isConnected && document.activeElement === target &&
              target.value === originalName) target.select();
        }, 15);
        return;
      }
      // Search/date filters retain their native caret and selection.
      if(target.closest('[data-pos-daily-invoices]'))return;
      if(target.closest('[data-native-field-editing]')||target instanceof HTMLInputElement&&['date','time','datetime-local','month','week'].includes(target.type))return;

      if (
        (target instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'file', 'image', 'reset'].includes(target.type)) ||
        target instanceof HTMLTextAreaElement
      ) {
        const originalValue=target.value;
        setTimeout(() => {
          try {
            if (target.isConnected && document.activeElement === target && target.value===originalValue) (target as HTMLInputElement | HTMLTextAreaElement).select();
          } catch {
            // Ignore elements that do not support select()
          }
        }, 15);
      }
    };

    const handleMouseUp = (e: MouseEvent) => {
      // A click on an already focused entity picker should also select the
      // current name, including inside print dialogs with native editing.
      const target = e.target;
      if (target instanceof HTMLInputElement && isEntityPickerTextInput(target)) {
        const originalName = target.value;
        setTimeout(() => {
          if (target.isConnected && document.activeElement === target &&
              target.value === originalName) target.select();
        }, 0);
        activeMouseDownTarget = null;
        return;
      }
      if (activeMouseDownTarget && e.target === activeMouseDownTarget) {
        const input = activeMouseDownTarget as HTMLInputElement | HTMLTextAreaElement;
        const originalValue=input.value;
        setTimeout(() => {
          try {
            if (input.isConnected && document.activeElement === input && input.value===originalValue) input.select();
          } catch {}
        }, 15);
        activeMouseDownTarget = null;
      }
    };

    const handleBeforeUnload = () => {
      saveActiveField(document.activeElement as HTMLElement | null);
    };

    document.addEventListener('mousedown', handleMouseDown, true);
    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('mouseup', handleMouseUp, true);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      document.removeEventListener('mousedown', handleMouseDown, true);
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('mouseup', handleMouseUp, true);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [activeTab]);

  const mainContentRef=useCashierExitFocus(activeTab);

  // استرجاع التركيز التلقائي إلى نفس الخانة / الحقل بالضبط عند عمل رفرش أو ريلود (F5) مع محاولات متتابعة تضمن التموضع
  useEffect(() => {
    let attempts = 0;
    const maxAttempts = 15;
    let timer: any = null;

    const tryRestoreFocus = (): boolean => {
      attempts++;
      try {
        if(document.querySelector('[aria-modal="true"]'))return true;
        if(document.activeElement?.closest('[data-pos-daily-invoices]'))return true;
        const focused=document.activeElement;
        if(focused instanceof HTMLElement && focused.matches('input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[contenteditable="true"]') && focused.getClientRects().length)return true;
        const raw = localStorage.getItem('alnoor_last_focused_element');
        if (!raw) return true;
        const info = JSON.parse(raw);
        if (!info || Date.now() - (info.timestamp || 0) > 300000) return true; // ignore if older than 5 minutes
        if (info.placeholder && info.placeholder.includes('العميل')) return true; // do not auto-focus customer combobox
        if (info.activeTab && info.activeTab !== activeTab) return true; // do not restore across different tabs

        let target: HTMLElement | null = null;
        if (info.id) {
          target = document.getElementById(info.id);
        }
        if (!target && info.dataRowId && info.dataPosField) {
          target = document.querySelector(`[data-row-id="${info.dataRowId}"][data-pos-field="${info.dataPosField}"]`);
        }
        if (!target && info.dataPosField) {
          target = document.querySelector(`[data-pos-field="${info.dataPosField}"]`);
        }
        if (!target && info.name) {
          target = document.querySelector(`input[name="${info.name}"], textarea[name="${info.name}"]`);
        }
        if (!target && info.placeholder) {
          target = document.querySelector(`input[placeholder="${info.placeholder}"], textarea[placeholder="${info.placeholder}"]`);
        }
        if (!target && info.title) {
          target = document.querySelector(`input[title="${info.title}"], textarea[title="${info.title}"]`);
        }
        if (!target && info.ariaLabel) {
          target = document.querySelector(`[aria-label="${info.ariaLabel}"]`);
        }
        if (!target && typeof info.inputIndex === 'number' && info.inputIndex >= 0) {
          const allInputs = Array.from(document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea, select'));
          if (allInputs[info.inputIndex]) {
            target = allInputs[info.inputIndex] as HTMLElement;
          }
        }

        if (target && typeof target.focus === 'function' && target.isConnected && target.getClientRects().length && !target.matches(':disabled,[readonly]') && !target.closest('[inert]')) {
          target.focus();
          if (
            info.selectionStart !== null &&
            info.selectionEnd !== null &&
            typeof (target as any).setSelectionRange === 'function' &&
            info.selectionStart !== info.selectionEnd
          ) {
            try {
              (target as any).setSelectionRange(info.selectionStart, info.selectionEnd);
            } catch {}
          } else if (typeof (target as any).select === 'function') {
            try {
              (target as any).select();
            } catch {}
          }
          return true; // Successfully restored focus
        }
      } catch {}

      return false;
    };

    const runRestore = () => {
      const done = tryRestoreFocus();
      if (!done && attempts < maxAttempts) {
        timer = setTimeout(runRestore, attempts < 4 ? 80 : 200);
      }
    };

    timer = setTimeout(runRestore, 60);

    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [activeTab]);

  const renderContent = () => {
    // Never carry an in-memory finance preselection across account changes.
    const safeFinanceIntent=partyFinanceIntent?.ownerId===currentUser?.id?partyFinanceIntent:null;
    switch (activeTab) {
      case 'home':
        return <HomeScreenView />;
      case 'dashboard':
        return <DashboardView />;
      case 'pos':
        return <PosView key={posDraftRestoreRevision} />;
      case 'print_orders':
        return <PrintOrdersView />;
      case 'new_print_order':
        return <NewPrintOrderView onBack={() => setActiveTab('print_orders')} />;
      case 'invoices':
        return <InvoicesView key="sales" />;
      case 'quotations':
        return <InvoicesView key="quotations" mode="quotations" />;
      case 'excel_drafts':
        return <ExcelOneDriveDraftsView />;
      case 'daily_entry_sheet':
        return <DailyEntrySheetView />;
      case 'special_invoice':
        return <SpecialInvoiceView />;
      case 'tax_invoice_print':
        return hasPermission('view_invoices') ? <TaxInvoicePrintView /> : null;
      case 'sales_returns':
        return <SalesReturnsView />;
      case 'receipt_vouchers':
        return <ReceiptVouchersView
          initialPartyId={safeFinanceIntent?.kind==='receipt'?safeFinanceIntent.partyId:undefined}
          initialSubCustomerId={safeFinanceIntent?.kind==='receipt'?safeFinanceIntent.subCustomerId:undefined}
          initialAmount={safeFinanceIntent?.kind==='receipt'?safeFinanceIntent.suggestedAmount:undefined}
          onContextModalClose={()=>setPartyFinanceIntent(null)}/>;
      case 'inventory':
        return <InventoryView />;
      case 'warehouses':
        return <WarehouseOperationsView />;
      case 'purchases':
      case 'purchases_suppliers':
        return <PurchasesView initialTab="suppliers" />;
      case 'purchases_invoices':
        return <PurchasesView initialTab="invoices" />;
      case 'purchases_new_invoice':
        return <PurchasesView initialTab="invoices" openNewInvoiceOnMount />;
      case 'purchases_returns':
        return <PurchasesView initialTab="returns" />;
      case 'payment_vouchers':
        return <PaymentVouchersView
          initialPartyId={safeFinanceIntent?.kind==='payment'?safeFinanceIntent.partyId:undefined}
          onContextModalClose={()=>setPartyFinanceIntent(null)}/>;
      case 'cheques':
        return <ChequesView />;
      case 'expenses':
        return <ExpensesView />;
      case 'debt_clearing':
        return <DebtClearingView
          initialSourcePartyId={safeFinanceIntent?.kind==='clearing'?safeFinanceIntent.partyId:undefined}
          initialSourceSubCustomerId={safeFinanceIntent?.kind==='clearing'?safeFinanceIntent.subCustomerId:undefined}
          onContextModalClose={()=>setPartyFinanceIntent(null)}/>;
      case 'audit_log':
        return <AuditLogView />;
      case 'sync_statement':
      case 'sync_audit':
        return <SyncAuditStatementView />;
      case 'accounting':
        return <AccountingView />;
      case 'reports':
        return <ReportsView />;
      case 'report_customer_statement':
        return <ReportsView initialReport="customer_statement" />;
      case 'report_customer_items':
        return <ReportsView initialReport="customer_items" />;
      case 'report_supplier_statement':
        return <ReportsView initialReport="supplier_statement" />;
      case 'report_supplier_items':
        return <ReportsView initialReport="supplier_items" />;
      case 'report_receipt_vouchers':
        return <ReportsView initialReport="receipt_vouchers" />;
      case 'report_payment_vouchers':
        return <ReportsView initialReport="payment_vouchers" />;
      case 'report_employee_statement':
        return <ReportsView initialReport="employee_statement" />;
      case 'report_payroll_sheets':
        return <ReportsView initialReport="payroll_sheets" />;
      case 'report_treasuries_movement':
        return <ReportsView initialReport="treasuries_movement" />;
      case 'parties':
        return <PartiesView />;
      case 'employees':
        return <EmployeesView initialSubTab="employees" />;
      case 'employees_adjustments':
        return <EmployeesView initialSubTab="adjustments" />;
      case 'employees_payroll':
        return <EmployeesView initialSubTab="payroll_sheets" />;
      case 'treasuries':
        return <TreasuriesView />;
      case 'treasuries_new_transfer':
        return <TreasuriesView openTransferOnMount />;
      case 'branches':
        return <BranchesManagementView />;
      case 'users_permissions':
        return <UsersPermissionsView />;
      case 'settings':
      case 'settings_general':
        return <SettingsView initialTab="general" />;
      case 'settings_currency':
        return <SettingsView initialTab="currency" />;
      case 'settings_telegram':
        return <SettingsView initialTab="telegram" />;
      case 'settings_sql':
        return <SettingsView initialTab="sql" />;
      case 'settings_backup':
        return <SettingsView initialTab="backup" />;
      default:
        return <DashboardView />;
    }
  };

  return (
    <div className={`accounting-app-shell flex flex-col h-screen max-h-screen w-full overflow-hidden bg-[#eef2f6] text-[#0f172a] font-sans selection:bg-blue-600 selection:text-white print:h-auto print:bg-white print:overflow-visible ${isPrintModalActive ? 'print-modal-is-active' : ''}`} dir="rtl">
      {/* Top Header & Horizontal Menu Bar - ALWAYS hidden during print */}
      <div className="shrink-0 print:hidden z-30">
        <Navbar />
      </div>

      {/* Main Content Area - Only this container scrolls internally when content is long */}
      <main ref={mainContentRef} tabIndex={-1} className={`accounting-compact-main flex-1 min-h-0 min-w-0 w-full flex flex-col ${(activeTab === 'pos' || activeTab === 'new_print_order' || activeTab === 'manual_invoices' || activeTab === 'special_invoice' || activeTab === 'daily_entry' || activeTab === 'parties' || activeTab === 'inventory' || activeTab === 'invoices' || activeTab === 'quotations' || activeTab === 'purchases_suppliers' || activeTab === 'employees' || activeTab === 'tax_invoice_print' || activeTab === 'users_permissions') ? "min-w-0 p-1 sm:p-2 overflow-hidden" : "min-w-0 p-1.5 sm:p-2 overflow-y-auto overscroll-contain"} ${isPrintModalActive ? "print:hidden" : "print:p-0 print:m-0 print:overflow-visible print:h-auto print:max-h-none"}`}>
        <ErrorBoundary fallbackTitle="حدث تنبيه في عرض هذه الشاشة">
          {renderContent()}
        </ErrorBoundary>
      </main>

      {/* System notifications live below the workspace, never over navigation. */}
      {voucherQueued&&!isPrintModalActive&&<div role="status" className="print:hidden pointer-events-none fixed bottom-12 inset-x-0 z-[9999] text-center">
        <span className="rounded bg-slate-900 px-3 py-2 text-sm text-white">حُفظ طلب السند على الجهاز. يصدر رقمه وتُحدَّث الأرصدة بعد اعتماد السيرفر. لا تُعد إدخاله.</span>
      </div>}
      {!isPrintModalActive && (localWriteCount>0 || syncCoordinatorState.pending>0 ||
        syncCoordinatorState.conflict>0 || (syncCoordinatorState.archived||0)>0 ||
        localSaveFailure || !unifiedRepository || availableBuildVersion) && (
        <details className="shrink-0 print:hidden border-t border-amber-300 bg-amber-50 text-xs text-slate-900">
          <summary className="cursor-pointer px-2 py-1 font-semibold leading-tight break-words">
            <span role="status">
              {localSaveFailure && <span className="text-rose-800">تعذر الحفظ المحلي — راجع التنبيه. </span>}
              {!unifiedRepository && <span className="text-rose-800">الحفظ غير متاح حتى تجهيز المستودع. </span>}
              {localWriteCount>0 && <span>جارٍ تأكيد الحفظ المحلي ({localWriteCount}). </span>}
              {(syncCoordinatorState.pending>0 || syncCoordinatorState.conflict>0 || (syncCoordinatorState.archived||0)>0) &&
                <span>المزامنة: {syncCoordinatorState.pending} معلقة، {syncCoordinatorState.conflict} متعارضة، {syncCoordinatorState.archived||0} مؤرشفة. </span>}
              {availableBuildVersion && <span>تحديث متاح. </span>}
              <span className="underline">التفاصيل والإجراءات</span>
            </span>
          </summary>
          <div className="max-h-[24vh] overflow-y-auto overscroll-contain">
      {localWriteCount>0 && !isPrintModalActive && (
        <div role="status" className="shrink-0 print:hidden border-b border-sky-300 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-950">
          جارٍ تأكيد حفظ {localWriteCount} عملية في قاعدة الجهاز المحلية (IndexedDB). لا تعتبرها محفوظة حتى يكتمل الحفظ؛ الاعتماد في PostgreSQL خطوة مستقلة.
        </div>
      )}
      {(syncCoordinatorState.pending>0||syncCoordinatorState.conflict>0||
        (syncCoordinatorState.archived||0)>0) && !isPrintModalActive && (
        <button type="button" onClick={openConflictModal}
          className="shrink-0 print:hidden w-full border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-right text-xs font-semibold text-amber-950">
          طابور المزامنة للكيانات المدعومة (28 نوعًا): {syncCoordinatorState.pending} عملية محلية تنتظر PostgreSQL،
          {syncCoordinatorState.conflict} متعارضة أو مرفوضة،
          {syncCoordinatorState.archived||0} مؤرشفة للمراجعة. اضغط لعرض تفاصيلها.
        </button>
      )}
      {localSaveFailure && !isPrintModalActive && (
        <div role="alert" className="shrink-0 print:hidden border-b border-amber-300 bg-amber-50 px-3 py-2 text-xs text-slate-900">
          <div className="flex gap-3 items-start justify-between">
            <div>
              <div className="font-bold">تعذر حفظ تغيير محليًا — {localSaveFailure.title}</div>
              <div className="mt-1">{localSaveFailure.explanation}</div>
              <div className="mt-1 font-semibold">{localSaveFailure.nextStep}</div>
              <details className="mt-1 text-slate-600">
                <summary className="cursor-pointer">تفاصيل تقنية للتشخيص</summary>
                <code className="break-all">{localSaveFailure.entity}: {localSaveFailure.raw}</code>
              </details>
            </div>
            <button type="button" className="rounded bg-slate-200 px-2 py-1 font-bold"
              onClick={()=>setLocalSaveFailure(null)} aria-label="إغلاق التنبيه">إغلاق</button>
          </div>
        </div>
      )}
      {!unifiedRepository && (
        <div role="alert" className="shrink-0 print:hidden border-b border-amber-300 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-950">
          <div>جاري تجهيز مستودع الفواتير المحلي وربطه بقاعدة البيانات. الحفظ غير متاح حتى يكتمل التشغيل، لكن المدخلات الحالية لن تُمسح.</div>
          {syncCoordinatorState.lastError && (
            <div className="mt-1 text-xs font-normal">
              {repositoryStartupNeedsManualAction(syncCoordinatorState.lastError)
                ? 'يحتاج تجهيز المستودع إلى مراجعة اتصال الحساب أو حالة البيانات المحلية قبل متابعة الحفظ. لا تمسح بيانات الموقع أو تنشئ فاتورة مكررة.'
                : 'فشل تجهيز المستودع مؤقتاً، وسيحاول البرنامج الاتصال تلقائياً. لا تحذف المسودة الحالية.'}
            </div>
          )}
        </div>
      )}
      {availableBuildVersion && !isPrintModalActive && (
        <div role="status" className="shrink-0 print:hidden border-b border-sky-200 bg-sky-50 px-3 py-1.5 text-xs text-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>يوجد تحديث إلزامي. يُطبّق تلقائيًا بعد اكتمال الحفظ والعودة للرئيسية؛ يمكنك طلب التحديث الآن.</span>
            <button type="button"
              title={mayApplyBuildUpdate ? 'تحديث البرنامج الآن' : 'طلب التحديث الآن وتطبيقه تلقائيًا عند الرجوع للرئيسية بأمان'}
              onClick={requestBuildUpdate}
              className="rounded-md bg-sky-700 px-2.5 py-1 font-bold text-white hover:bg-sky-800">
              تحديث الآن
            </button>
          </div>
        </div>
      )}
          </div>
        </details>
      )}
      <OfflineIndicator />
      {/* Classic Visual Basic / Windows Desktop Status Bar - ALWAYS pinned and visible at bottom across ALL screens */}
      <div className="shrink-0 print:hidden z-40 w-full">
        <DesktopStatusBar />
      </div>

      {/* Official financial voucher overlays stay ABOVE any existing screen.
          They share the register's posting, numbering and print/PDF logic. */}
      {safeOfficialVoucher?.kind==='receipt' && hasPermission('view_accounting') && hasPermission('create_receipt') && (
        <ReceiptVoucherModal isOpen={true} onClose={closeOfficialVoucherOverlay}
          defaultParty={officialVoucherParty}
          defaultSubCustomerName={officialVoucherSub?.name||''}
          defaultAmount={0}/>
      )}
      {safeOfficialVoucher?.kind==='payment' && hasPermission('view_accounting') && hasPermission('create_payment') && (
        <PaymentVoucherModal isOpen={true} onClose={closeOfficialVoucherOverlay}
          defaultRecipient={officialVoucherParty}
          defaultTargetType={safeOfficialVoucher.customerMode?'customer':undefined}
          defaultAmount={0}
          initialNotice={safeOfficialVoucher.initialNotice}/>
      )}
      {/* Print Overlays & Modals */}
      <InvoicePrintModal />
      <JobTicketModal />
      <PayrollPrintModal />
      <AccountStatementModal />
      <PurchasePrintModal />
      <SalesReturnPrintModal />
      <VoucherPrintModal />
      <TransactionLifecycleModal />
      <TelegramBotIntegration />
      {/* Legacy cloud backup worker is disabled in PostgreSQL-only edition. */}
    </div>
  );
};

export default function App() {
  // Local PostgreSQL is the primary target in this edition. Each device must be paired once.
  // Local Cloudflare preview: the private API gateway is at this HTTPS origin.
  // No shared device token or manual server URL is shown to the browser.
  if (!secureLoginEnabled() && import.meta.env.VITE_SYNC_GATEWAY_MODE !== 'true' &&
      !localStorage.getItem('lobnan_local_sync_server_url')) return <LocalServerSetup />;
  // Restore only this tab's unexpired, server-issued PostgreSQL session.
  // A user ID in localStorage alone never grants access. The API validates
  // the bearer token on every protected request, including after reload.
  const [localUserId, setLocalUserId] = React.useState<string | null>(() =>
    secureLoginEnabled() ? getCurrentSessionProfile()?.id ?? null : null
  );

  React.useEffect(()=>{
    if(!secureLoginEnabled()||!localUserId)return;
    const lock=()=>{
      if(getCurrentSessionProfile()?.id===localUserId)return;
      clearSession();
      setLocalUserId(null);
    };
    window.addEventListener(sessionInvalidated,lock);
    window.addEventListener('focus',lock);
    document.addEventListener('visibilitychange',lock);
    const timer=setInterval(lock,1000);
    lock();
    return ()=>{
      clearInterval(timer);
      window.removeEventListener(sessionInvalidated,lock);
      window.removeEventListener('focus',lock);
      document.removeEventListener('visibilitychange',lock);
    };
  },[localUserId]);
  const isAuth = !!localUserId;

  if (!isAuth) {
    return <LoginView onLocalLogin={(id) => setLocalUserId(id)} />;
  }

  return (
    <AccountingProvider key={localUserId}>
      {new URLSearchParams(window.location.search).get('telegram')==='voucher' ? <TelegramVoucherEntry /> : <MainLayout />}
    </AccountingProvider>
  );
}
