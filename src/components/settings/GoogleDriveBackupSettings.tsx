import React, { useCallback, useEffect, useState } from 'react';
import { useAccounting } from '../../context/AccountingContext';
import { authHeaders, getCurrentSessionToken, publicSyncApiUrl, secureLoginEnabled } from '../../services/secureAuth';
import {
  AlertTriangle, CheckCircle2, Database, Download, HardDrive,
  RefreshCw, ShieldCheck
} from 'lucide-react';

interface DriveStatus {
  configured: boolean;
  backup?: {
    ok?: boolean;
    remoteVerified?: boolean;
    lastCompletedAt?: number;
    error?: string | null;
  };
}
type Feedback = { text: string; type: 'success' | 'error' | 'info' };
interface WebDriveOwnerStatus {
  backend: 'encrypted-rclone' | 'google-oauth';
  ownerOAuthReady: boolean;
  remoteAccessible: boolean;
  activeAccountEmail: string | null;
  savedAccountEmail?: string | null;
  previousAccountEmails?: string[];
  originalAttachmentVerifiedAt: number | null;
  backupRemoteVerified: boolean;
}
type OwnerDriveState={available:boolean;status:string;running:boolean};
type OwnerBridge={
 driveReconnectCapability?:()=>Promise<OwnerDriveState>;
 startDriveReconnect?:(token:string,email:string)=>Promise<{started:boolean;reason:string}>;
};
const ownerBridge=()=> (globalThis as unknown as {electronAPI?:OwnerBridge}).electronAPI;

const displayDate = (value?: number) =>
  value && Number.isFinite(value) && !Number.isNaN(new Date(value).getTime())
    ? new Date(value).toLocaleString('ar-EG')
    : 'لم يبلّغ الخادم عن وقت مكتمل';

/**
 * Live server backup controls only. Browser OAuth tokens, pretend schedule switches,
 * legacy Drive deletion and direct restore must never be presented as working controls.
 */
export const GoogleDriveBackupSettings: React.FC = () => {
  const { currentUser, exportDataJSON } = useAccounting();
  const isAdmin = currentUser?.roleId === 'role-admin' || currentUser?.roleName === 'مدير النظام';
  const [serverStatus, setServerStatus] = useState<DriveStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [requestingBackup, setRequestingBackup] = useState(false);
  const [exportingJson, setExportingJson] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [notice, setNotice] = useState<Feedback | null>(null);
  useEffect(()=>{
    if(!isAdmin)return;
    const url=new URL(window.location.href);
    const result=url.searchParams.get('driveConsent');
    if(result==='ok')setNotice({type:'info',
      text:'اكتمل تفويض Google بعد التحقق من الحساب والمرفق التجريبي. عند اختيار حساب جديد أُنشئت مساحة مشفّرة مستقلة؛ لا تصبح المرفقات والنسخ القديمة متاحة من الحساب الجديد. تحقّق من الرفع الدوري للنسخ الاحتياطية بصورة مستقلة.'});
    else if(result==='failed')setNotice({type:'error',
      text:'لم يكتمل تفويض Google أو فشل التحقق من الحساب والمرفق الأصلي. لم تُستبدل إعدادات التخزين الحالية.'});
    if(result==='ok'||result==='failed'){
      url.searchParams.delete('driveConsent');
      window.history.replaceState(window.history.state,'',url.pathname+url.search+url.hash);
    }
  },[isAdmin]);
  const [webOwner, setWebOwner] = useState<WebDriveOwnerStatus | null>(null);
  const [ownerEmail,setOwnerEmail]=useState('');
  const [startingWebOwner, setStartingWebOwner] = useState(false);
  const [confirmNewStorage, setConfirmNewStorage] = useState(false);
  const linkedEmail=(webOwner?.savedAccountEmail||webOwner?.activeAccountEmail||'').trim().toLowerCase();
  const changingDriveAccount=!!linkedEmail&&!!ownerEmail.trim()&&
    ownerEmail.trim().toLowerCase()!==linkedEmail;
  const refreshWebOwner = useCallback(async () => {
    if (!secureLoginEnabled()) return;
    try {
      const base=publicSyncApiUrl();
      const response=await fetch(base+'/api/v1/drive/owner/status',{
        headers:authHeaders(base),cache:'no-store'
      });
      if(!response.ok)throw new Error('DRIVE_OWNER_STATUS_UNAVAILABLE');
      const status=await response.json() as WebDriveOwnerStatus;
      setWebOwner(status);
      setOwnerEmail(old=>old||status.activeAccountEmail||'');
    }catch{setWebOwner(null);}
  },[]);
  useEffect(()=>{
    if(!isAdmin)return;
    void refreshWebOwner();
    const timer=window.setInterval(()=>{void refreshWebOwner();},60_000);
    return ()=>window.clearInterval(timer);
  },[isAdmin,refreshWebOwner]);
  const startWebOwnerConsent=async()=>{
    if(!isAdmin||startingWebOwner||!webOwner?.ownerOAuthReady||
       webOwner.backend!=='encrypted-rclone')return;
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail.trim())||ownerEmail.length>254){
      setNotice({type:'error',text:'أدخل بريد Google صحيحاً قبل بدء التفويض.'});
      return;
    }
    if(changingDriveAccount&&!confirmNewStorage){
      setNotice({type:'error',text:'أكد أنك تفهم أن الحساب الجديد لن يعرض مرفقات الحساب السابق أو نسخه الاحتياطية.'});
      return;
    }
    setStartingWebOwner(true);
    setNotice(null);
    try{
      const base=publicSyncApiUrl();
      const response=await fetch(base+'/api/v1/drive/owner/start',{
        method:'POST',headers:{...authHeaders(base),'Content-Type':'application/json'},
        body:JSON.stringify({email:ownerEmail.trim().toLowerCase(),
          confirmNewStorage:changingDriveAccount&&confirmNewStorage}),cache:'no-store'
      });
      const data=await response.json();
      if(!response.ok||typeof data.authorizationUrl!=='string')
        throw new Error(String(data?.code||'GOOGLE_OWNER_START_FAILED'));
      const url=new URL(data.authorizationUrl);
      if(url.protocol!=='https:'||url.hostname!=='accounts.google.com')
        throw new Error('GOOGLE_OWNER_URL_INVALID');
      window.location.assign(url.href);
    }catch(error){
      const setup=String(error).includes('DRIVE_WEB_RECONNECT_NOT_CONFIGURED');
      setNotice({type:'error',text:setup?
        'تفويض Google عبر المتصفح غير مُهيأ على الخدمة؛ لا يمكن تفعيل ربط غير مكتمل.' :
        'تعذر بدء موافقة Google لهذا البريد. تحقق من الاتصال وصلاحية المدير وإعداد OAuth.'});
    }finally{setStartingWebOwner(false);}
  };
  const [ownerDrive,setOwnerDrive]=useState<OwnerDriveState|null>(null);
  const [launchingOwner,setLaunchingOwner]=useState(false);
  const refreshOwner=useCallback(async()=>{
   if(!ownerBridge()?.driveReconnectCapability)return;
   try{setOwnerDrive(await ownerBridge().driveReconnectCapability!());}
   catch{setOwnerDrive(null);}
  },[]);
  useEffect(()=>{
   if(!isAdmin)return;
   void refreshOwner();
   const timer=window.setInterval(()=>{void refreshOwner();},15000);
   return ()=>window.clearInterval(timer);
  },[isAdmin,refreshOwner]);
  const startOwnerConsent=async()=>{
   if(!isAdmin||launchingOwner||!ownerDrive?.available)return;
   setLaunchingOwner(true);setNotice(null);
   try{
    const token=getCurrentSessionToken();
    if(!token||!ownerBridge()?.startDriveReconnect)throw Error('NO_ADMIN_SESSION');
    const email=ownerEmail.trim().toLowerCase();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)
      throw Error('INVALID_GOOGLE_EMAIL');
    const result=await ownerBridge().startDriveReconnect!(token,email);
    setNotice(result.started?{
     type:'info',text:'فُتحت موافقة Google على جهاز الخادم للبريد '+email+'. لن يُعتمد إلا بعد تطابق الحساب واختبار النسخ القديمة والملف الأصلي؛ النسخ المجدولة تحتاج تحققاً منفصلاً.'
    }:{
     type:'info',text:result.reason==='ALREADY_RUNNING'?'نافذة التفويض مفتوحة بالفعل.':'أُلغيت العملية.'
    });
    await refreshOwner();
   }catch{
    setNotice({type:'error',text:'تعذر بدء التفويض. افتح تطبيق Windows على جهاز الخادم بحساب مدير النظام.'});
   }finally{setLaunchingOwner(false);}
  };

  const refreshStatus = useCallback(async (silent = false) => {
    if (!secureLoginEnabled()) {
      setStatusError('هذه المعلومات متاحة عند الاتصال بالخادم وتسجيل الدخول.');
      setServerStatus(null);
      return;
    }
    if (!silent) setLoading(true);
    try {
      const base = publicSyncApiUrl();
      const response = await fetch(base + '/api/v1/drive/status', {
        headers: authHeaders(base), cache: 'no-store'
      });
      if (!response.ok) throw new Error('HTTP_' + response.status);
      setServerStatus(await response.json() as DriveStatus);
      setStatusError('');
    } catch {
      setServerStatus(null);
      setStatusError('تعذر التحقق من حالة النسخ على الخادم. حاول تحديث الحالة بعد التأكد من الاتصال.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    void refreshStatus();
    const interval = window.setInterval(() => { void refreshStatus(true); }, 60_000);
    return () => window.clearInterval(interval);
  }, [isAdmin, refreshStatus]);

  const startServerBackup = async () => {
    if (!isAdmin || requestingBackup) return;
    setRequestingBackup(true);
    setNotice(null);
    try {
      if (!secureLoginEnabled()) throw new Error('LOGIN_REQUIRED');
      const base = publicSyncApiUrl();
      const response = await fetch(base + '/api/v1/backups/run', {
        method: 'POST', headers: authHeaders(base), cache: 'no-store'
      });
      const result = await response.json().catch(() => ({}));
      if (response.status !== 202 || result.accepted !== true)
        throw new Error('HTTP_' + response.status);
      setNotice({
        text: 'قبل الخادم طلب إنشاء نسخة PostgreSQL. اكتمال النسخ والرفع إلى Drive يحتاج تحققاً مستقلاً من الحالة.',
        type: 'info'
      });
      await refreshStatus(true);
    } catch {
      setNotice({ text: 'تعذر قبول طلب النسخ. تأكد من اتصال الخادم وصلاحية مدير النظام.', type: 'error' });
    } finally {
      setRequestingBackup(false);
    }
  };

  const exportLocalJson = async () => {
    if (!isAdmin || exportingJson) return;
    setExportingJson(true);
    setNotice(null);
    try {
      const result = await exportDataJSON();
      // exportDataJSON reports unsuccessful downloads via success=false, not always by throwing.
      if (!result.success) throw new Error('LOCAL_EXPORT_FAILED');
      setNotice({
        text: 'تم إعداد تنزيل بيانات هذا الجهاز (' + result.totalRecords + ' سجلاً). ليست نسخة PostgreSQL موثقة أو دليلاً على نجاح المزامنة.',
        type: 'success'
      });
    } catch {
      setNotice({ text: 'تعذر تنزيل ملف JSON المحلي. لم يتم تأكيد إنشاء نسخة.', type: 'error' });
    } finally {
      setExportingJson(false);
    }
  };

  if (!isAdmin) return (
    <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      إدارة النسخ الاحتياطية والربط السحابي مخصصة لمدير النظام.
    </div>
  );

  const lastBackup = serverStatus?.backup;
  return (
    <div dir="rtl" className="space-y-2 text-sm">
      <section className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-bold text-slate-900">
            <Database className="h-5 w-5 text-indigo-700" /> حالة النسخ على الخادم
          </h3>
          <button type="button" disabled={loading} onClick={() => void refreshStatus()}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'}/> تحديث الحالة
          </button>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <div className="rounded-md bg-slate-50 p-2">
            <div className="text-slate-500">حالة اتصال Drive بالخادم</div>
            <strong className={serverStatus?.configured ? 'text-emerald-700' : 'text-amber-800'}>
              {serverStatus ? (serverStatus.configured ? 'مهيأ على الخادم' : 'غير مهيأ') : 'لم يتم التحقق'}
            </strong>
          </div>
          <div className="rounded-md bg-slate-50 p-2">
            <div className="text-slate-500">آخر تشغيل مسجّل للنسخ</div>
            <strong className="text-slate-800">{displayDate(lastBackup?.lastCompletedAt)}</strong>
          </div>
          <div className="rounded-md bg-slate-50 p-2">
            <div className="text-slate-500">الرفع إلى Google Drive</div>
            <strong className={lastBackup?.remoteVerified ? 'text-emerald-700' : 'text-amber-800'}>
              {lastBackup?.remoteVerified ? 'تم التحقق من آخر رفع' : 'لم يتأكد آخر رفع'}
            </strong>
          </div>
        </div>
        {statusError && <p role="alert" className="mt-2 text-rose-700">{statusError}</p>}
        {lastBackup?.error && <p role="alert" className="mt-2 text-rose-700">
          أبلغ الخادم عن خطأ في عملية نسخ سابقة؛ راجع سجل الخادم قبل اعتبار النسخة مكتملة.
        </p>}
        <p className="mt-2 text-xs text-slate-600">
          النسخ المركزي مصدره PostgreSQL. اتصال Drive لا يثبت نجاح رفع آخر نسخة، وتصدير JSON المحلي لا يحل محل النسخة المركزية.
        </p>
      </section>

      <section className="rounded-lg border border-indigo-200 bg-white p-3" aria-label="حساب Google Drive للمرفقات والنسخ الاحتياطية">
        <h3 className="mb-2 flex items-center gap-2 font-bold text-slate-900">
          <ShieldCheck className="h-5 w-5 text-indigo-700"/> حساب Google Drive للمرفقات والنسخ الاحتياطية
        </h3>
        <p className="mb-2 text-xs text-slate-600">
          أدخل أي بريد لحساب Google تريد اعتماده، ثم وافق عبر صفحة Google الرسمية.
          في أول ربط أو عند تغيير البريد تُنشأ مساحة مشفّرة جديدة ومجلدات المرفقات والنسخ بعد موافقة Google. أما إعادة تفويض البريد نفسه فتحافظ على التشفير السابق وتختبر رفع مرفق أصلي واسترجاعه.
        </p>
        <label htmlFor="lobnan-drive-owner-email" className="mb-1 block font-semibold text-slate-800">
          البريد الإلكتروني لحساب التخزين
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input id="lobnan-drive-owner-email" type="email" dir="ltr" autoComplete="email"
            value={ownerEmail} onChange={event=>{setOwnerEmail(event.target.value);setConfirmNewStorage(false);}}
            placeholder="name@gmail.com" maxLength={254}
            className="min-w-0 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          <button type="button" onClick={()=>void(
            webOwner?.ownerOAuthReady&&webOwner.backend==='encrypted-rclone'
              ?startWebOwnerConsent():startOwnerConsent()
          )}
            disabled={startingWebOwner||launchingOwner||
              (changingDriveAccount&&(!webOwner?.ownerOAuthReady||!confirmNewStorage))||
              (!(webOwner?.ownerOAuthReady&&webOwner.backend==='encrypted-rclone')&&
                (ownerDrive?.running||!ownerDrive?.available))}
            className="rounded-md bg-indigo-700 px-3 py-2 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
            {startingWebOwner||launchingOwner?'جارٍ بدء التفويض...':'ربط الحساب والتحقق الفعلي'}
          </button>
        </div>
        <div className="mt-2 space-y-1 text-xs">
          <p>الحساب الذي تحققت منه Google:
            <strong dir="ltr" className="mx-1">{webOwner?.remoteAccessible&&webOwner.activeAccountEmail
              ?webOwner.activeAccountEmail:'لم يُتحقق من حساب حالي'}</strong>
          </p>
          <p>المرفقات الأصلية:
            <strong className="mx-1">{webOwner?.originalAttachmentVerifiedAt&&webOwner.remoteAccessible
              ?'سبق نجاح اختبار رفع الأصل واسترجاعه في الجلسة':'لم يثبت اختبار جديد في الجلسة'}</strong>
          </p>
          <p>النسخ الاحتياطية المجدولة:
            <strong className="mx-1">{webOwner?.backupRemoteVerified
              ?'تأكد آخر رفع مسجل':'آخر رفع غير مؤكد؛ يحتاج تحققاً مستقلاً'}</strong>
          </p>
          {!webOwner?.ownerOAuthReady&&!ownerDrive?.available&&
            <p role="alert" className="text-amber-800">
              ربط Google Drive من أي جهاز غير متاح حالياً حتى يُكمل ناشر البرنامج إعداد تفويض Google المركزي.
              لا يحتاج مدير النظام إلى إنشاء تطبيق Google Cloud أو استخدام جهاز خادم محدد.
            </p>}
          {changingDriveAccount&&(
            <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-950">
              <strong>تنبيه: تغيير حساب Google Drive</strong>
              <p>الحساب المعتمد سابقاً: <span dir="ltr">{linkedEmail}</span></p>
              <p>عند الموافقة سيُنشئ البرنامج مساحة مشفّرة جديدة للحساب المحدد دون نقل الملفات.
                ستبقى المرفقات والنسخ الاحتياطية القديمة في حسابها السابق، ولن تتمكن من فتحها من الاتصال الجديد.</p>
              <label className="flex items-start gap-2 font-semibold">
                <input type="checkbox" checked={confirmNewStorage}
                  onChange={e=>setConfirmNewStorage(e.target.checked)} />
                أفهم أنني أبدأ مساحة Google Drive جديدة، وأن الملفات والنسخ القديمة لن تنتقل إليها.
              </label>
            </div>
          )}
          {!!webOwner?.previousAccountEmails?.length&&(
            <p>الحسابات السابقة المحفوظة في سجل الارتباط:
              <strong className="mx-1" dir="ltr">{webOwner.previousAccountEmails.join('، ')}</strong>
            </p>
          )}
        </div>
      </section>

      <section className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3">
        <button type="button" onClick={() => void startServerBackup()}
          disabled={requestingBackup || !secureLoginEnabled()}
          className="inline-flex items-center gap-1.5 rounded-md bg-indigo-700 px-3 py-2 font-bold text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-50">
          <HardDrive className={requestingBackup ? 'h-4 w-4 animate-pulse' : 'h-4 w-4'}/>
          {requestingBackup ? 'جارٍ إرسال الطلب...' : 'إنشاء نسخة PostgreSQL الآن'}
        </button>
        <button type="button" onClick={() => void exportLocalJson()} disabled={exportingJson}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-2 font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
          <Download className={exportingJson ? 'h-4 w-4 animate-pulse' : 'h-4 w-4'}/>
          {exportingJson ? 'جارٍ إعداد الملف...' : 'تنزيل بيانات الجهاز (JSON)'}
        </button>
          {ownerDrive?.available && ownerDrive.status==='CONNECTED_AND_ORIGINAL_ATTACHMENT_BYTES_VERIFIED_BACKUP_PENDING' && (
          <span className="text-xs font-semibold text-emerald-800">تأكد رفع مرفق تجريبي أصلي واسترجاعه؛ يجب التحقق من النسخ الاحتياطي التالية.</span>
        )}
        {ownerDrive?.available && ownerDrive.status.startsWith('ERROR_') && (
          <span role="alert" className="text-xs font-semibold text-rose-800">لم يكتمل تفويض Google Drive؛ راجع نافذة التفويض على الخادم.</span>
        )}
        {webOwner?.backend==='encrypted-rclone' && !webOwner.ownerOAuthReady && (
          <span className="text-xs text-amber-800">التفويض من الويب يحتاج إعداد OAuth للويب على الخادم؛ يمكن استخدام زر Windows على جهاز الخادم.</span>
        )}
        <span className="text-xs text-slate-500">نسخة JSON المحلية ليست بديلاً عن PostgreSQL. الملفات الأصلية تُحفظ منفصلة عن الصور المصغرة.</span>
      </section>

      {notice && (
        <div role={notice.type === 'error' ? 'alert' : 'status'}
          className={'flex items-center gap-2 rounded-md border p-2 font-semibold ' +
            (notice.type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : notice.type === 'error' ? 'border-rose-200 bg-rose-50 text-rose-800'
                : 'border-blue-200 bg-blue-50 text-blue-800')}>
          {notice.type === 'success' ? <CheckCircle2 className="h-4 w-4 shrink-0"/> :
            notice.type === 'error' ? <AlertTriangle className="h-4 w-4 shrink-0"/> :
            <ShieldCheck className="h-4 w-4 shrink-0"/>}
          <span>{notice.text}</span>
        </div>
      )}
    </div>
  );
};
