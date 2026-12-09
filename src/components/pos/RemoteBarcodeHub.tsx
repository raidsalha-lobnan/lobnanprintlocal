import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import QRCode from 'qrcode';
import {QrCode,Smartphone,Wifi,Globe,Link2,RefreshCw,X,Copy,Power,ShieldCheck} from 'lucide-react';
import {authHeaders,getCurrentSessionToken,publicSyncApiUrl,secureLoginEnabled} from '../../services/secureAuth';
import {fetchWithSyncDeadline} from '../../sync-next/requestDeadline';

type ServerEvent={seq:number;kind:'joined'|'left'|'scan'|'signal';deviceId:string;scanId?:string;code?:string;payload?:RTCSignal;name?:string};
type RTCSignal={type:'offer'|'answer'|'candidate';sdp?:string;candidate?:string};
type Device={id:string;name:string;lastSeen:number};
type BridgeSession={sessionId:string;pairCode:string;pairExpires:number;expiresAt:number};
type ScanResult={ok:boolean;itemName?:string;error?:string};
type Peer={pc:RTCPeerConnection;channel:RTCDataChannel;pending:RTCIceCandidateInit[]};
const PUBLIC_APP='https://lobnanprintlocal.vercel.app';
const MAX_SEEN=450;

async function ownerApi<T>(action:string,body?:object):Promise<T>{
  if(!secureLoginEnabled()||!getCurrentSessionToken())throw Error('يرجى تسجيل الدخول عبر الإنترنت لربط الهاتف.');
  const base=publicSyncApiUrl(),url=base+'/api/v1/barcode-bridge/owner/'+action;
  const response=await fetchWithSyncDeadline(url,{
    method:body?'POST':'GET',
    headers:{...authHeaders(base),'Accept':'application/json',...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{}),
    cache:'no-store'
  },9000);
  const payload=await response.json().catch(()=>({code:'BAD_SERVER_REPLY'}));
  if(!response.ok)throw Error(payload?.code||'BARCODE_BRIDGE_HTTP_'+response.status);
  return payload as T;
}
const localAppOrigin=()=>{
  const current=window.location.protocol==='https:'?window.location.origin:'';
  const declared=String(import.meta.env.VITE_PUBLIC_SCANNER_ORIGIN||'').replace(/\/+$/,'');
  const choice=declared.startsWith('https://')?declared:current||PUBLIC_APP;
  return choice;
};
function userError(err:unknown):string{
  const message=err instanceof Error?err.message:String(err);
  if(message.includes('LOGIN_REQUIRED')||message.includes('يرجى تسجيل'))return 'تحتاج جلسة دخول نشطة لربط الهاتف.';
  if(message.includes('OWNER_PERMISSION'))return 'حساب المستخدم لا يملك صلاحية تشغيل كاشير.';
  if(message.includes('SESSION_EXPIRED'))return 'انتهت جلسة الربط؛ شغّل جلسة جديدة.';
  if(message.includes('HTTP_404')||message.includes('NOT_FOUND'))return 'خادم الباركود لم يُحدّث بعد. تحقق من نشر الخادم.';
  if(message.includes('LOCAL_SYNC_HTTP_TIMEOUT')||message.includes('Failed to fetch'))return 'الخادم غير متصل. سيُعاد الاتصال تلقائيًا.';
  return message;
}

export function RemoteBarcodeHub({onScan,enabled=true}:{
  onScan:(code:string)=>ScanResult;enabled?:boolean
}){
  const [open,setOpen]=useState(false);
  const [starting,setStarting]=useState(false);
  const [session,setSession]=useState<BridgeSession|null>(null);
  const [qr,setQr]=useState('');
  const [devices,setDevices]=useState<Device[]>([]);
  const [connected,setConnected]=useState<Record<string,boolean>>({});
  const [error,setError]=useState('');
  const [serverOnline,setServerOnline]=useState(false);
  const [lastScan,setLastScan]=useState('');
  const sessionRef=useRef<BridgeSession|null>(null);
  const onScanRef=useRef(onScan);onScanRef.current=onScan;
  const enabledRef=useRef(enabled);enabledRef.current=enabled;
  const cursorRef=useRef(0);
  const seenRef=useRef(new Map<string,ScanResult>());
  const peersRef=useRef(new Map<string,Peer>());
  const stoppedRef=useRef(false);

  const link=useMemo(()=>{
    if(!session)return '';
    const fragment=new URLSearchParams({
      pair:session.pairCode,api:publicSyncApiUrl()
    });
    return localAppOrigin()+'/barcode-remote.html#'+fragment.toString();
  },[session]);

  useEffect(()=>{
    let alive=true;
    if(!link){setQr('');return;}
    void QRCode.toDataURL(link,{width:250,margin:1,errorCorrectionLevel:'M'})
      .then(value=>{if(alive)setQr(value);})
      .catch(()=>{if(alive)setQr('');});
    return ()=>{alive=false;};
  },[link]);

  const closePeers=useCallback(()=>{
    for(const peer of peersRef.current.values()){
      try{peer.channel.close();}catch{}
      try{peer.pc.close();}catch{}
    }
    peersRef.current.clear();
    setConnected({});
  },[]);
  const sendOwner=useCallback(async(action:string,details:object)=>{
    const current=sessionRef.current;
    if(!current)return;
    return ownerApi(action,{sessionId:current.sessionId,...details});
  },[]);

  const handleScan=useCallback(async (deviceId:string,id:string,code:string,channel?:RTCDataChannel)=>{
    if(!/^[A-Za-z0-9_-]{12,110}$/.test(id)||!code||code.length>128)return;
    const key=deviceId+':'+id;
    let result=seenRef.current.get(key);
    if(!result){
      try{
        result=enabledRef.current
          ?onScanRef.current(code)
          :{ok:false,error:'الكاشير مشغول أو غير جاهز لاستقبال الأصناف.'};
      }catch{result={ok:false,error:'تعذر إضافة الصنف، يرجى إعادة المحاولة.'};}
      seenRef.current.set(key,result);
      if(seenRef.current.size>MAX_SEEN)seenRef.current.delete(seenRef.current.keys().next().value!);
    }
    setLastScan((result.ok?'✓ ':'× ')+(result.itemName||code));
    if(channel?.readyState==='open'){
      try{channel.send(JSON.stringify({type:'ack',scanId:id,ok:result.ok,
        itemName:result.itemName||'',error:result.error||''}));}catch{}
    }else{
      await sendOwner('ack',{deviceId,scanId:id,ok:result.ok,itemName:result.itemName||''}).catch(()=>{});
    }
  },[sendOwner]);

  const applySignal=useCallback(async(deviceId:string,payload:RTCSignal)=>{
    const peer=peersRef.current.get(deviceId);
    if(!peer||!payload)return;
    try{
      if(payload.type==='answer'&&typeof payload.sdp==='string'){
        await peer.pc.setRemoteDescription({type:'answer',sdp:payload.sdp});
        for(const candidate of peer.pending)await peer.pc.addIceCandidate(candidate).catch(()=>{});
        peer.pending=[];
      }else if(payload.type==='candidate'&&payload.candidate){
        const candidate=JSON.parse(payload.candidate) as RTCIceCandidateInit;
        if(peer.pc.remoteDescription)await peer.pc.addIceCandidate(candidate);
        else peer.pending.push(candidate);
      }
    }catch(err){console.warn('Remote barcode peer negotiation failed',err);}
  },[]);

  const establishPeer=useCallback(async(deviceId:string)=>{
    if(typeof RTCPeerConnection==='undefined'||peersRef.current.has(deviceId))return;
    try{
      // No external STUN/TURN services: direct host ICE candidates prefer LAN.
      const pc=new RTCPeerConnection({iceServers:[]});
      const channel=pc.createDataChannel('lobnan-barcode',{ordered:true});
      const peer:Peer={pc,channel,pending:[]};
      peersRef.current.set(deviceId,peer);
      pc.onicecandidate=event=>{
        if(!event.candidate)return;
        void sendOwner('signal',{deviceId,payload:{type:'candidate',
          candidate:JSON.stringify(event.candidate.toJSON())}}).catch(()=>{});
      };
      pc.onconnectionstatechange=()=>{
        const ready=pc.connectionState==='connected'&&channel.readyState==='open';
        setConnected(prev=>({...prev,[deviceId]:ready}));
      };
      channel.onopen=()=>setConnected(prev=>({...prev,[deviceId]:true}));
      channel.onclose=()=>setConnected(prev=>({...prev,[deviceId]:false}));
      channel.onmessage=event=>{
        try{
          const data=JSON.parse(event.data);
          if(data?.type==='scan'&&typeof data.scanId==='string'&&typeof data.code==='string')
            void handleScan(deviceId,data.scanId,data.code,channel);
        }catch{}
      };
      const offer=await pc.createOffer();
      await pc.setLocalDescription(offer);
      await sendOwner('signal',{deviceId,payload:{type:'offer',sdp:offer.sdp||''}});
    }catch(err){console.warn('LAN peer unavailable, secure relay remains active',err);}
  },[handleScan,sendOwner]);

  const start=useCallback(async()=>{
    if(starting||sessionRef.current)return;
    setStarting(true);setError('');
    stoppedRef.current=false;
    try{
      const data=await ownerApi<BridgeSession>('start',{});
      sessionRef.current=data;setSession(data);
      setDevices([]);setServerOnline(true);
      seenRef.current.clear();cursorRef.current=0;
    }catch(err){setError(userError(err));}
    finally{setStarting(false);}
  },[starting]);

  const stop=useCallback(async()=>{
    const previous=sessionRef.current;
    stoppedRef.current=true;
    sessionRef.current=null;
    setSession(null);setDevices([]);setServerOnline(false);setQr('');
    setLastScan('');cursorRef.current=0;seenRef.current.clear();closePeers();
    if(previous)await ownerApi('close',{sessionId:previous.sessionId}).catch(()=>{});
  },[closePeers]);

  const refresh=async()=>{
    setError('');
    try{
      const value=await sendOwner('refresh',{}) as BridgeSession|undefined;
      if(value&&sessionRef.current){
        const next={...sessionRef.current,...value};
        sessionRef.current=next;setSession(next);
      }
    }catch(err){setError(userError(err));}
  };

  useEffect(()=>{
    if(!session)return;
    let closed=false;
    let timer:number|undefined;
    const poll=async()=>{
      if(closed||!sessionRef.current)return;
      let nextDelay=900;
      try{
        const cursor=cursorRef.current;
        const data=await ownerApi<{
          events:ServerEvent[];devices:Device[];expiresAt:number
        }>('events?sessionId='+encodeURIComponent(session.sessionId)+'&cursor='+cursor);
        if(closed||sessionRef.current?.sessionId!==session.sessionId)return;
        setServerOnline(true);setError('');
        setDevices(data.devices);
        for(const event of data.events){
          if(event.kind==='joined')void establishPeer(event.deviceId);
          if(event.kind==='signal'&&event.payload)
            await applySignal(event.deviceId,event.payload);
          if(event.kind==='scan'&&event.code&&event.scanId)
            await handleScan(event.deviceId,event.scanId,event.code);
          if(event.kind==='left'){
            const peer=peersRef.current.get(event.deviceId);
            peer?.channel.close();peer?.pc.close();peersRef.current.delete(event.deviceId);
          }
          cursorRef.current=Math.max(cursorRef.current,event.seq);
        }
      }catch(err){
        if(closed)return;
        nextDelay=2400;
        setServerOnline(false);
        setError(userError(err));
        if(String(err).includes('SESSION_EXPIRED')){
          closePeers();sessionRef.current=null;setSession(null);return;
        }
      }
      if(!closed)timer=window.setTimeout(poll,nextDelay);
    };
    void poll();
    return()=>{closed=true;if(timer)window.clearTimeout(timer);};
  // Deliberately stable per session; asynchronous callbacks use refs.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[session?.sessionId,handleScan,applySignal,establishPeer,closePeers]);

  useEffect(()=>()=>{
    const current=sessionRef.current;
    stoppedRef.current=true;
    closePeers();
    if(current&&getCurrentSessionToken()){
      // The owner may have navigated away without pressing Stop.
      void ownerApi('close',{sessionId:current.sessionId}).catch(()=>{});
    }
  },[closePeers]);

  const show=()=>{
    setOpen(true);
    if(!sessionRef.current)void start();
  };
  const canPair=secureLoginEnabled()&&Boolean(getCurrentSessionToken());
  return <>
    <button type="button" onClick={show}
      data-pos-remote-barcode-trigger
      title="ربط كاميرا الهاتف بالكاشير عبر رمز QR دون تثبيت برنامج"
      className={'shrink-0 flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-bold shadow-sm '+
        (session?'bg-emerald-700 text-white border-emerald-800':'bg-white text-[#1f4a7c] border-[#9bb1cb] hover:bg-blue-50')}>
      <Smartphone className="w-4 h-4"/>
      <span>ماسح الهاتف</span>
      {session&&<span className="rounded bg-white/20 px-1">{devices.length}</span>}
    </button>
    {open&&createPortal(
      <div className="fixed inset-0 z-[250] bg-slate-950/65 flex items-center justify-center p-3"
        dir="rtl" onMouseDown={e=>{if(e.target===e.currentTarget)setOpen(false);}}>
        <div role="dialog" aria-modal="true" aria-labelledby="remote-barcode-title"
          className="bg-white text-slate-900 w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-xl shadow-2xl border border-slate-300 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <h3 id="remote-barcode-title" className="text-base font-black flex items-center gap-2"><Smartphone className="w-5 h-5"/> مركز قراءة الباركود — ربط الهاتف</h3>
            <button type="button" aria-label="إغلاق الإعدادات" onClick={()=>setOpen(false)}
              className="rounded p-1 hover:bg-slate-100"><X className="w-5 h-5"/></button>
          </div>
          {!session&&<div className="text-sm text-slate-600 space-y-2">
            افتح كاميرا الهاتف وامسح رمز الربط. ستفتح صفحة الماسح في المتصفح، دون تثبيت تطبيق.
            <button type="button" disabled={!canPair||starting} onClick={()=>void start()}
              className="block w-full rounded-lg bg-blue-700 text-white font-black p-2 disabled:opacity-50">
              {starting?'جارٍ إنشاء جلسة الربط…':'إنشاء رمز ربط آمن'}
            </button>
          </div>}
          {session&&<>
            <div className="flex flex-col items-center gap-2">
              {qr?<img src={qr} alt="رمز QR لربط كاميرا الهاتف بالكاشير" className="w-[205px] h-[205px] border border-slate-200 rounded-lg" />:
                <p>يمكن نسخ رابط الماسح إذا تعذر عرض رمز QR.</p>}
              <p className="text-xs text-center text-slate-600">يمكن ربط حتى 8 هواتف. الرمز مؤقت ولا يمنح أي صلاحية للحسابات.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button type="button" onClick={()=>void refresh()}
                  className="rounded-lg bg-blue-50 border border-blue-300 px-2 py-1.5 text-blue-800 font-bold text-xs flex items-center gap-1"><RefreshCw className="w-4 h-4"/> تجديد رمز الربط</button>
                <button type="button" onClick={()=>void navigator.clipboard?.writeText(link)}
                  className="rounded-lg bg-slate-50 border border-slate-300 px-2 py-1.5 font-bold text-xs flex items-center gap-1"><Copy className="w-4 h-4"/> نسخ رابط الهاتف</button>
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 space-y-1">
              <p className="text-xs font-bold flex items-center gap-1">
                <ShieldCheck className="w-4 h-4 text-emerald-700"/> {serverOnline?'الخادم الآمن متصل':'جاري إعادة الاتصال بالخادم'}
              </p>
              <p className="text-[11px] text-slate-600 flex items-start gap-1">
                <Wifi className="w-4 h-4 shrink-0"/> اتصال محلي مباشر عند توافر WebRTC، مع احتياطي عبر الإنترنت. اتصال الشبكة المحلية دون أي إنترنت يتطلب تهيئة مسبقة للرابط الآمن.
              </p>
            </div>
            <div className="space-y-1">
              <h4 className="font-black text-sm">الهواتف المرتبطة ({devices.length})</h4>
              {devices.length===0&&<p className="text-sm text-slate-500">لم يرتبط أي هاتف بعد.</p>}
              {devices.map(device=><div key={device.id} className="flex items-center justify-between gap-2 border border-slate-200 rounded-lg p-2">
                <span className="text-xs flex items-center gap-1 font-bold">
                  <Smartphone className="w-4 h-4"/> {device.name}
                  {connected[device.id]?<span className="text-emerald-700 flex items-center gap-0.5"><Wifi className="w-3 h-3"/> محلي</span>:
                    <span className="text-blue-700 flex items-center gap-0.5"><Globe className="w-3 h-3"/> عبر الخادم</span>}
                </span>
                <button type="button" className="text-xs text-rose-700 font-bold border rounded px-2 py-1"
                  onClick={()=>void sendOwner('revoke',{deviceId:device.id}).then(()=>setDevices(a=>a.filter(d=>d.id!==device.id))).catch(err=>setError(userError(err)))}>
                  فصل الهاتف
                </button>
              </div>)}
            </div>
            {lastScan&&<p role="status" className="rounded-lg bg-slate-100 text-sm px-2 py-1">آخر قراءة: {lastScan}</p>}
            <button type="button" onClick={()=>void stop()}
              className="w-full rounded-lg bg-rose-700 text-white p-2 font-black flex items-center justify-center gap-1"><Power className="w-4 h-4"/> إيقاف الربط وفصل جميع الهواتف</button>
          </>}
          {error&&<p role="alert" className="text-xs bg-rose-50 text-rose-900 border border-rose-200 rounded p-2">{error}</p>}
          {!canPair&&<p className="text-xs text-amber-800">هذه الوظيفة تحتاج تسجيل الدخول في خادم المزامنة الآمن.</p>}
        </div>
      </div>,document.body)}
  </>;
}
