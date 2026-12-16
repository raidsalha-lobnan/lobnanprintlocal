import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
 REPORT_PAPER_LABELS,applyReportDirections,reportOrientationChoice,
 resolveReportPrintAppearance,
 resolveReportPaperOrientation,
 reportPaperDimensions,
 reportPaperPageCss,
 reportLetterheadCssVariables,
 REPORT_LETTERHEAD_CSS,
 OFFICIAL_REPORT_STAMP_SIZE_CM
} from '../src/utils/reportPrintAppearance';

const src=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('all reports share central synced official letterhead height and spacing',()=>{
 assert.deepEqual(reportLetterheadCssVariables({reportHeaderHeightMm:48,reportHeaderGapMm:4}),{
  '--report-letterhead-height':'48mm','--report-letterhead-gap':'4mm'
 });
 assert.equal(resolveReportPrintAppearance({}).headerHeightMm,44);
 assert.equal(resolveReportPrintAppearance({reportHeaderHeightMm:100}).headerHeightMm,65);
 assert.equal(resolveReportPrintAppearance({reportHeaderHeightMm:-3}).headerHeightMm,20);
 assert.equal(resolveReportPrintAppearance({reportHeaderGapMm:100}).headerGapMm,12);
 assert.equal(OFFICIAL_REPORT_STAMP_SIZE_CM,4);
 const header=src('src/components/common/PrintHeader.tsx');
 const plainHeader=src('src/utils/reportBusinessHeader.ts');
 assert.match(header,/reportLetterheadCssVariables\(settings\)/);
 assert.match(header,/data-report-letterhead-image="true"/);
 assert.match(plainHeader,/reportLetterheadCssVariables\(settings\)/);
 assert.match(REPORT_LETTERHEAD_CSS,/--report-letterhead-height,44mm/);
});

test('report direction supports a global default and a different value for each separate report',()=>{
 const settings={
  reportPaperOrientation:'portrait' as const,
  reportPaperOrientationOverrides:{
   customer_statement:'portrait' as const,
   inventory_report:'landscape' as const
  }
 };
 assert.equal(resolveReportPaperOrientation(settings,'inventory_report'),'landscape');
 assert.equal(resolveReportPaperOrientation(settings,'customer_statement'),'portrait');
 assert.equal(resolveReportPaperOrientation(settings,'receipt_vouchers'),'portrait');
 assert.deepEqual(reportPaperDimensions('landscape'),{widthMm:297,heightMm:210,usableHeightMm:194});
 assert.deepEqual(reportPaperDimensions('portrait'),{widthMm:210,heightMm:297,usableHeightMm:281});
 assert.match(reportPaperPageCss(settings,'inventory_report'),/@page\{size:A4 landscape;margin:0\}/);
 assert.match(reportPaperPageCss(settings,'customer_statement'),/@page\{size:A4 portrait;margin:0\}/);
 assert.match(reportPaperPageCss(settings,'inventory_report','9mm 7mm'),/margin:9mm 7mm/);
});

test('Reports Center uses one original PDF engine and repaginates after every orientation change',()=>{
 const view=src('src/components/ReportsView.tsx');
 const exact=src('src/components/ReportsExactPdfPreview.tsx');
 const fallback=src('src/components/ReportsPreviewFirstStatement.tsx');
 const engine=src('src/utils/reportPdfEngine.ts');
 assert.match(view,/resolveReportPaperOrientation\(settings,activeReport\)/);
 assert.match(view,/setPrintChoices/);
 assert.doesNotMatch(view,/await updateSettings\(/);
 assert.match(view,/orientation=\{reportOrientation\}/);
 assert.match(view,/settings\.reportHeaderHeightMm,settings\.reportHeaderGapMm,reportOrientation/);
 assert.match(exact,/root\.dataset\.reportOrientation=orientation/);
 assert.match(fallback,/clone\.dataset\.reportOrientation=orientation/);
 assert.match(fallback,/paperHeight=orientation==='landscape'\?210\*96\/25\.4/);
 assert.match(engine,/export async function renderReportSurfacePdf\(root:HTMLElement\)/);
 assert.match(engine,/await renderOriginalReportBytes\(root\)/);
});

test('both page orientations update statement and generic pagination bounds instead of clipping a portrait sheet',()=>{
 for(const path of [
  'src/utils/paginatePartyStatementPrint.ts',
  'src/utils/paginateEmployeeStatementPrint.ts',
  'src/utils/paginateGenericA4Report.ts'
 ]){
  const s=src(path);
  assert.match(s,/const paperHeightMm=root\.dataset\.reportOrientation==='landscape'\?210:297/);
  assert.doesNotMatch(s,/\(297\s*-/);
 }
 const css=src('src/index.css');
 assert.match(css,/@page lobnanStatementPagedA4Landscape/);
 assert.match(css,/@page lobnanGenericReportA4Landscape/);
 assert.match(css,/width:297mm!important/);
 assert.match(css,/height:209\.6mm!important/);
 assert.match(css,/data-report-letterhead-root="true"/);
 assert.match(css,/data-report-letterhead-image="true"/);
});

test('original detailed sales register adapts each actual sheet and pager with common styles',()=>{
 const sale=src('src/utils/printDetailedSalesInvoiceRegister.ts');
 assert.match(sale,/reportPaperPageCss\(options\.settings,reportKey\)/);
 assert.match(sale,/width:var\(--report-paper-width,210mm\)/);
 assert.match(sale,/height:calc\(var\(--report-paper-height,297mm\) - 21mm\)/);
 assert.match(sale,/REPORT_LETTERHEAD_CSS/);
 assert.match(sale,/attachReportPdfAction\(popup,'#pages'\)/);
});

test('standalone customer, receipt and supplier/employee registers use the same PDF and header policy',()=>{
 const customers=src('src/utils/customerPeriodReport.ts');
 const vouchers=src('src/utils/printReceiptRegister.ts');
 const directory=src('src/utils/otherPartyPeriodReports.ts');
 const fn=src('src/utils/openReportPrintWindow.ts');
 assert.match(customers,/reportPaperPageCss\(settings\|\|\{\},'customer_period_register'/);
 assert.match(vouchers,/reportPaperPageCss\(options\.settings,'receipt_register'/);
 assert.match(directory,/reportPaperPageCss\(sheetSettings,reportKind,'9mm'\)/);
 for(const s of [customers,vouchers,directory]){
  assert.match(s,/REPORT_LETTERHEAD_CSS/);
  assert.match(s,/renderBusinessReportHeader/);
  assert.doesNotMatch(s,/@page\{size:A4 (portrait|landscape)/);
 }
 assert.match(fn,/saveReportPdf\(root,/);
 assert.match(src('src/components/SuppliersCompactDirectory.tsx'),/settings\);/);
 assert.match(src('src/components/EmployeesCompactDirectory.tsx'),/settings\);/);
});

test('print settings save through verified local command path and are allowed in field patches',()=>{
 const view=src('src/components/SettingsView.tsx');
 const types=src('src/types/index.ts');
 const patch=src('local-server/settings-field-patch.mjs');
 for(const key of ['reportHeaderHeightMm','reportHeaderGapMm','reportPaperOrientation']){
  assert.ok(view.includes(key),key+' missing from settings editor');
  assert.ok(types.includes(key),key+' missing from BusinessSettings');
  assert.ok(patch.includes("'"+key+"'"),key+' missing from server patch allowlist');
 }
 assert.match(view,/const accepted = await updateSettings\(/);
 assert.match(patch,/'reportPaperOrientationOverrides'/);
});

test('each report can inherit again without losing another synced direction',()=>{
 const settings={reportPaperOrientationOverrides:{receipt_register:'portrait' as const,other:'landscape' as const}};
 const changes=applyReportDirections(settings,{receipt_register:'default',sales_invoice_register:'landscape'});
 assert.deepEqual(changes,{other:'landscape',sales_invoice_register:'landscape'});
 assert.equal(reportOrientationChoice(settings,'receipt_register'),'portrait');
 for(const reportPaperOrientation of ['portrait','landscape'] as const){
  const next={reportPaperOrientation,reportPaperOrientationOverrides:changes};
  assert.equal(reportOrientationChoice(next,'receipt_register'),'default');
  assert.equal(resolveReportPaperOrientation(next,'receipt_register'),reportPaperOrientation);
  assert.equal(resolveReportPaperOrientation(next,'sales_invoice_register'),'landscape');
 }
 const view=src('src/components/ReportsView.tsx').split('export type ReportType =')[1].split(';')[0];
 for(const [,id] of view.matchAll(/'([a-z_]+)'/g))assert.ok(Object.hasOwn(REPORT_PAPER_LABELS,id),id);
});

import {readMargins,flowMargins,marginVars,defaultMargins} from '../src/utils/printMargins';
import {pdfDownloadName} from '../src/utils/reportPdfEngine';

test('separate first and continuation margins are validated and scoped to one family',()=>{
 const margins={registers:{
  first:{top:12,right:15,bottom:7,left:5},next:{top:23,right:12,bottom:8,left:18}
 }};
 assert.equal(flowMargins(margins,'registers'),'@page {margin:23mm 12mm 8mm 18mm}@page :first{margin:12mm 15mm 7mm 5mm}');
 assert.equal(flowMargins(margins,'invoices'),'');
 assert.deepEqual(marginVars(margins,'reports'),{});
 assert.deepEqual(readMargins(undefined,'reports','next'),defaultMargins.reports.next);
 assert.deepEqual(readMargins({invoices:{...margins.registers,first:{top:-5,right:99,bottom:NaN,left:1.29}}},'invoices','first'),
  {top:0,right:30,bottom:10,left:1.3});
 const css=reportPaperPageCss({printMargins:margins},'sales_invoice_register');
 assert.match(css,/--paper-first:12mm 15mm 7mm 5mm/);
 assert.doesNotMatch(css,/@page :first/);
 assert.match(reportPaperPageCss({printMargins:margins},'receipt_register'),/@page :first/);
});

test('print direction changes are local and the common downloader preserves one PDF suffix',()=>{
 assert.equal(pdfDownloadName('كشف/عميل.pdf.PDF'),'كشف-عميل.pdf');
 assert.equal(pdfDownloadName('   '),'مستند.pdf');
 assert.match(src('src/components/ReportA4PreviewButton.tsx'),/await downloadOriginalPdf/);
 const popup=src('src/utils/openReportPrintWindow.ts');
 assert.match(popup,/report-direction/);
 assert.doesNotMatch(popup,/popup\.print\(|updateSettings/);
 assert.match(src('src/components/AccountStatementModal.tsx'),/orientation=\{orientation\}/);
 assert.match(src('src/components/ReportsView.tsx'),/OperationalReportDocument layout=\{reportLayout\}/);
 assert.match(src('local-server/settings-field-patch.mjs'),/'printMargins'/);
});
