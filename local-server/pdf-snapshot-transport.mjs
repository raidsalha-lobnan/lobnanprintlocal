import {unpackPdfSnapshot} from './pdf-snapshot-dictionary.mjs';
import {gunzip} from 'node:zlib';
import {promisify} from 'node:util';
const unzip=promisify(gunzip);
export const MAX_PDF_SNAPSHOT_BYTES=64_000_000;
/** Lossless wire encoding only. The original inert DOM and images are unchanged. */
export async function decodePdfSnapshot(value){
 if(value?.encoding===undefined)return value;
 if(value.encoding==='image-dictionary-v1')return unpackPdfSnapshot(value);
 if(value.encoding!=='gzip-base64-v1'||typeof value.data!=='string'||value.data.length>MAX_PDF_SNAPSHOT_BYTES||!/^[A-Za-z0-9+/]+={0,2}$/.test(value.data))throw Error('PDF_SNAPSHOT_ENCODING_INVALID');
 let bytes;
 try{bytes=await unzip(Buffer.from(value.data,'base64'),{maxOutputLength:MAX_PDF_SNAPSHOT_BYTES});}
 catch(error){if(error?.code==='ERR_BUFFER_TOO_LARGE')throw Error('PDF_SNAPSHOT_TOO_LARGE');throw Error('PDF_SNAPSHOT_ENCODING_INVALID');}
 let decoded;
 try{decoded=JSON.parse(bytes.toString('utf8'));}catch{throw Error('PDF_SNAPSHOT_ENCODING_INVALID');}
 if(!decoded||typeof decoded!=='object'||Array.isArray(decoded)||(decoded.encoding!==undefined&&decoded.encoding!=='image-dictionary-v1'))throw Error('PDF_SNAPSHOT_ENCODING_INVALID');
 return unpackPdfSnapshot(decoded);
}
