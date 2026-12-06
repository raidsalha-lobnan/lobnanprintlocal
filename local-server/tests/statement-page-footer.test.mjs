import test from 'node:test';
import assert from 'node:assert/strict';
import {generateOfficialReportPdf} from '../official-report-renderer.mjs';

const invoiceAmounts=[155,390,100,65,131,133,75,31,274,372,93,150,69,34,600,59];
const itemPrices=[
 [125,30],[300,72,18],[100],[17,18,30],[50,66,15],[100,30,3],
 [75],[25,6],[200,48,18,8],[300,72],[75,18],[150],
 [17,12,40],[25,6,3],[350,120,90,30,10],[20,12,27]
];
const entities=['parties','invoices','purchases','salesReturns','purchaseReturns','vouchers','printOrders',
 'journalEntries','debtClearings','inventory','treasuries','employees','employeeAdvances',
 'employeeDeductions','employeeIncentives','payrollSheets','accounts','currencies','expenses'];
const currency=n=>n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
test('statement A4 physical pages show one correctly calculated footer and never orphan an invoice heading',
 {skip:process.platform!=='win32'&&!process.env.LOBNAN_PDF_ELECTRON_PATH,timeout:60000},async()=>{
 const data=Object.fromEntries(entities.map(e=>[e,[]]));
 data.settings={businessName:'Test Printshop',currency:'ILS'};
 data.parties=[{id:'customer-1',name:'Test Customer',code:'CUST-0002',type:'customer',openingBalance:2174,openingBalanceType:'debit'}];
 data.invoices=invoiceAmounts.map((amount,i)=>({
  id:'i'+i,customerId:'customer-1',invoiceNumber:'INV-'+(50000+i),workflowStatus:'new',
  date:'2026-11-'+String(i+1).padStart(2,'0'),totalAmount:amount,subtotal:amount,paidAmount:0,remainingAmount:amount,
  items:itemPrices[i].map((price,j)=>({itemName:'CASE'+String(i).padStart(2,'0')+'ITEM'+j,quantity:1,unitPrice:price,total:price}))
 }));
 const rows=[{entity:'settings',record_id:'global',value:data.settings},
  ...entities.flatMap(e=>data[e].map((v,i)=>({entity:e,record_id:v.id||String(i),value:v})))];
 const pool={connect:async()=>({query:async sql=>({rows:sql.startsWith('SELECT entity,record_id,value')?rows:[]}),release:()=>{}})};
 const access={can:()=>true,canRead:()=>true};
 const result=await generateOfficialReportPdf({pool,workspace:'lobnan_main',access,type:'customer_statement',
  partyId:'customer-1',fromDate:'2026-11-01',toDate:'2026-11-30',showItemDetails:true,showImages:false});
 const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const doc=await pdfjs.getDocument({data:new Uint8Array(result.pdf),useSystemFonts:true}).promise;
 assert.equal(doc.numPages,3,'expected compact 3-page statement with first-page letterhead');
 const seen=new Set();
 let debitTotal=0,endingBalance=2174;
 for(let p=1;p<=doc.numPages;p++){
  const page=await doc.getPage(p),content=await page.getTextContent();
  const joined=content.items.map(x=>x.str).join(' ');
  const refs=[...joined.matchAll(/INV-0*5(\d{4})/g)].map(x=>Number(x[1]));
  const amounts=refs.reduce((sum,index)=>sum+invoiceAmounts[index],0);
  debitTotal+=amounts;endingBalance+=amounts;
  for(const index of refs){
   assert.ok(index>=0&&index<16,'unexpected invoice');
   assert.ok(!seen.has(index),'duplicate invoice');
   seen.add(index);
   assert.ok(joined.includes('CASE'+String(index).padStart(2,'0')+'ITEM0'),
     'orphaned invoice heading on page '+p);
  }
  const foot=content.items.filter(x=>x.transform[5]<45).map(x=>x.str).join(' ');
  assert.ok(foot.length>30,'missing physical footer page '+p);
  assert.ok(foot.includes(currency(amounts)),'incorrect page debit '+p+': '+foot);
  assert.ok(foot.includes(currency(endingBalance)),'incorrect page running balance '+p+': '+foot);
  assert.ok(foot.includes(String(p)),'missing page number '+p);
  if(p!==doc.numPages)assert.ok(!joined.includes('2731.00'),'repeated grand total');
 }
 assert.equal(seen.size,16,'lost invoice');
 assert.equal(debitTotal,2731,'movement totals changed');
 assert.equal(endingBalance,4905,'final balance changed');
 console.log('STATEMENT_PAGE_FOOTER_VERIFIED',doc.numPages,'invoice count',seen.size,'final',endingBalance);
});
