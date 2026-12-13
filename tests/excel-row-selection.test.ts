import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {parseExcelRowSelection,selectExcelDraftRows} from '../src/services/excelRowSelection';
import {parseExcelBuffer,parseRawTableToDraftRows} from '../src/services/liveSheetService';
import {mergeOneDriveDraftRows,cleanOneDriveRegistry} from '../src/services/oneDriveDraftImport';

test('Excel row selection supports ranges, Arabic digits, disjoint rows and removes duplicates',()=>{
 const selected=parseExcelRowSelection('١٥٠-٢٠٠،٢٠٠،٢٠٥;210-212');
 assert.equal(selected.count,55);
 assert.equal(selected.first,150);
 assert.equal(selected.last,212);
 assert.equal(selected.numbers.has(202),false);
 assert.equal(selected.numbers.has(200),true);
 assert.equal(parseExcelRowSelection('150-200,205,210-212').key,selected.key);
});
test('no open-ended or accidental import of an entire workbook is allowed',()=>{
 for(const value of ['', 'all', '0-100', '1-10', '100-99',
  '200-', '100,', '2-6000', '1-1048576', '20..40']){
   assert.throws(()=>parseExcelRowSelection(value));
 }
 assert.throws(()=>parseExcelRowSelection('1048577'),/بين/);
 assert.equal(parseExcelRowSelection('1048576').count,1);
});
test('filter selects actual spreadsheet rows including gaps, without importing all sheets',()=>{
 const source=parseRawTableToDraftRows([
  ['الزبون','البيان','المبلغ'],
  ['فوزي','جلد 50*70 عدد 8',100],
  [],
  ['محمود','استيكر 80*50 عدد 2',200],
  ['حسن','طباعة عدد 3',300]
 ]);
 const chosen=selectExcelDraftRows(source,parseExcelRowSelection('2,4'));
 assert.deepEqual(chosen.map(x=>x.rawRowIndex),[1,3]);
 assert.deepEqual(chosen.map(x=>x.customerName),['فوزي','محمود']);
 assert.equal(selectExcelDraftRows(source,parseExcelRowSelection('999-1000')).length,0);
});
test('Excel XLSX decoder preserves original worksheet row numbers when !ref begins at A10',()=>{
 const ws:XLSX.WorkSheet={
  '!ref':'A10:C15',
  A10:{t:'s',v:'الزبون'},B10:{t:'s',v:'البيان'},C10:{t:'s',v:'المبلغ'},
  A11:{t:'s',v:'فوزي'},B11:{t:'s',v:'جلد 50*70 عدد 8'},C11:{t:'n',v:100},
  A15:{t:'s',v:'محمود'},B15:{t:'s',v:'استيكر 80*50 عدد 2'},C15:{t:'n',v:200}
 };
 const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'يومية');
 const bytes=XLSX.write(wb,{type:'array',bookType:'xlsx'}) as Uint8Array;
 const rows=parseExcelBuffer(bytes);
 assert.deepEqual(rows.map(x=>x.rawRowIndex),[10,14]);
 const chosen=selectExcelDraftRows(rows,parseExcelRowSelection('15'));
 assert.equal(chosen.length,1);
 assert.equal(chosen[0].customerName,'محمود');
});
test('separate range imports of the same file never duplicate previously selected rows',()=>{
 const parsed=parseRawTableToDraftRows([
  ['RowID','الزبون','البيان','المبلغ'],
  ['A001','فوزي','جلد 50*70 عدد 8',100],
  ['A002','حسن','استيكر 80*50 عدد 2',200],
  ['A003','محمود','طباعة عدد 3',300]
 ]);
 const defaults={
  fileId:'public-share:test',fileEtag:'same-content',
  parties:[],inventory:[],treasuries:[]
 };
 const first=mergeOneDriveDraftRows({...defaults,
  rows:selectExcelDraftRows(parsed,parseExcelRowSelection('2')),
  previous:[],ledger:cleanOneDriveRegistry(null)
 });
 assert.equal(first.added,1);
 const next=mergeOneDriveDraftRows({...defaults,
  rows:selectExcelDraftRows(parsed,parseExcelRowSelection('2-4')),
  previous:first.drafts,ledger:first.ledger
 });
 assert.equal(next.added,2);
 assert.equal(next.unchanged,1);
 assert.equal(next.drafts.length,3);
 const again=mergeOneDriveDraftRows({...defaults,
  rows:selectExcelDraftRows(parsed,parseExcelRowSelection('3-4')),
  previous:next.drafts,ledger:next.ledger
 });
 assert.equal(again.added,0);
 assert.equal(again.unchanged,2);
});
