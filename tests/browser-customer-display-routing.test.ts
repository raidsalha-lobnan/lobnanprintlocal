import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');

test('browser customer display is a physical static HTML asset, never a Vercel rewrite into POS',()=>{
 const conf=JSON.parse(read('../vercel.json'));
 const routes=conf.rewrites as Array<{source:string;destination:string}>;
 assert.ok(!routes.some(r=>r.source==='/customer-display-window.html'),
  'standalone display must be served directly as a real static file');
 assert.equal(routes.at(-1)?.destination,'/index.html');
 assert.equal(read('../public/customer-display-window.html'),read('../public/customer-display.html'),
  'browser and native customer display markup must remain identical');
 const headers=conf.headers.find((r:{source:string})=>r.source==='/customer-display-window.html');
 assert.ok(headers?.headers.some((h:{key:string;value:string})=>
  h.key==='Cache-Control'&&h.value.includes('no-store')));
});

test('PWA never redirects or precaches live browser customer screen as the accounting app',()=>{
 const vite=read('../vite.config.ts');
 const deny=vite.indexOf('navigateFallbackDenylist:');
 assert.ok(deny>=0);
 assert.ok(vite.slice(deny,deny+440).includes('customer-display'));
 assert.ok(vite.includes("'**/customer-display-window.html'"),
  'the browser-only customer page must bypass stale PWA precache');
 assert.ok(!vite.includes("name: 'standalone-browser-customer-display'"));
});

test('browser popup opens on active origin and uses a verified recoverable session handshake',()=>{
 const control=read('../src/components/pos/CustomerDisplayControl.tsx');
 const page=read('../public/customer-display-window.html');
 assert.match(control,/new URL\(navigator\.onLine===false\?'\/customer-display\.html':/);
 assert.match(control,/\s*'\/customer-display-window\.html',window\.location\.origin\)/);
 assert.match(control,/child\.document\.body\?\.getAttribute\('data-lobnan-customer-display'\)==='1'/);
 assert.match(control,/child\.document\.getElementById\('rows'\)/);
 assert.match(control,/child\.postMessage\(\{type:'ping',session:session\.current\},window\.location\.origin\)/);
 assert.match(control,/handshakeProbe\.current=window\.setInterval\(probe,600\)/);
 assert.match(control,/handshakeTimer\.current=window\.setTimeout\(\(\)=>failClosed\('connection'\),12000\)/);
 assert.ok(!control.includes('lobnanprintlocal.vercel.app'));
 assert.ok(page.includes('data-lobnan-customer-display="1"'));
 assert.match(page,/if\(event\.data\.type==='ping'\)\{ready\(event\.source\);return;\}/);
 assert.ok(page.includes("window.opener?.postMessage(message,location.origin)"));
 assert.ok(!page.includes('<div id="root"'));
 assert.ok(!page.includes('<script src='));
 assert.ok(!page.includes('localStorage'));
 assert.ok(!page.includes('fetch('));
});
