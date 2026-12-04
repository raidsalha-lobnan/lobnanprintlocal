import test from 'node:test';
import assert from 'node:assert/strict';
import handler, {relayGoogleDriveCallback} from '../api/index.js';

const CALLBACK='/api/v1/drive/oauth/callback';
const STATE='lbr_'+'S'.repeat(42);
function mockResponse(){
  const headers=new Map<string,string>();
  return {
    statusCode:200,headers,body:null as unknown,ended:false,
    setHeader(key:string,value:string){headers.set(key.toLowerCase(),value);return this;},
    end(value?:unknown){this.body=value;this.ended=true;return this;},
    status(code:number){this.statusCode=code;return this;},
    json(value:unknown){this.body=value;this.ended=true;return this;}
  };
}

test('Google consent returns through Vercel to the verified backend without leaking token',async()=>{
  const req={method:'GET',url:CALLBACK+'?state='+STATE+'&code='+encodeURIComponent('4/approved-code')};
  const res=mockResponse();
  let called=0;
  await relayGoogleDriveCallback(req,res,{
    apiBase:'https://lobnan-api.shares.zrok.io',
    fetcher:async(url:string,options:any)=>{
      called++;
      const parsed=new URL(url);
      assert.equal(parsed.origin,'https://lobnan-api.shares.zrok.io');
      assert.equal(parsed.pathname,CALLBACK);
      assert.equal(parsed.searchParams.get('state'),STATE);
      assert.equal(parsed.searchParams.get('code'),'4/approved-code');
      assert.equal(options.headers.skip_zrok_interstitial,'1');
      assert.equal(options.redirect,'manual');
      return {status:303,headers:{get:(field:string)=>field==='location'
        ?'https://lobnanprintlocal.vercel.app/?driveConsent=ok&open=settings_backup':null}};
    }
  });
  assert.equal(called,1);
  assert.equal(res.statusCode,303);
  assert.equal(res.headers.get('location'),
    'https://lobnanprintlocal.vercel.app/?driveConsent=ok&open=settings_backup');
  assert.equal(res.headers.get('referrer-policy'),'no-referrer');
  assert.ok(!String(res.body||'').includes('approved-code'));
});

test('malformed state and unauthorized callback never contact the backend',async()=>{
  for(const query of ['?state=wrong&code=test','?state='+STATE,
    '?state='+STATE+'&code=ok&error=access_denied',
    '?state='+STATE+'&code=short%0Aline']){
    const res=mockResponse();let called=0;
    await relayGoogleDriveCallback({method:'GET',url:CALLBACK+query},res,{
      fetcher:async()=>{called++;throw Error('Do not call');}
    });
    assert.equal(res.statusCode,400);
    assert.equal(called,0);
  }
});

test('Google account consent refusal can report a safe failure',async()=>{
  const res=mockResponse();
  await relayGoogleDriveCallback({
    method:'GET',url:CALLBACK+'?error=access_denied&state='+STATE
  },res,{
    fetcher:async(url:string)=>{
      const parsed=new URL(url);
      assert.equal(parsed.searchParams.get('error'),'access_denied');
      assert.equal(parsed.searchParams.has('code'),false);
      return {status:303,headers:{get:()=> 'https://lobnanprintlocal.vercel.app/?driveConsent=failed'}};
    }
  });
  assert.equal(res.statusCode,303);
});

test('backend errors and unsafe redirects are never treated as success',async()=>{
  for(const answer of [
    {status:200,headers:{get:()=>null}},
    {status:303,headers:{get:()=> 'http://evil.invalid/'}}
  ]){
    const res=mockResponse();
    await relayGoogleDriveCallback({method:'GET',
      url:CALLBACK+'?state='+STATE+'&code=valid-code'},res,{
        fetcher:async()=>answer
      });
    assert.equal(res.statusCode,502);
    assert.equal(res.headers.has('location'),false);
  }
});

test('upstream is HTTPS only and legacy Vercel sync writes still fail closed',async()=>{
  const res=mockResponse();
  await relayGoogleDriveCallback({method:'GET',url:CALLBACK+'?state='+STATE+'&code=valid-code'},res,{
    apiBase:'http://localhost:4577',fetcher:async()=>{throw Error('unreachable');}
  });
  assert.equal(res.statusCode,400);

  const other=mockResponse();
  await handler({method:'POST',url:'/api/sync/push'},other);
  assert.equal(other.statusCode,503);
  assert.equal((other.body as {code:string}).code,'POSTGRES_SYNC_API_REQUIRED');
});
