import test from 'node:test';
import assert from 'node:assert/strict';
import {parseExcelClipboard} from '../src/utils/excelClipboard';

test('Excel keeps three Arabic description lines in one cell beside the date and customer',()=>{
  const item='هشتاق 70*50 + 200 ملصق\n12 جاليه فسفوري + جلد\nهشتاق 70*50';
  const raw='13/12/2026\tالبرامج النسائية\t"'+item+'"\t200\r\n14/12/2026\tعميل\tلوحة\t10\r\n';
  assert.deepEqual(parseExcelClipboard(raw),[
    ['13/12/2026','البرامج النسائية',item,'200'],['14/12/2026','عميل','لوحة','10']
  ]);
});

test('single Excel cell preserves embedded CRLF, quotes, blank lines and tabs',()=>{
  assert.deepEqual(parseExcelClipboard('"a\r\n\r\n""b""\tc\n"'),[['a\n\n"b"\tc\n']]);
});

test('preserves empty columns and internal rows without adding a final row',()=>{
  assert.deepEqual(parseExcelClipboard('\t x \t\r\n\r\n1\t\t'),[['',' x ',''],[''],['1','','']]);
  assert.deepEqual(parseExcelClipboard('a\tb\r1\t2\r'),[['a','b'],['1','2']]);
});

test('multiline cells in adjacent columns and unpaired literal quotes',()=>{
  assert.deepEqual(parseExcelClipboard('"a\nb"\t"c\nd"\n"open\t3\n4\t5'),[
    ['a\nb','c\nd'],['"open','3'],['4','5']
  ]);
});
