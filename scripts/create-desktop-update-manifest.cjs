'use strict';
// Create one tiny checksummed update index ONLY from the verified NSIS installer.
// Published as a GitHub Release asset; no credentials or financial data inside.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {createOfficialManifest}=require('../electron/update-policy.cjs');

async function main(){
 const [installer,version,output]=process.argv.slice(2);
 if(!installer||!version||!output||
    path.basename(installer)!=='LobnanPrint-Setup-'+version+'.exe'||
    path.basename(output)!=='desktop-update.json')
  throw Error('DESKTOP_UPDATE_MANIFEST_ARGUMENTS_INVALID');
 const stat=await fs.promises.stat(installer);
 if(!stat.isFile())throw Error('DESKTOP_UPDATE_MANIFEST_INSTALLER_MISSING');
 const hash=crypto.createHash('sha256');
 for await(const chunk of fs.createReadStream(installer))hash.update(chunk);
 const payload=createOfficialManifest({version,size:stat.size,digest:hash.digest('hex')});
 await fs.promises.writeFile(output,JSON.stringify(payload,null,2)+'\n','utf8');
 const onDisk=JSON.parse(await fs.promises.readFile(output,'utf8'));
 if(onDisk.asset.size!==stat.size||onDisk.version!==version)
  throw Error('DESKTOP_UPDATE_MANIFEST_INTEGRITY_FAILED');
 console.log('OFFICIAL_UPDATE_MANIFEST_READY '+payload.version+' '+payload.asset.digest);
}
main().catch(error=>{console.error(String(error));process.exitCode=1;});
