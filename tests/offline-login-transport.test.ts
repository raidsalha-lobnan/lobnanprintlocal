import test from 'node:test';
import assert from 'node:assert/strict';
import {isOfflineLoginTransportFailure} from '../src/services/secureAuth';
test('offline login permits a temporarily unavailable main server or tunnel',()=>{
 for(const code of ['AUTH_HTTP_502','AUTH_HTTP_503','AUTH_HTTP_504','LOCAL_SYNC_HTTP_TIMEOUT']){
  assert.equal(isOfflineLoginTransportFailure(new Error(code)),true);
 }
 assert.equal(isOfflineLoginTransportFailure(new TypeError('Failed to fetch')),true);
 for(const code of ['DESKTOP_API_TRANSPORT_UNAVAILABLE',"Error invoking remote method 'lobnan:sync-api-fetch': Error: DESKTOP_API_TRANSPORT_UNAVAILABLE","Error invoking remote method 'lobnan:sync-api-fetch': TypeError: fetch failed"])assert.equal(isOfflineLoginTransportFailure(new Error(code)),true);
});
test('offline login never bypasses an explicit auth rejection or invalid server reply',()=>{
 for(const code of ['BAD_USERNAME_OR_PASSWORD','AUTH_RATE_LIMIT','AUTH_HTTP_401','AUTH_HTTP_403','AUTH_HTTP_429','AUTH_HTTP_500','INVALID_AUTH_REPLY','OFFLINE_LOGIN_EXPIRED','DESKTOP_API_ORIGIN_DENIED',"Error invoking remote method 'lobnan:sync-api-fetch': Error: DESKTOP_API_ORIGIN_DENIED"]){
  assert.equal(isOfflineLoginTransportFailure(new Error(code)),false);
 }
});
