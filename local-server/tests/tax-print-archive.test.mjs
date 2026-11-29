import test from 'node:test';
import assert from 'node:assert/strict';
import {nextSerial,validateTaxRecord,taxAccess} from '../tax-print-archive.mjs';
test('tax-only serial preserves zeros and rejects overflow',()=>{assert.equal(nextSerial('000551'),'000552');assert.equal(nextSerial('999999999999'),'');});
test('tax archive requires invoice view and write permission',()=>{assert.throws(()=>taxAccess({can:()=>false}),/TAX_ARCHIVE_PERMISSION_DENIED/);assert.throws(()=>taxAccess({can:k=>k!=='edit'},'edit'),/TAX_ARCHIVE_PERMISSION_DENIED/);});
test('reject malformed tax documents',()=>assert.throws(()=>validateTaxRecord({serial:'000551'}),/TAX_INVALID_RECORD/));
