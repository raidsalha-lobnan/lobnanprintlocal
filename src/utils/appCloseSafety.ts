import {activeDraftNeedsAttention,activeDraftFailed,activeDraftStorage,flushAllActiveDraftSnapshots} from '../services/localActiveDrafts';

/** A queued/outbox operation is NOT the same as an uncommitted local write. */
export type AppCloseSafetySnapshot={
 pendingSync:number;
 conflictSync:number;
 archivedSync:number;
 activeDrafts:number;
 localWrites:number;
 hasUnsentChanges:boolean;
 failedLocalSave:boolean;
 failedDraftSave:boolean;
 outstandingDraftWrite:boolean;
 mayClose:boolean;
};
export type CloseSyncState={
 pendingSync:number;conflictSync:number;archivedSync:number;hasUnsentChanges:boolean;
};

const inFlight=new Set<string>();
let failedLocalSave=false;
let installed=false;
let currentSync:CloseSyncState={pendingSync:0,conflictSync:0,archivedSync:0,hasUnsentChanges:false};
const positive=(number:unknown)=>Math.max(0,Number.isFinite(Number(number))?Number(number):0);

/** Navbar publishes indicators but never clears the outbox or overrides local persistence. */
export function publishAppCloseSyncState(next:CloseSyncState):void{
 currentSync={
  pendingSync:positive(next.pendingSync),
  conflictSync:positive(next.conflictSync),
  archivedSync:positive(next.archivedSync),
  hasUnsentChanges:Boolean(next.hasUnsentChanges)
 };
}

export async function inspectAppCloseSafety():Promise<AppCloseSafetySnapshot>{
 let flushFailed=false;
 try{await flushAllActiveDraftSnapshots();}catch{flushFailed=true;}
 let drafts=0;
 try{drafts=activeDraftStorage.length;}catch{flushFailed=true;}
 const failedDraftSave=flushFailed||activeDraftFailed();
 const outstandingDraftWrite=activeDraftNeedsAttention();
 const localWrites=inFlight.size;
 return {...currentSync,activeDrafts:drafts,localWrites,
  failedLocalSave,failedDraftSave,outstandingDraftWrite,
  mayClose:!failedLocalSave&&!failedDraftSave&&!outstandingDraftWrite&&localWrites===0
 };
}

/** Explicitly warn about what cannot be guaranteed, including an edited unsaved form. */
export function describeAppCloseSafety(snapshot:AppCloseSafetySnapshot):string{
 const pending=positive(snapshot.pendingSync);
 const conflict=positive(snapshot.conflictSync);
 const archived=positive(snapshot.archivedSync);
 const lines=['هل تريد إغلاق البرنامج؟'];
 if(pending||conflict||archived||snapshot.hasUnsentChanges){
  lines.push('هناك عمليات محفوظة محليًا لم يثبت اعتمادها على السيرفر بعد.');
  lines.push('معلقة: '+pending+'، متعارضة: '+conflict+'، للمراجعة: '+archived+'.');
  lines.push('ستبقى في تخزين هذا الجهاز، وستُراجع المزامنة بعد فتح البرنامج مجددًا والاتصال بنفس الحساب والخادم.');
  if(conflict||archived)lines.push('التعارضات والعمليات المؤرشفة قد تحتاج إلى مراجعة يدوية، ولا يعني الاتصال وحده نجاح اعتمادها.');
 }else lines.push('العمليات المحفوظة محليًا لا تُحذف عند الإغلاق.');
 if(snapshot.activeDrafts>0)
  lines.push('توجد '+snapshot.activeDrafts+' مسودة محفوظة محليًا؛ راجعها عند العودة.');
 lines.push('احفظ المدخلات غير المحفوظة داخل أي نموذج قبل المتابعة.');
 if(!snapshot.mayClose)
  lines.push('لا يمكن الإغلاق بأمان الآن: يوجد حفظ محلي غير مكتمل أو خطأ في التخزين. راجع الحفظ ثم حاول مجددًا.');
 return lines.join('\n');
}

type HostWithCloseSafety=Window&{
 __lobnanGetCloseSafetySnapshot?:()=>Promise<AppCloseSafetySnapshot>;
};

/** Install before React mounts, so it also works for system close / Alt+F4. */
export function installAppCloseSafetyBridge(win:Window=window):void{
 if(installed)return;
 installed=true;
 const started=(event:Event)=>{
  const id=(event as CustomEvent<{writeId?:string}>).detail?.writeId;
  if(id)inFlight.add(id);
 };
 const finished=(event:Event)=>{
  const id=(event as CustomEvent<{writeId?:string}>).detail?.writeId;
  if(id)inFlight.delete(id);
 };
 const failed=(event:Event)=>{
  finished(event);
  failedLocalSave=true;
 };
 win.addEventListener('accounting_save_started',started);
 win.addEventListener('accounting_local_saved',finished);
 win.addEventListener('accounting_save_error',failed);
 (win as HostWithCloseSafety).__lobnanGetCloseSafetySnapshot=inspectAppCloseSafety;
}
