import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gitHash,downloadPinnedFont} from '../scripts/pinned-font-download.mjs';

const bytes=Buffer.from('pinned mock font bytes'),sha=gitHash(bytes);
const url='https://raw.githubusercontent.com/google/fonts/5026800714d07231937d92eb4cceabf06e05d74e/ofl/example/font.ttf';
const delay=async()=>{};
test('raw rate limit uses a verified content-addressed GitHub blob',async()=>{
 const requested:string[]=[];
 const result=await downloadPinnedFont('font.ttf',sha,url,{sleep:delay,fetcher:async(input:string)=>{
  requested.push(input);
  if(requested.length===1)return new Response('',{status:429});
  return Response.json({sha,encoding:'base64',content:bytes.toString('base64')});
 }});
 assert.deepEqual(result,bytes);
 assert.equal(requested[1],'https://api.github.com/repos/google/fonts/git/blobs/'+sha);
});
test('both primary sources unavailable uses the identical commit-pinned CDN file',async()=>{
 const requested:string[]=[];
 const result=await downloadPinnedFont('font.ttf',sha,url,{sleep:delay,fetcher:async(input:string)=>{
  requested.push(input);
  return requested.length<3?new Response('',{status:429}):new Response(bytes);
 }});
 assert.deepEqual(result,bytes);
 assert.equal(requested[2],'https://cdn.jsdelivr.net/gh/google/fonts@5026800714d07231937d92eb4cceabf06e05d74e/ofl/example/font.ttf');
});
test('never accepts a different font or an unpinned source',async()=>{
 let count=0;
 await assert.rejects(downloadPinnedFont('font.ttf',sha,url,{sleep:delay,fetcher:async()=>{count++;return new Response('wrong')}}),/asset hash mismatch/);
 assert.equal(count,1);
 await assert.rejects(downloadPinnedFont('font.ttf',sha,url.replace('5026800714d07231937d92eb4cceabf06e05d74e','main'),{fetcher:async()=>{throw Error('must not call')}}),/Unpinned/);
});
test('all unavailable sources give a bounded failure, never an unverified build',async()=>{
 let count=0;
 await assert.rejects(downloadPinnedFont('font.ttf',sha,url,{sleep:delay,fetcher:async()=>{count++;return new Response('',{status:429})}}),/Cannot prepare invoice font/);
 assert.equal(count,4);
});
