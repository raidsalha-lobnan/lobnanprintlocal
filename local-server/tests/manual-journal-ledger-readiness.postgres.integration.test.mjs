import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {readManualJournalLedgerReadiness} from '../manual-journal-ledger-readiness.mjs';

const url=process.env.TEST_DATABASE_URL;
test('real isolated PostgreSQL: ledger preflight computes drift and never changes records',
 {skip:!url},async()=>{
  const pool=new pg.Pool({connectionString:url,max:2});
  const ws='ci-manual-ledger-readonly-'+crypto.randomUUID();
  try{
    await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
    await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[ws]);
    const source=[
      ['accounts','a1',{code:'1202',type:'asset',balance:-65,name:'PRIVATE CUSTOMER'}],
      ['accounts','a2',{code:'5206',type:'expense',balance:65,name:'PRIVATE COST'}],
      ['accounts','a3',{code:'6100',type:'expense',balance:7,name:'PRIVATE DRIFT'}],
      ['accounts','a4',{code:'1102',type:'asset',balance:8800,name:'PRIVATE BANK',isSystem:true}],
      ['journalEntries','j1',{id:'j1',description:'PRIVATE JOURNAL',referenceType:'manual',
        lines:[{accountCode:'5206',debit:65,credit:0},
               {accountCode:'1202',debit:0,credit:65}]}]
    ];
    for(const [entity,id,value] of source)
      await pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',
        [ws,entity,id,JSON.stringify(value)]);
    const snapshot=()=>pool.query(
      'SELECT count(*)::int AS n,COALESCE(SUM(octet_length(value::text)),0)::bigint AS bytes FROM sync_records WHERE workspace=$1',
      [ws]);
    const before=(await snapshot()).rows[0];
    const report=await readManualJournalLedgerReadiness(pool,ws);
    const after=(await snapshot()).rows[0];
    assert.deepEqual(after,before,'read-only readiness may not rewrite records');
    assert.equal(report.readOnly,true);
    assert.equal(report.readyForProduction,false);
    assert.equal(report.ledgerBaselinesMatch,false);
    assert.equal(report.counts.eligibleAccounts,3);
    assert.equal(report.counts.verifiedEligibleAccounts,2);
    assert.equal(report.counts.mismatchedEligibleAccounts,1);
    assert.equal(report.counts.protectedAccounts,1);
    assert.equal(report.counts.journalRecords,1);
    assert.doesNotMatch(JSON.stringify(report),/PRIVATE|1202|5206|6100|1102|8800/);
  }finally{await pool.end();}
});
