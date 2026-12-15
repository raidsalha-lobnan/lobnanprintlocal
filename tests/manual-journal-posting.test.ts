import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {recordKey} from '../src/sync-next/types';
import {buildManualJournalPosting,manualJournalCommandId} from '../src/sync-next/manualJournalPosting.mjs';

const accounts=()=>[
 {id:'1202',value:{code:'1202',name:'Receivables other',type:'asset',balance:0}},
 {id:'5206',value:{code:'5206',name:'Maintenance cost',type:'expense',balance:0}}
];
const request=()=>({id:'mj-'+crypto.randomUUID(),date:'2026-12-14',
  now:'2026-12-14T12:00:00.000Z',description:'Test maintenance reclassification',
  lines:[{accountCode:'5206',debit:120,credit:0},{accountCode:'1202',debit:0,credit:120}]});
const context=()=>readFileSync(new URL('../src/context/AccountingContext.tsx',import.meta.url),'utf8');

test('balanced journal and both account balances save in ONE durable command after restart',async()=>{
 const ws='mj-ws-'+crypto.randomUUID(),ns='mj-ns-'+crypto.randomUUID();
 const db=new LocalSyncDb(ws,ns),rows={accounts:accounts(),journalEntries:[]};
 const seed=await db.enqueue(rows.accounts.map(a=>({entity:'accounts',id:a.id,value:a.value})));
 await db.ack(seed.id,rows.accounts.map(a=>({entity:'accounts',id:a.id,value:a.value,version:1})));
 const r=request(),changes=buildManualJournalPosting(rows,r);
 assert.equal(changes.length,3);
 const expected=new Map(changes.map(c=>[
  recordKey(c.entity,c.id),rows[c.entity]?.find(row=>row.id===c.id)?.value??null
 ]));
 const saved=await db.enqueue(changes,manualJournalCommandId(r),undefined,undefined,expected);
 const pending=await db.pending();
 assert.equal(pending.length,1);
 assert.equal(pending[0].changes.length,3);
 assert.equal(saved.id,pending[0].id);
 await db.close();
 const resumed=new LocalSyncDb(ws,ns);
 assert.equal((await resumed.pending()).length,1);
 const visible=await resumed.listVisibleGrouped(['accounts','journalEntries']);
 assert.equal(visible.accounts.find(a=>a.id==='5206')?.value?.balance,120);
 assert.equal(visible.accounts.find(a=>a.id==='1202')?.value?.balance,-120);
 assert.equal(visible.journalEntries.length,1);
 await resumed.close();
});

test('control accounts and ledger drift fail before writing a journal',()=>{
 const rows={accounts:[...accounts(),{id:'1101',value:{code:'1101',name:'Cash control',type:'asset',balance:0}}],journalEntries:[]};
 const cash=request();cash.lines[1].accountCode='1101';
 assert.throws(()=>buildManualJournalPosting(rows,cash),/MANUAL_JOURNAL_CONTROL_ACCOUNT_REQUIRES_SPECIAL_POSTING/);
 const drift={accounts:accounts().map(a=>a.id==='1202'?{...a,value:{...a.value,balance:20}}:a),journalEntries:[]};
 assert.throws(()=>buildManualJournalPosting(drift,request()),/MANUAL_JOURNAL_LEDGER_BASELINE_REVIEW:1202/);
});

test('stale account baseline aborts account and journal changes together',async()=>{
 const db=new LocalSyncDb('mj-conflict-'+crypto.randomUUID(),'mj-conflict-'+crypto.randomUUID());
 const rows={accounts:accounts(),journalEntries:[]};
 const seed=await db.enqueue(rows.accounts.map(a=>({entity:'accounts',id:a.id,value:a.value})));
 await db.ack(seed.id,rows.accounts.map(a=>({entity:'accounts',id:a.id,value:a.value,version:1})));
 const r=request(),changes=buildManualJournalPosting(rows,r);
 const wrong=new Map(changes.map(c=>[
  recordKey(c.entity,c.id),c.entity==='accounts'&&c.id==='5206'?{...rows.accounts[1].value,balance:999}
   :rows[c.entity]?.find(row=>row.id===c.id)?.value??null
 ]));
 await assert.rejects(()=>db.enqueue(changes,manualJournalCommandId(r),undefined,undefined,wrong),
   /PURCHASE_CONCURRENT_MODIFICATION_REOPEN/);
 assert.equal((await db.pending()).length,0);
 assert.equal((await db.listVisibleGrouped(['journalEntries'])).journalEntries.length,0);
 await db.close();
});

test('manual journal UI and context wait for local save before publishing projected balances',()=>{
 const source=context();
 const a=source.indexOf("  const manualJournalInFlight=");
 const b=source.indexOf("  // Expenses & Operating Costs (",a);
 assert.ok(a>=0&&b>a);
 const section=source.slice(a,b);
 assert.match(section,/await queueCatalogBundle\('manual-journal'/);
 assert.ok(section.indexOf("await queueCatalogBundle('manual-journal'")<section.indexOf('setJournalEntries(prev=>'));
 assert.ok(section.indexOf("await queueCatalogBundle('manual-journal'")<section.indexOf('setAccounts(prev=>'));
 assert.doesNotMatch(section,/pushToServerSync\(|persistLocalRecord\(|localStorage\.setItem\(/);
 const ui=readFileSync(new URL('../src/components/AccountingView.tsx',import.meta.url),'utf8');
 assert.match(ui,/await addJournalEntry\(/);
 assert.match(ui,/manualEntryInFlight\.current=true/);
 assert.match(ui,/حفظ القيد محليًا للمزامنة/);
});

test('manual journal accepts a valid next local date across the UTC midnight boundary',()=>{
 const r=request();
 r.now='2026-12-14T22:30:00.000Z';
 r.date='2026-12-15';
 assert.equal(buildManualJournalPosting({accounts:accounts(),journalEntries:[]},r).length,3);
 r.date='2026-12-17';
 assert.throws(()=>buildManualJournalPosting({accounts:accounts(),journalEntries:[]},r),
   /MANUAL_JOURNAL_INVALID_REQUEST/);
});


test('staging journal entry button fails closed when all existing GL accounts are protected',()=>{
 const ui=readFileSync(new URL('../src/components/AccountingView.tsx',import.meta.url),'utf8');
 assert.match(ui,/disabled=\{manualEntryAccounts\.length===0\}/);
 assert.match(ui,/accounts\.length>0&&manualEntryAccounts\.length===0/);
 assert.match(ui,/لا توجد حسابات مؤهلة لقيد اليومية اليدوي/);
 assert.match(ui,/لن ننشئ قيودًا أو حسابات بديلة تلقائيًا/);
 const eligibility=readFileSync(new URL('../src/sync-next/manualJournalPosting.mjs',import.meta.url),'utf8');
 assert.match(eligibility,/!!account&&!account\.isSystem/);
 assert.match(eligibility,/!protectedCodes\.has\(account\.code\)/);
});
