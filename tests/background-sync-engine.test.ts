import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import type {SyncCommand} from '../src/sync-next/types';
import {backgroundFingerprint,validBackgroundReceipt} from '../src/sync-next/backgroundSyncHandoff';
const require=createRequire(import.meta.url);
const {openPinnedSQLite}=require('../electron/storage.cjs');
const {namespace,fingerprint,createBackgroundEngine,createPostingTransport}=require('../electron/background-sync-core.cjs');
const origin='https://private.example';
const grant=(actor:string)=>({actorId:actor,token:'bg1.'+actor.repeat(43),expiresAt:Date.now()+360000});
const command=(actor:string,id:string,key=id,createdAt=1):SyncCommand=>({id,actorId:actor,workspaceId:'lobnan_main',
 changes:[{entity:'parties',id:key,expectedVersion:1,value:{id:key,name:'Original'}}],
 createdAt,attempts:0,retryAt:0,status:'pending'});
const meta=(actor:string)=>Object.entries({accountScopedBootstrapV1:{actorId:actor},verifiedOfflineActorV1:{actorId:actor},
 verifiedEmployeeRosterV1:{actorId:actor},authoritativeBootstrap:true,serverCursor:{sequence:42}}).map(([key,value])=>({key,value}));
const receipt=(c:any)=>({commandId:c.id,changes:c.changes.map((x:any)=>({entity:x.entity,id:x.id,version:x.expectedVersion+1,value:x.value}))});
function setup(t:any){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'lobnan-bg-')),id=crypto.randomUUID();
 let db=openPinnedSQLite(root,id);
 t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
 return {get db(){return db},reopen(){db.close();db=openPinnedSQLite(root,id)},seed(actor:string,commands:SyncCommand[]){db.writeStores(namespace(actor),{meta:meta(actor),outbox:commands,records:[],receipts:[]});}};
}
test('all logged-out owners post exact command once, preserve original SQLite queues, restart proof',async t=>{
 const s=setup(t),a=command('a','command-a'),b=command('b','command-b','b',2);
 s.seed('a',[a]);s.seed('b',[b]);
 const calls:any[]=[];
 const mock=async (_url:string,init:any)=>{const wire=JSON.parse(init.body);calls.push([init.headers.Authorization,wire]);return Response.json(receipt(wire));};
 let engine=createBackgroundEngine({store:s.db,origin,fetchImpl:mock});
 engine.setGrant(grant('a'));engine.setGrant(grant('b'));
 assert.equal((await engine.tick()).committed,2);
 assert.deepEqual(calls.map(c=>[c[0],c[1].id]),[[grant('a').token.replace(/^/,'Bearer '),a.id],[grant('b').token.replace(/^/,'Bearer '),b.id]]);
 assert.deepEqual(calls[0][1].changes,a.changes);
 assert.deepEqual(s.db.readStores(namespace('a')).outbox,[a]);
 assert.equal(s.db.listBackgroundOutcomes(namespace('a'))[0].receipt.commandId,a.id);
 assert.equal(await backgroundFingerprint(a),fingerprint(a));
 assert.equal(validBackgroundReceipt(a,receipt(a)),true);
 await engine.stop();s.reopen();
 engine=createBackgroundEngine({store:s.db,origin,fetchImpl:mock});
 engine.setGrant(grant('a'));engine.setGrant(grant('b'));await engine.tick();
 assert.equal(calls.length,2);assert.deepEqual(s.db.readStores(namespace('b')).outbox,[b]);
 await engine.stop();
});
test('ownerless, scope-invalid and malformed queues never post; active actor lease blocks shared keys',async t=>{
 const s=setup(t),a=command('a','command-a','shared'),b=command('b','command-b','shared',2),c=command('b','command-c','unrelated',3);
 s.seed('a',[a]);s.seed('b',[b,c]);s.seed('c',[{...command('c','ownerless'),actorId:undefined}, {...command('c','invalid'),changes:[null as any]}]);
 const calls:string[]=[];
 const engine=createBackgroundEngine({store:s.db,origin,fetchImpl:async(_url:string,init:any)=>{let wire=JSON.parse(init.body);calls.push(wire.id);return Response.json(receipt(wire));}});
 for(const actor of ['a','b','c'])engine.setGrant(grant(actor));
 await engine.hold('a','lease-a');
 assert.equal((await engine.tick()).review,2);assert.deepEqual(calls,['command-c']);
 engine.release('lease-a');await engine.tick();assert.deepEqual(calls,['command-c','command-a','command-b']);await engine.stop();
});
test('lost response retains queue and retries original; revoked grant remains pending; conflict blocks dependent commands',async t=>{
 const s=setup(t);let now=Date.now();const a=command('a','first','shared'),b=command('b','second','shared',2),c=command('b','other','other',3);
 s.seed('a',[a]);s.seed('b',[b,c]);
 const calls:string[]=[];let mode='lost';
 const engine=createBackgroundEngine({store:s.db,origin,now:()=>now,fetchImpl:async(_url:string,init:any)=>{
  const wire=JSON.parse(init.body);calls.push(wire.id);
  if(wire.id===a.id){if(mode==='lost')throw Error('network');if(mode==='revoked')return Response.json({code:'SESSION_LOGIN_REQUIRED'},{status:401});if(mode==='conflict')return Response.json({code:'VERSION_CONFLICT'},{status:409});}
  return Response.json(receipt(wire));
 }});
 engine.setGrant(grant('a'));engine.setGrant(grant('b'));
 await engine.tick();assert.deepEqual(calls,['first','other']);assert.equal(s.db.listBackgroundOutcomes(namespace('a')).length,0);
 now+=31000;mode='revoked';assert.equal((await engine.tick()).authorizationRequired,1);
 mode='conflict';engine.setGrant(grant('a'));await engine.tick();
 assert.equal(s.db.listBackgroundOutcomes(namespace('a'))[0].status,'conflict');
 assert.equal(calls.includes('second'),false);assert.deepEqual(s.db.readStores(namespace('a')).outbox,[a]);
 assert.equal(calls.filter(id=>id==='first').length,3);await engine.stop();
});
test('active lease cancels in-flight request; no local acknowledgement from lost response',async t=>{
 const s=setup(t);const a=command('a','first');s.seed('a',[a]);
 let entered!:()=>void;const started=new Promise<void>(r=>entered=r);
 const engine=createBackgroundEngine({store:s.db,origin,fetchImpl:async(_url:string,init:any)=>{entered();return new Promise((_resolve,reject)=>init.signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));}});
 engine.setGrant(grant('a'));const tick=engine.tick();await started;await engine.hold('a','lease');
 await tick;assert.deepEqual(s.db.listBackgroundOutcomes(namespace('a')),[]);assert.deepEqual(s.db.readStores(namespace('a')).outbox,[a]);await engine.stop();
});
test('large original command is committed only as a content-addressed chunk bundle',async()=>{
 const a=command('a','large');a.changes[0].value!.notes='x'.repeat(900000);
 const parts:Buffer[]=[];let manifest:any;
 const send=createPostingTransport(origin,grant('a').token,new AbortController().signal,async(url:string,init:any)=>{
  const route=new URL(url).pathname,body=JSON.parse(init.body);
  if(route.endsWith('/status')){manifest=body;return Response.json({received:[]});}
  if(route.endsWith('/chunks')){parts[body.index]=Buffer.from(body.dataBase64,'base64');return Response.json({ok:true});}
  assert.ok(route.endsWith('/commit'));const raw=Buffer.concat(parts);
  assert.equal(crypto.createHash('sha256').update(raw).digest('hex'),manifest.sha256);
  const wire=JSON.parse(raw.toString());assert.equal(wire.kind,'push');assert.equal(wire.request.id,a.id);assert.deepEqual(wire.request.changes,a.changes);
  return Response.json(receipt(wire.request));
 });
 assert.equal((await send(a)).commandId,a.id);
});
test('an HTML gateway error is transient, not a permanent rejection or revocation',async t=>{
 const s=setup(t);const a=command('a','gateway-error');s.seed('a',[a]);let now=Date.now(),healthy=false;
 const engine=createBackgroundEngine({store:s.db,origin,now:()=>now,fetchImpl:async(_url:string,init:any)=>
  healthy?Response.json(receipt(JSON.parse(init.body))):new Response('<html>Gateway unavailable</html>',{status:403})});
 engine.setGrant(grant('a'));assert.equal((await engine.tick()).pending,1);
 assert.deepEqual(s.db.listBackgroundOutcomes(namespace('a')),[]);
 now+=31000;healthy=true;assert.equal((await engine.tick()).committed,1);await engine.stop();
});

test('native reserve does not await a stalled in-flight network request; drain is isolated from login',async t=>{
 const s=setup(t);const a=command('a','first');s.seed('a',[a]);
 let entered!:()=>void,finish!:()=>void;const started=new Promise<void>(r=>entered=r);
 const engine=createBackgroundEngine({store:s.db,origin,fetchImpl:async(_url:string,init:any)=>{
  entered();await new Promise<void>(resolve=>finish=resolve);
  assert.equal(init.signal.aborted,true);throw Error('transport cancelled');
 }});
 engine.setGrant(grant('a'));const pass=engine.tick();await started;
 engine.reserve('a','local-view');
 let drained=false;const drain=engine.drain('a','local-view').then(()=>{drained=true;});
 await Promise.resolve();assert.equal(drained,false);
 assert.deepEqual(s.db.readStores(namespace('a')).outbox,[a]);
 finish();await pass;await drain;
 assert.equal(drained,true);assert.deepEqual(s.db.listBackgroundOutcomes(namespace('a')),[]);
 engine.release('local-view');await engine.stop();
});

test('native SQLite login manifest returns only store names and original outbox identities',t=>{
 const s=setup(t);const a=command('a','manifest-original');
 s.seed('a',[a]);s.db.writeStores(namespace('a'),{records:[{key:'invoices\u001fhuge',value:{image:'x'.repeat(250000)}}]});
 assert.deepEqual([...s.db.readStoreManifest(namespace('a')).present].sort(),['meta','outbox','receipts','records']);
 assert.deepEqual(s.db.readStoreManifest(namespace('a')).outboxIds,[a.id]);
 assert.deepEqual(s.db.readStores(namespace('a')).outbox,[a]);
});
