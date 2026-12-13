import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createExcelDraftRepository} from '../src/services/excelDraftRepository';
import {parseExcelRowSelection} from '../src/services/excelRowSelection';
import {writeExcelPreference} from '../src/services/excelStoragePreferences';

test('browser imports Excel drafts even after LocalStorage is completely full',async()=>{
 const stored=(globalThis as any).localStorage,session=(globalThis as any).sessionStorage;
 const mem=new Map<string,string>();
 (globalThis as any).localStorage={
  getItem:(key:string)=>mem.get(key)??null,
  setItem:()=>{throw new DOMException('The quota has been exceeded','QuotaExceededError');}
 };
 (globalThis as any).sessionStorage={
  getItem:()=>null,setItem:()=>{},removeItem:()=>{}
 };
 try{
  assert.ok(parseExcelRowSelection('17750-17817').count===68);
  assert.equal(writeExcelPreference('accounting_live_sheet_selected_rows_v1','17750-17817'),'session');
  const repository=createExcelDraftRepository({});
  assert.equal(repository.kind,'indexeddb');
  const prior=await repository.load();
  const revision=prior?.revision||0;
  const drafts=[{id:'test-lobnan-quota-'+crypto.randomUUID(),customerName:'فوزي',
   items:[{id:'it1',itemName:'جلد',count:8,totalAmount:1524}]}] as any[];
  const ledger={schema:1 as const,rows:{
   'od:0123456789abcdef':{rowKey:'od:0123456789abcdef',fingerprint:'hash',
    stage:'draft' as const,updatedAt:Date.now()}
  }};
  const committed=await repository.save({
   expectedRevision:revision,drafts,ledger
  });
  const reopened=createExcelDraftRepository({});
  const saved=await reopened.load();
  assert.equal(saved?.revision,committed.revision);
  assert.deepEqual(saved?.drafts,drafts);
  assert.deepEqual(saved?.ledger,ledger);
  // The previous legacy LocalStorage remains untouched.
  assert.equal(mem.size,0);
  await assert.rejects(
   reopened.save({expectedRevision:revision,drafts:[],ledger}),
   /EXCEL_DRAFT_VAULT_REVISION_CONFLICT_OR_QUOTA/
  );
  assert.equal((await reopened.load())?.drafts.length,1);
 }finally{
  if(stored===undefined)delete (globalThis as any).localStorage;
  else (globalThis as any).localStorage=stored;
  if(session===undefined)delete (globalThis as any).sessionStorage;
  else (globalThis as any).sessionStorage=session;
 }
});
test('desktop keeps its own secure pinned vault and never silently writes browser IndexedDB',async()=>{
 let loaded=0,written=0;
 const native=createExcelDraftRepository({
  excelDraftsLoad:async()=>{loaded++;return null;},
  excelDraftsSave:async()=>{written++;return {revision:1};}
 });
 assert.equal(native.kind,'desktop');
 assert.equal(await native.load(),null);
 await native.save({expectedRevision:0,drafts:[],ledger:{schema:1,rows:{}}});
 assert.equal(loaded,1);assert.equal(written,1);
});
test('server-side or unsupported browser denies saving rather than falling back to LocalStorage',async()=>{
 const old=(globalThis as any).indexedDB;
 (globalThis as any).indexedDB=undefined;
 try{
  await assert.rejects(createExcelDraftRepository({}).save({
   expectedRevision:0,drafts:[],ledger:{schema:1,rows:{}}
  }),/EXCEL_DRAFT_INDEXEDDB_UNAVAILABLE/);
 }finally{(globalThis as any).indexedDB=old;}
});
