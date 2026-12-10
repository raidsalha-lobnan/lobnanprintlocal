import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(file:string)=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const paginator=read('src/utils/paginatePartyStatementPrint.ts');
const statement=read('src/components/UnifiedPartyStatementDocument.tsx');
const renderer=read('local-server/report-ssr-entry.tsx');

test('customer and supplier invoice subtable exposes actual item rows for adaptive physical pagination',()=>{
 assert.match(statement,/data-statement-document-type=\{row\.type\}/);
 assert.match(statement,/data-statement-main-title/);
 assert.match(statement,/data-statement-items-detail-row/);
 assert.match(statement,/data-statement-item-subtable/);
 assert.match(statement,/data-statement-item[^-]/);
 assert.match(statement,/data-statement-invoice-financial/);
 assert.match(statement,/data-statement-invoice-photos/);
 assert.match(paginator,/type!=='invoice'&&type!=='purchase'/);
});

test('invoice is kept whole when possible, otherwise needs heading and at least one actual item on the page',()=>{
 assert.match(paginator,/if\(appendMeasured\(p,plainBody\(group\)\)\)/);
 assert.match(paginator,/let low=start\+1/);
 assert.match(paginator,/let high=group\.itemCount-1/);
 assert.match(paginator,/while\(low<=high\)/);
 assert.match(paginator,/if\(largest>start\)/);
 assert.match(paginator,/if\(p\.hasTransaction\|\|pages\.length===1\)/);
 assert.match(paginator,/if\(start===0&&appendMeasured\(p,plainBody\(group\)\)\)/);
 assert.match(paginator,/STATEMENT_PRINT_ONE_ITEM_TOO_TALL/);
 assert.match(paginator,/if\(group\.itemCount===0\)/);
});

test('continuation repeats document reference but not accounting amount, invoice note, or item summary',()=>{
 assert.match(paginator,/row\.removeAttribute\('data-statement-transaction'\)/);
 assert.match(paginator,/row\.removeAttribute\('data-statement-debit'\)/);
 assert.match(paginator,/row\.removeAttribute\('data-statement-credit'\)/);
 assert.match(paginator,/row\.removeAttribute\('data-statement-balance'\)/);
 assert.match(paginator,/data-statement-continuation/);
 assert.match(paginator,/name\.textContent='تابع '\+/);
 assert.match(paginator,/rowIndex!==0&&rowIndex!==group\.detailRowIndex/);
 assert.match(paginator,/row\.querySelector\('\[data-statement-invoice-financial\]'\)\?\.remove\(\)/);
 assert.match(paginator,/row\.querySelector\('\[data-statement-invoice-photos\]'\)\?\.remove\(\)/);
 assert.match(paginator,/STATEMENT_PRINT_DUPLICATE_TRANSACTION/);
 assert.match(paginator,/STATEMENT_PRINT_MISSING_INVOICE_ITEM/);
 assert.match(paginator,/STATEMENT_PRINT_DUPLICATE_LEDGER_AMOUNT/);
});

test('screen preview, client PDF and server official PDF share this paginator without a parallel print policy',()=>{
 const preview=read('src/components/ReportsPreviewFirstStatement.tsx');
 const pdf=read('src/utils/reportPdfEngine.ts');
 assert.match(preview,/await paginatePartyStatementPrint\(clone\)/);
 assert.match(pdf,/await paginatePartyStatementPrint\(printable\)/);
 assert.match(renderer,/export \{paginatePartyStatementPrint\}/);
 const smoke=read('scripts/verify-statement-invoice-part-pagination.mjs');
 assert.match(smoke,/part-at-page-end/);
 assert.match(smoke,/no-first-item-room/);
 assert.match(smoke,/supplier-invoice-part/);
 assert.match(smoke,/long-invoice-42/);
 assert.match(smoke,/STATEMENT_INVOICE_PART_PRINT_VERIFIED/);
});
