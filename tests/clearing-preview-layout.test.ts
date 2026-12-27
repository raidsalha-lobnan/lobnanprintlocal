import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CLEARING_PRINT_CSS,CLEARING_PREVIEW_CSS} from '../src/utils/clearingPrintDocument';
import {clearingPreviewGeometry} from '../src/utils/clearingPreviewFit';
test('clearing preview opts out of global modal sizing and measures paper inside a scroll viewport',()=>{
 const s=readFileSync(new URL('../src/components/DebtClearingView.tsx',import.meta.url),'utf8');
 assert.match(s,/role="dialog"[^>]*data-no-modal-expand/);
 assert.match(s,/ref=\{viewportRef\} className="clearing-preview-viewport"/);
 assert.match(s,/ref=\{paperRef\} id="clearing-print-document"/);
 assert.match(s,/ref=\{previewSlotRef\} className="clearing-preview-slot"/);
 assert.match(s,/attachClearingPreviewFit\(viewport,slot,paper,fitPreview,register\)/);
 const fit=readFileSync(new URL('../src/utils/clearingPreviewFit.ts',import.meta.url),'utf8');
 assert.match(fit,/ResizeObserver/);
 assert.match(fit,/paper.offsetWidth,paper.offsetHeight/);
 assert.match(fit,/if\(signature===last\)return/);
 assert.match(CLEARING_PREVIEW_CSS,/scrollbar-gutter:stable both-edges/);
 assert.match(CLEARING_PREVIEW_CSS,/transform:scale\(var\(--clearing-preview-scale,1\)\)/);
 assert.doesNotMatch(CLEARING_PREVIEW_CSS,/zoom:var/);
 assert.match(CLEARING_PREVIEW_CSS,/@media print[\s\S]*transform:none!important/);
 assert.match(CLEARING_PREVIEW_CSS,/overflow:auto/);
 assert.match(CLEARING_PREVIEW_CSS,/@media print[\s\S]*zoom:1!important/);
 assert.match(CLEARING_PREVIEW_CSS,/@page clearingA4\{size:A4 portrait/);
});
test('stamp remains inside the reserved signature section',()=>{
 const reserve=CLEARING_PRINT_CSS.match(/\.clr-sign\{[^}]*min-height:(\d+)mm/);
 const offset=CLEARING_PRINT_CSS.match(/\.clr-sign \.clr-stamp\{position:absolute;top:(\d+)mm/);
 const stampHeight=CLEARING_PRINT_CSS.match(/\.clr-sign \.clr-stamp\{[^}]*height:(\d+)cm/);
 assert.ok(reserve&&offset&&stampHeight,'signature region, stamp position and size must exist');
 assert.ok(Number(reserve[1])>=43,'signature region must reserve sufficient paper height');
 assert.ok(Number(offset[1])+Number(stampHeight[1])*10<=Number(reserve[1]),
  'stamp must fit fully inside the reserved signature region');
 assert.doesNotMatch(CLEARING_PRINT_CSS,/\.clr-sign div\{/);
});

test('screen fitting is deterministic and leaves enough room to avoid scrollbar feedback',()=>{
 const initial=clearingPreviewGeometry(794,930,718,1120,true,false)!;
 assert.ok(initial.scale<1);
 assert.ok(initial.width<=794-24);
 assert.ok(initial.height<=930-24);
 for(let i=0;i<20;i++)assert.deepEqual(clearingPreviewGeometry(794,930,718,1120,true,false),initial);
 const lateLoad=clearingPreviewGeometry(794,930,718,1180,true,false)!;
 assert.ok(lateLoad.scale<initial.scale);
 assert.ok(lateLoad.height<=930-24);
 const natural=clearingPreviewGeometry(794,930,718,1120,false,false)!;
 assert.deepEqual(natural,{scale:1,width:719,height:1121});
 const mobile=clearingPreviewGeometry(380,450,718,1120,true,false)!;
 assert.ok(mobile.width<=380-24&&mobile.height>450);
 const register=clearingPreviewGeometry(794,350,718,3000,true,true)!;
 assert.equal(register.scale,1);
 assert.ok(register.height>350);
 assert.equal(clearingPreviewGeometry(0,930,718,1120,true,false),null);
});
