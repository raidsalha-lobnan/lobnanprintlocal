import {gunzipSync} from 'node:zlib';
import {InputError} from './sync-domain.mjs';

/**
 * Optional HTTP wire compression ONLY for the normal /push endpoint.
 * The exact original JSON command reaches the existing authorization,
 * version checks, receipt and atomic PostgreSQL posting code unchanged.
 * Neither chunk storage nor the offline outbox uses this representation.
 */
export function decodeGzipSyncPushBody(wire,maxBytes,method,pathname){
  if(method!=='POST'||pathname!=='/api/v1/push')
    throw new InputError('SYNC_GZIP_ROUTE_NOT_SUPPORTED',415);
  if(!Buffer.isBuffer(wire)||wire.length===0||wire.length>maxBytes)
    throw new InputError('PAYLOAD_TOO_LARGE',413);
  let plain;
  try{
    // Cap the *inflated* body as well as the compressed wire body.
    // This guards against gzip bombs even if a proxy forwards a tiny request.
    plain=gunzipSync(wire,{maxOutputLength:maxBytes});
  }catch(error){
    if(error?.code==='ERR_BUFFER_TOO_LARGE')
      throw new InputError('PAYLOAD_TOO_LARGE',413);
    throw new InputError('SYNC_GZIP_INVALID',400);
  }
  if(plain.length>maxBytes)throw new InputError('PAYLOAD_TOO_LARGE',413);
  try{return JSON.parse(plain.toString('utf8'));}
  catch{throw new InputError('INVALID_JSON',400);}
}
