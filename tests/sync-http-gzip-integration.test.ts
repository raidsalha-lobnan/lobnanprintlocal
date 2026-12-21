import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer, type Server} from 'node:http';
import {once} from 'node:events';
import {randomUUID, randomBytes} from 'node:crypto';
import {LocalHttpSyncTransport} from '../src/sync-next/httpTransport';
import {decodeGzipSyncPushBody} from '../local-server/sync-gzip-push.mjs';
import type {SyncCommand} from '../src/sync-next/types';

function fixture(note:string):SyncCommand{
  const id='invoice-'+randomUUID();
  return {
    id:randomUUID(),workspaceId:'lobnan_main',createdAt:Date.now(),
    attempts:0,retryAt:0,status:'pending',
    changes:[{entity:'invoices',id,expectedVersion:0,value:{
      id,invoiceNumber:'TEMP-'+id,totalAmount:1500,
      notes:note
    }}]
  };
}
const wireCommand=(cmd:SyncCommand)=>({id:cmd.id,workspaceId:cmd.workspaceId,changes:cmd.changes});
type Sample={encoding:string;wireBytes:number;jsonBytes:number;id:string;original:unknown};
type Stats={requests:Sample[];attemptEncodings:string[];healthRequests:number;posts:number;receipts:Map<string,unknown>};
async function mockSyncServer(gzipPushV1:boolean,dropFirstAck=false,rejectFirstGzip=false):Promise<{
  url:string;stats:Stats;close:()=>Promise<void>;
}>{
  const stats:Stats={requests:[],attemptEncodings:[],healthRequests:0,posts:0,receipts:new Map()};
  const server:Server=createServer((req,res)=>{
    void (async()=>{
      const route=new URL(req.url||'/', 'http://127.0.0.1').pathname;
      const reply=(status:number,data:unknown)=>{
        res.writeHead(status,{'content-type':'application/json'});
        res.end(JSON.stringify(data));
      };
      if(req.method==='GET'&&route==='/api/v1/health'){
        stats.healthRequests++;
        reply(200,{ok:true,features:gzipPushV1?{gzipPushV1:true}:{}});
        return;
      }
      if(req.method!=='POST'||route!=='/api/v1/push'){
        reply(404,{code:'NOT_FOUND'});
        return;
      }
      const chunks:Buffer[]=[];
      for await(const chunk of req)chunks.push(Buffer.from(chunk));
      const wire=Buffer.concat(chunks);
      const encoding=String(req.headers['content-encoding']||'identity');
      stats.attemptEncodings.push(encoding);
      if(encoding==='gzip'&&(!gzipPushV1 || (rejectFirstGzip&&stats.attemptEncodings.length===1))){
        reply(415,{code:'SYNC_GZIP_UNSUPPORTED'});
        return;
      }
      const cmd=encoding==='gzip'
        ?decodeGzipSyncPushBody(wire,6_000_000,'POST','/api/v1/push')
        :JSON.parse(wire.toString('utf8'));
      const original=Buffer.from(JSON.stringify(cmd));
      stats.requests.push({encoding,wireBytes:wire.length,
        jsonBytes:original.length,id:String(cmd.id),original:cmd});
      if(!stats.receipts.has(cmd.id)){
        stats.posts++;
        stats.receipts.set(cmd.id,{commandId:cmd.id,changes:[]});
      }
      if(dropFirstAck&&stats.requests.length===1){
        // The server applied the command, but the ACK was lost.
        res.destroy();
        return;
      }
      reply(200,stats.receipts.get(cmd.id));
    })().catch(error=>{
      if(!res.headersSent)res.writeHead(500,{'content-type':'application/json'});
      res.end(JSON.stringify({code:String(error)}));
    });
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address();
  if(!address||typeof address==='string')throw Error('NO_TEST_SERVER_PORT');
  return {url:'http://127.0.0.1:'+address.port,stats,
    close:async()=>{server.closeAllConnections();await new Promise<void>(
      (resolve,reject)=>server.close(e=>e?reject(e):resolve())
    );}
  };
}
function transport(url:string){
  return new LocalHttpSyncTransport(url,'','lobnan_main');
}

test('real loopback HTTP: old server accepts original uncompressed immutable command',async()=>{
  const server=await mockSyncServer(false);
  try{
    const cmd=fixture('Print order '.repeat(7000));
    const receipt=await transport(server.url).push(cmd);
    assert.equal(receipt.commandId,cmd.id);
    assert.equal(server.stats.posts,1);
    assert.equal(server.stats.requests.length,1);
    const sent=server.stats.requests[0];
    assert.equal(sent.encoding,'identity');
    assert.equal(sent.wireBytes,Buffer.byteLength(JSON.stringify(wireCommand(cmd))));
    assert.deepEqual(sent.original,wireCommand(cmd));
  }finally{await server.close();}
});

test('real loopback HTTP: gzip-capable server receives exact original command with fewer bytes',async()=>{
  if(typeof CompressionStream!=='function')throw Error('COMPRESSION_STREAM_REQUIRED');
  const server=await mockSyncServer(true);
  try{
    const cmd=fixture('Print order '.repeat(7000));
    const receipt=await transport(server.url).push(cmd);
    assert.equal(receipt.commandId,cmd.id);
    assert.equal(server.stats.posts,1);
    const sent=server.stats.requests[0];
    assert.equal(sent.encoding,'gzip');
    assert.deepEqual(sent.original,wireCommand(cmd));
    assert.ok(sent.wireBytes<sent.jsonBytes);
    console.log('SYNC_HTTP_COMPRESSION real_http_json_bytes='+sent.jsonBytes+
      ' real_http_wire_bytes='+sent.wireBytes+
      ' saving_percent='+(100*(1-sent.wireBytes/sent.jsonBytes)).toFixed(2));
  }finally{await server.close();}
});

test('real loopback HTTP: an ordinary small command remains uncompressed without capability probe',async()=>{
  const server=await mockSyncServer(true);
  try{
    const cmd=fixture('short');
    await transport(server.url).push(cmd);
    assert.equal(server.stats.requests[0].encoding,'identity');
    assert.equal(server.stats.requests[0].wireBytes,Buffer.byteLength(JSON.stringify(wireCommand(cmd))));
    assert.equal(server.stats.healthRequests,0);
  }finally{await server.close();}
});

test('real loopback HTTP: a lost receipt can be retried with same immutable command ID',async()=>{
  const server=await mockSyncServer(true,true);
  try{
    const cmd=fixture('Print order '.repeat(7000));
    const client=transport(server.url);
    await assert.rejects(client.push(cmd));
    const receipt=await client.push(cmd);
    assert.equal(receipt.commandId,cmd.id);
    assert.equal(server.stats.requests.length,2);
    assert.equal(server.stats.requests[0].id,server.stats.requests[1].id);
    assert.deepEqual(server.stats.requests[0].original,server.stats.requests[1].original);
    assert.equal(server.stats.posts,1);
  }finally{await server.close();}
});

test('real loopback HTTP: base64-like image data is measured without assuming 94% savings',async()=>{
  const server=await mockSyncServer(true);
  try{
    const cmd=fixture(randomBytes(120000).toString('base64'));
    await transport(server.url).push(cmd);
    const sent=server.stats.requests[0];
    assert.equal(sent.encoding,'gzip');
    assert.deepEqual(sent.original,wireCommand(cmd));
    console.log('SYNC_HTTP_IMAGE_FIXTURE json_bytes='+sent.jsonBytes+
      ' wire_bytes='+sent.wireBytes+
      ' saving_percent='+(100*(1-sent.wireBytes/sent.jsonBytes)).toFixed(2));
  }finally{await server.close();}
});

test('real loopback HTTP: a rolling deployment can reject gzip, then accept SAME raw command',async()=>{
  const server=await mockSyncServer(true,false,true);
  try{
    const cmd=fixture('Print order '.repeat(7000));
    const receipt=await transport(server.url).push(cmd);
    assert.equal(receipt.commandId,cmd.id);
    assert.equal(server.stats.posts,1);
    assert.deepEqual(server.stats.attemptEncodings,['gzip','identity']);
    assert.equal(server.stats.requests.length,1);
    assert.deepEqual(server.stats.requests[0].original,wireCommand(cmd));
  }finally{await server.close();}
});
