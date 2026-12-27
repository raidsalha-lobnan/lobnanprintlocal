import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {build} from 'vite';
const require=createRequire(import.meta.url);
const dir=fs.mkdtempSync(path.join(process.cwd(),'.print-pdf-smoke-'));
try{
 const sourceCss=fs.readFileSync(new URL('../src/index.css',import.meta.url),'utf8');
 const tableRules=sourceCss.slice(sourceCss.indexOf('table thead th {'),sourceCss.indexOf('table tbody td {',sourceCss.indexOf('table thead th {')));
 if(!tableRules.includes('#DCE8F2')||!tableRules.includes('@media screen'))throw Error('FLAT_PRINT_RULE_MISSING');
 fs.writeFileSync(path.join(dir,'index.html'),'<!doctype html><html dir="rtl" lang="ar"><meta charset="utf-8"><body><main><aside>NOT PART OF REPORT</aside><section id="report"><h1>كشف حساب عربي</h1><p>125.50</p><table><thead><tr><th>الصنف</th><th>السعر</th></tr></thead><tbody><tr><td>ورق</td><td>125.50</td></tr></tbody></table></section></main><script type="module" src="./fixture.ts"></script></body></html>');
 fs.writeFileSync(path.join(dir,'fixture.ts'),[
  "import {mountTaxPdfSheet} from '../src/utils/taxInvoiceTwoUpPdf';",
  "import {scopeOriginalPrint} from '../src/utils/reportPdfEngine';",
  "const report=document.getElementById('report')!;",
  "const headingStyle=document.createElement('style');headingStyle.textContent="+JSON.stringify(tableRules)+";document.head.appendChild(headingStyle);",
  "(window as any).headingBackground=()=>getComputedStyle(report.querySelector('th')!).backgroundImage;",
  "(window as any).flatCapture=()=>{document.documentElement.setAttribute('data-lobnan-flat-print','true');const bg=getComputedStyle(report.querySelector('th')!);const result=[bg.backgroundImage,bg.backgroundColor];document.documentElement.removeAttribute('data-lobnan-flat-print');return result;};",
  "let active:ReturnType<typeof scopeOriginalPrint>|undefined;",
  "(window as any).prepare=(landscape:boolean)=>{",
  " active?.restore();document.getElementById('fixture-css')?.remove();",
  " const style=document.createElement('style');style.id='fixture-css';",
  " style.textContent='@page fixture { size: A4 '+(landscape?'landscape':'portrait')+'; margin: 8mm 6mm; } @media print { #report {page: fixture} }';document.head.appendChild(style);",
  " active=scopeOriginalPrint(report);",
  " return {excluded:document.querySelector('aside')?.getAttribute('data-lobnan-pdf-exclude'),title:report.querySelector('h1')?.textContent};",
  "};",
  "let taxSheet:any;",
  "(window as any).prepareTax=async(format='two-up')=>{const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=1455;const ctx=canvas.getContext('2d')!;ctx.fillStyle='#fff';ctx.fillRect(0,0,1024,1455);ctx.fillStyle='#000';ctx.fillRect(100,100,100,100);ctx.fillRect(130,280,100,10);taxSheet=await mountTaxPdfSheet(canvas.toDataURL('image/png'),format);active=scopeOriginalPrint(taxSheet.root);await Promise.all(Array.from(taxSheet.root.querySelectorAll('img') as NodeListOf<HTMLImageElement>).map(img=>img.decode()));return true;};",
  "(window as any).restoreTax=()=>{active?.restore();taxSheet?.restore();return !document.getElementById('lobnan-tax-pdf-sheet');};",
  "(window as any).restore=()=>{active?.restore();return !document.querySelector('[data-lobnan-pdf-active]')&&!document.querySelector('[data-lobnan-pdf-exclude]');};"
 ].join('\n'));
 await build({configFile:false,root:dir,base:'./',logLevel:'warn',build:{outDir:'out',target:'es2022'}});
 const main=path.join(dir,'run.cjs');
 fs.writeFileSync(main,[
 "const {app,BrowserWindow}=require('electron');",
 "const assert=require('node:assert/strict');",
 "const {nativePdfOptions,assertPdf}=require('../local-server/pdf-render-policy.cjs');",
 "app.whenReady().then(async()=>{",
 " const w=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false}});",
 " try{",
 "  await w.loadFile(require('node:path').join(__dirname,'out','index.html'));",
 "  assert.match(await w.webContents.executeJavaScript('window.headingBackground()'),/linear-gradient/);",
 "  assert.deepEqual(await w.webContents.executeJavaScript('window.flatCapture()'),['none','rgb(220, 232, 242)']);",
 "  for(const landscape of [false,true]){",
 "   const result=await w.webContents.executeJavaScript('window.prepare('+landscape+')');",
 "   assert.equal(result.excluded,'true');assert.equal(result.title,'كشف حساب عربي');",
 "   const pdf=await w.webContents.printToPDF(nativePdfOptions());",
 "   assertPdf(pdf);assert.doesNotMatch(pdf.toString('latin1'),/\\/StructTreeRoot\\b/);",
 "   assert.doesNotMatch(pdf.toString('latin1'),/\\/Subtype\\s*\\/Image\\b/,'text-only table must not contain rasterized heading backgrounds');",
 "   assert.ok(pdf.length<250000,'text-only fixture exceeds PDF size budget');",
 "   const sizes=[...pdf.toString('latin1').matchAll(/\\/MediaBox\\s*\\[\\s*0\\s+0\\s+([\\d.]+)\\s+([\\d.]+)\\s*\\]/g)];",
 "   assert.ok(sizes.length,'PDF page size missing');",
 "   for(const [,width,height] of sizes){assert.ok(Math.abs(Number(width)-(landscape?842:595))<3);assert.ok(Math.abs(Number(height)-(landscape?595:842))<3);}",
 "   assert.equal(await w.webContents.executeJavaScript('window.restore()'),true);",
 "  }",
 "  await w.webContents.executeJavaScript('window.prepareTax()');",
 "  const tax=assertPdf(await w.webContents.printToPDF(nativePdfOptions()));const raw=tax.toString('latin1');",
 "  const pages=[...raw.matchAll(/\\/Type\\s*\\/Page\\b/g)];assert.equal(pages.length,1);",
 "  const size=raw.match(/\\/MediaBox\\s*\\[\\s*0\\s+0\\s+([\\d.]+)\\s+([\\d.]+)\\s*\\]/);assert.ok(size&&Math.abs(+size[1]-842)<3&&Math.abs(+size[2]-595)<3);",
 "  assert.ok((raw.match(/\\/Subtype\\s*\\/Image\\b/g)||[]).length>=2);",
 "  assert.equal(await w.webContents.executeJavaScript('window.restoreTax()'),true);",
 "  assert.equal(await w.webContents.executeJavaScript(\"window.prepareTax('original')\"),true);",
 "  assert.equal(await w.webContents.executeJavaScript(\"document.querySelectorAll('#lobnan-tax-pdf-sheet img').length\"),1);",
 "  const single=assertPdf(await w.webContents.printToPDF(nativePdfOptions())).toString('latin1');",
 "  assert.equal([...single.matchAll(/\\/Type\\s*\\/Page\\b/g)].length,1);",
 "  const singleSize=single.match(/\\/MediaBox\\s*\\[\\s*0\\s+0\\s+([\\d.]+)\\s+([\\d.]+)\\s*\\]/);assert.ok(singleSize&&Math.abs(+singleSize[1]-420)<3&&Math.abs(+singleSize[2]-595)<3);",
 "  assert.equal(await w.webContents.executeJavaScript('window.restoreTax()'),true);",
 "  console.log('ORIGINAL_PRINT_PDF_SMOKE_OK');app.exit(0);",
 " }catch(e){console.error(e);app.exit(1);}",
 "}).catch(e=>{console.error(e);app.exit(1);});"
 ].join('\n'));
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 const result=spawnSync(process.env.LOBNAN_TEST_ELECTRON_EXE||require('electron'),[main],{stdio:'inherit',timeout:120000,env});
 if(result.error||result.status!==0)throw Error('ORIGINAL_PRINT_PDF_SMOKE_FAILED: '+(result.error||result.status));
}finally{fs.rmSync(dir,{recursive:true,force:true});}
