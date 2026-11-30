import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('shared table background is a solid fill in print and the original gradient is screen-only',()=>{
 const css=read('src/index.css');
 const start=css.indexOf('table thead th {');
 const end=css.indexOf('table tbody td {',start);
 const rule=css.slice(start,end);
 assert.match(rule,/table thead th \{[\s\S]*?background: #DCE8F2 !important;/);
 const screen=rule.indexOf('@media screen');
 assert.ok(screen>0);
 assert.doesNotMatch(rule.slice(0,screen),/linear-gradient/);
 assert.match(rule.slice(screen),/:where\(html:not\(\[data-lobnan-flat-print\]\)\) table thead th \{[\s\S]*?linear-gradient/);
});
test('raster report capture opts out of table gradients only in its detached clone',()=>{
 const capture=read('src/utils/captureOfficialPrintSurface.ts');
 assert.match(capture,/onclone:clonedDocument=>\{clonedDocument.documentElement.setAttribute\('data-lobnan-flat-print','true'\);\}/);
 assert.match(capture,/canvas.toDataURL\('image\/jpeg',\.94\)/);
});

test('checked-in server report stylesheet uses the same lightweight solid table fill',()=>{
 const css=read('local-server/report-styles.css');
 assert.match(css,/table thead th\{[^}]*background:#dce8f2!important/);
 assert.doesNotMatch(css,/linear-gradient\(#edf3f9,#cbdceb\)/);
});
