import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {drawTaxCurrencyChecks,formatTaxSummary,taxWholeAmount,taxFractionAmount,taxAmountWords,taxPrintCurrency} from '../src/utils/taxPrintCurrency';
test('foreign symbols appear only when requested and never for shekel or legacy data',()=>{
 for(const currency of ['ILS',undefined,'bad']){
  assert.equal(taxWholeAmount(50025,currency,true),'500');
  assert.equal(formatTaxSummary(50025,currency),'500.25');
 }
 assert.equal(taxWholeAmount(50025,'USD',true),'$ 500');
 assert.equal(taxWholeAmount(50025,'JOD',true),'د.أ 500');
 assert.equal(taxWholeAmount(50025,'USD',false),'500');
 assert.equal(formatTaxSummary(50025,'USD'),'500.25 $');
 assert.equal(taxPrintCurrency('toString'),undefined);
 assert.equal(taxFractionAmount(50025,'USD'),'25');
 assert.equal(taxFractionAmount(50025,'ILS'),'25');
 assert.equal(taxFractionAmount(50025,undefined),'25');
 assert.equal(taxFractionAmount(50025,'JOD'),'250');
 assert.match(taxAmountWords(50025,'USD'),/دولار.*سنت/);
 assert.match(taxAmountWords(150,'JOD'),/دينار.*خمسمائة فلس/);
 assert.equal(taxAmountWords(50,'JOD'),'فقط خمسمائة فلس لا غير.');
});
test('only the selected currency row receives two small check strokes in safe template spaces',()=>{
 for(const [currency,y] of [['ILS',471],['USD',486],['JOD',502]] as const){
  const points:number[][]=[]; let strokes=0,saves=0,restores=0;
  const ctx={save:()=>saves++,restore:()=>restores++,strokeStyle:'',lineWidth:0,lineCap:'butt' as CanvasLineCap,lineJoin:'miter' as CanvasLineJoin,beginPath:()=>{},moveTo:(...p:number[])=>points.push(p),lineTo:(...p:number[])=>points.push(p),stroke:()=>strokes++};
  drawTaxCurrencyChecks(ctx,currency);
  assert.equal(strokes,2);assert.equal(saves,1);assert.equal(restores,1);
  assert.deepEqual(points,[[190,y],[194,y+4],[201,y-5],[367,y],[371,y+4],[378,y-5]]);
  drawTaxCurrencyChecks(ctx,undefined);
  assert.equal(strokes,2);
 }
});
test('shared canvas uses currency checks and symbols in subtotal and grand total only',()=>{
 const s=readFileSync(new URL('../src/components/TaxInvoicePrintView.tsx',import.meta.url),'utf8');
 assert.match(s,/drawTaxCurrencyChecks\(ctx,data.currency\)/);
 assert.equal((s.match(/split\([^\n]+,true\);/g)||[]).length,2);
 assert.match(s,/split\(total,[^\n]+,'total',true\)/);
 assert.match(s,/split\(grand,[^\n]+,'grand',true\)/);
 assert.match(s,/split\(tax,[^\n]+,'vat'\)/);
 assert.match(s,/setCurrency\(taxPrintCurrency\(d.currency\)\)/);
 assert.match(s,/setCurrency\('ILS'\)/);
});
test('local archive retains currency and original monetary values through save and reopen',async()=>{
 await import('fake-indexeddb/auto');
 const {saveTaxPrintRecord,readTaxPrintRecord,listTaxPrintRecords}=await import('../src/services/taxPrintArchive');
 const r={id:crypto.randomUUID(),serial:'000551',createdAt:'2026-12-27',updatedAt:'2026-12-27',data:{serial:'000551',date:'2026-12-27',customer:'عميل',lines:[{item:'طباعة',qty:'1',price:'500.25'}],vat:'0',currency:'USD',style:'playpen',applyStamp:false},stampData:'',totalCents:50025,renderedPng:new Blob(),templateVersion:'tax-v1'} as const;
 const record={...r,data:{...r.data,lines:[...r.data.lines]}} as Parameters<typeof saveTaxPrintRecord>[0];
 assert.equal(await saveTaxPrintRecord(record),'000552');
 assert.deepEqual((await readTaxPrintRecord(record.id))?.data,record.data);
 const row=(await listTaxPrintRecords()).find(row=>row.id===record.id);
 assert.equal(row?.currency,'USD');assert.equal(row?.totalCents,50025);
});
