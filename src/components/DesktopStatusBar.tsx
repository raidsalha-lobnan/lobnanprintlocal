import React, { useState, useEffect } from 'react';
import { useAccounting } from '../context/AccountingContext';
import {secureLoginEnabled} from '../services/secureAuth';
import {checkSyncHealth,type SyncHealthStatus} from '../services/syncHealthCheck';
import { 
  Building2, 
  User, 
  Database, 
  Wifi, 
  WifiOff, 
  Wallet, 
  Sparkles, 
  Clock, 
  Calendar, 
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Cloud,
  HardDrive
} from 'lucide-react';

export const DesktopStatusBar: React.FC = () => {
  const {
    settings,
    currentUser,
    branches,
    activeBranchId,
    setActiveBranchId,
    users,
    currentUserId,
    setCurrentUserId,
    hasPermission,
    stats,
    isOnline,
    isLocalOnlyMode,
    lastSyncTime,
    isServerSyncing,
    pendingSyncCount,
    syncCoordinatorState,
    setActiveTab
  } = useAccounting();

  const [currentTime, setCurrentTime] = useState<string>('');
  const [capsLockActive, setCapsLockActive] = useState<boolean>(false);
  const [serverHealth,setServerHealth]=useState<SyncHealthStatus|'checking'>('checking');
  const [lastServerCheckAt,setLastServerCheckAt]=useState<number|null>(null);

  // Only a fresh, successful SQL probe may claim the server database is
  // reachable. navigator.onLine merely reports connectivity, not SQL health.
  useEffect(()=>{
    let active=true;
    let busy=false;
    const refresh=async()=>{
      if(busy||!active)return;
      if(isLocalOnlyMode){setServerHealth('checking');setLastServerCheckAt(null);return;}
      busy=true;
      try{
        const status=await checkSyncHealth();
        if(active){setServerHealth(status);setLastServerCheckAt(Date.now());}
      }catch{
        if(active){setServerHealth('unreachable');setLastServerCheckAt(Date.now());}
      }finally{busy=false;}
    };
    setServerHealth('checking');
    setLastServerCheckAt(null);
    void refresh();
    const timer=window.setInterval(()=>{void refresh();},15000);
    const onFocus=()=>{void refresh();};
    window.addEventListener('online',onFocus);
    window.addEventListener('focus',onFocus);
    return()=>{active=false;window.clearInterval(timer);window.removeEventListener('online',onFocus);window.removeEventListener('focus',onFocus);};
  },[isLocalOnlyMode]);

  const waiting=Math.max(0,syncCoordinatorState.pending,pendingSyncCount);
  const conflicts=Math.max(0,syncCoordinatorState.conflict);
  const archived=Math.max(0,syncCoordinatorState.archived||0);
  const lastConfirmed=syncCoordinatorState.lastSuccessAt;
  const confirmedAt=lastConfirmed?new Date(lastConfirmed).toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit'}):null;
  const healthFresh=lastServerCheckAt!==null && Date.now()-lastServerCheckAt<45000;
  const effectiveHealth=healthFresh?serverHealth:'checking';
  const healthLabel:Record<SyncHealthStatus|'checking',string>={
    checking:'فحص اتصال قاعدة السيرفر…',
    healthy:'PostgreSQL: متصلة فعليًا',
    database_unreachable:'PostgreSQL: لا تستجيب',
    unverified:'PostgreSQL: غير متحقق منها',
    unreachable:'خادم المزامنة: غير متاح',
    wrong_workspace:'خادم غير مطابق',
    gateway_response:'بوابة الربط: غير متحققة'
  };
  const healthExplanation:Record<SyncHealthStatus|'checking',string>={
    checking:'لا توجد نتيجة فحص PostgreSQL حديثة. لا يُفترض الاتصال اعتمادًا على الإنترنت فقط.',
    healthy:'فحص حقيقي للخادم وSELECT 1 من PostgreSQL نجح. لا يعني ذلك اعتماد جميع العمليات.',
    database_unreachable:'تعمل واجهة الخادم ولكن استعلام PostgreSQL لم ينجح.',
    unverified:'استجاب الخادم دون دليل على نجاح فحص PostgreSQL؛ قد يكون الخادم بإصدار قديم.',
    unreachable:'لم يستجب خادم المزامنة. تستمر العمليات المحفوظة محليًا في انتظار الاتصال.',
    wrong_workspace:'خادم الاتصال يشير إلى مساحة عمل مختلفة؛ لا ترسل إليه بيانات.',
    gateway_response:'استجابت بوابة HTTP بصفحة غير صالحة بدل حالة خادم المزامنة.'
  };

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const timeStr = now.toLocaleTimeString('ar-SA', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true
      });
      setCurrentTime(timeStr);
    };

    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  // Monitor Caps Lock status
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (typeof e.getModifierState === 'function') {
        setCapsLockActive(e.getModifierState('CapsLock'));
      }
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('keyup', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('keyup', handleKey);
    };
  }, []);

  const isSessionAdmin = Boolean(
    localStorage.getItem('alnoor_press_accounting_v1_session_admin') === 'true' ||
    localStorage.getItem('alnoor_press_accounting_v1_logged_in_user_id') === 'usr-1' ||
    false
  );

  const isAdmin = Boolean(
    currentUser?.roleId === 'role-admin' ||
    currentUser?.id === 'usr-1' ||
    currentUser?.id === 'user-1789170883526' ||
    currentUser?.email === 'admin@example.invalid' ||
    currentUser?.email === 'press@example.invalid' ||
    currentUser?.username?.toLowerCase().includes('lobnan') ||
    currentUser?.username?.toLowerCase().includes('raid') ||
    currentUser?.roleName === 'مدير النظام' ||
    isSessionAdmin
  );
  const todayDate = new Date().toLocaleDateString('ar-SA', {
    weekday: 'short',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric'
  });

  return (
    <footer 
      className="print:hidden h-7 min-h-[28px] max-h-[28px] bg-[#f0f2f5] text-slate-700 text-[11px] font-sans border-t border-slate-400 select-none flex items-center justify-between px-1 w-full shrink-0 z-40 overflow-hidden shadow-xs sticky bottom-0"
      dir="rtl"
    >
      {/* Left Panels (Right in RTL) */}
      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5 min-w-0">
        {/* Panel 1: System Ready State */}
        <div 
          className="flex items-center gap-1.5 px-2 py-0.5 bg-white border border-slate-300 rounded-xs shadow-inner shrink-0"
          title="حالة النظام: جاهز للعمل واستقبال الأوامر"
        >
          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
          <span className="font-bold text-slate-800 text-[11px]">جاهز</span>
        </div>

          {/* Active Branch Selector - متاح للتنقل بين الفروع */}
          <div className="flex items-center gap-1 bg-white border border-[#7f9db9] rounded-xs px-1.5 py-0.5 text-xs shadow-inner shrink-0">
            <Building2 className="w-3 h-3 text-blue-700 shrink-0" />
            <span className="text-[10px] text-slate-500">الفرع:</span>
            <select
              value={activeBranchId}
              onChange={(e) => setActiveBranchId(e.target.value)}
              className="bg-transparent text-slate-900 text-[11px] font-bold focus:outline-hidden cursor-pointer max-w-[115px] truncate"
              title="الفرع النشط الحالي"
            >
              {branches.map(b => (
                <option key={b.id} value={b.id} className="bg-white text-slate-900 font-sans">
                  {b.name} ({b.branchCode})
                </option>
              ))}
            </select>
          </div>

          {/* PostgreSQL logins are never impersonated by a UI dropdown. The
              legacy user switcher is retained only outside secure-login mode. */}
          {!secureLoginEnabled() && isAdmin ? (
            <div className="flex items-center gap-1 bg-white border border-[#7f9db9] rounded-xs px-1.5 py-0.5 text-xs shadow-inner shrink-0">
              <User className="w-3 h-3 text-emerald-600 shrink-0" />
              <span className="text-[10px] text-slate-500 hidden xl:inline">المستخدم:</span>
              <select
                value={currentUserId}
                onChange={(e) => {
                  const targetUid = e.target.value;
                  setCurrentUserId(targetUid);
                  try {
                    localStorage.setItem('alnoor_press_accounting_v1_current_user_id', targetUid);
                  } catch {}
                }}
                className="bg-transparent text-slate-900 text-[11px] font-bold focus:outline-hidden cursor-pointer max-w-[140px] truncate"
                title="المستخدم الحالي والصلاحيات (صلاحية مدير النظام للتنقل بين المستخدمين)"
              >
                {users.map(u => (
                  <option key={u.id} value={u.id} className="bg-white text-slate-900 font-sans">
                    {u.fullName || u.username} ({u.roleName || 'مستخدم'})
                  </option>
                ))}
              </select>
              {currentUserId !== 'usr-1' && isSessionAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setCurrentUserId('usr-1');
                    try {
                      localStorage.setItem('alnoor_press_accounting_v1_current_user_id', 'usr-1');
                    } catch {}
                  }}
                  className="px-1.5 py-0.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xs text-[10px] font-bold shadow-2xs cursor-pointer ml-1"
                  title="العودة لشاشة وصلاحيات مدير النظام"
                >
                  عودة للمدير ↺
                </button>
              )}
            </div>
          ) : (
        <div 
          onClick={() => setActiveTab('users_permissions')}
          className="flex items-center gap-1 px-2 py-0.5 bg-white border border-slate-300 rounded-xs shadow-inner cursor-pointer hover:bg-blue-50 transition shrink-0"
          title="المستخدم الحالي - انقر لإدارة الصلاحيات"
        >
          <User className="w-3 h-3 text-slate-600 shrink-0" />
          <span className="text-slate-500 text-[10px]">المستخدم:</span>
          <span className="font-bold text-slate-800 text-[11px] max-w-[130px] truncate">
            {currentUser?.fullName || 'المدير العام'}
          </span>
          <span className="text-[10px] text-blue-600 bg-blue-50 px-1 rounded-xs border border-blue-200">
            {currentUser?.roleName || 'مدير'}
          </span>
        </div>

          )}

        {/* Live SQL health, pending outbox and confirmed sync are independent. */}
        <button type="button"
          onClick={() => setActiveTab('settings_database')}
          className="flex items-center gap-1 px-2 py-0.5 bg-white border border-slate-300 rounded-xs shadow-inner cursor-pointer hover:bg-emerald-50 transition shrink-0"
          title={isLocalOnlyMode?'الوضع المحلي مفعل؛ لا تُرسل العمليات إلى الخادم.':
            (isOnline?'الشبكة متاحة. ':'الجهاز دون اتصال إنترنت. ')+healthExplanation[effectiveHealth]+
            (lastConfirmed?' آخر مزامنة معتمدة: '+new Date(lastConfirmed).toLocaleString('ar-EG'):' لم تُسجل مزامنة معتمدة في هذه الجلسة.')+
            (syncCoordinatorState.lastError?' خطأ مزامنة: '+syncCoordinatorState.lastError:'')+
            ' معلقة: '+waiting+'، تعارضات: '+conflicts+'، مؤرشفة: '+archived}
          aria-label="حالة اتصال PostgreSQL ومزامنة العمليات؛ افتح إعدادات الاتصال">
          {isLocalOnlyMode ? (
            <div className="flex items-center gap-1 text-amber-800 font-bold">
              <HardDrive className="w-3 h-3 shrink-0"/>
              <span>وضع محلي دون مزامنة</span>
            </div>
          ) : (
            <div className={'flex items-center gap-1 font-bold '+
              (effectiveHealth==='healthy'?'text-emerald-700':
               effectiveHealth==='checking'?'text-slate-600':'text-amber-800')}>
              {effectiveHealth==='healthy'?<Database className="w-3 h-3 shrink-0"/>:
                <AlertTriangle className="w-3 h-3 shrink-0"/>}
              <span>{healthLabel[effectiveHealth]}</span>
            </div>
          )}
          {syncCoordinatorState.running||isServerSyncing?(
            <span className="text-blue-700 font-bold">جارٍ التزامن</span>
          ):null}
          {syncCoordinatorState.lastError&&!syncCoordinatorState.running&&<span className="rounded bg-rose-100 px-1 text-rose-800 font-bold" title={syncCoordinatorState.lastError}>خطأ مزامنة</span>}
          {waiting>0&&<span className="rounded bg-amber-100 px-1 text-amber-900 font-bold">معلقة: {waiting}</span>}
          {conflicts>0&&<span className="rounded bg-rose-100 px-1 text-rose-800 font-bold">تعارضات: {conflicts}</span>}
          {archived>0&&<span className="rounded bg-orange-100 px-1 text-orange-900 font-bold">للمراجعة: {archived}</span>}
          {confirmedAt&&<span className="hidden xl:inline text-slate-600" title="وقت آخر مزامنة مؤكدة، لا يمثل صحة الاتصال الحالي">آخر تأكيد: {confirmedAt}</span>}
        </button>

        {/* Panel 5: Google Drive Automated Backup Status */}
        <div 
          onClick={() => setActiveTab('settings_backup')}
          className="flex items-center gap-1 px-2 py-0.5 bg-white border border-slate-300 rounded-xs shadow-inner cursor-pointer hover:bg-blue-50 transition shrink-0"
          title="النسخ الاحتياطي التلقائي إلى Google Drive (كل ساعة مع حفظ آخر 7 أيام) - انقر للإدارة"
        >
          <Cloud className="w-3 h-3 text-blue-600 shrink-0" />
          <span className="text-slate-500 text-[10px]">نسخ Drive:</span>
          <span className="font-bold text-[11px] text-blue-700">
            كل ساعة (7 أيام)
          </span>
        </div>

        {hasPermission('view_accounting') && <>
        {/* Panel 5: Cash Balance */}
        <div 
          onClick={() => setActiveTab('treasuries')}
          className="flex items-center gap-1 px-2 py-0.5 bg-white border border-slate-300 rounded-xs shadow-inner cursor-pointer hover:bg-emerald-50 transition shrink-0"
          title="رصيد الخزينة النقدية - انقر لعرض حركة الصناديق"
        >
          <Wallet className="w-3 h-3 text-emerald-600 shrink-0" />
          <span className="text-slate-500 text-[10px]">الصندوق:</span>
          <span className="font-bold font-mono text-emerald-700 text-[11px]">
            {(stats?.cashBalance ?? 0).toLocaleString('ar-SA')}
          </span>
          <span className="text-[9px] text-slate-400">{settings.currency}</span>
        </div>

        {/* Panel 6: Bank Balance */}
        <div 
          onClick={() => setActiveTab('treasuries')}
          className="hidden lg:flex items-center gap-1 px-2 py-0.5 bg-white border border-slate-300 rounded-xs shadow-inner cursor-pointer hover:bg-blue-50 transition shrink-0"
          title="رصيد الحساب البنكي - انقر لعرض حركة الصناديق"
        >
          <Sparkles className="w-3 h-3 text-blue-600 shrink-0" />
          <span className="text-slate-500 text-[10px]">البنك:</span>
          <span className="font-bold font-mono text-blue-700 text-[11px]">
            {(stats?.bankBalance ?? 0).toLocaleString('ar-SA')}
          </span>
          <span className="text-[9px] text-slate-400">{settings.currency}</span>
        </div>
        </>}

          {/* Low Stock Alert - ONLY for users with inventory permission */}
          {hasPermission('view_inventory') && stats.lowStockCount > 0 && (
            <button
              onClick={() => setActiveTab('inventory')}
              className="shrink-0 flex items-center gap-1 px-1.5 py-0.5 rounded-xs bg-rose-100 border border-rose-400 text-rose-900 font-bold text-[10px] hover:bg-rose-200 transition cursor-pointer"
              title="أصناف وصلت لحد الأمان بالمخزون"
            >
              <AlertTriangle className="w-3 h-3 text-rose-700" />
              <span>نواقص: {stats.lowStockCount}</span>
            </button>
          )}
      </div>

      {/* Right Panels (Left in RTL): Date, Time, Locks */}
      <div className="flex items-center gap-1 shrink-0 py-0.5 mr-2">
        {/* Date Panel */}
        <div 
          className="hidden sm:flex items-center gap-1 px-2 py-0.5 bg-white border border-slate-300 rounded-xs shadow-inner shrink-0"
          title="تاريخ اليوم"
        >
          <Calendar className="w-3 h-3 text-slate-500 shrink-0" />
          <span className="font-medium text-slate-700 text-[11px]">{todayDate}</span>
        </div>

        {/* Live Clock Panel */}
        <div 
          className="flex items-center gap-1 px-2 py-0.5 bg-white border border-slate-300 rounded-xs shadow-inner shrink-0 min-w-[76px] justify-center"
          title="الوقت الحالي"
        >
          <Clock className="w-3 h-3 text-slate-500 shrink-0" />
          <span className="font-mono font-bold text-slate-800 text-[11px]">{currentTime}</span>
        </div>

        {/* Keyboard Indicators (Classic Desktop Windows Lock Keys) */}
        <div className="hidden xl:flex items-center gap-0.5 px-1 py-0.5 bg-white border border-slate-300 rounded-xs shadow-inner text-[9.5px] font-mono font-bold shrink-0">
          <span className={`px-1 rounded-xs ${capsLockActive ? 'bg-amber-400 text-slate-900 font-extrabold' : 'text-slate-400'}`}>
            CAPS
          </span>
          <span className="text-slate-300">|</span>
          <span className="px-1 text-emerald-600 font-extrabold" title="لوحة الأرقام نشطة">
            NUM
          </span>
          <span className="text-slate-300">|</span>
          <span className="px-1 text-blue-600 font-bold" title="إدخال عادي">
            INS
          </span>
        </div>
      </div>
    </footer>
  );
};
