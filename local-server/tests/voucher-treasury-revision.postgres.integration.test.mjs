import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import {SyncService} from '../sync-service.mjs';
import {resolveAccess} from '../access-policy.mjs';
import {reverseStandaloneVoucher} from '../standalone-voucher-reversal.mjs';
import {reviseVoucherTreasury} from '../voucher-treasury-revision.mjs';

const url=process.env.TEST_DATABASE_URL;
const record=(entity,id,value,expectedVersion=0)=>({entity,id,value,expectedVersion});
for(const type of ['receipt','payment'])test('REAL PostgreSQL treasury correction '+type+' is atomic, versioned and idempotent',{skip:!url},async()=>{
 const {default:pg}=await import('pg');
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='ci-vtr-'+type+'-'+crypto.randomUUID(),svc=new SyncService(pool);
  const push=(id,changes)=>svc.push(workspace,{id,workspaceId:workspace,changes});
  const counter=type==='receipt'?'1201':'2101',partyType=type==='receipt'?'customer':'supplier';
  const p={id:'party1',code:partyType==='customer'?'CUST-0002':'SUP-0002',name:'Counterparty',type:partyType,balance:0};
  const cash={id:'treasury-cash-main',name:'Main cash',accountCode:'CASH-1101',type:'cash_box',isDefault:true,status:'active',balance:0,currency:'ILS',currencyBalances:{ILS:0},transactions:[]};
  const bank={...cash,id:'bank1',name:'Bank',accountCode:'CASH-1106',type:'bank_account',isDefault:false};
  await push('seed',[
   record('parties',p.id,p),record('treasuries',cash.id,cash),record('treasuries',bank.id,bank),
   record('accounts','cash-acc',{id:'cash-acc',code:'1101',name:'Cash',type:'asset',balance:0}),
   record('accounts','bank-acc',{id:'bank-acc',code:'1102',name:'Bank',type:'asset',balance:0}),
   record('accounts','counter-acc',{id:'counter-acc',code:counter,name:'Counterparty',type:type==='receipt'?'asset':'liability',balance:0}),
   record('roles','role1',{id:'role1',code:'SYS_ADMIN',permissions:{view:true,view_accounting:true,view_pos:true,add:true,edit:true,soft_delete:true,create_receipt:true,create_payment:true}})
  ]);
  if(type==='payment'){
   await pool.query("UPDATE sync_records SET value=jsonb_set(value,'{balance}','-100'::jsonb) WHERE workspace=$1 AND entity='parties'",[workspace]);
   await pool.query("UPDATE sync_records SET value=jsonb_set(jsonb_set(value,'{balance}','100'::jsonb),'{currencyBalances,ILS}','100'::jsonb) WHERE workspace=$1 AND entity='treasuries'",[workspace]);
   await pool.query("UPDATE sync_records SET value=jsonb_set(value,'{balance}','100'::jsonb) WHERE workspace=$1 AND entity='accounts' AND record_id IN ('cash-acc','bank-acc','counter-acc')",[workspace]);
  }
  const id='voucher-one';
  const created=await push('create',[record('vouchers',id,{id,voucherNumber:type==='receipt'?'AUTO-RECEIPT':'AUTO-PAYMENT',type,date:'2026-11-30',partyId:p.id,partyName:p.name,partyType,amount:40,baseAmount:40,currency:'ILS',exchangeRate:1,paymentMethod:'cash',treasuryAccountCode:cash.accountCode,accountCode:counter,description:'Voucher correction fixture'})]);
  const voucher=created.changes.find(r=>r.entity==='vouchers'&&r.id===id);
  const access=await resolveAccess(pool,workspace,{id:'u1',status:'active',roleId:'role1',allowedBranchIds:['*']});
  const before=(await svc.bootstrap(workspace)).records;
  const req={voucherId:id,expectedVersion:voucher.version,commandId:'vtr-test-one',treasuryAccountCode:bank.accountCode,confirmed:true};
  const head=await svc.head(workspace);
  const receipt=await reviseVoucherTreasury(svc,workspace,req,'u1',access);
  assert.deepEqual(await reviseVoucherTreasury(svc,workspace,req,'u1',access),JSON.parse(JSON.stringify(receipt)));
  assert.equal(await svc.head(workspace),head+1);
  const after=(await svc.bootstrap(workspace)).records;
  const read=(rows,entity,id)=>rows.find(r=>r.entity===entity&&r.id===id);
  assert.deepEqual(read(after,'parties',p.id),read(before,'parties',p.id));
  assert.equal(read(after,'vouchers',id).value.voucherNumber,voucher.value.voucherNumber);
  assert.equal(read(after,'vouchers',id).value.treasuryAccountCode,bank.accountCode);
  assert.equal(read(after,'treasuries',cash.id).value.balance,type==='receipt'?0:100);
  assert.equal(read(after,'treasuries',bank.id).value.balance,type==='receipt'?40:60);
  assert.equal(after.filter(r=>r.entity==='journalEntries').length,2);
  assert.equal(after.filter(r=>r.entity==='vouchers').length,1);
  await assert.rejects(reviseVoucherTreasury(svc,workspace,{...req,commandId:'vtr-stale'},'u1',access),/VERSION_CONFLICT/);
  const j=after.find(r=>r.entity==='journalEntries'&&r.value.referenceType==='voucher_treasury_correction');
  await assert.rejects(push('forged-edit',[record('journalEntries',j.id,{...j.value,description:'forged'},j.version)]),/VOUCHER_TREASURY_JOURNAL_IMMUTABLE/);
  assert.equal(await svc.head(workspace),head+1);
  const corrected=read(after,'vouchers',id);
  const edited={...corrected.value,description:'Edited note only',paymentNotes:'Administrative note'};
  const metadata=await push('voucher-admin-note',[record('vouchers',id,edited,corrected.version)]);
  assert.equal(metadata.changes.length,1);
  assert.deepEqual(metadata.changes[0].value,edited);
  const afterNotes=(await svc.bootstrap(workspace)).records;
  assert.deepEqual(afterNotes.filter(r=>r.entity!=='vouchers'),after.filter(r=>r.entity!=='vouchers'));
  await assert.rejects(push('voucher-admin-forged',[record('vouchers',id,{...edited,amount:41},corrected.version+1)]),/VOUCHER_ADMINISTRATIVE_FIELDS_ONLY/);
  await assert.rejects(push('voucher-admin-history',[record('vouchers',id,{...edited,treasuryRevisionHistory:[]},corrected.version+1)]),/VOUCHER_ADMINISTRATIVE_FIELDS_ONLY/);
  assert.equal(await svc.head(workspace),head+2);
  const reversal=await reverseStandaloneVoucher(svc,workspace,{voucherId:id,expectedVersion:voucher.version+2,confirmed:true,reason:'Confirmed refund after reclassification'},'u1',access);
  assert.equal(reversal.changes.find(r=>r.entity==='vouchers').value.status,'reversed');
  const closed=(await svc.bootstrap(workspace)).records;
  assert.deepEqual(read(closed,'parties',p.id).value.balance,type==='receipt'?0:-100);
  assert.equal(read(closed,'treasuries',bank.id).value.balance,type==='receipt'?0:100);
  assert.equal(closed.filter(r=>r.entity==='journalEntries').length,3);
  assert.equal(closed.filter(r=>r.entity==='vouchers').length,1);
 }finally{await pool.end();}
});
