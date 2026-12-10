import React, {useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Monitor, Settings2, X} from 'lucide-react';

type DisplayChoice = {
  id:string; label:string; width:number; height:number;
  left?:number; top?:number; primary:boolean;
};
type CustomerLine = {name:string;quantity:number;pieces:number;unitPrice:number;total:number};
type PosLine = {
  id:string;itemName:string;quantity:number;count:number;
  hasDimensions:boolean;unitPrice:number;total:number;
};
type CustomerPayload = {
  amount:number; currency:string;brandName:string;
  itemCount:number;pieceCount:number;items:CustomerLine[];
};
type DisplayOptions = CustomerPayload & {screenId:string;width:number;height:number;fullscreen:boolean};
type DisplayBridge = {
  isElectron?:boolean;
  listCustomerDisplays?:()=>Promise<DisplayChoice[]>;
  openCustomerDisplay?:(options:DisplayOptions)=>Promise<{active:boolean}>;
  updateCustomerDisplay?:(values:CustomerPayload)=>Promise<{active:boolean}>;
  closeCustomerDisplay?:()=>Promise<{active:boolean}>;
  getCustomerDisplayStatus?:()=>Promise<{active:boolean}>;
  onCustomerDisplayState?:(callback:(status:{active:boolean})=>void)=>()=>void;
};
type BrowserScreen = {
  label?:string;isPrimary?:boolean;width:number;height:number;
  availLeft?:number;availTop?:number;left?:number;top?:number;
};
const nativeBridge = ():DisplayBridge|undefined =>
  (globalThis as unknown as {electronAPI?:DisplayBridge}).electronAPI;
const fallbackDisplay = ():DisplayChoice => ({
  id:'browser',label:'نافذة شاشة الزبون (خارجية)',
  width:window.screen.availWidth||1280,height:window.screen.availHeight||720,
  primary:true,left:0,top:0
});

export const PosCustomerPricePanel:React.FC<{
  amount:number;currency:string;brandName?:string;lines?:PosLine[];
}> = ({amount,currency,brandName='مطبعة ومكتبة لبنان',lines=[]}) => {
  const [isSettingsOpen,setSettingsOpen]=useState(false);
  const [displays,setDisplays]=useState<DisplayChoice[]>([]);
  const [selectedScreen,setSelectedScreen]=useState('browser');
  const [resolution,setResolution]=useState('auto');
  const [windowWidth,setWindowWidth]=useState(1280);
  const [windowHeight,setWindowHeight]=useState(720);
  const [fullscreen,setFullscreen]=useState(false);
  const [active,setActive]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const popupRef=useRef<Window|null>(null);
  const native=nativeBridge();
  const isNative=Boolean(native?.isElectron && native.listCustomerDisplays);
  const money=(Number.isFinite(amount)?amount:0).toFixed(2);
  const currencyLabel=currency==='ILS'?'₪':(currency||'₪');

  const liveLines=useMemo<CustomerLine[]>(()=>
    lines.filter(line=>Boolean(line.itemName?.trim())).map(line=>({
      name:line.itemName.trim(),
      quantity:Number(line.quantity)||0,
      pieces:Math.max(0,Number(line.hasDimensions?line.count:line.quantity)||0),
      unitPrice:Number(line.unitPrice)||0,
      total:Number(line.total)||0
    })),[lines]);
  const pieceCount=useMemo(()=>liveLines.reduce((sum,line)=>sum+line.pieces,0),[liveLines]);
  const payload=useMemo<CustomerPayload>(()=>({
    amount:Number.isFinite(amount)?amount:0,
    currency:currencyLabel,
    brandName:brandName.trim()||'مطبعة ومكتبة لبنان',
    itemCount:liveLines.length,
    pieceCount,
    items:liveLines.slice(0,200)
  }),[amount,currencyLabel,brandName,liveLines,pieceCount]);

  const setDisplaySize=(display:DisplayChoice)=>{
    setWindowWidth(Math.min(1920,display.width));
    setWindowHeight(Math.min(1080,display.height));
    setResolution('auto');
  };

  useEffect(()=>{
    if(!isNative)return;
    const off=native?.onCustomerDisplayState?.(status=>setActive(Boolean(status?.active)));
    void native?.getCustomerDisplayStatus?.().then(status=>setActive(Boolean(status?.active))).catch(()=>{});
    return ()=>off?.();
  },[isNative]);

  useEffect(()=>{
    if(isNative)return;
    const check=()=>{
      if(popupRef.current?.closed){
        popupRef.current=null;
        setActive(false);
      }
    };
    const timer=window.setInterval(check,1200);
    window.addEventListener('focus',check);
    return ()=>{window.clearInterval(timer);window.removeEventListener('focus',check);};
  },[isNative]);

  useEffect(()=>{
    if(!isSettingsOpen)return;
    const onEscape=(event:KeyboardEvent)=>{
      if(event.key==='Escape')setSettingsOpen(false);
    };
    document.addEventListener('keydown',onEscape);
    return ()=>document.removeEventListener('keydown',onEscape);
  },[isSettingsOpen]);

  const updateBrowserScreen=(popup:Window)=>{
    if(popup.closed)return;
    try{
      // A browser popup is not allowed to remove the browser's OS title bar.
      popup.postMessage({type:'lobnan:customer-display',payload},
        window.location.protocol==='file:'?'*':window.location.origin);
    }catch{/* A popup may have been closed or navigated away. */}
  };
  useEffect(()=>{
    if(!active)return;
    if(isNative && native?.updateCustomerDisplay){
      void native.updateCustomerDisplay(payload).then(result=>{
        if(!result?.active)setActive(false);
      }).catch(()=>setActive(false));
    }else if(popupRef.current && !popupRef.current.closed){
      updateBrowserScreen(popupRef.current);
    }else{
      setActive(false);
    }
  },[active,isNative,payload]);

  const openSettings=async()=>{
    setError('');
    setSettingsOpen(true);
    try{
      let found:DisplayChoice[]=[];
      if(isNative && native?.listCustomerDisplays){
        found=await native.listCustomerDisplays();
        if(native.getCustomerDisplayStatus){
          const status=await native.getCustomerDisplayStatus();
          setActive(Boolean(status?.active));
        }
      }else{
        const detailsApi=window as Window & {getScreenDetails?:()=>Promise<{screens:BrowserScreen[]}>};
        if(detailsApi.getScreenDetails){
          try{
            const details=await detailsApi.getScreenDetails();
            found=details.screens.map((s,index)=>({
              id:String(index),
              label:(s.label||'الشاشة '+(index+1))+(s.isPrimary?' (رئيسية)':' (خارجية)'),
              width:s.width,height:s.height,
              left:s.availLeft??s.left??0,top:s.availTop??s.top??0,
              primary:Boolean(s.isPrimary)
            }));
          }catch{/* Multi-screen permission may not be granted. */}
        }
      }
      if(!found.length)found=[fallbackDisplay()];
      setDisplays(found);
      const external=found.find(display=>!display.primary)||found[0];
      setSelectedScreen(external.id);
      setDisplaySize(external);
    }catch{
      const fallback=fallbackDisplay();
      setDisplays([fallback]);
      setSelectedScreen(fallback.id);
      setDisplaySize(fallback);
      setError('تعذر قراءة الشاشات. يمكنك فتح نافذة افتراضية.');
    }
  };

  const activate=async()=>{
    if(busy)return;
    setBusy(true);setError('');
    try{
      const display=displays.find(item=>item.id===selectedScreen)||displays[0]||fallbackDisplay();
      const width=Math.max(320,Math.min(3840,Math.round(windowWidth||display.width)));
      const height=Math.max(240,Math.min(2160,Math.round(windowHeight||display.height)));
      if(isNative && native?.openCustomerDisplay){
        const result=await native.openCustomerDisplay({
          ...payload,screenId:display.id,width,height,fullscreen
        });
        if(!result?.active)throw Error('تعذر فتح شاشة الزبون.');
      }else{
        const features='popup=yes,width='+width+',height='+height+
          ',left='+(display.left??0)+',top='+(display.top??0);
        const pageUrl=new URL('customer-display.html',document.baseURI).href;
        const popup=window.open(pageUrl,'lobnan-customer-display',features);
        if(!popup)throw Error('المتصفح منع فتح شاشة الزبون. اسمح بالنوافذ المنبثقة.');
        popupRef.current=popup;
        popup.addEventListener('load',()=>updateBrowserScreen(popup),{once:true});
        if(popup.document.readyState==='complete')updateBrowserScreen(popup);
      }
      setActive(true);
      setSettingsOpen(false);
    }catch(cause){
      setError(cause instanceof Error?cause.message:'تعذر تشغيل شاشة الزبون.');
    }finally{
      setBusy(false);
    }
  };

  const stopDisplay=async()=>{
    if(busy)return;
    setBusy(true);setError('');
    try{
      if(isNative && native?.closeCustomerDisplay)await native.closeCustomerDisplay();
      else if(popupRef.current && !popupRef.current.closed)popupRef.current.close();
      popupRef.current=null;
      setActive(false);
      setSettingsOpen(false);
    }catch{
      setError('تعذر إغلاق شاشة الزبون. استخدم زر الإغلاق داخل الشاشة الخارجية.');
    }finally{
      setBusy(false);
    }
  };

  const setResolutionPreset=(value:string)=>{
    setResolution(value);
    const display=displays.find(item=>item.id===selectedScreen)||displays[0];
    if(value==='auto' && display)setDisplaySize(display);
    else if(value!=='custom'){
      const [width,height]=value.split('x').map(Number);
      if(width && height){setWindowWidth(width);setWindowHeight(height);}
    }
  };

  return(
    <div className="flex flex-col w-full h-full min-h-[116px] gap-1" data-testid="pos-customer-price-panel">
      <div className="bg-black border-2 border-slate-800 rounded-lg shadow-inner flex-1 min-h-[90px] w-full flex flex-col items-center justify-center py-2 px-2 overflow-hidden">
        <span className="text-[11px] font-bold text-slate-300">إجمالي الفاتورة</span>
        <div className="text-red-500 font-black font-mono text-[clamp(30px,4.2vw,62px)] leading-none tracking-tight tabular-nums max-w-full truncate" dir="ltr" data-testid="pos-price-total">{money}</div>
        <span className="text-xs font-bold text-slate-200">{currencyLabel}</span>
      </div>
      <div className="flex gap-1 shrink-0">
        <button type="button" onClick={()=>void openSettings()}
          className="flex-1 min-w-0 rounded-md bg-[#1f4a7c] hover:bg-[#15375f] px-2 py-1.5 text-white font-bold text-[12px] flex items-center justify-center gap-1.5"
          data-testid="pos-customer-screen-settings">
          <Monitor className="w-4 h-4"/> {active?'شاشة الزبون (مفعّلة)':'شاشة الزبون (خارجية)'} <Settings2 className="w-3.5 h-3.5"/>
        </button>
        {active && <button type="button" onClick={()=>void stopDisplay()} disabled={busy}
          title="إغلاق شاشة الزبون الخارجية من الكاشير" aria-label="إغلاق شاشة الزبون الخارجية من الكاشير"
          data-testid="pos-customer-screen-close"
          className="rounded-md bg-rose-700 hover:bg-rose-800 text-white px-2 flex items-center justify-center disabled:opacity-50"><X className="w-4 h-4"/></button>}
      </div>
      {isSettingsOpen && createPortal(
        <div className="fixed inset-0 z-[250] bg-slate-950/60 flex items-center justify-center p-3"
          onMouseDown={event=>{if(event.target===event.currentTarget)setSettingsOpen(false);}}>
          <div role="dialog" aria-modal="true" aria-labelledby="customer-screen-title" dir="rtl"
            className="w-full max-w-md bg-white rounded-xl shadow-2xl border border-slate-300 p-4 text-slate-800 space-y-3">
            <div className="flex justify-between items-center border-b border-slate-200 pb-2">
              <h3 id="customer-screen-title" className="font-black text-base">إعداد شاشة الزبون الخارجية</h3>
              <button type="button" onClick={()=>setSettingsOpen(false)}
                aria-label="إغلاق الإعدادات" className="rounded p-1.5 hover:bg-slate-100"><X className="w-5 h-5"/></button>
            </div>
            <label className="block text-xs font-bold">اختيار الشاشة (خارج)
              <select value={selectedScreen} onChange={event=>{
                setSelectedScreen(event.target.value);
                const display=displays.find(item=>item.id===event.target.value);
                if(display)setDisplaySize(display);
              }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 font-semibold">
                {displays.map(display=><option key={display.id} value={display.id}>{display.label} — {display.width}×{display.height}</option>)}
              </select>
            </label>
            <label className="block text-xs font-bold">دقة نافذة العرض
              <select value={resolution} onChange={event=>setResolutionPreset(event.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2">
                <option value="auto">تلقائي حسب الشاشة</option>
                <option value="1920x1080">1920 × 1080 (Full HD)</option>
                <option value="1600x900">1600 × 900</option>
                <option value="1366x768">1366 × 768</option>
                <option value="1280x720">1280 × 720 (HD)</option>
                <option value="1024x768">1024 × 768</option>
                <option value="custom">مقاسات مخصصة</option>
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-bold">العرض (بكسل)
                <input type="number" min={320} max={3840} value={windowWidth} onChange={event=>{setResolution('custom');setWindowWidth(Number(event.target.value));}}
                  className="mt-1 w-full border border-slate-300 rounded-lg p-2 text-center font-mono"/>
              </label>
              <label className="text-xs font-bold">الارتفاع (بكسل)
                <input type="number" min={240} max={2160} value={windowHeight} onChange={event=>{setResolution('custom');setWindowHeight(Number(event.target.value));}}
                  className="mt-1 w-full border border-slate-300 rounded-lg p-2 text-center font-mono"/>
              </label>
            </div>
            <label className={'flex items-center gap-2 text-xs font-semibold '+(!isNative?'text-slate-400':'')}>
              <input type="checkbox" disabled={!isNative} checked={isNative&&fullscreen} onChange={event=>setFullscreen(event.target.checked)}/>
              ملء الشاشة على الجهاز المختار
            </label>
            {!isNative && <p className="text-[11px] text-slate-500">في المتصفح تظهر نافذة مستقلة بإطار المتصفح. إزالة الإطار الخارجي بالكامل متاحة في نسخة ويندوز.</p>}
            {error && <p role="alert" className="text-xs text-red-700 bg-red-50 rounded p-2">{error}</p>}
            <div className="flex gap-2 pt-1">
              <button type="button" disabled={busy} onClick={()=>void activate()} className="flex-1 bg-emerald-700 hover:bg-emerald-800 text-white font-black rounded-lg px-3 py-2 disabled:opacity-60">تفعيل العرض وإغلاق الإعدادات</button>
              {active && <button type="button" disabled={busy} onClick={()=>void stopDisplay()} className="bg-rose-50 text-rose-800 border border-rose-300 font-bold rounded-lg px-3 py-2">إيقاف</button>}
              <button type="button" onClick={()=>setSettingsOpen(false)} className="rounded-lg border border-slate-300 px-3 py-2 font-bold">إلغاء</button>
            </div>
          </div>
        </div>,document.body)}
    </div>
  );
};
