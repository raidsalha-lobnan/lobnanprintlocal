import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {summarizeCentralAccountingGate,runCentralAccountingGate}
 from '../central-accounting-final-audit.mjs';

const marker='verified-card-cache-reconcile-inv-00001178-v1';
const partyId='secret-person-987';
const repair={changes:[{entity:'parties',id:partyId,value:{
 balance:5258,balanceReconciliations:[{id:marker,at:'2026-12-15'}]
}}]};
const base={
 first:{next_sequence:'19',last_sequence:'19'},
 second:{next_sequence:'19',last_sequence:'19'},
 repairReceipt:repair,
 repairCard:{record_id:partyId,value:{
  balance:5258,name:'Confidential Client',
  balanceReconciliations:[{id:marker}]
 }},
 subledger:{readOnly:true,noFinancialRecordPayloadReturned:true,counts:{
  invoices:50,parties:22,journalEntries:120,vouchers:6,
  financialChainFindings:0,highFinancialFindings:0,
  reviewFinancialFindings:0,operationalFindings:0,
  financialFindingTypes:[],operationalFindingTypes:[]
 }},
 financial:{readOnly:true,counts:{
  unpostedInvoices:4,unpostedWithPayment:0,unpostedReadyOrDelivered:0
 }},
 manual:{readOnly:true,noFinancialRecordPayloadReturned:true,counts:{
  mismatchedEligibleAccounts:0,protectedDifferentFromJournalNet:0,
  unbalancedJournalEntries:0,malformedJournalEntries:0,orphanAccountCodes:0
 }}
};

test('a clean server snapshot never certifies device outboxes or accounting cutover',()=>{
 const before=JSON.stringify(base);
 const result=summarizeCentralAccountingGate(base);
 assert.equal(result.readOnly,true);
 assert.equal(result.workspaceEventCursorStableAcrossSubAudits,true);
 assert.equal(result.eventHeadMatchesWorkspaceCursor,true);
 assert.equal(result.previousOneCaseRepairEventPreserved,true);
 assert.equal(result.nextAction,'VERIFY_DEVICE_OUTBOXES_AND_REAL_UI');
 assert.equal(result.allDeviceOutboxesReviewed,false);
 assert.equal(result.approvedForAccountingCutover,false);
 assert.equal(result.reconciledAllHistoricalSubsidiaryBalances,false);
 assert.equal(JSON.stringify(base),before);
 const raw=JSON.stringify(result);
 for(const secret of [partyId,'Confidential Client','5258','987']){
  assert.equal(raw.includes(secret),false,'No sensitive data in output');
 }
});

test('historic one-case repair is not falsely flagged if later legitimate sale changes balance',()=>{
 const changed={...base,repairCard:{...base.repairCard,value:{
  ...base.repairCard.value,balance:6000}}};
 const r=summarizeCentralAccountingGate(changed);
 assert.equal(r.previousOneCaseRepairEventPreserved,true);
 assert.equal(r.approvedForAccountingCutover,false);
});

test('sync cursor movement, unposted paid invoices and subledger mismatch all trigger review',()=>{
 const cases=[
  {...base,second:{next_sequence:'20',last_sequence:'20'}},
  {...base,second:{next_sequence:'19',last_sequence:'18'}},
  {...base,financial:{...base.financial,counts:{...base.financial.counts,
   unpostedWithPayment:1}}},
  {...base,subledger:{...base.subledger,counts:{...base.subledger.counts,
   financialChainFindings:1,highFinancialFindings:1,
   financialFindingTypes:[{kind:'PARTY_CONTROL_ACCOUNT_MISMATCH',count:1}]}}},
  {...base,repairCard:null}
 ];
 for(const data of cases){
  const r=summarizeCentralAccountingGate(data);
  assert.equal(r.nextAction,'REVIEW_SERVER_FINDINGS');
  assert.equal(r.approvedForAccountingCutover,false);
 }
});

test('never repeat unknown financial kind, record ID, amount, memo or free text',()=>{
 const subledger={...base.subledger,counts:{...base.subledger.counts,
  highFinancialFindings:1,financialChainFindings:1,
  financialFindingTypes:[
   {kind:'PARTY_CONTROL_ACCOUNT_MISMATCH',count:1},
   {kind:'private-id-memo-owner',count:3}
  ],
  operationalFindingTypes:[{kind:'secret-company-name',count:22}]
 }};
 const report=summarizeCentralAccountingGate({...base,subledger});
 const printed=JSON.stringify(report);
 assert.equal(report.counts.customerAndControlMismatchFindings,1);
 assert.deepEqual(report.counts.importantFinancialFindingKinds,[
  {kind:'PARTY_CONTROL_ACCOUNT_MISMATCH',count:1}
 ]);
 assert.equal(printed.includes('private-id'),false);
 assert.equal(printed.includes('secret-company'),false);
 assert.equal(printed.includes('balance:5258'),false);
});

test('end to end runner reads only, checks account repair state and returns no private fields',async()=>{
 const sql=[];
 const pool={async query(statement,params=[]){
  sql.push(statement);
  if(statement.startsWith('SELECT next_sequence'))
   return {rows:[{next_sequence:'19'}]};
  if(statement.includes('MAX(sequence)'))
   return {rows:[{last_sequence:'19'}]};
  if(statement.includes('FROM sync_commands'))
   return {rows:[{receipt:repair}]};
  if(statement.includes("entity='parties' AND record_id"))
   return {rows:[base.repairCard]};
  throw Error('Unexpected SQL: '+statement);
 }};
 const r=await runCentralAccountingGate(pool,'lobnan_main',{
  readSubledger:async()=>base.subledger,
  readFinancial:async()=>base.financial,
  readManual:async()=>base.manual
 });
 assert.equal(r.previousOneCaseRepairEventPreserved,true);
 assert.equal(r.workspaceEventCursorStableAcrossSubAudits,true);
 assert.equal(sql.filter(s=>s.includes('FROM sync_commands')).length,1);
 assert.ok(sql.every(x=>/^SELECT\b/.test(x)));
});
test('PowerShell launcher uses protected credentials, read-only entrypoint and cleanup',()=>{
 const ps=readFileSync(new URL('../../scripts/audit-central-accounting.ps1',import.meta.url),'utf8');
 assert.match(ps,/ConvertTo-SecureString/);
 assert.match(ps,/central-accounting-final-audit-cli\.mjs/);
 assert.match(ps,/Remove-Item Env:PGPASSWORD/);
 assert.doesNotMatch(ps,/UPDATE sync_records|DELETE FROM|INSERT INTO|Invoke-RestMethod|-Apply/);
});
