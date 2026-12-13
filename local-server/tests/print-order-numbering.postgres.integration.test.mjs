import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
const url=process.env.TEST_DATABASE_URL;
const record=(entity,id,value,expectedVersion=0)=>({entity,id,value,expectedVersion});
const ticket=(id,orderNumber)=>({id,orderNumber,createdAt:'2026-12-13',
 customerId:'party1',customerName:'Customer',status:'design',
 items:[{itemId:'sku1',itemName:'Printed poster'}],
 totalPrice:0,depositPaid:0,remainingBalance:0,unitCost:0});
test('REAL PostgreSQL: two devices with offline print orders get distinct, permanent server JOB serials without any accounting effects',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:5});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='ci-print-serial-'+crypto.randomUUID(),service=new SyncService(pool);
  const push=(commandId,changes)=>service.push(workspace,{id:commandId,workspaceId:workspace,changes});
  const legacyId='job-legacy-01';
  await push('seed-existing-old-print',[
   record('printOrders',legacyId,ticket(legacyId,'JOB-2026-0041'))
  ]);
  const A='job-'+crypto.randomUUID(),B='job-'+crypto.randomUUID();
  const commandA={id:'create-job-'+crypto.randomUUID(),workspaceId:workspace,
    changes:[record('printOrders',A,ticket(A,'TEMP-JOB-'+A))]};
  const commandB={id:'create-job-'+crypto.randomUUID(),workspaceId:workspace,
    changes:[record('printOrders',B,ticket(B,'TEMP-JOB-'+B))]};
  const head=await service.head(workspace);
  // Both commands may originate offline and reach PostgreSQL simultaneously.
  const [first,second]=await Promise.all([
    service.push(workspace,commandA),service.push(workspace,commandB)
  ]);
  const a=first.changes.find(c=>c.entity==='printOrders').value,
    b=second.changes.find(c=>c.entity==='printOrders').value;
  assert.equal(a.id,A);assert.equal(b.id,B);
  assert.deepEqual([a.orderNumber,b.orderNumber].sort(),
    ['JOB-2026-0042','JOB-2026-0043']);
  assert.equal(a.tempOrderNumber,'TEMP-JOB-'+A);
  assert.equal(b.tempOrderNumber,'TEMP-JOB-'+B);
  assert.equal(a.isOfficial,true);assert.equal(b.isOfficial,true);
  assert.deepEqual(await service.push(workspace,commandA),
    JSON.parse(JSON.stringify(first)),'same offline command can be retried without new number');
  assert.equal(await service.head(workspace),head+2);
  assert.equal((await pool.query(
   'SELECT COUNT(*)::int AS n FROM print_order_claims WHERE workspace=$1',
   [workspace])).rows[0].n,3);
  const rows=(await service.bootstrap(workspace)).records;
  assert.equal(rows.filter(r=>r.entity==='printOrders').length,3);
  assert.equal(rows.filter(r=>[
    'invoices','journalEntries','vouchers','treasuries','stockMovements'
  ].includes(r.entity)).length,0);
  await assert.rejects(push('try-recycled-job-number',[
   record('printOrders','job-invalid',ticket('job-invalid','JOB-2026-0042'))
  ]),/PRINT_ORDER_NUMBER_CONFLICT_REVIEW_REQUIRED/);
  await push('delete-nonfinancial-job',[
   record('printOrders',A,null,1)
  ]);
  const C='job-'+crypto.randomUUID();
  const third=await push('create-job-next',[
   record('printOrders',C,ticket(C,'TEMP-JOB-'+C))
  ]);
  assert.equal(third.changes[0].value.orderNumber,'JOB-2026-0044',
    'deleted printed numbers remain permanently claimed');
  assert.equal((await pool.query(
   'SELECT count(*)::int AS n FROM print_order_claims WHERE workspace=$1',
   [workspace])).rows[0].n,4);
 }finally{await pool.end();}
});
