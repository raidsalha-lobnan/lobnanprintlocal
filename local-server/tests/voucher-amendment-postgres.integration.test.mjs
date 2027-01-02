import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {resolveAccess} from '../access-policy.mjs';
import {approvedReceiptTelegramText} from '../telegram-receipt-format.mjs';
import {reverseStandaloneVoucher} from '../standalone-voucher-reversal.mjs';
import {amendPostedVoucher} from '../voucher-amendment-transaction.mjs';
const url=process.env.TEST_DATABASE_URL;
const record=(entity,id,value,expectedVersion=0)=>({entity,id,value,expectedVersion});
for(const type of ['receipt','payment']){
 test('REAL PostgreSQL: '+type+' amendment, lost-response retry, repeat revision and immutability',{skip:!url},async()=>{
  const pool=new pg.Pool({connectionString:url,max:4});
  try{
   await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
   const workspace='ci-vam-'+type+'-'+crypto.randomUUID(),svc=new SyncService(pool);
   const push=(id,changes)=>svc.push(workspace,{id,workspaceId:workspace,changes});
   const counter=type==='receipt'?'1201':'2101',partyType=type==='receipt'?'customer':'supplier';
   const party={id:'party1',code:partyType==='customer'?'CUST-0002':'SUP-0002',name:'Client One',type:partyType,balance:0};
   await push('seed',[
    record('parties',party.id,party),
    record('treasuries','treasury-cash-main',{id:'treasury-cash-main',name:'Main cash',accountCode:'CASH-1101',type:'cash_box',isDefault:true,status:'active',balance:0,currency:'ILS',currencyBalances:{ILS:0},transactions:[]}),
    record('accounts','cash-acc',{id:'cash-acc',code:'1101',name:'Cash',type:'asset',balance:0}),
    record('accounts','counter-acc',{id:'counter-acc',code:counter,name:'Counterparty',type:partyType==='customer'?'asset':'liability',balance:0}),
    record('roles','role1',{id:'role1',code:'SYS_ADMIN',permissions:{view:true,view_accounting:true,view_pos:true,add:true,edit:true,soft_delete:true,create_receipt:true,create_payment:true}})
   ]);
   if(type==='payment'){
    await pool.query("UPDATE sync_records SET value=jsonb_set(value,'{balance}','-100'::jsonb) WHERE workspace=$1 AND entity='parties' AND record_id='party1'",[workspace]);
    await pool.query("UPDATE sync_records SET value=jsonb_set(jsonb_set(value,'{balance}','100'::jsonb),'{currencyBalances,ILS}','100'::jsonb) WHERE workspace=$1 AND entity='treasuries'",[workspace]);
    await pool.query("UPDATE sync_records SET value=jsonb_set(value,'{balance}','100'::jsonb) WHERE workspace=$1 AND entity='accounts'",[workspace]);
   }
   const id='vch-'+type+'-one';
   const created=await push('create',[record('vouchers',id,{id,voucherNumber:type==='receipt'?'AUTO-RECEIPT':'AUTO-PAYMENT',type,date:'2026-12-13',partyId:'party1',partyName:'Client One',partyType,amount:40,baseAmount:40,currency:'ILS',exchangeRate:1,paymentMethod:'cash',treasuryAccountCode:'CASH-1101',accountCode:counter,description:'Test'})]);
   const voucher=created.changes.find(r=>r.entity==='vouchers'&&r.id===id);
   const access=await resolveAccess(pool,workspace,{id:'u1',status:'active',roleId:'role1',allowedBranchIds:['*']});
   const head=await svc.head(workspace);
   const before=(await svc.bootstrap(workspace)).records;
   const originalJ=before.find(r=>r.entity==='journalEntries'&&r.value.referenceId===id);
   const req={voucherId:id,expectedVersion:voucher.version,commandId:'vam-first',patch:{date:'2026-12-01',amount:35}};
   const amend=r=>amendPostedVoucher(svc,workspace,r,'u1',access);
   const first=await amend(req);
   assert.deepEqual(await amend(req),JSON.parse(JSON.stringify(first)));
   assert.equal(await svc.head(workspace),head+1);
   await assert.rejects(amend({...req,patch:{amount:34}}),/IDEMPOTENCY_KEY_REUSED/);
   const second=await amend({...req,commandId:'vam-second',expectedVersion:voucher.version+1,patch:{amount:30}});
   assert.equal(await svc.head(workspace),head+2);
   if(type==='receipt'){
    const outbox=await pool.query('SELECT changes FROM sync_telegram_outbox WHERE workspace=$1 AND command_id=$2',[workspace,'vam-second']);
    assert.equal(outbox.rows.length,1);
    const message=approvedReceiptTelegramText({changes:outbox.rows[0].changes,committed_at:new Date().toISOString()});
    assert.match(message,/30\.00/);
    assert.match(message,/01\/12\/2026/);
    assert.equal(outbox.rows[0].changes.find(c=>c.entity==='telegramReceiptSnapshot').value.journal.amendmentId,'vam-second');
   }
   assert.deepEqual(await amend(req),JSON.parse(JSON.stringify(first)));
   const rows=(await svc.bootstrap(workspace)).records;
   assert.deepEqual(rows.find(r=>r.entity==='journalEntries'&&r.id===originalJ.id),originalJ);
   assert.equal(rows.filter(r=>r.entity==='journalEntries'&&r.value.referenceId===id).length,5);
   assert.equal(second.changes.find(r=>r.entity==='vouchers').value.voucherNumber,voucher.value.voucherNumber);
   const t=rows.find(r=>r.entity==='treasuries');
   assert.equal(t.value.balance,type==='receipt'?30:70);
   assert.equal(t.value.transactions.length,5);
   assert.equal(rows.find(r=>r.entity==='parties').value.balance,type==='receipt'?-30:-70);
   await assert.rejects(push('remove-evidence',[record('treasuries',t.id,{...t.value,transactions:t.value.transactions.slice(1)},t.version)]),/VOUCHER_AMENDMENT_TREASURY_HISTORY_IMMUTABLE/);
   await assert.rejects(push('vam-forged',[record('vouchers',id,voucher.value,voucher.version+2)]),/VOUCHER_AMENDMENT_SERVER_ONLY/);
   assert.equal(await svc.head(workspace),head+2);
   // The original and every later immutable compensation journal cannot be
   // erased by a generic push after an amendment has been approved.
   const finalJ=rows.find(r=>r.entity==='journalEntries'&&r.value.amendmentId==='vam-second'&&r.id.startsWith('je-vam-post'));
   await assert.rejects(push('remove-original',[record('journalEntries',originalJ.id,null,originalJ.version)]),/FINANCIAL_RECORD_REQUIRES_REVERSAL/);
   await assert.rejects(push('remove-amendment',[record('journalEntries',finalJ.id,null,finalJ.version)]),/FINANCIAL_RECORD_REQUIRES_REVERSAL/);
   await assert.rejects(push('edit-original',[record('journalEntries',originalJ.id,{...originalJ.value,description:'tampered'},originalJ.version)]),/IMMUTABLE/);
   await assert.rejects(push('edit-amendment',[record('journalEntries',finalJ.id,{...finalJ.value,description:'tampered'},finalJ.version)]),/IMMUTABLE/);
   await assert.rejects(push('forge-extra-journal',[record('journalEntries','je-extra',{...originalJ.value,id:'je-extra',entryNumber:'JE-EXTRA'})]),/VOUCHER_AMENDMENT_JOURNAL_IMMUTABLE/);
   const {amendmentId:_,...latestMovement}=t.value.transactions.find(x=>x.id==='tx-vam-post-vam-second');
   await assert.rejects(push('forge-extra-treasury',[record('treasuries',t.id,{...t.value,transactions:[{...latestMovement,id:'tx-extra'},...t.value.transactions]},t.version)]),/VOUCHER_AMENDMENT_TREASURY_HISTORY_IMMUTABLE/);
   const reversal={voucherId:id,expectedVersion:voucher.version+2,confirmed:true,reason:'verified correction cancellation'};
   const canceled=await reverseStandaloneVoucher(svc,workspace,reversal,'u1',access);
   assert.deepEqual(await reverseStandaloneVoucher(svc,workspace,reversal,'u1',access),JSON.parse(JSON.stringify(canceled)));
   const after=(await svc.bootstrap(workspace)).records;
   assert.equal(after.find(r=>r.entity==='vouchers'&&r.id===id).value.status,'reversed');
   assert.equal(after.find(r=>r.entity==='treasuries').value.balance,type==='receipt'?0:100);
   assert.equal(after.find(r=>r.entity==='parties').value.balance,type==='receipt'?0:-100);
   assert.equal(after.find(r=>r.entity==='journalEntries'&&r.value.referenceType==='voucher_reversal').value.reversesJournalId,finalJ.id);
   assert.deepEqual(after.find(r=>r.entity==='journalEntries'&&r.id===originalJ.id),originalJ);
   assert.equal(await svc.head(workspace),head+3);
  }finally{await pool.end();}
 });
}
