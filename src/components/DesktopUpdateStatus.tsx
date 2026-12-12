import React,{useEffect,useState} from 'react';
import {RefreshCw,DownloadCloud,AlertTriangle} from 'lucide-react';
import {nativeVersionDisplay} from '../utils/nativeVersionDisplay';

type UpdatePhase='idle'|'checking'|'downloading'|'ready'|'current'|'error'|
  'install-error'|'disabled';
type UpdateStatus={
 phase:UpdatePhase;
 version?:string|null;
 currentVersion?:string;
 percent?:number|null;
 installedVersion?:string|null;
 errorDetail?:string|null;
 downloadStage?:'preparing'|'connecting'|'waiting-data'|'transferring'|'verifying'|null;
 downloadMode?:'full'|'differential'|null;
 receivedBytes?:number;
 totalBytes?:number|null;
};
type UpdateApi={
 isElectron?:boolean;
 getDesktopUpdateStatus?:()=>Promise<UpdateStatus>;
 checkDesktopUpdate?:()=>Promise<UpdateStatus>;
 restartForDesktopUpdate?:()=>Promise<boolean>;
 onDesktopUpdateStatus?:(listener:(status:UpdateStatus)=>void)=>()=>void;
};
const api=(globalThis as unknown as {electronAPI?:UpdateApi}).electronAPI;

/**
 * Native-only updater status. Does not force an update, reload a tab, or
 * install while an invoice is open. The verified update is installed
 * automatically before the NEXT desktop session begins.
 */
export const DesktopUpdateStatus:React.FC=()=>{
 const [status,setStatus]=useState<UpdateStatus>({phase:'idle'});
 const [restartPending,setRestartPending]=useState(false);
 useEffect(()=>{
  if(!api?.isElectron)return;
  let mounted=true;
  let unsubscribe:(()=>void)|undefined;
  try{
   unsubscribe=api.onDesktopUpdateStatus?.(value=>{
    if(mounted)setStatus(value);
   });
  }catch{setStatus({phase:'error'});}
  void api.getDesktopUpdateStatus?.()
   .then(value=>{if(mounted)setStatus(value);})
   .catch(()=>{if(mounted)setStatus({phase:'error'});});
  return()=>{mounted=false;unsubscribe?.();};
 },[]);
 if(!api?.isElectron)return null;
 const {phase,version,currentVersion,errorDetail,downloadMode,receivedBytes,totalBytes}=status;
 const view=nativeVersionDisplay({...status,restartPending});
 const transferred=typeof receivedBytes==='number'&&receivedBytes>0
  ?(receivedBytes/1048576).toFixed(2)+' MB':'';
 const title=view.action==='restart'
   ?(phase==='install-error'
      ?'استكمال تثبيت التحديث الرسمي بعد حفظ جميع الأعمال.'
      :'التحديث الجديد جاهز وتم التحقق منه. اضغط لتثبيته وإعادة تشغيل البرنامج بعد حفظ العمل.')
   :phase==='error'
   ?'تعذر فحص التحديثات. اضغط لإعادة المحاولة، أو استخدم مساعدة > تثبيت تطبيق Windows. '+(errorDetail||'')
   :phase==='downloading'
   ?(downloadMode==='differential'?'تنزيل تفاضلي. ':'')+
     (transferred?'تم استقبال '+transferred+
      (totalBytes?' من '+(totalBytes/1048576).toFixed(2)+' MB':'')+'. ':'')+
     view.label
   :phase==='checking'?'يجري التحقق من وجود إصدار أحدث.'
   :phase==='disabled'?'الإصدار المثبت حاليًا؛ فحص التحديثات غير متاح.'
   :'الإصدار المثبت حاليًا: '+(currentVersion||'غير معروف')+'. اضغط لفحص وجود تحديث جديد.';
 return (
  <span className="inline-flex shrink-0 items-center" dir="rtl">
   <button type="button" data-testid="native-version-or-update"
    title={title} aria-label={view.label} disabled={view.disabled||view.action==='none'}
    onClick={async()=>{
     if(view.action==='none')return;
     try{
      if(view.action==='restart'&&api.restartForDesktopUpdate){
       setRestartPending(true);
       try{await api.restartForDesktopUpdate();}finally{setRestartPending(false);}
       return;
      }
      if(view.action==='check'){
       if(phase==='error'){
        window.alert('تعذر فحص تحديث Windows.\\n'+
         'للتحميل اليدوي افتح قائمة «مساعدة» ثم «تثبيت تطبيق Windows».\\n'+
         'الإصدار الحالي: '+(currentVersion||'—')+'\\n'+
         'السبب التقني: '+(errorDetail||'تعذر الاتصال'));
       }
       const next=await api.checkDesktopUpdate?.();
       if(next)setStatus(next);
      }
     }catch(err){
      setStatus(previous=>({...previous,phase:'error',errorDetail:String(err)}));
     }
    }}
    className={'inline-flex h-5 shrink-0 items-center justify-center gap-1 rounded border px-2 text-[10px] font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-300 disabled:cursor-default '+
     (view.visual==='update'?'border-emerald-300 bg-emerald-800 text-white hover:bg-emerald-700':
      view.visual==='error'?'border-amber-300 bg-amber-800 text-white hover:bg-amber-700':
      view.visual==='progress'?'border-sky-300 bg-blue-800 text-white':
      'border-slate-400 bg-slate-800 text-white hover:bg-slate-700')}>
    {(view.visual==='progress'||view.visual==='checking')&&
     <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true"/>}
    {view.visual==='error'&&<AlertTriangle className="h-3 w-3" aria-hidden="true"/>}
    {view.visual==='update'&&<DownloadCloud className="h-3 w-3" aria-hidden="true"/>}
    <span dir={view.visual==='version'||view.visual==='checking'||view.visual==='error'?'ltr':'auto'}>{view.label}</span>
   </button>
  </span>
 );
};
