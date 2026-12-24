import {DocumentRecoveryCenter} from './DocumentRecoveryCenter';
import {SettlementDateCorrectionPanel,ArchivedSettlementDateRecovery} from './SettlementDateCorrectionPanel';
import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  RefreshCw,
  Trash2,
  CheckCircle2,
  Clock,
  HardDrive,
  X,
  ShieldAlert,
  Eye,
  Search,
  Server,
  Layers
} from 'lucide-react';
import { SyncCommand } from '../sync-next/types';
import {summarizeEntityQueue,SYNC_ENTITY_LABELS} from '../sync-next/entityCoverage';
import type {QueueComparison} from '../sync-next/queueDiagnostics';
import {classifyQueueSafety,isRejectedPrintPatch} from '../sync-next/queueSafety';
import {explainSyncFailure} from '../sync-next/syncFailureGuide';
import {buildSafeQueueDiagnostic} from '../sync-next/syncOutboxDiagnosis';
import {planBlockedCommandQuarantine,hasBlockedOutboxArchiveConsent,BLOCKED_OUTBOX_ARCHIVE_PHRASE} from '../sync-next/blockedQueueQuarantine';
import { assessLocalStorageHealth } from '../sync-next/storageHealth';
import { useAccounting } from '../context/AccountingContext';
import {InvoiceRevisionAuditQuickCheck} from './InvoiceRevisionAuditQuickCheck';
import {InvoiceQuantityConfirmationPanel} from './InvoiceQuantityConfirmationPanel';

interface SyncConflictModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SyncConflictModal: React.FC<SyncConflictModalProps> = ({ isOpen, onClose }) => {
  const { unifiedRepository, isOnline, invoices } = useAccounting();
  const [conflicts, setConflicts] = useState<SyncCommand[]>([]);
  const [pendingCommands, setPendingCommands] = useState<SyncCommand[]>([]);
  const byEntity=summarizeEntityQueue(pendingCommands);
  const [privateBackupSnapshot,setPrivateBackupSnapshot]=useState<SyncCommand[]|null>(null);
  const [archiveConfirmation,setArchiveConfirmation]=useState('');
  const [savedArchives,setSavedArchives]=useState<Array<{archiveId:string;archivedAt:string;reviewedAt:string|null;counts:{quarantined:number}}>>([]);
  const [authoritativeComparison,setAuthoritativeComparison]=useState<QueueComparison[]|null>(null);
  const [selectedCommand, setSelectedCommand] = useState<SyncCommand | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'queue' | 'diagnostic' | 'recovery'>('recovery');
  const [searchQuery, setSearchQuery] = useState('INV-0063');
  const [searchResult, setSearchResult] = useState<any[] | null>(null);
  const [storageHealth, setStorageHealth] = useState<{
    idbAvailable: boolean;
    persistent: boolean | null;
    quotaBytes: number | null;
    usageBytes: number | null;
  } | null>(null);

  const loadData = async () => {
    if (!unifiedRepository) return;
    try {
      const localDb = unifiedRepository.getLocalDb();
      const allPending = await localDb.pending();
      const archived=await localDb.listQuarantinedArchives();
      setSavedArchives(archived);
      setPendingCommands(allPending);
      setConflicts(allPending.filter(c => c.status === 'conflict' || c.status === 'rejected'));
      const health = await assessLocalStorageHealth();
      setStorageHealth(health);
    } catch (err) {
      console.warn('Error loading sync conflict data:', err);
    }
  };

  useEffect(() => {
    if (!isOpen || !unifiedRepository) return;
    void loadData();
    // Reconcile the diagnostics display with the actual IndexedDB state.
    // A conflict resolved by background sync must not stay on-screen indefinitely.
    const unsubscribe=unifiedRepository.subscribe(()=>{void loadData();});
    const refresh=setInterval(()=>{void loadData();},15000);
    return ()=>{unsubscribe();clearInterval(refresh);};
  }, [isOpen, unifiedRepository]);

  const handleVerifiedSync = async () => {
    if(!unifiedRepository)return;
    setIsLoading(true);
    setFeedback(null);
    try {
      const result=await unifiedRepository.getCoordinator().syncNow(240_000);
      setFeedback(result.pending===0 && result.conflict===0
        ? ((result.archived||0)>0
          ? 'مزامنة الطابور النشط مؤكدة؛ لكن هناك '+result.archived+' عملية مؤرشفة لم تُرسل إلى PostgreSQL.'
          : 'اكتملت المزامنة وأكد الخادم حفظ العمليات؛ لا توجد عمليات معلقة أو متعارضة.')
        : 'لا تزال توجد عمليات محلية تحتاج إلى مراجعة قبل تأكيد المزامنة.');
    } catch(err:any) {
      setFeedback('لم تكتمل المزامنة على الخادم: '+(err?.message||'خطأ غير معروف')+
        '. احتفظ بالعمليات المعلقة ولا تقم بحذفها.');
    } finally {await loadData();setIsLoading(false);}
  };

  const inspectAgainstPostgres = async () => {
    if (!unifiedRepository) return;
    setIsLoading(true);
    setFeedback(null);
    try {
      const report=await unifiedRepository.inspectPendingAgainstServer();
      setAuthoritativeComparison(report);
      const identical=report.reduce((n,c)=>n+c.changes.filter(v=>v.status==='identical').length,0);
      const different=report.reduce((n,c)=>n+c.changes.filter(v=>v.status==='different').length,0);
      const absent=report.reduce((n,c)=>n+c.changes.filter(v=>v.status==='absent').length,0);
      setFeedback('مقارنة PostgreSQL للقراءة فقط: '+identical+' سجل مطابق، '+different+' سجل مختلف، '+absent+' سجل غير موجود على الخادم. لم تُحذف أو تُرسل أي عملية.');
    } catch(err:any) {
      setFeedback('تعذر فحص النسخة المعتمدة من PostgreSQL: '+(err?.message||'خطأ غير معروف'));
    } finally {setIsLoading(false);}
  };

  const saveEmergencyQueueCopy = async () => {
    if(!unifiedRepository)return;
    setIsLoading(true);
    try {
      const queue=await unifiedRepository.getLocalDb().pending();
      const data=JSON.stringify({
        kind:'LOBNA_PENDING_OUTBOX_EMERGENCY_BACKUP',savedAt:new Date().toISOString(),
        warning:'PRIVATE ACCOUNTING DATA. Keep locally in a restricted encrypted folder. Never upload to a public site.',
        queue
      },null,2);
      const blob=new Blob([data],{type:'application/json'});
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');
      link.href=url;
      link.download='lobnan-pending-queue-'+new Date().toISOString().slice(0,10)+'.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setPrivateBackupSnapshot(queue);
      setArchiveConfirmation('');
      setTimeout(()=>URL.revokeObjectURL(url),1000);
      setFeedback('تم إعداد تنزيل نسخة إنقاذ خاصة من الطابور. يحتوي الملف بيانات حقيقية؛ لا تشاركه أو ترفعه إلى مستودع عام.');
    } catch(err:any) {
      setFeedback('لم تنجح نسخة الإنقاذ: '+(err?.message||'خطأ غير معروف'));
    } finally {setIsLoading(false);}
  };

  const archiveBlockedWithPrivateBackup = async () => {
    if(!unifiedRepository||!privateBackupSnapshot)return;
    const plan=planBlockedCommandQuarantine(privateBackupSnapshot);
    if(plan.counts.quarantined===0){setFeedback('لا توجد عمليات قديمة متوقفة تحتاج إلى أرشفة.');return;}
    if(!hasBlockedOutboxArchiveConsent(archiveConfirmation,privateBackupSnapshot)){
      setFeedback('اكتب عبارة التأكيد حرفيًا داخل النافذة بعد حفظ نسخة الإنقاذ الخاصة.');
      return;
    }
    setIsLoading(true);setFeedback(null);
    try{
      const archive=await unifiedRepository.getCoordinator().withPausedQueueMaintenance(
        ()=>unifiedRepository.getLocalDb().quarantineBlockedAfterBackup(privateBackupSnapshot));
      setPrivateBackupSnapshot(null);
      setArchiveConfirmation('');
      setFeedback('تم حذف '+archive.counts.quarantined+
        ' عملية قديمة من طابور المزامنة النشط. لن تُرسل من جديد. بقيت نسخة إنقاذ خاصة داخل سجل المراجعة، ولم يتغير شيء مالي في PostgreSQL.');
      await loadData();
    }catch(err:any){
      // A stale backup cannot authorize even a local-only archive. Require a
      // fresh download before any further confirmation.
      if(String(err?.message||err).includes('LOCAL_OUTBOX_CHANGED_SINCE_PRIVATE_BACKUP')){
        setPrivateBackupSnapshot(null);
        setArchiveConfirmation('');
      }
      setFeedback('لم يتم التصفير؛ بقيت البيانات محفوظة: '+String(err?.message||err)+
        '. إن تغير الطابور فأعد تنزيل نسخة إنقاذ جديدة.');
    }finally{setIsLoading(false);}
  };

  const restoreArchivedSettlement = async (archiveId:string,cmd:SyncCommand,date:string) => {
    if(!unifiedRepository)throw Error('مخزن المزامنة المحلي غير متاح.');
    setIsLoading(true);setFeedback(null);
    try{
      await unifiedRepository.getCoordinator().withPausedQueueMaintenance(
        ()=>unifiedRepository.getLocalDb().restoreArchivedSettlementDate(archiveId,cmd,date));
      setFeedback('تمت استعادة الطلب وتصحيح تاريخه محليًا مع الحفاظ على الأرشيف ومعرّف العملية. لن يُعتمد ماليًا إلا بعد تحقق PostgreSQL.');
      unifiedRepository.getCoordinator().requestSync();
      await loadData();
    }finally{setIsLoading(false);}
  };

  const downloadPrivateArchive = async (archiveId:string) => {
    if(!unifiedRepository)return;
    setIsLoading(true);
    try{
      const archive=await unifiedRepository.getLocalDb().exportQuarantinedArchive(archiveId);
      const blob=new Blob([JSON.stringify(archive,null,2)],{type:'application/json'});
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');
      a.href=url;a.download='lobnan-archived-private-queue-'+
        new Date().toISOString().slice(0,10)+'.json';
      document.body.appendChild(a);a.click();a.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),1000);
      setFeedback('تم إعداد تنزيل الأرشيف الخاص. يحتوي على عمليات مالية قديمة؛ احفظه بسرية ولا ترفعه علنًا.');
    }catch(err:any){setFeedback('تعذر تصدير الأرشيف: '+String(err?.message||err));}
    finally{setIsLoading(false);}
  };
  const downloadSafeDiagnostics = async () => {
    if (!unifiedRepository) return;
    setIsLoading(true);
    try {
      // Always reread the current IndexedDB outbox; never export a stale UI count.
      const queue = await unifiedRepository.getLocalDb().pending();
      const diagnostic = buildSafeQueueDiagnostic(queue);
      const data = JSON.stringify(diagnostic,null,2);
      const file = new Blob([data],{type:'application/json'});
      const url = URL.createObjectURL(file);
      const anchor = document.createElement('a');
      anchor.href=url;
      anchor.download='lobnan-safe-sync-diagnostics-'+new Date().toISOString().slice(0,10)+'.json';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),1000);
      setFeedback('تم تصدير أسباب التعارض والرفض وأرقام العمليات فقط؛ دون أسماء العملاء أو مبالغ الفواتير أو كلمات المرور. احتفظ بالملف خاصًا.');
    }catch(error:any){
      setFeedback('تعذر تصدير التقرير: '+String(error?.message||error));
    }finally{setIsLoading(false);}
  };
  const downloadAuthoritativeReviewV2 = async () => {
    if(!unifiedRepository)return;
    setIsLoading(true);setFeedback(null);
    try {
      const diagnosis=await unifiedRepository.inspectDeviceQueueV2ReadOnly();
      const blob=new Blob([JSON.stringify(diagnosis,null,2)],{type:'application/json'});
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');
      a.href=url;
      a.download='lobnan-device-queue-authoritative-review-v2-'+new Date().toISOString().slice(0,10)+'.json';
      document.body.appendChild(a);a.click();a.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),1000);
      setFeedback('اكتملت مقارنة طابور هذا الجهاز مع PostgreSQL للقراءة فقط؛ لم تُعد محاولة أي عملية ولم يُغيّر أي رصيد أو صنف أو فاتورة. التقرير يحتوي أسماء وأكواد الأصناف وأرقام الفواتير فقط، ويُحفظ بشكل خاص.');
    } catch(err:any) {
      setFeedback('تعذرت المقارنة المركزية دون تعديل البيانات: '+String(err?.message||err));
    } finally {setIsLoading(false);}
  };
  const handleSearchDiagnostic = async () => {
    if (!searchQuery.trim() || !unifiedRepository) return;
    setIsLoading(true);
    try {
      const q = searchQuery.trim().toLowerCase();
      const allInvoices = await unifiedRepository.all('invoices');
      const matches = allInvoices.filter(r => {
        if (!r.value) return false;
        const inv = r.value as any;
        const idMatch = String(inv.id || '').toLowerCase().includes(q);
        const numMatch = String(inv.invoiceNumber || '').toLowerCase().includes(q);
        const tempMatch = String(inv.tempInvoiceNumber || '').toLowerCase().includes(q);
        const custMatch = String(inv.customerName || '').toLowerCase().includes(q);
        return idMatch || numMatch || tempMatch || custMatch;
      });
      setSearchResult(matches);
    } catch (err: any) {
      setFeedback(`فشل البحث التشخيصي: ${err?.message || 'خطأ غير معروف'}`);
    } finally {
      setIsLoading(false);
    }
  };

  if (!isOpen) return null;

  const handleRetry = async (commandId: string) => {
    if (!unifiedRepository) return;
    setIsLoading(true);
    setFeedback(null);
    try {
      await unifiedRepository.retryCommand(commandId);
      setFeedback('أُرسلت محاولة مجدولة؛ إذا اختلف إصدار الخادم تبقى العملية معلقة للمراجعة.');
      await loadData();
    } catch (err: any) {
      setFeedback(`فشلت إعادة المحاولة: ${err?.message || 'خطأ غير معروف'}`);
    } finally {
      setIsLoading(false);
    }
  };

  const retryPrint = async (commandId:string) => {
    if(!unifiedRepository||!window.confirm('هل حدّثت خدمة المزامنة وراجعت قيم الطباعة؟ سيُعاد إرسال الطلب الأصلي مع فحص أي تغييرات أحدث.'))return;
    setIsLoading(true);
    try {
      await unifiedRepository.getLocalDb().retryRejectedPrintPatch(commandId);
      unifiedRepository.requestSync();
      setFeedback('أُعيد طلب الطباعة إلى الطابور بانتظار تأكيد الخادم.');
      await loadData();
    } catch(error){setFeedback(String(error));}
    finally {setIsLoading(false);}
  };

  const handleRetryCounterpartySettlement = async (commandId: string) => {
    if (!unifiedRepository || !window.confirm(
      'ستتم إعادة إرسال أمر التصحيح المالي الأصلي بنفس معرّفه ومبالغه، دون إعادة إنشاء الفاتورة أو تغيير رقمها.\n' +
      'تأكد من تحديث السيرفر وإغلاق أي فاتورة قديمة مفتوحة على جهاز آخر. هل تتابع؟'
    )) return;
    setIsLoading(true);
    setFeedback(null);
    try {
      await unifiedRepository.getLocalDb().retryRejectedCounterpartySettlementRevision(commandId);
      unifiedRepository.requestSync();
      setFeedback('أُعيد طلب التصحيح الأصلي إلى طابور المزامنة دون تكرار الفاتورة. الاعتماد النهائي ينتظر تأكيد PostgreSQL.');
      await loadData();
    } catch (error) {
      setFeedback('بقي الأمر محفوظًا ولم يُعد إرساله: ' + String(error));
    } finally { setIsLoading(false); }
  };

  const handleAutoRenumberInvoice = async (commandId: string) => {
    if (!unifiedRepository) return;
    setIsLoading(true);
    setFeedback(null);
    try {
      const newNum = await (unifiedRepository as any).autoResolveInvoiceConflict(commandId);
      setFeedback(`تمت إعادة ترقيم الفاتورة تلقائياً إلى الرقم المعتمد الجديد (${newNum}) وتحديث كافة القيود والمخزون والشاشات بنجاح 🟢`);
      setSelectedCommand(null);
      await loadData();
    } catch (err: any) {
      setFeedback(`فشلت إعادة الترقيم والتحديث: ${err?.message || 'خطأ غير معروف'}`);
    } finally {
      setIsLoading(false);
    }
  };


  const handleDiscard = async (commandId: string) => {
    if (!unifiedRepository) return;
    if (!window.confirm('هل أنت متأكد من استبعاد هذه الحركة المعلقة نهائياً من الطابور؟ لا يمكن التراجع.')) return;
    setIsLoading(true);
    setFeedback(null);
    try {
      await unifiedRepository.discardCommand(commandId);
      setFeedback('تم استبعاد الحركة من طابور التزامن المحلي 🗑️');
      setSelectedCommand(null);
      await loadData();
    } catch (err: any) {
      setFeedback(`فشل الاستبعاد: ${err?.message || 'خطأ غير معروف'}`);
    } finally {
      setIsLoading(false);
    }
  };

  const formatBytes = (bytes: number | null) => {
    if (!bytes || bytes <= 0) return 'غير متاح';
    const mb = bytes / (1024 * 1024);
    if (mb > 1024) return `${(mb / 1024).toFixed(2)} GB`;
    return `${mb.toFixed(1)} MB`;
  };

  const getEntityLabel = (entity: string):string =>
    SYNC_ENTITY_LABELS[entity as keyof typeof SYNC_ENTITY_LABELS]||entity;

  return (
    <div className="fixed inset-0 z-[250] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4" dir="rtl">
      <div className="bg-slate-900 border border-slate-700 w-full max-w-4xl max-h-[90vh] rounded-2xl flex flex-col shadow-2xl overflow-hidden text-slate-100 animate-fade-in">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/60">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                لوحة فحص طابور المزامنة والتشخيص المركزي
                {conflicts.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-xs bg-rose-500/20 text-rose-300 border border-rose-500/40">
                    {conflicts.length} بحاجة لمعالجة
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-400">
                متابعة المزامنة والبحث عن المعرفات الداخلية وتدقيق تطابق البيانات بين الأجهزة
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex bg-slate-800/80 p-1 rounded-xl border border-slate-700">
              <button onClick={()=>setActiveTab('recovery')} className={`px-3 py-1 rounded-lg text-xs font-bold transition ${activeTab==='recovery'?'bg-blue-600 text-white shadow-xs':'text-slate-400 hover:text-white'}`}>
                مركز معالجة المستندات
              </button>
              <button
                onClick={() => setActiveTab('queue')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition ${activeTab === 'queue' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'}`}
              >
                طابور المزامنة
              </button>
              <button
                onClick={() => setActiveTab('diagnostic')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition ${activeTab === 'diagnostic' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-400 hover:text-white'}`}
              >
                الفحص والتحقيق (INV-0063/0064)
              </button>
            </div>

            <button
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {activeTab==='recovery'&&unifiedRepository&&<DocumentRecoveryCenter repository={unifiedRepository}/>}
          {activeTab === 'queue' && (
            <>
              {/* Status Banners */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-800/60 border border-slate-700/60 flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-blue-500/10 text-blue-400">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">طابور الانتظار المحلي</div>
                    <div className="text-sm font-bold text-white">{pendingCommands.filter(c=>c.status==='pending').length} عملية بانتظار الإرسال</div>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-800/60 border border-slate-700/60 flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-amber-500/10 text-amber-400">
                    <AlertTriangle className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">حالات التعارض / الرفض</div>
                    <div className="text-sm font-bold text-amber-300">{conflicts.filter(c=>c.status==='conflict').length} تعارض، {conflicts.filter(c=>c.status==='rejected').length} رفض</div>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-800/60 border border-slate-700/60 flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-400">
                    <HardDrive className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">تخزين المتصفح المحلي</div>
                    <div className="text-sm font-bold text-emerald-300">
                      {storageHealth?.idbAvailable === false ? 'غير متاح' :
                        storageHealth?.usageBytes ? formatBytes(storageHealth.usageBytes) : 'لم يتم القياس'}
                    </div>
                  </div>
                </div>
              </div>

              {storageHealth?.persistent===false&&(
                <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-950/40 p-2 text-xs text-amber-100">
                  لم يؤكد المتصفح منح التخزين الدائم. لا تحذف بيانات الموقع قبل اعتماد جميع العمليات في PostgreSQL أو حفظ نسخة احتياطية آمنة.
                </div>
              )}
              {feedback && (
                <div className="p-3 rounded-xl bg-blue-950/60 border border-blue-500/40 text-xs text-blue-200">
                  {feedback}
                </div>
              )}

              <div className="p-3 rounded-xl border border-slate-700 bg-slate-900/70 text-xs space-y-2">
                <div className="font-bold text-slate-100">حالة مزامنة الكيانات المدعومة — حسب القسم</div>
                {byEntity.length===0 ? (
                  <div className="text-slate-400">لا توجد أوامر في طابور هذا المتصفح. مسودات الإدخال غير المعتمدة لا تُعد مرسلة.</div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {byEntity.map(item=>(
                      <div key={item.entity} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2">
                        <span className="font-semibold text-slate-100">{item.label}</span>
                        <span className="text-slate-300">
                          {item.pending>0&&<span className="text-sky-300 ml-2">{item.pending} انتظار</span>}
                          {item.conflict>0&&<span className="text-amber-300 ml-2">{item.conflict} تعارض</span>}
                          {item.rejected>0&&<span className="text-rose-300 ml-2">{item.rejected} رفض</span>}
                          <span className="text-slate-500">{item.records} سجل</span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="text-[11px] text-slate-400">أوامر هذا الجهاز حسب الكيان؛ قد يضم الأمر المالي الواحد سجلات متعددة ولا يجوز تقسيمه تلقائيًا.</div>
              </div>

              {savedArchives.map(archive => archive.reviewedAt ? (
                <details key={archive.archiveId} className="text-xs text-slate-400">
                  <summary className="cursor-pointer">أرشيف تمت مراجعته · {archive.counts.quarantined} عملية</summary>
                  <button onClick={()=>downloadPrivateArchive(archive.archiveId)}>تنزيل الأرشيف</button>
                  {unifiedRepository&&<ArchivedSettlementDateRecovery archiveId={archive.archiveId} db={unifiedRepository.getLocalDb()} busy={isLoading}
                    onRestore={(cmd,date)=>restoreArchivedSettlement(archive.archiveId,cmd,date)}/>}
                </details>
              ) : (
                <div key={archive.archiveId} className="p-3 rounded-lg border border-amber-800 bg-amber-950/30 text-xs text-amber-100 space-y-2">
                  <div className="font-bold">{archive.counts.quarantined} عملية مؤرشفة للمراجعة · {new Date(archive.archivedAt).toLocaleDateString('ar-EG')}</div>
                  <div>إغلاق التنبيه يسجّل مراجعتك على هذا الجهاز. تبقى العمليات محفوظة في الأرشيف.</div>
                  <button type="button" disabled={isLoading} onClick={()=>downloadPrivateArchive(archive.archiveId)}
                    className="px-3 py-1.5 rounded bg-slate-700">تنزيل الأرشيف</button>
                  <button type="button" disabled={isLoading} onClick={async()=>{
                    if (!unifiedRepository) return;
                    setIsLoading(true);
                    try {
                      await unifiedRepository.getLocalDb().markQuarantinedArchiveReviewed(archive.archiveId);
                      await unifiedRepository.getCoordinator().refreshCounts();
                      await loadData();
                      setFeedback('تم إغلاق تنبيه الأرشيف على هذا الجهاز.');
                    } catch (error) { setFeedback(String(error)); }
                    finally { setIsLoading(false); }
                  }} className="mx-2 px-3 py-1.5 rounded bg-emerald-800 font-bold">تمت المراجعة وإغلاق التنبيه</button>
                  {unifiedRepository&&<ArchivedSettlementDateRecovery archiveId={archive.archiveId} db={unifiedRepository.getLocalDb()} busy={isLoading}
                    onRestore={(cmd,date)=>restoreArchivedSettlement(archive.archiveId,cmd,date)}/>}
                </div>
              ))}
              {/* Conflict List */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                    قائمة العمليات التي تتطلب مراجعة
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={inspectAgainstPostgres} disabled={isLoading}
                      className="px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-600 text-xs text-white font-bold disabled:opacity-50">
                      مقارنة الطابور مع PostgreSQL (دون تعديل)
                    </button>
                    <button type="button" onClick={downloadSafeDiagnostics} disabled={isLoading}
                      className="px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-600 text-xs text-white font-bold disabled:opacity-50">
                      تصدير تقرير أسباب التعارض (بدون بيانات مالية)
                    </button>
                    <button type="button" onClick={downloadAuthoritativeReviewV2} disabled={isLoading}
                      className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-600 text-xs text-white font-bold disabled:opacity-50">
                      تقرير المطابقة التفصيلية مع PostgreSQL — قراءة فقط
                    </button>
                    {privateBackupSnapshot && planBlockedCommandQuarantine(privateBackupSnapshot).counts.quarantined>0 && (
                      <div className="w-full rounded-lg border border-amber-600/40 bg-amber-950/30 p-3 space-y-2" role="group" aria-label="تأكيد أرشفة العمليات المرفوضة">
                        <p className="text-xs text-amber-100">
                          تم إعداد نسخة إنقاذ خاصة. ستُنقل {planBlockedCommandQuarantine(privateBackupSnapshot).counts.quarantined} عملية إلى أرشيف المراجعة المحلي دون إعادة إرسالها أو تعديل PostgreSQL.
                          تأكد من وجود ملف النسخة الخاصة في جهازك. إذا أغلقت هذه النافذة فأعد حفظ نسخة إنقاذ جديدة.
                        </p>
                        <label htmlFor="outbox-archive-confirmation" className="block text-xs font-semibold text-amber-200">
                          اكتب «{BLOCKED_OUTBOX_ARCHIVE_PHRASE}» لتأكيد أرشفة العمليات:
                        </label>
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                          <input
                            id="outbox-archive-confirmation"
                            type="text"
                            autoComplete="off"
                            value={archiveConfirmation}
                            onChange={event=>setArchiveConfirmation(event.target.value)}
                            placeholder={BLOCKED_OUTBOX_ARCHIVE_PHRASE}
                            disabled={isLoading}
                            className="flex-1 min-w-0 rounded-md border border-amber-500/50 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500"
                          />
                          <button
                            type="button"
                            onClick={archiveBlockedWithPrivateBackup}
                            disabled={isLoading||!hasBlockedOutboxArchiveConsent(archiveConfirmation,privateBackupSnapshot)}
                            className="px-3 py-2 rounded-lg bg-amber-700 hover:bg-amber-600 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">
                            أرشفة العمليات القديمة وبدء مزامنة نظيفة
                          </button>
                        </div>
                        <p className="text-[11px] text-amber-200/80">هذه الأرشفة لا تعني أن PostgreSQL اعتمد الأمر القديم؛ تُحفظ نسخة المراجعة محليًا.</p>
                      </div>
                    )}
                    {!privateBackupSnapshot && conflicts.length>0 && (
                      <p className="w-full text-xs text-amber-200">
                        لتفعيل زر الأرشفة: اضغط «حفظ نسخة إنقاذ خاصة للطابور» داخل هذه النافذة، ثم اكتب عبارة التأكيد في الحقل الذي سيظهر. لا تحتاج إلى نافذة إدخال من ويندوز.
                      </p>
                    )}
                    <button type="button" onClick={saveEmergencyQueueCopy} disabled={isLoading}
                      className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs text-white font-bold disabled:opacity-50">
                      حفظ نسخة إنقاذ خاصة للطابور
                    </button>
                  </div>
                  {authoritativeComparison && (
                    <div className="w-full text-xs p-3 rounded-lg bg-slate-950 border border-slate-700 space-y-2">
                      {authoritativeComparison.map(cmd=>(
                        <div key={cmd.commandId} className="border-b border-slate-800 pb-2">
                          <div className="font-mono text-slate-300 break-all">العملية {cmd.commandId} — {cmd.changes.length} سجل</div>
                          <div className="text-slate-300">
                            مطابق: {cmd.changes.filter(c=>c.status==='identical').length}؛
                            مختلف: {cmd.changes.filter(c=>c.status==='different').length}؛
                            غير موجود على الخادم: {cmd.changes.filter(c=>c.status==='absent').length}
                          </div>
                          {cmd.changes.filter(c=>c.status==='different').slice(0,10).map(c=>(
                            <div key={c.entity+'-'+c.id} className="text-amber-300 break-all">
                              {c.entity}/{c.id} — محلي {c.expectedVersion}، خادم {c.serverVersion}؛
                              حقول مختلفة: {c.differentFields.join('، ')||'غير محدد'}
                            </div>
                          ))}
                        </div>
                      ))}
                      <div className="text-amber-200">هذا تقرير مقارنة فقط. لن تُزال أي عملية أو تُستبدل بيانات الخادم تلقائيًا.</div>
                    </div>
                  )}
                </div>

                {conflicts.length === 0 ? (
                  <div className="p-8 text-center rounded-xl bg-slate-950/40 border border-slate-800/80">
                    <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto mb-2 opacity-80" />
                    <h4 className="text-sm font-bold text-slate-200">لا توجد أي تعارضات معلقة</h4>
                    <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
                      لا توجد عمليات تعارض مسجلة محليًا. تحقق من حالة المزامنة على PostgreSQL قبل اعتبار كافة البيانات معتمدة.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {conflicts.map(cmd => (
                      <div
                        key={cmd.id}
                        className="p-4 rounded-xl bg-slate-800/80 border border-amber-500/30 hover:border-amber-500/60 transition"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                                {cmd.status === 'conflict' ? 'تعارض نسخة (Version Conflict)' : 'رفض من السيرفر'}
                              </span>
                              <span className="text-xs font-mono text-slate-400">ID: {cmd.id}</span>
                            </div>
                            <div className="text-xs font-bold text-white mt-1">
                              الكيانات المتأثرة:{' '}
                              {cmd.changes.slice(0, 3).map(c => getEntityLabel(c.entity)).join('، ')}
                              {cmd.changes.length > 3 ? ` (+${cmd.changes.length - 3} سجلات)` : ''}
                            </div>
                            {cmd.changes.filter(c=>c.entity==='invoices'||c.entity==='purchases').map(c=>{
                              const base=cmd.baseRecords?.find(r=>r?.entity===c.entity&&r.id===c.id)?.value;
                              const number=String(c.value?.invoiceNumber||base?.invoiceNumber||'غير متاح في الطلب المحلي');
                              return <div key={c.id} className="mt-1 text-xs text-sky-200 break-all">رقم الفاتورة: {number} — معرّف السجل: {c.id} {c.value===null?'(طلب حذف)':''}</div>;
                            })}
                            <div className="mt-2 rounded-lg bg-slate-900/60 border border-slate-700 p-2 text-xs">
                              <div className="font-bold text-amber-200">{explainSyncFailure(cmd.error,cmd.changes[0]?.entity).title}</div>
                              <div className="mt-1 text-slate-200">{explainSyncFailure(cmd.error,cmd.changes[0]?.entity).explanation}</div>
                              <div className="mt-1 text-sky-200">{explainSyncFailure(cmd.error,cmd.changes[0]?.entity).nextStep}</div>
                              <details className="mt-2 text-slate-400">
                                <summary className="cursor-pointer">التفاصيل التقنية</summary>
                                <div className="break-all font-mono mt-1">{cmd.error || 'تعارض نسخة بدون تفاصيل إضافية'}</div>
                              </details>
                            </div>
                            <SettlementDateCorrectionPanel cmd={cmd} busy={isLoading}
                              onCorrect={async date=>{
                                if(!unifiedRepository)return;
                                setIsLoading(true);setFeedback(null);
                                try{
                                  await unifiedRepository.getLocalDb().correctRejectedSettlementDate(cmd,date);
                                  setSelectedCommand(null);
                                  setFeedback('حُفظ تصحيح التاريخ محليًا بنفس معرّف السند والعملية. سيعتمده PostgreSQL فقط بعد التحقق من عدم وجود قيد سابق.');
                                  unifiedRepository.getCoordinator().requestSync();
                                  await loadData();
                                }catch(error){setFeedback('لم يُحفظ التصحيح: '+String(error instanceof Error?error.message:error));}
                                finally{setIsLoading(false);}
                              }}/>
                            {classifyQueueSafety(cmd).advice && (
                              <div role="alert" className="mt-2 max-w-3xl text-[11px] leading-relaxed text-amber-200">
                                {classifyQueueSafety(cmd).advice}
                              </div>
                            )}
                            {/* The rejected invoice is in the durable outbox, not
                                necessarily in InvoicesView. The independent
                                admin-only audit performs GET/READ ONLY and
                                never acknowledges, retries or alters it. */}
                            {cmd.status==='rejected'&&cmd.changes
                              .filter(change=>change.entity==='invoices'&&
                                change.value?.isAccountingPosted===true)
                              .map(change=>
                                <InvoiceRevisionAuditQuickCheck
                                  key={change.id} invoiceId={change.id}/>
                              )}
                            {cmd.invoiceRevision&&cmd.status==='rejected'&&
                              <InvoiceQuantityConfirmationPanel cmd={cmd}
                                onResolved={()=>{
                                  setSelectedCommand(null);
                                  setFeedback('تمت مطابقة الكميات وإغلاق العملية القديمة بعد اعتماد PostgreSQL.');
                                  void loadData();
                                }}/>}

                          </div>

                          <div className="flex items-center gap-2 ml-auto">
                            {classifyQueueSafety(cmd).allowRenumber && (
                              <button
                                onClick={() => handleAutoRenumberInvoice(cmd.id)}
                                disabled={isLoading}
                                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs text-white font-bold transition flex items-center gap-1.5 disabled:opacity-50 shadow-sm"
                                title="إعادة ترقيم الفاتورة المعتمد تلقائياً وتحديث الشاشات المترابطة"
                              >
                                <RefreshCw className="w-3.5 h-3.5" />
                                <span>تعديل رقم الفاتورة تلقائياً وتحديث كافة الشاشات</span>
                              </button>
                            )}

                            <button
                              onClick={() => setSelectedCommand(selectedCommand?.id === cmd.id ? null : cmd)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs text-slate-200 font-medium transition flex items-center gap-1.5"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>معاينة</span>
                            </button>

                            {cmd.invoiceRevision && cmd.status === 'rejected' &&
                              /(NON_CUSTOMER_INVOICE_PAYMENT_REQUIRES_COUNTERPARTY_SETTLEMENT|ATOMIC_POS_GENERAL_LEDGER_ACCOUNT_MISSING_OR_DUPLICATED)/.test(String(cmd.error || '')) && (
                              <button
                                type="button"
                                onClick={() => handleRetryCounterpartySettlement(cmd.id)}
                                disabled={isLoading}
                                className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-600 text-xs text-white font-bold disabled:opacity-50"
                                title="إعادة إرسال أمر التصحيح الأصلي بعد تحديث السيرفر، دون إنشاء فاتورة جديدة"
                              >
                                إعادة إرسال التصحيح المحاسبي الأصلي
                              </button>
                            )}
                            {isRejectedPrintPatch(cmd) && (
                              <button disabled={isLoading} onClick={()=>retryPrint(cmd.id)}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 text-xs text-white font-bold disabled:opacity-50">
                                إعادة إرسال إعدادات الطباعة بعد تحديث الخادم
                              </button>
                            )}
                            {classifyQueueSafety(cmd).allowRetry && (
                              <button
                                onClick={() => handleRetry(cmd.id)}
                                disabled={isLoading}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs text-white font-bold transition flex items-center gap-1.5 disabled:opacity-50"
                              >
                                <RefreshCw className="w-3.5 h-3.5" />
                                <span>إعادة محاولة دون تجاوز التعارض</span>
                              </button>
                            )}
                            {classifyQueueSafety(cmd).allowDiscard && (
                              <button
                                onClick={() => handleDiscard(cmd.id)}
                                disabled={isLoading}
                                className="px-2.5 py-1.5 rounded-lg bg-rose-900/60 hover:bg-rose-800 text-xs text-rose-200 font-medium transition flex items-center gap-1.5 disabled:opacity-50"
                                title="استبعاد حركة غير مالية"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {selectedCommand?.id === cmd.id && (
                          <div className="mt-3 pt-3 border-t border-slate-700/60 space-y-2">
                            <div className="text-[11px] font-bold text-slate-300">تفاصيل التغييرات داخل المعاملة الذرية:</div>
                            <pre className="p-3 rounded-lg bg-slate-950 font-mono text-[10px] text-slate-300 overflow-x-auto max-h-48 border border-slate-800">
                              {JSON.stringify(cmd.changes, null, 2)}
                            </pre>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Pending Outbox Queue List */}
              <div className="space-y-3 mt-6 pt-6 border-t border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-2">
                    <Clock className="w-4 h-4 text-blue-400" />
                    كشف العمليات المعلقة في طابور الانتظار بانتظار الإرسال ({pendingCommands.filter(c => c.status === 'pending').length})
                  </h3>
                  <button
                    onClick={()=>{void handleVerifiedSync();}}
                    disabled={isLoading}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs text-white font-bold transition flex items-center gap-1.5 shadow-sm disabled:opacity-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>مزامنة فورية بالأوامر الأصلية والتحقق من PostgreSQL</span>
                  </button>
                </div>

                {pendingCommands.filter(c => c.status === 'pending').length === 0 ? (
                  <div className="p-6 text-center rounded-xl bg-slate-950/40 border border-slate-800/80">
                    <CheckCircle2 className="w-8 h-8 text-blue-400 mx-auto mb-2 opacity-80" />
                    <h4 className="text-xs font-bold text-slate-200">لا توجد عمليات جاهزة للإرسال</h4>
                    <p className="text-[11px] text-slate-400 mt-1">
                      {conflicts.length > 0
                        ? `يوجد ${conflicts.length} عملية مرفوضة أو متعارضة لم تُحل بعد. فراغ طابور الإرسال لا يعني اكتمال المزامنة.`
                        : 'لا توجد عمليات معلقة أو مرفوضة على هذا الجهاز حاليًا. تحقق أيضًا من الأجهزة الأخرى.'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {pendingCommands.filter(c => c.status === 'pending').map(cmd => (
                      <div
                        key={cmd.id}
                        className="p-3.5 rounded-xl bg-slate-800/60 border border-slate-700/60 hover:border-slate-600 transition"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                                معلق (Pending)
                              </span>
                              <span className="text-xs font-mono text-slate-400">ID: {cmd.id}</span>
                              <span className="text-[10px] text-slate-400 font-mono">
                                ({new Date(cmd.createdAt).toLocaleTimeString('ar-EG')})
                              </span>
                              <span className="text-[10px] text-sky-200">
                                {cmd.attempts>0?'محاولات سابقة: '+cmd.attempts:'لم تُرسل بعد'}
                              </span>
                            </div>
                            <div className="text-xs font-bold text-white mt-1">
                              الكيانات المتأثرة:{' '}
                              {cmd.changes.map(c => `${getEntityLabel(c.entity)} (${c.id})`).join('، ')}
                            </div>
                            {cmd.retryAt>Date.now()&&(
                              <div className="mt-1 text-[11px] text-amber-200">
                                إعادة المحاولة التلقائية بعد: {new Date(cmd.retryAt).toLocaleString('ar-EG')}.
                                زر المزامنة اليدوية يتجاوز الانتظار دون تغيير هوية الفاتورة.
                              </div>
                            )}
                            {cmd.error&&(
                              <div className="mt-1 text-[11px] text-amber-100">
                                آخر سبب مسجل: {explainSyncFailure(cmd.error,cmd.changes[0]?.entity).title}
                                <details className="mt-1 text-slate-400">
                                  <summary className="cursor-pointer">السبب التقني</summary>
                                  <code className="break-all">{cmd.error}</code>
                                </details>
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-2 ml-auto">
                            <button
                              onClick={() => setSelectedCommand(selectedCommand?.id === cmd.id ? null : cmd)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs text-slate-200 font-medium transition flex items-center gap-1.5"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>معاينة</span>
                            </button>

                            <span className="text-[10px] text-amber-200">
                              الحركات غير المرسلة محفوظة محليًا؛ لا تستبعدها قبل المطابقة مع الخادم.
                            </span>
                          </div>
                        </div>

                        {selectedCommand?.id === cmd.id && (
                          <div className="mt-3 pt-3 border-t border-slate-700/60 space-y-2">
                            <div className="text-[11px] font-bold text-slate-300">تفاصيل التغييرات في طابور الانتظار:</div>
                            <pre className="p-3 rounded-lg bg-slate-950 font-mono text-[10px] text-slate-300 overflow-x-auto max-h-48 border border-slate-800">
                              {JSON.stringify(cmd.changes, null, 2)}
                            </pre>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {activeTab === 'diagnostic' && (
            <div className="space-y-6">
              {/* Configuration Parity Spec Card */}
              <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold text-blue-400">
                  <Server className="w-4 h-4 text-blue-400" />
                  <span>معلمات مطابقة الإعدادات السحابية والمساحة المعتمدة (Configuration Parity)</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
                  <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-400 block text-[10px]">Database backend:</span>
                    <span className="text-emerald-300 font-bold">PostgreSQL</span>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-400 block text-[10px]">Synchronization API:</span>
                    <span className="text-emerald-300 font-bold">/api/v1</span>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-400 block text-[10px]">Workspace Namespace:</span>
                    <span className="text-blue-300 font-bold">lobnan_main</span>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                    <span className="text-slate-400 block text-[10px]">Sync Endpoint Path:</span>
                    <span className="text-blue-300 font-bold">/api/v1/events?workspace=lobnan_main</span>
                  </div>
                </div>
              </div>

              {/* Diagnostic Search Tool */}
              <div className="p-4 rounded-xl bg-slate-800/60 border border-slate-700/60 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-bold text-white">
                    <Search className="w-4 h-4 text-amber-400" />
                    <span>البحث والتحقيق التشخيصي بالفواتير بالمعرف الداخلي أو الرقم الرسمي (مثل INV-0063 / INV-0064)</span>
                  </div>
                  <span className="text-[11px] text-slate-400">إجمالي الفواتير بالمستودع الموحد: {invoices.length}</span>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="أدخل رقم الفاتورة أو المعرف الداخلي (UUID)..."
                    className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 font-mono"
                  />
                  <button
                    onClick={handleSearchDiagnostic}
                    disabled={isLoading}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white rounded-xl transition flex items-center gap-2 disabled:opacity-50"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>فحص وتحقيق</span>
                  </button>
                </div>

                {searchResult && (
                  <div className="space-y-3 mt-3">
                    <div className="text-xs text-slate-300 font-bold flex items-center gap-2">
                      <Layers className="w-3.5 h-3.5 text-blue-400" />
                      <span>نتائج البحث ({searchResult.length} فاتورة):</span>
                    </div>

                    {searchResult.length === 0 ? (
                      <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 text-xs text-amber-300 text-center">
                        لم يتم العثور على أي فاتورة تطابق القيمة الموضحة ({searchQuery}).
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {searchResult.map((res: any, idx) => {
                          const val = res.value || {};
                          return (
                            <div key={res.id || idx} className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                                <div className="flex items-center gap-2">
                                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                                    الرقم الرسمي: {val.invoiceNumber || 'مؤقت'}
                                  </span>
                                  {val.tempInvoiceNumber && (
                                    <span className="px-2 py-0.5 rounded-md text-[10px] bg-slate-800 text-slate-400 font-mono">
                                      مؤقت: {val.tempInvoiceNumber}
                                    </span>
                                  )}
                                  <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${res.pending ? 'bg-amber-500/20 text-amber-300' : 'bg-emerald-500/20 text-emerald-300'}`}>
                                    {res.pending ? 'قيد الانتظار أوفلاين' : 'مؤكد سحابياً'}
                                  </span>
                                </div>
                                <span className="text-[11px] font-mono text-slate-400">UUID ID: {res.id}</span>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                                <div><span className="text-slate-400">العميل:</span> <span className="text-white font-bold">{val.customerName || 'نقدي'}</span></div>
                                <div><span className="text-slate-400">المبلغ الإجمالي:</span> <span className="text-emerald-400 font-bold">{val.totalAmount} ₪</span></div>
                                <div><span className="text-slate-400">الإصدار (Version):</span> <span className="text-blue-300 font-mono font-bold">{res.version}</span></div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-3.5 border-t border-slate-800 bg-slate-950/80">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span className={`w-2 h-2 rounded-full ${isOnline ? 'bg-emerald-400' : 'bg-amber-400'}`} />
            <span>حالة الشبكة: {isOnline ? 'متصل بالإنترنت (تزامن تفاضلي نشط)' : 'غير متصل (نسخة محلية بها حركات معلقة)'}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={loadData}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 font-medium transition flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>تحديث القائمة</span>
            </button>
            <button
              onClick={onClose}
              className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs text-white font-bold transition"
            >
              إغلاق
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
