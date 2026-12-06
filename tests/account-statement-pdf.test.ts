import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {accountStatementPdfFilename,pdfStatementDate,explainStatementPdfError} from '../src/utils/accountStatementPdf';

test('principal and subsidiary customer appear without a subsidiary label in the suggested PDF filename',()=>{
 const filename=accountStatementPdfFilename({
   primaryName:'أحمد محمد',secondaryName:'محمد أحمد',
   fromDate:'2026-11-01',toDate:'2026-11-17',today:'2026-11-17'
 });
 assert.equal(filename,
   'كشف حساب تفصيلي - أحمد محمد - محمد أحمد - من 01-11-2026 إلى 17-11-2026.pdf');
 assert.equal(filename.includes('فرعي'),false);
});

test('main customer with no subsidiary shows only their name',()=>{
 const filename=accountStatementPdfFilename({
   primaryName:'أحمد محمد',fromDate:'2026-11-01',toDate:'2026-11-17',
   today:'2026-11-17'
 });
 assert.equal(filename,'كشف حساب تفصيلي - أحمد محمد - من 01-11-2026 إلى 17-11-2026.pdf');
});

test('unfiltered statements are named from the beginning of dealings through today',()=>{
 const filename=accountStatementPdfFilename({primaryName:'مكتبة لبنان',today:'2026-11-17'});
 assert.equal(filename,
   'كشف حساب تفصيلي - مكتبة لبنان - من بداية التعامل إلى 17-11-2026.pdf');
});

test('parent / subsidiary and forbidden Windows filename characters are safe',()=>{
 const filename=accountStatementPdfFilename({
   primaryName:'العائلة/أحمد:محمد',
   secondaryName:'الفرع\\الشرقي*',
   fromDate:'2026-11-01',toDate:'2026-11-17',today:'2026-11-17'
 });
 assert.equal(filename,
   'كشف حساب تفصيلي - العائلة أحمد محمد - الفرع الشرقي - من 01-11-2026 إلى 17-11-2026.pdf');
 assert.ok(!/[\\/:*?"<>|]/.test(filename));
});

test('employee accounts can use the same direct PDF button with their own label',()=>{
 const filename=accountStatementPdfFilename({
   primaryName:'علي حسين',kind:'employee',
   fromDate:'2026-11-15',toDate:'2026-11-17',today:'2026-11-17'
 });
 assert.equal(filename,
   'كشف مالي تفصيلي - علي حسين - من 15-11-2026 إلى 17-11-2026.pdf');
});

test('ISO date formatting and same-name redundancy are safe',()=>{
 assert.equal(pdfStatementDate('2026-11-17'),'17-11-2026');
 const name=accountStatementPdfFilename({
   primaryName:'سليم',secondaryName:'سليم',today:'2026-11-17'
 });
 assert.equal(name,
   'كشف حساب تفصيلي - سليم - من بداية التعامل إلى 17-11-2026.pdf');
});

test('Modal Save PDF uses the already-visible live statement physical pages',()=>{
 const component=readFileSync(
   new URL('../src/components/AccountStatementModal.tsx',import.meta.url),'utf8');
 const helper=readFileSync(
   new URL('../src/utils/serverOfficialStatementPdf.ts',import.meta.url),'utf8');
 assert.ok(component.includes('حفظ PDF مباشر'));
 assert.ok(component.includes('accountStatementPdfFilename({'));
 assert.ok(component.includes('await saveReportPdf(root,{filename,paper:'));
 assert.ok(component.includes('const root=previewForOutput();'));
 assert.ok(component.includes('previewRoot.current'));
 assert.ok(component.includes('ReportsPreviewFirstStatement'));
 assert.ok(component.includes('reportKey={reportPreviewKey}'));
 assert.ok(component.includes('await waitForStatementPrintPhotos()'));
 assert.ok(!component.includes('downloadServerOfficialStatementPdf('));
 assert.ok(component.includes('const handlePrint = () => {'));
 assert.ok(component.includes('await printReportSurface('),'Normal A4 printing must remain available');
 assert.ok(!component.includes('downloadAccountStatementPdf('));
 assert.ok(helper.includes('/api/v1/reports/official-pdf'));
 assert.ok(helper.includes("anchor.download=filename"));
 assert.ok(!helper.includes("window.print()"));
});

test('legacy statement export delegates to original print PDF instead of rebuilding pages',()=>{
 const helper=readFileSync(new URL('../src/utils/accountStatementPdf.ts',import.meta.url),'utf8');
 const capture=readFileSync(new URL('../src/utils/captureOfficialPrintSurface.ts',import.meta.url),'utf8');
 const engine=readFileSync(new URL('../src/utils/reportPdfEngine.ts',import.meta.url),'utf8');
 assert.match(helper,/await saveReportPdf\(report,\{filename,paper:'a4',numberPages:true\}\)/);
 assert.match(capture,/await renderReportSurfacePdf\(root\)/);
 assert.doesNotMatch(helper+capture,/html2canvas|new jsPDF|toDataURL/);
 assert.match(engine,/await waitOriginalPrintResources\(scoped.surface\)/);
 assert.match(engine,/images.some\(img=>!img.complete\|\|!img.naturalWidth\)/);
 assert.match(engine,/finally\{scoped\?\.restore\(\);savingPrintDocument=false;\}/);
});
