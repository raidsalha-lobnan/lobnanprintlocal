'use strict';
const path=require('node:path');
const {Worker}=require('node:worker_threads');
const METHODS=['readStores','readStoreManifest','writeStores','readAuth','writeAuth','deleteAuth',
 'readPosAttempt','writePosAttempt','deletePosAttempt','readBackgroundGrants','writeBackgroundGrant','listBackgroundOutcomes','healthCheck'];
/** All SQLite I/O and full snapshot JSON processing run outside Electron's
 * window/event loop. Requests are FIFO; no durable success is returned early. */
async function openNativeStoreWorker(root,identity,workerScript=path.join(__dirname,'native-store-worker.cjs')){
 const worker=new Worker(workerScript,{workerData:{root,identity}});
 const pending=new Map();
 let sequence=0,closed=false,failure,startingResolve,startingReject,closePromise;
 const ready=new Promise((resolve,reject)=>{startingResolve=resolve;startingReject=reject;});
 const fail=error=>{
  if(failure)return;
  failure=error;startingReject(error);
  for(const item of pending.values())item.reject(error);
  pending.clear();
 };
 worker.on('message',message=>{
  if('ready' in message){
   if(message.ready)startingResolve();else fail(Error(message.error||'DESKTOP_STORAGE_STARTUP_FAILED'));
   return;
  }
  const item=pending.get(message.id);
  if(!item)return;
  pending.delete(message.id);
  if(message.error)item.reject(Error(message.error));else item.resolve(message.value);
 });
 worker.on('error',fail);
 worker.on('exit',code=>{if(!closed||pending.size)fail(Error('DESKTOP_STORAGE_WORKER_EXIT_'+code));});
 try{await ready;}catch(error){await worker.terminate().catch(()=>{});throw error;}
 function request(method,args){
  if(failure)return Promise.reject(failure);
  if(closed)return Promise.reject(Error('DESKTOP_STORAGE_CLOSED'));
  return new Promise((resolve,reject)=>{
   const id=++sequence;pending.set(id,{resolve,reject});
   try{worker.postMessage({id,method,args});}
   catch(error){pending.delete(id);reject(error);}
  });
 }
 const proxy=Object.fromEntries(METHODS.map(method=>[method,(...args)=>request(method,args)]));
 proxy.close=()=>{
  if(!closePromise){
   const result=request('close',[]);
   closed=true;
   closePromise=result.finally(()=>worker.terminate());
  }
  return closePromise;
 };
 return proxy;
}
module.exports={openNativeStoreWorker};
