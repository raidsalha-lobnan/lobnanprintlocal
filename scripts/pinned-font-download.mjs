import {createHash} from 'node:crypto';

export const gitHash = bytes => createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');

/** All sources are public, commit/blob-pinned mirrors of the same OFL asset.
 * A build must never accept altered bytes, even when a source is unavailable. */
export async function downloadPinnedFont(name,expected,url,{fetcher=fetch,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
  const source=new URL(url);
  const match=source.hostname==='raw.githubusercontent.com'&&source.protocol==='https:'&&
    source.pathname.match(/^\/([\w.-]+)\/([\w.-]+)\/([a-f0-9]{40})\/(.+)$/);
  if(!match||!/^[a-f0-9]{40}$/.test(expected))throw Error('Unpinned invoice font source: '+name);
  const [,owner,repo,commit,path]=match;
  const sources=[
    {url,format:'bytes'},
    {url:'https://api.github.com/repos/'+owner+'/'+repo+'/git/blobs/'+expected,format:'blob'},
    {url:'https://cdn.jsdelivr.net/gh/'+owner+'/'+repo+'@'+commit+'/'+path,format:'bytes'},
    {url,format:'bytes',delay:1500},
  ];
  const failures=[];
  for(const item of sources){
    if(item.delay)await sleep(item.delay);
    let bytes;
    try{
      const response=await fetcher(item.url,{signal:AbortSignal.timeout(30000),headers:{'Accept':item.format==='blob'?'application/vnd.github+json':'*/*'}});
      if(!response.ok){failures.push(sourceLabel(item.url)+': '+response.status);continue;}
      if(item.format==='blob'){
        const blob=await response.json();
        if(blob.sha!==expected||blob.encoding!=='base64'||typeof blob.content!=='string')throw Error('Invalid pinned Git blob response');
        bytes=Buffer.from(blob.content,'base64');
      }else bytes=Buffer.from(await response.arrayBuffer());
    }catch(error){failures.push(sourceLabel(item.url)+': '+String(error?.name||'download error'));continue;}
    // Keep the original exact-byte verification for every transport.
    if(gitHash(bytes)!==expected)throw Error('Invoice font asset hash mismatch: '+name);
    return bytes;
  }
  throw Error('Cannot prepare invoice font: '+name+' ('+failures.join('; ')+')');
}
function sourceLabel(url){return new URL(url).hostname;}
