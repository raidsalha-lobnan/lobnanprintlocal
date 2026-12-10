import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeScannerOrigin,scannerOriginCandidates,scannerHostPage,
  scannerPairLink,verifyScannerHost,findVerifiedScannerHost,scannerHostAuthorizedByServer,scannerAutoCandidates
} from '../src/utils/scannerHostConfig';

const goodHtml='<!doctype html><html><body><div id="remote-barcode-root"></div><script type="module" src="/assets/barcodeRemote-Ab12c.js"></script></body></html>';
type FetchCall={url:string,init:RequestInit};
function mockFetch(body=goodHtml,status=200,contentType='text/html'){
  const calls:FetchCall[]=[];
  const fetcher=(async(url:string|URL|Request,init:RequestInit={})=>{
    calls.push({url:String(url),init});
    const response=new Response(body,{status,headers:{'Content-Type':contentType}});
    Object.defineProperty(response,'url',{value:String(url)});
    return response;
  }) as typeof fetch;
  return {fetcher,calls};
}

test('accepts any correctly formatted HTTPS deployment, not one fixed brand domain',()=>{
  assert.equal(normalizeScannerOrigin('https://new-app.example.net/'),'https://new-app.example.net');
  assert.equal(normalizeScannerOrigin('https://site.test:443'),'https://site.test');
  assert.equal(normalizeScannerOrigin('https://secure.example.net:8443/'),'https://secure.example.net:8443');
  for(const invalid of ['','http://example.net','http://localhost:3000','https://example.net/pos',
    'https://example.net/?pair=secret','https://example.net/#secret',
    'https://u:p@example.net','ftp://example.net','not a url','https://0.0.0.0']){
    assert.equal(normalizeScannerOrigin(invalid),null,invalid);
  }
});
test('discovers per-device, current browser, build-time and server-allowed origins',()=>{
  assert.deepEqual(scannerOriginCandidates({
    saved:'https://saved.example.com',
    current:'https://current.example.com',
    configured:'https://current.example.com/',
    serverOrigins:['https://from-api.example.com','http://unsafe.example.com']
  }),['https://saved.example.com','https://current.example.com','https://from-api.example.com']);
});
test('the probe refuses SPA fallback, missing page, wrong content type and redirect',async()=>{
  const good=mockFetch(),checked=await verifyScannerHost('https://cashier.example.com',good.fetcher);
  assert.deepEqual(checked,{valid:true,origin:'https://cashier.example.com',reason:'SCANNER_HOST_VERIFIED'});
  assert.equal(good.calls.length,1);
  assert.equal(good.calls[0].url,'https://cashier.example.com/barcode-remote.html?scanner-check=1');
  assert.equal(good.calls[0].init.credentials,'omit');
  assert.equal(good.calls[0].init.cache,'no-store');
  assert.ok(!good.calls[0].url.includes('pair='));
  assert.ok(!('Authorization' in (good.calls[0].init.headers||{})));
  const fallback=mockFetch('<!doctype html><div id="root"></div>');
  assert.equal((await verifyScannerHost('https://cashier.example.com',fallback.fetcher)).reason,
    'SCANNER_HOST_ACCOUNTING_APP');
  const wrong=mockFetch(goodHtml,200,'application/json');
  assert.equal((await verifyScannerHost('https://cashier.example.com',wrong.fetcher)).reason,
    'SCANNER_HOST_NOT_HTML');
  const missing=mockFetch('not found',404);
  assert.equal((await verifyScannerHost('https://cashier.example.com',missing.fetcher)).reason,
    'SCANNER_HOST_HTTP_404');
  const redirect=(async()=> {
    const resp=new Response(goodHtml,{status:200,headers:{'Content-Type':'text/html'}});
    Object.defineProperty(resp,'url',{value:'https://other.example.com/barcode-remote.html'});
    return resp;
  }) as typeof fetch;
  assert.equal((await verifyScannerHost('https://cashier.example.com',redirect)).reason,
    'SCANNER_HOST_REDIRECTED');
});
test('accepts production Vite scanner with a hashed main entry, not just barcodeRemote',async()=>{
  const built='<!doctype html><html><head>'+
    '<script type="module" crossorigin src="/assets/modulepreload-polyfill-B5Qt9EMX.js"></script>'+
    '<script type="module" crossorigin src="/assets/barcodeCameraLifecycle-KSi3TuNS.js"></script>'+
    '<script type="module" crossorigin src="/assets/main-Cmm8OM9l.js"></script>'+
    '</head><body><div id="remote-barcode-root"></div></body></html>';
  assert.deepEqual(
    await verifyScannerHost('https://new-scanner.example.com',mockFetch(built).fetcher),
    {valid:true,origin:'https://new-scanner.example.com',reason:'SCANNER_HOST_VERIFIED'}
  );
  const login= built.replace('id="remote-barcode-root"','id="root"');
  assert.equal(
    (await verifyScannerHost('https://new-scanner.example.com',mockFetch(login).fetcher)).reason,
    'SCANNER_HOST_ACCOUNTING_APP'
  );
  const mixed=built.replace('</body>','<div id="root"></div></body>');
  assert.equal(
    (await verifyScannerHost('https://new-scanner.example.com',mockFetch(mixed).fetcher)).reason,
    'SCANNER_HOST_ACCOUNTING_APP'
  );
  const withoutScript=built.replaceAll('type="module"','type="text/plain"');
  assert.equal(
    (await verifyScannerHost('https://new-scanner.example.com',mockFetch(withoutScript).fetcher)).reason,
    'SCANNER_HOST_ACCOUNTING_APP'
  );
});

test('scanner-aware SPA fallback boots the phone scanner instead of showing accounting login',async()=>{
  const bundledShell='<!doctype html><html><head>'+
   '<meta name="lobnan-scanner-fallback" content="entry-v1" />'+
   '<script type="module" crossorigin src="/assets/index-Ab12c.js"></script>'+
   '</head><body><div id="root"></div></body></html>';
  assert.deepEqual(
    await verifyScannerHost('https://cashier.example.com',mockFetch(bundledShell).fetcher),
    {valid:true,origin:'https://cashier.example.com',reason:'SCANNER_HOST_FALLBACK_VERIFIED'}
  );
  assert.equal(
    (await verifyScannerHost('https://cashier.example.com',
      mockFetch(bundledShell.replace('name="lobnan-scanner-fallback"','name="obsolete-login"')).fetcher)).reason,
    'SCANNER_HOST_ACCOUNTING_APP'
  );
  assert.equal(
    (await verifyScannerHost('https://cashier.example.com',
      mockFetch(bundledShell.replace('/assets/index-Ab12c.js','/login.js')).fetcher)).reason,
    'SCANNER_HOST_ACCOUNTING_APP'
  );
  assert.equal(
    (await verifyScannerHost('https://cashier.example.com',
      mockFetch('<meta name="lobnan-scanner-fallback" content="entry-v1"><div id="root"></div>').fetcher)).reason,
    'SCANNER_HOST_ACCOUNTING_APP'
  );
});
test('selects first actually verified host and requires verified HTTP response',async()=>{
  const bad=mockFetch('<div id="root"></div>');
  const result=await findVerifiedScannerHost(['https://one.example','https://two.example'],(
    async(url:RequestInfo|URL,init?:RequestInit)=>{
      if(String(url).includes('one.example'))return bad.fetcher(url,init);
      return mockFetch().fetcher(url,init);
    }) as typeof fetch);
  assert.equal(result.origin,'https://two.example');
  assert.equal(result.valid,true);
});
test('only an HTTPS backend origin and strong temporary pair can enter QR fragment',()=>{
  const secret='A'.repeat(44);
  const url=scannerPairLink('https://future-site.example',secret,'https://backend.example');
  const parsed=new URL(url);
  assert.equal(parsed.origin,'https://future-site.example');
  assert.equal(parsed.pathname,'/barcode-remote.html');
  assert.equal(parsed.search,'');
  assert.equal(new URLSearchParams(parsed.hash.slice(1)).get('pair'),secret);
  assert.equal(new URLSearchParams(parsed.hash.slice(1)).get('api'),'https://backend.example');
  assert.equal(scannerHostPage('https://future-site.example'),parsed.origin+parsed.pathname);
  assert.throws(()=>scannerPairLink('https://example.org','short','https://backend.example'),/SCANNER_PAIR_INVALID/);
  assert.throws(()=>scannerPairLink('https://example.org',secret,'http://backend.example'),/SCANNER_API_HTTPS_REQUIRED/);
});

test('server origin authorization blocks an unapproved host even if HTML is valid',()=>{
  assert.equal(scannerHostAuthorizedByServer('https://new.example.com',undefined),true);
  assert.equal(scannerHostAuthorizedByServer('https://new.example.com',[]),false);
  assert.equal(scannerHostAuthorizedByServer('https://new.example.com',[
    'https://new.example.com','https://other.example.com'
  ]),true);
  assert.equal(scannerHostAuthorizedByServer('https://not-allowed.example.com',[
    'https://new.example.com'
  ]),false);
  assert.equal(scannerHostAuthorizedByServer('http://new.example.com',[
    'https://new.example.com'
  ]),false);
});


test('desktop discovers the published origin from approved API domains without requiring manual entry',()=>{
  const approved=['https://published.example.com','https://preview.example.com'];
  assert.deepEqual(scannerAutoCandidates({
    saved:'',current:'',configured:'',serverOrigins:approved
  }),approved);
  assert.deepEqual(scannerAutoCandidates({
    saved:'',current:'',configured:'https://old-build.example.com',
    serverPreferred:'https://preview.example.com',
    serverOrigins:approved
  }),['https://preview.example.com','https://published.example.com']);
  assert.deepEqual(scannerAutoCandidates({
    saved:'https://published.example.com',
    current:'',
    configured:'https://preview.example.com',
    serverPreferred:'https://preview.example.com',
    serverOrigins:approved
  }),['https://published.example.com','https://preview.example.com']);
});

test('API-provided allowlist cannot redirect Windows to a deployment not approved by the server',()=>{
  assert.deepEqual(scannerAutoCandidates({
    current:'',saved:'https://unapproved.example.org',
    configured:'https://configured.example.org',
    serverPreferred:'https://unapproved.example.org',
    serverOrigins:['https://approved.example.net']
  }),['https://approved.example.net']);
  assert.deepEqual(scannerAutoCandidates({
    current:'',saved:'',
    configured:'https://build-default.example.org'
  }),['https://build-default.example.org']);
});
