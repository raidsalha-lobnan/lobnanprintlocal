import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {canonicalPosSaleQuantity} from '../src/utils/posSaleQuantity';
import {buildNewAtomicPosSale} from '../src/sync-next/atomicPosSaleBuilder';
import {buildAtomicInvoicePosting} from '../src/sync-next/accountingBundle';
import {validateAtomicInvoicePosting} from '../local-server/atomic-invoice-posting.mjs';

const item={
  id:'inv-1791053010826',code:'POSTER-01',name:'بوستر مقاس 70×100',
  barcode:'POSTER-01',unit:'قطعة',category:'print_raw',
  purchasePrice:2,sellingPrice:30,stockQuantity:120,quantity:120
} as any;
const customer={
  id:'customer-real',code:'CUST-0002',type:'customer',
  name:'عميل اختبار',balance:0,openingBalance:0
} as any;
const snap=(thing:any)=>({id:thing.id,version:1,value:thing,pending:false});
const line={
  item,quantity:15,unitPrice:30,hasDimensions:false,
  length:70,width:100,count:15,unit:'قطعة',
  description:'15 بوستر مقاس 70×100'
};
const args=()=>({
  invoiceId:'inv-pos-excel-draft-123',
  commandId:'excel-draft-123',
  createdAt:'2026-12-14T10:00:00.000Z',
  items:[line],
  customerId:customer.id,
  customerName:customer.name,
  paymentMethod:'credit' as const,
  vatRate:0,
  inventory:[snap(item)],
  parties:[snap(customer)],
  options:{date:'2026-12-09',paidAmount:0,workflowStatus:'new' as const}
});
const command=(posting:any)=>({
  id:posting.commandId,
  workspaceId:'lobnan_main',
  atomicInvoiceId:posting.invoiceId,
  changes:buildAtomicInvoicePosting(posting).map(change=>({
    ...change,expectedVersion:change.entity==='inventory'||change.entity==='parties'?1:0
  }))
});
test('piece size 70x100 cannot silently multiply an explicitly entered 15-piece quantity',()=>{
  assert.deepEqual(canonicalPosSaleQuantity(line),{
    quantity:15,hasDimensions:false,length:70,width:100,count:15
  });
  const inferred={...line,hasDimensions:undefined};
  assert.equal(canonicalPosSaleQuantity(inferred).quantity,15,
    'piece unit must never implicitly treat cm dimensions as square metre quantity');
});

test('the exact 15-piece invoice, 15-piece stock issue and 450 receivable post atomically',()=>{
  const {invoice,posting}=buildNewAtomicPosSale(args());
  assert.equal(invoice.items[0].quantity,15);
  assert.equal(invoice.items[0].hasDimensions,false);
  assert.equal(invoice.totalAmount,450);
  assert.equal(invoice.remainingAmount,450);
  assert.equal(posting.stockMovements.length,1);
  assert.equal((posting.stockMovements[0].value as any).quantity,15);
  assert.equal((posting.stockMovements[0].value as any).balanceAfter,105);
  assert.equal(posting.inventoryChanges.length,1);
  assert.equal((posting.inventoryChanges[0].value as any).stockQuantity,105);
  assert.equal(posting.journals.length,2);
  const sale=posting.journals.find(j=>(j.value as any).referenceType==='pos_invoice')!;
  const cost=posting.journals.find(j=>(j.value as any).referenceType==='cogs')!;
  assert.equal((sale.value as any).lines.find((x:any)=>x.accountCode==='1201').debit,450);
  assert.equal((sale.value as any).lines.find((x:any)=>x.accountCode==='4101').credit,450);
  assert.equal((cost.value as any).lines.find((x:any)=>x.accountCode==='5101').debit,30);
  assert.equal((posting.partyChanges[0].value as any).balance,450);
  assert.equal(validateAtomicInvoicePosting(command(posting)),true);
});

test('mismatched invoice quantity and stock deduction are rejected before any postings are constructed',()=>{
  const bad={...line,hasDimensions:true,quantity:15,count:1};
  assert.throws(()=>canonicalPosSaleQuantity(bad),
    /POS_INVOICE_STOCK_QUANTITY_MISMATCH/);
  assert.throws(()=>buildNewAtomicPosSale({...args(),items:[bad]}),
    /POS_INVOICE_STOCK_QUANTITY_MISMATCH/);
  const area={...line,item:{...item,unit:'م²',unitCalculationType:'area'},hasDimensions:undefined,quantity:15,count:1};
  assert.throws(()=>canonicalPosSaleQuantity(area),
    /POS_INVOICE_STOCK_QUANTITY_MISMATCH/);
  assert.throws(()=>canonicalPosSaleQuantity({...line,quantity:0}),/POS_QUANTITY_MUST_BE_POSITIVE/);
});

test('legacy createPosSale and new atomic builder both call the same strict canonical quantity helper',()=>{
  const context=readFileSync(new URL('../src/context/AccountingContext.tsx',import.meta.url),'utf8');
  const create=context.slice(context.indexOf('  const createPosSale = ('),context.indexOf('  const preparePosInvoiceDraft'));
  const builder=readFileSync(new URL('../src/sync-next/atomicPosSaleBuilder.ts',import.meta.url),'utf8');
  assert.match(create,/items=items\.map\(line=>\(\{\.\.\.line,\.\.\.canonicalPosSaleQuantity\(line\)\}\)\)/);
  assert.match(create,/const \{quantity,hasDimensions,length,width,count\}=canonicalPosSaleQuantity\(line\)/);
  assert.match(builder,/canonicalPosSaleQuantity\(line\)/);
});

test('Excel approval uses ONE secure outbox posting, exact draft ID, and never invents inventory',()=>{
  const ui=readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
  const start=ui.indexOf('  const handleApproveDraft = async (');
  const end=ui.indexOf('  // Keyboard shortcut listener for Ctrl+Enter',start);
  const handler=ui.slice(start,end);
  assert.ok(start>0&&end>start);
  assert.match(handler,/const postingResult=await postPosSaleOnline\(/);
  assert.match(handler,/posDraftId: draft\.id/);
  assert.match(handler,/if\(!postingResult\.success\|\|!postingResult\.invoice\)/);
  assert.doesNotMatch(handler,/createPosSale\(/);
  assert.doesNotMatch(handler,/stockQuantity: 1000/);
  assert.match(handler,/لا يمكن اعتماد صنف غير مطابق للمخزون/);
  assert.ok(handler.indexOf('const postingResult=await postPosSaleOnline(')<
    handler.indexOf('await saveDraftSnapshot(next,updatedLedger)'));
  assert.match(handler,/const registeredInvoiceNumber=savedInvoice.invoiceNumber/);
});
