import test from 'node:test';
import assert from 'node:assert/strict';
import {builtStylesheetHrefs,reportBuildStylesheetHrefs} from '../report-css-hrefs.mjs';

test('Vite stylesheet links are recognized regardless of rel/href order',()=>{
 const html=`<head>
  <link href="/fonts/tax-invoice/accounting-fonts.css" rel="stylesheet">
  <link rel="stylesheet" crossorigin href="/assets/main-BvmNrOHi.css">
  <link crossorigin href='/assets/main-C3E1xC6c.css' rel='stylesheet'>
  <link rel="modulepreload" href="/assets/main-Cmm8OM91.js">
 </head>`;
 assert.deepEqual(builtStylesheetHrefs(html),[
  '/fonts/tax-invoice/accounting-fonts.css',
  '/assets/main-BvmNrOHi.css',
  '/assets/main-C3E1xC6c.css'
 ]);
});

test('report build ignores other link relations or misleading data attributes',()=>{
 const html=`<link data-rel="stylesheet" href="/assets/not-a-sheet.css">
  <link rel="icon" href="/favicon.svg">
  <link rel="preload" as="style" href="/assets/warm-up.css">
  <link rel="stylesheet" data-href="/assets/not-a-sheet.css" href="/assets/real.css">`;
 assert.deepEqual(builtStylesheetHrefs(html),['/assets/real.css']);
});

test('build rejects an entry page containing no CSS links',()=>{
 assert.deepEqual(builtStylesheetHrefs('<div>no Vite stylesheet</div>'),[]);
});

test('dynamically imported main CSS is included even without a corresponding HTML link',()=>{
 const html='<link href="/fonts/accounting-fonts.css" rel="stylesheet">';
 const hrefs=reportBuildStylesheetHrefs(html,[
  'main-C3E1xC6c.css','main-BvmNrOHi.css','main-BvmNrOHi.css',
  'modulepreload-polyfill.js','../escape.css','main.css.map'
 ]);
 assert.deepEqual(hrefs,[
  '/fonts/accounting-fonts.css','/assets/main-C3E1xC6c.css','/assets/main-BvmNrOHi.css'
 ]);
});
