'use strict';

/**
 * Electron renderer -> trusted private API gateway. Keep the existing strict
 * header allowlist; allow gzip only on the atomic push endpoint. Browser
 * requests and unrelated Electron API routes do not gain new permissions.
 */
const NORMAL_HEADERS=new Set([
 'authorization','content-type','accept','skip_zrok_interstitial','x-requested-with'
]);
function filterSyncApiRequestHeaders(requestHeaders,method,pathname){
 const headers=new Headers();
 for(const [key,value] of Object.entries(requestHeaders||{})){
  const lower=key.toLowerCase();
  if(lower==='content-encoding'){
   if(method!=='POST'||pathname!=='/api/v1/push'||value!=='gzip')
    throw Error('DESKTOP_API_CONTENT_ENCODING_DENIED');
   headers.set('Content-Encoding','gzip');
   continue;
  }
  if(NORMAL_HEADERS.has(lower)&&typeof value==='string'&&value.length<16000)
   headers.set(key,value);
 }
 return headers;
}
module.exports={filterSyncApiRequestHeaders};
