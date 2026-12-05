import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import Module from 'node:module';
import {build} from 'esbuild';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const read=(url:string)=>readFileSync(new URL(url,import.meta.url),'utf8');
test('new cheque screen lives in finance nav, mobile nav and app route',()=>{
 const app=read('../src/App.tsx');
 const nav=read('../src/components/Navbar.tsx');
 const mobile=read('../src/components/MobileNavigationModal.tsx');
 const home=read('../src/components/MobileHomeScreen.tsx');
 const entities=read('../src/sync-next/types.ts');
 const coverage=read('../src/sync-next/entityCoverage.ts');
 assert.match(app,/case 'cheques':\s*return <ChequesView/);
 assert.match(nav,/id: 'cheques'[\s\S]*?label: '\d+\. دفتر الشيكات/);
 assert.match(nav,/case 'cheques':/);
 assert.match(mobile,/id: 'cheques'[\s\S]*?perm: 'view_accounting'/);
 assert.match(home,/id: 'cheques'/);
 assert.match(entities,/\| 'cheques' \| 'chequeActions'/);
 assert.match(coverage,/cheques:'دفتر الشيكات الواردة والصادرة'/);
});
test('actual React cheque screen renders without adding financial movement on mount',async()=>{
 const filename=fileURLToPath(new URL('../src/components/ChequesView.tsx',import.meta.url));
 const fixture={
  unifiedRepository:null,parties:[],treasuries:[],vouchers:[],employees:[],expenses:[],activeBranchId:'br-1',
  settings:{businessName:'مطبعة لبنان'}
 };
 const bundled=await build({
  entryPoints:[filename],bundle:true,write:false,platform:'node',format:'cjs',
  jsx:'automatic',packages:'external',
  plugins:[{name:'mock-accounting',setup(b){
   b.onResolve({filter:/AccountingContext$/},args=>({path:args.path,namespace:'accounting-fixture'}));
   b.onLoad({filter:/.*/,namespace:'accounting-fixture'},()=>({
    contents:'export const useAccounting=()=>('+JSON.stringify(fixture)+');',
    loader:'js'
   }));
  }}]
 });
 const mod=new Module(filename);
 mod.filename=filename;
 mod.paths=Module._nodeModulePaths(path.dirname(filename));
 mod._compile(bundled.outputFiles[0].text,filename);
 const html=renderToStaticMarkup(React.createElement(mod.exports.ChequesView));
 assert.match(html,/دفتر الشيكات والتظهير/);
 assert.match(html,/تسجيل شيك جديد/);
 assert.match(html,/شيكات بالخزنة|بالخزنة/);
 assert.match(html,/مودعة غير محصّلة/);
 assert.match(html,/مظهّرة للأطراف/);
 assert.match(html,/صادرة غير مصروفة/);
 assert.match(html,/لا تُضاف الشيكات غير المحصّلة إلى الرصيد البنكي/);
});
test('cheque frontend uses durable outbox with single identified operation and no direct balance mutation',()=>{
 const view=read('../src/components/ChequesView.tsx');
 const server=read('../local-server/cheque-posting.mjs');
 const policy=read('../local-server/access-policy.mjs');
 assert.match(view,/unifiedRepository.commit\(\[\{/);
 assert.match(view,/entity:'chequeActions'/);
 assert.match(view,/forceSyncNow\(\)/);
 assert.doesNotMatch(view,/unifiedRepository.commit\(\[\{entity:'treasuries'/);
 assert.match(server,/postChequeAction\(client,workspace,action,actorId,applied\)/);
 assert.match(policy,/CHEQUE_OTHER_BRANCH_ACCESS_DENIED/);
 assert.match(policy,/CHEQUE_BRANCH_SCOPE_DENIED/);
 assert.match(view,/عملة الشيك/);
 assert.match(view,/سعر الصرف/);
 assert.match(view,/قيمة الشيك المقابلة بالشيكل/);
 assert.match(view,/currency:draft.currency,exchangeRate:rate/);
 assert.match(view,/clearingExchangeRate/);
 assert.match(view,/data-testid="cheque-direct-transfer"/);
 assert.match(view,/استلام شيك وتظهيره مباشرة/);
 assert.match(view,/تبديل الطرفين قبل الاعتماد/);
 assert.match(view,/submitDirect/);
 assert.match(view,/entity:'chequeActions'/);
 assert.match(view,/send\('receive_transfer'/);
 assert.match(view,/مصروفًا معتمدًا/);
});
