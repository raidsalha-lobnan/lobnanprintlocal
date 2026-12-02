'use strict';
// Verify the installer contains the exact frontend built from this checkout.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {extractFile}=require('@electron/asar');
const root=path.resolve(__dirname,'..');
const dist=path.join(root,'dist');
const archive=path.join(root,'dist-electron','win-unpacked','resources','app.asar');
const sha=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
if(!process.env.GITHUB_SHA||sha!==process.env.GITHUB_SHA)throw Error('WINDOWS_CHECKOUT_REVISION_MISMATCH');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?walk(path.join(dir,entry.name)):[path.join(dir,entry.name)]);
const files=walk(dist).filter(file=>/\.(?:html|js|mjs|css|json)$/i.test(file));
if(!files.some(f=>path.basename(f)==='index.html')||!files.some(f=>f.endsWith('.js'))||!files.some(f=>f.endsWith('.css')))throw Error('FRONTEND_ASSETS_MISSING');
for(const file of files){
 const relative=path.join('dist',path.relative(dist,file));
 const actual=extractFile(archive,relative);
 if(hash(actual)!==hash(fs.readFileSync(file)))throw Error('PACKAGED_FRONTEND_MISMATCH: '+relative);
}
const policy='local-server/pdf-render-policy.cjs';
if(hash(extractFile(archive,policy))!==hash(fs.readFileSync(path.join(root,policy))))throw Error('PACKAGED_PDF_POLICY_MISMATCH');
console.log('WINDOWS_PACKAGED_FRONTEND_VERIFIED: '+sha+' ('+files.length+' assets)');
