import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  splitWorkDescription,rankWorkNameCandidates,confidentlyMatched,normalizeWorkName,uniqueCustomerSurnameMatch
} from '../src/services/smartExcelDraftParser';
import {
  parseRawTableToDraftRows,convertSingleRowsToMultiDrafts,refreshExistingExcelDraftMatches,refreshExcelDraftQueueMatches
} from '../src/services/liveSheetService';
import type {InventoryItem,Party} from '../src/types';

const example=[
  'ملصق شفاف أي 3 + 2 جالية بيج + مواصلات 15',
  '50*70 جلد عدد 8 + 100*100 عدد 5 + 150*100 عدد 6',
  '100*200 + 80*180 عدد 2'
].join('\n');

test('one Excel row expands into separate jobs, inheriting جلد through later sizes',()=>{
  const items=splitWorkDescription(example);
  assert.equal(items.length,8);
  assert.deepEqual(items.map(x=>x.itemName),[
    'ملصق شفاف أي 3','جالية بيج','مواصلات',
    'جلد','جلد','جلد','جلد','جلد'
  ]);
  assert.deepEqual(items.map(x=>x.count),[1,2,1,8,5,6,1,2]);
  assert.deepEqual(items.slice(3).map(x=>[x.length,x.width]),[
    [50,70],[100,100],[150,100],[100,200],[80,180]
  ]);
  assert.deepEqual(items.slice(3).map(x=>x.inheritedName),[false,true,true,true,true]);
  assert.equal(items[2].totalAmount,15);
  assert.ok(items[6].warnings.some(w=>w.includes('العدد')));
  assert.ok(items[7].warnings.every(w=>!w.includes('العدد غير مذكور')));
});

test('naming a new product resets inheritance and delivery does not steal it',()=>{
  const parts=splitWorkDescription('جلد 50*70 عدد 8 + 100*100 عدد 5 + مواصلات 10 + استيكر 30*40 عدد 2 + 80*90 عدد 3');
  assert.deepEqual(parts.map(p=>p.itemName),['جلد','جلد','مواصلات','استيكر','استيكر']);
  assert.equal(parts[2].totalAmount,10);
  assert.equal(parts[4].inheritedName,true);
});

test('Arabic variants, token order and typo rank by similarity without guessing ambiguous customers',()=>{
  const c=[
    {id:'a',name:'فوزي أحمد'},
    {id:'b',name:'فوزي محمود'},
    {id:'c',name:'محمد صالح'}
  ];
  assert.equal(rankWorkNameCandidates('احمد فوزى',c)[0].id,'a');
  assert.equal(confidentlyMatched(rankWorkNameCandidates('احمد فوزى',c))?.id,'a');
  assert.equal(confidentlyMatched(rankWorkNameCandidates('فوزي',c)),undefined);
  assert.equal(rankWorkNameCandidates('جالية بيج',[{id:'i',name:'جاليه بيج'}])[0].score,1);
});

test('full source total stays separate from extracted line amounts; unmatched named customer never silently becomes cash',()=>{
  const rows=parseRawTableToDraftRows([
    ['التاريخ','الزبون','البيان','الإجمالي','ملاحظة الدفع'],
    ['2026-12-08','فوزي',example,1524,'لم يدفع']
  ]);
  assert.equal(rows.length,1);
  assert.equal(rows[0].sourceDescription,example);
  assert.equal(rows[0].notes,undefined);
  const customers=[
    {id:'pt-cust-1',name:'زبون نقدي',code:'CUST-0001',type:'customer'},
    {id:'pt-123',name:'فوزي أحمد',type:'customer'},
    {id:'pt-124',name:'فوزي محمود',type:'customer'}
  ] as Party[];
  const inventory=[
    {id:'i-leather',name:'جلد',code:'P-01',sellingPrice:99,unit:'قطعة'},
    {id:'i-beige',name:'جاليه بيج',code:'P-02',sellingPrice:20,unit:'قطعة'}
  ] as InventoryItem[];
  const drafts=convertSingleRowsToMultiDrafts(rows,false,customers,inventory,[]);
  assert.equal(drafts.length,1);
  const d=drafts[0];
  assert.equal(d.items.length,8);
  assert.equal(d.sourceTotalAmount,1524);
  assert.equal(d.totalAmount,15);
  assert.equal(d.matchedPartyStatus,'none');
  assert.equal(d.customerId,undefined);
  assert.equal(d.customerName,'فوزي');
  assert.equal(d.paymentMethod,'credit');
  assert.ok(d.customerMatchCandidates?.some(x=>x.name==='فوزي أحمد'));
  assert.equal(d.items[3].matchedInventoryId,'i-leather');
  assert.equal(d.items[4].matchedInventoryId,'i-leather');
  assert.equal(d.items[4].itemName,'جلد');
  assert.equal(d.items[4].unitPrice,0);
  assert.equal(d.items[1].matchedInventoryId,'i-beige');
  assert.equal(d.items[2].totalAmount,15);
});

test('one unambiguous source work item can carry the full Excel row total without a second posting',()=>{
  const raw=parseRawTableToDraftRows([
    ['اسم الزبون','البيان','مبلغ'],
    ['أحمد سعيد','جلد 50*70 عدد 2',250]
  ]);
  const d=convertSingleRowsToMultiDrafts(raw,false,[
    {id:'c1',name:'أحمد سعيد',type:'customer'} as Party
  ],[],[])[0];
  assert.equal(d.customerId,'c1');
  assert.equal(d.sourceTotalAmount,250);
  assert.equal(d.items.length,1);
  assert.equal(d.items[0].unitPrice,125);
  assert.equal(d.totalAmount,250);
});

test('unique full surname in Excel matches the registered customer provisionally',()=>{
  const customers=[
    {id:'c-shanti',name:'عبد العزيز الشنطي',type:'customer'},
    {id:'c-other',name:'محمد صالح',type:'customer'}
  ] as Party[];
  const inventory=[
    {id:'i-a4',name:'مقوى اي فور',code:'CARD-A4',unit:'قطعة',sellingPrice:9},
    {id:'i-poster',name:'بوستر',code:'POSTER',unit:'قطعة',sellingPrice:17}
  ] as InventoryItem[];
  const rows=parseRawTableToDraftRows([
    ['التاريخ','الزبون','البيان','المبلغ'],
    ['2026-12-14','الشنطي','1 مقوى أي فور + 2 بوستر 70*100',0]
  ]);
  const draft=convertSingleRowsToMultiDrafts(rows,false,customers,inventory,[])[0];
  assert.equal(draft.customerId,'c-shanti');
  assert.equal(draft.customerName,'عبد العزيز الشنطي');
  assert.equal(draft.originalCustomerName,'الشنطي');
  assert.equal(draft.matchedPartyStatus,'fuzzy','a shortened surname must be clearly marked for final review');
  assert.equal(draft.items.length,2);
  assert.deepEqual(draft.items.map(x=>x.matchedInventoryId),['i-a4','i-poster']);
  assert.deepEqual(draft.items.map(x=>x.quantity),[1,2]);
  assert.equal(draft.items[0].itemName,'مقوى اي فور');
  assert.equal(draft.totalAmount,0,'never invent a financial amount from catalog prices');
});

test('A4 aliases in Arabic/English match only a unique catalog item',()=>{
  assert.equal(normalizeWorkName('مقوى أي فور'),normalizeWorkName('مقوى اي فور'));
  assert.equal(normalizeWorkName('مقوى A4'),normalizeWorkName('مقوى أي فور'));
  assert.equal(normalizeWorkName('مقوى A-4'),normalizeWorkName('مقوى اي ٤'));
  const one=[{id:'a4',name:'مقوى اي فور'}];
  assert.equal(confidentlyMatched(rankWorkNameCandidates('مقوى A4',one))?.id,'a4');
  const ambiguous=[...one,{id:'a4-duplicate',name:'مقوى A4'}];
  assert.equal(confidentlyMatched(rankWorkNameCandidates('مقوى A4',ambiguous)),undefined);
});

test('duplicate surnames and common first names are never auto-assigned',()=>{
  const customers=[
    {id:'c1',name:'عبد العزيز الشنطي'},
    {id:'c2',name:'محمد الشنطي'}
  ];
  assert.equal(uniqueCustomerSurnameMatch('الشنطي',customers),undefined);
  assert.equal(uniqueCustomerSurnameMatch('عبد',customers),undefined);
  assert.equal(uniqueCustomerSurnameMatch('العزيز',customers),undefined);
  const raw=parseRawTableToDraftRows([
    ['الزبون','البيان'],
    ['الشنطي','مقوى اي فور']
  ]);
  const draft=convertSingleRowsToMultiDrafts(raw,false,
    customers.map(x=>({...x,type:'customer'})) as Party[],[],[])[0];
  assert.equal(draft.customerId,undefined);
  assert.equal(draft.matchedPartyStatus,'none');
  assert.ok(draft.customerMatchCandidates?.length);
});

test('imported catalog suggestions do not overwrite the supplied Excel price',()=>{
  const raw=parseRawTableToDraftRows([
    ['الزبون','البيان','الإجمالي'],
    ['عبد العزيز الشنطي','1 مقوى A4',18]
  ]);
  const draft=convertSingleRowsToMultiDrafts(raw,false,[
    {id:'c1',name:'عبد العزيز الشنطي',type:'customer'} as Party
  ],[
    {id:'a4',name:'مقوى اي فور',sellingPrice:50,code:'A4',unit:'قطعة'} as InventoryItem
  ],[])[0];
  assert.equal(draft.items[0].matchedInventoryId,'a4');
  assert.equal(draft.items[0].unitPrice,18);
  assert.equal(draft.totalAmount,18);
});

test('re-matching a saved Excel draft fills links but preserves manually edited financial lines',()=>{
  const rows=parseRawTableToDraftRows([
    ['الزبون','البيان','الإجمالي'],
    ['الشنطي','1 مقوى أي فور + 2 بوستر 70*100',250]
  ]);
  const old=convertSingleRowsToMultiDrafts(rows,false,[],[],[])[0];
  const edited={
    ...old,totalAmount:250,
    items:old.items.map((it,index)=>index===0?
      {...it,quantity:1,count:1,unitPrice:90,totalAmount:90}:
      {...it,matchedInventoryId:'poster-manual',matchedInventoryName:'بوستر خاص',
        itemName:'بوستر خاص',itemCode:'POST-MAN',unitPrice:80,totalAmount:160})
  };
  const result=refreshExistingExcelDraftMatches(edited,[
    {id:'cust-shanti',name:'عبد العزيز الشنطي',type:'customer'} as Party
  ],[
    {id:'a4',name:'مقوى A4',sellingPrice:900,unit:'قطعة',code:'A4'} as InventoryItem,
    {id:'poster-catalog',name:'بوستر',sellingPrice:100,unit:'قطعة',code:'POST'} as InventoryItem
  ]);
  assert.equal(result.customerId,'cust-shanti');
  assert.equal(result.matchedPartyStatus,'fuzzy');
  assert.equal(result.items[0].matchedInventoryId,'a4');
  assert.equal(result.items[1].matchedInventoryId,'poster-manual');
  assert.equal(result.items[1].itemCode,'POST-MAN');
  assert.deepEqual(result.items.map(it=>[it.quantity,it.unitPrice,it.totalAmount]),
    [[1,90,90],[2,80,160]]);
  assert.equal(result.totalAmount,250);
  assert.equal(result.sourceTotalAmount,250);
  assert.equal(result.sourceDescription,old.sourceDescription);
});

test('re-matching keeps ambiguous names unlinked and non-Excel drafts untouched',()=>{
  const rows=parseRawTableToDraftRows([
    ['الزبون','البيان'],
    ['الشنطي','1 مقوى أي فور']
  ]);
  const old=convertSingleRowsToMultiDrafts(rows,false,[],[],[])[0];
  const ambiguous=refreshExistingExcelDraftMatches(old,[
    {id:'p1',name:'عبد العزيز الشنطي',type:'customer'} as Party,
    {id:'p2',name:'محمد الشنطي',type:'customer'} as Party
  ],[
    {id:'i1',name:'مقوى أي فور',unit:'قطعة'} as InventoryItem,
    {id:'i2',name:'مقوى A4',unit:'قطعة'} as InventoryItem
  ]);
  assert.equal(ambiguous.customerId,undefined);
  assert.equal(ambiguous.items[0].matchedInventoryId,undefined);
  assert.equal(ambiguous.items[0].catalogCandidates?.length,2);
  const noExcel={...old,sourceDescription:undefined};
  assert.equal(refreshExistingExcelDraftMatches(noExcel,[],[]),noExcel);
});

test('Excel UI rematches automatically once catalog is ready without a manual trigger',()=>{
  const source=readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
  assert.match(source,/const matches=refreshExcelDraftQueueMatches\(prev,parties,inventory\)/);
  assert.match(source,/priceExcelDraftFromCatalog\(measured,inventory,/);
  assert.match(source,/\[vaultReady,vaultProblem,parties,inventory\]/);
  assert.doesNotMatch(source,/مطابقة ذكية مجددًا/);
  assert.doesNotMatch(source,/handleRefreshExistingDraftMatches/);
  assert.match(source,/draft\.matchedPartyStatus==='fuzzy'/);
  assert.match(source,/تأكيد مطابقة الزبون قبل اعتماد الفاتورة/);
});

test('async catalog hydration rematches stored Excel invoice automatically only once',()=>{
  const rows=parseRawTableToDraftRows([
    ['التاريخ','الزبون','البيان','مبلغ'],
    ['2026-12-09','الشنطي','1 مقوى أي فور + 2 بوستر 70*100',250]
  ]);
  const unresolved=convertSingleRowsToMultiDrafts(rows,false,[],[],[])[0];
  const queue=[unresolved];
  // Before catalogs become available there is no resolvable account ID.
  assert.equal(queue[0].customerId,undefined);
  assert.equal(queue[0].items[0].matchedInventoryId,undefined);
  const customers=[{id:'customer-1',name:'عبد العزيز الشنطي',type:'customer'} as Party];
  const products=[
    {id:'card-a4',name:'مقوى اي فور',code:'CARD',unit:'قطعة',sellingPrice:42} as InventoryItem,
    {id:'poster',name:'بوستر',code:'POST',unit:'قطعة',sellingPrice:9} as InventoryItem
  ];
  const hydrated=refreshExcelDraftQueueMatches(queue,customers,products);
  assert.notStrictEqual(hydrated,queue);
  assert.equal(hydrated[0].customerId,'customer-1');
  assert.equal(hydrated[0].customerName,'عبد العزيز الشنطي');
  assert.equal(hydrated[0].originalCustomerName,'الشنطي');
  assert.equal(hydrated[0].matchedPartyStatus,'fuzzy');
  assert.deepEqual(hydrated[0].items.map(i=>i.matchedInventoryId),['card-a4','poster']);
  assert.deepEqual(hydrated[0].items.map(i=>i.quantity),[1,2]);
  assert.equal(hydrated[0].sourceTotalAmount,250);
  assert.equal(hydrated[0].totalAmount,0);
  const unchanged=refreshExcelDraftQueueMatches(hydrated,customers,products);
  assert.strictEqual(unchanged,hydrated,'same data must not trigger another durable write');
  assert.strictEqual(unchanged[0],hydrated[0]);
  assert.strictEqual(refreshExcelDraftQueueMatches(unchanged,[...customers],[...products]),unchanged,
    'catalog refresh with identical names and IDs must not rewrite drafts');
});

test('auto hydration preserves manually chosen customer and item selections',()=>{
  const raw=parseRawTableToDraftRows([
    ['الزبون','البيان','مبلغ'],
    ['الشنطي','1 مقوى أي فور',100]
  ]);
  const old=convertSingleRowsToMultiDrafts(raw,false,[],[],[])[0];
  const manual={
    ...old,customerId:'manually-set',customerName:'زبون آخر',
    originalCustomerName:'الشنطي',
    items:old.items.map(it=>({
      ...it,matchedInventoryId:'manual-item',matchedInventoryName:'مقوى مختلف',
      itemName:'مقوى مختلف',itemCode:'MAN',unitPrice:100,totalAmount:100
    }))
  };
  const renewed=refreshExcelDraftQueueMatches([manual],[
    {id:'customer-1',name:'عبد العزيز الشنطي',type:'customer'} as Party
  ],[{id:'item',name:'مقوى اي فور',sellingPrice:200} as InventoryItem]);
  assert.equal(renewed[0].customerId,'manually-set');
  assert.equal(renewed[0].customerName,'زبون آخر');
  assert.equal(renewed[0].items[0].matchedInventoryId,'manual-item');
  assert.equal(renewed[0].items[0].unitPrice,100);
  assert.equal(renewed[0].items[0].totalAmount,100);
  assert.strictEqual(renewed[0],manual);
});

test('automatic refresh never converts ambiguous customers or products to linked IDs',()=>{
  const row=parseRawTableToDraftRows([['الزبون','البيان'],['الشنطي','1 مقوى A4']])[0];
  const draft=convertSingleRowsToMultiDrafts([row],false,[],[],[])[0];
  const out=refreshExcelDraftQueueMatches([draft],[
    {id:'p1',name:'عبد العزيز الشنطي',type:'customer'} as Party,
    {id:'p2',name:'محمد الشنطي',type:'customer'} as Party
  ],[
    {id:'i1',name:'مقوى A4',unit:'قطعة'} as InventoryItem,
    {id:'i2',name:'مقوى اي فور',unit:'قطعة'} as InventoryItem
  ]);
  assert.equal(out[0].customerId,undefined);
  assert.equal(out[0].items[0].matchedInventoryId,undefined);
  assert.equal(out[0].items[0].catalogCandidates?.length,2);
});
