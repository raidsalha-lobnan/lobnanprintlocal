import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {resolveAccess} from '../access-policy.mjs';
import {reverseStandaloneVoucher} from '../standalone-voucher-reversal.mjs';
const url=process.env.TEST_DATABASE_URL;
const record=(entity,id,value,expectedVersion=0)=>({entity,id,value,expectedVersion});

for(const type of ['receipt','payment']){
 test('REAL PostgreSQL: standalone '+type+' reversal restores balances, preserves journal, and is idempotent',{skip:!url},async()=>{
  const pool=new pg.Pool({connectionString:url,max:4});
  try{
   await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
   const workspace='ci-reverse-'+type+'-'+crypto.randomUUID(),svc=new SyncService(pool);
   const push=(id,changes)=>svc.push(workspace,{id,workspaceId:workspace,changes});
   const counter=type==='receipt'?'1201':'2101',partyType=type==='receipt'?'customer':'supplier';
   const party={id:'party1',code:partyType==='customer'?'CUST-0002':'SUP-0002',
     name:'Client One',type:partyType,balance:0};
   await push('seed-'+type,[
    record('parties',party.id,party),
    record('treasuries','treasury-cash-main',{
      id:'treasury-cash-main',name:'Main cash',accountCode:'CASH-1101',type:'cash_box',
      isDefault:true,status:'active',balance:0,currency:'ILS',currencyBalances:{ILS:0},transactions:[]
    }),
    record('accounts','cash-acc',{id:'cash-acc',code:'1101',
      name:'Cash',type:'asset',balance:0}),
    record('accounts','counter-acc',{id:'counter-acc',code:counter,
      name:'Counterparty',type:partyType==='customer'?'asset':'liability',balance:0}),
    record('roles','role1',{id:'role1',code:'SYS_ADMIN',permissions:{
      view:true,view_accounting:true,view_pos:true,add:true,edit:true,soft_delete:true,
      create_receipt:true,create_payment:true
    }})
   ]);
   // This fixture is not a test of opening-balance posting. A supplier
   // payment requires PRE-EXISTING, audited payable and cash balances; load
   // them into this fresh isolated database without bypassing production
   // financial-opening rules or touching any user's live workspace.
   if(type==='payment'){
     await pool.query("UPDATE sync_records SET value=jsonb_set(value,'{balance}','-100'::jsonb) WHERE workspace=$1 AND entity='parties' AND record_id='party1'",[workspace]);
     await pool.query("UPDATE sync_records SET value=jsonb_set(jsonb_set(value,'{balance}','100'::jsonb),'{currencyBalances,ILS}','100'::jsonb) WHERE workspace=$1 AND entity='treasuries' AND record_id='treasury-cash-main'",[workspace]);
     await pool.query("UPDATE sync_records SET value=jsonb_set(value,'{balance}','100'::jsonb) WHERE workspace=$1 AND entity='accounts'",[workspace]);
   }
   const id='vch-'+type+'-one';
   const created=await push('create-'+type,[record('vouchers',id,{
     id,voucherNumber:type==='receipt'?'AUTO-RECEIPT':'AUTO-PAYMENT',
     type,date:'2026-12-13',partyId:'party1',partyName:'Client One',
     partyType,amount:40,baseAmount:40,currency:'ILS',exchangeRate:1,
     paymentMethod:'cash',treasuryAccountCode:'CASH-1101',accountCode:counter,
     description:'Standalone '+type+' fixture'
   })]);
   const voucher=created.changes.find(r=>r.entity==='vouchers'&&r.id===id);
   assert.equal(voucher.version,1);
   assert.ok(voucher.value.voucherNumber.startsWith(type==='receipt'?'RCT-':'PAY-'));
   const access=await resolveAccess(pool,workspace,{id:'u1',status:'active',roleId:'role1',
     allowedBranchIds:['*']});
   const head=await svc.head(workspace);
   const req={voucherId:id,expectedVersion:voucher.version,
     confirmed:true,reason:'Confirmed accounting reversal of posted voucher'};
   const receipt=await reverseStandaloneVoucher(svc,workspace,req,'u1',access);
   assert.deepEqual(await reverseStandaloneVoucher(svc,workspace,req,'u1',access),
     JSON.parse(JSON.stringify(receipt)));
   assert.equal(await svc.head(workspace),head+1);
   const rows=(await svc.bootstrap(workspace)).records;
   const original=rows.find(r=>r.entity==='vouchers'&&r.id===id).value;
   assert.equal(original.status,'reversed');
   assert.equal(original.voucherNumber,voucher.value.voucherNumber);
   assert.equal(original.reversalExpectedVersion,1);
   assert.equal(rows.filter(r=>r.entity==='vouchers').length,1);
   assert.equal(rows.filter(r=>r.entity==='journalEntries').length,2);
   assert.equal(rows.filter(r=>r.entity==='journalEntries'&&r.value.referenceType===type).length,1);
   assert.equal(rows.filter(r=>r.entity==='journalEntries'&&r.value.referenceType==='voucher_reversal').length,1);
   const treasury=rows.find(r=>r.entity==='treasuries').value;
   assert.equal(treasury.balance,type==='receipt'?0:100);
   assert.equal(treasury.currencyBalances.ILS,type==='receipt'?0:100);
   assert.equal(treasury.transactions.length,2);
   assert.equal(treasury.transactions[0].originalTransactionId,'tx-'+type+'-'+id);
   // An old connected browser is not authorized to remove the reversal
   // movement from its local cash snapshot (or to change the amount).
   const treasuryVersion=rows.find(r=>r.entity==='treasuries').version;
   await assert.rejects(push('attempt-to-remove-reversal-'+type,[
     record('treasuries','treasury-cash-main',{
       ...treasury,transactions:treasury.transactions.slice(1)
     },treasuryVersion)
   ]),/VOUCHER_REVERSAL_TREASURY_HISTORY_IMMUTABLE/);
   await assert.rejects(push('attempt-to-alter-reversal-'+type,[
     record('treasuries','treasury-cash-main',{
       ...treasury,transactions:[{...treasury.transactions[0],amount:999},
         ...treasury.transactions.slice(1)]
     },treasuryVersion)
   ]),/VOUCHER_REVERSAL_TREASURY_HISTORY_IMMUTABLE/);
   assert.equal(rows.find(r=>r.entity==='parties').value.balance,
     type==='receipt'?0:-100);
   assert.equal(rows.find(r=>r.entity==='accounts'&&r.id==='cash-acc').value.balance,
     type==='receipt'?0:100);
   assert.equal(rows.find(r=>r.entity==='accounts'&&r.id==='counter-acc').value.balance,
     type==='receipt'?0:100);
   await assert.rejects(reverseStandaloneVoucher(svc,workspace,{
     ...req,reason:'Changed reason for same reversal identity'
   },'u1',access),/VOUCHER_REVERSAL_RETRY_ID_OR_OWNER_MISMATCH/);
   assert.equal(await svc.head(workspace),head+1);
  }finally{await pool.end();}
 });
}
