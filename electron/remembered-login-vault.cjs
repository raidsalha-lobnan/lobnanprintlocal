'use strict';
const fs=require('node:fs/promises');
const normalize=value=>String(value||'').trim().toLowerCase();
const valid=value=>value&&typeof value.identifier==='string'&&value.identifier.trim()&&value.identifier.length<=512&&
 typeof value.password==='string'&&value.password.length>0&&value.password.length<=4096;
function checked(value){
 if(!valid(value))throw Error('INVALID_REMEMBERED_LOGIN');
 return {identifier:value.identifier.trim(),password:value.password,
  ...(typeof value.accountId==='string'&&value.accountId.length<=180&&value.accountId?{accountId:value.accountId}:{}),
  ...(typeof value.displayName==='string'&&value.displayName.length<=200&&value.displayName.trim()?{displayName:value.displayName.trim()}: {})};
}
/** Windows-only vault. The SQLite row is one DPAPI-encrypted document, so an
 * update cannot partially replace accounts. Old single-account rows/files
 * can be read without losing their password; no renderer lists secrets. */
function createRememberedLoginVault({db,safeStorage,legacyFile,platform=process.platform}){
 let tail=Promise.resolve();
 function serial(fn){
  const next=tail.then(fn,fn);tail=next.catch(()=>{});return next;
 }
 function requireEncryption(){
  if(platform!=='win32'||!safeStorage.isEncryptionAvailable())throw Error('CREDENTIAL_ENCRYPTION_UNAVAILABLE');
 }
 async function persist(entries){
  requireEncryption();
  const encrypted=safeStorage.encryptString(JSON.stringify({version:2,entries}));
  if(await db.writeAuth('remembered-login',encrypted.toString('base64'))!==true)throw Error('REMEMBERED_LOGIN_NOT_DURABLE');
  // Legacy file is removed only after a confirmed encrypted SQLite write.
  await fs.rm(legacyFile,{force:true});
 }
 async function load(){
  let stored=await db.readAuth('remembered-login'),encrypted;
  if(stored)encrypted=Buffer.from(stored,'base64');
  else try{encrypted=await fs.readFile(legacyFile);}catch(error){if(error.code!=='ENOENT')throw error;return [];}
  requireEncryption();
  const value=JSON.parse(safeStorage.decryptString(encrypted));
  const entries=value?.version===2&&Array.isArray(value.entries)?value.entries.map(checked):[checked(value)];
  const seen=new Set();
  for(const entry of entries){
   const id=normalize(entry.identifier);
   if(seen.has(id))throw Error('DUPLICATE_REMEMBERED_LOGIN');
   seen.add(id);
  }
  if(!stored)await persist(entries);
  return entries;
 }
 return {
  list:()=>serial(async()=> (await load()).map(({identifier,displayName})=>({identifier,...(displayName?{displayName}:{})}))),
  read:(identifier)=>serial(async()=>{
   const entries=await load();
   const value=identifier===undefined?entries[0]:entries.find(entry=>normalize(entry.identifier)===normalize(identifier));
   return value?{identifier:value.identifier,password:value.password}:null;
  }),
  remember:(credentials)=>serial(async()=>{
   requireEncryption();
   const entry=checked(credentials),entries=await load();
   const next=[entry,...entries.filter(old=>normalize(old.identifier)!==normalize(entry.identifier)&&
    !(entry.accountId&&old.accountId===entry.accountId))];
   if(next.length>32)throw Error('REMEMBERED_ACCOUNT_LIMIT');
   await persist(next);return true;
  }),
  forget:(identifier)=>serial(async()=>{
   if(identifier===undefined){
    // Existing explicit forget-all bridge remains backwards compatible.
    await fs.rm(legacyFile,{force:true});
    await fs.rm(legacyFile+'.tmp',{force:true});
    await db.deleteAuth('remembered-login');return true;
   }
   if(typeof identifier!=='string'||!identifier.trim()||identifier.length>512)throw Error('INVALID_REMEMBERED_LOGIN');
   const entries=await load(),next=entries.filter(entry=>normalize(entry.identifier)!==normalize(identifier));
   if(next.length!==entries.length)await persist(next);
   return true;
  })
 };
}
module.exports={createRememberedLoginVault};
