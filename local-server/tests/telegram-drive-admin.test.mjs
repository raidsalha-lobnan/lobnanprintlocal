import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {TelegramHub} from '../telegram-hub.mjs';
import {telegramDriveAdminIdentity,telegramDriveStatusMessage} from '../telegram-drive-admin.mjs';
const adminProfile={id:'usr-admin',roleId:'role-admin',status:'active'};
const normalProfile={id:'usr-staff',roleId:'role-staff',status:'active'};

function poolFor(profile=adminProfile,linked=true){
 const seen=[];
 const pool={async query(sql,args=[]){
  seen.push({sql,args});
  if(sql.includes('FROM sync_telegram_pos_links'))
    return {rows:linked?[{app_user_id:profile.id}]:[]};
  if(sql.includes('FROM sync_auth_users'))return {rows:[{profile}]};
  if(sql.includes("entity='roles'"))
    return {rows:[{value:{code:profile===adminProfile?'SYS_ADMIN':'EMPLOYEE',permissions:{}}}]};
  return {rows:[]};
 }};
 return {pool,seen};
}
test('linked active system admin may query Drive but normal or unlinked users cannot',async()=>{
 const owner=poolFor();
 assert.equal((await telegramDriveAdminIdentity(owner.pool,'lobnan_main','123456','usr-admin'))?.id,'usr-admin');
 const staff=poolFor(normalProfile);
 assert.equal(await telegramDriveAdminIdentity(staff.pool,'lobnan_main','123456','usr-admin'),null);
 const unlinked=poolFor(adminProfile,false);
 assert.equal(await telegramDriveAdminIdentity(unlinked.pool,'lobnan_main','123456','usr-admin'),null);
 assert.equal(await telegramDriveAdminIdentity(owner.pool,'lobnan_main','hello','usr-admin'),null);
 assert.ok(owner.seen.some(r=>r.sql.includes("a.status='active'")));
});
test('Telegram status is honest about separate backup and original-file verification',()=>{
 const t=telegramDriveStatusMessage({
  backend:'encrypted-rclone',remoteAccessible:false,
  ownerOAuthReady:false,backupRemoteVerified:false
 });
 assert.match(t,/غير متحقق منه/);
 assert.match(t,/تحتاج إعداد OAuth للويب/);
 assert.match(t,/لم يتأكد/);
 assert.doesNotMatch(t,/refresh_token|access_token|authorizationUrl/);
});
function fakeHub(provider){
 let offset=0;
 const sent=[];
 const client={async query(sql,args){
   if(sql.includes('SELECT last_update_id'))return {rows:[{last_update_id:offset}]};
   if(sql.includes('UPDATE sync_telegram_bot_offsets SET last_update_id'))offset=args[2];
   return {rows:[]};
 },release(){}};
 const pool={connect:async()=>client,query:client.query};
 const hub=new TelegramHub(pool,'lobnan_main',async(url,options)=>{
  sent.push(JSON.parse(options.body));
  return {ok:true,json:async()=>({ok:true})};
 },provider);
 return {hub,sent};
}
const driveCommand=(chatType='private')=>({
 update_id:101,message:{text:'/drive',chat:{id:123456,type:chatType},
   from:{id:123456,first_name:'Admin'},message_id:101}
});
test('private linked admin gets a status link only, not an OAuth URL or token',async()=>{
 let called=0;
 const f=fakeHub(async id=>{
  assert.equal(id,'123456');called++;
  return {authorized:true,backend:'encrypted-rclone',remoteAccessible:false,
    ownerOAuthReady:true,backupRemoteVerified:false};
 });
 await f.hub.ingest(driveCommand(),'100','100:test');
 assert.equal(called,1);
 assert.equal(f.sent.length,1);
 assert.match(f.sent[0].text,/غير متحقق منه/);
 assert.equal(f.sent[0].reply_markup.inline_keyboard[1][0].url,
  'https://lobnanprintlocal.vercel.app/?open=settings_backup');
 assert.doesNotMatch(JSON.stringify(f.sent),/oauth2\/v2\/auth|refresh_token|code_challenge/);
});
test('unlinked Telegram user receives no Drive status and group messages are ignored',async()=>{
 const f=fakeHub(async()=>({authorized:false}));
 await f.hub.ingest(driveCommand(),'100','100:test');
 assert.equal(f.sent.length,1);
 assert.match(f.sent[0].text,/مدير النظام/);
 assert.doesNotMatch(f.sent[0].text,/متصل|متحقق/);
 const g=fakeHub(async()=>{throw Error('must not run in group')});
 await g.hub.ingest(driveCommand('supergroup'),'100','100:test');
 assert.equal(g.sent.length,0);
});
test('admin-only web endpoints, encryption backend priority, and deep link are wired',()=>{
 const s=readFileSync(new URL('../server.mjs',import.meta.url),'utf8');
 const app=readFileSync(new URL('../../src/App.tsx',import.meta.url),'utf8');
 assert.match(s,/url\.pathname==='\/api\/v1\/drive\/owner\/status'/);
 assert.match(s,/url\.pathname==='\/api\/v1\/drive\/owner\/start'/);
 assert.match(s,/if\(!STRICT_AUTH\|\|!access\?\.admin\)/);
 assert.match(s,/const driveStorage=useRcloneDrive\(\)\?new RcloneDriveStorage\(\)/);
 assert.match(app,/searchParams\.get\('open'\)!=='settings_backup'/);
 assert.match(app,/isAdmin && hasPermission\('view_settings'\)/);
});
