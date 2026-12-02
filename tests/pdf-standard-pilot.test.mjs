import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {statementPdfFilename,documentPdfFilename,periodReportPdfFilename} from '../local-server/pdf-filename-policy.mjs';
const {savePdfToDownloads}=createRequire(import.meta.url)('../electron/pdf-download.cjs');
test('naming modes match across client and server; summary takes precedence over image flag',()=>{
 const base={primaryName:'4TDK',fromDate:'2026-11-01',toDate:'2026-11-30'};
 assert.equal(statementPdfFilename({...base,showImages:true,showItemDetails:true}),'كشف حساب تفصيلي مصور - 4TDK - من 01-11-2026 إلى 30-11-2026.pdf');
 assert.equal(statementPdfFilename({...base,showImages:false,showItemDetails:true}),'كشف حساب تفصيلي - 4TDK - من 01-11-2026 إلى 30-11-2026.pdf');
 assert.equal(statementPdfFilename({...base,showImages:true,showItemDetails:false}),'كشف حساب إجمالي - 4TDK - من 01-11-2026 إلى 30-11-2026.pdf');
 assert.match(documentPdfFilename('فاتورة مبيعات','INV-1','4TDK','2026-11-01'),/INV-1 - 4TDK - 01-11-2026.pdf$/);
 assert.match(periodReportPdfFilename('sales_report',base),/^تقرير المبيعات/);
});
test('native download saves without overwriting or escaping Downloads',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pdf-save-test-'));
 try{
  const a=Buffer.concat([Buffer.from('%PDF-'),Buffer.alloc(100)]),b=Buffer.concat([Buffer.from('%PDF-'),Buffer.alloc(101)]);
  const paths=await Promise.all([savePdfToDownloads(dir,'../statement.pdf',a),savePdfToDownloads(dir,'../statement.pdf',b)]);
  assert.notEqual(paths[0],paths[1]);assert.equal(path.dirname(paths[0]),dir);assert.equal(path.dirname(paths[1]),dir);
  assert.deepEqual(await fs.readFile(paths[0]),a);assert.deepEqual(await fs.readFile(paths[1]),b);
  await assert.rejects(savePdfToDownloads(dir,'bad.pdf',Buffer.alloc(200)),/PRINT_PDF_INVALID/);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
