'use strict';
// Run the Electron version used by the installer with genuine Windows DPAPI
// and the worker files from the unpacked package, in disposable storage only.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {createPackage}=require('@electron/asar');
if(process.platform!=='win32')throw Error('WINDOWS_REQUIRED');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lobnan-electron-vault-'));
const expectedVersion=require('../package.json').build.electronVersion;
const unpacked=path.resolve('dist-electron/win-unpacked');
const originalResources=path.join(unpacked,'resources');
const originalPackage=path.join(originalResources,'app.asar');
const isolatedRuntime=path.join(dir,'runtime');
const fixture=path.join(dir,'fixture');
(async()=>{try{
 const worker=path.join(originalResources,'app.asar.unpacked','electron','native-store-worker.cjs');
 if(!fs.existsSync(worker)||!fs.existsSync(path.join(path.dirname(worker),'storage.cjs')))throw Error('NATIVE_STORE_WORKER_NOT_PACKAGED');
 if(!fs.existsSync(originalPackage))throw Error('DESKTOP_PACKAGE_MISSING');
 // npm's development Electron intentionally differs from the installer version.
 // Copy the actual packaged runtime, not its data or production entry point,
 // into disposable storage, and install a tiny independent smoke-test ASAR.
 fs.cpSync(unpacked,isolatedRuntime,{recursive:true,filter:source=>path.resolve(source)!==originalResources});
 fs.mkdirSync(path.join(isolatedRuntime,'resources'),{recursive:true});
 fs.mkdirSync(fixture,{recursive:true});
 fs.mkdirSync(path.join(dir,'profile'),{recursive:true});
 fs.writeFileSync(path.join(fixture,'package.json'),JSON.stringify({name:'lobnan-storage-smoke',version:'1.0.0',main:'main.cjs'}));
 fs.writeFileSync(path.join(fixture,'main.cjs'),`
const {app,safeStorage}=require('electron');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const actualPackage=process.env.LOBNAN_TEST_PACKAGE;
const {selectPinnedStorage}=require(path.join(actualPackage,'electron','storage.cjs'));
const {openNativeStoreWorker}=require(path.join(actualPackage,'electron','native-store-client.cjs'));
const {createRememberedLoginVault}=require(path.join(actualPackage,'electron','remembered-login-vault.cjs'));
app.setPath('userData',path.join(process.env.LOBNAN_TEST_ROOT,'profile'));
app.whenReady().then(async()=>{
 let db;
 try{
  assert.equal(process.versions.electron,process.env.LOBNAN_TEST_ELECTRON_VERSION);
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
  fs.writeFileSync(path.join(process.env.LOBNAN_TEST_ROOT,'verified.txt'),'REAL_ELECTRON_DPAPI_AND_UNPACKED_SQLITE_WORKER_OK');
  console.log('REAL_ELECTRON_DPAPI_AND_UNPACKED_SQLITE_WORKER_OK');
  app.exit(0);
 }catch(error){console.error(error);try{await db?.close();}catch{}app.exit(1);}
}).catch(error=>{console.error(error);app.exit(1);});
 `);
 await createPackage(fixture,path.join(isolatedRuntime,'resources','app.asar'));
 const env={...process.env,LOBNAN_TEST_ROOT:dir,LOBNAN_TEST_WORKER:worker,LOBNAN_TEST_PACKAGE:originalPackage,LOBNAN_TEST_ELECTRON_VERSION:expectedVersion,ELECTRON_ENABLE_LOGGING:'1'};
 delete env.ELECTRON_RUN_AS_NODE;
 const result=spawnSync(path.join(isolatedRuntime,'LobnanPrint.exe'),[],{env,stdio:'inherit',timeout:60000});
 if(result.error||result.status!==0||!fs.existsSync(path.join(dir,'verified.txt')))throw Error('REAL_ELECTRON_DPAPI_WORKER_SMOKE_FAILED');
 console.log(fs.readFileSync(path.join(dir,'verified.txt'),'utf8'),'Electron '+expectedVersion);
}finally{
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}})().catch(error=>{console.error(error);process.exitCode=1;});
