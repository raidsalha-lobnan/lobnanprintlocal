import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {generateOfficialReportPdf} from '../official-report-renderer.mjs';
const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
const keys=['parties','invoices','purchases','salesReturns','purchaseReturns','vouchers','printOrders','journalEntries','debtClearings','inventory','treasuries','employees','employeeAdvances','employeeDeductions','employeeIncentives','payrollSheets','accounts','currencies','expenses'];
const patterns=[
 Array(16).fill(1),
 Array(16).fill(2),
 Array(16).fill(3),
 Array(16).fill(4),
 Array.from({length:16},(_,i)=>1+i%4),
 Array.from({length:16},(_,i)=>3+(i%3)),
 Array.from({length:16},(_,i)=>i===15?7:2+(i%3)),
 Array.from({length:16},(_,i)=>i===15?1:2+(i%3)),
];
test('invoice heading stress across page boundaries', {skip:process.platform!=='win32'||!fs.existsSync(chrome),timeout:60000}, async()=>{
 const library=await import('pdfjs-dist/legacy/build/pdf.mjs');
 for(let patternId=0;patternId<patterns.length;patternId++){
  const pattern=patterns[patternId];
  const snapshot=Object.fromEntries(keys.map(key=>[key,[]]));
  snapshot.settings={businessName:'Test Company',currency:'ILS'};
  snapshot.parties=[{id:'customer-1',code:'CUST-0002',name:'Test Customer',type:'customer',balance:0,openingBalance:0}];
  snapshot.invoices=pattern.map((n,i)=>({
   id:'inv-test-'+i,customerId:'customer-1',invoiceNumber:'INV-'+(40000+i),workflowStatus:'new',
   date:'2026-11-'+String(i+1).padStart(2,'0'),
   totalAmount:100,subtotal:100,paidAmount:0,remainingAmount:100,
   items:Array.from({length:n},(_,j)=>({itemName:'CHKLINE'+String(i).padStart(3,'0')+'ITEM'+String(j),quantity:1,unitPrice:100,total:100}))
  }));
  const rows=[{entity:'settings',record_id:'global',value:snapshot.settings},...keys.flatMap(entity=>snapshot[entity].map((value,i)=>({entity,record_id:value.id||String(i),value})))];
  const pool={connect:async()=>({query:async sql=>({rows:sql.startsWith('SELECT entity,record_id,value')?rows:[]}),release:()=>{}})};
  const access={can:()=>true,canRead:()=>true};
  const {pdf}=await generateOfficialReportPdf({pool,workspace:'lobnan_main',access,type:'customer_statement',partyId:'customer-1',fromDate:'2026-11-01',toDate:'2026-11-30',showItemDetails:true,showImages:false});
  const document=await library.getDocument({data:new Uint8Array(pdf),useSystemFonts:true}).promise;
  let pages=[], headings=new Set(), missing=[];
  for(let pageNo=1;pageNo<=document.numPages;pageNo++){
   const pg=await document.getPage(pageNo);
   const content=await pg.getTextContent();
   const str=content.items.map(x=>x.str).join(' ');
   pages.push(str);
   for(const match of str.matchAll(/INV-0*40(\d{3})/g)){
    const index=Number(match[1]);headings.add(index);
    if(!str.includes('CHKLINE'+String(index).padStart(3,'0')+'ITEM0'))missing.push({pageNo,index});
   }
  }
  const text=pages.join(' ');
  const missingItems=[];
  for(let i=0;i<pattern.length;i++)for(let j=0;j<pattern[i];j++){
   if(!text.includes('CHKLINE'+String(i).padStart(3,'0')+'ITEM'+j))missingItems.push([i,j]);
  }
  console.log('PATTERN',patternId,'PAGES',document.numPages,'HEADINGS',headings.size,'ORPHANS',JSON.stringify(missing),'LOST',JSON.stringify(missingItems));
  assert.equal(headings.size,16,'some headers missing in fixture '+patternId);
  assert.deepEqual(missing,[],'orphaned headers in fixture '+patternId);
  assert.deepEqual(missingItems,[],'lost details in fixture '+patternId);
 }
});