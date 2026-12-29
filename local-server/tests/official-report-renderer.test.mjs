import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {generateOfficialReportPdf,officialStatementFilename,generateOfficialDocumentPdf} from '../official-report-renderer.mjs';
const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
const fixtureRows=[
 // Deleted legacy print orders remain as JSON null tombstones in the real database.
 {entity:'printOrders',record_id:'deleted-order-1',value:null},
 {entity:'inventory',record_id:'deleted-item-1',value:null},
 {entity:'settings',record_id:'global',value:{businessName:'Preview Only',currency:'ILS'}},
 {entity:'parties',record_id:'customer-1',value:{
  id:'customer-1',code:'CUST-0002',name:'Test Customer',type:'customer',balance:0,openingBalance:0
 }}
];
const pool={connect:async()=>({
 query:async sql=>{
  if(sql.startsWith('SELECT entity,record_id,value'))return {rows:fixtureRows};
  if(sql.startsWith('BEGIN')||sql.startsWith('COMMIT')||sql.startsWith('ROLLBACK'))return {rows:[]};
  throw Error('UNEXPECTED_READ_ONLY_REPORT_SQL');
 },release:()=>{}
})};
const access={can:()=>true,canRead:()=>true};
test('Official customer statement uses original React report template and creates valid standalone PDF',
 {skip:process.platform!=='win32'||!fs.existsSync(chrome)},async()=>{
 const report=await generateOfficialReportPdf({
  pool,workspace:'lobnan_main',access,type:'customer_statement',
  partyId:'customer-1',fromDate:'2026-11-01',toDate:'2026-11-14'
 });
 assert.equal(report.pdf.toString('ascii',0,5),'%PDF-');
 assert.ok(report.pdf.length>2000);
 assert.match(report.filename,/كشف حساب تفصيلي/);
});
test('Official sales register HTML is exported without opening browser accounting dashboard',
 {skip:process.platform!=='win32'||!fs.existsSync(chrome)},async()=>{
 const report=await generateOfficialReportPdf({
  pool,workspace:'lobnan_main',access,type:'sales_report',
  fromDate:'2026-11-01',toDate:'2026-11-14'
 });
 assert.equal(report.pdf.toString('ascii',0,5),'%PDF-');
 assert.ok(report.pdf.length>2000);
 assert.match(report.filename,/^تقرير المبيعات - من /);
});
test('Missing or unauthorized customer is rejected before any PDF generation',async()=>{
 await assert.rejects(generateOfficialReportPdf({
  pool,workspace:'lobnan_main',access,type:'customer_statement',partyId:'unknown'
 }),/OFFICIAL_REPORT_PARTY_NOT_AUTHORIZED/);
});
test('Security gate denies official PDF generation without accounting privilege',async()=>{
 await assert.rejects(generateOfficialReportPdf({
  pool,workspace:'lobnan_main',access:{can:key=>key==='view',canRead:()=>true},
  type:'inventory_report'
 }),/OFFICIAL_REPORT_PERMISSION_DENIED/);
});

test('statement filenames contain real name, type, child and selected period',()=>{
 assert.equal(officialStatementFilename('customer_statement','مطبعة','فرع 1','2026-11-01','2026-11-30',true,false),'كشف حساب تفصيلي - مطبعة - فرع 1 - من 01-11-2026 إلى 30-11-2026.pdf');
 assert.match(officialStatementFilename('customer_statement','عميل',null,'','',false,false),/كشف حساب إجمالي/);
});
test('official document PDF rejects unknown records before opening the PDF engine',async()=>{
 await assert.rejects(generateOfficialDocumentPdf({pool,workspace:'lobnan_main',access,kind:'voucher',id:'unknown'}),/OFFICIAL_DOCUMENT_NOT_AUTHORIZED/);
});

test('finance PDF snapshots enforce the exact record version and employee visibility before rendering', async()=>{
 const {financeDocumentSnapshot}=await import('../official-report-renderer.mjs');
 const payroll={id:'p1',sheetNumber:'PR-123',status:'draft',items:[{employeeId:'e1'}]};
 const db={connect:async()=>({query:async(sql)=>({rows:sql.includes('entity=$2')?[{entity:'payrollSheets',record_id:'p1',version:2,value:payroll}]:sql.includes("entity='employees'")?[{record_id:'e1',value:{id:'e1'}}]:[]}),release(){}})};
 assert.equal((await financeDocumentSnapshot(db,'w',access,'payrollSheets','p1',2)).record,payroll);
 await assert.rejects(financeDocumentSnapshot(db,'w',access,'payrollSheets','p1',1),/CHANGED/);
 await assert.rejects(financeDocumentSnapshot(db,'w',{...access,canRead:entity=>entity!=='employees'},'payrollSheets','p1',2),/NOT_AUTHORIZED/);
});

test('shared cheque and payroll templates create PDF with current runtime on Windows',
 {skip:process.platform!=='win32'||!fs.existsSync(chrome)},async()=>{
 const payroll={id:'p1',sheetNumber:'PR-123',title:'مسير تجريبي',status:'draft',period:'12/2026',createdAt:'2026-12-29',items:[{id:'i1',employeeId:'e1',employeeName:'Test Employee',salaryType:'monthly',basicSalary:100,allowances:0,incentives:0,deductions:0,advancesDeducted:0,netSalary:100,isIncluded:true}],totalBasic:100,totalAllowances:0,totalIncentives:0,totalDeductions:0,totalAdvances:0,totalNet:100,employeesCount:1};
 const cheque={id:'c1',serial:'CHQ-IN-123',chequeNumber:'BANK-5',status:'held',direction:'incoming',drawerName:'Drawer',bankName:'Bank',amount:100,currency:'ILS',exchangeRate:1,baseAmount:100,date:'2026-12-29',dueDate:'2026-12-30',history:[{id:'h',kind:'receive',date:'2026-12-29'}]};
 const docs=[{entity:'payrollSheets',record_id:'p1',version:1,value:payroll},{entity:'cheques',record_id:'c1',version:1,value:cheque}];
 const db={connect:async()=>({query:async(sql,args)=>({rows:sql.includes('entity=$2')?[...docs.filter(d=>d.entity===args[1]&&d.record_id===args[2]),fixtureRows[2]]:sql.includes("entity='employees'")?[{record_id:'e1',value:{id:'e1'}}]:[]}),release(){}})};
 for(const [kind,id] of [['payroll','p1'],['cheque','c1']]){
  const output=await generateOfficialDocumentPdf({pool:db,workspace:'w',access,kind,id,expectedVersion:1});
  assert.equal(output.pdf.toString('ascii',0,5),'%PDF-');assert.ok(output.pdf.length>2000);assert.match(output.filename,kind==='payroll'?/PR-123/:/CHQ-IN-123/);
 }
});
