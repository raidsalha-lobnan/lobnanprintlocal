import type {TaxPrintCurrency} from '../utils/taxPrintCurrency';
import {durableWriteTransaction} from '../sync-next/durableWriteTransaction';
export type TaxTextPlacement={x?:number;y?:number;angle?:number;size?:number};
export type TaxTextPlacementMap=Partial<Record<string,TaxTextPlacement>>;
export type TaxInvoiceLine={item:string;qty:string;price:string;fontSize?:number;positions?:TaxTextPlacementMap};
export type TaxHandStyle='ruqaa'|'lemonada'|'katibeh'|'lateef'|'playpen'|'mikhak'|'marhey'|'ruwudu'|'rakkas'|'alkalami';
export type TaxHeaderFontKey='customer'|'address'|'date'|'note'|'total'|'vat'|'grand'|'words';
export type TaxPrintData={serial:string;date:string;customer:string;address:string;lines:TaxInvoiceLine[];vat:string;note:string;words:string;size:number;cancelEmpty:boolean;headerSizes:Partial<Record<TaxHeaderFontKey,number>>;style:TaxHandStyle;playpenWeight:number;contextual:boolean;alternate:'standard'|'ss01'|'ss02';applyStamp:boolean;positions?:TaxTextPlacementMap;currency?:TaxPrintCurrency};
export type TaxPrintRecord={id:string;createdAt:string;updatedAt:string;data:TaxPrintData;stampData:string;totalCents:number;renderedPng:Blob;serial:string;shared?:boolean;templateVersion?:'tax-v1';fieldsOnly?:boolean};
const DB='lobnan-tax-print-archive-v1',STORE='documents';
export function nextTaxSerial(serials:readonly string[]):string{
 let max=-1,width=0;
 for(const serial of serials){if(!/^\d{1,12}$/.test(serial))continue;const n=Number(serial);if(n>max){max=n;width=serial.length;}else if(n===max)width=Math.max(width,serial.length);}
 if(max<0)return '';
 if(max>=999999999999)return '';
 return String(max+1).padStart(width,'0');
}
async function serialKeys(store:IDBObjectStore):Promise<string[]>{
 // IDBIndex.getAllKeys() returns primary IDs, not indexed serials.
 return new Promise<string[]>((resolve,reject)=>{
  const keys:string[]=[];
  const request=store.index('serial').openKeyCursor();
  request.onerror=()=>reject(request.error);
  request.onsuccess=()=>{const cursor=request.result;if(!cursor){resolve(keys);return;}if(typeof cursor.key==='string')keys.push(cursor.key);cursor.continue();};
 });
}
export async function getNextTaxSerial():Promise<string>{
 const db=await openTaxArchive();try{return nextTaxSerial(await serialKeys(db.transaction(STORE,'readonly').objectStore(STORE)));}finally{db.close();}
}
export function req<T>(r:IDBRequest<T>):Promise<T>{return new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
export function done(tx:IDBTransaction):Promise<void>{return new Promise((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||Error('ARCHIVE_ABORTED'));tx.onerror=()=>reject(tx.error||Error('ARCHIVE_WRITE_FAILED'));});}
export async function openTaxArchive(){
 const r=indexedDB.open(DB,2);
 r.onupgradeneeded=()=>{
  const db=r.result;
  if(!db.objectStoreNames.contains(STORE)){const store=db.createObjectStore(STORE,{keyPath:'id'});store.createIndex('serial','serial',{unique:true});}
  if(!db.objectStoreNames.contains('sharedState'))db.createObjectStore('sharedState');
 };
 return new Promise<IDBDatabase>((resolve,reject)=>{
  let settled=false;const timeout=setTimeout(()=>{settled=true;reject(Error('ARCHIVE_OPEN_TIMEOUT'));},5000);
  r.onsuccess=()=>{clearTimeout(timeout);if(settled){r.result.close();return;}settled=true;resolve(r.result);};
  r.onerror=()=>{clearTimeout(timeout);if(!settled){settled=true;reject(r.error);}};
  r.onblocked=()=>{clearTimeout(timeout);if(!settled){settled=true;reject(Error('ARCHIVE_BLOCKED'));}};
 });
}
/** Local print-only archive; no repository, ledger, inventory, party or server writes. */
export async function saveTaxPrintRecord(record:TaxPrintRecord,expectedUpdatedAt?:string){
 if(!record.id||record.serial!==record.data.serial||!/^\d{1,12}$/.test(record.serial)||(!record.renderedPng.size&&record.templateVersion!=='tax-v1'))throw Error('INVALID_PRINT_RECORD');
 const db=await openTaxArchive();
 try{
  const tx=durableWriteTransaction(db,STORE),finished=done(tx);
  try{
   const store=tx.objectStore(STORE);
   const prior=await req(store.get(record.id)) as TaxPrintRecord|undefined;
   if(prior?.updatedAt!==expectedUpdatedAt)throw Error('ARCHIVE_RECORD_CHANGED');
   const duplicate=await req(store.index('serial').getKey(record.serial));
   if(duplicate!==undefined&&duplicate!==record.id)throw Error('ARCHIVE_SERIAL_EXISTS');
   const keys=await serialKeys(store);
   if(!prior){
    if(keys.some(key=>Number(key)===Number(record.serial)))throw Error('ARCHIVE_SERIAL_EXISTS');
    const next=nextTaxSerial(keys);
    if(keys.length&&(!next||record.serial!==next))throw Error('ARCHIVE_SEQUENCE_CHANGED');
   }else if(prior.serial!==record.serial)throw Error('ARCHIVE_SERIAL_IMMUTABLE');
   const next=nextTaxSerial([...keys,record.serial]);
   store.put(record);
   await finished;
   return next;
  }catch(error){try{tx.abort();}catch{}await finished.catch(()=>{});throw error;}
 }finally{db.close();}
}
// Payment follow-up belongs exclusively to the archive summary; not TaxPrintData/Record.
export type TaxPaymentStatus='paid'|'unpaid';
export type TaxPaymentMethod='cash'|'bank'|'cheque'|'wallet'|'other'|'';
export type TaxPaymentDraft={status:TaxPaymentStatus;date:string;method:TaxPaymentMethod;place:string;reference:string;notes:string};
export type TaxPaymentTracking=TaxPaymentDraft&{revision:number;updatedAt:string;updatedBy:string};
export type TaxPrintSummary=Omit<TaxPrintRecord,'renderedPng'|'stampData'|'data'>&{customer:string;date:string;currency?:TaxPrintCurrency;payment?:TaxPaymentTracking|null};
export async function listTaxPrintRecords():Promise<TaxPrintSummary[]>{
 const db=await openTaxArchive();try{
  const tx=db.transaction(STORE,'readonly'),finished=done(tx),out:TaxPrintSummary[]=[];
  await new Promise<void>((resolve,reject)=>{const cursor=tx.objectStore(STORE).openCursor();cursor.onerror=()=>reject(cursor.error);cursor.onsuccess=()=>{const c=cursor.result;if(!c){resolve();return;}const r=c.value as TaxPrintRecord;out.push({id:r.id,serial:r.serial,createdAt:r.createdAt,updatedAt:r.updatedAt,totalCents:r.totalCents,shared:r.shared,customer:r.data.customer,date:r.data.date,currency:r.data.currency});c.continue();};});
  await finished;return out.sort((a,b)=>b.date.localeCompare(a.date)||b.updatedAt.localeCompare(a.updatedAt));
 }finally{db.close();}
}
export async function readTaxPrintRecord(id:string):Promise<TaxPrintRecord|undefined>{
 const db=await openTaxArchive();try{const tx=db.transaction(STORE,'readonly');return await req(tx.objectStore(STORE).get(id));}finally{db.close();}
}

/** Cache only centrally confirmed copies; never overwrite a different local invoice. */
export async function cacheSharedTaxRecord(record:TaxPrintRecord){
 const db=await openTaxArchive();try{
 const tx=durableWriteTransaction(db,STORE),finished=done(tx);
 try{const store=tx.objectStore(STORE);const duplicate=await req(store.index('serial').getKey(record.serial));
 if(duplicate!==undefined&&duplicate!==record.id)throw Error('TAX_LOCAL_SERIAL_CONFLICT');
 const prior=await req(store.get(record.id)) as TaxPrintRecord|undefined;
 if(prior&&!prior.shared&&prior.updatedAt!==record.updatedAt)throw Error('TAX_LOCAL_RECORD_CONFLICT');
 store.put({...record,shared:true});await finished;
 }catch(e){try{tx.abort();}catch{}await finished.catch(()=>{});throw e;}
 }finally{db.close();}
}
