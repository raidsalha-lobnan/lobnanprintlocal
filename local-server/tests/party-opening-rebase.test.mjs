import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPartyOpeningPosting,partyOpeningCommandId,OPENING_EQUITY_NAME} from '../party-opening-builder.compiled.mjs';
import {validatePartyOpeningCommand} from '../party-opening-validation.mjs';

const row=(id,version,value)=>({id,version,value});
const party=(opening=0,balance=9818.5)=>({id:'target',code:'CUST-0002',name:'Test customer',type:'customer',openingBalance:opening,initialBalance:opening,openingBalanceType:'debit',openingBalanceDate:'2026-09-26',balance});
const account=(code,type,balance,name=code)=>({code,type,balance,name});
const rows=()=>({parties:[row('target',62,party())],
 accounts:[row('ar',1638,account('1201','asset',781780.14)),row('ap',1,account('2101','liability',0)),
 row('account-opening-equity-3190',26,account('3190','equity',261227.82,OPENING_EQUITY_NAME))],
 journalEntries:[row('historical-equity',1,{referenceType:'manual_journal',lines:[{accountCode:'3190',credit:261227.82,debit:0},{accountCode:'1101',credit:0,debit:261227.82}]})],inventory:[]});
const request={kind:'correct',id:'opening-rebase',date:'2027-01-02',now:'2027-01-02T12:24:25.252Z',partyId:'target',
 correction:{amount:46874,side:'debit',sourceDate:'2026-09-26',reason:'Opening balance correction',profile:{name:'Test customer'}}};
const wire=(snapshot,r=request)=>({id:partyOpeningCommandId(r),workspaceId:'test',changes:buildPartyOpeningPosting(snapshot,r).changes.map(c=>({...c,expectedVersion:snapshot[c.entity].find(x=>x.id===c.id)?.version??0}))});
const client=snapshot=>({query:async()=>({rows:Object.entries(snapshot).flatMap(([entity,rs])=>rs.map(x=>({entity,record_id:x.id,version:x.version,value:x.value})))})});
const get=(changes,entity,id)=>changes.find(c=>c.entity===entity&&c.id===id);
test('stale shared AR and party card rebase only exact 46,874 opening; no mutation of original request',async()=>{
 const snapshot=rows(),command=wire(snapshot),original=structuredClone(command);
 snapshot.accounts[0].version++;snapshot.accounts[0].value.balance+=125;
 snapshot.parties[0].version++;snapshot.parties[0].value.balance+=125;
 const result=await validatePartyOpeningCommand(client(snapshot),'test',command);
 assert.deepEqual(command,original);
 assert.equal(get(result,'accounts','ar').expectedVersion,1639);
 assert.equal(get(result,'accounts','ar').value.balance,828779.14);
 assert.equal(get(result,'parties','target').value.balance,56817.5);
 assert.equal(get(result,'accounts','account-opening-equity-3190').value.balance,308101.82);
 assert.deepEqual(get(result,'journalEntries','je-party-opening-opening-rebase'),get(command.changes,'journalEntries','je-party-opening-opening-rebase'));
});
test('snapshot tampering at the current version remains a conflict',async()=>{
 const snapshot=rows(),command=wire(snapshot);
 get(command.changes,'accounts','ar').value.balance+=100;
 await assert.rejects(validatePartyOpeningCommand(client(snapshot),'test',command),/PARTY_OPENING_EFFECT_MISMATCH/);
});
test('concurrent profile edit stays intact and opening held for review',async()=>{
 const snapshot=rows(),command=wire(snapshot);
 snapshot.parties[0].version++;snapshot.parties[0].value.name='Other name';
 await assert.rejects(validatePartyOpeningCommand(client(snapshot),'test',command),/PARTY_OPENING_REBASE_REVIEW/);
});
test('already posted opening under another operation cannot be repeated',async()=>{
 const snapshot=rows(),command=wire(snapshot);
 for(const c of buildPartyOpeningPosting(snapshot,{...request,id:'other-operation'}).changes){
  const prior=snapshot[c.entity].find(x=>x.id===c.id);
  if(prior){prior.version++;prior.value=c.value;}else snapshot[c.entity].push(row(c.id,1,c.value));
 }
 const unchanged=structuredClone(snapshot);
 await assert.rejects(validatePartyOpeningCommand(client(snapshot),'test',command),/PARTY_OPENING_/);
 assert.deepEqual(snapshot,unchanged);
});
test('a legacy opening line prevents posting even with matching control totals and a zero opening card',()=>{
 const snapshot=rows();
 snapshot.accounts[0].value.balance=9818.5;
 snapshot.journalEntries.push(row('legacy',1,{referenceType:'opening_balance',referenceId:'target',
 lines:[{accountCode:'1201',debit:9818.5,credit:0,counterpartyId:'target'},{accountCode:'1101',debit:0,credit:9818.5}]}));
 assert.throws(()=>wire(snapshot),/PARTY_OPENING_LEGACY_EVIDENCE_REVIEW/);
});
test('stale client cannot change beforeMinor or journal lines',async()=>{
 const snapshot=rows(),command=wire(snapshot);
 snapshot.accounts[0].version++;
 const j=get(command.changes,'journalEntries','je-party-opening-opening-rebase').value;
 j.openingSources[0].beforeMinor=100;j.lines[0].debit+=1;
 await assert.rejects(validatePartyOpeningCommand(client(snapshot),'test',command),/PARTY_OPENING_(REBASE_REVIEW|EFFECT_MISMATCH)/);
});
