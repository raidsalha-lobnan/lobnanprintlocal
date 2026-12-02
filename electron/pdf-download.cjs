'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {assertPdf}=require('../local-server/pdf-render-policy.cjs');
function safeName(value){
 let name=String(value||'document').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g,'-').trim().replace(/\.pdf$/i,'').slice(0,185).replace(/[. ]+$/,'');
 if(!name||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))name='document-'+name;
 return name;
}
async function savePdfToDownloads(directory,filename,bytes){
 assertPdf(bytes);
 const stem=safeName(filename);
 for(let n=0;n<10000;n++){
  const target=path.join(directory,stem+(n?' ('+n+')':'')+'.pdf');
  let handle;
  try{handle=await fs.open(target,'wx');}
  catch(e){if(e.code==='EEXIST')continue;throw e;}
  try{await handle.writeFile(bytes);await handle.close();return target;}
  catch(e){await handle.close().catch(()=>{});await fs.unlink(target).catch(()=>{});throw e;}
 }
 throw Error('PDF_FILENAME_COLLISION_LIMIT');
}
module.exports={savePdfToDownloads,safeName};
