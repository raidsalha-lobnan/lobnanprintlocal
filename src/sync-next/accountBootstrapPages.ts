import {recordKey,type RecordVersion,type ServerCursor,type StoredRecord} from './types';

export type AccountBootstrapProgress={received:number;total:number};
export type BootstrapEvidence=RecordVersion&{bytes:number;digest:string};
export type BootstrapManifest={scope:string;cursor:ServerCursor;records:BootstrapEvidence[]};
export type BootstrapPage={scope:string;records:StoredRecord[]};
export interface AccountBootstrapReader{
 manifest():Promise<BootstrapManifest>;
 page(scope:string,keys:readonly BootstrapEvidence[]):Promise<BootstrapPage>;
 scope():Promise<{scope:string}>;
}
const hashPattern=/^[a-f0-9]{64}$/;
const PAGE_TARGET_BYTES=1024*1024;
const PAGE_MAX_BYTES=32*1024*1024;
const PAGE_KEYS=128;

function checkedManifest(manifest:BootstrapManifest){
 if(!manifest||!hashPattern.test(manifest.scope)||!Array.isArray(manifest.records)||
    !Number.isSafeInteger(manifest.cursor?.sequence)||manifest.cursor.sequence!<0||
    !Number.isFinite(manifest.cursor.seconds)||!Number.isFinite(manifest.cursor.nanoseconds)||
    typeof manifest.cursor.eventId!=='string')
  throw Error('ACCOUNT_BOOTSTRAP_INVALID_MANIFEST');
 const keys=new Set<string>();
 for(const row of manifest.records){
  if(!row||typeof row.entity!=='string'||!row.entity||
     typeof row.id!=='string'||!row.id||/[\/\u001f]/.test(row.id)||
     !Number.isSafeInteger(row.version)||row.version<1||
     !Number.isSafeInteger(row.bytes)||row.bytes<1||!hashPattern.test(row.digest)||
     keys.has(recordKey(row.entity,row.id)))throw Error('ACCOUNT_BOOTSTRAP_INVALID_MANIFEST');
  if(row.bytes+1>PAGE_MAX_BYTES)throw Error('ACCOUNT_BOOTSTRAP_RECORD_TOO_LARGE');
  keys.add(recordKey(row.entity,row.id));
 }
 return manifest;
}

export function bootstrapPages(rows:readonly BootstrapEvidence[]){
 const pages:BootstrapEvidence[][]=[];let page:BootstrapEvidence[]=[],bytes=0;
 for(const row of rows){
  if(page.length&&(page.length>=PAGE_KEYS||bytes+row.bytes+1>PAGE_TARGET_BYTES)){
   pages.push(page);page=[];bytes=0;
  }
  page.push(row);bytes+=row.bytes+1;
 }
 if(page.length)pages.push(page);
 return pages;
}

async function checkPage(result:BootstrapPage,scope:string,expected:readonly BootstrapEvidence[]){
 if(result?.scope!==scope)throw Error('ACCOUNT_BOOTSTRAP_SCOPE_CHANGED');
 if(!Array.isArray(result.records)||result.records.length!==expected.length)
  throw Error('ACCOUNT_BOOTSTRAP_INVALID_PAGE');
 // The server supplies ordered exact rows; never silently accept a truncated,
 // duplicate, unauthorized, or newer version at an older replay cursor.
 await Promise.all(result.records.map(async (row,i)=>{
  const proof=expected[i];
  if(!row||row.key!==recordKey(proof.entity,proof.id)||row.entity!==proof.entity||
     row.id!==proof.id||row.version!==proof.version||
     (row.value!==null&&(!row.value||typeof row.value!=='object'||Array.isArray(row.value))))
   throw Error('ACCOUNT_BOOTSTRAP_INVALID_PAGE');
  const bytes=new TextEncoder().encode(JSON.stringify({key:row.key,entity:row.entity,id:row.id,version:row.version,value:row.value}));
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
    b=>b.toString(16).padStart(2,'0')).join('');
  if(digest!==proof.digest||bytes.byteLength!==proof.bytes)throw Error('ACCOUNT_BOOTSTRAP_INVALID_PAGE');
 }));
 return result.records;
}
function transient(error:unknown){
 return error instanceof TypeError||/LOCAL_SYNC_HTTP_(TIMEOUT|502|503|504)|DESKTOP_API_TRANSPORT_UNAVAILABLE|INVALID_SERVER_REPLY/.test(String(error));
}
async function retryRead<T>(read:()=>Promise<T>){
 for(let attempt=0;;attempt++){
  try{return await read();}
  catch(error){
   if(attempt>=2||!transient(error))throw error;
   await new Promise(resolve=>setTimeout(resolve,250*(attempt+1)));
  }
 }
}

/** Download an immutable version/digest projection without publishing a
 * partial snapshot. Concurrent SQL writes cause a fresh manifest; already
 * verified unchanged rows may be reused only under the exact same scope.
 * No IndexedDB/SQLite mutation or outbox acknowledgement occurs here. */
export async function downloadVerifiedAccountSnapshot(reader:AccountBootstrapReader,
 progress?:(value:AccountBootstrapProgress)=>void):Promise<{records:StoredRecord[];cursor:ServerCursor}>{
 let scope:string|undefined;
 const verified=new Map<string,{digest:string;row:StoredRecord}>();
 for(let attempt=0;attempt<3;attempt++){
  const manifest=checkedManifest(await retryRead(()=>reader.manifest()));
  if(scope&&manifest.scope!==scope)throw Error('ACCOUNT_BOOTSTRAP_SCOPE_CHANGED');
  scope=manifest.scope;
  const currentScope=scope;
  const expectedKeys=new Set(manifest.records.map(row=>recordKey(row.entity,row.id)));
  for(const key of verified.keys())if(!expectedKeys.has(key))verified.delete(key);
  const missing=manifest.records.filter(proof=>verified.get(recordKey(proof.entity,proof.id))?.digest!==proof.digest);
  let received=manifest.records.length-missing.length;
  progress?.({received,total:manifest.records.length});
  const pages=bootstrapPages(missing);
  let next=0,failed=false,failure:unknown;
  const worker=async()=>{
   while(!failed&&next<pages.length){
    const keys=pages[next++];
    try{
     const page=await retryRead(()=>reader.page(currentScope,keys));
     const rows=await checkPage(page,currentScope,keys);
     rows.forEach((row,i)=>verified.set(row.key,{digest:keys[i].digest,row}));
     received+=rows.length;
     if(!failed)progress?.({received,total:manifest.records.length});
    }catch(error){
     if(!failed){failed=true;failure=error;}
    }
   }
  };
  // At most three bounded requests in flight, so Telegram and foreground
  // financial writes retain server capacity during this one-time read.
  await Promise.all(Array.from({length:Math.min(3,pages.length)},worker));
  if(failed){
   if(/ACCOUNT_BOOTSTRAP_SNAPSHOT_CHANGED/.test(String(failure))&&attempt<2)continue;
   throw failure;
  }
  const finalScope=await retryRead(()=>reader.scope());
  if(finalScope?.scope!==currentScope)throw Error('ACCOUNT_BOOTSTRAP_SCOPE_CHANGED');
  const records=manifest.records.map(proof=>{
   const item=verified.get(recordKey(proof.entity,proof.id));
   if(!item||item.digest!==proof.digest)throw Error('ACCOUNT_BOOTSTRAP_INVALID_PAGE');
   return item.row;
  });
  return {records,cursor:manifest.cursor};
 }
 throw Error('ACCOUNT_BOOTSTRAP_SNAPSHOT_CHANGED');
}
