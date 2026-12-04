import React, { useCallback, useEffect, useState } from 'react';
import { useAccounting } from '../../context/AccountingContext';
import { authHeaders, publicSyncApiUrl, secureLoginEnabled } from '../../services/secureAuth';
import {
  AlertTriangle, CheckCircle2, Cloud, Database, Download, HardDrive,
  Mail, RefreshCw, ShieldCheck
} from 'lucide-react';

interface DriveStatus {
  configured: boolean;
  backend?: string;
  backup?: {
    ok?: boolean;
    remoteVerified?: boolean;
    lastCompletedAt?: number;
    error?: string | null;
  };
}
interface OAuthStatus {
  connected: boolean;
  email: string | null;
  oauthReady: boolean;
  mailReady: boolean;
}
type Feedback = { text: string; type: 'success' | 'error' | 'info' };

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
  const [oauthStatus, setOauthStatus] = useState<OAuthStatus | null>(null);
  const [driveEmail, setDriveEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [requestingBackup, setRequestingBackup] = useState(false);
  const [exportingJson, setExportingJson] = useState(false);
  const [sendingConsent, setSendingConsent] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [notice, setNotice] = useState<Feedback | null>(null);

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
      // OAuth setup is a separate admin-only endpoint; a failure there
      // must not suppress the already verified server backup status.
      try {
        const oauthResponse = await fetch(base + '/api/v1/drive/oauth/status', {
          headers: authHeaders(base), cache: 'no-store'
        });
        if (oauthResponse.ok) {
          const state = await oauthResponse.json() as OAuthStatus;
          setOauthStatus(state);
          if (state.email) setDriveEmail(prev => prev || state.email || '');
        } else {
          setOauthStatus(null);
        }
      } catch {
        setOauthStatus(null);
      }
    } catch {
      setServerStatus(null);
      setOauthStatus(null);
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

  const sendConsentEmail = async () => {
    if (!isAdmin || sendingConsent || !oauthStatus?.oauthReady || !oauthStatus?.mailReady ||
        !/^\S+@\S+\.\S+$/.test(driveEmail.trim())) return;
    setSendingConsent(true);
    setNotice(null);
    try {
      const base = publicSyncApiUrl();
      const response = await fetch(base + '/api/v1/drive/oauth/send', {
        method: 'POST',
        headers: { ...authHeaders(base), 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: driveEmail.trim() }),
        cache: 'no-store'
      });
      if (response.status !== 202) throw new Error('HTTP_' + response.status);
      setNotice({
        text: 'قبل الخادم إرسال رابط الموافقة إلى البريد المحدد. يكتمل الربط بعد موافقة صاحب الحساب.',
        type: 'info'
      });
      await refreshStatus(true);
    } catch {
      setNotice({ text: 'تعذر إرسال رابط الموافقة. راجع تجهيز OAuth والبريد على الخادم.', type: 'error' });
    } finally {
      setSendingConsent(false);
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
        <span className="text-xs text-slate-500">احتفظ بملف JSON في مكان آمن؛ قد يتضمن بيانات إدارية حساسة.</span>
      </section>

      <details className="rounded-lg border border-slate-200 bg-white">
        <summary className="cursor-pointer select-none p-3 font-bold text-slate-800">
          <span className="inline-flex items-center gap-2">
            <Cloud className="h-4 w-4 text-blue-700"/> إعداد ربط Google Drive
          </span>
        </summary>
        <div className="space-y-2 border-t border-slate-100 p-3">
          <p className="text-xs text-slate-600">
            يتم التفويض من حساب Google عن طريق رابط يرسله الخادم. لا تُدخل كلمة المرور أو مفتاح Google هنا.
          </p>
          <p className="text-slate-700">
            {oauthStatus?.connected ? 'الحساب المفوّض: ' + (oauthStatus.email || 'مرتبط')
              : oauthStatus?.oauthReady && oauthStatus.mailReady
                ? 'الربط جاهز لإرسال طلب الموافقة'
                : 'إعداد OAuth أو خدمة البريد غير مكتمل على الخادم'}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="min-w-[220px] flex-1">
              <span className="mb-1 block font-semibold text-slate-700">بريد حساب Google المراد تفويضه</span>
              <input type="email" value={driveEmail} onChange={e => setDriveEmail(e.target.value)}
                autoComplete="email" placeholder="account@gmail.com"
                className="h-9 w-full rounded-md border border-slate-300 px-2 outline-none focus:border-blue-600"/>
            </label>
            <button type="button" onClick={() => void sendConsentEmail()}
              disabled={sendingConsent || !oauthStatus?.oauthReady || !oauthStatus?.mailReady || !/^\S+@\S+\.\S+$/.test(driveEmail.trim())}
              className="inline-flex items-center gap-1.5 self-end rounded-md bg-blue-700 px-3 py-2 font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">
              <Mail className="h-4 w-4"/> {sendingConsent ? 'جارٍ الطلب...' : 'إرسال رابط الموافقة'}
            </button>
          </div>
          {!oauthStatus?.oauthReady || !oauthStatus?.mailReady ? (
            <p className="text-xs text-amber-800">
              الربط يتطلب تجهيز الخادم من الإدارة أولاً؛ لا نستخدم رموزاً محفوظة على متصفح الموظف.
            </p>
          ) : null}
        </div>
      </details>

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
