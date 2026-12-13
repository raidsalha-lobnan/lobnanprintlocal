import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {splitWorkDescription} from '../src/services/smartExcelDraftParser';
import {parseRawTableToDraftRows,convertSingleRowsToMultiDrafts} from '../src/services/liveSheetService';
import {prepareExcelDraftPosDimensions,checkExcelDraftLinePosting}
 from '../src/services/excelDraftPostingSafety';

test('leading 15 remains a piece count in work described as 15 posters 70×100',()=>{
  for(const label of ['15 بوستر 70×100','15 بوستر 70*100','15 بوستر 70x100']){
    const parts=splitWorkDescription(label);
    assert.equal(parts.length,1);
    assert.equal(parts[0].itemName,'بوستر');
    assert.equal(parts[0].count,15);
    assert.equal(parts[0].quantity,15);
    assert.equal(parts[0].length,70);
    assert.equal(parts[0].width,100);
  }
});

test('Excel row carrying product dimensions does not produce a silent 7000-unit sale',()=>{
 const raw=parseRawTableToDraftRows([
   ['التاريخ','العميل','البيان','المبلغ'],
   ['09/12/2026','مهند الغراوي','15 بوستر 70×100',450]
 ]);
 const drafts=convertSingleRowsToMultiDrafts(raw);
 assert.equal(drafts.length,1);
 const item=drafts[0].items[0];
 assert.equal(item.quantity,15);
 assert.equal(item.count,15);
 assert.equal(item.totalAmount,450);
 const safe=prepareExcelDraftPosDimensions(item,{unit:'قطعة'},true);
 assert.equal(safe.quantity,15);
 assert.equal(safe.count,15);
 assert.equal(safe.length,1);
 assert.equal(safe.width,1);
 assert.equal(safe.hasDimensions,false);
 checkExcelDraftLinePosting(item,safe.quantity);
 const cashierQuantity=safe.hasDimensions?Number((safe.length*safe.width*safe.count).toFixed(3)):safe.quantity;
 assert.equal(cashierQuantity,15);
 assert.equal(cashierQuantity*item.unitPrice,450);
});

test('free-text 70×100 cannot silently be interpreted in metres for square-meter catalog items',()=>{
 const item=splitWorkDescription('15 بوستر 70×100')[0];
 assert.throws(()=>prepareExcelDraftPosDimensions(item as any,{unit:'متر مربع'},true),
   /لا يمكن اعتماد بند مساحي/);
 assert.throws(()=>prepareExcelDraftPosDimensions(item as any,{unit:'م²',unitCalculationType:'area'},true),
   /المقاس الوارد/);
});

test('prevent imported price/total mismatches before any draft accounting operation',()=>{
 const item=splitWorkDescription('15 بوستر 70×100')[0];
 assert.throws(()=>checkExcelDraftLinePosting({...item,unitPrice:30,totalAmount:210000},15),
    /إجمالي البند المستورد لا يطابق/);
 assert.throws(()=>checkExcelDraftLinePosting({...item,unitPrice:30,totalAmount:450},7000),
    /كمية الفاتورة النهائية تختلف/);
 assert.throws(()=>prepareExcelDraftPosDimensions({...item,quantity:0},{unit:'قطعة'},true),
    /كمية بند المسودة غير صالحة/);
});

test('the POS draft approval passes safe quantities, unit and explicit non-dimensional mode',()=>{
 const code=readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
 assert.match(code,/prepareExcelDraftPosDimensions\(\s*it,invItem/);
 assert.match(code,/checkExcelDraftLinePosting\(it,postingDimensions.quantity\)/);
 assert.match(code,/\.\.\.postingDimensions/);
 assert.match(code,/if \(!isDim\) \{/);
 assert.doesNotMatch(code,/if \(!isDim && !merged.parsedFromDescription\)/);
});
