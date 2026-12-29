import type {SystemUser} from '../types';
import {recordKey,type StoredRecord,type SyncCommand} from '../sync-next/types';
import {getActiveDataSourceProfile} from './activeDataSource';
import {LocalSyncDb} from '../sync-next/localDb';
import {LocalHttpSyncTransport} from '../sync-next/httpTransport';
import {SyncCoordinator} from '../sync-next/coordinator';
import {UnifiedRepository} from '../sync-next/repository';
import {BusinessCommandBus} from '../business/businessCommandBus';
import {CentralBusinessOperations} from '../business/centralBusinessOperations';
import {getCurrentSessionActorId,getCurrentSessionProfile,sameAccess,sameRoleAccess,secureLoginEnabled} from '../services/secureAuth';

/**
 * The ONLY production composition root for local cache + transport +
 * shared coordinator + repository. Called once by the accounting provider.
 * UI screens receive operations through the existing repository/context.
 *
 * No database provider is selected in a view. The HTTP Sync Gateway
 * remains the sole implemented authoritative adapter until a fully tested
 * alternative implements exactly the same transaction/receipt contract.
 */
export async function createCanonicalDataRuntime(workspaceId:string){
  const source=getActiveDataSourceProfile();
  if(source.workspace!==workspaceId)throw new Error('WORKSPACE_MISMATCH');
  const local=takePrepared(workspaceId)??await openLocalDatabase(source);
  const remote=new LocalHttpSyncTransport(source.url,source.token,workspaceId,secureLoginEnabled()?getCurrentSessionActorId():undefined);
  const coordinator=new SyncCoordinator(local,remote,workspaceId);
  const repository=new UnifiedRepository(local,coordinator);
  // One command entry point, using the same durable repository and coordinator.
  const commandBus=new BusinessCommandBus(repository,secureLoginEnabled);
  const operations=new CentralBusinessOperations(workspaceId,remote,commandBus,repository);
  return {source,local,remote,coordinator,repository,commandBus,operations};
}

// Reuse the verified connection so Windows hydrates the pinned SQLite copy
// just once. An abandoned login must not leak its DB or BroadcastChannel.
let prepared:{actor:string;workspace:string;db:LocalSyncDb;timer:ReturnType<typeof setTimeout>}|undefined;
function takePrepared(workspace:string){
  if(!prepared||prepared.workspace!==workspace||prepared.actor!==getCurrentSessionActorId())return;
  const saved=prepared;
  prepared=undefined;
  clearTimeout(saved.timer);
  return saved.db;
}
export async function matchingLocalDirectory(db:LocalSyncDb,user:SystemUser|null){
  if(!user)return false;
  const rows=await db.listVisibleByKeys([{entity:'users',id:user.id},{entity:'roles',id:user.roleId}]);
  const person=rows[recordKey('users',user.id)],role=rows[recordKey('roles',user.roleId)];
  return !!(person&&role&&!person.pending&&!role.pending&&role.value?.id===user.roleId&&
    role.value.permissions&&sameAccess(user,person.value as unknown as SystemUser));
}
// Access-filtered server snapshots and replay cursors belong to an actor,
// not merely a device. Hash the stable user ID (never an email/password).
export async function accountOfflineNamespace(actorId:string){
  if(!actorId)throw Error('SESSION_LOGIN_REQUIRED');
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(actorId));
  return getActiveDataSourceProfile().localNamespace+'-account-'+
    Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
async function openLocalDatabase(source:ReturnType<typeof getActiveDataSourceProfile>,legacyArchive=false){
  const workspaceId=source.workspace;
  const scoped=secureLoginEnabled()&&!legacyArchive;
  const actor=scoped?getCurrentSessionActorId():undefined;
  const namespace=scoped?await accountOfflineNamespace(actor!):source.localNamespace;
  if(scoped&&actor!==getCurrentSessionActorId())throw Error('SESSION_LOGIN_REQUIRED');
  return new LocalSyncDb(workspaceId,namespace,actor);
}
/** The shared source is a recovery archive, not an authorized snapshot.
 * Transfer ONLY commands with an explicit matching owner; never copy records,
 * cursors or assign ownerless commands to whichever user happens to sign in.
 */
export async function readOwnedLegacyCommands(actorId:string,snapshot:StoredRecord[]):Promise<SyncCommand[]>{
  const source=getActiveDataSourceProfile();
  const legacy=await openLocalDatabase(source,true);
  try{
    const profile=getCurrentSessionProfile();
    if(!profile||profile.id!==actorId)throw Error('SESSION_LOGIN_REQUIRED');
    const rows=await legacy.listVisibleByKeys([{entity:'users',id:actorId},{entity:'roles',id:profile.roleId}]);
    const previousUser=rows[recordKey('users',actorId)],previousRole=rows[recordKey('roles',profile.roleId)];
    const currentRole=snapshot.find(r=>r.entity==='roles'&&r.id===profile.roleId)?.value;
    const sameScope=!!previousUser&&!previousUser.pending&&!!previousRole&&!previousRole.pending&&
      sameAccess(profile,previousUser.value as unknown as SystemUser)&&sameRoleAccess(previousRole.value,currentRole);
    const owned=(await legacy.pending()).filter(c=>c.actorId===actorId&&c.workspaceId===source.workspace);
    if(actorId!==getCurrentSessionActorId())throw Error('SESSION_LOGIN_REQUIRED');
    // A missing or altered legacy directory cannot authorize the old
    // speculative records under the new user's current permissions.
    // Preserve the source verbatim and keep these commands reviewable.
    return owned.map(c=>!sameScope&&c.status==='pending'?{...c,status:'conflict',
      error:'LEGACY_ACCOUNT_SCOPE_REVIEW_REQUIRED'}:c);
  }finally{await legacy.close();}
}
export async function verifyLocalLoginCache(user:SystemUser){
  const source=getActiveDataSourceProfile();
  const db=await openLocalDatabase(source);
  try{
    if(await db.bootstrapStatus()==='empty')throw Error('OFFLINE_ACCOUNT_SETUP_REQUIRED');
    if(!(await db.canOpenVerifiedOfflineCache(user.id)))return false;
    if(!(await matchingLocalDirectory(db,user)))return false;
    const timer=setTimeout(()=>{
      if(prepared?.db===db)prepared=undefined;
      void db.close().catch(()=>{});
    },30000);
    prepared={actor:user.id,workspace:source.workspace,db,timer};
    return true;
  }finally{if(prepared?.db!==db)await db.close();}
}
