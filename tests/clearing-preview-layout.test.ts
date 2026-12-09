import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CLEARING_PRINT_CSS,CLEARING_PREVIEW_CSS} from '../src/utils/clearingPrintDocument';
test('clearing preview opts out of global modal sizing and measures paper inside a scroll viewport',()=>{
 const s=readFileSync(new URL('../src/components/DebtClearingView.tsx',import.meta.url),'utf8');
 assert.match(s,/role="dialog"[^>]*data-no-modal-expand/);
 assert.match(s,/ref=\{viewportRef\} className="clearing-preview-viewport"/);
 assert.match(s,/ref=\{paperRef\} id="clearing-print-document"/);
 assert.match(s,/Math.min\(1,widthFit,heightFit\)/);
 assert.match(s,/ResizeObserver/);
 assert.match(CLEARING_PREVIEW_CSS,/overflow:auto/);
 assert.match(CLEARING_PREVIEW_CSS,/@media print[\s\S]*zoom:1!important/);
 assert.match(CLEARING_PREVIEW_CSS,/@page clearingA4\{size:A4 portrait/);
});
test('stamp remains inside the reserved signature section',()=>{
 const reserve=CLEARING_PRINT_CSS.match(/\\.clr-sign\\{[^}]*min-height:(\\d+)mm/);
 const offset=CLEARING_PRINT_CSS.match(/\\.clr-sign \\.clr-stamp\\{position:absolute;top:(\\d+)mm/);
 const stampHeight=CLEARING_PRINT_CSS.match(/\\.clr-sign \\.clr-stamp\\{[^}]*height:(\\d+)cm/);
 assert.ok(reserve&&offset&&stampHeight,'signature region, stamp position and size must exist');
 assert.ok(Number(reserve[1])>=43,'signature region must reserve sufficient paper height');
 assert.ok(Number(offset[1])+Number(stampHeight[1])*10<=Number(reserve[1]),
  'stamp must fit fully inside the reserved signature region');
 assert.doesNotMatch(CLEARING_PRINT_CSS,/\.clr-sign div\{/);
});
