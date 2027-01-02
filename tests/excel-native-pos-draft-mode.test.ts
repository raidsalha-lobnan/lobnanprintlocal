import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  excelDraftToCashierLines,saveExcelCashierDraft,
  type ExcelCashierDraftFields
} from '../src/services/excelDraftCashierBridge';
import {priceExcelDraftFromCatalog,type MultiItemDraftInvoice}
  from '../src/services/liveSheetService';
import type {ExcelVault,ExcelVaultSnapshot} from '../src/services/excelDraftRepository';
import type {InventoryItem} from '../src/types';
import {cleanOneDriveRegistry} from '../src/services/oneDriveDraftImport';

const catalog=[
  {id:'a4',code:'ITM-A4',name:'مقوى أي فور',unit:'حبة',sellingPrice:9} as InventoryItem,
  {id:'poster',code:'ITM-POST',name:'بوستر',unit:'حبة',sellingPrice:30} as InventoryItem
];
const source:MultiItemDraftInvoice={
  id:'excel-source-001',date:'2026-12-14',
  customerId:'customer-1',customerName:'عبد العزيز الشنطي',
  sourceDescription:'2 مقوى أي فور + 1 بوستر',sourceTotalAmount:100,
  sourceOneDriveRowKey:'od:1111111111111111',sourceOneDriveFingerprint:'abc',
  originalCustomerName:'الشنطي',
  counterpartyType:'customer',
  paymentMethod:'credit',selected:false,isApproved:false,totalAmount:9,
  items:[
    {id:'line-a4',itemName:'مقوى اي فور',itemCode:'ITM-A4',
      matchedInventoryId:'a4',quantity:2,count:2,unitPrice:0,totalAmount:0,
      parsedFromDescription:true,notes:'2 مقوى أي فور'},
    {id:'line-poster',itemName:'بوستر',itemCode:'ITM-POST',
      matchedInventoryId:'poster',quantity:1,count:1,unitPrice:9,totalAmount:9,
      parsedFromDescription:true,notes:'1 بوستر',priceOrigin:'excel'}
  ]
};
function createVault(drafts:MultiItemDraftInvoice[]=[structuredClone(source)]){
  let snapshot:ExcelVaultSnapshot={
    schema:1,revision:5,drafts,
    ledger:cleanOneDriveRegistry({schema:1,rows:{
      'od:1111111111111111':{rowKey:'od:1111111111111111',fingerprint:'abc',stage:'draft',updatedAt:1}
    }})
  };
  let writes=0;
  const vault:ExcelVault={
    kind:'indexeddb',
    load:async()=>structuredClone(snapshot),
    save:async input=>{
      assert.equal(input.expectedRevision,snapshot.revision,
        'CAS revision protects another tab/device from lost updates');
      snapshot={schema:1,revision:snapshot.revision+1,
        drafts:structuredClone(input.drafts),ledger:structuredClone(input.ledger)};
      writes++;
      return {revision:snapshot.revision};
    }
  };
  return {vault,get snapshot(){return snapshot},get writes(){return writes}};
}
function fields(lines=excelDraftToCashierLines(source,catalog,()=>14)):
ExcelCashierDraftFields{
  return {
    date:'2026-12-14',customerId:'customer-1',
    customerName:'عبد العزيز الشنطي',counterpartyType:'customer',
    subCustomerId:'',subCustomerName:'',subCustomerPhone:'',
    paymentMethod:'credit',notes:'ملاحظة',
    paymentNotes:'',lines,totalAmount:37,overallDiscount:0,
    discountType:'amount',additionalCharges:0,taxRate:0,
    taxEnabled:false,pricingTier:'retail',useLastCustomerPrice:false,
    currency:'ILS',exchangeRate:1,cashAmount:'0',
    cashCurrency:'ILS',cashExchangeRate:1,
    bankAmount:'0',bankCurrency:'ILS',bankExchangeRate:1,
    bankTreasuryCode:''
  };
}

test('POS opens the original Excel lines and fills only unspecified prices with the registered special price',()=>{
  const lines=excelDraftToCashierLines(source,catalog,
    (item,custId)=>{
      assert.equal(custId,'customer-1');
      return item.id==='a4'?14:50;
    });
  assert.equal(lines.length,2);
  assert.equal(lines[0].itemName,'مقوى أي فور');
  assert.equal(lines[0].unitPrice,14);
  assert.equal(lines[0].total,28);
  assert.equal(lines[0].excelPriceOrigin,'catalog');
  assert.equal(lines[0].excelSourceItemId,'line-a4');
  assert.equal(lines[1].unitPrice,9,'explicit Excel price survives changed catalog');
  assert.equal(lines[1].excelPriceOrigin,'excel');
  assert.equal(source.items[0].unitPrice,0,'opening the screen never changes the stored source');
  assert.equal(source.sourceTotalAmount,100);
});

test('catalog pricing changes by selected customer, but source and manual prices survive',()=>{
  const first=priceExcelDraftFromCatalog(source,catalog,
    (_item,customerId)=>customerId==='customer-1'?14:5);
  assert.deepEqual(first.items.map(it=>it.unitPrice),[14,9]);
  assert.equal(first.items[0].priceOrigin,'catalog');
  assert.equal(first.sourceTotalAmount,100);
  const switched=priceExcelDraftFromCatalog(
    {...first,customerId:'customer-2'},catalog,()=>18);
  assert.deepEqual(switched.items.map(it=>it.unitPrice),[18,9]);
  const manual=priceExcelDraftFromCatalog(
    {...switched,items:switched.items.map(it=>
      it.id==='line-a4'?{...it,unitPrice:7,priceOrigin:'manual' as const}:it)
    },catalog,()=>25);
  assert.deepEqual(manual.items.map(it=>it.unitPrice),[7,9]);
  assert.strictEqual(priceExcelDraftFromCatalog(manual,catalog,()=>25),manual,
    'unchanged catalog writes must not trigger a persistent update');
});

test('saving and skipping in native POS edits only the Excel vault, preserving receipt as draft',async()=>{
  const next:MultiItemDraftInvoice={...structuredClone(source),id:'excel-next-002',
    sourceOneDriveRowKey:'od:2222222222222222'};
  const state=createVault([structuredClone(source),next]);
  const currentLines=excelDraftToCashierLines(source,catalog,()=>14);
  currentLines[0].unitPrice=14;
  currentLines[0].total=28;
  currentLines[0].excelPriceOrigin='manual';
  const outcome=await saveExcelCashierDraft(source.id,fields(currentLines),state.vault);
  assert.equal(outcome.changed,true);
  assert.equal(outcome.remaining,2);
  assert.equal(outcome.nextDraft?.id,'excel-next-002');
  assert.equal(outcome.nextIndex,1);
  assert.equal(state.writes,1);
  assert.equal(state.snapshot.drafts[0].items[0].priceOrigin,'manual');
  assert.equal(state.snapshot.drafts[0].items[0].unitPrice,14);
  assert.equal(state.snapshot.drafts[0].totalAmount,37);
  assert.equal(state.snapshot.drafts[0].sourceTotalAmount,100);
  assert.equal(state.snapshot.drafts[0].sourceOneDriveRowKey,'od:1111111111111111');
  assert.equal(state.snapshot.ledger.rows['od:1111111111111111'].stage,'draft',
    'there must be no financial post or converted receipt on Save Draft');
});

test('repeated same native draft save is idempotent; approved receipts cannot be overwritten',async()=>{
  const state=createVault();
  const info=fields();
  const first=await saveExcelCashierDraft(source.id,info,state.vault);
  const second=await saveExcelCashierDraft(source.id,info,state.vault);
  assert.equal(first.changed,true);
  assert.equal(second.changed,false);
  assert.equal(state.writes,1);
  state.snapshot.ledger.rows['od:1111111111111111']={
    rowKey:'od:1111111111111111',stage:'invoice_created',fingerprint:'abc',
    invoiceId:'invoice-approved',updatedAt:2};
  await assert.rejects(saveExcelCashierDraft(source.id,info,state.vault),
    /EXCEL_POS_DRAFT_ALREADY_APPROVED/);
  assert.equal(state.writes,1);
});

test('native POS Save posts a real sale while Save Draft remains vault-only',()=>{
  const pos=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
  const view=readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
  const posting=pos.indexOf('postRes = await postPosSaleOnline(');
  const ack=pos.indexOf('await acknowledgeExcelDraftCashierSale(');
  assert.ok(posting>0&&ack>posting);
  assert.doesNotMatch(pos,/if\(excelCashierOrigin&&!approveExcelDraft\)/);
  assert.match(pos,/if\(excelCashierOrigin\?\.committedInvoiceId\)/);
  assert.match(pos,/posDraftId: draftIdRef.current/);
  assert.match(pos,/if\s*\(!postRes\.success\s*\|\|\s*!postRes\.invoice\)/);
  assert.match(pos,/data-excel-native-draft-mode="true"/);
  assert.match(pos,/handleSaveInvoice\('none',true\)/);
  assert.match(pos,/onClick=\{\(\)=>void saveNativeExcelDraft\(\)\}/);
  assert.match(pos,/حفظ مسودة والتالي/);
  assert.match(pos,/تخطي مع حفظ المسودة/);
  assert.match(pos,/openExcelDraftInCashier\(result.nextDraft,result.nextIndex,result.remaining\)/);
  assert.match(view,/await saveDraftSnapshot\(merged.drafts,merged.ledger\)/);
  assert.match(view,/requestCashier\(\{operation:'sale',excelDraft:first/);
});

test('backspacing a POS account name clears the stale account ID without replacing the typed value',()=>{
  const pos=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
  assert.match(pos,/onChangeText=\{name => \{/);
  assert.match(pos,/setCustomerName\(name\)/);
  assert.match(pos,/if\(!selected\|\|name!==selected.name\)\{/);
  assert.match(pos,/setSelectedCustomerId\(''\)/);
  const draftUI=readFileSync(
    new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
  const itemInput=draftUI.slice(
    draftUI.indexOf('const ItemNameCellInput:'),
    draftUI.indexOf('export const ExcelOneDriveDraftsView:'));
  const change=itemInput.slice(
    itemInput.indexOf('onChange={e => {'),
    itemInput.indexOf('onKeyDown={e=>{'));
  assert.match(change,/onUpdateItem\(draftId, itemId, \{ itemName: val \}\)/);
  assert.doesNotMatch(change,/onSelectItem\(/,
    'typing must not replace the caret text with a catalog name');
});

test('unconfirmed Excel area measurements remain unsafe in native POS',()=>{
  const unconfirmed:MultiItemDraftInvoice={
    ...structuredClone(source),
    items:[{
      ...source.items[0],matchedInventoryId:'area-1',
      itemName:'بنر',quantity:4.5,count:1,length:1.5,width:3,
      unit:'م²',hasDimensions:false,measurementNeedsConfirmation:true,
      dimensionsExpanded:true
    }]
  };
  const lines=excelDraftToCashierLines(unconfirmed,[{
    id:'area-1',name:'بنر',code:'AREA',unit:'م²',unitCalculationType:'area'
  } as InventoryItem]);
  assert.equal(lines[0].excelMeasurementNeedsConfirmation,true);
  assert.equal(lines[0].hasDimensions,false);
  const pos=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
  assert.match(pos,/const unconfirmedArea=activeLines.find/);
  assert.match(pos,/if\(unconfirmedArea\)\{/);
  assert.match(pos,/المقاس المساحي للبند/);
});

test('native draft keeps payment note separate and preserves the automatic treasury allocation across saves',async()=>{
  const state=createVault();
  const data={...fields(),notes:'ملاحظة فاتورة',paymentNotes:'ملاحظة دفع',
    paymentMethod:'bank_transfer' as const,autoPaymentLeg:'bank' as const,
    matchedTreasuryStatus:'matched' as const,bankTreasuryCode:'CASH-1102',bankAmount:'37',cashAmount:'0'};
  const result=await saveExcelCashierDraft(source.id,data,state.vault);
  assert.equal(result.saved.notes,'ملاحظة فاتورة');
  assert.equal(result.saved.paymentNotes,'ملاحظة دفع');
  assert.equal(result.saved.autoPaymentLeg,'bank');
  assert.equal(result.saved.bankTreasuryCode,'CASH-1102');
  assert.equal(result.saved.bankAmount,'37');
  assert.equal(state.snapshot.ledger.rows['od:1111111111111111'].stage,'draft');
});
