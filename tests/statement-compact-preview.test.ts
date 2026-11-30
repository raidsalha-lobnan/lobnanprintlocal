import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('direct statements use their own A4 pager and the original statement DOM',()=>{
 const modal=read('src/components/AccountStatementModal.tsx');
 const viewer=read('src/components/ReportsLivePreview.tsx');
 assert.match(modal,/id="statement-pager-toolbar"/);
 assert.match(modal,/<ReportsLivePreview toolbarId="statement-pager-toolbar"/);
 assert.equal((modal.match(/<UnifiedPartyStatementDocument\s/g)||[]).length,1);
 assert.equal((modal.match(/<UnifiedEmployeeStatementDocument\s/g)||[]).length,1);
 assert.match(viewer,/document\.getElementById\(toolbarId\)/);
 assert.match(viewer,/goTo\(page\+1\)/);
 assert.match(viewer,/setZoom\(1\)/);
 assert.doesNotMatch(modal,/Continuous Running Balance/);
});
test('modal chrome stays fixed; only paper preview scrolls; printing restores continuous report',()=>{
 const css=read('src/index.css');
 assert.match(css,/\.statement-fit-overlay\{[^}]*overflow:hidden!important/);
 assert.match(css,/\.statement-fit-dialog\{[^}]*overflow:hidden/);
 assert.match(css,/\.statement-preview-viewport\{flex:1;min-height:0;min-width:0;overflow:hidden/);
 assert.match(css,/\.statement-fit-overlay\{page:lobnanReportA4\}/);
 assert.match(css,/\.statement-fit-header,\.statement-fit-filters,\.statement-pager-toolbar\{display:none!important\}/);
 assert.match(css,/\.reports-live-paper-frame, \.reports-live-a4-viewport, \.reports-live-a4-flow\s*\{[\s\S]*?columns:auto !important/);
});
