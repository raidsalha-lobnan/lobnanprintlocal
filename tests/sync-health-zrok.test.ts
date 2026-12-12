import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSyncHealth} from '../src/services/syncHealthCheck';

const json=(data:unknown)=>new Response(JSON.stringify(data),{
  status:200,headers:{'content-type':'application/json; charset=utf-8'}
});

test('zrok health probe bypasses the HTML interstitial and accepts only the authoritative workspace',async()=>{
  const status=await checkSyncHealth('https://lobnan-api.shares.zrok.io',
    (async(url,options)=>{
      assert.equal(String(url),'https://lobnan-api.shares.zrok.io/api/v1/health');
      const headers=new Headers(options?.headers);
      assert.equal(headers.get('skip_zrok_interstitial'),'1');
      assert.equal(headers.get('Accept'),'application/json');
      assert.equal(headers.get('Authorization'),null);
      assert.equal(options?.cache,'no-store');
      return json({ok:true,workspace:'lobnan_main',database:'connected'});
    }) as typeof fetch);
  assert.equal(status,'healthy');
});

test('200 HTML from a gateway is not reported as a PostgreSQL outage or successful sync',async()=>{
  const status=await checkSyncHealth('https://lobnan-api.shares.zrok.io',
    (async()=>new Response('<html><title>zrok</title></html>',{
      status:200,headers:{'content-type':'text/html; charset=utf-8'}
    })) as typeof fetch);
  assert.equal(status,'gateway_response');
});

test('wrong workspace cannot be presented as connected',async()=>{
  const status=await checkSyncHealth('https://lobnan-api.shares.zrok.io',
    (async()=>json({ok:true,workspace:'other_workspace'})) as typeof fetch);
  assert.equal(status,'wrong_workspace');
});

test('a real network error reports unreachable, not successful',async()=>{
  const status=await checkSyncHealth('https://lobnan-api.shares.zrok.io',
    (async()=>{throw new TypeError('fetch failed');}) as typeof fetch);
  assert.equal(status,'unreachable');
});

test('non-zrok HTTPS service does not receive a zrok-specific header',async()=>{
  const status=await checkSyncHealth('https://secure.example.com',
    (async(_url,options)=>{
      assert.equal(new Headers(options?.headers).has('skip_zrok_interstitial'),false);
      return json({ok:true,workspace:'lobnan_main',database:'connected'});
    }) as typeof fetch);
  assert.equal(status,'healthy');
});


test('a legacy API health response without SQL proof is not green',async()=>{
  const status=await checkSyncHealth('https://secure.example.com',
    (async()=>json({ok:true,workspace:'lobnan_main'})) as typeof fetch);
  assert.equal(status,'unverified');
});
test('an API replying while PostgreSQL is unavailable is shown separately',async()=>{
  const status=await checkSyncHealth('https://secure.example.com',
    (async()=>json({ok:true,workspace:'lobnan_main',database:'unreachable'})) as typeof fetch);
  assert.equal(status,'database_unreachable');
});
