import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

test('invoice PDF is committed to durable IndexedDB before Drive is reachable',async()=>{
 const win=Object.assign(new EventTarget(),{indexedDB:globalThis.indexedDB});
 (globalThis as unknown as {window:typeof win}).window=win;
 const {enqueueInvoiceQrPdf,openInvoiceQrOutbox,flushInvoiceQrPending}
   =await import('../src/services/invoiceQrPdfOutbox');
 const publicationId=randomUUID();
 const pdf=new Blob(['%PDF-1.4\n'+'x'.repeat(150)+'\n%%EOF\n'],{
  type:'application/pdf'
 });
 await enqueueInvoiceQrPdf(publicationId,pdf);
 await flushInvoiceQrPending(); // No active login; job MUST stay queued.
 const database=await openInvoiceQrOutbox();
 const saved=await new Promise<{publicationId:string;pdf:Blob}>((resolve,reject)=>{
  const tx=database.transaction('pending','readonly');
  const request=tx.objectStore('pending').get(publicationId);
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
 });
 database.close();
 assert.equal(saved.publicationId,publicationId);
 assert.equal(saved.pdf.size,pdf.size);
 assert.equal(await saved.pdf.text(),await pdf.text());
});
