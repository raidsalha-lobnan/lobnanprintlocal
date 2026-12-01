import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
const url=process.env.TEST_DATABASE_URL;
test('real PostgreSQL: concurrent invoice allocation, retry safety, and rollback', {skip:!url}, async()=>{
 const pool=new pg.Pool({connectionString:url,max:10});
 try {
  const ddl=await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8');
  await pool.query(ddl);
  const workspace='ci-'+crypto.randomUUID();
  const svc=new SyncService(pool);
  const make=(i)=>({id:'command-'+i,workspaceId:workspace,changes:[{entity:'invoices',id:'invoice-'+i,expectedVersion:0,value:{id:'invoice-'+i,invoiceNumber:'TEMP-'+i}}]});
  const commands=Array.from({length:15},(_,i)=>make(i));
  const receipts=await Promise.all(commands.map(c=>svc.push(workspace,c)));
  const numbers=receipts.map(r=>r.changes[0].value.invoiceNumber);
  assert.equal(new Set(numbers).size,15,'no duplicate official invoice numbers');
  assert.deepEqual([...numbers].sort(),Array.from({length:15},(_,i)=>'INV-'+String(i+1).padStart(8,'0')),'gap-free allocation');
  assert.equal(await svc.head(workspace),15);
  assert.deepEqual(await svc.push(workspace,commands[0]),receipts[0],'re-sending command does not create a second invoice');
  assert.equal(await svc.head(workspace),15,'retry does not advance event cursor');
  const bad={id:'failing-transaction',workspaceId:workspace,changes:[
   {entity:'parties',id:'not-committed',expectedVersion:0,value:{id:'not-committed',code:'CUST-CI-ROLLBACK',name:'Transient'}},
   {entity:'invoices',id:'invoice-0',expectedVersion:0,value:{id:'invoice-0',invoiceNumber:'TEMP-stale'}}
  ]};
  await assert.rejects(svc.push(workspace,bad),e=>e.message==='VERSION_CONFLICT');
  assert.equal(await svc.head(workspace),15,'failed transaction cannot advance cursor');
  const snap=await svc.bootstrap(workspace);
  assert.equal(snap.records.some(r=>r.id==='not-committed'),false,'failed transaction rolls back all rows');
  assert.equal(snap.cursor.sequence,15);
  assert.equal((await svc.pull(workspace,0,100)).length,15);
 } finally {await pool.end();}
});

test('real PostgreSQL: purchase numbers share a central lock with sales; retries and rollback preserve claims', {skip:!url}, async()=>{
 const pool=new pg.Pool({connectionString:url,max:10});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='ci-purchase-number-'+crypto.randomUUID();
  const svc=new SyncService(pool);
  // This fixture exists only in the isolated CI database, never production.
  await pool.query('INSERT INTO sync_workspaces(id,next_invoice) VALUES($1,906)',[workspace]);
  const make=i=>{
   const id='pur-'+i,n='TEMP-PUR-'+id;
   return {id:'purchase-'+i,workspaceId:workspace,changes:[
    {entity:'purchases',id,expectedVersion:0,value:{id,invoiceNumber:n,totalAmount:10,paidAmount:0}},
    {entity:'journalEntries',id:'je-'+id,expectedVersion:0,value:{id:'je-'+id,entryNumber:'JE-'+n,referenceType:'purchase',referenceId:id,description:'Purchase '+n,lines:[{accountCode:'1302',debit:10,credit:0},{accountCode:'2101',debit:0,credit:10}]}},
    {entity:'stockMovements',id:'sm-'+id+'-sku',expectedVersion:0,value:{id:'sm-'+id+'-sku',referenceType:'purchase',referenceNumber:n,itemId:'sku',type:'in_purchase',quantity:1}}
   ]};
  };
  const sale={id:'new-sale',workspaceId:workspace,changes:[{entity:'invoices',id:'sale',expectedVersion:0,value:{id:'sale',invoiceNumber:'TEMP-sale'}}]};
  const cmds=Array.from({length:8},(_,i)=>make(i));
  const [salesReceipt,...receipts]=await Promise.all([svc.push(workspace,sale),...cmds.map(c=>svc.push(workspace,c))]);
  assert.equal(salesReceipt.changes[0].value.invoiceNumber,'INV-00000907');
  const numbers=receipts.map(r=>r.changes.find(c=>c.entity==='purchases').value.invoiceNumber);
  assert.deepEqual([...numbers].sort(),Array.from({length:8},(_,i)=>'PUR-'+String(i+1).padStart(8,'0')));
  for(const [i,r] of receipts.entries()){
   const doc=r.changes.find(c=>c.entity==='purchases').value;
   const journal=r.changes.find(c=>c.entity==='journalEntries').value;
   const movement=r.changes.find(c=>c.entity==='stockMovements').value;
   assert.equal(journal.referenceId,doc.id);assert.equal(journal.entryNumber,'JE-'+doc.invoiceNumber);
   assert.equal(movement.referenceId,doc.id);assert.equal(movement.referenceNumber,doc.invoiceNumber);
   assert.deepEqual(await svc.push(workspace,cmds[i]),r);
  }
  const bad=make('bad');bad.changes[1].expectedVersion=1;
  await assert.rejects(svc.push(workspace,bad));
  const next=await svc.push(workspace,make('next'));
  assert.equal(next.changes.find(c=>c.entity==='purchases').value.invoiceNumber,'PUR-00000009');
  const claimRows=await pool.query("SELECT invoice_number,invoice_id FROM invoice_claims WHERE workspace=$1",[workspace]);
  assert.equal(claimRows.rows.length,10);assert.ok(!claimRows.rows.some(c=>c.invoice_id==='pur-bad'));
  const snapshot=await svc.bootstrap(workspace);
  assert.equal(snapshot.records.filter(r=>r.entity==='purchases').length,9);
 }finally{await pool.end();}
});
