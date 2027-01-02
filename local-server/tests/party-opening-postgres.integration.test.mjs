import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {buildPartyOpeningPosting,partyOpeningCommandId} from '../party-opening-builder.compiled.mjs';
const url=process.env.TEST_DATABASE_URL;
const at='2026-12-03T11:00:00Z',date=at.slice(0,10);
const a=(id,code,type,balance)=>({id,code,name:code,type,balance});
const p=(id,type,opening,balance,side)=>({id,type,code:(type==='customer'?'CUST-':'SUPP-')+id,name:id,openingBalance:opening,openingBalanceType:side,openingBalanceDate:'2026-10-04',balance});
test('opening balance reconciliation and new party openings are atomic, no duplicate or client balance change',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),svc=new SyncService(pool),w='ci-opening-'+crypto.randomUUID();
 const seed=(e,v)=>pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,e,v.id,v]);
 const snap=async()=>(await svc.bootstrap(w)).records;
 const get=async(e,id)=>(await snap()).find(x=>x.entity===e&&x.id===id)?.value;
 const build=async(r,party)=>{const rows={};for(const x of await snap())(rows[x.entity]??=[]).push(x);const result=buildPartyOpeningPosting(rows,r,party);return {result,cmd:{id:partyOpeningCommandId(r),workspaceId:w,changes:result.changes.map(c=>({...c,expectedVersion:rows[c.entity]?.find(x=>x.id===c.id)?.version??0}))}}};
 try{
 await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
 await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
 await seed('accounts',a('ar','1201','asset',1000));await seed('accounts',a('ap','2101','liability',0));await seed('accounts',a('sales','4101','revenue',1000));
 await seed('journalEntries',{id:'old-sale',date:'2026-11-01',referenceType:'pos_invoice',referenceId:'old',lines:[{accountCode:'1201',debit:1000,credit:0},{accountCode:'4101',debit:0,credit:1000}]});
 await seed('parties',p('0002','customer',1100,2100,'debit'));
 await seed('parties',p('0003','customer',100,-100,'credit'));
 const r={kind:'reconcile',id:'reconcile',date,now:at};
 const correction=(id,partyId,amount,side,sourceDate='2026-10-04')=>({kind:'correct',id,partyId,date,now:at,correction:{amount,side,sourceDate,reason:'Verified opening document correction'}});
 await assert.rejects(build(correction('too-early','0002',1200,'debit')),/PARTY_OPENING_RECONCILE_FIRST/);
 const {cmd,result}=await build(r);assert.equal(result.arDelta,1000);assert.equal(result.sources.length,2);
 const forged=structuredClone(cmd);forged.changes.find(c=>c.entity==='accounts'&&c.id==='ar').value.balance=9999;
 await assert.rejects(svc.push(w,forged),/PARTY_OPENING_EFFECT_MISMATCH/);
 const receipt=await svc.push(w,cmd);assert.deepEqual(await svc.push(w,cmd),receipt);
 assert.equal((await get('accounts','ar')).balance,2000);
 assert.equal((await get('accounts','account-opening-equity-3190')).balance,1000);
 assert.equal((await get('parties','0002')).balance,2100);assert.equal((await get('parties','0003')).balance,-100);
 await assert.rejects(build({...r,id:'second-reconcile'}),/PARTY_OPENING_NOTHING_TO_POST/);
 const newSupplier=p('0004','supplier',250,-250,'credit');
 await assert.rejects(svc.push(w,{id:'old-client',workspaceId:w,changes:[{entity:'parties',id:newSupplier.id,expectedVersion:0,value:newSupplier}]}),/PARTY_OPENING_REQUIRES_ATOMIC_COMMAND/);
 const next=await build({kind:'new',id:'new-supplier',partyId:newSupplier.id,date,now:at},newSupplier);
 await svc.push(w,next.cmd);assert.equal((await get('accounts','ap')).balance,250);
 assert.equal((await get('accounts','account-opening-equity-3190')).balance,750);
 assert.equal((await get('parties',newSupplier.id)).balance,-250);
 await assert.rejects(svc.push(w,{id:'unsafe-edit',workspaceId:w,changes:[{entity:'parties',id:newSupplier.id,expectedVersion:1,value:{...newSupplier,openingBalance:500,balance:-500}}]}),/PARTY_OPENING_REQUIRES_ATOMIC_COMMAND/);
 assert.equal((await snap()).filter(x=>x.entity==='journalEntries').length,3);
 const corr=await build(correction('correct-customer','0002',1200,'debit'));
 assert.equal(corr.result.arDelta,100);assert.equal(corr.result.equityDelta,100);
 const bad=structuredClone(corr.cmd);bad.changes.find(c=>c.entity==='parties').value.balance=999;
 await assert.rejects(svc.push(w,bad),/PARTY_OPENING_EFFECT_MISMATCH/);
 const posted=await svc.push(w,corr.cmd);assert.deepEqual(await svc.push(w,corr.cmd),posted);
 assert.equal((await get('parties','0002')).balance,2200);
 assert.equal((await get('parties','0002')).openingBalance,1200);
 assert.equal((await get('accounts','ar')).balance,2100);
 assert.equal((await get('accounts','account-opening-equity-3190')).balance,850);
 // A credit opening of 250 becomes debit 50: signed delta +300,
 // AP falls by 300, equity rises by 300.
 const sign=await build(correction('correct-supplier','0004',50,'debit'));await svc.push(w,sign.cmd);
 assert.equal((await get('parties','0004')).balance,50);
 assert.equal((await get('accounts','ap')).balance,-50);
 assert.equal((await get('accounts','account-opening-equity-3190')).balance,1150);
 const zero=await build(correction('clear-opening','0002',0,'debit'));await svc.push(w,zero.cmd);
 assert.equal((await get('parties','0002')).balance,1000);
 assert.equal((await get('accounts','ar')).balance,900);
 assert.equal((await get('accounts','account-opening-equity-3190')).balance,-50);
 await assert.rejects(build({...r,id:'third-reconcile'}),/PARTY_OPENING_NOTHING_TO_POST/);
 await assert.rejects(build(correction('same-value','0002',0,'debit')),/PARTY_OPENING_NOTHING_TO_POST/);
 assert.equal((await snap()).filter(x=>x.entity==='journalEntries').length,6);
 assert.equal((await get('accounts','sales')).balance,1000);
 assert.ok((await snap()).filter(x=>x.entity==='journalEntries').every(x=>Math.round(x.value.lines.reduce((n,l)=>n+l.debit-l.credit,0)*100)===0));

 // One ordinary save carries the corrected opening, profile and price mirrors.
 const inventory={id:'item-a',code:'PRI-0001',name:'Paper',category:'print_raw',stockQuantity:5,purchasePrice:2,sellingPrice:4,customerSpecialPrices:[]};
 await seed('inventory',inventory);
 const sourceBefore=await get('journalEntries','old-sale');
 const request=correction('combined-save','0002',29789,'debit');
 request.correction.reason='Automatic opening balance correction';
 request.correction.profile={name:'Updated customer',phone:'1234',notes:'Terms',creditLimit:500,specialPrices:{'item-a':3}};
 const combined=await build(request);
 assert.equal(combined.result.arDelta,29789);
 assert.equal(combined.result.changes.filter(c=>c.entity==='inventory').length,1);
 const forgedStock=structuredClone(combined.cmd);forgedStock.changes.find(c=>c.entity==='inventory').value.stockQuantity=999;
 const before=await snap();
 await assert.rejects(svc.push(w,forgedStock),/PARTY_OPENING_EFFECT_MISMATCH/);
 assert.deepEqual(await snap(),before);
 const forbidden=structuredClone(request);forbidden.id='bad-profile';forbidden.correction.profile.balance=1;
 await assert.rejects(build(forbidden),/PARTY_PROFILE_FIELD_NOT_ALLOWED/);
 const committed=await svc.push(w,combined.cmd);assert.deepEqual(await svc.push(w,combined.cmd),committed);
 const party=await get('parties','0002');
 assert.equal(party.openingBalance,29789);assert.equal(party.balance,30789);assert.equal(party.name,'Updated customer');assert.equal(party.phone,'1234');assert.equal(party.notes,'Terms');assert.equal(party.specialPrices['item-a'],3);
 const item=await get('inventory','item-a');assert.equal(item.stockQuantity,5);assert.equal(item.customerSpecialPrices[0].price,3);assert.equal(item.customerSpecialPrices[0].customerName,party.name);
 assert.equal((await get('accounts','ar')).balance,30689);assert.equal((await get('accounts','account-opening-equity-3190')).balance,29739);
 assert.deepEqual(await get('journalEntries','old-sale'),sourceBefore);
 assert.equal((await snap()).filter(x=>x.entity==='journalEntries').length,7);
 console.log('PARTY_OPENING_CORRECTIONS_VERIFIED: historical gap guarded; customer 1100->1200->0; supplier credit250->debit50; retries safe; revenue unchanged');

 }finally{await pool.end()}
});


test('user manually enters FIRST customer opening from Save: PostgreSQL atomically posts once despite unrelated legacy mismatch',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),svc=new SyncService(pool),w='ci-first-opening-'+crypto.randomUUID();
 const seed=(entity,value)=>pool.query(
  'INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',
  [w,entity,value.id,value]);
 const snapshot=async()=>(await svc.bootstrap(w)).records;
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
  await seed('accounts',a('ar','1201','asset',100));
  await seed('accounts',a('ap','2101','liability',0));
  await seed('accounts',a('sales','4101','revenue',90));
  await seed('journalEntries',{id:'original-sale',date:'2026-11-01',
   referenceType:'pos_invoice',referenceId:'old-invoice',
   lines:[{accountCode:'1201',debit:90,credit:0},{accountCode:'4101',debit:0,credit:90}]});
  await seed('parties',p('older','customer',40,40,'debit'));
  await seed('parties',p('target','customer',0,100,'debit'));
  const before=await snapshot();
  const now='2026-12-15T13:30:00Z',date=now.slice(0,10);
  const request={kind:'correct',id:'first-opening-save',date,now,partyId:'target',
   correction:{amount:16066.50,side:'debit',sourceDate:'2026-10-04',
    reason:'Operator-confirmed previous receivable not in invoices'}};
  const rows={parties:[],accounts:[],journalEntries:[],inventory:[]};
  for(const x of before)(rows[x.entity]??=[]).push(x);
  const built=buildPartyOpeningPosting(rows,request);
  assert.deepEqual(built.changes.filter(x=>x.entity==='parties').map(x=>x.id),['target']);
  assert.equal(built.changes.filter(x=>x.entity==='invoices').length,0);
  const command={id:partyOpeningCommandId(request),workspaceId:w,
   changes:built.changes.map(c=>({
    ...c,expectedVersion:rows[c.entity]?.find(x=>x.id===c.id)?.version??0
   }))};
  const receipt=await svc.push(w,command);
  assert.deepEqual(await svc.push(w,command),receipt,'exact command retry is idempotent');
  const after=await snapshot();
  const get=(entity,id)=>after.find(x=>x.entity===entity&&x.id===id)?.value;
  assert.equal(get('parties','target').openingBalance,16066.50);
  assert.equal(get('parties','target').balance,16166.50);
  assert.deepEqual(get('parties','older'),before.find(x=>x.entity==='parties'&&x.id==='older')?.value);
  assert.deepEqual(get('journalEntries','original-sale'),before.find(x=>x.entity==='journalEntries'&&x.id==='original-sale')?.value);
  assert.equal(get('accounts','ar').balance,16166.50);
  assert.equal(get('accounts','account-opening-equity-3190').balance,16066.50);
  const newJournals=after.filter(x=>x.entity==='journalEntries'&&x.value.referenceType==='party_opening');
  assert.equal(newJournals.length,1);
  assert.equal(newJournals[0].value.lines.reduce((n,line)=>n+line.debit-line.credit,0),0);
  assert.equal(get('accounts','ar').balance-(90+16066.50),10,
   'pre-existing old AR vs journal mismatch remains unchanged');
  assert.equal(get('parties','older').balance+get('parties','target').balance-get('accounts','ar').balance,40,
   'unrelated prior customer opening gap remains unchanged');
  assert.throws(()=>buildPartyOpeningPosting(
   after.reduce((r,x)=>{(r[x.entity]??=[]).push(x);return r},
    {parties:[],accounts:[],journalEntries:[],inventory:[]}),
   {...request,id:'unwanted-second-opening'}
  ),/PARTY_OPENING_LEDGER_BASELINE_REVIEW|PARTY_OPENING_RECONCILE_FIRST|PARTY_OPENING_NOTHING_TO_POST/);
 }finally{await pool.end()}
});

test('stale opening correction is rebuilt in the locked SQL transaction; original fingerprint and journal remain immutable',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),svc=new SyncService(pool),w='ci-opening-rebase-'+crypto.randomUUID();
 const seed=(entity,value,version)=>pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,$4,$5)',[w,entity,value.id,version,value]);
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
  await seed('accounts',a('ar','1201','asset',9818.5),1638);
  await seed('accounts',a('ap','2101','liability',0),1);
  await seed('parties',p('target','customer',0,9818.5,'debit'),62);
  const request={kind:'correct',id:'stale-opening-test',date,now:at,partyId:'target',
    correction:{amount:46874,side:'debit',sourceDate:'2026-10-04',reason:'Verified historic amount'}};
  const snapshot=async()=>(await svc.bootstrap(w)).records;
  const rows={};for(const x of await snapshot())(rows[x.entity]??=[]).push(x);
  const built=buildPartyOpeningPosting(rows,request);
  const cmd={id:partyOpeningCommandId(request),workspaceId:w,changes:built.changes.map(c=>({...c,expectedVersion:rows[c.entity]?.find(x=>x.id===c.id)?.version??0}))};
  // A separate verified sale changes the party/AR before the offline command arrives.
  await pool.query("UPDATE sync_records SET version=version+1,value=jsonb_set(value,'{balance}',to_jsonb(9943.5::numeric)) WHERE workspace=$1 AND ((entity='parties' AND record_id='target') OR (entity='accounts' AND record_id='ar'))",[w]);
  await seed('journalEntries',{id:'concurrent-sale',referenceType:'pos_invoice',referenceId:'sale',lines:[{accountCode:'1201',debit:125,credit:0,counterpartyId:'target'},{accountCode:'4101',debit:0,credit:125}]},1);
  const original=structuredClone(cmd),committed=await svc.push(w,cmd);
  assert.deepEqual(cmd,original);
  assert.deepEqual(await svc.push(w,cmd),committed);
  const after=await snapshot(),get=(e,id)=>after.find(x=>x.entity===e&&x.id===id);
  assert.equal(get('parties','target').value.balance,56817.5);
  assert.equal(get('accounts','ar').value.balance,56817.5);
  assert.equal(get('accounts','account-opening-equity-3190').value.balance,46874);
  const openings=after.filter(x=>x.entity==='journalEntries'&&x.value.referenceType==='party_opening');
  assert.equal(openings.length,1);
  assert.equal(openings[0].value.openingSources[0].beforeMinor,0);
  assert.equal(openings[0].value.openingSources[0].afterMinor,4687400);
  assert.equal(openings[0].value.lines.reduce((n,l)=>n+l.debit-l.credit,0),0);
  assert.deepEqual(get('journalEntries','concurrent-sale').value.lines,[{accountCode:'1201',debit:125,credit:0,counterpartyId:'target'},{accountCode:'4101',debit:0,credit:125}]);
  await assert.rejects(svc.push(w,{id:'delete-opening-journal',workspaceId:w,changes:[{entity:'journalEntries',id:openings[0].id,expectedVersion:openings[0].version,value:null}]}),/FINANCIAL_RECORD_REQUIRES_REVERSAL/);
  await assert.rejects(svc.push(w,{id:'rewrite-opening-journal',workspaceId:w,changes:[{entity:'journalEntries',id:openings[0].id,expectedVersion:openings[0].version,value:{...openings[0].value,referenceType:'manual_journal'}}]}),/PARTY_OPENING_JOURNAL_IMMUTABLE/);
  assert.deepEqual(await snapshot(),after);
 }finally{await pool.end();}
});
