import test from 'node:test';
import assert from 'node:assert/strict';
import {nextSerial,validateTaxRecord,taxAccess} from '../tax-print-archive.mjs';
test('tax-only serial preserves zeros and rejects overflow',()=>{assert.equal(nextSerial('000551'),'000552');assert.equal(nextSerial('999999999999'),'');});
test('tax archive requires invoice view and write permission',()=>{assert.throws(()=>taxAccess({can:()=>false}),/TAX_ARCHIVE_PERMISSION_DENIED/);assert.throws(()=>taxAccess({can:k=>k!=='edit'},'edit'),/TAX_ARCHIVE_PERMISSION_DENIED/);});
test('reject malformed tax documents',()=>assert.throws(()=>validateTaxRecord({serial:'000551'}),/TAX_INVALID_RECORD/));
test('optional explicit form currency is preserved without altering totals or legacy records',()=>{
 const r={id:'tax-record-123',serial:'000551',createdAt:'2026-12-27',updatedAt:'2026-12-27',data:{serial:'000551',customer:'عميل',date:'2026-12-27',lines:[],applyStamp:false},totalCents:50025,renderedPng:'',stampData:'',templateVersion:'tax-v1'};
 assert.deepEqual(validateTaxRecord(r),r);
 for(const currency of ['ILS','USD','JOD']){
  const record={...r,data:{...r.data,currency}};
  assert.deepEqual(validateTaxRecord(record),record);
 }
 assert.throws(()=>validateTaxRecord({...r,data:{...r.data,currency:'XYZ'}}),/TAX_INVALID_CURRENCY/);
});
