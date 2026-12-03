import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {buildTreasuryTransferPosting,treasuryTransferCommandId} from '../treasury-transfer-builder.compiled.mjs';
const url=process.env.TEST_DATABASE_URL;
const make=(id,sourceTreasuryId,destTreasuryId,amount,currencyCode='ILS',exchangeRate=1)=>({id,operationType:'transfer',sourceTreasuryId,destTreasuryId,amount,currencyCode,exchangeRate,date:'2026-12-03',now:'2026-12-03T10:00:00Z'});
const a=(code,balance)=>({id:'a'+code,code,name:code,type:'asset',balance});
const t=(id,accountCode,type,balance,ils,usd=0)=>({id,accountCode,type,name:id,status:'active',isDefault:id==='treasury-cash-main',balance,currencyBalances:{ILS:ils,USD:usd},transactions:usd?[{id:"opening-"+id,type:"deposit",currency:"USD",amount:usd,baseAmount:balance-ils}]:[]});
const cash=t('treasury-cash-main','CASH-1101','cash_box',1700,1000,200),bank=t('bank-a','CASH-1102','bank_account',500,500),other=t('bank-b','CASH-1103','bank_app',200,200);
const fixture=()=>({treasuries:[cash,bank,other].map(value=>({id:value.id,value,version:1})),accounts:[a('1101',1700),a('1102',700)].map(value=>({id:value.id,value,version:1})),journalEntries:[]});
test('treasury transfer updates control accounts and original currency, not other currencies',()=>{
 const rows=fixture(),r=make('trf-one',cash.id,bank.id,100,'USD',3.5),changes=buildTreasuryTransferPosting(rows,r);
 const get=(e,id)=>changes.find(c=>c.entity===e&&c.id===id)?.value;
 assert.equal(get('treasuries',cash.id).currencyBalances.USD,100);
 assert.equal(get('treasuries',bank.id).currencyBalances.USD,100);
 assert.equal(get('treasuries',cash.id).currencyBalances.ILS,1000);
 assert.equal(get('accounts','a1101').balance,1350);
 assert.equal(get('accounts','a1102').balance,1050);
 assert.deepEqual(get('journalEntries','je-trf-one').lines.map(l=>[l.accountCode,l.debit,l.credit]),[['1102',350,0],['1101',0,350]]);
 assert.equal(rows.treasuries[0].value.balance,1700);
});
test('bank to bank keeps combined GL unchanged and both movements present',()=>{
 const changes=buildTreasuryTransferPosting(fixture(),make('trf-bank',bank.id,other.id,50));
 assert.equal(changes.length,3);assert.equal(changes.filter(c=>c.entity==='accounts').length,0);
 assert.deepEqual(changes.find(c=>c.entity==='journalEntries').value.lines.map(l=>[l.accountCode,l.debit,l.credit]),[['1102',50,0],['1102',0,50]]);
});
test('invalid transfer requests fail before a bundle exists',()=>{
 for(const r of [make('trf-bad',cash.id,bank.id,1001),make('trf-bad',cash.id,cash.id,1),make('trf-bad',cash.id,bank.id,1,'ILS',2),make('trf-bad',cash.id,bank.id,1.001),make('trf-bad',cash.id,bank.id,1,'USD',0)])assert.throws(()=>buildTreasuryTransferPosting(fixture(),r));
});
test('PostgreSQL treasury transfer, original currency, bank-to-bank, replay and rejected tampering',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),svc=new SyncService(pool),w='ci-treasury-transfer-'+crypto.randomUUID();
 const records=async()=>(await svc.bootstrap(w)).records;
 const build=async(r)=>{const rows={};for(const v of await records())(rows[v.entity]??=[]).push(v);return {id:treasuryTransferCommandId(r),workspaceId:w,changes:buildTreasuryTransferPosting(rows,r).map(c=>({...c,expectedVersion:rows[c.entity]?.find(v=>v.id===c.id)?.version??0}))}};
 const get=async(e,id)=>(await records()).find(v=>v.entity===e&&v.id===id)?.value;
 const post=async r=>{const cmd=await build(r);const receipt=await svc.push(w,cmd);assert.deepEqual(await svc.push(w,cmd),receipt)};
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
  for(const [e,rows] of Object.entries(fixture()))for(const row of rows)await pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,e,row.id,row.value]);
  const r=make('trf-one',cash.id,bank.id,100,'USD',3.5);
  const forged=await build(r);forged.changes.find(c=>c.entity==='accounts').value.balance=0;
  await assert.rejects(svc.push(w,forged),/TREASURY_TRANSFER_EFFECT_MISMATCH/);
  assert.equal((await get('treasuries',cash.id)).balance,1700);
  await post(r);
  assert.equal((await get('accounts','a1101')).balance,1350);
  assert.equal((await get('accounts','a1102')).balance,1050);
  await post(make('trf-bank',bank.id,other.id,100));
  assert.equal((await get('accounts','a1102')).balance,1050);
  assert.equal((await get('treasuries',bank.id)).balance,750);
  assert.equal((await get('treasuries',other.id)).balance,300);
  assert.equal((await get('treasuries',cash.id)).currencyBalances.USD,100);
  assert.equal((await get('treasuries',bank.id)).currencyBalances.USD,100);
  const old=await build(make('trf-old',other.id,cash.id,25));
  await assert.rejects(svc.push(w,{...old,id:'legacy-transfer',changes:old.changes.filter(c=>c.entity==='journalEntries')}),/TREASURY_TRANSFER_REQUIRES_ATOMIC_CLIENT/);
  await assert.rejects(svc.push(w,{...old,id:'legacy-treasury-leg',changes:old.changes.filter(c=>c.entity==='treasuries').slice(0,1)}),/TREASURY_TRANSFER_REQUIRES_ATOMIC_CLIENT/);
  const final=await records(),journals=final.filter(c=>c.entity==='journalEntries');
  assert.equal(journals.length,2);assert.ok(journals.every(c=>c.value.lines.reduce((s,l)=>s+l.debit-l.credit,0)===0));
  assert.equal(final.filter(c=>c.entity==='treasuries').reduce((s,c)=>s+c.value.transactions.filter(t=>t.referenceType==="transfer").length,0),4);
  console.log('TREASURY_TRANSFER_PG_VERIFIED',JSON.stringify({cash:1350,banks:1050,total:2400,journals:2,legs:4,atomicRollback:true,idempotent:true}));
 }finally{await pool.end()}
});
