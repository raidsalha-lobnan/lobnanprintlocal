import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {applyWebDisplayScale,readWebDisplayScale,setWebDisplayScale,physicalWebDisplayFactor} from '../src/utils/webDisplayScale';

const file=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('program 100 percent is the former 80 percent on the browser at every scale',()=>{
 const originalDocument=globalThis.document;
 const props=new Map<string,string>();
 const attrs=new Set<string>();
 const documentStub={
  documentElement:{
   style:{
    setProperty:(name:string,value:string)=>props.set(name,value),
    removeProperty:(name:string)=>props.delete(name)
   },
   setAttribute:(name:string)=>attrs.add(name),
   removeAttribute:(name:string)=>attrs.delete(name)
  }
 };
 (globalThis as unknown as {document:Document}).document=documentStub as unknown as Document;
 try{
  assert.equal(physicalWebDisplayFactor(100),0.8);
  assert.equal(physicalWebDisplayFactor(125),1);
  for(const scale of [75,90,100,125,150]){
   applyWebDisplayScale(scale);
   const zoom=Number(props.get('--lobnan-web-display-scale'));
   const inverse=Number(props.get('--lobnan-web-display-inverse-scale'));
   assert.ok(attrs.has('data-lobnan-web-display-scale'));
   assert.ok(Math.abs(zoom-0.8*scale/100)<1e-10);
   assert.ok(Math.abs(zoom*inverse-1)<1e-10,
    'scaled shell must reach physical viewport at '+scale+'%');
  }
 }finally{
  (globalThis as unknown as {document:Document}).document=originalDocument;
 }
});

test('browser display preference v2 starts at 100 and ignores unversioned absolute v1 zoom',()=>{
 const originalStorage=globalThis.localStorage;
 const originalDocument=globalThis.document;
 const data=new Map<string,string>([['lobnan_web_display_scale_v1','80']]);
 const root={
  setAttribute:()=>{},style:{setProperty:()=>{}}
 };
 (globalThis as unknown as {localStorage:Storage}).localStorage={
  getItem:(key:string)=>data.get(key)??null,
  setItem:(key:string,value:string)=>{data.set(key,value);},
 } as unknown as Storage;
 (globalThis as unknown as {document:Document}).document={
  documentElement:root
 } as unknown as Document;
 try{
  assert.equal(readWebDisplayScale(),100);
  setWebDisplayScale(125);
  assert.equal(readWebDisplayScale(),125);
  assert.equal(data.get('lobnan_web_display_scale_v1'),'80',
   'legacy preference stays untouched for older installs');
  assert.equal(data.get('lobnan_web_display_scale_v2'),'125');
 }finally{
  (globalThis as unknown as {localStorage:Storage}).localStorage=originalStorage;
  (globalThis as unknown as {document:Document}).document=originalDocument;
 }
});

test('full-height compensation is limited to app shell on screen and never touches print/PDF',()=>{
 const css=file('src/index.css');
 const app=file('src/App.tsx');
 assert.match(app,/className=\{\`accounting-app-shell flex flex-col h-screen max-h-screen/);
 assert.match(css,/html\[data-lobnan-web-display-scale\] \{ zoom: var\(--lobnan-web-display-scale, 1\); \}/);
 assert.match(css,/html\[data-lobnan-web-display-scale\] \.accounting-app-shell\s*\{/);
 assert.match(css,/height: calc\(100dvh \* var\(--lobnan-web-display-inverse-scale, 1\)\);/);
 assert.match(css,/max-height: calc\(100dvh \* var\(--lobnan-web-display-inverse-scale, 1\)\);/);
 assert.match(css,/@media print \{\s*html\[data-lobnan-web-display-scale\] \{ zoom: 1 !important; \}/);
 assert.doesNotMatch(app,/setWebDisplayScale\(/);
});

test('Al-Ayham branding and dashboard fit different screens without covering menus or hiding shortcuts',()=>{
 const navbar=file('src/components/Navbar.tsx');
 const home=file('src/components/HomeScreenView.tsx');
 assert.match(navbar,/data-testid="al-ayham-header-brand"/);
 assert.match(navbar,/md:h-\[90px\] md:w-\[112px\]/);
 assert.match(navbar,/md:pr-\[120px\]/);
 assert.match(navbar,/pr-\[120px\]/);
 assert.match(navbar,/ayham-brand-lockup__mark/);
 assert.match(navbar,/md:py-\[4px\]/);
 assert.match(navbar,/md:pr-\[120px\] py-1/);
 assert.match(navbar,/ayham-brand-lockup__arabic/);
 assert.match(navbar,/ayham-brand-lockup__english/);
 assert.doesNotMatch(navbar,/hidden min-\[1780px\]:inline/, 'branch and user are shown only in the bottom status bar');
 assert.match(navbar,/hidden min-\[1240px\]:flex/);
 assert.match(navbar,/visibleMenuSections\.map\(\(section\) =>/);
 assert.match(navbar,/<DesktopWindowControls \/>/);
 assert.match(home,/ayham-home-responsive w-full h-full min-h-0 min-w-0/);
 assert.match(home,/flex-1 min-h-0 overflow-y-auto overscroll-contain/);
 assert.match(home,/grid-cols-2 min-\[720px\]:grid-cols-3 min-\[1140px\]:grid-cols-4/);
 assert.match(home,/min-h-\[56px\]/);
 assert.match(home,/displayedShortcuts\.map\(\(shortcut\) =>/);
 assert.doesNotMatch(home,/max-h-\[calc\(100vh-68px\)\]/);
});
