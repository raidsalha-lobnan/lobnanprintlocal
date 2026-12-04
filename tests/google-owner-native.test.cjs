'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {OwnerGoogleDesktopGrant,interactiveOwnerGrant}
  =require('../electron/google-drive-owner-native.cjs');
const clientId='12345678901234567890-abcd.apps.googleusercontent.com';
const clientSecret='synthetic-desktop-client-secret';
function provision(client,dir){
 const file=path.join(dir,'synthetic-client.json');
 fs.writeFileSync(file,JSON.stringify({installed:{client_id:clientId,
  client_secret:clientSecret}}));
 assert.deepEqual(client.provisionFromFile(file),{configured:true});
 fs.unlinkSync(file);
}
function setup(wrong=false){
 let opens=0,exchanges=0;
 const openExternal=async href=>{
  const u=new URL(href);
  assert.equal(u.hostname,'accounts.google.com');
  assert.equal(u.searchParams.get('code_challenge_method'),'S256');
  assert.equal(u.searchParams.get('login_hint'),'lobnanprint@gmail.com');
  const callback=new URL(u.searchParams.get('redirect_uri'));
  callback.searchParams.set('code','synthetic-code');
  callback.searchParams.set('state',u.searchParams.get('state'));
  opens++;
  setImmediate(()=>fetch(callback).catch(()=>{}));
 };
 const fetcher=async(href,init)=>{
  if(String(href).endsWith('/token')){
   exchanges++;
   const params=new URLSearchParams(init.body);
   assert.equal(params.get('client_id'),clientId);
   assert.equal(params.get('client_secret'),clientSecret);
   if(params.get('grant_type')==='authorization_code')
    assert.ok(params.get('code_verifier').length>42);
   return Response.json({
    access_token:exchanges===1?'first-token':'second-token',
    expires_in:3600,
    ...(exchanges===1?{refresh_token:'synthetic-refresh'}:{})
   });
  }
  if(String(href).endsWith('/userinfo'))
   return Response.json({email:wrong?'wrong@gmail.com':'lobnanprint@gmail.com',email_verified:true});
  throw Error('unexpected');
 };
 return {openExternal,fetcher,get opens(){return opens;}};
}
const safeStorage={
 isEncryptionAvailable:()=>true,
 encryptString:s=>Buffer.from(s),
 decryptString:b=>Buffer.from(b).toString('utf8')
};
test('Google Desktop loopback PKCE grants only the verified owner',async()=>{
 const client=setup();
 const grant=await interactiveOwnerGrant({clientId,clientSecret,...client,timeoutMs:5000});
 assert.equal(grant.token,'first-token');
 assert.equal(grant.refreshToken,'synthetic-refresh');
 assert.equal(client.opens,1);
});
test('Windows per-device refresh is cached via OS-protected storage after re-opening',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'owner-drive-pkce-'));
 try{
  const client=setup();
  const first=new OwnerGoogleDesktopGrant({clientId,...client,dir,safeStorage});
  assert.equal(first.available(),false);
  provision(first,dir);
  assert.equal(first.available(),true);
  assert.equal(await first.authorize(false),null);
  assert.equal((await first.authorize(true)).accessToken,'first-token');
  assert.equal(fs.readFileSync(first.file()).includes(Buffer.from('first-token')),false);
  const restart=new OwnerGoogleDesktopGrant({clientId,...client,dir,safeStorage});
  assert.equal((await restart.authorize(false)).accessToken,'second-token');
  assert.equal(client.opens,1);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('wrong owner account never persists a grant',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'owner-drive-wrong-'));
 try{
  const app=new OwnerGoogleDesktopGrant({clientId,...setup(true),dir,safeStorage});
  provision(app,dir);
  await assert.rejects(app.authorize(true),/GOOGLE_OWNER_WRONG_ACCOUNT/);
  assert.equal(fs.existsSync(app.file()),false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('native consent is disabled without Windows secure storage',async()=>{
 const app=new OwnerGoogleDesktopGrant({clientId,...setup(),dir:os.tmpdir(),
  safeStorage:{isEncryptionAvailable:()=>false}});
 assert.equal(app.available(),false);
 await assert.rejects(app.authorize(true),/GOOGLE_OWNER_DESKTOP_OAUTH_UNAVAILABLE/);
});
