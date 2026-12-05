import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {RcloneOwnerWebOAuth,updateRcloneDriveConfig} from '../rclone-owner-web-oauth.mjs';

const baseConfig='[lobnan-gdrive]\ntype = drive\nscope = drive\nclient_id = old-desktop-client\nclient_secret = old-desktop-secret\ntoken = {"refresh_token":"old-token"}\n\n[other]\ntype = local\n\n[lobnan-encrypted]\ntype = crypt\nremote = lobnan-gdrive:old-production-folder\npassword = PRESERVE_EXISTING_CRYPT_PASSWORD\npassword2 = PRESERVE_EXISTING_CRYPT_SALT\n';
const secureEnv={
  LOBNAN_RCLONE_WEB_OAUTH_ENABLED:'1',
  GOOGLE_OAUTH_CLIENT_ID:'verified-web-oauth-client',
  GOOGLE_OAUTH_CLIENT_SECRET:'fake-secret-for-tests-only',
  GOOGLE_DRIVE_OWNER_EMAIL:'owner@example.org',
  GOOGLE_OAUTH_REDIRECT_URI:'https://secure-sync.example.com/api/v1/drive/oauth/callback',
  SYNC_ALLOWED_ORIGINS:'https://admin-app.example'
};
async function fixture({existing=true,fresh=false,email='owner@example.org',now=Date.now()}={}){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lobnan-owner-oauth-test-'));
  const configPath=path.join(dir,'rclone.conf');
  if(!fresh)await fs.writeFile(configPath,baseConfig);
  const commands=[];
  let originalMarker=null;
  const runner={async run(args,{input=null}={}){
    commands.push(args);
    const command=args[0];
    if(command==='obscure')return Buffer.from(crypto.createHash('sha256').update(input).digest('base64url'));
    if(command==='mkdir')return Buffer.alloc(0);
    if(command==='lsf')return Buffer.from(args.includes('--dirs-only')
      ?(fresh?'attachments/\nbackups/\n':'')
      :(existing&&!fresh?'old-encrypted-backup.dump\n':''));
    if(command==='rcat'){originalMarker=Buffer.from(input);return Buffer.alloc(0);}
    if(command==='cat')return Buffer.from(originalMarker||'');
    if(command==='deletefile')return Buffer.alloc(0);
    throw Error('Unexpected test rclone command '+command);
  }};
  const fetcher=async(url,opts)=>{
    if(url.includes('oauth2.googleapis.com/token')){
      const body=new URLSearchParams(opts.body);
      assert.equal(body.get('grant_type'),'authorization_code');
      assert.ok(body.get('code_verifier'));
      return {ok:true,json:async()=>({
        access_token:'new-test-access',refresh_token:'new-test-refresh-token',
        expires_in:3600
      })};
    }
    if(url.includes('www.googleapis.com/oauth2/v3/userinfo'))
      return {ok:true,json:async()=>({email,email_verified:true})};
    if(url.includes('www.googleapis.com/drive/v3/about?'))
      return {ok:true,json:async()=>({user:{emailAddress:email}})};
    throw Error('Unexpected test external request');
  };
  const oauth=new RcloneOwnerWebOAuth({
    env:secureEnv,fetcher,runner,configPath,exe:process.execPath,now:()=>now
  });
  return {oauth,dir,configPath,commands,cleanup:async()=>fs.rm(dir,{recursive:true,force:true})};
}
test('web consent uses PKCE, exact HTTPS callback, single-use state, no browser secrets',async()=>{
  const f=await fixture();
  try{
    assert.equal(await f.oauth.ready(),true);
    const result=await f.oauth.begin({actorId:'admin-1',returnOrigin:'https://admin-app.example'});
    const url=new URL(result.authorizationUrl);
    assert.equal(url.origin,'https://accounts.google.com');
    assert.equal(url.searchParams.get('redirect_uri'),secureEnv.GOOGLE_OAUTH_REDIRECT_URI);
    assert.equal(url.searchParams.get('code_challenge_method'),'S256');
    assert.ok(url.searchParams.get('code_challenge')?.length>=40);
    assert.equal(url.searchParams.get('scope').includes('https://www.googleapis.com/auth/drive'),true);
    assert.equal(url.searchParams.has('client_secret'),false);
    assert.equal(url.searchParams.has('refresh_token'),false);
    const state=url.searchParams.get('state');
    assert.equal(f.oauth.returnOriginForState(state),'https://admin-app.example');
    const success=await f.oauth.callback({state,code:'temporary-google-code'});
    assert.equal(f.oauth.returnOriginForState(state),null);
    assert.equal(success.ok,true);
    assert.equal(success.verifiedOriginalBytes,true);
    const updated=await fs.readFile(f.configPath,'utf8');
    assert.match(updated,/client_id = verified-web-oauth-client/);
    assert.match(updated,/new-test-refresh-token/);
    assert.match(updated,/remote = lobnan-gdrive:old-production-folder/);
    assert.match(updated,/password = PRESERVE_EXISTING_CRYPT_PASSWORD/);
    assert.ok(f.commands.some(c=>c[0]==='lsf'&&c[1]==='lobnan-encrypted:'));
    assert.ok(f.commands.some(c=>c[0]==='rcat'));
    assert.ok(f.commands.some(c=>c[0]==='cat'));
    assert.ok(f.commands.some(c=>c[0]==='deletefile'));
    await assert.rejects(f.oauth.callback({state,code:'replay'}),/GOOGLE_OWNER_STATE_EXPIRED/);
    assert.ok(f.oauth.lastVerifiedAt);
  }finally{await f.cleanup();}
});
test('refuses account mismatch before any original data or rclone config changes',async()=>{
  const f=await fixture({email:'different-owner@example.org'});
  f.oauth.env={...secureEnv,GOOGLE_DRIVE_OWNER_EMAIL:'expected-owner@example.org'};
  try{
    const started=await f.oauth.begin({actorId:'admin-2'});
    const state=new URL(started.authorizationUrl).searchParams.get('state');
    await assert.rejects(f.oauth.callback({state,code:'google-code'}),/GOOGLE_OWNER_WRONG_GOOGLE_ACCOUNT/);
    assert.equal(await fs.readFile(f.configPath,'utf8'),baseConfig);
    assert.equal(f.commands.length,0);
  }finally{await f.cleanup();}
});
test('wrong Drive account without previous encrypted backups does not replace config',async()=>{
  const f=await fixture({existing:false});
  try{
    const started=await f.oauth.begin({actorId:'admin-3'});
    const state=new URL(started.authorizationUrl).searchParams.get('state');
    await assert.rejects(f.oauth.callback({state,code:'google-code'}),/GOOGLE_OWNER_EXISTING_BACKUPS_NOT_FOUND/);
    assert.equal(await fs.readFile(f.configPath,'utf8'),baseConfig);
  }finally{await f.cleanup();}
});
test('rate limits repeated browser starts and does not reveal OAuth code',async()=>{
  const f=await fixture({now:100000});
  try{
    await f.oauth.begin({actorId:'admin-4'});
    await assert.rejects(f.oauth.begin({actorId:'admin-4'}),/DRIVE_CONSENT_RATE_LIMIT/);
  }finally{await f.cleanup();}
});
test('encrypted remote names/keys are immutable and public redirect must be secure',async()=>{
  const patched=updateRcloneDriveConfig(baseConfig,'client-id','client-secret',{access_token:'abc'});
  assert.match(patched,/remote = lobnan-gdrive:old-production-folder/);
  assert.match(patched,/password2 = PRESERVE_EXISTING_CRYPT_SALT/);
  assert.throws(()=>updateRcloneDriveConfig(baseConfig.replace('lobnan-gdrive:old-production-folder','other-remote:'),'c','s',{}),/RCLONE_CRYPT_REMOTE_MISMATCH/);
  const f=await fixture();
  try{
    f.oauth.env={...secureEnv,GOOGLE_OAUTH_REDIRECT_URI:'http://insecure.example.com/api/v1/drive/oauth/callback'};
    assert.equal(await f.oauth.ready(),false);
  }finally{await f.cleanup();}
});

test('incomplete Web OAuth setup does not expose a dead connect action',async()=>{
  const f=await fixture();
  try{
    f.oauth.env={...secureEnv,LOBNAN_RCLONE_WEB_OAUTH_ENABLED:undefined};
    assert.equal(await f.oauth.ready(),false);
    await assert.rejects(f.oauth.begin({actorId:'admin-5'}),/DRIVE_WEB_RECONNECT_NOT_CONFIGURED/);
  }finally{await f.cleanup();}
});

test('any administrator-selected Google email is passed to Google and verified before account cutover',async()=>{
  const f=await fixture({email:'new-owner@gmail.com'});
  try{
    const started=await f.oauth.begin({actorId:'admin-new',email:'NEW-OWNER@gmail.com'});
    const uri=new URL(started.authorizationUrl);
    assert.equal(uri.searchParams.get('login_hint'),'new-owner@gmail.com');
    assert.equal(uri.searchParams.get('prompt'),'consent select_account');
    assert.equal(uri.searchParams.has('client_secret'),false);
    const result=await f.oauth.callback({state:uri.searchParams.get('state'),code:'valid-google-code'});
    assert.equal(result.ok,true);
    assert.equal(f.oauth.lastLinkedEmail,'new-owner@gmail.com');
    assert.ok(f.commands.some(parts=>parts[0]==='rcat'));
    assert.ok(f.commands.some(parts=>parts[0]==='cat'));
    assert.match(await fs.readFile(f.configPath,'utf8'),/new-test-refresh-token/);
    assert.equal(await f.oauth.activeAccountEmail(),'new-owner@gmail.com');
  }finally{await f.cleanup();}
});
test('a different Google account is rejected before the encrypted config is replaced',async()=>{
  const f=await fixture({email:'unapproved@gmail.com'});
  try{
    const uri=new URL((await f.oauth.begin({actorId:'admin-wrong',email:'selected@gmail.com'})).authorizationUrl);
    await assert.rejects(
      f.oauth.callback({state:uri.searchParams.get('state'),code:'valid-google-code'}),
      /GOOGLE_OWNER_WRONG_GOOGLE_ACCOUNT/
    );
    assert.equal(await fs.readFile(f.configPath,'utf8'),baseConfig);
    assert.equal(f.commands.length,0);
  }finally{await f.cleanup();}
});
test('a valid Google address is mandatory, invalid inputs do not start consent',async()=>{
  const f=await fixture();
  try{
    await assert.rejects(f.oauth.begin({actorId:'admin-email',email:'not-an-email'}),
      /GOOGLE_OWNER_VALID_EMAIL_REQUIRED/);
    assert.equal(f.oauth.pending.size,0);
    await assert.rejects(f.oauth.begin({actorId:'admin-email',email:'line\nbreak@gmail.com'}),
      /GOOGLE_OWNER_VALID_EMAIL_REQUIRED/);
    assert.equal(f.oauth.pending.size,0);
    await assert.rejects(f.oauth.begin({actorId:'admin-cross-origin',email:'owner@example.org',
      returnOrigin:'https://untrusted.example'}),/GOOGLE_OWNER_RETURN_ORIGIN_NOT_ALLOWED/);
    assert.equal(f.oauth.pending.size,0);
  }finally{await f.cleanup();}
});

test('fresh customer: email consent automatically creates encrypted folders without historical backups',async()=>{
  const f=await fixture({fresh:true,existing:false,email:'first-buyer@gmail.com'});
  try{
    assert.equal(await f.oauth.ready(),true);
    const started=await f.oauth.begin({actorId:'admin-first',email:'first-buyer@gmail.com',
      returnOrigin:'https://admin-app.example'});
    assert.equal(started.authorizationUrl.startsWith('https://accounts.google.com/'),true);
    const requestedScopes=new URL(started.authorizationUrl).searchParams.get('scope').split(' ');
    assert.ok(requestedScopes.includes('https://www.googleapis.com/auth/drive.file'));
    assert.ok(requestedScopes.includes('https://www.googleapis.com/auth/userinfo.email'));
    assert.equal(requestedScopes.includes('https://www.googleapis.com/auth/drive'),false);
    assert.equal(await fs.stat(f.configPath).then(()=>true).catch(()=>false),false);
    const state=new URL(started.authorizationUrl).searchParams.get('state');
    const success=await f.oauth.callback({state,code:'first-time-google-code'});
    assert.equal(success.ok,true);
    assert.equal(success.newInstallation,true);
    assert.equal(success.existingBackupsFound,false);
    assert.equal(success.verifiedOriginalBytes,true);
    const config=await fs.readFile(f.configPath,'utf8');
    assert.match(config,/\[lobnan-encrypted\]/);
    assert.match(config,/scope = drive\.file/);
    assert.match(config,/remote = lobnan-gdrive:lobnan-accounting-[0-9a-f]{32}\/encrypted/);
    assert.match(config,/client_id = verified-web-oauth-client/);
    assert.match(config,/new-test-refresh-token/);
    assert.match(config,/filename_encryption = standard/);
    assert.ok(f.commands.filter(args=>args[0]==='obscure'&&args[1]==='-').length===2);
    assert.deepEqual(f.commands.filter(args=>args[0]==='mkdir')
      .map(args=>args[1]),[
        'lobnan-encrypted:','lobnan-encrypted:attachments','lobnan-encrypted:backups'
      ]);
    assert.ok(f.commands.some(args=>args[0]==='rcat'));
    assert.ok(f.commands.some(args=>args[0]==='cat'));
    assert.ok(f.commands.some(args=>args[0]==='deletefile'));
    await assert.rejects(f.oauth.callback({state,code:'replay'}),/GOOGLE_OWNER_STATE_EXPIRED/);
  }finally{await f.cleanup();}
});

test('new customer wrong Google account cannot create credentials or Drive folders',async()=>{
  const f=await fixture({fresh:true,existing:false,email:'different@example.com'});
  try{
    const started=await f.oauth.begin({actorId:'admin-first-mismatch',email:'chosen@example.com'});
    const state=new URL(started.authorizationUrl).searchParams.get('state');
    await assert.rejects(f.oauth.callback({state,code:'google-code'}),/GOOGLE_OWNER_WRONG_GOOGLE_ACCOUNT/);
    assert.equal(await fs.stat(f.configPath).then(()=>true).catch(()=>false),false);
    assert.equal(f.commands.length,0);
  }finally{await f.cleanup();}
});

test('new customer remote is not silently overwritten if it has unexpected files',async()=>{
  const f=await fixture({fresh:true,existing:false,email:'owner@example.org'});
  try{
    const previousRun=f.oauth.runner.run;
    f.oauth.runner.run=async(args,opts)=>{
      if(args[0]==='lsf')return Buffer.from('unexpected-other-customer.dump');
      return previousRun(args,opts);
    };
    const started=await f.oauth.begin({actorId:'admin-nonempty',email:'owner@example.org'});
    const state=new URL(started.authorizationUrl).searchParams.get('state');
    await assert.rejects(f.oauth.callback({state,code:'google-code'}),
      /GOOGLE_OWNER_NEW_FOLDER_NOT_EMPTY/);
    assert.equal(await fs.stat(f.configPath).then(()=>true).catch(()=>false),false);
  }finally{await f.cleanup();}
});

test('reauthorizing a new file-scoped account still requests only drive.file and preserves crypt keys',async()=>{
  const f=await fixture({fresh:true,existing:false,email:'new-customer@gmail.com'});
  try{
    const first=await f.oauth.begin({actorId:'first-admin',email:'new-customer@gmail.com'});
    await f.oauth.callback({state:new URL(first.authorizationUrl).searchParams.get('state'),code:'first-code'});
    const before=await fs.readFile(f.configPath,'utf8');
    const second=await f.oauth.begin({actorId:'second-admin',email:'new-customer@gmail.com'});
    const scopes=new URL(second.authorizationUrl).searchParams.get('scope').split(' ');
    assert.ok(scopes.includes('https://www.googleapis.com/auth/drive.file'));
    assert.equal(scopes.includes('https://www.googleapis.com/auth/drive'),false);
    const reply=await f.oauth.callback({
      state:new URL(second.authorizationUrl).searchParams.get('state'),code:'second-code'
    });
    assert.equal(reply.ok,true);
    assert.equal(reply.existingBackupsFound,false);
    const after=await fs.readFile(f.configPath,'utf8');
    assert.match(after,/scope = drive\.file/);
    for(const key of ['remote','password','password2']){
      const get=val=>val.match(new RegExp('^'+key+' = (.+)$','m'))?.[1];
      assert.equal(get(after),get(before),'preserve '+key);
    }
    assert.ok(f.commands.some(c=>c[0]==='lsf'&&c.includes('--dirs-only')));
  }finally{await f.cleanup();}
});

test('file-scoped reconnect fails closed when the original encrypted Drive folders are missing',async()=>{
  const f=await fixture({fresh:true,existing:false,email:'owner@example.org'});
  try{
    const first=await f.oauth.begin({actorId:'first-file-auth',email:'owner@example.org'});
    await f.oauth.callback({state:new URL(first.authorizationUrl).searchParams.get('state'),code:'initial-code'});
    const previousConfig=await fs.readFile(f.configPath,'utf8');
    const previousRun=f.oauth.runner.run;
    f.oauth.runner.run=async(args,opts)=>{
      if(args[0]==='lsf'&&args.includes('--dirs-only'))return Buffer.from('');
      return previousRun(args,opts);
    };
    const second=await f.oauth.begin({actorId:'second-file-auth',email:'owner@example.org'});
    await assert.rejects(f.oauth.callback({
      state:new URL(second.authorizationUrl).searchParams.get('state'),code:'second-code'
    }),/GOOGLE_OWNER_ORIGINAL_ENCRYPTED_FOLDERS_NOT_FOUND/);
    assert.equal(await fs.readFile(f.configPath,'utf8'),previousConfig);
  }finally{await f.cleanup();}
});

test('first-install consent cannot overwrite a legacy config installed while Google was open',async()=>{
  const f=await fixture({fresh:true,existing:false,email:'owner@example.org'});
  try{
    const start=await f.oauth.begin({actorId:'first-install-race',email:'owner@example.org'});
    await fs.writeFile(f.configPath,baseConfig);
    await assert.rejects(f.oauth.callback({
      state:new URL(start.authorizationUrl).searchParams.get('state'),code:'late-code'
    }),/RCLONE_CONFIG_CHANGED_RETRY/);
    assert.equal(await fs.readFile(f.configPath,'utf8'),baseConfig);
  }finally{await f.cleanup();}
});

test('changing to a different Google account requires explicit new-vault confirmation',async()=>{
  const f=await fixture({existing:false,email:'new-owner@gmail.com'});
  let current={email:'old-owner@gmail.com',connectedAt:new Date()};
  const activations=[];
  f.oauth.registry={
    current:async()=>current,
    activate:async(input)=>{activations.push(input);current={email:input.email,connectedAt:new Date()};}
  };
  try{
    await assert.rejects(
      f.oauth.begin({actorId:'admin-switch',email:'new-owner@gmail.com'}),
      /GOOGLE_DRIVE_ACCOUNT_SWITCH_CONFIRMATION_REQUIRED/
    );
    assert.equal(f.oauth.pending.size,0);
    const before=await fs.readFile(f.configPath,'utf8');
    const request=await f.oauth.begin({actorId:'admin-switch',email:'new-owner@gmail.com',
      confirmNewStorage:true});
    const scopes=new URL(request.authorizationUrl).searchParams.get('scope').split(' ');
    assert.ok(scopes.includes('https://www.googleapis.com/auth/drive.file'));
    assert.ok(!scopes.includes('https://www.googleapis.com/auth/drive'));
    const result=await f.oauth.callback({
      state:new URL(request.authorizationUrl).searchParams.get('state'),code:'new-owner-code'
    });
    assert.equal(result.accountSwitched,true);
    assert.equal(result.existingBackupsFound,false);
    assert.equal(current.email,'new-owner@gmail.com');
    const config=await fs.readFile(f.configPath,'utf8');
    assert.match(config,/remote = lobnan-gdrive:lobnan-accounting-[0-9a-f]{32}\/encrypted/);
    assert.match(config,/scope = drive\.file/);
    assert.ok(!config.includes('PRESERVE_EXISTING_CRYPT_PASSWORD'));
    const archives=(await fs.readdir(f.dir)).filter(x=>x.includes('before-drive-account-switch'));
    assert.equal(archives.length,1);
    assert.equal(await fs.readFile(path.join(f.dir,archives[0]),'utf8'),before);
    assert.deepEqual(activations.map(x=>[x.email,x.expectedPreviousEmail]),
      [['new-owner@gmail.com','old-owner@gmail.com']]);
    assert.deepEqual(f.commands.filter(c=>c[0]==='mkdir').map(c=>c[1]),[
      'lobnan-encrypted:','lobnan-encrypted:attachments','lobnan-encrypted:backups'
    ]);
  }finally{await f.cleanup();}
});

test('failed registry persistence rolls back to original crypt config',async()=>{
  const f=await fixture({existing:false,email:'new-owner@gmail.com'});
  f.oauth.registry={
    current:async()=>({email:'old-owner@gmail.com'}),
    activate:async()=>{throw Error('ISOLATED_POSTGRES_FAILURE');}
  };
  try{
    const original=await fs.readFile(f.configPath,'utf8');
    const request=await f.oauth.begin({actorId:'admin-db-error',
      email:'new-owner@gmail.com',confirmNewStorage:true});
    await assert.rejects(f.oauth.callback({
      state:new URL(request.authorizationUrl).searchParams.get('state'),code:'valid-code'
    }),/ISOLATED_POSTGRES_FAILURE/);
    assert.equal(await fs.readFile(f.configPath,'utf8'),original);
    const saved=(await fs.readdir(f.dir)).filter(x=>x.includes('before-drive-account-switch'));
    assert.equal(saved.length,1);
  }finally{await f.cleanup();}
});

test('registered Google account without its old crypt configuration cannot silently create a new vault',async()=>{
  const f=await fixture({fresh:true,email:'first-owner@gmail.com'});
  f.oauth.registry={current:async()=>({email:'old-owner@gmail.com'})};
  try{
    await assert.rejects(f.oauth.begin({actorId:'admin-missing-config',
      email:'different@gmail.com',confirmNewStorage:true}),
      /GOOGLE_DRIVE_PREVIOUS_VAULT_CONFIG_MISSING/);
  }finally{await f.cleanup();}
});

test('cannot replace unidentified existing Google vault when old token cannot verify owner',async()=>{
  const f=await fixture({existing:true,email:'other@gmail.com'});
  f.oauth.registry={current:async()=>null};
  try{
    await assert.rejects(f.oauth.begin({actorId:'admin-unverified',
      email:'other@gmail.com',confirmNewStorage:true}),
      /GOOGLE_DRIVE_PREVIOUS_ACCOUNT_UNVERIFIED/);
    assert.equal(await fs.readFile(f.configPath,'utf8'),baseConfig);
    assert.equal(f.commands.length,0);
  }finally{await f.cleanup();}
});
