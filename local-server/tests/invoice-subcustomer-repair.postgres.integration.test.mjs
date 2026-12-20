import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {runSubCustomerRepair} from '../invoice-subcustomer-repair.mjs';

test('real PostgreSQL: verified stale ownership repair advances only invoice version and cannot replay', {skip:!process.env.TEST_DATABASE_URL},async()=>{
 const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:2});
 const workspace='ci-subcustomer-'+crypto.randomUUID();
 const parent={id:'p',code:'CUST-0200',name:'Parent',type:'customer',balance:100};
 const child={id:'s',code:'SUB-0200',name:'Child',type:'customer',isSubCustomer:true,parentPartyId:'p',balance:850};
 const before={id:'sale',invoiceNumber:'INV-00000777',customerId:'p',counterpartyId:'p',counterpartyType:'customer',
  isAccountingPosted:true,isOfficial:true,postedAt:'2026-12-01T12:00:00Z',date:'2026-12-01',
  subCustomerId:'s',subCustomerName:'Child',subCustomerPhone:'123',customCustomerText:'Child',
  totalAmount:510,subtotal:510,baseTotalAmount:510,paidAmount:0,basePaidAmount:0,remainingAmount:510,
  currency:'ILS',exchangeRate:1,paymentMethod:'credit',items:[{itemId:'paper',quantity:1,unitPrice:510,total:510}]};
 const after={...before,customCustomerText:'',statusHistory:[{id:'revision-clear',revisionChanges:{subCustomerId:{previous:'s',current:null}}}]};
 const change=(entity,id,version,value)=>({entity,id,version,value});
 const first=[change('invoices','sale',1,before),change('parties','p',1,parent),change('parties','s',1,child)];
 const second=[change('invoices','sale',2,after),change('parties','p',2,{...parent,balance:610}),change('parties','s',2,{...child,balance:340})];
 const records=async()=>(await pool.query('SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 ORDER BY entity,record_id',[workspace])).rows;
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id,next_sequence,next_invoice) VALUES($1,2,777)',[workspace]);
  for(const c of [...second,change('inventory','paper',1,{id:'paper',code:'PRI-00099',category:'print_raw',name:'Paper',stockQuantity:19}),change('stockMovements','original-stock',1,{id:'original-stock',referenceId:'sale',quantity:1}),change('journalEntries','original-journal',1,{id:'original-journal',referenceId:'sale',referenceType:'pos_invoice',lines:[{accountCode:'1201',debit:510,credit:0},{accountCode:'4101',debit:0,credit:510}]})])
   await pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,$4,$5)',[workspace,c.entity,c.id,c.version,c.value]);
  for(const [seq,id,changes] of [[1,'create',first],[2,'clear',second]])
   await pool.query('INSERT INTO sync_events(workspace,sequence,command_id,changes) VALUES($1,$2,$3,$4)',[workspace,seq,id,JSON.stringify(changes)]);
  await pool.query('INSERT INTO sync_invoice_revision_requests(workspace,request_id,invoice_id,request_fingerprint,actor_id,receipt) VALUES($1,$2,$3,$4,$5,$6)',[workspace,'clear','sale','fixture','admin',JSON.stringify({commandId:'clear',changes:second})]);
  const start=await records();
  const preview=await runSubCustomerRepair(pool,{workspace});
  assert.equal(preview.results[0].status,'VERIFIED');assert.deepEqual(await records(),start);
  await assert.rejects(runSubCustomerRepair(pool,{workspace,apply:true}),/REQUIRES_SYNC_AND_LOCAL_APPROVAL/);
  process.env.SUBCUSTOMER_REPAIR_ALL_DEVICES_SYNCED='YES';
  process.env.SUBCUSTOMER_REPAIR_APPROVAL='VERIFIED-ONLY';
  const applied=await runSubCustomerRepair(pool,{workspace,apply:true});
  assert.equal(applied.results[0].status,'APPLIED');
  const end=await records(),inv=end.find(r=>r.entity==='invoices');
  assert.equal(Number(inv.version),3);assert.equal(inv.value.subCustomerId,undefined);
  assert.equal(inv.value.totalAmount,510);
  assert.deepEqual(end.filter(r=>r.entity!=='invoices'),start.filter(r=>r.entity!=='invoices'));
  assert.equal((await runSubCustomerRepair(pool,{workspace,apply:true})).results.length,0);
  assert.deepEqual(await records(),end);
  const event=(await pool.query('SELECT changes FROM sync_events WHERE workspace=$1 ORDER BY sequence DESC LIMIT 1',[workspace])).rows[0];
  assert.deepEqual(event.changes.map(c=>c.entity),['invoices']);
 }finally{
  delete process.env.SUBCUSTOMER_REPAIR_ALL_DEVICES_SYNCED;
  delete process.env.SUBCUSTOMER_REPAIR_APPROVAL;
  for(const table of ['sync_invoice_revision_requests','sync_telegram_outbox','sync_events','sync_commands','sync_records','sync_workspaces']){
   await pool.query('DELETE FROM '+table+' WHERE '+(table==='sync_workspaces'?'id':'workspace')+'=$1',[workspace]).catch(()=>{});
  }
  await pool.end();
 }
});
