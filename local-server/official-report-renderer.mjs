import {statementPdfFilename,periodReportPdfFilename} from './pdf-filename-policy.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {renderTrustedPrintHtml} from './print-surface-pdf.mjs';
import {renderReport,renderSalesReport} from './report-ssr.compiled.mjs';
import {settingsVisibleToUser} from './workspace-settings-public.mjs';
import {hydrateOriginalPrintPhotos} from './print-image-originals.mjs';
import {findUploadedAttachment} from './drive-storage.mjs';

const supported=new Set(['sales_report','customer_statement','supplier_statement','customer_items',
 'treasuries_movement','purchases_report','inventory_report','expenses_report',
 'employee_statement']);
const entities=['accounts','settings','invoices','salesReturns','purchases','purchaseReturns',
 'vouchers','printOrders','parties','inventory','employees','payrollSheets','treasuries',
 'journalEntries','currencies','employeeAdvances','employeeDeductions',
 'employeeIncentives','debtClearings','expenses'];
const outputCss=path.join(import.meta.dirname,'report-styles.css');
const runtimeDir=process.env.LOBNAN_REPORT_RUNTIME_DIR||path.join(import.meta.dirname,'node_modules','.lobnan-report-runtime');
async function currentReportRuntime(){
 try{
  const expected=process.env.LOBNAN_REPORT_RUNTIME_REVISION;
  if(expected){
   const revision=(await fs.readFile(path.join(runtimeDir,'revision.txt'),'utf8')).trim();
   if(revision!==expected)throw Error('REPORT_RUNTIME_REVISION_MISMATCH');
  }
  const css=await fs.readFile(path.join(runtimeDir,'report-styles.css'),'utf8');
  const {pathToFileURL}=await import('node:url');
  const template=await import(pathToFileURL(path.join(runtimeDir,'report-ssr.compiled.mjs')).href);
  return {css,renderReport:template.renderReport,renderSalesReport:template.renderSalesReport,renderDocument:template.renderDocument,paginatePartyStatementPrint:template.paginatePartyStatementPrint,paginateEmployeeStatementPrint:template.paginateEmployeeStatementPrint,paginateGenericA4Report:template.paginateGenericA4Report};
 }catch(error){
  if(process.env.LOBNAN_REPORT_RUNTIME_REVISION)throw Error('REPORT_RUNTIME_REBUILD_REQUIRED');
  if(error.code!=='ENOENT'&&error.code!=='ERR_MODULE_NOT_FOUND')throw error;
  // Older installations retain the bundled template until the operator
  // builds the synchronized report runtime during the next server update.
  return {css:await fs.readFile(outputCss,'utf8'),renderReport,renderSalesReport};
 }
}
async function settingsAndRecords(pool,workspace,access){
 const client=await pool.connect();
 try{
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const r=await client.query('SELECT entity,record_id,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[])',[workspace,entities]);
  const snapshot=Object.fromEntries(entities.filter(k=>k!=='settings').map(k=>[k,[]]));
  // Prefer the canonical workspace settings record regardless of PostgreSQL row order.
  // Telegram reports must read the same current identity as the application.
  const settingRows=new Map(r.rows.filter(row=>row.entity==='settings'&&
    ['global','workspace-settings'].includes(row.record_id)&&
    row.value&&typeof row.value==='object'&&!Array.isArray(row.value))
    .map(row=>[row.record_id,row.value]));
  const activeSettings=settingRows.get('global')||settingRows.get('workspace-settings');
  const settings=activeSettings?settingsVisibleToUser(activeSettings,access):{};
  for(const record of r.rows){
   const {entity,record_id:id,value}=record;
   // sync_records retains JSON null tombstones for deleted print orders and
   // inventory. They are audit history, not live accounting entities. Never
   // pass them into the official ReportsView component as null array elements.
   if(value===null||typeof value!=='object'||Array.isArray(value))continue;
   if(entity==='settings')continue;
   if(access.canRead(entity,value,id))snapshot[entity].push(value);
  }
  snapshot.settings=settings;
  await client.query('COMMIT');
  return snapshot;
 }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error}
 finally{client.release();}
}
export function officialStatementFilename(type,partyName,subName,fromDate,toDate,showItemDetails,showImages){
 return statementPdfFilename({kind:type==='employee_statement'?'employee':'party',primaryName:partyName,secondaryName:subName,fromDate,toDate,showItemDetails,showImages:type!=='employee_statement'&&showImages});
}
export async function generateOfficialReportPdf({pool,workspace,access,driveStorage,type,partyId,subPartyId='all',employeeId,fromDate,toDate,showItemDetails=true,showImages=true}){
 if(!supported.has(type))throw new Error('OFFICIAL_REPORT_TYPE_UNSUPPORTED');
 if(!access?.can('view')||!access.can('view_accounting'))
  throw new Error('OFFICIAL_REPORT_PERMISSION_DENIED');
 if((fromDate&&!/^\d{4}-\d{2}-\d{2}$/.test(fromDate))||
    (toDate&&!/^\d{4}-\d{2}-\d{2}$/.test(toDate))||
    (fromDate&&toDate&&fromDate>toDate))
  throw new Error('OFFICIAL_REPORT_INVALID_PERIOD');
 const snapshot=await settingsAndRecords(pool,workspace,access);
 // Quotations are operational documents, never sales or statement entries.
 snapshot.invoices=snapshot.invoices.filter(invoice=>invoice.workflowStatus!=='quotation');
 if(['customer_statement','supplier_statement','customer_items'].includes(type)){
  const party=snapshot.parties.find(p=>p.id===partyId);
  if(!party)throw new Error('OFFICIAL_REPORT_PARTY_NOT_AUTHORIZED');
  if(type==='supplier_statement'&&party.type!=='supplier'&&party.type!=='both')
   throw new Error('OFFICIAL_REPORT_PARTY_INVALID_TYPE');
  if(type!=='supplier_statement'&&!['customer','both'].includes(party.type))
   throw new Error('OFFICIAL_REPORT_PARTY_INVALID_TYPE');
 }
 if(subPartyId&&subPartyId!=='all'){
  if(!['customer_statement','supplier_statement','customer_items'].includes(type)||
     typeof subPartyId!=='string'||subPartyId.length>200||
     /[<>\x00-\x1f]/.test(subPartyId))
   throw new Error('OFFICIAL_REPORT_SUBPARTY_INVALID');
  const hasSubParty=snapshot.parties.some(p=>p.id===subPartyId &&
   [p.parentPartyId,p.parentCustomerId].includes(partyId));
  // A cashier may reference a named subcustomer before registration.
  const hasInvoiceReference=type!=='supplier_statement'&&snapshot.invoices.some(inv=>
   inv.customerId===partyId&&(
    inv.subCustomerId===subPartyId||
    'synth-sub-'+String(inv.subCustomerName||inv.customCustomerText||'').trim()===subPartyId
   ));
  if(!hasSubParty&&!hasInvoiceReference)
   throw new Error('OFFICIAL_REPORT_SUBPARTY_NOT_AUTHORIZED');
 }
 if(type==='employee_statement'&&!snapshot.employees.some(p=>p.id===employeeId))
  throw new Error('OFFICIAL_REPORT_EMPLOYEE_NOT_AUTHORIZED');
 // The snapshot is temporary; hydrate originals only for the authorized
 // invoice rows in this report and never alter PostgreSQL/Drive state.
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lobnan-official-report-'));
 try{
  const runtime=await currentReportRuntime();
  if(showImages&&driveStorage&&['customer_statement','supplier_statement'].includes(type)){
   await hydrateOriginalPrintPhotos(snapshot,{
    type,partyId,fromDate,toDate,workspace,dir,inlineData:true,
    findAttachment:(ws,id)=>findUploadedAttachment(pool,ws,id),
    downloadAttachment:(id,maxBytes)=>driveStorage.download(id,maxBytes)
   });
  }
 const result=type==='sales_report'
  ?{html:runtime.renderSalesReport(snapshot,{fromDate,toDate,periodLabel:fromDate||toDate?(fromDate||'')+' - '+(toDate||''):'كامل الفترة'}),hasReport:true}
  :runtime.renderReport(snapshot,{type,partyId,subPartyId,employeeId,fromDate,toDate,showItemDetails,showImages});
 if(!result.hasReport)throw new Error('OFFICIAL_REPORT_MARKUP_NOT_FOUND');
 const css=runtime.css;
 const csp='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data:; font-src data:; connect-src \'none\'; object-src \'none\'; base-uri \'none\'; form-action \'none\'">';
 const isPartyStatement=['customer_statement','supplier_statement'].includes(type);
 const paginate=isPartyStatement?runtime.paginatePartyStatementPrint:type==='employee_statement'?runtime.paginateEmployeeStatementPrint:runtime.paginateGenericA4Report;
 if(type!=='sales_report'&&typeof paginate!=='function')
  throw Error('REPORT_RUNTIME_REBUILD_REQUIRED');
 const pageScript=type==='sales_report'?''
  :`(async()=>{const report=document.querySelector('.report-a4-container');if(!report)throw Error('STATEMENT_ROOT_MISSING');const shell=document.createElement('div');shell.className='reports-dashboard';shell.append(report);document.body.replaceChildren(shell);const paginate=${paginate.toString()};const backup=report.cloneNode(true);try{await paginate(report);}catch(err){const message=String(err&&err.message||err);if(!${isPartyStatement}||!/^STATEMENT_PRINT_(?:FIRST_TRANSACTION_TOO_TALL|TRANSACTION_TOO_TALL|FINAL_BLOCK_TOO_TALL)$/.test(message))throw err;console.warn('STATEMENT_PAGINATION_FALLBACK',message);shell.replaceChildren(backup);}document.documentElement.dataset.printReady='true';})().catch(e=>{console.error('STATEMENT_PAGINATION_FAILED',e.message);document.documentElement.dataset.printReady='error';})`;
 const document=type==='sales_report'?result.html.replace('<head>','<head>'+csp):`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"/>${csp}<style>${css}</style></head><body><main id="reportRoot">${result.html}</main>
 <script>${pageScript}</script></body></html>`;
 const pdf=await renderTrustedPrintHtml(document,{trustedScripts:true,waitForReady:true});
  if(pdf.length<500||pdf.length>60_000_000||pdf.toString('ascii',0,5)!=='%PDF-')
    throw new Error('OFFICIAL_REPORT_PDF_INVALID');
  const party=['customer_statement','supplier_statement'].includes(type)?snapshot.parties.find(p=>p.id===partyId):type==='employee_statement'?snapshot.employees.find(p=>p.id===employeeId):null;
  const sub=subPartyId&&subPartyId!=='all'?(snapshot.parties.find(p=>p.id===subPartyId)?.name||snapshot.invoices.find(inv=>inv.customerId===partyId&&inv.subCustomerId===subPartyId)?.subCustomerName||(subPartyId.startsWith('synth-sub-')?subPartyId.slice(10):'')):'';
  return {pdf,filename:party?officialStatementFilename(type,party.name,sub,fromDate,toDate,showItemDetails,showImages):periodReportPdfFilename(type,{fromDate,toDate})};
 }finally{await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});}
}

// Fetch the requested version and all payroll employee permissions from one
// read-only snapshot; never render a newer financial record under an old receipt.
export async function financeDocumentSnapshot(pool,workspace,access,entity,id,expectedVersion){
 const client=await pool.connect();
 try{
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const result=await client.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND ((entity=$2 AND record_id=$3) OR (entity='settings' AND record_id IN ('global','workspace-settings')))",[workspace,entity,id]);
  const row=result.rows.find(r=>r.entity===entity&&r.record_id===id);
  if(!row?.value||row.value._deleted||Number(row.version)!==expectedVersion||!access.canRead(entity,row.value,id))throw Error('OFFICIAL_DOCUMENT_NOT_AUTHORIZED_OR_CHANGED');
  const record=row.value;
  const snapshot=Object.fromEntries([...entities,'cheques'].filter(k=>k!=='settings').map(k=>[k,[]]));
  snapshot[entity]=[record];
  const active=result.rows.find(r=>r.entity==='settings'&&r.record_id==='global'&&r.value)?.value||result.rows.find(r=>r.entity==='settings'&&r.record_id==='workspace-settings'&&r.value)?.value;
  snapshot.settings=active?settingsVisibleToUser(active,access):{};
  if(entity==='payrollSheets'){
   const ids=[...new Set((record.items||[]).map(x=>x.employeeId))];
   const employees=await client.query("SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='employees' AND record_id=ANY($2::text[])",[workspace,ids]);
   if(!ids.every(e=>employees.rows.some(r=>r.record_id===e&&r.value&&!r.value._deleted&&access.canRead('employees',r.value,e))))throw Error('OFFICIAL_DOCUMENT_NOT_AUTHORIZED');
   snapshot.employees=employees.rows.map(r=>r.value);
  }
  if(entity==='vouchers'){
   if(record.treasuryStandaloneVersion!==1||!access.can('transfer_funds'))throw Error('OFFICIAL_DOCUMENT_NOT_AUTHORIZED');
   const treasuries=await client.query("SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='treasuries'",[workspace]);
   snapshot.treasuries=treasuries.rows.filter(r=>r.value&&access.canRead('treasuries',r.value,r.record_id)).map(r=>r.value);
  }
  await client.query('COMMIT');return {snapshot,record};
 }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
}

export async function generateOfficialDocumentPdf({pool,workspace,access,kind,id,expectedVersion}){
 if(!access?.can('view')||!access.can('view_accounting'))throw Error('OFFICIAL_REPORT_PERMISSION_DENIED');
 const entity={invoice:'invoices',purchase:'purchases',saleReturn:'salesReturns',purchaseReturn:'purchaseReturns',voucher:'vouchers',clearing:'debtClearings',cheque:'cheques',payroll:'payrollSheets'}[kind];
 if(!entity)throw Error('OFFICIAL_DOCUMENT_KIND_INVALID');
 const finance=['cheque','payroll'].includes(kind)||kind==='voucher'&&expectedVersion!==undefined;
 if(finance&&(!Number.isSafeInteger(expectedVersion)||expectedVersion<1))throw Error('OFFICIAL_DOCUMENT_VERSION_REQUIRED');
 const {snapshot,record}=finance?await financeDocumentSnapshot(pool,workspace,access,entity,id,expectedVersion):await settingsAndRecords(pool,workspace,access).then(snapshot=>({snapshot,record:snapshot[entity].find(x=>x.id===id)}));
 if(!record||String(record.returnNumber||record.invoiceNumber||'').startsWith('TEMP-')||(kind==='invoice'&&record.workflowStatus==='quotation'))throw Error('OFFICIAL_DOCUMENT_NOT_AUTHORIZED');
 const runtime=await currentReportRuntime();
 if(typeof runtime.renderDocument!=='function')throw Error('REPORT_RUNTIME_REBUILD_REQUIRED');
 const result=runtime.renderDocument(snapshot,kind,record);
 const csp="<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'\">";
 const document='<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"/>'+csp+'<style>'+runtime.css+'\n'+result.css+'</style></head><body>'+result.html+'<script>'+result.script+'</script></body></html>';
 const pdf=await renderTrustedPrintHtml(document,{trustedScripts:true,waitForReady:true});
 if(pdf.length<500||pdf.length>49_000_000||pdf.toString('ascii',0,5)!=='%PDF-')throw Error('OFFICIAL_REPORT_PDF_INVALID');
 return {pdf,filename:result.filename};
}
