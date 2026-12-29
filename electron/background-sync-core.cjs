'use strict';
const crypto=require('node:crypto');
const WORKSPACE='lobnan_main';
const namespace=actor=>'lobnan-offline-postgres-v1-account-'+crypto.createHash('sha256').update(actor,'utf8').digest('hex')+'-'+WORKSPACE;
// The fingerprint includes routing metadata; counters and review annotations
// are deliberately excluded, exactly as in the foreground durable queue.
const identity=cmd=>JSON.stringify({id:cmd.id,workspaceId:cmd.workspaceId,actorId:cmd.actorId,
 atomicInvoiceId:cmd.atomicInvoiceId,invoiceRevision:cmd.invoiceRevision,
 settlementDateCorrection:cmd.settlementDateCorrection,documentRecovery:cmd.documentRecovery,changes:cmd.changes});
const fingerprint=cmd=>crypto.createHash('sha256').update(identity(cmd),'utf8').digest('hex');
const keys=cmd=>Array.isArray(cmd?.changes)?cmd.changes.filter(c=>c&&typeof c==='object').map(c=>String(c.entity)+'\u001f'+String(c.id)):[];
function validCommand(cmd,actor){
 return cmd?.actorId===actor&&cmd.workspaceId===WORKSPACE&&typeof cmd.id==='string'&&cmd.id.length>0&&cmd.id.length<=180&&!/[\/\u001f]/.test(cmd.id)&&
  Number.isSafeInteger(cmd.attempts)&&cmd.attempts>=0&&Array.isArray(cmd.changes)&&cmd.changes.length>0&&cmd.changes.length<=80&&
  new Set(keys(cmd)).size===cmd.changes.length&&cmd.changes.every(c=>c&&typeof c.entity==='string'&&typeof c.id==='string'&&
  c.id.length>0&&Number.isSafeInteger(c.expectedVersion)&&c.expectedVersion>=0&&
  (c.value===null||typeof c.value==='object'&&!Array.isArray(c.value)));
}
function queueActor(queue){
 const meta=new Map((Array.isArray(queue.meta)?queue.meta:[]).filter(row=>row&&typeof row==='object').map(row=>[row.key,row.value]));
 const actor=meta.get('accountScopedBootstrapV1')?.actorId,cursor=meta.get('serverCursor');
 if(typeof actor!=='string'||!actor||namespace(actor)!==queue.name||
  meta.get('authoritativeBootstrap')!==true||meta.has('accountScopeRefreshRequiredV1')||
  meta.get('verifiedOfflineActorV1')?.actorId!==actor||meta.get('verifiedEmployeeRosterV1')?.actorId!==actor||
  !Number.isSafeInteger(cursor?.sequence)||cursor.sequence<0)return null;
 return actor;
}
class BackgroundHttpError extends Error{
 constructor(status,code,authoritative=true){super(code);this.status=status;this.code=code;this.authoritative=authoritative;}
}
function createPostingTransport(origin,token,signal,fetchImpl=fetch){
 const canonical=new URL(origin);
 if(canonical.protocol!=='https:'||canonical.origin!==origin||!/^bg1\.[A-Za-z0-9_-]{43}$/.test(token))
  throw Error('BACKGROUND_TRANSPORT_INVALID');
 const headers={'Authorization':'Bearer '+token,'Content-Type':'application/json',
  ...(canonical.hostname.endsWith('.shares.zrok.io')?{'skip_zrok_interstitial':'1'}:{})};
 async function post(route,raw){
  const response=await fetchImpl(origin+'/api/v1/'+route+'?workspace='+WORKSPACE,
   {method:'POST',headers,body:raw,redirect:'error',cache:'no-store',
    signal:AbortSignal.any([signal,AbortSignal.timeout(route.startsWith('push/chunks')?60000:35000)])});
  const rawReply=await response.text();
  if(Buffer.byteLength(rawReply)>48*1024*1024)throw Error('BACKGROUND_RESPONSE_TOO_LARGE');
  let body;try{body=JSON.parse(rawReply);}catch{}
  if(!response.ok){
   // Never persist untrusted response details or credentials. Only server error codes.
   const code=typeof body?.code==='string'&&/^[A-Z0-9_]{1,100}$/.test(body.code)?body.code:'HTTP_'+response.status;
   throw new BackgroundHttpError(response.status,code,typeof body?.code==='string'&&body.code.length>0);
  }
  if(!body||typeof body!=='object')throw Error('BACKGROUND_RESPONSE_INVALID');
  return body;
 }
 async function chunk(kind,request){
  const bytes=Buffer.from(JSON.stringify({workspaceId:WORKSPACE,kind,request}),'utf8');
  const partBytes=192*1024,totalParts=Math.ceil(bytes.length/partBytes);
  if(bytes.length>24000000||totalParts<1||totalParts>128)throw new BackgroundHttpError(422,'SYNC_CHUNKED_TRANSACTION_EXCEEDS_SAFE_LIMIT');
  const sha256=crypto.createHash('sha256').update(bytes).digest('hex'),manifest={commandId:'v2-'+sha256,sha256,totalParts};
  const state=await post('push/chunks/v2/status',JSON.stringify(manifest));
  if(!Array.isArray(state?.received)||state.received.some(i=>!Number.isSafeInteger(i)||i<0||i>=totalParts))
   throw Error('BACKGROUND_CHUNK_STATUS_INVALID');
  const received=new Set(state.received);
  for(let index=0;index<totalParts;index++){
   if(received.has(index))continue;
   await post('push/chunks',JSON.stringify({...manifest,index,dataBase64:bytes.subarray(index*partBytes,(index+1)*partBytes).toString('base64')}));
  }
  return post('push/chunks/v2/commit',JSON.stringify(manifest));
 }
 async function send(cmd){
  const wire={id:cmd.id,workspaceId:cmd.workspaceId,...(cmd.atomicInvoiceId?{atomicInvoiceId:cmd.atomicInvoiceId}:{}),changes:cmd.changes};
  if(cmd.settlementDateCorrection){
   if(cmd.invoiceRevision||cmd.documentRecovery)throw new BackgroundHttpError(422,'BACKGROUND_AMBIGUOUS_ROUTE_REVIEW_REQUIRED');
   return post('vouchers/recover-date',JSON.stringify({originalDate:cmd.settlementDateCorrection.originalDate,command:{id:cmd.id,workspaceId:cmd.workspaceId,changes:cmd.changes}}));
  }
  if(cmd.documentRecovery&&!cmd.invoiceRevision){
   return post('documents/recover',JSON.stringify({original:cmd.documentRecovery.original,command:wire}));
  }
  let route='push',request=wire;
  if(cmd.invoiceRevision){
   const c=cmd.changes[0];
   if(cmd.changes.length!==1||c.entity!=='invoices'||!c.value||c.value.id!==c.id||c.expectedVersion<1)
    throw new BackgroundHttpError(422,'INVALID_INVOICE_REVISION_REQUEST');
   route='invoices/revise';request={commandId:cmd.id,invoiceId:c.id,expectedVersion:c.expectedVersion,
    proposed:c.value,...(cmd.documentRecovery?{documentRecovery:true}:{})};
  }
  const raw=JSON.stringify(request);
  if(Buffer.byteLength(raw)>800000)return chunk(route,request);
  try{return await post(route,raw);}catch(error){if(error.status===413)return chunk(route,request);throw error;}
 }
 return send;
}
function validReceipt(cmd,receipt){
 return receipt?.commandId===cmd.id&&Array.isArray(receipt.changes)&&receipt.changes.length>0&&
  receipt.changes.every(c=>c&&typeof c.entity==='string'&&typeof c.id==='string'&&Number.isSafeInteger(c.version)&&c.version>=1&&
   (c.value===null||c.value&&typeof c.value==='object'&&!Array.isArray(c.value)));
}
function createBackgroundEngine({store,origin,fetchImpl=fetch,now=Date.now,notify=()=>{}}){
 const grants=new Map(),leases=new Map(),backoff=new Map();
 let inFlight=null,running=null,stopped=false,timer;
 function setGrant(grant){
  if(!grant||typeof grant.actorId!=='string'||!/^bg1\.[A-Za-z0-9_-]{43}$/.test(grant.token||'')||
   !Number.isFinite(grant.expiresAt))return false;
  grants.set(grant.actorId,grant);backoff.delete(grant.actorId);return true;
 }
 const held=actor=>[...leases.values()].includes(actor);
 function reserve(actor,lease){
  if(typeof actor!=='string'||!actor||typeof lease!=='string'||!lease)throw Error('BACKGROUND_LEASE_INVALID');
  leases.set(lease,actor);
  // Stop starting new requests for this actor immediately. The in-flight
  // request is cancelled, but waiting for its transport is NOT a login gate.
  if(inFlight?.actor===actor)inFlight.controller.abort();
 }
 async function drain(actor,lease){
  if(leases.get(lease)!==actor)throw Error('BACKGROUND_LEASE_REQUIRED');
  if(inFlight?.actor===actor)await inFlight.done;
 }
 async function hold(actor,lease){reserve(actor,lease);await drain(actor,lease);}
 function release(lease){leases.delete(lease);}
 function releaseAll(){leases.clear();}
 async function pass(){
  const stats={pending:0,committed:0,review:0,authorizationRequired:0};
  const commands=[];
  for(const queue of store.listBackgroundQueues()){
   const actor=queueActor(queue);
   if(!Array.isArray(queue.outbox))continue;
   for(const cmd of queue.outbox)commands.push({actor,name:queue.name,cmd});
  }
  commands.sort((a,b)=>(Number(a.cmd?.createdAt)||0)-(Number(b.cmd?.createdAt)||0)||String(a.cmd?.id).localeCompare(String(b.cmd?.id)));
  const blocked=new Set();
  const block=cmd=>keys(cmd).forEach(key=>blocked.add(key));
  for(const {actor,name,cmd} of commands){
   if(stopped)break;
   if(!actor||!validCommand(cmd,actor)){stats.review++;block(cmd||{});continue;}
   const digest=fingerprint(cmd);
   const result=store.backgroundOutcome(name,cmd.id,digest);
   if(result?.status==='committed'){stats.committed++;continue;}
   if(cmd.status!=='pending'||
      (result&&result.status!=='committed'&&cmd.attempts<=result.attempts)){
    stats.review++;block(cmd);continue;
   }
   const grant=grants.get(actor);
   if(!grant||grant.expiresAt<=now()){stats.authorizationRequired++;block(cmd);continue;}
   if(held(actor)||cmd.changes.some(c=>blocked.has(c.entity+'\u001f'+c.id))||
      (Number(cmd.retryAt)>now()&&!String(cmd.error||'').includes('SESSION_LOGIN_REQUIRED'))||
      (backoff.get(actor)||0)>now()){
    stats.pending++;block(cmd);continue;
   }
   // Only one original command at a time, across users. A lease interrupts the
   // current request; a lost response never clears the existing durable queue.
   const controller=new AbortController();
   let finish;
   const done=new Promise(resolve=>{finish=resolve;});
   inFlight={actor,controller,done};
   try{
    const receipt=await createPostingTransport(origin,grant.token,controller.signal,fetchImpl)(cmd);
    if(!validReceipt(cmd,receipt))throw new BackgroundHttpError(422,'BACKGROUND_RECEIPT_MISMATCH');
    store.storeBackgroundOutcome(name,cmd.id,digest,'committed',cmd.attempts,'',receipt);
    stats.committed++;
   }catch(error){
    block(cmd);
    if(controller.signal.aborted){stats.pending++;continue;}
    if(error.authoritative&&[400,403,409,422].includes(error.status)){
     store.storeBackgroundOutcome(name,cmd.id,digest,error.status===409?'conflict':'rejected',cmd.attempts,error.code||'BACKGROUND_REVIEW_REQUIRED',null);
     stats.review++;
    }else if(error.authoritative&&error.status===401){
     // Revoke/expiry is not a rejected financial command. Preserve and wait
     // for new authorization; retry other accounts under their own grants.
     grants.delete(actor);stats.authorizationRequired++;
    }else{
     backoff.set(actor,now()+30000);stats.pending++;
    }
   }finally{inFlight=null;finish();}
  }
  notify(stats);return stats;
 }
 function tick(){
  if(stopped)return Promise.resolve();
  if(!running)running=pass().finally(()=>{running=null;});
  return running;
 }
 function start(){if(timer||stopped)return;void tick().catch(()=>{});timer=setInterval(()=>void tick().catch(()=>{}),15000);timer.unref?.();}
 async function stop(){stopped=true;clearInterval(timer);inFlight?.controller.abort();await running?.catch(()=>{});}
 return {setGrant,hold,reserve,drain,release,releaseAll,tick,start,stop};
}
module.exports={namespace,identity,fingerprint,queueActor,validCommand,validReceipt,createPostingTransport,createBackgroundEngine,BackgroundHttpError};
