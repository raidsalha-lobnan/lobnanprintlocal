import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Monitor,MonitorOff,RefreshCw} from 'lucide-react';
import {customerDisplaySnapshot,type CustomerDisplayLine,type CustomerDisplaySnapshot} from '../../utils/customerDisplayData';

interface DisplayTarget {
  id:string;
  label:string;
  left?:number;
  top?:number;
  width?:number;
  height?:number;
}
interface DesktopDisplayBridge {
  listCustomerDisplays:()=>Promise<DisplayTarget[]>;
  openCustomerDisplay:(displayId:string)=>Promise<{opened:boolean;displayId:string}>;
  closeCustomerDisplay:()=>Promise<boolean>;
  updateCustomerDisplay:(data:CustomerDisplaySnapshot)=>Promise<boolean>;
  onCustomerDisplayStatus:(callback:(status:{open:boolean;displayId?:string})=>void)=>()=>void;
}
type BrowserScreenDetail={label?:string;left:number;top:number;width:number;height:number;isPrimary?:boolean};
const fallback:DisplayTarget={id:'browser-manual',label:'نافذة جديدة (انقلها للشاشة الثانية)'};
const bridge=():DesktopDisplayBridge|null=>
  ((window as unknown as {electronAPI?:DesktopDisplayBridge}).electronAPI?.listCustomerDisplays
    ?(window as unknown as {electronAPI:DesktopDisplayBridge}).electronAPI:null);

export const CustomerDisplayControl:React.FC<{
  lines:readonly CustomerDisplayLine[];amount:number;currency:string;enabled:boolean
}>=({lines,amount,currency,enabled})=>{
  const desktop=useMemo(bridge,[]);
  const [targets,setTargets]=useState<DisplayTarget[]>([fallback]);
  const [selected,setSelected]=useState('browser-manual');
  const [opened,setOpened]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const popup=useRef<Window|null>(null);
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
    if(child && !child.closed) child.postMessage({session:session.current,payload},window.location.origin);
    if(child?.closed){popup.current=null;setOpened(false);}
  },[desktop]);

  useEffect(()=>{
    if(!desktop)return;
    let mounted=true;
    void desktop.listCustomerDisplays().then(displays=>{
      if(!mounted)return;
      setTargets(displays);
      const target=displays.find(x=>x.id!==displays.find(y=>y.id==='primary')?.id)
        ||displays.find(x=>x.id!=='primary' && !x.label.includes('الرئيسية'))
        ||displays[0];
      if(target)setSelected(target.id);
    }).catch(()=>{if(mounted)setError('تعذّر قراءة الشاشات من Windows');});
    const off=desktop.onCustomerDisplayStatus(s=>{
      if(!s.open){
        setOpened(false);
        window.dispatchEvent(new Event('pos:return-keyboard-focus'));
      }
    });
    return ()=>{mounted=false;off();};
  },[desktop]);

  const findBrowserDisplays=async()=>{
    if(desktop){
      setBusy(true);
      try {
        const next=await desktop.listCustomerDisplays();
        setTargets(next);
        if(!next.some(x=>x.id===selected))setSelected(next.find(x=>x.id!=='primary')?.id||next[0]?.id||'');
        setError('');
      }catch{setError('تعذّر تحديد الشاشات المتصلة');}
      finally{setBusy(false);}
      return;
    }
    const browser=window as Window & {getScreenDetails?:()=>Promise<{screens:BrowserScreenDetail[]}>};
    if(!browser.getScreenDetails){
      setTargets([fallback]);setSelected(fallback.id);
      setError('المتصفح لا يدعم اختيار الشاشة تلقائيًا. افتح النافذة وانقلها للشاشة الثانية.');
      return;
    }
    setBusy(true);
    try{
      const detail=await browser.getScreenDetails();
      const list=detail.screens.map((s,index)=>({
        id:'browser-'+index,
        label:(s.isPrimary?'الشاشة الرئيسية':'الشاشة '+(index+1))+(s.label?' — '+s.label:''),
        left:s.left,top:s.top,width:s.width,height:s.height
      }));
      setTargets(list.length?list:[fallback]);
      setSelected((list.find(x=>!x.label.startsWith('الشاشة الرئيسية'))||list[0]||fallback).id);
      setError('');
    }catch{
      setTargets([fallback]);setSelected(fallback.id);
      setError('لم يسمح المتصفح بتحديد الشاشة؛ يمكنك نقل نافذة الزبون إلى الشاشة الثانية يدويًا.');
    }finally{setBusy(false);}
  };

  const open=async()=>{
    if(opened || busy)return;
    setError('');
    const target=targets.find(x=>x.id===selected)||targets[0];
    if(desktop){
      setBusy(true);
      try{
        const result=await desktop.openCustomerDisplay(target.id);
        if(!result.opened)throw Error('CANNOT_OPEN_CUSTOMER_DISPLAY');
        setOpened(true);
        window.dispatchEvent(new Event('pos:return-keyboard-focus'));
        // The child sends its own ready event after load; live data is sent
        // again on the heartbeat, including the first invoice snapshot.
        transmit();
      }catch(e){setError('لم يمكن فتح شاشة الزبون: '+String(e));}
      finally{setBusy(false);}
      return;
    }
    // Window creation occurs synchronously inside the button click to
    // avoid browser popup blocking. Only screen-location metadata is shared.
    const url=new URL('/customer-display.html',window.location.origin);
    url.searchParams.set('session',session.current);
    const feature=target.left===undefined
      ?'popup=yes,width=1050,height=720'
      :'popup=yes,left='+target.left+',top='+target.top+',width='+target.width+',height='+target.height;
    const child=window.open(url.toString(),'lobnan-customer-'+session.current,feature);
    if(!child){setError('المتصفح منع النافذة الجديدة. اسمح بالنوافذ المنبثقة لهذا الموقع.');return;}
    popup.current=child;
    if(!channel.current){
      channel.current=new BroadcastChannel(session.current);
      channel.current.onmessage=event=>{
        if(event.data?.type==='ready')transmit();
        if(event.data?.type==='closed'){
          setOpened(false);
          window.dispatchEvent(new Event('pos:return-keyboard-focus'));
        }
      };
    }
    setOpened(true);
    transmit();
    child.blur();
    window.focus();
    window.dispatchEvent(new Event('pos:return-keyboard-focus'));
  };

  const close=useCallback(()=>{
    if(desktop)void desktop.closeCustomerDisplay().catch(()=>{});
    else {
      channel.current?.postMessage({type:'close'});
      if(popup.current && !popup.current.closed)popup.current.close();
      popup.current=null;
    }
    setOpened(false);
    window.dispatchEvent(new Event('pos:return-keyboard-focus'));
  },[desktop]);

  useEffect(()=>{
    if(!opened)return;
    transmit();
    const interval=window.setInterval(transmit,1500);
    return ()=>window.clearInterval(interval);
  },[opened,snapshot,transmit]);

  useEffect(()=>{
    return ()=>{
      if(desktop)void desktop.closeCustomerDisplay().catch(()=>{});
      else if(popup.current && !popup.current.closed)popup.current.close();
      channel.current?.close();
      channel.current=null;
    };
  },[desktop]);

  return (
    <div className="flex items-center gap-1 shrink-0 print:hidden" data-testid="customer-display-controls" dir="rtl">
      <button type="button" onClick={opened?close:()=>void open()}
        disabled={busy||(!enabled&&!opened)}
        className={'flex items-center gap-1 rounded px-2 py-1 text-xs font-black border whitespace-nowrap '+(
          opened?'bg-rose-700 text-white border-rose-800 hover:bg-rose-800':
          'bg-sky-700 text-white border-sky-800 hover:bg-sky-800'
        )}
        title="شاشة عرض للزبون فقط: الصنف، الكمية، السعر والإجمالي">
        {opened?<MonitorOff size={16}/>:<Monitor size={16}/>}
        {opened?'إغلاق شاشة الزبون':'شاشة الزبون'}
      </button>
      {!opened&&(
        <>
          <select aria-label="اختر شاشة عرض الزبون"
            className="max-w-[175px] min-w-[105px] rounded border border-sky-300 bg-white px-1 py-1 text-[11px] text-slate-900"
            value={selected} onChange={e=>setSelected(e.target.value)}>
            {targets.map(t=><option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
          <button type="button" onClick={()=>void findBrowserDisplays()} disabled={busy}
            className="rounded border border-slate-300 bg-white p-1 text-sky-800"
            title="تحديث الشاشات المتصلة"><RefreshCw size={14}/></button>
        </>
      )}
      {opened&&<span className="text-[10px] text-emerald-800 font-bold">● تعمل</span>}
      {error&&<span role="status" className="max-w-60 text-[10px] text-amber-900 font-bold">{error}</span>}
    </div>
  );
};
