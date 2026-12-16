'use strict';
const http=require('node:http');
const crypto=require('node:crypto');

// Only the approved HTTPS origin supplies the verification key. A service
// with the right workspace name or a copied health reply is not sufficient.
function createInvoiceReader(port=4577){
  let publicKey=null,validUntil=0,retryAfter=0;
  function observe(response){
    if(!response.ok)return;
    const encoded=response.headers.get('x-lobnan-invoice-key');
    if(!encoded)return;
    try{
      const key=crypto.createPublicKey({key:Buffer.from(encoded,'base64'),type:'spki',format:'der'});
      if(key.asymmetricKeyType!=='ed25519')return;
      publicKey=key;
      validUntil=Date.now()+120000;
    }catch{}
  }
  async function read(url,headers,limit){
    const key=publicKey;
    if(!key||Date.now()>validUntil||Date.now()<retryAfter||
       url.pathname!=='/api/v1/invoices/record'||!headers.has('authorization'))return null;
    const agent=new http.Agent({keepAlive:true,maxSockets:1});
    const nonce=crypto.randomBytes(32).toString('hex');
    function get(path,requestHeaders,ms,max){
      return new Promise((resolve,reject)=>{
        const req=http.get({host:'127.0.0.1',port,path,agent,headers:requestHeaders,
          signal:AbortSignal.timeout(ms)},res=>{
          const chunks=[];let bytes=0;
          res.on('error',reject);
          res.on('data',chunk=>{
            bytes+=chunk.length;
            if(bytes>max){res.destroy(Error('INVOICE_READ_SIZE'));return;}
            chunks.push(chunk);
          });
          res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
        });
        req.once('error',reject);
        req.once('socket',socket=>{
          if(!requestHeaders.authorization){
            socket.once('connect',()=>{proofPort=socket.localPort;});
          }
        });
      });
    }
    let proofPort;
    try{
      const proof=await get('/api/v1/invoices/local-proof',{'x-lobnan-challenge':nonce},350,256);
      if(!proofPort||proof.status!==200||!crypto.verify(null,
        Buffer.from('lobnan-invoice-v1:'+nonce+':'+proofPort+':'+port),key,proof.body))throw Error('PROOF');
      // A disconnected socket must never be replaced after authentication.
      agent.createConnection=(_opts,done)=>{queueMicrotask(()=>done(Error('LOCAL_CONNECTION_CHANGED')));};
      const result=await get(url.pathname+url.search,{authorization:headers.get('authorization'),
        accept:'application/json'},2500,limit);
      if(result.status>=300&&result.status<400)return null;
      return {status:result.status,statusText:'',body:new Uint8Array(result.body),
        headers:{'content-type':result.headers['content-type']||'application/json','cache-control':'no-store'}};
    }catch{
      retryAfter=Date.now()+60000;
      return null;
    }finally{agent.destroy();}
  }
  return {observe,read};
}
module.exports={createInvoiceReader};
