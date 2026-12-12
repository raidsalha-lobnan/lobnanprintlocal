import {authHeaders,publicSyncApiUrl} from './secureAuth';
import {fetchWithSyncDeadline} from '../sync-next/requestDeadline';

export type SyncHealthStatus =
  'healthy' | 'database_unreachable' | 'unverified' | 'unreachable' | 'wrong_workspace' | 'gateway_response';

/**
 * A green status is an answer from the actual authorized Sync API, not merely
 * an HTTP 200 from the public zrok gateway. A zrok interstitial is an HTML
 * page that responds with 200; it is NOT a PostgreSQL outage or a successful
 * sync. The same bypass header used by authorized sync transport is required.
 * Healthy means both the API and its database answered the server-side read-only
 * SQL probe. Older API responses are never assumed to prove SQL connectivity.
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
    const reply=data as {ok?:unknown;workspace?:unknown;database?:unknown};
    if(reply.ok!==true)return 'unreachable';
    if(reply.workspace!=='lobnan_main')return 'wrong_workspace';
    if(reply.database==='connected')return 'healthy';
    if(reply.database==='unreachable')return 'database_unreachable';
    return 'unverified';
  }catch{
    return 'unreachable';
  }
}
