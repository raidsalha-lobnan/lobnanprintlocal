import React, {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Monitor,MonitorOff,RefreshCw,X} from 'lucide-react';
import {customerDisplaySnapshot,type CustomerDisplayLine,type CustomerDisplaySnapshot} from '../../utils/customerDisplayData';
import {browserCustomerDisplayHtml} from './customer-display-browser-template';

type DisplayTarget={id:string;label:string;left?:number;top?:number;width?:number;height?:number};
type DisplayWindowSize={width:number;height:number}|null;
interface DesktopDisplayBridge {
  listCustomerDisplays:()=>Promise<DisplayTarget[]>;
  openCustomerDisplay:(displayId:string,options?:DisplayWindowSize)=>Promise<{opened:boolean;displayId:string}>;
  closeCustomerDisplay:()=>Promise<boolean>;
  updateCustomerDisplay:(data:CustomerDisplaySnapshot)=>Promise<boolean>;
  onCustomerDisplayStatus:(callback:(status:{open:boolean;displayId?:string})=>void)=>()=>void;
}
type BrowserScreenDetail={label?:string;left:number;top:number;width:number;height:number;isPrimary?:boolean};
const fallback:DisplayTarget={id:'browser-manual',label:'نافذة جديدة (نقلها للشاشة الثانية)'};
const bridge=():DesktopDisplayBridge|null=>
  ((window as unknown as {electronAPI?:DesktopDisplayBridge}).electronAPI?.listCustomerDisplays
    ?(window as unknown as {electronAPI:DesktopDisplayBridge}).electronAPI:null);
const PRESETS=[
  {id:'auto',label:'ملء الشاشة المختارة — المقاس الفعلي'},
  {id:'1920x1080',label:'1920 × 1080 — Full HD'},
  {id:'1600x900',label:'1600 × 900'},
  {id:'1366x768',label:'1366 × 768'},
  {id:'1280x720',label:'1280 × 720 — HD'},
  {id:'1024x768',label:'1024 × 768'},
  {id:'800x600',label:'800 × 600'},
  {id:'custom',label:'مقاس مخصص'}
] as const;
export const CUSTOMER_DISPLAY_RESOLUTIONS=PRESETS;
function safeDimension(value:number,low:number,high:number){
  return Math.min(high,Math.max(low,Number.isFinite(value)?Math.round(value):low));
}
export function getCustomerDisplayWindowSize(preset:string,width:number,height:number):DisplayWindowSize{
  if(preset==='auto')return null;
  if(preset==='custom')return {
    width:safeDimension(width,640,3840),height:safeDimension(height,360,2160)
  };
  const match=/^(\d{3,4})x(\d{3,4})$/.exec(preset);
  return match?{
    width:safeDimension(Number(match[1]),640,3840),
    height:safeDimension(Number(match[2]),360,2160)
  }:null;
}

export const CustomerDisplayControl:React.FC<{
  lines:readonly CustomerDisplayLine[];amount:number;currency:string;enabled:boolean
}>=({lines,amount,currency,enabled})=>{
  const desktop=useMemo(bridge,[]);
  const [targets,setTargets]=useState<DisplayTarget[]>([fallback]);
  const [selected,setSelected]=useState('browser-manual');
  const [opened,setOpened]=useState(false);
  const [configOpen,setConfigOpen]=useState(false);
  const [preset,setPreset]=useState('auto');
  const [customWidth,setCustomWidth]=useState(1280);
  const [customHeight,setCustomHeight]=useState(720);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const popup=useRef<Window|null>(null);
  const handshakeTimer=useRef<number|null>(null);
  const handshakeProbe=useRef<number|null>(null);
  const messageHandler=useRef<((event:MessageEvent)=>void)|null>(null);
  const channel=useRef<BroadcastChannel|null>(null);
  const session=useRef('customer-display-'+crypto.randomUUID());
  const latest=useRef<CustomerDisplaySnapshot>(customerDisplaySnapshot([],0,currency,false));
  const snapshot=useMemo(()=>customerDisplaySnapshot(lines,amount,currency,enabled),
    [lines,amount,currency,enabled]);
  latest.current=snapshot;

  const transmit=useCallback(()=>{
    const payload=latest.current;
    if(desktop){
      void desktop.updateCustomerDisplay(payload).catch(()=>setOpened(false));
      return;
    }
    channel.current?.postMessage({session:session.current,payload});
    const child=popup.current;
    if(child&&!child.closed)child.postMessage({session:session.current,payload},window.location.origin);
    if(child?.closed){popup.current=null;setOpened(false);}
  },[desktop]);

  useEffect(()=>{
    if(!desktop)return;
    let mounted=true;
    void desktop.listCustomerDisplays().then(displays=>{
      if(!mounted)return;
      setTargets(displays);
      setSelected((displays.find(x=>x.id!=='primary')||displays[0]||fallback).id);
    }).catch(()=>{if(mounted)setError('تعذّر قراءة الشاشات من Windows.');});
    const off=desktop.onCustomerDisplayStatus(s=>{
      if(!s.open){setOpened(false);window.dispatchEvent(new Event('pos:return-keyboard-focus'));}
    });
    return()=>{mounted=false;off();};
  },[desktop]);

  const refreshDisplays=async()=>{
    setBusy(true);
    try{
      let next:DisplayTarget[]=[];
      if(desktop)next=await desktop.listCustomerDisplays();
      else{
        const browser=window as Window&{getScreenDetails?:()=>Promise<{screens:BrowserScreenDetail[]}>};
        if(browser.getScreenDetails){
          const detail=await browser.getScreenDetails();
          next=detail.screens.map((screen,index)=>({
            id:'browser-'+index,
            label:(screen.isPrimary?'الشاشة الرئيسية':'الشاشة الثانية / '+(index+1))+
              (screen.label?' — '+screen.label:''),
            left:screen.left,top:screen.top,width:screen.width,height:screen.height
          }));
        }
      }
      if(next.length){
        setTargets(next);
        setSelected(current=>next.some(x=>x.id===current)?current:
          (next.find(x=>x.id!=='primary'&&!x.label.includes('الرئيسية'))||next[0]).id);
      }else{setTargets([fallback]);setSelected(fallback.id);}
      setError('');
    }catch{
      if(!desktop){setTargets([fallback]);setSelected(fallback.id);}
      setError(desktop?'تعذّر تحديث قائمة الشاشات.':
        'لم يسمح المتصفح بتحديد الشاشة تلقائيًا؛ افتح النافذة ثم انقلها للشاشة الثانية.');
    }finally{setBusy(false);}
  };

  const open=async()=>{
    if(opened||busy)return;
    setError('');
    const target=targets.find(x=>x.id===selected)||targets[0];
    const requested=getCustomerDisplayWindowSize(preset,customWidth,customHeight);
    if(desktop){
      setBusy(true);
      try{
        const result=await desktop.openCustomerDisplay(target.id,requested);
        if(!result.opened)throw Error('CANNOT_OPEN_CUSTOMER_DISPLAY');
        setOpened(true);setConfigOpen(false);
        window.dispatchEvent(new Event('pos:return-keyboard-focus'));
        transmit();
      }catch(error){setError('لم يمكن تشغيل شاشة الزبون: '+String(error));}
      finally{setBusy(false);}
      return;
    }
    // Open a brand-new same-origin about:blank popup during the user click.
    // Render only our trusted, bundled customer HTML into that popup.
    // There is NO navigation through old PWA service workers, Vercel SPA
    // rewrites, cached index.html, or a hard-coded deployment hostname.
    const w=requested?.width||target.width||1050;
    const h=requested?.height||target.height||720;
    const left=target.left===undefined?undefined:
      target.left+Math.max(0,Math.floor(((target.width||w)-w)/2));
    const top=target.top===undefined?undefined:
      target.top+Math.max(0,Math.floor(((target.height||h)-h)/2));
    const features='popup=yes,width='+w+',height='+h+
      (left===undefined?'':',left='+left)+
      (top===undefined?'':',top='+top);
    const child=window.open('','_blank',features);
    if(!child){setError('المتصفح منع فتح الشاشة؛ اسمح بالنوافذ المنبثقة لهذا الموقع.');return;}
    popup.current=child;
    setBusy(true);setConfigOpen(false);
    const stopHandshake=()=>{
      if(handshakeTimer.current!==null){
        window.clearTimeout(handshakeTimer.current);handshakeTimer.current=null;
      }
      if(handshakeProbe.current!==null){
        window.clearInterval(handshakeProbe.current);handshakeProbe.current=null;
      }
    };
    const isCustomerOnlyPage=()=>{
      try{
        // Reading the child document is itself same-origin protected by
        // the browser; about:blank has an inherited origin and may report
        // a URL origin of "null", so don't compare child.location.origin.
        return child.document.body?.getAttribute('data-lobnan-customer-display')==='1' &&
          !!child.document.getElementById('rows') &&
          !!child.document.getElementById('total');
      }catch{return false;}
    };
    const detachWindowMessages=()=>{
      if(messageHandler.current){
        window.removeEventListener('message',messageHandler.current);
        messageHandler.current=null;
      }
    };
    const failClosed=(reason:'route'|'connection'|'render'='connection')=>{
      if(popup.current!==child)return;
      stopHandshake();detachWindowMessages();
      popup.current=null;setBusy(false);setOpened(false);
      setError(reason==='render'
        ?'تعذّر إنشاء شاشة الزبون داخل نافذة المتصفح. تحقق من سماح المتصفح بفتح النوافذ المنبثقة.'
        :reason==='route'
          ?'تم تغيير صفحة نافذة الزبون إلى صفحة غير مخصصة للعرض؛ أُغلقت حفاظًا على خصوصية البرنامج.'
          :'لم تتصل شاشة الزبون بالكاشير. تحقق من إعدادات النوافذ المنبثقة ثم أعد المحاولة.');
      setConfigOpen(true);
      try{child.close()}catch{}
    };
    const onReady=()=>{
      if(popup.current!==child||!isCustomerOnlyPage())return;
      stopHandshake();setBusy(false);setOpened(true);
      transmit();child.blur();window.focus();
      window.dispatchEvent(new Event('pos:return-keyboard-focus'));
    };
    const onClosed=()=>{
      if(popup.current!==child)return;
      stopHandshake();detachWindowMessages();
      popup.current=null;setBusy(false);setOpened(false);
      window.dispatchEvent(new Event('pos:return-keyboard-focus'));
    };
    const probe=()=>{
      if(popup.current!==child||child.closed)return;
      try{child.postMessage({type:'ping',session:session.current},window.location.origin)}catch{}
    };
    // Opening an about:blank popup can raise an early load event. Ignore it;
    // the actual loaded page must identify itself before we accept messages.
    child.addEventListener('load',()=>{
      try{
        if(child.location.protocol==='about:')return;
        if(!isCustomerOnlyPage()){failClosed('route');return;}
        probe();
      }catch{failClosed('route');}
    });
    if(!channel.current&&typeof BroadcastChannel!=='undefined'){
      channel.current=new BroadcastChannel(session.current);
    }
    if(channel.current)channel.current.onmessage=event=>{
      if(event.data?.session!==session.current)return;
      if(event.data?.type==='ready')onReady();
      if(event.data?.type==='closed')onClosed();
    };
    if(messageHandler.current)window.removeEventListener('message',messageHandler.current);
    const handler=(event:MessageEvent)=>{
      if(event.source!==child||event.origin!==window.location.origin||
        event.data?.session!==session.current)return;
      if(event.data?.type==='ready')onReady();
      if(event.data?.type==='closed')onClosed();
    };
    messageHandler.current=handler;window.addEventListener('message',handler);
    handshakeTimer.current=window.setTimeout(()=>failClosed('connection'),12000);
    // Recover from a lost one-shot ready message on slow browsers,
    // background tabs, and popup navigation. Only a verified customer
    // page may acknowledge the connection.
    handshakeProbe.current=window.setInterval(probe,600);
    // Session data is set before parsing the bundled page, and deleted by
    // that page immediately after initialization. No source HTML is fetched.
    try{
      (child as Window&{__lobnanCustomerDisplaySession?:string})
        .__lobnanCustomerDisplaySession=session.current;
      child.document.open();
      child.document.write(browserCustomerDisplayHtml);
      child.document.close();
      probe();
    }catch{
      failClosed('render');
    }
  };

  const close=useCallback(()=>{
    if(handshakeTimer.current!==null){
      window.clearTimeout(handshakeTimer.current);handshakeTimer.current=null;
    }
    if(handshakeProbe.current!==null){
      window.clearInterval(handshakeProbe.current);handshakeProbe.current=null;
    }
    if(messageHandler.current){
      window.removeEventListener('message',messageHandler.current);
      messageHandler.current=null;
    }
    setBusy(false);
    if(desktop)void desktop.closeCustomerDisplay().catch(()=>{});
    else{
      channel.current?.postMessage({type:'close'});
      if(popup.current&&!popup.current.closed)popup.current.close();
      popup.current=null;
    }
    setOpened(false);setConfigOpen(false);
    window.dispatchEvent(new Event('pos:return-keyboard-focus'));
  },[desktop]);

  useEffect(()=>{
    if(!opened)return;
    transmit();
    const interval=window.setInterval(transmit,1500);
    return()=>window.clearInterval(interval);
  },[opened,snapshot,transmit]);

  useEffect(()=>{
    return()=>{
      if(handshakeTimer.current!==null)window.clearTimeout(handshakeTimer.current);
      if(handshakeProbe.current!==null)window.clearInterval(handshakeProbe.current);
      if(messageHandler.current)window.removeEventListener('message',messageHandler.current);
      if(desktop)void desktop.closeCustomerDisplay().catch(()=>{});
      else if(popup.current&&!popup.current.closed)popup.current.close();
      channel.current?.close();channel.current=null;
    };
  },[desktop]);

  const dismissSettings=()=>{
    if(busy)return;
    setConfigOpen(false);
    window.dispatchEvent(new Event('pos:return-keyboard-focus'));
  };
  useEffect(()=>{
    if(!configOpen)return;
    const onKeyDown=(event:KeyboardEvent)=>{
      if(event.key==='Escape'&&!busy){
        event.preventDefault();
        setConfigOpen(false);
        window.dispatchEvent(new Event('pos:return-keyboard-focus'));
      }
    };
    window.addEventListener('keydown',onKeyDown);
    return()=>window.removeEventListener('keydown',onKeyDown);
  },[configOpen,busy]);

  return (
    <div className="relative shrink-0 print:hidden" data-testid="customer-display-controls" dir="rtl">
      <button type="button" onClick={()=>{
        if(opened){close();return;}
        setConfigOpen(previous=>!previous);
        if(!configOpen)void refreshDisplays();
      }}
        disabled={busy||(!enabled&&!opened)}
        className={'inline-flex items-center gap-1 rounded border px-2 py-1 text-xs font-bold whitespace-nowrap '+
          (opened?'bg-rose-700 border-rose-800 text-white':'bg-sky-700 border-sky-800 text-white')}
        aria-expanded={configOpen}
        aria-label={opened?'إغلاق شاشة الزبون':'تفعيل شاشة الزبون'}>
        {opened?<MonitorOff size={15}/>:<Monitor size={15}/>}
        {opened?'إغلاق شاشة الزبون':'شاشة الزبون'}
      </button>
      {opened&&<span className="mr-1 text-[10px] font-bold text-emerald-700">● تعمل</span>}
      {configOpen&&!opened&&createPortal(
        <div data-testid="customer-display-setup-overlay"
          className="fixed inset-0 z-[250] flex items-center justify-center bg-slate-950/30 p-3 print:hidden"
          onMouseDown={event=>{if(event.target===event.currentTarget)dismissSettings();}}>
          <div role="dialog" aria-modal="true" aria-label="خيارات تفعيل شاشة الزبون"
            className="w-[360px] max-w-[calc(100vw-1.5rem)] max-h-[90dvh] overflow-y-auto rounded-xl border border-sky-300 bg-white p-3 shadow-2xl"
            dir="rtl" onMouseDown={event=>event.stopPropagation()}>
          <div className="mb-2 flex items-center justify-between">
            <strong className="text-sm text-slate-900">إعداد شاشة الزبون</strong>
            <button type="button" onClick={dismissSettings} className="rounded p-1 text-slate-700" aria-label="إلغاء"><X size={16}/></button>
          </div>
          <label className="mb-1 block text-xs font-bold text-slate-700">أين تظهر؟</label>
          <div className="mb-2 flex items-center gap-1">
            <select value={selected} onChange={e=>setSelected(e.target.value)}
              aria-label="اختر شاشة عرض الزبون"
              className="w-full min-w-0 rounded-md border border-slate-300 bg-white p-1.5 text-xs text-slate-900">
              {targets.map(t=><option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
            <button type="button" onClick={()=>void refreshDisplays()} disabled={busy} className="rounded-md border border-slate-300 p-1.5 text-slate-700" aria-label="تحديث الشاشات"><RefreshCw size={15}/></button>
          </div>
          <label htmlFor="customer-display-resolution" className="mb-1 block text-xs font-bold text-slate-700">الدقة / مقاس نافذة العرض</label>
          <select id="customer-display-resolution" value={preset} onChange={e=>setPreset(e.target.value)}
            className="mb-2 w-full rounded-md border border-slate-300 bg-white p-1.5 text-xs text-slate-900">
            {PRESETS.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
          {preset==='custom'&&(
            <div className="mb-2 flex items-center gap-2">
              <label className="text-xs text-slate-700">العرض <input aria-label="عرض شاشة الزبون" type="number" min={640} max={3840} value={customWidth} onChange={e=>setCustomWidth(Number(e.target.value))} className="w-24 rounded border border-slate-300 p-1"/></label>
              <label className="text-xs text-slate-700">الارتفاع <input aria-label="ارتفاع شاشة الزبون" type="number" min={360} max={2160} value={customHeight} onChange={e=>setCustomHeight(Number(e.target.value))} className="w-24 rounded border border-slate-300 p-1"/></label>
            </div>
          )}
          <p className="mb-2 text-[11px] leading-relaxed text-slate-500">يحدد هذا مقاس نافذة العرض، ولا يغيّر دقة الشاشة من إعدادات Windows.</p>
          {error&&<div role="status" className="mb-2 text-[11px] font-bold text-amber-900">{error}</div>}
          <button type="button" onClick={()=>void open()} disabled={busy} className="w-full rounded-md bg-emerald-700 px-2 py-2 text-xs font-black text-white hover:bg-emerald-800 disabled:opacity-50">تفعيل العرض الآن</button>
          </div>
        </div>,document.body)}
    </div>
  );
};