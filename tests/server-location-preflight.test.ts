import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inspectServerCandidate,normalizeCandidateServerOrigin} from '../src/services/serverLocationPreflight';

test('candidate server must be a plain HTTPS origin, never a credential or path',()=>{
 assert.equal(normalizeCandidateServerOrigin(' https://api.example.org/ '),'https://api.example.org');
 for(const url of [
  '', 'http://api.example.org', 'https://user:pass@api.example.org',
  'https://api.example.org/api/v1', 'https://api.example.org/?token=secret',
  'https://api.example.org/#debug', 'javascript:alert(1)', '//api.example.org'
 ]){
  assert.throws(()=>normalizeCandidateServerOrigin(url),/SERVER_ADDRESS/);
 }
});

test('candidate check uses a single unauthenticated, read-only SQL health probe and never activates it',async()=>{
 const calls:Array<{url:string;method:string;headers:Record<string,string>}>=[]; 
 const mock=async (input:RequestInfo|URL,init?:RequestInit):Promise<Response>=>{
  calls.push({
   url:String(input),
   method:init?.method||'GET',
   headers:init?.headers as Record<string,string>
  });
  return new Response(JSON.stringify({
   ok:true,workspace:'lobnan_main',database:'connected',authMode:'users'
  }),{status:200,headers:{'content-type':'application/json'}});
 };
 const result=await inspectServerCandidate('https://new-api.example.org',mock as typeof fetch);
 assert.deepEqual(result,{origin:'https://new-api.example.org',status:'healthy',safeForCutover:false});
 assert.equal(calls.length,1);
 assert.equal(calls[0].url,'https://new-api.example.org/api/v1/health');
 assert.equal(calls[0].method,'GET');
 assert.equal(calls[0].headers.Authorization,undefined,
  'never send the existing database session to an untrusted candidate');
 assert.equal(calls[0].headers.Accept,'application/json');
});

test('a healthy HTTP response from a different workspace is never approved',async()=>{
 const mock=async ()=>new Response(JSON.stringify({
  ok:true,workspace:'someone_else',database:'connected'
 }),{status:200,headers:{'content-type':'application/json'}});
 const result=await inspectServerCandidate('https://other.example.org',mock as typeof fetch);
 assert.equal(result.status,'wrong_workspace');
 assert.equal(result.safeForCutover,false);
});

test('settings UI does not mutate the active source, IndexedDB, stored sessions or outbox',()=>{
 const ui=readFileSync(new URL('../src/components/settings/OfflineSqlSettings.tsx',import.meta.url),'utf8');
 const marker=ui.indexOf('const testCandidate=async()=>');
 const end=ui.indexOf('const checkServer =',marker);
 assert.ok(marker>0&&end>marker);
 const handler=ui.slice(marker,end);
 assert.match(handler,/inspectServerCandidate\(candidateUrl\)/);
 assert.doesNotMatch(handler,/localStorage\.(?:setItem|removeItem|clear)|deleteDatabase|clearSession|setActiveSource|updateSettings|forceSyncNow|window\.location/);
 const service=readFileSync(new URL('../src/services/serverLocationPreflight.ts',import.meta.url),'utf8');
 assert.doesNotMatch(service,/localStorage|IndexedDB|Authorization|POST|PATCH|PUT|DELETE/);
});
