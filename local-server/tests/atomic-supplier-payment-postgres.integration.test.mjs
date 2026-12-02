import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
const url=process.env.TEST_DATABASE_URL;
test('isolated PostgreSQL: supplier discount posts voucher, treasury, AP, earned discount and journal atomically',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),w='ci-supplier-settlement-'+crypto.randomUUID(),svc=new SyncService(pool);
 const seed=(entity,value)=>pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,entity,value.id,value]);
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
  await seed('parties',{id:'supplier',type:'supplier',name:'Supplier',code:'SUP-0001',balance:-1000});
  await seed('treasuries',{id:'bank',name:'Bank',type:'bank_account',accountCode:'CASH-1102',status:'active',balance:2000,currencyBalances:{ILS:2000},transactions:[]});
  await seed('accounts',{id:'liquid',code:'1102',name:'Bank',type:'asset',balance:2000});
  await seed('accounts',{id:'ap',code:'2101',name:'Payable',type:'liability',balance:1000});
  const v={id:'payment',voucherNumber:'AUTO-PAYMENT',type:'payment',partyType:'supplier',date:'2026-12-02',partyId:'supplier',partyName:'Supplier',accountCode:'2101',treasuryAccountCode:'CASH-1102',paymentMethod:'bank_transfer',currency:'ILS',currencySymbol:'₪',exchangeRate:1,amount:950,baseAmount:950,discountAmount:50,baseDiscountAmount:50};
  const cmd={id:'payment-command',workspaceId:w,changes:[{entity:'vouchers',id:v.id,expectedVersion:0,value:v}]};
  const receipt=await svc.push(w,cmd);
  assert.equal(receipt.changes.find(x=>x.entity==='vouchers').value.voucherNumber,'PAY-2026-0001');
  assert.equal(receipt.changes.find(x=>x.entity==='parties').value.balance,0);
  assert.equal(receipt.changes.find(x=>x.entity==='treasuries').value.balance,1050);
  assert.equal(receipt.changes.find(x=>x.value?.code==='4299').value.balance,50);
  assert.deepEqual(await svc.push(w,cmd),receipt);
  const stale={...cmd,id:'extra-command',changes:[{entity:'vouchers',id:'extra',expectedVersion:0,value:{...v,id:'extra'}}]};
  await assert.rejects(svc.push(w,stale),/PAYMENT_DISCOUNT_EXCEEDS_PAYABLE/);
  const records=(await svc.bootstrap(w)).records;
  assert.equal(records.filter(x=>x.entity==='vouchers').length,1);
  assert.equal(records.filter(x=>x.entity==='journalEntries').length,1);
 }finally{await pool.end()}
});
