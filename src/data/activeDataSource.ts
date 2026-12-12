import {publicSyncApiUrl,secureLoginEnabled} from '../services/secureAuth';

/**
 * ONE active data-source profile per authenticated workspace.
 * Screens must never choose a database or construct a remote transport.
 *
 * The current provider is the existing verified HTTP Sync Gateway only.
 * A different backing database must implement that gateway's complete
 * financial contract before this profile can point to it.
 *
 * Legacy storage identifiers remain unchanged to preserve installed offline
 * databases and every pending command; do not rename them as part of cleanup.
 */
export const URL_KEY='lobnan_local_sync_server_url';
export const TOKEN_KEY='lobnan_local_sync_device_token';
export const WORKSPACE_KEY='lobnan_local_sync_workspace';
export const DEFAULT_WORKSPACE_ID='lobnan_main';
export const LOCAL_DATABASE_NAMESPACE='lobnan-offline-postgres-v1';
export const ACTIVE_DATA_SOURCE_DRIVER='sync-gateway-v1' as const;

export type ActiveSourceMode='secure-users'|'cloud-gateway'|'paired-device';
export type SourceConnectionInput=
 | Readonly<{mode:'secure-users';apiUrl:string}>
 | Readonly<{mode:'cloud-gateway';protocol:string;origin:string}>
 | Readonly<{mode:'paired-device';url:string;token:string;workspace?:string}>;

export type ActiveDataSourceProfile=Readonly<{
  driver:typeof ACTIVE_DATA_SOURCE_DRIVER;
  mode:ActiveSourceMode;
  url:string;
  token:string;
  workspace:string;
  localNamespace:typeof LOCAL_DATABASE_NAMESPACE;
}>;

/** Pure, testable interpretation of the EXISTING connection modes.
 * This does not migrate data, switch providers or contact a server.
 */
export function resolveDataSourceProfile(input:SourceConnectionInput):ActiveDataSourceProfile{
  let url:string,token='',workspace=DEFAULT_WORKSPACE_ID;
  switch(input.mode){
    case 'secure-users':
      url=input.apiUrl.trim().replace(/\/+$/,'');
      if(!/^https:\/\//.test(url))throw new Error('SECURE_SYNC_API_MUST_USE_HTTPS');
      break;
    case 'cloud-gateway':
      if(input.protocol!=='https:')throw new Error('CLOUD_GATEWAY_REQUIRES_HTTPS');
      url=input.origin.replace(/\/+$/,'');
      if(!/^https:\/\//.test(url))throw new Error('CLOUD_GATEWAY_REQUIRES_HTTPS');
      break;
    case 'paired-device':
      url=input.url.replace(/\/+$/,'');
      token=input.token;
      workspace=input.workspace||DEFAULT_WORKSPACE_ID;
      if(!/^https?:\/\//.test(url)||token.length<32)
        throw new Error('LOCAL_SYNC_NOT_CONFIGURED');
      break;
  }
  return Object.freeze({
    driver:ACTIVE_DATA_SOURCE_DRIVER,
    mode:input.mode,url,token,workspace,
    localNamespace:LOCAL_DATABASE_NAMESPACE
  });
}

/** Only this resolver reads runtime source configuration.
 * Never store session credentials in source metadata or developer logs.
 */
export function getActiveDataSourceProfile():ActiveDataSourceProfile{
  if(secureLoginEnabled())return resolveDataSourceProfile({
    mode:'secure-users',apiUrl:publicSyncApiUrl()
  });
  if(import.meta.env?.VITE_SYNC_GATEWAY_MODE==='true'){
    return resolveDataSourceProfile({
      mode:'cloud-gateway',
      protocol:typeof window==='undefined'?'':window.location.protocol,
      origin:typeof window==='undefined'?'':window.location.origin
    });
  }
  return resolveDataSourceProfile({
    mode:'paired-device',
    url:localStorage.getItem(URL_KEY)||'',
    token:localStorage.getItem(TOKEN_KEY)||'',
    workspace:localStorage.getItem(WORKSPACE_KEY)||DEFAULT_WORKSPACE_ID
  });
}

/** Compatibility facade for existing gateway clients, including Telegram.
 * All clients now resolve the same central profile, not separate settings.
 */
export function getLocalSyncConfig():{url:string;token:string;workspace:string}{
  const source=getActiveDataSourceProfile();
  return {url:source.url,token:source.token,workspace:source.workspace};
}
