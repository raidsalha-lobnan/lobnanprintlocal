import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('official stamp is rendered from its original uploaded image and print disables compositing effects',()=>{
 const stamp=readFileSync(new URL('../src/components/common/OfficialStamp.tsx',import.meta.url),'utf8');
 const css=readFileSync(new URL('../src/index.css',import.meta.url),'utf8');
 assert.match(stamp,/propStampUrl \?\? settings\.stampUrl/);
 assert.match(stamp,/src=\{stampUrl\}/);
 assert.match(stamp,/loading="eager"/);
 const rules=css.slice(css.indexOf('/* 6. Official stamp:'),css.indexOf('/* 7. Professional Print Pagination'));
 assert.match(rules,/\.official-stamp img,[\s\S]*mix-blend-mode: normal !important;/);
 assert.match(rules,/opacity: 1 !important;/);
 assert.match(rules,/filter: none !important;/);
 assert.doesNotMatch(rules,/mix-blend-mode: multiply/);
 assert.match(css,/\.sales-invoice-stamp-image \.official-stamp img\s*\{[\s\S]*?display:block!important; visibility:visible!important; opacity:1!important;/);
 assert.match(css,/\.sales-invoice-stamp > span \{ white-space:nowrap; order:1; \}/);
});
