// Sync Audit and Transfer Tracking Service
// سجل وتدقيق تفاصيل المزامنة والربط مع خادم المزامنة الرئيسي

export interface SyncAuditItem {
  id: string;
  timestamp: string;
  date: string;
  time: string;
  direction: 'push' | 'pull' | 'full_sync' | 'check';
  directionLabel: string;
  entity: string;
  entityLabel: string;
  op: 'upsert' | 'delete' | 'sync' | 'ping' | 'live_snapshot';
  opLabel: string;
  status: 'success' | 'failed' | 'pending';
  documentId?: string;
  documentNumber?: string;
  details: string;
  seq?: number;
  /** Exact immutable local outbox command, not a mutable invoice/stock record id. */
  commandId?: string;
}

export interface SyncConnectionIssue {
  id: string;
  timestamp: string;
  date: string;
  time: string;
  endpoint: string;
  errorType: 'network_offline' | 'connection_refused' | 'server_error' | 'timeout' | 'other';
  errorTypeLabel: string;
  message: string;
  statusCode?: number;
  recoveryNote: string;
}

const STORAGE_KEY_AUDIT = 'lobnan_accounting_sync_audit_logs_v1';
const STORAGE_KEY_ISSUES = 'lobnan_accounting_sync_connection_issues_v1';
const MAX_LOG_COUNT = 300;

const localAuditListeners=new Set<()=>void>();
function notifyLocalAuditChange(){
  for(const listener of localAuditListeners){
    try{listener();}catch{/* A display subscriber must never fail a saved audit record. */}
  }
}

const SYNC_COMMAND_UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

/** Older audit entries include the command UUID after the Arabic word "العملية".
 * Do not mistake document IDs for command IDs or infer server approval from
 * a local event's historical "success" label. */
export function auditCommandId(item: SyncAuditItem): string | null {
  if (item.commandId && SYNC_COMMAND_UUID.test(item.commandId)) return item.commandId;
  const match = String(item.details || '').match(/العملية\s*[:：-]?\s*([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?=\s|$|[،؛])/i);
  return match && SYNC_COMMAND_UUID.test(match[1]) ? match[1] : null;
}

export type AuditProof = 'confirmed' | 'queued' | 'rejected' | 'unverified';

export function effectiveAuditProof(
  item: SyncAuditItem,
  verified: Readonly<Record<string, AuditProof>>
): AuditProof {
  const id = auditCommandId(item);
  // Read-only receipt evidence is the ONLY source of a green confirmation.
  return item.direction === 'push' && id ? verified[id] || 'unverified' : 'unverified';
}

export const ENTITY_ARABIC_NAMES: Record<string, string> = {
  invoices: 'فواتير المبيعات',
  parties: 'العملاء والجهات',
  inventory: 'الأصناف والمخزون',
  vouchers: 'سندات القبض والصرف',
  printOrders: 'أوامر وتشغيل الطباعة',
  purchases: 'فواتير المشتريات',
  purchaseReturns: 'مرتجع المشتريات',
  salesReturns: 'مرتجع المبيعات',
  accounts: 'شجرة ودليل الحسابات',
  treasuries: 'الصناديق والخزائن',
  employees: 'الموظفون والعاملين',
  employeeAdvances: 'سلف الموظفين',
  employeeDeductions: 'استقطاعات الموظفين',
  employeeIncentives: 'حوافز ومكافآت الموظفين',
  payrollSheets: 'مسيرات الرواتب',
  stockMovements: 'حركات المخزون',
  companies: 'الشركات',
  branches: 'الفروع',
  warehouses: 'المستودعات والمخازن',
  warehouseOperations: 'عمليات المستودعات',
  roles: 'الأدوار والصلاحيات',
  users: 'المستخدمون',
  debtClearings: 'مقاصة الذمم',
  expenses: 'المصروفات',
  journalEntries: 'قيود اليومية',
  settings: 'إعدادات النظام',
  dailyEntrySheets: 'كشف الإدخال اليومي',
  master_db: 'قاعدة البيانات الشاملة'
};

export const syncAuditService = {
  /** Passive, local event-based updates for diagnostic screens.
   * No second SyncCoordinator, polling timer, remote listener or financial
   * acknowledgement is created by this subscription.
   */
  subscribe:(listener:()=>void):(()=>void)=>{
    localAuditListeners.add(listener);
    const onStorage=(event:StorageEvent)=>{
      if(event.key===STORAGE_KEY_AUDIT||event.key===STORAGE_KEY_ISSUES)
        listener();
    };
    if(typeof window!=='undefined')window.addEventListener('storage',onStorage);
    return ()=>{
      localAuditListeners.delete(listener);
      if(typeof window!=='undefined')window.removeEventListener('storage',onStorage);
    };
  },
  // Get all recorded sync logs
  // This browser history must never infer server acknowledgement from a local
  // counter reaching zero: rejected/conflicted commands may still exist.
  getAuditLogs: (): SyncAuditItem[] => {
    try {
      const data = localStorage.getItem(STORAGE_KEY_AUDIT);
      if (!data) return [];
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  // Record a synchronization event (push or pull)
  logEvent: (item: Omit<SyncAuditItem, 'id' | 'timestamp' | 'date' | 'time' | 'directionLabel' | 'opLabel' | 'entityLabel'>) => {
    try {
      const now = new Date();
      const timeStr = now.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const dateStr = now.toLocaleDateString('ar-SA');

      const directionLabel =
        item.direction === 'push'
          ? 'نقل وإرسال للسيرفر ➡️'
          : item.direction === 'pull'
          ? 'جلب واستيعاب من السيرفر ⬅️'
          : item.direction === 'full_sync'
          ? 'مزامنة شاملة ثنائية 🔄'
          : 'فحص الاتصال 🩺';

      const opLabel =
        item.op === 'upsert'
          ? 'إضافة / تعديل'
          : item.op === 'delete'
          ? 'حذف'
          : item.op === 'sync'
          ? 'مطابقة بيانات'
          : item.op === 'live_snapshot'
          ? 'تحديث سحابي حي'
          : 'فحص استجابة';

      const entityLabel = ENTITY_ARABIC_NAMES[item.entity] || item.entity;

      const newEntry: SyncAuditItem = {
        id: 'sync-ev-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
        timestamp: now.toISOString(),
        date: dateStr,
        time: timeStr,
        directionLabel,
        opLabel,
        entityLabel,
        ...item
      };

      const existing = syncAuditService.getAuditLogs();
      const updated = [newEntry, ...existing].slice(0, MAX_LOG_COUNT);
      localStorage.setItem(STORAGE_KEY_AUDIT, JSON.stringify(updated));
      notifyLocalAuditChange();

      // Local audit history; server acknowledgements are authoritative.
    } catch {}
  },

  // Get all recorded connection issues
  // Preserve diagnostics until an explicit, separately authorized cleanup.
  // A zero pending counter is not evidence that previous failures vanished.
  getConnectionIssues: (): SyncConnectionIssue[] => {
    try {
      const data = localStorage.getItem(STORAGE_KEY_ISSUES);
      if (!data) return [];
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  // Record a connection issue or sync failure
  logIssue: (issue: {
    endpoint: string;
    errorType: 'network_offline' | 'connection_refused' | 'server_error' | 'timeout' | 'other';
    message: string;
    statusCode?: number;
    recoveryNote?: string;
  }) => {
    try {
      const now = new Date();
      const timeStr = now.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const dateStr = now.toLocaleDateString('ar-SA');

      const errorTypeLabel =
        issue.errorType === 'network_offline'
          ? 'انقطاع الإنترنت / غير متصل'
          : issue.errorType === 'connection_refused'
          ? 'تعذر الوصول للمنفذ / السيرفر مغلق'
          : issue.errorType === 'server_error'
          ? 'استجابة خطأ من السيرفر'
          : issue.errorType === 'timeout'
          ? 'مهلة الانتظار انتهت (بطء الاستجابة)'
          : 'خطأ اتصال عام';

      const recoveryNote = issue.recoveryNote || 'تم حفظ الحركة محلياً بنجاح في الذاكرة وسيتم إرسالها تلقائياً عند توفر السيرفر.';

      const newIssue: SyncConnectionIssue = {
        id: 'issue-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
        timestamp: now.toISOString(),
        date: dateStr,
        time: timeStr,
        errorTypeLabel,
        recoveryNote,
        ...issue
      };

      const existing = syncAuditService.getConnectionIssues();
      const updated = [newIssue, ...existing].slice(0, MAX_LOG_COUNT);
      localStorage.setItem(STORAGE_KEY_ISSUES, JSON.stringify(updated));
      notifyLocalAuditChange();

      // Connection issues are stored locally until confirmed by the server.
    } catch {}
  },

  // Alias for logIssue (backwards compatibility)
  logConnectionIssue: (issue: {
    endpoint: string;
    errorType?: 'network_offline' | 'connection_refused' | 'server_error' | 'timeout' | 'other';
    errorMessage?: string;
    message?: string;
    statusCode?: number;
    recoveryNote?: string;
    contextInfo?: string;
  }) => {
    syncAuditService.logIssue({
      endpoint: issue.endpoint,
      errorType: issue.errorType || 'server_error',
      message: issue.errorMessage || issue.message || 'خطأ في الربط والمزامنة',
      statusCode: issue.statusCode,
      recoveryNote: issue.recoveryNote || (issue.contextInfo ? `سياق: ${issue.contextInfo}` : undefined)
    });
  },

  // Clear audit log
  clearAuditLogs: () => {
    try {
      localStorage.removeItem(STORAGE_KEY_AUDIT);
      notifyLocalAuditChange();
    } catch {}
  },

  // Clear connection issues
  clearConnectionIssues: () => {
    try {
      localStorage.removeItem(STORAGE_KEY_ISSUES);
      notifyLocalAuditChange();
    } catch {}
  },

  // Legacy call sites have no authenticated command receipt. This method
  // cannot attest a server commit from a mutable document ID alone.
  markDocumentAsSynced: (_documentId: string) => {
    // Intentional no-op: document ID alone is not an authoritative ACK.
    // SyncAuditStatementView independently reads a matching durable receipt.
  },

  // Mark all pending logs as success when full sync confirms 0 pending items
  resolveAllPendingLogs: () => {
    // Intentional no-op: an empty outbox is not a receipt of every prior write.
  }
};
