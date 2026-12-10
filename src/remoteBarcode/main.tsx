import React,{useCallback,useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Html5Qrcode,Html5QrcodeSupportedFormats} from 'html5-qrcode';
import {CameraBarcodeGate} from '../utils/barcodeScanPolicy';
import {BarcodeCameraSession,stopBarcodeVideoStream} from '../utils/barcodeCameraLifecycle';
import {scannerInstallPlatform,scannerInstallUrl,scannerAlreadyInstalled} from './installGuide';
import {readPhoneTrust,savePhoneTrust,forgetPhoneTrust,readPendingScans,
  savePendingScans,canAutoSendScan,MAX_OFFLINE_SCANS,StoredScan,PhoneTrust} from './scannerPersistence';
import './style.css';

type JoinResponse=PhoneSession & {trustedDeviceId?:string;trustedDeviceToken?:string};
type InstallPrompt=Event & {prompt:()=>Promise<{outcome?:'accepted'|'dismissed'}|void>};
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
// Official production APK is NOT published until private release signing is configured.
// This verified GitHub prerelease is a separate debug/test Android package.
const ANDROID_TEST_APK_NAME='LobnanScanner-Android-TEST-1.0.4.apk';
const ANDROID_TEST_APK_URL='https://github.com/raidsalha-lobnan/lobnanprintlocal/releases/download/scanner-android-test-v1.0.4/'+ANDROID_TEST_APK_NAME;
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
// Vite gives each production scanner entry a content hash. Checking the small
// HTML entry leaves unchanged asset bundles in the browser's HTTP cache.
function scannerBundle(doc:Document){
  if(!doc.getElementById('remote-barcode-root'))return '';
  const src=doc.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src');
  if(!src)return '';
  const url=new URL(src,new URL('/barcode-remote.html',location.origin));
  return url.origin===location.origin&&url.pathname.includes('/assets/')?url.pathname:'';
}

function useScannerUpdate(){
  const [available,setAvailable]=useState(false);
  useEffect(()=>{
    const running=scannerBundle(document);
    if(!running)return;
    let stopped=false,checking=false;
    const controller=new AbortController();
    const check=async()=>{
      if(stopped||checking||document.visibilityState!=='visible'||!navigator.onLine)return;
      checking=true;
      try{
        const response=await fetch('/barcode-remote.html?scanner-check=1',{
          cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal
        });
        if(!response.ok)return;
        const next=scannerBundle(new DOMParser().parseFromString(await response.text(),'text/html'));
        if(!stopped&&next)setAvailable(next!==running);
      }catch{/* Offline operation can continue with the loaded scanner. */}
      finally{checking=false;}
    };
    void check();
    const timer=window.setInterval(check,5*60*1000);
    document.addEventListener('visibilitychange',check);
    window.addEventListener('online',check);
    return ()=>{
      stopped=true;controller.abort();window.clearInterval(timer);
      document.removeEventListener('visibilitychange',check);
      window.removeEventListener('online',check);
    };
  },[]);
  return available;
}

function RemoteScanner(){
  const scannerUpdate=useScannerUpdate();
  const [session,setSession]=useState<PhoneSession|null>(null);
  const [trusted,setTrusted]=useState<PhoneTrust|null>(initialTrust);
  const trustedRef=useRef<PhoneTrust|null>(initialTrust);
  const [queue,setQueue]=useState<StoredScan[]>(()=>readPendingScans(initialTrust?.trustedDeviceId||''));
  const queueRef=useRef<StoredScan[]>(queue);
  const [installPrompt,setInstallPrompt]=useState<InstallPrompt|null>(null);
  const [installHelpOpen,setInstallHelpOpen]=useState(false);
  const [installFeedback,setInstallFeedback]=useState('');
  const [installed,setInstalled]=useState(()=>scannerAlreadyInstalled(
    Boolean(window.matchMedia?.('(display-mode: standalone)').matches)||
      navigator.userAgent.includes('LobnanScannerAndroid/'),
    Boolean((navigator as Navigator & {standalone?:boolean}).standalone)
  ));
  const installPlatform=scannerInstallPlatform(navigator.userAgent,navigator.maxTouchPoints);
  // This exact prerelease file is now published and was verified in GitHub.
  // No runtime GitHub API request, which can fail on a weak mobile network.
  const androidTestApkUrl=installPlatform==='android'&&!installed?ANDROID_TEST_APK_URL:'';
  // Only the clean scanner URL is shared: never copy one-time QR pairing secrets.
  const installLink=scannerInstallUrl(window.location.origin);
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
    if(!code||code.length>128||/[\x00-\x1f\x7f]/.test(code))return;
    if(!force&&!gateRef.current.accept(code))return;
    // Older private API servers may not yet support durable phone trust.
    // Keep their live QR scan path working until the server is upgraded.
    if(!trustedRef.current){
      const current=sessionRef.current;
      if(!current||(!onlineRef.current&&!localRef.current)){
        setError('المسح دون اتصال يحتاج تحديث خادم المزامنة ثم الاقتران مرة أخرى.');
        return;
      }
      const scanId=crypto.randomUUID();
      pendingRef.current.set(scanId,{code});setLastCode(code);
      void deviceApi(api,'scan',{
        sessionId:current.sessionId,deviceId:current.deviceId,
        deviceToken:current.deviceToken,scanId,code
      }).then(()=>setStatus('أُرسلت القراءة إلى الكاشير؛ بانتظار التأكيد…'))
        .catch(err=>{pendingRef.current.delete(scanId);setError(formatError(err));});
      return;
    }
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
  },[api,flushQueue,persistQueue]);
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
    if(joiningRef.current||sessionRef.current)return;
    const saved=trustedRef.current;
    const pairing=!pairUsedRef.current&&Boolean(originalPair.pair);
    const targetApi=pairing?originalPair.safeApi:saved?.api||'';
    if(pairing&&saved&&queueRef.current.length){
      setError('توجد قراءات معلقة من الاقتران السابق. أرسلها أو احذفها قبل استبدال الهاتف الموثوق.');
      return;
    }
    if(!targetApi||(!pairing&&!saved)){
      if(!saved)setStatus('امسح رمز QR مرة واحدة من الكاشير لتوثيق الهاتف.');
      return;
    }
    joiningRef.current=true;setJoining(true);
    try{
      const joined:JoinResponse=pairing
        ?await deviceApi<JoinResponse>(targetApi,'join',{
           pairCode:originalPair.pair,label:name.trim().slice(0,48)||'هاتف ماسح'
         })
        :await deviceApi<PhoneSession>(targetApi,'resume',{
           trustedDeviceId:saved!.trustedDeviceId,trustedDeviceToken:saved!.trustedDeviceToken
         });
      if(pairing){
        pairUsedRef.current=true;
        if(joined.trustedDeviceId&&joined.trustedDeviceToken){
          const remembered:PhoneTrust={api:targetApi,
            trustedDeviceId:joined.trustedDeviceId,trustedDeviceToken:joined.trustedDeviceToken};
          if(savePhoneTrust(remembered)){
            trustedRef.current=remembered;setTrusted(remembered);
            const savedScans=readPendingScans(remembered.trustedDeviceId);
            queueRef.current=savedScans;setQueue(savedScans);
          }else{
            setError('تعذّر حفظ الاقتران على الهاتف. اسمح بتخزين بيانات الموقع ثم أعد الربط.');
          }
        }else setError('يجب تحديث خادم المزامنة حتى يمكن حفظ اقتران الهاتف.');
        try{localStorage.setItem('lobnan_remote_scanner_label',name.slice(0,48));}catch{}
        // Never retain the short-lived QR secret in history or an installed app.
        history.replaceState(null,'',location.pathname+location.search);
      }
      if(!mountedRef.current)return;
      cursorRef.current=0;
      peerRef.current?.close();peerRef.current=null;
      dataRef.current=null;localRef.current=false;setLocal(false);
      sessionRef.current=joined;setSession(joined);
      onlineRef.current=joined.ownerOnline;setOnline(joined.ownerOnline);
      setStatus(trustedRef.current?'الهاتف مقترن، وسيعاد الاتصال تلقائيًا عند فتح التطبيق.':'الماسح متصل مؤقتًا؛ حدّث الخادم لاستخدام الاقتران الدائم.');
      if(trustedRef.current)setError('');
    }catch(err){
      const code=String(err);
      if(!pairing&&(code.includes('BARCODE_TRUST_REVOKED')||
           code.includes('BARCODE_TRUST_INVALID'))){
        forgetPhoneTrust();trustedRef.current=null;setTrusted(null);
        setError(formatError(err));setStatus('يلزم الاقتران مرة أخرى باستخدام QR.');
      }else if(pairing){
        setError(formatError(err));setStatus('تعذر الاقتران؛ حاول مجددًا.');
      }else{
        setStatus('الكاشير غير متاح الآن؛ سيعاد الاتصال تلقائيًا عند توفره.');
      }
    }finally{joiningRef.current=false;setJoining(false);}
  },[name]);

  useEffect(()=>{
    const onInstall=(event:Event)=>{
      event.preventDefault();
      setInstallPrompt(event as InstallPrompt);
    };
    const onInstalled=()=>{
      setInstalled(true);setInstallPrompt(null);setInstallHelpOpen(false);
      setStatus('تم تثبيت ماسح الباركود. افتحه من الشاشة الرئيسية للهاتف.');
    };
    window.addEventListener('beforeinstallprompt',onInstall);
    window.addEventListener('appinstalled',onInstalled);
    return()=>{
      window.removeEventListener('beforeinstallprompt',onInstall);
      window.removeEventListener('appinstalled',onInstalled);
    };
  },[]);
  const installApp=async()=>{
    // Only Chromium may provide a native installation event. iOS and QR
    // in-app browsers need clearly visible manual instructions instead.
    if(installPrompt&&!installed){
      try{
        const result=await installPrompt.prompt();
        setInstallPrompt(null);
        if(result&&result.outcome==='accepted'){
          setInstallHelpOpen(false);
          setStatus('تم قبول تثبيت الماسح. افتحه من الشاشة الرئيسية بعد ظهوره.');
        }else setInstallHelpOpen(true);
      }catch{
        setInstallPrompt(null);
        setInstallHelpOpen(true);
      }
    }else setInstallHelpOpen(true);
  };
  const copyInstallLink=async()=>{
    if(!installLink)return;
    try{
      await navigator.clipboard.writeText(installLink);
      setInstallFeedback('تم نسخ رابط الماسح دون رمز QR. الصقه في Chrome أو Safari.');
    }catch{
      setInstallFeedback('لم يسمح المتصفح بالنسخ. حدد الرابط أدناه وانسخه يدويًا.');
    }
  };
  useEffect(()=>{
    mountedRef.current=true;
    const reconnect=()=>{if(!sessionRef.current)void join();else void flushQueue();};
    void join();
    const interval=window.setInterval(reconnect,4500);
    window.addEventListener('online',reconnect);
    return()=>{
      mountedRef.current=false;
      window.clearInterval(interval);
      window.removeEventListener('online',reconnect);
      void stopCamera();
      peerRef.current?.close();
      for(const p of pendingRef.current.values())if(p.timer)clearTimeout(p.timer);
      const current=sessionRef.current;
      if(current)void deviceApi(api,'leave',{
        sessionId:current.sessionId,deviceId:current.deviceId,deviceToken:current.deviceToken
      }).catch(()=>{});
    };
  // Runtime session/credential state lives in refs to avoid rejoining on rerenders.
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
        onlineRef.current=result.ownerOnline;setOnline(result.ownerOnline);
        for(const event of result.events){
          if(event.kind==='ack'&&event.scanId)markAck(event.scanId,Boolean(event.ok),event.itemName);
          if(event.kind==='signal'&&event.payload)await receiveSignal(event.payload);
          cursorRef.current=Math.max(cursorRef.current,event.seq);
        }
      }catch(err){
        if(cancelled)return;
        onlineRef.current=false;setOnline(false);
        if(String(err).includes('BARCODE_SESSION_EXPIRED')||
           String(err).includes('BARCODE_DEVICE_UNAUTHORIZED')){
          sessionRef.current=null;setSession(null);
          peerRef.current?.close();dataRef.current=null;localRef.current=false;setLocal(false);
          setStatus('انتهى الاتصال؛ سيعاد الاتصال تلقائيًا عند تشغيل الكاشير.');
        }else if(!localRef.current){
          setStatus('تعذر الاتصال بالخادم؛ يمكنك متابعة مسح الباركود وحفظه محليًا.');
        }
      }
      if(!cancelled)timer=window.setTimeout(poll,1200);
    };
    void poll();
    return()=>{cancelled=true;if(timer)clearTimeout(timer);};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[session?.deviceId,post,markAck,receiveSignal]);

  // Camera remains useful without internet or an active cashier session.
  useEffect(()=>{
    if(!trusted&&!session)return;
    void startCamera();
    return()=>{void stopCamera();};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[Boolean(trusted),Boolean(session),startCamera,stopCamera]);

  useEffect(()=>{
    if(session&&(online||local))void flushQueue();
  },[session?.deviceId,online,local,flushQueue]);

  const forgetThisPhone=async()=>{
    if(queueRef.current.length){
      setError('لديك قراءات معلقة. أرسلها أو احذفها من القائمة قبل إلغاء اقتران الهاتف.');
      return;
    }
    if(!window.confirm('إلغاء ثقة هذا الهاتف نهائيًا؟ ستحتاج لمسح رمز QR جديد.'))return;
    const saved=trustedRef.current;
    if(!saved)return;
    try{
      await deviceApi(saved.api,'forget',{
        trustedDeviceId:saved.trustedDeviceId,trustedDeviceToken:saved.trustedDeviceToken
      });
      sessionRef.current=null;setSession(null);
      onlineRef.current=false;setOnline(false);setLocal(false);localRef.current=false;
      peerRef.current?.close();dataRef.current=null;
      forgetPhoneTrust();trustedRef.current=null;setTrusted(null);
      await stopCamera();
      setStatus('تم نسيان هذا الهاتف. امسح QR جديدًا للاقتران مرة أخرى.');
    }catch(err){setError(formatError(err));}
  };
  const pendingNeedsReview=queue.filter(item=>{
    const active=session;
    return item.phase==='sent'
      ? !active||item.sessionId!==active.sessionId||item.deviceId!==active.deviceId
      : Date.now()-item.createdAt>30*60*1000;
  });
  const retryReviewedScans=()=>{
    if(!window.confirm('ربما أضيفت بعض هذه القراءات سابقًا. هل تريد إعادة إرسالها إلى الفاتورة الحالية؟'))return;
    const needs=new Set(pendingNeedsReview.map(item=>item.id));
    const next=queueRef.current.map(item=>needs.has(item.id)?{
      ...item,id:crypto.randomUUID(),createdAt:Date.now(),
      phase:'queued' as const,sessionId:undefined,deviceId:undefined,attemptAt:undefined
    }:item);
    if(persistQueue(next))void flushQueue();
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
    {scannerUpdate&&<section className="remote-install" role="status">
      <strong>يتوفر تحديث لواجهة الماسح</strong>
      <button type="button" disabled={joining||scanning||queue.length>0||Boolean(manual.trim())||pendingRef.current.size>0}
        onClick={()=>{if(!pendingRef.current.size)window.location.reload();}}>تحديث الآن</button>
      {(scanning||queue.length>0||pendingRef.current.size>0)&&<small>أوقف المسح وانتظر تأكيد القراءات لإكمال التحديث.</small>}
    </section>}
    <div className="remote-install">
      {androidTestApkUrl?
        <a className="remote-apk-download" href={androidTestApkUrl}>
          ⬇ تحميل لبنان المحاسبي والماسح (Android TEST)
        </a>:
        <button type="button" aria-expanded={installHelpOpen} onClick={()=>void installApp()}>
          {installed?'✓ الماسح مثبت':'⬇ تثبيت الماسح على الهاتف'}
        </button>}
      <small>{androidTestApkUrl?
        'نسخة اختبار 1.0.4 تشمل المحاسبة كاملة عبر الموقع والماسح في تطبيق واحد؛ ليست معتمدة للإنتاج. راجع القراءات المعلقة قبل تغيير النسخة.':
        'ثبّته مرة واحدة وافتحه من الشاشة الرئيسية؛ الاتصال يعود تلقائيًا عند توفر الكاشير.'}</small>
    </div>
    {installHelpOpen&&<div className="remote-install-overlay" onMouseDown={event=>{
      if(event.target===event.currentTarget)setInstallHelpOpen(false);
    }}>
      <section className="remote-install-dialog" role="dialog" aria-modal="true" aria-labelledby="scanner-install-title">
        <div className="remote-install-head">
          <h2 id="scanner-install-title">تثبيت ماسح الباركود</h2>
          <button type="button" aria-label="إغلاق تعليمات التثبيت"
            onClick={()=>setInstallHelpOpen(false)}>×</button>
        </div>
        {installed?<p className="remote-install-good">التطبيق يعمل من الشاشة الرئيسية بالفعل، ولا يحتاج إلى تثبيت آخر.</p>:<>
          <p>لا تحتاج إلى تنزيل APK. ثبّت صفحة الماسح كأيقونة مستقلة من المتصفح.</p>
          {installPlatform==='ios'?<ol>
            <li>افتح رابط الماسح في <b>Safari</b> على iPhone.</li>
            <li>اضغط زر <b>مشاركة</b>، ثم اختر <b>إضافة إلى الشاشة الرئيسية</b>.</li>
            <li>اضغط <b>إضافة</b>، وافتح «ماسح لبنان» من الشاشة الرئيسية.</li>
          </ol>:installPlatform==='android'?<ol>
            <li>افتح الرابط في تطبيق <b>Google Chrome</b> الكامل، وليس نافذة QR السريعة أو متصفح تطبيق آخر.</li>
            <li>اضغط قائمة <b>⋮</b> واختر <b>تثبيت التطبيق</b> أو <b>إضافة إلى الشاشة الرئيسية</b>.</li>
            <li>أكد الإضافة، ثم افتح أيقونة الماسح الجديدة.</li>
          </ol>:<ol>
            <li>افتح الرابط في متصفح يدعم تثبيت تطبيقات الويب، مثل Chrome أو Edge.</li>
            <li>من قائمة المتصفح اختر <b>تثبيت التطبيق</b> أو <b>إنشاء اختصار</b>.</li>
          </ol>}
          {installPrompt&&<button type="button" className="remote-install-native" onClick={()=>void installApp()}>
            إظهار نافذة التثبيت الآن
          </button>}
          <p className="remote-install-notice">عند فتح QR داخل نافذة صغيرة، انسخ الرابط وافتحه بنفسك في المتصفح الكامل. لا تنسخ رابط QR الذي يحتوي على رمز الاقتران.</p>
          <label htmlFor="scanner-install-url">رابط الماسح الآمن (دون بيانات الاقتران)</label>
          <input id="scanner-install-url" readOnly dir="ltr" value={installLink}
            onFocus={event=>event.currentTarget.select()}
            onClick={event=>event.currentTarget.select()}/>
          <div className="remote-install-actions">
            <button type="button" onClick={()=>void copyInstallLink()}>نسخ رابط الماسح</button>
            <a href={installLink} target="_blank" rel="noopener noreferrer">فتح في تبويب جديد</a>
          </div>
          {installFeedback&&<p className="remote-install-feedback" role="status">{installFeedback}</p>}
          <p className="remote-install-notice">قد يحتاج التطبيق المثبت إلى الاقتران بـ QR مرة واحدة إذا فصل الهاتف مساحة تخزينه عن المتصفح. بعد ذلك يعود الاتصال تلقائيًا عند فتحه.</p>
        </>}
        <button type="button" className="remote-install-close" onClick={()=>setInstallHelpOpen(false)}>إغلاق</button>
      </section>
    </div>}
    {!session&&!trusted&&<section className="remote-panel remote-pair">
      <h2>ربط الهاتف بالكاشير</h2>
      <p>امسح QR من الكاشير مرة واحدة، ثم ثبّت الصفحة على الشاشة الرئيسية.</p>
      <label>اسم الهاتف <input value={name} onChange={e=>setName(e.target.value)} maxLength={48} placeholder="هاتف الموظف"/></label>
      <button onClick={()=>void join()} disabled={joining||!originalPair.pair}>{joining?'جارٍ الربط…':'إعادة محاولة الربط'}</button>
    </section>}
    {!session&&trusted&&<section className="remote-panel remote-pair">
      <h2>الهاتف محفوظ لدى الكاشير</h2>
      <p>يمكنك مسح الباركود دون إنترنت؛ ستبقى القراءات في هذا الهاتف حتى عودة الاتصال.</p>
      <button type="button" onClick={()=>void join()} disabled={joining}>{joining?'جارٍ المحاولة…':'إعادة الاتصال الآن'}</button>
    </section>}
    {(session||trusted)&&<>
      <div className="remote-modes">
        <span>{local?'📶 متصل بالشبكة المحلية':
          session&&online?'🌐 متصل عبر الخادم الآمن':
          '📴 وضع عدم الاتصال — القراءات محفوظة في الهاتف'}</span>
        <button type="button" className="remote-link" onClick={()=>void forgetThisPhone()}>إلغاء اقتران هذا الهاتف</button>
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
        <p>القراءات المحفوظة بانتظار التأكيد: <strong>{queue.length}</strong></p>
        {queue.length>0&&<div className="remote-queue-actions">
          <span>لن تُضاف القراءات إلى الفاتورة حتى يؤكدها الكاشير.</span>
          {pendingNeedsReview.length>0&&<>
            <p>هذه القراءات تحتاج تأكيدًا قبل إرسالها إلى فاتورة أخرى، فقد تكون وصلت سابقًا:</p>
            <ul className="remote-pending-list">
              {pendingNeedsReview.slice(0,12).map(item=><li key={item.id}>
                <bdi dir="ltr">{item.code}</bdi>
                <small> · {new Date(item.createdAt).toLocaleTimeString('ar')}</small>
              </li>)}
            </ul>
            <button type="button" onClick={retryReviewedScans}>
              تأكيد إعادة إرسال {pendingNeedsReview.length} قراءة
            </button>
          </>}
          <button type="button" onClick={()=>{
            if(window.confirm('حذف جميع القراءات المعلقة من الهاتف دون إضافتها إلى فاتورة الكاشير؟'))
              persistQueue([]);
          }}>حذف القراءات المعلقة</button>
        </div>}
        {lastCode&&<button type="button" className="remote-repeat" onClick={()=>sendCode(lastCode,true)}>+1 قطعة أخرى من آخر صنف</button>}
      </section>
      <form className="remote-manual" onSubmit={onManual}>
        <label htmlFor="manual-barcode">إدخال باركود يدوي أو بقارئ USB/بلوتوث</label>
        <div><input id="manual-barcode" value={manual} onChange={e=>setManual(e.target.value)}
          onKeyDown={e=>{if(e.key==='Tab'&&manual.trim()){e.preventDefault();sendCode(manual,true);setManual('');}}}
          autoComplete="off" placeholder="اكتب أو امسح الكود هنا"/>
          <button type="submit">{session&&(online||local)?'إرسال':'حفظ دون اتصال'}</button></div>
      </form>
    </>}
    {error&&<div className="remote-error" role="alert">{error}</div>}
    <footer>يُحفظ الباركود فقط على الهاتف حتى تأكيد الكاشير. لا تُنشأ فواتير أو مدفوعات عند انقطاع الاتصال. الكاميرا لا تستمر بالعمل عندما يكون التطبيق مغلقًا.</footer>
  </main>;
}
createRoot(document.getElementById('remote-barcode-root')!).render(<RemoteScanner/>);
