'use strict';
const {Worker}=require('node:worker_threads');
const {namespace}=require('./background-sync-core.cjs');
const {randomUUID}=require('node:crypto');
/** The renderer receives only lease IDs and results for its current account.
 * Grant registration/decryption stays in the DPAPI-enabled Electron main
 * process. Network, SQL scanning and JSON processing run in a separate worker. */
async function startBackgroundSync({db,safeStorage,storage,origin,workerScript,platform=process.platform}){
 if(platform!=='win32'||!safeStorage.isEncryptionAvailable())return null;
 const worker=new Worker(workerScript,{workerData:{root:storage.root,identity:storage.id,origin}});
 let sequence=0,failed=false,stopped=false,stats={pending:0,committed:0,review:0,authorizationRequired:0};
 const pending=new Map(),leases=new Map();
 let resolveReady,rejectReady;
 const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
 function fail(){failed=true;rejectReady(Error('BACKGROUND_WORKER_UNAVAILABLE'));for(const p of pending.values())p.reject(Error('BACKGROUND_WORKER_UNAVAILABLE'));pending.clear();}
 worker.on('message',msg=>{
  if('ready' in msg){if(msg.ready)resolveReady();else fail();return;}
  if(msg.stats){stats=msg.stats;return;}
  const p=pending.get(msg.id);if(!p)return;pending.delete(msg.id);
  if(msg.error)p.reject(Error(msg.error));else p.resolve(msg.result);
 });
 worker.on('error',fail);worker.on('exit',()=>{if(!stopped||pending.size)fail();});
 function call(method,...args){
  if(failed||stopped)return Promise.reject(Error('BACKGROUND_WORKER_UNAVAILABLE'));
  return new Promise((resolve,reject)=>{
   const id=++sequence;pending.set(id,{resolve,reject});
   try{worker.postMessage({id,method,args});}catch{pending.delete(id);reject(Error('BACKGROUND_WORKER_UNAVAILABLE'));}
  });
 }
 const valid=grant=>grant&&typeof grant.actorId==='string'&&grant.actorId.length>0&&grant.actorId.length<=200&&
  /^bg1\.[A-Za-z0-9_-]{43}$/.test(grant.token||'')&&grant.deviceId===storage.id.toLowerCase()&&Number.isFinite(grant.expiresAt);
 let enrollmentTail=Promise.resolve();
 const enrolled=new Map();
 try{
  await ready;
  for(const row of await db.readBackgroundGrants()){
   try{
    const grant=JSON.parse(safeStorage.decryptString(Buffer.from(row.encrypted_data,'base64')));
    if(valid(grant)&&row.actor_id===grant.actorId&&grant.expiresAt>Date.now()){enrolled.set(grant.actorId,grant.expiresAt);await call('setGrant',grant);}
   }catch{/* Retain encrypted row; enrollment may repair it on next online login. */}
  }
  await call('start');
 }catch(error){await worker.terminate();throw error;}
 return {
  remember(grant,actorId){
   if(!valid(grant)||grant.actorId!==actorId||grant.expiresAt<=Date.now())return Promise.resolve(false);
   // Serialize issuance/storage; a delayed older login must not overwrite a new grant.
   const job=enrollmentTail.catch(()=>{}).then(async()=>{
    if((enrolled.get(actorId)||0)>grant.expiresAt)return false;
    const encrypted=safeStorage.encryptString(JSON.stringify(grant)).toString('base64');
    if(await db.writeBackgroundGrant(actorId,encrypted)!==true)throw Error('BACKGROUND_GRANT_NOT_DURABLE');
    enrolled.set(actorId,grant.expiresAt);await call('setGrant',grant);return true;
   });
   enrollmentTail=job;return job;
  },
  async acquire(actor){
   if(typeof actor!=='string'||!actor||actor.length>200)throw Error('BACKGROUND_ACTOR_INVALID');
   const lease=randomUUID();leases.set(lease,actor);
   try{await call('hold',actor,lease);return lease;}catch(error){leases.delete(lease);throw error;}
  },
  async release(lease){if(!leases.delete(lease))return;await call('release',lease);},
  async releaseAll(){leases.clear();await call('releaseAll');},
  async outcomes(lease,token){
   const actor=leases.get(lease);if(!actor)throw Error('BACKGROUND_LEASE_REQUIRED');
   const outcomes=await db.listBackgroundOutcomes(namespace(actor));
   if(!outcomes.length)return [];
   // The lease coordinates writers; it is NOT an authorization credential.
   // Before returning financial receipts, bind the caller's live normal
   // session to the same actor. A posting-only grant cannot read receipts.
   if(typeof token!=='string'||token.length<40||token.length>256||token.startsWith('bg1.'))throw Error('BACKGROUND_SESSION_REQUIRED');
   const response=await fetch(origin+'/api/v1/auth/me?workspace=lobnan_main',{
    headers:{Authorization:'Bearer '+token,...(new URL(origin).hostname.endsWith('.shares.zrok.io')?{'skip_zrok_interstitial':'1'}:{})},
    redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)
   });
   if(!response.ok||(await response.json())?.user?.id!==actor||leases.get(lease)!==actor)throw Error('BACKGROUND_SESSION_ACTOR_MISMATCH');
   return outcomes;
  },
  status:()=>({...stats,running:!failed&&!stopped}),
  async stop(){if(stopped)return;try{await call('stop');}finally{stopped=true;await worker.terminate();}}
 };
}
module.exports={startBackgroundSync};
