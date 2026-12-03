import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {loginOnline,loginOffline,clearSession,getCurrentSessionProfile,getCurrentSessionToken} from '../src/services/secureAuth';
const require=createRequire(import.meta.url);
const {selectPinnedStorage,openPinnedSQLite}=require('../electron/storage.cjs');
class MemoryStorage {map=new Map<string,string>();getItem(k:string){return this.map.get(k)??null;}setItem(k:string,v:string){this.map.set(k,String(v));}removeItem(k:string){this.map.delete(k);}}
test('native SQLite offline authentication survives renderer profile reset and supports multiple enrolled accounts',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'offline-auth-'));
 const binding=selectPinnedStorage({settingsDir:root,drives:[]});
 let db=openPinnedSQLite(binding.root,binding.id);
 const oldFetch=globalThis.fetch;
 const g=globalThis as any;
 g.localStorage=new MemoryStorage();g.sessionStorage=new MemoryStorage();
 g.electronAPI={readOfflineAuth:async(k:string)=>db.readAuth(k),writeOfflineAuth:async(k:string,v:string)=>db.writeAuth(k,v)};
 const user=(n:string)=>({id:n,username:n,email:n+'@test.invalid',status:'active',fullName:n,roleId:'role-test'});
 let reply=user('alice');
 g.fetch=async()=>new Response(JSON.stringify({user:reply,token:'test-opaque-'+reply.id,expiresInSeconds:2592000}),{status:200});
 try {
  await loginOnline('alice','example-1');
  reply=user('bob');await loginOnline('bob','example-2');
  clearSession();db.close();db=openPinnedSQLite(binding.root,binding.id);
  g.localStorage=new MemoryStorage();g.sessionStorage=new MemoryStorage();
  g.fetch=async()=>{throw Error('network must not be called during local verification')};
  assert.equal((await loginOffline('ALICE@test.invalid','example-1')).id,'alice');
  assert.equal(getCurrentSessionProfile()?.id,'alice');
  assert.equal(getCurrentSessionToken(),'test-opaque-alice');
  clearSession();
  await assert.rejects(loginOffline('alice','wrong'),/BAD_USERNAME_OR_PASSWORD/);
  assert.equal(getCurrentSessionToken(),'');
  await assert.rejects(loginOffline('unregistered','example-1'),/OFFLINE_LOGIN_NOT_ENROLLED/);
  assert.equal((await loginOffline('bob','example-2')).id,'bob');
  clearSession();
  const originalNow=Date.now;
  try{Date.now=()=>originalNow()+29*86400000;assert.equal((await loginOffline('bob','example-2')).id,'bob');clearSession();Date.now=()=>originalNow()+31*86400000;await assert.rejects(loginOffline('bob','example-2'),/OFFLINE_LOGIN_EXPIRED/);}finally{Date.now=originalNow;}
  const rows=db.db.prepare('SELECT key,encrypted_data FROM local_auth').all();
  assert.equal(rows.length,4);
  for(const row of rows){const body=Buffer.from(row.encrypted_data,'base64').toString();assert.doesNotMatch(body,/example-1|example-2|test-opaque|alice@test/);}
  assert.throws(()=>db.writeAuth('arbitrary','YWJj'),/DESKTOP_INVALID_AUTH_KEY/);
 }finally{clearSession();db.close();fs.rmSync(root,{recursive:true,force:true});g.fetch=oldFetch;delete g.electronAPI;delete g.localStorage;delete g.sessionStorage;}
});
