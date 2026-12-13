import React,{useCallback,useEffect,useRef,useState} from 'react';
import {CheckCircle2,CloudDownload,FileSpreadsheet,FolderOpen,RefreshCw,ShieldCheck,Unplug} from 'lucide-react';
import {ONEDRIVE_CURSOR_KEY} from '../services/oneDriveDraftImport';
import {readExcelPreference,writeExcelPreference} from '../services/excelStoragePreferences';

type ExcelFile={
 id:string;name:string;size?:number;modifiedAt?:string;
 isOneDriveFolder:boolean;available:boolean;eTag?:string;
};
type SourceState={configured:boolean;selected:ExcelFile|null};
type ReadResult=ExcelFile&{changed:boolean;eTag:string;dataBase64?:string};
type Native={
 oneDriveLocalState:()=>Promise<SourceState>;
 oneDriveLocalPick:()=>Promise<ExcelFile|null>;
 oneDriveLocalRead:(o:{knownHash?:string})=>Promise<ReadResult>;
 oneDriveLocalDisconnect:()=>Promise<SourceState>;
};
type Summary={added:number;unchanged:number;changedForReview:number;skippedApproved:number;unstableRowIds:number};
const CURSOR_KEY='accounting_onedrive_local_sync_cursor_v1';
const AUTO_KEY='accounting_onedrive_local_auto_5min_v1';
const api=():Native|null=>{
 const bridge=(globalThis as unknown as {electronAPI?:Partial<Native>}).electronAPI;
 return bridge?.oneDriveLocalRead&&bridge.oneDriveLocalPick&&bridge.oneDriveLocalState?
    bridge as Native:null;
};
const cursor=():{id:string;hash:string;selectionKey:string;checkedAt:number}|null=>{
 try{
  const data=JSON.parse(readExcelPreference(CURSOR_KEY,'null'));
  return typeof data?.id==='string'&&typeof data?.hash==='string'&&
   typeof data?.selectionKey==='string'?data:null;
 }catch{return null;}
};
const errorText=(error:unknown)=>{
 const code=error instanceof Error?error.message:String(error);
 if(code.includes('ONEDRIVE_LOCAL_FILE_UNAVAILABLE'))
  return 'تعذّر الوصول للملف المتزامن. تأكد من تشغيل OneDrive ومن أن الملف متاح على هذا الجهاز، ثم أعد المحاولة.';
 if(code.includes('ONEDRIVE_LOCAL_FILE_CHANGING_RETRY'))
  return 'كان OneDrive يحدّث الملف أثناء القراءة. أعد المحاولة بعد انتهاء المزامنة.';
 if(code.includes('ONEDRIVE_LOCAL_INVALID_XLSX'))
  return 'المصدر ليس ملف XLSX صالحًا؛ لم تُستورد أي مسودات.';
 if(code.includes('ONEDRIVE_LOCAL_INVALID_FILE'))
  return 'يجب أن يكون الملف XLSX غير فارغ وحجمه أقل من 20 ميغابايت.';
 return code;
};
export function OneDriveLocalImportPanel({
 onImport,selectionKey
}:{onImport:(buffer:ArrayBuffer,file:{id:string;name:string;eTag:string})=>Promise<Summary>|Summary;
  selectionKey:string}){
 const native=api();
 const [source,setSource]=useState<SourceState|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [auto,setAuto]=useState(()=>readExcelPreference(AUTO_KEY)==='true');
 const importing=useRef(false),alive=useRef(true);
 useEffect(()=>{
  alive.current=true;
  if(native)void native.oneDriveLocalState()
   .then(state=>{if(alive.current)setSource(state);})
   .catch(err=>{if(alive.current)setMessage(errorText(err));});
  return()=>{alive.current=false;};
 },[]);
 const choose=async()=>{
  if(!native)return;
  setBusy(true);
  try{
   const selected=await native.oneDriveLocalPick();
   if(selected){
    const state=await native.oneDriveLocalState();
    setSource(state);
    setMessage(selected.isOneDriveFolder
      ?'تم اختيار ملف من OneDrive. سيقرأ الأيهم نسخته المحلية المتزامنة دون كلمة مرور.'
      :'تم اختيار ملف محلي. للاستيراد السحابي التلقائي اختر نسخة الملف من مجلد OneDrive المتزامن.');
   }
  }catch(err){setMessage(errorText(err));}
  finally{setBusy(false);}
 };
 const importRows=useCallback(async(silent=false)=>{
  if(!native||importing.current||!source?.selected)return;
  if(!selectionKey){
   if(!silent)setMessage('حدد أرقام صفوف Excel المطلوبة قبل الاستيراد.');
   return;
  }
  importing.current=true;
  if(!silent)setBusy(true);
  try{
   const previous=cursor();
   const file=await native.oneDriveLocalRead({
    knownHash:previous?.id===source.selected.id&&
      previous.selectionKey===selectionKey?previous.hash:''
   });
   if(!file.changed||!file.dataBase64){
    if(alive.current&&!silent)setMessage('لم يتغير الملف أو الصفوف المختارة منذ الاستيراد السابق.');
    return;
   }
   const binary=atob(file.dataBase64);
   const bytes=new Uint8Array(binary.length);
   for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
   // Commit drafts and row receipts before advancing the version checkpoint.
   const merged=await onImport(bytes.buffer,{
    id:file.id,name:file.name,eTag:file.eTag
   });
   writeExcelPreference(CURSOR_KEY,JSON.stringify({
    id:file.id,hash:file.eTag,selectionKey,checkedAt:Date.now()
   }));
   if(alive.current)setMessage(
    'تمت قراءة الصفوف المحددة: '+merged.added+' مسودة جديدة، '+
    merged.unchanged+' مستوردة دون تغيير، '+merged.changedForReview+
    ' تغيّرات تحتاج مراجعة، '+merged.skippedApproved+' صفًا له فاتورة سابقة.'+
    (merged.unstableRowIds?' يُنصح بإضافة RowID ثابت للصفوف.':'')
   );
  }catch(err){
   if(alive.current)setMessage('لم يكتمل الاستيراد: '+errorText(err));
  }finally{importing.current=false;if(alive.current)setBusy(false);}
 },[native,source?.selected?.id,selectionKey,onImport]);
 useEffect(()=>{
  if(!auto||!source?.selected?.available||!selectionKey)return;
  // Automatic checks run only while the desktop app is open. We do not
  // poll a remote URL or create invoices in the background.
  const interval=window.setInterval(()=>{void importRows(true);},5*60*1000);
  return()=>window.clearInterval(interval);
 },[auto,source?.selected?.id,source?.selected?.available,selectionKey,importRows]);
 const detach=async()=>{
  if(!native||!window.confirm('فصل ملف OneDrive المحلي؟ ستبقى المسودات والفواتير دون حذف.'))return;
  setBusy(true);
  try{
   setSource(await native.oneDriveLocalDisconnect());
   setMessage('تم فصل ملف المصدر عن هذا الجهاز دون حذف أي مسودة أو فاتورة.');
  }catch(err){setMessage(errorText(err));}
  finally{setBusy(false);}
 };
 if(!native)return <p className="text-xs text-amber-800">
  اختيار ملف OneDrive المتزامن متاح في تطبيق الأيهم على ويندوز. استخدم وضع المتصفح للنسخ واللصق هنا.
 </p>;
 return <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3" dir="rtl">
  <div className="flex flex-wrap items-center gap-2 justify-between">
   <div className="font-bold flex items-center gap-2 text-sm">
    <FolderOpen className="w-5 h-5 text-blue-600"/> ملف OneDrive المتزامن على ويندوز
   </div>
   {source?.configured&&<button type="button" onClick={()=>void detach()}
    disabled={busy} className="flex gap-1 items-center text-xs border rounded-lg p-2 text-rose-700">
    <Unplug className="w-4 h-4"/> فصل الملف
   </button>}
  </div>
  <p className="text-xs text-slate-600">
   اختر ملف XLSX من مجلد OneDrive مرة واحدة. يقوم OneDrive بمزامنته في ويندوز،
   ويقرأ الأيهم الملف عند الطلب دون تسجيل دخول إضافي أو تنزيل يدوي.
  </p>
  {source?.selected&&<div className="border rounded-lg bg-white px-3 py-2 text-xs space-y-1">
   <p className="flex gap-1 items-center font-bold">
    {source.selected.available?<CheckCircle2 className="w-4 h-4 text-green-600"/>:
      <RefreshCw className="w-4 h-4 text-amber-600"/>}
    {source.selected.name}
   </p>
   <p className={source.selected.isOneDriveFolder?'text-emerald-700':'text-amber-700'}>
    {source.selected.isOneDriveFolder?'تم التعرف على مجلد OneDrive.':
      'هذا الملف ليس داخل مجلد OneDrive معروف؛ قد لا تصله تحديثات السحابة.'}
   </p>
   {!source.selected.available&&<p className="text-rose-700">
    الملف غير متاح حاليًا. افحص OneDrive أو اختره مجددًا.
   </p>}
  </div>}
  <div className="flex flex-wrap items-center gap-2">
   <button type="button" disabled={busy} onClick={()=>void choose()}
    className="px-3 py-2 rounded-lg border border-blue-300 bg-white text-blue-800 font-bold text-xs">
    <FileSpreadsheet className="w-4 h-4 inline ml-1"/> {source?.selected?'تغيير الملف':'اختيار الملف من OneDrive'}
   </button>
   <button type="button" disabled={busy||!source?.selected?.available||!selectionKey}
    onClick={()=>void importRows()} className="px-3 py-2 rounded-lg bg-blue-700 text-white font-bold text-xs disabled:opacity-40 flex items-center gap-1">
    {busy?<RefreshCw className="w-4 h-4 animate-spin"/>:<CloudDownload className="w-4 h-4"/>}
    استيراد الصفوف المحددة
   </button>
  </div>
  <label className="flex items-center gap-2 text-xs cursor-pointer">
   <input type="checkbox" checked={auto} onChange={e=>{
    setAuto(e.target.checked);writeExcelPreference(AUTO_KEY,String(e.target.checked));
   }}/>
   فحص تغيّر الملف تلقائيًا كل 5 دقائق أثناء تشغيل البرنامج
  </label>
  <p className="text-xs text-slate-500 flex items-center gap-1">
   <ShieldCheck className="w-4 h-4"/> القراءة فقط؛ لا يتم تعديل ملف Excel أو ترحيل الفواتير تلقائيًا.
  </p>
  {message&&<p role="status" className="rounded-lg bg-white border px-3 py-2 text-xs">{message}</p>}
 </div>;
}
