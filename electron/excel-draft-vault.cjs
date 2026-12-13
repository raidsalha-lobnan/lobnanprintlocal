'use strict';
/**
 * Durable draft snapshot for the desktop app. The Chromium LocalStorage quota
 * is intentionally NOT an accounting database. Drafts and OneDrive import
 * receipts are saved atomically together in the already-pinned desktop profile.
 * No source Excel, PostgreSQL, POS invoice or existing browser storage is
 * changed or removed here.
 */
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const MAX_SNAPSHOT_BYTES=80*1024*1024;
const FILE='excel-drafts-v1.json';
const BACKUP='excel-drafts-v1.backup.json';
const error=code=>Object.assign(new Error(code),{code});
function validate(value){
 if(!value||value.schema!==1||!Array.isArray(value.drafts)||
    !value.ledger||value.ledger.schema!==1||
    !value.ledger.rows||typeof value.ledger.rows!=='object'||
    !Number.isSafeInteger(value.revision)||value.revision<0)
  throw error('EXCEL_DRAFT_VAULT_INVALID_SNAPSHOT');
 if(value.drafts.length>50000)throw error('EXCEL_DRAFT_VAULT_TOO_MANY_DRAFTS');
 return value;
}
class ExcelDraftVault{
 constructor({dir}){
  if(typeof dir!=='string'||!path.isAbsolute(dir))
   throw error('EXCEL_DRAFT_VAULT_INVALID_PROFILE');
  this.dir=dir;
  this.file=path.join(dir,FILE);
  this.backup=path.join(dir,BACKUP);
 }
 load(){
  if(!fs.existsSync(this.file))return null;
  const stat=fs.statSync(this.file);
  if(stat.size>MAX_SNAPSHOT_BYTES||stat.size===0)
   throw error('EXCEL_DRAFT_VAULT_INVALID_SIZE');
  try{return validate(JSON.parse(fs.readFileSync(this.file,'utf8')));}
  catch(e){
   // Never overwrite a damaged snapshot or silently replace it with an
   // empty set: this could otherwise destroy real pending drafts.
   throw error('EXCEL_DRAFT_VAULT_REQUIRES_RECOVERY');
  }
 }
 save(request){
  const current=this.load();
  const expectedRevision=request?.expectedRevision;
  if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0||
     expectedRevision!==(current?.revision||0))
   throw error('EXCEL_DRAFT_VAULT_REVISION_CONFLICT');
  const value=validate({
   schema:1,revision:expectedRevision+1,
   drafts:request.drafts,ledger:request.ledger,
   updatedAt:new Date().toISOString()
  });
  const raw=Buffer.from(JSON.stringify(value),'utf8');
  if(raw.length>MAX_SNAPSHOT_BYTES)throw error('EXCEL_DRAFT_VAULT_TOO_LARGE');
  fs.mkdirSync(this.dir,{recursive:true});
  const temp=this.file+'.'+randomBytes(6).toString('hex')+'.tmp';
  try{
   const descriptor=fs.openSync(temp,'wx',0o600);
   try{fs.writeFileSync(descriptor,raw);fs.fsyncSync(descriptor);}
   finally{fs.closeSync(descriptor);}
   // Keep a distinct recovery copy, throttled to avoid writing a
   // potentially large snapshot on every text edit.
   if(current&&(!fs.existsSync(this.backup)||
     Date.now()-fs.statSync(this.backup).mtimeMs>60000)){
    const tempBackup=this.backup+'.'+randomBytes(6).toString('hex')+'.tmp';
    try{
     fs.copyFileSync(this.file,tempBackup);
     fs.renameSync(tempBackup,this.backup);
    }finally{fs.rmSync(tempBackup,{force:true});}
   }
   fs.renameSync(temp,this.file);
  }finally{fs.rmSync(temp,{force:true});}
  return {revision:value.revision,draftsCount:value.drafts.length,updatedAt:value.updatedAt};
 }
}
module.exports={ExcelDraftVault,MAX_SNAPSHOT_BYTES};
