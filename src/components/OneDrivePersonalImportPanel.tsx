import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {CheckCircle2,CloudDownload,FileSpreadsheet,Link2,RefreshCw,Search,ShieldCheck,Unplug} from 'lucide-react';
import {ONEDRIVE_CURSOR_KEY} from '../services/oneDriveDraftImport';
import {readExcelPreference,writeExcelPreference} from '../services/excelStoragePreferences';

type FileInfo={id:string;name:string;eTag:string;size:number;modifiedAt?:string|null};
type State={configured:boolean;authorizationSaved:boolean;secureAvailable:boolean;selected:Pick<FileInfo,'id'|'name'>|null};
type Authorization={userCode:string;verificationUri:string;expiresAt:number;intervalMs:number};
type FetchResult=FileInfo&{changed:boolean;dataBase64?:string};
type OneDriveBridge={
 oneDrivePersonalState:()=>Promise<State>;
 oneDrivePersonalConfigure:(clientId:string)=>Promise<State>;
 oneDrivePersonalAuthorize:()=>Promise<Authorization>;
 oneDrivePersonalPoll:()=>Promise<{status:'pending'|'expired'|'connected'}>;
 oneDrivePersonalFiles:(search:string)=>Promise<FileInfo[]>;
 oneDrivePersonalSelect:(id:string)=>Promise<FileInfo>;
 oneDrivePersonalRead:(options:{knownEtag?:string;checkOnly?:boolean})=>Promise<FetchResult>;
 oneDrivePersonalReadLink:(options:{url:string;knownEtag?:string})=>Promise<FetchResult>;
 oneDrivePersonalDisconnect:()=>Promise<State>;
};
const bridge=():OneDriveBridge|null=>{
 const api=(globalThis as unknown as {electronAPI?:Partial<OneDriveBridge>}).electronAPI;
 return api?.oneDrivePersonalState&&api.oneDrivePersonalRead?api as OneDriveBridge:null;
};
type MergeCounts={added:number;unchanged:number;changedForReview:number;skippedApproved:number;unstableRowIds:number};
type Cursor={fileId:string;etag:string;checkedAt:number;selectionKey?:string;sourceUrl?:string};
const getCursor=():Cursor|null=>{
 try{const c=JSON.parse(readExcelPreference(ONEDRIVE_CURSOR_KEY,'null'));
  return typeof c?.fileId==='string'&&typeof c?.etag==='string'?c as Cursor:null;
 }catch{return null;}
};
const AUTO_KEY='accounting_onedrive_auto_5min_v1';
const safeError=(e:unknown)=>{
 const message=e instanceof Error?e.message:String(e);
 if(message.includes('ONEDRIVE_SHARE_GRAPH_HTTP_403'))
  return 'رفضت Microsoft قراءة الرابط بالحساب الحالي. تحقق من تسجيل الدخول بالحساب الذي يملك صلاحية الاطلاع على الملف.';
 if(message.includes('ONEDRIVE_SHARE_GRAPH_HTTP_401'))
  return 'انتهى تفويض Microsoft أو لم يُقبل. افصل الحساب وأعد تسجيل الدخول رسميًا.';
 if(message.includes('ONEDRIVE_EXCEL_TOO_LARGE'))
  return 'الملف أكبر من الحد المسموح (20 ميغابايت).';
 if(message.includes('ONEDRIVE_SHARE_GRAPH_UNTRUSTED_REDIRECT'))
  return 'توقف الاستيراد لأن رابط التنزيل أعاد التوجيه إلى نطاق غير معتمد. لم يُنقل رمز Microsoft إليه.';
 if(message.includes('ONEDRIVE_SHARE_GRAPH_LOGIN_PAGE_NOT_EXCEL'))
  return 'أرجعت Microsoft صفحة تسجيل دخول بدل ملف Excel. لا توجد مسودات جديدة من هذه المحاولة.';
 return message;
};
export function OneDrivePersonalImportPanel({
 onImport,selectionKey,autoStartAuthorization=false,directShareUrl=''
}:{onImport:(buffer:ArrayBuffer,file:FileInfo)=>Promise<MergeCounts>|MergeCounts;
  selectionKey:string;autoStartAuthorization?:boolean;directShareUrl?:string}){
 const native=bridge();
 const linkMode=Boolean(directShareUrl.trim());
 const [status,setStatus]=useState<State|null>(null);
 const [clientId,setClientId]=useState('');
 const [files,setFiles]=useState<FileInfo[]>([]);
 const [search,setSearch]=useState('.xlsx');
 const [auth,setAuth]=useState<Authorization|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [auto,setAuto]=useState(()=>readExcelPreference(AUTO_KEY)==='true');
 const alive=useRef(true),working=useRef(false);
 const autoStarted=useRef(false),autoListed=useRef(false);
 const cursor=useMemo(()=>getCursor(),[status?.selected?.id,message]);
 const currentFile=files.find(f=>f.id===status?.selected?.id);
 useEffect(()=>{
  alive.current=true;
  if(native)void native.oneDrivePersonalState().then(s=>{if(alive.current)setStatus(s);})
   .catch(e=>{if(alive.current)setMessage('تعذر قراءة إعداد ربط OneDrive: '+safeError(e));});
  return()=>{alive.current=false;};
 },[]);
 const filesList=useCallback(async()=>{
  if(!native)return;
  setBusy(true);
  try{
   const results=await native.oneDrivePersonalFiles(search);
   if(!alive.current)return;
   setFiles(results);
   setMessage(results.length?'اختر ملف Excel المراد ربطه.':'لا توجد ملفات مطابقة؛ جرّب البحث بكلمة من اسم الملف.');
  }catch(e){if(alive.current)setMessage('تعذر جلب قائمة الملفات: '+safeError(e));}
  finally{if(alive.current)setBusy(false);}
 },[native,search]);
 useEffect(()=>{
  if(linkMode||!autoStartAuthorization||!status?.authorizationSaved||autoListed.current)return;
  autoListed.current=true;
  void filesList();
 },[linkMode,autoStartAuthorization,status?.authorizationSaved,filesList]);
 const saveClient=async()=>{
  if(!native)return;
  setBusy(true);
  try{
   const s=await native.oneDrivePersonalConfigure(clientId.trim());
   setStatus(s);setMessage('حُفظ معرّف التطبيق (ليس سرًا). يمكنك الآن تسجيل الدخول إلى Microsoft.');
  }catch(e){setMessage('تعذر إعداد ربط الحساب: '+safeError(e));}
  finally{setBusy(false);}
 };
 const login=async()=>{
  if(!native)return;
  setBusy(true);
  try{
   const code=await native.oneDrivePersonalAuthorize();
   setAuth(code);
   setMessage('افتح صفحة Microsoft التي فُتحت تلقائيًا وأدخل الرمز الظاهر. لا تُدخل كلمة مرورك داخل برنامج الأيهم.');
  }catch(e){setMessage('تعذّر بدء الموافقة: '+safeError(e));}
  finally{setBusy(false);}
 };
 useEffect(()=>{
  // The fallback opens Microsoft's own sign-in UI on a configured desktop.
  // Never opens a fake in-app password form.
  if(!autoStartAuthorization||!native||!status?.configured||
    !status.secureAvailable||status.authorizationSaved||autoStarted.current)return;
  autoStarted.current=true;
  void login();
 },[autoStartAuthorization,native,status?.configured,status?.secureAvailable,status?.authorizationSaved]);
 useEffect(()=>{
  if(!auth||!native)return;
  let active=true,running=false;
  const tick=async()=>{
   if(running||!active||Date.now()>=auth.expiresAt)return;
   running=true;
   try{
    const result=await native.oneDrivePersonalPoll();
    if(!active)return;
    if(result.status==='connected'){
     setAuth(null);
     setStatus(await native.oneDrivePersonalState());
     setMessage(linkMode
       ?'تم تسجيل الدخول. يمكنك الآن استيراد الصفوف من نفس الرابط دون البحث عن الملف.'
       :'تم تفويض القراءة بنجاح. ابحث الآن عن ملف Excel واختره.');
    }else if(result.status==='expired'){
     setAuth(null);
     setMessage('انتهت صلاحية رمز تسجيل الدخول. يمكنك طلب رمز جديد.');
    }
   }catch(e){if(active){setAuth(null);setMessage('تعذر إكمال موافقة Microsoft: '+safeError(e));}}
   finally{running=false;}
  };
  const timer=window.setInterval(()=>{void tick();},Math.max(6000,auth.intervalMs+1000));
  return()=>{active=false;window.clearInterval(timer);};
 },[auth,native,linkMode]);
 const runImport=useCallback(async(silent=false)=>{
  if(!native||working.current||!status?.authorizationSaved||
     (!linkMode&&!status?.selected?.id))return;
  if(!selectionKey){
    if(!silent)setMessage('يرجى تحديد أرقام صفوف Excel المطلوبة قبل الاستيراد.');
    return;
  }
  working.current=true;
  if(!silent)setBusy(true);
  try{
   const previous=getCursor();
   const knownEtag=previous?.selectionKey===selectionKey&&
     (linkMode?previous.sourceUrl===directShareUrl:
       previous.fileId===status?.selected?.id)?previous.etag:'';
   const result=linkMode
     ?await native.oneDrivePersonalReadLink({url:directShareUrl,knownEtag})
     :await native.oneDrivePersonalRead({knownEtag,checkOnly:false});
   if(!result.changed||!result.dataBase64){
    if(!silent)setMessage('لم يتغير ملف Excel منذ آخر استيراد ناجح.');
    return;
   }
   const bin=atob(result.dataBase64);
   const bytes=new Uint8Array(bin.length);
   for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
   // The parent persists the draft merge before the file-version cursor advances.
   const summary=await onImport(bytes.buffer,result);
   writeExcelPreference(ONEDRIVE_CURSOR_KEY,JSON.stringify({
    fileId:result.id,etag:result.eTag,selectionKey,checkedAt:Date.now(),
    ...(linkMode?{sourceUrl:directShareUrl}:{})
   }));
   if(alive.current){
    setMessage('تم استيراد '+summary.added+' مسودة جديدة، '+summary.unchanged+
     ' دون تغيير، '+summary.changedForReview+' تغيّرًا للمراجعة، '+
     summary.skippedApproved+' صفًا له فاتورة سابقة.'+
     (summary.unstableRowIds?' تنبيه: '+summary.unstableRowIds+
      ' صفًا بلا RowID ثابت؛ يُفضّل إضافته في Excel.':''));
   }
  }catch(e){
   if(alive.current)setMessage('تعذّر الاستيراد؛ لم يُسجّل إصدار الملف كمكتمل: '+safeError(e));
  }finally{working.current=false;if(alive.current)setBusy(false);}
 },[native,status?.authorizationSaved,status?.selected?.id,
   selectionKey,onImport,directShareUrl,linkMode]);
 useEffect(()=>{
  // A personal OneDrive sharing link has no supported consumer workbook
  // range API. Avoid downloading an entire XLSX every five minutes.
  if(linkMode||!auto||!status?.authorizationSaved||!status?.selected?.id)return;
  const timer=window.setInterval(()=>{void runImport(true);},5*60*1000);
  return()=>window.clearInterval(timer);
 },[linkMode,auto,status?.authorizationSaved,status?.selected?.id,runImport]);
 const selectFile=async(id:string)=>{
  if(!native)return;
  setBusy(true);
  try{
   const selected=await native.oneDrivePersonalSelect(id);
   setStatus(await native.oneDrivePersonalState());
   setMessage('تم اختيار الملف: '+selected.name+'. اضغط سحب ومطابقة المسودات.');
  }catch(e){setMessage('تعذّر اختيار الملف: '+safeError(e));}
  finally{setBusy(false);}
 };
 const disconnect=async()=>{
  if(!native||!confirm('فصل حساب Microsoft عن هذا الجهاز؟ تبقى المسودات المحلية دون حذف.'))return;
  setBusy(true);
  try{
   setStatus(await native.oneDrivePersonalDisconnect());
   setFiles([]);setAuth(null);setMessage('تم فصل التفويض المحلي؛ يمكنك إلغاء موافقة التطبيق أيضًا من إعدادات حساب Microsoft.');
  }catch(e){setMessage('تعذّر فصل الحساب: '+safeError(e));}
  finally{setBusy(false);}
 };
 if(!native)return (
  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
   الربط المصادق عليه بحساب OneDrive الشخصي متاح حاليًا في نسخة ويندوز.
   للويب والهاتف يمكنك رفع ملف Excel أو لصقه يدويًا.
  </div>
 );
 if(linkMode&&!native.oneDrivePersonalReadLink)return (
  <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
   تحتاج نسخة ويندوز إلى تحديث يدعم قراءة الرابط مباشرة بعد تسجيل الدخول.
   لا تحذف بيانات البرنامج أو مسوداته أثناء التحديث.
  </p>
 );
 return (
  <div className="space-y-3 rounded-xl border border-sky-200 bg-sky-50/50 p-3 text-sm" dir="rtl">
   <div className="flex flex-wrap justify-between items-center gap-2">
    <div className="font-bold flex items-center gap-2"><ShieldCheck className="w-5 h-5 text-emerald-600"/>
     OneDrive الشخصي — اتصال مصادق عليه بصلاحية Files.Read فقط</div>
    {status?.authorizationSaved&&<button disabled={busy} onClick={disconnect}
      className="px-2 py-1 border border-rose-200 text-rose-700 rounded-lg flex gap-1 items-center text-xs">
      <Unplug className="w-3.5 h-3.5"/> فصل الحساب</button>}
   </div>
   {status&&!status.secureAvailable&&
    <p className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-rose-800 text-xs">
      لا يتوفر تشفير رموز الدخول في ويندوز على هذا الجهاز؛ تعذّر الربط الآمن.
    </p>}
   {!status?.configured&&<div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
    <p className="text-xs text-amber-900 font-semibold">
      لم يُفعّل مسؤول نشر الأيهم تطبيق Microsoft الرسمي على هذا الإصدار بعد.
      القراءة العامة من الرابط لا تحتاج تسجيل دخول؛ أما القراءة المصادق عليها
      فتحتاج هذا الإعداد مرة واحدة على مستوى البرنامج، وليس لكل مستخدم.
    </p>
    <details className="rounded-lg border border-amber-300 bg-white p-2">
      <summary className="cursor-pointer text-xs font-bold text-blue-900">
        إعداد متقدم لمسؤول البرنامج فقط
      </summary>
    <div className="flex gap-2 items-center flex-wrap mt-2">
    <label className="text-xs font-bold">معرّف تطبيق Microsoft العام — ليس البريد الإلكتروني</label>
    <input value={clientId} onChange={e=>setClientId(e.target.value)}
      className="min-w-[250px] flex-1 border rounded-lg px-2 py-1.5 bg-white font-mono text-xs"
      placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" dir="ltr"/>
    <button disabled={busy||!status?.secureAvailable} onClick={saveClient}
      className="bg-blue-700 text-white rounded-lg px-3 py-1.5 text-xs font-bold">حفظ معرّف التطبيق</button>
    </div>
    </details>
   </div>}
   {status?.configured&&!status.authorizationSaved&&<div className="space-y-2">
    <p className="text-xs text-slate-700">سيُفتح موقع Microsoft الرسمي في المتصفح لتسجيل الدخول.
      الصلاحية المطلوبة Files.Read للقراءة فقط؛ لن يحصل الأيهم على كلمة المرور.</p>
    <button disabled={busy||!status.secureAvailable} onClick={login}
      className="px-3 py-2 text-white bg-blue-700 rounded-lg text-xs font-bold">
      تسجيل الدخول إلى حساب Microsoft الشخصي
    </button>
    {auth&&<div className="rounded-lg border border-blue-200 bg-white p-3 space-y-1">
      <p className="text-xs">أدخل هذا الرمز في صفحة Microsoft الرسمية التي فُتحت في المتصفح:</p>
      <div className="font-mono text-2xl font-black tracking-widest" dir="ltr">{auth.userCode}</div>
      <p className="text-xs font-mono">{auth.verificationUri}</p>
      <p className="text-xs text-slate-500">يُتحقق من الموافقة تلقائيًا. لا تُرسل الرمز أو كلمة المرور لأي شخص.</p>
    </div>}
   </div>}
   {status?.authorizationSaved&&<div className="space-y-2">
    {linkMode&&<div className="rounded-xl border border-blue-200 bg-white p-3 space-y-2">
      <p className="font-bold text-xs text-blue-950">
        تم اختيار رابط OneDrive الذي أدخلته، ولا يلزم البحث عن الملف مرة أخرى.
      </p>
      <p className="text-xs text-slate-600">
        يستورد الأيهم أرقام الصفوف المحددة فقط إلى مسودات محلية، ولا يغيّر الملف الأصلي.
        يجب إجراء الاستيراد بالضغط على الزر لتقليل استهلاك بيانات الإنترنت.
      </p>
      <button type="button" disabled={busy||!selectionKey}
        onClick={()=>void runImport()}
        className="px-3 py-2 bg-emerald-700 disabled:opacity-40 text-white rounded-lg text-xs font-bold flex items-center gap-1">
        {busy?<RefreshCw className="w-4 h-4 animate-spin"/>:<CloudDownload className="w-4 h-4"/>}
        استيراد الصفوف المحددة من رابط OneDrive مباشرة
      </button>
    </div>}
    {!linkMode&&<>
    <div className="flex items-center gap-2 flex-wrap">
      <input value={search} onChange={e=>setSearch(e.target.value)}
        className="border rounded-lg px-2 py-1.5 bg-white flex-1 min-w-[150px] text-xs"
        placeholder="ابحث باسم ملف Excel"/>
      <button disabled={busy} onClick={()=>void filesList()}
        className="px-3 py-1.5 bg-blue-700 text-white rounded-lg text-xs font-bold flex items-center gap-1">
        <Search className="w-3.5 h-3.5"/> ملفات Excel في حسابي
      </button>
    </div>
    {files.length>0&&<select value={status.selected?.id||''} disabled={busy}
      onChange={e=>{void selectFile(e.target.value);}}
      className="w-full border border-sky-300 bg-white rounded-lg p-2 text-xs">
      <option value="">اختر ملف Excel للربط</option>
      {files.map(f=><option value={f.id} key={f.id}>{f.name} — {(f.size/1024).toFixed(0)} KB</option>)}
    </select>}
    {status.selected&&<div className="flex items-center gap-1 text-xs font-bold text-emerald-800">
      <CheckCircle2 className="w-4 h-4"/> الملف المختار: {status.selected.name}
    </div>}
    <div className="flex items-center gap-3 flex-wrap">
      <button disabled={busy||!status.selected||!selectionKey} onClick={()=>void runImport()}
        className="px-3 py-2 bg-emerald-700 disabled:opacity-40 text-white rounded-lg text-xs font-bold flex gap-1 items-center">
        {busy?<RefreshCw className="animate-spin w-4 h-4"/>:<CloudDownload className="w-4 h-4"/>}
        سحب التغييرات وتحويلها إلى مسودات
      </button>
      <label className="flex items-center gap-2 text-xs cursor-pointer">
        <input type="checkbox" checked={auto} onChange={e=>{
          setAuto(e.target.checked);
          writeExcelPreference(AUTO_KEY,String(e.target.checked));
        }}/>
        فحص التغييرات تلقائيًا كل 5 دقائق أثناء فتح البرنامج
      </label>
    </div>
    {currentFile&&cursor?.fileId===currentFile.id&&<p className="text-xs text-slate-500">
      آخر إصدار مستورد: {new Date(cursor.checkedAt).toLocaleString('ar-EG')}</p>}
    <p className="text-xs text-slate-600">عند تغيير صف مستورد ستُعرض المراجعة؛ لا تُعدّل الفواتير المعتمدة تلقائيًا.
      أضف عمود RowID ثابتًا بملف Excel لضمان الهوية حتى بعد فرز الصفوف أو نقلها.</p>
    </>}
   </div>}
   {message&&<p role="status" className="text-xs bg-white border border-slate-200 rounded-lg px-2 py-2">{message}</p>}
  </div>
 );
}
