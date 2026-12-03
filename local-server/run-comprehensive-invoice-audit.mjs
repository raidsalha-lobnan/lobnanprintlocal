import {loadDeletedInvoiceAuditProof} from './deleted-invoice-audit-proof.mjs';
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import {comprehensiveInvoiceAudit,assessInvoiceCostEvidence} from './invoice-integrity-repair-audit.mjs';
import {loadRetiredRevisionEvidence} from './retired-revision-history.mjs';
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,options:'-c default_transaction_read_only=on'});
const dir=process.env.LOBNAN_AUDIT_DIR||'D:/LobnanData/audit';
const workspace='lobnan_main';let client;
try{
 client=await pool.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 const data={};
 const rows=(await client.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND value IS NOT NULL AND entity=ANY($2::text[]) ORDER BY entity,record_id",[workspace,['invoices','journalEntries','stockMovements','parties','inventory','printOrders','employees','accounts','treasuries','vouchers','warehouses','payrollSheets','employeeAdvances','employeeDeductions','employeeIncentives','purchases','expenses','purchaseReturns','salesReturns','debtClearings']])).rows;
 for(const {entity,...r} of rows)(data[entity]??=[]).push(r);
 data.retiredRevisionEvidence=await loadRetiredRevisionEvidence(client,workspace,data,assessInvoiceCostEvidence(data));
 data.verifiedDeletedInvoices=await loadDeletedInvoiceAuditProof(client,workspace,data);
 const report={workspace,...comprehensiveInvoiceAudit(data)};
 await client.query('COMMIT');
 fs.mkdirSync(dir,{recursive:true});
 const target=path.join(dir,'invoice-comprehensive-audit-latest.json'),tmp=target+'.'+process.pid+'.tmp';fs.writeFileSync(tmp,JSON.stringify(report,null,2));fs.renameSync(tmp,target);
 console.log(JSON.stringify({target,posted:report.cost.posted,recorded:report.cost.recorded,missing:report.cost.missing,unresolvedMissing:report.cost.unresolvedMissing,verifiedWithoutMarker:report.cost.verifiedWithoutMarker,counts:report.cost.counts,reasons:report.cost.reasons,operational:report.operational.byType,financial:report.financial.byType}));
}catch(e){if(client)await client.query('ROLLBACK').catch(()=>{});console.error('AUDIT_FAILED '+e.message);process.exitCode=1;}
finally{client?.release();await pool.end();}
