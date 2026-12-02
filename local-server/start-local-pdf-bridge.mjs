import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {createLocalPdfBridge,PDF_LOCAL_PORT} from './local-pdf-bridge.mjs';
const home=process.env.LOCALAPPDATA||process.env.USERPROFILE;
if(!home)throw Error('LOCAL_PDF_PROFILE_MISSING');
const dir=path.join(home,'LobnanPDF');
const file=path.join(dir,'pairing-code.txt');
const exe=process.env.LOBNAN_PDF_ELECTRON_PATH;
if(!exe||!fs.existsSync(exe))throw Error('LOCAL_PDF_CHROMIUM_NOT_READY');
fs.mkdirSync(dir,{recursive:true,mode:0o700});
if(!fs.existsSync(file))try{fs.writeFileSync(file,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;}
const key=fs.readFileSync(file,'utf8').trim();
const server=createLocalPdfBridge({key});
server.on('error',e=>{console.error('LOCAL_PDF_LISTEN_FAILED',e.code);process.exitCode=1;});
server.listen(PDF_LOCAL_PORT,'127.0.0.1',()=>console.info('LOCAL_PDF_READY 127.0.0.1:'+PDF_LOCAL_PORT));
