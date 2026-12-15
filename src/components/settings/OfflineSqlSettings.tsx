import React, { useCallback, useEffect, useState } from 'react';
import { useAccounting } from '../../context/AccountingContext';
import {checkSyncHealth,type SyncHealthStatus} from '../../services/syncHealthCheck';
import {getActiveDataSourceProfile} from '../../data/activeDataSource';
import {inspectServerCandidate} from '../../services/serverLocationPreflight';
import { AlertTriangle, CheckCircle2, Database, History, RefreshCw, Server, ShieldAlert } from 'lucide-react';

type ServerCheck = 'checking' | SyncHealthStatus;
type SyncNotice = {success: boolean; message: string};

/** Read-only server diagnostics and the canonical outbox sync; no legacy SQL configuration. */
export const OfflineSqlSettings: React.FC = () => {
  const {
    syncCoordinatorState, forceSyncNow, openConflictModal, setActiveTab,
    lastLocalSaveTime, isLocalOnlyMode
  } = useAccounting();
  const [serverCheck, setServerCheck] = useState<ServerCheck>('checking');
  const [checking, setChecking] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<SyncNotice | null>(null);
  // Candidate checks are read-only. Never persist a candidate to an active
  // connection profile, session, IndexedDB, or PostgreSQL without a verified
  // same-database migration and clean outboxes on every device.
  const [candidateUrl,setCandidateUrl]=useState('');
  const [candidateChecking,setCandidateChecking]=useState(false);
  const [candidateResult,setCandidateResult]=useState<{ok:boolean;message:string}|null>(null);
  const activeSource=getActiveDataSourceProfile();
  const testCandidate=async()=>{
    if(candidateChecking)return;
    setCandidateChecking(true);
    setCandidateResult(null);
    try{
      const result=await inspectServerCandidate(candidateUrl);
      if(result.status==='healthy'){
        setCandidateResult({ok:true,message:
          'نجح الاتصال مبدئيًا بخادم PostgreSQL ومساحة العمل lobnan_main. لم يتغير السيرفر المعتمد؛ لا يزال إثبات تطابق قاعدة البيانات ومراجعة طوابير الأجهزة مطلوبين قبل النقل.'});
      }else{
        setCandidateResult({ok:false,message:
          'لم ينجح فحص الخادم المقترح: '+result.status+'. لم يتغير أي إعداد.'});
      }
    }catch{
      setCandidateResult({ok:false,message:
        'عنوان غير صالح. أدخل نطاق HTTPS فقط، دون مسار أو كلمة مرور أو معلومات إضافية. لم يتغير أي إعداد.'});
    }finally{setCandidateChecking(false);}
  };

  const checkServer = useCallback(async () => {
    setChecking(true);
    setServerCheck('checking');
    try {
      setServerCheck(await checkSyncHealth());
    } catch {
      setServerCheck('unreachable');
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => { void checkServer(); }, [checkServer]);

  const runSync = async () => {
    if (syncing || syncCoordinatorState.running) return;
    setSyncing(true);
    setNotice(null);
    try {
      const result = await forceSyncNow();
      setNotice({success: result.success, message: result.message});
    } catch {
      setNotice({success: false, message: 'فشل الاتصال؛ العمليات المحلية لم يُتحقق من ترحيلها.'});
    } finally {
      setSyncing(false);
      void checkServer();
    }
  };

  const lastSuccess = syncCoordinatorState.lastSuccessAt
    ? new Date(syncCoordinatorState.lastSuccessAt).toLocaleString('ar-EG')
    : 'لا توجد مزامنة ناجحة مؤكدة';
  const statusLabel: Record<ServerCheck, string> = {
    checking: 'جارٍ التحقق...',
    healthy: 'الخادم وPostgreSQL يستجيبان للفحص الفعلي',
    database_unreachable: 'الخادم يستجيب ولكن PostgreSQL لا يستجيب',
    unverified: 'الخادم يستجيب؛ اتصال PostgreSQL لم يُتحقق منه',
    unreachable: 'تعذر الاتصال بالخادم الآن (لا يلغي نجاح مزامنة سابقة)',
    wrong_workspace: 'الخادم يخص مساحة عمل أخرى',
    gateway_response: 'بوابة الاتصال أعادت صفحة ويب؛ لم يُتحقق من PostgreSQL'
  };
  const statusSuccess = serverCheck === 'healthy';
  return (
    <div dir="rtl" className="flex min-w-0 flex-col gap-2 text-xs">
      <section className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Server className="h-4 w-4 text-indigo-700"/> الاتصال والمزامنة
          </h3>
          <button type="button" onClick={() => void checkServer()} disabled={checking}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw className={checking ? 'h-4 w-4 animate-spin' : 'h-4 w-4'}/> فحص الاتصال
          </button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {statusSuccess ? <CheckCircle2 className="h-4 w-4 text-emerald-700"/> :
            <AlertTriangle className="h-4 w-4 text-amber-700"/>}
          <strong role="status" className={statusSuccess ? 'text-emerald-800' : 'text-amber-900'}>
            {statusLabel[serverCheck]}
          </strong>
          <span className="text-slate-500">PostgreSQL · مساحة العمل lobnan_main · فحص الاتصال الحالي فقط</span>
        </div>
        <p className="mt-1 text-slate-600">
          يعمل البرنامج بتخزين دائم على الجهاز وطابور مزامنة موحد مع PostgreSQL.
          صحة اتصال الإنترنت وحدها لا تؤكد وصول العمليات إلى الخادم.
        </p>
        {isLocalOnlyMode && <p className="mt-1 font-semibold text-amber-800">الجهاز في وضع محلي؛ لن تُعد العمليات مُرحّلة حتى يؤكدها الخادم.</p>}
        {serverCheck === 'gateway_response' && (
          <p role="alert" className="mt-1 font-semibold text-amber-900">استجابت بوابة الربط بصفحة HTML بدلاً من بيانات الخدمة. لا يمكن استنتاج توقف PostgreSQL من هذا الرد. تحقق من إعدادات وسيط الاتصال.</p>
        )}
        {serverCheck === 'wrong_workspace' && (
          <p role="alert" className="mt-1 font-bold text-rose-700">لا تستخدم هذا الاتصال للترحيل؛ مساحة العمل لا تطابق المشروع.</p>
        )}
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-3">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Server className="h-4 w-4 text-indigo-700"/> إدارة موقع السيرفر
        </h3>
        <p className="mt-2 text-slate-700">عنوان API المعتمد حاليًا (لا يتغير عند ضعف الإنترنت):</p>
        <code dir="ltr" className="mt-1 block break-all rounded border border-slate-200 bg-slate-50 px-2 py-2 text-xs">
          {activeSource.url}
        </code>
        <p className="mt-2 text-slate-600">
          لنقل البرنامج إلى جهاز أو استضافة جديدة، الأسهل إبقاء هذا العنوان ثابتًا
          وتغيير توجيهه من بوابة الاستضافة فقط؛ تبقى إعدادات الأجهزة كما هي.
        </p>
        <label htmlFor="candidate-server-location" className="mt-3 block font-bold text-slate-800">
          عنوان السيرفر المقترح (فحص فقط، دون تفعيل)
        </label>
        <div className="mt-1 flex flex-wrap gap-2">
          <input id="candidate-server-location" dir="ltr" type="url" autoComplete="off"
            value={candidateUrl}
            onChange={e=>{setCandidateUrl(e.target.value);setCandidateResult(null);}}
            placeholder="https://api.example.com"
            className="min-w-0 flex-1 rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900"/>
          <button type="button" onClick={()=>void testCandidate()} disabled={candidateChecking||!candidateUrl.trim()}
            className="rounded-md border border-indigo-200 bg-indigo-50 px-3 py-2 font-bold text-indigo-800 disabled:opacity-50">
            {candidateChecking?'جاري الفحص...':'فحص السيرفر المقترح'}
          </button>
        </div>
        {candidateResult && <p role={candidateResult.ok?'status':'alert'}
          className={'mt-2 font-semibold '+(candidateResult.ok?'text-emerald-800':'text-amber-900')}>
          {candidateResult.message}
        </p>}
        <p className="mt-2 text-amber-900">
          لا يحوّل هذا الفحص الاتصال ولا ينقل قاعدة البيانات، ولا يرسل رموز تسجيل الدخول
          إلى العنوان المقترح. اعتماد نقل السيرفر يتطلب التحقق من هوية قاعدة البيانات
          والمزامنة والنسخ الاحتياطي أولًا.
        </p>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="grid gap-2 sm:grid-cols-4">
          {[
            {label: 'عمليات معلقة', count: syncCoordinatorState.pending, highlight: syncCoordinatorState.pending > 0},
            {label: 'تعارضات', count: syncCoordinatorState.conflict, highlight: syncCoordinatorState.conflict > 0},
            {label: 'عمليات مؤرشفة غير مرحّلة', count: syncCoordinatorState.archived || 0, highlight: (syncCoordinatorState.archived || 0) > 0}
          ].map(metric => (
            <div key={metric.label} className="rounded-md bg-slate-50 px-3 py-2">
              <div className="text-slate-600">{metric.label}</div>
              <div className={'text-lg font-bold tabular-nums ' + (metric.highlight ? 'text-amber-800' : 'text-slate-800')}>
                {metric.count}
              </div>
            </div>
          ))}
          <div className="rounded-md bg-slate-50 px-3 py-2">
            <div className="text-slate-600">آخر مزامنة مؤكدة (سجل سابق، لا يثبت الاتصال الآن)</div>
            <div className="mt-1 font-semibold text-slate-800">{lastSuccess}</div>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void runSync()}
            disabled={syncing || syncCoordinatorState.running || serverCheck === 'wrong_workspace'}
            className="inline-flex items-center gap-1.5 rounded-md bg-indigo-700 px-3 py-2 font-bold text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-50">
            <RefreshCw className={syncing || syncCoordinatorState.running ? 'h-4 w-4 animate-spin' : 'h-4 w-4'}/>
            {syncing || syncCoordinatorState.running ? 'جارٍ التحقق من المزامنة...' : 'مزامنة العمليات المعلقة'}
          </button>
          {syncCoordinatorState.conflict > 0 && (
            <button type="button" onClick={openConflictModal} className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-3 py-2 font-bold text-rose-800 hover:bg-rose-50">
              <ShieldAlert className="h-4 w-4"/> مراجعة التعارضات
            </button>
          )}
          <button type="button" onClick={() => setActiveTab('sync_statement')}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-3 py-2 font-semibold text-slate-700 hover:bg-slate-50">
            <History className="h-4 w-4"/> تفاصيل المزامنة
          </button>
        </div>
        {notice && <p role={notice.success ? 'status' : 'alert'} className={'mt-2 font-semibold ' + (notice.success ? 'text-emerald-800' : 'text-rose-800')}>{notice.message}</p>}
        {syncCoordinatorState.lastError && <p role="alert" className="mt-2 text-rose-800">سُجّل فشل مزامنة؛ راجع تفاصيل المزامنة.</p>}
        <p className="mt-2 text-slate-500">آخر حفظ محلي مسجّل: {lastLocalSaveTime || 'غير متاح'}. لا تُحذف العمليات المحلية المعلقة من هذه الشاشة.</p>
      </section>
    </div>
  );
};
