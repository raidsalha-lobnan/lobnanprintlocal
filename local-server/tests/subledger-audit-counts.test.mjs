import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {summarizeSubledgerAuditCounts,readSubledgerAuditCountsReadOnly} from '../subledger-audit-counts.mjs';

test('count-only subsidiary report omits customer names, IDs, amounts and full raw findings',()=>{
  const report={
    counts:{accounts:28,parties:2,journalEntries:2694,invoices:3,
      vouchers:4,treasuries:2,inventory:5,stockMovements:7,purchases:1},
    issueCount:1,issues:[{id:'customer-private',name:'PRIVATE OWNER',difference:98765}],
    financialChains:{
      issueCount:3,byLevel:{high:2,review:1},problems:[
        {kind:'CUSTOMER_CARD_DISCREPANCY',entity:'parties',
          recordId:'party-private',detail:{stored:177,expected:155}},
        {kind:'VOUCHER_TREASURY_CARDINALITY',entity:'vouchers',
          recordId:'vch-private',detail:'PRIVATE CLIENT'},
        {kind:'INVOICE_EMPLOYEE_TYPE_IMPLICIT',entity:'invoices',
          recordId:'inv-secret',level:'review'}
      ]
    }
  };
  const before=JSON.stringify(report);
  const result=summarizeSubledgerAuditCounts(report);
  assert.equal(JSON.stringify(report),before);
  assert.equal(result.readOnly,true);
  assert.equal(result.readyForProduction,false);
  assert.equal(result.reconciledAllSubsidiaryBalances,false);
  assert.equal(result.noFinancialRecordPayloadReturned,true);
  assert.equal(result.counts.financialChainFindings,3);
  assert.equal(result.counts.findingsByEntity.parties,1);
  assert.equal(result.counts.findingsByEntity.vouchers,1);
  assert.equal(result.counts.findingsByEntity.invoices,1);
  assert.equal(result.counts.findingsByEntity.inventory,0);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE|party-private|customer-private|98765|177|vch-private|inv-secret|stored|expected/);
});

test('read-only count report reuses existing snapshot and never issues writes',async()=>{
  const sql=[];
  let released=false;
  const pool={async connect(){return {async query(query){
    sql.push(query);
    if(query.startsWith('SELECT count(*)::int AS committed_commands'))
      return {rows:[{committed_commands:0,distinct_commands:0}]};
    if(query.startsWith('SELECT count(*)::bigint AS count'))
      return {rows:[{count:0,max_sequence:0}]};
    return {rows:[]};
  },release(){released=true;}}}};
  const report=await readSubledgerAuditCountsReadOnly(pool,'workspace-test');
  assert.equal(report.ok,true);
  assert.equal(report.readyForProduction,false);
  assert.equal(released,true);
  assert.match(sql[0],/REPEATABLE READ READ ONLY/);
  assert.equal(sql.at(-1),'COMMIT');
  assert.ok(sql.every(q=>/^(BEGIN|SELECT|COMMIT)\b/.test(q)));
});

test('admin-only read-only endpoint and no secret return payload',()=>{
  const src=readFileSync(new URL('../server.mjs',import.meta.url),'utf8');
  assert.match(src,/req\.method==='GET'&&url\.pathname==='\/api\/v1\/admin\/subledger-audit-counts'/);
  assert.match(src,/if\(!access\?\.admin\)throw new InputError\('ADMIN_REQUIRED',403\)/);
  assert.match(src,/await readSubledgerAuditCountsReadOnly\(pool,workspace\)/);
  const audit=readFileSync(new URL('../subledger-audit-counts.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(audit,/UPDATE sync_records|DELETE FROM sync_records|INSERT INTO sync_records/);
});


test('subledger findings disclose only allowlisted diagnostic kinds with aggregate counts',()=>{
 const report={
   counts:{accounts:28,parties:110,journalEntries:2694},
   issueCount:3,
   issues:[
     {type:'UNBALANCED_JOURNAL',id:'private-j1',difference:32951},
     {type:'INVALID_STOCK_QUANTITY',id:'private-stock',quantity:17},
     {type:'sensitive-account-PRIVATE-KIND',id:'private-extra'}
   ],
   financialChains:{
     issueCount:4,byLevel:{high:3,review:1},
     problems:[
       {kind:'GL_CARD_DISCREPANCY',entity:'accounts',recordId:'secret-account',detail:{balance:100}},
       {kind:'VOUCHER_JOURNAL_CARDINALITY',entity:'vouchers',recordId:'secret-voucher',detail:{amount:25}},
       {kind:'STOCK_SOURCE_INVOICE_MISSING',entity:'stockMovements',recordId:'secret-stock',detail:{quantity:2}},
       {kind:'PRIVATE-CUSTOMER-REF-32951',entity:'parties',recordId:'secret-party',detail:'PRIVATE OWNER'}
     ]
   }
 };
 const before=JSON.stringify(report),summary=summarizeSubledgerAuditCounts(report);
 assert.equal(JSON.stringify(report),before);
 assert.deepEqual(summary.counts.financialFindingTypes,[
   {kind:'GL_CARD_DISCREPANCY',count:1},
   {kind:'OTHER_FINANCIAL_FINDING',count:1},
   {kind:'STOCK_SOURCE_INVOICE_MISSING',count:1},
   {kind:'VOUCHER_JOURNAL_CARDINALITY',count:1}
 ]);
 assert.deepEqual(summary.counts.operationalFindingTypes,[
   {kind:'INVALID_STOCK_QUANTITY',count:1},
   {kind:'OTHER_OPERATIONAL_FINDING',count:1},
   {kind:'UNBALANCED_JOURNAL',count:1}
 ]);
 assert.equal(summary.counts.financialFindingTypes.reduce((n,x)=>n+x.count,0),4);
 assert.equal(summary.counts.operationalFindingTypes.reduce((n,x)=>n+x.count,0),3);
 assert.equal(summary.readyForProduction,false);
 assert.doesNotMatch(JSON.stringify(summary),/PRIVATE|secret-|32951|balance|quantity|OWNER|amount|customer-private/);
});
