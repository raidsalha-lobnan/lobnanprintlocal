import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {UserAuth,hashPassword,backgroundRouteAllowed,isBackgroundGrant} from '../user-auth.mjs';

test('posting grant only authorizes exact financial routes and never normal session auth',async()=>{
 const secret='bg1.'+'a'.repeat(43);
 assert.equal(isBackgroundGrant(secret),true);
 for(const route of ['push','push/chunks','push/chunks/v2/status','push/chunks/v2/commit','invoices/revise','documents/recover','vouchers/recover-date'])
   assert.equal(backgroundRouteAllowed('POST','/api/v1/'+route),true);
 for(const route of ['auth/me','auth/login','auth/logout','auth/background/revoke','head','snapshot','users','cashier/revise','push/chunks/commit','telegram/mini/pair/start'])
   assert.equal(backgroundRouteAllowed('POST','/api/v1/'+route),false);
 assert.equal(backgroundRouteAllowed('GET','/api/v1/push'),false);
 const auth=new UserAuth({query(){throw Error('no normal auth lookup');}},'lobnan_main');
 assert.equal(await auth.authenticate(secret),null);
});
test('enrollment after password proof stores digest; role/profile/password mismatch denies posting',async()=>{
 const password_hash=await hashPassword('test password');
 const profile={id:'a',roleId:'cashier',status:'active',password:'must-not-return'};
 const user={user_id:'a',role_id:'cashier',status:'active',password_hash,profile};
 const digest=v=>crypto.createHash('sha256').update(v).digest('hex');
 let grantRow,params,revoked=false;
 const auth=new UserAuth({async query(sql,p){
  if(sql.includes('LEFT JOIN sync_records'))return {rows:[user]};
  if(sql.includes('INSERT INTO sync_auth_sessions'))return {rows:[]};
  if(sql.includes('INSERT INTO sync_background_grants')){
   params=p;grantRow={...user,password_fingerprint:p[4]};return {rows:[{expires_at:new Date(Date.now()+90000)}]};
  }
  if(sql.includes('FROM sync_background_grants g')){
   assert.equal(p[1],params[3]);assert.ok(sql.includes("u.status='active'"));return {rows:revoked?[]:[grantRow]};
  }
  if(sql.includes('DELETE FROM sync_background_grants')){revoked=true;return {rows:[]};}
  throw Error(sql);
 }},'lobnan_main');
 assert.equal((await auth.login('a','test password')).backgroundGrant,undefined);
 const device=crypto.randomUUID();
 const login=await auth.login('a','test password',device);
 const g=login.backgroundGrant;assert.ok(g);assert.equal(g.actorId,'a');assert.equal(g.deviceId,device);
 assert.equal(params[3],digest(g.token));assert.equal(params[4],digest(password_hash));assert.equal(params.includes(g.token),false);
 assert.equal((await auth.authenticateBackground(g.token)).password,undefined);
 grantRow={...grantRow,role_id:'other'};assert.equal(await auth.authenticateBackground(g.token),null);
 grantRow={...grantRow,role_id:'cashier',password_hash:'changed'};assert.equal(await auth.authenticateBackground(g.token),null);
 grantRow={...grantRow,password_hash,profile:{...profile,status:'disabled'}};assert.equal(await auth.authenticateBackground(g.token),null);
 await auth.revokeBackground('a',device);assert.equal(await auth.authenticateBackground(g.token),null);
});
