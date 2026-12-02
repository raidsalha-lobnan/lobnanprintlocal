import http from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {renderPrintSurfacePdf} from './print-surface-pdf.mjs';
import {MAX_PDF_SNAPSHOT_BYTES} from './pdf-snapshot-transport.mjs';

export const PDF_LOCAL_PORT=4578;
export const PDF_LOCAL_ORIGINS=Object.freeze(['https://lobnanprintlocal.vercel.app','https://lobnanprintlocal-secure.vercel.app']);
const validKey=key=>typeof key==='string'&&/^[a-f0-9]{64}$/.test(key);
/** Loopback only. No database, account credentials, files API or public tunnel. */
export function createLocalPdfBridge({key,render=renderPrintSurfacePdf,port=PDF_LOCAL_PORT}){
 if(!validKey(key))throw Error('LOCAL_PDF_PAIRING_KEY_INVALID');
 let busy=false;
 const matches=value=>validKey(value)&&timingSafeEqual(Buffer.from(value,'hex'),Buffer.from(key,'hex'));
 const server=http.createServer(async(req,res)=>{
  const origin=req.headers.origin;
  const cors=PDF_LOCAL_ORIGINS.includes(origin)&&req.headers.host==='127.0.0.1:'+port;
  const headers={'cache-control':'no-store, private','x-content-type-options':'nosniff','vary':'Origin'};
  if(cors)Object.assign(headers,{'access-control-allow-origin':origin,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Content-Type, X-Lobnan-Pdf-Key','access-control-allow-private-network':'true'});
  const reply=(status,data)=>{if(!res.destroyed){res.writeHead(status,{...headers,'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));}};
  if(!cors||req.socket.remoteAddress!=='127.0.0.1'){reply(403,{error:'LOCAL_PDF_ORIGIN_DENIED'});return;}
  if(!['/v1/check','/v1/render'].includes(req.url)){reply(404,{error:'NOT_FOUND'});return;}
  if(req.method==='OPTIONS'){res.writeHead(204,headers);res.end();return;}
  if(req.method!=='POST'||!matches(req.headers['x-lobnan-pdf-key'])){reply(403,{error:'LOCAL_PDF_PAIRING_REQUIRED'});return;}
  if(req.url==='/v1/check'){req.resume();reply(200,{ok:true,protocol:'lobnan-local-pdf-v1',engine:'Chromium 152'});return;}
  if(req.headers['content-type']!=='application/json'){reply(415,{error:'LOCAL_PDF_CONTENT_TYPE'});return;}
  if(busy){reply(429,{error:'LOCAL_PDF_BUSY'});return;}
  if(Number(req.headers['content-length']||0)>MAX_PDF_SNAPSHOT_BYTES){reply(413,{error:'LOCAL_PDF_TOO_LARGE'});return;}
  busy=true;
  const start=performance.now();
  try{
   let size=0;const chunks=[];
   for await(const chunk of req){
    size+=chunk.length;
    if(size>MAX_PDF_SNAPSHOT_BYTES){reply(413,{error:'LOCAL_PDF_TOO_LARGE'});req.destroy();return;}
    chunks.push(chunk);
   }
   if(res.destroyed)return;
   let snapshot;
   try{snapshot=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{reply(400,{error:'LOCAL_PDF_INVALID_JSON'});return;}
   const received=performance.now();
   const pdf=await render(snapshot);
   console.info('LOCAL_PDF_TIMING',JSON.stringify({receiveMs:Math.round(received-start),renderMs:Math.round(performance.now()-received),wireBytes:size,pdfBytes:pdf.length}));
   if(res.destroyed)return;
   res.writeHead(200,{...headers,'content-type':'application/pdf','content-length':pdf.length});
   res.end(pdf);
  }catch(error){console.warn('LOCAL_PDF_FAILED',String(error?.message||'').slice(0,100));reply(500,{error:'LOCAL_PDF_RENDER_FAILED'});}
  finally{busy=false;}
 });
 server.requestTimeout=30000;server.headersTimeout=5000;server.keepAliveTimeout=1000;
 return server;
}
