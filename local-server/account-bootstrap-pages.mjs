import {createHash} from 'node:crypto';
import {ENTITIES,validId,InputError} from './sync-domain.mjs';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ordered=value=>Array.isArray(value)?value.map(ordered):value&&typeof value==='object'
  ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,ordered(value[key])])):value;
const digestPattern=/^[a-f0-9]{64}$/;
export const MAX_ACCOUNT_BOOTSTRAP_KEYS=128;
export const MAX_ACCOUNT_BOOTSTRAP_PAGE_BYTES=32*1024*1024;
const rowKey=row=>row.entity+'\u001f'+row.id;
// Scope binds every request to the authenticated workspace, actor, role and
// current branch/permission policy. No session secret or credential is returned.
export function accountBootstrapScope(workspace,access){
  if(!access?.profile?.id)throw new InputError('SESSION_LOGIN_REQUIRED',401);
  const profile=access.profile,role=access.role;
  const fields=['id','status','username','email','roleId','companyId','employeeId','defaultBranchId',
    'allowedPriceTier','defaultPriceTier','shareDriveAttachments'];
  const subject=Object.fromEntries(fields.map(key=>[key,profile[key]??null]));
  subject.allowedBranchIds=Array.isArray(profile.allowedBranchIds)?[...profile.allowedBranchIds].sort():[];
  subject.customPermissions=profile.customPermissions??{};
  return hash(ordered({workspace,subject,role:role?{id:role.id,code:role.code,permissions:role.permissions}:null,
    admin:access.admin===true}));
}
// The digest covers the exact wire projection, including tombstones and every
// financial value. The manifest contains no record bodies.
export function accountBootstrapEvidence(row){
  const body=JSON.stringify({key:row.key,entity:row.entity,id:row.id,version:row.version,value:row.value});
  return {entity:row.entity,id:row.id,version:row.version,
    bytes:Buffer.byteLength(body,'utf8'),digest:createHash('sha256').update(body).digest('hex')};
}
// Access was resolved just before the transactional snapshot. If its own
// user/role changed in that interval, do not issue a differently scoped
// manifest, even if permissions later change back.
export function assertAccountBootstrapDirectory(snapshot,workspace,access,scope){
  const profile=snapshot.records.find(row=>row.entity==='users'&&row.id===access.profile.id)?.value;
  const role=snapshot.records.find(row=>row.entity==='roles'&&row.id===access.profile.roleId)?.value;
  if(!profile||!role||accountBootstrapScope(workspace,{...access,profile,role})!==scope)
    throw new InputError('ACCOUNT_BOOTSTRAP_SCOPE_CHANGED',409);
}
export function accountBootstrapManifest(snapshot,scope){
  const records=snapshot.records.map(accountBootstrapEvidence);
  return {scope,cursor:snapshot.cursor,records};
}
export function validateAccountBootstrapRequest(body,scope){
  if(body?.scope!==scope)throw new InputError('ACCOUNT_BOOTSTRAP_SCOPE_CHANGED',409);
  const keys=body?.keys;
  if(!Array.isArray(keys)||keys.length<1||keys.length>MAX_ACCOUNT_BOOTSTRAP_KEYS)
    throw new InputError('ACCOUNT_BOOTSTRAP_INVALID_PAGE',400);
  const seen=new Set();let bytes=0;
  for(const key of keys){
    if(!key||!ENTITIES.has(key.entity)||!validId(key.id)||!Number.isSafeInteger(key.version)||key.version<1||
      !Number.isSafeInteger(key.bytes)||key.bytes<1||typeof key.digest!=='string'||!digestPattern.test(key.digest)||seen.has(rowKey(key)))
      throw new InputError('ACCOUNT_BOOTSTRAP_INVALID_PAGE',400);
    seen.add(rowKey(key));bytes+=key.bytes+1;
  }
  if(bytes>MAX_ACCOUNT_BOOTSTRAP_PAGE_BYTES)
    throw new InputError('ACCOUNT_BOOTSTRAP_RECORD_TOO_LARGE',413);
  return keys;
}
// Read-only authorization-filtered rows must match the exact manifest. Missing,
// replaced, unauthorized or modified records are not silently omitted.
export function verifiedAccountBootstrapPage(rows,keys,scope){
  const byKey=new Map(rows.map(row=>[rowKey(row),row]));
  const records=[];let bytes=0;
  for(const expected of keys){
    const row=byKey.get(rowKey(expected));
    if(!row||row.key!==rowKey(expected)||row.version!==expected.version)
      throw new InputError('ACCOUNT_BOOTSTRAP_SNAPSHOT_CHANGED',409);
    const actual=accountBootstrapEvidence(row);
    if(actual.digest!==expected.digest||actual.bytes!==expected.bytes)
      throw new InputError('ACCOUNT_BOOTSTRAP_SNAPSHOT_CHANGED',409);
    records.push(row);bytes+=actual.bytes+1;
  }
  if(bytes>MAX_ACCOUNT_BOOTSTRAP_PAGE_BYTES)
    throw new InputError('ACCOUNT_BOOTSTRAP_RECORD_TOO_LARGE',413);
  return {scope,records};
}
