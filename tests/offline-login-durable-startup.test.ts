import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {IDBFactory} from 'fake-indexeddb';
import type {StoredRecord} from '../src/sync-next/types';

// Exercise the real production secure-users branch (tsx alone has no Vite
// import.meta.env). No stubbed verifiedCache callback or server requests.
type Runtime=typeof import('../src/services/secureAuth') &
  typeof import('../src/sync-next/localDb') &
  typeof import('../src/sync-next/boot') & typeof import('../src/data/dataRuntime');
let runtime:Runtime;
let temp:string;
const namespace='lobnan-offline-postgres-v1';
const workspace='lobnan_main';
let dbName:string;
let scopedNamespace:string;
const alice={id:'alice',username:'alice',email:'alice@example.invalid',
  status:'active',fullName:'Alice',roleId:'cashier',allowedBranchIds:['one']};
const record=(entity:StoredRecord['entity'],id:string,value:StoredRecord['value']):StoredRecord=>
  ({key:entity+'\u001f'+id,entity,id,version:1,value});
const directory=[
  record('users','alice',alice),
  record('roles','cashier',{id:'cashier',permissions:{viewInvoices:true}})
];
const cursor={sequence:17,eventId:'snapshot',seconds:0,nanoseconds:0};
const invoice=(id:string)=>({entity:'invoices' as const,id,value:{
  id,invoiceNumber:'TEMP-'+id,totalAmount:93
}});
const storage=()=>{
 const map=new Map<string,string>();
 return {getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>map.set(k,v),
  removeItem:(k:string)=>map.delete(k)};
};
const response=(token:string,user=alice)=>Response.json({token,user,expiresInSeconds:3600});
const down=()=>new Response(null,{status:502});
let restore=()=>{};
let nativeStores:Record<string,any[]>;
let allNative:Map<string,Record<string,any[]>>;
let auth:Map<string,string>;
let windowEvents:EventTarget;
let layer:Awaited<ReturnType<Runtime['createUnifiedDataLayer']>>|undefined;

test.before(async()=>{
 temp=await mkdtemp(join(tmpdir(),'verified-login-'));
 const outfile=join(temp,'runtime.mjs');
 await build({
  stdin:{contents:`
   export * from './src/services/secureAuth';
   export * from './src/sync-next/localDb';
   export * from './src/sync-next/boot';
   export * from './src/data/dataRuntime';
  `,resolveDir:process.cwd()},
  bundle:true,platform:'node',format:'esm',outfile,
  define:{'import.meta.env.VITE_SYNC_LOGIN_MODE':'"users"'}
 });
 runtime=await import(pathToFileURL(outfile).href);
 assert.equal(runtime.secureLoginEnabled(),true);
 scopedNamespace=await runtime.accountOfflineNamespace(alice.id);
 dbName=scopedNamespace+'-'+workspace;
});
test.after(async()=>{if(temp)await rm(temp,{recursive:true,force:true})});
test.beforeEach(async()=>{
 const global=globalThis as any;
 const original=global.fetch;
 const keys=['indexedDB','localStorage','sessionStorage','navigator','electronAPI','window','document'];
 const old=keys.map(k=>Object.getOwnPropertyDescriptor(global,k));
 auth=new Map();nativeStores={};allNative=new Map([[dbName,nativeStores]]);
 const enrolled=auth,pinned=allNative;
 windowEvents=new EventTarget();
 const values=[new IDBFactory(),storage(),storage(),{onLine:true},{
   sqliteLocalStorage:true,
   readStores:async(name:string)=>structuredClone(pinned.get(name)||{}),
   writeStores:async(name:string,patch:Record<string,any[]>)=>{
     const stores=pinned.get(name)||{};Object.assign(stores,structuredClone(patch));pinned.set(name,stores);return true;
   },
   readOfflineAuth:async(key:string)=>enrolled.get(key)??null,
   writeOfflineAuth:async(key:string,value:string)=>{enrolled.set(key,value);return true;}
 },windowEvents,new EventTarget()];
 keys.forEach((key,i)=>Object.defineProperty(global,key,{configurable:true,value:values[i]}));
 restore=()=>{
  runtime.clearSession();global.fetch=original;
  keys.forEach((k,i)=>{if(old[i])Object.defineProperty(global,k,old[i]!);else delete global[k]});
 };
 global.fetch=async()=>response('original-token');
 await runtime.loginOnline(alice.email,'correct');
 const db=new runtime.LocalSyncDb(workspace,scopedNamespace,alice.id);
 try{
  await db.initializeAuthorizedAccountSnapshot([...directory,
   record('invoices','confirmed',{id:'confirmed',invoiceNumber:'INV-001',totalAmount:250})],cursor,[]);
  await db.refreshAuthorizedDirectory(directory,alice.id);
  await db.enqueue([invoice('pending-before-restart')],'stable-old-command');
 }finally{await db.close();}
 // Simulate the historical missing marker, with all authoritative records,
 // actor proofs, and pending invoice still in the pinned native SQLite copy.
 nativeStores.meta=nativeStores.meta.filter(row=>row.key!=='authoritativeBootstrap');
 runtime.clearSession();
 Object.defineProperty(global,'indexedDB',{configurable:true,value:new IDBFactory()});
});
test.afterEach(async()=>{
 if(layer){layer.stop();await layer.local.close();layer=undefined;}
 restore();
});
async function eventually(predicate:()=>boolean|Promise<boolean>){
 for(let i=0;i<300;i++){if(await predicate())return;await new Promise(r=>setTimeout(r,20));}
 assert.fail('expected background operation did not complete');
}

test('installed app restores missing local authority before server login; saves, then resumes same outbox after authorized reconnect',{timeout:10000},async()=>{
 let finish!:(r:Response)=>void;
 const paths:string[]=[];
 let healthy=false,authorizedDirectoryRequested=false;
 const sent:string[]=[];
 const serverRecords=[...directory,record('invoices','confirmed',{id:'confirmed',invoiceNumber:'INV-001',totalAmount:250})];
 globalThis.fetch=async (input,options)=>{
  const path=new URL(String(input)).pathname;paths.push(path);
  if(path.endsWith('/auth/login'))return new Promise<Response>(resolve=>{finish=resolve;});
  if(!healthy)return down();
  if(path.endsWith('/auth/directory')){authorizedDirectoryRequested=true;return Response.json({records:directory});}
  if(path.endsWith('/head'))return Response.json({sequence:17});
  if(path.endsWith('/events'))return Response.json({events:[]});
  if(path.endsWith('/settings/current'))return Response.json({id:null,version:0});
  if(path.endsWith('/records/manifest'))return Response.json({records:serverRecords.map(({entity,id,version})=>({entity,id,version})),cursor});
  if(path.endsWith('/push')){
   const command=JSON.parse(String(options?.body));
   sent.push(command.id);
   assert.equal(command.actorId,undefined,'actor is authenticated by bearer, not wire impersonation');
   const changes=command.changes.map(c=>({
    entity:c.entity,id:c.id,value:c.value,version:c.expectedVersion+1
   }));
   serverRecords.push(...changes.map(c=>({...c,key:c.entity+'\u001f'+c.id})));
   return Response.json({commandId:command.id,changes});
  }
  return new Response(null,{status:503});
 };
 const before=structuredClone(nativeStores.outbox);
 assert.equal((await runtime.loginLocalFirst(alice.email,'correct')).id,alice.id);
 layer=await runtime.createUnifiedDataLayer(workspace);
 assert.deepEqual(paths,['/api/v1/auth/login'],'local startup must not await the tunnel');
 assert.equal(await layer.local.bootstrapStatus(),'initialized');
 assert.deepEqual(await layer.local.cursor(),cursor);
 assert.deepEqual(nativeStores.outbox,before);
 assert.equal((await layer.local.listVisible('invoices')).length,2);
 await layer.local.enqueue([invoice('pending-while-offline')],'stable-new-command');
 assert.equal(nativeStores.outbox.length,2);
 assert.deepEqual(nativeStores.outbox.map(c=>c.id).sort(),['stable-new-command','stable-old-command']);
 finish(down());
 await runtime.waitForLoginCheck();
 await eventually(()=>paths.includes('/api/v1/auth/directory'));
 assert.equal(runtime.getCurrentSessionProfile()?.id,alice.id);
 assert.deepEqual(sent,[]);
 assert.equal((await layer.local.pending()).length,2);
 healthy=true;
 // Once the failed request has settled, an online event triggers a fresh
 // directory verification. Do not assume timing of the async failure handler.
 await eventually(()=>{
  if(authorizedDirectoryRequested)return true;
  windowEvents.dispatchEvent(new Event('online'));
  return false;
 });
 // IDB transaction completion precedes the native SQLite mirror acknowledgement.
 // Wait for both durable stores and the entire synchronization pass to settle.
 let running=true;
 const unsubscribe=layer.coordinator.onState(state=>{running=state.running;});
 try{await eventually(async()=>!running&&nativeStores.outbox.length===0&&
   !(await layer!.local.pending()).length);}
 finally{unsubscribe();}
 assert.deepEqual(sent.sort(),['stable-new-command','stable-old-command']);
 assert.ok(paths.lastIndexOf('/api/v1/auth/directory')<paths.indexOf('/api/v1/push'));
 assert.equal(nativeStores.outbox.length,0);
 assert.equal((await layer.local.listVisible('invoices')).length,3);
});

for(const [label,mutate] of [
 ['different actor',()=>{nativeStores.meta.find(r=>r.key==='verifiedEmployeeRosterV1').value.actorId='other';}],
 ['missing cursor',()=>{nativeStores.meta=nativeStores.meta.filter(r=>r.key!=='serverCursor');}],
 ['different permissions',()=>{nativeStores.records.find(r=>r.entity==='users').value.roleId='admin';}],
 ['missing directory role',()=>{nativeStores.records=nativeStores.records.filter(r=>r.entity!=='roles');}],
] as const){
 test('real offline gate rejects '+label+' without changing financial data',async()=>{
  mutate();
  const before=structuredClone(nativeStores.outbox),records=structuredClone(nativeStores.records);
  globalThis.fetch=async()=>down();
  await assert.rejects(runtime.loginLocalFirst(alice.email,'correct'),error=>{
   assert.ok(error instanceof runtime.OfflineUnlockUnavailable);
   assert.equal(error.message,'OFFLINE_CACHE_INVALID');
   return true;
  });
  assert.equal(runtime.getCurrentSessionProfile(),null);
  assert.deepEqual(nativeStores.outbox,before);
  assert.deepEqual(nativeStores.records,records);
 });
}

test('confirmed denial after immediate local unlock closes the session; preserves unsynced invoice',async()=>{
 let finish!:(r:Response)=>void;
 globalThis.fetch=()=>new Promise<Response>(resolve=>{finish=resolve;});
 await runtime.loginLocalFirst(alice.email,'correct');
 layer=await runtime.createUnifiedDataLayer(workspace);
 finish(new Response(null,{status:401}));
 await runtime.waitForLoginCheck();
 assert.equal(runtime.getCurrentSessionProfile(),null);
 await assert.rejects(layer.local.pending(),/SESSION_LOGIN_REQUIRED/);
 assert.equal(nativeStores.outbox[0].id,'stable-old-command');
 await assert.rejects(runtime.loginOffline(alice.email,'correct'));
});

test('two independent accounts migrate only their own commands; offline relaunch uses separate SQLite data and cursors', {timeout:15000},async()=>{
 const bob={...alice,id:'bob',username:'bob',email:'bob@example.invalid',roleId:'role-bob',allowedBranchIds:['branch-bob']};
 const charlie={...alice,id:'charlie',username:'charlie',email:'charlie@example.invalid',roleId:'role-charlie',allowedBranchIds:['branch-charlie']};
 const people=[bob,charlie];
 const dir=(user:typeof bob)=>[
   record('users',user.id,user),
   record('roles',user.roleId,{id:user.roleId,code:'CASHIER',permissions:{view:true,viewInvoices:true}})
 ];
 const snapshots=people.map((user,i)=>({records:[...dir(user),
   record('invoices','confirmed-'+user.id,{id:'confirmed-'+user.id,totalAmount:100+i})],
   cursor:{...cursor,sequence:50+i}
 }));
 const legacy=new runtime.LocalSyncDb(workspace,namespace);
 let boots=0;
 const sent:string[]=[];
 globalThis.fetch=async(input,options)=>{
  const path=new URL(String(input)).pathname;
  if(path.endsWith('/auth/login')){
   const user=people.find(u=>u.email===JSON.parse(String(options?.body)).identifier)!;
   assert.ok(user);
   return response('token-'+user.id,user);
  }
  if(path.endsWith('/health'))return Response.json({ok:true,features:{accountBootstrapPagesV1:false}});
  if(path.endsWith('/bootstrap')){
   const user=runtime.getCurrentSessionProfile()!;
   const i=people.findIndex(u=>u.id===user.id);
   assert.ok(i>=0);
   boots++;
   // Simulate losing connectivity as soon as the authorized snapshot arrives.
   (navigator as any).onLine=false;
   return Response.json(snapshots[i]);
  }
  sent.push(path);
  return down();
 };
 const original:any[]=[];
 try{
  for(const user of people){
   await runtime.loginOnline(user.email,'correct');
   if(user===bob)await legacy.initializeAuthoritativeSnapshot(people.flatMap(dir),cursor);
   original.push(await legacy.enqueue([invoice('legacy-'+user.id)],'legacy-command-'+user.id));
  }
  runtime.clearSession();
  original.push(await legacy.enqueue([invoice('legacy-unowned')],'legacy-command-unowned'));
  for(let i=0;i<people.length;i++){
   const user=people[i];
   (navigator as any).onLine=true;
   await runtime.loginOnline(user.email,'correct');
   layer=await runtime.createUnifiedDataLayer(workspace);
   assert.equal((await layer.local.cursor())?.sequence,50+i);
   assert.deepEqual(await layer.local.pending(),[original[i]]);
   assert.deepEqual((await layer.local.listVisible('invoices')).map(x=>x.id).sort(),['confirmed-'+user.id,'legacy-'+user.id].sort());
   await layer.local.enqueue([invoice('new-'+user.id)],'new-command-'+user.id);
   const old=layer.local;
   layer.stop();await old.close();layer=undefined;runtime.clearSession();
   await assert.rejects(old.pending(),/SESSION_LOGIN_REQUIRED|LOCAL_STORAGE_SESSION_CLOSED/);
  }
  assert.equal(boots,2);
  assert.deepEqual(await legacy.pending(),original);
  assert.deepEqual(sent,[]);
  Object.defineProperty(globalThis,'indexedDB',{configurable:true,value:new IDBFactory()});
  (navigator as any).onLine=false;
  globalThis.fetch=async()=>{throw Error('OFFLINE_NETWORK_MUST_NOT_BE_USED');};
  for(let i=0;i<people.length;i++){
   const user=people[i];
   await assert.rejects(runtime.loginLocalFirst(user.email,'wrong'),/BAD_USERNAME_OR_PASSWORD/);
   assert.equal((await runtime.loginLocalFirst(user.email,'correct')).id,user.id);
   layer=await runtime.createUnifiedDataLayer(workspace);
   assert.equal((await layer.local.cursor())?.sequence,50+i);
   assert.deepEqual((await layer.local.pending()).map(c=>[c.id,c.actorId]),[
    ['legacy-command-'+user.id,user.id],['new-command-'+user.id,user.id]
   ]);
   assert.deepEqual((await layer.local.listVisible('invoices')).map(x=>x.id).sort(),
    ['confirmed-'+user.id,'legacy-'+user.id,'new-'+user.id].sort());
   layer.stop();await layer.local.close();layer=undefined;runtime.clearSession();
  }
  assert.equal(boots,2);
 }finally{await legacy.close();}
});

test('a changed role locks the account and replaces old confirmed scope only after online authentication',async()=>{
 (navigator as any).onLine=false;
 await runtime.loginLocalFirst(alice.email,'correct');
 layer=await runtime.createUnifiedDataLayer(workspace);
 const nextRole={id:'cashier',permissions:{viewInvoices:false}};
 const oldOutbox=structuredClone(nativeStores.outbox);
 await assert.rejects(layer.local.applyEvents([{
  commandId:'role-update',changes:[{entity:'roles',id:'cashier',value:nextRole,version:2}],
  cursor:{...cursor,sequence:18}
 }]),/SESSION_ACCESS_CHANGED/);
 assert.equal(runtime.getCurrentSessionProfile(),null);
 assert.deepEqual(nativeStores.outbox,oldOutbox);
 assert.equal(nativeStores.meta.find(r=>r.key==='serverCursor').value.sequence,17);
 layer.stop();await layer.local.close();layer=undefined;
 await assert.rejects(runtime.loginLocalFirst(alice.email,'correct'));
 (navigator as any).onLine=true;
 globalThis.fetch=async(input)=>{
  const path=new URL(String(input)).pathname;
  if(path.endsWith('/auth/login'))return response('revalidated');
  if(path.endsWith('/health'))return Response.json({ok:true,features:{accountBootstrapPagesV1:false}});
  if(path.endsWith('/bootstrap')){
   (navigator as any).onLine=false;
   return Response.json({records:[directory[0],{...directory[1],version:2,value:nextRole}],cursor:{...cursor,sequence:18}});
  }
  throw Error('unexpected network call '+path);
 };
 await runtime.loginOnline(alice.email,'correct');
 layer=await runtime.createUnifiedDataLayer(workspace);
 assert.deepEqual(await layer.local.listVisible('invoices'),[]);
 const commands=await layer.local.pending();
 assert.equal(commands.length,1);
 assert.equal(commands[0].id,oldOutbox[0].id);
 assert.deepEqual(commands[0].changes,oldOutbox[0].changes);
 assert.equal(commands[0].status,'conflict');
 assert.equal(commands[0].error,'AUTHORIZATION_SCOPE_CHANGED_REVIEW_REQUIRED');
 assert.equal(await layer.local.canOpenVerifiedOfflineCache(alice.id),true);
});

test('activated cached Windows account remains locally writable while server login and native drain never respond; no sync before view is ready', {timeout:10000},async()=>{
 const paths:string[]=[],phases:string[]=[];let drainCalls=0,reservations=0;
 const bridge=(globalThis as any).electronAPI;
 bridge.backgroundSyncAcquire=async(actor:string)=>{assert.equal(actor,alice.id);reservations++;return 'local-lease';};
 bridge.backgroundSyncDrain=()=>{drainCalls++;return new Promise(()=>{});};
 bridge.backgroundSyncRelease=async()=>{};
 let finish!:(response:Response)=>void;
 globalThis.fetch=async(input)=>{
  const path=new URL(String(input)).pathname;paths.push(path);
  if(path.endsWith('/auth/login'))return new Promise<Response>(resolve=>{finish=resolve;});
  if(path.endsWith('/auth/directory'))return Response.json({records:directory});
  return down();
 };
 assert.equal((await runtime.loginLocalFirst(alice.email,'correct')).id,alice.id);
 layer=await runtime.createUnifiedDataLayer(workspace,{deferBackgroundWork:true,onProgress:phase=>phases.push(phase)});
 const grouped=await layer.repository.getAllVisibleGrouped();
 assert.ok(grouped.roles.some(r=>r.id===alice.roleId));
 assert.equal(reservations,1);assert.equal(drainCalls,0);
 assert.equal(phases.at(-1),'projection');
 assert.deepEqual(paths,['/api/v1/auth/login']);
 await layer.local.enqueue([invoice('local-before-sync')],'stable-local-startup-command');
 assert.ok(nativeStores.outbox.some(c=>c.id==='stable-local-startup-command'));
 finish(down());await runtime.waitForLoginCheck();
 assert.equal(paths.includes('/api/v1/auth/directory'),false);
 layer.startBackgroundWork();
 await eventually(()=>drainCalls===1);
 assert.equal(paths.some(path=>path.endsWith('/push')),false);
 assert.equal((await layer.local.pending()).length,2);
 assert.equal(runtime.getCurrentSessionProfile()?.id,alice.id);
});

test('verified saved account can open from a restarted SQLite profile with the internet completely disconnected',async()=>{
 (navigator as any).onLine=false;
 const requests:string[]=[];
 globalThis.fetch=async(input)=>{requests.push(String(input));throw Error('network must not be used');};
 const original=structuredClone(nativeStores.outbox);
 assert.equal((await runtime.loginLocalFirst(alice.email,'correct')).id,alice.id);
 layer=await runtime.createUnifiedDataLayer(workspace,{deferBackgroundWork:true});
 const grouped=await layer.repository.getAllVisibleGrouped();
 assert.deepEqual(grouped.users.map(user=>user.id),[alice.id]);assert.ok(grouped.roles.some(role=>role.id===alice.roleId));
 assert.deepEqual(requests,[]);
 assert.deepEqual(nativeStores.outbox,original);
 await layer.local.enqueue([invoice('airplane-mode-sale')],'airplane-mode-original-id');
 assert.ok(nativeStores.outbox.some(c=>c.id==='airplane-mode-original-id'));
 layer.startBackgroundWork();await new Promise(r=>setTimeout(r,5));
 assert.deepEqual(requests,[]);
});

test('healthy gateway with unusable monolithic bootstrap activates a fresh account by exact pages, then reopens completely offline',{timeout:15000},async()=>{
 const bob={...alice,id:'paged-bob',username:'paged-bob',email:'paged-bob@example.invalid',roleId:'paged-role'};
 const rows=[record('users',bob.id,bob),record('roles',bob.roleId,{id:bob.roleId,code:'CASHIER',permissions:{viewInvoices:true}}),
  ...Array.from({length:260},(_,i)=>record('invoices','paged-invoice-'+i,{id:'paged-invoice-'+i,totalAmount:i}))];
 const proofs=rows.map(row=>{
  const body=JSON.stringify(row);
  return {entity:row.entity,id:row.id,version:row.version,bytes:Buffer.byteLength(body),digest:createHash('sha256').update(body).digest('hex')};
 });
 const scope='b'.repeat(64),paths:string[]=[];
 let pageRequests=0;
 globalThis.fetch=async(input,options)=>{
  const path=new URL(String(input)).pathname;paths.push(path);
  if(path.endsWith('/auth/login'))return response('paged-bob-token',bob);
  if(path.endsWith('/health'))return Response.json({ok:true,features:{accountBootstrapPagesV1:true}});
  if(path.endsWith('/bootstrap/manifest'))return Response.json({scope,cursor,records:proofs});
  if(path.endsWith('/bootstrap/records')){
   pageRequests++;
   const req=JSON.parse(String(options?.body));
   assert.equal(req.scope,scope);
   assert.ok(req.keys.length<=128);
   return Response.json({scope,records:req.keys.map(k=>rows.find(r=>r.entity===k.entity&&r.id===k.id))});
  }
  if(path.endsWith('/bootstrap/scope')){
   (navigator as any).onLine=false;
   return Response.json({scope});
  }
  throw Error('UNEXPECTED_OR_MONOLITHIC_REQUEST '+path);
 };
 await runtime.loginOnline(bob.email,'correct');
 layer=await runtime.createUnifiedDataLayer(workspace,{deferBackgroundWork:true});
 assert.ok(pageRequests>=3);
 assert.equal(paths.includes('/api/v1/bootstrap'),false);
 assert.equal((await layer.local.listVisible('invoices')).length,260);
 assert.equal(await layer.local.canOpenVerifiedOfflineCache(bob.id),true);
 await layer.local.enqueue([invoice('new-paged-offline')],'paged-original-command');
 let old=layer.local;layer.stop();await old.close();layer=undefined;runtime.clearSession();
 Object.defineProperty(globalThis,'indexedDB',{configurable:true,value:new IDBFactory()});
 globalThis.fetch=async()=>{throw Error('OFFLINE_NETWORK_MUST_NOT_BE_USED');};
 assert.equal((await runtime.loginLocalFirst(bob.email,'correct')).id,bob.id);
 layer=await runtime.createUnifiedDataLayer(workspace,{deferBackgroundWork:true});
 assert.equal((await layer.local.listVisible('invoices')).length,261);
 assert.deepEqual((await layer.local.pending()).map(c=>c.id),['paged-original-command']);
 assert.equal((await layer.local.cursor())?.sequence,cursor.sequence);
});
