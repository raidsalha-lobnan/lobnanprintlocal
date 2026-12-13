import type {MultiItemDraftInvoice,SheetInvoiceRow} from './liveSheetService';
import {convertSingleRowsToMultiDrafts} from './liveSheetService';
import type {Party,InventoryItem,TreasuryAccount} from '../types';

/** A local import checkpoint, NEVER proof of central financial posting. */
export interface OneDriveRowReceipt {
  rowKey:string;
  fingerprint:string;
  stage:'draft'|'invoice_created';
  updatedAt:number;
  invoiceId?:string;
}
export interface OneDriveRowRegistry {
  schema:1;
  rows:Record<string,OneDriveRowReceipt>;
}
export interface OneDriveMergeSummary {
  drafts:MultiItemDraftInvoice[];
  ledger:OneDriveRowRegistry;
  added:number;
  unchanged:number;
  changedForReview:number;
  skippedApproved:number;
  unstableRowIds:number;
}
export const ONEDRIVE_REGISTRY_KEY='accounting_onedrive_rows_v1';
export const ONEDRIVE_CURSOR_KEY='accounting_onedrive_source_v1';
const normalize=(x:unknown)=>String(x??'').trim().toLowerCase().replace(/\s+/g,'');
function fnv64(value:string):string{
 let h=0xcbf29ce484222325n;
 for(const char of value){
  h^=BigInt(char.codePointAt(0)||0);
  h=(h*0x100000001b3n)&0xffffffffffffffffn;
 }
 return h.toString(16).padStart(16,'0');
}
function externalRowId(row:SheetInvoiceRow):string|null{
 const headers=row.rawHeaders||[];
 const i=headers.findIndex(x=>/^(?:rowid|row_id|row id|معرفالسطر|معرفالصف|رقمالسطرالثابت)$/i.test(normalize(x)));
 if(i<0)return null;
 const v=String(row.rawCells?.[i]??'').trim();
 return v&&v.length<=120?v:null;
}
export function oneDriveSourceKey(itemId:string,row:SheetInvoiceRow):{key:string;stable:boolean}{
 if(!itemId||itemId.length>300)throw Error('ONEDRIVE_SOURCE_FILE_INVALID');
 const id=externalRowId(row);
 const source=id?'id:'+id:'pos:'+String((row.rawRowIndex??-1)+1);
 if(!id && !Number.isSafeInteger(row.rawRowIndex))throw Error('ONEDRIVE_ROW_POSITION_MISSING');
 return {key:'od:'+fnv64(itemId+'|'+source),stable:Boolean(id)};
}
export function oneDriveFingerprint(row:SheetInvoiceRow):string{
 // Includes all raw values, payment amount and date; changes are review events.
 return fnv64(JSON.stringify({
  cells:row.rawCells||[],headers:row.rawHeaders||[],
  customer:row.customerName,description:row.sourceDescription,
  amount:row.totalAmount,payment:row.paymentMethod,date:row.date
 }));
}
export function cleanOneDriveRegistry(value:unknown):OneDriveRowRegistry{
 const d=value as OneDriveRowRegistry|null;
 if(!d||d.schema!==1||!d.rows||typeof d.rows!=='object')return {schema:1,rows:{}};
 const rows:Record<string,OneDriveRowReceipt>={};
 for(const [key,r] of Object.entries(d.rows).slice(0,40000)){
  if(!key.startsWith('od:')||!/^[0-9a-f]{16}$/.test(key.slice(3))||
   !r||typeof r.fingerprint!=='string'||!['draft','invoice_created'].includes(r.stage))continue;
  rows[key]={...r,rowKey:key};
 }
 return {schema:1,rows};
}
/**
 * Pure merge: stable ID per source row, append only new rows.
 * Never overwrite reviewed drafts or recreate already-approved invoices.
 * A row edited in OneDrive becomes an explicit review conflict.
 */
export function mergeOneDriveDraftRows(args:{
 fileId:string;
 fileEtag:string;
 rows:SheetInvoiceRow[];
 previous:MultiItemDraftInvoice[];
 ledger:OneDriveRowRegistry;
 parties:Party[];
 inventory:InventoryItem[];
 treasuries:TreasuryAccount[];
 now?:number;
}):OneDriveMergeSummary{
 const {fileId,fileEtag,rows,previous,parties,inventory,treasuries}=args;
 const now=args.now??Date.now();
 const ledger=cleanOneDriveRegistry(args.ledger);
 const drafts=[...previous];
 const existing=new Map(drafts.map(x=>[x.sourceOneDriveRowKey||'',x]));
 let added=0,unchanged=0,changedForReview=0,skippedApproved=0,unstableRowIds=0;
 const seen=new Set<string>();
 for(const row of rows){
  const {key,stable}=oneDriveSourceKey(fileId,row);
  if(!stable)unstableRowIds++;
  // Duplicate RowIDs are unsafe: do not import this row as another invoice.
  if(seen.has(key)){changedForReview++;continue;}
  seen.add(key);
  const fingerprint=oneDriveFingerprint(row);
  const receipt=ledger.rows[key];
  if(receipt?.stage==='invoice_created'){skippedApproved++;if(receipt.fingerprint!==fingerprint)changedForReview++;continue;}
  if(receipt||existing.has(key)){
   const original=receipt?.fingerprint||existing.get(key)?.sourceOneDriveFingerprint;
   if(original===fingerprint)unchanged++;
   else changedForReview++;
   continue;
  }
  const draft=convertSingleRowsToMultiDrafts([row],false,parties,inventory,treasuries)[0];
  if(!draft)continue;
  draft.id='onedrive-'+key.slice(3);
  draft.sourceOneDriveRowKey=key;
  draft.sourceOneDriveFingerprint=fingerprint;
  draft.sourceOneDriveFileId=fileId;
  draft.sourceOneDriveEtag=fileEtag;
  draft.sourceOneDriveRowStable=stable;
  draft.selected=false; // never approve imported rows without review
  drafts.unshift(draft);
  ledger.rows[key]={rowKey:key,fingerprint,stage:'draft',updatedAt:now};
  added++;
 }
 return {drafts,ledger,added,unchanged,changedForReview,skippedApproved,unstableRowIds};
}
export function recordCreatedOneDriveInvoice(
 ledger:OneDriveRowRegistry,draft:MultiItemDraftInvoice,invoiceId:string,
 now=Date.now()
):OneDriveRowRegistry{
 const key=draft.sourceOneDriveRowKey;
 if(!key)return cleanOneDriveRegistry(ledger);
 if(!invoiceId)throw Error('ONEDRIVE_INVOICE_ID_REQUIRED');
 const updated=cleanOneDriveRegistry(ledger);
 updated.rows[key]={
  rowKey:key,fingerprint:draft.sourceOneDriveFingerprint||'',
  stage:'invoice_created',invoiceId,updatedAt:now
 };
 return updated;
}
