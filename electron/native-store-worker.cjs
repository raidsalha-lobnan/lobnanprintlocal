'use strict';
const {parentPort,workerData}=require('node:worker_threads');
const fs=require('node:fs');
const path=require('node:path');
const {openPinnedSQLite,DB_FILE}=require('./storage.cjs');
const METHODS=new Set(['readStores','readStoreManifest','writeStores','readAuth','writeAuth','deleteAuth',
 'readPosAttempt','writePosAttempt','deletePosAttempt','readBackgroundGrants','writeBackgroundGrant','listBackgroundOutcomes','healthCheck','close']);
let store;
try{
 // selectPinnedStorage has already created and validated the installation.
 // A missing pinned database is an error, never a reason to create a new one.
 const file=path.join(workerData.root,DB_FILE);
 if(!fs.existsSync(file)||fs.statSync(file).size===0)throw Error('DESKTOP_STORAGE_DATABASE_MISSING');
 store=openPinnedSQLite(workerData.root,workerData.identity);
 parentPort.postMessage({ready:true});
}catch(error){parentPort.postMessage({ready:false,error:String(error.message||error)});parentPort.close();}
if(store)parentPort.on('message',({id,method,args})=>{
 try{
  if(!METHODS.has(method))throw Error('DESKTOP_STORAGE_METHOD_DENIED');
  const value=store[method](...args);
  parentPort.postMessage({id,value});
  if(method==='close')parentPort.close();
 }catch(error){parentPort.postMessage({id,error:String(error.message||error)});}
});
