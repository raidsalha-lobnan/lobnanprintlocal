import React,{useEffect,useRef,useState} from 'react';
import {Search,ShieldCheck,AlertTriangle} from 'lucide-react';
import {useAccounting} from '../context/AccountingContext';
import {getCurrentSessionActorId} from '../services/secureAuth';
import {findTaxAuditRefs,readTaxAuditLocal} from '../services/sharedTaxArchive';
import {AUDIT_LIMIT,auditKey} from '../../local-server/document-audit-projection.mjs';
import {AUDIT_LABELS,collectAuditRefs,compareDocumentAudit,type AuditEntity,type AuditRef,type AuditReply,type AuditResult,type AuditServerRow} from '../sync-next/documentAudit';

const labels:Record<AuditResult['status'],string>={
 match:'متطابق',version:'المحتوى متطابق — الإصدار مختلف',different:'اختلاف في المحتوى',pending:'عملية محلية تحتاج متابعة',
 'local-only':'لم يظهر مركزياً ضمن الصلاحيات','server-only':'مركزي — لا نسخة محلية مقروءة',unverified:'غير متحقق مركزياً'
};
const colors:Record<AuditResult['status'],string>={match:'text-emerald-300',version:'text-amber-300',different:'text-amber-300',pending:'text-amber-300','local-only':'text-amber-300','server-only':'text-sky-300',unverified:'text-slate-400'};
const fmt=(n:number|null)=>n===null?'—':n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
function AuditSide({row,side}:{row?:AuditServerRow;side:string}){
 return <div className="rounded-lg border border-slate-600 bg-slate-900 p-3 min-w-0">
  <h4 className="font-bold text-slate-300 mb-2">{side}</h4>
  {!row?<p className="text-slate-400">لا توجد نسخة مقروءة في نتيجة الفحص.</p>:<>
   <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-300">
    <div>رقم المستند: <bdi className="text-white">{row.summary.number}</bdi></div>
    <div>التاريخ: <bdi>{row.summary.date||'—'}</bdi></div>
    <div>الطرف: <span className="text-white break-words">{row.summary.party||'—'}</span></div>
    <div>الإجمالي: <bdi className="text-white">{fmt(row.summary.amount)} {row.summary.currency}</bdi></div>
    {row.entity==='journalEntries'&&<><div>مدين: <bdi>{fmt(row.summary.debit)}</bdi></div><div>دائن: <bdi>{fmt(row.summary.credit)}</bdi></div></>}
    {!!row.summary.tempNumber&&<div>رقم مؤقت: <bdi>{row.summary.tempNumber}</bdi></div>}
    <div>الإصدار: <bdi className="break-all">{row.version}</bdi></div>
    {row.summary.status&&<div>الحالة المسجلة: <bdi>{row.summary.status}</bdi></div>}
    {row.summary.reference&&<div className="sm:col-span-2 break-all">المرجع المرتبط: <bdi>{row.summary.reference}</bdi></div>}
    {row.summary.description&&<div className="sm:col-span-2 break-words">البيان: {row.summary.description}</div>}
   </div>
  </>}
 </div>;
}
export function DocumentAuditCenter(){
 const a=useAccounting(),actor=getCurrentSessionActorId();
 const canAudit=!!actor&&a.hasPermission('view')&&a.hasPermission('view_accounting');
 const allowed=(Object.keys(AUDIT_LABELS) as AuditEntity[]).filter(e=>
   e==='invoices'?(a.hasPermission('view_invoices')||a.hasPermission('view_pos')):
   e==='taxInvoices'||e==='salesReturns'?a.hasPermission('view_invoices'):
   e==='purchases'||e==='purchaseReturns'?a.hasPermission('view_inventory'):canAudit);
 const [type,setType]=useState<AuditEntity|'all'>('all'),[query,setQuery]=useState('');
 const [busy,setBusy]=useState(false),[result,setResult]=useState<AuditResult[]|null>(null);
 const [checked,setChecked]=useState(''),[warning,setWarning]=useState(''),[truncated,setTruncated]=useState(false);
 const generation=useRef(0);
 useEffect(()=>{generation.current++;setResult(null);setChecked('');setWarning('');setBusy(false);return()=>{generation.current++;};},[actor]);
 useEffect(()=>()=>{generation.current++;},[]);
 const reset=()=>{setResult(null);setChecked('');setWarning('');setTruncated(false);};
 const run=async()=>{
  const q=query.trim(),repo=a.unifiedRepository;
  if(!repo||!canAudit||busy||q.length<2||q.length>100)return;
  const entities=type==='all'?allowed:allowed.filter(e=>e===type);
  if(!entities.length)return;
  const ticket=++generation.current;
  const live=()=>generation.current===ticket&&actor===getCurrentSessionActorId();
  setBusy(true);reset();
  try{
   // The already-rendered context is only a search index. Actual comparison
   // reads exact local IDs from IndexedDB; no full database snapshot is fetched.
   const local=collectAuditRefs({invoices:a.invoices,purchases:a.purchases,vouchers:a.vouchers,debtClearings:a.debtClearings,
      journalEntries:a.journalEntries,expenses:a.expenses,salesReturns:a.salesReturns,purchaseReturns:a.purchaseReturns},
      entities,q);
   const [queue,tax]=await Promise.all([repo.findAuditQueueRefs(q,entities),
    entities.includes('taxInvoices')?findTaxAuditRefs(q).catch(()=>({keys:[] as AuditRef[],truncated:false})):
    Promise.resolve({keys:[],truncated:false})]);
   const candidates=[...new Map([...queue.keys,...local.keys,...tax.keys].map(k=>[auditKey(k.entity,k.id),k])).values()];
   const keys=candidates.slice(0,AUDIT_LIMIT);
   let server:AuditReply|null=null,networkError='';
   try{server=await repo.fetchDocumentAudit(q,entities,keys);}
   catch{networkError='تعذر التحقق المباشر من PostgreSQL. النتائج المحلية غير مؤكدة؛ تحقق من الاتصال وصلاحيات الحساب وتحديث السيرفر.';}
   if(!live())return;
   // Match by exact entity/ID, not by duplicate document number or party name.
   // Server candidates also receive exact local reads even if their local text differs.
   const refs=[...new Map([...keys,...(server?.records||[])].filter(k=>!server||server.entities.includes(k.entity)).map(k=>[auditKey(k.entity,k.id),{entity:k.entity,id:k.id}])).values()];
   const [rows,taxes]=await Promise.all([repo.readLocalDocumentAudit(refs),readTaxAuditLocal(refs.filter(k=>k.entity==='taxInvoices').map(k=>k.id))]);
   if(!live())return;
   const user=a.getCurrentUser(),role=a.roles.find(r=>r.id===user.roleId);
   const admin=role?.code==='SYS_ADMIN'||role?.code==='GEN_MGR';
   const branches=user.allowedBranchIds||[];
   const scoped=rows.filter(r=>admin||(
    (!user.companyId||!r.value.companyId||r.value.companyId===user.companyId)&&
    (branches.includes('*')||branches.includes(String(r.value.branchId||r.value.defaultBranchId||'')))));
   const compared=await compareDocumentAudit([...scoped,...taxes],server);
   if(!live())return;
   setResult(compared);setChecked(server?.checkedAt||'');setWarning(networkError);
   setTruncated(local.truncated||queue.truncated||tax.truncated||candidates.length>AUDIT_LIMIT||!!server?.truncated);
  }catch{
   if(live())setWarning('تعذر إكمال الفحص الآمن. لم يتم تعديل أي سجل أو إرسال أي عملية.');
  }finally{if(live())setBusy(false);}
 };
 if(!canAudit)return <p className="p-4 text-amber-300">يلزم توفر صلاحية عرض الحسابات لاستخدام مركز الفحص والتدقيق.</p>;
 return <section dir="rtl" className="space-y-4 text-sm">
  <header className="flex flex-wrap items-center justify-between gap-2">
   <div><h3 className="font-bold text-white flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-emerald-400"/>مركز الفحص والتدقيق المحاسبي</h3>
    <p className="text-xs text-slate-400 mt-1">مقارنة مباشرة مع PostgreSQL — قراءة فقط، دون تعديل أو إعادة إرسال.</p></div>
   <span className="text-xs text-slate-300">{checked?'آخر تحقق: '+new Date(checked).toLocaleString('ar'):'لم يتم التحقق مركزياً بعد'}</span>
  </header>
  <form onSubmit={e=>{e.preventDefault();void run();}} className="flex flex-wrap items-center gap-2">
   <label className="sr-only" htmlFor="document-audit-entity">نوع المستند</label>
   <select id="document-audit-entity" value={type} disabled={busy} onChange={e=>{setType(e.target.value as AuditEntity|'all');reset();}} className="bg-slate-950 border border-slate-600 rounded-lg text-slate-100 px-3 py-2 text-xs">
    <option value="all">جميع المستندات المسموح بها</option>{allowed.map(e=><option key={e} value={e}>{AUDIT_LABELS[e]}</option>)}
   </select>
   <label className="sr-only" htmlFor="document-audit-query">البحث في المستندات</label>
   <input id="document-audit-query" value={query} disabled={busy} maxLength={100} onChange={e=>{setQuery(e.target.value);reset();}} placeholder="رقم مستند، معرف داخلي، اسم طرف أو تاريخ..." className="flex-1 min-w-[180px] bg-slate-950 border border-slate-600 rounded-lg text-slate-100 placeholder:text-slate-400 px-3 py-2 text-xs"/>
   <button type="submit" disabled={busy||query.trim().length<2||!a.unifiedRepository} className="flex gap-2 items-center rounded-lg px-3 py-2 bg-blue-600 text-white text-xs font-bold disabled:opacity-50"><Search className="w-4 h-4"/>{busy?'جارٍ الفحص…':'بحث ومقارنة'}</button>
  </form>
  {warning&&<p role="alert" className="p-3 rounded bg-amber-900/30 text-amber-200 text-xs flex gap-2"><AlertTriangle className="w-4 h-4 shrink-0"/>{warning}</p>}
  {truncated&&<p className="text-amber-200 text-xs">النتائج محدودة لحماية سرعة السيرفر؛ حدّد نوع المستند أو استخدم رقمًا أدق.</p>}
  {result&&<div className="space-y-3">
   <div className="flex flex-wrap gap-3 text-xs text-slate-300">
    <span>النتائج: {result.length}</span><span className="text-emerald-300">متطابق: {result.filter(r=>r.status==='match').length}</span><span className="text-amber-300">تحتاج مراجعة/غير متحقق: {result.filter(r=>r.status!=='match').length}</span>
   </div>
   {!result.length&&<p className="p-4 border border-slate-700 rounded-lg text-slate-400">لا توجد نتائج مقروءة تطابق البحث ضمن الصلاحيات الحالية.</p>}
   {result.map(r=><article key={auditKey(r.ref.entity,r.ref.id)} className="border border-slate-700 rounded-lg p-3 bg-slate-950/40 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2"><strong>{AUDIT_LABELS[r.ref.entity]} — <bdi>{r.server?.summary.number||r.local?.summary.number}</bdi></strong><span className={'font-bold text-xs '+colors[r.status]}>{labels[r.status]}</span></div>
    <p className="text-[11px] text-slate-400 break-all">المعرف الداخلي: <bdi>{r.ref.id}</bdi></p>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-2"><AuditSide row={r.local} side="الجهاز الحالي"/><AuditSide row={r.server} side="PostgreSQL"/></div>
    {!!r.local?.queueStatus&&<p className="text-xs text-amber-300">الطلب المحلي: {r.local.queueStatus==='conflict'?'تعارض':r.local.queueStatus==='rejected'?'مرفوض':'معلق'} — لم يتم تغييره أو تأكيده بهذا الفحص.</p>}
    {r.local&&r.server&&r.status==='different'&&<p className="text-xs text-amber-200">بصمة المحتوى مختلفة، وقد يكون الاختلاف في بند أو حقل لا يظهر في الملخص.</p>}
    {r.ref.entity==='taxInvoices'&&<p className="text-[11px] text-slate-400">سجل ضريبي للطباعة: مقارنة البيانات والختم المحفوظ، لا صورة PDF القديمة. النسخ المحلية المعروضة مرتبطة بالحساب الحالي.</p>}
   </article>)}
  </div>}
  <p className="text-[11px] text-slate-400">التطابق يؤكد تطابق النسختين وقت القراءة، ولا يُعدّ اعتمادًا للقيود أو تسوية للأرصدة أو إثباتًا لاكتمال المزامنة.</p>
 </section>;
}
