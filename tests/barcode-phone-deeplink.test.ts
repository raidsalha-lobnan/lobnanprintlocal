import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isRemoteBarcodeLaunch} from '../src/entry';

const pair='A'.repeat(44);
const hash='#pair='+pair+'&api=https%3A%2F%2Frelay.example.net';

test('a phone QR routed to the accounting shell still launches the scanner',()=>{
  assert.equal(isRemoteBarcodeLaunch('/barcode-remote.html',hash),true);
  assert.equal(isRemoteBarcodeLaunch('/barcode-scanner',hash),true);
  assert.equal(isRemoteBarcodeLaunch('/',hash),true);
  assert.equal(isRemoteBarcodeLaunch('/index.html',hash),true);
  assert.equal(isRemoteBarcodeLaunch('/', '#api=https://relay.example.net&pair='+pair),true);
  assert.equal(isRemoteBarcodeLaunch('/', '#api=https%3a%2f%2frelay.example.net&pair='+pair),true);
});
test('normal accounting routes and arbitrary hash do not trigger scanner',()=>{
  for(const route of ['/','/index.html','/pos','/settings']){
    assert.equal(isRemoteBarcodeLaunch(route,''),false);
    assert.equal(isRemoteBarcodeLaunch(route,'#settings'),false);
  }
  assert.equal(isRemoteBarcodeLaunch('/', '#pair=SHORT&api=https%3A%2F%2Frelay.example.net'),false);
  assert.equal(isRemoteBarcodeLaunch('/', '#pair='+pair),false);
  assert.equal(isRemoteBarcodeLaunch('/pos',hash),false);
});
test('fallback HTML entry dynamically launches the phone UI and avoids login',()=>{
  const source=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
  const html=source('index.html'),boot=source('src/entry.ts'),vite=source('vite.config.ts');
  assert.match(html,/src="\/src\/entry\.ts"/);
  assert.match(html,/name="lobnan-scanner-fallback" content="entry-v1"/);
  assert.doesNotMatch(html,/src="\/src\/main\.tsx"/);
  assert.match(boot,/import\('\.\/remoteBarcode\/main'\)/);
  assert.match(boot,/import\('\.\/main'\)/);
  assert.match(boot,/ensureRemoteScannerRoot\(document\)/);
  assert.match(vite,/navigateFallbackDenylist:/);
  assert.match(vite,/barcode-remote/);
  assert.match(html,/parsedHost\.origin === location\.origin/);
  assert.match(html,/location\.protocol === 'https:'/);
  assert.doesNotMatch(html,/urlStr\.replace\(\/https\?/);
});
