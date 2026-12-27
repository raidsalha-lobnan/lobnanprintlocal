import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {recordKey,type StoredRecord,type ServerCursor,type ServerEvent,type SyncCommand} from '../src/sync-next/types';
import {projectLocalVisibleRecords} from '../src/sync-next/localVisibleProjection';

const cursor=(sequence:number):ServerCursor=>({
  seconds:1794475000,nanoseconds:sequence,
  eventId:'projection-event-'+sequence,sequence
});
const row=(entity:StoredRecord['entity'],id:string,version:number,value:StoredRecord['value']):StoredRecord=>
  ({key:recordKey(entity,id),entity,id,version,value});
const db=()=>new LocalSyncDb('phase3-'+crypto.randomUUID(),'phase3-local-projection');
const allThree=async(local:LocalSyncDb,entity:StoredRecord['entity'],id:string)=>{
  const single=(await local.listVisible(entity)).find(v=>v.id===id)??null;
  const grouped=(await local.listVisibleGrouped([entity]))[entity].find(v=>v.id===id)??null;
  const keyed=(await local.listVisibleByKeys([{entity,id}]))[recordKey(entity,id)]??null;
  assert.deepEqual(single,grouped,'single and grouped screen must agree');
  assert.deepEqual(keyed,grouped,'exact-ID refresh and grouped hydration must agree');
  return single;
};

test('two offline drafts of a NEW record show the latest version in ALL UI reads, without rewriting outbox',async()=>{
  const local=db();
  try{
    const first=await local.enqueue([{
      entity:'dailyEntrySheets',id:'s1',value:{id:'s1',name:'first',notes:'keep'}
    }],'phase3-command-0001');
    const second=await local.enqueue([{
      entity:'dailyEntrySheets',id:'s1',value:{id:'s1',name:'second',notes:'keep'}
    }],'phase3-command-0002');
    assert.equal(first.changes[0].expectedVersion,0);
    assert.equal(second.changes[0].expectedVersion,1);
    const originalQueue=JSON.stringify(await local.pending());
    const view=await allThree(local,'dailyEntrySheets','s1');
    assert.equal(view?.value?.name,'second');
    assert.equal(view?.pending,true);
    assert.equal(view?.version,1,'presentation version is not a fabricated server ACK');
    assert.equal(JSON.stringify(await local.pending()),originalQueue,
      'reads cannot clear, reorder, rebase, acknowledge or change financial command IDs');
    assert.deepEqual(await local.cursor(),null,'no remote cursor may be invented');
  }finally{await local.close();}
});

test('queued edit then deletion stays hidden across all screens, survives reload, and is never ACKed by a read',async()=>{
  const workspace='phase3-reopen-'+crypto.randomUUID(), namespace='phase3-restart';
  const local=new LocalSyncDb(workspace,namespace);
  await local.enqueue([{entity:'dailyEntrySheets',id:'s2',value:{id:'s2',name:'draft'}}],
    'phase3-delete-0001');
  await local.enqueue([{entity:'dailyEntrySheets',id:'s2',value:null}],
    'phase3-delete-0002');
  assert.equal(await allThree(local,'dailyEntrySheets','s2'),null);
  const before=JSON.stringify(await local.pending());
  await local.close();
  const reopened=new LocalSyncDb(workspace,namespace);
  try{
    assert.equal(await allThree(reopened,'dailyEntrySheets','s2'),null);
    assert.equal(JSON.stringify(await reopened.pending()),before);
    assert.equal((await reopened.pending()).length,2);
  }finally{await reopened.close();}
});

test('newer authoritative server row wins against stale pending edit on ALL screen paths',async()=>{
  const local=db();
  try{
    await local.initializeAuthoritativeSnapshot([
      row('parties','p1',2,{id:'p1',name:'server-2',balance:200})
    ],cursor(1));
    const command=await local.enqueue([{
      entity:'parties',id:'p1',value:{id:'p1',name:'offline-edit',balance:200}
    }],'phase3-stale-0001');
    assert.equal(command.changes[0].expectedVersion,2);
    const event:ServerEvent={
      commandId:'another-device-commit',cursor:cursor(2),changes:[{
        entity:'parties',id:'p1',version:3,value:{id:'p1',name:'server-3',balance:200}
      }]
    };
    await local.applyEvent(event);
    const queueBefore=JSON.stringify(await local.pending());
    const projected=await allThree(local,'parties','p1');
    assert.equal(projected?.value?.name,'server-3');
    assert.equal(projected?.version,3);
    assert.equal(projected?.pending,false);
    assert.equal(JSON.stringify(await local.pending()),queueBefore,
      'a stale command must remain available for conflict review');
  }finally{await local.close();}
});

test('settings field patches preserve unrelated fields and behave identically in all three views',async()=>{
  const local=db();
  try{
    await local.initializeAuthoritativeSnapshot([
      row('settings','global',4,{id:'global',companyName:'Original',footer:'Old',printer:'A'})
    ],cursor(5));
    const patch1={id:'global',_settingsPatchV1:true,
      changes:{footer:'New'},before:{footer:'old-fingerprint'}};
    const patch2={id:'global',_settingsPatchV1:true,
      changes:{printer:'B'},before:{printer:'old-fingerprint'}};
    await local.enqueue([{entity:'settings',id:'global',value:patch1}],
      'phase3-settings-0001');
    await local.enqueue([{entity:'settings',id:'global',value:patch2}],
      'phase3-settings-0002');
    const view=await allThree(local,'settings','global');
    assert.equal(view?.value?.companyName,'Original');
    assert.equal(view?.value?.footer,'New');
    assert.equal(view?.value?.printer,'B');
    assert.equal(view?.value?._settingsPatchV1,undefined);
    assert.equal((await local.pending()).length,2);
  }finally{await local.close();}
});

test('invoice revision remains server-authoritative and keeps original document number',async()=>{
  const local=db();
  try{
    const official={id:'inv-1',invoiceNumber:'INV-00000198',totalAmount:700,isAccountingPosted:true};
    await local.initializeAuthoritativeSnapshot([
      row('invoices','inv-1',3,official)
    ],cursor(7));
    const revision=await local.enqueue([{
      entity:'invoices',id:'inv-1',value:{...official,totalAmount:800}
    }],'phase3-revision-0001',undefined,3);
    assert.equal(revision.invoiceRevision,true);
    const before=JSON.stringify(await local.pending());
    const view=await allThree(local,'invoices','inv-1');
    assert.deepEqual(view?.value,official);
    assert.equal(view?.pending,false);
    assert.equal(view?.version,3);
    assert.equal(JSON.stringify(await local.pending()),before);
  }finally{await local.close();}
});

test('pure projector retains atomic bundle identities and same-version optimistic behavior',()=>{
  const original=row('inventory','sku1',7,{id:'sku1',stockQuantity:50});
  const command=(id:string,invoice:string,stock:number,stamp:number):SyncCommand=>({
    id,workspaceId:'lobnan_main',atomicInvoiceId:invoice,
    createdAt:stamp,attempts:0,retryAt:0,status:'pending',
    changes:[
      {entity:'invoices',id:invoice,expectedVersion:0,
        value:{id:invoice,invoiceNumber:'TEMP-'+invoice,totalAmount:100}},
      {entity:'inventory',id:'sku1',expectedVersion:7,
        value:{id:'sku1',stockQuantity:stock}}
    ]
  });
  const commands=[
    command('atomic-b-00002','inv-b',46,20),
    command('atomic-a-00001','inv-a',48,10)
  ];
  const before=JSON.stringify(commands);
  const projected=projectLocalVisibleRecords([original],commands,()=>true);
  assert.equal(projected.get('inventory')?.get('sku1')?.value?.stockQuantity,46,
    'keep the previously established grouped-screen optimistic behavior for independent sales');
  assert.equal(projected.get('invoices')?.get('inv-a')?.value?.invoiceNumber,'TEMP-inv-a');
  assert.equal(JSON.stringify(commands),before,'projection does not reorder or mutate atomic commands');
});

test('read projection has no storage, sync, transport or numbering side effects',()=>{
  const code=readFileSync(new URL('../src/sync-next/localVisibleProjection.ts',import.meta.url),'utf8');
  const local=readFileSync(new URL('../src/sync-next/localDb.ts',import.meta.url),'utf8');
  assert.doesNotMatch(code,/indexedDB|objectStore|\.put\(|\.add\(|\.delete\(|\bfetch\s*\(|\bpush\s*\(|\brequestSync\s*\(/);
  assert.match(local,/const DB_VERSION = 3/);
  assert.match(local,/const OUTBOX = 'outbox'/);
  assert.match(local,/const RECEIPTS = 'receipts'/);
  assert.equal((local.match(/projectLocalVisibleRecords\(/g)||[]).length,4,
    'all existing local read routes and the new actor-scoped audit must share one projection');
  const audit=local.slice(local.indexOf('async readAuditRows('),local.indexOf('/** Whether IndexedDB'));
  assert.match(audit,/transaction\(\[RECORDS,OUTBOX\],'readonly'\)/);
  assert.match(audit,/outbox\.filter\(c=>c\.actorId===actor&&c\.workspaceId===this\.workspaceId\)/);
  assert.doesNotMatch(audit,/\.put\(|\.delete\(|\bfetch\s*\(|\brequestSync\s*\(/);
  assert.match(local,/if\(!entities\.length\)return \{\}/,
    'empty grouped reads must not open and scan IndexedDB');
});
