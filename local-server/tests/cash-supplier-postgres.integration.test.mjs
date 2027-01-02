import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {ensureCashSupplier} from '../ensure-cash-supplier.mjs';
const url=process.env.TEST_DATABASE_URL;
test('real PostgreSQL: cash defaults are first, idempotent and do not alter vendor balances',
 {skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const service=new SyncService(pool),w='cash-party-defaults-'+crypto.randomUUID();
  const push=(id,changes,actor=null)=>service.push(w,{id,workspaceId:w,changes},actor);
  const unseeded='cash-unseeded-'+crypto.randomUUID();
  const fake=(id,value)=>service.push(unseeded,{id,workspaceId:unseeded,changes:[
    {entity:'parties',id:value.id,expectedVersion:0,value}]},null);
  await assert.rejects(fake('fake-customer',{id:'pt-cust-1',code:'CUST-0001',
    name:'زبون نقدي',type:'customer',balance:0,openingBalance:0}),/CASH_CUSTOMER_SERVER_ONLY/);
  await assert.rejects(fake('fake-supplier',{id:'pt-cash-supplier',code:'SUPP-0001',
    name:'مورد نقدي',type:'supplier',balance:0,openingBalance:0}),/CASH_SUPPLIER_SERVER_ONLY/);
  const fresh=await ensureCashSupplier(service,w);
  assert.equal(fresh.created,true);
  assert.equal(fresh.code,'SUPP-0001');
  assert.equal(fresh.customerId,'pt-cust-1');
  assert.equal((await ensureCashSupplier(service,w)).created,false);
  const original={id:'vendor',code:'SUPP-0002',name:'Existing vendor',type:'supplier',balance:-90};
  await push('seed-existing',[{entity:'parties',id:'vendor',expectedVersion:0,value:original}]);
  const child={id:'s1',code:'SUB-0001',type:'supplier',name:'Vendor A',
   isSubCustomer:true,parentPartyId:fresh.id,balance:0};
  await push('add-child',[{entity:'parties',id:child.id,expectedVersion:0,value:child}],'admin');
  await assert.rejects(push('duplicate-child',[{entity:'parties',id:'s2',expectedVersion:0,
   value:{...child,id:'s2',code:'SUB-0002'}}],'admin'),/SUB_SUPPLIER_ALREADY_EXISTS/);
  await assert.rejects(push('reserved-code',[{entity:'parties',id:'vendor-2',expectedVersion:0,
   value:{id:'vendor-2',code:'SUPP-0001',type:'supplier',name:'Other vendor',balance:0}}],'admin'),
   /CASH_SUPPLIER_CODE_RESERVED/);
  const rows=(await service.bootstrap(w)).records;
  assert.deepEqual(rows.find(r=>r.id==='vendor').value,original);
  assert.deepEqual(rows.find(r=>r.id===child.id).value,child);
  assert.equal(rows.find(r=>r.id===fresh.id).value.balance,0);
  assert.equal(rows.find(r=>r.id===fresh.customerId).value.code,'CUST-0001');
 }finally{await pool.end();}
});

test('real PostgreSQL: restart retains a cash supplier with exact posted AP balance, rejects mismatch without writes',
 {skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const service=new SyncService(pool),w='cash-party-restart-'+crypto.randomUUID();
  const fresh=await ensureCashSupplier(service,w);
  const approved={id:'posted-cash-clearing',referenceType:'clearance',referenceId:'clearing-fixture',
   lines:[{accountCode:'2101',counterpartyId:fresh.id,counterpartyType:'supplier',debit:250,credit:0},
    {accountCode:'1201',debit:0,credit:250}]};
  // Seed the durable result of a balanced earlier posting, not a new API write.
  await pool.query("UPDATE sync_records SET version=version+1,value=jsonb_set(value,'{balance}',to_jsonb(250::numeric)) WHERE workspace=$1 AND entity='parties' AND record_id=$2",[w,fresh.id]);
  await pool.query("INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,'journalEntries',$2,1,$3)",[w,approved.id,approved]);
  const before=(await service.bootstrap(w)).records;
  const again=await ensureCashSupplier(service,w);
  assert.equal(again.created,false);
  assert.deepEqual((await service.bootstrap(w)).records,before);
  await pool.query("UPDATE sync_records SET version=version+1,value=jsonb_set(value,'{balance}',to_jsonb(251::numeric)) WHERE workspace=$1 AND entity='parties' AND record_id=$2",[w,fresh.id]);
  const mismatched=(await service.bootstrap(w)).records;
  await assert.rejects(ensureCashSupplier(service,w),/CASH_SUPPLIER_BALANCE_EVIDENCE_REVIEW_REQUIRED/);
  assert.deepEqual((await service.bootstrap(w)).records,mismatched);
 }finally{await pool.end();}
});
