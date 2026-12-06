import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('direct statements use the live physical A4 page-box preview and retain legacy fallback',()=>{
 const modal=read('src/components/AccountStatementModal.tsx');
 const viewer=read('src/components/ReportsLivePreview.tsx');
 assert.match(modal,/id="statement-pager-toolbar"/);
 assert.match(modal,/<StatementPreviewRenderer toolbarId="statement-pager-toolbar"/);
 assert.match(modal,/LegacyStatementPreview/);
 assert.match(modal,/ReportsPreviewFirstStatement/);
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

test('statements put all controls in a right-hand sidebar and reuse report page navigation',()=>{
 const modal=read('src/components/AccountStatementModal.tsx');
 const viewer=read('src/components/ReportsLivePreview.tsx');
 const css=read('src/index.css');
 const start=modal.indexOf('<aside className="statement-controls-sidebar');
 const end=modal.indexOf('</aside>',start);
 assert.ok(start>=0&&end>start);
 for(const control of ['handleExportCSV','handleSavePdf','handlePrint','setDatePreset','statement-pager-toolbar'])assert.ok(modal.slice(start,end).includes(control));
 assert.match(css,/\.statement-side-layout\{[^}]*flex-direction:row!important;[^}]*direction:rtl/);
 assert.match(viewer,/shell\.addEventListener\('wheel',wheel,\{passive:false\}\)/);
 assert.match(viewer,/shell\.removeEventListener\('wheel',wheel\)/);
 assert.match(viewer,/goTo\(latest\.current\.page\+direction\)/);
 assert.match(viewer,/if\(event\.altKey\)/);
 assert.match(viewer,/type="range" min=\{1\} max=\{count\}/);
 assert.match(viewer,/onChange=\{e=>goTo\(Number\(e\.target\.value\)\)\}/);
 assert.match(viewer,/setWidthMode\(true\)/);
 assert.match(read('src/components/ReportsView.tsx'),/<PreviewRenderer reportKey=/);
});
