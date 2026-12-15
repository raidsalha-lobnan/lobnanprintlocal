import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const read=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const active=require('../config/active-server.json') as {apiOrigin:string};
const validated=require('../config/serverLocation.cjs') as {apiOrigin:string};

test('one reviewed JSON file defines the same approved API origin on Windows and browser',()=>{
 assert.equal(validated.apiOrigin,active.apiOrigin);
 const parsed=new URL(active.apiOrigin);
 assert.equal(parsed.protocol,'https:');
 assert.equal(parsed.origin,active.apiOrigin);
 assert.equal(parsed.pathname,'/');
 assert.equal(parsed.search,'');
 assert.equal(parsed.hash,'');
 assert.equal(parsed.username,'');
 assert.equal(parsed.password,'');
 const auth=read('src/services/secureAuth.ts');
 const profile=read('src/data/activeDataSource.ts');
 const desktop=read('electron/main.cjs');
 const bridge=read('src/sync-next/installDesktopNetworkBridge.ts');
 const pkg=JSON.parse(read('package.json'));
 assert.match(auth,/import activeServer from '..\/..\/config\/active-server\.json'/);
 assert.match(auth,/String\(activeServer\.apiOrigin\|\|''\)/);
 assert.doesNotMatch(auth,/VITE_PUBLIC_SYNC_API_URL|FALLBACK_API/);
 assert.match(profile,/publicSyncApiUrl\(\)/);
 assert.match(desktop,/API_ORIGIN=require\('..\/config\/serverLocation\.cjs'\)\.apiOrigin/);
 assert.match(desktop,/url\.origin!==API_ORIGIN/);
 assert.match(bridge,/const allowedApi=publicSyncApiUrl\(\)/);
 assert.match(bridge,/target\.startsWith\(allowedApi\+'\/api\/v1\/'\)/);
 assert.ok(pkg.build.files.includes('config/active-server.json'));
 assert.ok(pkg.build.files.includes('config/serverLocation.cjs'));
});

test('standalone Telegram Mini App is generated from the same JSON on every Vite build',()=>{
 const vite=read('vite.config.ts');
 const html=read('public/telegram-pos.html');
 const js=read('public/telegram-pos.js');
 assert.match(vite,/import approvedServerLocation from '.\/config\/serverLocation\.cjs'/);
 assert.match(vite,/public\/active-server-config\.js/);
 assert.match(vite,/JSON\.stringify\(approvedServerLocation\)/);
 const cfg=html.indexOf('<script src="/active-server-config.js"></script>');
 const mini=html.indexOf('<script src="/telegram-pos.js');
 assert.ok(cfg>=0&&mini>cfg,'load the approved server before starting Telegram');
 assert.match(js,/const API_ORIGIN=window\.LOBNAN_ACTIVE_SERVER\?\.apiOrigin/);
 assert.match(js,/const API=API_ORIGIN\+'\/api\/v1\/telegram\/mini\/'/);
 assert.doesNotMatch(js,/https:\/\/lobnan-api\.shares\.zrok\.io/);
});

test('OAuth relay and deployment scripts do not pin a separate API location',()=>{
 const relay=read('api/index.js');
 assert.match(relay,/import serverLocation from '..\/config\/serverLocation\.cjs'/);
 assert.match(relay,/const API_FALLBACK=serverLocation\.apiOrigin/);
 const validator=read('scripts/assert-desktop-build-env.cjs');
 assert.match(validator,/config\/serverLocation\.cjs/);
 assert.match(validator,/config\/active-server\.json/);
 for(const path of [
  'src/services/secureAuth.ts',
  'src/sync-next/installDesktopNetworkBridge.ts',
  'electron/main.cjs','api/index.js','public/telegram-pos.js',
  'scripts/assert-desktop-build-env.cjs',
  'scripts/update-all-versions.ps1',
  '.github/workflows/desktop-windows-installer.yml',
  '.github/workflows/central-operations-windows-staging.yml'
 ]){
  assert.ok(!read(path).includes(active.apiOrigin),
   path+' contains an independent hard-coded API origin');
 }
 assert.ok(!read('.github/workflows/desktop-windows-installer.yml')
   .includes('VITE_PUBLIC_SYNC_API_URL:'),
   'Windows must not silently replace the single approved origin');
});

test('native IPC retains strict exact origin and API path scope',()=>{
 const main=read('electron/main.cjs');
 assert.match(main,/if\(url\.origin!==API_ORIGIN\|\|!url\.pathname\.startsWith\('\/api\/v1\/'\)\)/);
 assert.match(main,/filterSyncApiRequestHeaders\(request\.headers,method,url\.pathname\)/);
 const source=read('src/sync-next/installDesktopNetworkBridge.ts');
 assert.match(source,/if\(!target\.startsWith\(allowedApi\+'\/api\/v1\/'\)\)/);
});
