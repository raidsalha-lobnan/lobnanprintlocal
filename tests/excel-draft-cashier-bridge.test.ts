import test from 'node:test';
import assert from 'node:assert/strict';
import {excelDraftToCashierLines,acknowledgeExcelDraftCashierSale} from '../src/services/excelDraftCashierBridge';
import type {MultiItemDraftInvoice} from '../src/services/liveSheetService';
import type {ExcelVault,ExcelVaultSnapshot} from '../src/services/excelDraftRepository';
import type {InventoryItem} from '../src/types';
import {cleanOneDriveRegistry} from '../src/services/oneDriveDraftImport';

const original:MultiItemDraftInvoice={
  id:'onedrive-example-1',sourceOneDriveRowKey:'od:1111111111111111',
  sourceOneDriveFingerprint:'abc123',
  sourceDescription:'15 مقوى أي فور + 7 بوسترات 70×100',
  sourceTotalAmount:300,date:'2026-12-09',
  customerName:'عبد العزيز الشنطي',customerId:'cust-shanti',
  originalCustomerName:'الشنطي',matchedPartyStatus:'fuzzy',
  paymentMethod:'credit',isApproved:false,selected:false,totalAmount:0,
  items:[
    {id:'a',itemName:'مقوى اي فور',itemCode:'A4',matchedInventoryId:'a4',quantity:15,count:15,
      unitPrice:0,totalAmount:0,parsedFromDescription:true,notes:'15 مقوى أي فور'},
    {id:'b',itemName:'بوستر',itemCode:'POST',matchedInventoryId:'poster',quantity:7,count:7,
      length:70,width:100,unitPrice:0,totalAmount:0,parsedFromDescription:true,notes:'7 بوسترات 70×100'}
  ]
};
const products=[
  {id:'a4',name:'مقوى اي فور',code:'A4',unit:'قطعة'} as InventoryItem,
  {id:'poster',name:'بوستر',code:'POST',unit:'قطعة'} as InventoryItem
];
function fakeVault(){
  let snapshot:ExcelVaultSnapshot={
    schema:1,revision:2,drafts:[structuredClone(original)],
    ledger:cleanOneDriveRegistry({schema:1,rows:{
      'od:1111111111111111':{
        rowKey:'od:1111111111111111',fingerprint:'abc123',stage:'draft',updatedAt:1
      }
    }})
  };
  let saves=0;
  const vault:ExcelVault={
    kind:'indexeddb',
    load:async()=>structuredClone(snapshot),
    save:async value=>{
      assert.equal(value.expectedRevision,snapshot.revision);
      snapshot={schema:1,revision:snapshot.revision+1,
        drafts:structuredClone(value.drafts),ledger:structuredClone(value.ledger)};
      saves++;
      return {revision:snapshot.revision};
    }
  };
  return {vault,get snapshot(){return snapshot},get saves(){return saves}};
}
test('opening Excel in actual cashier is a pure unposted, unnumbered multi-line projection',()=>{
  const lines=excelDraftToCashierLines(original,products);
  assert.equal(lines.length,2);
  assert.equal(lines[0].itemName,'مقوى اي فور');
  assert.equal(lines[0].inventoryItemId,'a4');
  assert.equal(lines[0].quantity,15);
  assert.equal(lines[1].quantity,7);
  assert.equal(lines[1].count,7);
  assert.equal(lines[1].length,1,'Excel 70x100 describes a format, never stock quantity');
  assert.equal(lines[1].width,1);
  assert.equal(lines[1].hasDimensions,false);
  assert.equal(lines[1].notes,'7 بوسترات 70×100');
  assert.equal(lines[1].unitPrice,0);
  assert.equal(original.sourceTotalAmount,300);
  assert.equal(original.items[1].width,100,'source draft must never be mutated by preview');
});

test('POS must only remove Excel source after a verified invoice receipt',async()=>{
  const st=fakeVault();
  const result=await acknowledgeExcelDraftCashierSale(original.id,'invoice-saved-01',st.vault);
  assert.equal(result.remaining,0);
  assert.equal(st.saves,1);
  assert.equal(st.snapshot.revision,3);
  assert.equal(st.snapshot.drafts.length,0);
  const receipt=st.snapshot.ledger.rows['od:1111111111111111'];
  assert.equal(receipt.stage,'invoice_created');
  assert.equal(receipt.invoiceId,'invoice-saved-01');
  // No second vault modification may happen on repeated same acknowledgement.
  const again=await acknowledgeExcelDraftCashierSale(original.id,'invoice-saved-01',st.vault);
  assert.equal(again.remaining,0);
  assert.equal(st.saves,1);
});

test('receipt conflict or missing source never destroys an unrelated draft',async()=>{
  const st=fakeVault();
  st.snapshot.ledger.rows['od:1111111111111111']={
    rowKey:'od:1111111111111111',stage:'invoice_created',
    invoiceId:'someone-else',fingerprint:'abc123',updatedAt:2
  };
  await assert.rejects(
    acknowledgeExcelDraftCashierSale(original.id,'new-invoice',st.vault),
    /EXCEL_POS_RECEIPT_ALREADY_POSTED_DIFFERENT_INVOICE/);
  assert.equal(st.saves,0);
  assert.equal(st.snapshot.drafts.length,1);
  await assert.rejects(
    acknowledgeExcelDraftCashierSale('missing','new-invoice',st.vault),
    /EXCEL_POS_SOURCE_DRAFT_MISSING/);
  assert.equal(st.snapshot.drafts.length,1);
});

test('draft opened in POS may be skipped without touching the authoritative vault',()=>{
  const st=fakeVault();
  excelDraftToCashierLines(original,products);
  assert.equal(st.saves,0);
  assert.equal(st.snapshot.drafts.length,1);
  assert.equal(st.snapshot.ledger.rows['od:1111111111111111'].stage,'draft');
});
