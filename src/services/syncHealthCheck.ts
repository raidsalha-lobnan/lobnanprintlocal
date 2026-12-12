import {authHeaders,publicSyncApiUrl} from './secureAuth';
import {DEFAULT_WORKSPACE_ID} from '../data/activeDataSource';
import {fetchWithSyncDeadline} from '../sync-next/requestDeadline';

export type SyncHealthStatus =
  'healthy' | 'unreachable' | 'wrong_workspace' | 'gateway_response';

/**
 * A green status is an answer from the actual authorized Sync API, not merely
 * an HTTP 200 from the public zrok gateway. A zrok interstitial is an HTML
 * page that responds with 200; it is NOT a PostgreSQL outage or a successful
 * sync. The same bypass header used by authorized sync transport is required.
 *
 * Read-only: no session token, records, journal writes or queue mutation.
 */
export async function checkSyncHealth(
  baseUrl:string=publicSyncApiUrl(),
  request:typeof fetch=fetch
):Promise<SyncHealthStatus>{
  try{
    const response=await fetchWithSyncDeadline(
      baseUrl+'/api/v1/health',{
        cache:'no-store',
        headers:{...authHeaders(baseUrl,''),Accept:'application/json'}
      },10000,request
    );
    if(!response.ok)return 'unreachable';
    const contentType=response.headers.get('content-type')||'';
    if(!/\bapplication\/json\b|\+json\b/i.test(contentType))
      return 'gateway_response';
    const data:unknown=await response.json();
    if(!data||typeof data!=='object')return 'gateway_response';
    const reply=data as {ok?:unknown;workspace?:unknown};
    if(reply.ok!==true)return 'unreachable';
    return reply.workspace===DEFAULT_WORKSPACE_ID?'healthy':'wrong_workspace';
  }catch{
    return 'unreachable';
  }
}
