import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {runOneCaseCustomerCardRepair,COMMAND_ID}
 from '../one-case-customer-card-repair.mjs';

test('real PostgreSQL: one versioned card-only sync correction, immutable ledger and replay safety',
 {skip:!process.env.TEST_DATABASE_URL},async()=>{
 const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:4});
 const workspace='ci-one-card-'+crypto.randomUUID();
 const pid='pt-test-customer',iid='inv-test-original',docId='clear-test-source';
 const seed=async(entity,id,value,version=1)=>pool.query(
  'INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,$4,$5)',
  [workspace,entity,id,version,value]);
 const query=async(entity,id)=>(await pool.query(
  'SELECT version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',
  [workspace,entity,id])).rows[0];
 const v=(id,total)=>({
  id,invoiceNumber:id===iid?'INV-00001178':'INV-OTHER',
  customerId:pid,counterpartyType:'customer',isOfficial:true,
  isAccountingPosted:true,baseTotalAmount:total,totalAmount:total,
  remainingAmount:total,baseRemainingAmount:total,
  paidAmount:0,basePaidAmount:0,cashPaidAmount:0,bankPaidAmount:0,
  exchangeRate:1,currency:'ILS',paymentMethod:'credit',items:[]
 });
 const journal=(id,referenceId,referenceType,lines,other={})=>({
  id,date:'2026-12-14',referenceId,referenceType,lines,...other
 });
 const events=[
  {sequence:1,commandId:'create-pt',changes:[{entity:'parties',id:pid,version:1,value:{balance:-342}}]},
  {sequence:2,commandId:'original-inv',changes:[{entity:'invoices',id:iid,version:1,value:{totalAmount:900}}]},
  {sequence:3,commandId:'corrected-inv',changes:[{entity:'invoices',id:iid,version:2,value:{totalAmount:540}}]},
  {sequence:4,commandId:'clearing',changes:[
    {entity:'journalEntries',id:'j-clear',version:1,value:{}},
    {entity:'parties',id:pid,version:20,value:{balance:-5876}}]},
  {sequence:5,commandId:'subsequent-invoices',changes:[{entity:'parties',id:pid,version:62,value:{balance:4718}}]}
 ];
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id,next_sequence,next_invoice) VALUES($1,5,100)',[workspace]);
  await seed('parties',pid,{
   id:pid,code:'CUST-0023',name:'Synthetic test party',type:'customer',
   balance:4718,openingBalance:342,openingBalanceType:'credit',
   openingBalanceDate:'2026-10-01'
  },62);
  await seed('accounts','ar',{id:'ar',code:'1201',name:'AR',type:'asset',balance:5258});
  const amounts=[540,...Array.from({length:36},()=>280),514];
  for(let i=0;i<38;i++){
   const id=i===0?iid:'inv-'+i;
   await seed('invoices',id,v(id,amounts[i]),i===0?2:1);
   await seed('journalEntries','j-'+id,journal('j-'+id,id,'pos_invoice',[
    {accountCode:'1201',counterpartyId:pid,debit:amounts[i],credit:0},
    {accountCode:'4101',debit:0,credit:amounts[i]}
   ]));
  }
  await seed('debtClearings',docId,{
   id:docId,partyId:pid,amount:5534,status:'posted'
  });
  await seed('journalEntries','j-clear',journal('j-clear',docId,'clearance',[
   {accountCode:'1201',counterpartyId:pid,debit:0,credit:5534},
   {accountCode:'2190',debit:5534,credit:0}
  ]));
  await seed('journalEntries','j-opening',journal('j-opening','opening-2026','party_opening',[
   {accountCode:'1201',counterpartyId:pid,debit:0,credit:342},
   {accountCode:'3190',debit:342,credit:0}
  ],{
   partyOpeningVersion:1,openingSources:[
    {type:'customer',partyId:pid,signedMinor:-34200}
   ]
  }));
  for(const e of events)await pool.query(
   'INSERT INTO sync_events(workspace,sequence,command_id,changes) VALUES($1,$2,$3,$4)',
   [workspace,e.sequence,e.commandId,JSON.stringify(e.changes)]);
  const initial=await runOneCaseCustomerCardRepair(pool,{workspace,apply:false});
  assert.deepEqual({
   status:initial.status,old:initial.currentCard,after:initial.provenLedgerCard,
   delta:initial.cardOnlyDelta,readOnly:initial.readOnly
  },{status:'PREVIEW',old:4718,after:5258,delta:540,readOnly:true});
  assert.equal((await query('parties',pid)).value.balance,4718);
  assert.equal((await query('accounts','ar')).value.balance,5258);
  await assert.rejects(runOneCaseCustomerCardRepair(pool,{workspace,apply:true}),
   /LOCAL_OPERATOR_APPROVAL_REQUIRED/);
  process.env.CARD_CORRECTION_APPROVAL='APPROVE-INV-00001178-540';
  process.env.CARD_CORRECTION_ALL_DEVICES_SYNCED='YES';
  const applied=await runOneCaseCustomerCardRepair(pool,{workspace,apply:true});
  assert.equal(applied.status,'APPLIED');
  assert.equal(applied.syncEventPublished,true);
  const corrected=await query('parties',pid);
  assert.equal(Number(corrected.version),63);
  assert.equal(corrected.value.balance,5258);
  assert.equal(corrected.value.balanceReconciliations.at(-1).id,COMMAND_ID);
  assert.equal((await query('accounts','ar')).value.balance,5258);
  assert.equal((await query('invoices',iid)).value.totalAmount,540);
  const types=(await pool.query(
   'SELECT entity,count(*)::int AS n FROM sync_records WHERE workspace=$1 GROUP BY entity',
   [workspace])).rows;
  assert.equal(types.find(x=>x.entity==='journalEntries').n,40);
  assert.equal(types.find(x=>x.entity==='vouchers'),undefined);
  assert.equal(types.find(x=>x.entity==='stockMovements'),undefined);
  assert.equal((await pool.query(
   'SELECT count(*)::int AS n FROM sync_commands WHERE workspace=$1 AND command_id=$2',
   [workspace,COMMAND_ID])).rows[0].n,1);
  const after=await runOneCaseCustomerCardRepair(pool,{workspace,apply:true});
  assert.equal(after.status,'ALREADY_APPLIED');
  assert.equal(Number((await query('parties',pid)).version),63);
  const last=(await pool.query(
   'SELECT sequence,changes FROM sync_events WHERE workspace=$1 ORDER BY sequence DESC LIMIT 1',
   [workspace])).rows[0];
  assert.equal(Number(last.sequence),6);
  assert.equal(last.changes.length,1);
  assert.equal(last.changes[0].entity,'parties');
  assert.equal(last.changes[0].value.balance,5258);
 }finally{
  delete process.env.CARD_CORRECTION_APPROVAL;
  delete process.env.CARD_CORRECTION_ALL_DEVICES_SYNCED;
  await pool.query('DELETE FROM sync_events WHERE workspace=$1',[workspace]).catch(()=>{});
  await pool.query('DELETE FROM sync_commands WHERE workspace=$1',[workspace]).catch(()=>{});
  await pool.query('DELETE FROM sync_records WHERE workspace=$1',[workspace]).catch(()=>{});
  await pool.query('DELETE FROM sync_workspaces WHERE id=$1',[workspace]).catch(()=>{});
  await pool.end();
 }
});
