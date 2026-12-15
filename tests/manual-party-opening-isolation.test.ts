import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPartyOpeningPosting,partyOpeningCommandId} from '../src/sync-next/partyOpeningPosting';
import type {OpeningRows,OpeningRequest} from '../src/sync-next/partyOpeningPosting';
import {buildPartyOpeningPosting as serverBuild} from '../local-server/party-opening-builder.compiled.mjs';

const now='2026-12-15T12:00:00.000Z';
const date=now.slice(0,10);
const party=(id:string,opening:number,balance:number)=>({
  id,code:'CUST-'+id,name:id,type:'customer',openingBalance:opening,
  openingBalanceType:'debit',openingBalanceDate:'2026-10-01',balance
});
const req=(id:string,partyId:string,amount:number):OpeningRequest=>({
  kind:'correct',id,partyId,date,now,
  correction:{amount,side:'debit',sourceDate:'2026-10-01',
    reason:'User entered prior customer debt in the customer form'}
});
const rowsWithUnrelatedHistory=():OpeningRows=>({
  parties:[
    {id:'customer-target',value:party('customer-target',0,0)},
    {id:'customer-legacy',value:party('customer-legacy',40,40)},
    {id:'customer-both',value:{id:'customer-both',name:'Other dual-role account',type:'both',balance:75}},
  ],
  accounts:[
    {id:'ar',value:{id:'ar',code:'1201',name:'Accounts receivable',type:'asset',balance:300.25}},
    {id:'ap',value:{id:'ap',code:'2101',name:'Accounts payable',type:'liability',balance:0}},
  ],
  journalEntries:[
    {id:'prior-invoice',value:{id:'prior-invoice',referenceType:'pos_invoice',lines:[
      {accountCode:'1201',debit:250.25,credit:0},
      {accountCode:'4101',debit:0,credit:250.25}
    ]}}
  ],inventory:[]
});
const cents=(x:number)=>Math.round(x*100);
const active=(rows:OpeningRows,entity:string,id:string)=>
  rows[entity].find(x=>x.id===id)?.value;

test('manual customer opening saves ONE balanced receivable despite unrelated historical gaps',()=>{
  const rows=rowsWithUnrelatedHistory(),frozen=structuredClone(rows);
  const request=req('manual-opening-1606650','customer-target',16066.50);
  const post=buildPartyOpeningPosting(rows,request);
  assert.deepEqual(rows,frozen,'preflight does not write or patch old balances');
  assert.deepEqual(post.arDelta,16066.50);
  assert.equal(post.equityDelta,16066.50);
  assert.equal(partyOpeningCommandId(request),'party-opening-manual-opening-1606650');
  assert.deepEqual(post.changes.map(x=>x.entity).sort(),['accounts','accounts','journalEntries','parties']);
  assert.ok(!post.changes.some(x=>x.entity==='invoices'||x.entity==='stockMovements'||x.entity==='inventory'));
  const target=post.changes.find(x=>x.entity==='parties')!.value!;
  assert.equal(target.id,'customer-target');
  assert.equal(target.balance,16066.50);
  assert.equal(target.openingBalance,16066.50);
  assert.equal(target.openingBalanceType,'debit');
  assert.equal(active(rows,'parties','customer-legacy').balance,40);
  assert.equal(active(rows,'parties','customer-both').balance,75);
  const lines=post.changes.find(x=>x.entity==='journalEntries')!.value!.lines;
  assert.equal(lines.length,2);
  assert.deepEqual(lines.map((x:any)=>[x.accountCode,x.debit,x.credit]),
    [['1201',16066.50,0],['3190',0,16066.50]]);
  assert.equal(lines.reduce((n:number,x:any)=>n+cents(x.debit)-cents(x.credit),0),0);
  const ar=post.changes.find(x=>x.entity==='accounts'&&x.id==='ar')!.value!;
  assert.equal(ar.balance,16366.75);
  // A previously existing unexplained 50.00 AR vs journal difference is
  // neither concealed nor increased by this independent correction.
  const formerNet=250.25;
  const afterNet=formerNet+16066.50;
  assert.equal(cents(ar.balance)-cents(afterNet),cents(300.25)-cents(formerNet));
  const preSubledgerGap=cents(40)-cents(300.25);
  const postSubledgerGap=cents(40+16066.50)-cents(ar.balance);
  assert.equal(postSubledgerGap,preSubledgerGap,'other customer ledger gap is unchanged');
  assert.deepEqual(serverBuild(rows,request),post,
    'PostgreSQL must validate exactly the same atomic manual opening effects');
});

test('manual save never reuses an unposted opening that already belongs to this customer',()=>{
  const rows=rowsWithUnrelatedHistory();
  (rows.parties as any[])[0].value=party('customer-target',16066.50,16066.50);
  assert.throws(()=>buildPartyOpeningPosting(rows,req('dup','customer-target',16066.50)),
    /PARTY_OPENING_RECONCILE_FIRST/);
  assert.throws(()=>serverBuild(rows,req('dup','customer-target',16066.50)),
    /PARTY_OPENING_RECONCILE_FIRST/);
});

test('manual save refuses to duplicate a legacy opening reference for the SAME customer',()=>{
  const rows=rowsWithUnrelatedHistory();
  (rows.journalEntries as any[]).push({id:'historic-opening',value:{
    referenceType:'opening_balance_migration',referenceId:'customer-target',
    lines:[{accountCode:'2999',debit:0,credit:0,counterpartyId:'customer-target'}]
  }});
  assert.throws(()=>buildPartyOpeningPosting(rows,req('legacy','customer-target',16066.50)),
    /PARTY_OPENING_LEGACY_EVIDENCE_REVIEW/);
});

test('historical reconciliation/new-party pathways still require strict matching global ledgers',()=>{
 const rows=rowsWithUnrelatedHistory();
 const reconcile:OpeningRequest={kind:'reconcile',id:'reconcile-old',date,now};
 assert.throws(()=>buildPartyOpeningPosting(rows,reconcile),/PARTY_OPENING_LEDGER_BASELINE_REVIEW/);
 assert.throws(()=>serverBuild(rows,reconcile),/PARTY_OPENING_LEDGER_BASELINE_REVIEW/);
});

test('a second correction on an already-confirmed manual opening has zero delta',()=>{
 const rows=rowsWithUnrelatedHistory();
 const first=req('first-save','customer-target',16066.50);
 const post=buildPartyOpeningPosting(rows,first);
 const next=structuredClone(rows) as OpeningRows;
 for(const change of post.changes){
   const group=(next[change.entity]||[]) as Array<{id:string;value:any}>;
   const position=group.findIndex(x=>x.id===change.id);
   if(position>=0)group[position]={id:change.id,value:change.value};
   else group.push({id:change.id,value:change.value});
   (next as any)[change.entity]=group;
 }
 assert.throws(()=>buildPartyOpeningPosting(next,req('second-save','customer-target',16066.50)),
   /PARTY_OPENING_NOTHING_TO_POST/);
 assert.throws(()=>buildPartyOpeningPosting(next,first),/PARTY_OPENING_ALREADY_POSTED/);
});
