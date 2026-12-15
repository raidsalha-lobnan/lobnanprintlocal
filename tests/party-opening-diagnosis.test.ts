import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {diagnosePartyOpeningCorrection} from '../src/sync-next/partyOpeningDiagnosis';
import type {OpeningRows} from '../src/sync-next/partyOpeningPosting';

const now='2026-12-15T12:00:00.000Z';
const party={id:'party-a',code:'CUST-0123',name:'Customer',type:'customer',
  openingBalance:0,openingBalanceType:'debit',openingBalanceDate:'2026-12-01',balance:0};
const zeroRows=():OpeningRows=>({
  parties:[{id:'party-a',value:{...party}}],
  accounts:[
    {id:'ar',value:{id:'ar',code:'1201',name:'Receivable',type:'asset',balance:0}},
    {id:'ap',value:{id:'ap',code:'2101',name:'Payable',type:'liability',balance:0}}
  ],
  journalEntries:[],inventory:[]
});

test('opening diagnostic is read-only and never bypasses correct atomic posting',()=>{
 const rows=zeroRows(),before=structuredClone(rows);
 const preview=diagnosePartyOpeningCorrection(rows,'party-a',16066.50,'debit','2026-12-01',now);
 assert.equal(preview.code,'PARTY_OPENING_PREFLIGHT_OK');
 assert.equal(preview.canPost,true);
 assert.equal(preview.requestedOpening,16066.50);
 assert.equal(preview.accountChecks[0].difference,0);
 assert.deepEqual(rows,before,'preflight never creates a journal, changes, balance or outbox row');
 assert.ok(!Object.hasOwn(preview,'changes')&&!Object.hasOwn(preview,'commandId'));
});

test('diagnostic displays previously entered opening in shekels, not 100 times larger',()=>{
 const rows=zeroRows(),original=structuredClone(rows);
 (rows.parties as any[])[0].value.openingBalance=123.45;
 (rows.parties as any[])[0].value.balance=123.45;
 const preview=diagnosePartyOpeningCorrection(rows,'party-a',16066.50,'debit','2026-12-01',now);
 assert.equal(preview.currentOpening,123.45);
 assert.equal(preview.requestedOpening,16066.50);
 assert.equal(preview.canPost,false,'historical unposted amounts must not bypass reconciliation');
 const view=readFileSync(new URL('../src/components/PartiesView.tsx',import.meta.url),'utf8');
 assert.match(view,/openingDiagnosis\.currentOpening\.toFixed\(2\)/);
 assert.match(view,/openingDiagnosis\.requestedOpening\.toFixed\(2\)/);
 assert.match(view,/openingDiagnosis\.requestedOpening-openingDiagnosis\.currentOpening/);
 assert.equal(original.parties[0].value.openingBalance,0);
 assert.equal((rows.parties as any[])[0].value.openingBalance,123.45);
});

test('opening diagnostic identifies a ledger versus journal mismatch without modifying it',()=>{
 const rows=zeroRows();
 (rows.accounts as any[])[0].value.balance=100;
 const before=structuredClone(rows);
 const result=diagnosePartyOpeningCorrection(rows,'party-a',16066.50,'debit','2026-12-01',now);
 assert.equal(result.canPost,true,'first-ever customer debit preserves this pre-existing mismatch');
 assert.equal(result.code,'PARTY_OPENING_PREFLIGHT_OK');
 assert.equal(result.accountChecks[0].accountBalance,100);
 assert.equal(result.accountChecks[0].journalBalance,0);
 assert.equal(result.accountChecks[0].difference,100);
 assert.equal(result.customerGap,-100);
 assert.deepEqual(rows,before);
});

test('opening diagnostic separately reports mismatch between customer subledger and control account',()=>{
 const rows=zeroRows();
 (rows.accounts as any[])[0].value.balance=100;
 (rows.journalEntries as any[]).push({id:'old-journal',value:{
   referenceType:'sale',lines:[
    {accountCode:'1201',debit:100,credit:0},
    {accountCode:'4101',debit:0,credit:100}
   ]}});
 const diagnostic=diagnosePartyOpeningCorrection(rows,'party-a',16066.5,'debit','2026-12-01',now);
 assert.equal(diagnostic.canPost,true,'first-ever customer debit preserves this unrelated control gap');
 assert.equal(diagnostic.code,'PARTY_OPENING_PREFLIGHT_OK');
 assert.equal(diagnostic.accountChecks[0].difference,0);
 assert.equal(diagnostic.customerGap,-100);
});

test('pending records block opening correction even if accounting figures match',()=>{
 const rows=zeroRows();
 (rows.parties as any[])[0].pending=true;
 const result=diagnosePartyOpeningCorrection(rows,'party-a',16066.5,'debit','2026-12-01',now);
 assert.equal(result.canPost,false);
 assert.equal(result.code,'PARTY_OPENING_WAIT_FOR_SYNC');
 assert.equal(result.pendingRecords,1);
});

test('customer profile can be saved without submitting or changing the blocked opening',()=>{
 const ctx=readFileSync(new URL('../src/context/AccountingContext.tsx',import.meta.url),'utf8');
 const a=ctx.indexOf("const savePartyProfile:AccountingContextType['savePartyProfile']");
 const b=ctx.indexOf('const correctPartyOpening=',a);
 const section=ctx.slice(a,b);
 const shortcut=section.slice(section.indexOf('if(openingBalance===undefined &&'),section.indexOf('const before=signedPartyOpening(existing)'));
 assert.match(shortcut,/changes=partyProfileChanges\(existing,patch/);
 assert.doesNotMatch(shortcut,/buildPartyOpeningPosting|queueCanonicalChanges|entity:'journalEntries'/);
 assert.equal(section.match(/await queueCanonicalChanges/g)?.length,1,'both paths share one durable command writer');
 assert.ok(section.indexOf('if(openingBalance===undefined &&')<section.indexOf('const before=signedPartyOpening(existing)'));
 assert.ok(section.indexOf('await confirmInPage')<section.indexOf('await queueCanonicalChanges'));
 const view=readFileSync(new URL('../src/components/PartiesView.tsx',import.meta.url),'utf8');
 const only=view.slice(view.indexOf('const handleSaveProfileOnly=async'),view.indexOf('const handleSaveParty = async'));
 assert.match(only,/await savePartyProfile\(editingPartyId,\{/);
 assert.doesNotMatch(only,/openingBalance:|openingBalanceType:|openingBalanceDate:|initialBalance:|balance:/);
 assert.match(view,/data-testid="save-party-profile-only"/);
 assert.match(view,/data-testid="diagnose-party-opening"/);
 assert.match(view,/data-testid="party-opening-diagnosis"/);
});
