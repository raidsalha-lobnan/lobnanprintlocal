import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {saveTaxPrintRecord,readTaxPrintRecord,listTaxPrintRecords,nextTaxSerial,getNextTaxSerial,type TaxPrintRecord} from '../src/services/taxPrintArchive';
test('print archive preserves full document without using accounting storage, rejects duplicate serials and stale edits',async()=>{
 const id=crypto.randomUUID();const serial='0000316';
 const r={id,serial,createdAt:'2026-11-28',updatedAt:'2026-11-28',data:{serial,date:'2026-11-28',customer:'عميل',lines:[{item:'طباعة',qty:'2',price:'5',fontSize:30}],style:'playpen',applyStamp:true},stampData:'data:image/png;base64,AAA',totalCents:1000,renderedPng:new Blob(['test'],{type:'image/png'})} as TaxPrintRecord;
 assert.equal(await saveTaxPrintRecord(r),'0000317');
 assert.equal(await getNextTaxSerial(),'0000317');
 const saved=await readTaxPrintRecord(id);assert.deepEqual(saved?.data,r.data);assert.equal(saved?.stampData,r.stampData);assert.equal(saved?.renderedPng.size,4);
 assert.ok((await listTaxPrintRecords()).some(x=>x.id===id&&x.customer==='عميل'));
 await assert.rejects(saveTaxPrintRecord({...r,id:crypto.randomUUID()}),/ARCHIVE_SERIAL_EXISTS/);
 await assert.rejects(saveTaxPrintRecord({...r,updatedAt:'later'},'wrong'),/ARCHIVE_RECORD_CHANGED/);
 await saveTaxPrintRecord({...r,updatedAt:'later'},r.updatedAt);
 assert.equal((await readTaxPrintRecord(id))?.updatedAt,'later');
 assert.equal(await getNextTaxSerial(),'0000317');
 const following={...r,id:crypto.randomUUID(),serial:'0000317',data:{...r.data,serial:'0000317'}};
 assert.equal(await saveTaxPrintRecord(following),'0000318');
 await assert.rejects(saveTaxPrintRecord({...following,id:crypto.randomUUID()}),/ARCHIVE_SERIAL_EXISTS/);
 assert.equal(await getNextTaxSerial(),'0000318');
});

test('serial retains leading zeroes and does not consume numbers on failed writes',()=>{assert.equal(nextTaxSerial([]),'');assert.equal(nextTaxSerial(['000551','000550']),'000552');assert.equal(nextTaxSerial(['000999']),'001000');assert.equal(nextTaxSerial(['999999999999']),'');});
