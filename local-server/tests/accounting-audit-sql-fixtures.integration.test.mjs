import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import pg from 'pg';

// Runs only in the existing CI test database. NEVER use a production database.
const url=process.env.TEST_DATABASE_URL;
test('read-only SQL audits distinguish unposted quotes, null tombstones and evidenced purchase payments', {skip:!url},async()=>{
 const u=new URL(url);
 const database=decodeURIComponent(u.pathname.slice(1));
 const isolatedCI=database==='ci';
 const isolatedFixture=database==='postgres' && Number(u.port)>1024 && u.port!=='5432';
 if(!(isolatedCI||isolatedFixture) ||
    !['127.0.0.1','localhost'].includes(u.hostname)){
  throw new Error('AUDIT_FIXTURES_REQUIRE_LOCAL_CI_TEST_DATABASE');
 }
 const client=new pg.Client({connectionString:url});
 await client.connect();
 try{
  const fixture=await fs.readFile(new URL('../../tests/fixtures/accounting-audit-valid.sql',import.meta.url),'utf8');
  // TEMP table shadows public.sync_records in this session; no production rows,
  // no persistent CI application data, and no synchronization side effects.
  assert.match(fixture,/CREATE TABLE sync_records/);
  await client.query(fixture.replace('CREATE TABLE sync_records','CREATE TEMP TABLE sync_records'));
  const audit=async(name)=>{
   const source=await fs.readFile(new URL('../../scripts/'+name,import.meta.url),'utf8');
   assert.match(source,/BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/);
   const sql=source.replace(/^\\pset[^\r\n]*\r?\n/gm,'');
   const result=await client.query(sql);
   return (Array.isArray(result)?result:[result]).flatMap(r=>r.rows||[]);
  };
  const count=(rows,label)=>{
   const matches=rows.filter(r=>Object.values(r)[0]===label);
   assert.equal(matches.length,1,'expected exactly one SQL result '+label);
   return Number(Object.values(matches[0])[1]);
  };
  const docHas=(rows,label)=>rows.filter(r=>Object.values(r)[0]===label);
  let a=await audit('accounting-integrity-audit.sql');
  let b=await audit('accounting-document-chain-audit.sql');
  assert.equal(count(a,'INVOICES_VS_REVENUE'),0);
  assert.equal(count(a,'UNPOSTED_NON_QUOTATION_INVOICES'),0);
  assert.equal(count(a,'QUOTATION_UNEXPECTED_LEDGER'),0);
  assert.equal(count(a,'VOUCHER_POSTING_MISMATCH'),0);
  assert.equal(count(a,'COUNT_VERIFIED_EMBEDDED_PURCHASE'),1);
  assert.equal(docHas(b,'MOVEMENT_MISSING_ITEM').length,0);
  assert.equal(docHas(b,'SALE_MOVEMENT_MISSING_INVOICE').length,0);
  // Real live defect must not be hidden by the tombstone rule.
  await client.query("INSERT INTO pg_temp.sync_records(workspace,entity,record_id,value) VALUES ('lobnan_main','stockMovements','live-missing',$1::jsonb)",[{itemId:'missing',quantity:1,type:'out_sale'}]);
  b=await audit('accounting-document-chain-audit.sql');
  assert.equal(docHas(b,'MOVEMENT_MISSING_ITEM').length,1);
  // Missing bank withdrawal must invalidate the immediate-purchase exception.
  await client.query("UPDATE pg_temp.sync_records SET value=jsonb_set(value,'{transactions}','[]'::jsonb) WHERE entity='treasuries' AND record_id='bank1'");
  a=await audit('accounting-integrity-audit.sql');
  assert.equal(count(a,'VOUCHER_POSTING_MISMATCH'),1);
  assert.equal(count(a,'COUNT_VERIFIED_EMBEDDED_PURCHASE'),0);
  // An unposted ordinary invoice stays reported; unlike an unposted QUO.
  await client.query("INSERT INTO pg_temp.sync_records(workspace,entity,record_id,value) VALUES ('lobnan_main','invoices','unposted',$1::jsonb)",[
   {invoiceNumber:'INV-UNPOSTED',isAccountingPosted:false,totalAmount:100,customerId:'cust1'}
  ]);
  a=await audit('accounting-integrity-audit.sql');
  assert.equal(count(a,'UNPOSTED_NON_QUOTATION_INVOICES'),1);
 }finally{
  try{await client.query('DROP TABLE IF EXISTS pg_temp.sync_records')}catch{}
  await client.end();
 }
});
