import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {countAuthorizedRecordManifest} from '../src/sync-next/manifestCounts';
import {UnifiedRepository} from '../src/sync-next/repository';
import {syncAuditService} from '../src/services/syncAuditService';

const root=resolve(process.cwd(),'src');
function sources(dir:string):string[]{
 return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
  const name=join(dir,entry.name);
  if(entry.isDirectory())return sources(name);
  return /\.(ts|tsx|js|jsx)$/.test(name)&&!/(?:\.test|\.spec)\.(ts|tsx|js|jsx)$/.test(name)?[name]:[];
 });
}
test('all production UI and services have ONE local database, sync coordinator and authoritative transport owner',()=>{
 const constructors=[
  /\bnew\s+LocalSyncDb\s*\(/g,
  /\bnew\s+SyncCoordinator\s*\(/g,
  /\bnew\s+LocalHttpSyncTransport\s*\(/g,
  /\bnew\s+UnifiedRepository\s*\(/g,
  /\bnew\s+BusinessCommandBus\s*\(/g,
  /\bnew\s+CentralBusinessOperations\s*\(/g
 ];
 const found=constructors.map(re=>({name:re.source,files:[] as string[]}));
 for(const filename of sources(root)){
  const body=readFileSync(filename,'utf8');
  const display=relative(process.cwd(),filename).replaceAll('\\','/');
  for(let i=0;i<constructors.length;i++){
   const matches=[...body.matchAll(constructors[i])];
   for(const match of matches)found[i].files.push(display+':'+body.slice(0,match.index).split('\n').length);
  }
  if(display!=='src/services/googleDriveDatabaseSyncService.ts'){
   assert.doesNotMatch(body,
    /(?:from|import\s*\(|require\s*\()['"](?:\.\.\/)*[^'"]*googleDriveDatabaseSyncService(?:\.ts)?['"]/,
    'Legacy cloud database replication must not be connected to runtime: '+display);
  }
 }
 for(const item of found){
  assert.equal(item.files.length,1,'Unexpected second sync/database runtime: '+JSON.stringify(item));
  assert.match(item.files[0],/^src\/data\/dataRuntime\.ts:\d+$/,
   'Shared runtime must be instantiated only at the composition root');
 }
});

test('authorized version manifest returns identity counts without fetching invoices or advancing the cursor',async()=>{
 const rows=[
  {entity:'invoices' as const,id:'invoice1',version:2},
  {entity:'invoices' as const,id:'invoice2',version:1},
  {entity:'inventory' as const,id:'item1',version:3}
 ];
 const counts=countAuthorizedRecordManifest(rows);
 assert.equal(counts.invoices,2);
 assert.equal(counts.inventory,1);
 assert.equal(counts.parties,undefined);
 assert.ok(Object.isFrozen(counts));
 assert.throws(()=>countAuthorizedRecordManifest([rows[0],rows[0]]),
  /RECORD_COUNTS_DUPLICATE_ID/);
 assert.throws(()=>countAuthorizedRecordManifest([{entity:'invoices',id:'id',version:0}] as any),
  /RECORD_COUNTS_INVALID_ENTRY/);
 assert.throws(()=>countAuthorizedRecordManifest(null as any),
  /RECORD_COUNTS_INVALID_MANIFEST/);
 let manifests=0;
 const repository=new UnifiedRepository({} as any,{remote:{
  async fetchRecordManifest(){manifests++;return {cursor:{sequence:13},records:rows}},
  async fetchAuthoritativeBootstrap(){throw Error('FULL_BOOTSTRAP_MUST_NOT_RUN')},
  async fetchCloudSnapshot(){throw Error('FULL_CLOUD_SNAPSHOT_MUST_NOT_RUN')},
  async push(){throw Error('NO_FINANCIAL_MUTATIONS')}
 }} as any);
 assert.deepEqual({...await repository.getAuthoritativeEntityCounts()},
  {invoices:2,inventory:1});
 assert.equal(manifests,1);
 await assert.rejects(()=>new UnifiedRepository({} as any,{remote:{}} as any)
  .getAuthoritativeEntityCounts(),/POSTGRES_RECORD_MANIFEST_UNAVAILABLE/);
});

test('audit screen reads only centrally verified health and manifest counts, with event-driven log updates',()=>{
 const ui=readFileSync(resolve('src/components/SyncAuditStatementView.tsx'),'utf8');
 const repo=readFileSync(resolve('src/sync-next/repository.ts'),'utf8');
 assert.match(ui,/getAuthoritativeEntityCounts\(\)/);
 assert.match(repo,/remote\.fetchRecordManifest\(\)/);
 assert.match(ui,/checkSyncHealth\(\)/);
 assert.match(ui,/syncAuditService\.subscribe\(/);
 assert.match(ui,/unifiedRepository\?\.subscribe\(/);
 assert.doesNotMatch(ui,/fetch\(['"]\/api\/sync\/status/);
 assert.doesNotMatch(ui,/setInterval\(loadLocalLogs/);
 const countStart=ui.indexOf('const loadCloudCounts');
 const countEnd=ui.indexOf('// Explicit-only cloud audit',countStart);
 assert.ok(countStart>0&&countEnd>countStart);
 assert.doesNotMatch(ui.slice(countStart,countEnd),/getCloudSnapshot\(/);
 // The full-data export remains a separately requested diagnostic, never
 // confused with automatic entity count checks.
 assert.match(ui,/prepareMultiSourceDiagnostic\(unifiedRepository\)/);
});

test('audit log subscriptions are local, disposable and never claim server financial approval',()=>{
 const old=(globalThis as any).localStorage;
 const storage=new Map<string,string>();
 (globalThis as any).localStorage={
  getItem:(key:string)=>storage.get(key)||null,
  setItem:(key:string,value:string)=>{storage.set(key,String(value))},
  removeItem:(key:string)=>{storage.delete(key)}
 };
 try{
  let notifications=0;
  const unsubscribe=syncAuditService.subscribe(()=>{notifications++});
  syncAuditService.logEvent({direction:'push',entity:'invoices',
   op:'upsert',status:'pending',commandId:'123e4567-e89b-12d3-a456-426614174000',
   documentId:'inv-1',details:'مخزن محليًا'});
  assert.equal(notifications,1);
  assert.equal(syncAuditService.getAuditLogs()[0].status,'pending');
  syncAuditService.logIssue({endpoint:'head',errorType:'timeout',message:'offline'});
  assert.equal(notifications,2);
  assert.equal(syncAuditService.getConnectionIssues().length,1);
  unsubscribe();
  syncAuditService.clearAuditLogs();
  assert.equal(notifications,2);
 }finally{
  if(old===undefined)delete (globalThis as any).localStorage;
  else (globalThis as any).localStorage=old;
 }
});
