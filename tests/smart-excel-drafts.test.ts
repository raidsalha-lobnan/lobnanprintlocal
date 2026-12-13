import test from 'node:test';
import assert from 'node:assert/strict';
import {
  splitWorkDescription,rankWorkNameCandidates,confidentlyMatched
} from '../src/services/smartExcelDraftParser';
import {
  parseRawTableToDraftRows,convertSingleRowsToMultiDrafts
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
