// Mount the actual LoginView in isolated Chromium with a fake desktop vault.
// No production credentials, server connection, or accounting data are used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';

const chrome=process.env.CHROME_PATH||(process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'chromium');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lobnan-login-dropdown-'));
try{
 await build({
  stdin:{sourcefile:'saved-login-dropdown-fixture.tsx',resolveDir:process.cwd(),loader:'tsx',contents:`
   import React from 'react';
   import {createRoot} from 'react-dom/client';
   const pause=(ms=25)=>new Promise(resolve=>setTimeout(resolve,ms));
   const accounts=new Map([['fixture.one@example.test','fixture-secret-1'],['fixture.two','fixture-secret-2']]);
   let authCalls=0,loginCalls=0,reads=[];
   globalThis.fetch=async()=>{authCalls++;throw Error('Unexpected server request')};
   globalThis.electronAPI={
    isElectron:true,
    // Even if an older bridge supplies displayName, only identifiers may render.
    listRememberedLogins:async()=>Array.from(accounts.keys(),identifier=>({identifier,displayName:'MUST_NOT_DISPLAY'})),
    readRememberedLogin:async identifier=>{reads.push(identifier);await pause(50);return accounts.has(identifier)?{identifier,password:accounts.get(identifier)}:null},
    forgetLogin:async identifier=>accounts.delete(identifier),
    readOfflineAuth:async()=>{authCalls++;return null},
    getStorageInfo:async()=>({installed:true,pinned:true,persistent:true,databasePath:'fixture',root:'fixture'})
   };
   const query=s=>document.querySelector(s);
   const check=(ok,message)=>{if(!ok)throw Error(message)};
   const until=async(fn,message)=>{for(let i=0;i<80;i++){if(fn())return;await pause();}throw Error(message)};
   const toggle=()=>query('button[aria-label="اختيار اسم مستخدم محفوظ"]');
   const options=()=>Array.from(document.querySelectorAll('[data-saved-username]'));
   const username=()=>query('input[name="username"]');
   const password=()=>query('input[name="password"]');
   const open=async()=>{toggle().click();await until(()=>options().length>0,'DROPDOWN_NOT_OPEN')};
   const choose=async(id,secret)=>{options().find(x=>x.textContent.trim()===id).click();await until(()=>username().value===id&&password().value===secret&&!password().disabled,'FIELDS_NOT_FILLED')};
   const changed=(input,value)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));};
   void (async()=>{try{
    const {LoginView}=await import('./src/components/LoginView.tsx');
    createRoot(document.getElementById('root')).render(<LoginView onLocalLogin={()=>loginCalls++}/>);
    await until(()=>toggle()&&!toggle().disabled,'DROPDOWN_TOGGLE_NOT_READY');
    check(options().length===0,'LIST_MUST_START_COLLAPSED');
    check(username().parentElement.contains(toggle()),'TOGGLE_MUST_BE_IN_USERNAME_FIELD');
    await open();
    check(options().map(x=>x.textContent.trim()).join('|')==='fixture.one@example.test|fixture.two','ONLY_EXACT_IDENTIFIERS_SHOULD_RENDER');
    check(!document.body.textContent.includes('MUST_NOT_DISPLAY'),'DISPLAY_NAME_LEAK');
    check(reads.length===0,'LIST_MUST_NOT_READ_PASSWORDS');
    await choose('fixture.one@example.test','fixture-secret-1');
    check(password().type==='password','PASSWORD_MUST_BE_MASKED');
    check(authCalls===0&&loginCalls===0,'SELECTION_MUST_NOT_AUTHENTICATE');
    check(options().length===0,'DROPDOWN_MUST_CLOSE_AFTER_PICK');
    check(query('input[type=checkbox]').checked,'REMEMBER_MUST_STAY_ENABLED_FOR_SELECTED_ACCOUNT');
    changed(username(),'manual-user');
    await until(()=>username().value==='manual-user'&&password().value==='','STALE_PASSWORD_NOT_CLEARED');
    await open();
    await choose('fixture.two','fixture-secret-2');
    check(reads.join('|')==='fixture.one@example.test|fixture.two','MUST_READ_ONLY_SELECTED_IDENTIFIERS');
    check(authCalls===0&&loginCalls===0,'SECOND_SELECTION_MUST_NOT_AUTHENTICATE');
    await open();
    query('button[aria-label="حذف fixture.one@example.test"]').click();
    await until(()=>!accounts.has('fixture.one@example.test')&&!toggle().disabled&&(options().length===0||options().map(x=>x.textContent.trim()).join('|')==='fixture.two'),'DELETE_NOT_COMPLETED');
    if(!options().length)await open();
    await until(()=>options().map(x=>x.textContent.trim()).join('|')==='fixture.two','DELETE_MUST_PRESERVE_OTHER_USERNAME');
    check(username().value==='fixture.two'&&password().value==='fixture-secret-2','OTHER_SELECTED_PASSWORD_MUST_REMAIN');
    username().dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    await until(()=>options().length===0,'ESCAPE_MUST_CLOSE_DROPDOWN');
    document.getElementById('result').textContent='SAVED_LOGIN_DROPDOWN_OK';
   }catch(error){document.getElementById('result').textContent='FAILED:'+String(error.message);}})();
  `},
  bundle:true,platform:'browser',format:'iife',target:'chrome120',jsx:'automatic',
  define:{'import.meta.env':JSON.stringify({VITE_SYNC_LOGIN_MODE:'users',VITE_SYNC_BACKEND:'local-postgres'}),'process.env.NODE_ENV':'"production"'},
  outfile:path.join(temp,'fixture.js')
 });
 const html=path.join(temp,'index.html');
 fs.writeFileSync(html,'<!doctype html><html lang="ar"><meta charset="utf-8"><div id="root"></div><pre id="result">RUNNING</pre><script src="fixture.js"></script></html>');
 const run=spawnSync(chrome,['--headless=new','--no-sandbox','--disable-gpu','--disable-extensions','--no-first-run','--user-data-dir='+path.join(temp,'profile'),'--virtual-time-budget=6000','--dump-dom',pathToFileURL(html).href],
  {encoding:'utf8',maxBuffer:5*1024*1024,timeout:30000});
 if(run.error)throw run.error;
 const result=run.stdout.match(/<pre id="result">([^<]*)<\/pre>/)?.[1];
 assert.equal(result,'SAVED_LOGIN_DROPDOWN_OK', 'Isolated Chromium login check: '+String(result)+'; chromium status '+run.status+'; '+String(run.stderr||'').slice(-400));
 console.log(result);
}finally{fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:250});}
