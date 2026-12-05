import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {RcloneDriveStorage} from './rclone-drive-storage.mjs';
import {permittedReturnOrigin} from './drive-owner-return-url.mjs';
import {createInitialRcloneConfig} from './rclone-first-install.mjs';

// Web OAuth for the established encrypted remote or a genuinely fresh installation.
// Never replace existing crypt keys or bypass historical-backup checks for a bound account.
// Tokens are consumed server-side, never sent to browsers, Telegram or logs.
const TTL=10*60*1000;
const legacyDriveScope='https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/userinfo.email';
const appFilesScope='https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email';

// The existing encrypted archive was created by another OAuth client. Do not
// reduce legacy access on reconnect: drive.file cannot see older-client files.
function driveScopeForConfig(config){
  if(config===null)return 'drive.file';
  let section='',scope='drive';
  for(const line of config.split(/\r?\n/)){
    const header=line.trim().match(/^\[([^\]]+)\]$/);
    if(header){section=header[1];continue;}
    if(section==='lobnan-gdrive'){
      const value=line.match(/^\s*scope\s*=\s*(\S+)\s*$/)?.[1];
      if(value)scope=value;
    }
  }
  return scope==='drive.file'?'drive.file':'drive';
}
const safeError=(code,status=400)=>Object.assign(new Error(code),{status});
const validEmail=value=>typeof value==='string'&&value.length<=254&&
 /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const canonicalEmail=value=>String(value||'').trim().toLowerCase();

export function updateRcloneDriveConfig(input,clientId,clientSecret,token,{scope='drive'}={}){
  if(!['drive','drive.file'].includes(scope))
    throw safeError('RCLONE_OAUTH_SCOPE_INVALID',422);
  if(typeof input!=='string'||!input.includes('[lobnan-gdrive]')||
     !input.includes('[lobnan-encrypted]'))throw safeError('RCLONE_CRYPT_CONFIG_MISSING',503);
  const eol=input.includes('\r\n')?'\r\n':'\n';
  const lines=input.replace(/\r\n/g,'\n').split('\n');
  let section='',gdrive=[],crypt=[];
  for(let i=0;i<lines.length;i++){
    const sec=lines[i].trim().match(/^\[([^\]]+)\]$/);
    if(sec){section=sec[1];continue;}
    if(section==='lobnan-gdrive')gdrive.push(i);
    if(section==='lobnan-encrypted')crypt.push(i);
  }
  if(!gdrive.length||!crypt.length)throw safeError('RCLONE_CRYPT_CONFIG_MISSING',503);
  const getSetting=(positions,key)=>positions.map(i=>lines[i].match(
    new RegExp('^\\s*'+key+'\\s*=\\s*(.*)$'))?.[1]?.trim()).filter(Boolean);
  if(getSetting(gdrive,'type').length!==1||getSetting(gdrive,'type')[0]!=='drive'||
     getSetting(crypt,'type').length!==1||getSetting(crypt,'type')[0]!=='crypt')
    throw safeError('RCLONE_CRYPT_BACKEND_CHANGED',503);
  const cryptPaths=crypt.map(i=>lines[i].match(/^\s*remote\s*=\s*(.*)$/)?.[1]?.trim()).filter(Boolean);
  const cryptRemote=cryptPaths[0];
  if(cryptPaths.length!==1||!cryptRemote?.startsWith('lobnan-gdrive:'))
    throw safeError('RCLONE_CRYPT_REMOTE_MISMATCH',503);
  const setting={client_id:clientId,client_secret:clientSecret,scope,token:JSON.stringify(token)};
  for(const [key,value] of Object.entries(setting)){
    if(/[\r\n]/.test(String(value)))throw safeError('RCLONE_INVALID_OAUTH_VALUE',422);
    const matches=gdrive.filter(i=>new RegExp('^\\s*'+key+'\\s*=').test(lines[i]));
    if(matches.length>1)throw safeError('RCLONE_DUPLICATE_OAUTH_FIELD',409);
    const match=matches[0];
    if(match!==undefined)lines[match]=key+' = '+value;
    else {
      const insertAt=gdrive[gdrive.length-1]+1;
      lines.splice(insertAt,0,key+' = '+value);
      gdrive=gdrive.map(i=>i>=insertAt?i+1:i);
      gdrive.push(insertAt);
      crypt=crypt.map(i=>i>=insertAt?i+1:i);
    }
  }
  return lines.join(eol);
}

export class RcloneOwnerWebOAuth {
  constructor({env=process.env,fetcher=fetch,runner=null,now=()=>Date.now(),
    configPath=null,store=fs,exe=null,registry=null}={}){
    this.env=env;this.fetcher=fetcher;this.now=now;this.store=store;
    this.registry=registry;
    this.configPath=configPath||env.RCLONE_CONFIG||
      path.join(env.APPDATA||path.join(os.homedir(),'.config'),'rclone','rclone.conf');
    this.executable=exe||env.LOBNAN_RCLONE_PATH||
      (process.platform==='win32'?'D:\\LobnanData\\tools\\rclone\\rclone.exe':'rclone');
    this.runner=runner||new RcloneDriveStorage({
      env:{LOBNAN_RCLONE_PATH:this.executable,LOBNAN_RCLONE_REMOTE:'lobnan-encrypted:'}
    });
    this.pending=new Map();
    this.lastStarted=new Map();
    this.lastVerifiedAt=null;
    this.lastLinkedEmail=null;
  }
  async activeAccountEmail(){
    // Read the current live rclone access token in memory only. No refresh
    // token or credential is ever sent to the program or logged.
    try{
      const cfg=await this.store.readFile(this.configPath,'utf8');
      const section=cfg.split(/\r?\n(?=\[)/).find(s=>s.startsWith('[lobnan-gdrive]'));
      if(!section)return null;
      const row=section.split(/\r?\n/).find(line=>/^\s*token\s*=/.test(line));
      const token=row&&JSON.parse(row.replace(/^\s*token\s*=\s*/,''));
      if(!token?.access_token)return null;
      const res=await this.fetcher('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)',{
        headers:{Authorization:'Bearer '+token.access_token},
        signal:AbortSignal.timeout(15000)
      });
      if(!res.ok)return null;
      const about=await res.json();
      const email=about?.user?.emailAddress;
      return validEmail(email)?canonicalEmail(email):null;
    }catch{return null;}
  }
  callbackUrl(){
    try{
      const url=new URL(this.env.GOOGLE_OAUTH_REDIRECT_URI||'');
      if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||
        url.pathname!=='/api/v1/drive/oauth/callback')return null;
      return url.href;
    }catch{return null;}
  }
  configured(){
    return !!(this.env.LOBNAN_RCLONE_WEB_OAUTH_ENABLED==='1'&&
      this.env.GOOGLE_OAUTH_CLIENT_ID&&this.env.GOOGLE_OAUTH_CLIENT_SECRET&&
      (!this.env.GOOGLE_DRIVE_OWNER_EMAIL||validEmail(this.env.GOOGLE_DRIVE_OWNER_EMAIL))&&
      this.callbackUrl()&&
      (this.executable==='rclone'||fsSync.existsSync(this.executable)));
  }
  async ready(){
    if(!this.configured())return false;
    try{
      const config=await this.store.readFile(this.configPath,'utf8').catch(error=>{
        if(error?.code==='ENOENT')return null;
        throw error;
      });
      if(config===null)return true; // first installation, no account has ever been bound
      updateRcloneDriveConfig(config,'test-client','test-secret',{access_token:'test'});
      return true;
    }catch{return false;}
  }
  cleanPending(){
    for(const [key,entry] of this.pending)
      if(entry.expires<this.now())this.pending.delete(key);
    if(this.pending.size>60){
      const eldest=[...this.pending.keys()].slice(0,this.pending.size-60);
      for(const key of eldest)this.pending.delete(key);
    }
  }
  returnOriginForState(state){
    if(typeof state!=='string'||!/^lbr_[a-zA-Z0-9_-]{35,100}$/.test(state))return null;
    const entry=this.pending.get(sha(state));
    return entry&&entry.expires>this.now()?entry.returnOrigin||null:null;
  }
  async begin({actorId,email,returnOrigin=null,confirmNewStorage=false}){
    if(!(await this.ready()))throw safeError('DRIVE_WEB_RECONNECT_NOT_CONFIGURED',503);
    if(!actorId||String(actorId).length>180)
      throw safeError('DRIVE_OWNER_ACTOR_INVALID',422);
    // The admin may choose ANY existing Google Account. Google identity must
    // match this exact email after consent, not only its login_hint.
    const requestedEmail=canonicalEmail(email||this.env.GOOGLE_DRIVE_OWNER_EMAIL);
    if(!validEmail(requestedEmail)||requestedEmail.length>254)
      throw safeError('GOOGLE_OWNER_VALID_EMAIL_REQUIRED',422);
    const configAtStart=await this.store.readFile(this.configPath,'utf8').catch(error=>{
      if(error?.code==='ENOENT')return null;
      throw error;
    });
    const saved=await this.registry?.current();
    if(configAtStart===null&&saved)
      throw safeError('GOOGLE_DRIVE_PREVIOUS_VAULT_CONFIG_MISSING',409);
    // First link on an older installation: discover the previous account when
    // possible. Without a verified old email, retain legacy backup checks.
    const previousEmail=configAtStart===null?null:
      (saved?.email||(this.registry?await this.activeAccountEmail():null));
    if(this.registry&&configAtStart!==null&&!previousEmail)
      throw safeError('GOOGLE_DRIVE_PREVIOUS_ACCOUNT_UNVERIFIED',409);
    if(this.registry&&!saved&&configAtStart!==null&&previousEmail){
      // One-time registration of a verified legacy owner in PostgreSQL.
      // No Google tokens or crypt keys enter the database.
      await this.registry.activate({email:previousEmail,actorId});
    }
    const switching=!!(configAtStart!==null&&previousEmail&&previousEmail!==requestedEmail);
    if(switching&&confirmNewStorage!==true)
      throw safeError('GOOGLE_DRIVE_ACCOUNT_SWITCH_CONFIRMATION_REQUIRED',409);
    if(!switching&&confirmNewStorage===true)
      throw safeError('GOOGLE_DRIVE_ACCOUNT_SWITCH_NOT_APPLICABLE',409);
    // A different account starts a new crypt remote; reconnecting the same
    // account continues to use its original encrypted location and keys.
    const scopeMode=switching?'drive.file':driveScopeForConfig(configAtStart);
    this.cleanPending();
    const previous=this.lastStarted.get(actorId)||0;
    if(this.lastStarted.has(actorId)&&this.now()-previous<45_000)
      throw safeError('DRIVE_CONSENT_RATE_LIMIT',429);
    const normalized=requestedEmail;
    const origins=String(this.env.SYNC_ALLOWED_ORIGINS||'').split(',').map(s=>s.trim());
    const approvedReturnOrigin=returnOrigin?
      permittedReturnOrigin(returnOrigin,origins):null;
    if(returnOrigin&&!approvedReturnOrigin)
      throw safeError('GOOGLE_OWNER_RETURN_ORIGIN_NOT_ALLOWED',403);
    const state='lbr_'+crypto.randomBytes(30).toString('base64url');
    const verifier=crypto.randomBytes(48).toString('base64url');
    const challenge=crypto.createHash('sha256').update(verifier).digest('base64url');
    this.pending.set(sha(state),{email:normalized,actorId,verifier,
      scopeMode,initial:configAtStart===null,switching,previousEmail,
      returnOrigin:approvedReturnOrigin,expires:this.now()+TTL});
    this.lastStarted.set(actorId,this.now());
    const query=new URLSearchParams({
      ...(normalized?{login_hint:normalized}:{}),
      client_id:this.env.GOOGLE_OAUTH_CLIENT_ID,
      redirect_uri:this.callbackUrl(),
      response_type:'code',
      access_type:'offline',
      prompt:'consent select_account',
      scope:scopeMode==='drive.file'?appFilesScope:legacyDriveScope,
      code_challenge:challenge,
      code_challenge_method:'S256',
      state
    });
    return {
      authorizationUrl:'https://accounts.google.com/o/oauth2/v2/auth?'+query.toString(),
      expiresInSeconds:600
    };
  }
  async googleIdentity(accessToken){
    const res=await this.fetcher('https://www.googleapis.com/oauth2/v3/userinfo',{
      headers:{Authorization:'Bearer '+accessToken},signal:AbortSignal.timeout(15000)
    });
    if(!res.ok)throw safeError('GOOGLE_OWNER_IDENTITY_UNAVAILABLE',502);
    return res.json();
  }
  async exchangeCode(code,verifier){
    const params=new URLSearchParams({
      code,client_id:this.env.GOOGLE_OAUTH_CLIENT_ID,
      client_secret:this.env.GOOGLE_OAUTH_CLIENT_SECRET,
      redirect_uri:this.callbackUrl(),
      code_verifier:verifier,grant_type:'authorization_code'
    });
    const res=await this.fetcher('https://oauth2.googleapis.com/token',{
      method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:params,signal:AbortSignal.timeout(15000)
    });
    if(!res.ok)throw safeError('GOOGLE_OWNER_TOKEN_EXCHANGE_FAILED',502);
    const token=await res.json();
    if(typeof token.access_token!=='string'||typeof token.refresh_token!=='string'||
       token.refresh_token.length<10)throw safeError('GOOGLE_OWNER_REFRESH_TOKEN_MISSING',502);
    return {
      access_token:token.access_token,
      refresh_token:token.refresh_token,
      token_type:'Bearer',
      expiry:new Date(this.now()+Math.max(60,Number(token.expires_in)||3600)*1000).toISOString()
    };
  }
  async verifyCandidate(configFile,{initial=false,fileScoped=false}={}){
    const flags=['--config',configFile,'--timeout','30s','--contimeout','10s',
      '--retries','1','--low-level-retries','1'];
    if(initial){
      // A new customer has no historical backups. Create the application's
      // encrypted folders on their Google Drive without touching any old account.
      for(const folder of ['lobnan-encrypted:','lobnan-encrypted:attachments',
        'lobnan-encrypted:backups']){
        await this.runner.run(['mkdir',folder,...flags],{maxBytes:4096});
      }
    }
    const list=await this.runner.run([
      'lsf','lobnan-encrypted:','--files-only','--max-depth','1',...flags
    ],{maxBytes:1024*1024});
    // Old installations must prove access to their historical encrypted dumps.
    // Only a never-initialized installation may start with an empty Drive folder.
    const names=Buffer.from(list).toString('utf8').split(/\r?\n/).filter(Boolean);
    if(initial&&names.length)
      throw safeError('GOOGLE_OWNER_NEW_FOLDER_NOT_EMPTY',409);
    if(!initial&&fileScoped){
      // For brand-new customers reauthorizing before their first scheduled
      // dump, prove the original app-created encrypted directories exist.
      // A wrong Google account must never silently initialize a new location.
      const dirs=await this.runner.run([
        'lsf','lobnan-encrypted:','--dirs-only','--max-depth','1',...flags
      ],{maxBytes:32768});
      const names=Buffer.from(dirs).toString('utf8').split(/\r?\n/);
      if(!['attachments/','backups/'].every(folder=>names.includes(folder)))
        throw safeError('GOOGLE_OWNER_ORIGINAL_ENCRYPTED_FOLDERS_NOT_FOUND',409);
    }
    if(!initial&&!fileScoped&&!names.some(name=>name.trim().endsWith('.dump')))
      throw safeError('GOOGLE_OWNER_EXISTING_BACKUPS_NOT_FOUND',409);
    const marker='lobnan-encrypted:attachments/att_'+crypto.randomUUID();
    const expected=Buffer.from('lobnan-original-verification-'+crypto.randomUUID(),'utf8');
    try{
      await this.runner.run(['rcat',marker,...flags],{input:expected,maxBytes:8192});
      const actual=await this.runner.run(['cat',marker,...flags],{maxBytes:4096});
      if(!Buffer.isBuffer(actual)||actual.length!==expected.length||
         !crypto.timingSafeEqual(actual,expected))
        throw safeError('GOOGLE_OWNER_ORIGINAL_READBACK_MISMATCH',409);
    }finally{
      await this.runner.run(['deletefile',marker,...flags],{maxBytes:4096}).catch(()=>{});
    }
    return {existingBackupsFound:names.some(name=>name.trim().endsWith('.dump'))};
  }
  async callback({state,code}){
    if(typeof state!=='string'||!/^lbr_[a-zA-Z0-9_-]{35,100}$/.test(state)||
       typeof code!=='string'||code.length<4||code.length>4096)
      throw safeError('GOOGLE_OWNER_INVALID_CALLBACK',400);
    const key=sha(state),entry=this.pending.get(key);
    this.pending.delete(key); // atomic single-use before any external requests
    if(!entry||entry.expires<this.now())throw safeError('GOOGLE_OWNER_STATE_EXPIRED',403);
    if(!(await this.ready()))throw safeError('GOOGLE_OWNER_RECONNECT_UNAVAILABLE',503);
    const token=await this.exchangeCode(code,entry.verifier);
    const identity=await this.googleIdentity(token.access_token);
    if(identity.email_verified!==true||
      (entry.email&&canonicalEmail(identity.email)!==entry.email))
      throw safeError('GOOGLE_OWNER_WRONG_GOOGLE_ACCOUNT',403);
    const original=await this.store.readFile(this.configPath,'utf8').catch(error=>{
      if(error?.code==='ENOENT')return null;
      throw error;
    });
    const initial=original===null;
    if(initial!==entry.initial||
      (!entry.switching&&driveScopeForConfig(original)!==entry.scopeMode))
      throw safeError('RCLONE_CONFIG_CHANGED_RETRY',409);
    const stored=await this.registry?.current();
    if(stored?.email&&stored.email!==entry.previousEmail)
      throw safeError('DRIVE_ACCOUNT_CHANGED_RETRY',409);
    const newVault=initial||entry.switching;
    // Switching accounts must never reuse old crypt passwords or paths.
    const updated=newVault
      ?await createInitialRcloneConfig({
        clientId:this.env.GOOGLE_OAUTH_CLIENT_ID,
        clientSecret:this.env.GOOGLE_OAUTH_CLIENT_SECRET,token,runner:this.runner
      })
      :updateRcloneDriveConfig(original,
        this.env.GOOGLE_OAUTH_CLIENT_ID,this.env.GOOGLE_OAUTH_CLIENT_SECRET,token,
        {scope:entry.scopeMode});
    const temp=this.configPath+'.pending-'+crypto.randomUUID();
    const stamp=new Date(this.now()).toISOString().replace(/[^0-9]/g,'').slice(0,14);
    const backup=this.configPath+(entry.switching?'.before-drive-account-switch-':
      '.before-web-consent-')+stamp+'-'+crypto.randomUUID()+'.bak';
    if(initial)await this.store.mkdir(path.dirname(this.configPath),
      {recursive:true,mode:0o700});
    await this.store.writeFile(temp,updated,{encoding:'utf8',mode:0o600,flag:'wx'});
    let applied=false,oldSaved=false;
    try{
      const verified=await this.verifyCandidate(temp,
        {initial:newVault,fileScoped:entry.scopeMode==='drive.file'});
      if(initial){
        // Atomic create-only; never overwrite a concurrently initialized vault.
        try{await this.store.link(temp,this.configPath);}
        catch(error){
          if(error?.code==='EEXIST')throw safeError('RCLONE_CONFIG_CHANGED_RETRY',409);
          throw error;
        }
        applied=true;
        await this.store.unlink(temp);
      }else{
        if(sha(await this.store.readFile(this.configPath,'utf8'))!==sha(original))
          throw safeError('RCLONE_CONFIG_CHANGED_RETRY',409);
        // The old credentials and crypt keys are kept in a private archive.
        // No old Google files or PostgreSQL attachment records are deleted.
        await this.store.copyFile(this.configPath,backup);
        oldSaved=true;
        await this.store.chmod(backup,0o600).catch(()=>{});
        await this.store.rename(temp,this.configPath);
        applied=true;
      }
      try{
        await this.registry?.activate({
          email:canonicalEmail(identity.email),
          expectedPreviousEmail:entry.previousEmail,actorId:entry.actorId
        });
      }catch(error){
        // A failed database record may not leave a successfully switched vault.
        if(sha(await this.store.readFile(this.configPath,'utf8'))===sha(updated)){
          if(initial)await this.store.unlink(this.configPath);
          else if(oldSaved){
            const rollback=this.configPath+'.rollback-'+crypto.randomUUID();
            await this.store.copyFile(backup,rollback);
            await this.store.rename(rollback,this.configPath);
          }
        }
        throw error;
      }
      this.lastVerifiedAt=this.now();
      this.lastLinkedEmail=canonicalEmail(identity.email);
      return {ok:true,verifiedOriginalBytes:true,
        existingBackupsFound:verified.existingBackupsFound,
        newInstallation:initial,accountSwitched:entry.switching};
    }finally{
      if(!applied)await this.store.unlink(temp).catch(()=>{});
    }
  }
}
