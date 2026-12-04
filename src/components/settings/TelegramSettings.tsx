import React, { useState } from 'react';
import { useAccounting } from '../../context/AccountingContext';
import { AlertTriangle, Bot, CheckCircle2, Copy, Link2, Save } from 'lucide-react';
import { authHeaders, getCurrentSessionToken, publicSyncApiUrl } from '../../services/secureAuth';

export const TelegramSettings: React.FC = () => {
  const { settings, updateSettings, currentUser, hasPermission } = useAccounting();
  const isAdmin = currentUser?.roleId === 'role-admin' || currentUser?.roleName === 'مدير النظام';
  const canPair = hasPermission('view') && hasPermission('view_pos') && hasPermission('add');
  const [botToken, setBotToken] = useState(settings.telegramConfig?.botToken || '');
  const [enabled, setEnabled] = useState(settings.telegramConfig?.enabled || false);
  const [saved, setSaved] = useState(false);
  const [pairCode, setPairCode] = useState('');
  const [pairStatus, setPairStatus] = useState('');
  const [isPairing, setIsPairing] = useState(false);

  const createTelegramPairing = async () => {
    if (!canPair || isPairing) return;
    setIsPairing(true);
    setPairStatus('');
    setPairCode('');
    try {
      const api = publicSyncApiUrl();
      const response = await fetch(api + '/api/v1/telegram/mini/pair/start', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...authHeaders(api, getCurrentSessionToken())},
        body: '{}',
        cache: 'no-store'
      });
      const data = await response.json();
      if (!response.ok || !data.code) throw new Error('PAIRING_FAILED');
      setPairCode(String(data.code));
      setPairStatus('رمز لمرة واحدة؛ أدخله عند طلب ربط الكاشير داخل البوت.');
    } catch {
      setPairStatus('تعذر إصدار رمز ربط. تحقق من صلاحية المبيعات واتصال الخادم.');
    } finally {
      setIsPairing(false);
    }
  };

  const handleSave = () => {
    if (!isAdmin) return;
    updateSettings({
      telegramConfig: {
        botToken,
        defaultChatId: settings.telegramConfig?.defaultChatId || '',
        enabled
      }
    });
    setSaved(true);
  };

  return (
    <div dir="rtl" className="flex flex-col gap-2 text-xs">
      <section className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Bot className="h-4 w-4 text-indigo-700" /> تكامل Telegram
          </h3>
          <span className={enabled ? 'font-semibold text-emerald-700' : 'font-semibold text-slate-500'}>
            {enabled ? 'مفعّل في الإعدادات' : 'غير مفعّل في الإعدادات'}
          </span>
        </div>
        <p className="mt-1 text-slate-600">
          نجاح الرد على /start أو إصدار رمز ربط لا يثبت سلامة جميع العمليات المحاسبية؛ تحقق من التقارير والمزامنة بشكل مستقل.
        </p>
      </section>

      {canPair && (
        <section className="rounded-lg border border-emerald-200 bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 font-bold text-slate-900">
              <Link2 className="h-4 w-4 text-emerald-700"/> ربط كاشير Telegram بالمستخدم
            </h3>
            <button type="button" onClick={() => void createTelegramPairing()} disabled={isPairing}
              className="rounded-md bg-emerald-700 px-3 py-1.5 font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
              {isPairing ? 'جارٍ إصدار الرمز...' : 'إنشاء رمز ربط'}
            </button>
          </div>
          {pairCode && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="rounded-md border bg-slate-50 px-3 py-1.5 font-bold" dir="ltr">{pairCode}</code>
              <button type="button" onClick={() => void navigator.clipboard.writeText(pairCode)}
                className="flex items-center gap-1 rounded-md border px-2 py-1.5 font-semibold">
                <Copy className="h-4 w-4"/> نسخ
              </button>
            </div>
          )}
          {pairStatus && <p role="status" className="mt-1 text-emerald-900">{pairStatus}</p>}
        </section>
      )}

      {isAdmin && (
        <details className="rounded-lg border border-slate-200 bg-white">
          <summary className="cursor-pointer select-none p-3 font-bold text-slate-800">
            إعدادات البوت الأساسية (مدير النظام)
          </summary>
          <div className="space-y-2 border-t border-slate-200 p-3">
            <label className="block">
              <span className="mb-1 block font-semibold">رمز البوت — خاص بالمسؤول</span>
              <input type="password" value={botToken} onChange={e => {setBotToken(e.target.value);setSaved(false);}}
                autoComplete="new-password" spellCheck={false} dir="ltr"
                className="h-9 w-full rounded-md border border-slate-300 bg-slate-50 px-2 font-mono"
                placeholder="رمز البوت المخصص لهذا الخادم"/>
            </label>
            <label className="flex items-center gap-2 font-semibold text-slate-800">
              <input type="checkbox" checked={enabled} onChange={e => {setEnabled(e.target.checked);setSaved(false);}} />
              تفعيل استقبال الأوامر وإشعارات Telegram
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={handleSave}
                className="flex items-center gap-1.5 rounded-md bg-indigo-700 px-3 py-1.5 font-bold text-white hover:bg-indigo-800">
                <Save className="h-4 w-4" /> حفظ الإعدادات
              </button>
              {saved && (
                <span role="status" className="flex items-center gap-1 font-semibold text-amber-800">
                  <CheckCircle2 className="h-4 w-4"/> طُلب حفظ الإعدادات؛ تأكيد الخادم والمزامنة مستقل
                </span>
              )}
            </div>
          </div>
        </details>
      )}
      <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-amber-900">
        <AlertTriangle className="h-4 w-4 shrink-0"/>
        <span>قد يتلقى المشتركون في البوت إشعارات أو تقارير مالية وفق صلاحيات وإعدادات الخدمة. لا تشارك رمز البوت أو رمز الربط مع غير المخوّلين.</span>
      </div>
    </div>
  );
};
