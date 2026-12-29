import React,{useEffect,useState} from 'react';
import {Database,ShieldCheck,LoaderCircle,AlertCircle,LogIn,RefreshCw,WifiOff,Check} from 'lucide-react';
import type {AccountStartupPhase} from '../sync-next/boot';

const phases:Record<AccountStartupPhase,{title:string;detail:string;step:number}>={
 'local-cache':{title:'فتح البيانات المحلية',detail:'قراءة قاعدة هذا الحساب والتحقق من سلامة طابور العمليات.',step:0},
 'permissions':{title:'التحقق من صلاحيات الحساب',detail:'مطابقة الحساب والصلاحيات المحفوظة على هذا الجهاز.',step:1},
 'initial-download':{title:'تهيئة الحساب على هذا الجهاز',detail:'هذا الحساب يحتاج إلى تحميل بياناته المعتمدة أول مرة، أو تجديد نطاق صلاحياته. يلزم الاتصال بالسيرفر لهذه الخطوة فقط.',step:1},
 'projection':{title:'تجهيز مساحة العمل',detail:'عرض البيانات المحلية المعتمدة. المزامنة تتم بعد فتح البرنامج.',step:2}
};
export function accountStartupErrorCode(error:unknown):string{
 const message=String(error instanceof Error?error.message:error);
 const codes=message.match(/\b(?:DESKTOP_SQLITE_[A-Z_]+|DESKTOP_INVALID_WORKSPACE|OFFLINE_[A-Z_]+|ACCOUNT_[A-Z_]+|INVALID_ACCOUNT_[A-Z_]+|SESSION_[A-Z_]+|BACKGROUND_[A-Z_]+|LOCAL_SYNC_[A-Z_]+|LOCAL_STORAGE_[A-Z_]+|EXISTING_LOCAL_DATA_REQUIRES_RECONCILIATION|POSTGRES_[A-Z_]+|INDEXEDDB_[A-Z_]+|WORKSPACE_MISMATCH)\b/g);
 return codes?.at(-1)||'ACCOUNT_STARTUP_RETRY';
}
const messages:Record<string,string>={
 DESKTOP_SQLITE_PENDING_OUTBOX_RECONCILIATION_REQUIRED:'توجد عمليات محلية تحتاج إلى مطابقة آمنة بين نسختي التخزين. بقيت العمليات محفوظة ولم يتم حذفها.',
 ACCOUNT_CACHE_REQUIRES_REVIEW:'بيانات هذا الحساب تحتاج إلى مراجعة آمنة قبل فتحها. لم يتم تغيير القيود أو الطابور.',
 LOCAL_SYNC_HTTP_TIMEOUT:'تعذر الاتصال بالسيرفر لإكمال تهيئة هذا الحساب. الحسابات المفعّلة محليًا لا تحتاج هذا الاتصال.',
 ACCOUNT_BOOTSTRAP_SNAPSHOT_CHANGED:'تغيّرت بعض البيانات أثناء التهيئة. أعد المحاولة؛ لم تُعتمد نسخة ناقصة.',
 ACCOUNT_BOOTSTRAP_SCOPE_CHANGED:'تغيّرت صلاحيات الحساب أثناء التهيئة. أعد تسجيل الدخول دون حذف البيانات.',
 ACCOUNT_BOOTSTRAP_INVALID_PAGE:'لم تجتز دفعة البيانات فحص المطابقة. لم تُعتمد نسخة ناقصة.',
 ACCOUNT_BOOTSTRAP_RECORD_TOO_LARGE:'يوجد سجل كبير يتطلب معالجة نقل خاصة. لم تُحذف السجلات أو العمليات المعلقة.',
 INDEXEDDB_OPEN_BLOCKED:'هناك نافذة أخرى تستخدم قاعدة البيانات. أغلق النافذة الأخرى ثم أعد المحاولة.',
 ACCOUNT_LOCAL_SNAPSHOT_NOT_READY:'لم تكتمل قراءة النسخة المحلية المعتمدة. أعد المحاولة دون حذف التخزين.'
};
export function AccountStartupScreen({phase,error,download,onRetry,onLogout}:{phase:AccountStartupPhase;error:string|null;download?:{received:number;total:number}|null;onRetry:()=>void;onLogout:()=>void}){
 const [slow,setSlow]=useState(false);
 useEffect(()=>{setSlow(false);const timer=setTimeout(()=>setSlow(true),12000);return()=>clearTimeout(timer);},[phase,error]);
 const info=phases[phase];
 return <main dir="rtl" className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100 px-4 py-10 text-slate-800">
  <section role={error?'alert':'status'} aria-live="polite" className="w-full max-w-md rounded-3xl border border-white bg-white/95 p-7 shadow-xl shadow-slate-300/30">
   <div className={'mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl '+(error?'bg-amber-100 text-amber-700':'bg-indigo-50 text-indigo-700')}>
    {error?<AlertCircle size={29}/>:<LoaderCircle size={29} className="animate-spin"/>}
   </div>
   <h1 className="text-center text-lg font-bold">{error?'تعذّر فتح الحساب بأمان':info.title}</h1>
   <p className="mt-2 text-center text-sm leading-6 text-slate-600">{error?(messages[error]||'تعذّرت قراءة بيانات الحساب أو التحقق منها. أعد المحاولة؛ بياناتك وعملياتك المعلقة محفوظة.'):info.detail}</p>
   <div className="my-6 space-y-3">
    {['قاعدة الحساب المحلية','صلاحيات المستخدم','تجهيز الواجهة'].map((label,i)=><div key={label} className="flex items-center gap-3 text-sm">
     <span className={'flex h-8 w-8 items-center justify-center rounded-full '+(i<info.step?'bg-emerald-50 text-emerald-700':i===info.step?'bg-indigo-50 text-indigo-700':'bg-slate-100 text-slate-400')}>
      {i<info.step?<Check size={17}/>:i===0?<Database size={16}/>:i===1?<ShieldCheck size={17}/>:<LogIn size={16}/>}
     </span><span className={i===info.step?'font-semibold':''}>{label}</span>
    </div>)}
   </div>
   {phase==='initial-download'&&download&&download.total>0&&<div className="space-y-2 mb-4">
    <div className="flex justify-between text-xs text-slate-600"><span>السجلات المطابقة</span><span dir="ltr">{download.received.toLocaleString()} / {download.total.toLocaleString()}</span></div>
    <div role="progressbar" aria-label="تحميل السجلات المعتمدة" aria-valuemin={0} aria-valuemax={download.total} aria-valuenow={download.received} className="h-2 overflow-hidden rounded-full bg-slate-100">
     <div className="h-full rounded-full bg-indigo-600 transition-all" style={{width:Math.round(download.received/download.total*100)+'%'}}/>
    </div>
   </div>}
   {error?<p dir="ltr" className="select-all break-all rounded-lg bg-amber-50 px-3 py-2 text-center text-xs text-amber-800">{error}</p>:slow&&<p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">تستغرق قراءة البيانات وقتًا أطول من المعتاد. لا يتم انتظار المزامنة لفتح حساب جاهز محليًا.</p>}
   <div className="mt-5 flex flex-col gap-2">
    {error&&<button type="button" onClick={onRetry} className="flex items-center justify-center gap-2 rounded-lg bg-indigo-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-800"><RefreshCw size={16}/> إعادة المحاولة</button>}
    <button type="button" onClick={onLogout} className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">العودة لتسجيل الدخول</button>
   </div>
   <p className="mt-5 flex items-center justify-center gap-2 text-center text-xs text-slate-500"><WifiOff size={14}/> الحسابات المفعّلة محليًا تعمل دون اتصال بالسيرفر</p>
  </section>
 </main>;
}
