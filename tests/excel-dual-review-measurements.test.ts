import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {planExcelDraftMeasurements,confirmExcelDraftAreaMeasurements} from
  '../src/services/excelDraftMeasurementPlanner';
import {prepareExcelDraftPosDimensions} from '../src/services/excelDraftPostingSafety';
import {resolveExcelDraftCashierPrice} from '../src/services/excelDraftPricing';
import type {DraftInvoiceItem} from '../src/services/liveSheetService';
import type {InventoryItem,Invoice,Party} from '../src/types';

const poster:InventoryItem={id:'poster',code:'POSTER',name:'بوستر',
  unit:'حبة',sellingPrice:15} as InventoryItem;
const squareMeter:InventoryItem={...poster,unit:'م²',unitCalculationType:'area'};
const imported:DraftInvoiceItem={
  id:'item7',itemName:'بوستر',quantity:7,count:7,
  unitPrice:0,totalAmount:0,
  sourceText:'7 بوسترات 70×100',
  notes:'7 بوسترات 70×100',parsedFromDescription:true
};

test('the same imported piece-count is preserved when a descriptive size is 70x100',()=>{
  const result=planExcelDraftMeasurements(imported,poster);
  assert.equal(result.length,70);
  assert.equal(result.width,100);
  assert.equal(result.count,7);
  assert.equal(result.quantity,7);
  assert.equal(result.hasDimensions,false);
  assert.equal(result.dimensionsExpanded,true);
  assert.equal(result.measurementNeedsConfirmation,false);
});

test('unknown size unit is previewed in metres but MUST NOT silently multiply stock',()=>{
  const result=planExcelDraftMeasurements(imported,squareMeter);
  assert.equal(result.length,0.7);
  assert.equal(result.width,1);
  assert.equal(result.count,7);
  assert.equal(result.quantity,4.9,'unconfirmed area is visible in a draft preview only');
  assert.equal(result.hasDimensions,false);
  assert.equal(result.measurementNeedsConfirmation,true);
  assert.throws(
    ()=>prepareExcelDraftPosDimensions({...imported,...result},squareMeter,true),
    /ليس كمية بالمتر المربع/);
  const confirmed=confirmExcelDraftAreaMeasurements({...imported,...result},squareMeter);
  assert.equal(confirmed.quantity,4.9);
  assert.equal(confirmed.hasDimensions,true);
  assert.equal(confirmed.measurementsConfirmed,true);
  const posting=prepareExcelDraftPosDimensions({...imported,...confirmed},squareMeter,true);
  assert.equal(posting.quantity,4.9);
  assert.equal(posting.count,7);
  assert.equal(posting.length,0.7);
  assert.equal(posting.width,1);
  assert.equal(posting.hasDimensions,true);
  assert.throws(
    ()=>prepareExcelDraftPosDimensions({...imported,...confirmed,quantity:4900},squareMeter,true),
    /لا تطابق كمية المسودة/);
});

test('explicit centimetre units convert safely, but old Excel source description remains unchanged',()=>{
  const input={...imported,sourceText:'7 بوسترات 70×100 سم'};
  const result=planExcelDraftMeasurements(input,squareMeter);
  assert.equal(result.quantity,4.9);
  assert.equal(result.measurementsConfirmed,true);
  assert.equal(result.measurementNeedsConfirmation,false);
  assert.equal(input.sourceText,'7 بوسترات 70×100 سم');
  assert.equal(input.quantity,7);
  const arabicMetre=planExcelDraftMeasurements({
    ...imported,sourceText:'2 بنر 1×2 متر',quantity:2,count:2
  },squareMeter);
  assert.equal(arabicMetre.length,1);
  assert.equal(arabicMetre.width,2);
  assert.equal(arabicMetre.quantity,4);
  assert.equal(arabicMetre.measurementsConfirmed,true);
  const wordNotUnit=planExcelDraftMeasurements({
    ...imported,sourceText:'7 بوسترات اسم العميل 70×100'
  },squareMeter);
  assert.equal(wordNotUnit.measurementNeedsConfirmation,true,
    'The Arabic word اسم must never count as explicit centimetres');
  assert.equal(wordNotUnit.quantity,4.9,'a provisional preview never confirms metre units');
});

test('independent review uses the SAME price tier and special-customer/last-sale priority as POS',()=>{
  const parties=[{id:'cust-7',name:'عبد العزيز الشنطي',type:'customer',
    code:'CUST-0007',phone:'',balance:0} as Party];
  const invoices=[{id:'inv-past',customerId:'cust-7',customerName:'عبد العزيز الشنطي',
    status:'paid',items:[{itemId:'poster',inventoryItemId:'poster',unitPrice:12}]} as Invoice];
  let seenCustomer:string|undefined;
  let seenTier:string|undefined;
  const resolver=(item:InventoryItem,cust?:string,tier?:string)=>{
    seenCustomer=cust;seenTier=tier;
    return cust==='cust-7'?{price:14,isSpecialPrice:true}:{price:15,isSpecialPrice:false};
  };
  const special=resolveExcelDraftCashierPrice(poster,{
    counterpartyType:'customer',customerId:'cust-7',
    pricingTier:'wholesale',useLastCustomerPrice:true
  },resolver,parties,invoices);
  assert.equal(special.price,14);
  assert.equal(seenCustomer,'cust-7');
  assert.equal(seenTier,'wholesale');
  const last=resolveExcelDraftCashierPrice(poster,{
    counterpartyType:'customer',customerId:'cust-7',useLastCustomerPrice:true
  },()=>({price:15,isSpecialPrice:false}),parties,invoices);
  assert.equal(last.price,12);
  const supplier=resolveExcelDraftCashierPrice(poster,{
    counterpartyType:'supplier',customerId:'cust-7',useLastCustomerPrice:true
  },resolver,parties,invoices);
  assert.equal(supplier.price,15);
  assert.equal(seenCustomer,undefined);
});

test('Excel grid has two modes on the same import receipt, with no silent redirect from separate review',()=>{
  const grid=readFileSync(new URL('../src/components/ExcelClipboardGrid.tsx',import.meta.url),'utf8');
  const view=readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
  const start=view.indexOf('  const handleImportGrid = async (');
  const end=view.indexOf('  // 4. Handle Import from Daily Entry Sheet',start);
  const importHandler=view.slice(start,end);
  assert.match(grid,/onClick=\{\(\)=>void convert\('cashier'\)\}/);
  assert.match(grid,/onClick=\{\(\)=>void convert\('separate'\)\}/);
  assert.match(importHandler,/const sourceFileId='clipboard-grid:'\+source/);
  assert.match(importHandler,/if\(merged.added>0\)\{/);
  assert.match(importHandler,/if\(mode==='cashier'&&hasPermission\('view_pos'\)\)/);
  assert.match(importHandler,/setReviewMode\('separate'\)/);
  assert.match(importHandler,/setViewMode\('dedicated_invoice'\)/);
  assert.doesNotMatch(importHandler,/postPosSaleOnline|postInvoice|createPosSale/);
  assert.match(view,/reviewMode==='separate'/);
  assert.match(view,/onClick=\{\(\)=>handleConfirmDraftDimensions\(currentDraft.id,item\)\}/);
  assert.match(view,/onClick=\{\(\)=>handleConfirmDraftDimensions\(draft.id,item\)\}/);
});
