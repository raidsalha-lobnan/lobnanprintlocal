import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {accountStatementPdfFilename} from '../src/utils/accountStatementPdf';

const reports=readFileSync(new URL('../src/components/ReportsView.tsx',import.meta.url),'utf8');

test('Reports Center itself has a visible PDF button next to the report print button',()=>{
  const headerStart=reports.indexOf('مركز التقارير المحاسبية والتفصيلية');
  const button=reports.indexOf("<span>{serverPdfDownloading?'جاري إنشاء PDF...':'حفظ PDF مباشر'}</span>",headerStart);
  const print=reports.indexOf('<span>طباعة التقرير</span>',headerStart);
  assert.ok(headerStart>=0,'Must target the actual Reports Center');
  assert.ok(button>headerStart&&print>button,'Save PDF must be visible before Print button');
  assert.ok(reports.includes("activeReport==='customer_statement'"));
  assert.ok(reports.includes("activeReport==='supplier_statement'"));
  assert.ok(reports.includes("activeReport==='employee_statement'"));
});

test('all Reports Center families preview live physical HTML before generating PDF',()=>{
  const preview=readFileSync(new URL('../src/components/ReportsPreviewFirstStatement.tsx',import.meta.url),'utf8');
  assert.ok(reports.includes('const useHtmlPagePreview=fallbackPdfPreviewKey!==reportPreviewKey;'));
  assert.ok(reports.includes('REPORT_GENERIC_'));
  assert.ok(reports.includes('<PreviewRenderer reportKey={reportPreviewKey}'));
  assert.ok(reports.includes('await downloadOriginalPdf(await requestPdfFromCurrentPreview(),filename);'));
  assert.ok(reports.includes('requestPdfFromCurrentPreview().then(openReportPdfForPrint)'));
  assert.ok(reports.includes('await renderReportSurfacePdf(snapshot.source)'));
  assert.ok(reports.includes('if(snapshot.source instanceof Uint8Array)return snapshot.source'));
  assert.ok(preview.includes('await paginatePartyStatementPrint(clone)'));
  assert.ok(preview.includes('await paginateGenericA4Report(clone)'));
  assert.ok(preview.includes('callbacksRef.current.onReady(reportKey,clone)'));
  assert.ok(preview.includes('data-preview-kind="html-a4"'));
  assert.ok(!preview.includes('renderReportSurfacePdf('),'opening preview must not generate PDF');
  assert.ok(!preview.includes('pdfjs-dist'),'HTML preview never imports PDF.js');
  assert.ok(!preview.includes('<canvas'),'preview uses actual HTML pages');
  assert.ok(!reports.includes('downloadServerOfficialStatementPdf('));
  assert.ok(!reports.includes('downloadAccountStatementPdf('));
});

test('Customer PDF includes main then selected child customer name without adding فرعي',()=>{
  assert.ok(reports.includes('primaryName:customerStatementData.party.name,'));
  assert.ok(reports.includes('secondaryName:selectedSubCustObj?.name,'));
  assert.equal(accountStatementPdfFilename({
    primaryName:'زبون نقدي',secondaryName:'أحمد محمد',fromDate:'2026-11-01',
    toDate:'2026-11-17',today:'2026-11-17'
  }),'كشف حساب تفصيلي - زبون نقدي - أحمد محمد - من 01-11-2026 إلى 17-11-2026.pdf');
});

test('No secondary name appears when all subcustomers are shown',()=>{
  assert.equal(accountStatementPdfFilename({
    primaryName:'زبون نقدي',today:'2026-11-17'
  }),'كشف حساب تفصيلي - زبون نقدي - من بداية التعامل إلى 17-11-2026.pdf');
});

test('Supplier and employee detailed statements reuse the same PDF export',()=>{
  assert.ok(reports.includes('primaryName:supplierStatementData.party.name,'));
  assert.ok(reports.includes('secondaryName:selectedSubSuppObj?.name,'));
  assert.ok(reports.includes("kind:'employee'"));
});
