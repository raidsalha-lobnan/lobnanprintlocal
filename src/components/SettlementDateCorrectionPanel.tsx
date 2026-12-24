import React,{useState} from 'react';
import {SyncCommand} from '../sync-next/types';
import {rejectedSettlementWithInvalidDate} from '../sync-next/settlementDateCorrection';
import {isValidVoucherDate} from '../utils/voucherDate';
import {getCurrentSessionActorId} from '../services/secureAuth';

export function SettlementDateCorrectionPanel({cmd,busy,onCorrect}:{
 cmd:SyncCommand;busy:boolean;onCorrect:(date:string)=>Promise<void>
}){
 const [date,setDate]=useState('');
 const voucher=rejectedSettlementWithInvalidDate(cmd);
 if(!voucher||cmd.actorId!==getCurrentSessionActorId())return null;
 return <div className="mt-3 rounded-lg border border-sky-500/50 bg-slate-950/60 p-3 space-y-2 text-xs">
  <div className="font-bold text-sky-200">تصحيح تاريخ السند المرفوض</div>
  <div className="text-slate-200">{voucher.type==='receipt'?'قبض':'صرف'} — {String(voucher.partyName||'')} — {String(voucher.amount)} {String(voucher.currency||'')}</div>
  <p className="text-slate-300">اختر التاريخ الفعلي للسند. سيبقى المبلغ ومعرّف العملية دون تغيير؛ يتحقق الخادم من عدم ترحيله سابقًا قبل الاعتماد.</p>
  <div className="flex flex-wrap items-center gap-2">
   <label htmlFor={'repair-date-'+cmd.id} className="text-slate-200">تاريخ السند الصحيح</label>
   <input id={'repair-date-'+cmd.id} type="date" value={date} onChange={e=>setDate(e.target.value)}
    className="rounded-md border border-slate-600 bg-slate-900 text-white px-2 py-1.5" disabled={busy}/>
   <button type="button" disabled={busy||!isValidVoucherDate(date)}
    onClick={()=>void onCorrect(date)}
    className="px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-600 text-white font-bold disabled:opacity-50">
    حفظ التصحيح وإعادة المزامنة
   </button>
  </div>
 </div>;
}
