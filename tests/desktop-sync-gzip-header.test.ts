import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require=createRequire(import.meta.url);
const {filterSyncApiRequestHeaders}=require('../electron/sync-api-headers.cjs') as {
  filterSyncApiRequestHeaders:(headers:Record<string,string>,method:string,pathname:string)=>Headers;
};

test('Windows IPC preserves gzip Content-Encoding only on the atomic push route',()=>{
  const request=new Request('https://lobnan-api.shares.zrok.io/api/v1/push',{
    method:'POST',
    headers:{Authorization:'Bearer test','Content-Type':'application/json',
      'Content-Encoding':'gzip','X-Blocked':'secret'},
    body:new Blob(['compressed test bytes'])
  });
  const sent=filterSyncApiRequestHeaders(Object.fromEntries(request.headers.entries()),
    request.method,new URL(request.url).pathname);
  assert.equal(sent.get('content-encoding'),'gzip');
  assert.equal(sent.get('content-type'),'application/json');
  assert.equal(sent.get('authorization'),'Bearer test');
  assert.equal(sent.has('x-blocked'),false);
});

test('Windows IPC rejects encoding on unrelated or unsafe endpoints',()=>{
  for(const route of ['/api/v1/invoices/revise','/api/v1/push/chunks','/api/v1/auth/login']){
    assert.throws(()=>filterSyncApiRequestHeaders({'content-encoding':'gzip'},'POST',route),
      /DESKTOP_API_CONTENT_ENCODING_DENIED/);
  }
  assert.throws(()=>filterSyncApiRequestHeaders({'content-encoding':'gzip'},'GET','/api/v1/push'),
    /DESKTOP_API_CONTENT_ENCODING_DENIED/);
  assert.throws(()=>filterSyncApiRequestHeaders({'content-encoding':'br'},'POST','/api/v1/push'),
    /DESKTOP_API_CONTENT_ENCODING_DENIED/);
});

test('Windows IPC legacy uncompressed JSON and strict original allowlist remain available',()=>{
  const headers=filterSyncApiRequestHeaders({
    'content-type':'application/json','x-requested-with':'XMLHttpRequest',
    'X-Security-Bypass':'forbidden'
  },'POST','/api/v1/push');
  assert.equal(headers.get('content-type'),'application/json');
  assert.equal(headers.get('content-encoding'),null);
  assert.equal(headers.get('x-requested-with'),'XMLHttpRequest');
  assert.equal(headers.has('x-security-bypass'),false);
});

test('production Electron main delegates to tested header policy without weakening URL scope',()=>{
  const main=readFileSync(new URL('../electron/main.cjs',import.meta.url),'utf8');
  assert.match(main,/filterSyncApiRequestHeaders\(request.headers,method,url.pathname\)/);
  assert.match(main,/url.origin!==API_ORIGIN/);
  assert.match(main,/url.pathname.startsWith\('\/api\/v1\/'\)/);
});
