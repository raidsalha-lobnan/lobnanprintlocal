import type {Invoice,PrintJobOrder} from '../types';
import type {StoredRecord,RecordVersion,EntityName} from '../sync-next/types';
import {isDirectDriveId} from './googleDriveDirectCore';

type DocEntity='invoices'|'printOrders';
type Candidate={entity:DocEntity;docId:string;attachmentId:string;driveFileId:string};
export function planOriginalCleanup(invoices:readonly Invoice[],
 printOrders:readonly PrintJobOrder[]=[],limit=100000):Candidate[]{
 const candidates:Candidate[]=[];
 const push=(entity:DocEntity,docs:readonly (Invoice|PrintJobOrder)[])=>{
  for(const doc of docs)for(const item of doc.items||[])for(const att of item.attachments||[]){
   // Never delete historical encrypted originals or pending uploads.
   if(att.storageType!=='drive'||!isDirectDriveId(att.driveFileId))continue;
   candidates.push({entity,docId:doc.id,attachmentId:att.id,
    driveFileId:att.driveFileId!});
   if(candidates.length>=limit)return;
  }
 };
 push('invoices',invoices);
 if(candidates.length<limit)push('printOrders',printOrders);
 return candidates;
}
export function isOriginalReferenceAcknowledged(row:StoredRecord,c:Candidate):boolean{
 if(row.entity!==c.entity||row.id!==c.docId||!row.value||row.version<1)return false;
 const doc=row.value as unknown as Invoice|PrintJobOrder;
 return Array.isArray(doc.items)&&doc.items.some(item=>
  Array.isArray(item.attachments)&&item.attachments.some(att=>
   att.id===c.attachmentId&&att.storageType==='drive'&&
   att.driveFileId===c.driveFileId&&!att.data&&!att.localBlobId
  ));
}
export async function cleanServerAcknowledgedOriginals({
 invoices,printOrders=[],resolve,localExists,removeLocal
}:{
 invoices:readonly Invoice[];printOrders?:readonly PrintJobOrder[];
 resolve:(keys:readonly RecordVersion[])=>Promise<StoredRecord[]>;
 localExists:(id:string)=>Promise<boolean>;
 removeLocal:(id:string)=>Promise<boolean>;
}):Promise<number>{
 // Scan until 30 originals that actually remain on THIS device are found.
 // Already-deleted older references must not starve later pending cleanups.
 const pending:Candidate[]=[];
 for(const candidate of planOriginalCleanup(invoices,printOrders)){
  if(!await localExists(candidate.attachmentId))continue;
  pending.push(candidate);
  if(pending.length>=30)break;
 }
 if(!pending.length)return 0;
 const keys:RecordVersion[]=[];
 const seen=new Set<string>();
 for(const c of pending){
  const key=c.entity+'\u001f'+c.docId;
  if(seen.has(key))continue;
  seen.add(key);
  keys.push({entity:c.entity as EntityName,id:c.docId,version:1});
 }
 const rows=await resolve(keys);
 let cleaned=0;
 for(const candidate of pending){
  const record=rows.find(r=>r.entity===candidate.entity&&r.id===candidate.docId);
  if(!record||!isOriginalReferenceAcknowledged(record,candidate))continue;
  if(await removeLocal(candidate.attachmentId))cleaned++;
 }
 return cleaned;
}
