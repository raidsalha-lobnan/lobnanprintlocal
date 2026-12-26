import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {selectPinnedStorage}=require('../electron/storage.cjs');
const {openNativeStoreWorker}=require('../electron/native-store-client.cjs');
const {createRememberedLoginVault}=require('../electron/remembered-login-vault.cjs');

// Test encryption substitute; production requires Windows Electron safeStorage/DPAPI.
function simulatedSafeStorage(){
 const key=crypto.randomBytes(32);
 return {isEncryptionAvailable:()=>true,encryptString(value:string){
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  const data=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),data]);
 },decryptString(buffer:Buffer){
  const decipher=crypto.createDecipheriv('aes-256-gcm',key,buffer.subarray(0,12));
  decipher.setAuthTag(buffer.subarray(12,28));
  return Buffer.concat([decipher.update(buffer.subarray(28)),decipher.final()]).toString('utf8');
 }};
}
test('worker preserves pinned SQLite and encrypted remembered accounts across reopen, with individual deletion',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'lobnan-worker-'));
 const binding=selectPinnedStorage({settingsDir:folder,drives:[]});
 const safeStorage=simulatedSafeStorage(),legacyFile=path.join(binding.profileDir,'remembered-login.bin');
 let db=await openNativeStoreWorker(binding.root,binding.id);
 try{
  const legacy={identifier:'Alice',password:'secret-alice'};
  await db.writeAuth('remembered-login',safeStorage.encryptString(JSON.stringify(legacy)).toString('base64'));
  const vault=createRememberedLoginVault({db,safeStorage,legacyFile,platform:'win32'});
  assert.deepEqual(await vault.list(),[{identifier:'Alice'}]);
  await Promise.all([
   vault.remember({identifier:'bob',password:'secret-bob',accountId:'2',displayName:'Bob'}),
   vault.remember({identifier:'CAROL',password:'secret-carol',accountId:'3'}),
  ]);
  const list=await vault.list();
  assert.deepEqual(list.map((v:any)=>v.identifier),['CAROL','bob','Alice']);
  assert.ok(list.every((v:any)=>Object.keys(v).join(',')==='identifier'));
  assert.equal((await vault.read('ALICE')).password,'secret-alice');
  assert.equal((await vault.read('bob')).password,'secret-bob');
  assert.equal(await vault.read('missing'),null);
  await vault.remember({identifier:'bob@local.test',password:'new-secret-bob',accountId:'2'});
  assert.deepEqual((await vault.list()).map((v:any)=>v.identifier),['bob@local.test','CAROL','Alice']);
  const encoded=await db.readAuth('remembered-login');
  assert.doesNotMatch(Buffer.from(encoded,'base64').toString(),/secret-alice|new-secret-bob|secret-carol/);
  const workspace='lobnan-offline-postgres-v1-lobnan_main';
  const command={id:'immutable-sale',changes:[{entity:'invoices',id:'inv-1'}]};
  // Confirm queued write and close in order. No result may report before the SQLite commit.
  const pending=db.writeStores(workspace,{outbox:[command],meta:[{key:'cursor',value:4}]});
  const closing=db.close();
  assert.equal(await pending,true);await closing;
  db=await openNativeStoreWorker(binding.root,binding.id);
  assert.deepEqual((await db.readStores(workspace)).outbox,[command]);
  assert.equal(await db.healthCheck(),true);
  const reopened=createRememberedLoginVault({db,safeStorage,legacyFile,platform:'win32'});
  assert.equal((await reopened.read('Bob@local.test')).password,'new-secret-bob');
  await reopened.forget('bob@local.test');
  assert.equal(await reopened.read('bob@local.test'),null);
  assert.equal((await reopened.read('alice')).password,'secret-alice');
  assert.deepEqual((await db.readStores(workspace)).outbox,[command]);
  await assert.rejects(db.writeStores(workspace,{badStore:[]}),/DESKTOP_INVALID_STORE_SNAPSHOT/);
  assert.equal(await db.healthCheck(),true);
 }finally{await db.close().catch(()=>{});fs.rmSync(folder,{recursive:true,force:true});}
});
test('legacy file is migrated only after durable encryption; corruption never overwrites existing accounts',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'lobnan-vault-'));
 const safeStorage=simulatedSafeStorage(),legacyFile=path.join(folder,'remembered-login.bin');
 let saved:string|null=null,fail=true;
 const db={readAuth:async()=>saved,writeAuth:async(_key:string,value:string)=>{if(fail)return false;saved=value;return true;},deleteAuth:async()=>{saved=null;return true;}};
 const vault=createRememberedLoginVault({db,safeStorage,legacyFile,platform:'win32'});
 fs.writeFileSync(legacyFile,safeStorage.encryptString(JSON.stringify({identifier:'old',password:'test-secret'})));
 try{
  await assert.rejects(vault.list(),/NOT_DURABLE/);
  assert.equal(fs.existsSync(legacyFile),true);
  fail=false;
  assert.deepEqual(await vault.list(),[{identifier:'old'}]);
  assert.equal(fs.existsSync(legacyFile),false);
  saved='corrupted';
  await assert.rejects(vault.remember({identifier:'new',password:'test-new'}));
  assert.equal(saved,'corrupted');
  await assert.rejects(createRememberedLoginVault({db,safeStorage,legacyFile,platform:'linux'}).remember({identifier:'no',password:'test'}),/ENCRYPTION_UNAVAILABLE/);
 }finally{fs.rmSync(folder,{recursive:true,force:true});}
});

test('worker refuses to create a missing or empty pinned database',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'lobnan-worker-missing-'));
 try{
  const binding=selectPinnedStorage({settingsDir:folder,drives:[]});
  fs.rmSync(binding.databaseFile);
  await assert.rejects(openNativeStoreWorker(binding.root,binding.id),/DESKTOP_STORAGE_DATABASE_MISSING/);
  assert.equal(fs.existsSync(binding.databaseFile),false);
  fs.writeFileSync(binding.databaseFile,'');
  await assert.rejects(openNativeStoreWorker(binding.root,binding.id),/DESKTOP_STORAGE_DATABASE_MISSING/);
  assert.equal(fs.statSync(binding.databaseFile).size,0);
 }finally{fs.rmSync(folder,{recursive:true,force:true});}
});
