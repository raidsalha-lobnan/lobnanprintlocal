import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import QRCode from 'qrcode';
import {QrCode,Smartphone,Wifi,Globe,Link2,RefreshCw,X,Copy,Power,ShieldCheck} from 'lucide-react';
import {authHeaders,getCurrentSessionToken,publicSyncApiUrl,secureLoginEnabled} from '../../services/secureAuth';
import {fetchWithSyncDeadline} from '../../sync-next/requestDeadline';
import {findVerifiedScannerHost,scannerHostAuthorizedByServer,scannerAutoCandidates,scannerOriginCandidates,
  scannerPairLink,SCANNER_ORIGIN_SETTING,verifyScannerHost} from '../../utils/scannerHostConfig';

type ServerEvent={seq:number;kind:'joined'|'left'|'scan'|'signal';deviceId:string;scanId?:string;code?:string;payload?:RTCSignal;name?:string};
type RTCSignal={type:'offer'|'answer'|'candidate';sdp?:string;candidate?:string};
type Device={id:string;name:string;lastSeen:number;trustedDeviceId?:string|null};
type TrustedDevice={id:string;name:string;createdAt:string;lastSeen:string};
const AUTO_SCANNER_KEY='lobnan_phone_scanner_auto_start_v1';
type BridgeSession={sessionId:string;pairCode:string;pairExpires:number;expiresAt:number;scannerOrigins?:string[];scannerPreferredOrigin?:string};
type ScanResult={ok:boolean;itemName?:string;error?:string};
type Peer={pc:RTCPeerConnection;channel:RTCDataChannel;pending:RTCIceCandidateInit[]};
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
/** A URL is only a candidate until the scanner's actual page is verified. */
function scannerOriginError(code:string):string {
  if(code==='SCANNER_HOST_HTTPS_REQUIRED')
    return 'أدخل عنوان واجهة البرنامج يبدأ بـ https:// دون مسار أو رقم QR.';
  if(code==='SCANNER_HOST_ACCOUNTING_APP')
    return 'الرابط يعرض شاشة البرنامج الرئيسية بدل الماسح. انشر صفحة barcode-remote.html على هذا الموقع.';
  if(code==='SCANNER_HOST_FETCH_UNAVAILABLE')
    return 'تعذر فحص صفحة الماسح. تحقق من HTTPS واتصال الموقع وإتاحة CORS لصفحة الماسح.';
  if(code==='SCANNER_HOST_REDIRECTED')
    return 'الموقع يعيد توجيه صفحة الماسح إلى عنوان مختلف. صحح إعدادات الاستضافة.';
  if(code==='SCANNER_HOST_NOT_CONFIGURED')
    return 'لم يُحدَّد رابط ويب صالح. أضف عنوان الموقع الذي يستضيف صفحة الماسح ثم اضغط «فحص الرابط».';
  return 'صفحة الماسح غير جاهزة على هذا الرابط ('+code+').';
}
function savedScannerOrigin():string {
  try{return localStorage.getItem(SCANNER_ORIGIN_SETTING)||'';}catch{return '';}
}

/** Desktop `file://` has no web origin: start with the installer build's
 * configurable deployment URL, while allowing a saved operator override.
 * Both sources still require live HTTPS scanner-page verification. */
function initialScannerOrigin():string {
  const configured=String(import.meta.env.VITE_PUBLIC_SCANNER_ORIGIN||'');
  const current=window.location.protocol==='https:'?window.location.origin:'';
  return scannerOriginCandidates({
    saved:savedScannerOrigin(),current,configured
  })[0]||'';
}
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
  const [trustedDevices,setTrustedDevices]=useState<TrustedDevice[]>([]);
  const [connected,setConnected]=useState<Record<string,boolean>>({});
  const [error,setError]=useState('');
  const [serverOnline,setServerOnline]=useState(false);
  const [lastScan,setLastScan]=useState('');
  const [scannerOrigin,setScannerOrigin]=useState('');
  const [scannerOriginInput,setScannerOriginInput]=useState(initialScannerOrigin);
  const [scannerCheck,setScannerCheck]=useState<'idle'|'checking'|'verified'|'failed'>('idle');
  const [scannerCheckMessage,setScannerCheckMessage]=useState('');
  const [suggestedOrigins,setSuggestedOrigins]=useState<string[]>([]);
  const sessionRef=useRef<BridgeSession|null>(null);
  const onScanRef=useRef(onScan);onScanRef.current=onScan;
  const enabledRef=useRef(enabled);enabledRef.current=enabled;
  const cursorRef=useRef(0);
  const seenRef=useRef(new Map<string,ScanResult>());
  const peersRef=useRef(new Map<string,Peer>());
  const stoppedRef=useRef(false);
  const siteVerificationGenerationRef=useRef(0);

  const link=useMemo(()=>{
    if(!session||!scannerOrigin)return '';
    try{return scannerPairLink(scannerOrigin,session.pairCode,publicSyncApiUrl());}
    catch{return '';}
  },[session,scannerOrigin]);

  useEffect(()=>{
    let alive=true;
    if(!link){setQr('');return;}
    void QRCode.toDataURL(link,{width:250,margin:1,errorCorrectionLevel:'M'})
      .then(value=>{if(alive)setQr(value);})
      .catch(()=>{if(alive)setQr('');});
    return ()=>{alive=false;};
  },[link]);

  const refreshTrusted=useCallback(async()=>{
    if(!secureLoginEnabled()||!getCurrentSessionToken())return;
    try{
      const response=await ownerApi<{devices:TrustedDevice[]}>('trusted');
      setTrustedDevices(response.devices);
    }catch{/* Older API versions may not support trusted phones yet. */}
  },[]);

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

  const verifyAndSaveScannerOrigin=useCallback(async()=>{
    // Configuration changes never publish a QR until the new host is probed.
    const generation=++siteVerificationGenerationRef.current;
    setScannerOrigin('');
    setScannerCheck('checking');
    setScannerCheckMessage('');
    const result=await verifyScannerHost(scannerOriginInput);
    if(generation!==siteVerificationGenerationRef.current)return;
    if(!result.valid){
      setScannerCheck('failed');
      setScannerCheckMessage(scannerOriginError(result.reason));
      return;
    }
    if(!scannerHostAuthorizedByServer(result.origin,sessionRef.current?.scannerOrigins)){
      setScannerCheck('failed');
      setScannerCheckMessage('صفحة الماسح موجودة، لكن نطاقها غير مسموح به في إعدادات خادم المزامنة. أضف العنوان إلى SYNC_ALLOWED_ORIGINS ثم أعد تشغيل الخادم.');
      return;
    }
    try{localStorage.setItem(SCANNER_ORIGIN_SETTING,result.origin);}catch{}
    setScannerOriginInput(result.origin);
    setScannerOrigin(result.origin);
    setScannerCheck('verified');
    setScannerCheckMessage('تم التأكد من صفحة الماسح على هذا العنوان.');
    // A temporary QR code may have expired while the user set the domain.
    const existing=sessionRef.current;
    if(existing&&existing.pairExpires<Date.now()){
      try{
        const refreshed=await sendOwner('refresh',{}) as BridgeSession|undefined;
        if(refreshed&&sessionRef.current?.sessionId===existing.sessionId){
          const next={...sessionRef.current,...refreshed};
          sessionRef.current=next;setSession(next);
        }
      }catch(err){setError(userError(err));}
    }
  },[scannerOriginInput,sendOwner]);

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
    const generation=++siteVerificationGenerationRef.current;
    setScannerCheck('checking');setScannerCheckMessage('');
    setScannerOrigin('');
    stoppedRef.current=false;
    try{
      const data=await ownerApi<BridgeSession>('start',{});
      sessionRef.current=data;setSession(data);
      setDevices([]);setServerOnline(true);
      try{localStorage.setItem(AUTO_SCANNER_KEY,'1');}catch{}
      seenRef.current.clear();cursorRef.current=0;

      // Browser: current HTTPS deployment. Windows: ask the authenticated
      // API for its primary published frontend; build configuration is a
      // fallback until the API has been upgraded. User choice is respected.
      // The relay only offers approved origins and every page is live-probed.
      const saved=savedScannerOrigin();
      const current=window.location.protocol==='https:'?window.location.origin:'';
      const configured=String(import.meta.env.VITE_PUBLIC_SCANNER_ORIGIN||'');
      const servers=scannerOriginCandidates({serverOrigins:data.scannerOrigins||[]});
      setSuggestedOrigins(servers);
      const candidates=scannerAutoCandidates({
        saved,current,configured,
        serverPreferred:data.scannerPreferredOrigin||'',
        serverOrigins:data.scannerOrigins
      });
      if(candidates.length>0&&!saved&&!current)
        setScannerOriginInput(candidates[0]);
      const verified=await findVerifiedScannerHost(candidates);
      if(sessionRef.current?.sessionId!==data.sessionId||
         generation!==siteVerificationGenerationRef.current)return;
      if(verified.valid&&scannerHostAuthorizedByServer(verified.origin,data.scannerOrigins)){
        setScannerOrigin(verified.origin);setScannerOriginInput(verified.origin);
        setScannerCheck('verified');
        setScannerCheckMessage('صفحة الماسح متاحة وجاهزة على العنوان المحدد.');
      }else{
        setScannerCheck('failed');
        setScannerCheckMessage(verified.valid
          ?'هذا الموقع ليس ضمن نطاقات SYNC_ALLOWED_ORIGINS المسموح بها على الخادم.'
          :scannerOriginError(verified.reason));
      }
    }catch(err){setError(userError(err));setScannerCheck('failed');}
    finally{setStarting(false);}
  },[starting]);

  const stop=useCallback(async()=>{
    const previous=sessionRef.current;
    stoppedRef.current=true;
    try{localStorage.setItem(AUTO_SCANNER_KEY,'0');}catch{}
    sessionRef.current=null;
    setSession(null);setDevices([]);setServerOnline(false);setQr('');
    siteVerificationGenerationRef.current++;
    setScannerOrigin('');setScannerCheck('idle');setScannerCheckMessage('');
    setSuggestedOrigins([]);
    setLastScan('');cursorRef.current=0;seenRef.current.clear();closePeers();
    if(previous)await ownerApi('close',{sessionId:previous.sessionId}).catch(()=>{});
  },[closePeers]);

  const refresh=async()=>{
    setError('');
    const generation=++siteVerificationGenerationRef.current;
    setScannerCheck('checking');
    const checked=await verifyScannerHost(scannerOrigin);
    if(generation!==siteVerificationGenerationRef.current)return;
    if(!checked.valid||!scannerHostAuthorizedByServer(checked.origin,sessionRef.current?.scannerOrigins)){
      setScannerOrigin('');
      setScannerCheck('failed');
      setScannerCheckMessage(checked.valid
        ?'نطاق الماسح غير مسموح به في خادم المزامنة.'
        :scannerOriginError(checked.reason));
      return;
    }
    setScannerCheck('verified');
    setScannerCheckMessage('تم التحقق من رابط الماسح.');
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
          if(event.kind==='joined'){
            void establishPeer(event.deviceId);
            void refreshTrusted();
          }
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

  useEffect(()=>{
    if(!enabled)return;
    const reconnect=()=>{
      try{
        if(localStorage.getItem(AUTO_SCANNER_KEY)==='1'&&!sessionRef.current&&
          !starting&&secureLoginEnabled()&&getCurrentSessionToken())void start();
      }catch{}
    };
    reconnect();
    const timer=window.setInterval(reconnect,5000);
    return()=>window.clearInterval(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[enabled,starting,start]);

  const show=()=>{
    setOpen(true);
    void refreshTrusted();
    if(!sessionRef.current)void start();
  };
  const canPair=secureLoginEnabled()&&Boolean(getCurrentSessionToken());
  return <>
    <button type="button" onClick={show}
      data-pos-remote-barcode-trigger
      title="ماسح الهاتف: اقتران لمرة واحدة وإعادة اتصال تلقائية"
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
          <section className="rounded-lg border border-blue-200 bg-blue-50/60 p-2 space-y-2">
            <label htmlFor="remote-scanner-origin" className="text-xs font-black text-slate-700">
              رابط واجهة البرنامج التي تستضيف ماسح الهاتف (قابل للتغيير)
            </label>
            <div className="flex flex-wrap gap-2">
              <input id="remote-scanner-origin" type="url" dir="ltr"
                autoComplete="url" spellCheck={false}
                value={scannerOriginInput}
                placeholder="https://your-app.example.com"
                onChange={e=>{
                  siteVerificationGenerationRef.current++;
                  setScannerOriginInput(e.target.value);
                  setScannerOrigin('');
                  setScannerCheck('idle');
                  setScannerCheckMessage('يجب التحقق من الرابط الجديد قبل إنشاء QR.');
                }}
                className="flex-1 min-w-[180px] p-2 rounded border border-slate-300 bg-white text-xs"/>
              <button type="button" onClick={()=>void verifyAndSaveScannerOrigin()}
                disabled={scannerCheck==='checking'}
                className="shrink-0 rounded-lg bg-blue-700 hover:bg-blue-800 text-white px-3 py-2 font-bold text-xs disabled:opacity-50">
                {scannerCheck==='checking'?'جارٍ فحص الرابط…':'فحص الرابط واعتماده'}
              </button>
            </div>
            {suggestedOrigins.length>0&&<div className="flex flex-wrap items-center gap-1 text-[11px]">
              <span className="font-bold text-slate-600">العناوين المسموح بها في إعدادات الخادم:</span>
              {suggestedOrigins.map(value=><button type="button" key={value}
                title="اختيار الرابط ثم التحقق من صفحة الماسح قبل إنشاء QR"
                onClick={()=>{
                  siteVerificationGenerationRef.current++;
                  setScannerOriginInput(value);setScannerOrigin('');
                  setScannerCheck('idle');
                  setScannerCheckMessage('تم اختيار العنوان. اضغط «فحص الرابط واعتماده».');
                }}
                className="rounded border border-blue-200 text-blue-900 bg-white px-1.5 py-1" dir="ltr">
                {value}
              </button>)}
            </div>}
            <p role="status" className={'text-[11px] '+(
              scannerCheck==='verified'?'text-emerald-800':
              scannerCheck==='failed'?'text-rose-800':'text-slate-600')}>
              {scannerCheckMessage||'يُكتشف الموقع تلقائيًا عند توفره؛ نسخة ويندوز تقبل ضبطه مرة واحدة والتحقق منه.'}
            </p>
          </section>
          {!session&&<div className="text-sm text-slate-600 space-y-2">
            امسح رمز الربط مرة واحدة ثم ثبّت صفحة الماسح على الشاشة الرئيسية. ستستعيد الهواتف الموثوقة اتصالها تلقائيًا.
            <button type="button" disabled={!canPair||starting} onClick={()=>void start()}
              className="block w-full rounded-lg bg-blue-700 text-white font-black p-2 disabled:opacity-50">
              {starting?'جارٍ إنشاء جلسة الربط…':'إنشاء رمز ربط آمن'}
            </button>
          </div>}
          {session&&<>
            <div className="flex flex-col items-center gap-2">
              {qr&&scannerCheck==='verified'?<img src={qr} alt="رمز QR لربط كاميرا الهاتف بالكاشير" className="w-[205px] h-[205px] border border-slate-200 rounded-lg" />:
                <p className="text-sm text-amber-900 font-bold text-center">لن يظهر QR حتى يتم التحقق من صفحة الماسح على الرابط المحدد.</p>}
              <p className="text-xs text-center text-slate-600">يمكن ربط حتى 8 هواتف. الرمز مؤقت ولا يمنح أي صلاحية للحسابات.</p>
              {scannerOrigin&&<p className="text-[11px] text-center text-blue-900 break-all" dir="ltr">
                {scannerOrigin+'/barcode-remote.html'}
              </p>}
              <div className="flex flex-wrap justify-center gap-2">
                <button type="button" disabled={!scannerOrigin||scannerCheck==='checking'} onClick={()=>void refresh()}
                  className="rounded-lg bg-blue-50 border border-blue-300 px-2 py-1.5 text-blue-800 font-bold text-xs flex items-center gap-1 disabled:opacity-50"><RefreshCw className="w-4 h-4"/> تجديد رمز الربط</button>
                <button type="button" disabled={!link||scannerCheck!=='verified'} onClick={()=>void navigator.clipboard?.writeText(link)}
                  className="rounded-lg bg-slate-50 border border-slate-300 px-2 py-1.5 font-bold text-xs flex items-center gap-1 disabled:opacity-50"><Copy className="w-4 h-4"/> نسخ رابط الهاتف</button>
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
                  onClick={()=>void sendOwner('revoke',{deviceId:device.id})
                    .then(()=>{setDevices(a=>a.filter(d=>d.id!==device.id));void refreshTrusted();})
                    .catch(err=>setError(userError(err)))}>
                  إلغاء اقتران الهاتف
                </button>
              </div>)}
            </div>
            {lastScan&&<p role="status" className="rounded-lg bg-slate-100 text-sm px-2 py-1">آخر قراءة: {lastScan}</p>}
            <button type="button" onClick={()=>void stop()}
              className="w-full rounded-lg bg-rose-700 text-white p-2 font-black flex items-center justify-center gap-1"><Power className="w-4 h-4"/> إيقاف الربط وفصل جميع الهواتف</button>
          </>}
          {canPair&&<section className="rounded-lg border border-slate-200 p-2 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-black text-sm">الهواتف الموثوقة المحفوظة ({trustedDevices.length})</h4>
              <button type="button" className="text-xs font-bold text-blue-700"
                onClick={()=>void refreshTrusted()}>تحديث القائمة</button>
            </div>
            <p className="text-xs text-slate-600">تبقى ثقة الهاتف محفوظة بعد إغلاق الكاشير وإعادة تشغيل الخادم. الإضافة إلى الفاتورة لا تتم إلا أثناء جلسة كاشير نشطة.</p>
            {trustedDevices.length===0&&<p className="text-xs text-slate-500">لا توجد هواتف محفوظة بعد.</p>}
            {trustedDevices.map(device=><div key={device.id}
              className="flex justify-between items-center gap-2 rounded border border-slate-200 p-2">
              <span className="text-xs font-bold">{device.name}</span>
              <button type="button" className="text-xs text-rose-700 font-bold"
                onClick={()=>{
                  if(!window.confirm('إلغاء ثقة هذا الهاتف ومنع اتصاله دون QR جديد؟'))return;
                  void ownerApi('forget',{trustedDeviceId:device.id})
                    .then(()=>void refreshTrusted())
                    .catch(err=>setError(userError(err)));
                }}>نسيان الجهاز</button>
            </div>)}
          </section>}
          {error&&<p role="alert" className="text-xs bg-rose-50 text-rose-900 border border-rose-200 rounded p-2">{error}</p>}
          {!canPair&&<p className="text-xs text-amber-800">هذه الوظيفة تحتاج تسجيل الدخول في خادم المزامنة الآمن.</p>}
        </div>
      </div>,document.body)}
  </>;
}
