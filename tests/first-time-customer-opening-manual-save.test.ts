import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildPartyOpeningPosting,type OpeningRows} from '../src/sync-next/partyOpeningPosting';

const at='2026-12-15T13:30:00.000Z',date=at.slice(0,10);
const party=(id:string,opening:number,balance:number)=>({
 id,code:'CUST-'+id,name:id,type:'customer',
 openingBalance:opening,openingBalanceType:'debit',openingBalanceDate:'2026-12-01',balance
});
const base=():OpeningRows=>({
 parties:[
  {id:'manual',value:party('manual',0,100)},
  {id:'older',value:party('older',40,40)} // unrelated legacy opening not yet journaled
 ],
 accounts:[
  {id:'ar',value:{id:'ar',code:'1201',name:'AR',type:'asset',balance:100}},
  {id:'ap',value:{id:'ap',code:'2101',name:'AP',type:'liability',balance:0}}
 ],
 journalEntries:[
  {id:'sale-legacy',value:{id:'sale-legacy',referenceType:'pos_invoice',
   lines:[{accountCode:'1201',debit:90,credit:0},{accountCode:'4101',debit:0,credit:90}]}}
 ],
 inventory:[]
});
const req=(amount=16066.5)=>({
 kind:'correct' as const,id:'first-old-customer-manual',date,now:at,partyId:'manual',
 correction:{amount,side:'debit' as const,sourceDate:'2026-12-01',
  reason:'Recorded old customer debt supplied and confirmed by operator'}
});
const find=(changes:ReturnType<typeof buildPartyOpeningPosting>['changes'],e:string,id:string)=>
 changes.find(c=>c.entity===e&&c.id===id)?.value as any;

test('first-time manual old debt is saved as one balanced atomic opening even if unrelated legacy accounts differ',()=>{
 const rows=base(),before=structuredClone(rows);
 const result=buildPartyOpeningPosting(rows,req());
 assert.equal(result.arDelta,16066.5);
 assert.equal(result.equityDelta,16066.5);
 assert.equal(result.changes.filter(c=>c.entity==='journalEntries').length,1);
 assert.equal(result.changes.filter(c=>c.entity==='parties').length,1);
 assert.equal(result.changes.some(c=>['invoices','stockMovements','vouchers'].includes(c.entity)),false);
 assert.equal(find(result.changes,'parties','manual').balance,16166.5);
 assert.equal(find(result.changes,'parties','manual').openingBalance,16066.5);
 assert.equal(find(result.changes,'accounts','ar').balance,16166.5);
 assert.equal(find(result.changes,'accounts','account-opening-equity-3190').balance,16066.5);
 const journal=result.changes.find(c=>c.entity==='journalEntries')!.value as any;
 assert.equal(journal.referenceType,'party_opening');
 assert.equal(journal.openingSources.length,1);
 assert.equal(journal.openingSources[0].partyId,'manual');
 assert.equal(journal.lines.find((x:any)=>x.accountCode==='1201').debit,16066.5);
 assert.equal(journal.lines.find((x:any)=>x.accountCode==='3190').credit,16066.5);
 assert.equal(journal.lines.reduce((n:number,l:any)=>n+l.debit-l.credit,0),0);
 assert.deepEqual(rows,before,'validation must not mutate old customer balances, invoices or journals');
 const baselineGap=140-100,bookVsJournal=100-90;
 const newGap=find(result.changes,'parties','manual').balance+rows.parties[1].value.balance-
  find(result.changes,'accounts','ar').balance;
 assert.equal(newGap,baselineGap,'unrelated old subledger gap must remain exactly unchanged');
 assert.equal(find(result.changes,'accounts','ar').balance-
   (90+journal.lines.find((x:any)=>x.accountCode==='1201').debit),
   bookVsJournal,'pre-existing legacy journal discrepancy must not grow');
});

test('server compiled posting builder produces exactly same atomic effects as frontend',async()=>{
 const server=await import(new URL('../local-server/party-opening-builder.compiled.mjs',import.meta.url).href);
 const rows=base(),request=req();
 const browserResult=buildPartyOpeningPosting(rows,request);
 const serverResult=server.buildPartyOpeningPosting(rows,request);
 assert.deepEqual(serverResult,browserResult);
});

test('second manual save after a posted opening cannot issue a duplicate debit',()=>{
 const rows=base(),result=buildPartyOpeningPosting(rows,req());
 for(const change of result.changes){
  const list=(rows as any)[change.entity] as any[];
  const existing=list.find(x=>x.id===change.id);
  if(existing)existing.value=structuredClone(change.value);
  else list.push({id:change.id,value:structuredClone(change.value)});
 }
 assert.throws(()=>buildPartyOpeningPosting(rows,{...req(),id:'second-manual-save'}),
  /PARTY_OPENING_LEDGER_BASELINE_REVIEW|PARTY_OPENING_RECONCILE_FIRST|PARTY_OPENING_NOTHING_TO_POST/);
 assert.equal(rows.journalEntries.filter(x=>x.value.referenceType==='party_opening').length,1);
});

test('first-time bypass never accepts a hidden initial balance or an old opening journal for target',()=>{
 const rows=base();
 (rows.parties[0].value as any).initialBalance=16066.5;
 assert.throws(()=>buildPartyOpeningPosting(rows,req()),/PARTY_OPENING_LEDGER_BASELINE_REVIEW/);
 (rows.parties[0].value as any).initialBalance=0;
 (rows.journalEntries as any[]).push({id:'legacy-open',value:{
   id:'legacy-open',referenceType:'legacy_initial',referenceId:'manual',
   lines:[{accountCode:'1201',debit:10,credit:0}] }});
 assert.throws(()=>buildPartyOpeningPosting(rows,req()),/PARTY_OPENING_RECONCILE_FIRST|PARTY_OPENING_LEDGER_BASELINE_REVIEW/);
});

test('unrelated inconsistencies can never bypass structural guards or reclassify a supplier opening',()=>{
 const rows=base();
 (rows.accounts[0].value as any).type='expense';
 assert.throws(()=>buildPartyOpeningPosting(rows,req()),/PARTY_OPENING_LEDGER_MISSING:1201/);
 (rows.accounts[0].value as any).type='asset';
 (rows.parties[0].value as any).type='supplier';
 assert.throws(()=>buildPartyOpeningPosting(rows,req()),/PARTY_OPENING_LEDGER_BASELINE_REVIEW/);
});

test('old opening corrections still demand full ledger reconciliation',()=>{
 const rows=base();
 (rows.parties[0].value as any).openingBalance=100;
 assert.throws(()=>buildPartyOpeningPosting(rows,req(200)),/PARTY_OPENING_LEDGER_BASELINE_REVIEW/);
 (rows.accounts[0].value as any).balance=90;
 assert.throws(()=>buildPartyOpeningPosting(rows,req(200)),/PARTY_OPENING_RECONCILE_FIRST/);
});

test('the customer form keeps a single Save path with explicit non-invoice confirmation',()=>{
 const context=readFileSync(new URL('../src/context/AccountingContext.tsx',import.meta.url),'utf8');
 const body=context.slice(context.indexOf('const savePartyProfile:'),context.indexOf('const correctPartyOpening='));
 assert.match(body,/const isFirstCustomerOpening=existing.type==='customer'&&before===0&&after>0/);
 assert.match(body,/هذا رصيد مديونية سابق يُضاف إلى رصيد العميل دون إصدار فاتورة/);
 assert.match(body,/أؤكد أن هذا المبلغ غير مسجل مسبقاً في الفواتير/);
 assert.equal((body.match(/await queueCanonicalChanges/g)||[]).length,1);
 assert.ok(body.indexOf('await confirmInPage')<body.indexOf('await queueCanonicalChanges'));
});
