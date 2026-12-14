import test from 'node:test';
import assert from 'node:assert/strict';
import { SyncService } from '../sync-service.mjs';
import { InputError } from '../sync-domain.mjs';

const empty=()=>({workspaces:new Map(),records:new Map(),commands:new Map(),events:[],claims:new Map()});
const key=(...parts)=>parts.join(':');
class FakePostgres {
  state=empty();
  async connect() {
    const owner=this;
    let tx=null;
    return {
      release(){},
      async query(sql,params=[]) {
        if(sql.startsWith('BEGIN')){tx=structuredClone(owner.state);return {rows:[]};}
        if(sql==='COMMIT'){owner.state=tx;tx=null;return {rows:[]};}
        if(sql==='ROLLBACK'){tx=null;return {rows:[]};}
        return owner.execute(sql,params,tx);
      }
    };
  }
  async query(sql,params=[]) {return this.execute(sql,params,this.state);}
  execute(sql,p,s) {
    const rows=[];
    if(sql.startsWith('INSERT INTO sync_workspaces')){
      if(!s.workspaces.has(p[0]))s.workspaces.set(p[0],{next_sequence:0,next_invoice:0});
    } else if(sql.startsWith('SELECT next_sequence,next_invoice')){
      rows.push({...s.workspaces.get(p[0])});
    } else if(sql.startsWith('SELECT next_sequence FROM sync_workspaces')){
      const v=s.workspaces.get(p[0]);if(v)rows.push({next_sequence:v.next_sequence});
    } else if(sql.startsWith('SELECT fingerprint,receipt')){
      const v=s.commands.get(key(p[0],p[1]));if(v)rows.push(v);
    } else if(sql.startsWith('SELECT version,value FROM sync_records')) {
      const v=s.records.get(key(p[0],p[1],p[2]));if(v)rows.push({...v});
    } else if(sql.startsWith('SELECT 1 FROM sync_retired_legacy_records')) {
      // Empty retired registry in the in-memory test database.
    } else if(sql.startsWith('SELECT record_id FROM sync_records')) {
      const treasuryQuery=sql.includes("entity='treasuries'");
      const found=Array.from(s.records.values()).find(v=>v.workspace===p[0]&&(
        treasuryQuery?(v.entity==='treasuries'&&v.value?.accountCode===p[1]&&v.record_id!==p[2]):
        (v.entity==='journalEntries'&&v.value?.referenceId===p[1]&&v.value?.referenceType===p[2])));
      if(found)rows.push({record_id:found.record_id});
    } else if(sql.startsWith('INSERT INTO sync_records')) {
      const k=key(p[0],p[1],p[2]);if(s.records.has(k))throw new Error('UNIQUE_RECORD');s.records.set(k,{workspace:p[0],entity:p[1],record_id:p[2],version:p[3],value:p[4]});
    } else if(sql.startsWith('UPDATE sync_records SET')) {
      const v=s.records.get(key(p[0],p[1],p[2]));v.version=p[3];v.value=p[4];
    } else if(sql.startsWith('SELECT COALESCE(MAX(substring(invoice_number')) {
      const prefix=key(p[0],'QUO-');
      const values=[...s.claims.keys()].filter(k=>k.startsWith(prefix)).map(k=>Number(k.slice(prefix.length)));
      rows.push({last_quotation:Math.max(0,...values)});
    } else if(sql.startsWith('INSERT INTO invoice_claims')) {
      const k=key(p[0],p[1]);if(s.claims.has(k))throw new Error('DUPLICATE_NUMBER');s.claims.set(k,p[2]);
    } else if(sql.startsWith('UPDATE sync_workspaces SET')) {
      s.workspaces.get(p[0]).next_sequence=p[1];s.workspaces.get(p[0]).next_invoice=p[2];
    } else if(sql.startsWith('INSERT INTO sync_commands')) {
      s.commands.set(key(p[0],p[1]),{fingerprint:p[2],receipt:JSON.parse(p[3])});
    } else if(sql.startsWith('INSERT INTO sync_telegram_outbox')) {
      // Side-effect notification queue is committed in the same PostgreSQL transaction.
      // The in-memory fake deliberately does not send any Telegram messages.
    } else if(sql.startsWith('INSERT INTO sync_events')) {
      s.events.push({workspace:p[0],sequence:p[1],command_id:p[2],changes:JSON.parse(p[3])});
    } else if(sql.startsWith('SELECT sequence,command_id,changes FROM sync_events')) {
      rows.push(...s.events.filter(v=>v.workspace===p[0]&&v.sequence>p[1]).sort((a,b)=>a.sequence-b.sequence).slice(0,p[2]));
    } else if(sql.startsWith('SELECT entity,record_id,version,value FROM sync_records')) {
      rows.push(...Array.from(s.records.values()).filter(v=>v.workspace===p[0]));
    } else {throw new Error('Unhandled mock SQL: '+sql);}
    return {rows};
  }
}
const make=(id,changes)=>({id,workspaceId:'lobnan_main',changes});
const record=(entity,id,value,expectedVersion=0)=>({entity,id,value,expectedVersion});
test('two invoices are allocated globally once and retransmission is idempotent',async()=>{
 const pool=new FakePostgres(),svc=new SyncService(pool);
 const a=make('testcmd-a',[record('invoices','a',{id:'a',invoiceNumber:'TEMP-a',customer:'A'})]);
 const b=make('testcmd-b',[record('invoices','b',{id:'b',invoiceNumber:'TEMP-b',customer:'B'})]);
 const ar=await svc.push('lobnan_main',a);const br=await svc.push('lobnan_main',b);const again=await svc.push('lobnan_main',a);
 assert.equal(ar.changes[0].value.invoiceNumber,'INV-00000001');assert.equal(br.changes[0].value.invoiceNumber,'INV-00000002');
 assert.deepEqual(ar,again);assert.equal((await svc.pull('lobnan_main',0)).length,2);assert.equal(await svc.head('lobnan_main'),2);
});
test('conflicting update does not overwrite existing invoice or advance cursor',async()=>{
 const pool=new FakePostgres(),svc=new SyncService(pool);
 await svc.push('lobnan_main',make('initialinvoice',[record('invoices','invoice-1',{id:'invoice-1',invoiceNumber:'TEMP-a'})]));
 await assert.rejects(svc.push('lobnan_main',make('bad-version',[record('invoices','invoice-1',{id:'invoice-1',invoiceNumber:'TEMP-wrong',customer:'Changed'},0)])),e=>e instanceof InputError&&e.message==='VERSION_CONFLICT');
 assert.equal(await svc.head('lobnan_main'),1);assert.equal((await svc.bootstrap('lobnan_main')).records[0].value.customer,undefined);
});
test('transaction rolls back all changes if any record fails version validation',async()=>{
 const pool=new FakePostgres(),svc=new SyncService(pool);
 await svc.push('lobnan_main',make('seed-cash',[record('treasuries','treasury-cash-main',{id:'treasury-cash-main',type:'cash_box',accountCode:'CASH-1101',isDefault:true,status:'active',balance:0})]));
 const cmd=make('transaction-reject',[record('parties','new-customer',{id:'new-customer',code:'CUST-NEW',name:'New'}),record('treasuries','treasury-cash-main',{id:'treasury-cash-main',balance:0},0)]);
 await assert.rejects(svc.push('lobnan_main',cmd),/VERSION_CONFLICT/);
 assert.equal((await svc.bootstrap('lobnan_main')).records.some(r=>r.id==='new-customer'),false);
});
test('legacy 71-customer balance snapshot is rejected atomically without touching records',async()=>{
 const pool=new FakePostgres(),svc=new SyncService(pool);
 const all=Array.from({length:71},(_,i)=>record('parties','party-'+i,{id:'party-'+i,balance:100+i}));
 await assert.rejects(svc.push('lobnan_main',make('stale-bulk-party-recalc',all)),
   e=>e instanceof InputError&&e.message==='BULK_PARTY_SNAPSHOT_REJECTED_USE_LEDGER_RECONCILIATION');
 assert.equal((await svc.bootstrap('lobnan_main')).records.length,0);
 assert.equal(await svc.head('lobnan_main'),0);
});

test('bootstrap cursor and change feed preserve versions with pagination',async()=>{
 const pool=new FakePostgres(),svc=new SyncService(pool);
 for(let i=0;i<205;i++) await svc.push('lobnan_main',make('command-'+String(i),[record('parties','cust-'+i,{id:'cust-'+i,code:'CUST-'+i,name:'Customer '+i})]));
 const snap=await svc.bootstrap('lobnan_main');assert.equal(snap.records.length,205);assert.equal(snap.cursor.sequence,205);
 let after=0,total=0;
 while(true){const page=await svc.pull('lobnan_main',after,100); if(!page.length)break;after=page.at(-1).cursor.sequence;total+=page.length;}
 assert.equal(total,205);assert.equal(after,205);
});

test('replayed invoice posting with different journal ids is rejected, not doubled',async()=>{
 const pool=new FakePostgres(),svc=new SyncService(pool);
 const id='inv-protect';
 const revenue=(id)=>record('journalEntries',id,{id,referenceType:'pos_invoice',referenceId:'inv-protect',
  lines:[{accountCode:'1201',debit:8,credit:0},{accountCode:'4101',debit:0,credit:8}]});
 await svc.push('lobnan_main',make('sale-first',[
  record('invoices',id,{id,invoiceNumber:'TEMP-'+id,totalAmount:8}),
  revenue('journal-1')
 ]));
 await assert.rejects(svc.push('lobnan_main',make('sale-replay-different-id',[
  revenue('journal-2')
 ])),e=>e instanceof InputError&&e.message==='DUPLICATE_INVOICE_JOURNAL_REJECTED');
 assert.equal((await svc.bootstrap('lobnan_main')).records.filter(x=>x.entity==='journalEntries').length,1);
 assert.equal(await svc.head('lobnan_main'),1);
});
test('ordinary browser cannot forge internal accounting correction entries',async()=>{
 const pool=new FakePostgres(),svc=new SyncService(pool);
 const illegal=make('fake-adjustment',[record('journalEntries','journal-internal',{
  id:'journal-internal',referenceType:'invoice_correction',referenceId:'inv-1',
  internalCorrection:true,approvedRevision:true,lines:[
    {accountCode:'1201',debit:8,credit:0},{accountCode:'4101',debit:0,credit:8}]
  })]);
 await assert.rejects(svc.push('lobnan_main',illegal),
   e=>e instanceof InputError&&e.message==='INVOICE_CORRECTION_REQUIRES_SERVER_REVISION');
 assert.equal(await svc.head('lobnan_main'),0);
});

test('committed journal entry cannot be rewritten by a later device or command',async()=>{
 const pool=new FakePostgres(),svc=new SyncService(pool);
 const journal=(amount)=>record('journalEntries','je-immutable',{
  id:'je-immutable',referenceType:'manual',referenceId:'manual-source',
  lines:[{accountCode:'1201',debit:amount,credit:0},{accountCode:'4101',debit:0,credit:amount}]
 });
 await svc.push('lobnan_main',make('first-journal',[journal(50)]));
 await assert.rejects(svc.push('lobnan_main',make('tampered-journal',[
  record('stockMovements','unrelated-stock',{id:'unrelated-stock',itemId:'sku-other',type:'out_adjustment',quantity:1}),
  {...journal(500),expectedVersion:1}
 ])), e=>e instanceof InputError&&e.message==='POSTED_ACCOUNTING_EVIDENCE_IMMUTABLE');
 const snap=await svc.bootstrap('lobnan_main');
 assert.equal(snap.records.find(x=>x.id==='je-immutable').value.lines[0].debit,50);
 assert.equal(snap.records.some(x=>x.id==='unrelated-stock'),false);
 assert.equal(await svc.head('lobnan_main'),1);
});
test('historical stock movement is immutable; replacement requires a separate adjustment',async()=>{
 const pool=new FakePostgres(),svc=new SyncService(pool);
 const stock=(qty)=>record('stockMovements','old-stock',{
  id:'old-stock',referenceType:'pos_invoice',referenceNumber:'INV-0009',
  sourceInvoiceId:'immutable-invoice-9',
  itemId:'sku-1',type:'out_sale',quantity:qty,totalValue:qty*2
 });
 await svc.push('lobnan_main',make('original-stock',[stock(3)]));
 await assert.rejects(svc.push('lobnan_main',make('overwrite-stock',[
  {...stock(50),expectedVersion:1}
 ])),e=>e instanceof InputError&&e.message==='POSTED_ACCOUNTING_EVIDENCE_IMMUTABLE');
 assert.equal((await svc.bootstrap('lobnan_main')).records[0].value.quantity,3);
 assert.equal(await svc.head('lobnan_main'),1);
});

test('quotations allocate their own durable sequence without advancing sales, and retries keep the same number',async()=>{
 const pool=new FakePostgres(),svc=new SyncService(pool);
 const ws='lobnan_main';
 const doc=(id,quotation=false)=>make('cmd-'+id,[record('invoices',id,{
   id,invoiceNumber:'TEMP-'+id,...(quotation?{workflowStatus:'quotation',isAccountingPosted:false}:{})
 })]);
 const sale1=await svc.push(ws,doc('sale-first'));
 const quote1=await svc.push(ws,doc('quotation-first',true));
 const sale2=await svc.push(ws,doc('sale-second'));
 const quote2=await svc.push(ws,doc('quotation-second',true));
 assert.equal(sale1.changes[0].value.invoiceNumber,'INV-00000001');
 assert.equal(quote1.changes[0].value.invoiceNumber,'QUO-0001');
 assert.equal(sale2.changes[0].value.invoiceNumber,'INV-00000002');
 assert.equal(quote2.changes[0].value.invoiceNumber,'QUO-0002');
 assert.equal(pool.state.workspaces.get(ws).next_invoice,2);
 assert.deepEqual(await svc.push(ws,doc('quotation-first',true)),quote1);
});

test('treasury metadata rename is one server command, retries are idempotent and stale edits conflict',async()=>{
 const pool=new FakePostgres(),svc=new SyncService(pool),ws='lobnan_main';
 const treasuryId='treasury-test-atomic',accountId='1102';
 const treasury=(name)=>({id:treasuryId,name,type:'bank_app',accountCode:'CASH-2031',
  status:'active',balance:0,currencyBalances:{ILS:0},transactions:[]});
 const account={code:'1102',name:'Shared bank control',type:'asset',balance:0};
 await svc.push(ws,make('treasury-seed',[
  record('accounts',accountId,account),
  record('treasuries',treasuryId,treasury('Original'))
 ]));
 const update=make('treasury-rename-once',[record('treasuries',treasuryId,treasury('Renamed'),1)]);
 const receipt=await svc.push(ws,update);
 assert.deepEqual(await svc.push(ws,update),receipt);
 assert.equal(receipt.changes.length,1);
 const snapshot=await svc.bootstrap(ws);
 assert.equal(snapshot.records.find(x=>x.entity==='treasuries'&&x.id===treasuryId).value.name,'Renamed');
 assert.equal(snapshot.records.find(x=>x.entity==='accounts'&&x.id===accountId).value.name,'Shared bank control');
 await assert.rejects(svc.push(ws,make('treasury-stale-rename',[
  record('treasuries',treasuryId,treasury('Stale'),1)
 ])),e=>e instanceof InputError&&e.message==='VERSION_CONFLICT');
 assert.equal((await svc.bootstrap(ws)).records.find(x=>x.id===treasuryId).value.name,'Renamed');
 assert.equal(await svc.head(ws),2);
});

test('treasury tombstone never deletes the shared ledger bank control account',async()=>{
 const pool=new FakePostgres(),svc=new SyncService(pool),ws='lobnan_main';
 const tid='treasury-test-delete',accountId='1102';
 await svc.push(ws,make('new-treasury',[
  record('accounts',accountId,{code:'1102',name:'Shared bank control',type:'asset',balance:0}),
  record('treasuries',tid,{id:tid,name:'Temporary wallet',type:'bank_app',
   accountCode:'CASH-2077',status:'active',balance:0})
 ]));
 const command=make('delete-treasury-once',[record('treasuries',tid,null,1)]);
 const receipt=await svc.push(ws,command);
 assert.deepEqual(await svc.push(ws,command),receipt);
 const snapshot=await svc.bootstrap(ws);
 assert.equal(snapshot.records.find(x=>x.entity==='treasuries'&&x.id===tid)?.value??null,null);
 assert.equal(snapshot.records.find(x=>x.entity==='accounts'&&x.id===accountId).value.name,'Shared bank control');
 assert.equal(await svc.head(ws),2);
});

test('custom GL account metadata rename is isolated from treasury sub-ledgers',async()=>{
 const pool=new FakePostgres(),svc=new SyncService(pool),ws='lobnan_main';
 const old={code:'1202',name:'Other receivables',type:'asset',balance:0};
 await svc.push(ws,make('account-seed',[record('accounts','1202',old)]));
 const changed={...old,name:'Current receivables'};
 const request=make('account-rename',[record('accounts','1202',changed,1)]);
 await svc.push(ws,request);
 assert.deepEqual((await svc.push(ws,request)).changes[0].value,changed);
 await assert.rejects(svc.push(ws,make('account-stale',[record('accounts','1202',{...old,name:'Stale'},1)])),
  e=>e instanceof InputError&&e.message==='VERSION_CONFLICT');
 assert.equal((await svc.bootstrap(ws)).records.find(x=>x.entity==='accounts'&&x.id==='1202').value.name,'Current receivables');
});

test('manual journal posts ledger deltas exactly once with a server recomputed contract',async()=>{
 const {buildManualJournalPosting,manualJournalCommandId}=await import('../../src/sync-next/manualJournalPosting.mjs');
 const pool=new FakePostgres(),svc=new SyncService(pool),ws='lobnan_main';
 const cash={code:'1202',name:'Misc asset',type:'asset',balance:0};
 const expense={code:'5206',name:'Maintenance expense',type:'expense',balance:0};
 const seed=make('manual-journal-fixture',[
  record('accounts','1202',cash),record('accounts','5206',expense)
 ]);
 await svc.push(ws,seed);
 const rows={accounts:[{id:'1202',version:1,value:cash},{id:'5206',version:1,value:expense}],journalEntries:[]};
 const makeRequest=(suffix)=>({
  id:'mj-'+suffix,
  now:'2026-12-14T12:00:00.000Z',date:'2026-12-14',
  description:'Classify a maintenance expense',
  lines:[{accountCode:'5206',debit:35,credit:0},{accountCode:'1202',debit:0,credit:35}]
 });
 const r=makeRequest('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
 const changes=buildManualJournalPosting(rows,r);
 const command=make(manualJournalCommandId(r),changes.map(c=>
  record(c.entity,c.id,c.value,c.entity==='accounts'?1:0)));
 const receipt=await svc.push(ws,command);
 assert.equal(receipt.changes.length,3);
 assert.deepEqual(await svc.push(ws,command),receipt);
 const snapshot=await svc.bootstrap(ws);
 assert.equal(snapshot.records.find(x=>x.entity==='accounts'&&x.id==='5206').value.balance,35);
 assert.equal(snapshot.records.find(x=>x.entity==='accounts'&&x.id==='1202').value.balance,-35);
 assert.equal(snapshot.records.filter(x=>x.entity==='journalEntries'&&x.value?.referenceType==='manual').length,1);
 assert.equal(await svc.head(ws),2);
});

test('server refuses modified manual financial effect and old non-atomic manual snapshot',async()=>{
 const {buildManualJournalPosting,manualJournalCommandId}=await import('../../src/sync-next/manualJournalPosting.mjs');
 const pool=new FakePostgres(),svc=new SyncService(pool),ws='lobnan_main';
 const a={code:'1202',name:'Misc asset',type:'asset',balance:0};
 const b={code:'5206',name:'Maintenance expense',type:'expense',balance:0};
 await svc.push(ws,make('manual-seed',[record('accounts','1202',a),record('accounts','5206',b)]));
 const r={id:'mj-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',now:'2026-12-14T12:00:00.000Z',
  date:'2026-12-14',description:'Attempted adjustment',
  lines:[{accountCode:'5206',debit:9,credit:0},{accountCode:'1202',debit:0,credit:9}]};
 const rows={accounts:[{id:'1202',value:a},{id:'5206',value:b}],journalEntries:[]};
 const changes=buildManualJournalPosting(rows,r);
 const tampered=changes.map(c=>c.entity==='accounts'&&c.id==='5206'
  ?{...c,value:{...c.value,balance:999}}:c);
 const forged=make(manualJournalCommandId(r),tampered.map(c=>record(c.entity,c.id,c.value,c.entity==='accounts'?1:0)));
 await assert.rejects(svc.push(ws,forged),
  e=>e instanceof InputError&&e.message==='MANUAL_JOURNAL_EFFECT_MISMATCH');
 const legacy=make('manual-legacy-single',[record('journalEntries','je-legacy-manual',{
  id:'je-legacy-manual',date:'2026-12-14',entryNumber:'JE-0004',description:'Old draft',
  referenceType:'manual',lines:[{accountCode:'5206',debit:9,credit:0},{accountCode:'1202',debit:0,credit:9}]
 })]);
 await assert.rejects(svc.push(ws,legacy),
  e=>e instanceof InputError&&e.message==='MANUAL_JOURNAL_LEGACY_COMMAND_REQUIRES_RECONCILIATION');
 assert.equal(await svc.head(ws),1);
});
