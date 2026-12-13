'use strict';
/**
 * User-selected local OneDrive-synced Excel file. The privileged Electron main
 * process is the sole owner of the path: the renderer can never supply a path
 * to read, and no data is written back to the workbook.
 *
 * OneDrive Windows sync (if installed/signed in) keeps the on-disk XLSX
 * up-to-date. We compare bytes before each requested import to skip unchanged
 * files, without mounting a cloud drive or transferring entire files remotely.
 */
const fs=require('node:fs');
const path=require('node:path');
const {createHash,randomBytes}=require('node:crypto');
const MAX_BYTES=20*1024*1024;
const guard=(code)=>Object.assign(new Error(code),{code});
const jsonFile=(dir)=>path.join(dir,'onedrive-local-excel-source.json');
const isExcel=(file)=>typeof file==='string'&&file.length<=4096&&/\.xlsx$/i.test(file);
const fileIdentity=(file)=>'local-file:'+createHash('sha256').update(
 process.platform==='win32'?path.resolve(file).toLowerCase():path.resolve(file)
).digest('hex').slice(0,32);
function isOneDriveDir(file,env=process.env){
 const abs=path.resolve(file).toLowerCase();
 return ['OneDriveConsumer','OneDrive','OneDriveCommercial']
  .some(key=>{const root=env[key];if(!root)return false;
   const resolved=path.resolve(root).toLowerCase();
   return abs.startsWith(resolved+path.sep.toLowerCase());
  })||/[\/\\]onedrive(?:\s*[-(][^\/\\]*)?[\/\\]/i.test(file);
}
async function fileStat(file){
 let stat;
 try{stat=await fs.promises.stat(file);}
 catch(e){
  if(['ENOENT','EACCES','EPERM','EBUSY'].includes(e?.code))throw guard('ONEDRIVE_LOCAL_FILE_UNAVAILABLE');
  throw e;
 }
 if(!stat.isFile()||stat.size<4||stat.size>MAX_BYTES)throw guard('ONEDRIVE_LOCAL_INVALID_FILE');
 return stat;
}
function atomicJsonSave(file,data){
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const temp=file+'.'+randomBytes(5).toString('hex')+'.tmp';
 try{
  fs.writeFileSync(temp,JSON.stringify(data),{flag:'wx',mode:0o600});
  fs.renameSync(temp,file);
 }finally{fs.rmSync(temp,{force:true});}
}
class OneDriveLocalExcelSource{
 constructor({dir}){
  if(typeof dir!=='string'||!dir)throw guard('ONEDRIVE_LOCAL_PROFILE_UNAVAILABLE');
  this.dir=dir;
 }
 config(){
  try{
   const c=JSON.parse(fs.readFileSync(jsonFile(this.dir),'utf8'));
   return isExcel(c?.filePath)&&path.isAbsolute(c.filePath)?c:null;
  }catch{return null;}
 }
 async state(){
  const c=this.config();
  if(!c)return {configured:false,selected:null};
  try{
   const stat=await fileStat(c.filePath);
   return {configured:true,selected:{
    id:fileIdentity(c.filePath),name:path.basename(c.filePath),
    size:stat.size,modifiedAt:stat.mtime.toISOString(),
    isOneDriveFolder:isOneDriveDir(c.filePath),available:true
   }};
  }catch{
   return {configured:true,selected:{
    id:fileIdentity(c.filePath),name:path.basename(c.filePath),
    isOneDriveFolder:isOneDriveDir(c.filePath),available:false
   }};
  }
 }
 async selectPathFromDialog(file){
  // This method MUST receive a path returned by a trusted Electron open dialog.
  // It must never be exposed directly over IPC.
  if(!isExcel(file)||!path.isAbsolute(file))throw guard('ONEDRIVE_LOCAL_XLSX_REQUIRED');
  const stat=await fileStat(file);
  atomicJsonSave(jsonFile(this.dir),{filePath:path.resolve(file)});
  return {id:fileIdentity(file),name:path.basename(file),size:stat.size,
   modifiedAt:stat.mtime.toISOString(),isOneDriveFolder:isOneDriveDir(file),available:true};
 }
 async readSelected({knownHash=''}={}){
  const c=this.config();
  if(!c)throw guard('ONEDRIVE_LOCAL_NOT_SELECTED');
  const before=await fileStat(c.filePath);
  let bytes;
  try{bytes=await fs.promises.readFile(c.filePath);}
  catch(e){
   if(['ENOENT','EACCES','EPERM','EBUSY'].includes(e?.code))
    throw guard('ONEDRIVE_LOCAL_FILE_UNAVAILABLE');
   throw e;
  }
  const after=await fileStat(c.filePath);
  if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||
     bytes.length!==after.size)
   throw guard('ONEDRIVE_LOCAL_FILE_CHANGING_RETRY');
  if(bytes.length<4||bytes[0]!==0x50||bytes[1]!==0x4b||
     ![0x03,0x05,0x07].includes(bytes[2]))throw guard('ONEDRIVE_LOCAL_INVALID_XLSX');
  const hash='sha256:'+createHash('sha256').update(bytes).digest('hex');
  const meta={id:fileIdentity(c.filePath),name:path.basename(c.filePath),
   size:after.size,modifiedAt:after.mtime.toISOString(),
   isOneDriveFolder:isOneDriveDir(c.filePath),eTag:hash};
  // File is read into memory, never saved to Downloads or returned with its path.
  if(knownHash===hash)return {...meta,changed:false};
  return {...meta,changed:true,dataBase64:bytes.toString('base64')};
 }
 disconnect(){
  fs.rmSync(jsonFile(this.dir),{force:true});
  return {configured:false,selected:null};
 }
}
module.exports={OneDriveLocalExcelSource,fileIdentity,isOneDriveDir,MAX_BYTES};
