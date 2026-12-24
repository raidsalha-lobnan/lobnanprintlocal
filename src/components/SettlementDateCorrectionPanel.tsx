import React,{useState,useId} from 'react';
import type {SyncCommand} from '../sync-next/types';
import type {LocalSyncDb} from '../sync-next/localDb';
import {rejectedSettlementWithInvalidDate} from '../sync-next/settlementDateCorrection';
import {isValidVoucherDate} from '../utils/voucherDate';
import {getCurrentSessionActorId} from '../services/secureAuth';

export function SettlementDateCorrectionPanel({cmd,busy,onCorrect,archived=false}:{
 cmd:SyncCommand;busy:boolean;onCorrect:(date:string)=>Promise<void>;archived?:boolean
}){
 const [date,setDate]=useState('');
 const dateInputId=useId();
 const voucher=rejectedSettlementWithInvalidDate(cmd);
 if(!voucher)return null;
 if(!cmd.actorId||cmd.actorId!==getCurrentSessionActorId())
  return <p className="mt-2 text-xs text-amber-200">يتطلب تصحيح السند الدخول بالحساب الذي أنشأه. {cmd.actorId?'الطلب يخص حسابًا آخر.':'لا يوجد معرّف مستخدم موثّق في الطلب القديم؛ يلزم مراجعته دون إعادة إنشاء السند.'}</p>;
 return <div className="mt-3 rounded-lg border border-sky-500/50 bg-slate-950/60 p-3 space-y-2 text-xs">
  <div className="font-bold text-sky-200">{archived?'استعادة السند المؤرشف وتصحيح تاريخه':'تصحيح تاريخ السند المرفوض'}</div>
  <div className="text-slate-200">{voucher.type==='receipt'?'قبض':'صرف'} — {String(voucher.partyName||'')} — {String(voucher.amount)} {String(voucher.currency||'')}</div>
  <p className="text-slate-300">اختر التاريخ الفعلي للسند. سيبقى المبلغ ومعرّف العملية دون تغيير؛ يتحقق الخادم من عدم ترحيله سابقًا قبل الاعتماد.</p>
  <div className="flex flex-wrap items-center gap-2">
   <label htmlFor={dateInputId} className="text-slate-200">تاريخ السند الصحيح</label>
   <input id={dateInputId} type="date" value={date} onChange={e=>setDate(e.target.value)}
    className="rounded-md border border-slate-600 bg-slate-900 text-white px-2 py-1.5" disabled={busy}/>
   <button type="button" disabled={busy||!isValidVoucherDate(date)}
    onClick={()=>void onCorrect(date)}
    className="px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-600 text-white font-bold disabled:opacity-50">
    {archived?'استعادة وتصحيح وإعادة المزامنة':'حفظ التصحيح وإعادة المزامنة'}
   </button>
  </div>
 </div>;
}

/** Lazy, narrowly scoped archive inspection: no reads on normal save/sync.
 * Reviewed archives can be inspected too; original archive is never deleted. */
export function ArchivedSettlementDateRecovery({archiveId,db,busy,onRestore}:{
 archiveId:string;db:LocalSyncDb;busy:boolean;onRestore:(cmd:SyncCommand,date:string)=>Promise<void>
}){
 const [commands,setCommands]=useState<SyncCommand[]|null>(null);
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState('');
 const load=async()=>{
  setLoading(true);setError('');
  try{setCommands(await db.listArchivedSettlementDateCandidates(archiveId));}
  catch(e){setError('تعذر فحص الأرشيف: '+String(e instanceof Error?e.message:e));}
  finally{setLoading(false);}
 };
 return <div className="mt-2 space-y-2">
  <button type="button" className="rounded bg-sky-800 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
   onClick={()=>void load()} disabled={busy||loading}>
   {loading?'جارٍ فحص الأرشيف…':commands===null?'عرض السندات المرفوضة القابلة للاستعادة':'تحديث السندات المؤرشفة'}
  </button>
  {error&&<p role="alert" className="text-xs text-amber-200">{error}</p>}
  {commands!==null&&(commands.length===0?
   <p className="text-xs text-slate-300">لا يوجد سند غير مرحّل مؤهل للتصحيح لهذا الحساب في الأرشيف. قد يكون سبق تأكيده أو طلب تصحيحه.</p>:
   commands.map(cmd=><div key={cmd.id}><SettlementDateCorrectionPanel cmd={cmd} archived busy={busy||loading}
    onCorrect={async date=>{
     setError('');
     try{await onRestore(cmd,date);await load();}
     catch(e){setError('لم تتم الاستعادة: '+String(e instanceof Error?e.message:e));}
    }}/></div>)
  )}
 </div>;
}
