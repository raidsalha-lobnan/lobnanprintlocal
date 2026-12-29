'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');

const DB_FILE='accounting.db';
const MARKER='installation.json';
const POINTER='storage-binding.json';
const MIN_FREE_BYTES=1024*1024*1024;
const STORE_NAMES=['records','outbox','meta','receipts'];

function atomicWrite(file,value){
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const temp=file+'.'+crypto.randomBytes(8).toString('hex')+'.tmp';
 const fd=fs.openSync(temp,'wx',0o600);
 try{fs.writeFileSync(fd,JSON.stringify(value),'utf8');fs.fsyncSync(fd);}
 finally{fs.closeSync(fd);}
 try{fs.renameSync(temp,file);}
 catch(error){try{fs.rmSync(temp,{force:true});}catch{}throw error;}
}
function readJson(file){return JSON.parse(fs.readFileSync(file,'utf8'));}
function writable(dir){
 fs.mkdirSync(dir,{recursive:true});
 const probe=path.join(dir,'.write-test-'+crypto.randomBytes(8).toString('hex'));
 const fd=fs.openSync(probe,'wx',0o600);
 try{fs.writeSync(fd,Buffer.from('ok'));fs.fsyncSync(fd);}
 finally{fs.closeSync(fd);fs.rmSync(probe,{force:true});}
}
function fixedDrives(){
 if(process.platform!=='win32')return [];
 const script="Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -eq 3 -and $_.FreeSpace -ne $null } | Select-Object DeviceID,DriveType,FreeSpace | ConvertTo-Json -Compress";
 const output=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
  {encoding:'utf8',windowsHide:true,timeout:12000,maxBuffer:65536}).trim();
 const data=output?JSON.parse(output):[];
 return (Array.isArray(data)?data:[data])
  .filter(x=>x&&x.DriveType===3&&/^[A-Z]:$/i.test(x.DeviceID))
  .map(x=>({root:x.DeviceID.toUpperCase()+'\\',freeBytes:Number(x.FreeSpace)||0}));
}
function selectInitialRoot(settingsDir,drives,minFree=MIN_FREE_BYTES){
 // Existing databases must be detected on ALL fixed non-C disks, even if
 // available space falls below the first-install minimum after prior use.
 // Otherwise a missing binding pointer could create a false empty database.
 const fixed=drives.filter(x=>/^[A-Z]:\\$/i.test(x.root)&&!/^C:\\$/i.test(x.root))
  .sort((a,b)=>b.freeBytes-a.freeBytes);
 const existing=fixed.map(x=>path.join(x.root,'LobnanPrint','Data'))
  .filter(x=>fs.existsSync(path.join(x,MARKER))||
   fs.existsSync(path.join(x,DB_FILE)));
 if(existing.length>1)throw Error('DESKTOP_MULTIPLE_EXISTING_DATABASES_REVIEW_REQUIRED');
 if(existing.length)throw Error('DESKTOP_EXISTING_DATABASE_REQUIRES_RECOVERY:'+existing[0]);
 for(const disk of fixed.filter(x=>x.freeBytes>=minFree)){
  const root=path.join(disk.root,'LobnanPrint','Data');
  try{writable(root);return root;}catch(error){console.warn('DESKTOP_DISK_NOT_WRITABLE',root,String(error));}
 }
 const fallback=path.join(settingsDir,'Data');
 if(fs.existsSync(path.join(fallback,MARKER))||fs.existsSync(path.join(fallback,DB_FILE)))
  throw Error('DESKTOP_FALLBACK_EXISTING_DATABASE_REQUIRES_RECOVERY');
 writable(fallback);
 return fallback;
}
function validateBinding(binding){
 if(!binding||binding.schema!==1||typeof binding.id!=='string'||
   !/^[a-f0-9-]{36}$/i.test(binding.id)||
   typeof binding.root!=='string'||!path.isAbsolute(binding.root))
  throw Error('DESKTOP_STORAGE_BINDING_INVALID');
 if(!fs.existsSync(binding.root))throw Error('DESKTOP_BOUND_DRIVE_UNAVAILABLE');
 const markerFile=path.join(binding.root,MARKER);
 if(!fs.existsSync(markerFile))throw Error('DESKTOP_STORAGE_MARKER_MISSING');
 const marker=readJson(markerFile);
 if(marker.schema!==1||marker.id!==binding.id)
  throw Error('DESKTOP_STORAGE_IDENTITY_MISMATCH');
 const databaseFile=path.join(binding.root,DB_FILE);
 if(!fs.existsSync(databaseFile)||fs.statSync(databaseFile).size===0)
  throw Error('DESKTOP_STORAGE_DATABASE_MISSING');
 writable(binding.root);
 return {...binding,databaseFile,profileDir:path.join(binding.root,'ElectronProfile')};
}
function selectPinnedStorage(options={}){
 const settingsDir=options.settingsDir||path.join(process.env.LOCALAPPDATA||os.homedir(),'LobnanPrint');
 const pointer=path.join(settingsDir,POINTER);
 // Existing installation ALWAYS reopens the same disk and database;
 // unavailable disks halt startup rather than creating an empty replacement.
 if(fs.existsSync(pointer)){
  let binding;
  try{binding=readJson(pointer);}catch{throw Error('DESKTOP_STORAGE_POINTER_UNREADABLE');}
  return validateBinding(binding);
 }
 const drives=options.drives||fixedDrives();
 const root=selectInitialRoot(settingsDir,drives,options.minFreeBytes||MIN_FREE_BYTES);
 const binding={schema:1,id:crypto.randomUUID(),root,createdAt:new Date().toISOString()};
 const markerFile=path.join(root,MARKER);
 atomicWrite(markerFile,{schema:1,id:binding.id,createdAt:binding.createdAt});
 // Never commit the pointer before the actual SQLite database exists.
 // An interrupted first creation leaves a marker requiring recovery.
 const database=openPinnedSQLite(root,binding.id);
 database.close();
 atomicWrite(pointer,binding);
 return validateBinding(binding);
}
function requireWorkspace(name){
 if(typeof name!=='string'||!/^(?:lobnan-offline-v1|lobnan-offline-postgres-v1)-[a-zA-Z0-9_-]{1,128}$/.test(name))
  throw Error('DESKTOP_INVALID_WORKSPACE');
}
class NativeStore{
 constructor(db){
  this.db=db;
  this.authRead=db.prepare('SELECT encrypted_data FROM local_auth WHERE key=?');
  this.authWrite=db.prepare('INSERT INTO local_auth(key,encrypted_data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET encrypted_data=excluded.encrypted_data');
  this.authDelete=db.prepare('DELETE FROM local_auth WHERE key=?');
  this.write=db.prepare('INSERT INTO idb_store_snapshots(database_name,store_name,data_json,saved_at) VALUES(?,?,?,?) ON CONFLICT(database_name,store_name) DO UPDATE SET data_json=excluded.data_json,saved_at=excluded.saved_at');
  this.list=db.prepare('SELECT store_name,data_json FROM idb_store_snapshots WHERE database_name=?');
  this.manifest=db.prepare("SELECT store_name,CASE WHEN json_valid(data_json) THEN json_type(data_json) ELSE 'invalid' END AS kind FROM idb_store_snapshots WHERE database_name=?");
  this.pendingSnapshot=db.prepare("SELECT data_json FROM idb_store_snapshots WHERE database_name=? AND store_name='outbox'");
  this.attemptRead=db.prepare('SELECT data_json FROM pos_attempts WHERE key=?');
  this.attemptWrite=db.prepare('INSERT INTO pos_attempts(key,data_json,saved_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET data_json=excluded.data_json,saved_at=excluded.saved_at');
  this.attemptRemove=db.prepare('DELETE FROM pos_attempts WHERE key=?');
  this.backgroundGrantWrite=db.prepare('INSERT INTO desktop_background_grants(actor_id,encrypted_data) VALUES(?,?) ON CONFLICT(actor_id) DO UPDATE SET encrypted_data=excluded.encrypted_data');
  this.backgroundGrantList=db.prepare('SELECT actor_id,encrypted_data FROM desktop_background_grants ORDER BY actor_id');
  this.backgroundQueuesRead=db.prepare("SELECT database_name,store_name,data_json FROM idb_store_snapshots WHERE database_name GLOB 'lobnan-offline-postgres-v1-account-*-lobnan_main' AND store_name IN ('meta','outbox') ORDER BY database_name,store_name");
  this.backgroundOutcomeRead=db.prepare('SELECT fingerprint,status,attempts,error FROM desktop_background_outcomes WHERE database_name=? AND command_id=? AND fingerprint=?');
  this.backgroundReceiptList=db.prepare("SELECT o.command_id AS commandId,o.fingerprint,o.status,o.attempts,o.error,o.receipt_json AS receiptJson FROM idb_store_snapshots s JOIN json_each(s.data_json) c JOIN desktop_background_outcomes o ON o.database_name=s.database_name AND o.command_id=json_extract(c.value,'$.id') WHERE s.database_name=? AND s.store_name='outbox'");
  this.backgroundOutcomeWrite=db.prepare("INSERT INTO desktop_background_outcomes(database_name,command_id,fingerprint,status,attempts,error,receipt_json,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(database_name,command_id,fingerprint) DO UPDATE SET status=excluded.status,attempts=excluded.attempts,error=excluded.error,receipt_json=excluded.receipt_json,updated_at=excluded.updated_at WHERE desktop_background_outcomes.status<>'committed'");

 }
 readStoreManifest(name){
  requireWorkspace(name);
  const present=[];
  for(const row of this.manifest.all(name)){
   if(!STORE_NAMES.includes(row.store_name))continue;
   if(row.kind!=='array')throw Error('DESKTOP_SQLITE_INCOMPLETE_SNAPSHOT_REVIEW_REQUIRED');
   present.push(row.store_name);
  }
  const pending=this.pendingSnapshot.get(name);
  const outboxIds=pending?JSON.parse(pending.data_json).map(row=>row?.id):[];
  if(outboxIds.some(id=>typeof id!=='string'||!id)||new Set(outboxIds).size!==outboxIds.length)
   throw Error('DESKTOP_SQLITE_PENDING_OUTBOX_RECONCILIATION_REQUIRED');
  return {present,outboxIds};
 }
 readStores(name){
  requireWorkspace(name);
  const result={};
  for(const row of this.list.all(name))
   if(STORE_NAMES.includes(row.store_name))result[row.store_name]=JSON.parse(row.data_json);
  return result;
 }
 writeStores(name,stores){
  requireWorkspace(name);
  if(!stores||typeof stores!=='object'||!Object.keys(stores).length||
    Object.entries(stores).some(([key,rows])=>!STORE_NAMES.includes(key)||!Array.isArray(rows)))
   throw Error('DESKTOP_INVALID_STORE_SNAPSHOT');
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const stamp=new Date().toISOString();
   for(const [key,rows] of Object.entries(stores))
    this.write.run(name,key,JSON.stringify(rows),stamp);
   this.db.exec('COMMIT');
   return true;
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
 validAttempt(key){
  if(typeof key!=='string'||!key.startsWith('lobnan_pending_atomic_pos_attempt'))
   throw Error('DESKTOP_INVALID_POS_ATTEMPT_KEY');
 }
 readPosAttempt(key){
  this.validAttempt(key);
  const row=this.attemptRead.get(key);
  return row?JSON.parse(row.data_json):null;
 }
 writePosAttempt(key,value){
  this.validAttempt(key);
  this.attemptWrite.run(key,JSON.stringify(value),new Date().toISOString());
  return true;
 }
 deletePosAttempt(key){
  this.validAttempt(key);
  this.attemptRemove.run(key);
  return true;
 }
 validAuthKey(key){if(typeof key!=='string'||! /^(?:remembered-login|offline:[a-f0-9]{64})$/.test(key))throw Error('DESKTOP_INVALID_AUTH_KEY');}
 readAuth(key){this.validAuthKey(key);return this.authRead.get(key)?.encrypted_data||null;}
 writeAuth(key,value){this.validAuthKey(key);if(typeof value!=='string'||value.length>250000||! /^[a-zA-Z0-9+/=]+$/.test(value))throw Error('DESKTOP_INVALID_AUTH_DATA');this.authWrite.run(key,value);return true;}
 deleteAuth(key){this.validAuthKey(key);this.authDelete.run(key);return true;}
 // Native-only grants and receipt staging. None of these methods overwrite
 // authoritative records, the renderer outbox, or its replay cursor.
 readBackgroundGrants(){return this.backgroundGrantList.all();}
 writeBackgroundGrant(actorId,encrypted){
  if(typeof actorId!=='string'||!actorId||actorId.length>200||typeof encrypted!=='string'||
    encrypted.length>10000||!/^[A-Za-z0-9+/=]+$/.test(encrypted))throw Error('BACKGROUND_GRANT_INVALID');
  this.backgroundGrantWrite.run(actorId,encrypted);return true;
 }
 listBackgroundQueues(){
  const groups=new Map();
  for(const row of this.backgroundQueuesRead.all()){
   if(!/^lobnan-offline-postgres-v1-account-[a-f0-9]{64}-lobnan_main$/.test(row.database_name))continue;
   const item=groups.get(row.database_name)||{name:row.database_name};
   item[row.store_name]=JSON.parse(row.data_json);groups.set(row.database_name,item);
  }
  return [...groups.values()];
 }
 backgroundOutcome(name,id,fingerprint){requireWorkspace(name);return this.backgroundOutcomeRead.get(name,id,fingerprint)||null;}
 listBackgroundOutcomes(name){
  requireWorkspace(name);
  return this.backgroundReceiptList.all(name).map(({receiptJson,...r})=>({...r,receipt:receiptJson?JSON.parse(receiptJson):null}));
 }
 storeBackgroundOutcome(name,id,fingerprint,status,attempts,error,receipt){
  requireWorkspace(name);
  if(typeof id!=='string'||!id||id.length>200||!/^[a-f0-9]{64}$/.test(fingerprint)||
    !['committed','conflict','rejected'].includes(status)||!Number.isSafeInteger(attempts)||attempts<0||
    (status==='committed'&&(!receipt||receipt.commandId!==id||!Array.isArray(receipt.changes))))
   throw Error('BACKGROUND_OUTCOME_INVALID');
  this.backgroundOutcomeWrite.run(name,id,fingerprint,status,attempts,String(error||'').slice(0,200),
    receipt?JSON.stringify(receipt):null,new Date().toISOString());return true;
 }
 healthCheck(){
  // Live read-only query on the existing pinned handle; no new DB file and no
  // mutation. Application startup already performs PRAGMA quick_check.
  const row=this.db.prepare('SELECT installation_id,schema_version FROM desktop_identity WHERE singleton=1').get();
  if(!row||row.schema_version!==1||typeof row.installation_id!=='string')
   throw Error('DESKTOP_SQLITE_HEALTH_INVALID');
  this.db.prepare('SELECT COUNT(*) AS count FROM sqlite_master').get();
  return true;
 }
 close(){this.db.close();}
}
function openPinnedSQLite(root,identity,Driver){
 const DatabaseSync=Driver||require('node:sqlite').DatabaseSync;
 const file=path.join(root,DB_FILE);
 const existing=fs.existsSync(file);
 const db=new DatabaseSync(file);
 try{
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
  if(db.prepare('PRAGMA quick_check').all().some(x=>x.quick_check!=='ok'))
   throw Error('DESKTOP_SQLITE_INTEGRITY_FAILED');
  const table=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='desktop_identity'").get();
  if(existing&&!table)throw Error('DESKTOP_SQLITE_UNRECOGNIZED_EXISTING_FILE');
  db.exec([
   'CREATE TABLE IF NOT EXISTS desktop_identity (singleton INTEGER PRIMARY KEY CHECK(singleton=1),installation_id TEXT NOT NULL,schema_version INTEGER NOT NULL);',
   'CREATE TABLE IF NOT EXISTS idb_store_snapshots (database_name TEXT NOT NULL,store_name TEXT NOT NULL,data_json TEXT NOT NULL,saved_at TEXT NOT NULL,PRIMARY KEY(database_name,store_name));',
   'CREATE TABLE IF NOT EXISTS local_auth (key TEXT PRIMARY KEY,encrypted_data TEXT NOT NULL);',
   'CREATE TABLE IF NOT EXISTS pos_attempts (key TEXT PRIMARY KEY,data_json TEXT NOT NULL,saved_at TEXT NOT NULL);',
   'CREATE TABLE IF NOT EXISTS desktop_background_grants (actor_id TEXT PRIMARY KEY,encrypted_data TEXT NOT NULL);',
   'CREATE TABLE IF NOT EXISTS desktop_background_outcomes (database_name TEXT NOT NULL,command_id TEXT NOT NULL,fingerprint TEXT NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL,error TEXT NOT NULL,receipt_json TEXT,updated_at TEXT NOT NULL,PRIMARY KEY(database_name,command_id,fingerprint));'
  ].join('\n'));
  const current=db.prepare('SELECT installation_id,schema_version FROM desktop_identity WHERE singleton=1').get();
  if(current&&(current.installation_id!==identity||current.schema_version!==1))
   throw Error('DESKTOP_SQLITE_DATABASE_IDENTITY_MISMATCH');
  if(!current){
   if(existing)throw Error('DESKTOP_SQLITE_EXISTING_IDENTITY_MISSING');
   db.prepare('INSERT INTO desktop_identity(singleton,installation_id,schema_version) VALUES(1,?,1)').run(identity);
  }
  return new NativeStore(db);
 }catch(error){db.close();throw error;}
}
module.exports={DB_FILE,MARKER,MIN_FREE_BYTES,STORE_NAMES,fixedDrives,
 selectInitialRoot,validateBinding,selectPinnedStorage,openPinnedSQLite};
