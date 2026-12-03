import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import {allocateVoucherNumber} from '../voucher-numbering.mjs';
const url=process.env.TEST_DATABASE_URL;
test('continuous official receipt and payment sequences reserve old journal numbers and exclude embedded payments',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url});
 const w='voucher-sequence-'+crypto.randomUUID(),c=await pool.connect();
 try{
  await c.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await c.query('BEGIN');
  await c.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
  await c.query('SELECT id FROM sync_workspaces WHERE id=$1 FOR UPDATE',[w]);
  const seed=(entity,id,value)=>c.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,entity,id,value]);
  await seed('vouchers','r1',{voucherNumber:'RCT-2026-0014'});
  await seed('vouchers','r2',{voucherNumber:'RCT-2025-0002'});
  await seed('vouchers','p1',{voucherNumber:'PAY-2026-0007'});
  await seed('vouchers','internal',{voucherNumber:'PAY-PUR-99999999-C'});
  await seed('journalEntries','old',{entryNumber:'JE-RCT-2026-0018'});
  assert.equal(await allocateVoucherNumber(c,w,'RCT'),'RCT-00000019');
  assert.equal(await allocateVoucherNumber(c,w,'PAY'),'PAY-00000008');
  await seed('vouchers','new',{voucherNumber:'RCT-00000019'});
  assert.equal(await allocateVoucherNumber(c,w,'RCT'),'RCT-00000020');
 }finally{await c.query('ROLLBACK');c.release();await pool.end()}
});