import {getActiveDataSourceProfile} from './activeDataSource';
import {LocalSyncDb} from '../sync-next/localDb';
import {LocalHttpSyncTransport} from '../sync-next/httpTransport';
import {SyncCoordinator} from '../sync-next/coordinator';
import {UnifiedRepository} from '../sync-next/repository';
import {BusinessCommandBus} from '../business/businessCommandBus';
import {CentralBusinessOperations} from '../business/centralBusinessOperations';
import {secureLoginEnabled} from '../services/secureAuth';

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
  const local=new LocalSyncDb(workspaceId,source.localNamespace);
  const remote=new LocalHttpSyncTransport(source.url,source.token,workspaceId);
  const coordinator=new SyncCoordinator(local,remote,workspaceId);
  const repository=new UnifiedRepository(local,coordinator);
  // One command entry point, using the same durable repository and coordinator.
  const commandBus=new BusinessCommandBus(repository,secureLoginEnabled);
  const operations=new CentralBusinessOperations(workspaceId,remote,commandBus,repository);
  return {source,local,remote,coordinator,repository,commandBus,operations};
}
