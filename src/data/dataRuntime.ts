import type {SystemUser} from '../types';
import {recordKey} from '../sync-next/types';
import {getActiveDataSourceProfile} from './activeDataSource';
import {LocalSyncDb} from '../sync-next/localDb';
import {LocalHttpSyncTransport} from '../sync-next/httpTransport';
import {SyncCoordinator} from '../sync-next/coordinator';
import {UnifiedRepository} from '../sync-next/repository';
import {BusinessCommandBus} from '../business/businessCommandBus';
import {CentralBusinessOperations} from '../business/centralBusinessOperations';
import {getCurrentSessionActorId,sameAccess,secureLoginEnabled} from '../services/secureAuth';

/**
 * The ONLY production composition root for local cache + transport +
 * shared coordinator + repository. Called once by the accounting provider.
 * UI screens receive operations through the existing repository/context.
 *
 * No database provider is selected in a view. The HTTP Sync Gateway
 * remains the sole implemented authoritative adapter until a fully tested
 * alternative implements exactly the same transaction/receipt contract.
 */
export function createCanonicalDataRuntime(workspaceId:string){
  const source=getActiveDataSourceProfile();
  if(source.workspace!==workspaceId)throw new Error('WORKSPACE_MISMATCH');
  const local=takePrepared(workspaceId)??openLocalDatabase(source);
  const remote=new LocalHttpSyncTransport(source.url,source.token,workspaceId);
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
function openLocalDatabase(source:ReturnType<typeof getActiveDataSourceProfile>){
  const workspaceId=source.workspace;
  return new LocalSyncDb(workspaceId,source.localNamespace);
}
export async function verifyLocalLoginCache(user:SystemUser){
  const source=getActiveDataSourceProfile();
  const db=openLocalDatabase(source);
  try{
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
