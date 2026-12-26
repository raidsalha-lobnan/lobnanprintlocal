'use strict';
// Run the Electron version used by the installer with genuine Windows DPAPI
// and the worker files from the unpacked package, in disposable storage only.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
if(process.platform!=='win32')throw Error('WINDOWS_REQUIRED');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lobnan-electron-vault-'));
const entry=path.join(process.cwd(),'.remembered-login-smoke-'+process.pid+'.cjs');
try{
 const worker=path.resolve('dist-electron/win-unpacked/resources/app.asar.unpacked/electron/native-store-worker.cjs');
 if(!fs.existsSync(worker)||!fs.existsSync(path.join(path.dirname(worker),'storage.cjs')))throw Error('NATIVE_STORE_WORKER_NOT_PACKAGED');
 fs.mkdirSync(path.join(dir,'profile'),{recursive:true});
 fs.writeFileSync(entry,`
const {app,safeStorage}=require('electron');
const assert=require('node:assert/strict');
const path=require('node:path');
const {selectPinnedStorage}=require('./electron/storage.cjs');
const {openNativeStoreWorker}=require('./electron/native-store-client.cjs');
const {createRememberedLoginVault}=require('./electron/remembered-login-vault.cjs');
app.setPath('userData',path.join(process.env.LOBNAN_TEST_ROOT,'profile'));
app.whenReady().then(async()=>{
 let db;
 try{
  assert.equal(safeStorage.isEncryptionAvailable(),true);
  const binding=selectPinnedStorage({settingsDir:process.env.LOBNAN_TEST_ROOT,drives:[]});
  const legacyFile=path.join(binding.profileDir,'remembered-login.bin');
  db=await openNativeStoreWorker(binding.root,binding.id,process.env.LOBNAN_TEST_WORKER);
  let vault=createRememberedLoginVault({db,safeStorage,legacyFile});
  await vault.remember({identifier:'fixture-one',password:'fixture-secret-1'});
  await vault.remember({identifier:'fixture-two',password:'fixture-secret-2'});
  const outbox=[{id:'fixture-command'}],workspace='lobnan-offline-postgres-v1-test';
  assert.equal(await db.writeStores(workspace,{outbox}),true);
  await db.close();
  db=await openNativeStoreWorker(binding.root,binding.id,process.env.LOBNAN_TEST_WORKER);
  vault=createRememberedLoginVault({db,safeStorage,legacyFile});
  assert.deepEqual(await vault.list(),[{identifier:'fixture-two'},{identifier:'fixture-one'}]);
  assert.equal((await vault.read('fixture-one')).password,'fixture-secret-1');
  assert.deepEqual((await db.readStores(workspace)).outbox,outbox);
  await vault.forget('fixture-two');
  assert.equal((await vault.list()).length,1);
  await db.close();db=null;
  console.log('REAL_ELECTRON_DPAPI_AND_UNPACKED_SQLITE_WORKER_OK');
  app.exit(0);
 }catch(error){console.error(error);try{await db?.close();}catch{}app.exit(1);}
}).catch(error=>{console.error(error);app.exit(1);});
 `);
 const env={...process.env,LOBNAN_TEST_ROOT:dir,LOBNAN_TEST_WORKER:worker};
 delete env.ELECTRON_RUN_AS_NODE;
 const result=spawnSync(require('electron'),[entry],{env,stdio:'inherit',timeout:60000});
 if(result.error||result.status!==0)throw Error('REAL_ELECTRON_DPAPI_WORKER_SMOKE_FAILED');
}finally{
 fs.rmSync(entry,{force:true});
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}
