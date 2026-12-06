import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {generateOfficialReportPdf} from '../official-report-renderer.mjs';

const amounts=[155,390,100,65,131,133,75,31,274,372,93,150,69,34,600,59];
const lines=[
 [125,30],[300,72,18],[100],[17,18,30],[50,66,15],[100,30,3],
 [75],[25,6],[200,48,18,8],[300,72],[75,18],[150],
 [17,12,40],[25,6,3],[350,120,90,30,10],[20,12,27]
];
const kinds=['parties','invoices','purchases','salesReturns','purchaseReturns','vouchers','printOrders','journalEntries','debtClearings','inventory','treasuries','employees','employeeAdvances','employeeDeductions','employeeIncentives','payrollSheets','accounts','currencies','expenses'];

test('A4 user-shaped statement shows one grand total and no orphan invoice headers',
 {skip:process.platform!=='win32'&&!process.env.LOBNAN_PDF_ELECTRON_PATH},async()=>{
 const snapshot=Object.fromEntries(kinds.map(key=>[key,[]]));
 snapshot.settings={businessName:'Test Printshop',currency:'ILS'};
 snapshot.parties=[{id:'customer-1',code:'CUST-0002',name:'Example Customer',type:'customer',balance:4905,openingBalance:2174,openingBalanceType:'debit'}];
 snapshot.invoices=amounts.map((amount,i)=>({
  id:'inv-'+i,customerId:'customer-1',invoiceNumber:'INV-'+(50000+i),workflowStatus:'new',
  date:'2026-11-'+String([2,4,5,7,9,11,11,12,15,19,19,21,24,26,28,29][i]).padStart(2,'0'),
  subtotal:amount,totalAmount:amount,paidAmount:0,remainingAmount:amount,
  items:lines[i].map((price,j)=>({itemName:'CASE'+String(i).padStart(2,'0')+'ITEM'+j,quantity:1,unitPrice:price,total:price}))
 }));
 const rows=[{entity:'settings',record_id:'global',value:snapshot.settings},...kinds.flatMap(entity=>snapshot[entity].map((value,i)=>({entity,record_id:value.id||String(i),value})))];
 const pool={connect:async()=>({query:async sql=>({rows:sql.startsWith('SELECT entity,record_id,value')?rows:[]}),release:()=>{}})};
 const access={can:()=>true,canRead:()=>true};
 const {pdf}=await generateOfficialReportPdf({pool,workspace:'lobnan_main',access,type:'customer_statement',partyId:'customer-1',fromDate:'2026-11-01',toDate:'2026-11-30',showItemDetails:true,showImages:false});
 if(process.env.LOBNAN_PREVIEW_QA_PDF)await fs.writeFile(process.env.LOBNAN_PREVIEW_QA_PDF,pdf);
 const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const doc=await pdfjs.getDocument({data:new Uint8Array(pdf),useSystemFonts:true}).promise;
 assert.ok(doc.numPages>=2,'fixture should create several real pages');
 const textPages=[];
 const found=new Map();
 for(let pageNumber=1;pageNumber<=doc.numPages;pageNumber++){
  const page=await doc.getPage(pageNumber);
  const text=(await page.getTextContent()).items.map(item=>item.str).join(' ');
  textPages.push(text);
  for(const match of text.matchAll(/INV-0*5(\d{4})/g)){
   const index=Number(match[1]);
   found.set(index,(found.get(index)||0)+1);
   assert.ok(text.includes('CASE'+String(index).padStart(2,'0')+'ITEM0'),'orphan invoice on page '+pageNumber+': '+index);
  }
 }
 assert.equal(found.size,16,'all invoices must appear');
 for(const [index,occurrences] of found)assert.equal(occurrences,1,'invoice duplicated: '+index);
 // Chrome repeats table tfoot on EVERY page. The final amount must
 // be printed on the LAST page only, as a normal final table body.
 for(const text of textPages.slice(0,-1))assert.equal(text.includes('2731.00'),false,'grand total repeated before final page');
 assert.equal(textPages.at(-1).includes('2731.00'),true,'grand total missing from final page');
 console.log('REALISTIC_PAGES',doc.numPages,'HEADINGS',found.size,'GRAND_TOTAL_LAST_PAGE_ONLY');
});