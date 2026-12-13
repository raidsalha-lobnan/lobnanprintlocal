import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {readReceiptAmendmentContext} from '../receipt-amendment-context.mjs';

const databaseUrl=process.env.TEST_DATABASE_URL;

test('real PostgreSQL: targeted receipt dependency read preserves ledger, serials, cursor, and outbox',{
  skip:!databaseUrl
},async()=>{
  const pool=new pg.Pool({connectionString:databaseUrl,max:4});
  const workspace='ci-receipt-context-'+crypto.randomUUID();
  try{
    await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
    await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[workspace]);
    const rows=[
      ['vouchers','receipt-one',{
        id:'receipt-one',type:'receipt',partyId:'party-old',
        treasuryAccountCode:'CASH-1101',voucherNumber:'RCT-000123',
        amount:120,baseAmount:120
      }],
      ['parties','party-old',{id:'party-old',name:'Old',branchId:'b1',balance:120}],
      ['parties','party-new',{id:'party-new',name:'New',branchId:'b1',balance:0}],
      ['treasuries','treasury-old',{
        id:'treasury-old',accountCode:'CASH-1101',
        branchId:'b1',status:'active',type:'cash_box',balance:120,
        transactions:[{referenceId:'receipt-one',amount:120}]
      }],
      ['treasuries','treasury-new',{
        id:'treasury-new',accountCode:'CASH-1102',
        branchId:'b1',status:'active',type:'bank_account',balance:0,
        transactions:[]
      }],
      ['journalEntries','ledger-hidden',{
        id:'ledger-hidden',referenceId:'receipt-one',
        branchId:'b1',lines:[{debit:120,credit:0},{debit:0,credit:120}]
      }],
      ['invoices','unrelated-private',{
        id:'unrelated-private',branchId:'another-branch',
        invoiceNumber:'INV-00000001',totalAmount:99999
      }]
    ];
    for(const [entity,id,value] of rows){
      await pool.query(
        'INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4::jsonb)',
        [workspace,entity,id,JSON.stringify(value)]
      );
    }
    const access={
      can:key=>['view','view_accounting','edit','create_receipt'].includes(key),
      canRead:(entity,value)=>value?.branchId!=='another-branch'
    };
    const service=new SyncService(pool);
    const request={voucherId:'receipt-one',partyId:'party-new',treasuryAccountCode:'CASH-1102'};
    const stats=async()=>{
      const sequence=await pool.query(
        'SELECT next_sequence,next_invoice FROM sync_workspaces WHERE id=$1',[workspace]);
      const records=await pool.query(
        'SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 ORDER BY entity,record_id',[workspace]);
      const queued=await pool.query(
        'SELECT count(*)::int AS count FROM sync_commands WHERE workspace=$1',[workspace]);
      const events=await pool.query(
        'SELECT count(*)::int AS count FROM sync_events WHERE workspace=$1',[workspace]);
      return {sequence:sequence.rows[0],records:records.rows,
        queued:queued.rows[0].count,events:events.rows[0].count};
    };
    const before=await stats();
    const result=await readReceiptAmendmentContext(service,workspace,access,request);
    assert.equal(result.records.length,5);
    assert.equal(result.linkedJournal,true,'linked journal presence is proven by real SQL');
    assert.deepEqual(new Set(result.records.map(r=>r.entity)),
      new Set(['vouchers','parties','treasuries']));
    assert.equal(result.records.find(r=>r.entity==='vouchers').value.voucherNumber,'RCT-000123');
    assert.ok(result.records.every(row=>row.key===row.entity+'\u001f'+row.id));
    assert.equal(result.records.some(r=>r.entity==='journalEntries'||r.entity==='invoices'),false,
      'no linked ledger body or unrelated invoices leave the read-only endpoint');
    await assert.rejects(
      readReceiptAmendmentContext(service,workspace,access,{
        ...request,partyId:'unauthorized-branch-party'
      }),
      /RECEIPT_AMENDMENT_CONTEXT_NOT_ACCESSIBLE/
    );
    assert.deepEqual(await stats(),before,
      'reading must never change any PostgreSQL record, event, financial number or command');
  }finally{
    await pool.end();
  }
});
