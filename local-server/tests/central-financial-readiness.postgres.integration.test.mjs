import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {readCentralFinancialReadiness} from '../central-financial-readiness.mjs';
const url=process.env.TEST_DATABASE_URL;
test('REAL PostgreSQL: readiness report is read-only, counts unposted payments/old financial jobs, and returns event byte sample without PII',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:2});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='ci-financial-readiness-'+crypto.randomUUID();
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[workspace]);
  const source=[
   ['invoices','i1',{id:'i1',isAccountingPosted:false,workflowStatus:'ready',
     totalAmount:100,paidAmount:20,basePaidAmount:20}],
   ['invoices','i2',{id:'i2',isAccountingPosted:false,workflowStatus:'design',
     totalAmount:200,paidAmount:0,basePaidAmount:0}],
   ['printOrders','j1',{id:'j1',orderNumber:'JOB-2026-0001',totalPrice:60,depositPaid:20}],
   ['printOrders','j2',{id:'j2',orderNumber:'JOB-2026-0002',totalPrice:0,depositPaid:0}],
   ['vouchers','v1',{id:'v1',type:'receipt',referenceInvoiceId:'i1',
     currency:'ILS',amount:20}],
   ['vouchers','v2',{id:'v2',type:'receipt',status:'reversed',currency:'USD',
     amount:15}],
   ['vouchers','v3',{id:'v3',type:'payment',currency:'USD',amount:12}]
  ];
  for(const [entity,id,value] of source){
   await pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',
     [workspace,entity,id,value]);
  }
  const before=(await pool.query('SELECT COUNT(*)::int AS n,SUM(octet_length(value::text))::bigint AS bytes FROM sync_records WHERE workspace=$1',[workspace])).rows[0];
  const report=await readCentralFinancialReadiness(pool,workspace);
  const after=(await pool.query('SELECT COUNT(*)::int AS n,SUM(octet_length(value::text))::bigint AS bytes FROM sync_records WHERE workspace=$1',[workspace])).rows[0];
  assert.deepEqual(after,before,'no mutation or mass historical repair');
  assert.equal(report.readOnly,true);
  assert.equal(report.counts.invoices,2);
  assert.equal(report.counts.unpostedInvoices,2);
  assert.equal(report.counts.unpostedWithPayment,1);
  assert.equal(report.counts.unpostedReadyOrDelivered,1);
  assert.equal(report.counts.workshopOrders,2);
  assert.equal(report.counts.workshopOrdersWithMoney,1);
  assert.equal(report.counts.activeInvoiceLinkedVouchers,1);
  assert.equal(report.counts.reversedVouchers,1);
  assert.equal(report.counts.activeForeignCurrencyVouchers,1);
  assert.equal(report.traffic.sampledEventCount,0);
  assert.ok(report.traffic.financialRecordBytes>0);
  assert.doesNotMatch(JSON.stringify(report),/JOB-2026-0001|vch-r1|customerName/);
 }finally{await pool.end();}
});
