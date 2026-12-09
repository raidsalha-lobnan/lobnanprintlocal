import React,{useCallback,useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Html5Qrcode,Html5QrcodeSupportedFormats} from 'html5-qrcode';
import {CameraBarcodeGate} from '../utils/barcodeScanPolicy';
import {BarcodeCameraSession,stopBarcodeVideoStream} from '../utils/barcodeCameraLifecycle';
import {readPhoneTrust,savePhoneTrust,forgetPhoneTrust,readPendingScans,
  savePendingScans,canAutoSendScan,MAX_OFFLINE_SCANS,StoredScan,PhoneTrust} from './scannerPersistence';
import './style.css';

type PhoneSession={
  sessionId:string;deviceId:string;deviceToken:string;expiresAt:number;ownerOnline:boolean
};
type RTCSignal={type:'offer'|'answer'|'candidate';sdp?:string;candidate?:string};
type DeviceEvent={seq:number;kind:'ack'|'signal';scanId?:string;ok?:boolean;itemName?:string;payload?:RTCSignal};
const formatError=(value:unknown):string=>{
  const message=value instanceof Error?value.message:String(value);
  const errors:Record<string,string>={
    BARCODE_PAIR_INVALID:'رمز الربط غير صالح. اطلب رمزًا جديدًا من الكاشير.',
    BARCODE_PAIR_EXPIRED:'انتهت صلاحية رمز الربط. أنشئ رمز QR جديدًا من الكاشير.',
    BARCODE_SESSION_EXPIRED:'انتهت جلسة الكاشير أو تم إيقاف الربط.',
    BARCODE_OWNER_OFFLINE:'الكاشير غير متصل؛ لن تُسجّل القراءة حتى يعود الاتصال.',
    BARCODE_DEVICE_UNAUTHORIZED:'تم فصل هذا الهاتف من الكاشير.',
    BARCODE_SCAN_RATE_LIMIT:'القراءة سريعة جدًا؛ أعد المحاولة بعد لحظة.',
    BARCODE_DEVICE_LIMIT:'وصل الكاشير إلى الحد الأقصى من الهواتف.',
    BARCODE_PAIR_RATE_LIMIT:'محاولات ربط كثيرة؛ أعد المحاولة بعد دقيقة.',
    BARCODE_TRUST_REVOKED:'ألغى الكاشير ثقة هذا الهاتف؛ يرجى الاقتران برمز QR جديد.',
    BARCODE_TRUST_INVALID:'اعتماد هذا الهاتف غير صالح؛ أعد الاقتران.',
    BARCODE_TRUST_LIMIT:'بلغت الأجهزة الموثوقة الحد الأقصى. احذف جهازًا قديمًا من الكاشير.',
    BARCODE_RESUME_RATE_LIMIT:'محاولات إعادة الاتصال كثيرة؛ ستتم المحاولة تلقائيًا.'
  };
  return errors[message]||'تعذر الاتصال: '+message;
};
const readPair=()=>{
  const params=new URLSearchParams(location.hash.replace(/^#/,''));
  const pair=params.get('pair')||'',api=params.get('api')||'';
  const safeApi=(()=>{try{
    const url=new URL(api);
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)return '';
    return url.origin;
  }catch{return '';}})();
  return {pair,safeApi};
};
const originalPair=readPair();
const initialTrust=readPhoneTrust();
const bridgeHeaders=(api:string):HeadersInit=>({
  'Content-Type':'application/json',
  ...(new URL(api).hostname.endsWith('.shares.zrok.io')?{'skip_zrok_interstitial':'1'}:{})
});
async function deviceApi<T>(api:string,action:string,body:object):Promise<T>{
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),10000);
  try{
    const response=await fetch(api+'/api/v1/barcode-bridge/device/'+action,{
      method:'POST',cache:'no-store',referrerPolicy:'no-referrer',
      headers:bridgeHeaders(api),body:JSON.stringify(body),signal:controller.signal
    });
    const result=await response.json().catch(()=>({code:'INVALID_SERVER_REPLY'}));
    if(!response.ok)throw Error(result?.code||'HTTP_'+response.status);
    return result as T;
  }finally{clearTimeout(timer);}
}
const joinLabel=()=>{
  try{const name=localStorage.getItem('lobnan_remote_scanner_label');if(name)return name.slice(0,48);}catch{}
  return 'هاتف الماسح';
};
function RemoteScanner(){
  const [session,setSession]=useState<PhoneSession|null>(null);
  const [trusted,setTrusted]=useState<PhoneTrust|null>(initialTrust);
  const trustedRef=useRef<PhoneTrust|null>(initialTrust);
  const [queue,setQueue]=useState<StoredScan[]>(()=>readPendingScans(initialTrust?.trustedDeviceId||''));
  const queueRef=useRef<StoredScan[]>(queue);
  const [installPrompt,setInstallPrompt]=useState<{prompt:()=>Promise<void>}|null>(null);
  const [name,setName]=useState(joinLabel);
  const [status,setStatus]=useState('جارٍ تجهيز اتصال الهاتف بالكاشير…');
  const [error,setError]=useState('');
  const [cameraError,setCameraError]=useState('');
  const [scanning,setScanning]=useState(false);
  const [cameraId,setCameraId]=useState('');
  const [cameras,setCameras]=useState<Array<{id:string;label:string}>>([]);
  const [torch,setTorch]=useState(false);
  const [torchSupported,setTorchSupported]=useState(false);
  const [manual,setManual]=useState('');
  const [lastCode,setLastCode]=useState('');
  const [lastItem,setLastItem]=useState('');
  const [count,setCount]=useState(0);
  const [online,setOnline]=useState(false);
  const [local,setLocal]=useState(false);
  const localRef=useRef(false);
  const [joining,setJoining]=useState(false);
  const joiningRef=useRef(false);
  const pairUsedRef=useRef(false);
  const onlineRef=useRef(false);
  const flushingRef=useRef(false);
  const sessionRef=useRef<PhoneSession|null>(null);
  const cameraRef=useRef<Html5Qrcode|null>(null);
  const cameraSessionRef=useRef(new BarcodeCameraSession());
  const startPromiseRef=useRef<Promise<void>>(Promise.resolve());
  const stopPromiseRef=useRef<Promise<void>>(Promise.resolve());
  const gateRef=useRef(new CameraBarcodeGate());
  const cursorRef=useRef(0);
  const peerRef=useRef<RTCPeerConnection|null>(null);
  const dataRef=useRef<RTCDataChannel|null>(null);
  const pendingCandidatesRef=useRef<RTCIceCandidateInit[]>([]);
  const pendingRef=useRef(new Map<string,{code:string;timer?:number}>());
  const mountedRef=useRef(true);
  const sendRef=useRef<(code:string,force?:boolean)=>void>(()=>{});
  const api=originalPair.safeApi||trusted?.api||'';
  const persistQueue=useCallback((items:StoredScan[]):boolean=>{
    const id=trustedRef.current?.trustedDeviceId||'';
    if(!savePendingScans(id,items))return false;
    queueRef.current=items;setQueue(items);
    return true;
  },[]);
  const post=useCallback(async<T,>(action:string,data:object):Promise<T>=>{
    const session=sessionRef.current;
    if(!session)throw Error('BARCODE_SESSION_EXPIRED');
    return deviceApi<T>(api,action,{
      sessionId:session.sessionId,deviceId:session.deviceId,
      deviceToken:session.deviceToken,...data
    });
  },[api]);

  const markAck=useCallback((scanId:string,ok:boolean,itemName='')=>{
    const pending=pendingRef.current.get(scanId);
    if(pending?.timer)window.clearTimeout(pending.timer);
    pendingRef.current.delete(scanId);
    const stored=queueRef.current.find(item=>item.id===scanId);
    if(!pending&&!stored)return;
    if(stored)persistQueue(queueRef.current.filter(item=>item.id!==scanId));
    if(ok){
      setCount(n=>n+1);
      setLastItem(itemName||stored?.code||pending?.code||'');
      setStatus('تمت إضافة الصنف إلى فاتورة الكمبيوتر ✓');
      setError('');
      try{navigator.vibrate?.(35);}catch{}
    }else{
      setError('لم يعتمد الكاشير هذه القراءة. راجع الصنف والفاتورة قبل إعادة مسحه.');
      setStatus('لم تُضف القطعة إلى الفاتورة');
    }
  },[persistQueue]);

  const flushQueue=useCallback(async()=>{
    if(flushingRef.current||!sessionRef.current||
       (!onlineRef.current&&!localRef.current))return;
    flushingRef.current=true;
    try{
      for(const item of [...queueRef.current]){
        const active=sessionRef.current;
        if(!active||(!onlineRef.current&&!localRef.current))break;
        if(!canAutoSendScan(item,active.sessionId,active.deviceId))continue;
        const next={...item,phase:'sent' as const,sessionId:active.sessionId,
          deviceId:active.deviceId,attemptAt:Date.now()};
        if(!persistQueue(queueRef.current.map(v=>v.id===item.id?next:v))){
          setError('تعذر حفظ قائمة القراءات على الهاتف. تحقق من مساحة التخزين.');
          break;
        }
        try{
          await deviceApi<{accepted:boolean}>(api,'scan',{
            sessionId:active.sessionId,deviceId:active.deviceId,
            deviceToken:active.deviceToken,scanId:item.id,code:item.code
          });
          setStatus('تم إرسال القراءة؛ بانتظار تأكيد الكاشير…');
        }catch(err){
          const direct=dataRef.current;
          if(direct?.readyState==='open'){
            try{direct.send(JSON.stringify({type:'scan',scanId:item.id,code:item.code}));}
            catch{setError(formatError(err));break;}
          }else{
            if(String(err).includes('BARCODE_SESSION_EXPIRED')||
               String(err).includes('BARCODE_DEVICE_UNAUTHORIZED')){
              sessionRef.current=null;setSession(null);setOnline(false);onlineRef.current=false;
              setStatus('انتهت الجلسة؛ ستتم إعادة الاتصال تلقائيًا.');
            }
            break; // Preserve the same scanId; never assume an HTTP timeout means rejection.
          }
        }
        await new Promise(resolve=>setTimeout(resolve,160));
      }
    }finally{flushingRef.current=false;}
  },[api,persistQueue]);

  const sendCode=useCallback((raw:string,force=false)=>{
    const code=raw.trim();
    if(!trustedRef.current||!code||code.length>128||/[\\x00-\\x1f\\x7f]/.test(code))return;
    if(!force&&!gateRef.current.accept(code))return;
    if(queueRef.current.length>=MAX_OFFLINE_SCANS){
      setError('وصلت القراءات المحفوظة إلى الحد الأقصى. أعد الاتصال أو راجع القائمة أولًا.');
      return;
    }
    const item:StoredScan={id:crypto.randomUUID(),code,createdAt:Date.now(),phase:'queued'};
    if(!persistQueue([...queueRef.current,item])){
      setError('تعذر حفظ الباركود محليًا؛ لن نرسله دون حفظه لتجنّب فقدان القراءة.');
      return;
    }
    setLastCode(code);setError('');
    if(sessionRef.current&&(onlineRef.current||localRef.current)){
      setStatus('تم حفظ القراءة، ويجري إرسالها إلى الكاشير…');
      void flushQueue();
    }else{
      setStatus('تم حفظ الباركود دون اتصال؛ سيرسل تلقائيًا عند عودة الكاشير.');
    }
  },[flushQueue,persistQueue]);
  sendRef.current=sendCode;

  const stopCamera=useCallback(async()=>{
    cameraSessionRef.current.invalidate();
    gateRef.current.reset();
    const scanner=cameraRef.current;cameraRef.current=null;
    if(!scanner){if(mountedRef.current)setScanning(false);return;}
    const release=(async()=>{
      const video=document.getElementById('remote-camera-viewport')?.querySelector('video');
      const stream=video&&typeof MediaStream!=='undefined'&&video.srcObject instanceof MediaStream?video.srcObject:null;
      try{if(scanner.isScanning)await scanner.stop();}
      catch{}
      finally{
        stopBarcodeVideoStream(stream);
        if(video&&video.srcObject===stream)video.srcObject=null;
        try{await scanner.clear();}catch{}
      }
    })();
    stopPromiseRef.current=release;
    await release;
    if(mountedRef.current){setScanning(false);setTorch(false);setTorchSupported(false);}
  },[]);

  const startCamera=useCallback(async(id?:string)=>{
    const generation=cameraSessionRef.current.begin();
    const previous=startPromiseRef.current;
    const start=(async()=>{
      await previous.catch(()=>{});
      await stopPromiseRef.current.catch(()=>{});
      if(!cameraSessionRef.current.isCurrent(generation)||(!sessionRef.current&&!trustedRef.current))return;
      await stopCamera();
      // stopCamera invalidates old generations; own this new acquisition.
      const current=cameraSessionRef.current.begin();
      const valid=()=>cameraSessionRef.current.isCurrent(current)&&mountedRef.current&&!!(sessionRef.current||trustedRef.current);
      if(!valid())return;
      if(!window.isSecureContext){
        setCameraError('الكاميرا تحتاج صفحة HTTPS آمنة. افتح الرابط من رمز QR على الكاشير.');
        return;
      }
      setCameraError('');
      let scanner:Html5Qrcode|null=null;
      try{
        scanner=new Html5Qrcode('remote-camera-viewport',{
          verbose:false,
          formatsToSupport:[
            Html5QrcodeSupportedFormats.EAN_13,Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.CODE_128,Html5QrcodeSupportedFormats.CODE_39,
            Html5QrcodeSupportedFormats.CODE_93,Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.UPC_E,Html5QrcodeSupportedFormats.ITF,
            Html5QrcodeSupportedFormats.CODABAR,Html5QrcodeSupportedFormats.QR_CODE,
            Html5QrcodeSupportedFormats.DATA_MATRIX
          ],
          experimentalFeatures:{useBarCodeDetectorIfSupported:true}
        });
        cameraRef.current=scanner;
        const config={fps:15,disableFlip:false};
        const decoded=(value:string)=>{if(valid())sendRef.current(value);};
        try{
          await scanner.start(id||{facingMode:'environment'},config,decoded,()=>{});
        }catch(error){
          if(id)await scanner.start({facingMode:'environment'},config,decoded,()=>{});
          else await scanner.start({facingMode:'user'},config,decoded,()=>{});
        }
        if(!valid()){await stopCamera();return;}
        setScanning(true);
        try{
          const device=scanner.getRunningTrackSettings()?.deviceId;
          if(device)setCameraId(device);
          setTorchSupported(Boolean((scanner.getRunningTrackCapabilities() as {torch?:boolean})?.torch));
        }catch{}
        void Html5Qrcode.getCameras().then(devices=>{
          if(valid())setCameras(devices.map((d,i)=>({id:d.id,label:d.label||'الكاميرا '+(i+1)})));
        }).catch(()=>{});
      }catch(err){
        if(!valid())return;
        const message=String(err);
        setCameraError(message.includes('NotAllowed')?'فعّل إذن الكاميرا من المتصفح ثم أعد المحاولة.':
          message.includes('NotReadable')?'الكاميرا مستخدمة في تطبيق آخر. أغلق التطبيق الآخر أو اختر كاميرا مختلفة.':
          'تعذر فتح الكاميرا. يمكنك إدخال الباركود يدويًا أو اختيار كاميرا أخرى.');
        await stopCamera();
      }
    })();
    startPromiseRef.current=start;
    await start;
  },[stopCamera]);

  const signal=useCallback(async(payload:RTCSignal)=>{
    await post('signal',{payload});
  },[post]);

  const receiveSignal=useCallback(async(payload:RTCSignal)=>{
    if(typeof RTCPeerConnection==='undefined')return;
    try{
      if(payload.type==='offer'){
        peerRef.current?.close();
        const pc=new RTCPeerConnection({iceServers:[]});
        peerRef.current=pc; // Retain early ICE candidates received before the offer.
        pc.onicecandidate=event=>{
          if(event.candidate)void signal({type:'candidate',candidate:JSON.stringify(event.candidate.toJSON())}).catch(()=>{});
        };
        pc.ondatachannel=event=>{
          const channel=event.channel;
          dataRef.current=channel;
          channel.onopen=()=>{localRef.current=true;setLocal(true);setError('');};
          channel.onclose=()=>{dataRef.current=null;localRef.current=false;setLocal(false);};
          channel.onmessage=e=>{
            try{const message=JSON.parse(e.data);
              if(message?.type==='ack')markAck(message.scanId,message.ok,message.itemName);
            }catch{}
          };
        };
        pc.onconnectionstatechange=()=>{const active=pc.connectionState==='connected'&&dataRef.current?.readyState==='open';localRef.current=active;setLocal(active);};
        await pc.setRemoteDescription({type:'offer',sdp:payload.sdp});
        for(const early of pendingCandidatesRef.current.splice(0))
          await pc.addIceCandidate(early).catch(()=>{});
        const answer=await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await signal({type:'answer',sdp:answer.sdp||''});
      }else if(payload.type==='candidate'&&payload.candidate){
        const candidate=JSON.parse(payload.candidate) as RTCIceCandidateInit;
        const pc=peerRef.current;
        if(!pc){pendingCandidatesRef.current.push(candidate);return;}
        if(pc.remoteDescription)await pc.addIceCandidate(candidate);
        else pendingCandidatesRef.current.push(candidate);
        if(pc.remoteDescription&&pendingCandidatesRef.current.length){
          const waiting=pendingCandidatesRef.current.splice(0);
          for(const item of waiting)await pc.addIceCandidate(item).catch(()=>{});
        }
      }
    }catch(err){console.warn('Local LAN connection unavailable; cloud relay still works.',err);}
  },[signal,markAck]);

  const join=useCallback(async()=>{
    if(!api||!originalPair.pair){setError('رابط الربط غير مكتمل. امسح رمز QR من الكاشير مجددًا.');return;}
    if(joining)return;
    setJoining(true);setError('');
    try{
      const joined=await deviceApi<PhoneSession>(api,'join',{
        pairCode:originalPair.pair,label:name.trim().slice(0,48)||'هاتف ماسح'
      });
      sessionRef.current=joined;setSession(joined);
      setOnline(joined.ownerOnline);
      setStatus('تم ربط الهاتف. يمكنك بدء المسح بالكاميرا.');
      try{localStorage.setItem('lobnan_remote_scanner_label',name.slice(0,48));}catch{}
      // Prevent the one-time pairing secret from remaining in the address bar.
      history.replaceState(null,'',location.pathname+location.search);
    }catch(err){setError(formatError(err));setStatus('لم يتم الربط');}
    finally{setJoining(false);}
  },[api,name,joining]);

  useEffect(()=>{
    mountedRef.current=true;
    void join();
    return()=>{
      mountedRef.current=false;
      void stopCamera();
      peerRef.current?.close();
      for(const x of pendingRef.current.values())if(x.timer)clearTimeout(x.timer);
      const current=sessionRef.current;
      if(current)void deviceApi(api,'leave',{
        sessionId:current.sessionId,deviceId:current.deviceId,deviceToken:current.deviceToken
      }).catch(()=>{});
    };
  // Join only once; subsequent name edits are used on the next QR pairing.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);

  useEffect(()=>{
    if(!session)return;
    let cancelled=false;let timer:number|undefined;
    const poll=async()=>{
      if(cancelled||!sessionRef.current)return;
      try{
        const result=await post<{events:DeviceEvent[];ownerOnline:boolean;expiresAt:number}>('poll',{cursor:cursorRef.current});
        if(cancelled)return;
        setOnline(result.ownerOnline);
        for(const event of result.events){
          if(event.kind==='ack'&&event.scanId)markAck(event.scanId,Boolean(event.ok),event.itemName);
          if(event.kind==='signal'&&event.payload)await receiveSignal(event.payload);
          cursorRef.current=Math.max(cursorRef.current,event.seq);
        }
      }catch(err){
        if(cancelled)return;
        setOnline(false);if(!localRef.current)setError(formatError(err));
      }
      if(!cancelled)timer=window.setTimeout(poll,1000);
    };
    void poll();
    void startCamera();
    return()=>{cancelled=true;if(timer)clearTimeout(timer);void stopCamera();};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[session?.sessionId,post,markAck,receiveSignal,startCamera,stopCamera]);

  const closeSession=async()=>{
    const current=sessionRef.current;
    sessionRef.current=null;
    setSession(null);setOnline(false);setLocal(false);localRef.current=false;
    await stopCamera();peerRef.current?.close();dataRef.current=null;
    if(current)await deviceApi(api,'leave',{
      sessionId:current.sessionId,deviceId:current.deviceId,deviceToken:current.deviceToken
    }).catch(()=>{});
    setStatus('تم فصل الهاتف.');
  };
  const toggleTorch=async()=>{
    const scanner=cameraRef.current;
    if(!scanner||!torchSupported)return;
    try{
      await scanner.applyVideoConstraints({advanced:[{torch:!torch} as MediaTrackConstraintSet]});
      setTorch(x=>!x);
    }catch{setCameraError('هذه الكاميرا لا تدعم تشغيل الفلاش.');}
  };
  const onManual=(e:React.FormEvent)=>{
    e.preventDefault();if(!manual.trim())return;
    gateRef.current.reset();
    sendCode(manual,true);
    setManual('');
  };

  return <main className="remote-scanner">
    <header className="remote-top"><div>
      <h1>ماسح الباركود اللاسلكي</h1><p>مطبعة ومكتبة لبنان • ربط مباشر بكاشير الكمبيوتر</p>
    </div><span className={'remote-indicator '+(session&&(online||local)?'good':'bad')}>{session&&(online||local)?'● متصل':'● غير متصل'}</span></header>
    {!session&&<section className="remote-panel remote-pair">
      <h2>ربط الهاتف بالكاشير</h2>
      <p>امسح رمز QR الموجود على شاشة الكمبيوتر. لا يلزم تثبيت أي تطبيق.</p>
      <label>اسم الهاتف <input value={name} onChange={e=>setName(e.target.value)} maxLength={48} placeholder="هاتف الموظف"/></label>
      <button onClick={()=>void join()} disabled={joining||!originalPair.pair}>{joining?'جارٍ الربط…':'إعادة محاولة الربط'}</button>
    </section>}
    {session&&<>
      <div className="remote-modes">
        <span>{local?'📶 متصل مباشرة بالشبكة المحلية':'🌐 عبر الخادم الآمن — يعمل من شبكات مختلفة'}</span>
        <button type="button" className="remote-link" onClick={()=>void closeSession()}>فصل هذا الهاتف</button>
      </div>
      <section className="remote-camera">
        <div id="remote-camera-viewport" className="remote-video"/>
        <div className="remote-guide" aria-hidden="true"><span/></div>
        {!scanning&&<div className="remote-video-placeholder">{cameraError||'جاري تشغيل كاميرا الباركود…'}</div>}
      </section>
      <div className="remote-controls">
        <select aria-label="اختيار الكاميرا" value={cameraId} onChange={e=>{setCameraId(e.target.value);void startCamera(e.target.value);}}>
          <option value="">اختيار الكاميرا تلقائيًا</option>
          {cameras.map(camera=><option key={camera.id} value={camera.id}>{camera.label}</option>)}
        </select>
        <button onClick={()=>void startCamera(cameraId||undefined)}>⟳ إعادة تشغيل</button>
        {torchSupported&&<button onClick={()=>void toggleTorch()}>{torch?'إطفاء الفلاش':'تشغيل الفلاش'}</button>}
      </div>
      <section className="remote-panel remote-status" role="status">
        <b>{status}</b>
        {lastCode&&<p>آخر رمز: <bdi dir="ltr">{lastCode}</bdi></p>}
        {lastItem&&<p>آخر صنف: {lastItem}</p>}
        <p>عدد الإضافات التي أكدها الكاشير: <strong>{count}</strong></p>
        {lastCode&&<button type="button" className="remote-repeat" onClick={()=>sendCode(lastCode,true)}>+1 قطعة أخرى من آخر صنف</button>}
      </section>
      <form className="remote-manual" onSubmit={onManual}>
        <label htmlFor="manual-barcode">إدخال باركود يدوي أو بقارئ USB/بلوتوث</label>
        <div><input id="manual-barcode" value={manual} onChange={e=>setManual(e.target.value)}
          onKeyDown={e=>{if(e.key==='Tab'&&manual.trim()){e.preventDefault();sendCode(manual,true);setManual('');}}}
          autoComplete="off" placeholder="اكتب أو امسح الكود هنا"/>
          <button type="submit" disabled={!online&&!local}>إرسال</button></div>
      </form>
    </>}
    {error&&<div className="remote-error" role="alert">{error}</div>}
    <footer>الهاتف يرسل أكواد المنتجات فقط. اعتماد الفاتورة والأسعار والصلاحيات يبقى من شاشة الكاشير.</footer>
  </main>;
}
createRoot(document.getElementById('remote-barcode-root')!).render(<RemoteScanner/>);
