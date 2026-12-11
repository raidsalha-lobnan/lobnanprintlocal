import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');
const fromTemplate=()=>{
 const module=read('../src/components/pos/customer-display-browser-template.ts');
 const tag='String.raw'+String.fromCharCode(96);
 const start=module.indexOf(tag);
 assert.ok(start>=0,'trusted customer display template missing');
 return module.slice(start+tag.length,module.lastIndexOf(String.fromCharCode(96)+';'));
};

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

test('browser customer popup renders trusted bundled document without any HTTP navigation',()=>{
 const control=read('../src/components/pos/CustomerDisplayControl.tsx');
 const bundled=fromTemplate();
 const canonical=read('../public/customer-display-window.html');
 assert.match(control,/import \{browserCustomerDisplayHtml\} from '\.\/customer-display-browser-template'/);
 assert.match(control,/window\.open\('','_blank',features\)/);
 assert.match(control,/child\.document\.open\(\)/);
 assert.match(control,/child\.document\.write\(browserCustomerDisplayHtml\)/);
 assert.match(control,/child\.document\.close\(\)/);
 assert.match(control,/__lobnanCustomerDisplaySession=session\.current/);
 assert.ok(!control.includes('window.open(url.toString()'),
   'popup must never request a navigation via stale PWA service workers');
 assert.ok(!control.includes("new URL(navigator.onLine"),
   'both online/offline displays must use bundled markup');
 assert.match(control,/child\.document\.body\?\.getAttribute\('data-lobnan-customer-display'\)==='1'/);
 assert.match(control,/handshakeProbe\.current=window\.setInterval\(probe,600\)/);
 assert.match(bundled,/const session=window\.__lobnanCustomerDisplaySession\|\|/);
 assert.match(bundled,/const parentOrigin=\(\(\)=>\{/);
 assert.match(bundled,/if\(event\.data\.type==='ping'\)\{ready\(event\.source\);return;\}/);
 assert.match(bundled,/window\.opener\?\.postMessage\(message,parentOrigin\)/);
 assert.ok(bundled.includes('data-lobnan-customer-display="1"'));
 assert.ok(bundled.includes('id="rows"')&&bundled.includes('id="total"'));
 assert.ok(!bundled.includes('<div id="root"'));
 assert.ok(!bundled.includes('fetch('));
 assert.ok(!bundled.includes('localStorage'));
 assert.ok(!bundled.includes('<script src='));
 const openDesign=(s:string)=>s.slice(0,s.indexOf(' <script>'));
 assert.equal(openDesign(bundled),openDesign(canonical),
   'bundled popup must preserve the exact design and layout of external customer screen');
});
