import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {verifiedPosInvoiceEditBaseline} from '../src/services/verifiedPosInvoiceEditBaseline';
import {unchangedPosDraft} from '../src/utils/posDraftComparison';

test('a populated invoice is clean until a business field changes',()=>{
  const form={editingInvoiceId:'a',tableLines:[{itemName:'طباعة',total:15}],paymentNotes:'',timestamp:1};
  const original=JSON.stringify(form);
  assert.ok(unchangedPosDraft(original,JSON.stringify({...form,timestamp:2,activeRowId:'z'})));
  for(const update of [{paymentNotes:'نقدي'},{tableLines:[{itemName:'طباعة',total:20}]},
    {editingInvoiceId:'b'},{cashAmountInput:'15'},{subCustomerName:'فرع'}])
    assert.ok(!unchangedPosDraft(original,JSON.stringify({...form,...update})));
  assert.ok(!unchangedPosDraft(null,original));
});

test('an invoice queued during the server read cannot replace the cashier draft',async()=>{
  const db=new LocalSyncDb('preview-'+crypto.randomUUID());
  const id='inv-preview-1',value={id,invoiceNumber:'INV-100',totalAmount:15,items:[]};
  try{
    await db.applyEvent({commandId:'initial-preview',cursor:{sequence:1,eventId:'initial',seconds:1,nanoseconds:0},
      changes:[{entity:'invoices',id,version:1,value}]});
    const repo={getLocalDb:()=>db,getAuthoritativeInvoiceBaseline:async()=>{
      await db.enqueue([{entity:'invoices',id,value:{...value,totalAmount:20}}],'pending-preview');
      return {id,version:1,value,pending:false};
    }};
    assert.equal((await verifiedPosInvoiceEditBaseline(repo,id,false)).totalAmount,15);
    await assert.rejects(verifiedPosInvoiceEditBaseline(repo,id,true),/POS_EDIT_PENDING_INVOICE_SYNC/);
    assert.equal((await db.invoiceEditSnapshot('other')).pending,false);
  }finally{await db.close();}
});

test('preview is separate from the editor and closing it restores keyboard ownership',()=>{
  const source=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
  const open=source.slice(source.indexOf('const requestVerifiedSalesInvoiceOpen='),source.indexOf('const handleNavFirst'));
  assert.doesNotMatch(open,/window\.confirm|loadInvoiceToScreen\(inv\)/);
  assert.match(open,/verifiedPosInvoiceEditBaseline[\s\S]*if\(!active\)return;[\s\S]*handleClearInvoiceDirect\(true\);\s*loadInvoiceToScreen\(verified\)/);
  assert.match(source,/onCancel=\{\(\)=>\{setInvoiceOpen\(null\);restoreCashierAfterDialog\(\);/);
});
