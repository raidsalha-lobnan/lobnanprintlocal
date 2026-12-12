import React,{useEffect,useId,useRef,useState} from 'react';
import {ChevronDown,HelpCircle,Monitor} from 'lucide-react';
import {DesktopDownloadButton} from './DesktopDownloadButton';
import {PWAInstallButton} from './PWAInstallButton';
import {WEB_DISPLAY_SCALES,readWebDisplayScale,setWebDisplayScale} from '../utils/webDisplayScale';

/**
 * Application header utilities, deliberately separate from accounting menus.
 * Keep the PWA install component mounted even when the panel is hidden:
 * Chromium can issue "beforeinstallprompt" before the user opens Help.
 */
type HeaderHelpMenuProps={
 placement?:'title-bar'|'menu-bar';
 expanded?:boolean;
 onToggle?:()=>void;
 onClose?:()=>void;
};

/** Share the desktop menu strip's open state; keep a standalone mobile fallback. */
export const HeaderHelpMenu:React.FC<HeaderHelpMenuProps>=({
 placement='title-bar',expanded,onToggle,onClose
})=>{
 const [localOpen,setLocalOpen]=useState(false);
 const open=expanded??localOpen;
 const closeMenu=()=>{
  onClose?.();
  setLocalOpen(false);
 };
 const [webDisplayScale,setWebDisplayScaleState]=useState(readWebDisplayScale);
 const rootRef=useRef<HTMLDivElement>(null);
 const buttonRef=useRef<HTMLButtonElement>(null);
 const panelId=useId();
 const electronAPI=(globalThis as unknown as {electronAPI?:{
  isElectron?:boolean;
  openDisplaySettings?:()=>Promise<boolean>;
 }}).electronAPI;
 const native=Boolean(electronAPI?.isElectron);

 useEffect(()=>{
  if(!open)return;
  const outside=(event:PointerEvent)=>{
   if(!rootRef.current?.contains(event.target as Node))closeMenu();
  };
  const escape=(event:KeyboardEvent)=>{
   if(event.key==='Escape'){
    closeMenu();
    buttonRef.current?.focus();
   }
  };
  document.addEventListener('pointerdown',outside);
  document.addEventListener('keydown',escape);
  return()=>{
   document.removeEventListener('pointerdown',outside);
   document.removeEventListener('keydown',escape);
  };
 },[open,onClose]);

 const openNativeDisplaySettings=async()=>{
  try{
   if(!electronAPI?.openDisplaySettings)throw Error('DISPLAY_SETTINGS_UNAVAILABLE');
   await electronAPI.openDisplaySettings();
   closeMenu();
  }catch{
   window.alert('تعذر فتح إعدادات العرض. تحقق من تثبيت أحدث إصدار Windows.');
  }
 };

 return (
  <div ref={rootRef} className="relative z-[80] inline-flex shrink-0" dir="rtl" data-testid="header-help-menu">
   <button ref={buttonRef} type="button"
    aria-label="مساعدة"
    aria-expanded={open}
    aria-controls={panelId}
    aria-haspopup="true"
    title="مساعدة — إعدادات العرض وتثبيت البرنامج"
    onClick={()=>onToggle?onToggle():setLocalOpen(current=>!current)}
    className={placement==='menu-bar'
     ? `flex items-center gap-1 px-2 py-1 rounded-xs text-[12px] font-bold transition select-none cursor-pointer border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-300 ${
      open?'bg-[#236090] text-white border-[#5188b2] shadow-2xs':'border-transparent text-slate-100 hover:bg-white/10 hover:border-white/20'
     }`
     : `inline-flex h-5 shrink-0 items-center gap-1 rounded border px-2 text-[10px] font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white ${
      open?'border-sky-300 bg-sky-700 text-white':'border-white/20 bg-white/15 text-white hover:bg-white/30'
     }`}>
    <HelpCircle className={placement==='menu-bar'?'h-3 w-3 shrink-0':'h-3.5 w-3.5 shrink-0'} aria-hidden="true"/>
    <span>مساعدة</span>
    <ChevronDown className={`${placement==='menu-bar'?'h-2.5 w-2.5':'h-3 w-3'} shrink-0 transition-transform ${open?'rotate-180':''}`} aria-hidden="true"/>
   </button>
   {/* Keep children mounted even when closed so install prompt events are not lost. */}
   <div id={panelId} role="region" aria-label="قائمة مساعدة - إعدادات العرض والتثبيت"
     aria-hidden={!open}
     data-testid="header-help-panel"
     className={`${open?'block':'hidden'} absolute left-0 top-full mt-0.5 w-[330px] max-w-[calc(100vw-1rem)] rounded-xs border border-[#7f9db9] bg-white p-2 text-right text-slate-800 shadow-xl`}>
     <div className="mb-1 border-b border-slate-100 px-2 pb-1.5">
      <p className="text-xs font-bold text-[#12395d]">مساعدة</p>
      <p className="text-[10px] leading-5 text-slate-500">إعدادات العرض وخيارات تثبيت البرنامج</p>
     </div>
     <section aria-label="إعدادات العرض" className="px-1 py-1.5">
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
       <Monitor className="h-3.5 w-3.5 text-sky-700" aria-hidden="true"/>
       <span>إعدادات العرض</span>
      </div>
      {native?(
       <button type="button" onClick={()=>{void openNativeDisplaySettings();}}
        title="إعدادات العرض — 100% الجديدة تساوي 80% من الحجم السابق"
        className="flex min-h-9 w-full items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-right text-xs font-semibold text-slate-800 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500">
        <Monitor className="h-4 w-4 shrink-0 text-sky-700" aria-hidden="true"/>
        <span>فتح إعدادات العرض والقياس</span>
       </button>
      ):(
       <label className="flex min-h-9 w-full items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800">
        <span>نسبة عرض البرنامج</span>
        <select aria-label="إعدادات العرض" value={webDisplayScale}
         onChange={event=>{
          const percent=Number(event.target.value);
          if(!WEB_DISPLAY_SCALES.includes(percent))return;
          setWebDisplayScale(percent);
          setWebDisplayScaleState(percent);
         }}
         className="min-w-20 rounded border border-slate-300 bg-white px-1.5 py-1 text-center text-xs font-bold text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500" dir="ltr">
         {WEB_DISPLAY_SCALES.map(percent=><option key={percent} value={percent}>{percent}%</option>)}
        </select>
       </label>
      )}
      <p className="mt-1 px-1 text-[10px] text-slate-500">100% الجديدة تعادل 80% من الحجم السابق.</p>
     </section>
     {!native&&(
      <section aria-label="تثبيت البرنامج" className="mt-1 space-y-1 border-t border-slate-200 px-1 pt-2 pb-1">
       <p className="mb-1.5 text-[11px] font-bold text-slate-700">تثبيت البرنامج</p>
       <DesktopDownloadButton layout="help-menu"/>
       <PWAInstallButton layout="help-menu"/>
       <p className="mt-1 px-1 text-[10px] leading-5 text-slate-500">
        نسخة المتصفح (IndexedDB) منفصلة عن تطبيق Windows (SQLite).
       </p>
      </section>
     )}
   </div>
  </div>
 );
};
