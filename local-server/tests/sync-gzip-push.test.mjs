import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {decodeGzipSyncPushBody} from '../sync-gzip-push.mjs';

const command=()=>({
  id:crypto.randomUUID(),workspaceId:'lobnan_main',atomicInvoiceId:'inv-pos-demo',
  changes:[
    {entity:'invoices',id:'inv-pos-demo',expectedVersion:0,value:{
      id:'inv-pos-demo',total:1500,notes:'Sample '.repeat(10000)}},
    {entity:'journalEntries',id:'journal-demo',expectedVersion:0,value:{
      id:'journal-demo',lines:[{debit:1500,credit:0},{debit:0,credit:1500}]}}
  ]
});

test('gzip push round-trip restores the EXACT immutable command and SHA-256',()=>{
  const source=Buffer.from(JSON.stringify(command()));
  const compressed=gzipSync(source);
  assert.ok(compressed.length<source.length);
  const restored=decodeGzipSyncPushBody(compressed,6_000_000,'POST','/api/v1/push');
  const reencoded=Buffer.from(JSON.stringify(restored));
  assert.deepEqual(reencoded,source);
  assert.equal(crypto.createHash('sha256').update(source).digest('hex'),
    crypto.createHash('sha256').update(reencoded).digest('hex'));
  console.log('SYNC_GZIP_FIXTURE_BYTES original='+source.length+
    ' compressed='+compressed.length+' saving='+
    (100*(1-compressed.length/source.length)).toFixed(2)+'%');
});

test('gzip is not accepted on unrelated endpoints',()=>{
  const wire=gzipSync(JSON.stringify(command()));
  assert.throws(()=>decodeGzipSyncPushBody(wire,6_000_000,'POST','/api/v1/push/chunks'),
    /SYNC_GZIP_ROUTE_NOT_SUPPORTED/);
  assert.throws(()=>decodeGzipSyncPushBody(wire,6_000_000,'GET','/api/v1/push'),
    /SYNC_GZIP_ROUTE_NOT_SUPPORTED/);
});

test('corrupt streams and non-JSON decompression do not reach financial posting',()=>{
  assert.throws(()=>decodeGzipSyncPushBody(Buffer.from('garbage'),6000000,'POST','/api/v1/push'),
    /SYNC_GZIP_INVALID/);
  assert.throws(()=>decodeGzipSyncPushBody(gzipSync('not json'),6000000,'POST','/api/v1/push'),
    /INVALID_JSON/);
});

test('compressed input and inflated output enforce independent size limits',()=>{
  const commandBytes=Buffer.from(JSON.stringify(command()));
  const compressed=gzipSync(commandBytes);
  assert.throws(()=>decodeGzipSyncPushBody(compressed,compressed.length-1,'POST','/api/v1/push'),
    /PAYLOAD_TOO_LARGE/);
  assert.throws(()=>decodeGzipSyncPushBody(compressed,commandBytes.length-1,'POST','/api/v1/push'),
    /PAYLOAD_TOO_LARGE/);
});

test('transport negotiation and chunked fallback remain in source',async()=>{
  const {readFileSync}=await import('node:fs');
  const server=readFileSync(new URL('../server.mjs',import.meta.url),'utf8');
  const client=readFileSync(new URL('../../src/sync-next/httpTransport.ts',import.meta.url),'utf8');
  assert.match(server,/gzipPushV1:GZIP_PUSH_ENABLED/);
  assert.match(server,/SYNC_GZIP_PUSH_ENABLED/);
  assert.match(server,/SYNC_GZIP_NOT_ENABLED/);
  assert.match(server,/decodeGzipSyncPushBody\(wire,maxBytes/);
  assert.match(server,/Content-Encoding, skip_zrok_interstitial/);
  assert.match(client,/supportsGzipPush\(\)/);
  assert.match(client,/CompressionStream\('gzip'\)/);
  assert.match(client,/this\.pushChunked\(cmd\.id,supported===2/);
  assert.match(client,/Content-Encoding':'gzip'/);
});
