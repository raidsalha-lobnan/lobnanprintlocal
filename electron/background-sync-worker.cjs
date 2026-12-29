'use strict';
const {parentPort,workerData}=require('node:worker_threads');
const {openPinnedSQLite}=require('./storage.cjs');
const {createBackgroundEngine}=require('./background-sync-core.cjs');
let store,engine;
try{
 store=openPinnedSQLite(workerData.root,workerData.identity);
 engine=createBackgroundEngine({store,origin:workerData.origin,notify:stats=>parentPort.postMessage({stats})});
 parentPort.postMessage({ready:true});
}catch(error){parentPort.postMessage({ready:false,error:'BACKGROUND_STORAGE_UNAVAILABLE'});parentPort.close();}
if(engine)parentPort.on('message',async({id,method,args})=>{
 try{
  if(!['setGrant','hold','reserve','drain','release','releaseAll','tick','start','stop'].includes(method))throw Error('BACKGROUND_METHOD_DENIED');
  const result=await engine[method](...args);
  if(id)parentPort.postMessage({id,result});
  if(method==='stop'){store.close();parentPort.close();}
 }catch{if(id)parentPort.postMessage({id,error:'BACKGROUND_WORKER_REQUEST_FAILED'});}
});
