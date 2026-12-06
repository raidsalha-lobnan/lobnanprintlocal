import test from 'node:test';
import assert from 'node:assert/strict';
import {generateOfficialReportPdf} from '../official-report-renderer.mjs';
const entities=['parties','invoices','purchases','salesReturns','purchaseReturns','vouchers','printOrders','journalEntries','debtClearings','inventory','treasuries','employees','employeeAdvances','employeeDeductions','employeeIncentives','payrollSheets','accounts','currencies','expenses'];
test('oversized invoice falls back safely instead of clipping or losing items',
 {skip:process.platform!=='win32'&&!process.env.LOBNAN_PDF_ELECTRON_PATH,timeout:60000},async()=>{
 const db=Object.fromEntries(entities.map(e=>[e,[]]));
 db.settings={businessName:'Printworks',currency:'ILS'};
 db.parties=[{id:'customer-1',code:'CUST-001',name:'Test Customer',type:'customer',openingBalance:0}];
 db.invoices=[{id:'verylong',customerId:'customer-1',invoiceNumber:'INV-99999',workflowStatus:'new',date:'2026-11-05',subtotal:80,totalAmount:80,paidAmount:0,remainingAmount:80,
  items:Array.from({length:80},(_,i)=>({itemName:'LONG-LINE-'+String(i).padStart(3,'0'),quantity:1,unitPrice:1,total:1}))}];
 const rows=[{entity:'settings',record_id:'global',value:db.settings},...entities.flatMap(e=>db[e].map((v,i)=>({entity:e,record_id:v.id||String(i),value:v})))];
 const pool={connect:async()=>({query:async sql=>({rows:sql.startsWith('SELECT entity,record_id,value')?rows:[]}),release:()=>{}})};
 const access={can:()=>true,canRead:()=>true};
 const result=await generateOfficialReportPdf({pool,workspace:'lobnan_main',access,type:'customer_statement',partyId:'customer-1',fromDate:'2026-11-01',toDate:'2026-11-30',showItemDetails:true,showImages:false});
 const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const doc=await pdfjs.getDocument({data:new Uint8Array(result.pdf),useSystemFonts:true}).promise;
 let text='';
 for(let i=1;i<=doc.numPages;i++)text+=(await (await doc.getPage(i)).getTextContent()).items.map(x=>x.str).join(' ')+' ';
 assert.ok(doc.numPages>1,'long invoice must occupy multiple pages');
 assert.match(text,/INV-0*99999/,'invoice title is missing');
 assert.ok(text.includes('LONG-LINE-000'),'first item missing');
 assert.ok(text.includes('LONG-LINE-079'),'last item missing');
 for(let i=0;i<80;i++)assert.ok(text.includes('LONG-LINE-'+String(i).padStart(3,'0')),'missing item '+i);
 console.log('OVERSIZED_SAFE_FALLBACK',doc.numPages,'all 80 rows retained');
});
