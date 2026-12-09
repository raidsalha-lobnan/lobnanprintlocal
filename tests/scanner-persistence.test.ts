import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readPhoneTrust,savePhoneTrust,forgetPhoneTrust,
  readPendingScans,savePendingScans,canAutoSendScan,MAX_OFFLINE_SCANS} from '../src/remoteBarcode/scannerPersistence';

function memoryStorage(){
  const data=new Map<string,string>();
  return {
    getItem:(key:string)=>data.get(key)||null,
    setItem:(key:string,value:string)=>{data.set(key,value);},
    removeItem:(key:string)=>{data.delete(key);}
  };
}
const deviceId='d'.repeat(24),deviceToken='t'.repeat(43);
const trust={api:'https://example-scanner-api.net',trustedDeviceId:deviceId,trustedDeviceToken:deviceToken};

test('trusted scanner credential is scoped to the authorized HTTPS API and locally revocable',()=>{
  const store=memoryStorage();
  assert.equal(savePhoneTrust(trust,store),true);
  assert.deepEqual(readPhoneTrust(store),trust);
  assert.equal(savePhoneTrust({...trust,api:'http://example.com'},store),false);
  assert.equal(savePhoneTrust({...trust,api:'https://example.com/phishing'},store),false);
  forgetPhoneTrust(store);
  assert.equal(readPhoneTrust(store),null);
});

test('offline queue survives reopening and never replays across a new cashier session',()=>{
  const store=memoryStorage(),now=1700000000000;
  const queued={id:'a'.repeat(24),code:'0001234567',createdAt:now,phase:'queued' as const};
  const sent={...queued,id:'b'.repeat(24),phase:'sent' as const,
    sessionId:'old-session',deviceId:'old-device',attemptAt:now-6000};
  assert.equal(savePendingScans(deviceId,[queued,sent],store),true);
  assert.deepEqual(readPendingScans(deviceId,store),[queued,sent]);
  assert.deepEqual(readPendingScans('other-device',store),[]);
  assert.equal(canAutoSendScan(queued,'new-session','new-device',now),true);
  assert.equal(canAutoSendScan(sent,'new-session','new-device',now),false);
  assert.equal(canAutoSendScan(sent,'old-session','old-device',now),true);
  assert.equal(canAutoSendScan({...queued,createdAt:now-31*60*1000},'new-session','new-device',now),false);
  assert.equal(savePendingScans(deviceId,Array(MAX_OFFLINE_SCANS+1).fill(queued),store),false);
});

test('phone PWA launches the independent scanner and precaches its HTML offline',()=>{
  const root=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
  const manifest=JSON.parse(root('public/scanner.webmanifest'));
  assert.equal(manifest.start_url,'/barcode-remote.html');
  assert.equal(manifest.id,'/barcode-remote.html');
  assert.equal(manifest.display,'standalone');
  assert.match(root('barcode-remote.html'),/rel="manifest" href="\/scanner\.webmanifest"/);
  const vite=root('vite.config.ts');
  const ignore=vite.match(/globIgnores:\s*\[([^\]]*)\]/)?.[1]||'';
  assert.ok(!ignore.includes('barcode-remote.html'));
  assert.match(vite,/navigateFallbackDenylist:/);
});
