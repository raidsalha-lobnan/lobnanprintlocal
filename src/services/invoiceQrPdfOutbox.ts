import {publishInvoiceQrPdf} from './invoiceQrDrivePublication';

const DB='lobnan-invoice-qr-pdf-outbox-v1';
const STORE='pending';
const EVENT='lobnan:invoice-qr-pdf-job';
const VALID_ID=/^[0-9a-f-]{36}$/;
type PendingPdf={
 publicationId:string;
 pdf:Blob;
 createdAt:number;
 lastAttemptAt:number;
 attempts:number;
};
type QrJobUpdate={publicationId:string;status:'ready'|'retrying'|'failed'};
let flushPromise:Promise<void>|null=null;

function notify(detail:QrJobUpdate){
 window.dispatchEvent(new CustomEvent(EVENT,{detail}));
}
export const invoiceQrJobEvent=EVENT;
export async function openInvoiceQrOutbox():Promise<IDBDatabase>{
 if(!('indexedDB' in window))throw Error('INVOICE_QR_INDEXEDDB_REQUIRED');
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open(DB,1);
  request.onupgradeneeded=()=>{
   const database=request.result;
   if(!database.objectStoreNames.contains(STORE))
    database.createObjectStore(STORE,{keyPath:'publicationId'});
  };
  request.onerror=()=>reject(Error('INVOICE_QR_INDEXEDDB_OPEN_FAILED'));
  request.onsuccess=()=>resolve(request.result);
  request.onblocked=()=>reject(Error('INVOICE_QR_INDEXEDDB_BLOCKED'));
 });
}
async function transaction<T>(
 mode:IDBTransactionMode,
 action:(store:IDBObjectStore,finish:(result:T)=>void)=>void
):Promise<T>{
 const database=await openInvoiceQrOutbox();
 try{
  return await new Promise<T>((resolve,reject)=>{
   const tx=database.transaction(STORE,mode),store=tx.objectStore(STORE);
   let result:T,completed=false;
   tx.oncomplete=()=>{completed=true;resolve(result)};
   tx.onerror=()=>reject(Error('INVOICE_QR_INDEXEDDB_TRANSACTION_FAILED'));
   tx.onabort=()=>reject(Error('INVOICE_QR_INDEXEDDB_TRANSACTION_ABORTED'));
   try{action(store,v=>{result=v})}catch(error){tx.abort();reject(error)}
  });
 }finally{database.close();}
}
const entries=()=>transaction<PendingPdf[]>('readonly',(store,done)=>{
 const req=store.getAll();
 req.onsuccess=()=>done(req.result as PendingPdf[]);
});
const remove=(id:string)=>transaction<void>('readwrite',(store,done)=>{
 store.delete(id);done(undefined);
});
const update=(job:PendingPdf)=>transaction<void>('readwrite',(store,done)=>{
 store.put(job);done(undefined);
});
/** Once these bytes are saved in IndexedDB, the window may close safely:
 * retry resumes when the app is opened and a user signs in again. */
export async function enqueueInvoiceQrPdf(publicationId:string,pdf:Blob):Promise<void>{
 if(!VALID_ID.test(publicationId)||!(pdf instanceof Blob)||pdf.size<100||
    pdf.size>49*1024*1024)throw Error('INVOICE_QR_OUTBOX_INVALID_PDF');
 await update({publicationId,pdf,createdAt:Date.now(),lastAttemptAt:0,attempts:0});
 void flushInvoiceQrPending().catch(()=>{});
}
export function flushInvoiceQrPending():Promise<void>{
 if(flushPromise)return flushPromise;
 flushPromise=(async()=>{
  for(const job of await entries()){
   if(!VALID_ID.test(job.publicationId)||!(job.pdf instanceof Blob))continue;
   // Backoff avoids tying up the register connection if Drive is unavailable.
   const delay=Math.min(5*60_000,Math.pow(2,Math.min(job.attempts,5))*3500);
   if(job.lastAttemptAt&&Date.now()-job.lastAttemptAt<delay)continue;
   try{
    await publishInvoiceQrPdf(job.publicationId,job.pdf);
    await remove(job.publicationId);
    notify({publicationId:job.publicationId,status:'ready'});
   }catch(error){
    job.attempts++;job.lastAttemptAt=Date.now();
    await update(job);
    const code=error instanceof Error?error.message:'INVOICE_QR_UPLOAD_FAILED';
    // A replaced or revoked accounting record cannot be re-published.
    // Preserve the PDF locally for manual recovery, never silently discard it.
    notify({publicationId:job.publicationId,
      status:code.includes('CHANGED_OR_DRIVE_SWITCHED')||code.includes('NOT_FOUND')
        ?'failed':'retrying'});
   }
  }
 })().finally(()=>{flushPromise=null});
 return flushPromise;
}
