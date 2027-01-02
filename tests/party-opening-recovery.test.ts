import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {SyncCoordinator} from '../src/sync-next/coordinator';
import {isRecoverablePartyOpening,completePartyOpeningReceipt} from '../src/sync-next/partyOpeningRecovery';
import {createRequire} from 'node:module';
import type {SyncCommand} from '../src/sync-next/types';
const require=createRequire(import.meta.url);
const {namespace,fingerprint,createBackgroundEngine}=require('../electron/background-sync-core.cjs');
const request={id:'recovery-test',kind:'correct',partyId:'target'};
const id='party-opening-'+request.id;
const changes:SyncCommand['changes']=[
 {entity:'parties',id:'target',expectedVersion:62,value:{id:'target',openingBalance:46874}},
 {entity:'accounts',id:'1201',expectedVersion:1638,value:{code:'1201',balance:828654.14}},
 {entity:'journalEntries',id:'je-party-opening-'+request.id,expectedVersion:0,
  value:{referenceType:'party_opening',partyOpeningVersion:2,partyOpeningRequest:request}}
];
const cmd:SyncCommand={id,workspaceId:'lobnan_main',actorId:'actor',status:'conflict',error:'VERSION_CONFLICT',changes,attempts:1,createdAt:1,retryAt:0};
const receipt={commandId:id,changes:changes.map(c=>({entity:c.entity,id:c.id,value:c.value,version:c.expectedVersion+1}))};
test('only eligible conflicts retry, and receipts must cover original journal and every effect',()=>{
 assert.equal(isRecoverablePartyOpening(cmd),true);
 assert.equal(isRecoverablePartyOpening({...cmd,error:'PARTY_OPENING_EFFECT_MISMATCH: 409'}),true);
 for(const error of ['PARTY_OPENING_RECONCILE_FIRST','ENTITY_PERMISSION_DENIED','PARTY_OPENING_RECOVERY_REVIEW: VERSION_CONFLICT'])
  assert.equal(isRecoverablePartyOpening({...cmd,error}),false);
 assert.equal(isRecoverablePartyOpening({...cmd,autoRecoveryAttempts:1}),false);
 assert.equal(completePartyOpeningReceipt(cmd,receipt.changes),true);
 assert.equal(completePartyOpeningReceipt(cmd,receipt.changes.slice(0,2)),false);
 const forged=structuredClone(receipt.changes);forged[2].value!.partyOpeningVersion=1;
 assert.equal(completePartyOpeningReceipt(cmd,forged),false);
});
test('foreground retries exactly once, only after server support, preserving immutable outbox payload',async()=>{
 const db=new LocalSyncDb('w-'+crypto.randomUUID());
 await db.applyEvent({commandId:'seed',cursor:{sequence:1,seconds:1,nanoseconds:0,eventId:'seed'},changes:[
  {entity:'parties',id:'target',version:62,value:{id:'target',openingBalance:0}},
  {entity:'accounts',id:'1201',version:1638,value:{code:'1201',balance:781780.14}}
 ]});
 const original=await db.enqueue(changes.map(({expectedVersion,...c})=>c),id);
 await db.markError(id,'conflict','VERSION_CONFLICT');
 let supported=false;
 const coordinator=new SyncCoordinator(db as any,{supportsPartyOpeningRebase:async()=>supported} as any,'w');
 await (coordinator as any).recoverPartyOpeningConflicts();assert.equal((await db.pending())[0].status,'conflict');
 supported=true;await (coordinator as any).recoverPartyOpeningConflicts();
 let current=(await db.pending())[0];assert.equal(current.status,'pending');assert.equal(current.autoRecoveryAttempts,1);
 assert.deepEqual(current.changes,original.changes);
 await db.markError(id,'rejected','PARTY_OPENING_EFFECT_MISMATCH');
 await (coordinator as any).recoverPartyOpeningConflicts();current=(await db.pending())[0];
 assert.equal(current.status,'rejected');assert.deepEqual(current.changes,original.changes);
});
test('logged-out background retries old exact conflict only on capable server, stores receipt, never removes original queue',async()=>{
 const meta=Object.entries({accountScopedBootstrapV1:{actorId:'actor'},verifiedOfflineActorV1:{actorId:'actor'},
 verifiedEmployeeRosterV1:{actorId:'actor'},authoritativeBootstrap:true,serverCursor:{sequence:42}}).map(([key,value])=>({key,value}));
 const original=structuredClone(cmd);let outcome:any,healthy=false,posts=0,failed=false;
 const store={listBackgroundQueues:()=>[{name:namespace('actor'),meta,outbox:[cmd]}],
 backgroundOutcome:()=>outcome,storeBackgroundOutcome:(_n:any,_id:any,digest:any,status:any,attempts:any,error:any,receipt:any)=>{
  outcome={fingerprint:digest,status,attempts,error,receipt};
 }};
 const origin='https://private.example';
 const engine=createBackgroundEngine({store,origin,fetchImpl:async(url:string,init:any)=>{
  if(url.includes('/health'))return Response.json({ok:true,features:{partyOpeningRebaseV1:healthy}});
  posts++;assert.deepEqual(JSON.parse(init.body).changes,original.changes);
  return failed?Response.json({code:'PARTY_OPENING_EFFECT_MISMATCH'},{status:409}):Response.json(receipt);
 }});
 engine.setGrant({actorId:'actor',token:'bg1.'+'a'.repeat(43),expiresAt:Date.now()+60000});
 await engine.tick();assert.equal(posts,0);
 healthy=true;failed=true;await engine.tick();assert.equal(posts,1);assert.match(outcome.error,/PARTY_OPENING_RECOVERY_REVIEW/);
 await engine.tick();assert.equal(posts,1,'failed proof must be held, not retried forever');
 outcome=undefined;failed=false;await engine.tick();assert.equal(posts,2);assert.equal(outcome.status,'committed');
 assert.equal(outcome.fingerprint,fingerprint(original));await engine.tick();assert.equal(posts,2);
 assert.deepEqual(cmd,original);await engine.stop();
});
