import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');

test('Vercel routes customer-only window before the accounting SPA catch-all',()=>{
 const conf=JSON.parse(read('../vercel.json'));
 const route=conf.rewrites.findIndex((r:{source:string})=>r.source==='/customer-display-window.html');
 const spa=conf.rewrites.findIndex((r:{source:string})=>r.source==='/(.*)');
 assert.ok(route>=0&&route<spa,'customer window must not fall through to index.html');
 assert.equal(conf.rewrites[route].destination,'/customer-display.html');
 const headers=conf.headers.find((r:{source:string})=>r.source==='/customer-display-window.html');
 assert.ok(headers?.headers.some((h:{key:string;value:string})=>
  h.key==='Cache-Control'&&h.value.includes('no-store')));
});

test('both PWA and Vite preview bypass the accounting app for the isolated window',()=>{
 const vite=read('../vite.config.ts');
 const deny=vite.indexOf('navigateFallbackDenylist:');
 assert.ok(deny>=0);
 assert.ok(vite.slice(deny,deny+420).includes('customer-display'));
 assert.ok(vite.includes("req.url?.split('?')[0] === '/customer-display-window.html'"));
 assert.ok(vite.includes("req.url = '/customer-display.html'"));
 assert.ok(vite.includes('configurePreviewServer(server)'));
});

test('browser customer screen stays on current origin and proves the separate page loaded',()=>{
 const control=read('../src/components/pos/CustomerDisplayControl.tsx');
 const page=read('../public/customer-display.html');
 assert.match(control,/new URL\(navigator\.onLine===false\?'\/customer-display\.html':/);
 assert.match(control,/\s*'\/customer-display-window\.html',window\.location\.origin\)/);
 assert.match(control,/child\.document\.body\?\.hasAttribute\('data-lobnan-customer-display'\)/);
 assert.match(control,/handshakeTimer\.current=window\.setTimeout\(failClosed,12000\)/);
 assert.match(control,/if\(event\.source!==child\|\|event\.origin!==window\.location\.origin\|\|/);
 assert.ok(!control.includes('lobnanprintlocal.vercel.app'));
 assert.ok(page.includes('data-lobnan-customer-display="1"'));
 assert.ok(page.includes("window.opener?.postMessage({type:'ready',session:safeSession},location.origin)"));
 assert.ok(!page.includes('<div id="root"'));
 assert.ok(!page.includes('<script src='));
 assert.ok(!page.includes('localStorage'));
 assert.ok(!page.includes('fetch('));
});
