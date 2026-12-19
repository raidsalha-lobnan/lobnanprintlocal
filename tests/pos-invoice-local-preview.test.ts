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
  assert.match(open,/localPosInvoiceForEditor[\s\S]*if\(!active\)return;[\s\S]*handleClearInvoiceDirect\(true\);\s*loadInvoiceToScreen\(verified,undefined,version\)/);
  assert.match(source,/onCancel=\{\(\)=>\{setInvoiceOpen\(null\);restoreCashierAfterDialog\(\);/);
});

import {localPosInvoiceForEditor,assertOpenedInvoice} from '../src/services/verifiedPosInvoiceEditBaseline';
import {invoiceEditSignature} from '../src/utils/invoiceEditSignature';
test('navigation reads a single confirmed snapshot without waiting for a remote lookup',async()=>{
  const value:any={id:'inv',invoiceNumber:'INV-120',items:[],totalAmount:15};
  let reads=0;
  const repo:any={getLocalDb:()=>({invoiceEditSnapshot:async()=>{
    reads++;
    return {record:{version:3,value},pending:false};
  }}),getAuthoritativeInvoiceBaseline:()=>{throw Error('unexpected network request')}};
  const opened=await localPosInvoiceForEditor(repo,'inv');
  assert.equal(reads,1);
  assert.equal(opened.version,3);
  const signature=invoiceEditSignature(opened.invoice);
  assertOpenedInvoice(value,3,signature,3);
  assert.throws(()=>assertOpenedInvoice(value,4,signature,3),/CONCURRENT/);
  assert.throws(()=>assertOpenedInvoice({...value,totalAmount:30},3,signature,3),/CONCURRENT/);
  value.invoiceNumber='TEMP-120';
  await assert.rejects(localPosInvoiceForEditor(repo,'inv'),/AWAITING/);
  repo.getLocalDb=()=>({invoiceEditSnapshot:async()=>({pending:true})});
  await assert.rejects(localPosInvoiceForEditor(repo,'inv'),/PENDING/);
});
test('save validates again; local navigation does not display the checking modal',()=>{
  const pos=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
  assert.match(pos,/invoiceOpen\.phase!=='checking'&&<PosInvoiceOpenDialog/);
  assert.match(pos,/getAuthoritativeInvoiceBaseline\(id\)/);
  const context=readFileSync(new URL('../src/context/AccountingContext.tsx',import.meta.url),'utf8');
  const save=context.slice(context.indexOf('if (secureLoginEnabled() && extraOptions?.editingInvoiceId)'),context.indexOf('return {success:true,invoice:proposed}'));
  assert.match(save,/await localPosInvoiceForEditor\(repo,extraOptions\.editingInvoiceId\)/);
  assert.match(save,/assertOpenedInvoice\(original,version,extraOptions\.editingInvoiceSnapshot,extraOptions\.editingInvoiceVersion\);[\s\S]*await operations\.queuePostedInvoiceRevision\(original\.id,version,proposed\)/);
  assert.doesNotMatch(save,/await (verifiedPosInvoiceEditBaseline|repo\.getAuthoritativeInvoiceBaseline)\(/);
  const transport=readFileSync(new URL('../src/sync-next/httpTransport.ts',import.meta.url),'utf8');
  assert.match(transport,/await this\.reviseInvoice\([\s\S]*?expectedVersion: change\.expectedVersion[\s\S]*?verifyPosEditReceipt\(/);
});
