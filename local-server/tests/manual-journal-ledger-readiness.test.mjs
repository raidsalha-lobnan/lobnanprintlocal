import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  summarizeManualJournalLedgerReadiness,
  readManualJournalLedgerReadiness
} from '../manual-journal-ledger-readiness.mjs';

const account=(id,code,type,balance,isSystem=false)=>({
  entity:'accounts',record_id:id,value:{code,type,balance,name:'PRIVATE',isSystem}
});
const journal=(id,legs)=>({
  entity:'journalEntries',record_id:id,value:{
    referenceType:'manual',lines:legs,description:'PRIVATE TRANSACTION'
  }
});
const leg=(code,debit=0,credit=0)=>({accountCode:code,debit,credit});

test('read-only PostgreSQL journal readiness counts matching, drift and protected controls',()=>{
 const rows=[
  account('expense','5206','expense',45),
  account('asset','1202','asset',-45),
  account('bank','1102','asset',5000,true),
  journal('j1',[leg('5206',45,0),leg('1202',0,45)])
 ];
 const before=JSON.stringify(rows);
 const result=summarizeManualJournalLedgerReadiness(rows);
 assert.equal(result.readOnly,true);
 assert.equal(result.ledgerBaselinesMatch,true);
 assert.equal(result.readyForProduction,false);
 assert.equal(result.counts.eligibleAccounts,2);
 assert.equal(result.counts.verifiedEligibleAccounts,2);
 assert.equal(result.counts.protectedAccounts,1);
 assert.equal(result.counts.mismatchedEligibleAccounts,0);
 assert.equal(JSON.stringify(rows),before);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE|5206|1202|1102|5000|TRANSACTION/);
});

test('inconsistent, malformed, missing or duplicate journals block readiness without revealing amounts',()=>{
 const rows=[
  account('a','5206','expense',100),
  account('b','1202','asset',-95),
  account('copy','1202','asset',0),
  journal('j1',[leg('5206',100),leg('1202',0,100)]),
  journal('j2',[leg('5206',0,11)]),
  journal('j3',[leg('5206',8),leg('unknown',0,8)]),
  journal('j4',[leg('5206',-1),leg('1202',0,1)])
 ];
 const result=summarizeManualJournalLedgerReadiness(rows);
 assert.equal(result.ledgerBaselinesMatch,false);
 assert.equal(result.counts.eligibleAccounts,1);
 assert.equal(result.counts.mismatchedEligibleAccounts,1);
 assert.equal(result.counts.duplicateAccountCodes,1);
 assert.equal(result.counts.orphanAccountCodes,1);
 assert.equal(result.counts.malformedJournalEntries,2);
});

test('PostgreSQL read-only audit uses one bounded query inside REPEATABLE READ and no writes',async()=>{
 const calls=[],rows=[
  account('a','5206','expense',9),
  account('b','1202','asset',-9),
  journal('j',[leg('5206',9),leg('1202',0,9)])
 ];
 let released=false;
 const pool={async connect(){return {async query(sql,params){
   calls.push({sql,params});
   if(sql.startsWith('SELECT'))return {rows};
   return {rows:[]};
 },release(){released=true}}}};
 const result=await readManualJournalLedgerReadiness(pool,'test_workspace');
 assert.equal(result.counts.verifiedEligibleAccounts,2);
 assert.equal(result.readyForProduction,false);
 assert.equal(released,true);
 assert.equal(calls.length,3);
 assert.match(calls[0].sql,/BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/);
 assert.match(calls[1].sql,/SELECT entity,record_id,value FROM sync_records/);
 assert.match(calls[1].sql,/LIMIT 25001/);
 assert.deepEqual(calls[1].params,['test_workspace',['accounts','journalEntries']]);
 assert.equal(calls[2].sql,'COMMIT');
});

test('bounded server preflight refuses oversized audit and rolls back cleanly',async()=>{
 const calls=[];let released=false;
 const pool={async connect(){return {async query(sql){
   calls.push(sql);
   return sql.startsWith('SELECT')?{rows:Array.from({length:25001},()=>({entity:'accounts',value:{}}))}:{rows:[]};
 },release(){released=true}}}};
 await assert.rejects(readManualJournalLedgerReadiness(pool,'test_workspace'),
  /MANUAL_JOURNAL_READINESS_LIMIT_EXCEEDED/);
 assert.equal(released,true);
 assert.equal(calls.at(-1),'ROLLBACK');
});

test('HTTP endpoint requires authenticated admin access and never accepts a write request',()=>{
 const server=readFileSync(new URL('../server.mjs',import.meta.url),'utf8');
 assert.match(server,/STRICT_AUTH&&req\.method==='GET'&&url\.pathname==='\/api\/v1\/admin\/manual-journal-ledger-readiness'/);
 assert.match(server,/if\(!access\?\.admin\)throw new InputError\('ADMIN_REQUIRED',403\)/);
 assert.match(server,/await readManualJournalLedgerReadiness\(pool,workspace\)/);
});


test('protected accounts are classified by eligible journal evidence without exposing balances',()=>{
 const rows=[
  account('matched-cash','1101','asset',50,true),
  account('matched-liability','2101','liability',60,true),
  account('drift-bank','1102','asset',9,true),
  account('no-evidence-stock','1301','asset',0,true),
  account('invalid-account','1104','asset','not-a-number',true),
  account('dup-one','1135','asset',7,true),
  account('dup-two','1135','asset',7,true),
  journal('j1',[leg('1101',50),leg('2101',0,50)]),
  journal('j2',[leg('1102',10),leg('2101',0,10)])
 ];
 const before=JSON.stringify(rows);
 const report=summarizeManualJournalLedgerReadiness(rows);
 assert.equal(report.counts.protectedAccounts,7);
 assert.equal(report.counts.protectedMatchedJournalNet,2);
 assert.equal(report.counts.protectedDifferentFromJournalNet,1);
 assert.equal(report.counts.protectedWithoutJournalEvidence,1);
 assert.equal(report.counts.protectedInvalidBalanceAccounts,1);
 assert.equal(report.counts.protectedDuplicateCodeRecords,2);
 assert.equal(report.counts.eligibleAccounts,0);
 assert.equal(report.ledgerBaselinesMatch,false);
 assert.equal(report.readyForProduction,false);
 assert.equal(report.readOnly,true);
 assert.equal(JSON.stringify(rows),before);
 assert.doesNotMatch(JSON.stringify(report),/not-a-number|matched-cash|drift-bank|PRIVATE|1101|2101|1135/);
});
