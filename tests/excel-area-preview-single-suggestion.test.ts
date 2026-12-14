import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  planExcelDraftMeasurements,
  refreshExcelDraftAreaPreviews,
  confirmExcelDraftAreaMeasurements,
  getExcelDraftActionableReview
} from '../src/services/excelDraftMeasurementPlanner';
import {
  prepareExcelDraftPosDimensions
} from '../src/services/excelDraftPostingSafety';
import {
  rankWorkNameCandidates,singleRelevantNameMatch,
  resolveRegisteredNameInput
} from '../src/services/smartExcelDraftParser';
import {refreshExistingExcelDraftMatches,type MultiItemDraftInvoice,
  type DraftInvoiceItem} from '../src/services/liveSheetService';
import type {Party,InventoryItem} from '../src/types';

const area:InventoryItem={
  id:'prl',name:'مطبوعات جالية جلد',code:'PRL-00001',unit:'م²',
  unitCalculationType:'area',sellingPrice:120
} as InventoryItem;
const existing:DraftInvoiceItem={
  id:'line-1',itemName:'مطبوعات جالية جلد',itemCode:area.code,
  matchedInventoryId:area.id,unit:area.unit,
  parsedFromDescription:true,sourceText:'1 مطبوعات جالية جلد 150*300',
  notes:'1 مطبوعات جالية جلد 150*300',
  length:1.5,width:3,count:1,quantity:1,
  dimensionsExpanded:true,hasDimensions:false,measurementNeedsConfirmation:true,
  priceOrigin:'manual',unitPrice:120,totalAmount:120,
  parseWarnings:['وحدة أبعاد المقاس غير محددة في النص؛ راجع السنتيمتر أو المتر']
};
const draft:MultiItemDraftInvoice={
  id:'excel-area-preview',date:'2026-12-14',
  customerName:'عميل مسجل',customerId:'customer-1',
  sourceDescription:existing.sourceText,sourceTotalAmount:120,
  paymentMethod:'credit',selected:false,isApproved:false,
  totalAmount:120,items:[existing]
};

test('1.5x3 square-metre item previews 4.5 square metres and 540 ILS at price 120',()=>{
  const projected=refreshExcelDraftAreaPreviews(draft,[area]);
  assert.notStrictEqual(projected,draft);
  const line=projected.items[0];
  assert.equal(line.length,1.5);
  assert.equal(line.width,3);
  assert.equal(line.count,1);
  assert.equal(line.quantity,4.5);
  assert.equal(line.unitPrice,120);
  assert.equal(line.totalAmount,540);
  assert.equal(projected.totalAmount,540);
  assert.equal(projected.sourceTotalAmount,120,'source evidence never changes');
  assert.equal(line.hasDimensions,false,'preview is NOT a posting authorization');
  assert.equal(line.measurementNeedsConfirmation,true);
  assert.strictEqual(refreshExcelDraftAreaPreviews(projected,[area]),projected,
    'the same hydrated draft must not write a second time');
  assert.throws(
    ()=>prepareExcelDraftPosDimensions(line,area,true),
    /ليس كمية بالمتر المربع/,
    'direct posting must reject unconfirmed size despite visible preview');
  const confirmed=confirmExcelDraftAreaMeasurements(line,area);
  assert.equal(confirmed.quantity,4.5);
  assert.equal(confirmed.measurementsConfirmed,true);
  assert.equal(prepareExcelDraftPosDimensions({...line,...confirmed},area,true).quantity,4.5);
  assert.strictEqual(refreshExcelDraftAreaPreviews({...projected,isApproved:true},[area]).isApproved,true);
});

test('a new single-line 150x300 size can preview 540 immediately without a separate button',()=>{
  const fresh={...existing,quantity:1,totalAmount:120,
    length:150,width:300,hasDimensions:false,
    dimensionsExpanded:false,measurementNeedsConfirmation:undefined};
  const plan=planExcelDraftMeasurements(fresh,area);
  assert.equal(plan.length,1.5);
  assert.equal(plan.width,3);
  assert.equal(plan.quantity,4.5);
  assert.equal(plan.count,1);
  assert.equal(plan.measurementNeedsConfirmation,true);
  const projected=refreshExcelDraftAreaPreviews({...draft,
    items:[fresh]},[area]);
  assert.equal(projected.items[0].totalAmount,540);
});

test('warnings are a single actionable review reason and stale parser notices disappear',()=>{
  assert.equal(getExcelDraftActionableReview(existing),'measure');
  const confirmed={...existing,measurementNeedsConfirmation:false,
    measurementsConfirmed:true,hasDimensions:true,quantity:4.5,totalAmount:540};
  assert.equal(getExcelDraftActionableReview(confirmed),null,
    'an old parser warning must NOT survive a verified unit as another alert');
  assert.equal(getExcelDraftActionableReview({
    ...existing,matchedInventoryId:undefined,measurementNeedsConfirmation:false
  }),'item');
  assert.equal(getExcelDraftActionableReview({
    ...existing,measurementNeedsConfirmation:false,
    parseWarnings:['العدد غير مذكور؛ 1 قيمة مؤقتة تحتاج تأكيدًا']
  }),'count');
});

test('one plausible nearby registered customer or item is linked directly without changing typed text',()=>{
  const entries=[
    {id:'near',name:'مطبوعات جالية جلد',code:'PRL-00001'},
    {id:'unrelated',name:'مطبوعات حرارية خشب',code:'PRL-00002'}
  ];
  const q='مطبوعات جالية الجِلد';
  const ranked=rankWorkNameCandidates(q,entries);
  const result=resolveRegisteredNameInput(q,entries);
  assert.equal(result.match?.id,'near');
  assert.equal(result.status,'fuzzy');
  assert.equal(singleRelevantNameMatch(q,ranked)?.id,'near');
  const parties=[
    {id:'c1',name:'عبد العزيز الشنطي',type:'customer',code:'CUST-0007'} as Party
  ];
  const oneCustomer=resolveRegisteredNameInput('عبد العزيز الشنتي',parties,true);
  assert.equal(oneCustomer.match?.id,'c1');
  // Keep the old Excel source string; name normalization/linking does not
  // overwrite amount or manual price.
  const hydrated=refreshExistingExcelDraftMatches({
    ...draft,customerName:'عبد العزيز الشنتي',originalCustomerName:'عبد العزيز الشنتي',
    customerId:undefined
  },parties,[area]);
  assert.equal(hydrated.customerId,'c1');
  assert.equal(hydrated.items[0].unitPrice,120);
  assert.equal(hydrated.items[0].totalAmount,120);
});

test('one weak suggestion and multiple plausible alternatives must not auto-link',()=>{
  const bad=[{id:'bad',name:'غير مشابه',score:0.49}];
  assert.equal(singleRelevantNameMatch('مقوى اي فور',bad),undefined);
  assert.equal(singleRelevantNameMatch('مق',[
    {id:'x',name:'مقوى اي فور',score:0.90}
  ]),undefined);
  const a=[{id:'x',name:'مقوى أي فور'}, {id:'y',name:'مقوى A4'}];
  assert.equal(resolveRegisteredNameInput('مقوى اي فور',a).match,undefined);
});

test('one compact measurement action remains visible; no repeated needs-review badges',()=>{
  const source=readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
  assert.match(source,/refreshExcelDraftAreaPreviews\(d,inventory\)/);
  assert.match(source,/getExcelDraftActionableReview\(item\)==='measure'/);
  assert.match(source,/singleRelevantNameMatch\(itemUpdates.itemName,ranked\)/);
  assert.doesNotMatch(source,/⚠ يحتاج مراجعة/);
  assert.doesNotMatch(source,/بافتراض السنتيمتر/);
  assert.match(source,/«تأكيد بالمتر» قبل اعتماد الفاتورة/);
});
