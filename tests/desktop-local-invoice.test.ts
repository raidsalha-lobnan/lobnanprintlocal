import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {generateKeyPairSync,sign} from 'node:crypto';
import type {AddressInfo} from 'node:net';

const {createInvoiceReader}=createRequire(import.meta.url)('../electron/local-invoice-read.cjs');
for(const mode of ['match','wrong-key','wrong-port','closed','legacy']){
 test('local invoice channel: '+mode,async()=>{
   const pair=generateKeyPairSync('ed25519');
   const seen:string[]=[];
   let port=0;
   const srv=createServer((req,res)=>{
     if(req.headers.authorization)seen.push(req.url!);
     if(req.url==='/api/v1/invoices/local-proof'){
       const peer=req.socket.remotePort!+(mode==='wrong-port'?1:0);
       if(mode==='closed')res.setHeader('Connection','close');
       res.end(sign(null,Buffer.from('lobnan-invoice-v1:'+req.headers['x-lobnan-challenge']+':'+peer+':'+port),pair.privateKey));
     }else res.end('{}');
   });
   await new Promise<void>(resolve=>srv.listen(0,'127.0.0.1',resolve));
   try{
     port=(srv.address() as AddressInfo).port;
     const reader=createInvoiceReader(port);
     const key=mode==='wrong-key'?generateKeyPairSync('ed25519').publicKey:pair.publicKey;
     if(mode!=='legacy')reader.observe(new Response('{}',{headers:{'x-lobnan-invoice-key':key.export({type:'spki',format:'der'}).toString('base64')}}));
     const headers=new Headers({authorization:'Bearer test'});
     const url=new URL('https://example.invalid/api/v1/invoices/record?id=example');
     assert.equal(await reader.read(new URL('/api/v1/push',url),headers,100),null);
     const reply=await reader.read(url,headers,100);
     assert.equal(reply?.status??null,mode==='match'?200:null);
     assert.deepEqual(seen,mode==='match'?[url.pathname+url.search]:[]);
   }finally{srv.closeAllConnections();srv.close();}
 });
}
