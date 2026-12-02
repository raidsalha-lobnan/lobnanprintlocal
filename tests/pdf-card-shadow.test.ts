import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {renderTrustedPrintHtml} from '../local-server/print-surface-pdf.mjs';
const css=fs.readFileSync(new URL('../src/index.css',import.meta.url),'utf8');
const rule=css.slice(css.indexOf('/* 6. Desktop Window Cards / Panels'),css.indexOf('/* 7. Classic Windows Thin Scrollbars */'));
test('desktop card shadow and radius are screen-only, not print effects',()=>{
 assert.match(rule,/@media screen\s*\{/);
 assert.match(rule,/box-shadow: 0 1px 3px rgba\(0, 0, 0, 0.06\) !important/);
 assert.match(css,/\.report-a4-container\.bg-white\.rounded-xl,[\s\S]*?border-radius: 0 !important;\s*box-shadow: none !important/);
});
const chrome=process.env.LOBNAN_CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
test('real multi-page Chromium output has no page-sized raster masks from card styling',{skip:!fs.existsSync(chrome),timeout:30000},async()=>{
 const guard=css.slice(css.indexOf('/* Do not let rounded desktop card chrome'));
 const html='<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>@page{size:A4;margin:8mm} .report-a4-container{box-shadow:none!important} table{border-collapse:collapse;width:100%} td{border:1px solid #aaa;padding:4px} th{background:#c1d1e3}'+rule+guard+'</style></head><body><div class="report-a4-container bg-white rounded-xl"><table><thead><tr><th>Statement</th></tr></thead><tbody>'+Array.from({length:248},(_,i)=>'<tr><td>Invoice '+i+'</td></tr>').join('')+'</tbody></table></div><script>const s=getComputedStyle(document.querySelector(".report-a4-container"));if(s.boxShadow==="none"&&s.borderTopLeftRadius==="0px")document.documentElement.dataset.printReady="true";</script></body></html>';
 // Reproduce the previous cascade using the same data and paper geometry.
 const legacyRule=rule.replace(/@media screen\s*\{/,'').replace(/\}\s*$/,'');
 const legacyHtml=html.replace(rule+guard,legacyRule).replace('if(s.boxShadow==="none"&&s.borderTopLeftRadius==="0px")','if(s.boxShadow!=="none"&&s.borderTopLeftRadius==="4px")');
 const before=await renderTrustedPrintHtml(legacyHtml,{trustedScripts:true,waitForReady:true});
 assert.match(before.toString('latin1'),/\/Subtype\s*\/Image\b/);
 const pdf=await renderTrustedPrintHtml(html,{trustedScripts:true,waitForReady:true});
 assert.ok(pdf.length<before.length);
 console.log('CARD_SHADOW_AB '+JSON.stringify({before:before.length,after:pdf.length}));
 const raw=pdf.toString('latin1');
 assert.ok((raw.match(/\/Type\s*\/Page\b/g)||[]).length>1);
 assert.doesNotMatch(raw,/\/Subtype\s*\/Image\b/);
 assert.doesNotMatch(raw,/\/SMask\s*<</);
 console.log('NO_CARD_SHADOW_PDF '+JSON.stringify({bytes:pdf.length,pages:(raw.match(/\/Type\s*\/Page\b/g)||[]).length}));
});
