import {gzip as gzipCb} from 'node:zlib';
import {promisify} from 'node:util';

const gzip=promisify(gzipCb);
const MIN_BYTES=16*1024;
const MAX_BYTES=24*1024*1024;

export function requestAcceptsGzip(header){
 if(typeof header!=='string')return false;
 return header.split(',').some(part=>{
  const [coding,...parameters]=part.trim().split(';');
  if(coding.trim().toLowerCase()!=='gzip')return false;
  const q=parameters.map(x=>x.trim()).find(x=>/^q\s*=/.test(x));
  if(!q)return true;
  const n=Number(q.split('=')[1]);
  return Number.isFinite(n)&&n>0&&n<=1;
 });
}

/**
 * Optional HTTP transport optimization for read-only sync events/bootstrap.
 *
 * Only COMPRESS bytes after the existing authenticated, permission-filtered
 * JSON projection. The caller still serializes EXACTLY the original payload;
 * no invoice item, image, journal, cursor, version or command ID is removed.
 * Old clients, tunnels and browsers without gzip support receive plain JSON.
 *
 * In particular, this is NOT an event delta algorithm or an alteration to
 * the PostgreSQL event log. A rejected/nonprofitable gzip falls back to the
 * exact original body. The feature remains off unless explicitly enabled.
 */
export async function encodeSyncTransportJson(value,{
 enabled=false,acceptEncoding='',minBytes=MIN_BYTES,
 maxBytes=MAX_BYTES
}={}){
 const body=Buffer.from(JSON.stringify(value),'utf8');
 const fallback={body,encoding:null,originalBytes:body.length,wireBytes:body.length};
 if(enabled!==true||!requestAcceptsGzip(acceptEncoding)||
    body.length<minBytes||body.length>maxBytes)return fallback;
 try{
  // Async zlib does not block the SQL/Telegram event loop while compressing.
  const compressed=await gzip(body,{level:4});
  if(compressed.length>=body.length*0.92)return fallback;
  return {body:compressed,encoding:'gzip',originalBytes:body.length,
    wireBytes:compressed.length};
 }catch{
  return fallback; // never break sync due to a failed optional codec
 }
}

export async function sendSyncTransportJson(res,status,data,origin,req,{enabled=false}={}){
 const encoded=await encodeSyncTransportJson(data,{
  enabled,acceptEncoding:req?.headers?.['accept-encoding']||''
 });
 const headers={
  'content-type':'application/json; charset=utf-8',
  'cache-control':'no-store',
  'access-control-allow-origin':origin||'',
  // CORS clients must see the encoding to compare decoded JSON bytes
  // with the declared HTTP body bytes. No customer content is exposed.
  'access-control-expose-headers':origin?'Content-Encoding, Content-Length':'',
  'vary':'Origin, Accept-Encoding',
  'access-control-allow-headers':'Authorization, Content-Type, skip_zrok_interstitial',
  'access-control-allow-methods':'GET, POST, DELETE, OPTIONS',
  'content-length':encoded.wireBytes
 };
 if(encoded.encoding)headers['content-encoding']=encoded.encoding;
 res.writeHead(status,headers);
 res.end(encoded.body);
 return {originalBytes:encoded.originalBytes,wireBytes:encoded.wireBytes,
  encoded:encoded.encoding==='gzip'};
}
