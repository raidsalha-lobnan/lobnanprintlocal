import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {generateOfficialReportPdf} from '../official-report-renderer.mjs';

const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
test('real multi-page statement PDF does not orphan invoice headings', {skip:process.platform!=='win32'||!fs.existsSync(chrome)}, async()=>{
 const keys=['parties','invoices','purchases','salesReturns','purchaseReturns','vouchers','printOrders','journalEntries','debtClearings','inventory','treasuries','employees','employeeAdvances','employeeDeductions','employeeIncentives','payrollSheets','accounts','currencies','expenses'];
 const snapshot=Object.fromEntries(keys.map(key=>[key,[]]));
 snapshot.settings={businessName:'Test Company',currency:'ILS'};
 snapshot.parties=[{id:'customer-1',code:'CUST-0002',name:'Test Customer',type:'customer',balance:0,openingBalance:0}];
 snapshot.invoices=Array.from({length:28},(_,i)=>({
  id:'inv-test-'+i,customerId:'customer-1',invoiceNumber:'INV-'+(40000+i),
  workflowStatus:'new',date:'2026-11-'+String(1+(i%14)).padStart(2,'0'),
  totalAmount:100,paidAmount:0,remainingAmount:100,subtotal:100,
  items:[{itemName:'CHECKLINE'+String(i).padStart(3,'0'),quantity:1,unitPrice:100,total:100}]
 }));
 const rows=[{entity:'settings',record_id:'global',value:snapshot.settings},...keys.flatMap(entity=>snapshot[entity].map((value,i)=>({entity,record_id:value.id||String(i),value})))];
 const pool={connect:async()=>({query:async sql=>({rows:sql.startsWith('SELECT entity,record_id,value')?rows:[]}),release:()=>{}})};
 const access={can:()=>true,canRead:()=>true};
 const {pdf}=await generateOfficialReportPdf({pool,workspace:'lobnan_main',access,type:'customer_statement',partyId:'customer-1',fromDate:'2026-11-01',toDate:'2026-11-14',showItemDetails:true,showImages:false});
 const library=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const document=await library.getDocument({data:new Uint8Array(pdf),useSystemFonts:true}).promise;
 assert.ok(document.numPages>1,'Fixture must span several A4 pages');
 let headings=0;
 for(let pageNo=1;pageNo<=document.numPages;pageNo++){
  const page=await document.getPage(pageNo);
  const pageText=(await page.getTextContent()).items.map(x=>x.str).join(' ');
  const titles=[...pageText.matchAll(/INV-0*40(\d{3})/g)].map(m=>Number(m[1]));
  for(const index of titles){
   assert.match(pageText,new RegExp('CHECKLINE'+String(index).padStart(3,'0')),'Invoice title at page '+pageNo+' must have first item on same page');
  }
  headings+=titles.length;
 }
 assert.ok(headings>=28,'All transaction headings appear');

});