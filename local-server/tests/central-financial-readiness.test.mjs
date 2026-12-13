import test from 'node:test';
import assert from 'node:assert/strict';
import {readCentralFinancialReadiness} from '../central-financial-readiness.mjs';
test('one read-only SQL snapshot returns aggregate readiness and bounded 200-event bytes, never actual financial records',async()=>{
 const queries=[];
 const fake={connect:async()=>({query:async(sql,params)=>{
  queries.push({sql,params});
  if(sql.includes('FROM sync_records'))return {rows:[{
   invoices:12,unposted_invoices:3,unposted_with_payment:2,
   unposted_ready_or_delivered:1,workshop_orders:5,
   workshop_orders_with_money:2,workshop_linked_to_invoice:1,
   active_invoice_linked_vouchers:8,reversed_vouchers:4,
   active_foreign_currency_vouchers:2,record_bytes:'130000'
  }]};
  if(sql.includes('FROM sync_events'))return {rows:[{
   event_sample_count:5,event_bytes:'25000',largest_event_bytes:18000
  }]};
  return {rows:[]};
 },release(){queries.push({sql:'RELEASE'});}})};
 const report=await readCentralFinancialReadiness(fake,'workspace-test');
 assert.equal(report.readOnly,true);
 assert.deepEqual(report.counts,{
  invoices:12,unpostedInvoices:3,unpostedWithPayment:2,
  unpostedReadyOrDelivered:1,workshopOrders:5,
  workshopOrdersWithMoney:2,workshopLinkedToInvoice:1,
  activeInvoiceLinkedVouchers:8,reversedVouchers:4,
  activeForeignCurrencyVouchers:2
 });
 assert.equal(report.traffic.averageEventBytes,5000);
 assert.equal(report.traffic.financialRecordBytes,130000);
 assert.deepEqual(queries.map(q=>q.sql.trim().split(/\s+/)[0]),
  ['BEGIN','SELECT','SELECT','COMMIT','RELEASE']);
 assert.match(queries[0].sql,/READ ONLY/);
 assert.match(queries[2].sql,/LIMIT 200/);
 assert.doesNotMatch(JSON.stringify(report),/"customerName"\s*:|"partyId"\s*:|"invoiceNumber"\s*:/);
});
test('failed readiness query rolls back and never authorizes a financial write',async()=>{
 const commands=[];
 const pool={connect:async()=>({query:async(sql)=>{
   commands.push(sql);
   if(sql.includes('FROM sync_records'))throw Error('mock unavailable');
   return {rows:[]};
 },release(){commands.push('RELEASE');}})};
 await assert.rejects(readCentralFinancialReadiness(pool,'abc'),/mock unavailable/);
 assert.ok(commands.includes('ROLLBACK'));
 assert.equal(commands.at(-1),'RELEASE');
});
