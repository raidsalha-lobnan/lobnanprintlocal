import type {MultiItemDraftInvoice} from './liveSheetService';
import {cleanOneDriveRegistry, type OneDriveRowRegistry} from './oneDriveDraftImport';

/**
 * Electron: pinned profile atomic file.
 * Web: IndexedDB atomic snapshot. Neither depends on Chromium LocalStorage
 * remaining below its 5 MiB quota. The legacy storage is left untouched.
 */
export type ExcelVaultSnapshot={
  schema:1;
  revision:number;
  drafts:MultiItemDraftInvoice[];
  ledger:OneDriveRowRegistry;
};
export type ExcelVaultCommit={
  expectedRevision:number;
  drafts:MultiItemDraftInvoice[];
  ledger:OneDriveRowRegistry;
};
export type ExcelVault={kind:'desktop'|'indexeddb';
  load:()=>Promise<ExcelVaultSnapshot|null>;
  save:(value:ExcelVaultCommit)=>Promise<{revision:number}>};
const NAME='lobnan-excel-drafts-safe-v1';
const STORE='snapshots';
const KEY='drafts-and-receipts';
const OPEN_TIMEOUT_MS=8000;
const validator=(value:unknown):ExcelVaultSnapshot=>{
 const v=value as ExcelVaultSnapshot;
 if(!v||v.schema!==1||!Number.isSafeInteger(v.revision)||v.revision<0||
   !Array.isArray(v.drafts)||v.drafts.length>50000||
   !v.ledger||v.ledger.schema!==1||!v.ledger.rows||
   typeof v.ledger.rows!=='object')
  throw Error('EXCEL_DRAFT_VAULT_INVALID_SNAPSHOT');
 return v;
};
function openWebVault():Promise<IDBDatabase>{
 return new Promise((resolve,reject)=>{
  if(typeof indexedDB==='undefined'){
   reject(Error('EXCEL_DRAFT_INDEXEDDB_UNAVAILABLE'));
   return;
  }
  let settled=false;
  let request:IDBOpenDBRequest;
  const timeout=setTimeout(()=>{
   if(settled)return;
   settled=true;
   reject(Error('EXCEL_DRAFT_INDEXEDDB_OPEN_TIMEOUT'));
  },OPEN_TIMEOUT_MS);
  const fail=(reason:unknown)=>{
   if(settled)return;
   settled=true;
   clearTimeout(timeout);
   reject(reason);
  };
  try{
   request=indexedDB.open(NAME,1);
   request.onupgradeneeded=()=>{
    if(!request.result.objectStoreNames.contains(STORE))
      request.result.createObjectStore(STORE);
   };
   request.onerror=()=>fail(request.error||Error('EXCEL_DRAFT_INDEXEDDB_OPEN_FAILED'));
   request.onblocked=()=>fail(Error('EXCEL_DRAFT_INDEXEDDB_UPGRADE_BLOCKED'));
   request.onsuccess=()=>{
    if(settled){request.result.close();return;}
    settled=true;
    clearTimeout(timeout);
    resolve(request.result);
   };
  }catch(err){fail(err);}
 });
}
async function loadIndexed():Promise<ExcelVaultSnapshot|null>{
 const db=await openWebVault();
 try{
  return await new Promise<ExcelVaultSnapshot|null>((resolve,reject)=>{
   const tx=db.transaction(STORE,'readonly');
   let result:unknown=null;
   const get=tx.objectStore(STORE).get(KEY);
   get.onsuccess=()=>{result=get.result??null;};
   tx.oncomplete=()=>{
    try{resolve(result===null?null:validator(result));}
    catch(e){reject(e);}
   };
   tx.onerror=()=>reject(tx.error||Error('EXCEL_DRAFT_INDEXEDDB_READ_FAILED'));
   tx.onabort=()=>reject(tx.error||Error('EXCEL_DRAFT_INDEXEDDB_READ_ABORTED'));
  });
 }finally{db.close();}
}
async function saveIndexed(next:ExcelVaultCommit):Promise<{revision:number}>{
 if(!Number.isSafeInteger(next.expectedRevision)||next.expectedRevision<0)
   throw Error('EXCEL_DRAFT_VAULT_BAD_REVISION');
 const value=validator({
  schema:1,revision:next.expectedRevision+1,
  drafts:next.drafts,ledger:cleanOneDriveRegistry(next.ledger)
 });
 const db=await openWebVault();
 try{
  return await new Promise<{revision:number}>((resolve,reject)=>{
   let completed=false;
   const tx=db.transaction(STORE,'readwrite',{durability:'strict'});
   const req=tx.objectStore(STORE).get(KEY);
   req.onsuccess=()=>{
    try{
     const existing=req.result===undefined?null:validator(req.result);
     if((existing?.revision||0)!==next.expectedRevision){
      tx.abort();
      return;
     }
     tx.objectStore(STORE).put(value,KEY);
    }catch(e){try{tx.abort();}catch{}}
   };
   tx.oncomplete=()=>{completed=true;resolve({revision:value.revision});};
   const failed=()=>{if(!completed)reject(tx.error||
     Error('EXCEL_DRAFT_VAULT_REVISION_CONFLICT_OR_QUOTA'));};
   tx.onerror=failed;
   tx.onabort=failed;
  });
 }finally{db.close();}
}
/**
 * Returns a single source of truth. A missing native bridge in an ordinary
 * browser is NOT permission to continue writing large financial records into
 * LocalStorage: IndexedDB must commit first.
 */
export function createExcelDraftRepository(
 api=(globalThis as unknown as {electronAPI?:{
  excelDraftsLoad?:ExcelVault['load'];excelDraftsSave?:ExcelVault['save']
 }}).electronAPI
):ExcelVault{
 if(api?.excelDraftsLoad&&api.excelDraftsSave){
  return {kind:'desktop',load:()=>api.excelDraftsLoad!(),
    save:(v)=>api.excelDraftsSave!(v)};
 }
 return {kind:'indexeddb',load:loadIndexed,save:saveIndexed};
}
