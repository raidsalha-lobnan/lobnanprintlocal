import React, {useRef, useState} from 'react';
import {MobileHomeScreen} from './MobileHomeScreen';
import {useIsMobile} from '../hooks/useIsMobile';
import {useAccounting} from '../context/AccountingContext';
import {Wallet,Landmark,TrendingUp,Printer,Sparkles,SlidersHorizontal,
  LayoutDashboard,ChevronLeft,X,ChevronUp,ChevronDown,GripVertical} from 'lucide-react';
import {HOME_SHORTCUTS,ALL_HOME_SHORTCUT_IDS,DEFAULT_HOME_SHORTCUT_IDS,
  resolveHomeShortcutIds,toggleHomeShortcut,moveHomeShortcut,placeHomeShortcutBefore,
  mayOpenHomeShortcut,type HomeShortcutDefinition,type HomeShortcutId} from '../utils/homeShortcutCatalog';
import {HOME_SHORTCUT_ICONS} from './homeShortcutIcons';
import {openOfficialVoucherOverlay} from '../utils/officialVoucherOverlay';

type ShortcutDefinition=HomeShortcutDefinition&{
 icon:React.ElementType;
 onClick:()=>void;
 badge?:string;
};

export const HomeScreenView:React.FC=()=>{
 const {setActiveTab,settings,updateSettings,stats,invoices,hasPermission}=useAccounting();
 const [isCustomizeModalOpen,setIsCustomizeModalOpen]=useState(false);
 const draggingShortcutId=useRef<HomeShortcutId|null>(null);

 const allShortcuts:ShortcutDefinition[]=HOME_SHORTCUTS.map(shortcut=>({
  ...shortcut,
  icon:HOME_SHORTCUT_ICONS[shortcut.id],
  badge:shortcut.id==='new_print_order'&&stats.pendingPrintJobs>0
    ?String(stats.pendingPrintJobs):undefined,
  onClick:()=>{
   // Vouchers use the same authoritative overlay as the navbar:
   // never navigate away from a draft or create a second posting path.
   if(shortcut.voucher){openOfficialVoucherOverlay(shortcut.voucher);return;}
   if(shortcut.route)setActiveTab(shortcut.route);
  }
 }));
 const enabledShortcutIds=resolveHomeShortcutIds(settings.homeShortcuts);
 const byId=new Map<HomeShortcutId,ShortcutDefinition>(allShortcuts.map(s=>[s.id,s]));
 const displayedShortcuts=enabledShortcutIds.map(id=>byId.get(id))
  .filter((s):s is ShortcutDefinition=>Boolean(s)&&mayOpenHomeShortcut(s!,hasPermission));
 const customizableShortcuts=[
  ...enabledShortcutIds.map(id=>byId.get(id)).filter((s):s is ShortcutDefinition=>Boolean(s)),
  ...allShortcuts.filter(s=>!enabledShortcutIds.includes(s.id))
 ];
 const canCustomize=hasPermission('view_settings');
 const handleToggleShortcut=(id:HomeShortcutId)=>{
  if(!canCustomize)return;
  updateSettings({homeShortcuts:toggleHomeShortcut(enabledShortcutIds,id)});
 };
 const handleSelectAllShortcuts=()=>{
  if(canCustomize)updateSettings({homeShortcuts:[...ALL_HOME_SHORTCUT_IDS]});
 };
 const handleResetShortcuts=()=>{
  if(canCustomize)updateSettings({homeShortcuts:[...DEFAULT_HOME_SHORTCUT_IDS]});
 };
 const handleMoveShortcut=(id:HomeShortcutId,offset:-1|1)=>{
  if(canCustomize)updateSettings({homeShortcuts:moveHomeShortcut(enabledShortcutIds,id,offset)});
 };
 const handleDropShortcut=(target:HomeShortcutId)=>{
  const source=draggingShortcutId.current;
  draggingShortcutId.current=null;
  if(!source||!canCustomize)return;
  updateSettings({homeShortcuts:placeHomeShortcutBefore(enabledShortcutIds,source,target)});
 };

  const todayStr = new Date().toISOString().split('T')[0];
  const calculatedTodaySales = (invoices || [])
    .filter(inv => inv.workflowStatus!=='quotation' && inv?.date && inv.date.startsWith(todayStr))
    .reduce((sum, inv) => sum + (inv.totalAmount || (inv as any).total || 0), 0);

  const todaySales = stats?.todaySales !== undefined ? stats.todaySales : calculatedTodaySales;

  const isMobile = useIsMobile(768);

  if (isMobile) {
    return <MobileHomeScreen />;
  }

  return (
    <div className="ayham-home-responsive w-full h-full min-h-0 min-w-0 px-1 sm:px-2 flex flex-col gap-2.5 overflow-hidden select-none" dir="rtl">
      {/* 1. Top Single-Row Banner with Controls & Financial Metrics */}
      <div className="bg-gradient-to-r from-[#0f172a] via-[#1e293b] to-[#0f172a] text-white rounded-lg p-3 sm:p-3.5 shadow-sm border border-slate-700/80 relative shrink-0">
        {/* Row 1: Single Line Title + Quick Action Controls */}
        <div className="flex flex-row items-center justify-between gap-2">
          {/* Right: Clean single-line text without extra badge */}
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
            <span className="text-xs sm:text-sm font-bold text-slate-100 truncate">
              العمليات اليومية
            </span>
          </div>

          {/* Left: Buttons in the exact same single row */}
          <div className="flex items-center gap-2 shrink-0">
            {canCustomize && <button
              onClick={() => setIsCustomizeModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-200 hover:text-white text-xs font-bold border border-slate-600 shadow-sm transition-all cursor-pointer whitespace-nowrap active:scale-95"
              title="تخصيص اختصارات المنشأة المشتركة وترتيبها"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-blue-400" />
              <span>تخصيص الاختصارات</span>
              <span className="text-[10px] bg-blue-900/80 text-blue-200 px-1.5 py-0.2 rounded-full border border-blue-700/50 font-mono">
                {displayedShortcuts.length}
              </span>
            </button>}

            <button
              onClick={() => setActiveTab('dashboard')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-md transition-all cursor-pointer whitespace-nowrap active:scale-95"
              title="الانتقال إلى لوحة المعلومات"
            >
              <LayoutDashboard className="w-3.5 h-3.5" />
              <span>لوحة المعلومات</span>
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Row 2: 4 Clean Ticker Cards with Icons & Amounts in a Single Line */}
        <div className="mt-2.5 pt-2.5 border-t border-slate-700/60 grid grid-cols-1 min-[720px]:grid-cols-2 min-[1200px]:grid-cols-4 gap-2 text-[12px]">
          {/* 1. رصيد الصندوق */}
          <div className="bg-slate-800/80 hover:bg-slate-800 rounded-lg px-2.5 py-1.5 border border-slate-700/60 flex items-center justify-between gap-2 transition-colors">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap sm:flex-nowrap">
              <span className="text-slate-300 text-[11px] font-semibold whitespace-nowrap">رصيد الصندوق اليومي:</span>
              <div className="flex items-baseline gap-1 font-mono">
                <strong className="text-emerald-400 font-black text-xs sm:text-sm">
                  {(stats?.cashBalance ?? 0).toLocaleString('ar-SA')}
                </strong>
                <span className="text-[10px] text-slate-400 font-bold">{settings.currency}</span>
              </div>
            </div>
            <div className="w-6.5 h-6.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 shrink-0">
              <Wallet className="w-3.5 h-3.5" />
            </div>
          </div>

          {/* 2. رصيد البنك */}
          <div className="bg-slate-800/80 hover:bg-slate-800 rounded-lg px-2.5 py-1.5 border border-slate-700/60 flex items-center justify-between gap-2 transition-colors">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap sm:flex-nowrap">
              <span className="text-slate-300 text-[11px] font-semibold whitespace-nowrap">رصيد البنك:</span>
              <div className="flex items-baseline gap-1 font-mono">
                <strong className="text-blue-300 font-black text-xs sm:text-sm">
                  {(stats?.bankBalance ?? 0).toLocaleString('ar-SA')}
                </strong>
                <span className="text-[10px] text-slate-400 font-bold">{settings.currency}</span>
              </div>
            </div>
            <div className="w-6.5 h-6.5 rounded-md bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 shrink-0">
              <Landmark className="w-3.5 h-3.5" />
            </div>
          </div>

          {/* 3. مبيعات اليوم */}
          <div className="bg-slate-800/80 hover:bg-slate-800 rounded-lg px-2.5 py-1.5 border border-slate-700/60 flex items-center justify-between gap-2 transition-colors">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap sm:flex-nowrap">
              <span className="text-slate-300 text-[11px] font-semibold whitespace-nowrap">مبيعات اليوم:</span>
              <div className="flex items-baseline gap-1 font-mono">
                <strong className="text-emerald-400 font-black text-xs sm:text-sm">
                  {(todaySales ?? 0).toLocaleString('ar-SA')}
                </strong>
                <span className="text-[10px] text-slate-400 font-bold">{settings.currency}</span>
              </div>
            </div>
            <div className="w-6.5 h-6.5 rounded-md bg-teal-500/10 border border-teal-500/20 flex items-center justify-center text-teal-400 shrink-0">
              <TrendingUp className="w-3.5 h-3.5" />
            </div>
          </div>

          {/* 4. أوامر ورشة الطباعة */}
          <div className="bg-slate-800/80 hover:bg-slate-800 rounded-lg px-2.5 py-1.5 border border-slate-700/60 flex items-center justify-between gap-2 transition-colors">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap sm:flex-nowrap">
              <span className="text-slate-300 text-[11px] font-semibold whitespace-nowrap">أوامر ورشة الطباعة:</span>
              <div className="flex items-baseline gap-1 font-mono">
                <strong className="text-amber-300 font-black text-xs sm:text-sm">
                  {stats?.pendingPrintJobs ?? 0}
                </strong>
                <span className="text-[10px] text-slate-400 font-medium">قيد التنفيذ</span>
              </div>
            </div>
            <div className="w-6.5 h-6.5 rounded-md bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shrink-0">
              <Printer className="w-3.5 h-3.5" />
            </div>
          </div>
        </div>
      </div>

      {/* 2. Grid of Action Buttons (رمز العملية + اسم العملية + اختصارها POS/INV/...) */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain no-scrollbar pt-1 pb-2">
        <div className="grid grid-cols-2 min-[720px]:grid-cols-3 min-[1140px]:grid-cols-4 gap-2.5">
          {displayedShortcuts.map((shortcut) => {
            const Icon = shortcut.icon;
            return (
              <button
                key={shortcut.id}
                type="button"
                title={shortcut.description}
                aria-label={shortcut.title}
                onClick={shortcut.onClick}
                className="group relative min-h-[56px] bg-white hover:bg-slate-50/90 rounded-lg border border-slate-200/90 hover:border-blue-500/80 px-3 py-2 shadow-2xs hover:shadow-sm transition-colors duration-150 cursor-pointer flex items-center justify-between gap-2.5 active:scale-[0.99] text-right"
              >
                {/* Right: Icon + Operation Title */}
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className={`w-9 h-9 rounded-lg bg-gradient-to-br ${shortcut.gradient} flex items-center justify-center text-white shadow-2xs shrink-0 group-hover:scale-105 transition-transform`}>
                    <Icon className="w-4.5 h-4.5" />
                  </div>
                  <span className="text-[13px] min-[1200px]:text-[14px] leading-snug font-bold text-slate-800 group-hover:text-blue-600 transition-colors line-clamp-2">
                    {shortcut.title}
                  </span>
                </div>

              </button>
            );
          })}
        </div>
        {displayedShortcuts.length===0&&(
          <div className="text-center p-8 text-xs text-slate-600">
            {enabledShortcutIds.length===0
              ?'لم تُحدّد اختصارات للشاشة الرئيسية. يمكن لمسؤول الإعدادات استعادة الاختصارات الافتراضية.'
              :'لا تتوفر اختصارات مناسبة لصلاحيات هذا المستخدم.'}
          </div>
        )}
      </div>

      {/* Customize Shortcuts Modal (نافذة تخصيص الاختصارات) */}
      {isCustomizeModalOpen && (
        <div className="fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl max-w-xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[85vh]">
            {/* Modal Header */}
            <div className="bg-[#0f172a] text-white p-3.5 flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-blue-600/80 flex items-center justify-center text-white">
                  <SlidersHorizontal className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">تخصيص أزرار واختصارات الشاشة الرئيسية</h3>
                </div>
              </div>
              <button
                onClick={() => setIsCustomizeModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Quick Actions */}
            <div className="bg-slate-50 px-4 py-2 border-b border-slate-200 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <button
                  onClick={handleSelectAllShortcuts}
                  className="text-blue-600 hover:text-blue-700 font-bold hover:underline cursor-pointer"
                >
                  تحديد الكل ({ALL_HOME_SHORTCUT_IDS.length})
                </button>
                <span className="text-slate-300">|</span>
                <button
                  onClick={handleResetShortcuts}
                  className="text-slate-600 hover:text-slate-800 font-bold hover:underline cursor-pointer"
                >
                  الافتراضي
                </button>
              </div>
              <span className="text-slate-500 font-mono text-[11px]">
                المفعل: {enabledShortcutIds.length} من {allShortcuts.length}
              </span>
            </div>

            {/* Modal Body / Checklist */}
            <div className="px-3 pt-2 text-[11px] text-slate-500">رتّب الاختصارات المحددة بالسحب أو بأسهم الأعلى والأسفل؛ الترتيب مشترك بين الأجهزة.</div>
            <div className="p-3 overflow-y-auto space-y-1.5 flex-1 divide-y divide-slate-100">
              {customizableShortcuts.map((shortcut) => {
                const Icon = shortcut.icon;
                const isChecked = enabledShortcutIds.includes(shortcut.id);
                const selectedIndex=enabledShortcutIds.indexOf(shortcut.id);

                return (
                  <div
                    key={shortcut.id}
                    draggable={isChecked}
                    onDragStart={e=>{if(isChecked){draggingShortcutId.current=shortcut.id;e.dataTransfer.effectAllowed='move';}}}
                    onDragOver={e=>{if(isChecked&&draggingShortcutId.current)e.preventDefault();}}
                    onDrop={e=>{e.preventDefault();if(isChecked)handleDropShortcut(shortcut.id);}}
                    onDragEnd={()=>{draggingShortcutId.current=null;}}
                    className={`pt-1.5 first:pt-0 flex items-center justify-between gap-3 p-2 rounded-xl transition-all ${
                      isChecked ? 'bg-blue-50/50 hover:bg-blue-50' : 'hover:bg-slate-50 opacity-70'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`w-7 h-7 rounded-lg bg-gradient-to-br ${shortcut.gradient} flex items-center justify-center text-white shrink-0 shadow-2xs`}>
                        <Icon className="w-3.5 h-3.5" />
                      </div>
                      <span className="text-xs font-bold text-slate-900">{shortcut.title}</span>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                        {shortcut.code}
                      </span>
                      {isChecked&&<>
                        <GripVertical size={14} className="text-slate-400 hidden sm:block" aria-hidden="true"/>
                        <button type="button" aria-label={`نقل ${shortcut.title} للأعلى`}
                          disabled={selectedIndex===0} onClick={()=>handleMoveShortcut(shortcut.id,-1)}
                          className="p-1 rounded hover:bg-slate-200 disabled:opacity-25"><ChevronUp size={15}/></button>
                        <button type="button" aria-label={`نقل ${shortcut.title} للأسفل`}
                          disabled={selectedIndex===enabledShortcutIds.length-1} onClick={()=>handleMoveShortcut(shortcut.id,1)}
                          className="p-1 rounded hover:bg-slate-200 disabled:opacity-25"><ChevronDown size={15}/></button>
                      </>}
                      <input aria-label={`إظهار ${shortcut.title}`}
                        type="checkbox" checked={isChecked}
                        onChange={()=>handleToggleShortcut(shortcut.id)}
                        className="w-4 h-4 rounded text-blue-600 border-slate-300 focus:ring-blue-500 cursor-pointer"
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Modal Footer */}
            <div className="bg-slate-50 p-3 border-t border-slate-200 flex items-center justify-end">
              <button
                onClick={() => setIsCustomizeModalOpen(false)}
                className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold shadow-xs transition cursor-pointer"
              >
                تم وتطبيق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
