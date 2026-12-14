import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  gridMatrixFromCells, prepareClipboardGridRows, prepareSelectedClipboardGridRow, suggestGridFieldMapping
} from '../src/services/excelGridImport';
import {mergeOneDriveDraftRows,recordCreatedOneDriveInvoice,cleanOneDriveRegistry} from '../src/services/oneDriveDraftImport';

const excelSample=[
  ['الرسالة','09/12/2026','السنوي','قص ستارة طول 26 وعرض 2','','','1524','أم مجد'],
  ['الرسالة','09/12/2026','السنوي','طباعة بنر قياس 4 في 6','','','1524','أم مجد']
];

test('data-only clipboard paste keeps both first and second rows, date, source and customer',()=>{
  const guessed=suggestGridFieldMapping(excelSample);
  assert.equal(guessed.firstRowHasHeaders,false);
  assert.equal(guessed.roles[1],'date');
  assert.equal(guessed.roles[3],'item');
  assert.equal(guessed.roles[7],'customer');
  assert.equal(guessed.roles[6],undefined,'repeated 1524 must not be guessed as a financial total');
  const rows=prepareClipboardGridRows(excelSample,guessed.roles,false);
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map(x=>x.rawRowIndex),[0,1]);
  assert.equal(rows[0].customerName,'أم مجد');
  assert.equal(rows[0].date,'2026-12-09');
  assert.match(rows[0].sourceDescription||'',/قص ستارة/);
  assert.equal(rows[1].rawCells?.[6],'1524');
  assert.equal(rows[0].isApproved,false);
});

test('header row is recognized and excluded, with explicit money mapped only from the amount header',()=>{
  const matrix=[
    ['تاريخ','اسم العميل','البيان','مبلغ'],
    ['09/12/2026','أم مجد','طباعة بنر','125'],
    ['10/12/2026','أم ليلى','تصميم بطاقة','45']
  ];
  const guessed=suggestGridFieldMapping(matrix);
  assert.equal(guessed.firstRowHasHeaders,true);
  assert.equal(guessed.roles[1],'customer');
  assert.equal(guessed.roles[3],'totalAmount');
  const rows=prepareClipboardGridRows(matrix,guessed.roles,true);
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map(row=>row.rawRowIndex),[1,2]);
  assert.equal(rows[0].totalAmount,125);
  assert.equal(rows[1].customerName,'أم ليلى');
});

test('grid blanks and leading columns do not shift addresses, no invented customer',()=>{
  const matrix=gridMatrixFromCells({
    '0:1':'تاريخ','0:3':'البيان','0:5':'اسم العميل',
    '1:1':'09/12/2026','1:3':'عمل مخصص','1:5':'أم مجد'
  });
  assert.equal(matrix[0][0],'');
  const guessed=suggestGridFieldMapping(matrix);
  assert.equal(guessed.roles[5],'customer');
  const rows=prepareClipboardGridRows(matrix,guessed.roles,true);
  assert.equal(rows.length,1);
  assert.equal(rows[0].customerName,'أم مجد');
  assert.equal(rows[0].rawCells?.[0],'');
});

test('cannot commit unassigned or incomplete columns and cannot silently drop a data row',()=>{
  assert.throws(()=>prepareClipboardGridRows(excelSample,{1:'date'},false),/عمود العميل/);
  assert.throws(()=>prepareClipboardGridRows(
    [excelSample[0],['','09/12/2026','','عمل آخر']],{7:'customer',3:'item'},false
  ),/أسطر الورقة/);
  assert.throws(()=>prepareClipboardGridRows(excelSample,{7:'customer',3:'customer'},false),/أكثر من عمود/);
});

test('repeating the same named clipboard sheet does not create second drafts or override approval',()=>{
  const roles={1:'date' as const,3:'item' as const,7:'customer' as const};
  const rows=prepareClipboardGridRows(excelSample,roles,false);
  const importAgain=(items:typeof rows,previous:any[],ledger:any)=>
    mergeOneDriveDraftRows({
      fileId:'clipboard-grid:ورقة Excel 1',fileEtag:'manual',rows:items,
      previous,ledger,parties:[],inventory:[],treasuries:[],now:1000
    });
  const first=importAgain(rows,[],cleanOneDriveRegistry(null));
  assert.equal(first.added,2);
  assert.ok(first.drafts.every(d=>d.selected===false&&d.isApproved===false));
  const again=importAgain(rows,first.drafts,first.ledger);
  assert.equal(again.added,0);
  assert.equal(again.unchanged,2);
  const adjusted=prepareClipboardGridRows([excelSample[0],[...excelSample[1].slice(0,3),'وصف آخر',...excelSample[1].slice(4)]],roles,false);
  const changed=importAgain(adjusted,again.drafts,again.ledger);
  assert.equal(changed.added,0);
  assert.equal(changed.changedForReview,1);
  const marked=recordCreatedOneDriveInvoice(first.ledger,first.drafts[0],'INV-001');
  const approved=importAgain(rows,first.drafts.slice(1),marked);
  assert.equal(approved.skippedApproved,1);
  assert.equal(approved.added,0);
});

test('Excel grid UI exposes RTL/LTR and a visible non-scrolling conversion footer',()=>{
  const source=readFileSync(new URL('../src/components/ExcelClipboardGrid.tsx',import.meta.url),'utf8');
  assert.match(source,/setDirection\(prev=>prev==='rtl'\?'ltr':'rtl'\)/);
  assert.match(source,/dir=\{direction\}/);
  assert.match(source,/flex-1 overflow-auto/);
  assert.match(source,/height:'min\(66dvh, 570px\)'/);
  assert.match(source,/onImport\(rows,source\.trim\(\)\+'\|clipboard-batch:'\+pasteBatchId,mode\)/);
  assert.match(source,/role="status"/);
  assert.doesNotMatch(source,/max-h-\[60vh\]/);
});


test('selected first data row is importable without a header row',()=>{
  const roles={1:'date' as const,3:'item' as const,7:'customer' as const};
  const rows=prepareSelectedClipboardGridRow(excelSample,roles,false,0);
  assert.equal(rows.length,1);
  assert.equal(rows[0].rawRowIndex,0);
  assert.equal(rows[0].customerName,'أم مجد');
  assert.match(rows[0].sourceDescription||'',/قص ستارة/);
});

test('selected later clipboard row retains its original physical row number',()=>{
  const roles={1:'date' as const,3:'item' as const,7:'customer' as const};
  const rows=prepareSelectedClipboardGridRow(excelSample,roles,false,1);
  assert.equal(rows.length,1);
  assert.equal(rows[0].rawRowIndex,1);
  assert.match(rows[0].sourceDescription||'',/طباعة بنر/);
});

test('header and blank selections are never imported as draft invoices',()=>{
  const matrix=[
    ['تاريخ','اسم العميل','البيان'],
    ['09/12/2026','أم مجد','طباعة بنر'],
    []
  ];
  const roles={0:'date' as const,1:'customer' as const,2:'item' as const};
  assert.throws(()=>prepareSelectedClipboardGridRow(matrix,roles,true,0),/عناوين/);
  const row=prepareSelectedClipboardGridRow(matrix,roles,true,1);
  assert.equal(row[0].rawRowIndex,1);
  assert.throws(()=>prepareSelectedClipboardGridRow(matrix,roles,true,2),/فارغ/);
});

test('the whole pasted table is converted and the first row is controlled only by the checkbox',()=>{
  const source=readFileSync(new URL('../src/components/ExcelClipboardGrid.tsx',import.meta.url),'utf8');
  assert.match(source,/prepareClipboardGridRows\(gridMatrixFromCells\(cells\),columnRoles,firstRowHasHeaders\)/);
  assert.match(source,/checked=\{firstRowHasHeaders\}/);
  assert.match(source,/onChange=\{e=>setFirstRowHasHeaders\(e.target.checked\)\}/);
  assert.match(source,/const \[pasteBatchId,setPasteBatchId\]/);
  assert.match(source,/if\(changed\)setPasteBatchId\(crypto.randomUUID\(\)\)/);
  assert.doesNotMatch(source,/prepareSelectedClipboardGridRow/);
  assert.doesNotMatch(source,/تحويل السطر \{selection.r\+1\} إلى مسودة/);
  assert.doesNotMatch(source,/convert\(true,true\)/);
  assert.match(source,/onClick=\{\(\)=>void convert\('cashier'\)\}/);
  assert.match(source,/onClick=\{\(\)=>void convert\('separate'\)\}/);
  assert.equal((source.match(/تحويل إلى مسودات الكاشير المتتابعة/g)||[]).length,1);
  assert.equal((source.match(/تحويل إلى مراجعة مستقلة خارج الكاشير/g)||[]).length,1);
});
