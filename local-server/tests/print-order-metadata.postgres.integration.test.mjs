import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';

const url=process.env.TEST_DATABASE_URL;
const record=(entity,id,value,expectedVersion=0)=>({entity,id,value,expectedVersion});
test('REAL PostgreSQL: a standalone workshop job uses one immutable local identity with NO independent financial effects',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='ci-print-metadata-'+crypto.randomUUID(),service=new SyncService(pool);
  const push=(id,changes)=>service.push(workspace,{id,workspaceId:workspace,changes});
  const order={id:'job-aaaa0000-0000-4000-8000-000000000001',
   orderNumber:'JOB-2026-0041',createdAt:'2026-12-13',
   customerId:'party-one',customerName:'Customer',
   totalPrice:0,depositPaid:0,remainingBalance:0,unitCost:0,
   status:'design',items:[{itemId:'paper1',itemName:'Printed poster'}]};
  const seed=await push('create-job',[record('printOrders',order.id,order)]);
  assert.deepEqual(await push('create-job',[record('printOrders',order.id,order)]),
    JSON.parse(JSON.stringify(seed)));
  assert.equal(seed.changes.length,1);
  const rows=(await service.bootstrap(workspace)).records;
  assert.equal(rows.filter(r=>r.entity==='printOrders').length,1);
  assert.equal(rows.filter(r=>['vouchers','journalEntries','stockMovements','treasuries'].includes(r.entity)).length,0);
  assert.equal(rows.find(r=>r.id===order.id).value.orderNumber,order.orderNumber);
  const head=await service.head(workspace);
  await assert.rejects(push('different-id-same-job-number',[
   record('printOrders','job-aaaa0000-0000-4000-8000-000000000002',{
     ...order,id:'job-aaaa0000-0000-4000-8000-000000000002'
   })
  ]),/PRINT_ORDER_NUMBER_CONFLICT_REVIEW_REQUIRED/);
  await assert.rejects(push('manual-cash-deposit',[
   record('printOrders',order.id,{...order,depositPaid:40},1)
  ]),/PRINT_ORDER_FINANCIAL_UPDATE_REQUIRES_ATOMIC_SERVER/);
  await assert.rejects(push('new-financial-order',[
   record('printOrders','job-aaaa0000-0000-4000-8000-000000000003',{
     ...order,id:'job-aaaa0000-0000-4000-8000-000000000003',
     orderNumber:'JOB-2026-0042',remainingBalance:80
   })
  ]),/PRINT_ORDER_FINANCIAL_POSTING_REQUIRES_ATOMIC_SERVER/);
  assert.equal(await service.head(workspace),head,'rejected print-order accounting edits never create an event');
  const changed=await push('edit-workshop-status',[
   record('printOrders',order.id,{...order,status:'printing',notes:'Ready to print'},1)
  ]);
  assert.equal(changed.changes[0].version,2);
  assert.equal(changed.changes[0].value.depositPaid,0);
  assert.equal((await service.bootstrap(workspace)).records.filter(r=>r.entity==='printOrders').length,1);
 }finally{await pool.end();}
});
